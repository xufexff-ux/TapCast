import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import { auth, db } from './firebase';
import { isSafeHttpsUrl, sanitizeText } from './security';
import type {
  ChatWallpaper,
  ConversationDoc,
  DirectMessage,
  DisappearingMode,
  PinnedChatMessage,
  ReplyPreview,
  UserPresence,
} from './types';

export const CHAT_REACTION_EMOJIS = ['❤️', '😂', '😮', '😢', '👍', '🔥'] as const;

export const ACTIVE_WINDOW_MS = 90_000;
export const TYPING_WINDOW_MS = 4_500;

export interface WallpaperPreset {
  id: string;
  label: string;
  styleClass: string;
  backgroundCss: string;
}

export const WALLPAPER_PRESETS: WallpaperPreset[] = [
  {
    id: 'obsidian',
    label: 'Obsidian',
    styleClass: 'bg-[#0A0C10]',
    backgroundCss: 'linear-gradient(180deg, #0A0C10 0%, #0D0F14 100%)',
  },
  {
    id: 'crimson_ember',
    label: 'Crimson Ember',
    styleClass: 'bg-[#17090F]',
    backgroundCss:
      'radial-gradient(circle at 18% 12%, rgba(244,42,94,0.22) 0%, rgba(16,8,14,0) 48%), radial-gradient(circle at 86% 88%, rgba(245,158,11,0.14) 0%, rgba(10,12,16,0) 52%), #0B0B10',
  },
  {
    id: 'ocean_abyss',
    label: 'Ocean Abyss',
    styleClass: 'bg-[#08131D]',
    backgroundCss:
      'radial-gradient(circle at 80% 10%, rgba(29,155,240,0.20) 0%, rgba(8,15,24,0) 46%), radial-gradient(circle at 20% 85%, rgba(14,165,233,0.14) 0%, rgba(8,12,18,0) 52%), #080E16',
  },
  {
    id: 'emerald_night',
    label: 'Forest Night',
    styleClass: 'bg-[#091410]',
    backgroundCss:
      'radial-gradient(circle at 22% 18%, rgba(34,197,94,0.18) 0%, rgba(8,16,12,0) 50%), radial-gradient(circle at 82% 80%, rgba(16,185,129,0.12) 0%, rgba(8,12,10,0) 50%), #080F0C',
  },
  {
    id: 'violet_haze',
    label: 'Violet Haze',
    styleClass: 'bg-[#110C1B]',
    backgroundCss:
      'radial-gradient(circle at 75% 18%, rgba(139,92,246,0.22) 0%, rgba(14,10,22,0) 48%), radial-gradient(circle at 20% 86%, rgba(244,42,94,0.14) 0%, rgba(12,10,18,0) 50%), #0C0913',
  },
  {
    id: 'gold_dusk',
    label: 'Gold Dusk',
    styleClass: 'bg-[#151109]',
    backgroundCss:
      'radial-gradient(circle at 25% 14%, rgba(245,158,11,0.20) 0%, rgba(18,14,8,0) 46%), radial-gradient(circle at 78% 84%, rgba(234,88,12,0.12) 0%, rgba(12,10,8,0) 52%), #0D0B08',
  },
  {
    id: 'blueprint_grid',
    label: 'Studio Grid',
    styleClass: 'bg-[#0A0D12]',
    backgroundCss:
      'linear-gradient(rgba(255,255,255,0.03) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.03) 1px, transparent 1px), #0A0D12',
  },
  {
    id: 'graphite_dot',
    label: 'Soft Dots',
    styleClass: 'bg-[#0B0D12]',
    backgroundCss:
      'radial-gradient(rgba(255,255,255,0.07) 1px, transparent 1px), #0B0D12',
  },
];

export function getWallpaperBackgroundCss(wallpaper?: ChatWallpaper): {
  backgroundImage?: string;
  backgroundColor?: string;
  backgroundSize?: string;
  backgroundPosition?: string;
  isCustomImage: boolean;
} {
  if (
    wallpaper?.type === 'image' &&
    isSafeHttpsUrl(wallpaper.value, false) &&
    !/["'()\\]/.test(wallpaper.value)
  ) {
    return {
      backgroundImage: `url("${wallpaper.value}")`,
      backgroundSize: 'cover',
      backgroundPosition: 'center',
      isCustomImage: true,
    };
  }
  const preset =
    WALLPAPER_PRESETS.find((p) => p.id === wallpaper?.value) || WALLPAPER_PRESETS[0];
  if (preset.id === 'blueprint_grid') {
    return {
      backgroundImage: preset.backgroundCss,
      backgroundSize: '28px 28px',
      backgroundColor: '#0A0D12',
      isCustomImage: false,
    };
  }
  if (preset.id === 'graphite_dot') {
    return {
      backgroundImage: preset.backgroundCss,
      backgroundSize: '22px 22px',
      backgroundColor: '#0B0D12',
      isCustomImage: false,
    };
  }
  return {
    backgroundImage: preset.backgroundCss,
    backgroundColor: '#0A0C10',
    isCustomImage: false,
  };
}

function toMs(value: unknown): number {
  if (!value) return 0;
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'string') {
    const asNum = Number(value);
    if (Number.isFinite(asNum) && asNum > 0) return asNum;
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (typeof value === 'object' && value !== null) {
    if ('toMillis' in value && typeof (value as Timestamp).toMillis === 'function') {
      return (value as Timestamp).toMillis();
    }
    if ('seconds' in value) {
      return Number((value as { seconds: number }).seconds) * 1000;
    }
    if ('_seconds' in value) {
      return Number((value as { _seconds: number })._seconds) * 1000;
    }
  }
  return 0;
}

export function getConversationId(uidA: string, uidB: string): string {
  return [uidA.trim(), uidB.trim()].sort().join('_');
}

function mapStringRecord(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string') out[k] = v;
  }
  return out;
}

