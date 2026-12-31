import {
  addDoc,
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  EmailAuthProvider,
  GoogleAuthProvider,
  deleteUser,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  type User,
} from 'firebase/auth';
import { auth, db } from './firebase';
import {
  DEFAULT_GIFTS,
  FREE_DAILY_LIVE_SECONDS,
  MAX_CO_HOSTS,
  TERMS_VERSION,
  getNepalDateKey,
} from './constants';
import {
  assertNotDuplicateSpam,
  assertRateLimit,
  isSafeHttpsUrl,
  sanitizeText,
} from './security';
import type {
  ActivationRequest,
  AppNotification,
  CreatorEarning,
  DepositRequest,
  FeedPost,
  GiftConfig,
  GiftSendResult,
  GuestRequest,
  HostEarningsNotification,
  NotificationType,
  PostComment,
  PublicProfile,
  StreamDoc,
  StreamMessage,
  StreamViewer,
  StreamOrientation,
  UserDoc,
  WalletDoc,
  WalletTransaction,
  WithdrawalRequest,
} from './types';

function toMs(value: unknown): number {
  if (!value) return 0;
  if (typeof value === 'number') return value;
  if (typeof value === 'object' && value !== null && 'toMillis' in value) {
    return (value as Timestamp).toMillis();
  }
  if (typeof value === 'object' && value !== null && 'seconds' in value) {
    return Number((value as { seconds: number }).seconds) * 1000;
  }
  return 0;
}

