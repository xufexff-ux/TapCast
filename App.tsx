import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { LayoutGrid, Loader2, MessageCircle, Radio, UserRound, Wallet } from 'lucide-react';
import { AuthScreen } from './components/AuthScreen';
import { FeedScreen } from './components/FeedScreen';
import { LiveStageScreen } from './components/LiveStageScreen';
import { MessagesScreen } from './components/MessagesScreen';
import { AccountSuspendedScreen, ModerationAlertModal } from './components/ModerationAlertModal';
import { ProfileScreen } from './components/ProfileScreen';
import { ToastHost, type ToastMessage, type ToastTone } from './components/ToastHost';
import { UserAgreementModal } from './components/UserAgreementModal';
import { UserProfileModal } from './components/UserProfileModal';
import { WalletScreen } from './components/WalletScreen';
import {
  acceptTerms,
  endAllMyLiveStreams,
  ensureUserInitialized,
  observeAllPublicProfiles,
  observeMyFollowerIds,
  observeMyFollowingIds,
  observeMyNotifications,
  observeUserDoc,
  observeWallet,
} from './lib/db';
import { auth } from './lib/firebase';
import {
  isConversationUnread,
  mergeConversationLists,
  observeMyConversations,
  observeUserBlocks,
  startPresenceHeartbeat,
  type BlockState,
} from './lib/messaging';
import {
  createEmptyModerationState,
  detectExplicitLanguage,
  getSurfaceRestriction,
  observeModerationState,
  recordExplicitStrike,
} from './lib/moderation';
import type {
  AppNotification,
  ConversationDoc,
  ModerationAlertPayload,
  ModerationState,
  ModerationSurface,
  PublicProfile,
  TabId,
  UserDoc,
  WalletDoc,
} from './lib/types';

