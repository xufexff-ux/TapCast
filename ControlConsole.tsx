import { useEffect, useRef, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  setDoc,
  addDoc,
  updateDoc,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  AlertTriangle,
  ArrowLeft,
  BadgeCheck,
  Check,
  ExternalLink,
  Gift,
  LayoutDashboard,
  Loader2,
  LogOut,
  Radio,
  ScrollText,
  Shield,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { auth, db, googleProvider } from '../lib/firebase';
import { VerifiedBadge } from './VerifiedBadge';
import {
  ADMIN_EMAIL,
  DEFAULT_GIFTS,
  formatNpr,
  formatRelativeTime,
  friendlyAuthError,
  isVerifiedAdminEmail,
} from '../lib/constants';
import type {
  ActivationRequest,
  AdminFinancialLog,
  DepositRequest,
  GiftConfig,
  GiftTransaction,
  PlatformConfig,
  StreamDoc,
  UserDoc,
  WalletDoc,
  WithdrawalRequest,
} from '../lib/types';

type AdminSection =
  | 'overview'
  | 'kyc'
  | 'deposits'
  | 'withdrawals'
  | 'users'
  | 'streams'
  | 'gifts'
  | 'logs';

function toMs(v: unknown): number {
  if (!v) return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'object' && v !== null && 'toMillis' in v) return (v as Timestamp).toMillis();
  if (typeof v === 'object' && v !== null && 'seconds' in v)
    return Number((v as { seconds: number }).seconds) * 1000;
  return 0;
}