function mapNumberRecord(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const n = Number(v);
    if (Number.isFinite(n)) out[k] = n;
  }
  return out;
}

function mapConversation(id: string, raw: Record<string, unknown>): ConversationDoc {
  const wpRaw = (raw.wallpaper as Record<string, unknown> | undefined) || {};
  const wallpaper: ChatWallpaper =
    wpRaw.type === 'image' && typeof wpRaw.value === 'string' && isSafeHttpsUrl(wpRaw.value, false)
      ? { type: 'image', value: wpRaw.value }
      : {
          type: 'preset',
          value: typeof wpRaw.value === 'string' && wpRaw.value ? wpRaw.value : 'obsidian',
        };

  const mutedRaw = (raw.mutedBy as Record<string, unknown> | undefined) || {};
  const mutedBy: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(mutedRaw)) {
    mutedBy[k] = Boolean(v);
  }

  const pinRaw = raw.pinnedMessage as Record<string, unknown> | null | undefined;
  const pinnedMessage: PinnedChatMessage | null =
    pinRaw && typeof pinRaw === 'object' && typeof pinRaw.id === 'string' && typeof pinRaw.text === 'string'
      ? {
          id: pinRaw.id,
          text: pinRaw.text,
          senderUid: String(pinRaw.senderUid || ''),
          pinnedByUid: String(pinRaw.pinnedByUid || ''),
          pinnedAtMs: Number(pinRaw.pinnedAtMs || 0),
        }
      : null;

  const rawDis = raw.disappearingMode;
  const disappearingMode: DisappearingMode =
    rawDis === '24h' || rawDis === '7d' ? rawDis : 'off';

  const rawParticipants = Array.isArray(raw.participants)
    ? raw.participants.map(String)
    : Array.isArray(raw.memberIds)
      ? raw.memberIds.map(String)
      : Array.isArray(raw.users)
        ? raw.users.map(String)
        : id.includes('_')
          ? id.split('_').filter(Boolean)
          : [];

  const lastMessageAtMs = Number(
    raw.lastMessageAtMs ||
      toMs(raw.lastMessageAt) ||
      toMs(raw.lastMessageTimestamp) ||
      toMs(raw.timestamp) ||
      0
  );
  const updatedAtMs = Number(
    raw.updatedAtMs || toMs(raw.updatedAt) || lastMessageAtMs || 0
  );

  return {
    id,
    participants: rawParticipants,
    lastMessageText: String(
      raw.lastMessageText ?? raw.lastMessage ?? raw.previewText ?? ''
    ),
    lastMessageSenderUid: String(
      raw.lastMessageSenderUid ?? raw.lastSenderUid ?? raw.senderUid ?? ''
    ),
    lastMessageAtMs: lastMessageAtMs || updatedAtMs,
    lastReadAtMs: mapNumberRecord(raw.lastReadAtMs),
    typingAtMs: mapNumberRecord(raw.typingAtMs),
    nicknames: mapStringRecord(raw.nicknames),
    mutedBy,
    clearedAtMs: mapNumberRecord(raw.clearedAtMs),
    disappearingMode,
    pinnedMessage,
    wallpaper,
    updatedAtMs,
  };
}

function mapDirectMessage(conversationId: string, id: string, raw: Record<string, unknown>): DirectMessage {
  const replyRaw = raw.replyTo as Record<string, unknown> | null | undefined;
  const replyTo: ReplyPreview | null =
    replyRaw && typeof replyRaw === 'object' && typeof replyRaw.id === 'string'
      ? {
          id: replyRaw.id,
          senderUid: String(replyRaw.senderUid || ''),
          text: String(replyRaw.text || ''),
        }
      : null;

  return {
    id,
    conversationId,
    senderUid: String(raw.senderUid || ''),
    text: String(raw.text || ''),
    kind: raw.kind === 'system' ? 'system' : 'text',
    unsent: raw.unsent === true,
    replyTo,
    clientSeq: Number(raw.clientSeq || 0),
    createdAtMs: Number(raw.createdAtMs || toMs(raw.createdAt) || 0),
    reactions: mapStringRecord(raw.reactions),
  };
}

// ============================================================
// PRESENCE (ACTIVE STATUS BUBBLE BADGE)
// ============================================================

