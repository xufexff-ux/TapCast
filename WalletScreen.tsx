import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronDown,
  Copy,
  Download,
  Eye,
  EyeOff,
  ImagePlus,
  Loader2,
  Maximize2,
  ShieldCheck,
  TrendingUp,
  Wallet,
  X,
} from 'lucide-react';
import { VerifiedBadge } from './VerifiedBadge';
import {
  ESEWA_RECEIVER_ID,
  ESEWA_RECEIVER_NAME,
  GOV_ID_TYPES,
  MAX_DEPOSIT_NPR,
  MIN_DEPOSIT_NPR,
  MIN_WITHDRAWAL_NPR,
  PAID_LIVE_FEE_NPR,
  formatNpr,
  formatRelativeTime,
} from '../lib/constants';
import {
  observeMyActivations,
  observeMyCreatorEarnings,
  observeMyDeposits,
  observeMyWalletTransactions,
  observeMyWithdrawals,
  submitActivationRequest,
  submitDepositRequest,
  submitWithdrawalRequest,
} from '../lib/db';
import { uploadImageAsset, validateImageFile } from '../lib/media';
import { getHideWalletBalances, setHideWalletBalances } from '../lib/preferences';
import type {
  ActivationRequest,
  CreatorEarning,
  DepositRequest,
  UserDoc,
  WalletDoc,
  WalletTransaction,
  WithdrawalRequest,
} from '../lib/types';

type HistoryTab = 'transactions' | 'deposits' | 'activations' | 'earnings' | 'withdrawals';
type StatusFilter = 'all' | 'pending' | 'approved' | 'rejected';
type ActiveModal = 'none' | 'deposit' | 'activation' | 'withdraw';

const DEPOSIT_PRESETS = [200, 500, 1000, 2500, 5000];