export function ControlConsole() {
  const [fbUser, setFbUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState('');
  const signInGuardRef = useRef(false);

  const [section, setSection] = useState<AdminSection>('overview');
  const [sectionHistory, setSectionHistory] = useState<AdminSection[]>([]);
  const [statusMsg, setStatusMsg] = useState<{ text: string; tone: 'ok' | 'err' } | null>(null);
  const [dataError, setDataError] = useState('');
  const [userSearch, setUserSearch] = useState('');

  // Admin datasets
  const [usersRaw, setUsersRaw] = useState<UserDoc[]>([]);
  const [publicProfilesRaw, setPublicProfilesRaw] = useState<Record<string, UserDoc>>({});
  const [walletsByUid, setWalletsByUid] = useState<Record<string, WalletDoc>>({});
  const [streams, setStreams] = useState<StreamDoc[]>([]);
  const [deposits, setDeposits] = useState<DepositRequest[]>([]);
  const [activations, setActivations] = useState<ActivationRequest[]>([]);
  const [withdrawals, setWithdrawals] = useState<WithdrawalRequest[]>([]);
  const [giftTx, setGiftTx] = useState<GiftTransaction[]>([]);
  const [gifts, setGifts] = useState<GiftConfig[]>(DEFAULT_GIFTS);
  const [logs, setLogs] = useState<AdminFinancialLog[]>([]);
  const [platformCfg, setPlatformCfg] = useState<PlatformConfig>({
    minWithdrawalNpr: 100,
    processingFeePercent: 0,
    paidLiveFeeNpr: 500,
    freeDailyLimitSeconds: 1800,
  });

  const [imageModalUrl, setImageModalUrl] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // In-page dialogs (replaces blocked window.prompt inside iframes/mobile)
  const [adjustModal, setAdjustModal] = useState<{
    user: UserDoc;
    mode: 'credit' | 'deduct';
    amount: string;
    reason: string;
    error: string;
    submitting: boolean;
  } | null>(null);

  const [promptModal, setPromptModal] = useState<{
    title: string;
    subtitle?: string;
    label: string;
    placeholder: string;
    confirmText: string;
    danger?: boolean;
    value: string;
    error: string;
    submitting: boolean;
    onConfirm: (value: string) => Promise<void>;
  } | null>(null);

  const isLocalFile =
    typeof window !== 'undefined' &&
    (window.location.protocol === 'file:' || window.location.protocol === 'content:');
  const isAuthorized = isVerifiedAdminEmail(fbUser?.email, fbUser?.emailVerified);

  const notify = (text: string, tone: 'ok' | 'err' = 'ok') => {
    setStatusMsg({ text, tone });
    window.setTimeout(() => setStatusMsg((prev) => (prev?.text === text ? null : prev)), 4500);
  };

  const navigateSection = (next: AdminSection) => {
    setSection((prev) => {
      if (prev === next) return prev;
      setSectionHistory((h) => [...h.slice(-19), prev]);
      return next;
    });
  };

  const handleControlBack = () => {
    if (sectionHistory.length > 0) {
      const prev = sectionHistory[sectionHistory.length - 1];
      setSectionHistory((h) => h.slice(0, -1));
      setSection(prev);
      return;
    }
    if (section !== 'overview') {
      setSection('overview');
      return;
    }
    window.location.href = '/';
  };

  const formatAdminError = (err: unknown, fallback: string): string => {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code: unknown }).code)
        : '';
    const sessionInfo = `Signed in: ${fbUser?.email || 'none'} (verified: ${String(Boolean(fbUser?.emailVerified))})`;
    if (code === 'permission-denied') {
      return `Permission denied (${code}). ${sessionInfo}. Publish the latest firestore.rules in Firebase Console → Security → Publish for this database.`;
    }
    if (code === 'unauthenticated') {
      return `Your admin session expired (${code}). Please sign out and sign back in.`;
    }
    if (code === 'not-found') {
      return `Account document was missing and could not be initialized (${code}).`;
    }
    const base = err instanceof Error && err.message ? err.message : fallback;
    return code ? `${base} (${code})` : base;
  };

  const runWithTokenRetry = async <T,>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code: unknown }).code)
          : '';
      if (code === 'permission-denied' || code === 'unauthenticated') {
        await auth.currentUser?.getIdToken(true).catch(() => {});
        return await fn();
      }
      throw err;
    }
  };

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      if (active) setAuthReady(true);
    }, 3500);
    const unsub = onAuthStateChanged(
      auth,
      (u) => {
        window.clearTimeout(timer);
        if (!active) return;
        setFbUser(u);
        setAuthReady(true);
      },
      () => {
        window.clearTimeout(timer);
        if (active) setAuthReady(true);
      }
    );
    return () => {
      active = false;
      window.clearTimeout(timer);
      unsub();
    };
  }, []);

  // Load real-time admin data ONLY when authorized verified admin
  useEffect(() => {
    if (!isAuthorized) return;

    setDataError('');
    const handleListenErr = (err: unknown) => {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code: unknown }).code)
          : '';
      if (code === 'permission-denied') {
        setDataError(
          `Database rules denied admin access (${code}). Signed in: ${fbUser?.email || 'none'} (verified: ${String(Boolean(fbUser?.emailVerified))}). Publish the latest firestore.rules in Firebase Console → Security → Publish.`
        );
      }
    };

    const u1 = onSnapshot(
      collection(db, 'users'),
      (snap) => {
        const list: UserDoc[] = [];
        snap.forEach((d) => {
          const r = d.data();
          list.push({
            uid: d.id,
            email: String(r.email || ''),
            phoneNumber: String(r.phoneNumber || r.phone || ''),
            displayName: String(r.displayName || r.name || 'User'),
            username: String(r.username || r.handle || d.id.slice(0, 6)),
            bio: String(r.bio || ''),
            photoUrl: String(r.photoUrl || r.photoURL || r.avatarUrl || ''),
            bannerUrl: String(r.bannerUrl || r.bannerURL || r.coverUrl || ''),
            paidLive: Boolean(r.paidLive ?? r.isPaidLive ?? false),
            liveAccessEnabled: r.liveAccessEnabled !== false,
            suspended: Boolean(r.suspended ?? r.isSuspended ?? false),
            suspendedUntil: r.suspendedUntil ?? null,
            suspendReason: String(r.suspendReason || ''),
            termsAccepted: Boolean(r.termsAccepted),
            freeLiveDate: String(r.freeLiveDate || r.freeDate || ''),
            freeLiveSecondsUsed: Number(
              r.freeLiveSecondsUsed ?? r.freeSecondsUsedToday ?? r.freeSecondsUsed ?? 0
            ),
            followersCount: Number(r.followersCount || 0),
            followingCount: Number(r.followingCount || 0),
          });
        });
        setUsersRaw(list);
      },
      (err) => {
        setUsersRaw([]);
        handleListenErr(err);
      }
    );

    const u10 = onSnapshot(
      collection(db, 'publicProfiles'),
      (snap) => {
        const map: Record<string, UserDoc> = {};
        snap.forEach((d) => {
          const r = d.data();
          map[d.id] = {
            uid: d.id,
            email: '',
            phoneNumber: '',
            displayName: String(r.displayName || r.name || 'User'),
            username: String(r.username || r.handle || d.id.slice(0, 6)),
            bio: String(r.bio || ''),
            photoUrl: String(r.photoUrl || r.photoURL || r.avatarUrl || ''),
            bannerUrl: String(r.bannerUrl || r.bannerURL || r.coverUrl || ''),
            paidLive: Boolean(r.paidLive ?? r.isPaidLive ?? false),
            liveAccessEnabled: true,
            suspended: Boolean(r.suspended ?? r.isSuspended ?? false),
            suspendedUntil: null,
            suspendReason: '',
            termsAccepted: true,
            freeLiveDate: '',
            freeLiveSecondsUsed: 0,
            followersCount: Number(r.followersCount || 0),
            followingCount: Number(r.followingCount || 0),
          };
        });
        setPublicProfilesRaw(map);
      },
      () => setPublicProfilesRaw({})
    );

    const u2 = onSnapshot(collection(db, 'wallets'), (snap) => {
      const map: Record<string, WalletDoc> = {};
      snap.forEach((d) => {
        const r = d.data();
        map[d.id] = {
          uid: d.id,
          availableBalanceNpr: Number(r.availableBalanceNpr || 0),
          creatorEarningsNpr: Number(r.creatorEarningsNpr || 0),
        };
      });
      setWalletsByUid(map);
    }, () => setWalletsByUid({}));

    const u3 = onSnapshot(collection(db, 'streams'), (snap) => {
      const list: StreamDoc[] = [];
      snap.forEach((d) => {
        const r = d.data();
        list.push({
          id: d.id,
          hostUid: String(r.hostUid || ''),
          hostName: String(r.hostName || 'Host'),
          hostUsername: String(r.hostUsername || 'host'),
          hostPhotoUrl: String(r.hostPhotoUrl || ''),
          hostPaidLive: Boolean(r.hostPaidLive),
          title: String(r.title || ''),
          category: String(r.category || ''),
          orientation: r.orientation === '16:9' ? '16:9' : '9:16',
          status: r.status === 'ended' ? 'ended' : r.status === 'flagged' ? 'flagged' : 'live',
          pinnedNotice: String(r.pinnedNotice || ''),
          viewerCount: Number(r.viewerCount || 0),
          likesCount: Number(r.likesCount || 0),
          guestCount: Number(r.guestCount || 0),
          createdAtMs: toMs(r.createdAt),
        });
      });
      list.sort((a, b) => b.createdAtMs - a.createdAtMs);
      setStreams(list);
    }, () => setStreams([]));

    const u4 = onSnapshot(collection(db, 'depositRequests'), (snap) => {
      const list: DepositRequest[] = [];
      snap.forEach((d) => {
        const r = d.data();
        list.push({
          id: d.id,
          uid: String(r.uid || ''),
          userName: String(r.userName || ''),
          userUsername: String(r.userUsername || ''),
          amountNpr: Number(r.amountNpr || 0),
          senderEsewa: String(r.senderEsewa || ''),
          transactionId: String(r.transactionId || ''),
          screenshotUrl: String(r.screenshotUrl || ''),
          status: r.status || 'pending',
          rejectionReason: r.rejectionReason ? String(r.rejectionReason) : undefined,
          createdAtMs: toMs(r.createdAt),
        });
      });
      list.sort((a, b) => b.createdAtMs - a.createdAtMs);
      setDeposits(list);
    }, () => setDeposits([]));

    const u5 = onSnapshot(collection(db, 'activationRequests'), (snap) => {
      const list: ActivationRequest[] = [];
      snap.forEach((d) => {
        const r = d.data();
        list.push({
          id: d.id,
          uid: String(r.uid || ''),
          userName: String(r.userName || ''),
          userUsername: String(r.userUsername || ''),
          feeNpr: Number(r.feeNpr || 500),
          senderEsewa: String(r.senderEsewa || ''),
          transactionId: String(r.transactionId || ''),
          govIdType: String(r.govIdType || ''),
          idFrontUrl: String(r.idFrontUrl || ''),
          idBackUrl: String(r.idBackUrl || ''),
          status: r.status || 'pending',
          rejectionReason: r.rejectionReason ? String(r.rejectionReason) : undefined,
          createdAtMs: toMs(r.createdAt),
        });
      });
      list.sort((a, b) => b.createdAtMs - a.createdAtMs);
      setActivations(list);
    }, () => setActivations([]));

    const u6 = onSnapshot(collection(db, 'withdrawalRequests'), (snap) => {
      const list: WithdrawalRequest[] = [];
      snap.forEach((d) => {
        const r = d.data();
        list.push({
          id: d.id,
          uid: String(r.uid || ''),
          userName: String(r.userName || ''),
          userUsername: String(r.userUsername || ''),
          amountNpr: Number(r.amountNpr || 0),
          recipientEsewa: String(r.recipientEsewa || ''),
          accountName: String(r.accountName || ''),
          note: String(r.note || ''),
          paymentRef: r.paymentRef ? String(r.paymentRef) : undefined,
          status: r.status || 'pending',
          rejectionReason: r.rejectionReason ? String(r.rejectionReason) : undefined,
          createdAtMs: toMs(r.createdAt),
        });
      });
      list.sort((a, b) => b.createdAtMs - a.createdAtMs);
      setWithdrawals(list);
    }, () => setWithdrawals([]));

    const u7 = onSnapshot(collection(db, 'giftTransactions'), (snap) => {
      const list: GiftTransaction[] = [];
      snap.forEach((d) => {
        const r = d.data();
        list.push({
          id: d.id,
          streamId: String(r.streamId || ''),
          senderUid: String(r.senderUid || ''),
          senderName: String(r.senderName || ''),
          receiverUid: String(r.receiverUid || ''),
          receiverName: String(r.receiverName || ''),
          giftId: String(r.giftId || ''),
          giftName: String(r.giftName || ''),
          giftEmoji: String(r.giftEmoji || ''),
          priceNpr: Number(r.priceNpr || 0),
          commissionNpr: Number(r.commissionNpr || 0),
          creatorNetNpr: Number(r.creatorNetNpr || 0),
          createdAtMs: toMs(r.createdAt),
        });
      });
      list.sort((a, b) => b.createdAtMs - a.createdAtMs);
      setGiftTx(list);
    }, () => setGiftTx([]));

    const u8 = onSnapshot(collection(db, 'giftConfig'), (snap) => {
      if (snap.empty) {
        setGifts(DEFAULT_GIFTS);
        return;
      }
      const list: GiftConfig[] = [];
      snap.forEach((d) => {
        const r = d.data();
        list.push({
          id: d.id,
          name: String(r.name || d.id),
          emoji: String(r.emoji || '🎁'),
          priceNpr: Number(r.priceNpr || 0),
          commissionNpr: Number(r.commissionNpr || 0),
          creatorNetNpr: Number(r.creatorNetNpr || 0),
          enabled: r.enabled !== false,
          sortOrder: Number(r.sortOrder ?? 99),
        });
      });
      list.sort((a, b) => a.sortOrder - b.sortOrder);
      setGifts(list);
    }, () => setGifts(DEFAULT_GIFTS));

    const u9 = onSnapshot(collection(db, 'adminFinancialLogs'), (snap) => {
      const list: AdminFinancialLog[] = [];
      snap.forEach((d) => {
        const r = d.data();
        list.push({
          id: d.id,
          adminEmail: String(r.adminEmail || ''),
          action: String(r.action || ''),
          targetUid: r.targetUid ? String(r.targetUid) : undefined,
          targetId: r.targetId ? String(r.targetId) : undefined,
          amountNpr: r.amountNpr !== undefined ? Number(r.amountNpr) : undefined,
          summary: String(r.summary || ''),
          createdAtMs: toMs(r.createdAt),
        });
      });
      list.sort((a, b) => b.createdAtMs - a.createdAtMs);
      setLogs(list);
    }, () => setLogs([]));

    void getDoc(doc(db, 'platformConfig', 'default'))
      .then((snap) => {
        if (snap.exists()) {
          const r = snap.data();
          setPlatformCfg({
            minWithdrawalNpr: Number(r.minWithdrawalNpr ?? 100),
            processingFeePercent: Number(r.processingFeePercent ?? 0),
            paidLiveFeeNpr: Number(r.paidLiveFeeNpr ?? 500),
            freeDailyLimitSeconds: Number(r.freeDailyLimitSeconds ?? 1800),
          });
        }
      })
      .catch(() => {});

    return () => {
      u1();
      u2();
      u3();
      u4();
      u5();
      u6();
      u7();
      u8();
      u9();
      u10();
    };
  }, [isAuthorized]);

  const handleAdminSignIn = async () => {
    if (signInGuardRef.current || signingIn) return;
    signInGuardRef.current = true;
    setSigningIn(true);
    setAuthError('');
    try {
      const res = await signInWithPopup(auth, googleProvider);
      if (!isVerifiedAdminEmail(res.user.email, res.user.emailVerified)) {
        await signOut(auth);
        setAuthError(`Access restricted to verified ${ADMIN_EMAIL} account.`);
      }
    } catch (err) {
      setAuthError(friendlyAuthError(err));
    } finally {
      signInGuardRef.current = false;
      setSigningIn(false);
    }
  };

  const writeAuditLog = async (
    action: string,
    summary: string,
    opts?: { targetUid?: string; targetId?: string; amountNpr?: number }
  ) => {
    try {
      await addDoc(collection(db, 'adminFinancialLogs'), {
        adminEmail: fbUser?.email || ADMIN_EMAIL,
        action,
        summary,
        targetUid: opts?.targetUid || '',
        targetId: opts?.targetId || '',
        amountNpr: opts?.amountNpr ?? 0,
        createdAt: serverTimestamp(),
      });
    } catch {
      // Do not fail the primary action if the audit log append fails
    }
  };

  // Actions
  const approveDeposit = async (dep: DepositRequest) => {
    if (busyId) return;
    setBusyId(dep.id);
    try {
      await runWithTokenRetry(async () => {
        await runTransaction(db, async (tx) => {
          const depRef = doc(db, 'depositRequests', dep.id);
          const depSnap = await tx.get(depRef);
          if (!depSnap.exists() || depSnap.data().status !== 'pending') {
            throw new Error('Deposit request is no longer pending.');
          }
          const walletRef = doc(db, 'wallets', dep.uid);
          const wSnap = await tx.get(walletRef);
          const prevAvail = wSnap.exists() ? Number(wSnap.data().availableBalanceNpr || 0) : 0;
          const prevDeposited = wSnap.exists() ? Number(wSnap.data().totalDepositedNpr || 0) : 0;
          const nextAvail = prevAvail + dep.amountNpr;

          if (wSnap.exists()) {
            tx.update(walletRef, {
              uid: dep.uid,
              availableBalanceNpr: nextAvail,
              totalDepositedNpr: prevDeposited + dep.amountNpr,
              updatedAt: serverTimestamp(),
            });
          } else {
            tx.set(
              walletRef,
              {
                uid: dep.uid,
                availableBalanceNpr: nextAvail,
                totalDepositedNpr: prevDeposited + dep.amountNpr,
                updatedAt: serverTimestamp(),
              },
              { merge: true }
            );
          }
          tx.update(depRef, {
            status: 'approved',
            reviewedBy: fbUser?.email || ADMIN_EMAIL,
            reviewedAt: serverTimestamp(),
          });
          const txRef = doc(collection(db, 'walletTransactions'));
          tx.set(txRef, {
            uid: dep.uid,
            type: 'deposit',
            amountNpr: dep.amountNpr,
            balanceAfterNpr: nextAvail,
            description: `eSewa deposit (${dep.transactionId})`,
            referenceId: dep.id,
            createdAt: serverTimestamp(),
          });
        });
      });
      await writeAuditLog('deposit_approved', `Approved deposit NPR ${dep.amountNpr} for @${dep.userUsername}`, {
        targetUid: dep.uid,
        targetId: dep.id,
        amountNpr: dep.amountNpr,
      });
      notify(`Approved ${formatNpr(dep.amountNpr)} deposit.`);
    } catch (err) {
      notify(formatAdminError(err, 'Failed to approve deposit.'), 'err');
    } finally {
      setBusyId(null);
    }
  };

  const rejectDeposit = (dep: DepositRequest) => {
    if (busyId) return;
    setPromptModal({
      title: 'Reject Deposit',
      subtitle: `${formatNpr(dep.amountNpr)} · @${dep.userUsername}`,
      label: 'Rejection reason',
      placeholder: 'e.g. Transaction reference not found',
      confirmText: 'Reject Deposit',
      danger: true,
      value: '',
      error: '',
      submitting: false,
      onConfirm: async (reason) => {
        setBusyId(dep.id);
        try {
          await runWithTokenRetry(() =>
            updateDoc(doc(db, 'depositRequests', dep.id), {
              status: 'rejected',
              rejectionReason: reason,
              reviewedBy: fbUser?.email || ADMIN_EMAIL,
              reviewedAt: serverTimestamp(),
            })
          );
          await writeAuditLog('deposit_rejected', `Rejected deposit ${dep.id}: ${reason}`, {
            targetUid: dep.uid,
            targetId: dep.id,
            amountNpr: dep.amountNpr,
          });
          notify('Deposit rejected.');
        } catch (err) {
          const msg = formatAdminError(err, 'Failed to reject deposit.');
          notify(msg, 'err');
          throw new Error(msg);
        } finally {
          setBusyId(null);
        }
      },
    });
  };

  const approveActivation = async (act: ActivationRequest) => {
    if (busyId) return;
    setBusyId(act.id);
    try {
      await runWithTokenRetry(async () => {
        const batch = writeBatch(db);
        batch.update(doc(db, 'activationRequests', act.id), {
          status: 'approved',
          reviewedBy: fbUser?.email || ADMIN_EMAIL,
          reviewedAt: serverTimestamp(),
        });
        const userRef = doc(db, 'users', act.uid);
        const userPatch = {
          uid: act.uid,
          paidLive: true,
          isPaidLive: true,
          updatedAt: serverTimestamp(),
        };
        if (usersRaw.some((row) => row.uid === act.uid)) {
          batch.update(userRef, userPatch);
        } else {
          batch.set(userRef, userPatch, { merge: true });
        }

        const pubRef = doc(db, 'publicProfiles', act.uid);
        const pubPatch = {
          uid: act.uid,
          paidLive: true,
          updatedAt: serverTimestamp(),
        };
        if (publicProfilesRaw[act.uid]) {
          batch.update(pubRef, pubPatch);
        } else {
          batch.set(pubRef, pubPatch, { merge: true });
        }
        await batch.commit();
      });
      await writeAuditLog('kyc_approved', `Approved Paid Live KYC for @${act.userUsername}`, {
        targetUid: act.uid,
        targetId: act.id,
        amountNpr: act.feeNpr,
      });
      notify(`Paid Live enabled for @${act.userUsername}.`);
    } catch (err) {
      notify(formatAdminError(err, 'Failed to approve Paid Live KYC.'), 'err');
    } finally {
      setBusyId(null);
    }
  };

  const rejectActivation = (act: ActivationRequest) => {
    if (busyId) return;
    setPromptModal({
      title: 'Reject Paid Live KYC',
      subtitle: `${act.userName} · @${act.userUsername}`,
      label: 'Rejection reason',
      placeholder: 'e.g. Document image unclear',
      confirmText: 'Reject KYC',
      danger: true,
      value: '',
      error: '',
      submitting: false,
      onConfirm: async (reason) => {
        setBusyId(act.id);
        try {
          await runWithTokenRetry(() =>
            updateDoc(doc(db, 'activationRequests', act.id), {
              status: 'rejected',
              rejectionReason: reason,
              reviewedBy: fbUser?.email || ADMIN_EMAIL,
              reviewedAt: serverTimestamp(),
            })
          );
          await writeAuditLog('kyc_rejected', `Rejected KYC ${act.id}: ${reason}`, {
            targetUid: act.uid,
            targetId: act.id,
          });
          notify('Activation rejected.');
        } catch (err) {
          const msg = formatAdminError(err, 'Failed to reject KYC.');
          notify(msg, 'err');
          throw new Error(msg);
        } finally {
          setBusyId(null);
        }
      },
    });
  };

  const commitWithdrawalStatus = async (
    w: WithdrawalRequest,
    status: 'approved' | 'paid' | 'rejected',
    paymentRef = '',
    rejectionReason = ''
  ) => {
    setBusyId(w.id);
    try {
      await runWithTokenRetry(async () => {
        if (status === 'paid' && w.status !== 'paid') {
          await runTransaction(db, async (tx) => {
            const wRef = doc(db, 'wallets', w.uid);
            const wSnap = await tx.get(wRef);
            const prevEarn = wSnap.exists() ? Number(wSnap.data().creatorEarningsNpr || 0) : 0;
            const prevWithdrawn = wSnap.exists() ? Number(wSnap.data().totalWithdrawnNpr || 0) : 0;
            const nextEarn = Math.max(0, prevEarn - w.amountNpr);
            tx.set(
              wRef,
              {
                uid: w.uid,
                creatorEarningsNpr: nextEarn,
                totalWithdrawnNpr: prevWithdrawn + w.amountNpr,
                updatedAt: serverTimestamp(),
              },
              { merge: true }
            );
            tx.update(doc(db, 'withdrawalRequests', w.id), {
              status: 'paid',
              paymentRef,
              reviewedBy: fbUser?.email || ADMIN_EMAIL,
              reviewedAt: serverTimestamp(),
            });
            tx.set(doc(collection(db, 'walletTransactions')), {
              uid: w.uid,
              type: 'withdrawal',
              amountNpr: -w.amountNpr,
              balanceAfterNpr: nextEarn,
              description: `Withdrawal payout (${paymentRef})`,
              referenceId: w.id,
              createdAt: serverTimestamp(),
            });
          });
        } else {
          await updateDoc(doc(db, 'withdrawalRequests', w.id), {
            status,
            ...(rejectionReason ? { rejectionReason } : {}),
            reviewedBy: fbUser?.email || ADMIN_EMAIL,
            reviewedAt: serverTimestamp(),
          });
        }
      });
      await writeAuditLog(
        `withdrawal_${status}`,
        `Marked withdrawal ${w.id} (${formatNpr(w.amountNpr)}) as ${status}`,
        { targetUid: w.uid, targetId: w.id, amountNpr: w.amountNpr }
      );
      notify(`Withdrawal marked ${status}.`);
    } catch (err) {
      const msg = formatAdminError(err, `Failed to mark withdrawal ${status}.`);
      notify(msg, 'err');
      throw new Error(msg);
    } finally {
      setBusyId(null);
    }
  };

  const updateWithdrawalStatus = (
    w: WithdrawalRequest,
    status: 'approved' | 'paid' | 'rejected'
  ) => {
    if (busyId) return;
    if (status === 'paid') {
      setPromptModal({
        title: 'Mark Withdrawal Paid',
        subtitle: `${formatNpr(w.amountNpr)} to eSewa ${w.recipientEsewa}`,
        label: 'eSewa payout reference ID',
        placeholder: 'Enter payout transaction reference',
        confirmText: 'Confirm Paid',
        value: '',
        error: '',
        submitting: false,
        onConfirm: (ref) => commitWithdrawalStatus(w, 'paid', ref),
      });
      return;
    }
    if (status === 'rejected') {
      setPromptModal({
        title: 'Reject Withdrawal',
        subtitle: `${formatNpr(w.amountNpr)} · @${w.userUsername}`,
        label: 'Rejection reason',
        placeholder: 'e.g. Invalid eSewa number',
        confirmText: 'Reject Withdrawal',
        danger: true,
        value: '',
        error: '',
        submitting: false,
        onConfirm: (reason) => commitWithdrawalStatus(w, 'rejected', '', reason),
      });
      return;
    }
    void commitWithdrawalStatus(w, 'approved').catch(() => {});
  };

  const toggleUserField = async (
    u: UserDoc,
    field: 'suspended' | 'liveAccessEnabled' | 'paidLive',
    suspendReason = ''
  ) => {
    if (busyId) return;
    const nextVal = !u[field];
    setBusyId(`user:${u.uid}:${field}`);
    try {
      await runWithTokenRetry(async () => {
        const batch = writeBatch(db);
        const userPatch: Record<string, unknown> = {
          uid: u.uid,
          displayName: u.displayName,
          username: u.username,
          [field]: nextVal,
          updatedAt: serverTimestamp(),
        };
        if (field === 'paidLive') {
          userPatch.isPaidLive = nextVal;
        }
        if (field === 'suspended') {
          userPatch.isSuspended = nextVal;
          userPatch.suspendReason = nextVal ? suspendReason : '';
          userPatch.suspendedUntil = null;
        }
        const userRef = doc(db, 'users', u.uid);
        const userExists = usersRaw.some((row) => row.uid === u.uid);
        if (userExists) {
          batch.update(userRef, userPatch);
        } else {
          batch.set(userRef, userPatch, { merge: true });
        }

        if (field === 'paidLive') {
          const pubRef = doc(db, 'publicProfiles', u.uid);
          const pubPatch = {
            uid: u.uid,
            displayName: u.displayName,
            username: u.username,
            usernameLower: u.username.toLowerCase(),
            paidLive: nextVal,
            updatedAt: serverTimestamp(),
          };
          if (publicProfilesRaw[u.uid]) {
            batch.update(pubRef, pubPatch);
          } else {
            batch.set(pubRef, pubPatch, { merge: true });
          }
        }
        await batch.commit();
      });

      await writeAuditLog(
        `user_${field}`,
        `Set ${field}=${nextVal} for @${u.username}${suspendReason ? ` (${suspendReason})` : ''}`,
        { targetUid: u.uid }
      );
      const label =
        field === 'suspended'
          ? nextVal
            ? `Suspended @${u.username}.`
            : `Unsuspended @${u.username}.`
          : field === 'liveAccessEnabled'
            ? nextVal
              ? `Live access enabled for @${u.username}.`
              : `Live access blocked for @${u.username}.`
            : nextVal
              ? `Paid Live enabled for @${u.username}.`
              : `Paid Live turned off for @${u.username}.`;
      notify(label);
    } catch (err) {
      notify(formatAdminError(err, `Failed to update ${field} for @${u.username}.`), 'err');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleSuspend = (u: UserDoc) => {
    if (busyId) return;
    if (u.suspended) {
      void toggleUserField(u, 'suspended');
      return;
    }
    setPromptModal({
      title: `Suspend @${u.username}`,
      subtitle: `${u.displayName} · ${u.email || u.phoneNumber || u.uid.slice(0, 8)}`,
      label: 'Suspension reason',
      placeholder: 'e.g. Policy violation or abusive behavior',
      confirmText: 'Suspend Account',
      danger: true,
      value: '',
      error: '',
      submitting: false,
      onConfirm: (reason) => toggleUserField(u, 'suspended', reason),
    });
  };

  const openAdjustWalletModal = (u: UserDoc) => {
    if (busyId) return;
    setAdjustModal({
      user: u,
      mode: 'credit',
      amount: '',
      reason: '',
      error: '',
      submitting: false,
    });
  };

  const submitWalletAdjustment = async () => {
    if (!adjustModal || adjustModal.submitting) return;
    const rawNum = Math.round(Number(adjustModal.amount));
    const reason = adjustModal.reason.trim();
    if (!Number.isFinite(rawNum) || rawNum <= 0) {
      setAdjustModal((prev) => (prev ? { ...prev, error: 'Enter a valid NPR amount greater than 0.' } : null));
      return;
    }
    if (!reason) {
      setAdjustModal((prev) => (prev ? { ...prev, error: 'Please enter an audit reason.' } : null));
      return;
    }
    const delta = adjustModal.mode === 'credit' ? rawNum : -rawNum;
    const u = adjustModal.user;

    setAdjustModal((prev) => (prev ? { ...prev, submitting: true, error: '' } : null));
    setBusyId(`wallet:${u.uid}`);
    try {
      let nextBalance = 0;
      await runWithTokenRetry(async () => {
        await runTransaction(db, async (tx) => {
          const wRef = doc(db, 'wallets', u.uid);
          const snap = await tx.get(wRef);
          const prev = snap.exists() ? Number(snap.data().availableBalanceNpr || 0) : 0;
          nextBalance = Math.max(0, prev + delta);
          if (snap.exists()) {
            tx.update(wRef, {
              uid: u.uid,
              availableBalanceNpr: nextBalance,
              updatedAt: serverTimestamp(),
            });
          } else {
            tx.set(
              wRef,
              {
                uid: u.uid,
                availableBalanceNpr: nextBalance,
                updatedAt: serverTimestamp(),
              },
              { merge: true }
            );
          }
          tx.set(doc(collection(db, 'walletTransactions')), {
            uid: u.uid,
            type: 'admin_adjust',
            amountNpr: delta,
            balanceAfterNpr: nextBalance,
            description: `Admin adjustment: ${reason}`,
            createdAt: serverTimestamp(),
          });
        });
      });

      await writeAuditLog('wallet_manual_adjust', `Adjusted @${u.username} by NPR ${delta}: ${reason}`, {
        targetUid: u.uid,
        amountNpr: delta,
      });
      setAdjustModal(null);
      notify(`Updated @${u.username} wallet (${delta > 0 ? '+' : ''}${formatNpr(delta)} → ${formatNpr(nextBalance)}).`);
    } catch (err) {
      const msg = formatAdminError(err, `Failed to adjust wallet for @${u.username}.`);
      setAdjustModal((prev) => (prev ? { ...prev, submitting: false, error: msg } : null));
      notify(msg, 'err');
    } finally {
      setBusyId(null);
    }
  };

  const moderateStream = async (s: StreamDoc, status: 'ended' | 'flagged') => {
    if (busyId) return;
    setBusyId(`stream:${s.id}`);
    try {
      await runWithTokenRetry(async () => {
        const batch = writeBatch(db);
        batch.set(
          doc(db, 'streams', s.id),
          {
            status,
            endedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
        if (s.hostUid) {
          batch.set(
            doc(db, 'publicProfiles', s.hostUid),
            {
              uid: s.hostUid,
              liveNow: false,
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          );
        }
        await batch.commit();
      });
      await writeAuditLog(`stream_${status}`, `Stream ${s.id} (@${s.hostUsername}) marked ${status}`, {
        targetUid: s.hostUid,
        targetId: s.id,
      });
      notify(`Stream marked ${status}.`);
    } catch (err) {
      notify(formatAdminError(err, 'Failed to moderate stream.'), 'err');
    } finally {
      setBusyId(null);
    }
  };

  const seedDefaultGifts = async () => {
    try {
      await runWithTokenRetry(async () => {
        const existing = await getDocs(collection(db, 'giftConfig'));
        const batch = writeBatch(db);
        DEFAULT_GIFTS.forEach((g) => {
          batch.set(doc(db, 'giftConfig', g.id), g, { merge: existing.size > 0 });
        });
        await batch.commit();
      });
      notify('Seeded default 6 TapCast gifts.');
    } catch (err) {
      notify(formatAdminError(err, 'Failed to seed gifts.'), 'err');
    }
  };

  const saveGiftRow = async (g: GiftConfig) => {
    try {
      await runWithTokenRetry(() => setDoc(doc(db, 'giftConfig', g.id), g));
      await writeAuditLog('gift_config_updated', `Updated gift ${g.id} (price ${g.priceNpr}, comm ${g.commissionNpr})`);
      notify(`Saved ${g.name}.`);
    } catch (err) {
      notify(formatAdminError(err, `Failed to save ${g.name}.`), 'err');
    }
  };

  const savePlatformConfig = async () => {
    try {
      await runWithTokenRetry(() =>
        setDoc(doc(db, 'platformConfig', 'default'), {
          ...platformCfg,
          updatedAt: serverTimestamp(),
        })
      );
      await writeAuditLog('platform_config_updated', 'Updated platform revenue settings');
      notify('Platform settings saved.');
    } catch (err) {
      notify(formatAdminError(err, 'Failed to save platform settings.'), 'err');
    }
  };

  // Sign-in gate
  if (!authReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#08090C] text-[#9CA3B2]">
        <Loader2 className="h-6 w-6 animate-spin" />
      </div>
    );
  }

  if (!isAuthorized) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#08090C] p-6">
        <div className="w-full max-w-md space-y-5 rounded-[16px] border border-[#222733] bg-[#12151C] p-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-[10px] border border-[#F42A5E]/35 bg-[#F42A5E]/10 text-[#F42A5E]">
              <Shield className="h-5 w-5" />
            </div>
            <div>
              <h1 className="font-display text-lg font-bold text-[#F6F7FA]">TapCast Control</h1>
              <p className="text-xs text-[#9CA3B2]">Restricted Administrator Console</p>
            </div>
          </div>

          {isLocalFile && (
            <div className="flex items-start gap-2.5 rounded-[10px] border border-[#F59E0B]/40 bg-[#F59E0B]/10 p-3 text-xs text-[#F59E0B]">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                This console was opened over <code>file://</code> or <code>content://</code>. Host it over HTTPS or <code>localhost</code> for Google Sign-In to work.
              </span>
            </div>
          )}

          {authError && (
            <div className="rounded-[8px] border border-[#EF4444]/35 bg-[#EF4444]/10 p-3 text-xs text-[#EF4444]">
              {authError}
            </div>
          )}

          {fbUser && !isAuthorized && (
            <div className="rounded-[8px] border border-[#EF4444]/35 bg-[#EF4444]/10 p-3 text-xs text-[#EF4444]">
              Signed in as {fbUser.email || 'unknown'}. Only verified {ADMIN_EMAIL} may access this console.
            </div>
          )}

          <button
            type="button"
            disabled={signingIn || isLocalFile}
            onClick={handleAdminSignIn}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[10px] bg-[#F42A5E] text-sm font-semibold text-white hover:bg-[#e11f52] disabled:opacity-50"
          >
            {signingIn && <Loader2 className="h-4 w-4 animate-spin" />}
            <span>Sign in with Google</span>
          </button>

          <a
            href="/"
            className="flex min-h-[40px] items-center justify-center gap-2 text-xs text-[#9CA3B2] hover:text-[#F6F7FA]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to TapCast App</span>
          </a>
        </div>
      </div>
    );
  }

  // Merge users, publicProfiles, and wallets so web-created accounts missing a doc still appear
  const usersByUid = new Map<string, UserDoc>();
  usersRaw.forEach((u) => {
    const pub = publicProfilesRaw[u.uid];
    usersByUid.set(u.uid, {
      ...u,
      displayName: u.displayName !== 'User' ? u.displayName : pub?.displayName || u.displayName,
      username: u.username || pub?.username || u.uid.slice(0, 6),
      photoUrl: u.photoUrl || pub?.photoUrl || '',
      paidLive: u.paidLive || Boolean(pub?.paidLive),
    });
  });
  Object.values(publicProfilesRaw).forEach((pub) => {
    if (!usersByUid.has(pub.uid)) {
      usersByUid.set(pub.uid, pub);
    }
  });
  Object.keys(walletsByUid).forEach((uid) => {
    if (!usersByUid.has(uid)) {
      usersByUid.set(uid, {
        uid,
        email: '',
        phoneNumber: '',
        displayName: 'User',
        username: uid.slice(0, 6),
        bio: '',
        photoUrl: '',
        bannerUrl: '',
        paidLive: false,
        liveAccessEnabled: true,
        suspended: false,
        suspendedUntil: null,
        suspendReason: '',
        termsAccepted: false,
        freeLiveDate: '',
        freeLiveSecondsUsed: 0,
        followersCount: 0,
        followingCount: 0,
      });
    }
  });
  const users = Array.from(usersByUid.values()).sort((a, b) =>
    a.displayName.localeCompare(b.displayName)
  );
  const filteredUsers = userSearch.trim()
    ? users.filter((u) => {
        const q = userSearch.trim().toLowerCase();
        return (
          u.displayName.toLowerCase().includes(q) ||
          u.username.toLowerCase().includes(q) ||
          u.email.toLowerCase().includes(q) ||
          u.uid.toLowerCase().includes(q)
        );
      })
    : users;

  const pendingDeposits = deposits.filter((d) => d.status === 'pending').length;
  const pendingKyc = activations.filter((a) => a.status === 'pending').length;
  const pendingWithdrawals = withdrawals.filter((w) => w.status === 'pending').length;
  const activeStreamsCount = streams.filter((s) => s.status === 'live').length;
  const giftVolumeNpr = giftTx.reduce((acc, g) => acc + g.priceNpr, 0);

  const nav: Array<{ id: AdminSection; label: string; icon: typeof Shield; count?: number }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'kyc', label: 'Paid Live KYC', icon: BadgeCheck, count: pendingKyc },
    { id: 'deposits', label: 'eSewa Deposits', icon: Wallet, count: pendingDeposits },
    { id: 'withdrawals', label: 'Withdrawals', icon: ExternalLink, count: pendingWithdrawals },
    { id: 'users', label: 'Users & Access', icon: Users },
    { id: 'streams', label: 'Live Rooms', icon: Radio, count: activeStreamsCount },
    { id: 'gifts', label: 'Gifts & Config', icon: Gift },
    { id: 'logs', label: 'Audit Logs', icon: ScrollText },
  ];

  return (
    <div className="flex min-h-screen bg-[#0D0F14] text-[#F6F7FA]">
      {/* Sidebar */}
      <aside className="hidden w-60 shrink-0 flex-col border-r border-[#222733] bg-[#08090C] p-4 md:flex">
        <div className="mb-6 flex items-center gap-2.5 px-2">
          <span className="h-2.5 w-2.5 rounded-full bg-[#F42A5E]" />
          <span className="font-display text-lg font-bold tracking-tight">TapCast Control</span>
        </div>

        <nav className="flex-1 space-y-1">
          {nav.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateSection(item.id)}
                className={`flex min-h-[42px] w-full items-center justify-between rounded-[8px] px-3 text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-[#181C25] text-[#F6F7FA]'
                    : 'text-[#9CA3B2] hover:bg-[#12151C] hover:text-[#F6F7FA]'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className={`h-4 w-4 ${active ? 'text-[#F42A5E]' : ''}`} />
                  <span>{item.label}</span>
                </span>
                {Boolean(item.count) && (
                  <span className="font-mono-num text-[11px] font-bold text-[#F59E0B]">
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-[#222733] pt-4">
          <p className="mb-2 truncate px-2 text-[11px] text-[#636B7D]">{fbUser?.email}</p>
          <a
            href="/"
            className="mb-1 flex min-h-[38px] items-center gap-2 rounded-[8px] px-3 text-xs text-[#9CA3B2] hover:bg-[#12151C] hover:text-[#F6F7FA]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Consumer App</span>
          </a>
          <button
            type="button"
            onClick={() => void signOut(auth)}
            className="flex min-h-[38px] w-full items-center gap-2 rounded-[8px] px-3 text-xs font-medium text-[#EF4444] hover:bg-[#EF4444]/10"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="min-w-0 flex-1 flex flex-col">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#222733] bg-[#0D0F14] px-6 py-4">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handleControlBack}
              aria-label="Go back"
              title={sectionHistory.length > 0 || section !== 'overview' ? 'Back' : 'Back to TapCast App'}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#222733] bg-[#12151C] text-[#F6F7FA] transition-colors hover:bg-[#181C25]"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <h1 className="font-display text-lg font-bold">
              {nav.find((n) => n.id === section)?.label}
            </h1>
          </div>
          <div className="flex items-center gap-2 md:hidden">
            <select
              value={section}
              onChange={(e) => navigateSection(e.target.value as AdminSection)}
              className="rounded-[8px] border border-[#222733] bg-[#12151C] px-3 py-2 text-xs text-[#F6F7FA]"
            >
              {nav.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.label}
                </option>
              ))}
            </select>
          </div>
          {statusMsg && (
            <span
              className={`text-xs font-medium ${
                statusMsg.tone === 'err' ? 'text-[#EF4444]' : 'text-[#22C55E]'
              }`}
            >
              {statusMsg.text}
            </span>
          )}
        </header>

        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {dataError && (
            <div className="flex items-start gap-2.5 rounded-[10px] border border-[#EF4444]/40 bg-[#EF4444]/10 p-3 text-xs text-[#EF4444]">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{dataError}</span>
            </div>
          )}
          {section === 'overview' && (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <Metric label="Total Users" value={String(users.length)} />
              <Metric label="Active Live Rooms" value={String(activeStreamsCount)} accent="pink" />
              <Metric label="Pending Deposits" value={String(pendingDeposits)} accent="amber" />
              <Metric label="Pending Paid Live KYC" value={String(pendingKyc)} accent="amber" />
              <Metric label="Pending Withdrawals" value={String(pendingWithdrawals)} accent="amber" />
              <Metric label="Gift Volume" value={formatNpr(giftVolumeNpr)} accent="green" />
            </div>
          )}

          {section === 'kyc' && (
            <div className="space-y-3">
              {activations.length === 0 ? (
                <EmptyState text="No Paid Live KYC requests." />
              ) : (
                activations.map((a) => (
                  <div
                    key={a.id}
                    className="rounded-[12px] border border-[#222733] bg-[#12151C] p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="font-display text-sm font-semibold">
                          {a.userName} · @{a.userUsername}
                        </p>
                        <p className="font-mono-num text-xs text-[#9CA3B2]">
                          {a.govIdType} · eSewa {a.senderEsewa} · Ref {a.transactionId} · {formatNpr(a.feeNpr)}
                        </p>
                        <p className="text-xs text-[#636B7D]">{formatRelativeTime(a.createdAtMs)}</p>
                      </div>
                      <span className="text-xs font-semibold capitalize text-[#F59E0B]">{a.status}</span>
                    </div>
                    <div className="flex flex-wrap gap-3">
                      <button
                        type="button"
                        onClick={() => setImageModalUrl(a.idFrontUrl)}
                        className="rounded-[8px] border border-[#303746] bg-[#181C25] px-3 py-2 text-xs text-[#F6F7FA]"
                      >
                        View ID Front
                      </button>
                      <button
                        type="button"
                        onClick={() => setImageModalUrl(a.idBackUrl)}
                        className="rounded-[8px] border border-[#303746] bg-[#181C25] px-3 py-2 text-xs text-[#F6F7FA]"
                      >
                        View ID Back
                      </button>
                      {a.status === 'pending' && (
                        <>
                          <button
                            type="button"
                            disabled={busyId === a.id}
                            onClick={() => void approveActivation(a)}
                            className="flex items-center gap-1 rounded-[8px] bg-[#22C55E] px-3.5 py-2 text-xs font-semibold text-[#08090C]"
                          >
                            <Check className="h-3.5 w-3.5" />
                            <span>Approve Paid Live</span>
                          </button>
                          <button
                            type="button"
                            disabled={busyId === a.id}
                            onClick={() => void rejectActivation(a)}
                            className="rounded-[8px] border border-[#EF4444]/40 bg-[#EF4444]/10 px-3.5 py-2 text-xs font-semibold text-[#EF4444]"
                          >
                            Reject
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {section === 'deposits' && (
            <div className="space-y-3">
              {deposits.length === 0 ? (
                <EmptyState text="No eSewa deposit requests." />
              ) : (
                deposits.map((d) => (
                  <div
                    key={d.id}
                    className="flex flex-wrap items-center justify-between gap-4 rounded-[12px] border border-[#222733] bg-[#12151C] p-4"
                  >
                    <div>
                      <p className="font-mono-num text-sm font-bold text-[#F6F7FA]">
                        {formatNpr(d.amountNpr)} · {d.userName} (@{d.userUsername})
                      </p>
                      <p className="font-mono-num text-xs text-[#9CA3B2]">
                        From {d.senderEsewa} · Ref {d.transactionId} · {formatRelativeTime(d.createdAtMs)}
                      </p>
                      <p className="mt-0.5 text-xs capitalize text-[#F59E0B]">{d.status}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {d.screenshotUrl && (
                        <button
                          type="button"
                          onClick={() => setImageModalUrl(d.screenshotUrl)}
                          className="rounded-[8px] border border-[#303746] bg-[#181C25] px-3 py-2 text-xs text-[#F6F7FA]"
                        >
                          Screenshot
                        </button>
                      )}
                      {d.status === 'pending' && (
                        <>
                          <button
                            type="button"
                            disabled={busyId === d.id}
                            onClick={() => void approveDeposit(d)}
                            className="rounded-[8px] bg-[#22C55E] px-3.5 py-2 text-xs font-semibold text-[#08090C]"
                          >
                            Approve &amp; Credit
                          </button>
                          <button
                            type="button"
                            disabled={busyId === d.id}
                            onClick={() => void rejectDeposit(d)}
                            className="rounded-[8px] border border-[#EF4444]/40 bg-[#EF4444]/10 px-3.5 py-2 text-xs font-semibold text-[#EF4444]"
                          >
                            Reject
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {section === 'withdrawals' && (
            <div className="space-y-3">
              {withdrawals.length === 0 ? (
                <EmptyState text="No withdrawal requests." />
              ) : (
                withdrawals.map((w) => (
                  <div
                    key={w.id}
                    className="flex flex-wrap items-center justify-between gap-4 rounded-[12px] border border-[#222733] bg-[#12151C] p-4"
                  >
                    <div>
                      <p className="font-mono-num text-sm font-bold text-[#F6F7FA]">
                        {formatNpr(w.amountNpr)} · {w.accountName} (@{w.userUsername})
                      </p>
                      <p className="font-mono-num text-xs text-[#9CA3B2]">
                        To eSewa {w.recipientEsewa} · {formatRelativeTime(w.createdAtMs)}
                      </p>
                      {w.note && <p className="text-xs text-[#636B7D]">Note: {w.note}</p>}
                      <p className="mt-0.5 text-xs capitalize text-[#F59E0B]">
                        {w.status} {w.paymentRef ? `· ${w.paymentRef}` : ''}
                      </p>
                    </div>
                    {w.status !== 'paid' && w.status !== 'rejected' && (
                      <div className="flex flex-wrap gap-2">
                        {w.status === 'pending' && (
                          <button
                            type="button"
                            onClick={() => void updateWithdrawalStatus(w, 'approved')}
                            className="rounded-[8px] border border-[#303746] bg-[#181C25] px-3 py-2 text-xs text-[#F6F7FA]"
                          >
                            Approve
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void updateWithdrawalStatus(w, 'paid')}
                          className="rounded-[8px] bg-[#22C55E] px-3.5 py-2 text-xs font-semibold text-[#08090C]"
                        >
                          Mark Paid
                        </button>
                        <button
                          type="button"
                          onClick={() => void updateWithdrawalStatus(w, 'rejected')}
                          className="rounded-[8px] border border-[#EF4444]/40 bg-[#EF4444]/10 px-3.5 py-2 text-xs font-semibold text-[#EF4444]"
                        >
                          Reject
                        </button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          {section === 'users' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <input
                  type="text"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="Search by name, @username, email, or UID..."
                  className="min-h-[40px] w-full max-w-sm rounded-[8px] border border-[#222733] bg-[#12151C] px-3 text-xs text-[#F6F7FA] placeholder:text-[#636B7D] focus:border-[#F42A5E] focus:outline-none"
                />
                <span className="text-xs text-[#9CA3B2]">
                  {filteredUsers.length} account{filteredUsers.length === 1 ? '' : 's'}
                </span>
              </div>
              <div className="overflow-x-auto rounded-[12px] border border-[#222733] bg-[#12151C]">
                <table className="w-full min-w-[760px] text-left text-xs">
                  <thead className="border-b border-[#222733] text-[#9CA3B2]">
                    <tr>
                      <th className="px-4 py-3">User</th>
                      <th className="px-4 py-3">Balance / Earnings</th>
                      <th className="px-4 py-3">Paid Live</th>
                      <th className="px-4 py-3">Live Access</th>
                      <th className="px-4 py-3">Suspended</th>
                      <th className="px-4 py-3 text-right">Wallet</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#222733]">
                    {filteredUsers.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-8 text-center text-[#636B7D]">
                          No matching user accounts found.
                        </td>
                      </tr>
                    ) : (
                      filteredUsers.map((u) => {
                        const w = walletsByUid[u.uid];
                        const isPaidBusy = busyId === `user:${u.uid}:paidLive`;
                        const isAccessBusy = busyId === `user:${u.uid}:liveAccessEnabled`;
                        const isSuspendBusy = busyId === `user:${u.uid}:suspended`;
                        const isWalletBusy = busyId === `wallet:${u.uid}`;
                        return (
                          <tr key={u.uid} className="hover:bg-[#181C25]/60">
                            <td className="px-4 py-3">
                              <div className="flex items-center gap-1.5">
                                <p className="font-semibold text-[#F6F7FA]">{u.displayName}</p>
                                {u.paidLive && <VerifiedBadge size={14} />}
                              </div>
                              <p className="text-[#9CA3B2]">
                                @{u.username}
                                {u.email || u.phoneNumber ? ` · ${u.email || u.phoneNumber}` : ''}
                              </p>
                              {u.suspended && u.suspendReason && (
                                <p className="mt-0.5 text-[11px] text-[#EF4444]">
                                  Reason: {u.suspendReason}
                                </p>
                              )}
                            </td>
                            <td className="font-mono-num px-4 py-3">
                              {formatNpr(w?.availableBalanceNpr || 0)} /{' '}
                              <span className="text-[#22C55E]">
                                {formatNpr(w?.creatorEarningsNpr || 0)}
                              </span>
                            </td>
                            <td className="px-4 py-3">
                              <button
                                type="button"
                                disabled={Boolean(busyId)}
                                onClick={() => void toggleUserField(u, 'paidLive')}
                                className={`rounded-[6px] border px-2.5 py-1 font-semibold disabled:opacity-50 ${
                                  u.paidLive
                                    ? 'border-[#1D9BF0]/40 bg-[#1D9BF0]/10 text-[#1D9BF0]'
                                    : 'border-[#303746] text-[#9CA3B2]'
                                }`}
                              >
                                {isPaidBusy ? 'Saving...' : u.paidLive ? 'Verified' : 'Off'}
                              </button>
                            </td>
                            <td className="px-4 py-3">
                              <button
                                type="button"
                                disabled={Boolean(busyId)}
                                onClick={() => void toggleUserField(u, 'liveAccessEnabled')}
                                className={`rounded-[6px] border px-2.5 py-1 font-semibold disabled:opacity-50 ${
                                  u.liveAccessEnabled
                                    ? 'border-[#22C55E]/40 bg-[#22C55E]/10 text-[#22C55E]'
                                    : 'border-[#EF4444]/40 bg-[#EF4444]/10 text-[#EF4444]'
                                }`}
                              >
                                {isAccessBusy
                                  ? 'Saving...'
                                  : u.liveAccessEnabled
                                    ? 'Enabled'
                                    : 'Blocked'}
                              </button>
                            </td>
                            <td className="px-4 py-3">
                              <button
                                type="button"
                                disabled={Boolean(busyId)}
                                onClick={() => handleToggleSuspend(u)}
                                className={`rounded-[6px] border px-2.5 py-1 font-semibold disabled:opacity-50 ${
                                  u.suspended
                                    ? 'border-[#EF4444]/40 bg-[#EF4444]/10 text-[#EF4444]'
                                    : 'border-[#303746] text-[#9CA3B2]'
                                }`}
                              >
                                {isSuspendBusy ? 'Saving...' : u.suspended ? 'Suspended' : 'Active'}
                              </button>
                            </td>
                            <td className="px-4 py-3 text-right">
                              <button
                                type="button"
                                disabled={Boolean(busyId)}
                                onClick={() => openAdjustWalletModal(u)}
                                className="rounded-[6px] border border-[#303746] bg-[#181C25] px-2.5 py-1 text-[#F6F7FA] hover:bg-[#1F2430] disabled:opacity-50"
                              >
                                {isWalletBusy ? 'Saving...' : 'Adjust NPR'}
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {section === 'streams' && (
            <div className="space-y-3">
              {streams.length === 0 ? (
                <EmptyState text="No streams recorded yet." />
              ) : (
                streams.map((s) => (
                  <div
                    key={s.id}
                    className="flex flex-wrap items-center justify-between gap-4 rounded-[12px] border border-[#222733] bg-[#12151C] p-4"
                  >
                    <div>
                      <p className="font-display text-sm font-semibold text-[#F6F7FA]">
                        {s.title} <span className="text-[#9CA3B2]">· @{s.hostUsername}</span>
                      </p>
                      <p className="font-mono-num text-xs text-[#9CA3B2]">
                        {s.status.toUpperCase()} · {s.viewerCount} viewers · {s.guestCount} co-hosts · {formatRelativeTime(s.createdAtMs)}
                      </p>
                    </div>
                    {s.status === 'live' && (
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => void moderateStream(s, 'flagged')}
                          className="rounded-[8px] border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-3 py-2 text-xs font-semibold text-[#F59E0B]"
                        >
                          Flag &amp; End
                        </button>
                        <button
                          type="button"
                          onClick={() => void moderateStream(s, 'ended')}
                          className="rounded-[8px] border border-[#EF4444]/40 bg-[#EF4444]/10 px-3 py-2 text-xs font-semibold text-[#EF4444]"
                        >
                          End Stream
                        </button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          {section === 'gifts' && (
            <div className="space-y-6">
              <div className="rounded-[12px] border border-[#222733] bg-[#12151C] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="font-display text-sm font-semibold">Gift Catalog</h2>
                  <button
                    type="button"
                    onClick={() => void seedDefaultGifts()}
                    className="rounded-[8px] border border-[#303746] bg-[#181C25] px-3 py-2 text-xs font-semibold text-[#F6F7FA]"
                  >
                    Seed Default 6 Gifts
                  </button>
                </div>

                <div className="space-y-2.5">
                  {gifts.map((g, idx) => (
                    <div
                      key={g.id}
                      className="grid grid-cols-2 items-center gap-2 rounded-[8px] border border-[#222733] bg-[#0D0F14] p-3 sm:grid-cols-6"
                    >
                      <span className="text-sm font-semibold">
                        {g.emoji} {g.name}
                      </span>
                      <input
                        type="number"
                        value={g.priceNpr}
                        onChange={(e) => {
                          const price = Number(e.target.value);
                          setGifts((prev) =>
                            prev.map((item, i) =>
                              i === idx
                                ? { ...item, priceNpr: price, creatorNetNpr: Math.max(0, price - item.commissionNpr) }
                                : item
                            )
                          );
                        }}
                        className="font-mono-num rounded-[6px] border border-[#222733] bg-[#12151C] px-2 py-1.5 text-xs"
                        aria-label={`${g.name} price`}
                      />
                      <input
                        type="number"
                        value={g.commissionNpr}
                        onChange={(e) => {
                          const comm = Number(e.target.value);
                          setGifts((prev) =>
                            prev.map((item, i) =>
                              i === idx
                                ? { ...item, commissionNpr: comm, creatorNetNpr: Math.max(0, item.priceNpr - comm) }
                                : item
                            )
                          );
                        }}
                        className="font-mono-num rounded-[6px] border border-[#222733] bg-[#12151C] px-2 py-1.5 text-xs"
                        aria-label={`${g.name} commission`}
                      />
                      <span className="font-mono-num text-xs text-[#22C55E]">
                        Net {g.creatorNetNpr}
                      </span>
                      <label className="flex items-center gap-1.5 text-xs text-[#9CA3B2]">
                        <input
                          type="checkbox"
                          checked={g.enabled}
                          onChange={(e) =>
                            setGifts((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, enabled: e.target.checked } : item
                              )
                            )
                          }
                        />
                        Enabled
                      </label>
                      <button
                        type="button"
                        onClick={() => void saveGiftRow(g)}
                        className="rounded-[6px] bg-[#F42A5E] px-3 py-1.5 text-xs font-semibold text-white"
                      >
                        Save
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-[12px] border border-[#222733] bg-[#12151C] p-5 space-y-4">
                <h2 className="font-display text-sm font-semibold">Revenue Configuration</h2>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="space-y-1 text-xs text-[#9CA3B2]">
                    <span>Minimum Withdrawal (NPR)</span>
                    <input
                      type="number"
                      value={platformCfg.minWithdrawalNpr}
                      onChange={(e) =>
                        setPlatformCfg((p) => ({ ...p, minWithdrawalNpr: Number(e.target.value) }))
                      }
                      className="font-mono-num min-h-[42px] w-full rounded-[8px] border border-[#222733] bg-[#0D0F14] px-3 text-sm text-[#F6F7FA]"
                    />
                  </label>
                  <label className="space-y-1 text-xs text-[#9CA3B2]">
                    <span>Processing Fee (%)</span>
                    <input
                      type="number"
                      step="0.1"
                      value={platformCfg.processingFeePercent}
                      onChange={(e) =>
                        setPlatformCfg((p) => ({ ...p, processingFeePercent: Number(e.target.value) }))
                      }
                      className="font-mono-num min-h-[42px] w-full rounded-[8px] border border-[#222733] bg-[#0D0F14] px-3 text-sm text-[#F6F7FA]"
                    />
                  </label>
                </div>
                <button
                  type="button"
                  onClick={() => void savePlatformConfig()}
                  className="rounded-[8px] bg-[#F42A5E] px-5 py-2.5 text-xs font-semibold text-white"
                >
                  Save Revenue Settings
                </button>
              </div>
            </div>
          )}

          {section === 'logs' && (
            <div className="divide-y divide-[#222733] rounded-[12px] border border-[#222733] bg-[#12151C]">
              {logs.length === 0 ? (
                <EmptyState text="No audit logs recorded yet." />
              ) : (
                logs.map((l) => (
                  <div key={l.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs">
                    <div>
                      <p className="font-semibold text-[#F6F7FA]">{l.summary}</p>
                      <p className="text-[#9CA3B2]">
                        {l.action} · {l.adminEmail} · {formatRelativeTime(l.createdAtMs)}
                      </p>
                    </div>
                    {Boolean(l.amountNpr) && (
                      <span className="font-mono-num font-semibold text-[#F59E0B]">
                        {formatNpr(l.amountNpr || 0)}
                      </span>
                    )}
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>

      {/* Adjust Wallet Modal */}
      {adjustModal && (
        <div
          onClick={() => !adjustModal.submitting && setAdjustModal(null)}
          className="fixed inset-0 z-[110] flex items-center justify-center bg-[#08090C]/85 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-4 rounded-[16px] border border-[#222733] bg-[#12151C] p-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <button
                  type="button"
                  disabled={adjustModal.submitting}
                  onClick={() => setAdjustModal(null)}
                  className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#303746] bg-[#181C25] text-[#F6F7FA] hover:bg-[#1F2430] disabled:opacity-50"
                  aria-label="Back"
                >
                  <ArrowLeft className="h-4 w-4" />
                </button>
                <div>
                  <h2 className="font-display text-base font-bold text-[#F6F7FA]">
                    Adjust Wallet Balance
                  </h2>
                  <p className="text-xs text-[#9CA3B2]">
                    {adjustModal.user.displayName} · @{adjustModal.user.username}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={adjustModal.submitting}
                onClick={() => setAdjustModal(null)}
                className="flex h-8 w-8 items-center justify-center rounded-full border border-[#303746] text-[#9CA3B2] hover:text-[#F6F7FA]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="rounded-[10px] border border-[#222733] bg-[#0D0F14] px-3.5 py-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[#9CA3B2]">Current Available</span>
                <span className="font-mono-num font-semibold text-[#F6F7FA]">
                  {formatNpr(walletsByUid[adjustModal.user.uid]?.availableBalanceNpr || 0)}
                </span>
              </div>
              {Number(adjustModal.amount) > 0 && (
                <div className="mt-1 flex items-center justify-between border-t border-[#222733] pt-1">
                  <span className="text-[#9CA3B2]">After Adjustment</span>
                  <span className="font-mono-num font-semibold text-[#22C55E]">
                    {formatNpr(
                      Math.max(
                        0,
                        (walletsByUid[adjustModal.user.uid]?.availableBalanceNpr || 0) +
                          (adjustModal.mode === 'credit'
                            ? Math.round(Number(adjustModal.amount))
                            : -Math.round(Number(adjustModal.amount)))
                      )
                    )}
                  </span>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setAdjustModal((p) => (p ? { ...p, mode: 'credit', error: '' } : null))}
                className={`min-h-[40px] rounded-[8px] border text-xs font-semibold ${
                  adjustModal.mode === 'credit'
                    ? 'border-[#22C55E]/50 bg-[#22C55E]/15 text-[#22C55E]'
                    : 'border-[#303746] bg-[#181C25] text-[#9CA3B2]'
                }`}
              >
                + Add (Credit)
              </button>
              <button
                type="button"
                onClick={() => setAdjustModal((p) => (p ? { ...p, mode: 'deduct', error: '' } : null))}
                className={`min-h-[40px] rounded-[8px] border text-xs font-semibold ${
                  adjustModal.mode === 'deduct'
                    ? 'border-[#EF4444]/50 bg-[#EF4444]/15 text-[#EF4444]'
                    : 'border-[#303746] bg-[#181C25] text-[#9CA3B2]'
                }`}
              >
                − Deduct
              </button>
            </div>

            <label className="block space-y-1 text-xs text-[#9CA3B2]">
              <span>Amount (NPR)</span>
              <input
                type="number"
                min="1"
                step="1"
                value={adjustModal.amount}
                onChange={(e) =>
                  setAdjustModal((p) => (p ? { ...p, amount: e.target.value, error: '' } : null))
                }
                placeholder="e.g. 500"
                className="font-mono-num min-h-[42px] w-full rounded-[8px] border border-[#222733] bg-[#0D0F14] px-3 text-sm text-[#F6F7FA] focus:border-[#F42A5E] focus:outline-none"
              />
            </label>

            <label className="block space-y-1 text-xs text-[#9CA3B2]">
              <span>Audit reason</span>
              <input
                type="text"
                value={adjustModal.reason}
                onChange={(e) =>
                  setAdjustModal((p) => (p ? { ...p, reason: e.target.value, error: '' } : null))
                }
                placeholder="e.g. Manual top-up correction"
                className="min-h-[42px] w-full rounded-[8px] border border-[#222733] bg-[#0D0F14] px-3 text-xs text-[#F6F7FA] focus:border-[#F42A5E] focus:outline-none"
              />
            </label>

            {adjustModal.error && (
              <p className="rounded-[8px] border border-[#EF4444]/35 bg-[#EF4444]/10 px-3 py-2 text-xs text-[#EF4444]">
                {adjustModal.error}
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={adjustModal.submitting}
                onClick={() => setAdjustModal(null)}
                className="min-h-[40px] rounded-[8px] border border-[#303746] bg-[#181C25] px-4 text-xs font-semibold text-[#F6F7FA]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={adjustModal.submitting}
                onClick={() => void submitWalletAdjustment()}
                className="flex min-h-[40px] items-center gap-2 rounded-[8px] bg-[#F42A5E] px-4 text-xs font-semibold text-white hover:bg-[#e11f52] disabled:opacity-50"
              >
                {adjustModal.submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Apply Adjustment</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Generic Reason / Reference Modal */}
      {promptModal && (
        <div
          onClick={() => !promptModal.submitting && setPromptModal(null)}
          className="fixed inset-0 z-[115] flex items-center justify-center bg-[#08090C]/85 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-4 rounded-[16px] border border-[#222733] bg-[#12151C] p-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <button
                  type="button"
                  disabled={promptModal.submitting}
                  onClick={() => setPromptModal(null)}
                  className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#303746] bg-[#181C25] text-[#F6F7FA] hover:bg-[#1F2430] disabled:opacity-50"
                  aria-label="Back"
                >
                  <ArrowLeft className="h-4 w-4" />
                </button>
                <div>
                  <h2 className="font-display text-base font-bold text-[#F6F7FA]">
                    {promptModal.title}
                  </h2>
                  {promptModal.subtitle && (
                    <p className="text-xs text-[#9CA3B2]">{promptModal.subtitle}</p>
                  )}
                </div>
              </div>
              <button
                type="button"
                disabled={promptModal.submitting}
                onClick={() => setPromptModal(null)}
                className="flex h-8 w-8 items-center justify-center rounded-full border border-[#303746] text-[#9CA3B2] hover:text-[#F6F7FA]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <label className="block space-y-1 text-xs text-[#9CA3B2]">
              <span>{promptModal.label}</span>
              <input
                type="text"
                autoFocus
                value={promptModal.value}
                onChange={(e) =>
                  setPromptModal((p) => (p ? { ...p, value: e.target.value, error: '' } : null))
                }
                placeholder={promptModal.placeholder}
                className="min-h-[42px] w-full rounded-[8px] border border-[#222733] bg-[#0D0F14] px-3 text-xs text-[#F6F7FA] focus:border-[#F42A5E] focus:outline-none"
              />
            </label>

            {promptModal.error && (
              <p className="rounded-[8px] border border-[#EF4444]/35 bg-[#EF4444]/10 px-3 py-2 text-xs text-[#EF4444]">
                {promptModal.error}
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={promptModal.submitting}
                onClick={() => setPromptModal(null)}
                className="min-h-[40px] rounded-[8px] border border-[#303746] bg-[#181C25] px-4 text-xs font-semibold text-[#F6F7FA]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={promptModal.submitting}
                onClick={() => {
                  const trimmed = promptModal.value.trim();
                  if (!trimmed) {
                    setPromptModal((p) =>
                      p ? { ...p, error: `Please enter ${p.label.toLowerCase()}.` } : null
                    );
                    return;
                  }
                  const fn = promptModal.onConfirm;
                  setPromptModal((p) => (p ? { ...p, submitting: true, error: '' } : null));
                  void fn(trimmed)
                    .then(() => setPromptModal(null))
                    .catch((err) => {
                      const msg = err instanceof Error ? err.message : 'Action failed.';
                      setPromptModal((p) => (p ? { ...p, submitting: false, error: msg } : null));
                    });
                }}
                className={`flex min-h-[40px] items-center gap-2 rounded-[8px] px-4 text-xs font-semibold disabled:opacity-50 ${
                  promptModal.danger
                    ? 'bg-[#EF4444] text-white hover:bg-[#dc2626]'
                    : 'bg-[#22C55E] text-[#08090C] hover:bg-[#16a34a]'
                }`}
              >
                {promptModal.submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{promptModal.confirmText}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Image Preview Lightbox */}
      {imageModalUrl && (
        <div
          onClick={() => setImageModalUrl(null)}
          className="fixed inset-0 z-[120] flex items-center justify-center bg-[#08090C]/92 p-6"
        >
          <button
            type="button"
            onClick={() => setImageModalUrl(null)}
            className="absolute top-4 left-4 flex h-11 w-11 items-center justify-center rounded-full border border-[#303746] bg-[#181C25] text-[#F6F7FA] hover:bg-[#1F2430]"
            aria-label="Back"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={() => setImageModalUrl(null)}
            className="absolute top-4 right-4 flex h-11 w-11 items-center justify-center rounded-full border border-[#303746] bg-[#181C25] text-[#F6F7FA] hover:bg-[#1F2430]"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
          <img
            src={imageModalUrl}
            alt="Verification document"
            referrerPolicy="no-referrer"
            className="max-h-[85vh] max-w-full rounded-[12px] border border-[#222733] object-contain"
          />
        </div>
      )}
    </div>
  );
}

function Metric({
  label,
  value,
  accent,
}: {
  label: string;
  value: string;
  accent?: 'pink' | 'amber' | 'green';
}) {
  const cls =
    accent === 'pink'
      ? 'text-[#F42A5E]'
      : accent === 'amber'
        ? 'text-[#F59E0B]'
        : accent === 'green'
          ? 'text-[#22C55E]'
          : 'text-[#F6F7FA]';
  return (
    <div className="rounded-[12px] border border-[#222733] bg-[#12151C] p-5">
      <p className="text-xs font-medium text-[#9CA3B2]">{label}</p>
      <p className={`font-mono-num mt-2 text-2xl font-bold ${cls}`}>{value}</p>
    </div>
  );
}

function EmptyState({ text }: { text: string }) {
  return (
    <div className="rounded-[12px] border border-[#222733] bg-[#12151C] p-12 text-center text-xs text-[#636B7D]">
      {text}
    </div>
  );
}