export function startPresenceHeartbeat(uid: string): () => void {
  if (!uid) return () => {};
  const presenceRef = doc(db, 'userPresence', uid);

  const writePresence = (online: boolean) => {
    void setDoc(
      presenceRef,
      {
        uid,
        online,
        lastActiveAtMs: Date.now(),
        lastActiveAt: serverTimestamp(),
      },
      { merge: true }
    ).catch(() => {});
  };

  writePresence(true);
  const timer = window.setInterval(() => {
    if (document.visibilityState !== 'hidden') {
      writePresence(true);
    }
  }, 30_000);

  const handleVisibility = () => {
    writePresence(document.visibilityState !== 'hidden');
  };
  const handleHide = () => {
    writePresence(false);
  };

  document.addEventListener('visibilitychange', handleVisibility);
  window.addEventListener('pagehide', handleHide);
  window.addEventListener('beforeunload', handleHide);

  return () => {
    window.clearInterval(timer);
    document.removeEventListener('visibilitychange', handleVisibility);
    window.removeEventListener('pagehide', handleHide);
    window.removeEventListener('beforeunload', handleHide);
    writePresence(false);
  };
}

export function observeAllPresence(cb: (map: Record<string, UserPresence>) => void): Unsubscribe {
  const q = query(collection(db, 'userPresence'), limit(300));
  return onSnapshot(
    q,
    (snap) => {
      const map: Record<string, UserPresence> = {};
      snap.forEach((d) => {
        const raw = d.data() as Record<string, unknown>;
        map[d.id] = {
          uid: d.id,
          online: raw.online === true,
          lastActiveAtMs: Number(raw.lastActiveAtMs || toMs(raw.lastActiveAt) || 0),
        };
      });
      cb(map);
    },
    () => cb({})
  );
}

export function isPresenceActive(presence?: UserPresence | null, now = Date.now()): boolean {
  if (!presence) return false;
  return presence.online && now - presence.lastActiveAtMs < ACTIVE_WINDOW_MS;
}

export function formatActiveStatus(presence?: UserPresence | null, now = Date.now()): string {
  if (!presence || !presence.lastActiveAtMs) return 'Offline';
  if (isPresenceActive(presence, now)) return 'Active now';
  const diffMin = Math.max(1, Math.floor((now - presence.lastActiveAtMs) / 60_000));
  if (diffMin < 60) return `Active ${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `Active ${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `Active ${diffDay}d ago`;
}

// ============================================================
// BLOCKING SYSTEM
// ============================================================

export interface BlockState {
  blockedByMe: Set<string>;
  blockedMe: Set<string>;
}

export function observeUserBlocks(myUid: string, cb: (state: BlockState) => void): Unsubscribe {
  if (!myUid) {
    cb({ blockedByMe: new Set(), blockedMe: new Set() });
    return () => {};
  }
  let blockedByMe = new Set<string>();
  let blockedMe = new Set<string>();
  const emit = () => cb({ blockedByMe: new Set(blockedByMe), blockedMe: new Set(blockedMe) });

  const u1 = onSnapshot(
    query(collection(db, 'userBlocks'), where('blockerUid', '==', myUid)),
    (snap) => {
      const next = new Set<string>();
      snap.forEach((d) => {
        const t = String(d.data().blockedUid || '');
        if (t) next.add(t);
      });
      blockedByMe = next;
      emit();
    },
    () => {}
  );

  const u2 = onSnapshot(
    query(collection(db, 'userBlocks'), where('blockedUid', '==', myUid)),
    (snap) => {
      const next = new Set<string>();
      snap.forEach((d) => {
        const b = String(d.data().blockerUid || '');
        if (b) next.add(b);
      });
      blockedMe = next;
      emit();
    },
    () => {}
  );

  return () => {
    u1();
    u2();
  };
}

export async function blockUserAccount(blockerUid: string, blockedUid: string): Promise<void> {
  if (!blockerUid || !blockedUid || blockerUid === blockedUid) return;
  await setDoc(doc(db, 'userBlocks', `${blockerUid}_${blockedUid}`), {
    blockerUid,
    blockedUid,
    createdAt: serverTimestamp(),
  });
}

export async function unblockUserAccount(blockerUid: string, blockedUid: string): Promise<void> {
  if (!blockerUid || !blockedUid) return;
  await deleteDoc(doc(db, 'userBlocks', `${blockerUid}_${blockedUid}`));
}

// ============================================================
// CONVERSATIONS & MESSAGES
// ============================================================

let localSeqCounter = 0;
function nextClientSeq(): number {
  localSeqCounter += 1;
  return localSeqCounter;
}

function convCacheKey(uid: string): string {
  return `tapcast_recent_chats_v1_${uid}`;
}

export function readCachedConversations(myUid: string): ConversationDoc[] {
  if (!myUid) return [];
  try {
    const raw = window.localStorage.getItem(convCacheKey(myUid));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (c): c is ConversationDoc =>
        Boolean(c) && typeof c.id === 'string' && Array.isArray(c.participants)
    );
  } catch {
    return [];
  }
}

export function writeCachedConversations(myUid: string, list: ConversationDoc[]): void {
  if (!myUid) return;
  try {
    window.localStorage.setItem(convCacheKey(myUid), JSON.stringify(list.slice(0, 100)));
  } catch {
    // ignore storage quota errors
  }
}

