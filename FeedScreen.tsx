import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  Copy,
  Hash,
  Heart,
  ImagePlus,
  Loader2,
  Lock,
  MessageCircle,
  Mic,
  Plus,
  Search,
  Share2,
  Trash2,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { Avatar } from './Avatar';
import { FeedSearchOverlay } from './FeedSearchOverlay';
import { LinkifiedText } from './LinkifiedText';
import { PostCommentsSheet } from './PostCommentsSheet';
import { VerifiedBadge } from './VerifiedBadge';
import { VoiceNotePlayer, VoiceNoteRecorder } from './VoiceNotePlayer';
import { formatCompactCount, formatRelativeTime } from '../lib/constants';
import {
  createFeedPost,
  deleteFeedPost,
  observeFeedPosts,
  toggleFollow,
  togglePostLike,
} from '../lib/db';
import { uploadAudioAsset, uploadImageAsset, validateImageFile } from '../lib/media';
import type { BlockState } from '../lib/messaging';
import { getSurfaceRestriction } from '../lib/moderation';
import { getSavedPostIds, subscribeSavedPosts, toggleSavedPostId } from '../lib/preferences';
import { canViewUserPosts } from '../lib/privacy';
import type {
  FeedPost,
  ModerationState,
  ModerationSurface,
  PublicProfile,
  UserDoc,
} from '../lib/types';

type ComposerMode = 'photo' | 'voice';
type FeedFilter = 'all' | 'following' | 'photos' | 'voice' | 'saved';
type FeedSort = 'latest' | 'popular';

interface FeedScreenProps {
  user: UserDoc;
  liveProfiles: Record<string, PublicProfile>;
  followingIds: Set<string>;
  followerIds: Set<string>;
  blockState?: BlockState;
  moderationState?: ModerationState;
  onCheckContent?: (surface: ModerationSurface, text: string) => Promise<boolean>;
  onOpenUserProfile: (uid: string) => void;
  onJumpToLive?: (hostUid: string) => void;
  onBack?: () => void;
  onToast: (text: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

export function FeedScreen({
  user,
  liveProfiles,
  followingIds,
  followerIds,
  blockState,
  moderationState,
  onCheckContent,
  onOpenUserProfile,
  onJumpToLive,
  onBack,
  onToast,
}: FeedScreenProps) {
  const postRestriction = moderationState
    ? getSurfaceRestriction(moderationState, 'post')
    : { blocked: false, permanent: false, untilMs: 0, reason: '' };
  const [posts, setPosts] = useState<FeedPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [showComposer, setShowComposer] = useState(false);
  const [composerMode, setComposerMode] = useState<ComposerMode>('photo');

  const [showSearch, setShowSearch] = useState(false);
  const [searchSeed, setSearchSeed] = useState<{ query: string; tab: 'users' | 'posts' }>({
    query: '',
    tab: 'users',
  });
  const [commentPost, setCommentPost] = useState<FeedPost | null>(null);
  const [followBusyUid, setFollowBusyUid] = useState<string | null>(null);
  const [feedFilter, setFeedFilter] = useState<FeedFilter>('all');
  const [feedSort, setFeedSort] = useState<FeedSort>('latest');
  const [savedIds, setSavedIds] = useState<string[]>(() => getSavedPostIds(user.uid));
  const [burstPostId, setBurstPostId] = useState<string | null>(null);

  const [caption, setCaption] = useState('');
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string>('');
  const [voiceBlob, setVoiceBlob] = useState<Blob | null>(null);
  const [voiceDurationSec, setVoiceDurationSec] = useState(0);
  const [allowComments, setAllowComments] = useState(user.allowCommentsByDefault !== false);
  const [submitting, setSubmitting] = useState(false);
  const lastPostAtRef = useRef<number>(0);
  const lastImgTapRef = useRef<{ postId: string; at: number }>({ postId: '', at: 0 });
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const unsub = observeFeedPosts((list) => {
      setPosts(list);
      setLoading(false);
    });
    return unsub;
  }, []);

  useEffect(() => {
    setAllowComments(user.allowCommentsByDefault !== false);
  }, [user.allowCommentsByDefault]);

  useEffect(() => {
    setSavedIds(getSavedPostIds(user.uid));
    return subscribeSavedPosts(user.uid, setSavedIds);
  }, [user.uid]);

