// Client-side input sanitization, URL safety validation, and anti-bot rate limiting.

const rateBuckets = new Map<string, number[]>();
const lastContentMap = new Map<string, { text: string; at: number }>();

const CONTROL_CHAR_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\uFEFF]/g;

/**
 * Strips invisible control/zero-width characters and caps length to keep text clean and safe.
 */
export function sanitizeText(value: string, maxLength: number): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(CONTROL_CHAR_RE, '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim()
    .slice(0, maxLength);
}

/**
 * Verifies a URL uses strict HTTPS (or is empty when optional). Blocks javascript:, data:, and http:.
 */
export function isSafeHttpsUrl(value?: string | null, allowEmpty = true): boolean {
  if (!value) return allowEmpty;
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return allowEmpty;
  if (trimmed.length > 2048) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

/**
 * Enforces an in-memory sliding-window throttle to reduce automated spam and rapid abuse.
 */
export function assertRateLimit(
  actionKey: string,
  maxActions: number,
  windowMs: number,
  friendlyMessage?: string
): void {
  const now = Date.now();
  const prev = rateBuckets.get(actionKey) || [];
  const active = prev.filter((ts) => now - ts < windowMs);
  if (active.length >= maxActions) {
    const retrySec = Math.max(1, Math.ceil((windowMs - (now - active[0])) / 1000));
    throw new Error(
      friendlyMessage || `Please slow down and try again in ${retrySec}s.`
    );
  }
  active.push(now);
  rateBuckets.set(actionKey, active);
}

/**
 * Blocks exact repeated messages/comments sent back-to-back within the cooldown window.
 */
export function assertNotDuplicateSpam(
  actionKey: string,
  text: string,
  cooldownMs = 8000
): void {
  const normalized = text.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!normalized) return;
  const now = Date.now();
  const last = lastContentMap.get(actionKey);
  if (last && last.text === normalized && now - last.at < cooldownMs) {
    throw new Error('Please avoid sending the exact same message repeatedly.');
  }
  lastContentMap.set(actionKey, { text: normalized, at: now });
}

/**
 * Masks sensitive account identifiers (e.g., eSewa ID / phone / email) for safe display.
 */
export function maskSensitiveValue(value: string): string {
  const clean = value.trim();
  if (!clean) return '';
  if (clean.includes('@')) {
    const [local, domain] = clean.split('@');
    if (!domain) return '***';
    const vis = local.slice(0, 2);
    return `${vis}${'*'.repeat(Math.max(2, local.length - 2))}@${domain}`;
  }
  if (clean.length <= 4) return '*'.repeat(clean.length);
  return `${clean.slice(0, 2)}${'*'.repeat(Math.max(2, clean.length - 4))}${clean.slice(-2)}`;
}
