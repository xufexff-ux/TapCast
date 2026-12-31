import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Loader2,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';

export type CropMode = 'avatar' | 'banner';

interface ImageCropModalProps {
  file: File;
  mode: CropMode;
  submitting?: boolean;
  onCancel: () => void;
  onConfirm: (croppedFile: File) => void | Promise<void>;
}

const MAX_ZOOM = 4;
const MIN_ZOOM = 1;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function getTouchDistance(a: { x: number; y: number }, b: { x: number; y: number }): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}

export function ImageCropModal({
  file,
  mode,
  submitting = false,
  onCancel,
  onConfirm,
}: ImageCropModalProps) {
  const isAvatar = mode === 'avatar';
  const outputWidth = isAvatar ? 640 : 1500;
  const outputHeight = isAvatar ? 640 : 500;
  const aspectRatio = outputWidth / outputHeight; // 1 for avatar, 3 for banner

  const frameRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  const [objectUrl, setObjectUrl] = useState('');
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);
  const [frameSize, setFrameSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [loadError, setLoadError] = useState(false);

  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');

  // Pointer tracking for smooth drag and two-finger pinch zoom
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const dragStartRef = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const pinchStartRef = useRef<{ dist: number; zoom: number } | null>(null);

  useEffect(() => {
    const url = URL.createObjectURL(file);
    setObjectUrl(url);
    setNaturalSize(null);
    setLoadError(false);
    setZoom(1);
    setOffset({ x: 0, y: 0 });
    setExportError('');
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [file]);

  useEffect(() => {
    const node = frameRef.current;
    if (!node) return;
    const measure = () => {
      const rect = node.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setFrameSize({ w: rect.width, h: rect.height });
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(node);
    return () => ro.disconnect();
  }, []);

  const baseScale =
    naturalSize && frameSize.w > 0 && frameSize.h > 0
      ? Math.max(frameSize.w / naturalSize.w, frameSize.h / naturalSize.h)
      : 1;

  const clampOffset = useCallback(
    (nextX: number, nextY: number, targetZoom: number) => {
      if (!naturalSize || frameSize.w <= 0 || frameSize.h <= 0) {
        return { x: 0, y: 0 };
      }
      const scale = baseScale * targetZoom;
      const renderW = naturalSize.w * scale;
      const renderH = naturalSize.h * scale;
      const maxX = Math.max(0, (renderW - frameSize.w) / 2);
      const maxY = Math.max(0, (renderH - frameSize.h) / 2);
      return {
        x: clamp(nextX, -maxX, maxX),
        y: clamp(nextY, -maxY, maxY),
      };
    },
    [baseScale, frameSize.h, frameSize.w, naturalSize]
  );

  // Re-clamp if container resizes (e.g. window resize / orientation change)
  useEffect(() => {
    if (!naturalSize || frameSize.w <= 0 || frameSize.h <= 0) return;
    setOffset((prev) => clampOffset(prev.x, prev.y, zoom));
  }, [clampOffset, frameSize.h, frameSize.w, naturalSize, zoom]);

  const applyZoom = useCallback(
    (nextZoomRaw: number) => {
      const nextZoom = clamp(nextZoomRaw, MIN_ZOOM, MAX_ZOOM);
      setZoom(nextZoom);
      setOffset((prev) => {
        if (zoom <= 0) return { x: 0, y: 0 };
        const factor = nextZoom / zoom;
        return clampOffset(prev.x * factor, prev.y * factor, nextZoom);
      });
    },
    [clampOffset, zoom]
  );

  const handleReset = () => {
    setZoom(1);
    setOffset({ x: 0, y: 0 });
    setExportError('');
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!naturalSize || busy) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 1) {
      setIsDragging(true);
      dragStartRef.current = {
        x: e.clientX,
        y: e.clientY,
        ox: offset.x,
        oy: offset.y,
      };
      pinchStartRef.current = null;
    } else if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      pinchStartRef.current = {
        dist: Math.max(1, getTouchDistance(pts[0], pts[1])),
        zoom,
      };
      dragStartRef.current = null;
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2 && pinchStartRef.current) {
      const pts = Array.from(pointersRef.current.values());
      const dist = getTouchDistance(pts[0], pts[1]);
      const ratio = dist / pinchStartRef.current.dist;
      const nextZoom = clamp(pinchStartRef.current.zoom * ratio, MIN_ZOOM, MAX_ZOOM);
      setZoom(nextZoom);
      setOffset((prev) => clampOffset(prev.x, prev.y, nextZoom));
      return;
    }

    if (pointersRef.current.size === 1 && dragStartRef.current) {
      const dx = e.clientX - dragStartRef.current.x;
      const dy = e.clientY - dragStartRef.current.y;
      setOffset(clampOffset(dragStartRef.current.ox + dx, dragStartRef.current.oy + dy, zoom));
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size === 0) {
      setIsDragging(false);
      dragStartRef.current = null;
      pinchStartRef.current = null;
    } else if (pointersRef.current.size === 1) {
      const [remaining] = Array.from(pointersRef.current.values());
      dragStartRef.current = {
        x: remaining.x,
        y: remaining.y,
        ox: offset.x,
        oy: offset.y,
      };
      pinchStartRef.current = null;
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!naturalSize || busy) return;
    e.preventDefault();
    const step = e.deltaY < 0 ? 0.14 : -0.14;
    applyZoom(zoom + step);
  };

  const handleConfirm = async () => {
    const img = imgRef.current;
    if (!img || !naturalSize || frameSize.w <= 0 || frameSize.h <= 0 || busy) return;

    setExporting(true);
    setExportError('');
    try {
      const scale = baseScale * zoom;
      const renderW = naturalSize.w * scale;
      const renderH = naturalSize.h * scale;
      const imgLeft = (frameSize.w - renderW) / 2 + offset.x;
      const imgTop = (frameSize.h - renderH) / 2 + offset.y;

      const srcX = clamp(-imgLeft / scale, 0, naturalSize.w);
      const srcY = clamp(-imgTop / scale, 0, naturalSize.h);
      const srcW = clamp(frameSize.w / scale, 1, naturalSize.w - srcX);
      const srcH = clamp(frameSize.h / scale, 1, naturalSize.h - srcY);

      const canvas = document.createElement('canvas');
      canvas.width = outputWidth;
      canvas.height = outputHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Could not prepare cropped image.');
      }

      ctx.fillStyle = '#0D0F14';
      ctx.fillRect(0, 0, outputWidth, outputHeight);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, srcX, srcY, srcW, srcH, 0, 0, outputWidth, outputHeight);

      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (result) => {
            if (result) resolve(result);
            else reject(new Error('Could not export cropped photo.'));
          },
          'image/jpeg',
          0.92
        );
      });

      const baseName = isAvatar ? 'profile-photo.jpg' : 'profile-background.jpg';
      const croppedFile = new File([blob], baseName, { type: 'image/jpeg' });
      await onConfirm(croppedFile);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Could not crop photo. Try another image.');
    } finally {
      setExporting(false);
    }
  };

  const busy = exporting || submitting;
  const renderScale = baseScale * zoom;
  const renderW = naturalSize ? naturalSize.w * renderScale : 0;
  const renderH = naturalSize ? naturalSize.h * renderScale : 0;

  return (
    <div className="fixed inset-0 z-[115] flex flex-col bg-[#08090C]/95 backdrop-blur-md">
      {/* Top Header with pinned top-left Back button */}
      <header className="flex shrink-0 items-center justify-between border-b border-[#222733] bg-[#0D0F14] px-4 py-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            aria-label="Go back"
            className="flex h-9 w-9 items-center justify-center rounded-full border border-[#222733] bg-[#181C25] text-[#F6F7FA] transition-colors hover:bg-[#1F2430] disabled:opacity-50"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div>
            <h2 className="font-display text-sm font-semibold text-[#F6F7FA] sm:text-base">
              {isAvatar ? 'Crop Profile Photo' : 'Crop Profile Background'}
            </h2>
            <p className="text-[11px] text-[#9CA3B2]">
              Drag to position · Pinch or slide to zoom
            </p>
          </div>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={onCancel}
          aria-label="Close cropper"
          className="flex h-9 w-9 items-center justify-center rounded-full text-[#9CA3B2] transition-colors hover:bg-[#181C25] hover:text-[#F6F7FA] disabled:opacity-50"
        >
          <X className="h-5 w-5" />
        </button>
      </header>

      {/* Center Interactive Crop Canvas */}
      <div className="flex flex-1 flex-col items-center justify-center overflow-hidden p-4 sm:p-8">
        {loadError ? (
          <div className="max-w-sm rounded-[14px] border border-[#EF4444]/30 bg-[#12151C] p-6 text-center">
            <p className="text-sm font-medium text-[#F6F7FA]">Could not open this photo</p>
            <p className="mt-1 text-xs text-[#9CA3B2]">
              Please choose a JPG, PNG, or WebP image file.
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
          <div className="flex w-full flex-col items-center gap-4">
            <div
              ref={frameRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onWheel={handleWheel}
              className={`relative select-none overflow-hidden border border-white/25 bg-[#0D0F14] shadow-2xl touch-none ${
                isAvatar
                  ? 'aspect-square w-full max-w-[320px] rounded-2xl'
                  : 'w-full max-w-[680px] rounded-2xl'
              } ${isDragging ? 'cursor-grabbing' : 'cursor-grab'}`}
              style={!isAvatar ? { aspectRatio: `${aspectRatio}` } : undefined}
            >
              {objectUrl && (
                <img
                  ref={imgRef}
                  src={objectUrl}
                  alt="Crop preview"
                  draggable={false}
                  onLoad={(e) => {
                    const target = e.currentTarget;
                    if (target.naturalWidth > 0 && target.naturalHeight > 0) {
                      setNaturalSize({
                        w: target.naturalWidth,
                        h: target.naturalHeight,
                      });
                    } else {
                      setLoadError(true);
                    }
                  }}
                  onError={() => setLoadError(true)}
                  className="pointer-events-none absolute top-1/2 left-1/2 max-w-none select-none"
                  style={
                    naturalSize && frameSize.w > 0
                      ? {
                          width: `${renderW}px`,
                          height: `${renderH}px`,
                          transform: `translate(calc(-50% + ${offset.x}px), calc(-50% + ${offset.y}px))`,
                        }
                      : { opacity: 0 }
                  }
                />
              )}

              {!naturalSize && (
                <div className="absolute inset-0 flex items-center justify-center text-[#9CA3B2]">
                  <Loader2 className="h-6 w-6 animate-spin" />
                </div>
              )}

              {/* Mask / Framing Guide */}
              {isAvatar ? (
                <div className="pointer-events-none absolute inset-0">
                  {/* Dark outer ring leaving crisp centered circle visible */}
                  <div
                    className="h-full w-full rounded-full border-2 border-white/90"
                    style={{ boxShadow: '0 0 0 9999px rgba(8, 9, 12, 0.58)' }}
                  />
                </div>
              ) : (
                <div className="pointer-events-none absolute inset-0 border-2 border-white/80 rounded-2xl">
                  <div className="grid h-full w-full grid-cols-3 grid-rows-3">
                    {Array.from({ length: 9 }).map((_, idx) => (
                      <div key={idx} className="border border-white/15" />
                    ))}
                  </div>
                </div>
              )}
            </div>

            {exportError && (
              <p className="max-w-md rounded-[10px] border border-[#EF4444]/35 bg-[#EF4444]/10 px-3.5 py-2 text-center text-xs text-[#EF4444]">
                {exportError}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Bottom Controls: Zoom Slider + Reset + Cancel / Apply */}
      <footer className="pb-safe shrink-0 border-t border-[#222733] bg-[#0D0F14] px-4 py-4">
        <div className="mx-auto flex max-w-2xl flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          {/* Zoom Controls */}
          <div className="flex flex-1 items-center gap-3">
            <button
              type="button"
              disabled={busy || zoom <= MIN_ZOOM}
              onClick={() => applyZoom(zoom - 0.2)}
              aria-label="Zoom out"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#222733] bg-[#181C25] text-[#F6F7FA] hover:bg-[#1F2430] disabled:opacity-40"
            >
              <ZoomOut className="h-4 w-4" />
            </button>
            <input
              type="range"
              min={MIN_ZOOM}
              max={MAX_ZOOM}
              step={0.02}
              value={zoom}
              disabled={!naturalSize || busy}
              onChange={(e) => applyZoom(Number(e.target.value))}
              aria-label="Zoom level"
              className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-[#222733] accent-[#F42A5E]"
            />
            <button
              type="button"
              disabled={busy || zoom >= MAX_ZOOM}
              onClick={() => applyZoom(zoom + 0.2)}
              aria-label="Zoom in"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#222733] bg-[#181C25] text-[#F6F7FA] hover:bg-[#1F2430] disabled:opacity-40"
            >
              <ZoomIn className="h-4 w-4" />
            </button>
            <span className="font-mono-num w-11 shrink-0 text-right text-xs text-[#9CA3B2]">
              {Math.round(zoom * 100)}%
            </span>
          </div>

          {/* Action Buttons */}
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={busy || !naturalSize}
              onClick={handleReset}
              className="flex min-h-[42px] items-center gap-1.5 rounded-full border border-[#303746] bg-[#181C25] px-4 text-xs font-medium text-[#F6F7FA] hover:bg-[#1F2430] disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Reset</span>
            </button>
            <button
              type="button"
              disabled={busy || !naturalSize || loadError}
              onClick={() => void handleConfirm()}
              className="flex min-h-[42px] items-center gap-1.5 rounded-full bg-[#F42A5E] px-5 text-xs font-semibold text-white transition-colors hover:bg-[#e11f52] disabled:opacity-60"
            >
              {busy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Check className="h-3.5 w-3.5" />
              )}
              <span>{busy ? 'Saving…' : isAvatar ? 'Save Photo' : 'Save Background'}</span>
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
