import dotenv from 'dotenv';
import express, { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import { AccessToken, RoomServiceClient } from 'livekit-server-sdk';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const FIREBASE_PROJECT_ID = 'gen-lang-client-0138872939';
const FIREBASE_DATABASE_ID = 'ai-studio-android-tapcast-ef1644b3-fa79-44f8-a4ab-5af56ded2f9b';
const DEFAULT_LIVEKIT_URL = 'wss://tapcast-hcnfps8x.livekit.cloud';
const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

// Initialize Firebase Admin for ID token verification (public certs work without private key)
if (!getApps().length) {
  initializeApp({
    projectId: FIREBASE_PROJECT_ID,
  });
}

type LiveKitRole = 'host' | 'guest' | 'viewer';

interface LiveKitServerConfig {
  wsUrl: string;
  httpUrl: string;
  apiKey: string;
  apiSecret: string;
}

interface FirestoreDocumentResponse {
  fields?: Record<
    string,
    {
      stringValue?: string;
      booleanValue?: boolean;
      integerValue?: string;
    }
  >;
}

function isSafeIdentifier(value: unknown, maxLen = 128): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLen) return false;
  return /^[a-zA-Z0-9._:@-]+$/.test(trimmed);
}

function sanitizeDisplayName(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const cleaned = value.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 64);
  return cleaned || fallback;
}

function getLiveKitConfig(): LiveKitServerConfig | null {
  const apiKey = process.env.LIVEKIT_API_KEY?.trim();
  const apiSecret = process.env.LIVEKIT_API_SECRET?.trim();
  const rawUrl = process.env.LIVEKIT_URL?.trim() || DEFAULT_LIVEKIT_URL;
  if (!apiKey || !apiSecret) return null;

  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'wss:' && parsed.protocol !== 'ws:') return null;
    const httpProtocol = parsed.protocol === 'wss:' ? 'https:' : 'http:';
    return {
      wsUrl: rawUrl,
      httpUrl: `${httpProtocol}//${parsed.host}`,
      apiKey,
      apiSecret,
    };
  } catch {
    return null;
  }
}

function getRoomServiceClient(): RoomServiceClient | null {
  const cfg = getLiveKitConfig();
  if (!cfg) return null;
  return new RoomServiceClient(cfg.httpUrl, cfg.apiKey, cfg.apiSecret);
}

function getStringField(doc: FirestoreDocumentResponse | null, field: string): string {
  const val = doc?.fields?.[field]?.stringValue;
  return typeof val === 'string' ? val : '';
}

function getBooleanField(doc: FirestoreDocumentResponse | null, field: string): boolean {
  return doc?.fields?.[field]?.booleanValue === true;
}

/**
 * Fetches a document from the shared TapCast Firestore database using the
 * caller's Firebase ID token so Firestore Security Rules remain enforced.
 */
