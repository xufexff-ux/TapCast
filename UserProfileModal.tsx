import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Ban,
  CalendarDays,
  Copy,
  Grid3X3,
  Heart,
  Link2,
  Loader2,
  Lock,
  MapPin,
  MessageCircle,
  Radio,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import { Avatar } from './Avatar';
import { FollowListScreen, type FollowListTab } from './FollowListScreen';
import { LinkifiedText } from './LinkifiedText';
import { PostCommentsSheet } from './PostCommentsSheet';
import { ProfileBannerMedia } from './ProfileBannerMedia';
import { VerifiedBadge } from './VerifiedBadge';
import { VoiceNotePlayer } from './VoiceNotePlayer';
import { formatCompactCount, formatRelativeTime } from '../lib/constants';
import {
  observeIsFollowing,
  observeLikedPosts,
  observeMyPosts,
  observePublicProfile,
  observeUserFollowerIds,
  observeUserFollowingIds,
  toggleFollow,
  togglePostLike,
} from '../lib/db';
import type { BlockState } from '../lib/messaging';
import {
  canMessageUser,
  canViewUserPosts,
  isBlockedByTarget,
  isMutualFriend,
} from '../lib/privacy';
import type {
  FeedPost,
  ModerationState,
  ModerationSurface,
  PublicProfile,
  UserDoc,
} from '../lib/types';

type ProfileModalTab = 'posts' | 'liked';