export function sortConversationsByRecency(list: ConversationDoc[]): ConversationDoc[] {
  return [...list].sort(
    (a, b) =>
      Math.max(b.lastMessageAtMs, b.updatedAtMs) -
      Math.max(a.lastMessageAtMs, a.updatedAtMs)
  );
}

export function mergeConversationLists(
  base: ConversationDoc[],
  incoming: ConversationDoc[]
): ConversationDoc[] {
  const byId = new Map<string, ConversationDoc>();
  for (const c of base) {
    if (c && c.id) byId.set(c.id, c);
  }
  for (const remote of incoming) {
    if (!remote || !remote.id) continue;
    const local = byId.get(remote.id);
    if (!local) {
      byId.set(remote.id, remote);
      continue;
    }
    const remoteTs = Math.max(remote.lastMessageAtMs, remote.updatedAtMs);
    const localTs = Math.max(local.lastMessageAtMs, local.updatedAtMs);
    const mergedParticipants = remote.participants.length ? remote.participants : local.participants;
    if (remoteTs >= localTs) {
      byId.set(remote.id, {
        ...remote,
        participants: mergedParticipants,
        lastMessageText: remote.lastMessageText || local.lastMessageText,
        lastMessageSenderUid: remote.lastMessageSenderUid || local.lastMessageSenderUid,
        lastMessageAtMs: Math.max(remote.lastMessageAtMs, local.lastMessageAtMs),
        nicknames: Object.keys(remote.nicknames).length ? remote.nicknames : local.nicknames,
      });
    } else {
      byId.set(remote.id, {
        ...local,
        participants: mergedParticipants,
        lastMessageText: local.lastMessageText || remote.lastMessageText,
        lastMessageSenderUid: local.lastMessageSenderUid || remote.lastMessageSenderUid,
        lastMessageAtMs: Math.max(local.lastMessageAtMs, remote.lastMessageAtMs),
        nicknames: Object.keys(remote.nicknames).length ? remote.nicknames : local.nicknames,
        wallpaper: remote.wallpaper || local.wallpaper,
      });
    }
  }
  return sortConversationsByRecency(Array.from(byId.values()));
}

function getFirestoreErrorCode(err: unknown): string {
  return typeof err === 'object' && err !== null && 'code' in err
    ? String((err as { code: unknown }).code)
    : '';
}

function formatSyncError(code: string): string {
  if (code === 'permission-denied') {
    return 'Firebase rules blocked reading recent chats (permission-denied). Publish the latest firestore.rules for conversations.';
  }
  if (code === 'unauthenticated') {
    return 'Your Firebase session expired. Please sign in again to sync chats.';
  }
  if (code === 'unavailable') {
    return 'Could not reach Firebase right now. Check your internet and tap Retry.';
  }
  if (code === 'failed-precondition') {
    return 'Firestore index or query condition failed while loading recent chats.';
  }
  return 'Could not sync recent chats from Firebase right now.';
}

async function hydrateLatestMessagePreview(conv: ConversationDoc): Promise<ConversationDoc> {
  if (conv.lastMessageText && conv.lastMessageAtMs > 0) return conv;
  try {
    const snap = await getDocs(
      query(collection(db, 'conversations', conv.id, 'messages'), limit(30))
    );
    if (snap.empty) return conv;
    let latest: DirectMessage | null = null;
    snap.forEach((d) => {
      const m = mapDirectMessage(conv.id, d.id, d.data() as Record<string, unknown>);
      if (m.kind === 'system') return;
      if (!latest || m.createdAtMs >= latest.createdAtMs) {
        latest = m;
      }
    });
    if (!latest) return conv;
    const found = latest as DirectMessage;
    return {
      ...conv,
      lastMessageText: conv.lastMessageText || (found.unsent ? 'Message unsent' : found.text.slice(0, 140)),
      lastMessageSenderUid: conv.lastMessageSenderUid || found.senderUid,
      lastMessageAtMs: Math.max(conv.lastMessageAtMs, found.createdAtMs),
      updatedAtMs: Math.max(conv.updatedAtMs, found.createdAtMs),
    };
  } catch {
    return conv;
  }
}

export interface SyncConversationsResult {
  conversations: ConversationDoc[];
  error: string | null;
  source: 'firestore' | 'fallback' | 'empty';
}

