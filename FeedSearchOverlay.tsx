import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Hash,
  Heart,
  Loader2,
  Lock,
  MessageCircle,
  Radio,
  Search,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { Avatar } from './Avatar';
import { LinkifiedText } from './LinkifiedText';
import { VerifiedBadge } from './VerifiedBadge';
import { VoiceNotePlayer } from './VoiceNotePlayer';
import { formatCompactCount, formatRelativeTime } from '../lib/constants';
import { extractHashtags, toggleFollow, togglePostLike } from '../lib/db';
import type { BlockState } from '../lib/messaging';
import { canViewUserPosts } from '../lib/privacy';
import type { FeedPost, PublicProfile, UserDoc } from '../lib/types';

type SearchTab = 'users' | 'posts';

interface FeedSearchOverlayProps {
  currentUser: UserDoc;
  posts: FeedPost[];
  liveProfiles: Record<string, PublicProfile>;
  followingIds: Set<string>;
  followerIds: Set<string>;
  blockState?: BlockState;
  initialQuery?: string;
  initialTab?: SearchTab;
  onOpenUserProfile: (uid: string) => void;
  onOpenComments: (post: FeedPost) => void;
  onJumpToLive?: (hostUid: string) => void;
  onToast: (text: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
  onClose: () => void;
}

export function FeedSearchOverlay({
  currentUser,
  posts,
  liveProfiles,
  followingIds,
  followerIds,
  blockState,
  initialQuery = '',
  initialTab = 'users',
  onOpenUserProfile,
  onOpenComments,
  onJumpToLive,
  onToast,
  onClose,
}: FeedSearchOverlayProps) {
  const [tab, setTab] = useState<SearchTab>(initialTab);
  const [queryText, setQueryText] = useState(initialQuery);
  const [busyUid, setBusyUid] = useState<string | null>(null);

  const normalized = queryText.trim().toLowerCase();
  const cleanUserQuery = normalized.replace(/^@/, '');

  const allProfiles = useMemo(() => {
    const list = Object.values(liveProfiles);
    return list.sort((a, b) => {
      if (a.liveNow !== b.liveNow) return a.liveNow ? -1 : 1;
      return b.followersCount - a.followersCount;
    });
  }, [liveProfiles]);

  const visiblePosts = useMemo(
    () =>
      posts.filter((post) =>
        canViewUserPosts({
          myUid: currentUser.uid,
          targetUid: post.authorUid,
          profile: liveProfiles[post.authorUid],
          followingIds,
          followerIds,
          blockState,
        })
      ),
    [posts, currentUser.uid, liveProfiles, followingIds, followerIds, blockState]
  );

  const matchingUsers = useMemo(() => {
    if (!cleanUserQuery) return allProfiles.slice(0, 40);
    return allProfiles
      .filter((p) => {
        if (blockState?.blockedMe.has(p.uid)) return false;
        return (
          p.displayName.toLowerCase().includes(cleanUserQuery) ||
          p.usernameLower.includes(cleanUserQuery) ||
          p.bio.toLowerCase().includes(cleanUserQuery)
        );
      })
      .slice(0, 40);
  }, [allProfiles, cleanUserQuery, blockState]);

  const trendingHashtags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const post of visiblePosts) {
      for (const tag of extractHashtags(post.caption)) {
        counts.set(tag, (counts.get(tag) || 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([tag]) => tag);
  }, [visiblePosts]);

  const matchingPosts = useMemo(() => {
    if (!normalized) return visiblePosts.slice(0, 30);
    return visiblePosts.filter((post) => {
      const live = liveProfiles[post.authorUid];
      const authorName = (live?.displayName || post.authorName).toLowerCase();
      const authorUsername = (live?.username || post.authorUsername).toLowerCase();
      const caption = post.caption.toLowerCase();
      const needle = normalized.startsWith('#') ? normalized : normalized.replace(/^@/, '');
      if (normalized.startsWith('#')) {
        return extractHashtags(post.caption).some((t) => t.includes(needle));
      }
      return (
        caption.includes(needle) ||
        authorName.includes(needle) ||
        authorUsername.includes(needle)
      );
    });
  }, [visiblePosts, liveProfiles, normalized]);

  const handleToggleFollow = async (target: PublicProfile) => {
    if (target.uid === currentUser.uid || busyUid) return;
    if (blockState?.blockedMe.has(target.uid)) {
      onToast('You cannot follow this user.', 'warning');
      return;
    }
    setBusyUid(target.uid);
    try {
      const isFollowing = followingIds.has(target.uid);
      const next = await toggleFollow(currentUser.uid, target.uid, isFollowing);
      onToast(
        next ? `Following ${target.displayName}` : `Unfollowed @${target.username}`,
        'info'
      );
    } catch {
      onToast('Could not update follow status.', 'error');
    } finally {
      setBusyUid(null);
    }
  };

  return (
    <div className="fixed inset-0 z-[98] flex flex-col bg-[#08090C]/98 backdrop-blur-md">
      {/* Header Search Bar */}
      <div className="border-b border-[#222733] px-4 py-3">
        <div className="mx-auto flex w-full max-w-2xl items-center gap-2.5">
          <button
            type="button"
            onClick={onClose}
            aria-label="Go back"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[#222733] bg-[#12151C] text-[#F6F7FA] hover:bg-[#181C25]"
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
              placeholder="Search users, @handle, captions, or #hashtags…"
              className="min-h-[44px] w-full rounded-full border border-[#222733] bg-[#12151C] pr-10 pl-10 text-sm text-[#F6F7FA] placeholder-[#636B7D] outline-none focus:border-[#F42A5E]"
            />
            {queryText && (
              <button
                type="button"
                onClick={() => setQueryText('')}
                aria-label="Clear search"
                className="absolute top-1/2 right-2.5 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-[#9CA3B2] hover:bg-[#1F2430] hover:text-[#F6F7FA]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Tabs */}
        <div className="mx-auto mt-3 flex w-full max-w-2xl gap-2">
          <button
            type="button"
            onClick={() => setTab('users')}
            className={`min-h-[38px] flex-1 rounded-full text-xs font-semibold transition-colors ${
              tab === 'users'
                ? 'bg-[#F42A5E] text-white'
                : 'border border-[#222733] bg-[#12151C] text-[#9CA3B2] hover:text-[#F6F7FA]'
            }`}
          >
            Users ({matchingUsers.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('posts')}
            className={`min-h-[38px] flex-1 rounded-full text-xs font-semibold transition-colors ${
              tab === 'posts'
                ? 'bg-[#F42A5E] text-white'
                : 'border border-[#222733] bg-[#12151C] text-[#9CA3B2] hover:text-[#F6F7FA]'
            }`}
          >
            Posts ({matchingPosts.length})
          </button>
        </div>
      </div>

      {/* Results Body */}
      <div className="mx-auto w-full max-w-2xl flex-1 overflow-y-auto p-4 pb-16">
        {trendingHashtags.length > 0 && (
          <div className="mb-4 flex items-center gap-2 overflow-x-auto pb-1">
            {trendingHashtags.map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => {
                  setQueryText(tag);
                  setTab('posts');
                }}
                className={`flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
                  normalized === tag
                    ? 'bg-[#F42A5E]/20 text-[#F42A5E] border border-[#F42A5E]/40'
                    : 'border border-[#222733] bg-[#12151C] text-[#9CA3B2] hover:text-[#F6F7FA]'
                }`}
              >
                <Hash className="h-3 w-3" />
                <span>{tag.slice(1)}</span>
              </button>
            ))}
          </div>
        )}

        {tab === 'users' ? (
          matchingUsers.length === 0 ? (
            <div className="rounded-[12px] border border-[#222733] bg-[#12151C] p-10 text-center">
              <p className="text-sm font-medium text-[#F6F7FA]">No matching users found</p>
              <p className="mt-1 text-xs text-[#9CA3B2]">Try searching by name or @handle.</p>
            </div>
          ) : (
            <div className="divide-y divide-[#222733] overflow-hidden rounded-[12px] border border-[#222733] bg-[#12151C]">
              {matchingUsers.map((p) => {
                const isMe = p.uid === currentUser.uid;
                const isFollowing = followingIds.has(p.uid);
                const isBlockedMe = Boolean(blockState?.blockedMe.has(p.uid));
                const isSusp = !isBlockedMe && Boolean(p.suspended);
                const cleanHandle = (p.username || 'user').replace(/^@+/, '');
                const label = isBlockedMe ? 'TapCast User' : isSusp ? `@${cleanHandle}` : p.displayName;
                return (
                  <div key={p.uid} className="flex items-center gap-3 px-4 py-3">
                    <button
                      type="button"
                      onClick={() => onOpenUserProfile(p.uid)}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    >
                      <Avatar
                        src={isBlockedMe ? '' : p.photoUrl}
                        name={label}
                        size={44}
                        paidLive={!isBlockedMe && !isSusp && p.paidLive}
                        suspended={isSusp}
                        blocked={isBlockedMe}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`truncate font-display text-sm font-semibold ${
                              isSusp
                                ? 'font-mono-num text-[#EF4444]'
                                : isBlockedMe
                                  ? 'text-[#9CA3B2]'
                                  : 'text-[#F6F7FA]'
                            }`}
                          >
                            {label}
                          </span>
                          {!isBlockedMe && !isSusp && p.paidLive && <VerifiedBadge size={15} />}
                          {!isBlockedMe && !isSusp && p.isPrivate && (
                            <Lock className="h-3 w-3 shrink-0 text-[#9CA3B2]" />
                          )}
                          {!isBlockedMe && !isSusp && p.liveNow && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-[#F42A5E]/20 px-1.5 py-0.5 text-[10px] font-bold text-[#F42A5E]">
                              <Radio className="h-2.5 w-2.5" />
                              LIVE
                            </span>
                          )}
                        </div>
                        <p className={`truncate text-xs ${isSusp ? 'text-[#EF4444]/85' : 'text-[#9CA3B2]'}`}>
                          {isBlockedMe
                            ? 'Unavailable'
                            : isSusp
                              ? 'Account Suspended'
                              : `@${cleanHandle} · ${formatCompactCount(p.followersCount)} followers`}
                        </p>
                      </div>
                    </button>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {!isBlockedMe && !isSusp && p.liveNow && onJumpToLive && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onJumpToLive(p.uid);
                          }}
                          className="min-h-[34px] rounded-full border border-[#F42A5E]/40 bg-[#F42A5E]/15 px-3 text-[11px] font-semibold text-[#F42A5E]"
                        >
                          Watch
                        </button>
                      )}
                      {!isMe && !isSusp && !isBlockedMe && (
                        <button
                          type="button"
                          disabled={busyUid === p.uid}
                          onClick={() => void handleToggleFollow(p)}
                          className={`flex min-h-[34px] items-center gap-1 rounded-full px-3.5 text-xs font-semibold transition-colors disabled:opacity-60 ${
                            isFollowing
                              ? 'border border-[#303746] bg-[#181C25] text-[#F6F7FA] hover:border-[#EF4444]/60 hover:text-[#EF4444]'
                              : 'bg-[#F42A5E] text-white hover:bg-[#e11f52]'
                          }`}
                        >
                          {busyUid === p.uid ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : isFollowing ? (
                            <UserCheck className="h-3.5 w-3.5" />
                          ) : (
                            <UserPlus className="h-3.5 w-3.5" />
                          )}
                          <span>{isFollowing ? 'Following' : 'Follow'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : matchingPosts.length === 0 ? (
          <div className="rounded-[12px] border border-[#222733] bg-[#12151C] p-10 text-center">
            <p className="text-sm font-medium text-[#F6F7FA]">No matching posts found</p>
            <p className="mt-1 text-xs text-[#9CA3B2]">Try another keyword or #hashtag.</p>
          </div>
        ) : (
          <div className="space-y-3">
            {matchingPosts.map((post) => {
              const live = liveProfiles[post.authorUid];
              const isSusp = Boolean(live?.suspended);
              const authorUsername = (live?.username || post.authorUsername).replace(/^@+/, '');
              const authorName = isSusp ? `@${authorUsername}` : live?.displayName || post.authorName;
              const authorPhoto = live?.photoUrl ?? post.authorPhotoUrl;
              const verified = !isSusp && Boolean(live ? live.paidLive : post.authorPaidLive);
              const liked = post.likedBy.includes(currentUser.uid);

              return (
                <article
                  key={post.id}
                  className="overflow-hidden rounded-[12px] border border-[#222733] bg-[#12151C]"
                >
                  <button
                    type="button"
                    onClick={() => onOpenUserProfile(post.authorUid)}
                    className="flex w-full items-center gap-3 px-4 py-3 text-left"
                  >
                    <Avatar
                      src={authorPhoto}
                      name={authorName}
                      size={36}
                      paidLive={verified}
                      suspended={isSusp}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1">
                        <span
                          className={`truncate font-display text-sm font-semibold hover:underline ${
                            isSusp ? 'font-mono-num text-[#EF4444]' : 'text-[#F6F7FA]'
                          }`}
                        >
                          {authorName}
                        </span>
                        {verified && <VerifiedBadge size={14} />}
                      </div>
                      <p className="truncate text-xs text-[#9CA3B2]">
                        {isSusp ? (
                          <span className="text-[#EF4444]/85">Account Suspended</span>
                        ) : (
                          `@${authorUsername}`
                        )}{' '}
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
                        alt={post.caption || `Post by ${authorName}`}
                        referrerPolicy="no-referrer"
                        className="max-h-72 w-full object-cover"
                      />
                    </div>
                  )}
                  {post.mediaType === 'audio' && post.mediaUrl && (
                    <div className="px-4 pb-2.5">
                      <VoiceNotePlayer src={post.mediaUrl} durationSec={post.audioDurationSec} compact />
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
                      className={`flex min-h-[38px] items-center gap-1.5 rounded-full px-3 text-xs font-semibold ${
                        liked ? 'text-[#F42A5E]' : 'text-[#9CA3B2] hover:text-[#F6F7FA]'
                      }`}
                    >
                      <Heart className={`h-4 w-4 ${liked ? 'fill-[#F42A5E]' : ''}`} />
                      <span className="font-mono-num">{formatCompactCount(post.likesCount)}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenComments(post)}
                      className="flex min-h-[38px] items-center gap-1.5 rounded-full px-3 text-xs font-semibold text-[#9CA3B2] hover:text-[#F6F7FA]"
                    >
                      <MessageCircle className="h-4 w-4" />
                      <span className="font-mono-num">{formatCompactCount(post.commentsCount)}</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
