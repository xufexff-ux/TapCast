import { useEffect, useMemo, useRef, useState } from 'react';
import { Mic, Pause, Play, RotateCcw, Square, Trash2 } from 'lucide-react';
import { MAX_VOICE_SECONDS } from '../lib/media';

function formatSec(sec: number): string {
  const safe = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function buildWaveformBars(seed: string, count = 28): number[] {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const bars: number[] = [];
  for (let i = 0; i < count; i += 1) {
    hash ^= i * 2654435761;
    hash = Math.imul(hash, 1597334677);
    const val = Math.abs(hash % 100) / 100;
    bars.push(0.24 + val * 0.72);
  }
  return bars;
}

/* ==================== VOICE NOTE PLAYER ==================== */
interface VoiceNotePlayerProps {
  src: string;
  durationSec?: number;
  compact?: boolean;
}

export function VoiceNotePlayer({ src, durationSec = 0, compact = false }: VoiceNotePlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(durationSec > 0 ? durationSec : 0);

  const bars = useMemo(() => buildWaveformBars(src || 'tapcast', compact ? 22 : 32), [src, compact]);
  const progress = duration > 0 ? Math.min(1, currentTime / duration) : 0;

  useEffect(() => {
    setPlaying(false);
    setCurrentTime(0);
    setDuration(durationSec > 0 ? durationSec : 0);
  }, [src, durationSec]);

  const togglePlay = () => {
    const el = audioRef.current;
    if (!el) return;
    if (playing) {
      el.pause();
    } else {
      void el.play().catch(() => setPlaying(false));
    }
  };

  const handleSeek = (ratio: number) => {
    const el = audioRef.current;
    if (!el || !duration || !Number.isFinite(duration)) return;
    const target = Math.max(0, Math.min(duration, ratio * duration));
    el.currentTime = target;
    setCurrentTime(target);
  };

  return (
    <div
      className={`flex items-center gap-3 rounded-[14px] border border-[#F42A5E]/30 bg-gradient-to-r from-[#1A0E14] via-[#12151C] to-[#12151C] ${
        compact ? 'px-3 py-2.5' : 'px-4 py-3.5'
      }`}
    >
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setCurrentTime(0);
        }}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onTimeUpdate={(e) => {
          setCurrentTime(e.currentTarget.currentTime || 0);
        }}
      />

      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          togglePlay();
        }}
        aria-label={playing ? 'Pause voice note' : 'Play voice note'}
        className={`flex shrink-0 items-center justify-center rounded-full bg-[#F42A5E] text-white shadow-md transition-transform hover:scale-105 hover:bg-[#e11f52] ${
          compact ? 'h-9 w-9' : 'h-11 w-11'
        }`}
      >
        {playing ? (
          <Pause className={compact ? 'h-4 w-4' : 'h-5 w-5'} />
        ) : (
          <Play className={`${compact ? 'h-4 w-4' : 'h-5 w-5'} translate-x-[1px]`} />
        )}
      </button>

      <div className="min-w-0 flex-1 space-y-1.5">
        <div
          className={`flex cursor-pointer items-center gap-[3px] ${compact ? 'h-6' : 'h-8'}`}
          onClick={(e) => {
            e.stopPropagation();
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = (e.clientX - rect.left) / Math.max(1, rect.width);
            handleSeek(ratio);
          }}
          role="slider"
          aria-label="Voice note progress"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(currentTime)}
        >
          {bars.map((heightRatio, idx) => {
            const barRatio = idx / Math.max(1, bars.length - 1);
            const filled = barRatio <= progress;
            return (
              <span
                key={idx}
                className={`flex-1 rounded-full transition-colors ${
                  filled ? 'bg-[#F42A5E]' : 'bg-[#303746]'
                }`}
                style={{ height: `${Math.round(heightRatio * 100)}%` }}
              />
            );
          })}
        </div>

        <div className="flex items-center justify-between text-[10px] font-medium text-[#9CA3B2]">
          <span className="inline-flex items-center gap-1 text-[#F42A5E]">
            <Mic className="h-3 w-3" />
            <span>Voice note</span>
          </span>
          <span className="font-mono-num">
            {formatSec(playing || currentTime > 0 ? currentTime : 0)} / {formatSec(duration)}
          </span>
        </div>
      </div>
    </div>
  );
}