interface WalletScreenProps {
  user: UserDoc;
  wallet: WalletDoc;
  onBack?: () => void;
  onToast: (text: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

function StatusLabel({ status }: { status: string }) {
  const cls =
    status === 'approved' || status === 'paid'
      ? 'text-[#22C55E]'
      : status === 'rejected'
        ? 'text-[#EF4444]'
        : 'text-[#F59E0B]';
  return <span className={`text-xs font-semibold capitalize ${cls}`}>{status}</span>;
}

function EsewaQrCard({
  qrDataUrl,
  onCopy,
  onDownload,
  onZoom,
}: {
  qrDataUrl: string;
  onCopy: () => void;
  onDownload: () => void;
  onZoom: () => void;
}) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-[12px] border border-[#222733] bg-[#0D0F14] p-4 sm:flex-row sm:items-center">
      {qrDataUrl ? (
        <button
          type="button"
          onClick={onZoom}
          className="group relative h-28 w-28 shrink-0 overflow-hidden rounded-[8px] border border-[#303746] bg-white p-1.5"
          title="Zoom QR code"
        >
          <img src={qrDataUrl} alt="eSewa Payment QR" className="h-full w-full object-contain" />
          <span className="absolute right-1 bottom-1 flex h-6 w-6 items-center justify-center rounded-full bg-[#08090C]/80 text-white">
            <Maximize2 className="h-3 w-3" />
          </span>
        </button>
      ) : (
        <div className="flex h-28 w-28 shrink-0 items-center justify-center rounded-[8px] border border-[#303746] bg-[#181C25]">
          <Loader2 className="h-5 w-5 animate-spin text-[#9CA3B2]" />
        </div>
      )}

      <div className="min-w-0 flex-1 space-y-2 text-center sm:text-left">
        <div>
          <p className="text-[11px] font-medium text-[#9CA3B2]">Official eSewa Receiver</p>
          <p className="font-display text-sm font-semibold text-[#F6F7FA]">{ESEWA_RECEIVER_NAME}</p>
          <p className="font-mono-num text-base font-bold text-[#22C55E]">{ESEWA_RECEIVER_ID}</p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2 sm:justify-start">
          <button
            type="button"
            onClick={onCopy}
            className="flex min-h-[36px] items-center gap-1.5 rounded-[8px] border border-[#303746] bg-[#181C25] px-3 text-xs font-medium text-[#F6F7FA] hover:bg-[#1F2430]"
          >
            <Copy className="h-3.5 w-3.5" />
            <span>Copy ID</span>
          </button>
          <button
            type="button"
            onClick={onDownload}
            disabled={!qrDataUrl}
            className="flex min-h-[36px] items-center gap-1.5 rounded-[8px] border border-[#303746] bg-[#181C25] px-3 text-xs font-medium text-[#F6F7FA] hover:bg-[#1F2430] disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Download QR</span>
          </button>
          <button
            type="button"
            onClick={onZoom}
            disabled={!qrDataUrl}
            className="flex min-h-[36px] items-center gap-1.5 rounded-[8px] border border-[#303746] bg-[#181C25] px-3 text-xs font-medium text-[#F6F7FA] hover:bg-[#1F2430] disabled:opacity-50"
          >
            <Maximize2 className="h-3.5 w-3.5" />
            <span>Zoom</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export function WalletScreen({ user, wallet, onBack, onToast }: WalletScreenProps) {
  const [historyTab, setHistoryTab] = useState<HistoryTab>('transactions');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [hideBalances, setHideBalances] = useState<boolean>(() => getHideWalletBalances());
  const [activeModal, setActiveModal] = useState<ActiveModal>('none');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [zoomQr, setZoomQr] = useState(false);

  const [transactions, setTransactions] = useState<WalletTransaction[]>([]);
  const [deposits, setDeposits] = useState<DepositRequest[]>([]);
  const [activations, setActivations] = useState<ActivationRequest[]>([]);
  const [earnings, setEarnings] = useState<CreatorEarning[]>([]);
  const [withdrawals, setWithdrawals] = useState<WithdrawalRequest[]>([]);

  // Deposit form state
  const [depAmount, setDepAmount] = useState('500');
  const [depSender, setDepSender] = useState('');
  const [depTxId, setDepTxId] = useState('');
  const [depFile, setDepFile] = useState<File | null>(null);
  const [depBusy, setDepBusy] = useState(false);
  const depFileRef = useRef<HTMLInputElement | null>(null);

  // Activation form state
  const [actSender, setActSender] = useState('');
  const [actTxId, setActTxId] = useState('');
  const [govIdType, setGovIdType] = useState<string>(GOV_ID_TYPES[0]);
  const [idFrontFile, setIdFrontFile] = useState<File | null>(null);
  const [idBackFile, setIdBackFile] = useState<File | null>(null);
  const [actBusy, setActBusy] = useState(false);
  const frontFileRef = useRef<HTMLInputElement | null>(null);
  const backFileRef = useRef<HTMLInputElement | null>(null);

  // Withdrawal form state
  const [wdAmount, setWdAmount] = useState('');
  const [wdEsewa, setWdEsewa] = useState('');
  const [wdAccountName, setWdAccountName] = useState(user.displayName);
  const [wdNote, setWdNote] = useState('');
  const [wdBusy, setWdBusy] = useState(false);

  // Generate scannable eSewa QR
  useEffect(() => {
    const payload = JSON.stringify({
      eSewa_id: ESEWA_RECEIVER_ID,
      name: ESEWA_RECEIVER_NAME,
      purpose: 'TapCast Wallet',
    });
    void QRCode.toDataURL(payload, {
      width: 480,
      margin: 2,
      color: { dark: '#08090C', light: '#FFFFFF' },
    })
      .then(setQrDataUrl)
      .catch(() => {});
  }, []);

  useEffect(() => {
    const u1 = observeMyWalletTransactions(user.uid, setTransactions);
    const u2 = observeMyDeposits(user.uid, setDeposits);
    const u3 = observeMyActivations(user.uid, setActivations);
    const u4 = observeMyCreatorEarnings(user.uid, setEarnings);
    const u5 = observeMyWithdrawals(user.uid, setWithdrawals);
    return () => {
      u1();
      u2();
      u3();
      u4();
      u5();
    };
  }, [user.uid]);

  const displayNpr = (amount: number, showPlus = false) => {
    if (hideBalances) return 'NPR ••••';
    return `${showPlus && amount >= 0 ? '+' : ''}${formatNpr(amount)}`;
  };

  const handleToggleHideBalances = () => {
    setHideBalances((prev) => {
      const next = !prev;
      setHideWalletBalances(next);
      return next;
    });
  };

  const handleCopyText = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      onToast(`${label} copied`, 'success');
    } catch {
      onToast(`${label}: ${value}`, 'info');
    }
  };

  const handleCopyEsewa = async () => {
    await handleCopyText(ESEWA_RECEIVER_ID, 'eSewa ID');
  };

  const handleDownloadQr = () => {
    if (!qrDataUrl) return;
    const a = document.createElement('a');
    a.href = qrDataUrl;
    a.download = `TapCast-eSewa-${ESEWA_RECEIVER_ID}.png`;
    a.click();
    onToast('QR code downloaded', 'success');
  };

  const handleSubmitDeposit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (depBusy) return;
    const amount = Number(depAmount);
    if (!Number.isFinite(amount) || amount < MIN_DEPOSIT_NPR || amount > MAX_DEPOSIT_NPR) {
      onToast(`Enter an amount between NPR ${MIN_DEPOSIT_NPR} and NPR ${MAX_DEPOSIT_NPR.toLocaleString()}.`, 'error');
      return;
    }
    if (!depSender.trim() || !depTxId.trim()) {
      onToast('Enter your sender eSewa number and transaction ID.', 'error');
      return;
    }
    setDepBusy(true);
    try {
      let screenshotUrl = '';
      if (depFile) {
        screenshotUrl = await uploadImageAsset(depFile, 'tapcast/deposits');
      }
      await submitDepositRequest(user, {
        amountNpr: amount,
        senderEsewa: depSender,
        transactionId: depTxId,
        screenshotUrl,
      });
      setActiveModal('none');
      setDepSender('');
      setDepTxId('');
      setDepFile(null);
      setHistoryTab('deposits');
      onToast('Deposit request submitted for verification.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not submit deposit.', 'error');
    } finally {
      setDepBusy(false);
    }
  };

