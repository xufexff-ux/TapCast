import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Eye,
  Gift as GiftIcon,
  Heart,
  Link2,
  LogOut,
  MessageSquare,
  Mic,
  MicOff,
  MoreHorizontal,
  Plus,
  RectangleHorizontal,
  RectangleVertical,
  RefreshCw,
  Search,
  Send,
  Settings2,
  Share2,
  Trophy,
  UserPlus,
  Users,
  Video,
  VideoOff,
  VolumeX,
} from 'lucide-react';
import type { RemoteTrack } from 'livekit-client';
import { Avatar } from './Avatar';
import { LinkifiedText } from './LinkifiedText';
import { VerifiedBadge } from './VerifiedBadge';
import {
  GiftSheet,
  GoLiveModal,
  GuestQueueOverlay,
  InviteGuestOverlay,
  LiveSettingsSheet,
  SearchLiveOverlay,
  RoomViewersSheet,
  TopSupportersSheet,
  ViewerOptionsSheet,
  type RoomViewerEntry,
  type TopSupporterEntry,
} from './LiveStageOverlays';
import {
  FREE_DAILY_LIVE_SECONDS,
  MAX_CO_HOSTS,
  STAGE_BACKDROP_VERTICAL,
  STAGE_BACKDROP_WIDE,
  buildStreamShareUrl,
  formatCompactCount,
  formatMmSs,
  formatNpr,
} from '../lib/constants';
import {
  adjustViewerCount,
  dismissHostEarningsNotification,
  endLiveStream,
  fetchStreamById,
  flushFreeLiveSeconds,
  getLastStreamStartError,
  incrementStreamLike,
  inviteUserAsGuest,
  observeAcceptedGuests,
  observeGiftConfig,
  observeHostEarningsNotifications,
  observeHostGuestQueue,
  observeIsFollowing,
  observeLiveStreams,
  observeMyGuestRequest,
  observeStreamMessages,
  observeStreamViewers,
  removeStreamViewer,
  requestToJoinAsGuest,
  sendLiveGift,
  sendStreamEventMessage,
  sendStreamMessage,
  startLiveStream,
  syncGuestCount,
  toggleFollow,
  updateGuestMediaState,
  updateGuestStatus,
  updateStreamFields,
  upsertStreamViewer,
} from '../lib/db';
import { auth, keepalivePatchDocument } from '../lib/firebase';
import {
  LiveMediaController,
  endLiveKitRoom,
  removeParticipantFromLiveRoom,
  type MediaMode,
} from '../lib/livekit';
import { getSurfaceRestriction } from '../lib/moderation';
import { getLiveViewerPrefs, setLiveViewerPrefs } from '../lib/preferences';
import type {
  GiftConfig,
  GuestRequest,
  HostEarningsNotification,
  ModerationState,
  ModerationSurface,
  PublicProfile,
  StreamDoc,
  StreamMessage,
  StreamOrientation,
  StreamViewer,
  UserDoc,
  WalletDoc,
} from '../lib/types';

interface FloatingHeart {
  id: number;
  drift: number;
}

interface GiftComboBanner {
  key: string;
  senderUid: string;
  senderName: string;
  senderPhotoUrl: string;
  giftId: string;
  giftName: string;
  giftEmoji: string;
  comboCount: number;
  totalPriceNpr: number;
  pulseSeq: number;
  updatedAtMs: number;
}

interface GiftHeroBurst {
  id: number;
  senderName: string;
  giftName: string;
  giftEmoji: string;
  quantity: number;
  totalPriceNpr: number;
}

const GIFT_BANNER_DURATION_MS = 4600;
const GIFT_BURST_DURATION_MS = 2450;
const GIFT_COMBO_WINDOW_MS = 5200;
const GIFT_HERO_THRESHOLD_NPR = 200;

interface LiveStageScreenProps {
  user: UserDoc;
  wallet: WalletDoc;
  liveProfiles?: Record<string, PublicProfile>;
  followingIds?: Set<string>;
  moderationState?: ModerationState;
  onCheckContent?: (surface: ModerationSurface, text: string) => Promise<boolean>;
  initialStreamId?: string | null;
  jumpToHostUid?: string | null;
  onClearJumpToHost?: () => void;
  onOpenUserProfile?: (uid: string) => void;
  onBack?: () => void;
  onBroadcastStateChange: (broadcasting: boolean) => void;
  onFreeLiveSecondsChange?: (secondsUsed: number) => void;
  onOpenWallet: () => void;
  onToast: (text: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

function RemoteVideoElement({ track, className }: { track: RemoteTrack; className?: string }) {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    track.attach(el);
    return () => {
      track.detach(el);
    };
  }, [track]);
  return <video ref={ref} autoPlay playsInline className={className} />;
}

function RemoteAudioElement({ track, muted }: { track: RemoteTrack; muted?: boolean }) {
  const ref = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    track.attach(el);
    return () => {
      track.detach(el);
    };
  }, [track]);
  useEffect(() => {
    if (ref.current) {
      ref.current.muted = Boolean(muted);
    }
  }, [muted]);
  return <audio ref={ref} autoPlay muted={muted} />;
}