export async function syncMyConversationsFromFirebase(
  myUid: string,
  knownPeerUids: string[] = []
): Promise<SyncConversationsResult> {
  const realUid = auth.currentUser?.uid || myUid;
  if (!realUid) {
    return { conversations: [], error: null, source: 'empty' };
  }

  const found = new Map<string, ConversationDoc>();
  let primaryErrorCode = '';
  let source: SyncConversationsResult['source'] = 'empty';

  const runParticipantQuery = async (field: string): Promise<boolean> => {
    const q = query(
      collection(db, 'conversations'),
      where(field, 'array-contains', realUid),
      limit(200)
    );
    const snap = await getDocs(q);
    snap.forEach((d) => {
      const mapped = mapConversation(d.id, d.data() as Record<string, unknown>);
      if (!mapped.participants.includes(realUid) && d.id.includes('_')) {
        mapped.participants = d.id.split('_').filter(Boolean);
      }
      found.set(d.id, mapped);
    });
    return !snap.empty;
  };

  // 1. Primary Firestore query (Web + Android standard `participants`)
  try {
    await runParticipantQuery('participants');
    if (found.size > 0) source = 'firestore';
  } catch (err) {
    let code = getFirestoreErrorCode(err);
    if (code === 'permission-denied' || code === 'unauthenticated') {
      await auth.currentUser?.getIdToken(true).catch(() => {});
      try {
        await runParticipantQuery('participants');
        if (found.size > 0) source = 'firestore';
      } catch (retryErr) {
        code = getFirestoreErrorCode(retryErr) || code;
        primaryErrorCode = code;
      }
    } else {
      primaryErrorCode = code || 'unknown';
    }
  }

  // 2. Try alternate Android participant field names if primary returned nothing
  if (found.size === 0) {
    const altFields = ['memberIds', 'users', 'participantIds', 'userIds'];
    const altResults = await Promise.allSettled(altFields.map((f) => runParticipantQuery(f)));
    if (altResults.some((r) => r.status === 'fulfilled' && r.value)) {
      source = 'fallback';
      primaryErrorCode = '';
    }
  }

  // 3. Direct getDoc probe for deterministic conversation IDs when list query returned nothing
  if (found.size === 0 && knownPeerUids.length > 0) {
    const candidatePeers = Array.from(
      new Set(knownPeerUids.filter((id) => Boolean(id) && id !== realUid))
    ).slice(0, 60);

    const probeOne = async (convId: string, peerUid: string) => {
      try {
        const snap = await getDoc(doc(db, 'conversations', convId));
        if (snap.exists()) {
          const mapped = mapConversation(snap.id, snap.data() as Record<string, unknown>);
          if (!mapped.participants.length) {
            mapped.participants = [realUid, peerUid].sort();
          }
          found.set(snap.id, mapped);
        }
      } catch {
        // Ignore missing/unreadable pair docs
      }
    };

    const batchSize = 12;
    for (let i = 0; i < candidatePeers.length; i += batchSize) {
      const batch = candidatePeers.slice(i, i + batchSize);
      await Promise.all(
        batch.map(async (peerUid) => {
          const sortedId = getConversationId(realUid, peerUid);
          await probeOne(sortedId, peerUid);
          if (!found.has(sortedId) && primaryErrorCode) {
            // Also try unsorted legacy Android ordering only if list query failed
            const a = `${realUid}_${peerUid}`;
            const b = `${peerUid}_${realUid}`;
            if (a !== sortedId) await probeOne(a, peerUid);
            if (b !== sortedId && !found.has(a)) await probeOne(b, peerUid);
          }
        })
      );
    }
    if (found.size > 0) {
      source = 'fallback';
      primaryErrorCode = '';
    }
  }

  // 4. Hydrate previews for conversations missing lastMessageText / lastMessageAtMs
  const rawList = Array.from(found.values());
  const needsPreview = rawList.filter((c) => !c.lastMessageText || !c.lastMessageAtMs).slice(0, 25);
  if (needsPreview.length > 0) {
    const hydrated = await Promise.all(needsPreview.map((c) => hydrateLatestMessagePreview(c)));
    for (const h of hydrated) {
      found.set(h.id, h);
    }
  }

  const finalSorted = sortConversationsByRecency(Array.from(found.values()));
  if (finalSorted.length > 0) {
    writeCachedConversations(realUid, finalSorted);
  }

  return {
    conversations: finalSorted,
    error: primaryErrorCode ? formatSyncError(primaryErrorCode) : null,
    source,
  };
}

export function observeMyConversations(
  myUid: string,
  cb: (list: ConversationDoc[]) => void,
  onError?: (errMessage: string | null) => void
): Unsubscribe {
  if (!myUid) {
    cb([]);
    onError?.(null);
    return () => {};
  }

  // Emit cached recent chats right away so the list never flashes empty
  const cached = readCachedConversations(myUid);
  if (cached.length > 0) {
    cb(cached);
  }

  let active = true;
  let retryCount = 0;
  let retryTimer: number | null = null;
  let currentUnsub: Unsubscribe | null = null;

  const subscribe = () => {
    if (!active) return;
    const realUid = auth.currentUser?.uid || myUid;
    const q = query(
      collection(db, 'conversations'),
      where('participants', 'array-contains', realUid),
      limit(200)
    );
    currentUnsub = onSnapshot(
      q,
      (snap) => {
        if (!active) return;
        retryCount = 0;
        onError?.(null);
        // Never wipe cached recent chats with an empty initial offline-cache snapshot
        if (snap.empty && snap.metadata.fromCache && cached.length > 0) {
          return;
        }
        const items: ConversationDoc[] = [];
        snap.forEach((d) => {
          items.push(mapConversation(d.id, d.data() as Record<string, unknown>));
        });
        const sorted = sortConversationsByRecency(items);
        if (sorted.length > 0) {
          writeCachedConversations(realUid, sorted);
        }
        cb(sorted);
      },
      (err) => {
        if (!active) return;
        const code = getFirestoreErrorCode(err);
        console.warn('observeMyConversations error:', code || err);
        // Never wipe already-loaded/cached recent chats on transient errors
        if (
          (code === 'permission-denied' || code === 'unauthenticated' || code === 'unavailable') &&
          retryCount < 3
        ) {
          retryCount += 1;
          void (async () => {
            if (code === 'permission-denied' || code === 'unauthenticated') {
              await auth.currentUser?.getIdToken(true).catch(() => {});
            }
            if (!active) return;
            retryTimer = window.setTimeout(() => {
              if (!active) return;
              currentUnsub?.();
              subscribe();
            }, 1000 * retryCount);
          })();
        } else {
          onError?.(formatSyncError(code));
        }
      }
    );
  };

  subscribe();

  return () => {
    active = false;
    if (retryTimer) window.clearTimeout(retryTimer);
    currentUnsub?.();
  };
}

