import type { GiftConfig } from './types';

export const APP_NAME = 'TapCast';
export const TERMS_VERSION = '1.0';
export const ADMIN_EMAIL = 'xufexff@gmail.com';

export const ESEWA_RECEIVER_ID = '9700456978';
export const ESEWA_RECEIVER_NAME = 'Samjhana Sunuwar Yadav';

export const PAID_LIVE_FEE_NPR = 500;
export const MIN_DEPOSIT_NPR = 50;
export const MAX_DEPOSIT_NPR = 10000;
export const MIN_WITHDRAWAL_NPR = 100;
export const FREE_DAILY_LIVE_SECONDS = 1800; // 30 minutes
export const MAX_CO_HOSTS = 5;

export const GOV_ID_TYPES = [
  'Citizenship',
  'Driving License',
  'Passport',
  'Voter Card',
] as const;

export const STREAM_CATEGORIES = [
  'Just Chatting',
  'Music',
  'Gaming',
  'Talent',
  'Lifestyle',
  'News & Talk',
] as const;

export const STAGE_BACKDROP_VERTICAL = '/src/assets/images/live_stage_backdrop_1798624200262.jpg';
export const STAGE_BACKDROP_WIDE = '/src/assets/images/live_studio_wide_1798624199261.jpg';

export const DEFAULT_GIFTS: GiftConfig[] = [
  {
    id: 'rose',
    name: 'Rose',
    emoji: '🌹',
    priceNpr: 25,
    commissionNpr: 4,
    creatorNetNpr: 21,
    enabled: true,
    sortOrder: 1,
  },
  {
    id: 'chiya',
    name: 'Chiya',
    emoji: '☕',
    priceNpr: 50,
    commissionNpr: 8,
    creatorNetNpr: 42,
    enabled: true,
    sortOrder: 2,
  },
  {
    id: 'momo',
    name: 'Momo',
    emoji: '🥟',
    priceNpr: 100,
    commissionNpr: 15,
    creatorNetNpr: 85,
    enabled: true,
    sortOrder: 3,
  },
  {
    id: 'guitar',
    name: 'Guitar',
    emoji: '🎸',
    priceNpr: 200,
    commissionNpr: 30,
    creatorNetNpr: 170,
    enabled: true,
    sortOrder: 4,
  },
  {
    id: 'everest',
    name: 'Everest',
    emoji: '🏔️',
    priceNpr: 500,
    commissionNpr: 75,
    creatorNetNpr: 425,
    enabled: true,
    sortOrder: 5,
  },
  {
    id: 'crown',
    name: 'Crown',
    emoji: '👑',
    priceNpr: 1000,
    commissionNpr: 150,
    creatorNetNpr: 850,
    enabled: true,
    sortOrder: 6,
  },
];

export function getNepalDateKey(date = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kathmandu',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    const nepalOffsetMs = 345 * 60 * 1000;
    return new Date(date.getTime() + nepalOffsetMs).toISOString().slice(0, 10);
  }
}

export function formatMmSs(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatCompactCount(count: number): string {
  const n = Math.max(0, Math.floor(count || 0));
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  return String(n);
}

export function formatNpr(amount: number): string {
  const val = Number.isFinite(amount) ? amount : 0;
  return `NPR ${Math.round(val).toLocaleString('en-US')}`;
}

export function formatRelativeTime(timestampMs: number): string {
  if (!timestampMs) return 'Just now';
  const diffSec = Math.max(0, Math.floor((Date.now() - timestampMs) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  return new Date(timestampMs).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
}

export function buildStreamShareUrl(streamId: string): string {
  return `${window.location.origin}/live/${encodeURIComponent(streamId)}`;
}

/**
 * Consumer-safe error message formatter (never exposes internal service names).
 */
export function friendlyAuthError(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code: unknown }).code)
      : '';
  switch (code) {
    case 'auth/popup-closed-by-user':
      return 'Sign-in window was closed before completing.';
    case 'auth/popup-blocked':
      return 'Pop-up was blocked by your browser. Please allow pop-ups and try again.';
    case 'auth/cancelled-popup-request':
      return 'A sign-in window is already open. Please finish or close it first.';
    case 'auth/unauthorized-domain':
      return 'Sign-in is not yet enabled on this web address. Please contact support or try another address.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/user-disabled':
      return 'This account has been disabled. Please contact support.';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'Incorrect email or password. Please check and try again.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Try signing in instead.';
    case 'auth/weak-password':
      return 'Password must be at least 6 characters long.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a moment and try again.';
    case 'auth/invalid-phone-number':
      return 'Please enter a valid international phone number (e.g. +97798XXXXXXXX).';
    case 'auth/invalid-verification-code':
      return 'That verification code is incorrect. Please check and try again.';
    case 'auth/code-expired':
      return 'That verification code expired. Request a new code to continue.';
    case 'auth/billing-not-enabled':
    case 'auth/operation-not-allowed':
    case 'auth/quota-exceeded':
    case 'auth/captcha-check-failed':
      return 'SMS verification is temporarily unavailable. Please use Google or Email sign-in.';
    case 'auth/network-request-failed':
      return 'Network connection lost. Check your internet and try again.';
    default:
      return 'Unable to complete that request right now. Please try again.';
  }
}

export function isVerifiedAdminEmail(email?: string | null, emailVerified?: boolean): boolean {
  return Boolean(emailVerified && email && email.toLowerCase() === ADMIN_EMAIL.toLowerCase());
}

export function getInitials(name: string): string {
  const parts = (name || 'T').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'T';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