export function LiveStageScreen({
  user,
  wallet,
  liveProfiles = {},
  followingIds,
  moderationState,
  onCheckContent,
  initialStreamId,
  jumpToHostUid,
  onClearJumpToHost,
  onOpenUserProfile,
  onBack,
  onBroadcastStateChange,
  onFreeLiveSecondsChange,
  onOpenWallet,
  onToast,
}: LiveStageScreenProps) {
  const liveCommentRestriction = moderationState
    ? getSurfaceRestriction(moderationState, 'live_comment')
    : { blocked: false, permanent: false, untilMs: 0, reason: '' };
  const [liveStreams, setLiveStreams] = useState<StreamDoc[]>([]);
  const [directStream, setDirectStream] = useState<StreamDoc | null>(null);
  const [selectedStreamId, setSelectedStreamId] = useState<string | null>(initialStreamId || null);

  // Host broadcast state
  const [myActiveStream, setMyActiveStream] = useState<StreamDoc | null>(null);
  const [isStartingLive, setIsStartingLive] = useState(false);
  const [showGoLiveModal, setShowGoLiveModal] = useState(false);
  const [previewErrorReason, setPreviewErrorReason] = useState('');
  const [retryingLive, setRetryingLive] = useState(false);

  // Stage orientation & UI visibility
  const [stageOrientation, setStageOrientation] = useState<StreamOrientation>('9:16');
  const [chatVisible, setChatVisible] = useState(true);
  const [showSearch, setShowSearch] = useState(false);
  const [showGuestQueue, setShowGuestQueue] = useState(false);
  const [showInviteOverlay, setShowInviteOverlay] = useState(false);
  const [showGiftSheet, setShowGiftSheet] = useState(false);
  const [showLiveSettings, setShowLiveSettings] = useState(false);
  const [showViewerOptions, setShowViewerOptions] = useState(false);
  const [cleanScreen, setCleanScreen] = useState(false);
  const [muteRoomAudio, setMuteRoomAudio] = useState<boolean>(() => getLiveViewerPrefs().muteAudio);
  const [showGiftBanners, setShowGiftBanners] = useState<boolean>(
    () => getLiveViewerPrefs().showGiftBanners
  );
  const [savingLiveSettings, setSavingLiveSettings] = useState(false);
  const [mirrorFrontCam, setMirrorFrontCam] = useState(true);
  const [showTopSupporters, setShowTopSupporters] = useState(false);
  const [showViewersSheet, setShowViewersSheet] = useState(false);
  const [rawViewers, setRawViewers] = useState<StreamViewer[]>([]);
  const [viewerFollowBusyUid, setViewerFollowBusyUid] = useState<string | null>(null);
  const [viewerFollowOverrides, setViewerFollowOverrides] = useState<Record<string, boolean>>({});
  const [liveNowMs, setLiveNowMs] = useState(() => Date.now());
  const lastStageTapRef = useRef<number>(0);
  const chatListRef = useRef<HTMLDivElement | null>(null);
  const joinedEventStreamIdsRef = useRef<Set<string>>(new Set());
  const lastLikeEventByStreamRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    const t = window.setInterval(() => setLiveNowMs(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  // Media controller state
  const [mediaMode, setMediaMode] = useState<MediaMode>('idle');
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteVideoTracks, setRemoteVideoTracks] = useState<Record<string, RemoteTrack>>({});
  const [remoteAudioTracks, setRemoteAudioTracks] = useState<Record<string, RemoteTrack>>({});
  const [camEnabled, setCamEnabled] = useState(true);
  const [micEnabled, setMicEnabled] = useState(true);
  const [isFrontCam, setIsFrontCam] = useState(true);

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const mediaCtrlRef = useRef<LiveMediaController | null>(null);
  const lastTokenRef = useRef<string>('');
  const broadcastingStreamRef = useRef<StreamDoc | null>(null);
  const freeSecondsUsedRef = useRef<number>(user.freeLiveSecondsUsed);
  const displayNameRef = useRef<string>(user.displayName);
  const liveProfilesRef = useRef<Record<string, PublicProfile>>(liveProfiles);

  useEffect(() => {
    liveProfilesRef.current = liveProfiles;
  }, [liveProfiles]);

  // Free timer state (seconds used today)
  const [freeSecondsUsed, setFreeSecondsUsed] = useState(user.freeLiveSecondsUsed);

  // Messages, co-hosts, follow, gifts, earnings toast
  const [messages, setMessages] = useState<StreamMessage[]>([]);
  const [commentText, setCommentText] = useState('');
  const lastCommentTimeRef = useRef<number>(0);
  const lastCommentTextRef = useRef<string>('');

  const [acceptedGuests, setAcceptedGuests] = useState<GuestRequest[]>([]);
  const [hostGuestQueue, setHostGuestQueue] = useState<GuestRequest[]>([]);
  const [myGuestReq, setMyGuestReq] = useState<GuestRequest | null>(null);

  const [isFollowingHost, setIsFollowingHost] = useState(false);
  const [followBusy, setFollowBusy] = useState(false);
  const [gifts, setGifts] = useState<GiftConfig[]>([]);
  const [sendingGiftId, setSendingGiftId] = useState<string | null>(null);
  const [giftBanners, setGiftBanners] = useState<GiftComboBanner[]>([]);
  const [giftHeroBurst, setGiftHeroBurst] = useState<GiftHeroBurst | null>(null);
  const seenGiftMsgIdsRef = useRef<Set<string>>(new Set());
  const giftInitStreamIdRef = useRef<string | null>(null);
  const giftBannerTimersRef = useRef<Map<string, number>>(new Map());
  const giftBurstTimerRef = useRef<number | null>(null);
  const giftBurstIdRef = useRef(0);

  const [hearts, setHearts] = useState<FloatingHeart[]>([]);
  const heartIdRef = useRef(0);
  const [likedRecently, setLikedRecently] = useState(false);
  const [optimisticLikeBump, setOptimisticLikeBump] = useState<{ streamId: string; count: number }>({
    streamId: '',
    count: 0,
  });
  const pendingLikeDeltaRef = useRef<{ streamId: string; count: number }>({
    streamId: '',
    count: 0,
  });
  const likeFlushTimerRef = useRef<number | null>(null);
  const likePulseTimerRef = useRef<number | null>(null);
  const likeErrorShownRef = useRef(false);

  const [earningsToast, setEarningsToast] = useState<HostEarningsNotification | null>(null);
  const earningsTimerRef = useRef<number | null>(null);

  // Touch swipe tracking for switching streams
  const touchStartYRef = useRef<number | null>(null);

  const isBroadcasting = Boolean(myActiveStream);

  // Keep refs updated
  useEffect(() => {
    broadcastingStreamRef.current = myActiveStream;
  }, [myActiveStream]);

  useEffect(() => {
    onBroadcastStateChange(isBroadcasting);
  }, [isBroadcasting, onBroadcastStateChange]);

  useEffect(() => {
    freeSecondsUsedRef.current = freeSecondsUsed;
  }, [freeSecondsUsed]);

  // Keep local free-live counter synced with remote updates (e.g. from Android or midnight reset)
  useEffect(() => {
    setFreeSecondsUsed((prev) =>
      isBroadcasting ? Math.max(prev, user.freeLiveSecondsUsed) : user.freeLiveSecondsUsed
    );
  }, [user.freeLiveSecondsUsed, user.freeLiveDate, isBroadcasting]);

  useEffect(() => {
    displayNameRef.current = user.displayName;
  }, [user.displayName]);

  // Cache Firebase ID token for keepalive teardown PATCH on browser close
  useEffect(() => {
    let active = true;
    const refreshToken = async () => {
      try {
        const u = auth.currentUser;
        if (u && active) {
          lastTokenRef.current = await u.getIdToken();
        }
      } catch {
        // ignore
      }
    };
    void refreshToken();
    const interval = window.setInterval(refreshToken, 4 * 60 * 1000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [user.uid]);

  // Initialize LiveMediaController once
  useEffect(() => {
    const ctrl = new LiveMediaController({
      onModeChange: (m) => setMediaMode(m),
      onLocalVideoTrack: (stream) => setLocalStream(stream),
      onRemoteTrack: (participantId, kind, track) => {
        if (kind === 'video') {
          setRemoteVideoTracks((prev) => {
            const next = { ...prev };
            if (track) next[participantId] = track;
            else delete next[participantId];
            return next;
          });
        } else {
          setRemoteAudioTracks((prev) => {
            const next = { ...prev };
            if (track) next[participantId] = track;
            else delete next[participantId];
            return next;
          });
        }
      },
      onError: (msg) => onToast(msg, 'warning'),
    });
    mediaCtrlRef.current = ctrl;
    return () => {
      void ctrl.disconnect();
    };
  }, [onToast]);

  // Attach local MediaStream to video element without resetting an already-bound stream
  useEffect(() => {
    const el = localVideoRef.current;
    if (el && localStream && el.srcObject !== localStream) {
      el.srcObject = localStream;
    }
  }, [localStream, myActiveStream?.id, myGuestReq?.status, camEnabled]);

  // Subscribe to live streams (deduplicated by hostUid)
  useEffect(() => {
    const unsub = observeLiveStreams((list) => {
      setLiveStreams(list);
    });
    return unsub;
  }, []);

  // Load direct stream link if user opened /live/:streamId
  useEffect(() => {
    if (!initialStreamId) return;
    setSelectedStreamId(initialStreamId);
    void fetchStreamById(initialStreamId)
      .then((doc) => {
        if (doc) setDirectStream(doc);
      })
      .catch(() => {});
  }, [initialStreamId]);

  // Jump straight to a creator's active broadcast when clicked from Feed/Search/Profile
  useEffect(() => {
    if (!jumpToHostUid) return;
    const match = liveStreams.find((s) => s.hostUid === jumpToHostUid);
    if (match) {
      setSelectedStreamId(match.id);
      onClearJumpToHost?.();
    }
  }, [jumpToHostUid, liveStreams, onClearJumpToHost]);

  // Subscribe to gift catalog
  useEffect(() => {
    return observeGiftConfig(setGifts);
  }, []);

  // Active stream computation — merge live snapshot counts so host sees real-time likes/viewers
  const activeStream = useMemo<StreamDoc | null>(() => {
    if (myActiveStream) {
      const liveMatch = liveStreams.find((s) => s.id === myActiveStream.id);
      if (liveMatch) {
        return {
          ...myActiveStream,
          viewerCount: liveMatch.viewerCount,
          likesCount: liveMatch.likesCount,
          guestCount: liveMatch.guestCount,
          status: liveMatch.status,
        };
      }
      return myActiveStream;
    }
    if (selectedStreamId) {
      const fromLive = liveStreams.find((s) => s.id === selectedStreamId);
      if (fromLive) return fromLive;
      if (directStream && directStream.id === selectedStreamId) return directStream;
    }
    return liveStreams[0] || null;
  }, [myActiveStream, selectedStreamId, liveStreams, directStream]);

  // Reset optimistic like counter when server catches up or switching rooms
  useEffect(() => {
    if (!activeStream) {
      setOptimisticLikeBump({ streamId: '', count: 0 });
      setLikedRecently(false);
      likeErrorShownRef.current = false;
      return;
    }
    setOptimisticLikeBump((prev) =>
      prev.streamId === activeStream.id ? prev : { streamId: activeStream.id, count: 0 }
    );
  }, [activeStream?.id]);

  useEffect(() => {
    return () => {
      if (likeFlushTimerRef.current) window.clearTimeout(likeFlushTimerRef.current);
      if (likePulseTimerRef.current) window.clearTimeout(likePulseTimerRef.current);
    };
  }, []);

  const isHostBroadcasting = Boolean(myActiveStream && activeStream?.id === myActiveStream.id);
  const isViewingOwnStream = Boolean(activeStream && activeStream.hostUid === user.uid);
  const isAcceptedGuest = Boolean(
    activeStream &&
      !isViewingOwnStream &&
      myGuestReq?.status === 'accepted'
  );

  // Sync stage orientation from active stream when switching rooms
  useEffect(() => {
    if (activeStream && !isHostBroadcasting) {
      setStageOrientation(activeStream.orientation);
    }
  }, [activeStream?.id, activeStream?.orientation, isHostBroadcasting]);

  // Connect media controller as host, accepted guest, or viewer
  useEffect(() => {
    const ctrl = mediaCtrlRef.current;
    if (!ctrl || !activeStream || activeStream.status !== 'live') {
      void ctrl?.disconnect();
      return;
    }
    if (isHostBroadcasting) {
      void ctrl.connect({
        roomName: activeStream.id,
        identity: user.uid,
        displayName: displayNameRef.current,
        isHost: true,
        isGuest: false,
      });
      return;
    }
    if (isAcceptedGuest) {
      void ctrl.connect({
        roomName: activeStream.id,
        identity: user.uid,
        displayName: displayNameRef.current,
        isHost: false,
        isGuest: true,
      });
      return;
    }
    // Viewer subscribe-only
    void ctrl.connect({
      roomName: activeStream.id,
      identity: user.uid,
      displayName: displayNameRef.current,
      isHost: false,
      isGuest: false,
    });
  }, [activeStream?.id, activeStream?.status, isHostBroadcasting, isAcceptedGuest, user.uid]);

  // Viewer count increment/decrement, viewer presence heartbeat, and join event
  useEffect(() => {
    if (!activeStream || activeStream.status !== 'live') {
      setRawViewers([]);
      return;
    }
    const streamId = activeStream.id;
    const unsubViewers = observeStreamViewers(streamId, setRawViewers);
    void upsertStreamViewer(streamId, user);
    const heartbeat = window.setInterval(() => {
      void upsertStreamViewer(streamId, user);
    }, 45_000);

    if (!isHostBroadcasting) {
      void adjustViewerCount(streamId, 1);
      if (!joinedEventStreamIdsRef.current.has(streamId)) {
        joinedEventStreamIdsRef.current.add(streamId);
        void sendStreamEventMessage(streamId, user, 'join');
      }
    }

    const handlePageHide = () => {
      void removeStreamViewer(streamId, user.uid);
    };
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      window.clearInterval(heartbeat);
      unsubViewers();
      void removeStreamViewer(streamId, user.uid);
      if (!isHostBroadcasting) {
        void adjustViewerCount(streamId, -1);
      }
    };
  }, [activeStream?.id, activeStream?.status, isHostBroadcasting, user.uid]);

  // Always auto-show newest live comments without manual scrolling
  useEffect(() => {
    const el = chatListRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length, chatVisible]);

  const triggerGiftPopup = useCallback(
    (payload: {
      id: string;
      senderUid: string;
      senderName: string;
      senderPhotoUrl?: string;
      giftId: string;
      giftName: string;
      giftEmoji: string;
      quantity: number;
      totalPriceNpr: number;
    }) => {
      if (seenGiftMsgIdsRef.current.has(payload.id)) return;
      seenGiftMsgIdsRef.current.add(payload.id);
      if (seenGiftMsgIdsRef.current.size > 300) {
        const oldest = seenGiftMsgIdsRef.current.values().next().value;
        if (oldest) seenGiftMsgIdsRef.current.delete(oldest);
      }

      const now = Date.now();
      const comboKey = `${payload.senderUid}:${payload.giftId}`;
      const qty = Math.max(1, Math.floor(payload.quantity || 1));

      setGiftBanners((prev) => {
        const idx = prev.findIndex((b) => b.key === comboKey && now - b.updatedAtMs < GIFT_COMBO_WINDOW_MS);
        let next: GiftComboBanner[];
        if (idx >= 0) {
          const existing = prev[idx];
          const updated: GiftComboBanner = {
            ...existing,
            senderName: payload.senderName,
            senderPhotoUrl: payload.senderPhotoUrl || existing.senderPhotoUrl,
            comboCount: existing.comboCount + qty,
            totalPriceNpr: existing.totalPriceNpr + payload.totalPriceNpr,
            pulseSeq: existing.pulseSeq + 1,
            updatedAtMs: now,
          };
          next = [...prev.slice(0, idx), updated, ...prev.slice(idx + 1)];
        } else {
          const entry: GiftComboBanner = {
            key: comboKey,
            senderUid: payload.senderUid,
            senderName: payload.senderName,
            senderPhotoUrl: payload.senderPhotoUrl || '',
            giftId: payload.giftId,
            giftName: payload.giftName,
            giftEmoji: payload.giftEmoji,
            comboCount: qty,
            totalPriceNpr: payload.totalPriceNpr,
            pulseSeq: 1,
            updatedAtMs: now,
          };
          next = [...prev.slice(-2), entry];
        }
        return next;
      });

      const oldTimer = giftBannerTimersRef.current.get(comboKey);
      if (oldTimer) window.clearTimeout(oldTimer);
      const timer = window.setTimeout(() => {
        setGiftBanners((prev) => prev.filter((b) => b.key !== comboKey));
        giftBannerTimersRef.current.delete(comboKey);
      }, GIFT_BANNER_DURATION_MS);
      giftBannerTimersRef.current.set(comboKey, timer);

      if (payload.totalPriceNpr >= GIFT_HERO_THRESHOLD_NPR) {
        const burstId = ++giftBurstIdRef.current;
        setGiftHeroBurst({
          id: burstId,
          senderName: payload.senderName,
          giftName: payload.giftName,
          giftEmoji: payload.giftEmoji,
          quantity: qty,
          totalPriceNpr: payload.totalPriceNpr,
        });
        if (giftBurstTimerRef.current) window.clearTimeout(giftBurstTimerRef.current);
        giftBurstTimerRef.current = window.setTimeout(() => {
          setGiftHeroBurst((curr) => (curr && curr.id === burstId ? null : curr));
        }, GIFT_BURST_DURATION_MS);
      }
    },
    []
  );

  // Clean up gift popup timers on unmount
  useEffect(() => {
    const timers = giftBannerTimersRef.current;
    return () => {
      timers.forEach((t) => window.clearTimeout(t));
      timers.clear();
      if (giftBurstTimerRef.current) window.clearTimeout(giftBurstTimerRef.current);
    };
  }, []);

  // Messages subscription + real-time TikTok-style gift popup trigger
  useEffect(() => {
    giftBannerTimersRef.current.forEach((t) => window.clearTimeout(t));
    giftBannerTimersRef.current.clear();
    if (giftBurstTimerRef.current) window.clearTimeout(giftBurstTimerRef.current);
    seenGiftMsgIdsRef.current.clear();
    giftInitStreamIdRef.current = null;
    setGiftBanners([]);
    setGiftHeroBurst(null);

    if (!activeStream) {
      setMessages([]);
      return;
    }

    const streamId = activeStream.id;
    if (streamId.startsWith('local-')) {
      return;
    }
    return observeStreamMessages(streamId, (msgs) => {
      setMessages(msgs);

      // Skip replaying historic gift messages already present when opening a room.
      if (giftInitStreamIdRef.current !== streamId) {
        giftInitStreamIdRef.current = streamId;
        msgs.forEach((m) => {
          if (m.kind === 'gift') seenGiftMsgIdsRef.current.add(m.id);
        });
        return;
      }

      msgs.forEach((m) => {
        if (m.kind !== 'gift' || seenGiftMsgIdsRef.current.has(m.id)) return;
        const liveSender = liveProfilesRef.current[m.senderUid];
        triggerGiftPopup({
          id: m.id,
          senderUid: m.senderUid,
          senderName: liveSender?.displayName || m.senderName,
          senderPhotoUrl: liveSender?.photoUrl ?? m.senderPhotoUrl ?? '',
          giftId: m.giftId || m.giftName || 'gift',
          giftName: m.giftName || 'Gift',
          giftEmoji: m.giftEmoji || '🎁',
          quantity: m.giftCount || 1,
          totalPriceNpr: m.giftPriceNpr || 0,
        });
      });
    });
  }, [activeStream?.id, triggerGiftPopup]);

  // Co-hosts subscriptions
  useEffect(() => {
    if (!activeStream) {
      setAcceptedGuests([]);
      setHostGuestQueue([]);
      setMyGuestReq(null);
      return;
    }
    const u1 = observeAcceptedGuests(activeStream.id, setAcceptedGuests);
    const u2 = isHostBroadcasting
      ? observeHostGuestQueue(activeStream.id, activeStream.hostUid, setHostGuestQueue)
      : () => {};
    const u3 = !isViewingOwnStream
      ? observeMyGuestRequest(activeStream.id, user.uid, setMyGuestReq)
      : () => {};
    return () => {
      u1();
      u2();
      u3();
    };
  }, [activeStream?.id, activeStream?.hostUid, isHostBroadcasting, isViewingOwnStream, user.uid]);

  // Keep guestCount in sync (host writes it)
  useEffect(() => {
    const hostId = myActiveStream?.id;
    if (!hostId) return;
    if (myActiveStream.guestCount !== acceptedGuests.length) {
      void syncGuestCount(hostId, acceptedGuests.length);
    }
  }, [acceptedGuests.length, myActiveStream?.id, myActiveStream?.guestCount]);

  // Follow state
  useEffect(() => {
    if (!activeStream || activeStream.hostUid === user.uid) {
      setIsFollowingHost(false);
      return;
    }
    return observeIsFollowing(user.uid, activeStream.hostUid, setIsFollowingHost);
  }, [user.uid, activeStream?.hostUid]);

  // Private host-only earnings alert listener
  useEffect(() => {
    const unsub = observeHostEarningsNotifications(user.uid, (items) => {
      if (items.length === 0) return;
      const latest = items[0];
      setEarningsToast(latest);
      if (earningsTimerRef.current) window.clearTimeout(earningsTimerRef.current);
      earningsTimerRef.current = window.setTimeout(() => {
        setEarningsToast(null);
        void dismissHostEarningsNotification(user.uid, latest.id);
      }, 4200);
    });
    return () => {
      unsub();
      if (earningsTimerRef.current) window.clearTimeout(earningsTimerRef.current);
    };
  }, [user.uid]);

  // Unpaid daily free timer while broadcasting
  const handleEndLive = useCallback(async () => {
    const active = broadcastingStreamRef.current;
    if (!active) return;
    broadcastingStreamRef.current = null;
    setMyActiveStream(null);
    setCamEnabled(true);
    setMicEnabled(true);
    await mediaCtrlRef.current?.disconnect();
    void endLiveKitRoom(active.id).catch(() => {});
    await flushFreeLiveSeconds(user.uid, freeSecondsUsedRef.current);
    onFreeLiveSecondsChange?.(freeSecondsUsedRef.current);
    try {
      await endLiveStream(active.id, user.uid);
      onToast('Live broadcast ended.', 'info');
    } catch {
      onToast('Broadcast closed.', 'info');
    }
  }, [user.uid, onFreeLiveSecondsChange, onToast]);

  useEffect(() => {
    if (!isBroadcasting || user.paidLive) return;
    const t = window.setInterval(() => {
      setFreeSecondsUsed((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(t);
  }, [isBroadcasting, user.paidLive]);

  useEffect(() => {
    if (!isBroadcasting || user.paidLive) return;
    onFreeLiveSecondsChange?.(freeSecondsUsed);
    if (freeSecondsUsed > 0 && freeSecondsUsed % 5 === 0) {
      void flushFreeLiveSeconds(user.uid, freeSecondsUsed);
    }
    if (freeSecondsUsed >= FREE_DAILY_LIVE_SECONDS) {
      onToast('Daily 30-minute free live limit reached. Upgrade to Paid Live for unlimited time.', 'warning');
      void handleEndLive();
    }
  }, [freeSecondsUsed, isBroadcasting, user.paidLive, user.uid, handleEndLive, onFreeLiveSecondsChange, onToast]);

  // Auto-end live & browser navigation lock on tab close / pagehide
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      const active = broadcastingStreamRef.current;
      if (!active) return;
      e.preventDefault();
      e.returnValue = 'Ending your session will stop your live broadcast.';
      if (lastTokenRef.current && !active.id.startsWith('local-')) {
        keepalivePatchDocument('streams', active.id, lastTokenRef.current, {
          status: { stringValue: 'ended' },
        });
        keepalivePatchDocument('publicProfiles', user.uid, lastTokenRef.current, {
          liveNow: { booleanValue: false },
        });
        keepalivePatchDocument('users', user.uid, lastTokenRef.current, {
          freeLiveSecondsUsed: { integerValue: String(Math.floor(freeSecondsUsedRef.current)) },
        });
      }
    };

    const handlePageHide = () => {
      const active = broadcastingStreamRef.current;
      if (!active) return;
      void mediaCtrlRef.current?.disconnect();
      if (lastTokenRef.current && !active.id.startsWith('local-')) {
        keepalivePatchDocument('streams', active.id, lastTokenRef.current, {
          status: { stringValue: 'ended' },
        });
        keepalivePatchDocument('publicProfiles', user.uid, lastTokenRef.current, {
          liveNow: { booleanValue: false },
        });
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [user.uid]);

  // Actions
  const handleOpenGoLive = () => {
    if (isHostBroadcasting) {
      void handleEndLive();
      return;
    }
    if (isStartingLive) return;
    if (user.suspended) {
      onToast('Your account is currently suspended from going live.', 'error');
      return;
    }
    if (user.isPrivate) {
      onToast('Switch your account to Public in Profile settings to go LIVE.', 'warning');
      return;
    }
    if (!user.liveAccessEnabled) {
      onToast('Live broadcasting access is currently disabled for your account.', 'error');
      return;
    }
    if (!user.paidLive && freeSecondsUsed >= FREE_DAILY_LIVE_SECONDS) {
      onToast('Daily 30-minute free limit reached. Activate Paid Live in Wallet.', 'warning');
      return;
    }
    setShowGoLiveModal(true);
  };

  const handleConfirmGoLive = async (opts: {
    title: string;
    category: string;
    orientation: StreamOrientation;
  }) => {
    if (isStartingLive || myActiveStream) return;
    if (onCheckContent && opts.title.trim()) {
      const allowed = await onCheckContent('stream', opts.title);
      if (!allowed) return;
    }
    setIsStartingLive(true);
    try {
      const created = await startLiveStream(user, opts);
      setStageOrientation(opts.orientation);
      setMyActiveStream(created);
      setSelectedStreamId(created.id);
      setCamEnabled(true);
      setMicEnabled(true);
      setShowGoLiveModal(false);
      if (created.id.startsWith('local-perm-')) {
        const errDetail = getLastStreamStartError();
        setPreviewErrorReason(
          errDetail ? `Permission denied (${errDetail})` : 'Permission denied by database rules'
        );
        onToast(
          'Could not publish live room (permission denied). You are in studio preview — tap Retry Go LIVE once rules are updated.',
          'warning'
        );
      } else if (created.id.startsWith('local-')) {
        const errDetail = getLastStreamStartError();
        setPreviewErrorReason(errDetail ? `Connection issue (${errDetail})` : 'Could not reach live room service');
        onToast('Could not reach live room service right now. Tap Retry Go LIVE to reconnect.', 'warning');
      } else {
        setPreviewErrorReason('');
        onToast('You are now LIVE!', 'success');
      }
    } catch {
      onToast('Could not start live room. Please try again.', 'error');
    } finally {
      setIsStartingLive(false);
    }
  };

  const handleRetryGoLive = async () => {
    if (!myActiveStream || !myActiveStream.id.startsWith('local-') || retryingLive) return;
    setRetryingLive(true);
    try {
      const created = await startLiveStream(user, {
        title: myActiveStream.title,
        category: myActiveStream.category,
        orientation: myActiveStream.orientation,
      });
      setMyActiveStream(created);
      setSelectedStreamId(created.id);
      if (created.id.startsWith('local-')) {
        const errDetail = getLastStreamStartError();
        setPreviewErrorReason(
          created.id.startsWith('local-perm-')
            ? `Permission denied (${errDetail || 'rules'})`
            : `Connection issue (${errDetail || 'retry'})`
        );
        onToast(
          created.id.startsWith('local-perm-')
            ? 'Still denied by Firestore rules. Publish firestore.rules in Firebase Console, then retry.'
            : 'Still could not reach Firestore. Check internet and try again.',
          'error'
        );
      } else {
        setPreviewErrorReason('');
        onToast('Connected! You are now LIVE to everyone!', 'success');
      }
    } catch {
      onToast('Retry failed. Please try again.', 'error');
    } finally {
      setRetryingLive(false);
    }
  };

  const handleToggleFollow = async () => {
    if (!activeStream || activeStream.hostUid === user.uid || followBusy) return;
    setFollowBusy(true);
    try {
      const nowFollowing = await toggleFollow(user.uid, activeStream.hostUid, isFollowingHost);
      onToast(nowFollowing ? `Following ${activeStream.hostName}` : 'Unfollowed', 'info');
    } catch {
      onToast('Could not update follow status.', 'error');
    } finally {
      setFollowBusy(false);
    }
  };

  const handleToggleCam = async () => {
    const next = !camEnabled;
    setCamEnabled(next);
    await mediaCtrlRef.current?.setCameraEnabled(next);
    if (isAcceptedGuest && activeStream) {
      await updateGuestMediaState(activeStream.id, user.uid, { camEnabled: next });
    }
  };

  const handleToggleMic = async () => {
    const next = !micEnabled;
    setMicEnabled(next);
    await mediaCtrlRef.current?.setMicrophoneEnabled(next);
    if (isAcceptedGuest && activeStream) {
      await updateGuestMediaState(activeStream.id, user.uid, { micEnabled: next });
    }
  };

  const handleFlipCamera = async () => {
    const mode = await mediaCtrlRef.current?.flipCamera();
    if (mode) setIsFrontCam(mode === 'user');
  };

  const handleToggleOrientation = async () => {
    const next: StreamOrientation = stageOrientation === '9:16' ? '16:9' : '9:16';
    setStageOrientation(next);
    if (isHostBroadcasting && myActiveStream) {
      await updateStreamFields(myActiveStream.id, { orientation: next }).catch(() => {});
    }
  };

  const spawnHeart = () => {
    const id = ++heartIdRef.current;
    const drift = (Math.random() - 0.5) * 44;
    setHearts((prev) => [...prev.slice(-14), { id, drift }]);
    window.setTimeout(() => {
      setHearts((prev) => prev.filter((h) => h.id !== id));
    }, 1500);
  };

  const flushPendingLikes = useCallback(() => {
    const { streamId, count } = pendingLikeDeltaRef.current;
    if (!streamId || count <= 0) return;
    const chunk = Math.min(10, count);
    pendingLikeDeltaRef.current = {
      streamId,
      count: count - chunk,
    };

    // Hand off the optimistic bump immediately as Firestore's local snapshot
    // takes over likesCount — prevents a +2 -> +1 count blink.
    setOptimisticLikeBump((prev) =>
      prev.streamId === streamId
        ? { streamId, count: Math.max(0, prev.count - chunk) }
        : prev
    );

    void incrementStreamLike(streamId, chunk).then((ok) => {
      if (ok) {
        // Keep directStream updated only as fallback when not already in liveStreams
        setDirectStream((prev) =>
          prev && prev.id === streamId
            ? { ...prev, likesCount: prev.likesCount + chunk }
            : prev
        );
      } else if (!likeErrorShownRef.current) {
        likeErrorShownRef.current = true;
        onToast('Could not save like right now. Check connection or permissions.', 'warning');
      }
      if (pendingLikeDeltaRef.current.count > 0 && pendingLikeDeltaRef.current.streamId === streamId) {
        likeFlushTimerRef.current = window.setTimeout(flushPendingLikes, 250);
      }
    });
  }, [onToast]);

  const handleLike = () => {
    spawnHeart();
    setLikedRecently(true);
    if (likePulseTimerRef.current) window.clearTimeout(likePulseTimerRef.current);
    likePulseTimerRef.current = window.setTimeout(() => setLikedRecently(false), 380);

    if (!activeStream) return;
    const sid = activeStream.id;
    setOptimisticLikeBump((prev) =>
      prev.streamId === sid ? { streamId: sid, count: prev.count + 1 } : { streamId: sid, count: 1 }
    );
    pendingLikeDeltaRef.current = {
      streamId: sid,
      count: pendingLikeDeltaRef.current.streamId === sid ? pendingLikeDeltaRef.current.count + 1 : 1,
    };
    if (likeFlushTimerRef.current) window.clearTimeout(likeFlushTimerRef.current);
    if (pendingLikeDeltaRef.current.count >= 5) {
      flushPendingLikes();
    } else {
      likeFlushTimerRef.current = window.setTimeout(flushPendingLikes, 280);
    }

    // Emit "(user) liked the live" in chat (throttled once per 20s per room)
    const now = Date.now();
    const lastLikeEv = lastLikeEventByStreamRef.current.get(sid) || 0;
    if (now - lastLikeEv >= 20_000) {
      lastLikeEventByStreamRef.current.set(sid, now);
      void sendStreamEventMessage(sid, user, 'like');
    }
  };

  const handleCopyRoomLink = async () => {
    if (!activeStream) return;
    const url = buildStreamShareUrl(activeStream.id);
    try {
      await navigator.clipboard.writeText(url);
      onToast('Live room link copied', 'success');
    } catch {
      onToast('Live link ready to share', 'info');
    }
  };

  const handleShare = async () => {
    if (!activeStream) return;
    const url = buildStreamShareUrl(activeStream.id);
    try {
      await navigator.clipboard.writeText(url);
      onToast('Live link copied', 'success');
    } catch {
      onToast('Live link ready to share', 'info');
    }
    if (navigator.share) {
      try {
        await navigator.share({
          title: `${activeStream.hostName} is LIVE on TapCast`,
          text: activeStream.title,
          url,
        });
      } catch {
        // user cancelled share sheet
      }
    }
  };

  const handleToggleMuteAudio = () => {
    setMuteRoomAudio((prev) => {
      const next = !prev;
      setLiveViewerPrefs({ muteAudio: next, showGiftBanners });
      onToast(next ? 'Room audio muted' : 'Room audio unmuted', 'info');
      return next;
    });
  };

  const handleToggleGiftBanners = () => {
    setShowGiftBanners((prev) => {
      const next = !prev;
      setLiveViewerPrefs({ muteAudio: muteRoomAudio, showGiftBanners: next });
      onToast(next ? 'Gift banners shown' : 'Gift banners hidden', 'info');
      return next;
    });
  };

  const handleStageTap = () => {
    if (!activeStream) return;
    const now = Date.now();
    if (now - lastStageTapRef.current < 280) {
      handleLike();
      lastStageTapRef.current = 0;
    } else {
      lastStageTapRef.current = now;
    }
  };

  const handleSendComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeStream) return;
    const text = commentText.trim();
    if (!text) return;

    if (!isHostBroadcasting && activeStream.chatEnabled === false) {
      onToast('Host turned off live chat for this room.', 'warning');
      return;
    }

    if (liveCommentRestriction.blocked) {
      onToast(liveCommentRestriction.reason, 'error');
      return;
    }
    if (onCheckContent) {
      const allowed = await onCheckContent('live_comment', text);
      if (!allowed) return;
    }

    const now = Date.now();
    if (now - lastCommentTimeRef.current < 1400) {
      onToast('Slow down a moment before sending another comment.', 'warning');
      return;
    }
    if (
      text.toLowerCase() === lastCommentTextRef.current.toLowerCase() &&
      now - lastCommentTimeRef.current < 8000
    ) {
      onToast('Please avoid repeating the same message.', 'warning');
      return;
    }

    lastCommentTimeRef.current = now;
    lastCommentTextRef.current = text;
    setCommentText('');

    if (activeStream.id.startsWith('local-')) {
      setMessages((prev) => [
        ...prev.slice(-59),
        {
          id: `preview-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          senderUid: user.uid,
          senderName: user.displayName,
          senderUsername: user.username,
          senderPhotoUrl: user.photoUrl,
          senderPaidLive: Boolean(user.paidLive),
          text,
          kind: 'chat',
          createdAtMs: Date.now(),
        },
      ]);
      return;
    }

    try {
      await sendStreamMessage(activeStream.id, user, text);
    } catch (err) {
      setCommentText(text);
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code: unknown }).code)
          : '';
      const msg =
        err instanceof Error && !code
          ? err.message
          : code === 'permission-denied'
            ? 'Chat blocked by database permissions. Please check account rules.'
            : 'Could not send comment. Please try again.';
      onToast(msg, 'error');
    }
  };

  const handleGuestRailAction = async () => {
    if (!activeStream) return;
    if (isHostBroadcasting) {
      setShowGuestQueue(true);
      return;
    }
    if (myGuestReq?.status === 'accepted') {
      try {
        await updateGuestStatus(activeStream.id, user.uid, 'left', acceptedGuests.length);
        onToast('You left the stage.', 'info');
      } catch {
        onToast('Could not leave the stage right now.', 'error');
      }
      return;
    }
    if (myGuestReq?.status === 'pending') {
      onToast('Your join request is waiting for the host.', 'info');
      return;
    }
    if (myGuestReq?.status === 'invited') {
      try {
        await updateGuestStatus(activeStream.id, user.uid, 'accepted', acceptedGuests.length);
        onToast('Joined stage as co-host!', 'success');
      } catch {
        onToast('Could not join the stage right now.', 'error');
      }
      return;
    }
    if (activeStream.allowGuestRequests === false) {
      onToast('Host has paused co-host join requests.', 'warning');
      return;
    }
    if (acceptedGuests.length >= MAX_CO_HOSTS) {
      onToast(`All ${MAX_CO_HOSTS} co-host spots are currently full.`, 'warning');
      return;
    }
    try {
      await requestToJoinAsGuest(activeStream, user);
      onToast('Join request sent to host.', 'success');
    } catch {
      onToast('Could not send join request.', 'error');
    }
  };

  const handleAcceptInviteBanner = async () => {
    if (!activeStream) return;
    try {
      await updateGuestStatus(activeStream.id, user.uid, 'accepted', acceptedGuests.length);
      onToast('Joined stage as co-host!', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not join stage.', 'warning');
    }
  };

  const handleDeclineInviteBanner = async () => {
    if (!activeStream) return;
    try {
      await updateGuestStatus(activeStream.id, user.uid, 'declined', acceptedGuests.length);
    } catch {
      onToast('Could not update invite right now.', 'error');
    }
  };

  const handleInviteProfile = async (profile: PublicProfile) => {
    if (!activeStream) return;
    try {
      await inviteUserAsGuest(activeStream, profile);
      onToast(`Invited @${profile.username} to join stage.`, 'success');
    } catch {
      onToast('Could not send invite right now.', 'error');
    }
  };

  const handleGiftSelect = async (gift: GiftConfig, quantity = 1) => {
    if (!activeStream || sendingGiftId) return;
    if (isViewingOwnStream) {
      setShowGiftSheet(false);
      onToast('Hosts cannot send gifts in their own live room.', 'warning');
      return;
    }
    const qty = Math.min(99, Math.max(1, Math.floor(quantity || 1)));
    const totalCost = Math.round(gift.priceNpr * qty);
    if (wallet.availableBalanceNpr < totalCost) {
      onToast(
        `Insufficient balance for ${gift.emoji} ${gift.name}${qty > 1 ? ` ×${qty}` : ''} (${formatNpr(totalCost)}). Top up in Wallet.`,
        'warning'
      );
      return;
    }

    setSendingGiftId(gift.id);
    try {
      const result = await sendLiveGift({
        stream: activeStream,
        sender: user,
        gift,
        quantity: qty,
      });
      setShowGiftSheet(false);
      triggerGiftPopup({
        id: result.giftTxId,
        senderUid: user.uid,
        senderName: user.displayName,
        senderPhotoUrl: user.photoUrl || '',
        giftId: gift.id,
        giftName: gift.name,
        giftEmoji: gift.emoji,
        quantity: result.quantity,
        totalPriceNpr: result.totalPriceNpr,
      });
      onToast(
        `Sent ${gift.emoji} ${gift.name}${result.quantity > 1 ? ` ×${result.quantity}` : ''} · Balance ${formatNpr(result.senderBalanceAfterNpr)}`,
        'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not send gift right now.';
      onToast(msg, 'error');
    } finally {
      setSendingGiftId(null);
    }
  };

  // Switch between active live streams
  const activeIdx = activeStream ? liveStreams.findIndex((s) => s.id === activeStream.id) : -1;
  const switchStream = (delta: number) => {
    if (isHostBroadcasting || liveStreams.length <= 1) return;
    const base = activeIdx >= 0 ? activeIdx : 0;
    const nextIdx = (base + delta + liveStreams.length) % liveStreams.length;
    setSelectedStreamId(liveStreams[nextIdx].id);
  };

  const remainingFreeSec = Math.max(0, FREE_DAILY_LIVE_SECONDS - freeSecondsUsed);
  const hostRemoteVideo = activeStream ? remoteVideoTracks[activeStream.hostUid] : undefined;
  const existingInvitedSet = useMemo(
    () =>
      new Set(
        hostGuestQueue
          .filter((r) => r.status === 'invited' || r.status === 'accepted' || r.status === 'pending')
          .map((r) => r.requesterUid)
      ),
    [hostGuestQueue]
  );

  const viewerGuestLabel = isHostBroadcasting
    ? 'Guests'
    : myGuestReq?.status === 'accepted'
      ? 'Exit'
      : myGuestReq?.status === 'pending'
        ? 'Sent'
        : myGuestReq?.status === 'invited'
          ? 'Invite'
          : 'Join';

  const topSupporters = useMemo<TopSupporterEntry[]>(() => {
    const byUid = new Map<string, TopSupporterEntry>();
    for (const m of messages) {
      if (m.kind !== 'gift' || !m.senderUid) continue;
      const liveProf = liveProfiles[m.senderUid];
      const suspended = Boolean(liveProf?.suspended);
      const handle = (liveProf?.username || m.senderUsername || 'user').replace(/^@+/, '');
      const name = suspended ? `@${handle}` : liveProf?.displayName || m.senderName || 'Supporter';
      const photoUrl = liveProf?.photoUrl || m.senderPhotoUrl || '';
      const verified = !suspended && Boolean(liveProf?.paidLive ?? m.senderPaidLive);
      const amt = Math.max(0, Number(m.giftPriceNpr || 0));
      const qty = Math.max(1, Number(m.giftCount || 1));
      const prev = byUid.get(m.senderUid);
      if (prev) {
        prev.totalNpr += amt;
        prev.giftCount += qty;
      } else {
        byUid.set(m.senderUid, {
          uid: m.senderUid,
          name,
          handle,
          photoUrl,
          verified,
          suspended,
          totalNpr: amt,
          giftCount: qty,
        });
      }
    }
    return Array.from(byUid.values()).sort((a, b) => b.totalNpr - a.totalNpr || b.giftCount - a.giftCount);
  }, [messages, liveProfiles]);

  const effectiveFollowingIds = useMemo(() => {
    const next = new Set<string>(followingIds ? Array.from(followingIds) : []);
    for (const [uid, val] of Object.entries(viewerFollowOverrides)) {
      if (val) next.add(uid);
      else next.delete(uid);
    }
    return next;
  }, [followingIds, viewerFollowOverrides]);

  const activeViewers = useMemo<RoomViewerEntry[]>(() => {
    if (!activeStream) return [];
    const byUid = new Map<string, RoomViewerEntry>();
    const pushEntry = (entry: {
      uid: string;
      displayName?: string;
      username?: string;
      photoUrl?: string;
      paidLive?: boolean;
      isHost?: boolean;
    }) => {
      if (!entry.uid || byUid.has(entry.uid)) return;
      const liveProf = liveProfiles[entry.uid];
      const suspended = Boolean(liveProf?.suspended);
      const handle = (liveProf?.username || entry.username || 'user').replace(/^@+/, '');
      const name = suspended
        ? `@${handle}`
        : liveProf?.displayName || entry.displayName || 'Viewer';
      byUid.set(entry.uid, {
        uid: entry.uid,
        name,
        handle,
        photoUrl: liveProf?.photoUrl ?? entry.photoUrl ?? '',
        verified: !suspended && Boolean(liveProf?.paidLive ?? entry.paidLive),
        suspended,
        isHost: Boolean(entry.isHost || entry.uid === activeStream.hostUid),
        isMe: entry.uid === user.uid,
      });
    };

    // Host first
    pushEntry({
      uid: activeStream.hostUid,
      displayName: activeStream.hostName,
      username: activeStream.hostUsername,
      photoUrl: activeStream.hostPhotoUrl,
      paidLive: activeStream.hostPaidLive,
      isHost: true,
    });

    // Current user
    pushEntry({
      uid: user.uid,
      displayName: user.displayName,
      username: user.username,
      photoUrl: user.photoUrl,
      paidLive: user.paidLive,
    });

    // Accepted co-hosts
    for (const g of acceptedGuests) {
      pushEntry({
        uid: g.requesterUid,
        displayName: g.requesterName,
        username: g.requesterUsername,
        photoUrl: g.requesterPhotoUrl,
      });
    }

    // Live viewer presence docs (active within last 2.5 minutes)
    const freshCutoff = liveNowMs - 150_000;
    for (const v of rawViewers) {
      if (v.lastSeenMs > 0 && v.lastSeenMs < freshCutoff) continue;
      pushEntry({
        uid: v.uid,
        displayName: v.displayName,
        username: v.username,
        photoUrl: v.photoUrl,
        paidLive: v.paidLive,
      });
    }

    // Fallback/enrichment from recent room activity (join/like/chat/gift)
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const m = messages[i];
      if (!m.senderUid) continue;
      pushEntry({
        uid: m.senderUid,
        displayName: m.senderName,
        username: m.senderUsername,
        photoUrl: m.senderPhotoUrl,
        paidLive: m.senderPaidLive,
      });
    }

    return Array.from(byUid.values());
  }, [activeStream, user, acceptedGuests, rawViewers, messages, liveProfiles, liveNowMs]);

  const handleToggleViewerFollow = async (targetUid: string, currentlyFollowing: boolean) => {
    if (!targetUid || targetUid === user.uid || viewerFollowBusyUid) return;
    setViewerFollowBusyUid(targetUid);
    setViewerFollowOverrides((prev) => ({ ...prev, [targetUid]: !currentlyFollowing }));
    try {
      const nowFollowing = await toggleFollow(user.uid, targetUid, currentlyFollowing);
      setViewerFollowOverrides((prev) => ({ ...prev, [targetUid]: nowFollowing }));
      if (activeStream && targetUid === activeStream.hostUid) {
        setIsFollowingHost(nowFollowing);
      }
      onToast(nowFollowing ? 'Following!' : 'Unfollowed', 'info');
    } catch {
      setViewerFollowOverrides((prev) => ({ ...prev, [targetUid]: currentlyFollowing }));
      onToast('Could not update follow status.', 'error');
    } finally {
      setViewerFollowBusyUid(null);
    }
  };

  const uptimeSec =
    activeStream && activeStream.status === 'live' && activeStream.createdAtMs > 0
      ? Math.max(0, Math.floor((liveNowMs - activeStream.createdAtMs) / 1000))
      : 0;
  const uptimeLabel =
    uptimeSec >= 3600
      ? `${Math.floor(uptimeSec / 3600)}:${String(Math.floor((uptimeSec % 3600) / 60)).padStart(2, '0')}:${String(uptimeSec % 60).padStart(2, '0')}`
      : formatMmSs(uptimeSec);

  const handleQuickCheer = async (emoji: string) => {
    if (!activeStream) return;
    if (!isHostBroadcasting && activeStream.chatEnabled === false) {
      onToast('Host turned off live chat for this room.', 'warning');
      return;
    }
    if (liveCommentRestriction.blocked) {
      onToast(liveCommentRestriction.reason, 'error');
      return;
    }
    handleLike();
    const now = Date.now();
    if (now - lastCommentTimeRef.current < 1600) return;
    lastCommentTimeRef.current = now;
    lastCommentTextRef.current = emoji;
    if (activeStream.id.startsWith('local-')) {
      setMessages((prev) => [
        ...prev.slice(-59),
        {
          id: `preview-cheer-${Date.now()}`,
          senderUid: user.uid,
          senderName: user.displayName,
          senderUsername: user.username,
          senderPhotoUrl: user.photoUrl,
          senderPaidLive: Boolean(user.paidLive),
          text: emoji,
          kind: 'chat',
          createdAtMs: Date.now(),
        },
      ]);
      return;
    }
    try {
      await sendStreamMessage(activeStream.id, user, emoji);
    } catch {
      // silent for rapid cheer taps
    }
  };

  const backdropSrc = stageOrientation === '16:9' ? STAGE_BACKDROP_WIDE : STAGE_BACKDROP_VERTICAL;

  return (
    <div
      className="relative flex h-full w-full items-center justify-center overflow-hidden bg-[#08090C]"
      onTouchStart={(e) => {
        touchStartYRef.current = e.touches[0].clientY;
      }}
      onTouchEnd={(e) => {
        if (touchStartYRef.current === null || isHostBroadcasting || liveStreams.length <= 1) return;
        const delta = e.changedTouches[0].clientY - touchStartYRef.current;
        touchStartYRef.current = null;
        if (delta < -70) switchStream(1);
        else if (delta > 70) switchStream(-1);
      }}
    >
      {/* Hidden remote audio elements */}
      {Object.entries(remoteAudioTracks).map(([pid, track]) => (
        <RemoteAudioElement key={pid} track={track} muted={muteRoomAudio && !isHostBroadcasting} />
      ))}

      {/* Stage Video Container (9:16 vertical full-bleed or 16:9 horizontal studio) */}
      <div
        onClick={handleStageTap}
        className={`relative overflow-hidden bg-[#08090C] transition-all duration-200 ${
          stageOrientation === '16:9'
            ? 'mx-auto aspect-video w-full max-w-5xl rounded-none border-y border-[#222733] sm:rounded-[12px] sm:border'
            : 'h-full w-full'
        }`}
      >
        {/* Background Media */}
        {isHostBroadcasting && localStream && camEnabled ? (
          <video
            ref={localVideoRef}
            autoPlay
            playsInline
            muted
            className={`h-full w-full object-cover ${isFrontCam && mirrorFrontCam ? '-scale-x-100' : ''}`}
          />
        ) : !isHostBroadcasting && hostRemoteVideo ? (
          <RemoteVideoElement track={hostRemoteVideo} className="h-full w-full object-cover" />
        ) : (
          <div className="relative h-full w-full">
            <img
              src={backdropSrc}
              alt=""
              aria-hidden="true"
              className="h-full w-full object-cover opacity-80"
            />
            <div className="absolute inset-0 flex flex-col items-center justify-center px-6 text-center">
              {isHostBroadcasting && !camEnabled ? (
                <div className="flex flex-col items-center gap-3">
                  <div className="flex h-16 w-16 items-center justify-center rounded-full border border-[#303746] bg-[#12151C]/90 text-[#EF4444]">
                    <VideoOff className="h-7 w-7" />
                  </div>
                  <p className="font-display text-base font-semibold text-[#F6F7FA]">Camera is off</p>
                  <p className="text-xs text-[#9CA3B2]">Viewers can still hear you if your mic is on.</p>
                </div>
              ) : !activeStream ? (
                <div className="max-w-sm space-y-4">
                  <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full border border-[#222733] bg-[#12151C]/90">
                    <Video className="h-7 w-7 text-[#F42A5E]" />
                  </div>
                  <div className="space-y-1">
                    <h2 className="font-display text-xl font-semibold text-[#F6F7FA]">
                      No live rooms right now
                    </h2>
                    <p className="text-sm text-[#9CA3B2]">
                      Start the first broadcast on TapCast and invite up to 5 co-hosts on stage.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={isStartingLive}
                    onClick={handleOpenGoLive}
                    className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-full bg-[#F42A5E] px-7 text-sm font-semibold text-white transition-colors hover:bg-[#e11f52] disabled:opacity-60"
                  >
                    <span>{isStartingLive ? 'Starting…' : 'Go LIVE'}</span>
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => onOpenUserProfile?.(activeStream.hostUid)}
                  className="flex flex-col items-center gap-3 text-center"
                >
                  <Avatar
                    src={liveProfiles[activeStream.hostUid]?.photoUrl ?? activeStream.hostPhotoUrl}
                    name={
                      liveProfiles[activeStream.hostUid]?.suspended
                        ? `@${(liveProfiles[activeStream.hostUid]?.username || activeStream.hostUsername).replace(/^@+/, '')}`
                        : liveProfiles[activeStream.hostUid]?.displayName || activeStream.hostName
                    }
                    size={76}
                    suspended={Boolean(liveProfiles[activeStream.hostUid]?.suspended)}
                    paidLive={
                      !liveProfiles[activeStream.hostUid]?.suspended &&
                      Boolean(liveProfiles[activeStream.hostUid]?.paidLive ?? activeStream.hostPaidLive)
                    }
                    borderClassName="border-2 border-white/25"
                  />
                  <div>
                    <div className="flex items-center justify-center gap-1.5">
                      <p
                        className={`font-display text-lg font-semibold hover:underline ${
                          liveProfiles[activeStream.hostUid]?.suspended
                            ? 'font-mono-num text-[#EF4444]'
                            : 'text-[#F6F7FA]'
                        }`}
                      >
                        {liveProfiles[activeStream.hostUid]?.suspended
                          ? `@${(liveProfiles[activeStream.hostUid]?.username || activeStream.hostUsername).replace(/^@+/, '')}`
                          : liveProfiles[activeStream.hostUid]?.displayName || activeStream.hostName}
                      </p>
                      {!liveProfiles[activeStream.hostUid]?.suspended &&
                        (liveProfiles[activeStream.hostUid]?.paidLive ?? activeStream.hostPaidLive) && (
                          <VerifiedBadge size={17} />
                        )}
                    </div>
                    <p className="text-xs text-[#9CA3B2]">
                      {liveProfiles[activeStream.hostUid]?.suspended
                        ? 'Account Suspended'
                        : `@${liveProfiles[activeStream.hostUid]?.username || activeStream.hostUsername}`}
                    </p>
                    <p className="mt-1 text-xs text-[#9CA3B2]">
                      {activeStream.status === 'ended'
                        ? 'This live broadcast has ended.'
                        : mediaMode === 'connecting'
                          ? 'Connecting to live room…'
                          : activeStream.title}
                    </p>
                  </div>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Edge-only vertical legibility scrims */}
        <div className="stage-top-scrim pointer-events-none absolute inset-x-0 top-0 h-[140px]" />
        <div className="stage-bottom-scrim pointer-events-none absolute inset-x-0 bottom-0 h-[310px]" />
      </div>

      {/* Private Host-Only Earnings Alert Toast */}
      {earningsToast && (
        <div className="animate-toast-in fixed top-16 left-1/2 z-[80] flex items-center gap-2 rounded-full border border-[#22C55E]/45 bg-[#0B1B12]/95 px-4 py-2 text-sm font-semibold text-[#22C55E] shadow-xl backdrop-blur-md">
          <span>{earningsToast.giftEmoji}</span>
          <span className="font-mono-num">
            +{formatNpr(earningsToast.netEarningNpr)} earned!
          </span>
        </div>
      )}

      {/* Clean Screen Floating Restore Button */}
      {cleanScreen && activeStream && (
        <button
          type="button"
          onClick={() => setCleanScreen(false)}
          className="overlay-chip fixed right-4 bottom-20 z-50 flex min-h-[42px] items-center gap-2 rounded-full border border-white/20 px-4 text-xs font-semibold text-[#F6F7FA] shadow-lg backdrop-blur-md hover:bg-white/15 md:bottom-6"
        >
          <Eye className="h-4 w-4" />
          <span>Show UI</span>
        </button>
      )}

      {/* TOP BAR (Exact left-to-right order) */}
      <div
        className={`pt-safe pointer-events-none fixed inset-x-0 top-0 z-30 flex items-start justify-between gap-2 px-3 pt-3 transition-opacity duration-200 md:left-[76px] md:px-5 ${
          cleanScreen && activeStream ? 'pointer-events-none opacity-0' : 'opacity-100'
        }`}
      >
        {/* 1. Back + Host Pill */}
        <div className="pointer-events-auto flex min-w-0 flex-col gap-2">
          <div className="flex min-w-0 items-center gap-2">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                aria-label="Go back"
                className="overlay-chip flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#F6F7FA] transition-colors hover:bg-white/15"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
            )}
            {activeStream ? (
              <div className="overlay-chip flex max-w-[240px] items-center gap-2 rounded-full py-1 pr-2 pl-1 sm:max-w-[320px]">
                <button
                  type="button"
                  onClick={() => onOpenUserProfile?.(activeStream.hostUid)}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                >
                  <Avatar
                    src={liveProfiles[activeStream.hostUid]?.photoUrl ?? activeStream.hostPhotoUrl}
                    name={
                      liveProfiles[activeStream.hostUid]?.suspended
                        ? `@${(liveProfiles[activeStream.hostUid]?.username || activeStream.hostUsername).replace(/^@+/, '')}`
                        : liveProfiles[activeStream.hostUid]?.displayName || activeStream.hostName
                    }
                    size={30}
                    suspended={Boolean(liveProfiles[activeStream.hostUid]?.suspended)}
                    paidLive={
                      !liveProfiles[activeStream.hostUid]?.suspended &&
                      Boolean(liveProfiles[activeStream.hostUid]?.paidLive ?? activeStream.hostPaidLive)
                    }
                    borderClassName="border border-white/20"
                  />
                  <div className="min-w-0 flex-1 pr-1">
                    <div className="flex items-center gap-1">
                      <p
                        className={`truncate text-xs font-semibold leading-tight hover:underline ${
                          liveProfiles[activeStream.hostUid]?.suspended
                            ? 'font-mono-num text-[#EF4444]'
                            : 'text-[#F6F7FA]'
                        }`}
                      >
                        {liveProfiles[activeStream.hostUid]?.suspended
                          ? `@${(liveProfiles[activeStream.hostUid]?.username || activeStream.hostUsername).replace(/^@+/, '')}`
                          : liveProfiles[activeStream.hostUid]?.displayName || activeStream.hostName}
                      </p>
                      {!liveProfiles[activeStream.hostUid]?.suspended &&
                        (liveProfiles[activeStream.hostUid]?.paidLive ?? activeStream.hostPaidLive) && (
                          <VerifiedBadge size={12} />
                        )}
                    </div>
                    <div className="flex items-center gap-1 text-[10px] font-medium leading-tight">
                      <span className="truncate text-[#9CA3B2]">
                        {liveProfiles[activeStream.hostUid]?.suspended
                          ? 'Suspended'
                          : `@${liveProfiles[activeStream.hostUid]?.username || activeStream.hostUsername}`}
                      </span>
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#F42A5E]" />
                      <span className="shrink-0 text-[#F6F7FA]">
                        {mediaMode === 'connecting'
                          ? 'CONNECTING'
                          : mediaMode === 'reconnecting'
                            ? 'RECONNECTING'
                            : 'LIVE'}
                      </span>
                      {activeStream.createdAtMs > 0 && activeStream.status === 'live' && (
                        <span className="font-mono-num shrink-0 text-[#9CA3B2]">
                          · {uptimeLabel}
                        </span>
                      )}
                      {isHostBroadcasting && !user.paidLive && (
                        <span className="font-mono-num shrink-0 text-[#F59E0B]">
                          · {formatMmSs(remainingFreeSec)} left
                        </span>
                      )}
                    </div>
                  </div>
                </button>
                {/* Follow button strictly hidden when viewer is the host */}
                {!isViewingOwnStream && (
                  <button
                    type="button"
                    disabled={followBusy}
                    onClick={handleToggleFollow}
                    className={`min-h-[28px] shrink-0 rounded-full px-3 text-[11px] font-semibold transition-colors ${
                      isFollowingHost
                        ? 'border border-white/25 bg-white/10 text-[#F6F7FA]'
                        : 'bg-[#F42A5E] text-white hover:bg-[#e11f52]'
                    }`}
                  >
                    {isFollowingHost ? 'Following' : 'Follow'}
                  </button>
                )}
              </div>
            ) : (
              <div className="overlay-chip flex items-center gap-2 rounded-full px-3.5 py-2">
                <span className="h-2 w-2 rounded-full bg-[#F42A5E]" />
                <span className="font-display text-xs font-semibold text-[#F6F7FA]">TapCast LIVE</span>
              </div>
            )}
          </div>

          {/* Co-Hosts X/5 chip + muted indicator */}
          {activeStream && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => (isHostBroadcasting ? setShowGuestQueue(true) : void handleGuestRailAction())}
                className="overlay-chip inline-flex w-fit items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-semibold text-[#F6F7FA] hover:bg-white/15"
              >
                <span className="h-2 w-2 rounded-full bg-[#22C55E]" />
                <span className="font-mono-num">
                  Co-Hosts {acceptedGuests.length}/{MAX_CO_HOSTS}
                </span>
              </button>
              {activeStream.category && (
                <span className="overlay-chip hidden items-center rounded-full px-2.5 py-1.5 text-[11px] font-medium text-[#9CA3B2] sm:inline-flex">
                  {activeStream.category}
                </span>
              )}
              {muteRoomAudio && !isHostBroadcasting && (
                <button
                  type="button"
                  onClick={handleToggleMuteAudio}
                  className="overlay-chip inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[11px] font-semibold text-[#EF4444] hover:bg-white/15"
                >
                  <VolumeX className="h-3.5 w-3.5" />
                  <span>Muted</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* 2. Right Cluster + Host Studio Controls */}
        <div className="pointer-events-auto flex flex-col items-end gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowSearch(true)}
              aria-label="Search live rooms"
              className="overlay-chip flex h-10 w-10 items-center justify-center rounded-full text-[#F6F7FA] transition-colors hover:bg-white/15"
            >
              <Search className="h-4 w-4" />
            </button>

            <button
              type="button"
              disabled={isStartingLive}
              onClick={handleOpenGoLive}
              className={`flex min-h-[40px] items-center justify-center rounded-full px-4 text-xs font-semibold whitespace-nowrap transition-colors ${
                isHostBroadcasting
                  ? 'overlay-chip text-[#F6F7FA] hover:bg-[#EF4444]/30'
                  : 'bg-[#F42A5E] text-white hover:bg-[#e11f52]'
              } disabled:opacity-60`}
            >
              {isStartingLive ? 'Starting' : isHostBroadcasting ? 'End' : 'Go LIVE'}
            </button>

            {activeStream && (
              <button
                type="button"
                onClick={() => setShowViewersSheet(true)}
                aria-label="View who is watching"
                className="overlay-chip flex min-h-[40px] items-center gap-1.5 rounded-full px-3 text-xs font-semibold text-[#F6F7FA] transition-colors hover:bg-white/15"
              >
                <Users className="h-3.5 w-3.5 text-[#9CA3B2]" />
                <span className="font-mono-num">
                  {formatCompactCount(Math.max(activeStream.viewerCount, activeViewers.length))}
                </span>
              </button>
            )}
          </div>

          {/* Host Studio Control Bar (ONLY while broadcasting) */}
          {isHostBroadcasting && (
            <div className="overlay-chip flex items-center gap-1 rounded-full p-1">
              <button
                type="button"
                onClick={handleFlipCamera}
                aria-label="Flip camera"
                className="flex h-10 w-10 items-center justify-center rounded-full text-[#F6F7FA] hover:bg-white/15"
              >
                <RefreshCw className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={handleToggleCam}
                aria-label={camEnabled ? 'Turn camera off' : 'Turn camera on'}
                className={`flex h-10 w-10 items-center justify-center rounded-full hover:bg-white/15 ${
                  camEnabled ? 'text-[#F6F7FA]' : 'text-[#EF4444]'
                }`}
              >
                {camEnabled ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={handleToggleMic}
                aria-label={micEnabled ? 'Mute microphone' : 'Unmute microphone'}
                className={`flex h-10 w-10 items-center justify-center rounded-full hover:bg-white/15 ${
                  micEnabled ? 'text-[#F6F7FA]' : 'text-[#EF4444]'
                }`}
              >
                {micEnabled ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={() => setShowInviteOverlay(true)}
                aria-label="Invite co-host"
                className="flex h-10 w-10 items-center justify-center rounded-full text-[#F59E0B] hover:bg-[#F59E0B]/20"
              >
                <UserPlus className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={handleCopyRoomLink}
                aria-label="Copy room link"
                className="flex h-10 w-10 items-center justify-center rounded-full text-[#F6F7FA] hover:bg-white/15"
              >
                <Link2 className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setShowLiveSettings(true)}
                aria-label="Live settings"
                className="flex h-10 w-10 items-center justify-center rounded-full text-[#F6F7FA] hover:bg-white/15"
              >
                <Settings2 className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Studio Preview Fallback Banner (only if Firestore room creation failed) */}
      {isHostBroadcasting && myActiveStream?.id.startsWith('local-') && (
        <div className="pointer-events-auto fixed top-24 left-1/2 z-[66] flex w-[calc(100%-24px)] max-w-md -translate-x-1/2 items-center justify-between gap-3 rounded-[14px] border border-[#F59E0B]/50 bg-[#1A140B]/95 px-4 py-2.5 shadow-2xl backdrop-blur-md">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[#F59E0B]">Preview Mode Only</p>
            <p className="truncate text-[11px] text-[#E5E7EB]/85">
              {previewErrorReason || 'Not visible to viewers yet.'}
            </p>
          </div>
          <button
            type="button"
            disabled={retryingLive}
            onClick={() => void handleRetryGoLive()}
            className="min-h-[34px] shrink-0 rounded-full bg-[#F42A5E] px-3.5 text-xs font-semibold text-white hover:bg-[#e11f52] disabled:opacity-60"
          >
            {retryingLive ? 'Connecting…' : 'Retry LIVE'}
          </button>
        </div>
      )}

      {/* Invited Viewer Top Banner */}
      {!isHostBroadcasting && myGuestReq?.status === 'invited' && activeStream && (
        <div className="animate-toast-in fixed top-24 left-1/2 z-[65] flex w-[calc(100%-24px)] max-w-md -translate-x-1/2 items-center justify-between gap-3 rounded-[14px] border border-[#F59E0B]/40 bg-[#12151C]/95 p-3.5 shadow-2xl backdrop-blur-md">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[#F6F7FA]">Host invited you on stage</p>
            <p className="truncate text-[11px] text-[#9CA3B2]">
              Join @{activeStream.hostUsername} as co-host
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={handleDeclineInviteBanner}
              className="min-h-[36px] rounded-full border border-[#303746] bg-[#181C25] px-3 text-xs font-medium text-[#F6F7FA]"
            >
              Decline
            </button>
            <button
              type="button"
              onClick={handleAcceptInviteBanner}
              className="min-h-[36px] rounded-full bg-[#F42A5E] px-4 text-xs font-semibold text-white hover:bg-[#e11f52]"
            >
              Join
            </button>
          </div>
        </div>
      )}

      {/* CO-HOST GUEST BOXES (max 5) */}
      {activeStream && acceptedGuests.length > 0 && (
        <div className="pointer-events-auto fixed top-32 left-3 z-20 flex max-h-[50vh] flex-col gap-2 overflow-y-auto no-scrollbar md:left-[92px] lg:top-28 lg:grid lg:grid-cols-2 lg:max-w-[320px]">
          {acceptedGuests.map((guest) => {
            const isMe = guest.requesterUid === user.uid;
            const gVideo = remoteVideoTracks[guest.requesterUid];
            return (
              <div
                key={guest.id}
                className="relative h-[108px] w-[148px] shrink-0 overflow-hidden rounded-[10px] border border-white/20 bg-[#12151C] shadow-lg"
              >
                {isMe && localStream && camEnabled ? (
                  <video
                    ref={localVideoRef}
                    autoPlay
                    playsInline
                    muted
                    className={`h-full w-full object-cover ${isFrontCam ? '-scale-x-100' : ''}`}
                  />
                ) : gVideo && guest.camEnabled ? (
                  <RemoteVideoElement track={gVideo} className="h-full w-full object-cover" />
                ) : (
                  <button
                    type="button"
                    onClick={() => onOpenUserProfile?.(guest.requesterUid)}
                    className="flex h-full w-full flex-col items-center justify-center gap-1 bg-[#181C25]"
                  >
                    <Avatar
                      src={liveProfiles[guest.requesterUid]?.photoUrl ?? guest.requesterPhotoUrl}
                      name={liveProfiles[guest.requesterUid]?.displayName || guest.requesterName}
                      size={36}
                    />
                    <span className="text-[10px] text-[#9CA3B2]">Cam off</span>
                  </button>
                )}

                {/* Top-right mic badge */}
                <div
                  className={`absolute top-1.5 right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-[#08090C]/75 ${
                    guest.micEnabled ? 'text-[#22C55E]' : 'text-[#EF4444]'
                  }`}
                >
                  {guest.micEnabled ? <Mic className="h-3 w-3" /> : <MicOff className="h-3 w-3" />}
                </div>

                {/* Bottom bar */}
                <div className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/85 to-transparent px-2 pt-4 pb-1.5">
                  <button
                    type="button"
                    onClick={() => onOpenUserProfile?.(guest.requesterUid)}
                    className="truncate text-[10px] font-semibold text-[#F6F7FA] hover:underline"
                  >
                    @{liveProfiles[guest.requesterUid]?.username || guest.requesterUsername}
                  </button>
                  {isMe && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={handleToggleCam}
                        aria-label="Toggle guest camera"
                        className="flex h-5 w-5 items-center justify-center rounded-full bg-[#08090C]/80 text-[#F6F7FA]"
                      >
                        {camEnabled ? <Video className="h-2.5 w-2.5" /> : <VideoOff className="h-2.5 w-2.5 text-[#EF4444]" />}
                      </button>
                      <button
                        type="button"
                        onClick={handleToggleMic}
                        aria-label="Toggle guest mic"
                        className="flex h-5 w-5 items-center justify-center rounded-full bg-[#08090C]/80 text-[#F6F7FA]"
                      >
                        {micEnabled ? <Mic className="h-2.5 w-2.5" /> : <MicOff className="h-2.5 w-2.5 text-[#EF4444]" />}
                      </button>
                      <button
                        type="button"
                        onClick={handleGuestRailAction}
                        aria-label="Leave co-host stage"
                        className="flex h-5 w-5 items-center justify-center rounded-full bg-[#EF4444] text-white"
                      >
                        <LogOut className="h-2.5 w-2.5" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Floating Heart Bursts */}
      <div className="pointer-events-none fixed right-6 bottom-44 z-30 md:right-8">
        {hearts.map((h) => (
          <Heart
            key={h.id}
            style={{ '--heart-drift': `${h.drift}px` } as React.CSSProperties}
            className="animate-float-heart absolute right-0 bottom-0 h-7 w-7 fill-[#F42A5E] text-[#F42A5E]"
          />
        ))}
      </div>

      {/* High-Value Center-Stage Gift Celebration Burst (TikTok-style) */}
      {showGiftBanners && giftHeroBurst && (
        <div
          key={giftHeroBurst.id}
          className="animate-gift-hero-burst pointer-events-none fixed top-[42%] left-1/2 z-[75] flex flex-col items-center justify-center text-center"
        >
          <div className="relative flex items-center justify-center">
            {[
              { tx: '-88px', ty: '-74px', rot: '-22deg', delay: '0ms' },
              { tx: '88px', ty: '-68px', rot: '24deg', delay: '60ms' },
              { tx: '-64px', ty: '48px', rot: '-16deg', delay: '100ms' },
              { tx: '66px', ty: '52px', rot: '18deg', delay: '140ms' },
              { tx: '0px', ty: '-104px', rot: '10deg', delay: '80ms' },
            ].map((p, idx) => (
              <span
                key={idx}
                style={
                  {
                    '--tx': p.tx,
                    '--ty': p.ty,
                    '--rot': p.rot,
                    animationDelay: p.delay,
                  } as React.CSSProperties
                }
                className="animate-gift-float-emoji absolute text-3xl drop-shadow-lg"
              >
                {giftHeroBurst.giftEmoji}
              </span>
            ))}
            <span className="text-[76px] leading-none drop-shadow-[0_12px_32px_rgba(245,158,11,0.55)]">
              {giftHeroBurst.giftEmoji}
            </span>
          </div>
          <div className="mt-2 rounded-full border border-[#F59E0B]/55 bg-[#08090C]/85 px-4 py-1.5 backdrop-blur-md">
            <p className="font-display text-sm font-bold text-[#F6F7FA]">
              {giftHeroBurst.senderName}
              <span className="mx-1.5 font-normal text-[#9CA3B2]">sent</span>
              <span className="text-[#F59E0B]">
                {giftHeroBurst.giftName}
                {giftHeroBurst.quantity > 1 ? ` ×${giftHeroBurst.quantity}` : ''}
              </span>
            </p>
            <p className="font-mono-num text-[11px] font-semibold text-[#F59E0B]/90">
              {formatNpr(giftHeroBurst.totalPriceNpr)}
            </p>
          </div>
        </div>
      )}

      {/* TikTok-Style Live Gift Combo Banners (stacked above chat) */}
      {showGiftBanners && giftBanners.length > 0 && (
        <div className="pointer-events-none fixed bottom-[296px] left-3 z-[70] flex w-[calc(100%-86px)] max-w-[300px] flex-col gap-2 md:bottom-[260px] md:left-[92px]">
          {giftBanners.map((b) => (
            <div
              key={b.key}
              className="animate-gift-banner-in flex items-center gap-2 rounded-full border border-[#F59E0B]/50 bg-gradient-to-r from-[#F42A5E]/90 via-[#12151C]/92 to-[#12151C]/75 py-1 pr-3 pl-1 shadow-[0_8px_24px_rgba(0,0,0,0.5)] backdrop-blur-md"
            >
              <Avatar
                src={b.senderPhotoUrl}
                name={b.senderName}
                size={34}
                borderClassName="border border-[#F59E0B]/70"
              />
              <div className="min-w-0 flex-1 pr-1">
                <p className="truncate text-xs font-bold leading-tight text-[#F6F7FA]">
                  {b.senderName}
                </p>
                <p className="truncate text-[10px] font-medium leading-tight text-[#F59E0B]">
                  sent {b.giftName}
                </p>
              </div>
              <span className="shrink-0 text-3xl leading-none drop-shadow">{b.giftEmoji}</span>
              <span
                key={b.pulseSeq}
                className="animate-gift-combo-pop font-display shrink-0 text-xl font-extrabold italic tracking-tight text-[#F59E0B] drop-shadow-[0_2px_8px_rgba(245,158,11,0.55)]"
              >
                ×{b.comboCount}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* RIGHT ACTION RAIL (Frameless TikTok-style column) */}
      {activeStream && !cleanScreen && (
        <div className="fixed right-3 bottom-[76px] z-30 flex flex-col items-center gap-3.5 md:right-5 md:bottom-8">
          {/* Host Avatar + follow badge */}
          <div className="relative">
            <Avatar
              src={liveProfiles[activeStream.hostUid]?.photoUrl ?? activeStream.hostPhotoUrl}
              name={
                liveProfiles[activeStream.hostUid]?.suspended
                  ? `@${(liveProfiles[activeStream.hostUid]?.username || activeStream.hostUsername).replace(/^@+/, '')}`
                  : activeStream.hostName
              }
              size={44}
              suspended={Boolean(liveProfiles[activeStream.hostUid]?.suspended)}
              borderClassName="border-2 border-white"
            />
            {!isViewingOwnStream && !isFollowingHost && (
              <button
                type="button"
                onClick={handleToggleFollow}
                aria-label="Follow host"
                className="absolute -bottom-1.5 left-1/2 flex h-5 w-5 -translate-x-1/2 items-center justify-center rounded-full bg-[#F42A5E] text-white shadow"
              >
                <Plus className="h-3 w-3 stroke-[3]" />
              </button>
            )}
          </div>

          {/* Like */}
          <button
            type="button"
            onClick={handleLike}
            aria-label="Like live stream"
            className="flex min-w-[44px] flex-col items-center gap-0.5 text-[#F6F7FA]"
          >
            <Heart
              className={`h-7 w-7 drop-shadow transition-transform duration-150 ${
                likedRecently
                  ? 'scale-125 fill-[#F42A5E] text-[#F42A5E]'
                  : 'hover:scale-110 active:scale-125'
              }`}
            />
            <span className="font-mono-num text-[11px] font-medium drop-shadow">
              {formatCompactCount(
                activeStream.likesCount +
                  (optimisticLikeBump.streamId === activeStream.id ? optimisticLikeBump.count : 0)
              )}
            </span>
          </button>

          {/* Orientation toggle */}
          <button
            type="button"
            onClick={handleToggleOrientation}
            className="flex min-w-[44px] flex-col items-center gap-0.5 text-[#F6F7FA]"
          >
            {stageOrientation === '9:16' ? (
              <RectangleHorizontal className="h-6 w-6 drop-shadow" />
            ) : (
              <RectangleVertical className="h-6 w-6 drop-shadow" />
            )}
            <span className="font-mono-num text-[10px] font-medium drop-shadow">
              {stageOrientation === '9:16' ? '16:9' : '9:16'}
            </span>
          </button>

          {/* Guests */}
          <button
            type="button"
            onClick={handleGuestRailAction}
            className="flex min-w-[44px] flex-col items-center gap-0.5 text-[#F6F7FA]"
          >
            <UserPlus
              className={`h-6 w-6 drop-shadow ${
                myGuestReq?.status === 'invited' ? 'text-[#F59E0B]' : ''
              }`}
            />
            <span className="text-[10px] font-medium drop-shadow">{viewerGuestLabel}</span>
          </button>

          {/* Chat toggle */}
          <button
            type="button"
            onClick={() => setChatVisible((v) => !v)}
            className="flex min-w-[44px] flex-col items-center gap-0.5 text-[#F6F7FA]"
          >
            <MessageSquare className={`h-6 w-6 drop-shadow ${chatVisible ? '' : 'opacity-50'}`} />
            <span className="text-[10px] font-medium drop-shadow">Chat</span>
          </button>

          {/* Gift button — STRICTLY HIDDEN when viewer is the host */}
          {!isViewingOwnStream && (
            <button
              type="button"
              onClick={() => setShowGiftSheet(true)}
              className="flex min-w-[44px] flex-col items-center gap-0.5 text-[#F59E0B]"
            >
              <GiftIcon className="h-6 w-6 drop-shadow" />
              <span className="text-[10px] font-semibold drop-shadow">Gift</span>
            </button>
          )}

          {/* Top Supporters Leaderboard */}
          <button
            type="button"
            onClick={() => setShowTopSupporters(true)}
            aria-label="Top supporters"
            className="flex min-w-[44px] flex-col items-center gap-0.5 text-[#F6F7FA]"
          >
            <Trophy
              className={`h-6 w-6 drop-shadow ${
                topSupporters.length > 0 ? 'text-[#F59E0B]' : ''
              }`}
            />
            <span className="font-mono-num text-[10px] font-medium drop-shadow">
              {topSupporters.length > 0 ? `Top ${topSupporters.length}` : 'Top'}
            </span>
          </button>

          {/* Share */}
          <button
            type="button"
            onClick={handleShare}
            className="flex min-w-[44px] flex-col items-center gap-0.5 text-[#F6F7FA]"
          >
            <Share2 className="h-6 w-6 drop-shadow" />
            <span className="text-[10px] font-medium drop-shadow">Share</span>
          </button>

          {/* Viewer Room Options */}
          {!isHostBroadcasting && (
            <button
              type="button"
              onClick={() => setShowViewerOptions(true)}
              aria-label="Room options"
              className="flex min-w-[44px] flex-col items-center gap-0.5 text-[#F6F7FA]"
            >
              <MoreHorizontal className="h-6 w-6 drop-shadow" />
              <span className="text-[10px] font-medium drop-shadow">More</span>
            </button>
          )}

          {/* Prev / Next stream switchers */}
          {!isHostBroadcasting && liveStreams.length > 1 && (
            <div className="flex flex-col items-center gap-1 pt-1">
              <button
                type="button"
                onClick={() => switchStream(-1)}
                aria-label="Previous live stream"
                className="overlay-chip flex h-9 w-9 items-center justify-center rounded-full text-[#F6F7FA]"
              >
                <ChevronUp className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => switchStream(1)}
                aria-label="Next live stream"
                className="overlay-chip flex h-9 w-9 items-center justify-center rounded-full text-[#F6F7FA]"
              >
                <ChevronDown className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* BOTTOM OVERLAY: Pinned notice + Live Chat + Comment Input */}
      {activeStream && !cleanScreen && (
        <div className="fixed bottom-[68px] left-3 z-20 flex w-[calc(100%-82px)] max-w-[380px] flex-col gap-2 md:bottom-6 md:left-[92px]">
          {activeStream.pinnedNotice && (
            <div className="overlay-chip inline-flex w-fit max-w-full items-center gap-2 rounded-full px-3 py-1 text-[11px] text-[#F6F7FA]">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#F59E0B]" />
              <span className="truncate">
                <LinkifiedText text={activeStream.pinnedNotice} tone="overlay" compact />
              </span>
            </div>
          )}

          {chatVisible && messages.length > 0 && (
            <div
              ref={chatListRef}
              className="flex max-h-[176px] flex-col justify-end gap-1.5 overflow-hidden pr-2 [mask-image:linear-gradient(to_bottom,transparent_0%,black_20%,black_100%)]"
            >
              {messages.slice(-12).map((m) => {
                const liveSender = liveProfiles[m.senderUid];
                const senderSuspended = Boolean(liveSender?.suspended);
                const senderHandle = (liveSender?.username || m.senderName || 'user').replace(/^@+/, '');
                const senderLabel = senderSuspended
                  ? `@${senderHandle}`
                  : liveSender?.displayName || m.senderName;
                const senderVerified =
                  !senderSuspended && Boolean(liveSender?.paidLive ?? m.senderPaidLive);
                const isGift = m.kind === 'gift';
                const isJoinOrLike =
                  m.kind === 'join' ||
                  m.kind === 'like' ||
                  m.text === 'joined the live' ||
                  m.text === 'liked the live';
                return (
                  <div
                    key={m.id}
                    className={`w-fit max-w-full shrink-0 rounded-[12px] px-2.5 py-1.5 text-xs leading-snug backdrop-blur-sm ${
                      isGift
                        ? 'border border-[#F59E0B]/45 bg-gradient-to-r from-[#F59E0B]/25 to-[#F42A5E]/20 text-[#F6F7FA]'
                        : isJoinOrLike
                          ? 'border border-[#EF4444]/40 bg-[#EF4444]/15 text-[#F87171]'
                          : 'bg-[#0B0D12]/55 text-[#F6F7FA]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onOpenUserProfile?.(m.senderUid)}
                      className={`mr-1.5 inline-flex items-center gap-1 font-semibold hover:underline ${
                        senderSuspended
                          ? 'font-mono-num text-[#EF4444]'
                          : isJoinOrLike
                            ? 'text-[#EF4444]'
                            : isGift
                              ? 'text-[#F6F7FA]'
                              : 'text-[#F59E0B]'
                      }`}
                    >
                      <span>{senderLabel}</span>
                      {senderVerified && <VerifiedBadge size={12} />}
                    </button>
                    <span
                      className={`break-words ${
                        isJoinOrLike
                          ? 'font-medium text-[#EF4444]'
                          : isGift
                            ? 'font-medium text-[#FDE68A]'
                            : ''
                      }`}
                    >
                      {isJoinOrLike ? (
                        m.text
                      ) : (
                        <LinkifiedText text={m.text} tone="overlay" compact />
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {/* Quick Cheer Emoji Strip */}
          {!liveCommentRestriction.blocked && (isHostBroadcasting || activeStream.chatEnabled !== false) && (
            <div className="flex items-center gap-1.5">
              {['❤️', '🔥', '👏', '😂', '✨'].map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => void handleQuickCheer(emoji)}
                  aria-label={`Send ${emoji}`}
                  className="overlay-chip flex h-8 w-8 items-center justify-center rounded-full text-sm transition-transform hover:scale-110 active:scale-95"
                >
                  {emoji}
                </button>
              ))}
            </div>
          )}

          <form onSubmit={handleSendComment} className="flex items-center gap-2">
            <input
              type="text"
              maxLength={300}
              disabled={liveCommentRestriction.blocked || (!isHostBroadcasting && activeStream.chatEnabled === false)}
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
              placeholder={
                liveCommentRestriction.blocked
                  ? liveCommentRestriction.reason
                  : !isHostBroadcasting && activeStream.chatEnabled === false
                    ? 'Chat is turned off by host'
                    : 'Add a comment…'
              }
              className="overlay-chip min-h-[42px] min-w-0 flex-1 rounded-full px-4 text-xs text-[#F6F7FA] placeholder-white/60 outline-none focus:border-[#F42A5E] disabled:border-[#EF4444]/40 disabled:text-[#9CA3B2]"
            />
            <button
              type="submit"
              disabled={liveCommentRestriction.blocked || (!isHostBroadcasting && activeStream.chatEnabled === false)}
              aria-label="Send comment"
              className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-full bg-[#F42A5E] text-white transition-colors hover:bg-[#e11f52] disabled:opacity-40"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        </div>
      )}

      {/* Overlays */}
      {showGoLiveModal && (
        <GoLiveModal
          defaultTitle={`${user.displayName}'s Live`}
          initialOrientation={stageOrientation}
          starting={isStartingLive}
          onStart={handleConfirmGoLive}
          onClose={() => setShowGoLiveModal(false)}
        />
      )}

      {showSearch && (
        <SearchLiveOverlay
          myUid={user.uid}
          streams={liveStreams}
          liveProfiles={liveProfiles}
          followingIds={followingIds}
          onSelectStream={(id) => setSelectedStreamId(id)}
          onOpenUserProfile={onOpenUserProfile}
          onToast={onToast}
          onClose={() => setShowSearch(false)}
        />
      )}

      {showGuestQueue && isHostBroadcasting && activeStream && (
        <GuestQueueOverlay
          requests={hostGuestQueue}
          acceptedCount={acceptedGuests.length}
          onAccept={async (req) => {
            try {
              await updateGuestStatus(activeStream.id, req.requesterUid, 'accepted', acceptedGuests.length);
              onToast(`@${req.requesterUsername} joined the stage.`, 'success');
            } catch (err) {
              onToast(err instanceof Error ? err.message : 'Stage is full.', 'warning');
            }
          }}
          onDecline={async (req) => {
            try {
              await updateGuestStatus(activeStream.id, req.requesterUid, 'declined', acceptedGuests.length);
            } catch {
              onToast('Could not decline request right now.', 'error');
            }
          }}
          onRemove={async (req) => {
            try {
              await updateGuestStatus(activeStream.id, req.requesterUid, 'left', acceptedGuests.length);
              void removeParticipantFromLiveRoom(activeStream.id, req.requesterUid).catch(() => {});
            } catch {
              onToast('Could not remove guest right now.', 'error');
            }
          }}
          onOpenInvite={() => {
            setShowGuestQueue(false);
            setShowInviteOverlay(true);
          }}
          onClose={() => setShowGuestQueue(false)}
        />
      )}

      {showInviteOverlay && activeStream && (
        <InviteGuestOverlay
          myUid={user.uid}
          existingGuestUids={existingInvitedSet}
          onInvite={handleInviteProfile}
          onOpenUserProfile={onOpenUserProfile}
          onClose={() => setShowInviteOverlay(false)}
        />
      )}

      {showGiftSheet && activeStream && !isViewingOwnStream && (
        <GiftSheet
          gifts={gifts}
          wallet={wallet}
          hostName={liveProfiles[activeStream.hostUid]?.displayName || activeStream.hostName}
          sendingGiftId={sendingGiftId}
          onSelectGift={(gift, qty) => {
            void handleGiftSelect(gift, qty);
          }}
          onOpenWallet={onOpenWallet}
          onClose={() => {
            if (!sendingGiftId) setShowGiftSheet(false);
          }}
        />
      )}

      {showLiveSettings && isHostBroadcasting && myActiveStream && (
        <LiveSettingsSheet
          stream={myActiveStream}
          mirrorFrontCam={mirrorFrontCam}
          saving={savingLiveSettings}
          onClose={() => {
            if (!savingLiveSettings) setShowLiveSettings(false);
          }}
          onSave={async (opts) => {
            if (onCheckContent) {
              const combined = `${opts.title} ${opts.pinnedNotice}`.trim();
              if (combined) {
                const ok = await onCheckContent('stream', combined);
                if (!ok) return;
              }
            }
            setSavingLiveSettings(true);
            try {
              setMirrorFrontCam(opts.mirrorFrontCam);
              const patch = {
                title: opts.title.slice(0, 80),
                category: opts.category,
                pinnedNotice: opts.pinnedNotice.slice(0, 140),
                chatEnabled: opts.chatEnabled,
                allowGuestRequests: opts.allowGuestRequests,
              };
              setMyActiveStream((prev) => (prev ? { ...prev, ...patch } : prev));
              await updateStreamFields(myActiveStream.id, patch);
              setShowLiveSettings(false);
              onToast('Live settings updated.', 'success');
            } catch {
              onToast('Could not save live settings.', 'error');
            } finally {
              setSavingLiveSettings(false);
            }
          }}
        />
      )}

      {showViewerOptions && activeStream && !isHostBroadcasting && (
        <ViewerOptionsSheet
          stream={activeStream}
          hostName={
            liveProfiles[activeStream.hostUid]?.suspended
              ? `@${(liveProfiles[activeStream.hostUid]?.username || activeStream.hostUsername).replace(/^@+/, '')}`
              : liveProfiles[activeStream.hostUid]?.displayName || activeStream.hostName
          }
          hostUsername={(liveProfiles[activeStream.hostUid]?.username || activeStream.hostUsername).replace(/^@+/, '')}
          hostPhotoUrl={liveProfiles[activeStream.hostUid]?.photoUrl ?? activeStream.hostPhotoUrl}
          hostPaidLive={liveProfiles[activeStream.hostUid]?.paidLive ?? activeStream.hostPaidLive}
          hostSuspended={Boolean(liveProfiles[activeStream.hostUid]?.suspended)}
          cleanScreen={cleanScreen}
          muteAudio={muteRoomAudio}
          showGiftBanners={showGiftBanners}
          onToggleCleanScreen={() => setCleanScreen((v) => !v)}
          onToggleMuteAudio={handleToggleMuteAudio}
          onToggleGiftBanners={handleToggleGiftBanners}
          onCopyLink={() => void handleCopyRoomLink()}
          onOpenHostProfile={() => onOpenUserProfile?.(activeStream.hostUid)}
          onClose={() => setShowViewerOptions(false)}
        />
      )}
      {showTopSupporters && activeStream && (
        <TopSupportersSheet
          supporters={topSupporters}
          onOpenUserProfile={(uid) => onOpenUserProfile?.(uid)}
          onClose={() => setShowTopSupporters(false)}
        />
      )}
      {showViewersSheet && activeStream && (
        <RoomViewersSheet
          viewers={activeViewers}
          totalCount={activeStream.viewerCount}
          followingIds={effectiveFollowingIds}
          followBusyUid={viewerFollowBusyUid}
          onToggleFollow={(uid, currentlyFollowing) => {
            void handleToggleViewerFollow(uid, currentlyFollowing);
          }}
          onOpenUserProfile={(uid) => onOpenUserProfile?.(uid)}
          onClose={() => setShowViewersSheet(false)}
        />
      )}
    </div>
  );
}