export function observeConversationMessages(
  conversationId: string,
  cb: (messages: DirectMessage[]) => void
): Unsubscribe {
  if (!conversationId) {
    cb([]);
    return () => {};
  }
  // Query without orderBy('createdAtMs') so Android messages using only `createdAt`
  // AND conversations over 200 messages never silently disappear.
  const q = query(collection(db, 'conversations', conversationId, 'messages'), limit(300));
  return onSnapshot(
    q,
    (snap) => {
      const items: DirectMessage[] = [];
      const seenIds = new Set<string>();
      snap.forEach((d) => {
        if (seenIds.has(d.id)) return;
        seenIds.add(d.id);
        items.push(mapDirectMessage(conversationId, d.id, d.data() as Record<string, unknown>));
      });
      // Deterministic chronological sort: pending serverTimestamp (0) stays at the bottom
      items.sort((a, b) => {
        const at = a.createdAtMs > 0 ? a.createdAtMs : Number.MAX_SAFE_INTEGER;
        const bt = b.createdAtMs > 0 ? b.createdAtMs : Number.MAX_SAFE_INTEGER;
        if (at !== bt) return at - bt;
        if (a.clientSeq !== b.clientSeq) return a.clientSeq - b.clientSeq;
        return a.id.localeCompare(b.id);
      });
      cb(items.slice(-200));
    },
    (err) => {
      console.warn('observeConversationMessages error:', err);
    }
  );
}

export async function ensureConversation(myUid: string, peerUid: string): Promise<string> {
  const realMyUid = auth.currentUser?.uid || myUid;
  if (!realMyUid || !peerUid || realMyUid === peerUid) {
    throw new Error('Cannot start a conversation with yourself.');
  }
  const convId = getConversationId(realMyUid, peerUid);
  const convRef = doc(db, 'conversations', convId);
  const snap = await getDoc(convRef).catch(() => null);
  if (!snap || !snap.exists()) {
    const now = Date.now();
    await setDoc(
      convRef,
      {
        participants: [realMyUid, peerUid].sort(),
        lastMessageText: '',
        lastMessageSenderUid: '',
        lastMessageAtMs: 0,
        lastReadAtMs: {
          [realMyUid]: now,
          [peerUid]: 0,
        },
        typingAtMs: {
          [realMyUid]: 0,
          [peerUid]: 0,
        },
        nicknames: {},
        wallpaper: { type: 'preset', value: 'obsidian' },
        updatedAtMs: now,
        updatedAt: serverTimestamp(),
        createdAt: serverTimestamp(),
      },
      { merge: true }
    ).catch((err) => {
      // Ignore permission-denied if the conversation already exists with unsorted participants
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code: unknown }).code)
          : '';
      if (code !== 'permission-denied') throw err;
    });
  }
  return convId;
}

const inFlightSendKeys = new Set<string>();
const recentMessageMap = new Map<string, { text: string; at: number }>();