  const handleSubmitActivation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (actBusy) return;
    if (!actSender.trim() || !actTxId.trim()) {
      onToast('Enter your sender eSewa number and transaction ID.', 'error');
      return;
    }
    if (!idFrontFile || !idBackFile) {
      onToast('Please upload BOTH front and back photos of your government ID.', 'error');
      return;
    }
    setActBusy(true);
    try {
      const [idFrontUrl, idBackUrl] = await Promise.all([
        uploadImageAsset(idFrontFile, 'tapcast/kyc'),
        uploadImageAsset(idBackFile, 'tapcast/kyc'),
      ]);
      await submitActivationRequest(user, {
        senderEsewa: actSender,
        transactionId: actTxId,
        govIdType,
        idFrontUrl,
        idBackUrl,
      });
      setActiveModal('none');
      setActSender('');
      setActTxId('');
      setIdFrontFile(null);
      setIdBackFile(null);
      setHistoryTab('activations');
      onToast('Paid Live activation submitted for verification.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not submit activation request.', 'error');
    } finally {
      setActBusy(false);
    }
  };

  const handleSubmitWithdrawal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (wdBusy) return;
    if (!user.paidLive) {
      onToast('Activate Paid Live before requesting a withdrawal.', 'warning');
      return;
    }
    const amount = Number(wdAmount);
    if (!Number.isFinite(amount) || amount < MIN_WITHDRAWAL_NPR) {
      onToast(`Minimum withdrawal is NPR ${MIN_WITHDRAWAL_NPR}.`, 'error');
      return;
    }
    if (amount > availableToWithdraw) {
      onToast(
        pendingWithdrawalsTotal > 0
          ? `Amount exceeds available earnings after ${formatNpr(pendingWithdrawalsTotal)} in pending withdrawals.`
          : 'Amount exceeds your available creator earnings.',
        'error'
      );
      return;
    }
    if (!wdEsewa.trim() || !wdAccountName.trim()) {
      onToast('Enter recipient eSewa number and account name.', 'error');
      return;
    }
    setWdBusy(true);
    try {
      await submitWithdrawalRequest(user, {
        amountNpr: amount,
        recipientEsewa: wdEsewa,
        accountName: wdAccountName,
        note: wdNote,
      });
      setActiveModal('none');
      setWdAmount('');
      setWdEsewa('');
      setWdNote('');
      setHistoryTab('withdrawals');
      onToast('Withdrawal request submitted.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not submit withdrawal.', 'error');
    } finally {
      setWdBusy(false);
    }
  };

  const pickFile = (
    e: React.ChangeEvent<HTMLInputElement>,
    setter: (f: File | null) => void
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const err = validateImageFile(file);
    if (err) {
      onToast(err, 'error');
      return;
    }
    setter(file);
  };

  const pendingWithdrawalsTotal = withdrawals
    .filter((w) => w.status === 'pending' || w.status === 'approved')
    .reduce((sum, w) => sum + (Number(w.amountNpr) || 0), 0);
  const availableToWithdraw = Math.max(0, wallet.creatorEarningsNpr - pendingWithdrawalsTotal);

  const pendingCount =
    deposits.filter((d) => d.status === 'pending').length +
    activations.filter((a) => a.status === 'pending').length +
    withdrawals.filter((w) => w.status === 'pending').length;

  const matchesStatus = (status: string) => {
    if (statusFilter === 'all') return true;
    if (statusFilter === 'approved') return status === 'approved' || status === 'paid';
    return status === statusFilter;
  };

  const filteredDeposits = deposits.filter((d) => matchesStatus(d.status));
  const filteredActivations = activations.filter((a) => matchesStatus(a.status));
  const filteredWithdrawals = withdrawals.filter((w) => matchesStatus(w.status));

  const showStatusFilter =
    historyTab === 'deposits' || historyTab === 'activations' || historyTab === 'withdrawals';

  const historyTabs: Array<{ id: HistoryTab; label: string; count?: number }> = [
    { id: 'transactions', label: 'Transactions', count: transactions.length },
    { id: 'deposits', label: 'Deposits', count: deposits.length },
    { id: 'activations', label: 'Activations', count: activations.length },
    { id: 'earnings', label: 'Earnings', count: earnings.length },
    { id: 'withdrawals', label: 'Withdrawals', count: withdrawals.length },
  ];

  return (
    <div className="min-h-full bg-[#0D0F14] pb-24 md:pb-12">
      <header className="sticky top-0 z-20 border-b border-[#222733] bg-[#0D0F14]/92 px-4 py-3.5 backdrop-blur-md md:px-6">
        <div className="mx-auto flex w-full max-w-4xl items-center justify-between gap-3">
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
              <h1 className="font-display text-xl font-bold tracking-tight text-[#F6F7FA]">Wallet</h1>
              <p className="truncate text-xs text-[#9CA3B2]">Manage your NPR balance and creator payouts</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={handleToggleHideBalances}
              aria-label={hideBalances ? 'Show balances' : 'Hide balances'}
              title={hideBalances ? 'Show balances' : 'Hide balances'}
              className="flex h-9 w-9 items-center justify-center rounded-full border border-[#222733] bg-[#12151C] text-[#9CA3B2] transition-colors hover:bg-[#181C25] hover:text-[#F6F7FA]"
            >
              {hideBalances ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
            {user.paidLive ? (
              <div className="inline-flex shrink-0 items-center gap-1.5 text-xs font-semibold text-[#1D9BF0]">
                <VerifiedBadge size={16} />
                <span className="hidden sm:inline">Verified Creator</span>
              </div>
            ) : (
              <span className="hidden shrink-0 text-xs text-[#9CA3B2] sm:inline">
                Free tier · 30 min/day
              </span>
            )}
          </div>
        </div>
      </header>

      <div className="mx-auto w-full max-w-4xl space-y-5 px-4 py-6 md:px-6">
        {/* Balances */}
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-[14px] border border-[#222733] bg-[#12151C] p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="flex items-center gap-2 text-xs font-medium text-[#9CA3B2]">
                <Wallet className="h-3.5 w-3.5 text-[#F42A5E]" />
                <span>Available Balance</span>
              </p>
              <span className="text-[11px] font-medium text-[#636B7D]">Spending</span>
            </div>
            <p className="font-mono-num mt-2.5 text-3xl font-bold tracking-tight text-[#F6F7FA]">
              {displayNpr(wallet.availableBalanceNpr)}
            </p>
            <p className="mt-1.5 text-xs text-[#636B7D]">Used for sending live gifts</p>
          </div>

          <div className="rounded-[14px] border border-[#222733] bg-[#12151C] p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="flex items-center gap-2 text-xs font-medium text-[#9CA3B2]">
                <TrendingUp className="h-3.5 w-3.5 text-[#22C55E]" />
                <span>Creator Earnings</span>
              </p>
              <span className="text-[11px] font-medium text-[#636B7D]">Payout</span>
            </div>
            <p className="font-mono-num mt-2.5 text-3xl font-bold tracking-tight text-[#22C55E]">
              {displayNpr(wallet.creatorEarningsNpr)}
            </p>
            <p className="mt-1.5 text-xs text-[#636B7D]">
              Withdrawable via eSewa · min {formatNpr(MIN_WITHDRAWAL_NPR)}
            </p>
          </div>
        </div>

        {/* Real Summary Strip */}
        <div className="grid grid-cols-3 divide-x divide-[#222733] rounded-[14px] border border-[#222733] bg-[#12151C] py-3.5">
          <div className="px-3 text-center">
            <p
              className={`font-mono-num text-sm font-bold sm:text-base ${
                pendingCount > 0 ? 'text-[#F59E0B]' : 'text-[#F6F7FA]'
              }`}
            >
              {pendingCount}
            </p>
            <p className="mt-0.5 text-[11px] text-[#9CA3B2]">Pending</p>
          </div>
          <div className="px-3 text-center">
            <p className="font-mono-num text-sm font-bold text-[#F6F7FA] sm:text-base">
              {displayNpr(wallet.totalGiftsSentNpr || 0)}
            </p>
            <p className="mt-0.5 text-[11px] text-[#9CA3B2]">Gifts Sent</p>
          </div>
          <div className="px-3 text-center">
            <p className="font-mono-num text-sm font-bold text-[#22C55E] sm:text-base">
              {displayNpr(wallet.totalGiftsEarnedNpr || 0)}
            </p>
            <p className="mt-0.5 text-[11px] text-[#9CA3B2]">Gifts Earned</p>
          </div>
        </div>

        {/* Actions */}
        <div className="grid gap-3 sm:grid-cols-3">
          <button
            type="button"
            onClick={() => setActiveModal('deposit')}
            className="flex min-h-[48px] items-center justify-center gap-2 rounded-[10px] bg-[#F42A5E] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#e11f52]"
          >
            <ArrowDownLeft className="h-4 w-4" />
            <span>Add Money (eSewa)</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (user.paidLive) {
                onToast('Paid Live is already active on your account.', 'success');
                return;
              }
              setActiveModal('activation');
            }}
            className={`flex min-h-[48px] items-center justify-center gap-2 rounded-[10px] border px-4 text-sm font-semibold transition-colors ${
              user.paidLive
                ? 'border-[#22C55E]/35 bg-[#22C55E]/10 text-[#22C55E]'
                : 'border-[#F59E0B]/40 bg-[#F59E0B]/12 text-[#F59E0B] hover:bg-[#F59E0B]/20'
            }`}
          >
            {user.paidLive ? (
              <>
                <Check className="h-4 w-4" />
                <span>Paid Live Verified</span>
              </>
            ) : (
              <>
                <ShieldCheck className="h-4 w-4" />
                <span>Activate Paid Live (NPR 500)</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              if (!user.paidLive) {
                onToast('Activate Paid Live first to unlock withdrawals.', 'warning');
                setActiveModal('activation');
                return;
              }
              setActiveModal('withdraw');
            }}
            className="flex min-h-[48px] items-center justify-center gap-2 rounded-[10px] border border-[#303746] bg-[#12151C] px-4 text-sm font-semibold text-[#F6F7FA] transition-colors hover:bg-[#181C25]"
          >
            <ArrowUpRight className="h-4 w-4" />
            <span>Withdraw Earnings</span>
          </button>
        </div>

        {/* History Tabs */}
        <section className="overflow-hidden rounded-[14px] border border-[#222733] bg-[#12151C]">
          <div className="no-scrollbar flex overflow-x-auto border-b border-[#222733] px-2 pt-2">
            {historyTabs.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setHistoryTab(t.id);
                  setStatusFilter('all');
                }}
                className={`min-h-[42px] shrink-0 border-b-2 px-4 text-xs font-semibold whitespace-nowrap transition-colors ${
                  historyTab === t.id
                    ? 'border-[#F42A5E] text-[#F6F7FA]'
                    : 'border-transparent text-[#9CA3B2] hover:text-[#F6F7FA]'
                }`}
              >
                {t.label}
                {typeof t.count === 'number' && t.count > 0 ? (
                  <span className="font-mono-num ml-1.5 text-[11px] text-[#636B7D]">
                    {t.count}
                  </span>
                ) : null}
              </button>
            ))}
          </div>

          {showStatusFilter && (
            <div className="flex items-center gap-1.5 border-b border-[#222733] bg-[#0D0F14]/70 px-4 py-2.5">
              {([
                { id: 'all', label: 'All' },
                { id: 'pending', label: 'Pending' },
                { id: 'approved', label: historyTab === 'withdrawals' ? 'Paid' : 'Approved' },
                { id: 'rejected', label: 'Rejected' },
              ] as const).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setStatusFilter(f.id)}
                  className={`min-h-[30px] rounded-full px-3 text-[11px] font-semibold whitespace-nowrap transition-colors ${
                    statusFilter === f.id
                      ? 'bg-[#F42A5E] text-white'
                      : 'border border-[#222733] bg-[#12151C] text-[#9CA3B2] hover:text-[#F6F7FA]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          )}

          <div className="divide-y divide-[#222733]">
            {historyTab === 'transactions' &&
              (transactions.length === 0 ? (
                <EmptyRow text="No wallet transactions yet." />
              ) : (
                transactions.map((tx) => {
                  const positive = tx.amountNpr >= 0;
                  return (
                    <div key={tx.id} className="flex items-center justify-between gap-4 px-5 py-3.5">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-[#F6F7FA]">{tx.description}</p>
                        <p className="text-xs text-[#636B7D]">
                          {tx.type.replace(/_/g, ' ')} · {formatRelativeTime(tx.createdAtMs)}
                        </p>
                      </div>
                      <span
                        className={`font-mono-num shrink-0 text-sm font-semibold ${
                          positive ? 'text-[#22C55E]' : 'text-[#F6F7FA]'
                        }`}
                      >
                        {displayNpr(tx.amountNpr, true)}
                      </span>
                    </div>
                  );
                })
              ))}

            {historyTab === 'deposits' &&
              (filteredDeposits.length === 0 ? (
                <EmptyRow
                  text={
                    deposits.length === 0
                      ? 'No deposit requests submitted.'
                      : 'No deposits match this filter.'
                  }
                />
              ) : (
                filteredDeposits.map((d) => (
                  <div key={d.id} className="flex items-center justify-between gap-4 px-5 py-3.5">
                    <div className="min-w-0">
                      <p className="font-mono-num text-sm font-semibold text-[#F6F7FA]">
                        {displayNpr(d.amountNpr)}
                      </p>
                      <div className="flex items-center gap-1.5 text-xs text-[#9CA3B2]">
                        <span className="truncate">
                          Ref {d.transactionId} · From {d.senderEsewa} · {formatRelativeTime(d.createdAtMs)}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopyText(d.transactionId, 'Reference ID')}
                          aria-label="Copy reference ID"
                          className="shrink-0 rounded p-0.5 text-[#636B7D] hover:text-[#F6F7FA]"
                        >
                          <Copy className="h-3 w-3" />
                        </button>
                      </div>
                      {d.rejectionReason && (
                        <p className="mt-0.5 text-xs text-[#EF4444]">Reason: {d.rejectionReason}</p>
                      )}
                    </div>
                    <StatusLabel status={d.status} />
                  </div>
                ))
              ))}

            {historyTab === 'activations' &&
              (filteredActivations.length === 0 ? (
                <EmptyRow
                  text={
                    activations.length === 0
                      ? 'No Paid Live activation requests yet.'
                      : 'No activations match this filter.'
                  }
                />
              ) : (
                filteredActivations.map((a) => (
                  <div key={a.id} className="flex items-center justify-between gap-4 px-5 py-3.5">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#F6F7FA]">
                        Paid Live ({a.govIdType})
                      </p>
                      <div className="flex items-center gap-1.5 text-xs text-[#9CA3B2]">
                        <span className="truncate">
                          Ref {a.transactionId} · {displayNpr(a.feeNpr)} · {formatRelativeTime(a.createdAtMs)}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopyText(a.transactionId, 'Reference ID')}
                          aria-label="Copy reference ID"
                          className="shrink-0 rounded p-0.5 text-[#636B7D] hover:text-[#F6F7FA]"
                        >
                          <Copy className="h-3 w-3" />
                        </button>
                      </div>
                      {a.rejectionReason && (
                        <p className="mt-0.5 text-xs text-[#EF4444]">Reason: {a.rejectionReason}</p>
                      )}
                    </div>
                    <StatusLabel status={a.status} />
                  </div>
                ))
              ))}

            {historyTab === 'earnings' &&
              (earnings.length === 0 ? (
                <EmptyRow text="No creator earnings yet." />
              ) : (
                earnings.map((e) => (
                  <div key={e.id} className="flex items-center justify-between gap-4 px-5 py-3.5">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-[#F6F7FA]">
                        {e.giftEmoji} {e.giftName} from {e.senderName}
                      </p>
                      <p className="text-xs text-[#636B7D]">{formatRelativeTime(e.createdAtMs)}</p>
                    </div>
                    <span className="font-mono-num shrink-0 text-sm font-semibold text-[#22C55E]">
                      {displayNpr(e.netEarningNpr, true)}
                    </span>
                  </div>
                ))
              ))}

            {historyTab === 'withdrawals' &&
              (filteredWithdrawals.length === 0 ? (
                <EmptyRow
                  text={
                    withdrawals.length === 0
                      ? 'No withdrawal requests yet.'
                      : 'No withdrawals match this filter.'
                  }
                />
              ) : (
                filteredWithdrawals.map((w) => (
                  <div key={w.id} className="flex items-center justify-between gap-4 px-5 py-3.5">
                    <div className="min-w-0">
                      <p className="font-mono-num text-sm font-semibold text-[#F6F7FA]">
                        {displayNpr(w.amountNpr)}
                      </p>
                      <p className="truncate text-xs text-[#9CA3B2]">
                        To {w.recipientEsewa} ({w.accountName}) · {formatRelativeTime(w.createdAtMs)}
                      </p>
                      {w.paymentRef && (
                        <div className="mt-0.5 flex items-center gap-1.5 text-xs text-[#22C55E]">
                          <span className="font-mono-num truncate">Payout ref: {w.paymentRef}</span>
                          <button
                            type="button"
                            onClick={() => void handleCopyText(w.paymentRef || '', 'Payout reference')}
                            aria-label="Copy payout reference"
                            className="shrink-0 rounded p-0.5 hover:text-white"
                          >
                            <Copy className="h-3 w-3" />
                          </button>
                        </div>
                      )}
                      {w.rejectionReason && (
                        <p className="mt-0.5 text-xs text-[#EF4444]">Reason: {w.rejectionReason}</p>
                      )}
                    </div>
                    <StatusLabel status={w.status} />
                  </div>
                ))
              ))}
          </div>
        </section>

        {/* Expandable Payout & Verification Guide */}
        <details className="group rounded-[14px] border border-[#222733] bg-[#12151C]">
          <summary className="flex min-h-[52px] cursor-pointer list-none items-center justify-between px-5 text-xs font-semibold text-[#F6F7FA] [&::-webkit-details-marker]:hidden">
            <span>How deposits, Paid Live &amp; payouts work</span>
            <ChevronDown className="h-4 w-4 text-[#9CA3B2] transition-transform group-open:rotate-180" />
          </summary>
          <div className="space-y-2.5 border-t border-[#222733] px-5 py-4 text-xs leading-relaxed text-[#9CA3B2]">
            <p>
              <strong className="text-[#F6F7FA]">Deposits:</strong> Send funds to the official eSewa ID above and submit your transaction reference. Credits appear after manual verification.
            </p>
            <p>
              <strong className="text-[#F6F7FA]">Paid Live ({formatNpr(PAID_LIVE_FEE_NPR)}):</strong> One-time activation removes the 30-minute daily live limit, adds a verified badge, and unlocks creator withdrawals.
            </p>
            <p>
              <strong className="text-[#F6F7FA]">Withdrawals:</strong> Request payouts from Creator Earnings once your balance reaches {formatNpr(MIN_WITHDRAWAL_NPR)}. Payouts are sent straight to your eSewa account.
            </p>
          </div>
        </details>
      </div>

      {/* DEPOSIT MODAL */}
      {activeModal === 'deposit' && (
        <ModalShell title="Add Money via eSewa" onClose={() => setActiveModal('none')}>
          <form onSubmit={handleSubmitDeposit} className="space-y-4">
            <EsewaQrCard
              qrDataUrl={qrDataUrl}
              onCopy={handleCopyEsewa}
              onDownload={handleDownloadQr}
              onZoom={() => setZoomQr(true)}
            />

            <div className="space-y-1.5">
              <span className="text-xs font-medium text-[#9CA3B2]">Quick amount</span>
              <div className="flex flex-wrap gap-1.5">
                {DEPOSIT_PRESETS.map((preset) => {
                  const active = Number(depAmount) === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setDepAmount(String(preset))}
                      className={`font-mono-num min-h-[34px] rounded-[8px] border px-3 text-xs font-semibold transition-colors ${
                        active
                          ? 'border-[#F42A5E] bg-[#F42A5E]/15 text-[#F42A5E]'
                          : 'border-[#222733] bg-[#0D0F14] text-[#9CA3B2] hover:text-[#F6F7FA]'
                      }`}
                    >
                      NPR {preset.toLocaleString()}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#9CA3B2]" htmlFor="dep-amount">
                  Amount (NPR {MIN_DEPOSIT_NPR}–{MAX_DEPOSIT_NPR.toLocaleString()})
                </label>
                <input
                  id="dep-amount"
                  type="number"
                  min={MIN_DEPOSIT_NPR}
                  max={MAX_DEPOSIT_NPR}
                  required
                  value={depAmount}
                  onChange={(e) => setDepAmount(e.target.value)}
                  className="font-mono-num min-h-[44px] w-full rounded-[8px] border border-[#222733] bg-[#0D0F14] px-3 text-sm text-[#F6F7FA] outline-none focus:border-[#F42A5E]"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#9CA3B2]" htmlFor="dep-sender">
                  Sender eSewa ID / phone
                </label>
                <input
                  id="dep-sender"
                  type="text"
                  required
                  value={depSender}
                  onChange={(e) => setDepSender(e.target.value)}
                  placeholder="98XXXXXXXX"
                  className="font-mono-num min-h-[44px] w-full rounded-[8px] border border-[#222733] bg-[#0D0F14] px-3 text-sm text-[#F6F7FA] outline-none focus:border-[#F42A5E]"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[#9CA3B2]" htmlFor="dep-tx">
                eSewa Transaction ID / Reference Code
              </label>
              <input
                id="dep-tx"
                type="text"
                required
                value={depTxId}
                onChange={(e) => setDepTxId(e.target.value)}
                placeholder="e.g. TXN123456"
                className="font-mono-num min-h-[44px] w-full rounded-[8px] border border-[#222733] bg-[#0D0F14] px-3 text-sm text-[#F6F7FA] outline-none focus:border-[#F42A5E]"
              />
            </div>

            <div className="space-y-1.5">
              <span className="text-xs font-medium text-[#9CA3B2]">
                Payment screenshot (optional, photo only)
              </span>
              <button
                type="button"
                onClick={() => depFileRef.current?.click()}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[8px] border border-dashed border-[#303746] bg-[#0D0F14] px-3 text-xs text-[#9CA3B2] hover:border-[#F42A5E]/60 hover:text-[#F6F7FA]"
              >
                <ImagePlus className="h-4 w-4" />
                <span className="truncate">{depFile ? depFile.name : 'Attach payment screenshot'}</span>
              </button>
              <input
                ref={depFileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(e) => pickFile(e, setDepFile)}
              />
            </div>

            <button
              type="submit"
              disabled={depBusy}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[10px] bg-[#F42A5E] text-sm font-semibold text-white hover:bg-[#e11f52] disabled:opacity-60"
            >
              {depBusy && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>Submit Deposit Request</span>
            </button>
          </form>
        </ModalShell>
      )}

      {/* ACTIVATION MODAL */}
      {activeModal === 'activation' && (
        <ModalShell title="Activate Paid Live (NPR 500)" onClose={() => setActiveModal('none')}>
          <form onSubmit={handleSubmitActivation} className="space-y-4">
            <p className="text-xs leading-relaxed text-[#9CA3B2]">
              Pay the one-time <strong className="text-[#F6F7FA]">{formatNpr(PAID_LIVE_FEE_NPR)}</strong>{' '}
              fee via eSewa below and upload both sides of your government ID for secure verification.
            </p>
            <EsewaQrCard
              qrDataUrl={qrDataUrl}
              onCopy={handleCopyEsewa}
              onDownload={handleDownloadQr}
              onZoom={() => setZoomQr(true)}
            />

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#9CA3B2]" htmlFor="act-sender">
                  Sender eSewa number
                </label>
                <input
                  id="act-sender"
                  type="text"
                  required
                  value={actSender}
                  onChange={(e) => setActSender(e.target.value)}
                  placeholder="98XXXXXXXX"
                  className="font-mono-num min-h-[44px] w-full rounded-[8px] border border-[#222733] bg-[#0D0F14] px-3 text-sm text-[#F6F7FA] outline-none focus:border-[#F59E0B]"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#9CA3B2]" htmlFor="act-tx">
                  Transaction ID
                </label>
                <input
                  id="act-tx"
                  type="text"
                  required
                  value={actTxId}
                  onChange={(e) => setActTxId(e.target.value)}
                  placeholder="TXN reference"
                  className="font-mono-num min-h-[44px] w-full rounded-[8px] border border-[#222733] bg-[#0D0F14] px-3 text-sm text-[#F6F7FA] outline-none focus:border-[#F59E0B]"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[#9CA3B2]" htmlFor="gov-id-type">
                Government ID type
              </label>
              <select
                id="gov-id-type"
                value={govIdType}
                onChange={(e) => setGovIdType(e.target.value)}
                className="min-h-[44px] w-full rounded-[8px] border border-[#222733] bg-[#0D0F14] px-3 text-sm text-[#F6F7FA] outline-none focus:border-[#F59E0B]"
              >
                {GOV_ID_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <button
                  type="button"
                  onClick={() => frontFileRef.current?.click()}
                  className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-[8px] border border-dashed border-[#303746] bg-[#0D0F14] px-3 text-xs text-[#9CA3B2] hover:border-[#F59E0B]/60 hover:text-[#F6F7FA]"
                >
                  <ImagePlus className="h-4 w-4 shrink-0" />
                  <span className="truncate">{idFrontFile ? idFrontFile.name : 'Upload ID Front'}</span>
                </button>
                <input
                  ref={frontFileRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) => pickFile(e, setIdFrontFile)}
                />
              </div>

              <div>
                <button
                  type="button"
                  onClick={() => backFileRef.current?.click()}
                  className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-[8px] border border-dashed border-[#303746] bg-[#0D0F14] px-3 text-xs text-[#9CA3B2] hover:border-[#F59E0B]/60 hover:text-[#F6F7FA]"
                >
                  <ImagePlus className="h-4 w-4 shrink-0" />
                  <span className="truncate">{idBackFile ? idBackFile.name : 'Upload ID Back'}</span>
                </button>
                <input
                  ref={backFileRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) => pickFile(e, setIdBackFile)}
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={actBusy}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[10px] bg-[#F59E0B] text-sm font-semibold text-[#08090C] hover:bg-[#e59209] disabled:opacity-60"
            >
              {actBusy && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>Submit for Verification</span>
            </button>
          </form>
        </ModalShell>
      )}

      {/* WITHDRAW MODAL */}
      {activeModal === 'withdraw' && (
        <ModalShell title="Withdraw Creator Earnings" onClose={() => setActiveModal('none')}>
          <form onSubmit={handleSubmitWithdrawal} className="space-y-4">
            <div className="space-y-1.5 rounded-[10px] border border-[#222733] bg-[#0D0F14] px-4 py-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[#9CA3B2]">Withdrawable earnings</span>
                <span className="font-mono-num text-sm font-semibold text-[#22C55E]">
                  {formatNpr(availableToWithdraw)}
                </span>
              </div>
              {pendingWithdrawalsTotal > 0 && (
                <div className="flex items-center justify-between border-t border-[#222733] pt-1.5 text-[11px] text-[#F59E0B]">
                  <span>Held in pending payouts</span>
                  <span className="font-mono-num font-semibold">
                    {formatNpr(pendingWithdrawalsTotal)}
                  </span>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-medium text-[#9CA3B2]" htmlFor="wd-amount">
                  Amount (min NPR {MIN_WITHDRAWAL_NPR})
                </label>
                <div className="flex items-center gap-1">
                  {[
                    { label: '25%', factor: 0.25 },
                    { label: '50%', factor: 0.5 },
                    { label: 'Max', factor: 1 },
                  ].map((opt) => (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() =>
                        setWdAmount(String(Math.floor(availableToWithdraw * opt.factor)))
                      }
                      className="font-mono-num min-h-[26px] rounded-[6px] border border-[#222733] bg-[#0D0F14] px-2 text-[11px] font-semibold text-[#9CA3B2] hover:border-[#22C55E]/60 hover:text-[#22C55E]"
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
              <input
                id="wd-amount"
                type="number"
                min={MIN_WITHDRAWAL_NPR}
                max={Math.max(MIN_WITHDRAWAL_NPR, availableToWithdraw)}
                required
                value={wdAmount}
                onChange={(e) => setWdAmount(e.target.value)}
                className="font-mono-num min-h-[44px] w-full rounded-[8px] border border-[#222733] bg-[#0D0F14] px-3 text-sm text-[#F6F7FA] outline-none focus:border-[#F42A5E]"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#9CA3B2]" htmlFor="wd-esewa">
                  Recipient eSewa ID
                </label>
                <input
                  id="wd-esewa"
                  type="text"
                  required
                  value={wdEsewa}
                  onChange={(e) => setWdEsewa(e.target.value)}
                  placeholder="98XXXXXXXX"
                  className="font-mono-num min-h-[44px] w-full rounded-[8px] border border-[#222733] bg-[#0D0F14] px-3 text-sm text-[#F6F7FA] outline-none focus:border-[#F42A5E]"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#9CA3B2]" htmlFor="wd-name">
                  Account holder name
                </label>
                <input
                  id="wd-name"
                  type="text"
                  required
                  value={wdAccountName}
                  onChange={(e) => setWdAccountName(e.target.value)}
                  className="min-h-[44px] w-full rounded-[8px] border border-[#222733] bg-[#0D0F14] px-3 text-sm text-[#F6F7FA] outline-none focus:border-[#F42A5E]"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[#9CA3B2]" htmlFor="wd-note">
                Note (optional)
              </label>
              <input
                id="wd-note"
                type="text"
                maxLength={200}
                value={wdNote}
                onChange={(e) => setWdNote(e.target.value)}
                placeholder="Any payout note"
                className="min-h-[44px] w-full rounded-[8px] border border-[#222733] bg-[#0D0F14] px-3 text-sm text-[#F6F7FA] outline-none focus:border-[#F42A5E]"
              />
            </div>

            <button
              type="submit"
              disabled={wdBusy}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[10px] bg-[#22C55E] text-sm font-semibold text-[#08090C] hover:bg-[#1eb054] disabled:opacity-60"
            >
              {wdBusy && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>Request Withdrawal</span>
            </button>
          </form>
        </ModalShell>
      )}

      {/* QR ZOOM MODAL */}
      {zoomQr && qrDataUrl && (
        <div
          onClick={() => setZoomQr(false)}
          className="fixed inset-0 z-[115] flex flex-col items-center justify-center gap-4 bg-[#08090C]/95 p-6 backdrop-blur-sm"
        >
          <button
            type="button"
            onClick={() => setZoomQr(false)}
            aria-label="Go back"
            className="fixed top-4 left-4 flex h-10 w-10 items-center justify-center rounded-full border border-[#303746] bg-[#181C25] text-[#F6F7FA] hover:bg-[#1F2430]"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="rounded-[16px] bg-white p-4">
            <img src={qrDataUrl} alt="Zoomed eSewa QR" className="h-72 w-72 object-contain sm:h-80 sm:w-80" />
          </div>
          <div className="text-center">
            <p className="font-display text-base font-semibold text-[#F6F7FA]">{ESEWA_RECEIVER_NAME}</p>
            <p className="font-mono-num text-lg font-bold text-[#22C55E]">{ESEWA_RECEIVER_ID}</p>
          </div>
          <button
            type="button"
            onClick={() => setZoomQr(false)}
            className="min-h-[44px] rounded-full border border-[#303746] bg-[#181C25] px-6 text-sm font-medium text-[#F6F7FA]"
          >
            Close
          </button>
        </div>
      )}
    </div>
  );
}

function ModalShell({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-[95] flex items-end justify-center bg-[#08090C]/80 backdrop-blur-sm sm:items-center sm:p-4">
      <div className="animate-sheet-up flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-t-[20px] border border-[#222733] bg-[#12151C] sm:rounded-[16px]">
        <div className="flex items-center justify-between border-b border-[#222733] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              aria-label="Go back"
              className="flex h-9 w-9 items-center justify-center rounded-full border border-[#222733] bg-[#181C25] text-[#F6F7FA] hover:bg-[#1F2430]"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <h2 className="font-display text-base font-semibold text-[#F6F7FA]">{title}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="flex h-9 w-9 items-center justify-center rounded-full text-[#9CA3B2] hover:bg-[#181C25] hover:text-[#F6F7FA]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-5">{children}</div>
      </div>
    </div>
  );
}

function EmptyRow({ text }: { text: string }) {
  return <p className="px-5 py-10 text-center text-xs text-[#636B7D]">{text}</p>;
}
