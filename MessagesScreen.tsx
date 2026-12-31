import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Ban,
  Bell,
  BellOff,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  Clock3,
  Copy,
  Info,
  Loader2,
  Lock,
  MessageSquarePlus,
  MoreVertical,
  Palette,
  Pin,
  RefreshCw,
  Reply,
  Search,
  Send,
  ShieldCheck,
  SmilePlus,
  Tag,
  Trash2,
  UserRound,
  X,
} from 'lucide-react';
import { Avatar } from './Avatar';
import {
  BlockConfirmModal,
  ChatInfoSheet,
  ClearChatConfirmModal,
  DisappearingSheet,
  NicknamesSheet,
  WallpaperSheet,
} from './ChatSettingsSheets';
import { LinkifiedText } from './LinkifiedText';
import { VerifiedBadge } from './VerifiedBadge';
import { formatRelativeTime } from '../lib/constants';
import { searchPublicProfiles } from '../lib/db';
import {
  CHAT_REACTION_EMOJIS,
  TYPING_WINDOW_MS,
  blockUserAccount,
  clearConversationForMe,
  ensureConversation,
  formatActiveStatus,
  formatMessageClock,
  formatMessageDateLabel,
  getConversationId,
  getDisappearingMs,
  getWallpaperBackgroundCss,
  isConversationUnread,
  isPresenceActive,
  markConversationRead,
  mergeConversationLists,
  observeAllPresence,
  observeConversationMessages,
  observeUserBlocks,
  pinConversationMessage,
  readCachedConversations,
  sendDirectMessage,
  setConversationDisappearingMode,
  setConversationMuted,
  setConversationNickname,
  setConversationTyping,
  setConversationWallpaper,
  syncMyConversationsFromFirebase,
  toggleMessageReaction,
  unblockUserAccount,
  unsendDirectMessage,
  writeCachedConversations,
  type BlockState,
} from '../lib/messaging';
import { getSurfaceRestriction } from '../lib/moderation';
import { canMessageUser } from '../lib/privacy';
import type {
  ChatWallpaper,
  ConversationDoc,
  DirectMessage,
  DisappearingMode,
  ModerationState,
  ModerationSurface,
  PublicProfile,
  ReplyPreview,
  UserDoc,
  UserPresence,
} from '../lib/types';

