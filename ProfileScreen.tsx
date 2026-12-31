import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BadgeCheck,
  Ban,
  Bell,
  Bookmark,
  CalendarDays,
  Camera,
  ChevronRight,
  Clock3,
  Copy,
  ExternalLink,
  Eye,
  FileText,
  Film,
  Grid3X3,
  Heart,
  Image as ImageIcon,
  LayoutList,
  Link2,
  Loader2,
  Lock,
  LogOut,
  Mail,
  MapPin,
  MessageCircle,
  Mic,
  PencilLine,
  RotateCcw,
  Share2,
  Shield,
  Trash2,
  UserCog,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { Avatar } from './Avatar';
import { DeleteAccountModal } from './DeleteAccountModal';
import { FollowListScreen, type FollowListTab } from './FollowListScreen';
import { ImageCropModal, type CropMode } from './ImageCropModal';
import { LinkifiedText } from './LinkifiedText';
import { NotificationsSheet } from './NotificationsSheet';
import { PostCommentsSheet } from './PostCommentsSheet';
import { ProfileBannerMedia } from './ProfileBannerMedia';
import { UserAgreementModal } from './UserAgreementModal';
import { VerifiedBadge } from './VerifiedBadge';
import { VideoBannerModal } from './VideoBannerModal';
import { VoiceNotePlayer } from './VoiceNotePlayer';
import {
  FREE_DAILY_LIVE_SECONDS,
  STAGE_BACKDROP_WIDE,
  formatCompactCount,
  formatMmSs,
  formatNpr,
  formatRelativeTime,
  getNepalDateKey,
  isVerifiedAdminEmail,
} from '../lib/constants';
import {
  deleteFeedPost,
  fetchFeedPostById,
  observeLikedPosts,
  observeMyPosts,
  syncMyFollowCounts,
  togglePostLike,
  updateAccountSettings,
  updateProfileInfo,
} from '../lib/db';
import {
  MAX_BANNER_VIDEO_SECONDS,
  applyVideoBannerFocus,
  uploadImageAsset,
  uploadVideoAsset,
  validateImageFile,
  validateVideoFile,
  type BannerVideoFocus,
  type BannerVideoTrim,
} from '../lib/media';
import { unblockUserAccount, type BlockState } from '../lib/messaging';
import {
  getProfilePostLayout,
  getSavedPostIds,
  resetViewPreferences,
  setProfilePostLayout,
  subscribeSavedPosts,
  toggleSavedPostId,
  type ProfilePostLayout,
} from '../lib/preferences';
import { canViewUserPosts } from '../lib/privacy';
import type {
  AppNotification,
  DmPrivacy,
  FeedPost,
  ModerationState,
  ModerationSurface,
  PublicProfile,
  UserDoc,
  WalletDoc,
} from '../lib/types';

type ProfileTab = 'posts' | 'liked' | 'saved' | 'account';
const NOTIF_SOUNDS_KEY = 'tapcast_notification_sounds';

