import { useRef, useState } from 'react';
import {
  Ban,
  BellOff,
  Check,
  Clock3,
  ExternalLink,
  ImagePlus,
  Info,
  Link2,
  Loader2,
  Palette,
  Pin,
  RotateCcw,
  ShieldCheck,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { Avatar } from './Avatar';
import { WALLPAPER_PRESETS } from '../lib/messaging';
import { uploadImageAsset, validateImageFile } from '../lib/media';
import { VerifiedBadge } from './VerifiedBadge';
import type { ChatWallpaper, DirectMessage, DisappearingMode, PinnedChatMessage } from '../lib/types';

/* ==================== NICKNAMES SHEET ==================== */
interface NicknamesSheetProps {
  myUid: string;
  myDefaultName: string;
  myCurrentNickname: string;
  peerUid: string;
  peerDefaultName: string;
  peerPhotoUrl: string;
  myPhotoUrl: string;
  peerCurrentNickname: string;
  onSaveNickname: (targetUid: string, targetDefaultName: string, nickname: string) => Promise<boolean>;
  onClose: () => void;
}

export function NicknamesSheet({
  myUid,
  myDefaultName,
  myCurrentNickname,
  peerUid,
  peerDefaultName,
  peerPhotoUrl,
  myPhotoUrl,
  peerCurrentNickname,
  onSaveNickname,
  onClose,
}: NicknamesSheetProps) {
  const [myNick, setMyNick] = useState(myCurrentNickname);
  const [peerNick, setPeerNick] = useState(peerCurrentNickname);
  const [savingTarget, setSavingTarget] = useState<string | null>(null);

  const handleSave = async (targetUid: string, defaultName: string, value: string) => {
    setSavingTarget(targetUid);
    try {
      await onSaveNickname(targetUid, defaultName, value.trim());
    } finally {
      setSavingTarget(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[115] flex items-end justify-center bg-[#08090C]/80 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="animate-sheet-up w-full max-w-md rounded-t-[20px] border border-[#222733] bg-[#12151C] sm:rounded-[16px]"
      >
        <div className="flex items-center justify-between border-b border-[#222733] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Tag className="h-4.5 w-4.5 text-[#F42A5E]" />
            <div>
              <h2 className="font-display text-base font-semibold text-[#F6F7FA]">Chat Nicknames</h2>
              <p className="text-xs text-[#9CA3B2]">Customize how names appear in this chat</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close nicknames"
            className="flex h-9 w-9 items-center justify-center rounded-full text-[#9CA3B2] hover:bg-[#181C25] hover:text-[#F6F7FA]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          {/* Peer Nickname */}
          <div className="rounded-[12px] border border-[#222733] bg-[#0D0F14] p-3.5">
            <div className="mb-2.5 flex items-center gap-2.5">
              <Avatar src={peerPhotoUrl} name={peerDefaultName} size={34} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-semibold text-[#F6F7FA]">{peerDefaultName}</p>
                <p className="text-[11px] text-[#636B7D]">Their nickname in this chat</p>
              </div>
              {peerCurrentNickname && (
                <button
                  type="button"
                  disabled={savingTarget === peerUid}
                  onClick={() => {
                    setPeerNick('');
                    void handleSave(peerUid, peerDefaultName, '');
                  }}
                  className="flex items-center gap-1 rounded-full border border-[#303746] px-2.5 py-1 text-[11px] text-[#9CA3B2] hover:text-[#F6F7FA]"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>Reset</span>
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                maxLength={32}
                value={peerNick}
                onChange={(e) => setPeerNick(e.target.value)}
                placeholder={`Nickname for ${peerDefaultName}`}
                className="min-h-[42px] flex-1 rounded-[8px] border border-[#222733] bg-[#12151C] px-3 text-sm text-[#F6F7FA] placeholder-[#636B7D] outline-none focus:border-[#F42A5E]"
              />
              <button
                type="button"
                disabled={savingTarget === peerUid}
                onClick={() => void handleSave(peerUid, peerDefaultName, peerNick)}
                className="flex min-h-[42px] items-center justify-center rounded-[8px] bg-[#F42A5E] px-4 text-xs font-semibold text-white hover:bg-[#e11f52] disabled:opacity-50"
              >
                {savingTarget === peerUid ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save'}
              </button>
            </div>
          </div>

          {/* Own Nickname */}
          <div className="rounded-[12px] border border-[#222733] bg-[#0D0F14] p-3.5">
            <div className="mb-2.5 flex items-center gap-2.5">
              <Avatar src={myPhotoUrl} name={myDefaultName} size={34} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-semibold text-[#F6F7FA]">{myDefaultName} (You)</p>
                <p className="text-[11px] text-[#636B7D]">Your nickname in this chat</p>
              </div>
              {myCurrentNickname && (
                <button
                  type="button"
                  disabled={savingTarget === myUid}
                  onClick={() => {
                    setMyNick('');
                    void handleSave(myUid, myDefaultName, '');
                  }}
                  className="flex items-center gap-1 rounded-full border border-[#303746] px-2.5 py-1 text-[11px] text-[#9CA3B2] hover:text-[#F6F7FA]"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>Reset</span>
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                maxLength={32}
                value={myNick}
                onChange={(e) => setMyNick(e.target.value)}
                placeholder="Your nickname"
                className="min-h-[42px] flex-1 rounded-[8px] border border-[#222733] bg-[#12151C] px-3 text-sm text-[#F6F7FA] placeholder-[#636B7D] outline-none focus:border-[#F42A5E]"
              />
              <button
                type="button"
                disabled={savingTarget === myUid}
                onClick={() => void handleSave(myUid, myDefaultName, myNick)}
                className="flex min-h-[42px] items-center justify-center rounded-[8px] bg-[#F42A5E] px-4 text-xs font-semibold text-white hover:bg-[#e11f52] disabled:opacity-50"
              >
                {savingTarget === myUid ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ==================== CHAT WALLPAPER SHEET ==================== */
interface WallpaperSheetProps {
  current: ChatWallpaper;
  onSelect: (wallpaper: ChatWallpaper, label?: string) => Promise<void>;
  onError: (msg: string) => void;
  onClose: () => void;
}

export function WallpaperSheet({ current, onSelect, onError, onClose }: WallpaperSheetProps) {
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const err = validateImageFile(file);
    if (err) {
      onError(err);
      return;
    }
    setBusy(true);
    try {
      const url = await uploadImageAsset(file, 'tapcast/posts');
      await onSelect({ type: 'image', value: url }, 'a custom photo');
      onClose();
    } catch (uploadErr) {
      onError(uploadErr instanceof Error ? uploadErr.message : 'Could not upload wallpaper.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[115] flex items-end justify-center bg-[#08090C]/80 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="animate-sheet-up max-h-[85vh] w-full max-w-md overflow-hidden rounded-t-[20px] border border-[#222733] bg-[#12151C] sm:rounded-[16px]"
      >
        <div className="flex items-center justify-between border-b border-[#222733] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Palette className="h-4.5 w-4.5 text-[#F42A5E]" />
            <div>
              <h2 className="font-display text-base font-semibold text-[#F6F7FA]">Chat Wallpaper</h2>
              <p className="text-xs text-[#9CA3B2]">Pick a dark theme or upload your own photo</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close wallpaper picker"
            className="flex h-9 w-9 items-center justify-center rounded-full text-[#9CA3B2] hover:bg-[#181C25] hover:text-[#F6F7FA]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 overflow-y-auto p-5">
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {WALLPAPER_PRESETS.map((preset) => {
              const selected = current.type === 'preset' && current.value === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await onSelect({ type: 'preset', value: preset.id }, preset.label);
                      onClose();
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className={`group relative flex h-24 flex-col items-start justify-end overflow-hidden rounded-[12px] border p-2 text-left transition-all ${
                    selected
                      ? 'border-[#F42A5E] ring-2 ring-[#F42A5E]/40'
                      : 'border-[#222733] hover:border-[#303746]'
                  }`}
                  style={{
                    backgroundImage: preset.backgroundCss,
                    backgroundSize:
                      preset.id === 'blueprint_grid'
                        ? '18px 18px'
                        : preset.id === 'graphite_dot'
                          ? '14px 14px'
                          : undefined,
                    backgroundColor: '#0A0C10',
                  }}
                >
                  {selected && (
                    <span className="absolute top-2 right-2 flex h-5 w-5 items-center justify-center rounded-full bg-[#F42A5E] text-white">
                      <Check className="h-3 w-3" />
                    </span>
                  )}
                  <span className="text-[11px] font-semibold text-[#F6F7FA] drop-shadow">
                    {preset.label}
                  </span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={() => fileRef.current?.click()}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[10px] border border-dashed border-[#303746] bg-[#0D0F14] text-sm font-medium text-[#F6F7FA] transition-colors hover:border-[#F42A5E]/60 disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4 text-[#F42A5E]" />}
            <span>{busy ? 'Uploading wallpaper…' : 'Upload custom photo'}</span>
          </button>

          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            className="hidden"
            onChange={handleUpload}
          />
        </div>
      </div>
    </div>
  );
}

/* ==================== BLOCK / UNBLOCK CONFIRM MODAL ==================== */
interface BlockConfirmModalProps {
  peerName: string;
  isBlocked: boolean;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}

export function BlockConfirmModal({
  peerName,
  isBlocked,
  onConfirm,
  onClose,
}: BlockConfirmModalProps) {
  const [busy, setBusy] = useState(false);

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="animate-sheet-up w-full max-w-sm rounded-[16px] border border-[#222733] bg-[#12151C] p-6"
      >
        <div className="flex items-center gap-3">
          <div
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${
              isBlocked ? 'bg-[#22C55E]/15 text-[#22C55E]' : 'bg-[#EF4444]/15 text-[#EF4444]'
            }`}
          >
            {isBlocked ? <ShieldCheck className="h-5 w-5" /> : <Ban className="h-5 w-5" />}
          </div>
          <div>
            <h2 className="font-display text-base font-semibold text-[#F6F7FA]">
              {isBlocked ? `Unblock ${peerName}?` : `Block ${peerName}?`}
            </h2>
            <p className="text-xs text-[#9CA3B2]">
              {isBlocked
                ? 'They will be able to message you again.'
                : 'Neither of you can send messages until unblocked.'}
            </p>
          </div>
        </div>

        <div className="mt-5 flex items-center gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] flex-1 rounded-[10px] border border-[#303746] bg-[#181C25] text-xs font-semibold text-[#F6F7FA] hover:bg-[#1F2430]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm();
                onClose();
              } finally {
                setBusy(false);
              }
            }}
            className={`flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-[10px] text-xs font-semibold text-white disabled:opacity-50 ${
              isBlocked
                ? 'bg-[#22C55E] text-[#08090C] hover:bg-[#16a34a]'
                : 'bg-[#EF4444] hover:bg-[#dc2626]'
            }`}
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            <span>{isBlocked ? 'Unblock' : 'Block User'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

/* ==================== DISAPPEARING MESSAGES SHEET ==================== */
interface DisappearingSheetProps {
  current: DisappearingMode;
  onSelect: (mode: DisappearingMode) => Promise<void>;
  onClose: () => void;
}

const DISAPPEARING_OPTIONS: Array<{
  mode: DisappearingMode;
  title: string;
  desc: string;
}> = [
  { mode: 'off', title: 'Off', desc: 'Messages stay in this chat permanently.' },
  { mode: '24h', title: '24 hours', desc: 'Hide messages older than 24 hours in this view.' },
  { mode: '7d', title: '7 days', desc: 'Hide messages older than 7 days in this view.' },
];

export function DisappearingSheet({ current, onSelect, onClose }: DisappearingSheetProps) {
  const [busyMode, setBusyMode] = useState<DisappearingMode | null>(null);

  return (
    <div
      className="fixed inset-0 z-[115] flex items-end justify-center bg-[#08090C]/80 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="animate-sheet-up w-full max-w-md rounded-t-[20px] border border-[#222733] bg-[#12151C] sm:rounded-[16px]"
      >
        <div className="flex items-center justify-between border-b border-[#222733] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Clock3 className="h-4.5 w-4.5 text-[#F59E0B]" />
            <div>
              <h2 className="font-display text-base font-semibold text-[#F6F7FA]">
                Disappearing Messages
              </h2>
              <p className="text-xs text-[#9CA3B2]">Choose how long messages remain visible</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close disappearing messages"
            className="flex h-9 w-9 items-center justify-center rounded-full text-[#9CA3B2] hover:bg-[#181C25] hover:text-[#F6F7FA]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-2 p-5">
          {DISAPPEARING_OPTIONS.map((opt) => {
            const selected = current === opt.mode;
            const busy = busyMode === opt.mode;
            return (
              <button
                key={opt.mode}
                type="button"
                disabled={busyMode !== null}
                onClick={async () => {
                  if (selected) {
                    onClose();
                    return;
                  }
                  setBusyMode(opt.mode);
                  try {
                    await onSelect(opt.mode);
                    onClose();
                  } finally {
                    setBusyMode(null);
                  }
                }}
                className={`flex w-full items-center justify-between gap-3 rounded-[12px] border px-4 py-3.5 text-left transition-colors disabled:opacity-60 ${
                  selected
                    ? 'border-[#F42A5E] bg-[#F42A5E]/10'
                    : 'border-[#222733] bg-[#0D0F14] hover:border-[#303746] hover:bg-[#181C25]'
                }`}
              >
                <div>
                  <p className="text-sm font-semibold text-[#F6F7FA]">{opt.title}</p>
                  <p className="mt-0.5 text-xs text-[#9CA3B2]">{opt.desc}</p>
                </div>
                {busy ? (
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#F42A5E]" />
                ) : selected ? (
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#F42A5E] text-white">
                    <Check className="h-3 w-3" />
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/* ==================== CHAT INFO SHEET ==================== */
interface ChatInfoSheetProps {
  peerName: string;
  peerUsername: string;
  peerPhotoUrl: string;
  peerVerified: boolean;
  peerSuspended: boolean;
  statusText: string;
  wallpaper: ChatWallpaper;
  disappearingMode: DisappearingMode;
  isMuted: boolean;
  pinnedMessage: PinnedChatMessage | null;
  messages: DirectMessage[];
  onOpenProfile: () => void;
  onJumpToMessage: (messageId: string) => void;
  onClose: () => void;
}

function extractSafeLinks(messages: DirectMessage[]): string[] {
  const regex = /https:\/\/[^\s<>")'\]]+/gi;
  const seen = new Set<string>();
  const out: string[] = [];
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (m.kind !== 'text' || m.unsent) continue;
    const matches = m.text.match(regex);
    if (!matches) continue;
    for (const raw of matches) {
      const cleaned = raw.replace(/[.,;:!?)]+$/, '');
      try {
        const u = new URL(cleaned);
        if (u.protocol === 'https:' && !seen.has(u.href)) {
          seen.add(u.href);
          out.push(u.href);
        }
      } catch {
        // ignore invalid URL
      }
    }
    if (out.length >= 20) break;
  }
  return out;
}

export function ChatInfoSheet({
  peerName,
  peerUsername,
  peerPhotoUrl,
  peerVerified,
  peerSuspended,
  statusText,
  wallpaper,
  disappearingMode,
  isMuted,
  pinnedMessage,
  messages,
  onOpenProfile,
  onJumpToMessage,
  onClose,
}: ChatInfoSheetProps) {
  const wallpaperLabel =
    wallpaper.type === 'image'
      ? 'Custom photo'
      : WALLPAPER_PRESETS.find((p) => p.id === wallpaper.value)?.label || 'Obsidian';
  const disappearingLabel =
    disappearingMode === '24h' ? '24 hours' : disappearingMode === '7d' ? '7 days' : 'Off';
  const sharedLinks = extractSafeLinks(messages);

  return (
    <div
      className="fixed inset-0 z-[115] flex items-end justify-center bg-[#08090C]/80 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="animate-sheet-up flex max-h-[85vh] w-full max-w-md flex-col overflow-hidden rounded-t-[20px] border border-[#222733] bg-[#12151C] sm:rounded-[16px]"
      >
        <div className="flex items-center justify-between border-b border-[#222733] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Info className="h-4.5 w-4.5 text-[#38BDF8]" />
            <h2 className="font-display text-base font-semibold text-[#F6F7FA]">Chat Info</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close chat info"
            className="flex h-9 w-9 items-center justify-center rounded-full text-[#9CA3B2] hover:bg-[#181C25] hover:text-[#F6F7FA]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {/* Peer card */}
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenProfile();
            }}
            className="flex w-full items-center gap-3.5 rounded-[14px] border border-[#222733] bg-[#0D0F14] p-3.5 text-left transition-colors hover:border-[#303746] hover:bg-[#181C25]"
          >
            <Avatar
              src={peerPhotoUrl}
              name={peerSuspended ? `@${peerUsername}` : peerName}
              size={52}
              paidLive={!peerSuspended && peerVerified}
              suspended={peerSuspended}
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <p
                  className={`truncate font-display text-sm font-semibold ${
                    peerSuspended ? 'font-mono-num text-[#EF4444]' : 'text-[#F6F7FA]'
                  }`}
                >
                  {peerSuspended ? `@${peerUsername}` : peerName}
                </p>
                {!peerSuspended && peerVerified && <VerifiedBadge size={14} />}
              </div>
              <p className="mt-0.5 truncate text-xs text-[#9CA3B2]">
                {peerSuspended ? 'Account Suspended' : `@${peerUsername} · ${statusText}`}
              </p>
            </div>
            <ExternalLink className="h-4 w-4 shrink-0 text-[#636B7D]" />
          </button>

          {/* Status summary */}
          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-[12px] border border-[#222733] bg-[#0D0F14] px-3 py-2.5 text-center">
              <Palette className="mx-auto mb-1 h-4 w-4 text-[#38BDF8]" />
              <p className="text-[10px] text-[#636B7D]">Wallpaper</p>
              <p className="mt-0.5 truncate text-[11px] font-semibold text-[#F6F7FA]">
                {wallpaperLabel}
              </p>
            </div>
            <div className="rounded-[12px] border border-[#222733] bg-[#0D0F14] px-3 py-2.5 text-center">
              <Clock3 className="mx-auto mb-1 h-4 w-4 text-[#F59E0B]" />
              <p className="text-[10px] text-[#636B7D]">Disappearing</p>
              <p className="mt-0.5 truncate text-[11px] font-semibold text-[#F6F7FA]">
                {disappearingLabel}
              </p>
            </div>
            <div className="rounded-[12px] border border-[#222733] bg-[#0D0F14] px-3 py-2.5 text-center">
              <BellOff className="mx-auto mb-1 h-4 w-4 text-[#9CA3B2]" />
              <p className="text-[10px] text-[#636B7D]">Alerts</p>
              <p className="mt-0.5 truncate text-[11px] font-semibold text-[#F6F7FA]">
                {isMuted ? 'Muted' : 'On'}
              </p>
            </div>
          </div>

          {/* Pinned message */}
          {pinnedMessage && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onJumpToMessage(pinnedMessage.id);
              }}
              className="w-full rounded-[12px] border border-[#F59E0B]/30 bg-[#F59E0B]/[0.07] p-3.5 text-left hover:bg-[#F59E0B]/10"
            >
              <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-[#F59E0B]">
                <Pin className="h-3.5 w-3.5" />
                <span>Pinned message</span>
              </div>
              <p className="line-clamp-3 text-xs leading-relaxed text-[#F6F7FA]">
                {pinnedMessage.text}
              </p>
            </button>
          )}

          {/* Shared HTTPS links */}
          <div className="rounded-[12px] border border-[#222733] bg-[#0D0F14] p-3.5">
            <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-[#F6F7FA]">
              <Link2 className="h-3.5 w-3.5 text-[#1D9BF0]" />
              <span>Shared links ({sharedLinks.length})</span>
            </div>
            {sharedLinks.length === 0 ? (
              <p className="text-xs text-[#636B7D]">No secure links shared in this chat yet.</p>
            ) : (
              <div className="space-y-1.5">
                {sharedLinks.map((href) => (
                  <a
                    key={href}
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center justify-between gap-2 rounded-[8px] border border-[#222733] bg-[#12151C] px-3 py-2 text-xs text-[#1D9BF0] hover:border-[#1D9BF0]/50 hover:underline"
                  >
                    <span className="truncate">{href.replace(/^https:\/\//i, '')}</span>
                    <ExternalLink className="h-3 w-3 shrink-0" />
                  </a>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ==================== CLEAR CHAT CONFIRM MODAL ==================== */
interface ClearChatConfirmModalProps {
  peerName: string;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}

export function ClearChatConfirmModal({
  peerName,
  onConfirm,
  onClose,
}: ClearChatConfirmModalProps) {
  const [busy, setBusy] = useState(false);

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="animate-sheet-up w-full max-w-sm rounded-[16px] border border-[#222733] bg-[#12151C] p-6"
      >
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#EF4444]/15 text-[#EF4444]">
            <Trash2 className="h-5 w-5" />
          </div>
          <div>
            <h2 className="font-display text-base font-semibold text-[#F6F7FA]">
              Clear chat with {peerName}?
            </h2>
            <p className="text-xs text-[#9CA3B2]">
              Previous messages will be hidden for you only. The other person keeps their history.
            </p>
          </div>
        </div>

        <div className="mt-5 flex items-center gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] flex-1 rounded-[10px] border border-[#303746] bg-[#181C25] text-xs font-semibold text-[#F6F7FA] hover:bg-[#1F2430]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm();
                onClose();
              } finally {
                setBusy(false);
              }
            }}
            className="flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-[10px] bg-[#EF4444] text-xs font-semibold text-white hover:bg-[#dc2626] disabled:opacity-50"
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            <span>Clear Chat</span>
          </button>
        </div>
      </div>
    </div>
  );
}

