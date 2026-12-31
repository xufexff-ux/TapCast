import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Loader2,
  Lock,
  MessageCircle,
  Search,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { Avatar } from './Avatar';
import { VerifiedBadge } from './VerifiedBadge';
import { formatCompactCount } from '../lib/constants';
import {
  observeUserFollowerIds,
  observeUserFollowingIds,
  toggleFollow,
} from '../lib/db';
import type { BlockState } from '../lib/messaging';
import { canMessageUser } from '../lib/privacy';
import type { PublicProfile } from '../lib/types';

export type FollowListTab = 'followers' | 'following';

interface FollowListScreenProps {
  myUid: string;
  targetUid: string;
  targetDisplayName: string;
  targetUsername: string;
  targetVerified?: boolean;
  targetFollowingListPublic?: boolean;
  initialTab: FollowListTab;
  liveProfiles: Record<string, PublicProfile>;
  myFollowingIds: Set<string>;
  myFollowerIds: Set<string>;
  blockState?: BlockState;
  onOpenUserProfile: (uid: string) => void;
  onMessageUser?: (uid: string) => void;
  onToast: (text: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
  onClose: () => void;
}

export function FollowListScreen({
  myUid,
  targetUid,
  targetDisplayName,
  targetUsername,
  targetVerified = false,
  targetFollowingListPublic = true,
  initialTab,
  liveProfiles,
  myFollowingIds,
  myFollowerIds,
  blockState,
  onOpenUserProfile,
  onMessageUser,
  onToast,
  onClose,
}: FollowListScreenProps) {
  const isMe = myUid === targetUid;
  const [activeTab, setActiveTab] = useState<FollowListTab>(initialTab);
  const [searchQuery, setSearchQuery] = useState('');
  const [followerUids, setFollowerUids] = useState<Set<string>>(() =>
    isMe ? new Set(myFollowerIds) : new Set()
  );
  const [followingUids, setFollowingUids] = useState<Set<string>>(() =>
    isMe ? new Set(myFollowingIds) : new Set()
  );
  const [loadingFollowers, setLoadingFollowers] = useState(!isMe);
  const [loadingFollowing, setLoadingFollowing] = useState(!isMe);
  const [followBusyUid, setFollowBusyUid] = useState<string | null>(null);

  const followingHidden = !isMe && targetFollowingListPublic === false;

  useEffect(() => {
    if (isMe) {
      setFollowerUids(new Set(myFollowerIds));
      setLoadingFollowers(false);
      return;
    }
    setLoadingFollowers(true);
    const unsub = observeUserFollowerIds(targetUid, (set) => {
      setFollowerUids(set);
      setLoadingFollowers(false);
    });
    return unsub;
  }, [isMe, targetUid, myFollowerIds]);

  useEffect(() => {
    if (isMe) {
      setFollowingUids(new Set(myFollowingIds));
      setLoadingFollowing(false);
      return;
    }
    if (followingHidden) {
      setFollowingUids(new Set());
      setLoadingFollowing(false);
      return;
    }
    setLoadingFollowing(true);
    const unsub = observeUserFollowingIds(targetUid, (set) => {
      setFollowingUids(set);
      setLoadingFollowing(false);
    });
    return unsub;
  }, [isMe, targetUid, myFollowingIds, followingHidden]);

  const activeSet = activeTab === 'followers' ? followerUids : followingUids;
  const activeLoading = activeTab === 'followers' ? loadingFollowers : loadingFollowing;

  const rows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase().replace(/^@/, '');
    const list = Array.from(activeSet).map((uid) => {
      const prof = liveProfiles[uid];
      const blockedMe = Boolean(blockState?.blockedMe.has(uid));
      const blockedByMe = Boolean(blockState?.blockedByMe.has(uid));
      const suspended = !blockedMe && Boolean(prof?.suspended);
      const handle = blockedMe ? '' : (prof?.username || `user_${uid.slice(0, 6)}`).replace(/^@+/, '');
      const displayName = blockedMe
        ? 'TapCast User'
        : suspended
          ? `@${handle}`
          : prof?.displayName || 'Creator';
      const photoUrl = blockedMe ? '' : prof?.photoUrl || '';
      const verified = !blockedMe && !suspended && Boolean(prof?.paidLive);
      const bio = blockedMe || suspended ? '' : prof?.bio || '';
      const iFollow = myFollowingIds.has(uid);
      const followsMe = myFollowerIds.has(uid);
      const isMutual = iFollow && followsMe;
      return {
        uid,
        prof,
        blockedMe,
        blockedByMe,
        suspended,
        handle,
        displayName,
        photoUrl,
        verified,
        bio,
        iFollow,
        followsMe,
        isMutual,
      };
    });

    const filtered = q
      ? list.filter((row) => {
          if (row.blockedMe) return 'tapcast user'.includes(q);
          return (
            row.displayName.toLowerCase().includes(q) ||
            row.handle.toLowerCase().includes(q)
          );
        })
      : list;

    filtered.sort((a, b) => {
      if (a.uid === myUid) return -1;
      if (b.uid === myUid) return 1;
      if (a.isMutual !== b.isMutual) return a.isMutual ? -1 : 1;
      if (a.verified !== b.verified) return a.verified ? -1 : 1;
      return a.displayName.localeCompare(b.displayName);
    });

    return filtered;
  }, [activeSet, searchQuery, liveProfiles, blockState, myFollowingIds, myFollowerIds, myUid]);

  const handleToggleFollow = async (
    uid: string,
    displayName: string,
    handle: string,
    currentlyFollowing: boolean
  ) => {
    if (uid === myUid || followBusyUid) return;
    if (blockState?.blockedMe.has(uid)) {
      onToast('You cannot follow this user.', 'warning');
      return;
    }
    setFollowBusyUid(uid);
    try {
      const next = await toggleFollow(myUid, uid, currentlyFollowing);
      onToast(next ? `Following ${displayName}` : `Unfollowed @${handle}`, 'info');
    } catch {
      onToast('Could not update follow status.', 'error');
    } finally {
      setFollowBusyUid(null);
    }
  };

  return (
    <div className="fixed inset-0 z-[110] flex flex-col bg-[#0D0F14] text-[#F6F7FA]">
      {/* Header */}
      <header className="sticky top-0 z-10 border-b border-[#222733] bg-[#0D0F14]/95 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-2xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              aria-label="Go back"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[#222733] bg-[#12151C] text-[#F6F7FA] transition-colors hover:bg-[#181C25]"
            >
              <ArrowLeft className="h-4.5 w-4.5" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h1 className="truncate font-display text-base font-bold tracking-tight text-[#F6F7FA]">
                  {targetDisplayName}
                </h1>
                {targetVerified && <VerifiedBadge size={15} />}
              </div>
              <p className="truncate text-xs text-[#9CA3B2]">
                {isMe ? 'Your connections' : `@${targetUsername}`}
              </p>
            </div>
          </div>
          {isMe && targetFollowingListPublic === false && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#F59E0B]/35 bg-[#F59E0B]/10 px-2.5 py-1 text-[10px] font-semibold text-[#F59E0B]">
              <Lock className="h-3 w-3" />
              <span>Following Private</span>
            </span>
          )}
        </div>

        {/* Segmented Tabs */}
        <div className="mx-auto grid w-full max-w-2xl grid-cols-2 px-4">
          <button
            type="button"
            onClick={() => setActiveTab('followers')}
            className={`flex min-h-[46px] items-center justify-center gap-2 border-b-2 text-xs font-semibold transition-colors ${
              activeTab === 'followers'
                ? 'border-[#F42A5E] text-[#F6F7FA]'
                : 'border-transparent text-[#9CA3B2] hover:text-[#F6F7FA]'
            }`}
          >
            <span>Followers</span>
            <span className="font-mono-num text-[11px] text-[#9CA3B2]">
              {formatCompactCount(followerUids.size)}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('following')}
            className={`flex min-h-[46px] items-center justify-center gap-2 border-b-2 text-xs font-semibold transition-colors ${
              activeTab === 'following'
                ? 'border-[#F42A5E] text-[#F6F7FA]'
                : 'border-transparent text-[#9CA3B2] hover:text-[#F6F7FA]'
            }`}
          >
            {followingHidden && <Lock className="h-3 w-3 text-[#F59E0B]" />}
            <span>Following</span>
            {!followingHidden && (
              <span className="font-mono-num text-[11px] text-[#9CA3B2]">
                {formatCompactCount(followingUids.size)}
              </span>
            )}
          </button>
        </div>
      </header>

      {/* Body */}
      <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col overflow-hidden">
        {!(activeTab === 'following' && followingHidden) && (
          <div className="border-b border-[#222733]/70 px-4 py-3">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[#636B7D]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={`Search ${activeTab}…`}
                className="min-h-[42px] w-full rounded-full border border-[#222733] bg-[#12151C] pr-9 pl-10 text-xs text-[#F6F7FA] placeholder-[#636B7D] outline-none focus:border-[#F42A5E]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute top-1/2 right-2.5 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full text-[#9CA3B2] hover:bg-[#181C25] hover:text-[#F6F7FA]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-4 py-4 pb-10">
          {activeTab === 'following' && followingHidden ? (
            <div className="mt-10 rounded-[16px] border border-[#222733] bg-[#12151C] px-6 py-14 text-center">
              <div className="mx-auto mb-3.5 flex h-14 w-14 items-center justify-center rounded-full border border-[#F59E0B]/30 bg-[#F59E0B]/10 text-[#F59E0B]">
                <Lock className="h-6 w-6" />
              </div>
              <h2 className="font-display text-base font-semibold text-[#F6F7FA]">
                Following list is private
              </h2>
              <p className="mx-auto mt-1.5 max-w-xs text-xs leading-relaxed text-[#9CA3B2]">
                @{targetUsername} chose to keep who they follow private. You can still browse their followers.
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('followers')}
                className="mt-5 inline-flex min-h-[40px] items-center gap-2 rounded-full border border-[#303746] bg-[#181C25] px-5 text-xs font-semibold text-[#F6F7FA] hover:bg-[#1F2430]"
              >
                <Users className="h-3.5 w-3.5" />
                <span>View Followers</span>
              </button>
            </div>
          ) : activeLoading ? (
            <div className="flex items-center justify-center py-20 text-[#9CA3B2]">
              <Loader2 className="h-6 w-6 animate-spin" />
            </div>
          ) : rows.length === 0 ? (
            <div className="mt-6 rounded-[14px] border border-[#222733] bg-[#12151C] px-6 py-14 text-center">
              <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full border border-[#222733] bg-[#181C25] text-[#636B7D]">
                <Users className="h-5 w-5" />
              </div>
              <p className="font-display text-sm font-semibold text-[#F6F7FA]">
                {searchQuery.trim()
                  ? 'No matching users'
                  : activeTab === 'followers'
                    ? 'No followers yet'
                    : 'Not following anyone yet'}
              </p>
              <p className="mt-1 text-xs text-[#9CA3B2]">
                {searchQuery.trim()
                  ? 'Try searching a different name or @handle.'
                  : activeTab === 'followers'
                    ? isMe
                      ? 'Share posts and go LIVE to grow your audience.'
                      : `No one is following @${targetUsername} yet.`
                    : isMe
                      ? 'Discover creators in the Feed or Live tab.'
                      : `@${targetUsername} is not following any creators yet.`}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#222733] overflow-hidden rounded-[14px] border border-[#222733] bg-[#12151C]">
              {rows.map((row) => {
                const isSelf = row.uid === myUid;
                const canDm =
                  Boolean(onMessageUser) &&
                  !isSelf &&
                  !row.blockedMe &&
                  !row.blockedByMe &&
                  !row.suspended &&
                  canMessageUser({
                    myUid,
                    targetUid: row.uid,
                    profile: row.prof,
                    followingIds: myFollowingIds,
                    followerIds: myFollowerIds,
                    blockState,
                  }).allowed;
                const busy = followBusyUid === row.uid;

                return (
                  <div key={row.uid} className="flex items-center gap-3 px-4 py-3.5">
                    <button
                      type="button"
                      onClick={() => onOpenUserProfile(row.uid)}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    >
                      <Avatar
                        src={row.photoUrl}
                        name={row.displayName}
                        size={46}
                        paidLive={row.verified}
                        suspended={row.suspended}
                        blocked={row.blockedMe}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`truncate font-display text-sm font-semibold hover:underline ${
                              row.suspended
                                ? 'font-mono-num text-[#EF4444]'
                                : row.blockedMe
                                  ? 'text-[#9CA3B2]'
                                  : 'text-[#F6F7FA]'
                            }`}
                          >
                            {row.displayName}
                          </span>
                          {row.verified && <VerifiedBadge size={14} />}
                          {row.isMutual && !row.suspended && !row.blockedMe && (
                            <span className="shrink-0 rounded-full bg-[#22C55E]/15 px-1.5 py-0.5 text-[9px] font-semibold text-[#22C55E]">
                              Mutual
                            </span>
                          )}
                        </div>
                        <p className="truncate text-xs text-[#9CA3B2]">
                          {row.blockedMe
                            ? 'Unavailable'
                            : row.suspended
                              ? 'Account Suspended'
                              : `@${row.handle}${row.followsMe && !row.iFollow ? ' · Follows you' : ''}`}
                        </p>
                        {row.bio && (
                          <p className="mt-0.5 truncate text-[11px] text-[#636B7D]">{row.bio}</p>
                        )}
                      </div>
                    </button>

                    {!isSelf && !row.blockedMe && !row.blockedByMe && !row.suspended && (
                      <div className="flex shrink-0 items-center gap-1.5">
                        {canDm && (
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onMessageUser?.(row.uid);
                            }}
                            aria-label={`Message ${row.displayName}`}
                            className="flex h-9 w-9 items-center justify-center rounded-full border border-[#222733] bg-[#181C25] text-[#9CA3B2] transition-colors hover:border-[#303746] hover:text-[#F6F7FA]"
                          >
                            <MessageCircle className="h-4 w-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void handleToggleFollow(row.uid, row.displayName, row.handle, row.iFollow)
                          }
                          className={`flex min-h-[36px] items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition-colors disabled:opacity-60 ${
                            row.iFollow
                              ? 'border border-[#303746] bg-[#181C25] text-[#F6F7FA] hover:border-[#EF4444]/60 hover:text-[#EF4444]'
                              : 'bg-[#F42A5E] text-white hover:bg-[#e11f52]'
                          }`}
                        >
                          {busy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : row.iFollow ? (
                            <UserCheck className="h-3.5 w-3.5" />
                          ) : (
                            <UserPlus className="h-3.5 w-3.5" />
                          )}
                          <span>
                            {row.iFollow ? 'Following' : row.followsMe ? 'Follow Back' : 'Follow'}
                          </span>
                        </button>
                      </div>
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