  useEffect(() => {
    return () => {
      if (imagePreview) URL.revokeObjectURL(imagePreview);
    };
  }, [imagePreview]);

  const savedIdSet = useMemo(() => new Set(savedIds), [savedIds]);

  // Filter out blocked users' posts and non-friend private accounts' posts
  const visiblePosts = useMemo(
    () =>
      posts.filter((post) =>
        canViewUserPosts({
          myUid: user.uid,
          targetUid: post.authorUid,
          profile: liveProfiles[post.authorUid],
          followingIds,
          followerIds,
          blockState,
        })
      ),
    [posts, user.uid, liveProfiles, followingIds, followerIds, blockState]
  );

  const displayedPosts = useMemo(() => {
    const filtered = visiblePosts.filter((post) => {
      if (feedFilter === 'following') {
        return post.authorUid === user.uid || followingIds.has(post.authorUid);
      }
      if (feedFilter === 'photos') return post.mediaType === 'image' && Boolean(post.mediaUrl);
      if (feedFilter === 'voice') return post.mediaType === 'audio' && Boolean(post.mediaUrl);
      if (feedFilter === 'saved') return savedIdSet.has(post.id);
      return true;
    });
    if (feedSort === 'popular') {
      return [...filtered].sort(
        (a, b) => b.likesCount - a.likesCount || b.createdAtMs - a.createdAtMs
      );
    }
    return filtered;
  }, [visiblePosts, feedFilter, feedSort, user.uid, followingIds, savedIdSet]);

