import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpDown,
  Loader2,
  Lock,
  MessageCircle,
  Pin,
  Send,
  SlidersHorizontal,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import { Avatar } from './Avatar';
import { LinkifiedText } from './LinkifiedText';
import { VerifiedBadge } from './VerifiedBadge';
import { formatRelativeTime } from '../lib/constants';
import {
  addPostComment,
  deletePostComment,
  observePostComments,
  updatePostCommentSettings,
} from '../lib/db';
import type { BlockState } from '../lib/messaging';
import { getSurfaceRestriction } from '../lib/moderation';
import type {
  FeedPost,
  ModerationState,
  ModerationSurface,
  PostComment,
  PublicProfile,
  UserDoc,
} from '../lib/types';

type CommentSort = 'newest' | 'oldest';

const ENTER_TO_SEND_KEY = 'tapcast_comment_enter_to_send';
const QUICK_COMMENT_EMOJIS = ['❤️', '🔥', '👏', '😂', '😮', '💯'];

interface PostCommentsSheetProps {
  post: FeedPost;
  currentUser: UserDoc;
  liveProfiles: Record<string, PublicProfile>;
  blockState?: BlockState;
  moderationState?: ModerationState;
  onCheckContent?: (surface: ModerationSurface, text: string) => Promise<boolean>;
  onPostPatched?: (postId: string, patch: Partial<FeedPost>) => void;
  onOpenUserProfile: (uid: string) => void;
  onToast: (text: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
  onClose: () => void;
}

export function PostCommentsSheet({
  post,
  currentUser,
  liveProfiles,
  blockState,
  moderationState,
  onCheckContent,
  onPostPatched,
  onOpenUserProfile,
  onToast,
  onClose,
}: PostCommentsSheetProps) {
  const isPostAuthor = post.authorUid === currentUser.uid;
  const commentRestriction = moderationState
    ? getSurfaceRestriction(moderationState, 'comment')
    : { blocked: false, permanent: false, untilMs: 0, reason: '' };

  const [comments, setComments] = useState<PostComment[]>([]);
  const [loading, setLoading] = useState(true);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);

