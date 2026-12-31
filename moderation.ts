import { doc, onSnapshot, serverTimestamp, setDoc, type Unsubscribe } from 'firebase/firestore';
import { db } from './firebase';
import type {
  ModerationAlertPayload,
  ModerationPenalty,
  ModerationState,
  ModerationSurface,
  StrikeRecord,
} from './types';

export const TEN_DAYS_MS = 10 * 24 * 60 * 60 * 1000;
const STORAGE_PREFIX = 'tapcast_moderation_v1_';

// Whole-word normalized explicit/profanity/abuse list (English + Nepali/Hindi transliterated)
const EXPLICIT_EXACT_WORDS = new Set([
  // English profanity & explicit terms
  'fuck', 'fucker', 'fucking', 'fucked', 'fucks', 'motherfucker', 'motherfucking', 'mofo',
  'shit', 'shitty', 'bullshit', 'shitting', 'dipshit',
  'bitch', 'bitches', 'bitching', 'sonofabitch',
  'asshole', 'arsehole', 'dumbass', 'jackass', 'bastard',
  'cunt', 'cunts', 'dick', 'dickhead', 'cock', 'cocksucker', 'pussy',
  'whore', 'slut', 'skank', 'boobs', 'tits', 'titties', 'penis', 'vagina',
  'nigger', 'nigga', 'faggot', 'fag', 'retard', 'retarded',
  'porn', 'porno', 'pornography', 'hentai', 'nude', 'nudes', 'xxx', 'sexchat',
  'blowjob', 'handjob', 'boobjob', 'cum', 'cumming', 'dildo', 'orgasm', 'rape', 'rapist',
  'kys', 'killurself', 'killyourself', 'suckmydick', 'gofuckyourself',
  // Nepali & Hindi transliterated explicit profanity
  'muji', 'randi', 'randiko', 'machikne', 'machikni', 'chikne', 'lado', 'puti', 'geda',
  'jatho', 'jatha', 'khate', 'madarchod', 'mc', 'bhenchod', 'behenchod', 'bc', 'chutiya',
  'chutiye', 'harami', 'kamina', 'kamine', 'gandu', 'bhadwa', 'bhadwe', 'lund', 'bhosdi',
  'bhosdike', 'bsdk', 'chodu', 'chod', 'lauda', 'loda', 'lode', 'saala', 'saale', 'teri',
]);

// Multi-word / spaced / obfuscated explicit phrases (checked after stripping separators inside phrases)
const EXPLICIT_PHRASES = [
  'kill yourself',
  'go fuck yourself',
  'suck my dick',
  'son of a bitch',
  'mother fucker',
  'send nudes',
  'randi ko choro',
  'randi ko',
  'ma chikne',
  'teri maa ki',
  'bhen chod',
  'madar chod',
  'bhosdi ke',
];