function parseStreamIdFromPath(pathname: string): string | null {
  const match = pathname.match(/^\/live\/([^/?#]+)/);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

export default function App() {
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [userDoc, setUserDoc] = useState<UserDoc | null>(null);
  const [initError, setInitError] = useState<string>('');
  const [initRetryKey, setInitRetryKey] = useState(0);
  const [wallet, setWallet] = useState<WalletDoc>({
    uid: '',
    availableBalanceNpr: 0,
    creatorEarningsNpr: 0,
  });

  const [activeTab, setActiveTab] = useState<TabId>('live');
  const [tabHistory, setTabHistory] = useState<TabId[]>([]);
  const [isBroadcasting, setIsBroadcasting] = useState(false);
  const [liveProfiles, setLiveProfiles] = useState<Record<string, PublicProfile>>({});
  const [followingIds, setFollowingIds] = useState<Set<string>>(() => new Set());
  const [followerIds, setFollowerIds] = useState<Set<string>>(() => new Set());
  const [blockState, setBlockState] = useState<BlockState>(() => ({
    blockedByMe: new Set(),
    blockedMe: new Set(),
  }));
  const [openProfileStack, setOpenProfileStack] = useState<string[]>([]);
  const [jumpToHostUid, setJumpToHostUid] = useState<string | null>(null);
  const [messagePeerUid, setMessagePeerUid] = useState<string | null>(null);
  const [conversations, setConversations] = useState<ConversationDoc[]>([]);
  const [conversationsError, setConversationsError] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [moderationState, setModerationState] = useState<ModerationState>(() =>
    createEmptyModerationState('')
  );
  const [moderationAlert, setModerationAlert] = useState<ModerationAlertPayload | null>(null);
  const [deepLinkStreamId] = useState<string | null>(() =>
    parseStreamIdFromPath(window.location.pathname)
  );
  const openProfileUid = openProfileStack[openProfileStack.length - 1] ?? null;

  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const toastSeqRef = useRef(0);

  const showToast = useCallback((text: string, tone: ToastTone = 'info') => {
    const id = ++toastSeqRef.current;
    setToast({ id, text, tone });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToast((prev) => (prev && prev.id === id ? null : prev));
    }, 3400);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  // Auth listener & user initialization + stale live cleanup + safety timeout
  useEffect(() => {
    let cancelled = false;
    let unsubUserDoc: (() => void) | null = null;
    let unsubWallet: (() => void) | null = null;
    let unsubProfiles: (() => void) | null = null;
    let unsubFollowing: (() => void) | null = null;
    let unsubFollowers: (() => void) | null = null;
    let unsubBlocks: (() => void) | null = null;
    let unsubModeration: (() => void) | null = null;
    let unsubConversations: (() => void) | null = null;
    let unsubNotifications: (() => void) | null = null;
    let stopPresence: (() => void) | null = null;

    // Never get stuck on the splash spinner if browser storage hangs inside an iframe
    const authTimeout = window.setTimeout(() => {
      if (!cancelled) {
        setAuthReady(true);
      }
    }, 3500);

    const unsubAuth = onAuthStateChanged(
      auth,
      async (fbUser) => {
        window.clearTimeout(authTimeout);
        if (cancelled) return;

        if (unsubUserDoc) {
          unsubUserDoc();
          unsubUserDoc = null;
        }
        if (unsubWallet) {
          unsubWallet();
          unsubWallet = null;
        }
        if (unsubProfiles) {
          unsubProfiles();
          unsubProfiles = null;
        }
        if (unsubFollowing) {
          unsubFollowing();
          unsubFollowing = null;
        }
        if (unsubFollowers) {
          unsubFollowers();
          unsubFollowers = null;
        }
        if (unsubBlocks) {
          unsubBlocks();
          unsubBlocks = null;
        }
        if (unsubModeration) {
          unsubModeration();
          unsubModeration = null;
        }
        if (unsubConversations) {
          unsubConversations();
          unsubConversations = null;
        }
        if (unsubNotifications) {
          unsubNotifications();
          unsubNotifications = null;
        }
        if (stopPresence) {
          stopPresence();
          stopPresence = null;
        }

        setAuthUser(fbUser);
        setInitError('');

        if (!fbUser) {
          setUserDoc(null);
          setWallet({ uid: '', availableBalanceNpr: 0, creatorEarningsNpr: 0 });
          setLiveProfiles({});
          setFollowingIds(new Set());
          setFollowerIds(new Set());
          setBlockState({ blockedByMe: new Set(), blockedMe: new Set() });
          setConversations([]);
          setConversationsError(null);
          setNotifications([]);
          setModerationState(createEmptyModerationState(''));
          setModerationAlert(null);
          setOpenProfileStack([]);
          setTabHistory([]);
          setAuthReady(true);
          return;
        }

        try {
          const initial = await ensureUserInitialized(fbUser);
          if (cancelled) return;
          setUserDoc(initial);
          setAuthReady(true);
          // Automatically close any stale live rooms previously owned by this user
          void endAllMyLiveStreams(fbUser.uid).catch(() => {});

          unsubUserDoc = observeUserDoc(fbUser.uid, (updated) => {
            if (updated) setUserDoc(updated);
          });
          unsubWallet = observeWallet(fbUser.uid, setWallet);
          unsubProfiles = observeAllPublicProfiles(setLiveProfiles);
          unsubFollowing = observeMyFollowingIds(fbUser.uid, setFollowingIds);
          unsubFollowers = observeMyFollowerIds(fbUser.uid, setFollowerIds);
          unsubBlocks = observeUserBlocks(fbUser.uid, setBlockState);
          unsubModeration = observeModerationState(fbUser.uid, setModerationState);
          unsubConversations = observeMyConversations(
            fbUser.uid,
            (list) => {
              setConversations((prev) =>
                list.length === 0 ? prev : mergeConversationLists(prev, list)
              );
            },
            (errMsg) => setConversationsError(errMsg)
          );
          unsubNotifications = observeMyNotifications(fbUser.uid, setNotifications);
          stopPresence = startPresenceHeartbeat(fbUser.uid);
        } catch (err) {
          if (cancelled) return;
          setAuthReady(true);
          const rawCode =
            typeof err === 'object' && err !== null && 'code' in err
              ? String((err as { code: unknown }).code)
              : '';
          const msg =
            err instanceof Error && err.message.toLowerCase().includes('timed out')
              ? 'Loading your account timed out. Check your connection and try again.'
              : rawCode === 'permission-denied'
                ? 'Your account does not have permission to open its profile yet (Ref: E-ACCESS). Please contact support or verify account rules.'
                : rawCode === 'unavailable'
                  ? 'Service is temporarily unreachable (Ref: E-OFFLINE). Please try again.'
                  : `Could not load your account profile right now${rawCode ? ` (Ref: ${rawCode.toUpperCase()})` : ''}. Please retry or sign in again.`;
          setInitError(msg);
          showToast(msg, 'error');
        }
      },
      () => {
        window.clearTimeout(authTimeout);
        if (!cancelled) {
          setAuthReady(true);
        }
      }
    );

    return () => {
      cancelled = true;
      window.clearTimeout(authTimeout);
      unsubAuth();
      if (unsubUserDoc) unsubUserDoc();
      if (unsubWallet) unsubWallet();
      if (unsubProfiles) unsubProfiles();
      if (unsubFollowing) unsubFollowing();
      if (unsubFollowers) unsubFollowers();
      if (unsubBlocks) unsubBlocks();
      if (unsubModeration) unsubModeration();
      if (unsubConversations) unsubConversations();
      if (unsubNotifications) unsubNotifications();
      if (stopPresence) stopPresence();
    };
  }, [showToast, initRetryKey]);

  const handleSelectTab = useCallback((tab: TabId) => {
    if (isBroadcasting && tab !== 'live') {
      showToast('End your live broadcast before switching tabs.', 'error');
      return;
    }
    setActiveTab((prev) => {
      if (prev === tab) return prev;
      setTabHistory((hist) => [...hist.slice(-19), prev]);
      return tab;
    });
  }, [isBroadcasting, showToast]);

  const handleBackOneStep = useCallback(() => {
    if (openProfileStack.length > 0) {
      setOpenProfileStack((prev) => prev.slice(0, -1));
      return;
    }
    if (isBroadcasting) {
      showToast('End your live broadcast before leaving this stage.', 'warning');
      return;
    }
    if (tabHistory.length > 0) {
      const prevTab = tabHistory[tabHistory.length - 1];
      setTabHistory((hist) => hist.slice(0, -1));
      setActiveTab(prevTab);
      return;
    }
    if (activeTab !== 'live') {
      setActiveTab('live');
      return;
    }
    if (window.history.length > 1) {
      window.history.back();
    }
  }, [openProfileStack.length, isBroadcasting, tabHistory, activeTab, showToast]);

  const handleOpenUserProfile = useCallback((uid: string) => {
    if (!uid) return;
    setOpenProfileStack((prev) => (prev[prev.length - 1] === uid ? prev : [...prev.slice(-9), uid]));
  }, []);

  const handleJumpToLive = useCallback((hostUid: string) => {
    if (isBroadcasting) {
      showToast('End your live broadcast before switching rooms.', 'warning');
      return;
    }
    setJumpToHostUid(hostUid);
    setActiveTab((prev) => {
      if (prev !== 'live') {
        setTabHistory((hist) => [...hist.slice(-19), prev]);
      }
      return 'live';
    });
  }, [isBroadcasting, showToast]);

  const handleFreeLiveSecondsChange = useCallback((secondsUsed: number) => {
    setUserDoc((prev) =>
      prev ? { ...prev, freeLiveSecondsUsed: secondsUsed } : prev
    );
  }, []);

  const handleUserPatch = useCallback((patch: Partial<UserDoc>) => {
    setUserDoc((prev) => (prev ? { ...prev, ...patch } : prev));
  }, []);

  const handleOpenMessagesWith = useCallback(
    (peerUid: string) => {
      if (!peerUid || !authUser || peerUid === authUser.uid) return;
      if (isBroadcasting) {
        showToast('End your live broadcast before opening messages.', 'warning');
        return;
      }
      setOpenProfileStack([]);
      setMessagePeerUid(peerUid);
      setActiveTab((prev) => {
        if (prev !== 'messages') {
          setTabHistory((hist) => [...hist.slice(-19), prev]);
        }
        return 'messages';
      });
    },
    [authUser, isBroadcasting, showToast]
  );

  const handleCheckContent = useCallback(
    async (surface: ModerationSurface, text: string): Promise<boolean> => {
      if (!authUser) return false;
      const restriction = getSurfaceRestriction(moderationState, surface);
      if (restriction.blocked) {
        showToast(restriction.reason, 'error');
        return false;
      }
      const check = detectExplicitLanguage(text);
      if (!check.flagged) return true;

      const { nextState, alert } = await recordExplicitStrike(
        authUser.uid,
        moderationState,
        surface,
        check.category
      );
      setModerationState(nextState);
      setModerationAlert(alert);
      return false;
    },
    [authUser, moderationState, showToast]
  );

  const handleAcceptTerms = async () => {
    if (!authUser) return;
    try {
      await acceptTerms(authUser.uid);
      setUserDoc((prev) => (prev ? { ...prev, termsAccepted: true, termsVersion: '1.0' } : prev));
      showToast('Agreement accepted. Welcome to TapCast!', 'success');
    } catch {
      showToast('Could not save your acceptance. Please try again.', 'error');
    }
  };

  const handleSignOut = async () => {
    if (isBroadcasting) {
      showToast('End your live broadcast before signing out.', 'error');
      return;
    }
    try {
      if (authUser) {
        await endAllMyLiveStreams(authUser.uid).catch(() => {});
      }
      await signOut(auth);
      setInitError('');
      setUserDoc(null);
      setActiveTab('live');
    } catch {
      showToast('Could not sign out right now.', 'error');
    }
  };

  // Recovery screen if account loading failed (prevents infinite spinner!)
  if (authReady && authUser && !userDoc && initError) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#08090C] p-6 text-center text-[#F6F7FA]">
        <ToastHost toast={toast} />
        <div className="w-full max-w-sm space-y-4 rounded-[16px] border border-[#222733] bg-[#12151C] p-6">
          <div className="mx-auto flex items-center justify-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full bg-[#F42A5E]" />
            <span className="font-display text-xl font-bold tracking-tight">TapCast</span>
          </div>
          <p className="text-sm leading-relaxed text-[#9CA3B2]">{initError}</p>
          <div className="flex flex-col gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => {
                setInitError('');
                setAuthReady(false);
                setInitRetryKey((k) => k + 1);
              }}
              className="min-h-[46px] w-full rounded-[10px] bg-[#F42A5E] text-sm font-semibold text-white hover:bg-[#e11f52]"
            >
              Try Again
            </button>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="min-h-[44px] w-full rounded-[10px] border border-[#303746] bg-[#181C25] text-sm font-medium text-[#F6F7FA] hover:bg-[#1F2430]"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Loading state
  if (!authReady || (authUser && !userDoc)) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-[#08090C] text-[#F6F7FA]">
        <div className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-full bg-[#F42A5E]" />
          <span className="font-display text-2xl font-bold tracking-tight">TapCast</span>
        </div>
        <Loader2 className="h-5 w-5 animate-spin text-[#9CA3B2]" />
      </div>
    );
  }

  // Signed-out Auth screen
  if (!authUser || !userDoc) {
    return (
      <>
        <ToastHost toast={toast} />
        <AuthScreen onToast={showToast} />
      </>
    );
  }

  // Mandatory first-time User Agreement gate
  if (!userDoc.termsAccepted) {
    return (
      <>
        <ToastHost toast={toast} />
        <UserAgreementModal
          mode="gate"
          onAccept={handleAcceptTerms}
          onDecline={handleSignOut}
        />
      </>
    );
  }

  // Automatic or admin-enforced account suspension lockout
  if ((userDoc.suspended || moderationState.accountSuspended) && !moderationAlert) {
    return (
      <>
        <ToastHost toast={toast} />
        <AccountSuspendedScreen
          reason={userDoc.suspendReason}
          strikeCount={moderationState.totalStrikes}
          onSignOut={handleSignOut}
        />
      </>
    );
  }

  const unreadMessagesCount = conversations.filter((c) =>
    isConversationUnread(c, userDoc.uid)
  ).length;

  const navItems: Array<{ id: TabId; label: string; icon: typeof Radio; badge?: number }> = [
    { id: 'live', label: 'LIVE', icon: Radio },
    { id: 'feed', label: 'Feed', icon: LayoutGrid },
    { id: 'messages', label: 'Chats', icon: MessageCircle, badge: unreadMessagesCount },
    { id: 'wallet', label: 'Wallet', icon: Wallet },
    { id: 'profile', label: 'Profile', icon: UserRound },
  ];

  const isLiveTab = activeTab === 'live';

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#0D0F14] text-[#F6F7FA]">
      <ToastHost toast={toast} />
      {moderationAlert && (
        <ModerationAlertModal
          alert={moderationAlert}
          onAcknowledge={() => setModerationAlert(null)}
        />
      )}

      {/* DESKTOP / TABLET LEFT NAVIGATION RAIL (>= 700px -> 76px fixed) */}
      <aside
        className={`hidden h-full w-[76px] shrink-0 flex-col items-center justify-between border-r border-[#222733] py-5 min-[700px]:flex ${
          isLiveTab ? 'bg-[#08090C]' : 'bg-[#0D0F14]'
        }`}
      >
        {/* 8px BrandPink logo dot at top */}
        <button
          type="button"
          onClick={() => handleSelectTab('live')}
          aria-label="TapCast LIVE"
          className="flex h-11 w-11 items-center justify-center rounded-[10px] transition-colors hover:bg-[#181C25]"
        >
          <span className="h-2.5 w-2.5 rounded-full bg-[#F42A5E]" />
        </button>

        <nav className="flex flex-col items-center gap-3">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            const activeColor = item.id === 'live' ? 'text-[#F42A5E]' : 'text-[#F6F7FA]';
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectTab(item.id)}
                className={`relative flex h-14 w-14 flex-col items-center justify-center gap-1 rounded-[10px] transition-colors hover:bg-[#181C25] ${
                  active ? activeColor : 'text-[#636B7D] hover:text-[#9CA3B2]'
                }`}
              >
                <Icon className="h-5 w-5" />
                <span className="text-[10px] font-semibold leading-none">{item.label}</span>
                {active && item.id === 'live' && (
                  <span className="absolute top-1.5 right-2 h-[5px] w-[5px] rounded-full bg-[#F42A5E]" />
                )}
                {item.badge && item.badge > 0 ? (
                  <span className="font-mono-num absolute top-1.5 right-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#F42A5E] px-1 text-[9px] font-bold text-white">
                    {item.badge > 9 ? '9+' : item.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>

        <div className="h-11" />
      </aside>

      {/* MAIN CONTENT VIEWPORT */}
      <main
        className={`relative h-full min-w-0 flex-1 ${
          isLiveTab ? 'overflow-hidden bg-[#08090C]' : 'overflow-y-auto bg-[#0D0F14]'
        }`}
      >
        {activeTab === 'live' && (
          <LiveStageScreen
            user={userDoc}
            wallet={wallet}
            liveProfiles={liveProfiles}
            followingIds={followingIds}
            initialStreamId={deepLinkStreamId}
            jumpToHostUid={jumpToHostUid}
            onClearJumpToHost={() => setJumpToHostUid(null)}
            onOpenUserProfile={handleOpenUserProfile}
            onBack={handleBackOneStep}
            onBroadcastStateChange={setIsBroadcasting}
            onFreeLiveSecondsChange={handleFreeLiveSecondsChange}
            onOpenWallet={() => handleSelectTab('wallet')}
            moderationState={moderationState}
            onCheckContent={handleCheckContent}
            onToast={showToast}
          />
        )}
        {activeTab === 'feed' && (
          <FeedScreen
            user={userDoc}
            liveProfiles={liveProfiles}
            followingIds={followingIds}
            followerIds={followerIds}
            blockState={blockState}
            moderationState={moderationState}
            onCheckContent={handleCheckContent}
            onOpenUserProfile={handleOpenUserProfile}
            onJumpToLive={handleJumpToLive}
            onBack={handleBackOneStep}
            onToast={showToast}
          />
        )}
        {activeTab === 'messages' && (
          <MessagesScreen
            user={userDoc}
            conversations={conversations}
            conversationsError={conversationsError}
            onConversationsSynced={(list) => {
              setConversations((prev) => mergeConversationLists(prev, list));
              setConversationsError(null);
            }}
            onConversationsError={setConversationsError}
            liveProfiles={liveProfiles}
            followingIds={followingIds}
            followerIds={followerIds}
            moderationState={moderationState}
            initialPeerUid={messagePeerUid}
            onClearInitialPeer={() => setMessagePeerUid(null)}
            onCheckContent={handleCheckContent}
            onOpenUserProfile={handleOpenUserProfile}
            onBack={handleBackOneStep}
            onToast={showToast}
          />
        )}
        {activeTab === 'wallet' && (
          <WalletScreen
            user={userDoc}
            wallet={wallet}
            onBack={handleBackOneStep}
            onToast={showToast}
          />
        )}
        {activeTab === 'profile' && (
          <ProfileScreen
            user={userDoc}
            wallet={wallet}
            emailVerified={authUser.emailVerified}
            liveProfiles={liveProfiles}
            followingIds={followingIds}
            followerIds={followerIds}
            blockState={blockState}
            notifications={notifications}
            moderationState={moderationState}
            onCheckContent={handleCheckContent}
            onOpenUserProfile={handleOpenUserProfile}
            onMessageUser={handleOpenMessagesWith}
            onUserPatch={handleUserPatch}
            onUpgradeClick={() => handleSelectTab('wallet')}
            onBack={handleBackOneStep}
            onSignOut={handleSignOut}
            onAccountDeleted={() => {
              setUserDoc(null);
              setAuthUser(null);
              setNotifications([]);
              setOpenProfileStack([]);
              setActiveTab('live');
            }}
            onToast={showToast}
          />
        )}
      </main>

      {/* MOBILE BOTTOM NAVIGATION BAR (< 700px -> fixed 56px) */}
      <nav
        className={`pb-safe fixed inset-x-0 bottom-0 z-40 grid h-[56px] grid-cols-5 border-t border-[#222733] backdrop-blur-md min-[700px]:hidden ${
          isLiveTab ? 'bg-[#08090C]/85' : 'bg-[#0D0F14]/95'
        }`}
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          const activeColor = item.id === 'live' ? 'text-[#F42A5E]' : 'text-[#F6F7FA]';
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelectTab(item.id)}
              className={`relative flex h-full flex-col items-center justify-center gap-0.5 transition-colors ${
                active ? activeColor : 'text-[#636B7D]'
              }`}
            >
              <div className="relative flex items-center justify-center">
                <Icon className="h-5 w-5" />
                {active && item.id === 'live' && (
                  <span className="absolute -top-0.5 -right-1.5 h-[5px] w-[5px] rounded-full bg-[#F42A5E]" />
                )}
                {item.badge && item.badge > 0 ? (
                  <span className="font-mono-num absolute -top-1.5 -right-2.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#F42A5E] px-1 text-[9px] font-bold text-white">
                    {item.badge > 9 ? '9+' : item.badge}
                  </span>
                ) : null}
              </div>
              <span className="text-[10px] font-semibold leading-none">{item.label}</span>
            </button>
          );
        })}
      </nav>

      {openProfileUid && (
        <UserProfileModal
          targetUid={openProfileUid}
          currentUser={userDoc}
          liveProfiles={liveProfiles}
          followingIds={followingIds}
          followerIds={followerIds}
          blockState={blockState}
          moderationState={moderationState}
          onCheckContent={handleCheckContent}
          onJumpToLive={handleJumpToLive}
          onMessageUser={handleOpenMessagesWith}
          onEditOwnProfile={() => {
            setOpenProfileStack([]);
            handleSelectTab('profile');
          }}
          onOpenUserProfile={handleOpenUserProfile}
          onToast={showToast}
          onClose={() => setOpenProfileStack((prev) => prev.slice(0, -1))}
        />
      )}
    </div>
  );
}