function slugUsername(raw: string, fallbackSuffix: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '')
    .slice(0, 18);
  if (cleaned.length >= 3) return cleaned;
  return `user_${fallbackSuffix.slice(0, 6).toLowerCase()}`;
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out`)), ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function extractErrCode(err: unknown): string {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    return String((err as { code: unknown }).code);
  }
  return '';
}

function pickNonEmpty(...values: unknown[]): string {
  for (const v of values) {
    if (typeof v === 'string' && v.trim().length > 0) return v.trim();
  }
  return '';
}

function mapRawUser(uid: string, raw: Record<string, unknown>, fallbackUser?: User): UserDoc {
  const today = getNepalDateKey();
  const baseName =
    fallbackUser?.displayName?.trim() ||
    (fallbackUser?.email ? fallbackUser.email.split('@')[0] : '') ||
    (fallbackUser?.phoneNumber ? `Member ${fallbackUser.phoneNumber.slice(-4)}` : 'TapCast Creator');
  const defaultUsername = slugUsername(
    fallbackUser?.email ? fallbackUser.email.split('@')[0] : baseName,
    uid
  );

  const rawDate = String(raw.freeLiveDate || raw.freeDate || raw.dailyLiveDate || today);
  const rawUsed = Number(
    raw.freeLiveSecondsUsed ??
      raw.freeSecondsUsedToday ??
      raw.freeSecondsUsed ??
      raw.dailyFreeSecondsUsed ??
      0
  );

  const displayName = pickNonEmpty(raw.displayName, raw.name, raw.fullName, baseName);
  const usernameRaw = pickNonEmpty(raw.username, raw.handle, raw.userName, defaultUsername).replace(/^@+/, '');

  return {
    uid,
    email: pickNonEmpty(raw.email, fallbackUser?.email),
    phoneNumber: pickNonEmpty(raw.phoneNumber, raw.phone, fallbackUser?.phoneNumber),
    displayName,
    username: usernameRaw,
    bio: pickNonEmpty(raw.bio),
    photoUrl: pickNonEmpty(raw.photoUrl, raw.photoURL, raw.avatarUrl, raw.profileImage, fallbackUser?.photoURL),
    bannerUrl: pickNonEmpty(raw.bannerUrl, raw.bannerURL, raw.coverUrl, raw.coverImage),
    location: pickNonEmpty(raw.location),
    websiteUrl: pickNonEmpty(raw.websiteUrl),
    createdAtMs: toMs(raw.createdAt) || Number(raw.createdAtMs || 0) || undefined,
    paidLive: Boolean(raw.paidLive ?? raw.isPaidLive ?? raw.verified ?? false),
    liveAccessEnabled: raw.liveAccessEnabled !== false,
    suspended: Boolean(raw.suspended ?? raw.isSuspended ?? false),
    suspendedUntil: (raw.suspendedUntil as number | null | undefined) ?? null,
    suspendReason: pickNonEmpty(raw.suspendReason),
    isPrivate: Boolean(raw.isPrivate ?? false),
    likedPostsPublic: raw.likedPostsPublic !== false,
    followingListPublic: raw.followingListPublic !== false,
    allowDmsFrom:
      raw.allowDmsFrom === 'friends' || raw.allowDmsFrom === 'off' ? raw.allowDmsFrom : 'everyone',
    allowCommentsByDefault: raw.allowCommentsByDefault !== false,
    termsAccepted: Boolean(raw.termsAccepted ?? false),
    termsVersion: raw.termsVersion ? String(raw.termsVersion) : undefined,
    termsAcceptedAt: raw.termsAcceptedAt,
    freeLiveDate: today,
    freeLiveSecondsUsed: rawDate === today ? rawUsed : 0,
    followersCount: Math.max(0, Number(raw.followersCount || 0)),
    followingCount: Math.max(0, Number(raw.followingCount || 0)),
  };
}

export async function ensureUserInitialized(firebaseUser: User): Promise<UserDoc> {
  const uid = firebaseUser.uid;
  const userRef = doc(db, 'users', uid);
  const publicRef = doc(db, 'publicProfiles', uid);
  const walletRef = doc(db, 'wallets', uid);

  const today = getNepalDateKey();
  const baseName =
    firebaseUser.displayName?.trim() ||
    (firebaseUser.email ? firebaseUser.email.split('@')[0] : '') ||
    (firebaseUser.phoneNumber ? `Member ${firebaseUser.phoneNumber.slice(-4)}` : 'TapCast Creator');
  const defaultUsername = slugUsername(
    firebaseUser.email ? firebaseUser.email.split('@')[0] : baseName,
    uid
  );

  const localTermsAccepted = (() => {
    try {
      return window.localStorage.getItem(`tapcast_terms_v1_${uid}`) === 'accepted';
    } catch {
      return false;
    }
  })();

  const defaultUserData: UserDoc = {
    uid,
    email: firebaseUser.email || '',
    phoneNumber: firebaseUser.phoneNumber || '',
    displayName: baseName,
    username: defaultUsername,
    bio: '',
    photoUrl: firebaseUser.photoURL || '',
    bannerUrl: '',
    paidLive: false,
    liveAccessEnabled: true,
    suspended: false,
    termsAccepted: localTermsAccepted,
    freeLiveDate: today,
    freeLiveSecondsUsed: 0,
    followersCount: 0,
    followingCount: 0,
  };

  let userSnap: Awaited<ReturnType<typeof getDoc>> | null = null;
  let readDenied = false;

  try {
    userSnap = await withTimeout(getDoc(userRef), 8000, 'Account lookup');
  } catch (err) {
    const code = extractErrCode(err);
    if (code === 'permission-denied' || code === 'unauthenticated' || code === 'unavailable') {
      await firebaseUser.getIdToken(true).catch(() => {});
      await new Promise((r) => setTimeout(r, 250));
      try {
        userSnap = await withTimeout(getDoc(userRef), 8000, 'Account lookup');
      } catch (retryErr) {
        const retryCode = extractErrCode(retryErr);
        console.warn('Account lookup denied:', retryCode || retryErr);
        if (retryCode === 'permission-denied') {
          readDenied = true;
        } else {
          throw retryErr;
        }
      }
    } else {
      console.warn('Account lookup failed:', code || err);
      throw err;
    }
  }

  let userData: UserDoc = defaultUserData;

  if (userSnap && userSnap.exists()) {
    const raw = userSnap.data() as Record<string, unknown>;
    userData = mapRawUser(uid, raw, firebaseUser);
    const prevDate = String(raw.freeLiveDate || raw.freeDate || '');
    if (prevDate !== today) {
      void updateDoc(userRef, {
        freeLiveDate: today,
        freeLiveSecondsUsed: 0,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
  } else {
    const candidates: Array<Record<string, unknown>> = [
      {
        ...defaultUserData,
        termsAccepted: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      {
        uid,
        email: defaultUserData.email,
        displayName: defaultUserData.displayName,
        username: defaultUserData.username,
        bio: '',
        photoUrl: defaultUserData.photoUrl,
        paidLive: false,
        liveAccessEnabled: true,
        suspended: false,
        termsAccepted: false,
        role: 'user',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      {
        uid,
        email: defaultUserData.email,
        displayName: defaultUserData.displayName,
        username: defaultUserData.username,
        bio: '',
        photoUrl: defaultUserData.photoUrl,
        paidLive: false,
        liveAccessEnabled: true,
        suspended: false,
        termsAccepted: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      {
        uid,
        email: defaultUserData.email,
        displayName: defaultUserData.displayName,
        username: defaultUserData.username,
        termsAccepted: false,
        createdAt: serverTimestamp(),
      },
    ];

    let created = false;
    for (const payload of candidates) {
      try {
        await withTimeout(setDoc(userRef, payload), 7000, 'Account setup');
        created = true;
        break;
      } catch (e) {
        if (extractErrCode(e) !== 'permission-denied') break;
      }
    }

    if (!created && readDenied) {
      // Rules on the connected database currently block reading/creating users/{uid}.
      // Keep the user usable in this session while rules are updated in the console.
      console.warn('Entering session mode: live database rules rejected users/' + uid);
      return defaultUserData;
    }

    if (!created) {
      // Same fallback when doc didn't exist but create was denied by live rules
      console.warn('Account setup denied by database rules; entering session mode for ' + uid);
      return defaultUserData;
    }
  }

  // Non-blocking initialization & real-name/handle sync of public profile and wallet docs
  void getDoc(publicRef)
    .then((snap) => {
      if (!snap.exists()) {
        return setDoc(
          publicRef,
          {
            uid,
            displayName: userData.displayName,
            username: userData.username,
            usernameLower: userData.username.toLowerCase(),
            bio: userData.bio,
            photoUrl: userData.photoUrl,
            ...(userData.bannerUrl ? { bannerUrl: userData.bannerUrl } : {}),
            paidLive: userData.paidLive,
            liveNow: false,
            publicVisible: true,
            followersCount: userData.followersCount,
            followingCount: userData.followingCount,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }
      const existing = snap.data() as Record<string, unknown>;
      const exName = pickNonEmpty(existing.displayName, existing.name);
      const exHandle = pickNonEmpty(existing.username, existing.handle);
      const exPhoto = pickNonEmpty(existing.photoUrl, existing.photoURL, existing.avatarUrl);
      const exBanner = pickNonEmpty(existing.bannerUrl, existing.bannerURL, existing.coverUrl);
      const patch: Record<string, unknown> = {};
      if (!exName || (exName !== userData.displayName && userData.displayName !== 'TapCast Creator')) {
        patch.displayName = userData.displayName;
      }
      if (!exHandle || exHandle !== userData.username) {
        patch.username = userData.username;
        patch.usernameLower = userData.username.toLowerCase();
      }
      if (userData.photoUrl && exPhoto !== userData.photoUrl) {
        patch.photoUrl = userData.photoUrl;
      }
      if (userData.bannerUrl && exBanner !== userData.bannerUrl) {
        patch.bannerUrl = userData.bannerUrl;
      }
      if (existing.publicVisible === undefined) {
        patch.publicVisible = true;
      }
      if (Object.keys(patch).length > 0) {
        patch.updatedAt = serverTimestamp();
        return setDoc(publicRef, patch, { merge: true });
      }
    })
    .catch(() => {});

  void getDoc(walletRef)
    .then((snap) => {
      if (!snap.exists()) {
        return setDoc(
          walletRef,
          {
            uid,
            availableBalanceNpr: 0,
            creatorEarningsNpr: 0,
            totalDepositedNpr: 0,
            totalWithdrawnNpr: 0,
            totalGiftsSentNpr: 0,
            totalGiftsEarnedNpr: 0,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }
    })
    .catch(() => {});

  return userData;
}

export function observeUserDoc(uid: string, cb: (doc: UserDoc | null) => void): Unsubscribe {
  return onSnapshot(
    doc(db, 'users', uid),
    (snap) => {
      if (!snap.exists()) {
        cb(null);
        return;
      }
      cb(mapRawUser(uid, snap.data() as Record<string, unknown>));
    },
    () => {
      // Avoid uncaught listener errors when offline or rules restrict access
    }
  );
}

export async function acceptTerms(uid: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid), {
      termsAccepted: true,
      termsVersion: TERMS_VERSION,
      termsAcceptedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    if (extractErrCode(err) === 'permission-denied' || extractErrCode(err) === 'not-found') {
      try {
        window.localStorage.setItem(`tapcast_terms_v1_${uid}`, 'accepted');
      } catch {
        // ignore storage restrictions
      }
      return;
    }
    throw err;
  }
}

export async function updateProfileInfo(
  uid: string,
  updates: {
    displayName: string;
    username: string;
    bio: string;
    location?: string;
    websiteUrl?: string;
    photoUrl?: string;
    bannerUrl?: string;
  }
): Promise<void> {
  assertRateLimit(`profile:${uid}`, 8, 60_000, 'Too many profile updates. Please wait a moment.');
  const cleanUsername = updates.username
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '')
    .slice(0, 24);
  if (cleanUsername.length < 3) {
    throw new Error('Username must be at least 3 characters (letters, numbers, underscore).');
  }
  const cleanDisplay = sanitizeText(updates.displayName, 40);
  if (!cleanDisplay) {
    throw new Error('Display name cannot be empty.');
  }
  const cleanBio = sanitizeText(updates.bio, 160);
  const cleanLocation =
    updates.location !== undefined ? sanitizeText(updates.location, 60) : undefined;
  let cleanWebsite: string | undefined;
  if (updates.websiteUrl !== undefined) {
    const trimmed = updates.websiteUrl.trim();
    if (!trimmed) {
      cleanWebsite = '';
    } else {
      const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
      if (!isSafeHttpsUrl(normalized, false)) {
        throw new Error('Website link must start with https:// (e.g. https://yoursite.com).');
      }
      cleanWebsite = normalized.slice(0, 200);
    }
  }
  if (updates.photoUrl !== undefined && !isSafeHttpsUrl(updates.photoUrl, true)) {
    throw new Error('Invalid profile photo link.');
  }
  if (updates.bannerUrl !== undefined && !isSafeHttpsUrl(updates.bannerUrl, true)) {
    throw new Error('Invalid profile background link.');
  }

  const payload: Record<string, unknown> = {
    displayName: cleanDisplay,
    username: cleanUsername,
    bio: cleanBio,
    updatedAt: serverTimestamp(),
  };
  if (cleanLocation !== undefined) payload.location = cleanLocation;
  if (cleanWebsite !== undefined) payload.websiteUrl = cleanWebsite;
  if (updates.photoUrl !== undefined) {
    payload.photoUrl = updates.photoUrl;
  }
  if (updates.bannerUrl !== undefined) {
    payload.bannerUrl = updates.bannerUrl;
  }

  const userRef = doc(db, 'users', uid);
  const publicRef = doc(db, 'publicProfiles', uid);
  const minimalUpdate: Record<string, unknown> = {
    displayName: cleanDisplay,
    username: cleanUsername,
    bio: cleanBio,
    updatedAt: serverTimestamp(),
  };
  if (cleanLocation !== undefined) minimalUpdate.location = cleanLocation;
  if (cleanWebsite !== undefined) minimalUpdate.websiteUrl = cleanWebsite;
  if (updates.photoUrl !== undefined) {
    minimalUpdate.photoUrl = updates.photoUrl;
  }
  if (updates.bannerUrl !== undefined) {
    minimalUpdate.bannerUrl = updates.bannerUrl;
  }

  let savedUser = false;
  let lastErr: unknown = null;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await updateDoc(userRef, payload);
      savedUser = true;
      break;
    } catch (err) {
      lastErr = err;
      const code = extractErrCode(err);
      if (code === 'not-found') {
        try {
          await setDoc(
            userRef,
            {
              uid,
              ...minimalUpdate,
              paidLive: false,
              liveAccessEnabled: true,
              suspended: false,
            },
            { merge: true }
          );
          savedUser = true;
          break;
        } catch (createErr) {
          lastErr = createErr;
        }
      }
      if ((code === 'permission-denied' || code === 'unauthenticated') && attempt === 0) {
        await auth.currentUser?.getIdToken(true).catch(() => {});
        // Also retry only photoUrl if caller only changed photoUrl
        continue;
      }
      break;
    }
  }

  if (!savedUser) {
    // Final minimal fallback for single-field photo or banner update when profile rules restrict multi-field diffs
    if (updates.photoUrl !== undefined) {
      try {
        await updateDoc(userRef, {
          photoUrl: updates.photoUrl,
          updatedAt: serverTimestamp(),
        });
        savedUser = true;
      } catch (photoErr) {
        lastErr = photoErr;
      }
    } else if (updates.bannerUrl !== undefined) {
      try {
        await updateDoc(userRef, {
          bannerUrl: updates.bannerUrl,
          updatedAt: serverTimestamp(),
        });
        savedUser = true;
      } catch (bannerErr) {
        lastErr = bannerErr;
      }
    }
  }

  if (!savedUser) {
    if (extractErrCode(lastErr) === 'permission-denied') {
      throw new Error('Could not save profile changes. Please publish the updated security rules.');
    }
    throw lastErr || new Error('Could not update profile.');
  }

  await setDoc(
    publicRef,
    {
      uid,
      ...payload,
      usernameLower: cleanUsername,
      publicVisible: true,
    },
    { merge: true }
  ).catch(() => {});
}

export async function flushFreeLiveSeconds(uid: string, secondsUsed: number): Promise<void> {
  const today = getNepalDateKey();
  const clamped = Math.max(0, Math.min(FREE_DAILY_LIVE_SECONDS + 60, Math.floor(secondsUsed)));
  await setDoc(
    doc(db, 'users', uid),
    {
      freeLiveDate: today,
      freeLiveSecondsUsed: clamped,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  ).catch(() => {});
}

// ============================================================
// LIVE STREAMS & DUPLICATE PREVENTION
// ============================================================

export async function endAllMyLiveStreams(uid: string): Promise<void> {
  try {
    const q = query(collection(db, 'streams'), where('hostUid', '==', uid));
    const snap = await getDocs(q);
    const batch = writeBatch(db);
    let hasLive = false;
    snap.forEach((docSnap) => {
      const data = docSnap.data();
      if (data.status === 'live') {
        hasLive = true;
        batch.update(docSnap.ref, {
          status: 'ended',
          endedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    });
    if (hasLive) {
      await batch.commit();
    }
  } catch {
    // Best-effort cleanup; ignore if rules restrict reading streams
  }
  await updateDoc(doc(db, 'publicProfiles', uid), {
    liveNow: false,
    updatedAt: serverTimestamp(),
  }).catch(() => {});
}

let lastStreamStartError = '';

export function getLastStreamStartError(): string {
  return lastStreamStartError;
}

async function cleanupOtherLiveStreams(hostUid: string, keepStreamId: string): Promise<void> {
  try {
    const existingQ = query(collection(db, 'streams'), where('hostUid', '==', hostUid));
    const existingSnap = await withTimeout(getDocs(existingQ), 6000, 'Stream check');
    const cleanupBatch = writeBatch(db);
    let closedAny = false;
    existingSnap.forEach((d) => {
      if (d.id !== keepStreamId && d.data().status === 'live') {
        closedAny = true;
        cleanupBatch.update(d.ref, {
          status: 'ended',
          endedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    });
    if (closedAny) {
      await withTimeout(cleanupBatch.commit(), 6000, 'Stream cleanup');
    }
  } catch (cleanupErr) {
    console.warn('Skipped stale room cleanup:', extractErrCode(cleanupErr) || cleanupErr);
  }
}

export async function startLiveStream(
  user: UserDoc,
  options: { title: string; category: string; orientation: StreamOrientation }
): Promise<StreamDoc> {
  lastStreamStartError = '';
  const hostUid = auth.currentUser?.uid || user.uid;
  const safeTitle = options.title.trim().slice(0, 80) || `${user.displayName || 'Creator'}'s Live`;
  const safeName = sanitizeText(user.displayName, 40) || 'Creator';
  const safeUsername = sanitizeText(user.username, 24).replace(/^@+/, '') || 'creator';
  const safePhotoUrl =
    user.photoUrl && /^https:\/\//i.test(user.photoUrl.trim()) ? user.photoUrl.trim() : '';

  const baseFields = {
    hostUid,
    hostName: safeName,
    hostUsername: safeUsername,
    hostPhotoUrl: safePhotoUrl,
    hostPaidLive: Boolean(user.paidLive),
    title: safeTitle,
    category: options.category || 'Just Chatting',
    orientation: options.orientation,
    status: 'live' as const,
    pinnedNotice: 'Welcome to the live room! Be respectful and enjoy the broadcast.',
    viewerCount: 1,
    likesCount: 0,
    guestCount: 0,
  };

  // Ordered from fullest schema (Web + Android) down to ultra-minimal schema
  // so stricter/older Console rulesets still allow creating a live room.
  const candidates: Array<Record<string, unknown>> = [
    {
      ...baseFields,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    {
      ...baseFields,
      viewerCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    {
      hostUid,
      hostName: safeName,
      hostUsername: safeUsername,
      hostPhotoUrl: safePhotoUrl,
      hostPaidLive: baseFields.hostPaidLive,
      title: safeTitle,
      category: baseFields.category,
      orientation: baseFields.orientation,
      status: 'live',
      viewerCount: 0,
      likesCount: 0,
      guestCount: 0,
      createdAt: serverTimestamp(),
    },
    {
      hostUid,
      hostName: safeName,
      hostUsername: safeUsername,
      title: safeTitle,
      category: baseFields.category,
      orientation: baseFields.orientation,
      status: 'live',
      viewerCount: 0,
      likesCount: 0,
      guestCount: 0,
      startedAt: serverTimestamp(),
      createdAt: serverTimestamp(),
    },
    {
      hostUid,
      hostName: safeName,
      hostUsername: safeUsername,
      title: safeTitle,
      status: 'live',
      viewerCount: 0,
      likesCount: 0,
      guestCount: 0,
      createdAt: serverTimestamp(),
    },
    {
      hostUid,
      title: safeTitle,
      status: 'live',
      guestCount: 0,
      createdAt: serverTimestamp(),
    },
  ];

  let refreshedToken = false;
  let retriedNetwork = false;
  let lastCode = '';
  let lastMessage = '';

  // Warm auth token softly if signed in (never blocks long if already cached)
  if (auth.currentUser) {
    await withTimeout(auth.currentUser.getIdToken(false), 4000, 'Token check').catch(() => {});
  }

  for (let i = 0; i < candidates.length; i += 1) {
    const payload = candidates[i];
    try {
      const createdRef = await withTimeout(
        addDoc(collection(db, 'streams'), payload),
        12_000,
        'Start live'
      );

      // Clean up any other stale live rooms owned by this host in the background
      void cleanupOtherLiveStreams(hostUid, createdRef.id);
      void updateDoc(doc(db, 'publicProfiles', hostUid), {
        liveNow: true,
        updatedAt: serverTimestamp(),
      }).catch(() => {});

      return {
        id: createdRef.id,
        ...baseFields,
        viewerCount: Number(payload.viewerCount ?? baseFields.viewerCount),
        createdAtMs: Date.now(),
      };
    } catch (err) {
      const code = extractErrCode(err);
      const msg = err instanceof Error ? err.message : String(err);
      lastCode = code || msg || 'unknown';
      lastMessage = msg;
      console.warn(`Create stream attempt ${i + 1} failed:`, lastCode);

      if (code === 'permission-denied' || code === 'unauthenticated') {
        if (!refreshedToken) {
          refreshedToken = true;
          await auth.currentUser?.getIdToken(true).catch(() => {});
          i = -1;
          continue;
        }
        continue;
      }

      if (
        (code === 'unavailable' ||
          code === 'deadline-exceeded' ||
          msg.toLowerCase().includes('timed out')) &&
        !retriedNetwork
      ) {
        retriedNetwork = true;
        await new Promise((r) => setTimeout(r, 600));
        i -= 1;
        continue;
      }
      break;
    }
  }

  lastStreamStartError = lastCode || lastMessage || 'unknown';
  // Graceful studio fallback ONLY if creating a public live room fails after retries
  const tag = lastCode === 'permission-denied' ? 'local-perm-' : 'local-net-';
  return {
    id: `${tag}${hostUid.slice(0, 8)}-${Date.now()}`,
    ...baseFields,
    createdAtMs: Date.now(),
  };
}

export async function endLiveStream(streamId: string, hostUid: string): Promise<void> {
  if (streamId.startsWith('local-')) return;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'streams', streamId), {
      status: 'ended',
      endedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'publicProfiles', hostUid), {
      liveNow: false,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch {
    // Best-effort cleanup
  }
}

export async function updateStreamFields(
  streamId: string,
  fields: Partial<
    Pick<
      StreamDoc,
      'title' | 'category' | 'orientation' | 'pinnedNotice' | 'guestCount' | 'chatEnabled' | 'allowGuestRequests'
    >
  >
): Promise<void> {
  await updateDoc(doc(db, 'streams', streamId), {
    ...fields,
    updatedAt: serverTimestamp(),
  });
}

export async function incrementStreamLike(streamId: string, delta = 1): Promise<boolean> {
  if (!streamId || streamId.startsWith('local-')) return false;
  const safeDelta = Math.max(1, Math.min(10, Math.round(delta)));
  try {
    await updateDoc(doc(db, 'streams', streamId), {
      likesCount: increment(safeDelta),
    });
    return true;
  } catch (err) {
    console.warn('incrementStreamLike failed:', extractErrCode(err) || err);
    return false;
  }
}

export async function adjustViewerCount(streamId: string, delta: number): Promise<void> {
  if (streamId.startsWith('local-')) return;
  await updateDoc(doc(db, 'streams', streamId), {
    viewerCount: increment(delta),
  }).catch(() => {});
}

function mapStreamDoc(id: string, raw: Record<string, unknown>): StreamDoc {
  return {
    id,
    hostUid: String(raw.hostUid || ''),
    hostName: String(raw.hostName || 'Creator'),
    hostUsername: String(raw.hostUsername || 'creator'),
    hostPhotoUrl: String(raw.hostPhotoUrl || ''),
    hostPaidLive: Boolean(raw.hostPaidLive),
    title: String(raw.title || 'Live Broadcast'),
    category: String(raw.category || 'Just Chatting'),
    orientation: raw.orientation === '16:9' ? '16:9' : '9:16',
    status: raw.status === 'ended' ? 'ended' : raw.status === 'flagged' ? 'flagged' : 'live',
    pinnedNotice: String(raw.pinnedNotice || ''),
    chatEnabled: raw.chatEnabled !== false,
    allowGuestRequests: raw.allowGuestRequests !== false,
    viewerCount: Math.max(0, Number(raw.viewerCount || 0)),
    likesCount: Math.max(0, Number(raw.likesCount || 0)),
    guestCount: Math.max(0, Math.min(MAX_CO_HOSTS, Number(raw.guestCount || 0))),
    createdAtMs: toMs(raw.createdAt),
    createdAt: raw.createdAt,
  };
}

/**
 * Observes live rooms and strictly deduplicates by hostUid (keeping newest createdAt, tie-break by id).
 */
export function observeLiveStreams(cb: (streams: StreamDoc[]) => void): Unsubscribe {
  const q = query(collection(db, 'streams'), where('status', '==', 'live'));
  return onSnapshot(
    q,
    (snap) => {
      const byHost = new Map<string, StreamDoc>();
      snap.forEach((docSnap) => {
        const stream = mapStreamDoc(docSnap.id, docSnap.data() as Record<string, unknown>);
        const existing = byHost.get(stream.hostUid);
        if (
          !existing ||
          stream.createdAtMs > existing.createdAtMs ||
          (stream.createdAtMs === existing.createdAtMs && stream.id > existing.id)
        ) {
          byHost.set(stream.hostUid, stream);
        }
      });
      const list = Array.from(byHost.values()).sort((a, b) => b.createdAtMs - a.createdAtMs);
      cb(list);
    },
    () => cb([])
  );
}

export async function fetchStreamById(streamId: string): Promise<StreamDoc | null> {
  const snap = await getDoc(doc(db, 'streams', streamId));
  if (!snap.exists()) return null;
  return mapStreamDoc(snap.id, snap.data() as Record<string, unknown>);
}

// ============================================================
// CHAT MESSAGES
// ============================================================

export function observeStreamMessages(
  streamId: string,
  cb: (msgs: StreamMessage[]) => void
): Unsubscribe {
  if (!streamId || streamId.startsWith('local-')) {
    cb([]);
    return () => {};
  }
  const q = query(collection(db, 'streams', streamId, 'messages'), limit(120));
  return onSnapshot(
    q,
    (snap) => {
      const items: StreamMessage[] = [];
      snap.forEach((d) => {
        const raw = d.data();
        const ts = toMs(raw.createdAt) || Number(raw.createdAtMs || 0);
        items.push({
          id: d.id,
          senderUid: String(raw.senderUid || ''),
          senderName: String(raw.senderName || 'Viewer'),
          senderUsername: String(raw.senderUsername || 'viewer'),
          senderPhotoUrl: raw.senderPhotoUrl ? String(raw.senderPhotoUrl) : undefined,
          senderPaidLive: Boolean(raw.senderPaidLive),
          text: String(raw.text || ''),
          kind:
            raw.kind === 'system' ||
            raw.kind === 'gift' ||
            raw.kind === 'join' ||
            raw.kind === 'like'
              ? raw.kind
              : 'chat',
          giftId: raw.giftId ? String(raw.giftId) : undefined,
          giftName: raw.giftName ? String(raw.giftName) : undefined,
          giftEmoji: raw.giftEmoji ? String(raw.giftEmoji) : undefined,
          giftCount: raw.giftCount !== undefined ? Number(raw.giftCount) : undefined,
          giftPriceNpr: raw.giftPriceNpr !== undefined ? Number(raw.giftPriceNpr) : undefined,
          createdAtMs: ts,
        });
      });
      // Keep pending serverTimestamp() messages (ts === 0) pinned at the bottom
      items.sort((a, b) => {
        const at = a.createdAtMs > 0 ? a.createdAtMs : Number.MAX_SAFE_INTEGER;
        const bt = b.createdAtMs > 0 ? b.createdAtMs : Number.MAX_SAFE_INTEGER;
        if (at !== bt) return at - bt;
        return a.id.localeCompare(b.id);
      });
      cb(items.slice(-60));
    },
    (err) => {
      console.warn('observeStreamMessages error:', err);
    }
  );
}

export async function sendStreamMessage(
  streamId: string,
  user: UserDoc,
  text: string
): Promise<void> {
  const clean = sanitizeText(text, 300);
  if (!clean || streamId.startsWith('local-')) return;
  const senderUid = auth.currentUser?.uid || user.uid;
  assertRateLimit(`chat:${senderUid}`, 6, 10_000, 'Slow down a little before sending another message.');
  assertNotDuplicateSpam(`chat:${senderUid}:${streamId}`, clean, 8_000);

  const payloads: Array<Record<string, unknown>> = [
    {
      senderUid,
      senderName: sanitizeText(user.displayName, 40) || 'Creator',
      senderUsername: user.username || 'creator',
      senderPaidLive: Boolean(user.paidLive),
      text: clean,
      kind: 'chat',
      createdAt: serverTimestamp(),
    },
    {
      senderUid,
      senderName: sanitizeText(user.displayName, 40) || 'Creator',
      text: clean,
      createdAt: serverTimestamp(),
    },
  ];

  let refreshed = false;
  let lastErr: unknown = null;
  for (let i = 0; i < payloads.length; i += 1) {
    try {
      await addDoc(collection(db, 'streams', streamId, 'messages'), payloads[i]);
      return;
    } catch (err) {
      lastErr = err;
      const code = extractErrCode(err);
      if ((code === 'permission-denied' || code === 'unauthenticated') && !refreshed) {
        refreshed = true;
        await auth.currentUser?.getIdToken(true).catch(() => {});
        i = -1;
        continue;
      }
      if (code === 'permission-denied' && i < payloads.length - 1) {
        continue;
      }
      break;
    }
  }
  throw lastErr || new Error('Could not send comment.');
}

export async function sendStreamEventMessage(
  streamId: string,
  user: UserDoc,
  kind: 'join' | 'like'
): Promise<void> {
  if (!streamId || streamId.startsWith('local-') || user.suspended) return;
  const senderUid = auth.currentUser?.uid || user.uid;
  const text = kind === 'join' ? 'joined the live' : 'liked the live';
  try {
    await addDoc(collection(db, 'streams', streamId, 'messages'), {
      senderUid,
      senderName: sanitizeText(user.displayName, 40) || 'Viewer',
      senderUsername: user.username || 'viewer',
      senderPhotoUrl: user.photoUrl && /^https:\/\//i.test(user.photoUrl) ? user.photoUrl : '',
      senderPaidLive: Boolean(user.paidLive),
      text,
      kind,
      createdAt: serverTimestamp(),
    });
  } catch {
    // Best-effort event notification
  }
}

export async function upsertStreamViewer(streamId: string, user: UserDoc): Promise<boolean> {
  if (!streamId || streamId.startsWith('local-') || !user.uid) return false;
  try {
    await setDoc(
      doc(db, 'streams', streamId, 'viewers', user.uid),
      {
        uid: user.uid,
        displayName: sanitizeText(user.displayName, 40) || 'Viewer',
        username: user.username,
        photoUrl: user.photoUrl || '',
        paidLive: Boolean(user.paidLive),
        lastSeenAt: serverTimestamp(),
      },
      { merge: true }
    );
    return true;
  } catch {
    return false;
  }
}

export async function removeStreamViewer(streamId: string, uid: string): Promise<void> {
  if (!streamId || streamId.startsWith('local-') || !uid) return;
  try {
    await deleteDoc(doc(db, 'streams', streamId, 'viewers', uid));
  } catch {
    // Best-effort cleanup
  }
}

export function observeStreamViewers(
  streamId: string,
  cb: (viewers: StreamViewer[]) => void,
  onPermissionFallback?: () => void
): Unsubscribe {
  if (!streamId || streamId.startsWith('local-')) {
    cb([]);
    return () => {};
  }
  return onSnapshot(
    collection(db, 'streams', streamId, 'viewers'),
    (snap) => {
      const items: StreamViewer[] = [];
      snap.forEach((d) => {
        const raw = d.data();
        items.push({
          uid: String(raw.uid || d.id),
          displayName: String(raw.displayName || 'Viewer'),
          username: String(raw.username || 'viewer'),
          photoUrl: String(raw.photoUrl || ''),
          paidLive: Boolean(raw.paidLive),
          lastSeenMs: toMs(raw.lastSeenAt),
        });
      });
      items.sort((a, b) => b.lastSeenMs - a.lastSeenMs);
      cb(items);
    },
    () => {
      onPermissionFallback?.();
      cb([]);
    }
  );
}

// ============================================================
// CO-HOST GUEST REQUESTS & INVITES (MAX 5)
// ============================================================

function mapGuestRequest(streamId: string, id: string, raw: Record<string, unknown>): GuestRequest {
  return {
    id,
    streamId,
    hostUid: String(raw.hostUid || ''),
    requesterUid: String(raw.requesterUid || ''),
    requesterName: String(raw.requesterName || 'Guest'),
    requesterUsername: String(raw.requesterUsername || 'guest'),
    requesterPhotoUrl: String(raw.requesterPhotoUrl || ''),
    status: (raw.status as GuestRequest['status']) || 'pending',
    camEnabled: raw.camEnabled !== false,
    micEnabled: raw.micEnabled !== false,
    createdAtMs: toMs(raw.createdAt),
  };
}

export function observeAcceptedGuests(
  streamId: string,
  cb: (guests: GuestRequest[]) => void
): Unsubscribe {
  if (!streamId || streamId.startsWith('local-')) {
    cb([]);
    return () => {};
  }
  const q = query(
    collection(db, 'streams', streamId, 'guestRequests'),
    where('status', '==', 'accepted')
  );
  return onSnapshot(
    q,
    (snap) => {
      const list: GuestRequest[] = [];
      snap.forEach((d) => list.push(mapGuestRequest(streamId, d.id, d.data() as Record<string, unknown>)));
      list.sort((a, b) => a.createdAtMs - b.createdAtMs);
      cb(list.slice(0, MAX_CO_HOSTS));
    },
    () => cb([])
  );
}

export function observeHostGuestQueue(
  streamId: string,
  hostUid: string,
  cb: (reqs: GuestRequest[]) => void
): Unsubscribe {
  if (!streamId || !hostUid || streamId.startsWith('local-')) {
    cb([]);
    return () => {};
  }
  // Include hostUid equality filter so strict Firestore list rules can verify ownership
  const q = query(
    collection(db, 'streams', streamId, 'guestRequests'),
    where('hostUid', '==', hostUid)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list: GuestRequest[] = [];
      snap.forEach((d) => list.push(mapGuestRequest(streamId, d.id, d.data() as Record<string, unknown>)));
      list.sort((a, b) => b.createdAtMs - a.createdAtMs);
      cb(list);
    },
    () => cb([])
  );
}