// Core root tokens caught even when joined with punctuation/numbers (e.g., f*u*c*k, sh!t, b1tch)
const OBFUSCATED_PATTERNS: RegExp[] = [
  /\bf+[\s._*\-!@#$%^&]*[uuv*]+[\s._*\-!@#$%^&]*c+[\s._*\-!@#$%^&]*k+\w*/i,
  /\bs+[\s._*\-!@#$%^&]*h+[\s._*\-!@#$%^&]*[i1!|]+[\s._*\-!@#$%^&]*t+(?:t?y|t?ing|s)?\b/i,
  /\bb+[\s._*\-!@#$%^&]*[i1!|]+[\s._*\-!@#$%^&]*t+[\s._*\-!@#$%^&]*c+[\s._*\-!@#$%^&]*h+(?:es|ing)?\b/i,
  /\bm+[\s._*\-!@#$%^&]*o+[\s._*\-!@#$%^&]*t+[\s._*\-!@#$%^&]*h+[\s._*\-!@#$%^&]*e+[\s._*\-!@#$%^&]*r+[\s._*\-!@#$%^&]*f+[\s._*\-!@#$%^&]*u+[\s._*\-!@#$%^&]*c+[\s._*\-!@#$%^&]*k+\w*/i,
  /\bc+[\s._*\-!@#$%^&]*u+[\s._*\-!@#$%^&]*n+[\s._*\-!@#$%^&]*t+s?\b/i,
  /\bp+[\s._*\-!@#$%^&]*o+[\s._*\-!@#$%^&]*r+[\s._*\-!@#$%^&]*n+(?:o|ography)?\b/i,
  /\bn+[\s._*\-!@#$%^&]*[i1!|]+[\s._*\-!@#$%^&]*g+[\s._*\-!@#$%^&]*g+[\s._*\-!@#$%^&]*[ae3r]+s?\b/i,
  /\bm+[\s._*\-!@#$%^&]*u+[\s._*\-!@#$%^&]*j+[\s._*\-!@#$%^&]*[i1!|]+\b/i,
  /\br+[\s._*\-!@#$%^&]*a+[\s._*\-!@#$%^&]*n+[\s._*\-!@#$%^&]*d+[\s._*\-!@#$%^&]*[i1!|]+\b/i,
  /\bm+[\s._*\-!@#$%^&]*a+[\s._*\-!@#$%^&]*c+[\s._*\-!@#$%^&]*h+[\s._*\-!@#$%^&]*[i1!|]+k+n+[e3i1]\b/i,
  /\bc+[\s._*\-!@#$%^&]*h+[\s._*\-!@#$%^&]*u+[\s._*\-!@#$%^&]*t+[\s._*\-!@#$%^&]*[i1!|]+y+a+\b/i,
];

// False-positive guard for innocent words
const SAFE_WORDS = new Set([
  'class', 'classic', 'assistant', 'pass', 'passed', 'passing', 'passenger',
  'glass', 'grass', 'mass', 'assign', 'assignment', 'asset', 'assets', 'assess',
  'assessment', 'assumption', 'assume', 'associate', 'button', 'hello', 'document',
  'analysis', 'grape', 'grapes', 'cocktail', 'title', 'subtitle', 'scunthorpe',
  'penistone', 'dickinson', 'cucumber', 'documentary', 'accumulate', 'mcqueen', 'bc',
]);

function normalizeLeetspeak(input: string): string {
  return input
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/0/g, 'o')
    .replace(/1/g, 'i')
    .replace(/!/g, 'i')
    .replace(/\|/g, 'i')
    .replace(/3/g, 'e')
    .replace(/4/g, 'a')
    .replace(/@/g, 'a')
    .replace(/5/g, 's')
    .replace(/\$/g, 's')
    .replace(/7/g, 't')
    .replace(/8/g, 'b')
    .replace(/[*•·]/g, '');
}

function collapseRepeats(word: string): string {
  return word.replace(/(.)\1{2,}/g, '$1$1').replace(/(.)\1+$/g, '$1');
}

function collapseSingle(word: string): string {
  return word.replace(/(.)\1+/g, '$1');
}

export interface ExplicitCheckResult {
  flagged: boolean;
  category?: string;
}

/**
 * Checks user-generated text for explicit, profane, or abusive language.
 * Uses strict token boundaries, leetspeak folding, and obfuscated-pattern guards
 * without matching innocent everyday words.
 */
export function detectExplicitLanguage(raw: string): ExplicitCheckResult {
  if (!raw || typeof raw !== 'string') return { flagged: false };
  const trimmed = raw.trim();
  if (!trimmed) return { flagged: false };

  // Strip zero-width evasion characters
  const stripped = trimmed.replace(/[\u200B-\u200F\uFEFF\u00AD]/g, '');
  const normalized = normalizeLeetspeak(stripped);

  // 1. Check multi-word explicit phrases
  const phraseNorm = normalized.replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  for (const phrase of EXPLICIT_PHRASES) {
    if (phraseNorm.includes(phrase)) {
      return { flagged: true, category: 'Explicit or abusive phrase' };
    }
  }

  // 2. Check word tokens (avoid false positives via SAFE_WORDS)
  const rawTokens = normalized.split(/[^a-z0-9]+/).filter(Boolean);
  for (const tok of rawTokens) {
    if (SAFE_WORDS.has(tok)) continue;
    // Skip super short ambiguous 2-letter acronyms like 'mc'/'bc' unless exact profanity
    if (tok === 'mc' || tok === 'bc') continue;
    if (EXPLICIT_EXACT_WORDS.has(tok)) {
      return { flagged: true, category: 'Explicit or profane language' };
    }
    const collapsed = collapseRepeats(tok);
    if (!SAFE_WORDS.has(collapsed) && EXPLICIT_EXACT_WORDS.has(collapsed)) {
      return { flagged: true, category: 'Explicit or profane language' };
    }
    const single = collapseSingle(tok);
    if (single.length >= 4 && !SAFE_WORDS.has(single) && EXPLICIT_EXACT_WORDS.has(single)) {
      return { flagged: true, category: 'Explicit or profane language' };
    }
  }

  // 3. Check obfuscated / spaced-out patterns (e.g. "f.u.c.k", "s h i t")
  for (const re of OBFUSCATED_PATTERNS) {
    if (re.test(stripped)) {
      return { flagged: true, category: 'Obfuscated explicit language' };
    }
  }

  return { flagged: false };
}

export function createEmptyModerationState(uid: string): ModerationState {
  return {
    uid,
    totalStrikes: 0,
    postSuspendedUntilMs: 0,
    postPermanentlySuspended: false,
    commentSuspendedUntilMs: 0,
    commentPermanentlySuspended: false,
    messageSuspendedUntilMs: 0,
    messagePermanentlySuspended: false,
    accountSuspended: false,
    history: [],
    updatedAtMs: Date.now(),
  };
}

function readLocalModeration(uid: string): ModerationState | null {
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ModerationState>;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      ...createEmptyModerationState(uid),
      ...parsed,
      uid,
      totalStrikes: Math.max(0, Number(parsed.totalStrikes || 0)),
      postSuspendedUntilMs: Math.max(0, Number(parsed.postSuspendedUntilMs || 0)),
      postPermanentlySuspended: Boolean(parsed.postPermanentlySuspended),
      commentSuspendedUntilMs: Math.max(0, Number(parsed.commentSuspendedUntilMs || 0)),
      commentPermanentlySuspended: Boolean(parsed.commentPermanentlySuspended),
      messageSuspendedUntilMs: Math.max(0, Number(parsed.messageSuspendedUntilMs || 0)),
      messagePermanentlySuspended: Boolean(parsed.messagePermanentlySuspended),
      accountSuspended: Boolean(parsed.accountSuspended),
      history: Array.isArray(parsed.history) ? parsed.history.slice(-20) : [],
      updatedAtMs: Number(parsed.updatedAtMs || 0),
    };
  } catch {
    return null;
  }
}

function writeLocalModeration(state: ModerationState): void {
  try {
    window.localStorage.setItem(`${STORAGE_PREFIX}${state.uid}`, JSON.stringify(state));
  } catch {
    // ignore storage limits
  }
}

/**
 * Merges two moderation states monotonically so strikes and bans can never be lowered client-side.
 */
export function mergeModerationStates(a: ModerationState, b: ModerationState): ModerationState {
  const historyMap = new Map<string, StrikeRecord>();
  for (const item of [...(a.history || []), ...(b.history || [])]) {
    if (item && item.id) historyMap.set(item.id, item);
  }
  const mergedHistory = Array.from(historyMap.values())
    .sort((x, y) => x.createdAtMs - y.createdAtMs)
    .slice(-20);

  return {
    uid: a.uid || b.uid,
    totalStrikes: Math.max(a.totalStrikes, b.totalStrikes),
    postSuspendedUntilMs: Math.max(a.postSuspendedUntilMs, b.postSuspendedUntilMs),
    postPermanentlySuspended: a.postPermanentlySuspended || b.postPermanentlySuspended,
    commentSuspendedUntilMs: Math.max(a.commentSuspendedUntilMs, b.commentSuspendedUntilMs),
    commentPermanentlySuspended: a.commentPermanentlySuspended || b.commentPermanentlySuspended,
    messageSuspendedUntilMs: Math.max(a.messageSuspendedUntilMs, b.messageSuspendedUntilMs),
    messagePermanentlySuspended: a.messagePermanentlySuspended || b.messagePermanentlySuspended,
    accountSuspended: a.accountSuspended || b.accountSuspended,
    lastSurface: b.updatedAtMs >= a.updatedAtMs ? b.lastSurface : a.lastSurface,
    lastPenalty: b.updatedAtMs >= a.updatedAtMs ? b.lastPenalty : a.lastPenalty,
    history: mergedHistory,
    updatedAtMs: Math.max(a.updatedAtMs, b.updatedAtMs),
  };
}

export function getInitialModerationState(uid: string): ModerationState {
  return readLocalModeration(uid) || createEmptyModerationState(uid);
}

export function observeModerationState(
  uid: string,
  cb: (state: ModerationState) => void
): Unsubscribe {
  const local = getInitialModerationState(uid);
  cb(local);

  return onSnapshot(
    doc(db, 'moderationStates', uid),
    (snap) => {
      const currentLocal = getInitialModerationState(uid);
      if (!snap.exists()) {
        cb(currentLocal);
        return;
      }
      const raw = snap.data() as Record<string, unknown>;
      const remote: ModerationState = {
        uid,
        totalStrikes: Math.max(0, Number(raw.totalStrikes || 0)),
        postSuspendedUntilMs: Math.max(0, Number(raw.postSuspendedUntilMs || 0)),
        postPermanentlySuspended: Boolean(raw.postPermanentlySuspended),
        commentSuspendedUntilMs: Math.max(0, Number(raw.commentSuspendedUntilMs || 0)),
        commentPermanentlySuspended: Boolean(raw.commentPermanentlySuspended),
        messageSuspendedUntilMs: Math.max(0, Number(raw.messageSuspendedUntilMs || 0)),
        messagePermanentlySuspended: Boolean(raw.messagePermanentlySuspended),
        accountSuspended: Boolean(raw.accountSuspended),
        lastSurface: raw.lastSurface as ModerationSurface | undefined,
        lastPenalty: raw.lastPenalty as ModerationPenalty | undefined,
        history: Array.isArray(raw.history) ? (raw.history as StrikeRecord[]).slice(-20) : [],
        updatedAtMs: Number(raw.updatedAtMs || Date.now()),
      };
      const merged = mergeModerationStates(currentLocal, remote);
      writeLocalModeration(merged);
      cb(merged);
    },
    () => {
      // Keep enforcing local state even if Firestore rules are pending publish
      cb(getInitialModerationState(uid));
    }
  );
}

function getSurfaceBucket(surface: ModerationSurface): 'post' | 'comment' | 'message' {
  if (surface === 'post') return 'post';
  if (surface === 'message') return 'message';
  return 'comment';
}

export function getSurfaceLabel(surface: ModerationSurface): string {
  switch (surface) {
    case 'post':
      return 'Post Uploads';
    case 'comment':
      return 'Post Comments';
    case 'live_comment':
      return 'Live Chat Comments';
    case 'message':
      return 'Direct Messages';
    case 'profile':
      return 'Profile Text';
    case 'stream':
      return 'Live Room Title';
  }
}

export interface SurfaceRestriction {
  blocked: boolean;
  permanent: boolean;
  untilMs: number;
  reason: string;
}

export function getSurfaceRestriction(
  state: ModerationState,
  surface: ModerationSurface,
  now = Date.now()
): SurfaceRestriction {
  if (state.accountSuspended) {
    return {
      blocked: true,
      permanent: true,
      untilMs: 0,
      reason: 'Your account is permanently suspended due to repeated explicit-language violations.',
    };
  }
  const bucket = getSurfaceBucket(surface);
  if (bucket === 'post') {
    if (state.postPermanentlySuspended) {
      return {
        blocked: true,
        permanent: true,
        untilMs: 0,
        reason: 'Post uploads have been permanently suspended on your account.',
      };
    }
    if (state.postSuspendedUntilMs > now) {
      return {
        blocked: true,
        permanent: false,
        untilMs: state.postSuspendedUntilMs,
        reason: `Post uploads are suspended for ${formatSuspensionRemaining(state.postSuspendedUntilMs, now)}.`,
      };
    }
  } else if (bucket === 'message') {
    if (state.messagePermanentlySuspended) {
      return {
        blocked: true,
        permanent: true,
        untilMs: 0,
        reason: 'Direct messaging has been permanently suspended on your account.',
      };
    }
    if (state.messageSuspendedUntilMs > now) {
      return {
        blocked: true,
        permanent: false,
        untilMs: state.messageSuspendedUntilMs,
        reason: `Direct messaging is suspended for ${formatSuspensionRemaining(state.messageSuspendedUntilMs, now)}.`,
      };
    }
  } else {
    if (state.commentPermanentlySuspended) {
      return {
        blocked: true,
        permanent: true,
        untilMs: 0,
        reason: 'Commenting has been permanently suspended on your account.',
      };
    }
    if (state.commentSuspendedUntilMs > now) {
      return {
        blocked: true,
        permanent: false,
        untilMs: state.commentSuspendedUntilMs,
        reason: `Commenting is suspended for ${formatSuspensionRemaining(state.commentSuspendedUntilMs, now)}.`,
      };
    }
  }
  return { blocked: false, permanent: false, untilMs: 0, reason: '' };
}

export function formatSuspensionRemaining(untilMs: number, now = Date.now()): string {
  const diffMs = Math.max(0, untilMs - now);
  const totalMinutes = Math.ceil(diffMs / 60_000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  if (days >= 1) {
    return `${days}d ${hours}h`;
  }
  if (hours >= 1) {
    const mins = totalMinutes % 60;
    return `${hours}h ${mins}m`;
  }
  return `${Math.max(1, totalMinutes)}m`;
}

/**
 * Records a moderation strike following the strict 4-step escalation ladder:
 * 1st strike -> Warning
 * 2nd strike -> 10-day suspension of the violated feature (post / comment / message)
 * 3rd strike -> Permanent suspension of that feature
 * 4th strike -> Automatic full account suspension
 */
export async function recordExplicitStrike(
  uid: string,
  currentState: ModerationState,
  surface: ModerationSurface,
  matchedCategory?: string
): Promise<{ nextState: ModerationState; alert: ModerationAlertPayload }> {
  const now = Date.now();
  const base = mergeModerationStates(currentState, getInitialModerationState(uid));
  const nextStrikes = base.totalStrikes + 1;
  const bucket = getSurfaceBucket(surface);

  let penalty: ModerationPenalty = 'warning';
  let suspendedUntilMs: number | undefined;

  const nextState: ModerationState = {
    ...base,
    uid,
    totalStrikes: nextStrikes,
    lastSurface: surface,
    updatedAtMs: now,
  };

  if (nextStrikes === 1) {
    penalty = 'warning';
  } else if (nextStrikes === 2) {
    penalty = 'suspend_10d';
    suspendedUntilMs = now + TEN_DAYS_MS;
    if (bucket === 'post') nextState.postSuspendedUntilMs = Math.max(nextState.postSuspendedUntilMs, suspendedUntilMs);
    else if (bucket === 'message') nextState.messageSuspendedUntilMs = Math.max(nextState.messageSuspendedUntilMs, suspendedUntilMs);
    else nextState.commentSuspendedUntilMs = Math.max(nextState.commentSuspendedUntilMs, suspendedUntilMs);
  } else if (nextStrikes === 3) {
    penalty = 'suspend_perm';
    if (bucket === 'post') nextState.postPermanentlySuspended = true;
    else if (bucket === 'message') nextState.messagePermanentlySuspended = true;
    else nextState.commentPermanentlySuspended = true;
  } else {
    penalty = 'suspend_account';
    nextState.accountSuspended = true;
  }

  nextState.lastPenalty = penalty;
  const record: StrikeRecord = {
    id: `strike_${now}_${nextStrikes}`,
    surface,
    penalty,
    strikeNumber: nextStrikes,
    createdAtMs: now,
  };
  nextState.history = [...base.history, record].slice(-20);

  // Persist immediately locally for zero-delay enforcement
  writeLocalModeration(nextState);

  // Sync monotonically to Firestore (never blocks the warning UI)
  void setDoc(
    doc(db, 'moderationStates', uid),
    {
      ...nextState,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  ).catch(() => {});

  if (nextState.accountSuspended) {
    void setDoc(
      doc(db, 'users', uid),
      {
        suspended: true,
        suspendReason: 'Automatically suspended after repeated explicit-language violations.',
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    ).catch(() => {});
    void setDoc(
      doc(db, 'publicProfiles', uid),
      {
        suspended: true,
        liveNow: false,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    ).catch(() => {});
  }

  return {
    nextState,
    alert: {
      surface,
      penalty,
      strikeNumber: nextStrikes,
      suspendedUntilMs,
      matchedCategory,
    },
  };
}