interface ProfileScreenProps {
  user: UserDoc;
  wallet?: WalletDoc;
  emailVerified: boolean;
  liveProfiles: Record<string, PublicProfile>;
  followingIds: Set<string>;
  followerIds: Set<string>;
  blockState?: BlockState;
  notifications: AppNotification[];
  moderationState?: ModerationState;
  onCheckContent?: (surface: ModerationSurface, text: string) => Promise<boolean>;
  onOpenUserProfile?: (uid: string) => void;
  onMessageUser?: (uid: string) => void;
  onUserPatch?: (patch: Partial<UserDoc>) => void;
  onUpgradeClick: () => void;
  onBack?: () => void;
  onSignOut: () => Promise<void>;
  onAccountDeleted?: () => void;
  onToast: (text: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

export function ProfileScreen({
  user,
  wallet,
  emailVerified,
  liveProfiles,
  followingIds,
  followerIds,
  blockState,
  notifications,
  moderationState,
  onCheckContent,
  onOpenUserProfile,
  onMessageUser,
  onUserPatch,
  onUpgradeClick,
  onBack,
  onSignOut,
  onAccountDeleted,
  onToast,
}: ProfileScreenProps) {
  const [activeTab, setActiveTab] = useState<ProfileTab>('posts');
  const [postLayout, setPostLayout] = useState<ProfilePostLayout>(() => getProfilePostLayout());
  const [postMediaFilter, setPostMediaFilter] = useState<'all' | 'image' | 'audio'>('all');
  const [followListTab, setFollowListTab] = useState<FollowListTab | null>(null);
  const [myPosts, setMyPosts] = useState<FeedPost[]>([]);
  const [likedPosts, setLikedPosts] = useState<FeedPost[]>([]);
  const [savedIds, setSavedIds] = useState<string[]>(() => getSavedPostIds(user.uid));
  const [savedPosts, setSavedPosts] = useState<FeedPost[]>([]);
  const [loadingPosts, setLoadingPosts] = useState(true);
  const [loadingLiked, setLoadingLiked] = useState(true);
  const [loadingSaved, setLoadingSaved] = useState(false);

  const [showEditSheet, setShowEditSheet] = useState(false);
  const [displayName, setDisplayName] = useState(user.displayName);
  const [username, setUsername] = useState(user.username);
  const [bio, setBio] = useState(user.bio);
  const [location, setLocation] = useState(user.location || '');
  const [websiteUrl, setWebsiteUrl] = useState(user.websiteUrl || '');
  const [saving, setSaving] = useState(false);

  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [uploadingBanner, setUploadingBanner] = useState(false);
  const [pendingCrop, setPendingCrop] = useState<{ file: File; mode: CropMode } | null>(null);
  const [pendingVideoFile, setPendingVideoFile] = useState<File | null>(null);
  const [showBgPicker, setShowBgPicker] = useState(false);
  const [commentPost, setCommentPost] = useState<FeedPost | null>(null);
  const [showTerms, setShowTerms] = useState(false);
  const [showDeleteAccount, setShowDeleteAccount] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [showBlockedUsers, setShowBlockedUsers] = useState(false);
  const [savingSetting, setSavingSetting] = useState<string | null>(null);
  const [unblockingUid, setUnblockingUid] = useState<string | null>(null);
  const [notifSounds, setNotifSounds] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem(NOTIF_SOUNDS_KEY);
      return saved === null ? true : saved === '1';
    } catch {
      return true;
    }
  });
  const fileRef = useRef<HTMLInputElement | null>(null);
  const bannerFileRef = useRef<HTMLInputElement | null>(null);
  const bannerVideoRef = useRef<HTMLInputElement | null>(null);

  const unreadNotifCount = notifications.filter((n) => !n.read).length;
  const isAdmin = isVerifiedAdminEmail(user.email, emailVerified);
  const todayKey = getNepalDateKey();
  const usedSecondsToday = user.freeLiveDate === todayKey ? user.freeLiveSecondsUsed : 0;
  const remainingSec = Math.max(0, FREE_DAILY_LIVE_SECONDS - usedSecondsToday);
  const usedRatio = user.paidLive
    ? 0
    : Math.min(100, Math.round((usedSecondsToday / FREE_DAILY_LIVE_SECONDS) * 100));

  useEffect(() => {
    setDisplayName(user.displayName);
    setUsername(user.username);
    setBio(user.bio);
    setLocation(user.location || '');
    setWebsiteUrl(user.websiteUrl || '');
  }, [user.displayName, user.username, user.bio, user.location, user.websiteUrl]);

  useEffect(() => {
    setLoadingPosts(true);
    const unsub = observeMyPosts(user.uid, (list) => {
      setMyPosts(list);
      setLoadingPosts(false);
    });
    return unsub;
  }, [user.uid]);

  useEffect(() => {
    setLoadingLiked(true);
    const unsub = observeLikedPosts(user.uid, (list) => {
      setLikedPosts(list);
      setLoadingLiked(false);
    });
    return unsub;
  }, [user.uid]);

  useEffect(() => {
    setSavedIds(getSavedPostIds(user.uid));
    return subscribeSavedPosts(user.uid, setSavedIds);
  }, [user.uid]);

  // Self-heal stale cached followersCount/followingCount on own profile docs
  const liveFollowersCount = followerIds.size;
  const liveFollowingCount = followingIds.size;
  useEffect(() => {
    if (
      user.followersCount !== liveFollowersCount ||
      user.followingCount !== liveFollowingCount
    ) {
      const t = window.setTimeout(() => {
        void syncMyFollowCounts(user.uid, liveFollowersCount, liveFollowingCount);
        onUserPatch?.({
          followersCount: liveFollowersCount,
          followingCount: liveFollowingCount,
        });
      }, 600);
      return () => window.clearTimeout(t);
    }
    return undefined;
  }, [user.uid, user.followersCount, user.followingCount, liveFollowersCount, liveFollowingCount, onUserPatch]);

  useEffect(() => {
    if (activeTab !== 'saved') return;
    let active = true;
    if (savedIds.length === 0) {
      setSavedPosts([]);
      setLoadingSaved(false);
      return;
    }
    setLoadingSaved(true);
    void Promise.all(
      savedIds.slice(0, 40).map(async (id) => {
        const local = myPosts.find((p) => p.id === id) || likedPosts.find((p) => p.id === id);
        if (local) return local;
        try {
          return await fetchFeedPostById(id);
        } catch {
          return null;
        }
      })
    ).then((items) => {
      if (!active) return;
      setSavedPosts(items.filter((p): p is FeedPost => Boolean(p)));
      setLoadingSaved(false);
    });
    return () => {
      active = false;
    };
  }, [activeTab, savedIds, myPosts, likedPosts]);

  const handleAvatarChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const err = validateImageFile(file);
    if (err) {
      onToast(err, 'error');
      return;
    }
    setPendingCrop({ file, mode: 'avatar' });
  };

  const handleBannerChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const err = validateImageFile(file);
    if (err) {
      onToast(err, 'error');
      return;
    }
    setShowBgPicker(false);
    setPendingCrop({ file, mode: 'banner' });
  };

  const handleBannerVideoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const err = validateVideoFile(file);
    if (err) {
      onToast(err, 'error');
      return;
    }
    setShowBgPicker(false);
    setPendingVideoFile(file);
  };

  const handleVideoBannerConfirm = async (
    file: File,
    focus: BannerVideoFocus,
    trim: BannerVideoTrim
  ) => {
    setUploadingBanner(true);
    try {
      const rawUrl = await uploadVideoAsset(file, 'tapcast/pfp');
      const finalUrl = applyVideoBannerFocus(rawUrl, focus, trim);
      await updateProfileInfo(user.uid, {
        displayName: user.displayName,
        username: user.username,
        bio: user.bio,
        bannerUrl: finalUrl,
      });
      onUserPatch?.({ bannerUrl: finalUrl });
      setPendingVideoFile(null);
      onToast(
        trim.shouldTrim
          ? 'Video background trimmed to 10s and saved.'
          : 'Video background updated.',
        'success'
      );
    } catch (err2) {
      onToast(err2 instanceof Error ? err2.message : 'Could not update video background.', 'error');
    } finally {
      setUploadingBanner(false);
    }
  };

  const handleCropConfirm = async (croppedFile: File) => {
    if (!pendingCrop) return;
    const targetMode = pendingCrop.mode;
    if (targetMode === 'avatar') {
      setUploadingAvatar(true);
    } else {
      setUploadingBanner(true);
    }
    try {
      const url = await uploadImageAsset(croppedFile, 'tapcast/pfp');
      if (targetMode === 'avatar') {
        await updateProfileInfo(user.uid, {
          displayName: user.displayName,
          username: user.username,
          bio: user.bio,
          photoUrl: url,
        });
        onUserPatch?.({ photoUrl: url });
        onToast('Profile photo updated.', 'success');
      } else {
        await updateProfileInfo(user.uid, {
          displayName: user.displayName,
          username: user.username,
          bio: user.bio,
          bannerUrl: url,
        });
        onUserPatch?.({ bannerUrl: url });
        onToast('Profile background updated.', 'success');
      }
      setPendingCrop(null);
    } catch (err2) {
      onToast(
        err2 instanceof Error
          ? err2.message
          : targetMode === 'avatar'
            ? 'Could not update photo.'
            : 'Could not update background.',
        'error'
      );
    } finally {
      if (targetMode === 'avatar') {
        setUploadingAvatar(false);
      } else {
        setUploadingBanner(false);
      }
    }
  };

  const handleRemoveBanner = async () => {
    if (uploadingBanner || !user.bannerUrl) return;
    setUploadingBanner(true);
    try {
      await updateProfileInfo(user.uid, {
        displayName: user.displayName,
        username: user.username,
        bio: user.bio,
        bannerUrl: '',
      });
      onUserPatch?.({ bannerUrl: '' });
      onToast('Profile background reset.', 'info');
    } catch (err2) {
      onToast(err2 instanceof Error ? err2.message : 'Could not remove background.', 'error');
    } finally {
      setUploadingBanner(false);
    }
  };

  const handleCopyHandle = async () => {
    try {
      await navigator.clipboard.writeText(`@${user.username}`);
      onToast(`Copied @${user.username}`, 'success');
    } catch {
      onToast(`@${user.username}`, 'info');
    }
  };

  const handleShareProfile = async () => {
    const shareText = `Check out ${user.displayName} (@${user.username}) on TapCast`;
    const url = window.location.origin;
    if (navigator.share) {
      try {
        await navigator.share({ title: `${user.displayName} on TapCast`, text: shareText, url });
        return;
      } catch {
        // cancelled
      }
    }
    try {
      await navigator.clipboard.writeText(`${shareText} · ${url}`);
      onToast('Profile link copied!', 'success');
    } catch {
      onToast(`@${user.username}`, 'info');
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (onCheckContent) {
      const allowed = await onCheckContent(
        'profile',
        `${displayName} ${username} ${bio} ${location}`
      );
      if (!allowed) return;
    }
    setSaving(true);
    try {
      await updateProfileInfo(user.uid, { displayName, username, bio, location, websiteUrl });
      const cleanUsername = username.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 24);
      const cleanWeb = websiteUrl.trim()
        ? /^https?:\/\//i.test(websiteUrl.trim())
          ? websiteUrl.trim()
          : `https://${websiteUrl.trim()}`
        : '';
      onUserPatch?.({
        displayName: displayName.trim().slice(0, 40),
        username: cleanUsername,
        bio: bio.trim().slice(0, 160),
        location: location.trim().slice(0, 60),
        websiteUrl: cleanWeb,
      });
      setShowEditSheet(false);
      onToast('Profile updated.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not save profile.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateSetting = async (
    key: string,
    patch: {
      isPrivate?: boolean;
      likedPostsPublic?: boolean;
      followingListPublic?: boolean;
      allowDmsFrom?: DmPrivacy;
      allowCommentsByDefault?: boolean;
    },
    successMsg: string
  ) => {
    if (savingSetting) return;
    setSavingSetting(key);
    try {
      await updateAccountSettings(user.uid, patch);
      onUserPatch?.(patch);
      onToast(successMsg, 'info');
    } catch {
      onToast('Could not update setting right now.', 'error');
    } finally {
      setSavingSetting(null);
    }
  };

  const handleToggleNotifSounds = () => {
    setNotifSounds((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(NOTIF_SOUNDS_KEY, next ? '1' : '0');
      } catch {
        // ignore
      }
      onToast(next ? 'Notification sounds enabled.' : 'Notification sounds muted.', 'info');
      return next;
    });
  };

  const handleUnblock = async (targetUid: string, label: string) => {
    if (unblockingUid) return;
    setUnblockingUid(targetUid);
    try {
      await unblockUserAccount(user.uid, targetUid);
      onToast(`Unblocked ${label}.`, 'info');
    } catch {
      onToast('Could not unblock user.', 'error');
    } finally {
      setUnblockingUid(null);
    }
  };

  const handlePostPatched = (postId: string, patch: Partial<FeedPost>) => {
    setMyPosts((prev) => prev.map((p) => (p.id === postId ? { ...p, ...patch } : p)));
    setLikedPosts((prev) => prev.map((p) => (p.id === postId ? { ...p, ...patch } : p)));
    setSavedPosts((prev) => prev.map((p) => (p.id === postId ? { ...p, ...patch } : p)));
    setCommentPost((prev) => (prev && prev.id === postId ? { ...prev, ...patch } : prev));
  };

  const handleToggleLayout = (next: ProfilePostLayout) => {
    setPostLayout(next);
    setProfilePostLayout(next);
  };

  const handleResetViewPrefs = () => {
    resetViewPreferences();
    setPostLayout('grid');
    setNotifSounds(true);
    onToast('View preferences reset to default.', 'success');
  };

  const visibleLikedPosts = useMemo(
    () =>
      likedPosts.filter((post) =>
        canViewUserPosts({
          myUid: user.uid,
          targetUid: post.authorUid,
          profile: liveProfiles[post.authorUid],
          followingIds,
          followerIds,
          blockState,
        })
      ),
    [likedPosts, user.uid, liveProfiles, followingIds, followerIds, blockState]
  );

  const visibleSavedPosts = useMemo(
    () =>
      savedPosts.filter((post) =>
        canViewUserPosts({
          myUid: user.uid,
          targetUid: post.authorUid,
          profile: liveProfiles[post.authorUid],
          followingIds,
          followerIds,
          blockState,
        })
      ),
    [savedPosts, user.uid, liveProfiles, followingIds, followerIds, blockState]
  );

  const mutualFriendsCount = useMemo(() => {
    let count = 0;
    followingIds.forEach((id) => {
      if (followerIds.has(id)) count += 1;
    });
    return count;
  }, [followingIds, followerIds]);

  const blockedByMeList = useMemo(
    () => Array.from(blockState?.blockedByMe ?? []),
    [blockState]
  );

  const totalLikesReceived = myPosts.reduce((sum, p) => sum + (p.likesCount || 0), 0);
  const voicePostsCount = useMemo(
    () => myPosts.filter((p) => p.mediaType === 'audio').length,
    [myPosts]
  );
  const filteredMyPosts = useMemo(() => {
    if (postMediaFilter === 'image') return myPosts.filter((p) => p.mediaType === 'image');
    if (postMediaFilter === 'audio') return myPosts.filter((p) => p.mediaType === 'audio');
    return myPosts;
  }, [myPosts, postMediaFilter]);

  const profileChecks = [
    Boolean(user.photoUrl),
    Boolean(user.bio?.trim()),
    Boolean(user.bannerUrl),
    Boolean(user.location?.trim()),
    Boolean(user.websiteUrl?.trim()),
  ];
  const profileCompletePct = Math.round(
    (profileChecks.filter(Boolean).length / profileChecks.length) * 100
  );

  const memberSinceLabel = user.createdAtMs
    ? new Date(user.createdAtMs).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })
    : '';

  return (
    <div className="min-h-full bg-[#0D0F14] pb-24 md:pb-12">
      {/* Modern Edge-to-Edge Obsidian Studio Banner */}
      <div className="relative h-44 w-full overflow-hidden bg-[#08090C] sm:h-56">
        <ProfileBannerMedia
          src={user.bannerUrl}
          className="h-full w-full object-cover object-center opacity-95"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#0D0F14] via-[#0D0F14]/30 to-[#08090C]/45" />

        {/* Subtle Top Header Actions */}
        <div className="fixed top-3 left-3 z-30 flex items-center gap-2 min-[700px]:left-[88px]">
          <button
            type="button"
            onClick={() => (onBack ? onBack() : window.history.back())}
            aria-label="Go back"
            className="overlay-chip flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-[#0D0F14]/85 text-[#F6F7FA] shadow-md backdrop-blur-md transition-colors hover:bg-[#181C25]"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
        </div>
        <div className="relative z-10 mx-auto flex max-w-3xl items-center justify-between gap-2 pl-14 pr-3 pt-3.5 sm:pr-4 min-[700px]:pl-12">
          <span className="truncate font-display text-sm font-semibold tracking-tight text-[#F6F7FA]/90">
            @{user.username}
          </span>
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              disabled={uploadingBanner}
              onClick={() => setShowBgPicker(true)}
              aria-label={user.bannerUrl ? 'Change profile background' : 'Add profile background'}
              className="overlay-chip flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full border border-white/15 bg-[#0D0F14]/75 px-3 text-[11px] font-semibold text-[#F6F7FA] backdrop-blur-md transition-colors hover:bg-white/15 disabled:opacity-60 sm:h-10 sm:text-xs"
            >
              {uploadingBanner ? (
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
              ) : (
                <ImageIcon className="h-3.5 w-3.5 shrink-0" />
              )}
              <span>{user.bannerUrl ? 'Change Background' : 'Add Background'}</span>
            </button>
            <input
              ref={bannerFileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={handleBannerChange}
            />
            <input
              ref={bannerVideoRef}
              type="file"
              accept="video/mp4,video/webm,video/quicktime,video/*"
              className="hidden"
              onChange={handleBannerVideoChange}
            />
            <button
              type="button"
              onClick={() => setShowNotifications(true)}
              aria-label="Notifications"
              className="overlay-chip relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#F6F7FA] transition-colors hover:bg-white/15 sm:h-10 sm:w-10"
            >
              <Bell className="h-4 w-4" />
              {unreadNotifCount > 0 && (
                <span className="font-mono-num absolute -top-0.5 -right-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full border border-[#0D0F14] bg-[#F42A5E] px-1 text-[9px] font-bold text-white">
                  {unreadNotifCount > 9 ? '9+' : unreadNotifCount}
                </span>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Main Centered Profile Content */}
      <div className="relative z-10 mx-auto -mt-14 w-full max-w-3xl px-4 md:px-6">
        {/* Identity Block */}
        <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="flex items-end gap-4">
            <div className="relative">
              <div
                className={`rounded-full p-[3px] ${
                  user.paidLive
                    ? 'bg-gradient-to-tr from-[#1D9BF0] via-[#38BDF8] to-[#1D9BF0]'
                    : 'bg-gradient-to-tr from-[#303746] via-[#F42A5E]/60 to-[#303746]'
                }`}
              >
                <Avatar
                  src={user.photoUrl}
                  name={user.displayName}
                  size={88}
                  borderClassName="border-4 border-[#0D0F14]"
                />
              </div>
              <button
                type="button"
                disabled={uploadingAvatar}
                onClick={() => fileRef.current?.click()}
                aria-label="Change profile photo"
                className="absolute right-0 bottom-0 flex h-9 w-9 items-center justify-center rounded-full border-2 border-[#0D0F14] bg-[#F42A5E] text-white shadow-lg transition-transform hover:scale-105 disabled:opacity-60"
              >
                {uploadingAvatar ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Camera className="h-4 w-4" />
                )}
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={handleAvatarChange}
              />
            </div>

            <div className="pb-1">
              <div className="flex items-center gap-1.5">
                <h1 className="font-display text-2xl font-bold tracking-tight text-[#F6F7FA]">
                  {user.displayName}
                </h1>
                {user.paidLive && <VerifiedBadge size={20} />}
              </div>
              <p className="text-sm text-[#9CA3B2]">
                @{user.username}
                {user.paidLive ? (
                  <span className="ml-2 text-xs font-medium text-[#1D9BF0]">· Verified Creator</span>
                ) : (
                  <span className="ml-2 text-xs text-[#636B7D]">· Free Creator</span>
                )}
              </p>
            </div>
          </div>

          {!user.paidLive && (
            <button
              type="button"
              onClick={onUpgradeClick}
              className="flex min-h-[42px] items-center gap-2 rounded-full bg-[#F59E0B] px-5 text-xs font-semibold text-[#08090C] transition-colors hover:bg-[#e59209]"
            >
              <BadgeCheck className="h-4 w-4" />
              <span>Upgrade to Paid Live</span>
            </button>
          )}
        </div>

        {/* Bio */}
        <p className="mt-4 max-w-xl text-sm leading-relaxed text-[#9CA3B2]">
          {user.bio ? (
            <LinkifiedText text={user.bio} tone="dark" />
          ) : (
            'No bio yet. Tap Edit to introduce yourself to viewers.'
          )}
        </p>

        {/* Clean Highlight Chips (only shown when present) */}
        {(user.location || user.websiteUrl || memberSinceLabel) && (
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-[#9CA3B2]">
            {user.location && (
              <span className="inline-flex items-center gap-1.5">
                <MapPin className="h-3.5 w-3.5 text-[#636B7D]" />
                <span>{user.location}</span>
              </span>
            )}
            {user.websiteUrl && (
              <a
                href={user.websiteUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 font-medium text-[#1D9BF0] hover:underline"
              >
                <Link2 className="h-3.5 w-3.5" />
                <span className="max-w-[200px] truncate">
                  {user.websiteUrl.replace(/^https?:\/\//i, '').replace(/\/$/, '')}
                </span>
              </a>
            )}
            {memberSinceLabel && (
              <span className="inline-flex items-center gap-1.5 text-[#636B7D]">
                <CalendarDays className="h-3.5 w-3.5" />
                <span>Joined {memberSinceLabel}</span>
              </span>
            )}
          </div>
        )}

        {/* Clean Quick Action Bar */}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowEditSheet(true)}
            className="flex min-h-[40px] items-center gap-1.5 rounded-full border border-[#303746] bg-[#181C25] px-4 text-xs font-semibold text-[#F6F7FA] transition-colors hover:bg-[#1F2430]"
          >
            <PencilLine className="h-3.5 w-3.5" />
            <span>Edit Profile</span>
          </button>
          <button
            type="button"
            onClick={() => void handleShareProfile()}
            className="flex min-h-[40px] items-center gap-1.5 rounded-full border border-[#222733] bg-[#12151C] px-4 text-xs font-semibold text-[#F6F7FA] transition-colors hover:bg-[#181C25]"
          >
            <Share2 className="h-3.5 w-3.5 text-[#9CA3B2]" />
            <span>Share</span>
          </button>
          <button
            type="button"
            onClick={handleCopyHandle}
            className="flex min-h-[40px] items-center gap-1.5 rounded-full border border-[#222733] bg-[#12151C] px-4 text-xs font-semibold text-[#F6F7FA] transition-colors hover:bg-[#181C25]"
          >
            <Copy className="h-3.5 w-3.5 text-[#9CA3B2]" />
            <span>Copy @</span>
          </button>
          <button
            type="button"
            onClick={() => setShowNotifications(true)}
            className="relative flex min-h-[40px] items-center gap-1.5 rounded-full border border-[#222733] bg-[#12151C] px-4 text-xs font-semibold text-[#F6F7FA] transition-colors hover:bg-[#181C25]"
          >
            <Bell className="h-3.5 w-3.5 text-[#9CA3B2]" />
            <span>Activity</span>
            {unreadNotifCount > 0 && (
              <span className="font-mono-num rounded-full bg-[#F42A5E] px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">
                {unreadNotifCount > 9 ? '9+' : unreadNotifCount}
              </span>
            )}
          </button>
        </div>

        {/* Stats Strip — Followers & Following open full page */}
        <div className="mt-6 grid grid-cols-3 divide-x divide-[#222733] overflow-hidden rounded-[14px] border border-[#222733] bg-[#12151C]">
          <button
            type="button"
            onClick={() => setFollowListTab('followers')}
            className="px-4 py-4 text-center transition-colors hover:bg-[#181C25]"
          >
            <p className="font-mono-num text-xl font-bold text-[#F6F7FA]">
              {formatCompactCount(liveFollowersCount)}
            </p>
            <p className="mt-0.5 text-xs text-[#9CA3B2]">Followers</p>
          </button>
          <button
            type="button"
            onClick={() => setFollowListTab('following')}
            className="px-4 py-4 text-center transition-colors hover:bg-[#181C25]"
          >
            <p className="font-mono-num text-xl font-bold text-[#F6F7FA]">
              {formatCompactCount(liveFollowingCount)}
            </p>
            <p className="mt-0.5 flex items-center justify-center gap-1 text-xs text-[#9CA3B2]">
              <span>Following</span>
              {user.followingListPublic === false && <Lock className="h-3 w-3 text-[#F59E0B]" />}
            </p>
          </button>
          <div className="px-4 py-4 text-center">
            <p className="font-mono-num text-xl font-bold text-[#F59E0B]">
              {user.paidLive ? '∞' : formatMmSs(remainingSec)}
            </p>
            <p className="mt-0.5 text-xs text-[#9CA3B2]">
              {user.paidLive ? 'Live Time' : 'Free Today'}
            </p>
          </div>
        </div>

        {/* Profile Completeness Nudge (only shown when < 100%) */}
        {profileCompletePct < 100 && (
          <button
            type="button"
            onClick={() => setShowEditSheet(true)}
            className="mt-3 flex w-full items-center justify-between gap-3 rounded-[12px] border border-[#222733] bg-[#12151C] px-4 py-3 text-left transition-colors hover:border-[#303746] hover:bg-[#181C25]"
          >
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#F6F7FA]">Profile completeness</span>
                <span className="font-mono-num font-bold text-[#F42A5E]">{profileCompletePct}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#1F2430]">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#F42A5E] to-[#F59E0B] transition-all"
                  style={{ width: `${Math.max(8, profileCompletePct)}%` }}
                />
              </div>
            </div>
            <ChevronRight className="h-4 w-4 shrink-0 text-[#636B7D]" />
          </button>
        )}

        {/* Daily Free Live Allowance Bar (only unpaid) */}
        {!user.paidLive && (
          <div className="mt-3 rounded-[12px] border border-[#222733] bg-[#12151C] px-4 py-3">
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="flex items-center gap-1.5 text-[#9CA3B2]">
                <Clock3 className="h-3.5 w-3.5 text-[#F59E0B]" />
                <span>Daily free live allowance</span>
              </span>
              <span className="font-mono-num font-semibold text-[#F6F7FA]">
                {formatMmSs(remainingSec)} left / 30:00
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#1F2430]">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#F42A5E] to-[#F59E0B] transition-all"
                style={{ width: `${Math.max(4, 100 - usedRatio)}%` }}
              />
            </div>
          </div>
        )}

        {/* Segmented Tabs: Posts / Liked / Saved / Account */}
        <div className="mt-7 flex items-center justify-between gap-2 border-b border-[#222733]">
          <div className="no-scrollbar flex min-w-0 items-center gap-0.5 overflow-x-auto">
            <button
              type="button"
              onClick={() => setActiveTab('posts')}
              className={`flex min-h-[44px] shrink-0 items-center gap-1.5 border-b-2 px-3 text-xs font-semibold whitespace-nowrap transition-colors sm:px-4 ${
                activeTab === 'posts'
                  ? 'border-[#F42A5E] text-[#F6F7FA]'
                  : 'border-transparent text-[#9CA3B2] hover:text-[#F6F7FA]'
              }`}
            >
              <Grid3X3 className="h-3.5 w-3.5" />
              <span>Posts ({myPosts.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('liked')}
              className={`flex min-h-[44px] shrink-0 items-center gap-1.5 border-b-2 px-3 text-xs font-semibold whitespace-nowrap transition-colors sm:px-4 ${
                activeTab === 'liked'
                  ? 'border-[#F42A5E] text-[#F6F7FA]'
                  : 'border-transparent text-[#9CA3B2] hover:text-[#F6F7FA]'
              }`}
            >
              <Heart className="h-3.5 w-3.5" />
              <span>Liked ({visibleLikedPosts.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('saved')}
              className={`flex min-h-[44px] shrink-0 items-center gap-1.5 border-b-2 px-3 text-xs font-semibold whitespace-nowrap transition-colors sm:px-4 ${
                activeTab === 'saved'
                  ? 'border-[#F42A5E] text-[#F6F7FA]'
                  : 'border-transparent text-[#9CA3B2] hover:text-[#F6F7FA]'
              }`}
            >
              <Bookmark className="h-3.5 w-3.5" />
              <span>Saved ({savedIds.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('account')}
              className={`flex min-h-[44px] shrink-0 items-center gap-1.5 border-b-2 px-3 text-xs font-semibold whitespace-nowrap transition-colors sm:px-4 ${
                activeTab === 'account'
                  ? 'border-[#F42A5E] text-[#F6F7FA]'
                  : 'border-transparent text-[#9CA3B2] hover:text-[#F6F7FA]'
              }`}
            >
              <UserCog className="h-3.5 w-3.5" />
              <span>Account</span>
            </button>
          </div>

          {activeTab === 'posts' && myPosts.length > 0 && (
            <div className="mb-1 flex shrink-0 items-center rounded-[8px] border border-[#222733] bg-[#12151C] p-0.5">
              <button
                type="button"
                onClick={() => handleToggleLayout('grid')}
                aria-label="Grid view"
                className={`flex h-7 w-7 items-center justify-center rounded-[6px] transition-colors ${
                  postLayout === 'grid'
                    ? 'bg-[#222733] text-[#F6F7FA]'
                    : 'text-[#636B7D] hover:text-[#F6F7FA]'
                }`}
              >
                <Grid3X3 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => handleToggleLayout('list')}
                aria-label="List view"
                className={`flex h-7 w-7 items-center justify-center rounded-[6px] transition-colors ${
                  postLayout === 'list'
                    ? 'bg-[#222733] text-[#F6F7FA]'
                    : 'text-[#636B7D] hover:text-[#F6F7FA]'
                }`}
              >
                <LayoutList className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* Tab Content */}
        <div className="mt-5">
          {activeTab === 'posts' ? (
            loadingPosts ? (
              <div className="flex items-center justify-center py-16 text-[#9CA3B2]">
                <Loader2 className="h-5 w-5 animate-spin" />
              </div>
            ) : myPosts.length === 0 ? (
              <div className="rounded-[14px] border border-[#222733] bg-[#12151C] px-6 py-14 text-center">
                <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full border border-[#222733] bg-[#181C25] text-[#636B7D]">
                  <ImageIcon className="h-5 w-5" />
                </div>
                <p className="font-display text-sm font-semibold text-[#F6F7FA]">No posts yet</p>
                <p className="mt-1 text-xs text-[#9CA3B2]">
                  Photos and updates you share in the Feed will appear here.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {myPosts.length > 0 && voicePostsCount > 0 && (
                  <div className="flex items-center gap-1.5">
                    {([
                      { id: 'all', label: `All (${myPosts.length})` },
                      { id: 'image', label: `Photos (${myPosts.filter((p) => p.mediaType === 'image').length})` },
                      { id: 'audio', label: `Voice (${voicePostsCount})` },
                    ] as const).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setPostMediaFilter(f.id)}
                        className={`inline-flex min-h-[30px] items-center gap-1 rounded-full px-3 text-[11px] font-semibold transition-colors ${
                          postMediaFilter === f.id
                            ? 'bg-[#F42A5E] text-white'
                            : 'border border-[#222733] bg-[#12151C] text-[#9CA3B2] hover:text-[#F6F7FA]'
                        }`}
                      >
                        {f.id === 'audio' && <Mic className="h-3 w-3" />}
                        <span>{f.label}</span>
                      </button>
                    ))}
                  </div>
                )}
                {filteredMyPosts.length === 0 ? (
                  <div className="rounded-[12px] border border-[#222733] bg-[#12151C] px-5 py-10 text-center text-xs text-[#9CA3B2]">
                    No posts in this filter yet.
                  </div>
                ) : (
                <div className={postLayout === 'grid' ? 'grid gap-4 sm:grid-cols-2' : 'space-y-4'}>
                {filteredMyPosts.map((post) => (
                  <article
                    key={post.id}
                    className="overflow-hidden rounded-[12px] border border-[#222733] bg-[#12151C]"
                  >
                    {post.mediaType === 'image' && post.mediaUrl && (
                      <div className="aspect-[4/3] w-full overflow-hidden border-b border-[#222733] bg-[#08090C]">
                        <img
                          src={post.mediaUrl}
                          alt={post.caption || 'Creator post'}
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover"
                        />
                      </div>
                    )}
                    {post.mediaType === 'audio' && post.mediaUrl && (
                      <div className="px-4 pt-4">
                        <VoiceNotePlayer src={post.mediaUrl} durationSec={post.audioDurationSec} compact />
                      </div>
                    )}
                    <div className="space-y-2.5 p-4">
                      {post.caption && (
                        <p className="line-clamp-3 text-sm leading-relaxed text-[#F6F7FA]">
                          <LinkifiedText text={post.caption} tone="dark" compact />
                        </p>
                      )}
                      <div className="flex items-center justify-between text-xs text-[#9CA3B2]">
                        <div className="flex items-center gap-3">
                          <span className="flex items-center gap-1 font-mono-num">
                            <Heart className="h-3.5 w-3.5 text-[#F42A5E]" />
                            {formatCompactCount(post.likesCount)}
                          </span>
                          <button
                            type="button"
                            onClick={() => setCommentPost(post)}
                            className="flex items-center gap-1 font-mono-num hover:text-[#F6F7FA]"
                          >
                            <MessageCircle className="h-3.5 w-3.5" />
                            {formatCompactCount(post.commentsCount)}
                          </button>
                          <span>{formatRelativeTime(post.createdAtMs)}</span>
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await deleteFeedPost(post.id);
                              onToast('Post removed.', 'info');
                            } catch {
                              onToast('Could not remove post.', 'error');
                            }
                          }}
                          aria-label="Delete post"
                          className="flex h-8 w-8 items-center justify-center rounded-full text-[#9CA3B2] hover:bg-[#EF4444]/10 hover:text-[#EF4444]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </article>
                ))}
                </div>
                )}
              </div>
            )
          ) : activeTab === 'liked' ? (
            loadingLiked ? (
              <div className="flex items-center justify-center py-16 text-[#9CA3B2]">
                <Loader2 className="h-5 w-5 animate-spin" />
              </div>
            ) : visibleLikedPosts.length === 0 ? (
              <div className="rounded-[14px] border border-[#222733] bg-[#12151C] px-6 py-14 text-center">
                <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full border border-[#222733] bg-[#181C25] text-[#636B7D]">
                  <Heart className="h-5 w-5" />
                </div>
                <p className="font-display text-sm font-semibold text-[#F6F7FA]">No liked posts yet</p>
                <p className="mt-1 text-xs text-[#9CA3B2]">
                  Tap the heart on posts in the Feed to save and revisit them here.
                </p>
              </div>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2">
                {visibleLikedPosts.map((post) => {
                  const prof = liveProfiles[post.authorUid];
                  const isSusp = Boolean(prof?.suspended);
                  const authorHandle = (prof?.username || post.authorUsername).replace(/^@+/, '');
                  const authorLabel = isSusp ? `@${authorHandle}` : prof?.displayName || post.authorName;
                  return (
                    <article
                      key={post.id}
                      className="overflow-hidden rounded-[12px] border border-[#222733] bg-[#12151C]"
                    >
                      {post.mediaType === 'image' && post.mediaUrl && (
                        <div className="aspect-[4/3] w-full overflow-hidden border-b border-[#222733] bg-[#08090C]">
                          <img
                            src={post.mediaUrl}
                            alt={post.caption || 'Liked post'}
                            referrerPolicy="no-referrer"
                            className="h-full w-full object-cover"
                          />
                        </div>
                      )}
                      {post.mediaType === 'audio' && post.mediaUrl && (
                        <div className="px-4 pt-4">
                          <VoiceNotePlayer src={post.mediaUrl} durationSec={post.audioDurationSec} compact />
                        </div>
                      )}
                      <div className="space-y-2 p-4">
                        <button
                          type="button"
                          onClick={() => onOpenUserProfile?.(post.authorUid)}
                          className={`text-xs font-semibold hover:underline ${
                            isSusp ? 'font-mono-num text-[#EF4444]' : 'text-[#F6F7FA]'
                          }`}
                        >
                          {authorLabel}
                        </button>
                        {post.caption && (
                          <p className="line-clamp-2 text-xs leading-relaxed text-[#9CA3B2]">
                            <LinkifiedText text={post.caption} tone="dark" compact />
                          </p>
                        )}
                        <div className="flex items-center gap-3 pt-1 text-xs text-[#9CA3B2]">
                          <button
                            type="button"
                            onClick={() => {
                              void togglePostLike(post.id, user.uid, true).catch(() =>
                                onToast('Could not update like.', 'error')
                              );
                            }}
                            className="flex items-center gap-1 font-mono-num text-[#F42A5E]"
                          >
                            <Heart className="h-3.5 w-3.5 fill-[#F42A5E]" />
                            {formatCompactCount(post.likesCount)}
                          </button>
                          <button
                            type="button"
                            onClick={() => setCommentPost(post)}
                            className="flex items-center gap-1 font-mono-num hover:text-[#F6F7FA]"
                          >
                            <MessageCircle className="h-3.5 w-3.5" />
                            {formatCompactCount(post.commentsCount)}
                          </button>
                          <span>{formatRelativeTime(post.createdAtMs)}</span>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )
          ) : activeTab === 'saved' ? (
            loadingSaved ? (
              <div className="flex items-center justify-center py-16 text-[#9CA3B2]">
                <Loader2 className="h-5 w-5 animate-spin" />
              </div>
            ) : visibleSavedPosts.length === 0 ? (
              <div className="rounded-[14px] border border-[#222733] bg-[#12151C] px-6 py-14 text-center">
                <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full border border-[#222733] bg-[#181C25] text-[#636B7D]">
                  <Bookmark className="h-5 w-5" />
                </div>
                <p className="font-display text-sm font-semibold text-[#F6F7FA]">No saved posts yet</p>
                <p className="mt-1 text-xs text-[#9CA3B2]">
                  Bookmark posts in the Feed to keep a private collection here.
                </p>
              </div>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2">
                {visibleSavedPosts.map((post) => {
                  const prof = liveProfiles[post.authorUid];
                  const isSusp = Boolean(prof?.suspended);
                  const authorHandle = (prof?.username || post.authorUsername).replace(/^@+/, '');
                  const authorLabel = isSusp ? `@${authorHandle}` : prof?.displayName || post.authorName;
                  return (
                    <article
                      key={post.id}
                      className="overflow-hidden rounded-[12px] border border-[#222733] bg-[#12151C]"
                    >
                      {post.mediaType === 'image' && post.mediaUrl && (
                        <div className="aspect-[4/3] w-full overflow-hidden border-b border-[#222733] bg-[#08090C]">
                          <img
                            src={post.mediaUrl}
                            alt={post.caption || 'Saved post'}
                            referrerPolicy="no-referrer"
                            className="h-full w-full object-cover"
                          />
                        </div>
                      )}
                      {post.mediaType === 'audio' && post.mediaUrl && (
                        <div className="px-4 pt-4">
                          <VoiceNotePlayer src={post.mediaUrl} durationSec={post.audioDurationSec} compact />
                        </div>
                      )}
                      <div className="space-y-2 p-4">
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => onOpenUserProfile?.(post.authorUid)}
                            className={`truncate text-xs font-semibold hover:underline ${
                              isSusp ? 'font-mono-num text-[#EF4444]' : 'text-[#F6F7FA]'
                            }`}
                          >
                            {authorLabel}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const res = toggleSavedPostId(user.uid, post.id);
                              setSavedIds(res.ids);
                              onToast('Removed from saved posts.', 'info');
                            }}
                            aria-label="Remove bookmark"
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[#F59E0B] hover:bg-[#181C25]"
                          >
                            <Bookmark className="h-3.5 w-3.5 fill-[#F59E0B]" />
                          </button>
                        </div>
                        {post.caption && (
                          <p className="line-clamp-2 text-xs leading-relaxed text-[#9CA3B2]">
                            <LinkifiedText text={post.caption} tone="dark" compact />
                          </p>
                        )}
                        <div className="flex items-center gap-3 pt-1 text-xs text-[#9CA3B2]">
                          <button
                            type="button"
                            onClick={() => setCommentPost(post)}
                            className="flex items-center gap-1 font-mono-num hover:text-[#F6F7FA]"
                          >
                            <MessageCircle className="h-3.5 w-3.5" />
                            {formatCompactCount(post.commentsCount)}
                          </button>
                          <span>{formatRelativeTime(post.createdAtMs)}</span>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )
          ) : (
            <div className="space-y-4">
              {/* Compact Creator Overview */}
              <div className="grid grid-cols-2 gap-px overflow-hidden rounded-[14px] border border-[#222733] bg-[#222733] sm:grid-cols-4">
                <div className="bg-[#12151C] px-3 py-3.5 text-center">
                  <p className="font-mono-num text-sm font-bold text-[#F6F7FA]">
                    {formatCompactCount(mutualFriendsCount)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#9CA3B2]">Mutual Friends</p>
                </div>
                <div className="bg-[#12151C] px-3 py-3.5 text-center">
                  <p className="font-mono-num text-sm font-bold text-[#F6F7FA]">
                    {formatCompactCount(totalLikesReceived)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#9CA3B2]">Post Likes</p>
                </div>
                <div className="bg-[#12151C] px-3 py-3.5 text-center">
                  <p className="font-mono-num text-sm font-bold text-[#F59E0B]">
                    {formatNpr(wallet?.totalGiftsSentNpr || 0)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#9CA3B2]">Gifts Sent</p>
                </div>
                <div className="bg-[#12151C] px-3 py-3.5 text-center">
                  <p className="font-mono-num text-sm font-bold text-[#22C55E]">
                    {formatNpr(wallet?.totalGiftsEarnedNpr || 0)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#9CA3B2]">Gifts Earned</p>
                </div>
              </div>

              {/* Account Summary Details */}
              <section className="overflow-hidden rounded-[14px] border border-[#222733] bg-[#12151C] divide-y divide-[#222733]">
                <div className="px-5 py-3">
                  <p className="text-[11px] font-semibold tracking-wider text-[#9CA3B2] uppercase">
                    Account Details
                  </p>
                </div>
                <div className="flex items-center justify-between gap-3 px-5 py-3.5 text-sm">
                  <span className="flex min-w-0 items-center gap-3 text-[#F6F7FA]">
                    <Mail className="h-4 w-4 shrink-0 text-[#9CA3B2]" />
                    <span className="truncate">{user.email || 'Not set'}</span>
                  </span>
                  <span
                    className={`shrink-0 text-[11px] font-semibold ${
                      emailVerified ? 'text-[#22C55E]' : 'text-[#F59E0B]'
                    }`}
                  >
                    {emailVerified ? 'Verified' : 'Unverified'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3 px-5 py-3.5 text-sm">
                  <span className="flex items-center gap-3 text-[#F6F7FA]">
                    <BadgeCheck className="h-4 w-4 shrink-0 text-[#1D9BF0]" />
                    <span>Creator Tier</span>
                  </span>
                  <span
                    className={`text-xs font-semibold ${
                      user.paidLive ? 'text-[#1D9BF0]' : 'text-[#9CA3B2]'
                    }`}
                  >
                    {user.paidLive ? 'Paid Live Verified' : 'Free · 30 min/day'}
                  </span>
                </div>
              </section>

              {/* Privacy & Settings */}
              <section className="overflow-hidden rounded-[14px] border border-[#222733] bg-[#12151C] divide-y divide-[#222733]">
                <div className="px-5 py-3">
                  <p className="text-[11px] font-semibold tracking-wider text-[#9CA3B2] uppercase">
                    Privacy &amp; Settings
                  </p>
                </div>

                {/* Private Account */}
                <button
                  type="button"
                  disabled={savingSetting === 'isPrivate'}
                  onClick={() => {
                    const next = !user.isPrivate;
                    void handleUpdateSetting(
                      'isPrivate',
                      { isPrivate: next },
                      next
                        ? 'Account set to Private. Only friends see posts; switch to Public to go LIVE.'
                        : 'Account set to Public. Everyone can see your posts and you can go LIVE.'
                    );
                  }}
                  className="flex min-h-[64px] w-full items-center justify-between gap-3 px-5 py-3 text-left transition-colors hover:bg-[#181C25] disabled:opacity-60"
                >
                  <span className="flex items-start gap-3">
                    <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[#F59E0B]" />
                    <span>
                      <span className="block text-sm font-medium text-[#F6F7FA]">Private Account</span>
                      <span className="block text-[11px] text-[#9CA3B2]">
                        Only friends see your posts · Public required to go LIVE
                      </span>
                    </span>
                  </span>
                  <span
                    className={`flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                      user.isPrivate ? 'justify-end bg-[#F42A5E]' : 'justify-start bg-[#303746]'
                    }`}
                  >
                    <span className="h-5 w-5 rounded-full bg-white shadow" />
                  </span>
                </button>

                {/* Liked Posts Visibility */}
                <button
                  type="button"
                  disabled={savingSetting === 'likedPostsPublic'}
                  onClick={() => {
                    const nextPublic = user.likedPostsPublic === false;
                    void handleUpdateSetting(
                      'likedPostsPublic',
                      { likedPostsPublic: nextPublic },
                      nextPublic ? 'Liked posts are now Public.' : 'Liked posts are now Private.'
                    );
                  }}
                  className="flex min-h-[62px] w-full items-center justify-between gap-3 px-5 py-3 text-left transition-colors hover:bg-[#181C25] disabled:opacity-60"
                >
                  <span className="flex items-start gap-3">
                    <Eye className="mt-0.5 h-4 w-4 shrink-0 text-[#1D9BF0]" />
                    <span>
                      <span className="block text-sm font-medium text-[#F6F7FA]">
                        Public Liked Posts
                      </span>
                      <span className="block text-[11px] text-[#9CA3B2]">
                        {user.likedPostsPublic === false
                          ? 'Hidden — only you can see posts you liked'
                          : 'Visible — others can browse posts you liked'}
                      </span>
                    </span>
                  </span>
                  <span
                    className={`flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                      user.likedPostsPublic !== false
                        ? 'justify-end bg-[#F42A5E]'
                        : 'justify-start bg-[#303746]'
                    }`}
                  >
                    <span className="h-5 w-5 rounded-full bg-white shadow" />
                  </span>
                </button>

                {/* Following List Visibility */}
                <button
                  type="button"
                  disabled={savingSetting === 'followingListPublic'}
                  onClick={() => {
                    const nextPublic = user.followingListPublic === false;
                    void handleUpdateSetting(
                      'followingListPublic',
                      { followingListPublic: nextPublic },
                      nextPublic
                        ? 'Your following list is now Public.'
                        : 'Your following list is now Private.'
                    );
                  }}
                  className="flex min-h-[62px] w-full items-center justify-between gap-3 px-5 py-3 text-left transition-colors hover:bg-[#181C25] disabled:opacity-60"
                >
                  <span className="flex items-start gap-3">
                    <Users className="mt-0.5 h-4 w-4 shrink-0 text-[#F59E0B]" />
                    <span>
                      <span className="block text-sm font-medium text-[#F6F7FA]">
                        Public Following List
                      </span>
                      <span className="block text-[11px] text-[#9CA3B2]">
                        {user.followingListPublic === false
                          ? 'Hidden — only you can see who you follow'
                          : 'Visible — others can browse who you follow'}
                      </span>
                    </span>
                  </span>
                  <span
                    className={`flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                      user.followingListPublic !== false
                        ? 'justify-end bg-[#F42A5E]'
                        : 'justify-start bg-[#303746]'
                    }`}
                  >
                    <span className="h-5 w-5 rounded-full bg-white shadow" />
                  </span>
                </button>

                {/* Direct Messages Privacy */}
                <div className="space-y-2.5 px-5 py-3.5">
                  <div className="flex items-center gap-3">
                    <MessageCircle className="h-4 w-4 shrink-0 text-[#22C55E]" />
                    <div>
                      <p className="text-sm font-medium text-[#F6F7FA]">Who can message you</p>
                      <p className="text-[11px] text-[#9CA3B2]">Control incoming direct messages</p>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5 pl-7">
                    {([
                      { id: 'everyone', label: 'Everyone' },
                      { id: 'friends', label: 'Friends' },
                      { id: 'off', label: 'Off' },
                    ] as const).map((opt) => {
                      const active = (user.allowDmsFrom || 'everyone') === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={savingSetting === 'allowDmsFrom'}
                          onClick={() =>
                            void handleUpdateSetting(
                              'allowDmsFrom',
                              { allowDmsFrom: opt.id },
                              `Direct messages set to ${opt.label}.`
                            )
                          }
                          className={`min-h-[34px] rounded-[10px] text-xs font-semibold transition-colors ${
                            active
                              ? 'bg-[#F42A5E] text-white'
                              : 'border border-[#222733] bg-[#0D0F14] text-[#9CA3B2] hover:text-[#F6F7FA]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Default Allow Comments on New Posts */}
                <button
                  type="button"
                  disabled={savingSetting === 'allowCommentsByDefault'}
                  onClick={() => {
                    const next = user.allowCommentsByDefault === false;
                    void handleUpdateSetting(
                      'allowCommentsByDefault',
                      { allowCommentsByDefault: next },
                      next
                        ? 'Comments enabled by default on new posts.'
                        : 'Comments turned off by default on new posts.'
                    );
                  }}
                  className="flex min-h-[60px] w-full items-center justify-between gap-3 px-5 py-3 text-left transition-colors hover:bg-[#181C25] disabled:opacity-60"
                >
                  <span className="flex items-start gap-3">
                    <MessageCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#9CA3B2]" />
                    <span>
                      <span className="block text-sm font-medium text-[#F6F7FA]">
                        Allow Comments by Default
                      </span>
                      <span className="block text-[11px] text-[#9CA3B2]">
                        Applies to newly created posts
                      </span>
                    </span>
                  </span>
                  <span
                    className={`flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                      user.allowCommentsByDefault !== false
                        ? 'justify-end bg-[#F42A5E]'
                        : 'justify-start bg-[#303746]'
                    }`}
                  >
                    <span className="h-5 w-5 rounded-full bg-white shadow" />
                  </span>
                </button>

                {/* Notification Sounds */}
                <button
                  type="button"
                  onClick={handleToggleNotifSounds}
                  className="flex min-h-[58px] w-full items-center justify-between gap-3 px-5 py-3 text-left transition-colors hover:bg-[#181C25]"
                >
                  <span className="flex items-center gap-3">
                    {notifSounds ? (
                      <Volume2 className="h-4 w-4 shrink-0 text-[#22C55E]" />
                    ) : (
                      <VolumeX className="h-4 w-4 shrink-0 text-[#9CA3B2]" />
                    )}
                    <span className="text-sm font-medium text-[#F6F7FA]">Notification Sounds</span>
                  </span>
                  <span
                    className={`flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                      notifSounds ? 'justify-end bg-[#F42A5E]' : 'justify-start bg-[#303746]'
                    }`}
                  >
                    <span className="h-5 w-5 rounded-full bg-white shadow" />
                  </span>
                </button>

                {/* Blocked Users Manager */}
                <button
                  type="button"
                  onClick={() => setShowBlockedUsers(true)}
                  className="flex min-h-[58px] w-full items-center justify-between px-5 text-left text-sm text-[#F6F7FA] transition-colors hover:bg-[#181C25]"
                >
                  <span className="flex items-center gap-3">
                    <Ban className="h-4 w-4 text-[#EF4444]" />
                    <span>Blocked Users</span>
                  </span>
                  <span className="flex items-center gap-2 text-xs text-[#9CA3B2]">
                    <span className="font-mono-num">{blockedByMeList.length}</span>
                    <ChevronRight className="h-4 w-4 text-[#636B7D]" />
                  </span>
                </button>

                {/* Reset Local View Preferences */}
                <button
                  type="button"
                  onClick={handleResetViewPrefs}
                  className="flex min-h-[58px] w-full items-center justify-between px-5 text-left text-sm text-[#F6F7FA] transition-colors hover:bg-[#181C25]"
                >
                  <span className="flex items-start gap-3">
                    <RotateCcw className="mt-0.5 h-4 w-4 shrink-0 text-[#9CA3B2]" />
                    <span>
                      <span className="block text-sm font-medium text-[#F6F7FA]">
                        Reset View Preferences
                      </span>
                      <span className="block text-[11px] text-[#9CA3B2]">
                        Restores default grid layout, audio, balance visibility &amp; sounds
                      </span>
                    </span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-[#636B7D]" />
                </button>
              </section>

              <section className="overflow-hidden rounded-[14px] border border-[#222733] bg-[#12151C] divide-y divide-[#222733]">
                <button
                  type="button"
                  onClick={() => setShowEditSheet(true)}
                  className="flex min-h-[58px] w-full items-center justify-between px-5 text-left text-sm text-[#F6F7FA] transition-colors hover:bg-[#181C25]"
                >
                  <span className="flex items-center gap-3">
                    <PencilLine className="h-4 w-4 text-[#9CA3B2]" />
                    <span>Edit Profile &amp; Highlights</span>
                  </span>
                  <ChevronRight className="h-4 w-4 text-[#636B7D]" />
                </button>

                <button
                  type="button"
                  onClick={() => setShowTerms(true)}
                  className="flex min-h-[58px] w-full items-center justify-between px-5 text-left text-sm text-[#F6F7FA] transition-colors hover:bg-[#181C25]"
                >
                  <span className="flex items-center gap-3">
                    <FileText className="h-4 w-4 text-[#9CA3B2]" />
                    <span>Terms &amp; Privacy Agreement</span>
                  </span>
                  <ChevronRight className="h-4 w-4 text-[#636B7D]" />
                </button>

                {isAdmin && (
                  <a
                    href="/control.html"
                    className="flex min-h-[58px] w-full items-center justify-between px-5 text-left text-sm text-[#F59E0B] transition-colors hover:bg-[#181C25]"
                  >
                    <span className="flex items-center gap-3">
                      <Shield className="h-4 w-4" />
                      <span>Open Admin Console</span>
                    </span>
                    <ExternalLink className="h-4 w-4" />
                  </a>
                )}

                <button
                  type="button"
                  onClick={() => void onSignOut()}
                  className="flex min-h-[58px] w-full items-center gap-3 px-5 text-left text-sm font-medium text-[#F6F7FA] transition-colors hover:bg-[#181C25]"
                >
                  <LogOut className="h-4 w-4 text-[#9CA3B2]" />
                  <span>Sign Out</span>
                </button>
              </section>

              {/* Danger Zone — Account Deletion */}
              <section className="overflow-hidden rounded-[14px] border border-[#EF4444]/30 bg-[#12151C]">
                <button
                  type="button"
                  onClick={() => setShowDeleteAccount(true)}
                  className="flex min-h-[58px] w-full items-center justify-between px-5 text-left text-sm font-semibold text-[#EF4444] transition-colors hover:bg-[#EF4444]/10"
                >
                  <span className="flex items-center gap-3">
                    <Trash2 className="h-4 w-4" />
                    <span>Delete Account</span>
                  </span>
                  <ChevronRight className="h-4 w-4 text-[#EF4444]/70" />
                </button>
              </section>
            </div>
          )}
        </div>
      </div>

      {/* Edit Profile Sheet */}
      {showEditSheet && (
        <div className="fixed inset-0 z-[95] flex items-end justify-center bg-[#08090C]/80 backdrop-blur-sm sm:items-center sm:p-4">
          <form
            onSubmit={handleSaveProfile}
            className="animate-sheet-up w-full max-w-md rounded-t-[20px] border border-[#222733] bg-[#12151C] sm:rounded-[16px]"
          >
            <div className="flex items-center justify-between border-b border-[#222733] px-5 py-4">
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowEditSheet(false)}
                  aria-label="Go back"
                  className="flex h-9 w-9 items-center justify-center rounded-full border border-[#222733] bg-[#181C25] text-[#F6F7FA] hover:bg-[#1F2430]"
                >
                  <ArrowLeft className="h-4 w-4" />
                </button>
                <h2 className="font-display text-base font-semibold text-[#F6F7FA]">Edit Profile</h2>
              </div>
              <button
                type="button"
                onClick={() => setShowEditSheet(false)}
                aria-label="Close edit profile"
                className="flex h-9 w-9 items-center justify-center rounded-full text-[#9CA3B2] hover:bg-[#181C25] hover:text-[#F6F7FA]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="max-h-[70vh] space-y-4 overflow-y-auto p-5">
              {/* Background & Photo Quick Change + Crop */}
              <div className="space-y-2.5">
                <div className="relative h-24 w-full overflow-hidden rounded-[12px] border border-[#222733] bg-[#08090C]">
                  <ProfileBannerMedia
                    src={user.bannerUrl}
                    alt="Profile background"
                    className="h-full w-full object-cover object-center opacity-90"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#08090C]/75 via-transparent to-[#08090C]/25" />
                  <div className="absolute top-2 right-2 flex items-center gap-1.5">
                    {user.bannerUrl && (
                      <button
                        type="button"
                        disabled={uploadingBanner}
                        onClick={() => void handleRemoveBanner()}
                        className="flex h-8 items-center gap-1 rounded-full border border-white/15 bg-[#0D0F14]/85 px-2.5 text-[11px] font-medium text-[#EF4444] backdrop-blur-md hover:bg-[#181C25] disabled:opacity-60"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>Remove</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={uploadingBanner}
                      onClick={() => setShowBgPicker(true)}
                      className="flex h-8 items-center gap-1.5 rounded-full border border-white/15 bg-[#0D0F14]/85 px-3 text-[11px] font-semibold text-[#F6F7FA] backdrop-blur-md hover:bg-[#181C25] disabled:opacity-60"
                    >
                      {uploadingBanner ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <ImageIcon className="h-3 w-3" />
                      )}
                      <span>{user.bannerUrl ? 'Change Background' : 'Add Background'}</span>
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <Avatar
                    src={user.photoUrl}
                    name={user.displayName}
                    size={52}
                    borderClassName="border-2 border-[#222733]"
                  />
                  <button
                    type="button"
                    disabled={uploadingAvatar}
                    onClick={() => fileRef.current?.click()}
                    className="flex min-h-[38px] items-center gap-1.5 rounded-full border border-[#303746] bg-[#181C25] px-4 text-xs font-semibold text-[#F6F7FA] hover:bg-[#1F2430] disabled:opacity-60"
                  >
                    {uploadingAvatar ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Camera className="h-3.5 w-3.5" />
                    )}
                    <span>Change &amp; Crop Photo</span>
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#9CA3B2]" htmlFor="edit-name">
                  Display name
                </label>
                <input
                  id="edit-name"
                  type="text"
                  maxLength={40}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="min-h-[44px] w-full rounded-[8px] border border-[#222733] bg-[#0D0F14] px-3 text-sm text-[#F6F7FA] outline-none focus:border-[#F42A5E]"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#9CA3B2]" htmlFor="edit-username">
                  Username
                </label>
                <input
                  id="edit-username"
                  type="text"
                  maxLength={24}
                  value={username}
                  onChange={(e) =>
                    setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))
                  }
                  className="font-mono-num min-h-[44px] w-full rounded-[8px] border border-[#222733] bg-[#0D0F14] px-3 text-sm text-[#F6F7FA] outline-none focus:border-[#F42A5E]"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#9CA3B2]" htmlFor="edit-bio">
                  Bio
                </label>
                <textarea
                  id="edit-bio"
                  rows={3}
                  maxLength={160}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  placeholder="Tell viewers about your channel…"
                  className="w-full resize-none rounded-[8px] border border-[#222733] bg-[#0D0F14] p-3 text-sm text-[#F6F7FA] placeholder-[#636B7D] outline-none focus:border-[#F42A5E]"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#9CA3B2]" htmlFor="edit-location">
                  Location (optional)
                </label>
                <input
                  id="edit-location"
                  type="text"
                  maxLength={60}
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="e.g. Kathmandu, Nepal"
                  className="min-h-[44px] w-full rounded-[8px] border border-[#222733] bg-[#0D0F14] px-3 text-sm text-[#F6F7FA] placeholder-[#636B7D] outline-none focus:border-[#F42A5E]"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#9CA3B2]" htmlFor="edit-website">
                  Website or social link (optional)
                </label>
                <input
                  id="edit-website"
                  type="text"
                  maxLength={200}
                  value={websiteUrl}
                  onChange={(e) => setWebsiteUrl(e.target.value)}
                  placeholder="https://yoursite.com"
                  className="min-h-[44px] w-full rounded-[8px] border border-[#222733] bg-[#0D0F14] px-3 text-sm text-[#F6F7FA] placeholder-[#636B7D] outline-none focus:border-[#F42A5E]"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 border-t border-[#222733] bg-[#0D0F14] px-5 py-3.5">
              <button
                type="button"
                onClick={() => setShowEditSheet(false)}
                className="min-h-[42px] rounded-full border border-[#303746] px-5 text-xs font-medium text-[#F6F7FA] hover:bg-[#181C25]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex min-h-[42px] items-center gap-2 rounded-full bg-[#F42A5E] px-6 text-xs font-semibold text-white hover:bg-[#e11f52] disabled:opacity-60"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Save Changes</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {showTerms && <UserAgreementModal mode="readonly" onClose={() => setShowTerms(false)} />}

      {showBgPicker && (
        <div
          onClick={() => setShowBgPicker(false)}
          className="fixed inset-0 z-[110] flex items-end justify-center bg-[#08090C]/80 backdrop-blur-sm sm:items-center sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="animate-sheet-up w-full max-w-sm overflow-hidden rounded-t-[20px] border border-[#222733] bg-[#12151C] sm:rounded-[16px]"
          >
            <div className="flex items-center justify-between border-b border-[#222733] px-4 py-3.5">
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowBgPicker(false)}
                  aria-label="Go back"
                  className="flex h-8 w-8 items-center justify-center rounded-full border border-[#222733] bg-[#181C25] text-[#F6F7FA] hover:bg-[#1F2430]"
                >
                  <ArrowLeft className="h-4 w-4" />
                </button>
                <h3 className="font-display text-sm font-semibold text-[#F6F7FA]">
                  {user.bannerUrl ? 'Change Profile Background' : 'Add Profile Background'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowBgPicker(false)}
                aria-label="Close"
                className="flex h-8 w-8 items-center justify-center rounded-full text-[#9CA3B2] hover:bg-[#181C25] hover:text-[#F6F7FA]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-2 p-4">
              <button
                type="button"
                onClick={() => {
                  setShowBgPicker(false);
                  bannerFileRef.current?.click();
                }}
                className="flex min-h-[54px] w-full items-center gap-3 rounded-[12px] border border-[#222733] bg-[#181C25] px-4 text-left transition-colors hover:border-[#303746] hover:bg-[#1F2430]"
              >
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#F42A5E]/15 text-[#F42A5E]">
                  <ImageIcon className="h-4 w-4" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-[#F6F7FA]">Photo Background</p>
                  <p className="text-[11px] text-[#9CA3B2]">JPG, PNG, or WebP with crop tool</p>
                </div>
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowBgPicker(false);
                  bannerVideoRef.current?.click();
                }}
                className="flex min-h-[54px] w-full items-center gap-3 rounded-[12px] border border-[#222733] bg-[#181C25] px-4 text-left transition-colors hover:border-[#303746] hover:bg-[#1F2430]"
              >
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#1D9BF0]/15 text-[#1D9BF0]">
                  <Film className="h-4 w-4" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-[#F6F7FA]">Video Background</p>
                  <p className="text-[11px] text-[#9CA3B2]">
                    Loops silently · Auto-trims longer clips to {MAX_BANNER_VIDEO_SECONDS}s
                  </p>
                </div>
              </button>
              {user.bannerUrl && (
                <button
                  type="button"
                  disabled={uploadingBanner}
                  onClick={() => {
                    setShowBgPicker(false);
                    void handleRemoveBanner();
                  }}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[12px] border border-[#EF4444]/25 bg-[#EF4444]/10 text-xs font-semibold text-[#EF4444] transition-colors hover:bg-[#EF4444]/15 disabled:opacity-60"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Reset to Default Background</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {pendingCrop && (
        <ImageCropModal
          file={pendingCrop.file}
          mode={pendingCrop.mode}
          submitting={pendingCrop.mode === 'avatar' ? uploadingAvatar : uploadingBanner}
          onCancel={() => {
            if (!uploadingAvatar && !uploadingBanner) {
              setPendingCrop(null);
            }
          }}
          onConfirm={handleCropConfirm}
        />
      )}

      {pendingVideoFile && (
        <VideoBannerModal
          file={pendingVideoFile}
          submitting={uploadingBanner}
          onCancel={() => {
            if (!uploadingBanner) {
              setPendingVideoFile(null);
            }
          }}
          onConfirm={handleVideoBannerConfirm}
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
            onOpenUserProfile?.(uid);
          }}
          onToast={onToast}
          onClose={() => setCommentPost(null)}
        />
      )}
      {showNotifications && (
        <NotificationsSheet
          myUid={user.uid}
          notifications={notifications}
          liveProfiles={liveProfiles}
          followingIds={followingIds}
          blockState={blockState}
          onOpenUserProfile={(uid) => onOpenUserProfile?.(uid)}
          onOpenPostById={(postId) => {
            const local =
              myPosts.find((p) => p.id === postId) || likedPosts.find((p) => p.id === postId);
            if (local) {
              setCommentPost(local);
              return;
            }
            void fetchFeedPostById(postId).then((fetched) => {
              if (fetched) {
                setCommentPost(fetched);
              } else {
                onToast('This post is no longer available.', 'warning');
              }
            });
          }}
          onToast={onToast}
          onClose={() => setShowNotifications(false)}
        />
      )}

      {showBlockedUsers && (
        <div
          onClick={() => setShowBlockedUsers(false)}
          className="fixed inset-0 z-[110] flex items-end justify-center bg-[#08090C]/80 backdrop-blur-sm sm:items-center sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="animate-sheet-up flex max-h-[80vh] w-full max-w-md flex-col overflow-hidden rounded-t-[20px] border border-[#222733] bg-[#12151C] sm:rounded-[16px]"
          >
            <div className="flex items-center justify-between border-b border-[#222733] px-5 py-4">
              <div className="flex items-center gap-2">
                <Ban className="h-4.5 w-4.5 text-[#EF4444]" />
                <h2 className="font-display text-base font-semibold text-[#F6F7FA]">
                  Blocked Users ({blockedByMeList.length})
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowBlockedUsers(false)}
                aria-label="Close blocked users"
                className="flex h-9 w-9 items-center justify-center rounded-full text-[#9CA3B2] hover:bg-[#181C25] hover:text-[#F6F7FA]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-3">
              {blockedByMeList.length === 0 ? (
                <p className="py-12 text-center text-xs text-[#9CA3B2]">
                  You haven&apos;t blocked anyone.
                </p>
              ) : (
                <div className="divide-y divide-[#222733]">
                  {blockedByMeList.map((uid) => {
                    const prof = liveProfiles[uid];
                    const handle = (prof?.username || `user_${uid.slice(0, 6)}`).replace(/^@+/, '');
                    const label = prof?.displayName || `@${handle}`;
                    return (
                      <div key={uid} className="flex items-center gap-3 px-2 py-3">
                        <Avatar src={prof?.photoUrl} name={label} size={40} />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold text-[#F6F7FA]">{label}</p>
                          <p className="truncate text-xs text-[#9CA3B2]">@{handle}</p>
                        </div>
                        <button
                          type="button"
                          disabled={unblockingUid === uid}
                          onClick={() => void handleUnblock(uid, label)}
                          className="flex min-h-[34px] items-center gap-1.5 rounded-full bg-[#22C55E]/15 px-3.5 text-xs font-semibold text-[#22C55E] hover:bg-[#22C55E]/25 disabled:opacity-60"
                        >
                          {unblockingUid === uid && <Loader2 className="h-3 w-3 animate-spin" />}
                          <span>Unblock</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {followListTab && (
        <FollowListScreen
          myUid={user.uid}
          targetUid={user.uid}
          targetDisplayName={user.displayName}
          targetUsername={user.username}
          targetVerified={user.paidLive}
          targetFollowingListPublic={user.followingListPublic !== false}
          initialTab={followListTab}
          liveProfiles={liveProfiles}
          myFollowingIds={followingIds}
          myFollowerIds={followerIds}
          blockState={blockState}
          onOpenUserProfile={(uid) => {
            setFollowListTab(null);
            onOpenUserProfile?.(uid);
          }}
          onMessageUser={onMessageUser}
          onToast={onToast}
          onClose={() => setFollowListTab(null)}
        />
      )}

      {showDeleteAccount && (
        <DeleteAccountModal
          uid={user.uid}
          username={user.username}
          email={user.email}
          onToast={onToast}
          onClose={() => setShowDeleteAccount(false)}
          onDeleted={() => {
            setShowDeleteAccount(false);
            onAccountDeleted?.();
          }}
        />
      )}
    </div>
  );
}