export function observeMyGuestRequest(
  streamId: string,
  myUid: string,
  cb: (req: GuestRequest | null) => void
): Unsubscribe {
  if (!streamId || !myUid || streamId.startsWith('local-')) {
    cb(null);
    return () => {};
  }
  return onSnapshot(
    doc(db, 'streams', streamId, 'guestRequests', myUid),
    (snap) => {
      if (!snap.exists()) {
        cb(null);
        return;
      }
      cb(mapGuestRequest(streamId, snap.id, snap.data() as Record<string, unknown>));
    },
    () => cb(null)
  );
}

export async function requestToJoinAsGuest(stream: StreamDoc, me: UserDoc): Promise<void> {
  if (me.uid === stream.hostUid) {
    throw new Error('Hosts cannot request to join their own stream.');
  }
  await setDoc(doc(db, 'streams', stream.id, 'guestRequests', me.uid), {
    hostUid: stream.hostUid,
    requesterUid: me.uid,
    requesterName: me.displayName,
    requesterUsername: me.username,
    requesterPhotoUrl: me.photoUrl || '',
    status: 'pending',
    camEnabled: true,
    micEnabled: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

export async function inviteUserAsGuest(stream: StreamDoc, target: PublicProfile): Promise<void> {
  if (target.uid === stream.hostUid) return;
  await setDoc(doc(db, 'streams', stream.id, 'guestRequests', target.uid), {
    hostUid: stream.hostUid,
    requesterUid: target.uid,
    requesterName: target.displayName,
    requesterUsername: target.username,
    requesterPhotoUrl: target.photoUrl || '',
    status: 'invited',
    camEnabled: true,
    micEnabled: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

export async function updateGuestStatus(
  streamId: string,
  requesterUid: string,
  status: GuestRequest['status'],
  acceptedCountNow: number
): Promise<void> {
  if (status === 'accepted' && acceptedCountNow >= MAX_CO_HOSTS) {
    throw new Error(`Maximum ${MAX_CO_HOSTS} co-hosts are already on stage.`);
  }
  await updateDoc(doc(db, 'streams', streamId, 'guestRequests', requesterUid), {
    status,
    updatedAt: serverTimestamp(),
  });
}

export async function updateGuestMediaState(
  streamId: string,
  requesterUid: string,
  media: { camEnabled?: boolean; micEnabled?: boolean }
): Promise<void> {
  await updateDoc(doc(db, 'streams', streamId, 'guestRequests', requesterUid), {
    ...media,
    updatedAt: serverTimestamp(),
  }).catch(() => {});
}

export async function syncGuestCount(streamId: string, count: number): Promise<void> {
  if (!streamId || streamId.startsWith('local-')) return;
  const safe = Math.max(0, Math.min(MAX_CO_HOSTS, Math.floor(count)));
  await updateDoc(doc(db, 'streams', streamId), {
    guestCount: safe,
    updatedAt: serverTimestamp(),
  }).catch(() => {});
}

// ============================================================
// FOLLOWS & PUBLIC PROFILES
// ============================================================

function mapPublicProfile(uid: string, raw: Record<string, unknown>): PublicProfile {
  const displayName = pickNonEmpty(raw.displayName, raw.name, raw.fullName, 'Creator');
  const username = pickNonEmpty(
    raw.username,
    raw.handle,
    raw.userName,
    `user_${uid.slice(0, 6).toLowerCase()}`
  ).replace(/^@+/, '');
  return {
    uid,
    displayName,
    username,
    usernameLower: pickNonEmpty(raw.usernameLower, username).toLowerCase(),
    bio: pickNonEmpty(raw.bio),
    photoUrl: pickNonEmpty(raw.photoUrl, raw.photoURL, raw.avatarUrl, raw.profileImage),
    bannerUrl: pickNonEmpty(raw.bannerUrl, raw.bannerURL, raw.coverUrl, raw.coverImage),
    location: pickNonEmpty(raw.location),
    websiteUrl: pickNonEmpty(raw.websiteUrl),
    createdAtMs: toMs(raw.createdAt) || Number(raw.createdAtMs || 0) || undefined,
    paidLive: Boolean(raw.paidLive ?? raw.isPaidLive ?? raw.verified ?? false),
    liveNow: Boolean(raw.liveNow),
    publicVisible: raw.publicVisible !== false,
    suspended: Boolean(raw.suspended ?? raw.isSuspended ?? false),
    isPrivate: Boolean(raw.isPrivate ?? false),
    likedPostsPublic: raw.likedPostsPublic !== false,
    followingListPublic: raw.followingListPublic !== false,
    allowDmsFrom:
      raw.allowDmsFrom === 'friends' || raw.allowDmsFrom === 'off' ? raw.allowDmsFrom : 'everyone',
    followersCount: Math.max(0, Number(raw.followersCount || 0)),
    followingCount: Math.max(0, Number(raw.followingCount || 0)),
  };
}

export function observeAllPublicProfiles(cb: (profiles: Record<string, PublicProfile>) => void): Unsubscribe {
  // Query without where('publicVisible', '==', true) so Android/Web accounts missing that optional field stay synced
  const qAll = query(collection(db, 'publicProfiles'), limit(500));

  return onSnapshot(
    qAll,
    (snap) => {
      const map: Record<string, PublicProfile> = {};
      snap.forEach((d) => {
        const raw = d.data() as Record<string, unknown>;
        if (raw.publicVisible === false) return;
        map[d.id] = mapPublicProfile(d.id, raw);
      });
      cb(map);
    },
    () => cb({})
  );
}

export function observePublicProfile(
  uid: string,
  cb: (profile: PublicProfile | null) => void
): Unsubscribe {
  if (!uid) {
    cb(null);
    return () => {};
  }
  return onSnapshot(
    doc(db, 'publicProfiles', uid),
    (snap) => {
      if (!snap.exists()) {
        cb(null);
        return;
      }
      cb(mapPublicProfile(snap.id, snap.data() as Record<string, unknown>));
    },
    () => cb(null)
  );
}

export function observeIsFollowing(
  myUid: string,
  targetUid: string,
  cb: (following: boolean) => void
): Unsubscribe {
  if (!myUid || !targetUid || myUid === targetUid) {
    cb(false);
    return () => {};
  }
  return onSnapshot(
    doc(db, 'follows', `${myUid}_${targetUid}`),
    (snap) => cb(snap.exists()),
    () => cb(false)
  );
}

export function observeUserFollowingIds(
  targetUid: string,
  cb: (followingIds: Set<string>) => void
): Unsubscribe {
  if (!targetUid) {
    cb(new Set());
    return () => {};
  }
  const q = query(collection(db, 'follows'), where('followerUid', '==', targetUid));
  return onSnapshot(
    q,
    (snap) => {
      const set = new Set<string>();
      snap.forEach((d) => {
        const target = String(d.data().targetUid || '');
        if (target && target !== targetUid) set.add(target);
      });
      cb(set);
    },
    () => cb(new Set())
  );
}

export function observeUserFollowerIds(
  targetUid: string,
  cb: (followerIds: Set<string>) => void
): Unsubscribe {
  if (!targetUid) {
    cb(new Set());
    return () => {};
  }
  const q = query(collection(db, 'follows'), where('targetUid', '==', targetUid));
  return onSnapshot(
    q,
    (snap) => {
      const set = new Set<string>();
      snap.forEach((d) => {
        const follower = String(d.data().followerUid || '');
        if (follower && follower !== targetUid) set.add(follower);
      });
      cb(set);
    },
    () => cb(new Set())
  );
}

export function observeMyFollowingIds(
  myUid: string,
  cb: (followingIds: Set<string>) => void
): Unsubscribe {
  return observeUserFollowingIds(myUid, cb);
}

export function observeMyFollowerIds(
  myUid: string,
  cb: (followerIds: Set<string>) => void
): Unsubscribe {
  return observeUserFollowerIds(myUid, cb);
}

export async function updateAccountSettings(
  uid: string,
  patch: {
    isPrivate?: boolean;
    likedPostsPublic?: boolean;
    followingListPublic?: boolean;
    allowDmsFrom?: 'everyone' | 'friends' | 'off';
    allowCommentsByDefault?: boolean;
  }
): Promise<void> {
  if (!uid) return;
  const userPatch: Record<string, unknown> = { updatedAt: serverTimestamp() };
  const publicPatch: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (patch.isPrivate !== undefined) {
    userPatch.isPrivate = Boolean(patch.isPrivate);
    publicPatch.isPrivate = Boolean(patch.isPrivate);
  }
  if (patch.likedPostsPublic !== undefined) {
    userPatch.likedPostsPublic = Boolean(patch.likedPostsPublic);
    publicPatch.likedPostsPublic = Boolean(patch.likedPostsPublic);
  }
  if (patch.followingListPublic !== undefined) {
    userPatch.followingListPublic = Boolean(patch.followingListPublic);
    publicPatch.followingListPublic = Boolean(patch.followingListPublic);
  }
  if (patch.allowDmsFrom !== undefined) {
    userPatch.allowDmsFrom = patch.allowDmsFrom;
    publicPatch.allowDmsFrom = patch.allowDmsFrom;
  }
  if (patch.allowCommentsByDefault !== undefined) {
    userPatch.allowCommentsByDefault = Boolean(patch.allowCommentsByDefault);
  }
  await updateDoc(doc(db, 'users', uid), userPatch);
  if (Object.keys(publicPatch).length > 1) {
    await updateDoc(doc(db, 'publicProfiles', uid), publicPatch).catch(() => {});
  }
}

const activeFollowOps = new Set<string>();

/**
 * Duplicate-safe follow/unfollow: checks the actual deterministic follows/{myUid}_{targetUid}
 * doc state and locks concurrent taps so counters never double-increment.
 */
/**
 * Self-heals cached followersCount/followingCount on the signed-in user's own
 * users/{uid} and publicProfiles/{uid} docs from the authoritative follows collection.
 */
export async function syncMyFollowCounts(
  uid: string,
  followersCount: number,
  followingCount: number
): Promise<void> {
  if (!uid) return;
  const safeFollowers = Math.max(0, Math.floor(followersCount));
  const safeFollowing = Math.max(0, Math.floor(followingCount));
  const patch = {
    followersCount: safeFollowers,
    followingCount: safeFollowing,
    updatedAt: serverTimestamp(),
  };
  await Promise.all([
    updateDoc(doc(db, 'users', uid), patch).catch(() => {}),
    updateDoc(doc(db, 'publicProfiles', uid), patch).catch(() => {}),
  ]);
}

export async function toggleFollow(
  myUid: string,
  targetUid: string,
  _currentlyFollowing?: boolean
): Promise<boolean> {
  if (!myUid || !targetUid || myUid === targetUid) {
    throw new Error('You cannot follow yourself.');
  }
  assertRateLimit(`follow:${myUid}`, 15, 60_000, 'Too many follow actions. Please wait a few seconds.');
  const lockKey = `${myUid}_${targetUid}`;
  if (activeFollowOps.has(lockKey)) {
    return Boolean(_currentlyFollowing);
  }
  activeFollowOps.add(lockKey);

  try {
    const followRef = doc(db, 'follows', lockKey);
    const targetPublicRef = doc(db, 'publicProfiles', targetUid);
    const myUserRef = doc(db, 'users', myUid);
    const myPublicRef = doc(db, 'publicProfiles', myUid);

    let exists = Boolean(_currentlyFollowing);
    try {
      const existingSnap = await getDoc(followRef);
      exists = existingSnap.exists();
    } catch {
      // Fallback to caller state if get check fails
    }

    if (exists) {
      await deleteDoc(followRef);
      // Read target count before decrementing so we never write a negative value rejected by rules
      void getDoc(targetPublicRef)
        .then((snap) => {
          const cur = snap.exists() ? Number(snap.data().followersCount || 0) : 0;
          if (cur > 0) {
            return updateDoc(targetPublicRef, {
              followersCount: increment(-1),
              updatedAt: serverTimestamp(),
            });
          }
          return undefined;
        })
        .catch(() => {});
      void getDoc(myUserRef)
        .then((snap) => {
          const cur = snap.exists() ? Number(snap.data().followingCount || 0) : 0;
          if (cur > 0) {
            return Promise.all([
              updateDoc(myUserRef, { followingCount: increment(-1), updatedAt: serverTimestamp() }).catch(() => {}),
              updateDoc(myPublicRef, { followingCount: increment(-1), updatedAt: serverTimestamp() }).catch(() => {}),
            ]);
          }
          return undefined;
        })
        .catch(() => {});
      return false;
    } else {
      await setDoc(followRef, {
        followerUid: myUid,
        targetUid,
        createdAt: serverTimestamp(),
      });
      void updateDoc(targetPublicRef, {
        followersCount: increment(1),
        updatedAt: serverTimestamp(),
      }).catch(() => {});
      void updateDoc(myUserRef, {
        followingCount: increment(1),
        updatedAt: serverTimestamp(),
      }).catch(() => {});
      void updateDoc(myPublicRef, {
        followingCount: increment(1),
        updatedAt: serverTimestamp(),
      }).catch(() => {});
      void writeAppNotificationFromActorUid({
        recipientUid: targetUid,
        actorUid: myUid,
        type: 'follow',
        deterministicId: `follow_${myUid}`,
      }).catch(() => {});
      return true;
    }
  } finally {
    activeFollowOps.delete(lockKey);
  }
}

export async function searchPublicProfiles(term: string, excludeUid?: string): Promise<PublicProfile[]> {
  let snap;
  try {
    // Include publicVisible == true to satisfy strict Firestore list rules
    snap = await withTimeout(
      getDocs(query(collection(db, 'publicProfiles'), where('publicVisible', '==', true), limit(150))),
      8000,
      'User search'
    );
  } catch (err) {
    console.warn('Filtered publicProfiles search failed, trying fallback:', extractErrCode(err) || err);
    try {
      snap = await withTimeout(
        getDocs(query(collection(db, 'publicProfiles'), limit(150))),
        8000,
        'User search'
      );
    } catch (fallbackErr) {
      console.warn('publicProfiles search failed:', extractErrCode(fallbackErr) || fallbackErr);
      throw fallbackErr;
    }
  }

  const q = term.trim().toLowerCase().replace(/^@/, '');
  const list: PublicProfile[] = [];
  snap.forEach((d) => {
    const raw = d.data();
    const uid = d.id;
    if (excludeUid && uid === excludeUid) return;
    if (raw.publicVisible === false) return;
    const profile = mapPublicProfile(uid, raw);
    if (
      !q ||
      profile.displayName.toLowerCase().includes(q) ||
      profile.usernameLower.includes(q) ||
      profile.bio.toLowerCase().includes(q)
    ) {
      list.push(profile);
    }
  });
  return list.slice(0, 50);
}

// ============================================================
// HOST EARNINGS NOTIFICATIONS (HOST-ONLY)
// ============================================================

export function observeHostEarningsNotifications(
  hostUid: string,
  cb: (items: HostEarningsNotification[]) => void
): Unsubscribe {
  const q = query(collection(db, 'hostEarningsNotifications', hostUid, 'items'), limit(10));
  return onSnapshot(
    q,
    (snap) => {
      const list: HostEarningsNotification[] = [];
      snap.forEach((d) => {
        const raw = d.data();
        list.push({
          id: d.id,
          giftId: String(raw.giftId || ''),
          giftName: String(raw.giftName || 'Gift'),
          giftEmoji: String(raw.giftEmoji || '🎁'),
          netEarningNpr: Number(raw.netEarningNpr || 0),
          senderName: raw.senderName ? String(raw.senderName) : undefined,
          createdAtMs: toMs(raw.createdAt),
        });
      });
      list.sort((a, b) => a.createdAtMs - b.createdAtMs);
      cb(list);
    },
    () => cb([])
  );
}

export async function dismissHostEarningsNotification(hostUid: string, itemId: string): Promise<void> {
  await deleteDoc(doc(db, 'hostEarningsNotifications', hostUid, 'items', itemId)).catch(() => {});
}

// ============================================================
// GIFT CATALOG
// ============================================================

export function observeGiftConfig(cb: (gifts: GiftConfig[]) => void): Unsubscribe {
  return onSnapshot(
    collection(db, 'giftConfig'),
    (snap) => {
      if (snap.empty) {
        cb(DEFAULT_GIFTS);
        return;
      }
      const list: GiftConfig[] = [];
      snap.forEach((d) => {
        const raw = d.data();
        list.push({
          id: d.id,
          name: String(raw.name || d.id),
          emoji: String(raw.emoji || '🎁'),
          priceNpr: Number(raw.priceNpr || 0),
          commissionNpr: Number(raw.commissionNpr || 0),
          creatorNetNpr: Number(raw.creatorNetNpr || 0),
          enabled: raw.enabled !== false,
          sortOrder: Number(raw.sortOrder ?? 99),
        });
      });
      list.sort((a, b) => a.sortOrder - b.sortOrder);
      cb(list.filter((g) => g.enabled));
    },
    () => cb(DEFAULT_GIFTS)
  );
}

// ============================================================
// SOCIAL FEED (PHOTO + TEXT ONLY)
// ============================================================

export function extractHashtags(text: string): string[] {
  const matches = text.match(/#[a-zA-Z0-9_]+/g);
  if (!matches) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of matches) {
    const lower = m.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      out.push(lower);
    }
  }
  return out;
}

function mapFeedPost(id: string, raw: Record<string, unknown>): FeedPost | null {
  const mType = String(raw.mediaType || (raw.mediaUrl ? 'image' : 'none'));
  if (mType !== 'none' && mType !== 'image' && mType !== 'audio') return null;
  const durationRaw = Number(raw.audioDurationSec || 0);
  return {
    id,
    authorUid: String(raw.authorUid || raw.uid || ''),
    authorName: String(raw.authorName || raw.displayName || 'Creator'),
    authorUsername: String(raw.authorUsername || raw.username || 'creator'),
    authorPhotoUrl: String(raw.authorPhotoUrl || raw.photoUrl || ''),
    authorPaidLive: Boolean(raw.authorPaidLive ?? raw.paidLive),
    caption: String(raw.caption || raw.text || ''),
    mediaType: mType === 'image' ? 'image' : mType === 'audio' ? 'audio' : 'none',
    mediaUrl: String(raw.mediaUrl || raw.imageUrl || ''),
    audioDurationSec: durationRaw > 0 ? durationRaw : undefined,
    commentsDisabled: Boolean(raw.commentsDisabled ?? false),
    pinnedCommentId: typeof raw.pinnedCommentId === 'string' && raw.pinnedCommentId ? raw.pinnedCommentId : null,
    likesCount: Math.max(0, Number(raw.likesCount || 0)),
    likedBy: Array.isArray(raw.likedBy) ? raw.likedBy.map(String) : [],
    commentsCount: Math.max(0, Number(raw.commentsCount || 0)),
    createdAtMs: toMs(raw.createdAt),
  };
}

export function observeFeedPosts(cb: (posts: FeedPost[]) => void): Unsubscribe {
  const qOrdered = query(collection(db, 'posts'), orderBy('createdAt', 'desc'), limit(50));
  let fallbackUnsub: Unsubscribe | null = null;
  const unsub = onSnapshot(
    qOrdered,
    (snap) => {
      const list: FeedPost[] = [];
      snap.forEach((d) => {
        const mapped = mapFeedPost(d.id, d.data() as Record<string, unknown>);
        if (mapped) list.push(mapped);
      });
      cb(list);
    },
    () => {
      // Fallback query without orderBy in case createdAt index/field differs
      fallbackUnsub = onSnapshot(
        query(collection(db, 'posts'), limit(50)),
        (snap) => {
          const list: FeedPost[] = [];
          snap.forEach((d) => {
            const mapped = mapFeedPost(d.id, d.data() as Record<string, unknown>);
            if (mapped) list.push(mapped);
          });
          list.sort((a, b) => b.createdAtMs - a.createdAtMs);
          cb(list);
        },
        () => cb([])
      );
    }
  );
  return () => {
    unsub();
    if (fallbackUnsub) fallbackUnsub();
  };
}

export function observeMyPosts(uid: string, cb: (posts: FeedPost[]) => void): Unsubscribe {
  const q = query(collection(db, 'posts'), where('authorUid', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const list: FeedPost[] = [];
      snap.forEach((d) => {
        const mapped = mapFeedPost(d.id, d.data() as Record<string, unknown>);
        if (mapped) list.push(mapped);
      });
      list.sort((a, b) => b.createdAtMs - a.createdAtMs);
      cb(list);
    },
    () => cb([])
  );
}

export function observeLikedPosts(uid: string, cb: (posts: FeedPost[]) => void): Unsubscribe {
  const q = query(collection(db, 'posts'), where('likedBy', 'array-contains', uid));
  return onSnapshot(
    q,
    (snap) => {
      const list: FeedPost[] = [];
      snap.forEach((d) => {
        const mapped = mapFeedPost(d.id, d.data() as Record<string, unknown>);
        if (mapped) list.push(mapped);
      });
      list.sort((a, b) => b.createdAtMs - a.createdAtMs);
      cb(list);
    },
    () => cb([])
  );
}

export async function createFeedPost(
  user: UserDoc,
  caption: string,
  imageUrl?: string,
  options?: {
    audioUrl?: string;
    audioDurationSec?: number;
    commentsDisabled?: boolean;
  }
): Promise<void> {
  const cleanCaption = sanitizeText(caption, 1000);
  const audioUrl = options?.audioUrl || '';
  if (!cleanCaption && !imageUrl && !audioUrl) {
    throw new Error('Add a caption, attach a photo, or record a voice note to publish.');
  }
  if (imageUrl && !isSafeHttpsUrl(imageUrl, false)) {
    throw new Error('Invalid image attachment link.');
  }
  if (audioUrl && !isSafeHttpsUrl(audioUrl, false)) {
    throw new Error('Invalid voice note attachment link.');
  }
  assertRateLimit(`post:${user.uid}`, 3, 60_000, 'Please wait a moment before publishing another post.');
  const mediaType = audioUrl ? 'audio' : imageUrl ? 'image' : 'none';
  const mediaUrl = audioUrl || imageUrl || '';
  const durationSec = audioUrl ? Math.max(1, Math.min(120, Math.round(options?.audioDurationSec || 1))) : undefined;
  const commentsDisabled = options?.commentsDisabled ?? user.allowCommentsByDefault === false;

  const candidates: Array<Record<string, unknown>> = [
    {
      authorUid: user.uid,
      authorName: user.displayName,
      authorUsername: user.username,
      authorPhotoUrl: user.photoUrl || '',
      authorPaidLive: Boolean(user.paidLive),
      caption: cleanCaption,
      mediaType,
      mediaUrl,
      ...(durationSec !== undefined ? { audioDurationSec: durationSec } : {}),
      commentsDisabled,
      likesCount: 0,
      likedBy: [],
      commentsCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    {
      authorUid: user.uid,
      authorName: user.displayName,
      authorUsername: user.username,
      authorPhotoUrl: user.photoUrl || '',
      caption: cleanCaption,
      mediaType,
      mediaUrl,
      ...(durationSec !== undefined ? { audioDurationSec: durationSec } : {}),
      likesCount: 0,
      createdAt: serverTimestamp(),
    },
  ];

  let lastErr: unknown = null;
  for (const payload of candidates) {
    try {
      await addDoc(collection(db, 'posts'), payload);
      return;
    } catch (err) {
      lastErr = err;
      if (extractErrCode(err) !== 'permission-denied') break;
    }
  }
  console.warn('Create post failed:', extractErrCode(lastErr) || lastErr);
  if (extractErrCode(lastErr) === 'permission-denied') {
    throw new Error('Publishing is blocked until account permissions are updated in the console.');
  }
  throw lastErr || new Error('Could not publish post.');
}

export async function updatePostCommentSettings(
  postId: string,
  patch: {
    commentsDisabled?: boolean;
    pinnedCommentId?: string | null;
  }
): Promise<void> {
  if (!postId) return;
  const update: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (patch.commentsDisabled !== undefined) {
    update.commentsDisabled = Boolean(patch.commentsDisabled);
  }
  if (patch.pinnedCommentId !== undefined) {
    update.pinnedCommentId = patch.pinnedCommentId || null;
  }
  await updateDoc(doc(db, 'posts', postId), update);
}

export async function togglePostLike(postId: string, uid: string, likedNow: boolean): Promise<void> {
  const ref = doc(db, 'posts', postId);
  try {
    await updateDoc(ref, {
      likedBy: likedNow ? arrayRemove(uid) : arrayUnion(uid),
      likesCount: increment(likedNow ? -1 : 1),
    });
    if (!likedNow) {
      void getDoc(ref)
        .then((postSnap) => {
          if (!postSnap.exists()) return;
          const p = postSnap.data();
          const authorUid = String(p.authorUid || '');
          if (!authorUid || authorUid === uid) return;
          return writeAppNotificationFromActorUid({
            recipientUid: authorUid,
            actorUid: uid,
            type: 'like',
            postId,
            postImageUrl: String(p.mediaUrl || ''),
            deterministicId: `like_${postId}_${uid}`,
          });
        })
        .catch(() => {});
    }
  } catch (err) {
    if (extractErrCode(err) === 'permission-denied') {
      await updateDoc(ref, {
        likesCount: increment(likedNow ? -1 : 1),
      });
      return;
    }
    throw err;
  }
}

export async function deleteFeedPost(postId: string): Promise<void> {
  await deleteDoc(doc(db, 'posts', postId));
}

export function observePostComments(
  postId: string,
  cb: (comments: PostComment[]) => void
): Unsubscribe {
  if (!postId) {
    cb([]);
    return () => {};
  }
  const qOrdered = query(
    collection(db, 'posts', postId, 'comments'),
    orderBy('createdAt', 'asc'),
    limit(100)
  );
  let fallbackUnsub: Unsubscribe | null = null;

  const mapSnap = (snap: { forEach: (fn: (d: { id: string; data: () => Record<string, unknown> }) => void) => void }) => {
    const list: PostComment[] = [];
    snap.forEach((d) => {
      const raw = d.data();
      list.push({
        id: d.id,
        postId,
        authorUid: String(raw.authorUid || raw.uid || ''),
        authorName: String(raw.authorName || raw.displayName || 'Creator'),
        authorUsername: String(raw.authorUsername || raw.username || 'creator'),
        authorPhotoUrl: String(raw.authorPhotoUrl || raw.photoUrl || ''),
        authorPaidLive: Boolean(raw.authorPaidLive ?? raw.paidLive),
        text: String(raw.text || ''),
        createdAtMs: toMs(raw.createdAt),
      });
    });
    list.sort((a, b) => a.createdAtMs - b.createdAtMs);
    cb(list);
  };

  const unsub = onSnapshot(
    qOrdered,
    (snap) => mapSnap(snap),
    () => {
      fallbackUnsub = onSnapshot(
        query(collection(db, 'posts', postId, 'comments'), limit(100)),
        (snap) => mapSnap(snap),
        () => cb([])
      );
    }
  );

  return () => {
    unsub();
    if (fallbackUnsub) fallbackUnsub();
  };
}

export async function addPostComment(
  postId: string,
  user: UserDoc,
  text: string
): Promise<void> {
  const clean = sanitizeText(text, 300);
  if (!clean) throw new Error('Write a comment first.');
  assertRateLimit(`comment:${user.uid}`, 5, 15_000, 'Please wait a few seconds before commenting again.');
  assertNotDuplicateSpam(`comment:${user.uid}:${postId}`, clean, 10_000);
  await addDoc(collection(db, 'posts', postId, 'comments'), {
    authorUid: user.uid,
    authorName: sanitizeText(user.displayName, 40) || 'Creator',
    authorUsername: user.username,
    authorPhotoUrl: user.photoUrl || '',
    authorPaidLive: Boolean(user.paidLive),
    text: clean,
    createdAt: serverTimestamp(),
  });
  void updateDoc(doc(db, 'posts', postId), {
    commentsCount: increment(1),
  }).catch(() => {});
  void getDoc(doc(db, 'posts', postId))
    .then((postSnap) => {
      if (!postSnap.exists()) return;
      const p = postSnap.data();
      const authorUid = String(p.authorUid || '');
      if (!authorUid || authorUid === user.uid) return;
      return writeAppNotification({
        recipientUid: authorUid,
        actorUid: user.uid,
        actorName: sanitizeText(user.displayName, 40) || 'Creator',
        actorUsername: user.username,
        actorPhotoUrl: user.photoUrl || '',
        actorPaidLive: Boolean(user.paidLive),
        type: 'comment',
        postId,
        postImageUrl: String(p.mediaUrl || ''),
        commentText: clean,
      });
    })
    .catch(() => {});
}

export async function deletePostComment(postId: string, commentId: string): Promise<void> {
  await deleteDoc(doc(db, 'posts', postId, 'comments', commentId));
  void updateDoc(doc(db, 'posts', postId), {
    commentsCount: increment(-1),
  }).catch(() => {});
}

// ============================================================
// WALLET & REQUESTS
// ============================================================

export function observeWallet(uid: string, cb: (wallet: WalletDoc) => void): Unsubscribe {
  return onSnapshot(
    doc(db, 'wallets', uid),
    (snap) => {
      if (!snap.exists()) {
        cb({ uid, availableBalanceNpr: 0, creatorEarningsNpr: 0 });
        return;
      }
      const raw = snap.data();
      cb({
        uid,
        availableBalanceNpr: Number(raw.availableBalanceNpr || 0),
        creatorEarningsNpr: Number(raw.creatorEarningsNpr || 0),
        totalDepositedNpr: Number(raw.totalDepositedNpr || 0),
        totalWithdrawnNpr: Number(raw.totalWithdrawnNpr || 0),
        totalGiftsSentNpr: Number(raw.totalGiftsSentNpr || 0),
        totalGiftsEarnedNpr: Number(raw.totalGiftsEarnedNpr || 0),
      });
    },
    () => cb({ uid, availableBalanceNpr: 0, creatorEarningsNpr: 0 })
  );
}

export function observeMyWalletTransactions(
  uid: string,
  cb: (items: WalletTransaction[]) => void
): Unsubscribe {
  const q = query(collection(db, 'walletTransactions'), where('uid', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const list: WalletTransaction[] = [];
      snap.forEach((d) => {
        const raw = d.data();
        list.push({
          id: d.id,
          uid,
          type: raw.type,
          amountNpr: Number(raw.amountNpr || 0),
          balanceAfterNpr: raw.balanceAfterNpr !== undefined ? Number(raw.balanceAfterNpr) : undefined,
          description: String(raw.description || ''),
          referenceId: raw.referenceId ? String(raw.referenceId) : undefined,
          createdAtMs: toMs(raw.createdAt),
        });
      });
      list.sort((a, b) => b.createdAtMs - a.createdAtMs);
      cb(list);
    },
    () => cb([])
  );
}

export function observeMyDeposits(uid: string, cb: (items: DepositRequest[]) => void): Unsubscribe {
  const q = query(collection(db, 'depositRequests'), where('uid', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const list: DepositRequest[] = [];
      snap.forEach((d) => {
        const raw = d.data();
        list.push({
          id: d.id,
          uid,
          userName: String(raw.userName || ''),
          userUsername: String(raw.userUsername || ''),
          amountNpr: Number(raw.amountNpr || 0),
          senderEsewa: String(raw.senderEsewa || ''),
          transactionId: String(raw.transactionId || ''),
          screenshotUrl: String(raw.screenshotUrl || ''),
          status: raw.status || 'pending',
          rejectionReason: raw.rejectionReason ? String(raw.rejectionReason) : undefined,
          createdAtMs: toMs(raw.createdAt),
        });
      });
      list.sort((a, b) => b.createdAtMs - a.createdAtMs);
      cb(list);
    },
    () => cb([])
  );
}

export function observeMyActivations(
  uid: string,
  cb: (items: ActivationRequest[]) => void
): Unsubscribe {
  const q = query(collection(db, 'activationRequests'), where('uid', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const list: ActivationRequest[] = [];
      snap.forEach((d) => {
        const raw = d.data();
        list.push({
          id: d.id,
          uid,
          userName: String(raw.userName || ''),
          userUsername: String(raw.userUsername || ''),
          feeNpr: Number(raw.feeNpr || 500),
          senderEsewa: String(raw.senderEsewa || ''),
          transactionId: String(raw.transactionId || ''),
          govIdType: String(raw.govIdType || ''),
          idFrontUrl: String(raw.idFrontUrl || ''),
          idBackUrl: String(raw.idBackUrl || ''),
          status: raw.status || 'pending',
          rejectionReason: raw.rejectionReason ? String(raw.rejectionReason) : undefined,
          createdAtMs: toMs(raw.createdAt),
        });
      });
      list.sort((a, b) => b.createdAtMs - a.createdAtMs);
      cb(list);
    },
    () => cb([])
  );
}

export function observeMyWithdrawals(
  uid: string,
  cb: (items: WithdrawalRequest[]) => void
): Unsubscribe {
  const q = query(collection(db, 'withdrawalRequests'), where('uid', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const list: WithdrawalRequest[] = [];
      snap.forEach((d) => {
        const raw = d.data();
        list.push({
          id: d.id,
          uid,
          userName: String(raw.userName || ''),
          userUsername: String(raw.userUsername || ''),
          amountNpr: Number(raw.amountNpr || 0),
          recipientEsewa: String(raw.recipientEsewa || ''),
          accountName: String(raw.accountName || ''),
          note: String(raw.note || ''),
          paymentRef: raw.paymentRef ? String(raw.paymentRef) : undefined,
          status: raw.status || 'pending',
          rejectionReason: raw.rejectionReason ? String(raw.rejectionReason) : undefined,
          createdAtMs: toMs(raw.createdAt),
        });
      });
      list.sort((a, b) => b.createdAtMs - a.createdAtMs);
      cb(list);
    },
    () => cb([])
  );
}

export function observeMyCreatorEarnings(
  uid: string,
  cb: (items: CreatorEarning[]) => void
): Unsubscribe {
  const q = query(collection(db, 'creatorEarnings'), where('creatorUid', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const list: CreatorEarning[] = [];
      snap.forEach((d) => {
        const raw = d.data();
        list.push({
          id: d.id,
          creatorUid: uid,
          senderUid: String(raw.senderUid || ''),
          senderName: String(raw.senderName || 'Supporter'),
          streamId: String(raw.streamId || ''),
          giftId: String(raw.giftId || ''),
          giftName: String(raw.giftName || 'Gift'),
          giftEmoji: String(raw.giftEmoji || '🎁'),
          grossNpr: Number(raw.grossNpr || 0),
          commissionNpr: Number(raw.commissionNpr || 0),
          netEarningNpr: Number(raw.netEarningNpr || 0),
          createdAtMs: toMs(raw.createdAt),
        });
      });
      list.sort((a, b) => b.createdAtMs - a.createdAtMs);
      cb(list);
    },
    () => cb([])
  );
}

export async function submitDepositRequest(
  user: UserDoc,
  input: {
    amountNpr: number;
    senderEsewa: string;
    transactionId: string;
    screenshotUrl?: string;
  }
): Promise<void> {
  assertRateLimit(`deposit:${user.uid}`, 3, 5 * 60_000, 'Too many deposit requests. Please wait a few minutes.');
  const amount = Math.round(Number(input.amountNpr));
  if (!Number.isFinite(amount) || amount < 50 || amount > 10000) {
    throw new Error('Deposit amount must be between NPR 50 and NPR 10,000.');
  }
  const senderEsewa = sanitizeText(input.senderEsewa, 40);
  const transactionId = sanitizeText(input.transactionId, 64);
  if (!senderEsewa || !transactionId) {
    throw new Error('Enter your payment number and transaction ID.');
  }
  if (input.screenshotUrl && !isSafeHttpsUrl(input.screenshotUrl, true)) {
    throw new Error('Invalid payment screenshot link.');
  }
  await addDoc(collection(db, 'depositRequests'), {
    uid: user.uid,
    userName: sanitizeText(user.displayName, 40) || 'Creator',
    userUsername: user.username,
    amountNpr: amount,
    senderEsewa,
    transactionId,
    screenshotUrl: input.screenshotUrl || '',
    status: 'pending',
    createdAt: serverTimestamp(),
  });
}

export async function submitActivationRequest(
  user: UserDoc,
  input: {
    senderEsewa: string;
    transactionId: string;
    govIdType: string;
    idFrontUrl: string;
    idBackUrl: string;
  }
): Promise<void> {
  assertRateLimit(`activation:${user.uid}`, 3, 5 * 60_000, 'Too many verification submissions. Please wait a few minutes.');
  if (!isSafeHttpsUrl(input.idFrontUrl, false) || !isSafeHttpsUrl(input.idBackUrl, false)) {
    throw new Error('Please upload valid front and back ID photos.');
  }
  await addDoc(collection(db, 'activationRequests'), {
    uid: user.uid,
    userName: sanitizeText(user.displayName, 40) || 'Creator',
    userUsername: user.username,
    feeNpr: 500,
    senderEsewa: sanitizeText(input.senderEsewa, 40),
    transactionId: sanitizeText(input.transactionId, 64),
    govIdType: sanitizeText(input.govIdType, 40),
    idFrontUrl: input.idFrontUrl,
    idBackUrl: input.idBackUrl,
    status: 'pending',
    createdAt: serverTimestamp(),
  });
}

export async function submitWithdrawalRequest(
  user: UserDoc,
  input: {
    amountNpr: number;
    recipientEsewa: string;
    accountName: string;
    note?: string;
  }
): Promise<void> {
  assertRateLimit(`withdraw:${user.uid}`, 3, 5 * 60_000, 'Too many withdrawal requests. Please wait a few minutes.');
  const amount = Math.round(Number(input.amountNpr));
  if (!Number.isFinite(amount) || amount < 100 || amount > 100000) {
    throw new Error('Withdrawal amount must be between NPR 100 and NPR 100,000.');
  }
  await addDoc(collection(db, 'withdrawalRequests'), {
    uid: user.uid,
    userName: sanitizeText(user.displayName, 40) || 'Creator',
    userUsername: user.username,
    amountNpr: amount,
    recipientEsewa: sanitizeText(input.recipientEsewa, 40),
    accountName: sanitizeText(input.accountName, 80),
    note: sanitizeText(input.note || '', 200),
    status: 'pending',
    createdAt: serverTimestamp(),
  });
}

// ============================================================
// ATOMIC LIVE GIFT TRANSFER
// ============================================================

export async function sendLiveGift(params: {
  stream: StreamDoc;
  sender: UserDoc;
  gift: GiftConfig;
  quantity?: number;
}): Promise<GiftSendResult> {
  const { stream, sender, gift } = params;
  const qty = Math.min(99, Math.max(1, Math.floor(Number(params.quantity) || 1)));

  if (!stream?.id || stream.id.startsWith('local-')) {
    throw new Error('Gifts can only be sent inside a live room.');
  }
  if (stream.status !== 'live') {
    throw new Error('This live broadcast has ended.');
  }
  if (sender.suspended) {
    throw new Error('Your account is currently suspended from sending gifts.');
  }
  if (sender.uid === stream.hostUid) {
    throw new Error('Hosts cannot send gifts in their own live room.');
  }

  const unitPrice = Math.round(Number(gift.priceNpr) || 0);
  if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
    throw new Error('This gift is currently unavailable.');
  }
  const rawCommission =
    Number.isFinite(Number(gift.commissionNpr)) && Number(gift.commissionNpr) >= 0
      ? Math.round(Number(gift.commissionNpr))
      : Math.round(unitPrice * 0.15);
  const unitCommission = Math.min(unitPrice - 1, Math.max(0, rawCommission));
  const totalPriceNpr = unitPrice * qty;
  const totalCommissionNpr = unitCommission * qty;
  const totalNetEarningNpr = totalPriceNpr - totalCommissionNpr;

  if (totalPriceNpr > 100000 || totalNetEarningNpr <= 0) {
    throw new Error('Gift total exceeds the single-transaction limit (NPR 100,000).');
  }

  assertRateLimit(`gift:${sender.uid}`, 12, 10_000, 'Sending gifts too fast. Please wait a second.');

  const rand = Math.random().toString(36).slice(2, 8);
  const giftTxId = `${sender.uid.slice(0, 12)}_${Date.now()}_${rand}`;
  const senderName = sanitizeText(sender.displayName, 40) || 'Supporter';
  const senderUsername = sanitizeText(sender.username, 24) || 'supporter';
  const receiverName = sanitizeText(stream.hostName, 40) || 'Host';
  const giftName = sanitizeText(gift.name, 32) || 'Gift';
  const giftEmoji = sanitizeText(gift.emoji, 8) || '🎁';
  const labelWithQty = qty > 1 ? `${giftName} x${qty}` : giftName;
  const chatText =
    qty > 1
      ? `sent ${giftEmoji} ${giftName} ×${qty} (${totalPriceNpr.toLocaleString('en-US')} NPR)`
      : `sent ${giftEmoji} ${giftName} (${totalPriceNpr.toLocaleString('en-US')} NPR)`;

  const senderWalletRef = doc(db, 'wallets', sender.uid);
  const hostWalletRef = doc(db, 'wallets', stream.hostUid);
  const giftTxRef = doc(db, 'giftTransactions', giftTxId);
  const earningRef = doc(db, 'creatorEarnings', giftTxId);
  const senderLedgerRef = doc(db, 'walletTransactions', `${giftTxId}_s`);
  const hostLedgerRef = doc(db, 'walletTransactions', `${giftTxId}_h`);
  const notifRef = doc(db, 'hostEarningsNotifications', stream.hostUid, 'items', giftTxId);
  const chatMsgRef = doc(db, 'streams', stream.id, 'messages', giftTxId);

  try {
    const senderBalanceAfterNpr = await runTransaction(db, async (tx) => {
      const senderSnap = await tx.get(senderWalletRef);
      const currentAvailable = senderSnap.exists()
        ? Number(senderSnap.data().availableBalanceNpr || 0)
        : 0;
      const currentSent = senderSnap.exists()
        ? Number(senderSnap.data().totalGiftsSentNpr || 0)
        : 0;

      if (currentAvailable < totalPriceNpr) {
        throw new Error(
          `Insufficient balance. You have NPR ${Math.round(currentAvailable).toLocaleString('en-US')} and need NPR ${totalPriceNpr.toLocaleString('en-US')}.`
        );
      }

      const nextAvailable = currentAvailable - totalPriceNpr;

      tx.update(senderWalletRef, {
        availableBalanceNpr: nextAvailable,
        totalGiftsSentNpr: currentSent + totalPriceNpr,
        lastGiftTxId: giftTxId,
        updatedAt: serverTimestamp(),
      });

      // Use merge + server-side increment so the sender never reads the host's private wallet balance.
      tx.set(
        hostWalletRef,
        {
          uid: stream.hostUid,
          creatorEarningsNpr: increment(totalNetEarningNpr),
          totalGiftsEarnedNpr: increment(totalNetEarningNpr),
          lastGiftTxId: giftTxId,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );

      tx.set(giftTxRef, {
        streamId: stream.id,
        senderUid: sender.uid,
        senderName,
        receiverUid: stream.hostUid,
        receiverName,
        giftId: gift.id,
        giftName: labelWithQty,
        giftEmoji,
        priceNpr: totalPriceNpr,
        commissionNpr: totalCommissionNpr,
        creatorNetNpr: totalNetEarningNpr,
        createdAt: serverTimestamp(),
      });

      tx.set(earningRef, {
        creatorUid: stream.hostUid,
        senderUid: sender.uid,
        senderName,
        streamId: stream.id,
        giftId: gift.id,
        giftName: labelWithQty,
        giftEmoji,
        grossNpr: totalPriceNpr,
        commissionNpr: totalCommissionNpr,
        netEarningNpr: totalNetEarningNpr,
        createdAt: serverTimestamp(),
      });

      tx.set(senderLedgerRef, {
        uid: sender.uid,
        type: 'gift_sent',
        amountNpr: -totalPriceNpr,
        balanceAfterNpr: nextAvailable,
        description: `Sent ${giftEmoji} ${labelWithQty} to ${receiverName}`,
        referenceId: giftTxId,
        createdAt: serverTimestamp(),
      });

      tx.set(hostLedgerRef, {
        uid: stream.hostUid,
        type: 'gift_earned',
        amountNpr: totalNetEarningNpr,
        description: `Received ${giftEmoji} ${labelWithQty} from ${senderName}`,
        referenceId: giftTxId,
        createdAt: serverTimestamp(),
      });

      tx.set(notifRef, {
        giftId: gift.id,
        giftName: labelWithQty,
        giftEmoji,
        netEarningNpr: totalNetEarningNpr,
        senderName,
        createdAt: serverTimestamp(),
      });

      tx.set(chatMsgRef, {
        senderUid: sender.uid,
        senderName,
        senderUsername,
        senderPhotoUrl: isSafeHttpsUrl(sender.photoUrl || '', true) ? sender.photoUrl || '' : '',
        senderPaidLive: Boolean(sender.paidLive),
        text: chatText,
        kind: 'gift',
        giftId: gift.id,
        giftName,
        giftEmoji,
        giftCount: qty,
        giftPriceNpr: totalPriceNpr,
        createdAt: serverTimestamp(),
      });

      return nextAvailable;
    });

    return {
      giftTxId,
      quantity: qty,
      totalPriceNpr,
      totalCommissionNpr,
      totalNetEarningNpr,
      senderBalanceAfterNpr,
    };
  } catch (err) {
    const code = extractErrCode(err);
    if (code === 'permission-denied') {
      throw new Error('Gift transfer blocked by database rules. Please publish the latest firestore.rules in Firebase Console.');
    }
    throw err;
  }
}

// ============================================================
// ACCOUNT DELETION
// ============================================================

export interface ReauthOptions {
  password?: string;
  provider?: 'password' | 'google';
}

export async function deleteMyAccountDataAndAuth(
  uid: string,
  reauth?: ReauthOptions
): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser || currentUser.uid !== uid) {
    throw new Error('Please sign in again before deleting your account.');
  }

  // Optional re-authentication before destructive deleteUser
  if (reauth?.provider === 'google') {
    await reauthenticateWithPopup(currentUser, new GoogleAuthProvider());
  } else if (reauth?.provider === 'password' && reauth.password && currentUser.email) {
    const cred = EmailAuthProvider.credential(currentUser.email, reauth.password);
    await reauthenticateWithCredential(currentUser, cred);
  }

  // Ensure recent login BEFORE modifying or deleting any Firestore documents.
  const lastSignInMs = currentUser.metadata?.lastSignInTime
    ? new Date(currentUser.metadata.lastSignInTime).getTime()
    : 0;
  if (!reauth && lastSignInMs && Date.now() - lastSignInMs > 4 * 60 * 1000) {
    const err = new Error('Please verify your identity to permanently delete your account.') as Error & {
      code?: string;
    };
    err.code = 'auth/requires-recent-login';
    throw err;
  }

  const endStreamsPromise = endAllMyLiveStreams(uid).catch(() => {});

  // Delete authored posts (in chunks of 400)
  const postsSnap = await getDocs(query(collection(db, 'posts'), where('authorUid', '==', uid))).catch(
    () => null
  );
  // Delete outgoing follows
  const followsSnap = await getDocs(
    query(collection(db, 'follows'), where('followerUid', '==', uid))
  ).catch(() => null);

  await endStreamsPromise;

  const refsToDelete = [
    ...(postsSnap ? postsSnap.docs.map((d) => d.ref) : []),
    ...(followsSnap ? followsSnap.docs.map((d) => d.ref) : []),
  ];
  for (let i = 0; i < refsToDelete.length; i += 400) {
    const batch = writeBatch(db);
    refsToDelete.slice(i, i + 400).forEach((r) => batch.delete(r));
    await batch.commit().catch(() => {});
  }

  // Delete presence, public profile, and private user doc (individually tolerated if rules haven't been published yet)
  await deleteDoc(doc(db, 'userPresence', uid)).catch(() => {});
  await deleteDoc(doc(db, 'publicProfiles', uid)).catch(() => {});
  await deleteDoc(doc(db, 'users', uid)).catch(() => {});

  // Delete Firebase Auth account
  try {
    await deleteUser(currentUser);
  } catch (authErr) {
    const code = extractErrCode(authErr);
    if (code === 'auth/requires-recent-login') {
      const err = new Error('For your security, please re-authenticate to delete your account.') as Error & {
        code?: string;
      };
      err.code = 'auth/requires-recent-login';
      throw err;
    }
    throw authErr;
  }

  try {
    window.localStorage.removeItem(`tapcast_terms_v1_${uid}`);
    window.localStorage.removeItem(`tapcast_mod_v1_${uid}`);
  } catch {
    // ignore storage failures
  }
}

// ============================================================
// SOCIAL NOTIFICATIONS (FOLLOWS, LIKES, COMMENTS)
// ============================================================

async function writeAppNotificationFromActorUid(params: {
  recipientUid: string;
  actorUid: string;
  type: NotificationType;
  postId?: string;
  postImageUrl?: string;
  commentText?: string;
  deterministicId?: string;
}): Promise<void> {
  if (!params.recipientUid || !params.actorUid || params.recipientUid === params.actorUid) return;
  const actorSnap = await getDoc(doc(db, 'publicProfiles', params.actorUid)).catch(() => null);
  const raw = actorSnap?.exists() ? (actorSnap.data() as Record<string, unknown>) : {};
  await writeAppNotification({
    recipientUid: params.recipientUid,
    actorUid: params.actorUid,
    actorName: pickNonEmpty(raw.displayName, raw.name, 'Creator'),
    actorUsername: pickNonEmpty(raw.username, raw.handle, `user_${params.actorUid.slice(0, 6).toLowerCase()}`).replace(/^@+/, ''),
    actorPhotoUrl: pickNonEmpty(raw.photoUrl, raw.photoURL, raw.avatarUrl),
    actorPaidLive: Boolean(raw.paidLive ?? raw.isPaidLive ?? false),
    type: params.type,
    postId: params.postId,
    postImageUrl: params.postImageUrl,
    commentText: params.commentText,
    deterministicId: params.deterministicId,
  });
}

export async function writeAppNotification(params: {
  recipientUid: string;
  actorUid: string;
  actorName: string;
  actorUsername: string;
  actorPhotoUrl: string;
  actorPaidLive: boolean;
  type: NotificationType;
  postId?: string;
  postImageUrl?: string;
  commentText?: string;
  deterministicId?: string;
}): Promise<void> {
  if (!params.recipientUid || !params.actorUid || params.recipientUid === params.actorUid) return;
  const now = Date.now();
  const notifId =
    params.deterministicId || `${params.type}_${now}_${Math.random().toString(36).slice(2, 7)}`;
  const ref = doc(db, 'users', params.recipientUid, 'notifications', notifId);
  await setDoc(ref, {
    recipientUid: params.recipientUid,
    actorUid: params.actorUid,
    actorName: sanitizeText(params.actorName, 40) || 'Creator',
    actorUsername: sanitizeText(params.actorUsername, 24).replace(/^@+/, ''),
    actorPhotoUrl: isSafeHttpsUrl(params.actorPhotoUrl, false) ? params.actorPhotoUrl : '',
    actorPaidLive: Boolean(params.actorPaidLive),
    type: params.type,
    ...(params.postId ? { postId: params.postId } : {}),
    ...(params.postImageUrl && isSafeHttpsUrl(params.postImageUrl, false)
      ? { postImageUrl: params.postImageUrl }
      : {}),
    ...(params.commentText ? { commentText: sanitizeText(params.commentText, 300) } : {}),
    read: false,
    createdAtMs: now,
    createdAt: serverTimestamp(),
  });
}

export function observeMyNotifications(
  uid: string,
  cb: (items: AppNotification[]) => void
): Unsubscribe {
  if (!uid) {
    cb([]);
    return () => {};
  }
  const q = query(
    collection(db, 'users', uid, 'notifications'),
    orderBy('createdAtMs', 'desc'),
    limit(80)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items: AppNotification[] = [];
      snap.forEach((d) => {
        const raw = d.data() as Record<string, unknown>;
        const type = raw.type;
        if (type !== 'follow' && type !== 'like' && type !== 'comment') return;
        items.push({
          id: d.id,
          recipientUid: String(raw.recipientUid || uid),
          actorUid: String(raw.actorUid || ''),
          actorName: String(raw.actorName || 'Creator'),
          actorUsername: String(raw.actorUsername || 'creator').replace(/^@+/, ''),
          actorPhotoUrl: String(raw.actorPhotoUrl || ''),
          actorPaidLive: Boolean(raw.actorPaidLive),
          type,
          postId: raw.postId ? String(raw.postId) : undefined,
          postImageUrl: raw.postImageUrl ? String(raw.postImageUrl) : undefined,
          commentText: raw.commentText ? String(raw.commentText) : undefined,
          read: raw.read === true,
          createdAtMs: Number(raw.createdAtMs || toMs(raw.createdAt) || 0),
        });
      });
      items.sort((a, b) => b.createdAtMs - a.createdAtMs);
      cb(items);
    },
    () => cb([])
  );
}

export async function markAllNotificationsRead(
  uid: string,
  items: AppNotification[]
): Promise<void> {
  if (!uid) return;
  const unread = items.filter((n) => !n.read).slice(0, 100);
  if (unread.length === 0) return;
  const batch = writeBatch(db);
  unread.forEach((n) => {
    batch.update(doc(db, 'users', uid, 'notifications', n.id), { read: true });
  });
  await batch.commit().catch(() => {});
}

export async function markNotificationRead(uid: string, notifId: string): Promise<void> {
  if (!uid || !notifId) return;
  await updateDoc(doc(db, 'users', uid, 'notifications', notifId), { read: true }).catch(() => {});
}

export async function deleteAppNotification(uid: string, notifId: string): Promise<void> {
  if (!uid || !notifId) return;
  await deleteDoc(doc(db, 'users', uid, 'notifications', notifId)).catch(() => {});
}

export async function fetchFeedPostById(postId: string): Promise<FeedPost | null> {
  if (!postId) return null;
  try {
    const snap = await getDoc(doc(db, 'posts', postId));
    if (!snap.exists()) return null;
    return mapFeedPost(snap.id, snap.data() as Record<string, unknown>);
  } catch {
    return null;
  }
}