  const trendingHashtags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const post of visiblePosts) {
      if (!post.caption) continue;
      const tags = post.caption.match(/#[a-zA-Z0-9_]+/g);
      if (!tags) continue;
      const unique = new Set(tags.map((t) => t.toLowerCase()));
      unique.forEach((tag) => counts.set(tag, (counts.get(tag) || 0) + 1));
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 6);
  }, [visiblePosts]);

  const handlePhotoDoubleTap = (post: FeedPost, liked: boolean) => {
    const now = Date.now();
    if (lastImgTapRef.current.postId === post.id && now - lastImgTapRef.current.at < 290) {
      lastImgTapRef.current = { postId: '', at: 0 };
      setBurstPostId(post.id);
      window.setTimeout(() => {
        setBurstPostId((cur) => (cur === post.id ? null : cur));
      }, 650);
      if (!liked) {
        void togglePostLike(post.id, user.uid, false).catch(() =>
          onToast('Could not update like.', 'error')
        );
      }
    } else {
      lastImgTapRef.current = { postId: post.id, at: now };
    }
  };

  const handleCopyCaption = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onToast('Caption copied!', 'success');
    } catch {
      onToast('Could not copy caption.', 'error');
    }
  };

  const openComposerMode = (mode: ComposerMode) => {
    if (postRestriction.blocked) {
      onToast(postRestriction.reason, 'error');
      return;
    }
    setComposerMode(mode);
    setShowComposer(true);
  };

  const handleToggleSavePost = (postId: string) => {
    const res = toggleSavedPostId(user.uid, postId);
    setSavedIds(res.ids);
    onToast(res.saved ? 'Post saved to your Profile.' : 'Removed from saved posts.', 'info');
  };

  const handleSharePost = async (post: FeedPost, authorLabel: string) => {
    const snippet = post.caption ? ` — "${post.caption.slice(0, 80)}"` : '';
    const shareText = `${authorLabel} on TapCast${snippet}`;
    const url = window.location.origin;
    if (navigator.share) {
      try {
        await navigator.share({ title: 'TapCast Post', text: shareText, url });
        return;
      } catch {
        // user cancelled
      }
    }
    try {
      await navigator.clipboard.writeText(`${shareText} · ${url}`);
      onToast('Post link copied!', 'success');
    } catch {
      onToast('Link ready to share', 'info');
    }
  };

  const handleSelectPhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const err = validateImageFile(file);
    if (err) {
      onToast(err, 'error');
      return;
    }
    if (imagePreview) URL.revokeObjectURL(imagePreview);
    setImageFile(file);
    setImagePreview(URL.createObjectURL(file));
  };

  const resetComposer = () => {
    if (imagePreview) URL.revokeObjectURL(imagePreview);
    setCaption('');
    setImageFile(null);
    setImagePreview('');
    setVoiceBlob(null);
    setVoiceDurationSec(0);
    setComposerMode('photo');
    setAllowComments(user.allowCommentsByDefault !== false);
    setShowComposer(false);
  };

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const now = Date.now();
    if (now - lastPostAtRef.current < 5000) {
      const wait = Math.ceil((5000 - (now - lastPostAtRef.current)) / 1000);
      onToast(`Please wait ${wait}s before publishing another post.`, 'warning');
      return;
    }
    if (postRestriction.blocked) {
      onToast(postRestriction.reason, 'error');
      return;
    }

    if (composerMode === 'voice') {
      if (!voiceBlob) {
        onToast('Record a voice note before publishing.', 'warning');
        return;
      }
    } else if (!caption.trim() && !imageFile) {
      onToast('Write a caption or attach a photo.', 'warning');
      return;
    }

    if (onCheckContent && caption.trim()) {
      const allowed = await onCheckContent('post', caption);
      if (!allowed) return;
    }

    setSubmitting(true);
    try {
      if (composerMode === 'voice' && voiceBlob) {
        const audioUrl = await uploadAudioAsset(voiceBlob, 'tapcast/posts');
        await createFeedPost(user, caption, undefined, {
          audioUrl,
          audioDurationSec: voiceDurationSec,
          commentsDisabled: !allowComments,
        });
      } else {
        let mediaUrl = '';
        if (imageFile) {
          mediaUrl = await uploadImageAsset(imageFile, 'tapcast/posts');
        }
        await createFeedPost(user, caption, mediaUrl || undefined, {
          commentsDisabled: !allowComments,
        });
      }
      lastPostAtRef.current = Date.now();
      resetComposer();
      onToast(
        composerMode === 'voice' ? 'Voice note published!' : 'Post published!',
        'success'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not publish post.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleHashtagClick = (tag: string) => {
    setSearchSeed({ query: tag, tab: 'posts' });
    setShowSearch(true);
  };

  const handleFollowToggle = async (targetUid: string, displayName: string, username: string) => {
    if (targetUid === user.uid || followBusyUid) return;
    if (blockState?.blockedMe.has(targetUid)) {
      onToast('You cannot follow this user.', 'warning');
      return;
    }
    setFollowBusyUid(targetUid);
    try {
      const next = await toggleFollow(user.uid, targetUid, followingIds.has(targetUid));
      onToast(next ? `Following ${displayName}` : `Unfollowed @${username}`, 'info');
    } catch {
      onToast('Could not update follow status.', 'error');
    } finally {
      setFollowBusyUid(null);
    }
  };

  const handlePostPatched = (postId: string, patch: Partial<FeedPost>) => {
    setPosts((prev) => prev.map((p) => (p.id === postId ? { ...p, ...patch } : p)));
    setCommentPost((prev) => (prev && prev.id === postId ? { ...prev, ...patch } : prev));
  };

  return (
    <div className="min-h-full bg-[#0D0F14] pb-24 md:pb-12">
      {/* Header */}
      <header className="sticky top-0 z-20 flex items-center justify-between border-b border-[#222733] bg-[#0D0F14]/92 px-4 py-3.5 backdrop-blur-md md:px-6">
        <div className="mx-auto flex w-full max-w-2xl items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                aria-label="Go back"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#222733] bg-[#12151C] text-[#F6F7FA] transition-colors hover:bg-[#181C25]"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
            )}
            <div className="min-w-0">
              <h1 className="font-display text-xl font-bold tracking-tight text-[#F6F7FA]">Feed</h1>
              <p className="truncate text-xs text-[#9CA3B2]">Photos, voice notes &amp; updates</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setSearchSeed({ query: '', tab: 'users' });
                setShowSearch(true);
              }}
              aria-label="Search users and posts"
              className="flex h-[42px] w-[42px] items-center justify-center rounded-full border border-[#222733] bg-[#12151C] text-[#F6F7FA] transition-colors hover:bg-[#181C25]"
            >
              <Search className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                if (postRestriction.blocked) {
                  onToast(postRestriction.reason, 'error');
                  return;
                }
                setShowComposer(true);
              }}
              className={`flex min-h-[42px] items-center gap-2 rounded-full px-4 text-xs font-semibold transition-colors ${
                postRestriction.blocked
                  ? 'border border-[#EF4444]/40 bg-[#EF4444]/15 text-[#EF4444]'
                  : 'bg-[#F42A5E] text-white hover:bg-[#e11f52]'
              }`}
            >
              {postRestriction.blocked ? <Lock className="h-3.5 w-3.5" /> : <Plus className="h-4 w-4" />}
              <span>{postRestriction.blocked ? 'Suspended' : 'New Post'}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Posts list */}
      <div className="mx-auto w-full max-w-2xl px-4 py-5">
        {postRestriction.blocked && (
          <div className="mb-4 flex items-center gap-2.5 rounded-[12px] border border-[#EF4444]/45 bg-[#EF4444]/12 px-4 py-3 text-xs text-[#EF4444]">
            <Lock className="h-4 w-4 shrink-0" />
            <span>{postRestriction.reason}</span>
          </div>
        )}

        {/* Quick Compose Bar */}
        {!postRestriction.blocked && (
          <div className="mb-4 flex items-center gap-2.5 rounded-[14px] border border-[#222733] bg-[#12151C] px-3.5 py-2.5">
            <Avatar
              src={user.photoUrl}
              name={user.displayName}
              size={36}
              paidLive={user.paidLive}
            />
            <button
              type="button"
              onClick={() => openComposerMode('photo')}
              className="min-h-[38px] min-w-0 flex-1 rounded-full border border-[#222733] bg-[#0D0F14] px-4 text-left text-xs text-[#9CA3B2] transition-colors hover:border-[#303746] hover:text-[#F6F7FA]"
            >
              <span className="block truncate">Share a photo, voice note, or update…</span>
            </button>
            <button
              type="button"
              onClick={() => openComposerMode('photo')}
              aria-label="New photo post"
              title="Photo post"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#222733] bg-[#181C25] text-[#F6F7FA] transition-colors hover:border-[#F42A5E]/60 hover:text-[#F42A5E]"
            >
              <ImagePlus className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => openComposerMode('voice')}
              aria-label="Record voice note post"
              title="Voice note"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#222733] bg-[#181C25] text-[#F6F7FA] transition-colors hover:border-[#F42A5E]/60 hover:text-[#F42A5E]"
            >
              <Mic className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Filter & Sort Toolbar */}
        <div className="mb-4 flex items-center justify-between gap-2 border-b border-[#222733] pb-2.5">
          <div className="no-scrollbar flex min-w-0 items-center gap-1 overflow-x-auto">
            {([
              { id: 'all', label: 'All' },
              { id: 'following', label: 'Following' },
              { id: 'photos', label: 'Photos' },
              { id: 'voice', label: 'Voice' },
              { id: 'saved', label: `Saved${savedIds.length ? ` (${savedIds.length})` : ''}` },
            ] as const).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFeedFilter(tab.id)}
                className={`min-h-[34px] shrink-0 rounded-full px-3 text-xs font-semibold whitespace-nowrap transition-colors ${
                  feedFilter === tab.id
                    ? 'bg-[#F42A5E] text-white'
                    : 'text-[#9CA3B2] hover:bg-[#181C25] hover:text-[#F6F7FA]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setFeedSort((prev) => (prev === 'latest' ? 'popular' : 'latest'))}
            className="min-h-[34px] shrink-0 rounded-full border border-[#222733] bg-[#12151C] px-3 text-[11px] font-semibold whitespace-nowrap text-[#9CA3B2] transition-colors hover:text-[#F6F7FA]"
          >
            {feedSort === 'latest' ? 'Latest' : 'Popular'}
          </button>
        </div>

        {/* Trending Hashtags (derived live from real visible posts) */}
        {trendingHashtags.length > 0 && (
          <div className="no-scrollbar mb-4 flex items-center gap-1.5 overflow-x-auto pb-0.5">
            <span className="inline-flex shrink-0 items-center gap-1 pr-1 text-[10px] font-semibold tracking-wider text-[#636B7D] uppercase">
              <Hash className="h-3 w-3" />
              <span>Trending</span>
            </span>
            {trendingHashtags.map(([tag, count]) => (
              <button
                key={tag}
                type="button"
                onClick={() => handleHashtagClick(tag)}
                className="inline-flex min-h-[28px] shrink-0 items-center gap-1 rounded-full border border-[#222733] bg-[#12151C] px-2.5 text-[11px] font-medium text-[#F6F7FA] transition-colors hover:border-[#F42A5E]/60 hover:text-[#F42A5E]"
              >
                <span>{tag}</span>
                <span className="font-mono-num text-[10px] text-[#636B7D]">{count}</span>
              </button>
            ))}
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center py-20 text-[#9CA3B2]">
            <Loader2 className="h-6 w-6 animate-spin" />
          </div>
        ) : displayedPosts.length === 0 ? (
          <div className="rounded-[12px] border border-[#222733] bg-[#12151C] px-6 py-16 text-center">
            <h2 className="font-display text-base font-semibold text-[#F6F7FA]">
              {feedFilter === 'saved'
                ? 'No saved posts yet'
                : feedFilter === 'following'
                  ? 'No posts from people you follow'
                  : feedFilter === 'voice'
                    ? 'No voice notes yet'
                    : feedFilter === 'photos'
                      ? 'No photo posts yet'
                      : 'No posts yet'}
            </h2>
            <p className="mt-1.5 text-sm text-[#9CA3B2]">
              {feedFilter === 'saved'
                ? 'Tap the bookmark icon on any post to save it here and on your Profile.'
                : feedFilter === 'following'
                  ? 'Follow creators in the Feed or Live tab to see their updates here.'
                  : feedFilter === 'voice'
                    ? 'Record a quick voice note post to get the conversation started.'
                    : 'Share a photo, voice note, or quick update with the TapCast community.'}
            </p>
            {feedFilter === 'all' ? (
              <button
                type="button"
                onClick={() => openComposerMode('photo')}
                className="mt-5 inline-flex min-h-[44px] items-center gap-2 rounded-full bg-[#F42A5E] px-6 text-sm font-semibold text-white hover:bg-[#e11f52]"
              >
                <Plus className="h-4 w-4" />
                <span>Create First Post</span>
              </button>
            ) : feedFilter === 'voice' ? (
              <button
                type="button"
                onClick={() => openComposerMode('voice')}
                className="mt-5 inline-flex min-h-[44px] items-center gap-2 rounded-full bg-[#F42A5E] px-6 text-sm font-semibold text-white hover:bg-[#e11f52]"
              >
                <Mic className="h-4 w-4" />
                <span>Record Voice Note</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setFeedFilter('all')}
                className="mt-5 inline-flex min-h-[44px] items-center gap-2 rounded-full border border-[#303746] bg-[#181C25] px-6 text-sm font-semibold text-[#F6F7FA] hover:bg-[#1F2430]"
              >
                <span>Show All Posts</span>
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            {displayedPosts.map((post) => {
              const live = liveProfiles[post.authorUid];
              const authorSuspended = Boolean(live?.suspended);
              const authorUsername = (live?.username || post.authorUsername).replace(/^@+/, '');
              const authorName = authorSuspended
                ? `@${authorUsername}`
                : live?.displayName || post.authorName;
              const authorPhoto = live?.photoUrl ?? post.authorPhotoUrl;
              const authorVerified =
                !authorSuspended && Boolean(live ? live.paidLive : post.authorPaidLive);

              const liked = post.likedBy.includes(user.uid);
              const isMine = post.authorUid === user.uid;
              const isFollowing = followingIds.has(post.authorUid);

              return (
                <article
                  key={post.id}
                  className="overflow-hidden rounded-[12px] border border-[#222733] bg-[#12151C]"
                >
                  <div className="flex items-center justify-between gap-3 px-4 py-3.5">
                    <button
                      type="button"
                      onClick={() => onOpenUserProfile(post.authorUid)}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    >
                      <Avatar
                        src={authorPhoto}
                        name={authorName}
                        size={40}
                        paidLive={authorVerified}
                        suspended={authorSuspended}
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`truncate font-display text-sm font-semibold hover:underline ${
                              authorSuspended ? 'font-mono-num text-[#EF4444]' : 'text-[#F6F7FA]'
                            }`}
                          >
                            {authorName}
                          </span>
                          {authorVerified && <VerifiedBadge size={15} />}
                          {live?.isPrivate && !authorSuspended && (
                            <Lock className="h-3 w-3 shrink-0 text-[#9CA3B2]" />
                          )}
                        </div>
                        <p className="truncate text-xs text-[#9CA3B2]">
                          {authorSuspended ? (
                            <span className="text-[#EF4444]/85">Account Suspended</span>
                          ) : (
                            `@${authorUsername}`
                          )}{' '}
                          · {formatRelativeTime(post.createdAtMs)}
                        </p>
                      </div>
                    </button>

                    {isMine ? (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await deleteFeedPost(post.id);
                            onToast('Post deleted.', 'info');
                          } catch {
                            onToast('Could not delete post.', 'error');
                          }
                        }}
                        aria-label="Delete post"
                        className="flex h-10 w-10 items-center justify-center rounded-full text-[#9CA3B2] transition-colors hover:bg-[#EF4444]/10 hover:text-[#EF4444]"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    ) : authorSuspended ? null : (
                      <button
                        type="button"
                        disabled={followBusyUid === post.authorUid}
                        onClick={() =>
                          void handleFollowToggle(post.authorUid, authorName, authorUsername)
                        }
                        className={`flex min-h-[34px] shrink-0 items-center gap-1 rounded-full px-3.5 text-xs font-semibold transition-colors disabled:opacity-60 ${
                          isFollowing
                            ? 'border border-[#303746] bg-[#181C25] text-[#F6F7FA] hover:border-[#EF4444]/60 hover:text-[#EF4444]'
                            : 'border border-[#F42A5E]/40 bg-[#F42A5E]/15 text-[#F42A5E] hover:bg-[#F42A5E] hover:text-white'
                        }`}
                      >
                        {followBusyUid === post.authorUid ? (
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

                  {post.caption && (
                    <p className="whitespace-pre-wrap break-words px-4 pb-3.5 text-sm leading-relaxed text-[#F6F7FA]">
                      <LinkifiedText
                        text={post.caption}
                        tone="dark"
                        onHashtagClick={handleHashtagClick}
                      />
                    </p>
                  )}

                  {post.mediaType === 'image' && post.mediaUrl && (
                    <div
                      onClick={() => handlePhotoDoubleTap(post, liked)}
                      className="relative cursor-pointer select-none border-y border-[#222733] bg-[#08090C]"
                    >
                      <img
                        src={post.mediaUrl}
                        alt={post.caption || `Photo by ${authorName}`}
                        referrerPolicy="no-referrer"
                        draggable={false}
                        className="max-h-[540px] w-full object-cover"
                      />
                      {burstPostId === post.id && (
                        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                          <Heart className="h-20 w-20 animate-ping fill-[#F42A5E] text-[#F42A5E] opacity-90 [animation-duration:650ms]" />
                        </div>
                      )}
                    </div>
                  )}

                  {post.mediaType === 'audio' && post.mediaUrl && (
                    <div className="px-4 pb-3">
                      <VoiceNotePlayer src={post.mediaUrl} durationSec={post.audioDurationSec} />
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2 border-t border-[#222733]/70 px-3 py-1.5">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          void togglePostLike(post.id, user.uid, liked).catch(() =>
                            onToast('Could not update like.', 'error')
                          );
                        }}
                        className={`flex min-h-[40px] items-center gap-2 rounded-full px-3 text-xs font-semibold transition-colors ${
                          liked ? 'text-[#F42A5E]' : 'text-[#9CA3B2] hover:text-[#F6F7FA]'
                        }`}
                      >
                        <Heart className={`h-4 w-4 ${liked ? 'fill-[#F42A5E]' : ''}`} />
                        <span className="font-mono-num">{formatCompactCount(post.likesCount)}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setCommentPost(post)}
                        className="flex min-h-[40px] items-center gap-2 rounded-full px-3 text-xs font-semibold text-[#9CA3B2] transition-colors hover:text-[#F6F7FA]"
                      >
                        <MessageCircle className="h-4 w-4" />
                        <span className="font-mono-num">{formatCompactCount(post.commentsCount)}</span>
                        {post.commentsDisabled && <Lock className="h-3 w-3 text-[#F59E0B]" />}
                      </button>
                    </div>

                    <div className="flex items-center gap-1">
                      {post.caption && (
                        <button
                          type="button"
                          onClick={() => void handleCopyCaption(post.caption)}
                          aria-label="Copy caption"
                          title="Copy caption"
                          className="flex h-9 w-9 items-center justify-center rounded-full text-[#9CA3B2] transition-colors hover:bg-[#181C25] hover:text-[#F6F7FA]"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleSharePost(post, authorName)}
                        aria-label="Share post"
                        className="flex h-9 w-9 items-center justify-center rounded-full text-[#9CA3B2] transition-colors hover:bg-[#181C25] hover:text-[#F6F7FA]"
                      >
                        <Share2 className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleSavePost(post.id)}
                        aria-label={savedIdSet.has(post.id) ? 'Remove bookmark' : 'Save post'}
                        className={`flex h-9 w-9 items-center justify-center rounded-full transition-colors hover:bg-[#181C25] ${
                          savedIdSet.has(post.id)
                            ? 'text-[#F59E0B]'
                            : 'text-[#9CA3B2] hover:text-[#F6F7FA]'
                        }`}
                      >
                        <Bookmark
                          className={`h-4 w-4 ${savedIdSet.has(post.id) ? 'fill-[#F59E0B]' : ''}`}
                        />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Create Post Composer Overlay */}
      {showComposer && (
        <div className="fixed inset-0 z-[95] flex items-end justify-center bg-[#08090C]/80 backdrop-blur-sm sm:items-center sm:p-4">
          <form
            onSubmit={handlePublish}
            className="animate-sheet-up flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-t-[20px] border border-[#222733] bg-[#12151C] sm:rounded-[16px]"
          >
            <div className="flex items-center justify-between border-b border-[#222733] px-5 py-4">
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={resetComposer}
                  aria-label="Go back"
                  className="flex h-9 w-9 items-center justify-center rounded-full border border-[#222733] bg-[#181C25] text-[#F6F7FA] hover:bg-[#1F2430]"
                >
                  <ArrowLeft className="h-4 w-4" />
                </button>
                <h2 className="font-display text-base font-semibold text-[#F6F7FA]">
                  {composerMode === 'voice' ? 'Record Voice Note' : 'Create Post'}
                </h2>
              </div>
              <button
                type="button"
                onClick={resetComposer}
                aria-label="Close composer"
                className="flex h-9 w-9 items-center justify-center rounded-full text-[#9CA3B2] hover:bg-[#181C25] hover:text-[#F6F7FA]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Post Mode Switcher: Photo / Text | Voice Note */}
            <div className="grid grid-cols-2 gap-2 border-b border-[#222733] bg-[#0D0F14] px-5 py-3">
              <button
                type="button"
                onClick={() => setComposerMode('photo')}
                className={`flex min-h-[38px] items-center justify-center gap-2 rounded-full text-xs font-semibold transition-colors ${
                  composerMode === 'photo'
                    ? 'bg-[#F42A5E] text-white'
                    : 'border border-[#222733] bg-[#12151C] text-[#9CA3B2] hover:text-[#F6F7FA]'
                }`}
              >
                <ImagePlus className="h-4 w-4" />
                <span>Photo / Text</span>
              </button>
              <button
                type="button"
                onClick={() => setComposerMode('voice')}
                className={`flex min-h-[38px] items-center justify-center gap-2 rounded-full text-xs font-semibold transition-colors ${
                  composerMode === 'voice'
                    ? 'bg-[#F42A5E] text-white'
                    : 'border border-[#222733] bg-[#12151C] text-[#9CA3B2] hover:text-[#F6F7FA]'
                }`}
              >
                <Mic className="h-4 w-4" />
                <span>Voice Note</span>
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              {composerMode === 'voice' ? (
                <VoiceNoteRecorder
                  blob={voiceBlob}
                  durationSec={voiceDurationSec}
                  onChange={(nextBlob, nextSec) => {
                    setVoiceBlob(nextBlob);
                    setVoiceDurationSec(nextSec);
                  }}
                  onError={(msg) => onToast(msg, 'error')}
                />
              ) : null}

              <div className="flex items-start gap-3">
                <Avatar src={user.photoUrl} name={user.displayName} size={40} paidLive={user.paidLive} />
                <textarea
                  rows={composerMode === 'voice' ? 3 : 4}
                  maxLength={1000}
                  value={caption}
                  onChange={(e) => setCaption(e.target.value)}
                  placeholder={
                    composerMode === 'voice'
                      ? 'Add a caption (optional)…'
                      : "Share what's happening… Use #hashtags so others can find it"
                  }
                  className="w-full resize-none rounded-[8px] border border-[#222733] bg-[#0D0F14] p-3 text-sm text-[#F6F7FA] placeholder-[#636B7D] outline-none focus:border-[#F42A5E]"
                />
              </div>

              <div className="flex items-center justify-between text-xs text-[#636B7D]">
                <span>
                  {composerMode === 'voice'
                    ? 'Voice note only · Max 60 seconds'
                    : 'Photos only · Max 10 MB'}
                </span>
                <span className="font-mono-num">{caption.length}/1000</span>
              </div>

              {composerMode === 'photo' && (
                <>
                  {imagePreview ? (
                    <div className="relative overflow-hidden rounded-[10px] border border-[#222733] bg-[#08090C]">
                      <img
                        src={imagePreview}
                        alt="Selected preview"
                        className="max-h-72 w-full object-cover"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          URL.revokeObjectURL(imagePreview);
                          setImagePreview('');
                          setImageFile(null);
                        }}
                        aria-label="Remove photo"
                        className="absolute top-2 right-2 flex h-9 w-9 items-center justify-center rounded-full bg-[#08090C]/85 text-[#F6F7FA] hover:bg-[#EF4444]"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="flex min-h-[56px] w-full items-center justify-center gap-2 rounded-[10px] border border-dashed border-[#303746] bg-[#0D0F14] text-sm font-medium text-[#9CA3B2] transition-colors hover:border-[#F42A5E]/60 hover:text-[#F6F7FA]"
                    >
                      <ImagePlus className="h-5 w-5" />
                      <span>Attach a photo</span>
                    </button>
                  )}

                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    className="hidden"
                    onChange={handleSelectPhoto}
                  />
                </>
              )}

              {/* Quick post comment toggle */}
              <button
                type="button"
                onClick={() => setAllowComments((v) => !v)}
                className="flex w-full items-center justify-between rounded-[10px] border border-[#222733] bg-[#0D0F14] px-3.5 py-2.5 text-left text-xs text-[#F6F7FA] hover:bg-[#181C25]"
              >
                <span className="flex items-center gap-2">
                  <MessageCircle className="h-4 w-4 text-[#9CA3B2]" />
                  <span>Allow comments on this post</span>
                </span>
                <span
                  className={`flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                    allowComments ? 'justify-end bg-[#F42A5E]' : 'justify-start bg-[#303746]'
                  }`}
                >
                  <span className="h-4 w-4 rounded-full bg-white shadow" />
                </span>
              </button>
            </div>

            <div className="flex items-center justify-end gap-2.5 border-t border-[#222733] bg-[#0D0F14] px-5 py-3.5">
              <button
                type="button"
                onClick={resetComposer}
                className="min-h-[44px] rounded-full border border-[#303746] px-5 text-sm font-medium text-[#F6F7FA] hover:bg-[#181C25]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting || (composerMode === 'voice' && !voiceBlob)}
                className="flex min-h-[44px] items-center gap-2 rounded-full bg-[#F42A5E] px-6 text-sm font-semibold text-white hover:bg-[#e11f52] disabled:opacity-60"
              >
                {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>Publish</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {showSearch && (
        <FeedSearchOverlay
          currentUser={user}
          posts={posts}
          liveProfiles={liveProfiles}
          followingIds={followingIds}
          followerIds={followerIds}
          blockState={blockState}
          initialQuery={searchSeed.query}
          initialTab={searchSeed.tab}
          onOpenUserProfile={onOpenUserProfile}
          onOpenComments={(p) => {
            setShowSearch(false);
            setCommentPost(p);
          }}
          onJumpToLive={onJumpToLive}
          onToast={onToast}
          onClose={() => setShowSearch(false)}
        />
      )}

      {commentPost && (
        <PostCommentsSheet
          post={commentPost}
          currentUser={user}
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
