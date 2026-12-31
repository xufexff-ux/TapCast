import { useState } from 'react';
import {
  Bell,
  CheckCheck,
  Heart,
  Loader2,
  MessageCircle,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { Avatar } from './Avatar';
import { VerifiedBadge } from './VerifiedBadge';
import { formatRelativeTime } from '../lib/constants';
import { markAllNotificationsRead, markNotificationRead, toggleFollow } from '../lib/db';
import type { BlockState } from '../lib/messaging';
import type { AppNotification, PublicProfile } from '../lib/types';

type NotifFilter = 'all' | 'follow' | 'like' | 'comment';

interface NotificationsSheetProps {
  myUid: string;
  notifications: AppNotification[];
  liveProfiles: Record<string, PublicProfile>;
  followingIds: Set<string>;
  blockState?: BlockState;
  onOpenUserProfile: (uid: string) => void;
  onOpenPostById: (postId: string) => void;
  onToast: (text: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
  onClose: () => void;
}

export function NotificationsSheet({
  myUid,
  notifications,
  liveProfiles,
  followingIds,
  blockState,
  onOpenUserProfile,
  onOpenPostById,
  onToast,
  onClose,
}: NotificationsSheetProps) {
  const [filter, setFilter] = useState<NotifFilter>('all');
  const [busyFollowUid, setBusyFollowUid] = useState<string | null>(null);

  const unreadCount = notifications.filter((n) => !n.read).length;
  const filtered =
    filter === 'all' ? notifications : notifications.filter((n) => n.type === filter);

  const handleMarkAll = async () => {
    if (unreadCount === 0) return;
    await markAllNotificationsRead(myUid, notifications);
    onToast('All notifications marked read.', 'info');
  };

  const handleFollowToggle = async (actorUid: string, displayLabel: string) => {
    if (!actorUid || actorUid === myUid || busyFollowUid) return;
    setBusyFollowUid(actorUid);
    try {
      const isFollowing = followingIds.has(actorUid);
      const next = await toggleFollow(myUid, actorUid, isFollowing);
      onToast(next ? `Following ${displayLabel}` : `Unfollowed ${displayLabel}`, 'info');
    } catch {
      onToast('Could not update follow status.', 'error');
    } finally {
      setBusyFollowUid(null);
    }
  };

  const tabs: Array<{ id: NotifFilter; label: string }> = [
    { id: 'all', label: 'All' },
    { id: 'follow', label: 'Follows' },
    { id: 'like', label: 'Likes' },
    { id: 'comment', label: 'Comments' },
  ];

  return (
    <div
      className="fixed inset-0 z-[110] flex items-end justify-center bg-[#08090C]/80 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="animate-sheet-up flex max-h-[85vh] min-h-[52vh] w-full max-w-md flex-col overflow-hidden rounded-t-[20px] border border-[#222733] bg-[#12151C] sm:rounded-[16px]"
      >
        <div className="flex items-center justify-between border-b border-[#222733] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Bell className="h-5 w-5 text-[#F42A5E]" />
            <div>
              <h2 className="font-display text-base font-semibold text-[#F6F7FA]">
                Notifications
              </h2>
              <p className="text-[11px] text-[#9CA3B2]">
                {unreadCount > 0 ? `${unreadCount} unread` : 'You’re all caught up'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={() => void handleMarkAll()}
                className="flex min-h-[34px] items-center gap-1 rounded-full border border-[#303746] bg-[#181C25] px-3 text-[11px] font-semibold text-[#F6F7FA] hover:bg-[#1F2430]"
              >
                <CheckCheck className="h-3.5 w-3.5 text-[#22C55E]" />
                <span>Mark read</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close notifications"
              className="flex h-9 w-9 items-center justify-center rounded-full text-[#9CA3B2] hover:bg-[#181C25] hover:text-[#F6F7FA]"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5 border-b border-[#222733] px-4 py-2.5">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setFilter(t.id)}
              className={`min-h-[32px] rounded-full px-3.5 text-xs font-semibold transition-colors ${
                filter === t.id
                  ? 'bg-[#F42A5E] text-white'
                  : 'border border-[#222733] bg-[#0D0F14] text-[#9CA3B2] hover:text-[#F6F7FA]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-[#222733]">
          {filtered.length === 0 ? (
            <div className="px-6 py-16 text-center">
              <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full border border-[#222733] bg-[#181C25] text-[#636B7D]">
                <Bell className="h-5 w-5" />
              </div>
              <p className="font-display text-sm font-semibold text-[#F6F7FA]">
                No notifications yet
              </p>
              <p className="mt-1 text-xs text-[#9CA3B2]">
                When someone follows you, likes, or comments on your posts, you’ll see it here.
              </p>
            </div>
          ) : (
            filtered.map((n) => {
              const live = liveProfiles[n.actorUid];
              const isBlockedMe = Boolean(blockState?.blockedMe.has(n.actorUid));
              const isSuspended = !isBlockedMe && Boolean(live?.suspended);
              const handle = (live?.username || n.actorUsername || 'user').replace(/^@+/, '');
              const displayLabel = isBlockedMe
                ? 'TapCast User'
                : isSuspended
                  ? `@${handle}`
                  : live?.displayName || n.actorName;
              const verified = !isBlockedMe && !isSuspended && Boolean(live ? live.paidLive : n.actorPaidLive);
              const photo = isBlockedMe ? '' : live?.photoUrl ?? n.actorPhotoUrl;
              const isFollowing = followingIds.has(n.actorUid);

              const badgeIcon =
                n.type === 'follow' ? (
                  <UserPlus className="h-2.5 w-2.5 text-white" />
                ) : n.type === 'like' ? (
                  <Heart className="h-2.5 w-2.5 fill-white text-white" />
                ) : (
                  <MessageCircle className="h-2.5 w-2.5 text-white" />
                );
              const badgeColor =
                n.type === 'follow'
                  ? 'bg-[#1D9BF0]'
                  : n.type === 'like'
                    ? 'bg-[#F42A5E]'
                    : 'bg-[#F59E0B]';

              return (
                <div
                  key={n.id}
                  onClick={() => {
                    if (!n.read) void markNotificationRead(myUid, n.id);
                    if (n.type === 'follow') {
                      onClose();
                      onOpenUserProfile(n.actorUid);
                    } else if (n.postId) {
                      onClose();
                      onOpenPostById(n.postId);
                    }
                  }}
                  className={`flex cursor-pointer items-center gap-3 px-4 py-3.5 transition-colors hover:bg-[#181C25] ${
                    !n.read ? 'bg-[#F42A5E]/[0.06]' : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!n.read) void markNotificationRead(myUid, n.id);
                      onClose();
                      onOpenUserProfile(n.actorUid);
                    }}
                    className="relative shrink-0"
                  >
                    <Avatar
                      src={photo}
                      name={displayLabel}
                      size={42}
                      paidLive={verified}
                      suspended={isSuspended}
                      blocked={isBlockedMe}
                    />
                    {!isSuspended && !isBlockedMe && (
                      <span
                        className={`absolute -right-0.5 -bottom-0.5 flex h-4 w-4 items-center justify-center rounded-full border-2 border-[#12151C] ${badgeColor}`}
                      >
                        {badgeIcon}
                      </span>
                    )}
                  </button>

                  <div className="min-w-0 flex-1">
                    <p className="text-xs leading-snug text-[#9CA3B2]">
                      <span
                        className={`inline-flex items-center gap-1 font-semibold hover:underline ${
                          isSuspended ? 'font-mono-num text-[#EF4444]' : 'text-[#F6F7FA]'
                        }`}
                      >
                        <span>{displayLabel}</span>
                        {verified && <VerifiedBadge size={12} />}
                      </span>{' '}
                      {n.type === 'follow'
                        ? 'started following you.'
                        : n.type === 'like'
                          ? 'liked your post.'
                          : 'commented on your post.'}
                    </p>
                    {n.type === 'comment' && n.commentText && (
                      <p className="mt-1 line-clamp-2 rounded-[8px] bg-[#0D0F14] px-2.5 py-1.5 text-[11px] text-[#F6F7FA]">
                        “{n.commentText}”
                      </p>
                    )}
                    <p className="mt-1 flex items-center gap-1.5 text-[10px] text-[#636B7D]">
                      <span>{formatRelativeTime(n.createdAtMs)}</span>
                      {!n.read && <span className="h-1.5 w-1.5 rounded-full bg-[#F42A5E]" />}
                    </p>
                  </div>

                  {n.type === 'follow' && !isSuspended && !isBlockedMe ? (
                    <button
                      type="button"
                      disabled={busyFollowUid === n.actorUid}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleFollowToggle(n.actorUid, displayLabel);
                      }}
                      className={`flex min-h-[34px] shrink-0 items-center gap-1 rounded-full px-3 text-[11px] font-semibold transition-colors disabled:opacity-60 ${
                        isFollowing
                          ? 'border border-[#303746] bg-[#181C25] text-[#F6F7FA] hover:border-[#EF4444]/60 hover:text-[#EF4444]'
                          : 'bg-[#F42A5E] text-white hover:bg-[#e11f52]'
                      }`}
                    >
                      {busyFollowUid === n.actorUid ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : isFollowing ? (
                        <UserCheck className="h-3 w-3" />
                      ) : (
                        <UserPlus className="h-3 w-3" />
                      )}
                      <span>{isFollowing ? 'Following' : 'Follow back'}</span>
                    </button>
                  ) : n.postImageUrl ? (
                    <img
                      src={n.postImageUrl}
                      alt=""
                      referrerPolicy="no-referrer"
                      className="h-11 w-11 shrink-0 rounded-[8px] border border-[#222733] object-cover"
                    />
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