/* ==================== VOICE NOTE RECORDER ==================== */
interface VoiceNoteRecorderProps {
  blob: Blob | null;
  durationSec: number;
  onChange: (blob: Blob | null, durationSec: number) => void;
  onError: (msg: string) => void;
}

export function VoiceNoteRecorder({
  blob,
  durationSec,
  onChange,
  onError,
}: VoiceNoteRecorderProps) {
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [previewUrl, setPreviewUrl] = useState('');

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const startedAtRef = useRef<number>(0);

  useEffect(() => {
    if (!blob) {
      setPreviewUrl('');
      return;
    }
    const url = URL.createObjectURL(blob);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [blob]);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const stopRecording = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    setRecording(false);
  };

  const startRecording = async () => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      onError('Microphone recording is not supported in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];

      const mimeType =
        typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported('audio/mp4')
            ? 'audio/mp4'
            : '';

      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = () => {
        const finalSec = Math.max(1, Math.min(MAX_VOICE_SECONDS, Math.round((Date.now() - startedAtRef.current) / 1000)));
        const recorded = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        streamRef.current?.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        if (recorded.size > 0) {
          onChange(recorded, finalSec);
        }
      };

      mediaRecorderRef.current = recorder;
      startedAtRef.current = Date.now();
      setElapsed(0);
      setRecording(true);
      recorder.start(200);

      timerRef.current = window.setInterval(() => {
        const secs = Math.floor((Date.now() - startedAtRef.current) / 1000);
        setElapsed(secs);
        if (secs >= MAX_VOICE_SECONDS) {
          stopRecording();
        }
      }, 250);
    } catch {
      onError('Microphone permission denied. Please allow mic access to record a voice note.');
    }
  };

  if (blob && previewUrl) {
    return (
      <div className="space-y-2.5">
        <VoiceNotePlayer src={previewUrl} durationSec={durationSec} />
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => {
              onChange(null, 0);
              setElapsed(0);
            }}
            className="flex min-h-[36px] items-center gap-1.5 rounded-full border border-[#303746] bg-[#181C25] px-3.5 text-xs font-semibold text-[#F6F7FA] hover:bg-[#1F2430]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Re-record</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onChange(null, 0);
              setElapsed(0);
            }}
            aria-label="Delete voice note"
            className="flex h-9 w-9 items-center justify-center rounded-full border border-[#EF4444]/40 bg-[#EF4444]/10 text-[#EF4444] hover:bg-[#EF4444]/20"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-[14px] border border-dashed border-[#303746] bg-[#0D0F14] px-4 py-7 text-center">
      <button
        type="button"
        onClick={() => (recording ? stopRecording() : void startRecording())}
        aria-label={recording ? 'Stop recording' : 'Start recording voice note'}
        className={`flex h-16 w-16 items-center justify-center rounded-full text-white shadow-lg transition-transform hover:scale-105 ${
          recording
            ? 'animate-pulse bg-[#EF4444] ring-4 ring-[#EF4444]/30'
            : 'bg-[#F42A5E] hover:bg-[#e11f52]'
        }`}
      >
        {recording ? <Square className="h-6 w-6 fill-white" /> : <Mic className="h-7 w-7" />}
      </button>

      <div>
        <p className="font-mono-num text-base font-bold text-[#F6F7FA]">
          {formatSec(elapsed)} <span className="text-xs font-normal text-[#636B7D]">/ 1:00</span>
        </p>
        <p className="mt-0.5 text-xs text-[#9CA3B2]">
          {recording ? 'Recording… Tap stop when finished' : 'Tap mic to record your voice note'}
        </p>
      </div>
    </div>
  );
}