export async function sendDirectMessage(
  conversationId: string,
  senderUid: string,
  peerUid: string,
  rawText: string,
  explicitClientMsgId?: string,
  replyTo?: ReplyPreview | null
): Promise<DirectMessage> {
  const clean = sanitizeText(rawText, 1200);
  if (!clean) throw new Error('Message cannot be empty.');
  const realSenderUid = auth.currentUser?.uid || senderUid;

  const sendLockKey = `${conversationId}:${realSenderUid}`;
  if (inFlightSendKeys.has(sendLockKey)) {
    throw new Error('Sending previous message…');
  }

  // Exact back-to-back duplicate prevention (3-second window)
  const norm = clean.toLowerCase().replace(/\s+/g, ' ');
  const now = Date.now();
  const prev = recentMessageMap.get(sendLockKey);
  if (prev && prev.text === norm && now - prev.at < 3000) {
    throw new Error('Duplicate message prevented.');
  }

  inFlightSendKeys.add(sendLockKey);
  const seq = nextClientSeq();
  const rand = Math.random().toString(36).slice(2, 7);
  const msgId = explicitClientMsgId || `${realSenderUid.slice(0, 8)}_${now}_${seq}_${rand}`;

  try {
    const convRef = doc(db, 'conversations', conversationId);
    const msgRef = doc(db, 'conversations', conversationId, 'messages', msgId);

    // 1. Create conversation doc only if missing (never overwrite Android's participants order)
    const convSnap = await getDoc(convRef).catch(() => null);
    if (!convSnap || !convSnap.exists()) {
      await setDoc(
        convRef,
        {
          participants: [realSenderUid, peerUid].sort(),
          lastMessageText: '',
          lastMessageSenderUid: '',
          lastMessageAtMs: 0,
          lastReadAtMs: { [realSenderUid]: now, [peerUid]: 0 },
          typingAtMs: { [realSenderUid]: 0, [peerUid]: 0 },
          nicknames: {},
          wallpaper: { type: 'preset', value: 'obsidian' },
          updatedAtMs: now,
          updatedAt: serverTimestamp(),
          createdAt: serverTimestamp(),
        },
        { merge: true }
      ).catch(() => {});
    }

    const cleanReply: ReplyPreview | null = replyTo
      ? {
          id: replyTo.id,
          senderUid: replyTo.senderUid,
          text: sanitizeText(replyTo.text, 140),
        }
      : null;

    // 2. Write message FIRST (retry once with refreshed token if needed)
    const msgPayload = {
      senderUid: realSenderUid,
      text: clean,
      kind: 'text',
      unsent: false,
      ...(cleanReply ? { replyTo: cleanReply } : {}),
      clientSeq: seq,
      createdAtMs: now,
      createdAt: serverTimestamp(),
      reactions: {},
    };

    try {
      await setDoc(msgRef, msgPayload);
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code: unknown }).code)
          : '';
      if (code === 'permission-denied' || code === 'unauthenticated') {
        await auth.currentUser?.getIdToken(true).catch(() => {});
        await setDoc(msgRef, msgPayload);
      } else {
        throw err;
      }
    }

    // 3. Only after message succeeds, update conversation summary WITHOUT touching participants
    await updateDoc(convRef, {
      lastMessageText: clean.slice(0, 140),
      lastMessageSenderUid: realSenderUid,
      lastMessageAtMs: now,
      lastMessageAt: serverTimestamp(),
      [`lastReadAtMs.${realSenderUid}`]: now,
      [`typingAtMs.${realSenderUid}`]: 0,
      updatedAtMs: now,
      updatedAt: serverTimestamp(),
    }).catch(() => {});

    recentMessageMap.set(sendLockKey, { text: norm, at: now });

    return {
      id: msgId,
      conversationId,
      senderUid: realSenderUid,
      text: clean,
      kind: 'text',
      unsent: false,
      replyTo: cleanReply,
      clientSeq: seq,
      createdAtMs: now,
      reactions: {},
    };
  } finally {
    inFlightSendKeys.delete(sendLockKey);
  }
}

async function addSystemNotice(
  conversationId: string,
  senderUid: string,
  text: string
): Promise<void> {
  const now = Date.now();
  const seq = nextClientSeq();
  const msgId = `sys_${now}_${seq}_${Math.random().toString(36).slice(2, 6)}`;
  await setDoc(doc(db, 'conversations', conversationId, 'messages', msgId), {
    senderUid,
    text: sanitizeText(text, 200),
    kind: 'system',
    clientSeq: seq,
    createdAtMs: now,
    createdAt: serverTimestamp(),
    reactions: {},
  }).catch(() => {});
}

export async function markConversationRead(
  conversationId: string,
  uid: string,
  readAtMs = Date.now()
): Promise<void> {
  if (!conversationId || !uid) return;
  await updateDoc(doc(db, 'conversations', conversationId), {
    [`lastReadAtMs.${uid}`]: readAtMs,
  }).catch(() => {});
}

export async function setConversationTyping(
  conversationId: string,
  uid: string,
  isTyping: boolean
): Promise<void> {
  if (!conversationId || !uid) return;
  await updateDoc(doc(db, 'conversations', conversationId), {
    [`typingAtMs.${uid}`]: isTyping ? Date.now() : 0,
  }).catch(() => {});
}

export async function toggleMessageReaction(
  conversationId: string,
  messageId: string,
  uid: string,
  emoji: string,
  currentEmoji?: string
): Promise<void> {
  if (!conversationId || !messageId || !uid) return;
  const msgRef = doc(db, 'conversations', conversationId, 'messages', messageId);
  const nextVal = currentEmoji === emoji ? '' : emoji;
  await updateDoc(msgRef, {
    [`reactions.${uid}`]: nextVal,
  });
}

export async function setConversationNickname(
  conversationId: string,
  actorUid: string,
  actorLabel: string,
  targetUid: string,
  targetDefaultName: string,
  rawNickname: string
): Promise<void> {
  const clean = sanitizeText(rawNickname, 32);
  await updateDoc(doc(db, 'conversations', conversationId), {
    [`nicknames.${targetUid}`]: clean,
    updatedAtMs: Date.now(),
    updatedAt: serverTimestamp(),
  });
  const notice = clean
    ? targetUid === actorUid
      ? `${actorLabel} set their nickname to "${clean}"`
      : `${actorLabel} set ${targetDefaultName}'s nickname to "${clean}"`
    : targetUid === actorUid
      ? `${actorLabel} cleared their nickname`
      : `${actorLabel} cleared ${targetDefaultName}'s nickname`;
  await addSystemNotice(conversationId, actorUid, notice);
}

