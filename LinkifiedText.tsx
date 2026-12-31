import type { ReactNode } from 'react';
import { ExternalLink } from 'lucide-react';

export type LinkTone = 'dark' | 'pink' | 'overlay';

interface LinkifiedTextProps {
  text: string;
  tone?: LinkTone;
  className?: string;
  onHashtagClick?: (tag: string) => void;
  /** Render a slightly smaller inline Open button for tight spaces like live chat or compact cards. */
  compact?: boolean;
}

const COMMON_TLDS =
  'com|org|net|edu|gov|io|co|app|dev|ai|me|tv|gg|np|in|uk|us|de|fr|jp|au|ca|info|biz|xyz|online|site|store|shop|tech|link|live|news|blog|club|pro|cloud|page|ly|be|gl|to|cc|fm|ws|sh|so|vc|it|es|ru|br|cn|kr|id|ph|pk|bd|lk|my|sg|th|vn|tr|nl|se|no|fi|pl|ch|at|ie|nz|za|mx|ar|cl|pe';

// Matches:
// 1. Explicit http(s):// URLs
// 2. www.example.com/... URLs
// 3. Bare domains with known TLDs (e.g. youtube.com/watch?v=..., youtu.be/abc, tapcast.app)
const LINK_OR_TAG_RE = new RegExp(
  `(https?:\\/\\/[^\\s<>"'\`]+|www\\.[a-zA-Z0-9-]+(?:\\.[a-zA-Z0-9-]+)+(?:[/?#][^\\s<>"'\`]*)?|(?<![a-zA-Z0-9@._/-])(?:[a-zA-Z0-9-]+\\.)+(?:${COMMON_TLDS})(?::\\d{2,5})?(?:[/?#][^\\s<>"'\`]*)?)|(#[a-zA-Z0-9_]+)`,
  'gi'
);

const TRAILING_PUNCT_RE = /[),.!?;:\]}'"»]+$/;

function trimTrailingPunctuation(raw: string): { core: string; trailing: string } {
  let core = raw;
  let trailing = '';
  while (core.length > 0) {
    const match = core.match(TRAILING_PUNCT_RE);
    if (!match) break;
    const tail = match[0];
    // Preserve closing paren if it balances an opening paren inside the URL (e.g. Wikipedia links)
    if (tail.startsWith(')')) {
      const openCount = (core.match(/\(/g) || []).length;
      const closeCount = (core.match(/\)/g) || []).length;
      if (closeCount <= openCount) break;
    }
    const lastChar = core[core.length - 1];
    trailing = lastChar + trailing;
    core = core.slice(0, -1);
  }
  return { core, trailing };
}

export function normalizeSafeWebUrl(raw: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  // Block non-web schemes explicitly
  if (/^(javascript|data|vbscript|file|blob):/i.test(trimmed)) return null;
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname || !parsed.hostname.includes('.')) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

export function extractLinks(text: string): string[] {
  if (!text) return [];
  const urls: string[] = [];
  const seen = new Set<string>();
  const re = new RegExp(LINK_OR_TAG_RE.source, 'gi');
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (!m[1]) continue;
    const { core } = trimTrailingPunctuation(m[1]);
    const safe = normalizeSafeWebUrl(core);
    if (safe && !seen.has(safe)) {
      seen.add(safe);
      urls.push(safe);
    }
  }
  return urls;
}

export function LinkifiedText({
  text,
  tone = 'dark',
  className,
  onHashtagClick,
  compact = false,
}: LinkifiedTextProps) {
  if (!text) return null;

  const linkClass =
    tone === 'pink'
      ? 'underline decoration-white/80 underline-offset-2 text-white hover:decoration-white break-all'
      : tone === 'overlay'
        ? 'underline decoration-[#7DD3FC]/80 underline-offset-2 text-[#7DD3FC] hover:text-[#BAE6FD] break-all'
        : 'underline decoration-[#38BDF8]/70 underline-offset-2 text-[#38BDF8] hover:text-[#7DD3FC] break-all';

  const openBtnClass =
    tone === 'pink'
      ? 'border border-white/40 bg-white/20 text-white hover:bg-white/30'
      : tone === 'overlay'
        ? 'border border-white/25 bg-black/55 text-white hover:bg-black/75'
        : 'border border-[#38BDF8]/40 bg-[#38BDF8]/15 text-[#7DD3FC] hover:bg-[#38BDF8]/25 hover:text-white';

  const hashtagClass =
    tone === 'pink'
      ? 'font-semibold text-white underline-offset-2 hover:underline'
      : 'font-medium text-[#1D9BF0] hover:underline';

  const parts: ReactNode[] = [];
  const re = new RegExp(LINK_OR_TAG_RE.source, 'gi');
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = re.exec(text)) !== null) {
    const start = match.index;
    if (start > lastIndex) {
      parts.push(text.slice(lastIndex, start));
    }

    const urlToken = match[1];
    const hashToken = match[2];

    if (urlToken) {
      const { core, trailing } = trimTrailingPunctuation(urlToken);
      const safeHref = normalizeSafeWebUrl(core);
      if (safeHref) {
        parts.push(
          <span key={`lnk-${keyIdx++}`} className="inline">
            <a
              href={safeHref}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className={linkClass}
            >
              {core}
            </a>
            <a
              href={safeHref}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              aria-label={`Open ${core}`}
              title={`Open ${core}`}
              className={`ml-1 inline-flex items-center gap-0.5 rounded-[5px] align-baseline font-semibold leading-none transition-colors ${
                compact ? 'px-1 py-[2px] text-[9px]' : 'px-1.5 py-[3px] text-[10px]'
              } ${openBtnClass}`}
            >
              <span>Open</span>
              <ExternalLink className={compact ? 'h-2.5 w-2.5 shrink-0' : 'h-2.5 w-2.5 shrink-0'} />
            </a>
            {trailing}
          </span>
        );
      } else {
        parts.push(urlToken);
      }
    } else if (hashToken) {
      if (onHashtagClick) {
        parts.push(
          <button
            key={`tag-${keyIdx++}`}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onHashtagClick(hashToken);
            }}
            className={hashtagClass}
          >
            {hashToken}
          </button>
        );
      } else {
        parts.push(hashToken);
      }
    }

    lastIndex = start + match[0].length;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }

  return <span className={className}>{parts}</span>;
}