  // Comment box settings
  const [showSettings, setShowSettings] = useState(false);
  const [sortOrder, setSortOrder] = useState<CommentSort>('newest');
  const [enterToSend, setEnterToSend] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem(ENTER_TO_SEND_KEY);
      return saved === null ? true : saved === '1';
    } catch {
      return true;
    }
  });
  const [commentsDisabled, setCommentsDisabled] = useState(Boolean(post.commentsDisabled));
  const [pinnedCommentId, setPinnedCommentId] = useState<string | null>(post.pinnedCommentId || null);
  const [savingSettings, setSavingSettings] = useState(false);

  const lastSendAtRef = useRef(0);
  const settingsRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setCommentsDisabled(Boolean(post.commentsDisabled));
    setPinnedCommentId(post.pinnedCommentId || null);
  }, [post.id, post.commentsDisabled, post.pinnedCommentId]);

  useEffect(() => {
    if (!showSettings) return;
    const handleOutside = (e: MouseEvent) => {
      if (settingsRef.current && !settingsRef.current.contains(e.target as Node)) {
        setShowSettings(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [showSettings]);

  useEffect(() => {
    setLoading(true);
    const unsub = observePostComments(post.id, (list) => {
      setComments(list);
      setLoading(false);
    });
    return unsub;
  }, [post.id]);

  const sortedComments = useMemo(() => {
    const copy = [...comments];
    copy.sort((a, b) =>
      sortOrder === 'newest' ? b.createdAtMs - a.createdAtMs : a.createdAtMs - b.createdAtMs
    );
    if (!pinnedCommentId) return copy;
    const pinnedIdx = copy.findIndex((c) => c.id === pinnedCommentId);
    if (pinnedIdx <= 0) return copy;
    const [pinned] = copy.splice(pinnedIdx, 1);
    return [pinned, ...copy];
  }, [comments, sortOrder, pinnedCommentId]);

  const handleToggleEnterToSend = () => {
    setEnterToSend((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(ENTER_TO_SEND_KEY, next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const handleToggleCommentsDisabled = async () => {
    if (!isPostAuthor || savingSettings) return;
    const next = !commentsDisabled;
    setSavingSettings(true);
    try {
      await updatePostCommentSettings(post.id, { commentsDisabled: next });
      setCommentsDisabled(next);
      onPostPatched?.(post.id, { commentsDisabled: next });
      onToast(next ? 'Comments turned off for this post.' : 'Comments turned back on.', 'info');
    } catch {
      onToast('Could not update comment settings.', 'error');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleTogglePinComment = async (commentId: string) => {
    if (!isPostAuthor || savingSettings) return;
    const nextPin = pinnedCommentId === commentId ? null : commentId;
    setSavingSettings(true);
    try {
      await updatePostCommentSettings(post.id, { pinnedCommentId: nextPin });
      setPinnedCommentId(nextPin);
      onPostPatched?.(post.id, { pinnedCommentId: nextPin });
      onToast(nextPin ? 'Comment pinned to top.' : 'Comment unpinned.', 'info');
    } catch {
      onToast('Could not update pinned comment.', 'error');
    } finally {
      setSavingSettings(false);
    }
  };

  const submitComment = async () => {
    const clean = text.trim();
    if (!clean || sending) return;
    if (commentsDisabled && !isPostAuthor) {
      onToast('Comments are turned off for this post.', 'warning');
      return;
    }
    const now = Date.now();
    if (now - lastSendAtRef.current < 1200) return;

    if (commentRestriction.blocked) {
      onToast(commentRestriction.reason, 'error');
      return;
    }
    if (onCheckContent) {
      const allowed = await onCheckContent('comment', clean);
      if (!allowed) return;
    }

    setSending(true);
    try {
      await addPostComment(post.id, currentUser, clean);
      lastSendAtRef.current = Date.now();
      setText('');
    } catch {
      onToast('Could not post comment. Check your connection or account access.', 'error');
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void submitComment();
  };

  const isLockedForViewer = commentsDisabled && !isPostAuthor;

  return (
    <div
      className="fixed inset-0 z-[105] flex items-end justify-center bg-[#08090C]/80 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="animate-sheet-up flex max-h-[86vh] min-h-[56vh] w-full max-w-lg flex-col overflow-hidden rounded-t-[20px] border border-[#222733] bg-[#12151C] sm:rounded-[16px]"
      >
        {/* Header with Settings Popover */}
        <div className="relative flex items-center justify-between border-b border-[#222733] px-4 py-3.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              aria-label="Back"
              className="flex h-8 w-8 items-center justify-center rounded-full text-[#9CA3B2] hover:bg-[#181C25] hover:text-[#F6F7FA]"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <MessageCircle className="h-4 w-4 text-[#F42A5E]" />
            <h2 className="font-display text-sm font-semibold text-[#F6F7FA]">
              Comments <span className="font-mono-num text-[#9CA3B2]">({comments.length})</span>
            </h2>
            {commentsDisabled && (
              <span className="inline-flex items-center gap-1 rounded-full border border-[#F59E0B]/40 bg-[#F59E0B]/15 px-2 py-0.5 text-[10px] font-semibold text-[#F59E0B]">
                <Lock className="h-2.5 w-2.5" />
                <span>Off</span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-1">
            <div className="relative" ref={settingsRef}>
              <button
                type="button"
                onClick={() => setShowSettings((v) => !v)}
                aria-label="Comment settings"
                className={`flex h-9 w-9 items-center justify-center rounded-full transition-colors ${
                  showSettings
                    ? 'bg-[#181C25] text-[#F42A5E]'
                    : 'text-[#9CA3B2] hover:bg-[#181C25] hover:text-[#F6F7FA]'
                }`}
              >
                <SlidersHorizontal className="h-4 w-4" />
              </button>

              {showSettings && (
                <div className="animate-sheet-up absolute top-11 right-0 z-50 w-64 overflow-hidden rounded-[14px] border border-[#303746] bg-[#0D0F14] p-3 shadow-2xl">
                  <p className="mb-2.5 px-1 text-[11px] font-semibold tracking-wider text-[#9CA3B2] uppercase">
                    Comment Settings
                  </p>

                  {/* Sort order */}
                  <div className="mb-2.5 space-y-1.5">
                    <div className="flex items-center gap-1.5 px-1 text-xs font-medium text-[#F6F7FA]">
                      <ArrowUpDown className="h-3.5 w-3.5 text-[#9CA3B2]" />
                      <span>Sort by</span>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(['newest', 'oldest'] as const).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => setSortOrder(mode)}
                          className={`min-h-[34px] rounded-[10px] text-xs font-semibold capitalize transition-colors ${
                            sortOrder === mode
                              ? 'bg-[#F42A5E] text-white'
                              : 'border border-[#222733] bg-[#12151C] text-[#9CA3B2] hover:text-[#F6F7FA]'
                          }`}
                        >
                          {mode}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Enter to send */}
                  <button
                    type="button"
                    onClick={handleToggleEnterToSend}
                    className="flex w-full items-center justify-between rounded-[10px] border border-[#222733] bg-[#12151C] px-3 py-2.5 text-left text-xs text-[#F6F7FA] hover:bg-[#181C25]"
                  >
                    <span>Enter key sends comment</span>
                    <span
                      className={`flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                        enterToSend ? 'justify-end bg-[#F42A5E]' : 'justify-start bg-[#303746]'
                      }`}
                    >
                      <span className="h-4 w-4 rounded-full bg-white shadow" />
                    </span>
                  </button>

                  {/* Author-only Lock/Unlock */}
                  {isPostAuthor && (
                    <div className="mt-2.5 border-t border-[#222733] pt-2.5">
                      <button
                        type="button"
                        disabled={savingSettings}
                        onClick={() => void handleToggleCommentsDisabled()}
                        className="flex w-full items-center justify-between rounded-[10px] border border-[#222733] bg-[#12151C] px-3 py-2.5 text-left text-xs font-semibold hover:bg-[#181C25] disabled:opacity-60"
                      >
                        <span className="flex items-center gap-2 text-[#F6F7FA]">
                          {commentsDisabled ? (
                            <Unlock className="h-3.5 w-3.5 text-[#22C55E]" />
                          ) : (
                            <Lock className="h-3.5 w-3.5 text-[#F59E0B]" />
                          )}
                          <span>{commentsDisabled ? 'Allow comments' : 'Lock comments'}</span>
                        </span>
                        <span className={commentsDisabled ? 'text-[#22C55E]' : 'text-[#F59E0B]'}>
                          {commentsDisabled ? 'Off' : 'On'}
                        </span>
                      </button>
                      <p className="mt-1.5 px-1 text-[10px] text-[#636B7D]">
                        Use the pin icon on any comment to keep it at the top.
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close comments"
              className="flex h-9 w-9 items-center justify-center rounded-full text-[#9CA3B2] hover:bg-[#181C25] hover:text-[#F6F7FA]"
            >
              <X className="h-4.5 w-4.5" />
            </button>
          </div>
        </div>

        {/* Comments list */}
        <div className="flex-1 overflow-y-auto px-4 py-3">
          {loading ? (
            <div className="flex items-center justify-center py-14 text-[#9CA3B2]">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          ) : sortedComments.length === 0 ? (
            <div className="py-14 text-center">
              <p className="text-sm font-medium text-[#F6F7FA]">No comments yet</p>
              <p className="mt-1 text-xs text-[#9CA3B2]">
                {isLockedForViewer
                  ? 'Comments are currently turned off by the creator.'
                  : 'Start the conversation below.'}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {sortedComments.map((c) => {
                const live = liveProfiles[c.authorUid];
                const isBlockedMe = Boolean(blockState?.blockedMe.has(c.authorUid));
                const isSusp = !isBlockedMe && Boolean(live?.suspended);
                const handle = (live?.username || c.authorUsername).replace(/^@+/, '');
                const name = isBlockedMe
                  ? 'TapCast User'
                  : isSusp
                    ? `@${handle}`
                    : live?.displayName || c.authorName;
                const photo = isBlockedMe ? '' : live?.photoUrl ?? c.authorPhotoUrl;
                const verified = !isBlockedMe && !isSusp && Boolean(live ? live.paidLive : c.authorPaidLive);
                const canDelete = c.authorUid === currentUser.uid || isPostAuthor;
                const isPinned = pinnedCommentId === c.id;

                return (
                  <div key={c.id} className="group flex items-start gap-3">
                    <button
                      type="button"
                      onClick={() => onOpenUserProfile(c.authorUid)}
                      className="shrink-0"
                    >
                      <Avatar
                        src={photo}
                        name={name}
                        size={34}
                        paidLive={verified}
                        suspended={isSusp}
                        blocked={isBlockedMe}
                      />
                    </button>
                    <div
                      className={`min-w-0 flex-1 rounded-[12px] px-3.5 py-2.5 ${
                        isPinned
                          ? 'border border-[#F59E0B]/40 bg-[#1B1811]'
                          : 'bg-[#181C25]'
                      }`}
                    >
                      {isPinned && (
                        <div className="mb-1 flex items-center gap-1 text-[10px] font-semibold text-[#F59E0B]">
                          <Pin className="h-3 w-3" />
                          <span>Pinned by creator</span>
                        </div>
                      )}
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => onOpenUserProfile(c.authorUid)}
                          className="flex min-w-0 items-center gap-1 text-left"
                        >
                          <span
                            className={`truncate text-xs font-semibold hover:underline ${
                              isSusp
                                ? 'font-mono-num text-[#EF4444]'
                                : isBlockedMe
                                  ? 'text-[#9CA3B2]'
                                  : 'text-[#F6F7FA]'
                            }`}
                          >
                            {name}
                          </span>
                          {verified && <VerifiedBadge size={13} />}
                          {isBlockedMe ? null : isSusp ? (
                            <span className="truncate text-[10px] text-[#EF4444]/80">· Suspended</span>
                          ) : (
                            <span className="truncate text-[11px] text-[#636B7D]">@{handle}</span>
                          )}
                        </button>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <span className="text-[11px] text-[#636B7D]">
                            {c.createdAtMs ? formatRelativeTime(c.createdAtMs) : 'now'}
                          </span>
                          {isPostAuthor && (
                            <button
                              type="button"
                              disabled={savingSettings}
                              onClick={() => void handleTogglePinComment(c.id)}
                              aria-label={isPinned ? 'Unpin comment' : 'Pin comment'}
                              title={isPinned ? 'Unpin' : 'Pin'}
                              className={`transition-colors ${
                                isPinned
                                  ? 'text-[#F59E0B] hover:text-[#FBBF24]'
                                  : 'text-[#636B7D] hover:text-[#F59E0B]'
                              }`}
                            >
                              <Pin className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await deletePostComment(post.id, c.id);
                                  if (isPinned) {
                                    await updatePostCommentSettings(post.id, {
                                      pinnedCommentId: null,
                                    }).catch(() => {});
                                    setPinnedCommentId(null);
                                  }
                                } catch {
                                  onToast('Could not delete comment.', 'error');
                                }
                              }}
                              aria-label="Delete comment"
                              className="text-[#636B7D] transition-colors hover:text-[#EF4444]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                      <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-snug text-[#F6F7FA]">
                        <LinkifiedText text={c.text} tone="dark" compact />
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Bottom composer */}
        {commentRestriction.blocked ? (
          <div className="flex items-center gap-2.5 border-t border-[#EF4444]/40 bg-[#1B0D10] px-4 py-3 text-xs text-[#EF4444]">
            <Lock className="h-4 w-4 shrink-0" />
            <span>{commentRestriction.reason}</span>
          </div>
        ) : isLockedForViewer ? (
          <div className="flex items-center justify-center gap-2 border-t border-[#222733] bg-[#0D0F14] px-4 py-3.5 text-xs text-[#9CA3B2]">
            <Lock className="h-3.5 w-3.5 text-[#F59E0B]" />
            <span>Comments are turned off for this post.</span>
          </div>
        ) : (
          <div className="border-t border-[#222733] bg-[#0D0F14] px-4 pt-2 pb-3">
            {/* Quick emoji bar */}
            <div className="mb-2 flex items-center gap-1.5 overflow-x-auto">
              {QUICK_COMMENT_EMOJIS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => {
                    setText((prev) => `${prev}${emoji}`.slice(0, 300));
                    inputRef.current?.focus();
                  }}
                  className="flex h-7 min-w-[34px] items-center justify-center rounded-full border border-[#222733] bg-[#12151C] text-sm transition-transform hover:scale-105 hover:border-[#303746]"
                >
                  {emoji}
                </button>
              ))}
              {commentsDisabled && isPostAuthor && (
                <span className="ml-auto shrink-0 text-[10px] font-medium text-[#F59E0B]">
                  Only you can comment
                </span>
              )}
            </div>

            <form onSubmit={handleSubmit} className="flex items-center gap-2">
              <Avatar
                src={currentUser.photoUrl}
                name={currentUser.displayName}
                size={34}
                paidLive={currentUser.paidLive}
              />
              <input
                ref={inputRef}
                type="text"
                maxLength={300}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !enterToSend) {
                    e.preventDefault();
                  }
                }}
                placeholder="Add a comment…"
                className="min-h-[42px] flex-1 rounded-full border border-[#222733] bg-[#12151C] px-4 text-sm text-[#F6F7FA] placeholder-[#636B7D] outline-none focus:border-[#F42A5E]"
              />
              <button
                type="submit"
                disabled={!text.trim() || sending}
                aria-label="Send comment"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#F42A5E] text-white transition-colors hover:bg-[#e11f52] disabled:opacity-40"
              >
                {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