export async function setConversationWallpaper(
  conversationId: string,
  actorUid: string,
  actorLabel: string,
  wallpaper: ChatWallpaper,
  label?: string
): Promise<void> {
  if (wallpaper.type === 'image' && !isSafeHttpsUrl(wallpaper.value, false)) {
    throw new Error('Invalid wallpaper image link.');
  }
  await updateDoc(doc(db, 'conversations', conversationId), {
    wallpaper,
    updatedAtMs: Date.now(),
    updatedAt: serverTimestamp(),
  });
  await addSystemNotice(
    conversationId,
    actorUid,
    label
      ? `${actorLabel} changed the chat wallpaper to ${label}`
      : `${actorLabel} changed the chat wallpaper`
  );
}

export async function unsendDirectMessage(
  conversationId: string,
  messageId: string,
  isLatestInConversation: boolean
): Promise<void> {
  if (!conversationId || !messageId) return;
  await updateDoc(doc(db, 'conversations', conversationId, 'messages', messageId), {
    text: 'This message was unsent',
    unsent: true,
  });
  if (isLatestInConversation) {
    await updateDoc(doc(db, 'conversations', conversationId), {
      lastMessageText: 'Message unsent',
      updatedAtMs: Date.now(),
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  }
}

export async function pinConversationMessage(
  conversationId: string,
  actorUid: string,
  actorLabel: string,
  msg: DirectMessage | null
): Promise<void> {
  if (!conversationId) return;
  const pinnedMessage: PinnedChatMessage | null = msg
    ? {
        id: msg.id,
        text: sanitizeText(msg.text, 160),
        senderUid: msg.senderUid,
        pinnedByUid: actorUid,
        pinnedAtMs: Date.now(),
      }
    : null;
  await updateDoc(doc(db, 'conversations', conversationId), {
    pinnedMessage,
    updatedAtMs: Date.now(),
    updatedAt: serverTimestamp(),
  });
  await addSystemNotice(
    conversationId,
    actorUid,
    msg ? `${actorLabel} pinned a message` : `${actorLabel} unpinned the message`
  );
}

export async function setConversationMuted(
  conversationId: string,
  uid: string,
  muted: boolean
): Promise<void> {
  if (!conversationId || !uid) return;
  await updateDoc(doc(db, 'conversations', conversationId), {
    [`mutedBy.${uid}`]: muted,
    updatedAtMs: Date.now(),
    updatedAt: serverTimestamp(),
  });
}

export function getDisappearingMs(mode?: DisappearingMode): number {
  if (mode === '24h') return 24 * 60 * 60 * 1000;
  if (mode === '7d') return 7 * 24 * 60 * 60 * 1000;
  return 0;
}

export async function clearConversationForMe(
  conversationId: string,
  uid: string
): Promise<void> {
  if (!conversationId || !uid) return;
  await updateDoc(doc(db, 'conversations', conversationId), {
    [`clearedAtMs.${uid}`]: Date.now(),
    updatedAtMs: Date.now(),
    updatedAt: serverTimestamp(),
  });
}

export async function setConversationDisappearingMode(
  conversationId: string,
  actorUid: string,
  actorLabel: string,
  mode: DisappearingMode
): Promise<void> {
  if (!conversationId) return;
  await updateDoc(doc(db, 'conversations', conversationId), {
    disappearingMode: mode,
    updatedAtMs: Date.now(),
    updatedAt: serverTimestamp(),
  });
  const label =
    mode === '24h'
      ? 'after 24 hours'
      : mode === '7d'
        ? 'after 7 days'
        : 'off';
  await addSystemNotice(
    conversationId,
    actorUid,
    mode === 'off'
      ? `${actorLabel} turned off disappearing messages`
      : `${actorLabel} set messages to disappear ${label}`
  );
}

export function isConversationUnread(conv: ConversationDoc, myUid: string): boolean {
  if (!conv.lastMessageAtMs || conv.lastMessageSenderUid === myUid) return false;
  const myRead = Math.max(conv.lastReadAtMs[myUid] || 0, conv.clearedAtMs?.[myUid] || 0);
  return conv.lastMessageAtMs > myRead;
}

export function formatMessageClock(ms: number): string {
  if (!ms) return '';
  return new Date(ms).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function formatMessageDateLabel(ms: number): string {
  if (!ms) return '';
  const target = new Date(ms);
  const now = new Date();
  const sameDay =
    target.getFullYear() === now.getFullYear() &&
    target.getMonth() === now.getMonth() &&
    target.getDate() === now.getDate();
  if (sameDay) return 'Today';
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (
    target.getFullYear() === yesterday.getFullYear() &&
    target.getMonth() === yesterday.getMonth() &&
    target.getDate() === yesterday.getDate()
  ) {
    return 'Yesterday';
  }
  return target.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: target.getFullYear() !== now.getFullYear() ? 'numeric' : undefined,
  });
}
