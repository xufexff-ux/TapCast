import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Check,
  EyeOff,
  Gift as GiftIcon,
  Link2,
  Loader2,
  Radio,
  Search,
  Settings2,
  Sparkles,
  Trophy,
  User,
  UserPlus,
  Users,
  Volume2,
  VolumeX,
  Wallet,
  X,
} from 'lucide-react';
import { Avatar } from './Avatar';
import { VerifiedBadge } from './VerifiedBadge';
import {
  MAX_CO_HOSTS,
  STREAM_CATEGORIES,
  formatCompactCount,
  formatNpr,
} from '../lib/constants';
import { searchPublicProfiles } from '../lib/db';
import type {
  GiftConfig,
  GuestRequest,
  PublicProfile,
  StreamDoc,
  StreamOrientation,
  WalletDoc,
} from '../lib/types';

/* ==================== GO LIVE SETUP SHEET ==================== */
interface GoLiveModalProps {
  defaultTitle: string;
  initialOrientation: StreamOrientation;
  starting: boolean;
  onStart: (opts: { title: string; category: string; orientation: StreamOrientation }) => void;
  onClose: () => void;
}

export function GoLiveModal({
  defaultTitle,
  initialOrientation,
  starting,
  onStart,
  onClose,
}: GoLiveModalProps) {
  const [title, setTitle] = useState(defaultTitle);
  const [category, setCategory] = useState<string>(STREAM_CATEGORIES[0]);
  const [orientation, setOrientation] = useState<StreamOrientation>(initialOrientation);

  return (
    <div className="fixed inset-0 z-[90] flex items-end justify-center bg-[#08090C]/80 backdrop-blur-sm sm:items-center sm:p-4">
      <div className="animate-sheet-up w-full max-w-md rounded-t-[20px] border border-[#222733] bg-[#12151C] p-6 sm:rounded-[16px]">
        <div className="mb-5 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              aria-label="Go back"
              className="flex h-9 w-9 items-center justify-center rounded-full border border-[#222733] bg-[#181C25] text-[#F6F7FA] hover:bg-[#1F2430]"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <Radio className="h-5 w-5 text-[#F42A5E]" />
            <h2 className="font-display text-lg font-semibold text-[#F6F7FA]">Start Broadcast</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-full text-[#9CA3B2] hover:bg-[#181C25] hover:text-[#F6F7FA]"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-[#9CA3B2]" htmlFor="stream-title">
              Room title
            </label>
            <input
              id="stream-title"
              type="text"
              maxLength={80}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="What are you streaming today?"
              className="min-h-[46px] w-full rounded-[8px] border border-[#222733] bg-[#0D0F14] px-3.5 text-sm text-[#F6F7FA] placeholder-[#636B7D] outline-none focus:border-[#F42A5E]"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-[#9CA3B2]" htmlFor="stream-category">
              Category
            </label>
            <select
              id="stream-category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="min-h-[46px] w-full rounded-[8px] border border-[#222733] bg-[#0D0F14] px-3.5 text-sm text-[#F6F7FA] outline-none focus:border-[#F42A5E]"
            >
              {STREAM_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <span className="text-xs font-medium text-[#9CA3B2]">Stage orientation</span>
            <div className="grid grid-cols-2 gap-2">
              {(['9:16', '16:9'] as StreamOrientation[]).map((ori) => (
                <button
                  key={ori}
                  type="button"
                  onClick={() => setOrientation(ori)}
                  className={`min-h-[46px] rounded-[8px] border text-sm font-semibold transition-colors ${
                    orientation === ori
                      ? 'border-[#F42A5E] bg-[#F42A5E]/12 text-[#F6F7FA]'
                      : 'border-[#222733] bg-[#0D0F14] text-[#9CA3B2] hover:bg-[#181C25]'
                  }`}
                >
                  {ori === '9:16' ? '9:16 Vertical' : '16:9 Studio'}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            disabled={starting}
            onClick={() => onStart({ title, category, orientation })}
            className="mt-2 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full bg-[#F42A5E] text-sm font-semibold text-white transition-colors hover:bg-[#e11f52] disabled:opacity-60"
          >
            {starting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Starting…</span>
              </>
            ) : (
              <span>Go LIVE Now</span>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ==================== SEARCH LIVE & CREATORS OVERLAY ==================== */
interface SearchLiveOverlayProps {
  myUid: string;
  streams: StreamDoc[];
  liveProfiles?: Record<string, PublicProfile>;
  followingIds?: Set<string>;
  onSelectStream: (streamId: string) => void;
  onOpenUserProfile?: (uid: string) => void;
  onToast?: (text: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
  onClose: () => void;
}

export function SearchLiveOverlay({
  myUid,
  streams,
  liveProfiles = {},
  onSelectStream,
  onOpenUserProfile,
  onToast,
  onClose,
}: SearchLiveOverlayProps) {
  const [queryText, setQueryText] = useState('');
  const [people, setPeople] = useState<PublicProfile[]>([]);
  const [peopleLoading, setPeopleLoading] = useState(false);
  const [peopleError, setPeopleError] = useState('');

  const q = queryText.trim().toLowerCase().replace(/^@/, '');
  const filtered = streams.filter((s) => {
    const live = liveProfiles[s.hostUid];
    const hName = (live?.displayName || s.hostName).toLowerCase();
    const hUser = (live?.username || s.hostUsername).toLowerCase();
    return (
      !q ||
      hName.includes(q) ||
      hUser.includes(q) ||
      s.title.toLowerCase().includes(q) ||
      s.category.toLowerCase().includes(q)
    );
  });

  useEffect(() => {
    let active = true;
    setPeopleLoading(true);
    setPeopleError('');
    const t = window.setTimeout(async () => {
      try {
        const list = await searchPublicProfiles(queryText, myUid);
        if (active) setPeople(list);
      } catch {
        if (active) {
          setPeople([]);
          setPeopleError('Could not load creator directory right now (account permissions needed).');
        }
      } finally {
        if (active) setPeopleLoading(false);
      }
    }, 200);
    return () => {
      active = false;
      window.clearTimeout(t);
    };
  }, [queryText, myUid]);

  return (
    <div className="fixed inset-0 z-[95] flex flex-col bg-[#08090C]/98 backdrop-blur-md">
      <div className="flex items-center gap-2.5 border-b border-[#222733] px-4 py-3">
        <button
          type="button"
          onClick={onClose}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[#222733] bg-[#12151C] text-[#F6F7FA] hover:bg-[#181C25]"
          aria-label="Go back"
        >
          <ArrowLeft className="h-4 w-4" />
        </button>
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[#636B7D]" />
          <input
            type="text"
            autoFocus
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder="Search live rooms, names, or @usernames…"
            className="min-h-[44px] w-full rounded-full border border-[#222733] bg-[#12151C] pr-4 pl-10 text-sm text-[#F6F7FA] placeholder-[#636B7D] outline-none focus:border-[#F42A5E]"
          />
        </div>
      </div>

      <div className="mx-auto w-full max-w-2xl flex-1 space-y-6 overflow-y-auto p-4">
        {/* Live Rooms Section */}
        <section>
          <p className="mb-2.5 text-xs font-medium text-[#9CA3B2]">
            Active Live Rooms ({filtered.length})
          </p>
          {filtered.length === 0 ? (
            <div className="rounded-[12px] border border-[#222733] bg-[#12151C] p-6 text-center">
              <p className="font-display text-sm font-semibold text-[#F6F7FA]">No live rooms found</p>
              <p className="mt-1 text-xs text-[#9CA3B2]">Check creators below or start your own live.</p>
            </div>
          ) : (
            <div className="divide-y divide-[#222733] rounded-[12px] border border-[#222733] bg-[#12151C]">
              {filtered.map((s) => {
                const live = liveProfiles[s.hostUid];
                const hName = live?.displayName || s.hostName;
                const hUser = live?.username || s.hostUsername;
                const hPhoto = live?.photoUrl ?? s.hostPhotoUrl;
                const hPaid = live ? live.paidLive : s.hostPaidLive;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => {
                      onSelectStream(s.id);
                      onClose();
                    }}
                    className="flex w-full items-center gap-3.5 px-4 py-3.5 text-left transition-colors hover:bg-[#181C25]"
                  >
                    <Avatar src={hPhoto} name={hName} size={44} paidLive={hPaid} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-display text-sm font-semibold text-[#F6F7FA]">
                        {s.title}
                      </p>
                      <p className="flex items-center gap-1 truncate text-xs text-[#9CA3B2]">
                        <span className="truncate">{hName}</span>
                        {hPaid && <VerifiedBadge size={13} />}
                        <span className="truncate">· @{hUser} · {s.category}</span>
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5 text-xs text-[#F6F7FA] font-mono-num">
                      <span className="h-2 w-2 rounded-full bg-[#F42A5E]" />
                      <span>{formatCompactCount(s.viewerCount)}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Creators Section */}
        <section>
          <p className="mb-2.5 text-xs font-medium text-[#9CA3B2]">
            Creators ({people.length})
          </p>
          {peopleLoading ? (
            <div className="flex items-center justify-center py-8 text-[#9CA3B2]">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          ) : peopleError ? (
            <div className="rounded-[12px] border border-[#F59E0B]/30 bg-[#F59E0B]/10 p-5 text-center text-xs text-[#F59E0B]">
              {peopleError}
            </div>
          ) : people.length === 0 ? (
            <div className="rounded-[12px] border border-[#222733] bg-[#12151C] p-6 text-center text-xs text-[#636B7D]">
              No matching creators found.
            </div>
          ) : (
            <div className="divide-y divide-[#222733] rounded-[12px] border border-[#222733] bg-[#12151C]">
              {people.map((p) => {
                const live = liveProfiles[p.uid] || p;
                return (
                  <div key={p.uid} className="flex items-center gap-3 px-4 py-3">
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenUserProfile?.(p.uid);
                      }}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    >
                      <Avatar src={live.photoUrl} name={live.displayName} size={42} paidLive={live.paidLive} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <p className="truncate font-display text-sm font-semibold text-[#F6F7FA] hover:underline">
                            {live.displayName}
                          </p>
                          {live.paidLive && <VerifiedBadge size={14} />}
                        </div>
                        <p className="truncate text-xs text-[#9CA3B2]">
                          @{live.username} · {formatCompactCount(live.followersCount)} followers
                        </p>
                      </div>
                    </button>
                    {live.liveNow && (
                    <button
                      type="button"
                      onClick={() => {
                        const liveMatch = streams.find((s) => s.hostUid === p.uid);
                        if (liveMatch) {
                          onSelectStream(liveMatch.id);
                          onClose();
                        } else {
                          onToast?.(`@${p.username} is live.`, 'info');
                        }
                      }}
                      className="min-h-[34px] rounded-full bg-[#F42A5E] px-3 text-xs font-semibold text-white"
                    >
                      LIVE
                    </button>
                  )}
                </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

/* ==================== HOST GUEST QUEUE OVERLAY ==================== */
interface GuestQueueOverlayProps {
  requests: GuestRequest[];
  acceptedCount: number;
  onAccept: (req: GuestRequest) => void;
  onDecline: (req: GuestRequest) => void;
  onRemove: (req: GuestRequest) => void;
  onOpenInvite: () => void;
  onClose: () => void;
}

export function GuestQueueOverlay({
  requests,
  acceptedCount,
  onAccept,
  onDecline,
  onRemove,
  onOpenInvite,
  onClose,
}: GuestQueueOverlayProps) {
  const accepted = requests.filter((r) => r.status === 'accepted');
  const pending = requests.filter((r) => r.status === 'pending');
  const invited = requests.filter((r) => r.status === 'invited');

  return (
    <div className="fixed inset-0 z-[95] flex items-end justify-center bg-[#08090C]/80 backdrop-blur-sm sm:items-center sm:p-4">
      <div className="animate-sheet-up flex max-h-[82vh] w-full max-w-md flex-col overflow-hidden rounded-t-[20px] border border-[#222733] bg-[#12151C] sm:rounded-[16px]">
        <div className="flex items-center justify-between border-b border-[#222733] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              aria-label="Go back"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#222733] bg-[#181C25] text-[#F6F7FA] hover:bg-[#1F2430]"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div>
              <h2 className="font-display text-base font-semibold text-[#F6F7FA]">
                Co-Hosts ({acceptedCount}/{MAX_CO_HOSTS})
              </h2>
              <p className="text-xs text-[#9CA3B2]">Manage join requests and stage guests</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenInvite}
              className="flex min-h-[38px] items-center gap-1.5 rounded-full bg-[#F59E0B]/15 px-3 text-xs font-semibold text-[#F59E0B] border border-[#F59E0B]/30 hover:bg-[#F59E0B]/25"
            >
              <UserPlus className="h-3.5 w-3.5" />
              <span>Invite</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="flex h-10 w-10 items-center justify-center rounded-full text-[#9CA3B2] hover:bg-[#181C25] hover:text-[#F6F7FA]"
              aria-label="Close"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {/* Active on stage */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold text-[#22C55E]">On stage ({accepted.length})</h3>
            {accepted.length === 0 ? (
              <p className="text-xs text-[#636B7D]">No co-hosts on stage yet.</p>
            ) : (
              accepted.map((g) => (
                <div
                  key={g.id}
                  className="flex items-center gap-3 rounded-[10px] border border-[#222733] bg-[#0D0F14] p-3"
                >
                  <Avatar src={g.requesterPhotoUrl} name={g.requesterName} size={36} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-[#F6F7FA]">{g.requesterName}</p>
                    <p className="truncate text-xs text-[#9CA3B2]">@{g.requesterUsername}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onRemove(g)}
                    className="min-h-[36px] rounded-[8px] border border-[#EF4444]/30 bg-[#EF4444]/10 px-3 text-xs font-semibold text-[#EF4444] hover:bg-[#EF4444]/20"
                  >
                    Remove
                  </button>
                </div>
              ))
            )}
          </section>

          {/* Pending requests */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold text-[#F6F7FA]">Join requests ({pending.length})</h3>
            {pending.length === 0 ? (
              <p className="text-xs text-[#636B7D]">No pending requests right now.</p>
            ) : (
              pending.map((g) => (
                <div
                  key={g.id}
                  className="flex items-center gap-3 rounded-[10px] border border-[#222733] bg-[#0D0F14] p-3"
                >
                  <Avatar src={g.requesterPhotoUrl} name={g.requesterName} size={36} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-[#F6F7FA]">{g.requesterName}</p>
                    <p className="truncate text-xs text-[#9CA3B2]">@{g.requesterUsername}</p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onDecline(g)}
                      className="min-h-[36px] rounded-[8px] border border-[#303746] bg-[#181C25] px-2.5 text-xs font-medium text-[#9CA3B2] hover:text-[#F6F7FA]"
                    >
                      Decline
                    </button>
                    <button
                      type="button"
                      disabled={acceptedCount >= MAX_CO_HOSTS}
                      onClick={() => onAccept(g)}
                      className="min-h-[36px] rounded-[8px] bg-[#F42A5E] px-3 text-xs font-semibold text-white hover:bg-[#e11f52] disabled:opacity-40"
                    >
                      Accept
                    </button>
                  </div>
                </div>
              ))
            )}
          </section>

          {/* Sent invites */}
          {invited.length > 0 && (
            <section className="space-y-2.5">
              <h3 className="text-xs font-semibold text-[#F59E0B]">Invited ({invited.length})</h3>
              {invited.map((g) => (
                <div
                  key={g.id}
                  className="flex items-center gap-3 rounded-[10px] border border-[#222733] bg-[#0D0F14] p-3"
                >
                  <Avatar src={g.requesterPhotoUrl} name={g.requesterName} size={36} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-[#F6F7FA]">{g.requesterName}</p>
                    <p className="truncate text-xs text-[#9CA3B2]">Waiting for response…</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDecline(g)}
                    className="min-h-[34px] rounded-[8px] border border-[#303746] px-2.5 text-xs text-[#9CA3B2] hover:text-[#F6F7FA]"
                  >
                    Cancel
                  </button>
                </div>
              ))}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

/* ==================== INVITE GUEST OVERLAY ==================== */
interface InviteGuestOverlayProps {
  myUid: string;
  existingGuestUids: Set<string>;
  onInvite: (profile: PublicProfile) => Promise<void>;
  onOpenUserProfile?: (uid: string) => void;
  onClose: () => void;
}

export function InviteGuestOverlay({
  myUid,
  existingGuestUids,
  onInvite,
  onOpenUserProfile,
  onClose,
}: InviteGuestOverlayProps) {
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<PublicProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchError, setSearchError] = useState('');
  const [invitingUid, setInvitingUid] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setSearchError('');
    const timer = window.setTimeout(async () => {
      try {
        const list = await searchPublicProfiles(search, myUid);
        if (active) setResults(list);
      } catch {
        if (active) {
          setResults([]);
          setSearchError('Could not load creator list right now. Please try again shortly.');
        }
      } finally {
        if (active) setLoading(false);
      }
    }, 200);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [search, myUid]);

  return (
    <div className="fixed inset-0 z-[98] flex flex-col bg-[#08090C]/98 backdrop-blur-md">
      <div className="flex items-center gap-2.5 border-b border-[#222733] px-4 py-3">
        <button
          type="button"
          onClick={onClose}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[#222733] bg-[#12151C] text-[#F6F7FA] hover:bg-[#181C25]"
          aria-label="Go back"
        >
          <ArrowLeft className="h-4 w-4" />
        </button>
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[#636B7D]" />
          <input
            type="text"
            autoFocus
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search creators by name or @username…"
            className="min-h-[44px] w-full rounded-full border border-[#222733] bg-[#12151C] pr-4 pl-10 text-sm text-[#F6F7FA] placeholder-[#636B7D] outline-none focus:border-[#F59E0B]"
          />
        </div>
      </div>

      <div className="mx-auto w-full max-w-xl flex-1 overflow-y-auto p-4">
        <div className="mb-3 flex items-center gap-2 text-xs text-[#9CA3B2]">
          <Users className="h-3.5 w-3.5" />
          <span>Select a user to invite on stage as a co-host</span>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-14 text-[#9CA3B2]">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
        ) : searchError ? (
          <div className="rounded-[12px] border border-[#F59E0B]/35 bg-[#F59E0B]/10 p-8 text-center text-xs text-[#F59E0B]">
            {searchError}
          </div>
        ) : results.length === 0 ? (
          <div className="rounded-[12px] border border-[#222733] bg-[#12151C] p-10 text-center">
            <p className="text-sm font-medium text-[#F6F7FA]">No matching users found</p>
            <p className="mt-1 text-xs text-[#9CA3B2]">Try another display name or username.</p>
          </div>
        ) : (
          <div className="divide-y divide-[#222733] rounded-[12px] border border-[#222733] bg-[#12151C]">
            {results.map((p) => {
              const already = existingGuestUids.has(p.uid);
              return (
                <div key={p.uid} className="flex items-center gap-3 px-4 py-3">
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenUserProfile?.(p.uid);
                    }}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  >
                    <Avatar src={p.photoUrl} name={p.displayName} size={40} paidLive={p.paidLive} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1">
                        <p className="truncate text-sm font-medium text-[#F6F7FA] hover:underline">
                          {p.displayName}
                        </p>
                        {p.paidLive && <VerifiedBadge size={14} />}
                      </div>
                      <p className="truncate text-xs text-[#9CA3B2]">@{p.username}</p>
                    </div>
                  </button>
                  <button
                    type="button"
                    disabled={already || invitingUid === p.uid}
                    onClick={async () => {
                      setInvitingUid(p.uid);
                      try {
                        await onInvite(p);
                      } finally {
                        setInvitingUid(null);
                      }
                    }}
                    className={`flex min-h-[38px] items-center gap-1.5 rounded-full px-4 text-xs font-semibold transition-colors ${
                      already
                        ? 'border border-[#222733] bg-[#181C25] text-[#636B7D]'
                        : 'bg-[#F59E0B] text-[#08090C] hover:bg-[#e59209]'
                    }`}
                  >
                    {already ? (
                      <>
                        <Check className="h-3.5 w-3.5" />
                        <span>Invited</span>
                      </>
                    ) : invitingUid === p.uid ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <span>Invite</span>
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

/* ==================== GIFT CATALOG SHEET ==================== */
interface GiftSheetProps {
  gifts: GiftConfig[];
  wallet: WalletDoc;
  hostName: string;
  sendingGiftId?: string | null;
  onSelectGift: (gift: GiftConfig, quantity: number) => void;
  onOpenWallet: () => void;
  onClose: () => void;
}

const GIFT_QUANTITIES = [1, 5, 10] as const;

export function GiftSheet({
  gifts,
  wallet,
  hostName,
  sendingGiftId = null,
  onSelectGift,
  onOpenWallet,
  onClose,
}: GiftSheetProps) {
  const [quantity, setQuantity] = useState<number>(1);
  const busy = Boolean(sendingGiftId);

  return (
    <div className="fixed inset-0 z-[95] flex items-end justify-center bg-[#08090C]/75 backdrop-blur-sm sm:items-center sm:p-4">
      <div className="animate-sheet-up w-full max-w-md rounded-t-[20px] border border-[#222733] bg-[#12151C] p-5 sm:rounded-[16px]">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              aria-label="Go back"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#222733] bg-[#181C25] text-[#F6F7FA] hover:bg-[#1F2430]"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <GiftIcon className="h-5 w-5 text-[#F59E0B]" />
            <div>
              <h2 className="font-display text-base font-semibold text-[#F6F7FA]">Send a Gift</h2>
              <p className="text-xs text-[#9CA3B2]">Support {hostName}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-full text-[#9CA3B2] hover:bg-[#181C25] hover:text-[#F6F7FA]"
            aria-label="Close gifts"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mb-3 flex items-center justify-between rounded-[10px] border border-[#222733] bg-[#0D0F14] px-3.5 py-2.5">
          <div className="flex items-center gap-2 text-xs text-[#9CA3B2]">
            <Wallet className="h-4 w-4 text-[#22C55E]" />
            <span>Available balance</span>
          </div>
          <div className="flex items-center gap-3">
            <span className="font-mono-num text-sm font-semibold text-[#F6F7FA]">
              {formatNpr(wallet.availableBalanceNpr)}
            </span>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenWallet();
              }}
              className="rounded-full bg-[#22C55E]/15 px-2.5 py-1 text-xs font-semibold text-[#22C55E] hover:bg-[#22C55E]/25"
            >
              Top up
            </button>
          </div>
        </div>

        {/* Quantity selector */}
        <div className="mb-3.5 flex items-center justify-between">
          <span className="text-[11px] font-medium text-[#9CA3B2]">Tap a gift to send instantly</span>
          <div className="flex items-center gap-1 rounded-[8px] border border-[#222733] bg-[#0D0F14] p-0.5">
            {GIFT_QUANTITIES.map((qty) => (
              <button
                key={qty}
                type="button"
                disabled={busy}
                onClick={() => setQuantity(qty)}
                className={`min-w-[38px] rounded-[6px] px-2 py-1 font-mono-num text-[11px] font-semibold transition-colors ${
                  quantity === qty
                    ? 'bg-[#F59E0B] text-[#08090C]'
                    : 'text-[#9CA3B2] hover:text-[#F6F7FA]'
                }`}
              >
                ×{qty}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          {gifts.map((g) => {
            const totalCost = Math.round(g.priceNpr * quantity);
            const canAfford = wallet.availableBalanceNpr >= totalCost;
            const isSendingThis = sendingGiftId === g.id;
            return (
              <button
                key={g.id}
                type="button"
                disabled={busy}
                onClick={() => onSelectGift(g, quantity)}
                className={`relative flex min-h-[108px] flex-col items-center justify-center gap-1.5 rounded-[12px] border bg-[#0D0F14] p-3 transition-all ${
                  isSendingThis
                    ? 'border-[#F59E0B] bg-[#F59E0B]/10'
                    : canAfford
                      ? 'border-[#222733] hover:border-[#F59E0B]/70 hover:bg-[#181C25] active:scale-95'
                      : 'border-[#222733]/70 opacity-60 hover:border-[#EF4444]/50'
                }`}
              >
                {quantity > 1 && (
                  <span className="font-mono-num absolute top-1.5 right-1.5 rounded-full bg-[#F59E0B]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#F59E0B]">
                    ×{quantity}
                  </span>
                )}
                {isSendingThis ? (
                  <Loader2 className="h-7 w-7 animate-spin text-[#F59E0B]" />
                ) : (
                  <span className="text-3xl leading-none">{g.emoji}</span>
                )}
                <span className="text-xs font-semibold text-[#F6F7FA]">{g.name}</span>
                <span
                  className={`font-mono-num text-[11px] font-medium ${
                    canAfford ? 'text-[#F59E0B]' : 'text-[#EF4444]'
                  }`}
                >
                  {formatNpr(totalCost)}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/* ==================== HOST LIVE SETTINGS SHEET ==================== */
interface LiveSettingsSheetProps {
  stream: StreamDoc;
  mirrorFrontCam: boolean;
  saving: boolean;
  onSave: (opts: {
    title: string;
    category: string;
    pinnedNotice: string;
    chatEnabled: boolean;
    allowGuestRequests: boolean;
    mirrorFrontCam: boolean;
  }) => Promise<void>;
  onClose: () => void;
}

export function LiveSettingsSheet({
  stream,
  mirrorFrontCam: initialMirror,
  saving,
  onSave,
  onClose,
}: LiveSettingsSheetProps) {
  const [title, setTitle] = useState(stream.title);
  const [category, setCategory] = useState(stream.category);
  const [pinnedNotice, setPinnedNotice] = useState(stream.pinnedNotice || '');
  const [chatEnabled, setChatEnabled] = useState(stream.chatEnabled !== false);
  const [allowGuestRequests, setAllowGuestRequests] = useState(stream.allowGuestRequests !== false);
  const [mirrorFrontCam, setMirrorFrontCam] = useState(initialMirror);

  return (
    <div
      className="fixed inset-0 z-[95] flex items-end justify-center bg-[#08090C]/80 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={() => {
        if (!saving) onClose();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void onSave({
            title: title.trim() || stream.title,
            category,
            pinnedNotice: pinnedNotice.trim(),
            chatEnabled,
            allowGuestRequests,
            mirrorFrontCam,
          });
        }}
        onClick={(e) => e.stopPropagation()}
        className="animate-sheet-up flex max-h-[86vh] w-full max-w-md flex-col overflow-hidden rounded-t-[20px] border border-[#222733] bg-[#12151C] sm:rounded-[16px]"
      >
        <div className="flex items-center justify-between border-b border-[#222733] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Settings2 className="h-5 w-5 text-[#F42A5E]" />
            <div>
              <h2 className="font-display text-base font-semibold text-[#F6F7FA]">Live Settings</h2>
              <p className="text-xs text-[#9CA3B2]">Updates apply immediately</p>
            </div>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Close live settings"
            className="flex h-9 w-9 items-center justify-center rounded-full text-[#9CA3B2] hover:bg-[#181C25] hover:text-[#F6F7FA]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-[#9CA3B2]" htmlFor="live-set-title">
              Room title
            </label>
            <input
              id="live-set-title"
              type="text"
              maxLength={80}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="min-h-[44px] w-full rounded-[8px] border border-[#222733] bg-[#0D0F14] px-3 text-sm text-[#F6F7FA] outline-none focus:border-[#F42A5E]"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-[#9CA3B2]" htmlFor="live-set-cat">
              Category
            </label>
            <select
              id="live-set-cat"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="min-h-[44px] w-full rounded-[8px] border border-[#222733] bg-[#0D0F14] px-3 text-sm text-[#F6F7FA] outline-none focus:border-[#F42A5E]"
            >
              {STREAM_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-[#9CA3B2]" htmlFor="live-set-notice">
              Pinned notice (optional)
            </label>
            <input
              id="live-set-notice"
              type="text"
              maxLength={140}
              value={pinnedNotice}
              onChange={(e) => setPinnedNotice(e.target.value)}
              placeholder="e.g. Welcome! Drop your song requests in chat"
              className="min-h-[44px] w-full rounded-[8px] border border-[#222733] bg-[#0D0F14] px-3 text-sm text-[#F6F7FA] placeholder-[#636B7D] outline-none focus:border-[#F42A5E]"
            />
          </div>

          <div className="divide-y divide-[#222733] overflow-hidden rounded-[12px] border border-[#222733] bg-[#0D0F14]">
            {[
              {
                label: 'Viewer Chat',
                desc: 'Allow viewers to send live comments',
                value: chatEnabled,
                toggle: () => setChatEnabled((v) => !v),
              },
              {
                label: 'Co-Host Join Requests',
                desc: 'Allow viewers to request to join stage',
                value: allowGuestRequests,
                toggle: () => setAllowGuestRequests((v) => !v),
              },
              {
                label: 'Mirror Front Camera',
                desc: 'Flip your self-preview horizontally',
                value: mirrorFrontCam,
                toggle: () => setMirrorFrontCam((v) => !v),
              },
            ].map((row) => (
              <button
                key={row.label}
                type="button"
                onClick={row.toggle}
                className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-[#181C25]"
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#F6F7FA]">{row.label}</p>
                  <p className="text-[11px] text-[#9CA3B2]">{row.desc}</p>
                </div>
                <span
                  className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
                    row.value ? 'bg-[#F42A5E]' : 'bg-[#303746]'
                  }`}
                >
                  <span
                    className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
                      row.value ? 'left-[22px]' : 'left-0.5'
                    }`}
                  />
                </span>
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-[#222733] bg-[#0D0F14] px-5 py-3.5">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="min-h-[40px] rounded-full border border-[#303746] px-5 text-xs font-medium text-[#F6F7FA] hover:bg-[#181C25]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="flex min-h-[40px] items-center gap-1.5 rounded-full bg-[#F42A5E] px-6 text-xs font-semibold text-white hover:bg-[#e11f52] disabled:opacity-60"
          >
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            <span>Save Settings</span>
          </button>
        </div>
      </form>
    </div>
  );
}

/* ==================== VIEWER OPTIONS SHEET ==================== */
interface ViewerOptionsSheetProps {
  stream: StreamDoc;
  hostName: string;
  hostUsername: string;
  hostPhotoUrl?: string;
  hostPaidLive?: boolean;
  hostSuspended?: boolean;
  cleanScreen: boolean;
  muteAudio: boolean;
  showGiftBanners: boolean;
  onToggleCleanScreen: () => void;
  onToggleMuteAudio: () => void;
  onToggleGiftBanners: () => void;
  onCopyLink: () => void;
  onOpenHostProfile: () => void;
  onClose: () => void;
}

export function ViewerOptionsSheet({
  stream,
  hostName,
  hostUsername,
  hostPhotoUrl,
  hostPaidLive,
  hostSuspended,
  cleanScreen,
  muteAudio,
  showGiftBanners,
  onToggleCleanScreen,
  onToggleMuteAudio,
  onToggleGiftBanners,
  onCopyLink,
  onOpenHostProfile,
  onClose,
}: ViewerOptionsSheetProps) {
  return (
    <div
      className="fixed inset-0 z-[95] flex items-end justify-center bg-[#08090C]/80 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="animate-sheet-up flex max-h-[85vh] w-full max-w-md flex-col overflow-hidden rounded-t-[20px] border border-[#222733] bg-[#12151C] sm:rounded-[16px]"
      >
        <div className="flex items-center justify-between border-b border-[#222733] px-5 py-4">
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold text-[#F6F7FA]">Room Options</h2>
            <p className="truncate text-xs text-[#9CA3B2]">Viewing preferences &amp; room info</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close room options"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#9CA3B2] hover:bg-[#181C25] hover:text-[#F6F7FA]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {/* Room Summary */}
          <div className="rounded-[12px] border border-[#222733] bg-[#0D0F14] p-4">
            <div className="flex items-center gap-3">
              <Avatar
                src={hostPhotoUrl}
                name={hostName}
                size={44}
                paidLive={!hostSuspended && hostPaidLive}
                suspended={hostSuspended}
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <p
                    className={`truncate font-display text-sm font-semibold ${
                      hostSuspended ? 'font-mono-num text-[#EF4444]' : 'text-[#F6F7FA]'
                    }`}
                  >
                    {hostName}
                  </p>
                  {!hostSuspended && hostPaidLive && <VerifiedBadge size={14} />}
                </div>
                <p className="truncate text-xs text-[#9CA3B2]">
                  {hostSuspended ? 'Account Suspended' : `@${hostUsername}`} · {stream.category}
                </p>
              </div>
            </div>
            <p className="mt-3 text-sm font-medium leading-snug text-[#F6F7FA]">{stream.title}</p>
            <p className="font-mono-num mt-1.5 text-xs text-[#636B7D]">
              {formatCompactCount(stream.viewerCount)} watching · {formatCompactCount(stream.likesCount)} likes · {stream.orientation}
            </p>
          </div>

          {/* Toggles */}
          <div className="divide-y divide-[#222733] overflow-hidden rounded-[12px] border border-[#222733] bg-[#0D0F14]">
            {[
              {
                label: 'Clean Screen',
                desc: 'Hide chat and side controls to focus on video',
                icon: EyeOff,
                active: cleanScreen,
                onClick: () => {
                  onToggleCleanScreen();
                  onClose();
                },
              },
              {
                label: 'Mute Room Audio',
                desc: 'Silence live host and co-host sound on your device',
                icon: muteAudio ? VolumeX : Volume2,
                active: muteAudio,
                onClick: onToggleMuteAudio,
              },
              {
                label: 'Show Gift Banners',
                desc: 'Display floating gift combos and celebrations',
                icon: Sparkles,
                active: showGiftBanners,
                onClick: onToggleGiftBanners,
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.label}
                  type="button"
                  onClick={item.onClick}
                  className="flex min-h-[60px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-[#181C25]"
                >
                  <span className="flex items-start gap-3">
                    <Icon className="mt-0.5 h-4 w-4 shrink-0 text-[#9CA3B2]" />
                    <span>
                      <span className="block text-xs font-semibold text-[#F6F7FA]">{item.label}</span>
                      <span className="block text-[11px] text-[#9CA3B2]">{item.desc}</span>
                    </span>
                  </span>
                  <span
                    className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
                      item.active ? 'bg-[#F42A5E]' : 'bg-[#303746]'
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
                        item.active ? 'left-[22px]' : 'left-0.5'
                      }`}
                    />
                  </span>
                </button>
              );
            })}
          </div>

          {/* Quick Actions */}
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => {
                onCopyLink();
                onClose();
              }}
              className="flex min-h-[44px] items-center justify-center gap-2 rounded-[10px] border border-[#303746] bg-[#181C25] px-3 text-xs font-semibold text-[#F6F7FA] transition-colors hover:bg-[#1F2430]"
            >
              <Link2 className="h-4 w-4" />
              <span>Copy Link</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenHostProfile();
              }}
              className="flex min-h-[44px] items-center justify-center gap-2 rounded-[10px] border border-[#303746] bg-[#181C25] px-3 text-xs font-semibold text-[#F6F7FA] transition-colors hover:bg-[#1F2430]"
            >
              <User className="h-4 w-4" />
              <span>Host Profile</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ==================== TOP SUPPORTERS LEADERBOARD SHEET ==================== */
export interface TopSupporterEntry {
  uid: string;
  name: string;
  handle: string;
  photoUrl?: string;
  verified?: boolean;
  suspended?: boolean;
  totalNpr: number;
  giftCount: number;
}

interface TopSupportersSheetProps {
  supporters: TopSupporterEntry[];
  onOpenUserProfile?: (uid: string) => void;
  onClose: () => void;
}

export function TopSupportersSheet({
  supporters,
  onOpenUserProfile,
  onClose,
}: TopSupportersSheetProps) {
  const totalRoomGiftsNpr = supporters.reduce((sum, s) => sum + s.totalNpr, 0);

  return (
    <div
      className="fixed inset-0 z-[95] flex items-end justify-center bg-[#08090C]/80 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="animate-sheet-up flex max-h-[82vh] w-full max-w-md flex-col overflow-hidden rounded-t-[20px] border border-[#222733] bg-[#12151C] sm:rounded-[16px]"
      >
        <div className="flex items-center justify-between border-b border-[#222733] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Trophy className="h-5 w-5 text-[#F59E0B]" />
            <div>
              <h2 className="font-display text-base font-semibold text-[#F6F7FA]">Top Supporters</h2>
              <p className="font-mono-num text-xs text-[#9CA3B2]">
                {totalRoomGiftsNpr > 0
                  ? `${formatNpr(totalRoomGiftsNpr)} sent in this session`
                  : 'Gifts sent in this room appear here'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close top supporters"
            className="flex h-9 w-9 items-center justify-center rounded-full text-[#9CA3B2] hover:bg-[#181C25] hover:text-[#F6F7FA]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {supporters.length === 0 ? (
            <div className="rounded-[12px] border border-[#222733] bg-[#0D0F14] px-6 py-12 text-center">
              <Trophy className="mx-auto mb-2.5 h-8 w-8 text-[#636B7D]" />
              <p className="text-sm font-semibold text-[#F6F7FA]">No gifts yet</p>
              <p className="mt-1 text-xs text-[#9CA3B2]">
                Be the first supporter to send a gift in this live room!
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#222733] overflow-hidden rounded-[12px] border border-[#222733] bg-[#0D0F14]">
              {supporters.map((s, idx) => {
                const rankColor =
                  idx === 0
                    ? 'text-[#F59E0B]'
                    : idx === 1
                      ? 'text-[#D1D5DB]'
                      : idx === 2
                        ? 'text-[#CD7F32]'
                        : 'text-[#636B7D]';
                return (
                  <button
                    key={s.uid}
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenUserProfile?.(s.uid);
                    }}
                    className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-[#181C25]"
                  >
                    <span className={`font-mono-num w-6 shrink-0 text-center text-sm font-bold ${rankColor}`}>
                      #{idx + 1}
                    </span>
                    <Avatar
                      src={s.photoUrl}
                      name={s.name}
                      size={38}
                      paidLive={s.verified}
                      suspended={s.suspended}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1">
                        <p
                          className={`truncate text-xs font-semibold ${
                            s.suspended ? 'font-mono-num text-[#EF4444]' : 'text-[#F6F7FA]'
                          }`}
                        >
                          {s.name}
                        </p>
                        {s.verified && <VerifiedBadge size={12} />}
                      </div>
                      <p className="truncate text-[11px] text-[#9CA3B2]">
                        {s.suspended ? 'Account Suspended' : `@${s.handle}`} · {s.giftCount} gift{s.giftCount === 1 ? '' : 's'}
                      </p>
                    </div>
                    <span className="font-mono-num shrink-0 text-xs font-bold text-[#F59E0B]">
                      {formatNpr(s.totalNpr)}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ==================== ROOM VIEWERS ("WATCHING NOW") SHEET ==================== */
export interface RoomViewerEntry {
  uid: string;
  name: string;
  handle: string;
  photoUrl?: string;
  verified?: boolean;
  suspended?: boolean;
  isHost?: boolean;
  isMe?: boolean;
}

interface RoomViewersSheetProps {
  viewers: RoomViewerEntry[];
  totalCount: number;
  followingIds: Set<string>;
  followBusyUid: string | null;
  onToggleFollow: (uid: string, currentlyFollowing: boolean) => void;
  onOpenUserProfile?: (uid: string) => void;
  onClose: () => void;
}

export function RoomViewersSheet({
  viewers,
  totalCount,
  followingIds,
  followBusyUid,
  onToggleFollow,
  onOpenUserProfile,
  onClose,
}: RoomViewersSheetProps) {
  const [query, setQuery] = useState('');
  const cleanQ = query.trim().toLowerCase().replace(/^@+/, '');
  const filtered = cleanQ
    ? viewers.filter(
        (v) =>
          v.name.toLowerCase().includes(cleanQ) ||
          v.handle.toLowerCase().includes(cleanQ)
      )
    : viewers;
  const displayTotal = Math.max(totalCount, viewers.length);

  return (
    <div
      className="fixed inset-0 z-[95] flex items-end justify-center bg-[#08090C]/80 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="animate-sheet-up flex max-h-[82vh] w-full max-w-md flex-col overflow-hidden rounded-t-[20px] border border-[#222733] bg-[#12151C] sm:rounded-[16px]"
      >
        <div className="flex items-center justify-between border-b border-[#222733] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Users className="h-5 w-5 text-[#F42A5E]" />
            <div>
              <h2 className="font-display text-base font-semibold text-[#F6F7FA]">Watching Now</h2>
              <p className="font-mono-num text-xs text-[#9CA3B2]">
                {formatCompactCount(displayTotal)} viewer{displayTotal === 1 ? '' : 's'} in this room
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close viewers list"
            className="flex h-9 w-9 items-center justify-center rounded-full text-[#9CA3B2] hover:bg-[#181C25] hover:text-[#F6F7FA]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-5">
          {viewers.length >= 6 && (
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[#636B7D]" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search viewers…"
                className="min-h-[40px] w-full rounded-full border border-[#303746] bg-[#0D0F14] pr-4 pl-10 text-xs text-[#F6F7FA] placeholder-[#636B7D] outline-none focus:border-[#F42A5E]"
              />
            </div>
          )}

          {filtered.length === 0 ? (
            <div className="rounded-[12px] border border-[#222733] bg-[#0D0F14] px-6 py-12 text-center">
              <Users className="mx-auto mb-2.5 h-8 w-8 text-[#636B7D]" />
              <p className="text-sm font-semibold text-[#F6F7FA]">
                {cleanQ ? 'No matching viewers' : 'No viewers listed yet'}
              </p>
              <p className="mt-1 text-xs text-[#9CA3B2]">
                {cleanQ
                  ? 'Try a different name or handle.'
                  : 'People watching this live broadcast appear here.'}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#222733] overflow-hidden rounded-[12px] border border-[#222733] bg-[#0D0F14]">
              {filtered.map((v) => {
                const isFollowing = followingIds.has(v.uid);
                const isBusy = followBusyUid === v.uid;
                return (
                  <div
                    key={v.uid}
                    className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-[#181C25]"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenUserProfile?.(v.uid);
                      }}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    >
                      <Avatar
                        src={v.photoUrl}
                        name={v.name}
                        size={38}
                        paidLive={v.verified}
                        suspended={v.suspended}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <p
                            className={`truncate text-xs font-semibold ${
                              v.suspended ? 'font-mono-num text-[#EF4444]' : 'text-[#F6F7FA]'
                            }`}
                          >
                            {v.name}
                          </p>
                          {v.verified && <VerifiedBadge size={12} />}
                          {v.isHost && (
                            <span className="shrink-0 rounded-full bg-[#F42A5E]/20 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-[#F42A5E]">
                              Host
                            </span>
                          )}
                          {v.isMe && !v.isHost && (
                            <span className="shrink-0 rounded-full border border-[#303746] px-1.5 py-0.5 text-[9px] font-semibold text-[#9CA3B2]">
                              You
                            </span>
                          )}
                        </div>
                        <p className="truncate text-[11px] text-[#9CA3B2]">
                          {v.suspended ? 'Account Suspended' : `@${v.handle}`}
                        </p>
                      </div>
                    </button>

                    {!v.isMe && !v.suspended && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onToggleFollow(v.uid, isFollowing)}
                        className={`inline-flex min-h-[32px] shrink-0 items-center justify-center gap-1 rounded-full px-3 text-[11px] font-semibold transition-colors disabled:opacity-60 ${
                          isFollowing
                            ? 'border border-[#303746] bg-[#181C25] text-[#F6F7FA] hover:bg-[#1F2430]'
                            : 'bg-[#F42A5E] text-white hover:bg-[#e11f52]'
                        }`}
                      >
                        {isBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : isFollowing ? (
                          <>
                            <Check className="h-3 w-3" />
                            <span>Following</span>
                          </>
                        ) : (
                          <>
                            <UserPlus className="h-3 w-3" />
                            <span>Follow</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}