interface UserProfileModalProps {
  targetUid: string;
  currentUser: UserDoc;
  liveProfiles: Record<string, PublicProfile>;
  followingIds: Set<string>;
  followerIds: Set<string>;
  blockState?: BlockState;
  moderationState?: ModerationState;
  onCheckContent?: (surface: ModerationSurface, text: string) => Promise<boolean>;
  onJumpToLive?: (hostUid: string) => void;
  onMessageUser?: (uid: string) => void;
  onEditOwnProfile?: () => void;
  onOpenUserProfile: (uid: string) => void;
  onToast: (text: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
  onClose: () => void;
}

export function UserProfileModal({
  targetUid,
  currentUser,
  liveProfiles,
  followingIds,
  followerIds,
  blockState,
  moderationState,
  onCheckContent,
  onJumpToLive,
  onMessageUser,
  onEditOwnProfile,
  onOpenUserProfile,
  onToast,
  onClose,
}: UserProfileModalProps) {
  const isMe = targetUid === currentUser.uid;
  const blockedMe = !isMe && isBlockedByTarget(blockState, targetUid);
  const blockedByMe = !isMe && Boolean(blockState?.blockedByMe.has(targetUid));
  const eitherBlocked = blockedMe || blockedByMe;

  const [tab, setTab] = useState<ProfileModalTab>('posts');
  const [followListTab, setFollowListTab] = useState<FollowListTab | null>(null);
  const [liveFollowerCount, setLiveFollowerCount] = useState<number | null>(null);
  const [liveFollowingCount, setLiveFollowingCount] = useState<number | null>(null);
  const [profile, setProfile] = useState<PublicProfile | null>(
    () => liveProfiles[targetUid] || null
  );
  const [loadingProfile, setLoadingProfile] = useState(!liveProfiles[targetUid]);
  const [posts, setPosts] = useState<FeedPost[]>([]);
  const [likedPosts, setLikedPosts] = useState<FeedPost[]>([]);
  const [loadingPosts, setLoadingPosts] = useState(true);
  const [loadingLiked, setLoadingLiked] = useState(true);
  const [isFollowing, setIsFollowing] = useState(false);
  const [followBusy, setFollowBusy] = useState(false);
  const [commentPost, setCommentPost] = useState<FeedPost | null>(null);

  useEffect(() => {
    setTab('posts');
    setLoadingProfile(!liveProfiles[targetUid]);
    const unsub = observePublicProfile(targetUid, (p) => {
      if (p) setProfile(p);
      setLoadingProfile(false);
    });
    return unsub;
  }, [targetUid]);

  const resolvedProfile: PublicProfile = isMe
    ? {
        uid: currentUser.uid,
        displayName: currentUser.displayName,
        username: currentUser.username,
        usernameLower: currentUser.username.toLowerCase(),
        bio: currentUser.bio,
        photoUrl: currentUser.photoUrl,
        bannerUrl: currentUser.bannerUrl || '',
        location: currentUser.location || '',
        websiteUrl: currentUser.websiteUrl || '',
        createdAtMs: currentUser.createdAtMs,
        paidLive: currentUser.paidLive,
        liveNow: Boolean(liveProfiles[currentUser.uid]?.liveNow),
        publicVisible: true,
        isPrivate: currentUser.isPrivate,
        likedPostsPublic: currentUser.likedPostsPublic,
        allowDmsFrom: currentUser.allowDmsFrom,
        followersCount: currentUser.followersCount,
        followingCount: currentUser.followingCount,
      }
    : profile ||
      liveProfiles[targetUid] || {
        uid: targetUid,
        displayName: 'Creator',
        username: `user_${targetUid.slice(0, 6).toLowerCase()}`,
        usernameLower: '',
        bio: '',
        photoUrl: '',
        bannerUrl: '',
        paidLive: false,
        liveNow: false,
        publicVisible: true,
        followersCount: 0,
        followingCount: 0,
      };

  const isSuspended = !blockedMe && Boolean(resolvedProfile.suspended);
  const isPrivateAccount = !isMe && Boolean(resolvedProfile.isPrivate);
  const isFriend = isMe || isMutualFriend(followingIds, followerIds, targetUid);
  const canViewPosts = !eitherBlocked && (!isPrivateAccount || isFriend);
  const canViewLiked =
    isMe || (!eitherBlocked && !isSuspended && resolvedProfile.likedPostsPublic !== false);

  useEffect(() => {
    if (!canViewPosts) {
      setPosts([]);
      setLoadingPosts(false);
      return;
    }
    setLoadingPosts(true);
    const unsub = observeMyPosts(targetUid, (list) => {
      setPosts(list);
      setLoadingPosts(false);
    });
    return unsub;
  }, [targetUid, canViewPosts]);

  useEffect(() => {
    if (!canViewLiked) {
      setLikedPosts([]);
      setLoadingLiked(false);
      return;
    }
    setLoadingLiked(true);
    const unsub = observeLikedPosts(targetUid, (list) => {
      setLikedPosts(list);
      setLoadingLiked(false);
    });
    return unsub;
  }, [targetUid, canViewLiked]);

  useEffect(() => {
    if (isMe || blockedMe) {
      setIsFollowing(false);
      return;
    }
    return observeIsFollowing(currentUser.uid, targetUid, setIsFollowing);
  }, [currentUser.uid, targetUid, isMe, blockedMe]);

  useEffect(() => {
    if (isMe || blockedMe) {
      setLiveFollowerCount(null);
      setLiveFollowingCount(null);
      return;
    }
    setLiveFollowerCount(null);
    setLiveFollowingCount(null);
    const unsubFollowers = observeUserFollowerIds(targetUid, (set) => {
      setLiveFollowerCount(set.size);
    });
    const unsubFollowing = observeUserFollowingIds(targetUid, (set) => {
      setLiveFollowingCount(set.size);
    });
    return () => {
      unsubFollowers();
      unsubFollowing();
    };
  }, [targetUid, isMe, blockedMe]);

  const visibleLikedPosts = useMemo(
    () =>
      likedPosts.filter((post) =>
        canViewUserPosts({
          myUid: currentUser.uid,
          targetUid: post.authorUid,
          profile: liveProfiles[post.authorUid],
          followingIds,
          followerIds,
          blockState,
        })
      ),
    [likedPosts, currentUser.uid, liveProfiles, followingIds, followerIds, blockState]
  );

  const dmAccess = canMessageUser({
    myUid: currentUser.uid,
    targetUid,
    profile: resolvedProfile,
    followingIds,
    followerIds,
    blockState,
  });

  const cleanHandle = blockedMe ? '' : (resolvedProfile.username || 'user').replace(/^@+/, '');
  const displayLabel = blockedMe
    ? 'TapCast User'
    : isSuspended
      ? `@${cleanHandle}`
      : resolvedProfile.displayName;
  const showVerified = !blockedMe && !isSuspended && resolvedProfile.paidLive;

  const handleToggleFollow = async () => {
    if (isMe || followBusy || isSuspended || eitherBlocked) return;
    setFollowBusy(true);
    try {
      const next = await toggleFollow(currentUser.uid, targetUid, isFollowing);
      setIsFollowing(next);
      onToast(
        next ? `Following ${resolvedProfile.displayName}` : `Unfollowed @${cleanHandle}`,
        'info'
      );
    } catch {
      onToast('Could not update follow status.', 'error');
    } finally {
      setFollowBusy(false);
    }
  };

  const handleCopyHandle = async () => {
    if (blockedMe || !cleanHandle) return;
    try {
      await navigator.clipboard.writeText(`@${cleanHandle}`);
      onToast(`Copied @${cleanHandle}`, 'success');
    } catch {
      onToast(`@${cleanHandle}`, 'info');
    }
  };

  const handlePostPatched = (postId: string, patch: Partial<FeedPost>) => {
    setPosts((prev) => prev.map((p) => (p.id === postId ? { ...p, ...patch } : p)));
    setLikedPosts((prev) => prev.map((p) => (p.id === postId ? { ...p, ...patch } : p)));
    setCommentPost((prev) => (prev && prev.id === postId ? { ...prev, ...patch } : prev));
  };

  const renderPostCard = (post: FeedPost, isLikedTab: boolean) => {
    const live = liveProfiles[post.authorUid];
    const postBlockedMe = !isMe && isBlockedByTarget(blockState, post.authorUid);
    const postSuspended = !postBlockedMe && Boolean(live?.suspended);
    const authorHandle = postBlockedMe
      ? ''
      : (live?.username || post.authorUsername || cleanHandle).replace(/^@+/, '');
    const authorLabel = postBlockedMe
      ? 'TapCast User'
      : postSuspended
        ? `@${authorHandle}`
        : live?.displayName || post.authorName;
    const authorPhoto = postBlockedMe ? '' : live?.photoUrl ?? post.authorPhotoUrl;
    const authorVerified =
      !postBlockedMe && !postSuspended && Boolean(live ? live.paidLive : post.authorPaidLive);
    const liked = post.likedBy.includes(currentUser.uid);

    return (
      <article
        key={post.id}
        className="overflow-hidden rounded-[12px] border border-[#222733] bg-[#12151C]"
      >
        <button
          type="button"
          onClick={() => {
            if (isLikedTab && post.authorUid !== targetUid) {
              onOpenUserProfile(post.authorUid);
            }
          }}
          className="flex w-full items-center gap-3 px-4 py-3 text-left"
        >
          <Avatar
            src={authorPhoto}
            name={authorLabel}
            size={36}
            paidLive={authorVerified}
            suspended={postSuspended}
            blocked={postBlockedMe}
          />
          <div className="min-w-0">
            <p
              className={`truncate text-sm font-semibold ${
                postSuspended ? 'font-mono-num text-[#EF4444]' : 'text-[#F6F7FA]'
              }`}
            >
              {authorLabel}
            </p>
            <p className="truncate text-xs text-[#9CA3B2]">
              {postBlockedMe
                ? 'Unavailable'
                : postSuspended
                  ? 'Account Suspended'
                  : `@${authorHandle}`}{' '}
              · {formatRelativeTime(post.createdAtMs)}
            </p>
          </div>
        </button>
        {post.caption && (
          <p className="whitespace-pre-wrap break-words px-4 pb-3 text-sm leading-relaxed text-[#F6F7FA]">
            <LinkifiedText text={post.caption} tone="dark" />
          </p>
        )}
        {post.mediaType === 'image' && post.mediaUrl && (
          <div className="border-y border-[#222733] bg-[#08090C]">
            <img
              src={post.mediaUrl}
              alt={post.caption || 'Creator post'}
              referrerPolicy="no-referrer"
              className="max-h-[460px] w-full object-cover"
            />
          </div>
        )}
        {post.mediaType === 'audio' && post.mediaUrl && (
          <div className="px-4 pb-3">
            <VoiceNotePlayer src={post.mediaUrl} durationSec={post.audioDurationSec} />
          </div>
        )}
        <div className="flex items-center gap-2 px-3 py-1.5">
          <button
            type="button"
            onClick={() => {
              void togglePostLike(post.id, currentUser.uid, liked).catch(() =>
                onToast('Could not update like.', 'error')
              );
            }}
            className={`flex min-h-[40px] items-center gap-1.5 rounded-full px-3 text-xs font-semibold ${
              liked ? 'text-[#F42A5E]' : 'text-[#9CA3B2] hover:text-[#F6F7FA]'
            }`}
          >
            <Heart className={`h-4 w-4 ${liked ? 'fill-[#F42A5E]' : ''}`} />
            <span className="font-mono-num">{formatCompactCount(post.likesCount)}</span>
          </button>
          <button
            type="button"
            onClick={() => setCommentPost(post)}
            className="flex min-h-[40px] items-center gap-1.5 rounded-full px-3 text-xs font-semibold text-[#9CA3B2] hover:text-[#F6F7FA]"
          >
            <MessageCircle className="h-4 w-4" />
            <span className="font-mono-num">{formatCompactCount(post.commentsCount)}</span>
            {post.commentsDisabled && <Lock className="h-3 w-3 text-[#F59E0B]" />}
          </button>
        </div>
      </article>
    );
  };

  return (
    <div className="fixed inset-0 z-[100] flex flex-col overflow-y-auto bg-[#0D0F14] text-[#F6F7FA]">
      {/* Edge-to-edge Banner */}
      <div className="relative h-48 w-full shrink-0 overflow-hidden bg-[#08090C] sm:h-60">
        {!blockedMe && (
          <ProfileBannerMedia
            src={resolvedProfile.bannerUrl}
            className="h-full w-full object-cover object-center opacity-95"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#0D0F14] via-[#0D0F14]/30 to-[#08090C]/50" />

        {/* Fixed Top-Left Back Button */}
        <button
          type="button"
          onClick={onClose}
          aria-label="Back"
          className="overlay-chip fixed top-3 left-3 z-[102] flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-[#0D0F14]/85 text-[#F6F7FA] shadow-md backdrop-blur-md transition-colors hover:bg-[#181C25]"
        >
          <ArrowLeft className="h-4 w-4" />
        </button>

        {/* Banner Top Bar */}
        {!blockedMe && cleanHandle && (
          <div className="relative z-10 mx-auto flex max-w-3xl items-center justify-end px-4 pt-4">
            <button
              type="button"
              onClick={handleCopyHandle}
              className="overlay-chip flex h-10 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold text-[#F6F7FA] hover:bg-white/15"
            >
              <span>@{cleanHandle}</span>
              <Copy className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Main Content */}
      <div className="relative z-10 mx-auto -mt-14 w-full max-w-3xl px-4 pb-16 md:px-6">
        <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="flex items-end gap-4">
            <div className="relative">
              <div
                className={`rounded-full p-[3px] ${
                  blockedMe
                    ? 'bg-[#303746]'
                    : isSuspended
                      ? 'bg-gradient-to-tr from-[#EF4444]/80 via-[#991B1B] to-[#EF4444]/80'
                      : resolvedProfile.liveNow
                        ? 'bg-gradient-to-tr from-[#F42A5E] via-[#F59E0B] to-[#F42A5E]'
                        : resolvedProfile.paidLive
                          ? 'bg-gradient-to-tr from-[#1D9BF0] via-[#38BDF8] to-[#1D9BF0]'
                          : 'bg-gradient-to-tr from-[#303746] via-[#F42A5E]/60 to-[#303746]'
                }`}
              >
                <Avatar
                  src={blockedMe ? '' : resolvedProfile.photoUrl}
                  name={displayLabel}
                  size={88}
                  suspended={isSuspended}
                  blocked={blockedMe}
                  borderClassName="border-4 border-[#0D0F14]"
                />
              </div>
              {!blockedMe && !isSuspended && resolvedProfile.liveNow && (
                <span className="absolute -bottom-1 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full border-2 border-[#0D0F14] bg-[#F42A5E] px-2.5 py-0.5 text-[10px] font-bold tracking-wider text-white">
                  <Radio className="h-2.5 w-2.5" />
                  LIVE
                </span>
              )}
            </div>

            <div className="pb-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1
                  className={`font-display text-2xl font-bold tracking-tight ${
                    isSuspended
                      ? 'font-mono-num text-[#EF4444]'
                      : blockedMe
                        ? 'text-[#9CA3B2]'
                        : 'text-[#F6F7FA]'
                  }`}
                >
                  {loadingProfile && !profile && !blockedMe ? 'Loading…' : displayLabel}
                </h1>
                {showVerified && <VerifiedBadge size={20} />}
                {!blockedMe && !isSuspended && resolvedProfile.isPrivate && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-[#303746] bg-[#181C25] px-2.5 py-0.5 text-[10px] font-semibold text-[#9CA3B2]">
                    <Lock className="h-3 w-3" />
                    Private
                  </span>
                )}
                {isSuspended && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-[#EF4444]/50 bg-[#EF4444]/15 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#EF4444]">
                    <Ban className="h-3 w-3" />
                    Suspended
                  </span>
                )}
              </div>
              <p className="text-sm text-[#9CA3B2]">
                {blockedMe ? (
                  <span>Unavailable</span>
                ) : isSuspended ? (
                  <span className="font-medium text-[#EF4444]">Account Suspended</span>
                ) : (
                  <>
                    @{cleanHandle}
                    {showVerified && (
                      <span className="ml-2 text-xs font-medium text-[#1D9BF0]">
                        · Verified Creator
                      </span>
                    )}
                    {!isMe && !eitherBlocked && isMutualFriend(followingIds, followerIds, targetUid) && (
                      <span className="ml-2 text-xs font-semibold text-[#22C55E]">
                        · Friends
                      </span>
                    )}
                    {!isMe &&
                      !eitherBlocked &&
                      !isMutualFriend(followingIds, followerIds, targetUid) &&
                      followerIds.has(targetUid) && (
                        <span className="ml-2 text-xs font-medium text-[#9CA3B2]">
                          · Follows you
                        </span>
                      )}
                  </>
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {!blockedMe && !isSuspended && resolvedProfile.liveNow && onJumpToLive && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onJumpToLive(targetUid);
                }}
                className="flex min-h-[42px] items-center gap-2 rounded-full bg-[#F42A5E] px-5 text-xs font-semibold text-white hover:bg-[#e11f52]"
              >
                <Radio className="h-4 w-4" />
                <span>Watch Live</span>
              </button>
            )}
            {isMe ? (
              onEditOwnProfile && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onEditOwnProfile();
                  }}
                  className="flex min-h-[42px] items-center rounded-full border border-[#303746] bg-[#181C25] px-5 text-xs font-semibold text-[#F6F7FA] hover:bg-[#1F2430]"
                >
                  Edit Profile
                </button>
              )
            ) : blockedMe ? null : isSuspended ? (
              <span className="flex min-h-[42px] items-center gap-2 rounded-full border border-[#EF4444]/40 bg-[#1A0D10] px-5 text-xs font-semibold text-[#EF4444]">
                <Ban className="h-4 w-4" />
                <span>Account Suspended</span>
              </span>
            ) : blockedByMe ? (
              <span className="flex min-h-[42px] items-center gap-2 rounded-full border border-[#303746] bg-[#181C25] px-5 text-xs font-semibold text-[#9CA3B2]">
                <Ban className="h-4 w-4" />
                <span>Blocked</span>
              </span>
            ) : (
              <>
                {onMessageUser && (
                  <button
                    type="button"
                    onClick={() => {
                      if (!dmAccess.allowed) {
                        onToast(dmAccess.reason, 'warning');
                        return;
                      }
                      onMessageUser(targetUid);
                    }}
                    className={`flex min-h-[42px] items-center gap-2 rounded-full border border-[#303746] bg-[#181C25] px-5 text-xs font-semibold transition-colors ${
                      dmAccess.allowed
                        ? 'text-[#F6F7FA] hover:bg-[#1F2430]'
                        : 'text-[#636B7D] opacity-70'
                    }`}
                  >
                    <MessageCircle
                      className={`h-4 w-4 ${dmAccess.allowed ? 'text-[#F42A5E]' : 'text-[#636B7D]'}`}
                    />
                    <span>Message</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={followBusy}
                  onClick={() => void handleToggleFollow()}
                  className={`flex min-h-[42px] items-center gap-2 rounded-full px-6 text-xs font-semibold transition-colors disabled:opacity-60 ${
                    isFollowing
                      ? 'border border-[#303746] bg-[#181C25] text-[#F6F7FA] hover:border-[#EF4444]/60 hover:text-[#EF4444]'
                      : 'bg-[#F42A5E] text-white hover:bg-[#e11f52]'
                  }`}
                >
                  {followBusy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : isFollowing ? (
                    <UserCheck className="h-4 w-4" />
                  ) : (
                    <UserPlus className="h-4 w-4" />
                  )}
                  <span>{isFollowing ? 'Following' : 'Follow'}</span>
                </button>
              </>
            )}
          </div>
        </div>

        {blockedMe ? (
          <div className="mt-6 flex flex-col items-center justify-center rounded-[14px] border border-[#222733] bg-[#12151C] px-6 py-12 text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full border border-[#303746] bg-[#181C25] text-[#9CA3B2]">
              <Ban className="h-5 w-5" />
            </div>
            <p className="font-display text-base font-semibold text-[#F6F7FA]">TapCast User</p>
            <p className="mt-1 max-w-sm text-xs text-[#9CA3B2]">
              You cannot view this user&apos;s posts, follow them, or send messages.
            </p>
          </div>
        ) : (
          <>
            {isSuspended ? (
              <div className="mt-4 flex items-start gap-3 rounded-[12px] border border-[#EF4444]/45 bg-[#1A0D10] px-4 py-3.5 text-xs text-[#EF4444]">
                <Ban className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <p className="font-semibold">Account Suspended</p>
                  <p className="mt-0.5 leading-relaxed text-[#F8A5A5]">
                    This account has been suspended for violating TapCast community safety guidelines. Following and direct messaging are disabled.
                  </p>
                </div>
              </div>
            ) : (
              <p className="mt-4 max-w-xl text-sm leading-relaxed text-[#9CA3B2]">
                {resolvedProfile.bio ? (
                  <LinkifiedText text={resolvedProfile.bio} tone="dark" />
                ) : (
                  'No bio added yet.'
                )}
              </p>
            )}

            {(resolvedProfile.location ||
              resolvedProfile.websiteUrl ||
              resolvedProfile.createdAtMs) && (
              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-[#9CA3B2]">
                {resolvedProfile.location && (
                  <span className="inline-flex items-center gap-1.5">
                    <MapPin className="h-3.5 w-3.5 text-[#636B7D]" />
                    <span>{resolvedProfile.location}</span>
                  </span>
                )}
                {resolvedProfile.websiteUrl && (
                  <a
                    href={resolvedProfile.websiteUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 font-medium text-[#1D9BF0] hover:underline"
                  >
                    <Link2 className="h-3.5 w-3.5" />
                    <span className="max-w-[200px] truncate">
                      {resolvedProfile.websiteUrl.replace(/^https?:\/\//i, '').replace(/\/$/, '')}
                    </span>
                  </a>
                )}
                {resolvedProfile.createdAtMs && (
                  <span className="inline-flex items-center gap-1.5 text-[#636B7D]">
                    <CalendarDays className="h-3.5 w-3.5" />
                    <span>
                      Joined{' '}
                      {new Date(resolvedProfile.createdAtMs).toLocaleDateString('en-US', {
                        month: 'short',
                        year: 'numeric',
                      })}
                    </span>
                  </span>
                )}
              </div>
            )}

            {/* Live Stats Strip — Followers & Following open full page */}
            <div className="mt-6 grid grid-cols-3 divide-x divide-[#222733] overflow-hidden rounded-[14px] border border-[#222733] bg-[#12151C]">
              <button
                type="button"
                onClick={() => setFollowListTab('followers')}
                className="px-4 py-4 text-center transition-colors hover:bg-[#181C25]"
              >
                <p className="font-mono-num text-xl font-bold text-[#F6F7FA]">
                  {formatCompactCount(
                    isMe
                      ? followerIds.size
                      : liveFollowerCount !== null
                        ? liveFollowerCount
                        : resolvedProfile.followersCount
                  )}
                </p>
                <p className="mt-0.5 text-xs text-[#9CA3B2]">Followers</p>
              </button>
              <button
                type="button"
                onClick={() => setFollowListTab('following')}
                className="px-4 py-4 text-center transition-colors hover:bg-[#181C25]"
              >
                <p className="font-mono-num text-xl font-bold text-[#F6F7FA]">
                  {formatCompactCount(
                    isMe
                      ? followingIds.size
                      : liveFollowingCount !== null
                        ? liveFollowingCount
                        : resolvedProfile.followingCount
                  )}
                </p>
                <p className="mt-0.5 flex items-center justify-center gap-1 text-xs text-[#9CA3B2]">
                  <span>Following</span>
                  {!isMe && resolvedProfile.followingListPublic === false && (
                    <Lock className="h-3 w-3 text-[#F59E0B]" />
                  )}
                </p>
              </button>
              <div className="px-4 py-4 text-center">
                <p className="font-mono-num text-xl font-bold text-[#F6F7FA]">
                  {canViewPosts ? formatCompactCount(posts.length) : '—'}
                </p>
                <p className="mt-0.5 text-xs text-[#9CA3B2]">Posts</p>
              </div>
            </div>

            {/* Posts | Liked Tabs */}
            <div className="mt-6 flex items-center gap-1 border-b border-[#222733]">
              <button
                type="button"
                onClick={() => setTab('posts')}
                className={`flex min-h-[44px] items-center gap-2 border-b-2 px-5 text-xs font-semibold transition-colors ${
                  tab === 'posts'
                    ? 'border-[#F42A5E] text-[#F6F7FA]'
                    : 'border-transparent text-[#9CA3B2] hover:text-[#F6F7FA]'
                }`}
              >
                <Grid3X3 className="h-4 w-4" />
                <span>Posts{canViewPosts ? ` (${posts.length})` : ''}</span>
              </button>
              <button
                type="button"
                onClick={() => setTab('liked')}
                className={`flex min-h-[44px] items-center gap-2 border-b-2 px-5 text-xs font-semibold transition-colors ${
                  tab === 'liked'
                    ? 'border-[#F42A5E] text-[#F6F7FA]'
                    : 'border-transparent text-[#9CA3B2] hover:text-[#F6F7FA]'
                }`}
              >
                <Heart className="h-4 w-4" />
                <span>Liked{canViewLiked ? ` (${visibleLikedPosts.length})` : ''}</span>
                {!canViewLiked && <Lock className="h-3 w-3 text-[#636B7D]" />}
              </button>
            </div>

            {/* Tab Content */}
            <section className="mt-5">
              {tab === 'posts' ? (
                blockedByMe ? (
                  <div className="rounded-[12px] border border-[#222733] bg-[#12151C] px-6 py-12 text-center text-sm text-[#9CA3B2]">
                    You blocked this account. Unblock in Profile Settings to see their posts.
                  </div>
                ) : !canViewPosts ? (
                  <div className="flex flex-col items-center rounded-[12px] border border-[#222733] bg-[#12151C] px-6 py-12 text-center">
                    <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full border border-[#303746] bg-[#181C25] text-[#9CA3B2]">
                      <Lock className="h-5 w-5" />
                    </div>
                    <p className="font-display text-sm font-semibold text-[#F6F7FA]">
                      This account is private
                    </p>
                    <p className="mt-1 max-w-xs text-xs text-[#9CA3B2]">
                      Follow each other as friends to see posts from @{cleanHandle}.
                    </p>
                  </div>
                ) : loadingPosts ? (
                  <div className="flex items-center justify-center py-12 text-[#9CA3B2]">
                    <Loader2 className="h-5 w-5 animate-spin" />
                  </div>
                ) : posts.length === 0 ? (
                  <div className="rounded-[12px] border border-[#222733] bg-[#12151C] px-6 py-12 text-center text-sm text-[#9CA3B2]">
                    No posts yet.
                  </div>
                ) : (
                  <div className="space-y-4">{posts.map((p) => renderPostCard(p, false))}</div>
                )
              ) : !canViewLiked ? (
                <div className="flex flex-col items-center rounded-[12px] border border-[#222733] bg-[#12151C] px-6 py-12 text-center">
                  <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full border border-[#303746] bg-[#181C25] text-[#9CA3B2]">
                    <Lock className="h-5 w-5" />
                  </div>
                  <p className="font-display text-sm font-semibold text-[#F6F7FA]">
                    Liked posts are private
                  </p>
                  <p className="mt-1 max-w-xs text-xs text-[#9CA3B2]">
                    @{cleanHandle} has hidden their liked posts.
                  </p>
                </div>
              ) : loadingLiked ? (
                <div className="flex items-center justify-center py-12 text-[#9CA3B2]">
                  <Loader2 className="h-5 w-5 animate-spin" />
                </div>
              ) : visibleLikedPosts.length === 0 ? (
                <div className="rounded-[12px] border border-[#222733] bg-[#12151C] px-6 py-12 text-center text-sm text-[#9CA3B2]">
                  No liked posts yet.
                </div>
              ) : (
                <div className="space-y-4">
                  {visibleLikedPosts.map((p) => renderPostCard(p, true))}
                </div>
              )}
            </section>
          </>
        )}
      </div>

      {followListTab && !blockedMe && (
        <FollowListScreen
          myUid={currentUser.uid}
          targetUid={targetUid}
          targetDisplayName={displayLabel}
          targetUsername={cleanHandle}
          targetVerified={showVerified}
          targetFollowingListPublic={resolvedProfile.followingListPublic !== false}
          initialTab={followListTab}
          liveProfiles={liveProfiles}
          myFollowingIds={followingIds}
          myFollowerIds={followerIds}
          blockState={blockState}
          onOpenUserProfile={(uid) => {
            setFollowListTab(null);
            onOpenUserProfile(uid);
          }}
          onMessageUser={onMessageUser}
          onToast={onToast}
          onClose={() => setFollowListTab(null)}
        />
      )}

      {commentPost && (
        <PostCommentsSheet
          post={commentPost}
          currentUser={currentUser}
          liveProfiles={liveProfiles}
          blockState={blockState}
          moderationState={moderationState}
          onCheckContent={onCheckContent}
          onPostPatched={handlePostPatched}
          onOpenUserProfile={(uid) => {
            setCommentPost(null);
            onOpenUserProfile(uid);
          }}
          onToast={onToast}
          onClose={() => setCommentPost(null)}
        />
      )}
    </div>
  );
}