interface MessagesScreenProps {
  user: UserDoc;
  conversations: ConversationDoc[];
  conversationsError?: string | null;
  onConversationsSynced?: (list: ConversationDoc[]) => void;
  onConversationsError?: (err: string | null) => void;
  liveProfiles: Record<string, PublicProfile>;
  followingIds: Set<string>;
  followerIds: Set<string>;
  moderationState: ModerationState;
  initialPeerUid?: string | null;
  onClearInitialPeer?: () => void;
  onCheckContent: (surface: ModerationSurface, text: string) => Promise<boolean>;
  onOpenUserProfile: (uid: string) => void;
  onBack?: () => void;
  onToast: (text: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

function getOtherParticipantUid(conv: ConversationDoc, myUid: string): string {
  const fromList = conv.participants.find((id) => Boolean(id) && id !== myUid);
  if (fromList) return fromList;
  if (conv.id.includes('_')) {
    return conv.id.split('_').find((id) => Boolean(id) && id !== myUid) || '';
  }
  return '';
}

function AvatarWithPresence({
  src,
  name,
  size,
  paidLive,
  active,
  suspended,
  blocked,
}: {
  src?: string;
  name: string;
  size: number;
  paidLive?: boolean;
  active: boolean;
  suspended?: boolean;
  blocked?: boolean;
}) {
  const dotSize = size >= 44 ? 'h-3.5 w-3.5 border-2' : 'h-2.5 w-2.5 border-[1.5px]';
  return (
    <div className="relative shrink-0">
      <Avatar
        src={src}
        name={name}
        size={size}
        paidLive={paidLive}
        suspended={suspended}
        blocked={blocked}
      />
      {!suspended && !blocked && (
        <span
          aria-label={active ? 'Active now' : 'Offline'}
          className={`absolute right-0 bottom-0 rounded-full border-[#0D0F14] ${dotSize} ${
            active ? 'bg-[#22C55E]' : 'bg-[#4B5563]'
          }`}
        />
      )}
    </div>
  );
}

export function MessagesScreen({
  user,
  conversations,
  conversationsError,
  onConversationsSynced,
  onConversationsError,
  liveProfiles,
  followingIds,
  followerIds,
  moderationState,
  initialPeerUid,
  onClearInitialPeer,
  onCheckContent,
  onOpenUserProfile,
  onBack,
  onToast,
}: MessagesScreenProps) {
  const [selectedConvId, setSelectedConvId] = useState<string | null>(null);
  const [selectedPeerUid, setSelectedPeerUid] = useState<string | null>(null);
  const [localConvs, setLocalConvs] = useState<Record<string, ConversationDoc>>(() => {
    const map: Record<string, ConversationDoc> = {};
    for (const c of readCachedConversations(user.uid)) {
      map[c.id] = c;
    }
    return map;
  });
  const [syncingConvs, setSyncingConvs] = useState(false);
  const [localSyncError, setLocalSyncError] = useState<string | null>(null);
  const [messages, setMessages] = useState<DirectMessage[]>([]);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const liveProfilesRef = useRef(liveProfiles);
  liveProfilesRef.current = liveProfiles;
  const selectedPeerUidRef = useRef(selectedPeerUid);
  selectedPeerUidRef.current = selectedPeerUid;
  const hasRetriedWithProfilesRef = useRef(false);
  const syncInFlightRef = useRef(false);

  const [presenceMap, setPresenceMap] = useState<Record<string, UserPresence>>({});
  const [blockState, setBlockState] = useState<BlockState>({
    blockedByMe: new Set(),
    blockedMe: new Set(),
  });
  const [nowTick, setNowTick] = useState(() => Date.now());

  const [convSearch, setConvSearch] = useState('');
  const [convFilter, setConvFilter] = useState<'all' | 'unread' | 'active'>('all');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [reactPickerMsgId, setReactPickerMsgId] = useState<string | null>(null);
  const [replyingTo, setReplyingTo] = useState<ReplyPreview | null>(null);
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);

  // Overlays & top-right 3-dot menu
  const [showNewChat, setShowNewChat] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [showNicknames, setShowNicknames] = useState(false);
  const [showWallpaper, setShowWallpaper] = useState(false);
  const [showBlockConfirm, setShowBlockConfirm] = useState(false);
  const [showDisappearing, setShowDisappearing] = useState(false);
  const [showChatInfo, setShowChatInfo] = useState(false);
  const [showClearConfirm, setShowClearConfirm] = useState(false);

  // In-chat search
  const [showMsgSearch, setShowMsgSearch] = useState(false);
  const [msgSearchQuery, setMsgSearchQuery] = useState('');
  const [msgMatchIndex, setMsgMatchIndex] = useState(0);

  // New chat search state
  const [peopleQuery, setPeopleQuery] = useState('');
  const [peopleResults, setPeopleResults] = useState<PublicProfile[]>([]);
  const [loadingPeople, setLoadingPeople] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const typingTimeoutRef = useRef<number | null>(null);
  const lastTypingWriteRef = useRef(0);
  const menuRef = useRef<HTMLDivElement | null>(null);

  // Periodic tick so "Active now" and "Typing..." expire live
  useEffect(() => {
    const t = window.setInterval(() => setNowTick(Date.now()), 5_000);
    return () => window.clearInterval(t);
  }, []);

  // Reset cached chats when signed-in account changes
  useEffect(() => {
    const map: Record<string, ConversationDoc> = {};
    for (const c of readCachedConversations(user.uid)) {
      map[c.id] = c;
    }
    setLocalConvs(map);
    hasRetriedWithProfilesRef.current = false;
  }, [user.uid]);

  const runFirebaseChatSync = useCallback(
    async (manual = false) => {
      if (!user.uid || syncInFlightRef.current) return;
      syncInFlightRef.current = true;
      setSyncingConvs(true);
      try {
        const knownPeers = Object.keys(liveProfilesRef.current).filter((id) => id !== user.uid);
        const res = await syncMyConversationsFromFirebase(user.uid, knownPeers);
        setLocalSyncError(res.error);
        onConversationsError?.(res.error);
        if (res.conversations.length > 0) {
          setLocalConvs((prev) => {
            const merged = mergeConversationLists(Object.values(prev), res.conversations);
            const next: Record<string, ConversationDoc> = {};
            for (const c of merged) next[c.id] = c;
            writeCachedConversations(user.uid, merged);
            return next;
          });
          onConversationsSynced?.(res.conversations);
          if (manual) {
            onToast(
              `Synced ${res.conversations.length} chat${res.conversations.length === 1 ? '' : 's'} from Firebase.`,
              'success'
            );
          }
        } else if (manual) {
          onToast(
            res.error || 'No recent chats found in Firebase for this account.',
            res.error ? 'error' : 'info'
          );
        }
      } finally {
        syncInFlightRef.current = false;
        setSyncingConvs(false);
      }
    },
    [user.uid, onConversationsError, onConversationsSynced, onToast]
  );

  // Actively fetch & sync recent chats from Firebase whenever Chats opens
  useEffect(() => {
    void runFirebaseChatSync(false);
  }, [runFirebaseChatSync]);

  // Presence & block subscriptions
  useEffect(() => {
    const u1 = observeAllPresence(setPresenceMap);
    const u2 = observeUserBlocks(user.uid, setBlockState);
    return () => {
      u1();
      u2();
    };
  }, [user.uid]);

  // Close 3-dot menu on outside click
  useEffect(() => {
    if (!showMenu) return;
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setShowMenu(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showMenu]);

  // Open direct conversation immediately when navigated from a user profile
  useEffect(() => {
    if (!initialPeerUid || initialPeerUid === user.uid) return;
    let active = true;
    const optimisticConvId = getConversationId(user.uid, initialPeerUid);
    setSelectedPeerUid(initialPeerUid);
    setSelectedConvId(optimisticConvId);
    setShowMenu(false);
    setLocalConvs((prev) => {
      if (prev[optimisticConvId]) return prev;
      const now = Date.now();
      const next: Record<string, ConversationDoc> = {
        ...prev,
        [optimisticConvId]: {
          id: optimisticConvId,
          participants: [user.uid, initialPeerUid].sort(),
          lastMessageText: '',
          lastMessageSenderUid: '',
          lastMessageAtMs: 0,
          lastReadAtMs: { [user.uid]: now },
          typingAtMs: {},
          nicknames: {},
          mutedBy: {},
          clearedAtMs: {},
          disappearingMode: 'off',
          pinnedMessage: null,
          wallpaper: { type: 'preset', value: 'obsidian' },
          updatedAtMs: now,
        },
      };
      writeCachedConversations(
        user.uid,
        Object.values(next).sort(
          (a, b) =>
            Math.max(b.lastMessageAtMs, b.updatedAtMs) -
            Math.max(a.lastMessageAtMs, a.updatedAtMs)
        )
      );
      return next;
    });
    void ensureConversation(user.uid, initialPeerUid)
      .then((convId) => {
        if (active) {
          setSelectedConvId(convId);
          onClearInitialPeer?.();
        }
      })
      .catch(() => {
        if (active) {
          onToast('Could not sync conversation right now.', 'warning');
          onClearInitialPeer?.();
        }
      });
    return () => {
      active = false;
    };
  }, [initialPeerUid, user.uid, onClearInitialPeer, onToast]);

  // New chat directory search
  useEffect(() => {
    if (!showNewChat) return;
    let active = true;
    setLoadingPeople(true);
    const t = window.setTimeout(async () => {
      try {
        const list = await searchPublicProfiles(peopleQuery, user.uid);
        if (active) setPeopleResults(list);
      } catch {
        if (active) setPeopleResults([]);
      } finally {
        if (active) setLoadingPeople(false);
      }
    }, 200);
    return () => {
      active = false;
      window.clearTimeout(t);
    };
  }, [showNewChat, peopleQuery, user.uid]);

  const upsertLocalConv = useCallback(
    (convId: string, otherUid: string, patch?: Partial<ConversationDoc>) => {
      const now = Date.now();
      setLocalConvs((prev) => {
        const existing = prev[convId] || conversations.find((c) => c.id === convId);
        const nextEntry: ConversationDoc = {
          id: convId,
          participants: existing?.participants?.length
            ? existing.participants
            : [user.uid, otherUid].sort(),
          lastMessageText: patch?.lastMessageText ?? existing?.lastMessageText ?? '',
          lastMessageSenderUid:
            patch?.lastMessageSenderUid ?? existing?.lastMessageSenderUid ?? '',
          lastMessageAtMs: patch?.lastMessageAtMs ?? existing?.lastMessageAtMs ?? 0,
          lastReadAtMs: patch?.lastReadAtMs ?? existing?.lastReadAtMs ?? { [user.uid]: now },
          typingAtMs: patch?.typingAtMs ?? existing?.typingAtMs ?? {},
          nicknames: patch?.nicknames ?? existing?.nicknames ?? {},
          mutedBy: patch?.mutedBy ?? existing?.mutedBy ?? {},
          clearedAtMs: patch?.clearedAtMs ?? existing?.clearedAtMs ?? {},
          disappearingMode: patch?.disappearingMode ?? existing?.disappearingMode ?? 'off',
          pinnedMessage: patch?.pinnedMessage ?? existing?.pinnedMessage ?? null,
          wallpaper: patch?.wallpaper ?? existing?.wallpaper ?? { type: 'preset', value: 'obsidian' },
          updatedAtMs: patch?.updatedAtMs ?? Math.max(existing?.updatedAtMs || 0, now),
        };
        const next = { ...prev, [convId]: nextEntry };
        writeCachedConversations(
          user.uid,
          Object.values(next).sort(
            (a, b) =>
              Math.max(b.lastMessageAtMs, b.updatedAtMs) -
              Math.max(a.lastMessageAtMs, a.updatedAtMs)
          )
        );
        return next;
      });
    },
    [conversations, user.uid]
  );

  const allConversations = useMemo<ConversationDoc[]>(
    () => mergeConversationLists(Object.values(localConvs), conversations),
    [conversations, localConvs]
  );

  // Once public profiles arrive, run one fallback sync if we still have zero chats loaded
  useEffect(() => {
    if (
      hasRetriedWithProfilesRef.current ||
      allConversations.length > 0 ||
      Object.keys(liveProfiles).length <= 1
    ) {
      return;
    }
    hasRetriedWithProfilesRef.current = true;
    void runFirebaseChatSync(false);
  }, [liveProfiles, allConversations.length, runFirebaseChatSync]);

  const activeConv = useMemo<ConversationDoc | null>(() => {
    const found = allConversations.find((c) => c.id === selectedConvId);
    if (found) return found;
    if (!selectedConvId || !selectedPeerUid) return null;
    return {
      id: selectedConvId,
      participants: [user.uid, selectedPeerUid].sort(),
      lastMessageText: '',
      lastMessageSenderUid: '',
      lastMessageAtMs: 0,
      lastReadAtMs: {},
      typingAtMs: {},
      nicknames: {},
      mutedBy: {},
      clearedAtMs: {},
      disappearingMode: 'off',
      pinnedMessage: null,
      wallpaper: { type: 'preset', value: 'obsidian' },
      updatedAtMs: 0,
    };
  }, [allConversations, selectedConvId, selectedPeerUid, user.uid]);

  const peerUid = useMemo(() => {
    if (selectedPeerUid && selectedPeerUid !== user.uid) return selectedPeerUid;
    if (!activeConv) return null;
    return getOtherParticipantUid(activeConv, user.uid) || null;
  }, [selectedPeerUid, activeConv, user.uid]);

  const peerProfile = peerUid ? liveProfiles[peerUid] : undefined;
  const blockedByMe = Boolean(peerUid && blockState.blockedByMe.has(peerUid));
  const blockedMe = Boolean(peerUid && blockState.blockedMe.has(peerUid));
  const isBlocked = blockedByMe || blockedMe;
  const peerSuspended = !blockedMe && Boolean(peerProfile?.suspended);
  const peerDefaultName = blockedMe ? 'TapCast User' : peerProfile?.displayName || 'Creator';
  const peerUsername = blockedMe
    ? ''
    : (peerProfile?.username || (peerUid ? `user_${peerUid.slice(0, 6)}` : '')).replace(/^@+/, '');
  const peerPhotoUrl = blockedMe ? '' : peerProfile?.photoUrl || '';
  const peerVerified = !blockedMe && !peerSuspended && Boolean(peerProfile?.paidLive);
  const peerNickname = blockedMe ? '' : (peerUid && activeConv?.nicknames[peerUid]) || '';
  const myNickname = activeConv?.nicknames[user.uid] || '';
  const peerDisplayName = blockedMe
    ? 'TapCast User'
    : peerSuspended
      ? `@${peerUsername}`
      : peerNickname || peerDefaultName;
  const myDisplayName = myNickname || user.displayName;

  const peerPresence = peerUid ? presenceMap[peerUid] : undefined;
  const peerActive = !blockedMe && !peerSuspended && isPresenceActive(peerPresence, nowTick);
  const peerTyping = Boolean(
    !blockedMe &&
      !peerSuspended &&
      peerUid &&
      activeConv &&
      nowTick - (activeConv.typingAtMs[peerUid] || 0) < TYPING_WINDOW_MS
  );
  const peerLastReadMs = (peerUid && activeConv?.lastReadAtMs[peerUid]) || 0;

  const dmAccess = peerUid
    ? canMessageUser({
        myUid: user.uid,
        targetUid: peerUid,
        profile: peerProfile,
        followingIds,
        followerIds,
        blockState,
      })
    : { allowed: false, reason: '' };

  const myClearedAtMs = activeConv?.clearedAtMs?.[user.uid] || 0;
  const disappearingMode: DisappearingMode = activeConv?.disappearingMode || 'off';
  const disappearingMs = getDisappearingMs(disappearingMode);

  const messageRestriction = getSurfaceRestriction(moderationState, 'message', nowTick);

  // Observe selected conversation messages
  useEffect(() => {
    if (!selectedConvId) {
      setMessages([]);
      setReplyingTo(null);
      return;
    }
    setLoadingMsgs(true);
    setReactPickerMsgId(null);
    setReplyingTo(null);
    setShowMsgSearch(false);
    setMsgSearchQuery('');
    setMsgMatchIndex(0);
    const unsub = observeConversationMessages(selectedConvId, (list) => {
      setMessages(list);
      setLoadingMsgs(false);
      // Keep the Recent Chats preview synced with the newest message in this thread
      let latest: DirectMessage | null = null;
      for (let i = list.length - 1; i >= 0; i -= 1) {
        if (list[i].kind !== 'system') {
          latest = list[i];
          break;
        }
      }
      if (!latest) return;
      const otherId =
        selectedPeerUidRef.current ||
        (selectedConvId.includes('_')
          ? selectedConvId.split('_').find((id) => Boolean(id) && id !== user.uid) || ''
          : '');
      const previewText = latest.unsent ? 'Message unsent' : latest.text.slice(0, 140);
      setLocalConvs((prev) => {
        const cur = prev[selectedConvId];
        if (
          cur &&
          cur.lastMessageText &&
          cur.lastMessageAtMs >= latest.createdAtMs
        ) {
          return prev;
        }
        const nextEntry: ConversationDoc = {
          id: selectedConvId,
          participants: cur?.participants?.length
            ? cur.participants
            : otherId
              ? [user.uid, otherId].sort()
              : [user.uid],
          lastMessageText: previewText,
          lastMessageSenderUid: latest.senderUid,
          lastMessageAtMs: Math.max(cur?.lastMessageAtMs || 0, latest.createdAtMs),
          lastReadAtMs: cur?.lastReadAtMs || {},
          typingAtMs: cur?.typingAtMs || {},
          nicknames: cur?.nicknames || {},
          mutedBy: cur?.mutedBy || {},
          clearedAtMs: cur?.clearedAtMs || {},
          disappearingMode: cur?.disappearingMode || 'off',
          pinnedMessage: cur?.pinnedMessage || null,
          wallpaper: cur?.wallpaper || { type: 'preset', value: 'obsidian' },
          updatedAtMs: Math.max(cur?.updatedAtMs || 0, latest.createdAtMs),
        };
        const merged = mergeConversationLists(Object.values(prev), [nextEntry]);
        const next: Record<string, ConversationDoc> = {};
        for (const c of merged) next[c.id] = c;
        writeCachedConversations(user.uid, merged);
        return next;
      });
    });
    return unsub;
  }, [selectedConvId, user.uid]);

  // Mark conversation as read whenever opened or new message arrives
  useEffect(() => {
    if (!selectedConvId || !activeConv) return;
    const latestMs = activeConv.lastMessageAtMs || messages[messages.length - 1]?.createdAtMs || 0;
    const myRead = activeConv.lastReadAtMs[user.uid] || 0;
    if (latestMs > myRead && activeConv.lastMessageSenderUid !== user.uid) {
      void markConversationRead(selectedConvId, user.uid, Math.max(Date.now(), latestMs));
    }
  }, [selectedConvId, activeConv?.lastMessageAtMs, activeConv?.lastMessageSenderUid, activeConv?.lastReadAtMs, messages.length, user.uid]);

  // Scroll to bottom on new message or typing indicator
  useEffect(() => {
    if (selectedConvId && !loadingMsgs) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [selectedConvId, messages.length, peerTyping, loadingMsgs]);

  // Clear typing indicator when leaving conversation
  useEffect(() => {
    return () => {
      if (typingTimeoutRef.current) window.clearTimeout(typingTimeoutRef.current);
      if (selectedConvId) {
        void setConversationTyping(selectedConvId, user.uid, false);
      }
    };
  }, [selectedConvId, user.uid]);

  const totalUnreadCount = useMemo(
    () =>
      allConversations.filter((c) => isConversationUnread(c, user.uid) && selectedConvId !== c.id).length,
    [allConversations, user.uid, selectedConvId]
  );

  const activeConvCount = useMemo(
    () =>
      allConversations.filter((c) => {
        const other = getOtherParticipantUid(c, user.uid);
        const prof = liveProfiles[other];
        return (
          !blockState.blockedMe.has(other) &&
          !prof?.suspended &&
          isPresenceActive(presenceMap[other], nowTick)
        );
      }).length,
    [allConversations, user.uid, liveProfiles, blockState.blockedMe, presenceMap, nowTick]
  );

  const filteredConversations = useMemo(() => {
    const q = convSearch.trim().toLowerCase().replace(/^@/, '');
    return allConversations.filter((c) => {
      const other = getOtherParticipantUid(c, user.uid);
      const prof = liveProfiles[other];
      if (convFilter === 'unread') {
        if (!isConversationUnread(c, user.uid) || selectedConvId === c.id) return false;
      } else if (convFilter === 'active') {
        const isAct =
          !blockState.blockedMe.has(other) &&
          !prof?.suspended &&
          isPresenceActive(presenceMap[other], nowTick);
        if (!isAct) return false;
      }
      if (!q) return true;
      const nick = (c.nicknames[other] || '').toLowerCase();
      const name = (prof?.displayName || '').toLowerCase();
      const handle = (prof?.username || '').toLowerCase();
      return (
        nick.includes(q) ||
        name.includes(q) ||
        handle.includes(q) ||
        c.lastMessageText.toLowerCase().includes(q)
      );
    });
  }, [
    allConversations,
    convSearch,
    convFilter,
    selectedConvId,
    user.uid,
    liveProfiles,
    blockState.blockedMe,
    presenceMap,
    nowTick,
  ]);

  const visibleMessages = useMemo(() => {
    return messages.filter((m) => {
      if (myClearedAtMs > 0 && m.createdAtMs <= myClearedAtMs) return false;
      if (disappearingMs > 0 && m.kind === 'text' && nowTick - m.createdAtMs >= disappearingMs) {
        return false;
      }
      return true;
    });
  }, [messages, myClearedAtMs, disappearingMs, nowTick]);

  const msgSearchMatches = useMemo(() => {
    const q = msgSearchQuery.trim().toLowerCase();
    if (!q) return [] as string[];
    return visibleMessages
      .filter((m) => m.kind === 'text' && !m.unsent && m.text.toLowerCase().includes(q))
      .map((m) => m.id);
  }, [visibleMessages, msgSearchQuery]);

  // Last own text message ID for rendering Seen/Sent receipt cleanly
  const lastOwnMsgId = useMemo(() => {
    for (let i = visibleMessages.length - 1; i >= 0; i -= 1) {
      if (visibleMessages[i].kind === 'text' && visibleMessages[i].senderUid === user.uid) {
        return visibleMessages[i].id;
      }
    }
    return null;
  }, [visibleMessages, user.uid]);

  const handleDraftChange = (val: string) => {
    setDraft(val);
    if (!selectedConvId || isBlocked || messageRestriction.blocked) return;
    const now = Date.now();
    if (val.trim().length > 0) {
      if (now - lastTypingWriteRef.current > 1800) {
        lastTypingWriteRef.current = now;
        void setConversationTyping(selectedConvId, user.uid, true);
      }
      if (typingTimeoutRef.current) window.clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = window.setTimeout(() => {
        void setConversationTyping(selectedConvId, user.uid, false);
      }, 3200);
    } else if (lastTypingWriteRef.current > 0) {
      lastTypingWriteRef.current = 0;
      void setConversationTyping(selectedConvId, user.uid, false);
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedConvId || !peerUid || sending) return;
    if (!dmAccess.allowed) {
      onToast(dmAccess.reason || 'You cannot message this user.', 'warning');
      return;
    }
    if (messageRestriction.blocked) {
      onToast(messageRestriction.reason, 'error');
      return;
    }
    const clean = draft.trim();
    if (!clean) return;

    // Run strict explicit-word moderation before sending
    const allowed = await onCheckContent('message', clean);
    if (!allowed) return;

    setSending(true);
    try {
      const sentMsg = await sendDirectMessage(
        selectedConvId,
        user.uid,
        peerUid,
        clean,
        undefined,
        replyingTo
      );
      upsertLocalConv(selectedConvId, peerUid, {
        lastMessageText: clean.slice(0, 140),
        lastMessageSenderUid: sentMsg.senderUid,
        lastMessageAtMs: sentMsg.createdAtMs,
        updatedAtMs: sentMsg.createdAtMs,
        lastReadAtMs: {
          ...(activeConv?.lastReadAtMs || {}),
          [user.uid]: sentMsg.createdAtMs,
        },
      });
      setDraft('');
      setReplyingTo(null);
      lastTypingWriteRef.current = 0;
      if (typingTimeoutRef.current) window.clearTimeout(typingTimeoutRef.current);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not send message.', 'error');
    } finally {
      setSending(false);
    }
  };

  const scrollToMessage = (messageId: string) => {
    const el = document.getElementById(`dm-msg-${messageId}`);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlightedMsgId(messageId);
    window.setTimeout(() => {
      setHighlightedMsgId((cur) => (cur === messageId ? null : cur));
    }, 1600);
  };

  const handleCopyMsg = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onToast('Message copied', 'success');
    } catch {
      onToast('Could not copy message.', 'error');
    }
  };

  const handleUnsendMsg = async (msg: DirectMessage) => {
    if (!selectedConvId || msg.senderUid !== user.uid || msg.unsent) return;
    const isLatest = messages[messages.length - 1]?.id === msg.id;
    try {
      await unsendDirectMessage(selectedConvId, msg.id, isLatest);
      if (activeConv?.pinnedMessage?.id === msg.id) {
        await pinConversationMessage(selectedConvId, user.uid, myDisplayName, null).catch(() => {});
      }
      onToast('Message unsent.', 'info');
    } catch {
      onToast('Could not unsend message.', 'error');
    }
  };

  const handlePinToggle = async (msg: DirectMessage | null) => {
    if (!selectedConvId) return;
    try {
      const next = msg && activeConv?.pinnedMessage?.id === msg.id ? null : msg;
      await pinConversationMessage(selectedConvId, user.uid, myDisplayName, next);
      onToast(next ? 'Message pinned.' : 'Message unpinned.', 'info');
    } catch {
      onToast('Could not update pin.', 'error');
    }
  };

  const handleToggleMute = async () => {
    if (!selectedConvId || !activeConv) return;
    const currentlyMuted = Boolean(activeConv.mutedBy?.[user.uid]);
    try {
      await setConversationMuted(selectedConvId, user.uid, !currentlyMuted);
      onToast(!currentlyMuted ? 'Chat muted.' : 'Chat unmuted.', 'info');
    } catch {
      onToast('Could not update mute setting.', 'error');
    }
  };

  const handleStartChatWith = async (targetUid: string) => {
    const access = canMessageUser({
      myUid: user.uid,
      targetUid,
      profile: liveProfiles[targetUid],
      followingIds,
      followerIds,
      blockState,
    });
    if (!access.allowed) {
      onToast(access.reason || 'You cannot message this user.', 'warning');
      return;
    }
    const optimisticConvId = getConversationId(user.uid, targetUid);
    upsertLocalConv(optimisticConvId, targetUid);
    setSelectedPeerUid(targetUid);
    setSelectedConvId(optimisticConvId);
    setShowNewChat(false);
    setPeopleQuery('');
    setShowMenu(false);
    try {
      const convId = await ensureConversation(user.uid, targetUid);
      setSelectedConvId(convId);
    } catch {
      onToast('Could not sync chat right now. You can still try sending a message.', 'warning');
    }
  };

  const handleSaveNickname = async (
    targetUid: string,
    targetDefaultName: string,
    nickname: string
  ): Promise<boolean> => {
    if (!selectedConvId) return false;
    if (nickname) {
      const allowed = await onCheckContent('profile', nickname);
      if (!allowed) return false;
    }
    try {
      await setConversationNickname(
        selectedConvId,
        user.uid,
        myDisplayName,
        targetUid,
        targetDefaultName,
        nickname
      );
      onToast(nickname ? 'Nickname updated.' : 'Nickname reset.', 'success');
      return true;
    } catch {
      onToast('Could not update nickname.', 'error');
      return false;
    }
  };

  const handleWallpaperChange = async (wallpaper: ChatWallpaper, label?: string) => {
    if (!selectedConvId) return;
    try {
      await setConversationWallpaper(selectedConvId, user.uid, myDisplayName, wallpaper, label);
      onToast('Chat wallpaper updated.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not change wallpaper.', 'error');
    }
  };

  const handleBlockToggle = async () => {
    if (!peerUid) return;
    try {
      if (blockedByMe) {
        await unblockUserAccount(user.uid, peerUid);
        onToast(`Unblocked ${peerDisplayName}.`, 'info');
      } else {
        await blockUserAccount(user.uid, peerUid);
        onToast(`Blocked ${peerDisplayName}.`, 'warning');
      }
    } catch {
      onToast('Could not update block status.', 'error');
    }
  };

  const handleDisappearingChange = async (mode: DisappearingMode) => {
    if (!selectedConvId) return;
    try {
      await setConversationDisappearingMode(selectedConvId, user.uid, myDisplayName, mode);
      onToast(
        mode === 'off'
          ? 'Disappearing messages turned off.'
          : `Disappearing messages set to ${mode === '24h' ? '24 hours' : '7 days'}.`,
        'info'
      );
    } catch {
      onToast('Could not update disappearing messages.', 'error');
    }
  };

  const handleClearChat = async () => {
    if (!selectedConvId) return;
    try {
      await clearConversationForMe(selectedConvId, user.uid);
      setReplyingTo(null);
      setShowMsgSearch(false);
      setMsgSearchQuery('');
      onToast('Chat cleared for you.', 'info');
    } catch {
      onToast('Could not clear chat.', 'error');
    }
  };

  const jumpToSearchMatch = (idx: number) => {
    if (msgSearchMatches.length === 0) return;
    const wrapped = (idx + msgSearchMatches.length) % msgSearchMatches.length;
    setMsgMatchIndex(wrapped);
    scrollToMessage(msgSearchMatches[wrapped]);
  };

  const isMuted = Boolean(activeConv?.mutedBy?.[user.uid]);
  const wallpaperStyle = getWallpaperBackgroundCss(activeConv?.wallpaper);

  return (
    <div className="flex h-full w-full overflow-hidden bg-[#0D0F14] text-[#F6F7FA]">
      {/* LEFT PANE: CONVERSATION LIST */}
      <aside
        className={`${
          selectedConvId ? 'hidden min-[700px]:flex' : 'flex'
        } h-full w-full shrink-0 flex-col border-r border-[#222733] bg-[#0D0F14] pb-16 min-[700px]:w-[320px] min-[700px]:pb-0`}
      >
        <header className="flex items-center justify-between gap-2 border-b border-[#222733] px-4 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                aria-label="Go back"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#222733] bg-[#12151C] text-[#F6F7FA] hover:bg-[#181C25] min-[700px]:hidden"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="font-display text-xl font-bold tracking-tight text-[#F6F7FA]">
                  Messages
                </h1>
                {totalUnreadCount > 0 && (
                  <span className="font-mono-num rounded-full bg-[#F42A5E] px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">
                    {totalUnreadCount > 99 ? '99+' : totalUnreadCount}
                  </span>
                )}
              </div>
              <p className="truncate text-[11px] text-[#9CA3B2]">
                {activeConvCount > 0 ? `${activeConvCount} active now` : 'Direct creator chats'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void runFirebaseChatSync(true)}
              disabled={syncingConvs}
              aria-label="Sync recent chats from Firebase"
              title="Sync chats from Firebase"
              className="flex h-10 w-10 items-center justify-center rounded-full border border-[#222733] bg-[#12151C] text-[#9CA3B2] transition-colors hover:bg-[#181C25] hover:text-[#F6F7FA] disabled:opacity-60"
            >
              <RefreshCw className={`h-4 w-4 ${syncingConvs ? 'animate-spin text-[#F42A5E]' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => setShowNewChat(true)}
              aria-label="New message"
              className="flex h-10 w-10 items-center justify-center rounded-full bg-[#F42A5E] text-white transition-colors hover:bg-[#e11f52]"
            >
              <MessageSquarePlus className="h-4.5 w-4.5" />
            </button>
          </div>
        </header>

        <div className="space-y-2.5 p-3 pb-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#636B7D]" />
            <input
              type="text"
              value={convSearch}
              onChange={(e) => setConvSearch(e.target.value)}
              placeholder="Search chats…"
              className="min-h-[40px] w-full rounded-full border border-[#222733] bg-[#12151C] pr-3 pl-9 text-xs text-[#F6F7FA] placeholder-[#636B7D] outline-none focus:border-[#F42A5E]"
            />
          </div>
          <div className="flex items-center gap-1.5">
            {([
              { id: 'all', label: 'All' },
              { id: 'unread', label: totalUnreadCount > 0 ? `Unread (${totalUnreadCount})` : 'Unread' },
              { id: 'active', label: activeConvCount > 0 ? `Active (${activeConvCount})` : 'Active' },
            ] as const).map((chip) => (
              <button
                key={chip.id}
                type="button"
                onClick={() => setConvFilter(chip.id)}
                className={`min-h-[28px] rounded-full px-3 text-[11px] font-semibold transition-colors ${
                  convFilter === chip.id
                    ? 'bg-[#F42A5E] text-white'
                    : 'border border-[#222733] bg-[#12151C] text-[#9CA3B2] hover:text-[#F6F7FA]'
                }`}
              >
                {chip.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-2 pb-4">
          {(localSyncError || conversationsError) && (
            <div className="mx-1 mb-2 flex items-start justify-between gap-2 rounded-[10px] border border-[#EF4444]/35 bg-[#EF4444]/10 px-3 py-2 text-[11px] text-[#FCA5A5]">
              <span className="leading-snug">{localSyncError || conversationsError}</span>
              <button
                type="button"
                onClick={() => void runFirebaseChatSync(true)}
                className="shrink-0 font-semibold text-white underline underline-offset-2"
              >
                Retry
              </button>
            </div>
          )}
          {syncingConvs && allConversations.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 px-4 py-12 text-center">
              <Loader2 className="h-5 w-5 animate-spin text-[#F42A5E]" />
              <p className="text-xs text-[#9CA3B2]">Syncing recent chats from Firebase…</p>
            </div>
          ) : filteredConversations.length === 0 ? (
            <div className="px-4 py-12 text-center">
              <p className="text-sm font-semibold text-[#F6F7FA]">
                {convSearch.trim()
                  ? 'No matching chats'
                  : convFilter === 'unread'
                    ? 'All caught up!'
                    : convFilter === 'active'
                      ? 'No one active right now'
                      : 'No conversations yet'}
              </p>
              <p className="mt-1 text-xs text-[#9CA3B2]">
                {localSyncError || conversationsError
                  ? 'Tap Retry above or start a new chat below.'
                  : 'Tap Sync to refresh from Firebase or start a new chat.'}
              </p>
              <div className="mt-4 flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => void runFirebaseChatSync(true)}
                  disabled={syncingConvs}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-[#303746] bg-[#12151C] px-4 text-xs font-semibold text-[#F6F7FA] hover:bg-[#181C25] disabled:opacity-60"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${syncingConvs ? 'animate-spin' : ''}`} />
                  <span>Sync</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowNewChat(true)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full bg-[#F42A5E] px-5 text-xs font-semibold text-white hover:bg-[#e11f52]"
                >
                  <MessageSquarePlus className="h-4 w-4" />
                  <span>Start Chat</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-1">
              {filteredConversations.map((c) => {
                const other = getOtherParticipantUid(c, user.uid);
                const prof = liveProfiles[other];
                const otherBlockedMe = blockState.blockedMe.has(other);
                const otherSuspended = !otherBlockedMe && Boolean(prof?.suspended);
                const otherHandle = otherBlockedMe
                  ? ''
                  : (prof?.username || `user_${other.slice(0, 6)}`).replace(/^@+/, '');
                const name = otherBlockedMe
                  ? 'TapCast User'
                  : otherSuspended
                    ? `@${otherHandle}`
                    : c.nicknames[other] || prof?.displayName || 'Creator';
                const photo = otherBlockedMe ? '' : prof?.photoUrl || '';
                const verified = !otherBlockedMe && !otherSuspended && Boolean(prof?.paidLive);
                const active =
                  !otherBlockedMe && !otherSuspended && isPresenceActive(presenceMap[other], nowTick);
                const typing =
                  !otherBlockedMe &&
                  !otherSuspended &&
                  nowTick - (c.typingAtMs[other] || 0) < TYPING_WINDOW_MS;
                const unread = isConversationUnread(c, user.uid) && selectedConvId !== c.id;
                const selected = selectedConvId === c.id;
                const otherBlocked = blockState.blockedByMe.has(other);
                const clearedByMe = (c.clearedAtMs?.[user.uid] || 0) >= (c.lastMessageAtMs || 0) && (c.clearedAtMs?.[user.uid] || 0) > 0;

                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setSelectedConvId(c.id);
                      setSelectedPeerUid(other || null);
                      setShowMenu(false);
                    }}
                    className={`flex w-full items-center gap-3 rounded-[12px] px-3 py-2.5 text-left transition-colors ${
                      selected ? 'bg-[#181C25] ring-1 ring-[#303746]' : 'hover:bg-[#12151C]'
                    }`}
                  >
                    <AvatarWithPresence
                      src={photo}
                      name={name}
                      size={44}
                      paidLive={verified}
                      active={active && !otherBlocked && !otherBlockedMe}
                      suspended={otherSuspended}
                      blocked={otherBlockedMe}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1">
                          <p
                            className={`truncate font-display text-sm font-semibold ${
                              otherSuspended
                                ? 'font-mono-num text-[#EF4444]'
                                : otherBlockedMe
                                  ? 'text-[#9CA3B2]'
                                  : 'text-[#F6F7FA]'
                            }`}
                          >
                            {name}
                          </p>
                          {verified && <VerifiedBadge size={13} />}
                          {c.disappearingMode && c.disappearingMode !== 'off' && (
                            <Clock3 className="h-3 w-3 shrink-0 text-[#F59E0B]" aria-label="Disappearing messages" />
                          )}
                          {c.mutedBy?.[user.uid] && (
                            <BellOff className="h-3 w-3 shrink-0 text-[#636B7D]" aria-label="Muted" />
                          )}
                        </div>
                        <span className="shrink-0 text-[10px] text-[#636B7D]">
                          {c.lastMessageAtMs && !clearedByMe ? formatRelativeTime(c.lastMessageAtMs) : ''}
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center justify-between gap-2">
                        <p
                          className={`truncate text-xs ${
                            otherSuspended
                              ? 'text-[#EF4444]/85'
                              : typing
                                ? 'font-medium text-[#F42A5E]'
                                : unread
                                  ? 'font-semibold text-[#F6F7FA]'
                                  : 'text-[#9CA3B2]'
                          }`}
                        >
                          {otherBlockedMe
                            ? 'Unavailable'
                            : otherSuspended
                              ? 'Account Suspended'
                              : otherBlocked
                                ? 'Blocked'
                                : typing
                                  ? 'Typing…'
                                  : clearedByMe
                                    ? 'Chat cleared'
                                    : c.lastMessageText
                                      ? `${c.lastMessageSenderUid === user.uid ? 'You: ' : ''}${c.lastMessageText}`
                                      : 'No messages yet'}
                        </p>
                        {unread && (
                          <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#F42A5E]" />
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </aside>

      {/* RIGHT PANE: ACTIVE CHAT */}
      <section
        className={`${
          selectedConvId ? 'flex' : 'hidden min-[700px]:flex'
        } relative h-full min-w-0 flex-1 flex-col bg-[#0A0C10] pb-14 min-[700px]:pb-0`}
      >
        {!activeConv || !peerUid ? (
          <div className="flex h-full flex-col items-center justify-center px-6 text-center">
            <div className="flex h-16 w-16 items-center justify-center rounded-full border border-[#222733] bg-[#12151C]">
              <MessageSquarePlus className="h-7 w-7 text-[#F42A5E]" />
            </div>
            <h2 className="mt-4 font-display text-lg font-semibold text-[#F6F7FA]">
              Your TapCast Messages
            </h2>
            <p className="mt-1.5 max-w-xs text-sm text-[#9CA3B2]">
              Select a conversation or start a new chat with any creator. Customize nicknames, wallpapers, and reactions anytime.
            </p>
            <button
              type="button"
              onClick={() => setShowNewChat(true)}
              className="mt-5 inline-flex min-h-[44px] items-center gap-2 rounded-full bg-[#F42A5E] px-6 text-sm font-semibold text-white hover:bg-[#e11f52]"
            >
              <MessageSquarePlus className="h-4 w-4" />
              <span>New Message</span>
            </button>
          </div>
        ) : (
          <>
            {/* CHAT HEADER with top-right 3-dot button */}
            <header className="relative z-20 flex items-center justify-between gap-3 border-b border-[#222733] bg-[#0D0F14]/95 px-3 py-2.5 backdrop-blur-md md:px-4">
              <div className="flex min-w-0 items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedConvId(null);
                    setSelectedPeerUid(null);
                    setShowMenu(false);
                  }}
                  aria-label="Back to chats"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#F6F7FA] hover:bg-[#181C25] min-[700px]:hidden"
                >
                  <ArrowLeft className="h-4.5 w-4.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onOpenUserProfile(peerUid)}
                  className="flex min-w-0 items-center gap-2.5 text-left"
                >
                  <AvatarWithPresence
                    src={peerPhotoUrl}
                    name={peerDisplayName}
                    size={38}
                    paidLive={peerVerified}
                    active={peerActive && !isBlocked}
                    suspended={peerSuspended}
                    blocked={blockedMe}
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1">
                      <p
                        className={`truncate font-display text-sm font-semibold hover:underline ${
                          peerSuspended
                            ? 'font-mono-num text-[#EF4444]'
                            : blockedMe
                              ? 'text-[#9CA3B2]'
                              : 'text-[#F6F7FA]'
                        }`}
                      >
                        {peerDisplayName}
                      </p>
                      {peerVerified && <VerifiedBadge size={13} />}
                      {disappearingMode !== 'off' && (
                        <span
                          title={`Disappearing messages: ${disappearingMode}`}
                          className="ml-0.5 inline-flex items-center gap-0.5 rounded-full bg-[#F59E0B]/15 px-1.5 py-0.5 text-[9px] font-semibold text-[#F59E0B]"
                        >
                          <Clock3 className="h-2.5 w-2.5" />
                          {disappearingMode}
                        </span>
                      )}
                    </div>
                    <p
                      className={`truncate text-[11px] font-medium ${
                        peerSuspended
                          ? 'text-[#EF4444]/90'
                          : peerTyping
                            ? 'text-[#F42A5E]'
                            : peerActive && !isBlocked
                              ? 'text-[#22C55E]'
                              : 'text-[#9CA3B2]'
                      }`}
                    >
                      {peerSuspended
                        ? 'Account Suspended'
                        : isBlocked
                          ? blockedByMe
                            ? 'Blocked by you'
                            : 'Unavailable'
                          : peerTyping
                            ? 'Typing…'
                            : peerNickname
                              ? `@${peerUsername} · ${formatActiveStatus(peerPresence, nowTick)}`
                              : formatActiveStatus(peerPresence, nowTick)}
                    </p>
                  </div>
                </button>
              </div>

              {/* TOP-RIGHT CORNER 3-DOT MENU BUTTON */}
              <div className="relative" ref={menuRef}>
                <button
                  type="button"
                  onClick={() => setShowMenu((v) => !v)}
                  aria-label="Chat options"
                  className="flex h-10 w-10 items-center justify-center rounded-full text-[#F6F7FA] transition-colors hover:bg-[#181C25]"
                >
                  <MoreVertical className="h-5 w-5" />
                </button>

                {showMenu && (
                  <div className="animate-sheet-up absolute top-11 right-0 z-50 w-56 overflow-hidden rounded-[12px] border border-[#303746] bg-[#12151C] py-1.5 shadow-2xl">
                    <button
                      type="button"
                      onClick={() => {
                        setShowMenu(false);
                        setShowMsgSearch(true);
                      }}
                      className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-xs font-medium text-[#F6F7FA] hover:bg-[#181C25]"
                    >
                      <Search className="h-4 w-4 text-[#9CA3B2]" />
                      <span>Search in chat</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowMenu(false);
                        setShowNicknames(true);
                      }}
                      className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-xs font-medium text-[#F6F7FA] hover:bg-[#181C25]"
                    >
                      <Tag className="h-4 w-4 text-[#F59E0B]" />
                      <span>Nicknames</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowMenu(false);
                        setShowWallpaper(true);
                      }}
                      className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-xs font-medium text-[#F6F7FA] hover:bg-[#181C25]"
                    >
                      <Palette className="h-4 w-4 text-[#38BDF8]" />
                      <span>Change wallpaper</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowMenu(false);
                        setShowDisappearing(true);
                      }}
                      className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-xs font-medium text-[#F6F7FA] hover:bg-[#181C25]"
                    >
                      <span className="flex items-center gap-3">
                        <Clock3 className="h-4 w-4 text-[#F59E0B]" />
                        <span>Disappearing messages</span>
                      </span>
                      {disappearingMode !== 'off' && (
                        <span className="text-[10px] font-semibold text-[#F59E0B]">
                          {disappearingMode}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowMenu(false);
                        void handleToggleMute();
                      }}
                      className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-xs font-medium text-[#F6F7FA] hover:bg-[#181C25]"
                    >
                      {isMuted ? (
                        <Bell className="h-4 w-4 text-[#22C55E]" />
                      ) : (
                        <BellOff className="h-4 w-4 text-[#9CA3B2]" />
                      )}
                      <span>{isMuted ? 'Unmute notifications' : 'Mute notifications'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowMenu(false);
                        setShowChatInfo(true);
                      }}
                      className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-xs font-medium text-[#F6F7FA] hover:bg-[#181C25]"
                    >
                      <Info className="h-4 w-4 text-[#38BDF8]" />
                      <span>Chat info</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowMenu(false);
                        onOpenUserProfile(peerUid);
                      }}
                      className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-xs font-medium text-[#F6F7FA] hover:bg-[#181C25]"
                    >
                      <UserRound className="h-4 w-4 text-[#9CA3B2]" />
                      <span>View profile</span>
                    </button>
                    <div className="my-1 border-t border-[#222733]" />
                    <button
                      type="button"
                      onClick={() => {
                        setShowMenu(false);
                        setShowClearConfirm(true);
                      }}
                      className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-xs font-medium text-[#F59E0B] hover:bg-[#181C25]"
                    >
                      <Trash2 className="h-4 w-4" />
                      <span>Clear chat</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowMenu(false);
                        setShowBlockConfirm(true);
                      }}
                      className={`flex w-full items-center gap-3 px-4 py-2.5 text-left text-xs font-semibold hover:bg-[#181C25] ${
                        blockedByMe ? 'text-[#22C55E]' : 'text-[#EF4444]'
                      }`}
                    >
                      {blockedByMe ? (
                        <ShieldCheck className="h-4 w-4" />
                      ) : (
                        <Ban className="h-4 w-4" />
                      )}
                      <span>{blockedByMe ? 'Unblock user' : 'Block user'}</span>
                    </button>
                  </div>
                )}
              </div>
            </header>

            {/* INLINE SEARCH-IN-CHAT BAR */}
            {showMsgSearch && (
              <div className="relative z-10 flex items-center gap-2 border-b border-[#222733] bg-[#12151C] px-3 py-2 md:px-4">
                <Search className="h-4 w-4 shrink-0 text-[#636B7D]" />
                <input
                  type="text"
                  autoFocus
                  value={msgSearchQuery}
                  onChange={(e) => {
                    const v = e.target.value;
                    setMsgSearchQuery(v);
                    setMsgMatchIndex(0);
                    const q = v.trim().toLowerCase();
                    if (q) {
                      const first = visibleMessages.find(
                        (m) => m.kind === 'text' && !m.unsent && m.text.toLowerCase().includes(q)
                      );
                      if (first) scrollToMessage(first.id);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && msgSearchMatches.length > 0) {
                      e.preventDefault();
                      jumpToSearchMatch(e.shiftKey ? msgMatchIndex - 1 : msgMatchIndex + 1);
                    } else if (e.key === 'Escape') {
                      setShowMsgSearch(false);
                      setMsgSearchQuery('');
                    }
                  }}
                  placeholder="Find a message…"
                  className="min-h-[34px] min-w-0 flex-1 bg-transparent text-xs text-[#F6F7FA] placeholder-[#636B7D] outline-none"
                />
                {msgSearchQuery.trim() && (
                  <span className="font-mono-num shrink-0 text-[11px] text-[#9CA3B2]">
                    {msgSearchMatches.length > 0
                      ? `${msgMatchIndex + 1}/${msgSearchMatches.length}`
                      : '0/0'}
                  </span>
                )}
                <button
                  type="button"
                  disabled={msgSearchMatches.length === 0}
                  onClick={() => jumpToSearchMatch(msgMatchIndex - 1)}
                  aria-label="Previous match"
                  className="flex h-7 w-7 items-center justify-center rounded-full text-[#9CA3B2] hover:bg-[#181C25] hover:text-[#F6F7FA] disabled:opacity-35"
                >
                  <ChevronUp className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={msgSearchMatches.length === 0}
                  onClick={() => jumpToSearchMatch(msgMatchIndex + 1)}
                  aria-label="Next match"
                  className="flex h-7 w-7 items-center justify-center rounded-full text-[#9CA3B2] hover:bg-[#181C25] hover:text-[#F6F7FA] disabled:opacity-35"
                >
                  <ChevronDown className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowMsgSearch(false);
                    setMsgSearchQuery('');
                    setMsgMatchIndex(0);
                  }}
                  aria-label="Close search"
                  className="flex h-7 w-7 items-center justify-center rounded-full text-[#9CA3B2] hover:bg-[#181C25] hover:text-[#F6F7FA]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}

            {/* SLIM PINNED MESSAGE BAR */}
            {activeConv.pinnedMessage && (
              <div className="relative z-10 flex items-center gap-2 border-b border-[#222733] bg-[#12151C]/95 px-3 py-2 backdrop-blur-md md:px-4">
                <Pin className="h-3.5 w-3.5 shrink-0 text-[#F59E0B]" />
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => scrollToMessage(activeConv.pinnedMessage!.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      scrollToMessage(activeConv.pinnedMessage!.id);
                    }
                  }}
                  className="min-w-0 flex-1 cursor-pointer text-left"
                >
                  <p className="text-[10px] font-semibold text-[#F59E0B]">Pinned message</p>
                  <p className="truncate text-xs text-[#F6F7FA]">
                    <LinkifiedText text={activeConv.pinnedMessage.text} tone="dark" compact />
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handlePinToggle(null)}
                  aria-label="Unpin message"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[#9CA3B2] hover:bg-[#181C25] hover:text-[#F6F7FA]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {/* MESSAGES AREA with customizable wallpaper */}
            <div
              className="relative flex-1 overflow-y-auto px-3 py-4 md:px-5"
              style={{
                backgroundImage: wallpaperStyle.backgroundImage,
                backgroundColor: wallpaperStyle.backgroundColor,
                backgroundSize: wallpaperStyle.backgroundSize,
                backgroundPosition: wallpaperStyle.backgroundPosition,
              }}
              onClick={() => {
                if (reactPickerMsgId) setReactPickerMsgId(null);
              }}
            >
              {/* Soft readability scrim over custom image wallpapers */}
              {wallpaperStyle.isCustomImage && (
                <div className="pointer-events-none absolute inset-0 bg-[#08090C]/55" aria-hidden="true" />
              )}

              <div className="relative z-10 mx-auto flex max-w-3xl flex-col gap-1">
                {loadingMsgs ? (
                  <div className="flex items-center justify-center py-20 text-[#9CA3B2]">
                    <Loader2 className="h-5 w-5 animate-spin" />
                  </div>
                ) : visibleMessages.length === 0 ? (
                  <div className="my-10 flex flex-col items-center justify-center text-center">
                    <AvatarWithPresence
                      src={peerPhotoUrl}
                      name={peerDisplayName}
                      size={64}
                      paidLive={peerVerified}
                      active={peerActive && !isBlocked}
                      suspended={peerSuspended}
                      blocked={blockedMe}
                    />
                    <p
                      className={`mt-3 font-display text-base font-semibold ${
                        peerSuspended
                          ? 'font-mono-num text-[#EF4444]'
                          : blockedMe
                            ? 'text-[#9CA3B2]'
                            : 'text-[#F6F7FA]'
                      }`}
                    >
                      {peerDisplayName}
                    </p>
                    <p className="text-xs text-[#9CA3B2]">
                      {blockedMe
                        ? 'Unavailable'
                        : peerSuspended
                          ? 'Account Suspended'
                          : `@${peerUsername}`}
                    </p>
                    <p className="mt-2 rounded-full bg-[#0D0F14]/80 px-3.5 py-1.5 text-xs text-[#9CA3B2] backdrop-blur-sm">
                      {blockedMe
                        ? 'You cannot message this user.'
                        : peerSuspended
                          ? 'This account is suspended.'
                          : myClearedAtMs > 0
                            ? 'Chat cleared. Send a message to start fresh.'
                            : 'Say hi to start your conversation.'}
                    </p>
                    {!blockedMe && !blockedByMe && !peerSuspended && !messageRestriction.blocked && dmAccess.allowed && (
                      <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                        {['Hey! 👋', 'Loved your live!', "What's up?"].map((icebreaker) => (
                          <button
                            key={icebreaker}
                            type="button"
                            onClick={() => handleDraftChange(icebreaker)}
                            className="min-h-[34px] rounded-full border border-[#303746] bg-[#12151C]/90 px-3.5 text-xs font-medium text-[#F6F7FA] backdrop-blur-sm transition-colors hover:border-[#F42A5E] hover:bg-[#181C25]"
                          >
                            {icebreaker}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  visibleMessages.map((msg, idx) => {
                    const prev = visibleMessages[idx - 1];
                    const next = visibleMessages[idx + 1];
                    const dateLabel = formatMessageDateLabel(msg.createdAtMs);
                    const prevDateLabel = prev ? formatMessageDateLabel(prev.createdAtMs) : '';
                    const showDate = dateLabel && dateLabel !== prevDateLabel;
                    const isSearchMatch = msgSearchMatches.includes(msg.id);

                    if (msg.kind === 'system') {
                      return (
                        <div key={msg.id}>
                          {showDate && (
                            <div className="my-3 flex justify-center">
                              <span className="rounded-full bg-[#0D0F14]/80 px-3 py-1 text-[10px] font-semibold text-[#9CA3B2] backdrop-blur-sm">
                                {dateLabel}
                              </span>
                            </div>
                          )}
                          <div className="my-2 flex justify-center">
                            <span className="rounded-full bg-[#0D0F14]/75 px-3 py-1 text-center text-[11px] text-[#9CA3B2] backdrop-blur-sm">
                              {msg.text}
                            </span>
                          </div>
                        </div>
                      );
                    }

                    const isMine = msg.senderUid === user.uid;
                    const sameSenderPrev =
                      prev && prev.kind === 'text' && prev.senderUid === msg.senderUid && !showDate;
                    const sameSenderNext =
                      next &&
                      next.kind === 'text' &&
                      next.senderUid === msg.senderUid &&
                      formatMessageDateLabel(next.createdAtMs) === dateLabel;

                    const activeReactions = Object.entries(msg.reactions || {}).filter(
                      ([, emoji]) => Boolean(emoji)
                    );
                    const reactionCounts = new Map<string, number>();
                    for (const [, emoji] of activeReactions) {
                      reactionCounts.set(emoji, (reactionCounts.get(emoji) || 0) + 1);
                    }
                    const myReaction = msg.reactions?.[user.uid] || '';
                    const isLastOwn = msg.id === lastOwnMsgId;
                    const isSeen = isLastOwn && peerLastReadMs >= msg.createdAtMs;

                    return (
                      <div key={msg.id}>
                        {showDate && (
                          <div className="my-3 flex justify-center">
                            <span className="rounded-full bg-[#0D0F14]/80 px-3 py-1 text-[10px] font-semibold text-[#9CA3B2] backdrop-blur-sm">
                              {dateLabel}
                            </span>
                          </div>
                        )}

                        <div
                          id={`dm-msg-${msg.id}`}
                          className={`group flex items-end gap-2 rounded-[12px] transition-colors ${
                            highlightedMsgId === msg.id
                              ? 'bg-[#F59E0B]/20 ring-1 ring-[#F59E0B]/60'
                              : isSearchMatch
                                ? 'bg-[#F59E0B]/10 ring-1 ring-[#F59E0B]/30'
                                : ''
                          } ${isMine ? 'justify-end' : 'justify-start'} ${sameSenderPrev ? 'mt-0.5' : 'mt-2.5'}`}
                        >
                          {!isMine && (
                            <div className="w-7 shrink-0">
                              {!sameSenderNext && (
                                <Avatar
                                  src={peerPhotoUrl}
                                  name={peerDisplayName}
                                  size={26}
                                  paidLive={peerVerified}
                                  suspended={peerSuspended}
                                  blocked={blockedMe}
                                />
                              )}
                            </div>
                          )}

                          <div
                            className={`relative flex max-w-[78%] flex-col sm:max-w-[68%] ${
                              isMine ? 'items-end' : 'items-start'
                            }`}
                          >
                            {/* Quick emoji reaction & action bar */}
                            {reactPickerMsgId === msg.id && !msg.unsent && (
                              <div
                                onClick={(e) => e.stopPropagation()}
                                className={`animate-sheet-up absolute -top-11 z-30 flex items-center gap-0.5 rounded-full border border-[#303746] bg-[#12151C]/98 px-2 py-1 shadow-xl backdrop-blur-md ${
                                  isMine ? 'right-0' : 'left-0'
                                }`}
                              >
                                {CHAT_REACTION_EMOJIS.map((emoji) => (
                                  <button
                                    key={emoji}
                                    type="button"
                                    onClick={() => {
                                      setReactPickerMsgId(null);
                                      void toggleMessageReaction(
                                        selectedConvId!,
                                        msg.id,
                                        user.uid,
                                        emoji,
                                        myReaction
                                      ).catch(() => onToast('Could not add reaction.', 'error'));
                                    }}
                                    className={`flex h-7 w-7 items-center justify-center rounded-full text-base transition-transform hover:scale-125 ${
                                      myReaction === emoji ? 'bg-[#F42A5E]/25' : ''
                                    }`}
                                  >
                                    {emoji}
                                  </button>
                                ))}
                                <span className="mx-1 h-4 w-px bg-[#303746]" />
                                <button
                                  type="button"
                                  aria-label="Reply"
                                  title="Reply"
                                  onClick={() => {
                                    setReactPickerMsgId(null);
                                    setReplyingTo({
                                      id: msg.id,
                                      senderUid: msg.senderUid,
                                      text: msg.text.slice(0, 140),
                                    });
                                  }}
                                  className="flex h-7 w-7 items-center justify-center rounded-full text-[#9CA3B2] hover:bg-[#181C25] hover:text-[#F6F7FA]"
                                >
                                  <Reply className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  aria-label="Copy message"
                                  title="Copy"
                                  onClick={() => {
                                    setReactPickerMsgId(null);
                                    void handleCopyMsg(msg.text);
                                  }}
                                  className="flex h-7 w-7 items-center justify-center rounded-full text-[#9CA3B2] hover:bg-[#181C25] hover:text-[#F6F7FA]"
                                >
                                  <Copy className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  aria-label={activeConv.pinnedMessage?.id === msg.id ? 'Unpin message' : 'Pin message'}
                                  title={activeConv.pinnedMessage?.id === msg.id ? 'Unpin' : 'Pin'}
                                  onClick={() => {
                                    setReactPickerMsgId(null);
                                    void handlePinToggle(msg);
                                  }}
                                  className={`flex h-7 w-7 items-center justify-center rounded-full hover:bg-[#181C25] ${
                                    activeConv.pinnedMessage?.id === msg.id
                                      ? 'text-[#F59E0B]'
                                      : 'text-[#9CA3B2] hover:text-[#F59E0B]'
                                  }`}
                                >
                                  <Pin className="h-3.5 w-3.5" />
                                </button>
                                {isMine && (
                                  <button
                                    type="button"
                                    aria-label="Unsend message"
                                    title="Unsend"
                                    onClick={() => {
                                      setReactPickerMsgId(null);
                                      void handleUnsendMsg(msg);
                                    }}
                                    className="flex h-7 w-7 items-center justify-center rounded-full text-[#9CA3B2] hover:bg-[#EF4444]/15 hover:text-[#EF4444]"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                            )}

                            <div className={`flex items-center gap-1.5 ${isMine ? 'flex-row-reverse' : 'flex-row'}`}>
                              <div
                                onClick={(e) => {
                                  if (msg.unsent) return;
                                  e.stopPropagation();
                                  setReactPickerMsgId((cur) => (cur === msg.id ? null : msg.id));
                                }}
                                className={`rounded-[16px] px-3.5 py-2 text-sm leading-snug shadow-sm ${
                                  msg.unsent
                                    ? 'border border-[#303746]/70 bg-[#12151C]/75 text-xs italic text-[#9CA3B2]'
                                    : isMine
                                      ? 'cursor-pointer rounded-br-[4px] bg-[#F42A5E] text-white'
                                      : 'cursor-pointer rounded-bl-[4px] border border-white/10 bg-[#181C25]/92 text-[#F6F7FA] backdrop-blur-sm'
                                }`}
                              >
                                {!msg.unsent && msg.replyTo && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      scrollToMessage(msg.replyTo!.id);
                                    }}
                                    className={`mb-1.5 block w-full rounded-[8px] border-l-2 px-2 py-1 text-left text-[11px] leading-tight ${
                                      isMine
                                        ? 'border-white/70 bg-black/20 text-white/90'
                                        : 'border-[#F42A5E] bg-[#0D0F14]/70 text-[#9CA3B2]'
                                    }`}
                                  >
                                    <span className="block text-[10px] font-semibold">
                                      {msg.replyTo.senderUid === user.uid ? 'You' : peerDisplayName}
                                    </span>
                                    <span className="line-clamp-1">{msg.replyTo.text}</span>
                                  </button>
                                )}
                                <p className="whitespace-pre-wrap break-words">
                                  {msg.unsent ? (
                                    msg.text
                                  ) : (
                                    <LinkifiedText
                                      text={msg.text}
                                      tone={isMine ? 'pink' : 'dark'}
                                    />
                                  )}
                                </p>
                              </div>

                              {!msg.unsent && (
                                <button
                                  type="button"
                                  aria-label="Message actions"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setReactPickerMsgId((cur) => (cur === msg.id ? null : msg.id));
                                  }}
                                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#0D0F14]/70 text-[#9CA3B2] opacity-0 transition-opacity group-hover:opacity-100 hover:text-[#F6F7FA] max-sm:opacity-60"
                                >
                                  <SmilePlus className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>

                            {/* Reaction chips */}
                            {reactionCounts.size > 0 && (
                              <div
                                className={`-mt-1.5 z-10 flex flex-wrap gap-1 ${
                                  isMine ? 'justify-end pr-1' : 'justify-start pl-1'
                                }`}
                              >
                                {Array.from(reactionCounts.entries()).map(([emoji, count]) => (
                                  <button
                                    key={emoji}
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void toggleMessageReaction(
                                        selectedConvId!,
                                        msg.id,
                                        user.uid,
                                        emoji,
                                        myReaction
                                      ).catch(() => {});
                                    }}
                                    className={`inline-flex items-center gap-0.5 rounded-full border px-1.5 py-0.5 text-[11px] shadow-sm ${
                                      myReaction === emoji
                                        ? 'border-[#F42A5E]/60 bg-[#F42A5E]/20 text-white'
                                        : 'border-[#303746] bg-[#12151C]/95 text-[#F6F7FA]'
                                    }`}
                                  >
                                    <span>{emoji}</span>
                                    {count > 1 && (
                                      <span className="font-mono-num text-[10px]">{count}</span>
                                    )}
                                  </button>
                                ))}
                              </div>
                            )}

                            {/* Timestamp + Seen indicator */}
                            {(!sameSenderNext || isLastOwn) && (
                              <div className="mt-1 flex items-center gap-1 px-1 text-[10px] text-[#9CA3B2] drop-shadow">
                                <span>{formatMessageClock(msg.createdAtMs)}</span>
                                {isLastOwn && (
                                  <span
                                    className={`inline-flex items-center gap-0.5 font-medium ${
                                      isSeen ? 'text-[#22C55E]' : 'text-[#9CA3B2]'
                                    }`}
                                  >
                                    ·
                                    {isSeen ? (
                                      <>
                                        <CheckCheck className="h-3 w-3" />
                                        <span>Seen</span>
                                      </>
                                    ) : (
                                      <>
                                        <Check className="h-3 w-3" />
                                        <span>Sent</span>
                                      </>
                                    )}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}

                {/* Animated Typing Indicator Bubble */}
                {peerTyping && !isBlocked && (
                  <div className="mt-2.5 flex items-end gap-2">
                    <Avatar
                      src={peerPhotoUrl}
                      name={peerDisplayName}
                      size={26}
                      paidLive={peerVerified}
                    />
                    <div className="flex items-center gap-1 rounded-[16px] rounded-bl-[4px] border border-white/10 bg-[#181C25]/92 px-3.5 py-2.5 backdrop-blur-sm">
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-[#9CA3B2] [animation-delay:-0.25s]" />
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-[#9CA3B2] [animation-delay:-0.1s]" />
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-[#9CA3B2]" />
                    </div>
                  </div>
                )}

                <div ref={messagesEndRef} />
              </div>
            </div>

            {/* COMPOSER / LOCKED STATE */}
            <div className="relative z-20 border-t border-[#222733] bg-[#0D0F14] px-3 py-2.5 md:px-4">
              {peerSuspended ? (
                <div className="flex items-center justify-center gap-2 rounded-[12px] border border-[#EF4444]/40 bg-[#1A0D10] px-4 py-3 text-xs font-medium text-[#EF4444]">
                  <Ban className="h-4 w-4 shrink-0" />
                  <span>This account is suspended. Messaging is disabled.</span>
                </div>
              ) : messageRestriction.blocked ? (
                <div className="flex items-center gap-2.5 rounded-[12px] border border-[#EF4444]/40 bg-[#EF4444]/10 px-4 py-3 text-xs text-[#EF4444]">
                  <Lock className="h-4 w-4 shrink-0" />
                  <span>{messageRestriction.reason}</span>
                </div>
              ) : blockedByMe ? (
                <div className="flex items-center justify-between gap-3 rounded-[12px] border border-[#303746] bg-[#12151C] px-4 py-2.5">
                  <p className="text-xs text-[#9CA3B2]">
                    You blocked {peerDisplayName}. Unblock to continue chatting.
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowBlockConfirm(true)}
                    className="shrink-0 rounded-full bg-[#22C55E]/15 px-3.5 py-1.5 text-xs font-semibold text-[#22C55E] hover:bg-[#22C55E]/25"
                  >
                    Unblock
                  </button>
                </div>
              ) : blockedMe ? (
                <div className="rounded-[12px] border border-[#222733] bg-[#12151C] px-4 py-3 text-center text-xs text-[#9CA3B2]">
                  You cannot send messages to this account right now.
                </div>
              ) : !dmAccess.allowed ? (
                <div className="flex items-center justify-center gap-2 rounded-[12px] border border-[#222733] bg-[#12151C] px-4 py-3 text-center text-xs text-[#9CA3B2]">
                  <Lock className="h-3.5 w-3.5 shrink-0 text-[#F59E0B]" />
                  <span>{dmAccess.reason}</span>
                </div>
              ) : (
                <div className="mx-auto max-w-3xl space-y-2">
                  {replyingTo && (
                    <div className="flex items-center gap-2 rounded-[10px] border border-[#303746] bg-[#12151C] px-3 py-2">
                      <Reply className="h-3.5 w-3.5 shrink-0 text-[#F42A5E]" />
                      <div className="min-w-0 flex-1 border-l-2 border-[#F42A5E] pl-2">
                        <p className="text-[10px] font-semibold text-[#F42A5E]">
                          Replying to {replyingTo.senderUid === user.uid ? 'yourself' : peerDisplayName}
                        </p>
                        <p className="truncate text-xs text-[#9CA3B2]">{replyingTo.text}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setReplyingTo(null)}
                        aria-label="Cancel reply"
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[#9CA3B2] hover:bg-[#181C25] hover:text-[#F6F7FA]"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                  <form onSubmit={handleSend} className="flex items-center gap-2">
                    <input
                      type="text"
                      maxLength={1200}
                      value={draft}
                      onChange={(e) => handleDraftChange(e.target.value)}
                      placeholder={`Message ${peerDisplayName}…`}
                      className="min-h-[44px] min-w-0 flex-1 rounded-full border border-[#222733] bg-[#12151C] px-4 text-sm text-[#F6F7FA] placeholder-[#636B7D] outline-none focus:border-[#F42A5E]"
                    />
                    <button
                      type="submit"
                      disabled={!draft.trim() || sending}
                      aria-label="Send message"
                      className="flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-full bg-[#F42A5E] text-white transition-colors hover:bg-[#e11f52] disabled:opacity-40"
                    >
                      {sending ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Send className="h-4 w-4" />
                      )}
                    </button>
                  </form>
                </div>
              )}
            </div>
          </>
        )}
      </section>

      {/* NEW MESSAGE CREATOR PICKER */}
      {showNewChat && (
        <div
          className="fixed inset-0 z-[110] flex items-end justify-center bg-[#08090C]/80 backdrop-blur-sm sm:items-center sm:p-4"
          onClick={() => setShowNewChat(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="animate-sheet-up flex max-h-[82vh] w-full max-w-md flex-col overflow-hidden rounded-t-[20px] border border-[#222733] bg-[#12151C] sm:rounded-[16px]"
          >
            <div className="flex items-center justify-between border-b border-[#222733] px-5 py-4">
              <h2 className="font-display text-base font-semibold text-[#F6F7FA]">New Message</h2>
              <button
                type="button"
                onClick={() => setShowNewChat(false)}
                aria-label="Close"
                className="flex h-9 w-9 items-center justify-center rounded-full text-[#9CA3B2] hover:bg-[#181C25] hover:text-[#F6F7FA]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="p-4">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[#636B7D]" />
                <input
                  type="text"
                  autoFocus
                  value={peopleQuery}
                  onChange={(e) => setPeopleQuery(e.target.value)}
                  placeholder="Search creators by name or @username…"
                  className="min-h-[42px] w-full rounded-full border border-[#222733] bg-[#0D0F14] pr-4 pl-10 text-sm text-[#F6F7FA] placeholder-[#636B7D] outline-none focus:border-[#F42A5E]"
                />
              </div>
            </div>
            <div className="flex-1 overflow-y-auto px-2 pb-4">
              {loadingPeople ? (
                <div className="flex items-center justify-center py-12 text-[#9CA3B2]">
                  <Loader2 className="h-5 w-5 animate-spin" />
                </div>
              ) : peopleResults.length === 0 ? (
                <p className="py-12 text-center text-xs text-[#636B7D]">No matching creators found.</p>
              ) : (
                <div className="space-y-1">
                  {peopleResults.map((p) => {
                    const pBlockedMe = blockState.blockedMe.has(p.uid);
                    const isSusp = !pBlockedMe && Boolean(p.suspended);
                    const access = canMessageUser({
                      myUid: user.uid,
                      targetUid: p.uid,
                      profile: p,
                      followingIds,
                      followerIds,
                      blockState,
                    });
                    const active =
                      !pBlockedMe && !isSusp && isPresenceActive(presenceMap[p.uid], nowTick);
                    return (
                      <button
                        key={p.uid}
                        type="button"
                        disabled={!access.allowed}
                        onClick={() => void handleStartChatWith(p.uid)}
                        className="flex w-full items-center gap-3 rounded-[10px] px-3 py-2.5 text-left hover:bg-[#181C25] disabled:cursor-not-allowed disabled:opacity-65"
                      >
                        <AvatarWithPresence
                          src={pBlockedMe ? '' : p.photoUrl}
                          name={pBlockedMe ? 'TapCast User' : isSusp ? `@${p.username}` : p.displayName}
                          size={40}
                          paidLive={!pBlockedMe && !isSusp && p.paidLive}
                          active={active}
                          suspended={isSusp}
                          blocked={pBlockedMe}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1">
                            <p
                              className={`truncate text-sm font-semibold ${
                                isSusp
                                  ? 'font-mono-num text-[#EF4444]'
                                  : pBlockedMe
                                    ? 'text-[#9CA3B2]'
                                    : 'text-[#F6F7FA]'
                              }`}
                            >
                              {pBlockedMe ? 'TapCast User' : isSusp ? `@${p.username}` : p.displayName}
                            </p>
                            {!pBlockedMe && !isSusp && p.paidLive && <VerifiedBadge size={13} />}
                          </div>
                          <p className={`truncate text-xs ${isSusp ? 'text-[#EF4444]/85' : 'text-[#9CA3B2]'}`}>
                            {pBlockedMe
                              ? 'Unavailable'
                              : isSusp
                                ? 'Account Suspended'
                                : !access.allowed
                                  ? access.reason
                                  : `@${p.username} · ${formatActiveStatus(presenceMap[p.uid], nowTick)}`}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* SETTINGS SHEETS (TRIGGERED BY TOP-RIGHT 3-DOT MENU) */}
      {showNicknames && activeConv && peerUid && (
        <NicknamesSheet
          myUid={user.uid}
          myDefaultName={user.displayName}
          myCurrentNickname={myNickname}
          myPhotoUrl={user.photoUrl}
          peerUid={peerUid}
          peerDefaultName={peerSuspended ? `@${peerUsername}` : peerDefaultName}
          peerCurrentNickname={peerNickname}
          peerPhotoUrl={peerPhotoUrl}
          onSaveNickname={handleSaveNickname}
          onClose={() => setShowNicknames(false)}
        />
      )}

      {showWallpaper && activeConv && (
        <WallpaperSheet
          current={activeConv.wallpaper}
          onSelect={handleWallpaperChange}
          onError={(msg) => onToast(msg, 'error')}
          onClose={() => setShowWallpaper(false)}
        />
      )}

      {showDisappearing && activeConv && (
        <DisappearingSheet
          current={disappearingMode}
          onSelect={handleDisappearingChange}
          onClose={() => setShowDisappearing(false)}
        />
      )}

      {showChatInfo && activeConv && peerUid && (
        <ChatInfoSheet
          peerName={peerDisplayName}
          peerUsername={peerUsername}
          peerPhotoUrl={peerPhotoUrl}
          peerVerified={peerVerified}
          peerSuspended={peerSuspended}
          statusText={
            isBlocked
              ? blockedByMe
                ? 'Blocked by you'
                : 'Unavailable'
              : formatActiveStatus(peerPresence, nowTick)
          }
          wallpaper={activeConv.wallpaper}
          disappearingMode={disappearingMode}
          isMuted={isMuted}
          pinnedMessage={activeConv.pinnedMessage ?? null}
          messages={visibleMessages}
          onOpenProfile={() => onOpenUserProfile(peerUid)}
          onJumpToMessage={scrollToMessage}
          onClose={() => setShowChatInfo(false)}
        />
      )}

      {showClearConfirm && activeConv && (
        <ClearChatConfirmModal
          peerName={peerDisplayName}
          onConfirm={handleClearChat}
          onClose={() => setShowClearConfirm(false)}
        />
      )}

      {showBlockConfirm && peerUid && (
        <BlockConfirmModal
          peerName={peerDisplayName}
          isBlocked={blockedByMe}
          onConfirm={handleBlockToggle}
          onClose={() => setShowBlockConfirm(false)}
        />
      )}
    </div>
  );
}