async function fetchFirestoreDoc(
  segments: string[],
  idToken: string
): Promise<{ ok: true; doc: FirestoreDocumentResponse } | { ok: false; status: number }> {
  const encodedPath = segments.map((s) => encodeURIComponent(s)).join('/');
  const url = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/${encodeURIComponent(FIREBASE_DATABASE_ID)}/documents/${encodedPath}`;
  const resp = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });
  if (!resp.ok) {
    return { ok: false, status: resp.status };
  }
  const doc = (await resp.json()) as FirestoreDocumentResponse;
  return { ok: true, doc };
}

async function fetchStreamWithRetry(
  roomName: string,
  idToken: string
): Promise<{ ok: true; doc: FirestoreDocumentResponse } | { ok: false; status: number }> {
  const first = await fetchFirestoreDoc(['streams', roomName], idToken);
  if (first.ok || first.status !== 404) return first;
  await new Promise((resolve) => setTimeout(resolve, 250));
  return fetchFirestoreDoc(['streams', roomName], idToken);
}

function mapTrackSourceName(source: unknown): string {
  switch (Number(source)) {
    case 1:
      return 'camera';
    case 2:
      return 'microphone';
    case 3:
      return 'screen_share';
    case 4:
      return 'screen_share_audio';
    default:
      return 'unknown';
  }
}

function isLiveKitNotFoundError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return msg.includes('not found') || msg.includes('does not exist') || msg.includes('404');
}

// Lightweight in-memory sliding-window rate limiter to stop automated floods
const rateStore = new Map<string, number[]>();

function allowRate(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const prev = rateStore.get(key) || [];
  const active = prev.filter((ts) => now - ts < windowMs);
  if (active.length >= maxRequests) {
    rateStore.set(key, active);
    return false;
  }
  active.push(now);
  rateStore.set(key, active);
  return true;
}

setInterval(() => {
  const now = Date.now();
  for (const [key, timestamps] of rateStore.entries()) {
    const active = timestamps.filter((ts) => now - ts < 5 * 60_000);
    if (active.length === 0) {
      rateStore.delete(key);
    } else {
      rateStore.set(key, active);
    }
  }
}, 5 * 60_000).unref();

function getClientIp(req: Request): string {
  const raw = req.ip || req.socket.remoteAddress || 'unknown';
  return raw.slice(0, 64);
}

async function authenticateRequest(
  req: Request,
  res: Response,
  rateBucket: string,
  maxPerIp: number,
  maxPerUid: number
): Promise<{ decoded: DecodedIdToken; idToken: string } | null> {
  const clientIp = getClientIp(req);
  if (!allowRate(`${rateBucket}_ip:${clientIp}`, maxPerIp, 60_000)) {
    res.status(429).json({ error: 'Too many requests. Please wait a moment and try again.' });
    return null;
  }

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required.' });
    return null;
  }

  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken || idToken.length > 4096) {
    res.status(401).json({ error: 'Invalid session token.' });
    return null;
  }

  let decoded: DecodedIdToken;
  try {
    decoded = await getAuth().verifyIdToken(idToken);
  } catch {
    res.status(401).json({ error: 'Session verification failed. Please sign in again.' });
    return null;
  }

  if (!allowRate(`${rateBucket}_uid:${decoded.uid}`, maxPerUid, 60_000)) {
    res.status(429).json({ error: 'Too many live room requests. Please wait a moment.' });
    return null;
  }

  return { decoded, idToken };
}

async function requireHostForRoom(
  roomName: string,
  uid: string,
  idToken: string,
  res: Response
): Promise<boolean> {
  const streamRes = await fetchFirestoreDoc(['streams', roomName], idToken);
  if (!streamRes.ok) {
    if (streamRes.status === 404) {
      res.status(404).json({ error: 'Live room not found.' });
    } else if (streamRes.status === 403 || streamRes.status === 401) {
      res.status(403).json({ error: 'Not authorized to access this live room.' });
    } else {
      res.status(502).json({ error: 'Could not verify room ownership.' });
    }
    return false;
  }

  const hostUid = getStringField(streamRes.doc, 'hostUid');
  if (!hostUid || hostUid !== uid) {
    res.status(403).json({ error: 'Only the room host can perform this action.' });
    return false;
  }
  return true;
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '32kb' }));

  // Iframe-safe security response headers (no X-Frame-Options so preview embed works)
  app.use((_req: Request, res: Response, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()');
    if (isProduction) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  // Health endpoint
  app.get('/api/health', (req: Request, res: Response) => {
    if (!allowRate(`health:${getClientIp(req)}`, 60, 60_000)) {
      res.status(429).json({ error: 'Too many requests.' });
      return;
    }
    const cfg = getLiveKitConfig();
    res.json({
      ok: true,
      mediaConfigured: Boolean(cfg),
      livekitUrl: cfg?.wsUrl || DEFAULT_LIVEKIT_URL,
    });
  });

  // LiveKit token minting endpoint (shared by Web and Android; server-side secrets only)
  app.post('/api/livekit/token', async (req: Request, res: Response) => {
    try {
      const authCtx = await authenticateRequest(req, res, 'token', 25, 15);
      if (!authCtx) return;
      const { decoded, idToken } = authCtx;

      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
        res.status(400).json({ error: 'Invalid request body.' });
        return;
      }

      const { roomName, identity, displayName } = req.body as Record<string, unknown>;

      if (!isSafeIdentifier(roomName, 128)) {
        res.status(400).json({ error: 'Invalid room name.' });
        return;
      }
      const trimmedRoom = roomName.trim();

      const safeIdentity = isSafeIdentifier(identity, 128) ? identity.trim() : decoded.uid;
      if (safeIdentity !== decoded.uid) {
        res.status(403).json({ error: 'Identity does not match authenticated user.' });
        return;
      }

      const cfg = getLiveKitConfig();
      if (!cfg) {
        res.status(503).json({
          configured: false,
          error: 'Live media server credentials are not configured.',
        });
        return;
      }

      // Verify stream exists and derive publish role strictly from Firestore
      const streamRes = await fetchStreamWithRetry(trimmedRoom, idToken);
      if (!streamRes.ok) {
        if (streamRes.status === 404) {
          res.status(404).json({ error: 'Live room not found.' });
          return;
        }
        if (streamRes.status === 401 || streamRes.status === 403) {
          res.status(403).json({ error: 'Not authorized to join this live room.' });
          return;
        }
        res.status(502).json({ error: 'Could not verify live room status.' });
        return;
      }

      const streamStatus = getStringField(streamRes.doc, 'status');
      if (streamStatus !== 'live') {
        res.status(409).json({ error: 'This live broadcast has ended.' });
        return;
      }

      const hostUid = getStringField(streamRes.doc, 'hostUid');
      let role: LiveKitRole = 'viewer';
      if (hostUid && hostUid === decoded.uid) {
        role = 'host';
      } else {
        const guestRes = await fetchFirestoreDoc(
          ['streams', trimmedRoom, 'guestRequests', decoded.uid],
          idToken
        );
        if (guestRes.ok && getStringField(guestRes.doc, 'status') === 'accepted') {
          role = 'guest';
        }
      }

      // Prevent suspended users from publishing audio/video
      let canPublish = role === 'host' || role === 'guest';
      if (canPublish) {
        const userRes = await fetchFirestoreDoc(['users', decoded.uid], idToken);
        if (
          userRes.ok &&
          (getBooleanField(userRes.doc, 'suspended') || getBooleanField(userRes.doc, 'isSuspended'))
        ) {
          canPublish = false;
          role = 'viewer';
        }
      }

      const safeDisplayName = sanitizeDisplayName(
        displayName,
        sanitizeDisplayName(decoded.name, 'TapCast User')
      );

      const at = new AccessToken(cfg.apiKey, cfg.apiSecret, {
        identity: safeIdentity,
        name: safeDisplayName,
        metadata: JSON.stringify({ uid: safeIdentity, role }),
        ttl: '2h',
      });

      at.addGrant({
        room: trimmedRoom,
        roomJoin: true,
        canPublish,
        canSubscribe: true,
        canPublishData: true,
      });

      const token = await at.toJwt();
      res.json({
        token,
        url: cfg.wsUrl,
        roomName: trimmedRoom,
        role,
        canPublish,
        expiresIn: 7200,
      });
    } catch (err) {
      console.error('Token endpoint error:', err instanceof Error ? err.message : 'unknown');
      res.status(500).json({ error: 'Could not issue live room access.' });
    }
  });

  // List real-time participants inside a LiveKit room (shared by Web and Android)
  app.get('/api/livekit/rooms/:roomName/participants', async (req: Request, res: Response) => {
    try {
      const authCtx = await authenticateRequest(req, res, 'participants', 40, 25);
      if (!authCtx) return;

      const roomName = req.params.roomName;
      if (!isSafeIdentifier(roomName, 128)) {
        res.status(400).json({ error: 'Invalid room name.' });
        return;
      }
      const trimmedRoom = roomName.trim();

      const streamRes = await fetchFirestoreDoc(['streams', trimmedRoom], authCtx.idToken);
      if (!streamRes.ok) {
        res.status(streamRes.status === 404 ? 404 : 502).json({
          error: streamRes.status === 404 ? 'Live room not found.' : 'Could not verify room.',
        });
        return;
      }

      const roomService = getRoomServiceClient();
      if (!roomService) {
        res.status(503).json({ error: 'Live media server credentials are not configured.' });
        return;
      }

      try {
        const list = await roomService.listParticipants(trimmedRoom);
        const participants = list.map((p) => ({
          identity: p.identity,
          name: p.name,
          metadata: p.metadata,
          joinedAt: Number(p.joinedAt || 0),
          canPublish: Boolean(p.permission?.canPublish),
          tracks: (p.tracks || []).map((t) => ({
            sid: t.sid,
            source: mapTrackSourceName(t.source),
            muted: Boolean(t.muted),
          })),
        }));
        res.json({ roomName: trimmedRoom, participants });
      } catch (err) {
        if (isLiveKitNotFoundError(err)) {
          res.json({ roomName: trimmedRoom, participants: [] });
          return;
        }
        throw err;
      }
    } catch (err) {
      console.error('List participants error:', err instanceof Error ? err.message : 'unknown');
      res.status(500).json({ error: 'Could not load room participants.' });
    }
  });

  // Host-only: forcibly remove a guest/participant from the LiveKit room
  app.post('/api/livekit/participants/remove', async (req: Request, res: Response) => {
    try {
      const authCtx = await authenticateRequest(req, res, 'remove_participant', 30, 20);
      if (!authCtx) return;

      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
        res.status(400).json({ error: 'Invalid request body.' });
        return;
      }

      const { roomName, targetUid } = req.body as Record<string, unknown>;
      if (!isSafeIdentifier(roomName, 128) || !isSafeIdentifier(targetUid, 128)) {
        res.status(400).json({ error: 'Invalid room name or target user ID.' });
        return;
      }
      const trimmedRoom = roomName.trim();
      const trimmedTarget = targetUid.trim();

      if (trimmedTarget === authCtx.decoded.uid) {
        res.status(400).json({ error: 'Use the end broadcast action to leave as host.' });
        return;
      }

      const isHost = await requireHostForRoom(trimmedRoom, authCtx.decoded.uid, authCtx.idToken, res);
      if (!isHost) return;

      const roomService = getRoomServiceClient();
      if (!roomService) {
        res.status(503).json({ error: 'Live media server credentials are not configured.' });
        return;
      }

      try {
        await roomService.removeParticipant(trimmedRoom, trimmedTarget);
      } catch (err) {
        if (!isLiveKitNotFoundError(err)) throw err;
      }

      res.json({ ok: true, roomName: trimmedRoom, removedUid: trimmedTarget });
    } catch (err) {
      console.error('Remove participant error:', err instanceof Error ? err.message : 'unknown');
      res.status(500).json({ error: 'Could not remove participant from room.' });
    }
  });

  // Host-only: mute or unmute a participant's published track inside the LiveKit room
  app.post('/api/livekit/participants/mute', async (req: Request, res: Response) => {
    try {
      const authCtx = await authenticateRequest(req, res, 'mute_participant', 40, 30);
      if (!authCtx) return;

      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
        res.status(400).json({ error: 'Invalid request body.' });
        return;
      }

      const { roomName, targetUid, trackSid, source, muted } = req.body as Record<string, unknown>;
      if (!isSafeIdentifier(roomName, 128) || !isSafeIdentifier(targetUid, 128) || typeof muted !== 'boolean') {
        res.status(400).json({ error: 'Invalid mute request parameters.' });
        return;
      }
      const trimmedRoom = roomName.trim();
      const trimmedTarget = targetUid.trim();

      const isHost = await requireHostForRoom(trimmedRoom, authCtx.decoded.uid, authCtx.idToken, res);
      if (!isHost) return;

      const roomService = getRoomServiceClient();
      if (!roomService) {
        res.status(503).json({ error: 'Live media server credentials are not configured.' });
        return;
      }

      let resolvedSid = isSafeIdentifier(trackSid, 128) ? trackSid.trim() : '';
      if (!resolvedSid) {
        const wantedSource = typeof source === 'string' ? source.trim().toLowerCase() : 'microphone';
        const participant = await roomService.getParticipant(trimmedRoom, trimmedTarget);
        const matched = (participant.tracks || []).find(
          (t) => mapTrackSourceName(t.source) === wantedSource
        );
        if (!matched?.sid) {
          res.status(404).json({ error: 'Target participant has no matching active track.' });
          return;
        }
        resolvedSid = matched.sid;
      }

      const track = await roomService.mutePublishedTrack(trimmedRoom, trimmedTarget, resolvedSid, muted);
      res.json({
        ok: true,
        roomName: trimmedRoom,
        targetUid: trimmedTarget,
        trackSid: track.sid,
        muted: Boolean(track.muted),
      });
    } catch (err) {
      if (isLiveKitNotFoundError(err)) {
        res.status(404).json({ error: 'Participant or track not found in room.' });
        return;
      }
      console.error('Mute participant error:', err instanceof Error ? err.message : 'unknown');
      res.status(500).json({ error: 'Could not update participant track state.' });
    }
  });

  // Host-only: close the LiveKit room when ending a broadcast so all clients disconnect cleanly
  app.post('/api/livekit/rooms/:roomName/end', async (req: Request, res: Response) => {
    try {
      const authCtx = await authenticateRequest(req, res, 'end_room', 20, 12);
      if (!authCtx) return;

      const roomName = req.params.roomName;
      if (!isSafeIdentifier(roomName, 128)) {
        res.status(400).json({ error: 'Invalid room name.' });
        return;
      }
      const trimmedRoom = roomName.trim();

      const isHost = await requireHostForRoom(trimmedRoom, authCtx.decoded.uid, authCtx.idToken, res);
      if (!isHost) return;

      const roomService = getRoomServiceClient();
      if (!roomService) {
        res.status(503).json({ error: 'Live media server credentials are not configured.' });
        return;
      }

      try {
        await roomService.deleteRoom(trimmedRoom);
      } catch (err) {
        if (!isLiveKitNotFoundError(err)) throw err;
      }

      res.json({ ok: true, roomName: trimmedRoom });
    } catch (err) {
      console.error('End room error:', err instanceof Error ? err.message : 'unknown');
      res.status(500).json({ error: 'Could not close live room.' });
    }
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'custom',
    });

    app.use(vite.middlewares);

    app.use('*', async (req: Request, res: Response, next) => {
      const url = req.originalUrl;
      if (url.startsWith('/api/')) {
        next();
        return;
      }

      try {
        const cleanPath = url.split('?')[0];
        const isControl = cleanPath === '/control.html' || cleanPath === '/control';
        const htmlFile = isControl ? 'control.html' : 'index.html';
        const templatePath = path.resolve(__dirname, htmlFile);
        const template = fs.readFileSync(templatePath, 'utf-8');
        const html = await vite.transformIndexHtml(url, template);
        res.status(200).set({ 'Content-Type': 'text/html; charset=utf-8' }).end(html);
      } catch (e) {
        vite.ssrFixStacktrace(e as Error);
        next(e);
      }
    });
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir, { index: false }));

    app.get(['/control', '/control.html'], (_req: Request, res: Response) => {
      res.sendFile(path.resolve(distDir, 'control.html'));
    });

    app.get('*', (req: Request, res: Response) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'Not found' });
        return;
      }
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`TapCast server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start TapCast server:', err);
  process.exit(1);
});
