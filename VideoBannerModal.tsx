import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, Film, Loader2, Scissors, X } from 'lucide-react';
import {
  MAX_BANNER_VIDEO_SECONDS,
  type BannerVideoFocus,
  type BannerVideoTrim,
} from '../lib/media';

interface VideoBannerModalProps {
  file: File;
  submitting?: boolean;
  onCancel: () => void;
  onConfirm: (file: File, focus: BannerVideoFocus, trim: BannerVideoTrim) => void | Promise<void>;
}

const FOCUS_OPTIONS: Array<{ id: BannerVideoFocus; label: string; objectClass: string }> = [
  { id: 'top', label: 'Top', objectClass: 'object-top' },
  { id: 'center', label: 'Center', objectClass: 'object-center' },
  { id: 'bottom', label: 'Bottom', objectClass: 'object-bottom' },
];

function formatSec(sec: number): string {
  const safe = Math.max(0, sec);
  const whole = Math.floor(safe);
  const tenths = Math.floor((safe - whole) * 10);
  return `${whole}.${tenths}s`;
}

export function VideoBannerModal({
  file,
  submitting = false,
  onCancel,
  onConfirm,
}: VideoBannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [objectUrl, setObjectUrl] = useState('');
  const [duration, setDuration] = useState<number | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [focus, setFocus] = useState<BannerVideoFocus>('center');
  const [startSec, setStartSec] = useState(0);

  useEffect(() => {
    const url = URL.createObjectURL(file);
    setObjectUrl(url);
    setDuration(null);
    setLoadError(false);
    setFocus('center');
    setStartSec(0);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [file]);

  const needsTrim = duration !== null && duration > MAX_BANNER_VIDEO_SECONDS + 0.1;
  const maxStart = needsTrim && duration ? Math.max(0, duration - MAX_BANNER_VIDEO_SECONDS) : 0;
  const clampedStart = needsTrim ? Math.min(Math.max(0, startSec), maxStart) : 0;
  const endSec =
    duration === null
      ? MAX_BANNER_VIDEO_SECONDS
      : needsTrim
        ? Math.min(duration, clampedStart + MAX_BANNER_VIDEO_SECONDS)
        : duration;
  const activeOption = FOCUS_OPTIONS.find((o) => o.id === focus) || FOCUS_OPTIONS[1];
  const ready = duration !== null && !loadError;

  // Keep live preview looping strictly inside the selected 10s segment
  const handleTimeUpdate = () => {
    const el = videoRef.current;
    if (!el || !needsTrim) return;
    if (el.currentTime < clampedStart - 0.15 || el.currentTime >= endSec - 0.05) {
      el.currentTime = clampedStart;
      void el.play().catch(() => {});
    }
  };

  const handleStartChange = (nextStart: number) => {
    setStartSec(nextStart);
    const el = videoRef.current;
    if (el) {
      el.currentTime = nextStart;
      void el.play().catch(() => {});
    }
  };

  return (
    <div className="fixed inset-0 z-[115] flex flex-col bg-[#08090C]/95 backdrop-blur-md">
      {/* Header with top-left Back button */}
      <header className="flex shrink-0 items-center justify-between border-b border-[#222733] bg-[#0D0F14] px-4 py-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            disabled={submitting}
            onClick={onCancel}
            aria-label="Go back"
            className="flex h-9 w-9 items-center justify-center rounded-full border border-[#222733] bg-[#181C25] text-[#F6F7FA] transition-colors hover:bg-[#1F2430] disabled:opacity-50"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div>
            <h2 className="font-display text-sm font-semibold text-[#F6F7FA] sm:text-base">
              Preview Video Background
            </h2>
            <p className="text-[11px] text-[#9CA3B2]">
              {needsTrim
                ? `Auto-trimmed to ${MAX_BANNER_VIDEO_SECONDS} seconds · Loops silently`
                : 'Loops silently on your profile'}
            </p>
          </div>
        </div>
        <button
          type="button"
          disabled={submitting}
          onClick={onCancel}
          aria-label="Close video preview"
          className="flex h-9 w-9 items-center justify-center rounded-full text-[#9CA3B2] transition-colors hover:bg-[#181C25] hover:text-[#F6F7FA] disabled:opacity-50"
        >
          <X className="h-5 w-5" />
        </button>
      </header>

      {/* Live Banner Preview */}
      <div className="flex flex-1 flex-col items-center justify-center gap-4 overflow-y-auto p-4 sm:p-8">
        {loadError ? (
          <div className="max-w-sm rounded-[14px] border border-[#EF4444]/30 bg-[#12151C] p-6 text-center">
            <p className="text-sm font-medium text-[#F6F7FA]">Could not open this video</p>
            <p className="mt-1 text-xs text-[#9CA3B2]">
              Please choose an MP4, WebM, or MOV video file.
            </p>
            <button
              type="button"
              onClick={onCancel}
              className="mt-4 min-h-[40px] rounded-full border border-[#303746] bg-[#181C25] px-5 text-xs font-semibold text-[#F6F7FA]"
            >
              Choose Another
            </button>
          </div>
        ) : (
          <div className="flex w-full max-w-[680px] flex-col gap-3.5">
            <div
              className="relative w-full overflow-hidden rounded-2xl border border-white/25 bg-[#0D0F14] shadow-2xl"
              style={{ aspectRatio: '3 / 1' }}
            >
              {objectUrl && (
                <video
                  ref={videoRef}
                  src={objectUrl}
                  autoPlay
                  muted
                  loop
                  playsInline
                  preload="auto"
                  onTimeUpdate={handleTimeUpdate}
                  onLoadedMetadata={(e) => {
                    const d = e.currentTarget.duration;
                    if (Number.isFinite(d) && d > 0) {
                      setDuration(d);
                    } else {
                      setLoadError(true);
                    }
                  }}
                  onError={() => setLoadError(true)}
                  className={`h-full w-full object-cover transition-all ${activeOption.objectClass}`}
                />
              )}

              {duration === null && (
                <div className="absolute inset-0 flex items-center justify-center bg-[#0D0F14]/70 text-[#9CA3B2]">
                  <Loader2 className="h-6 w-6 animate-spin" />
                </div>
              )}

              {/* Bottom gradient matching actual Profile banner */}
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0D0F14]/75 via-transparent to-[#08090C]/30" />

              {/* Duration Chip */}
              {duration !== null && (
                <div
                  className={`font-mono-num absolute top-3 right-3 flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold backdrop-blur-md ${
                    needsTrim
                      ? 'border-[#1D9BF0]/50 bg-[#0D0F14]/85 text-[#7DD3FC]'
                      : 'border-white/20 bg-[#0D0F14]/80 text-[#F6F7FA]'
                  }`}
                >
                  {needsTrim ? <Scissors className="h-3 w-3" /> : <Film className="h-3 w-3" />}
                  <span>
                    {needsTrim
                      ? `${formatSec(clampedStart)}–${formatSec(endSec)} (10s auto-trim)`
                      : `${formatSec(duration)} clip`}
                  </span>
                </div>
              )}
            </div>

            {/* Automatic 10s Trim Window Scrubber (shown when original > 10s) */}
            {needsTrim && duration !== null && (
              <div className="space-y-2 rounded-[12px] border border-[#222733] bg-[#12151C] px-4 py-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-1.5 font-medium text-[#F6F7FA]">
                    <Scissors className="h-3.5 w-3.5 text-[#1D9BF0]" />
                    <span>10-second clip selection</span>
                  </span>
                  <span className="font-mono-num text-[11px] text-[#9CA3B2]">
                    {formatSec(clampedStart)} to {formatSec(endSec)} of {formatSec(duration)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={maxStart}
                  step={0.1}
                  value={clampedStart}
                  disabled={submitting}
                  onChange={(e) => handleStartChange(Number(e.target.value))}
                  aria-label="Choose 10-second start point"
                  className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-[#222733] accent-[#1D9BF0]"
                />
                <p className="text-[11px] text-[#636B7D]">
                  Longer videos are trimmed automatically to {MAX_BANNER_VIDEO_SECONDS} seconds. Slide to pick which moment to feature.
                </p>
              </div>
            )}

            {/* Vertical Framing Selector */}
            {duration !== null && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[#222733] bg-[#12151C] px-4 py-3">
                <span className="text-xs font-medium text-[#9CA3B2]">Visible frame area</span>
                <div className="flex items-center gap-1.5">
                  {FOCUS_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={submitting}
                      onClick={() => setFocus(opt.id)}
                      className={`min-h-[34px] rounded-full px-3.5 text-xs font-semibold transition-colors ${
                        focus === opt.id
                          ? 'bg-[#F42A5E] text-white'
                          : 'border border-[#303746] bg-[#181C25] text-[#9CA3B2] hover:text-[#F6F7FA]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Footer Actions */}
      <footer className="pb-safe shrink-0 border-t border-[#222733] bg-[#0D0F14] px-4 py-4">
        <div className="mx-auto flex max-w-2xl items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={submitting}
            onClick={onCancel}
            className="min-h-[42px] rounded-full border border-[#303746] bg-[#181C25] px-5 text-xs font-medium text-[#F6F7FA] hover:bg-[#1F2430] disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!ready || submitting}
            onClick={() =>
              void onConfirm(file, focus, {
                startSec: clampedStart,
                endSec,
                shouldTrim: needsTrim,
              })
            }
            className="flex min-h-[42px] items-center gap-1.5 rounded-full bg-[#F42A5E] px-5 text-xs font-semibold text-white transition-colors hover:bg-[#e11f52] disabled:opacity-50"
          >
            {submitting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Check className="h-3.5 w-3.5" />
            )}
            <span>
              {submitting
                ? 'Saving…'
                : needsTrim
                  ? 'Save 10s Background'
                  : 'Save Background'}
            </span>
          </button>
        </div>
      </footer>
    </div>
  );
}
