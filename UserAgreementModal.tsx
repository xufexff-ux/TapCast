import { useState } from 'react';
import { ArrowLeft, FileCheck2, ShieldCheck, X } from 'lucide-react';
import { TERMS_VERSION } from '../lib/constants';

interface UserAgreementModalProps {
  mode: 'gate' | 'readonly';
  onAccept?: () => Promise<void>;
  onDecline?: () => Promise<void>;
  onClose?: () => void;
}

const AGREEMENT_SECTIONS = [
  {
    title: '1. Eligibility & Account Responsibility',
    body: 'You must be at least 18 years old to use TapCast or have verifiable guardian consent where permitted by law. You are responsible for safeguarding your login credentials and all activity conducted under your account. Each creator may maintain only one active live room at a time.',
  },
  {
    title: '2. Live Broadcasting & Community Safety',
    body: 'TapCast enforces strict community standards across live broadcasts, co-host sessions, chat messages, and photo feed posts. Harassment, hate speech, explicit sexual content, illegal goods, graphic violence, self-harm encouragement, and dangerous activities are strictly prohibited and may result in immediate stream termination and account suspension.',
  },
  {
    title: '3. Virtual Gifts, NPR Wallet & No-Chargeback Policy',
    body: 'Deposits made via eSewa are reviewed before crediting to your TapCast Available Balance in NPR. Virtual gifts sent during live rooms are voluntary, final, and non-refundable. Attempted chargebacks, reversed transfers, or falsified payment proofs will result in permanent suspension and balance forfeiture.',
  },
  {
    title: '4. Paid Live Activation & KYC Verification',
    body: 'Unpaid accounts include a free daily live broadcasting allowance of 30 minutes per day (resetting daily at midnight Nepal Standard Time). Unlocking Paid Live creator payouts requires a one-time NPR 500 activation fee and government ID verification (Citizenship, Driving License, Passport, or Voter Card) with clear front and back images. Creator withdrawals require verified Paid Live status and a minimum balance of NPR 100.',
  },
  {
    title: '5. Prohibited Content & Anti-Fraud Controls',
    body: 'The social feed accepts photo and text posts only. Automated bots, fake engagement, self-gifting, self-following, impersonation, spam flooding, or attempts to manipulate live room counts or financial balances are strictly forbidden.',
  },
  {
    title: '6. Privacy & Data Handling',
    body: 'Your public profile displays only your chosen display name, username, bio, profile photo, and follower totals. Private account details, contact numbers, payment proofs, and government ID verification images are kept strictly confidential and used solely for account operation, safety reviews, and financial verification.',
  },
  {
    title: '7. Moderation & Enforcement',
    body: 'TapCast moderators may end active broadcasts, remove content, revoke live broadcasting access, or temporarily/permanently suspend accounts that violate these terms or pose safety or fraud risks.',
  },
  {
    title: '8. Updates & Governing Terms',
    body: 'These terms (Version 1.0) are governed by applicable laws in Nepal. Continued use of TapCast after updates constitutes acceptance of the revised agreement. Questions or disputes may be submitted through official TapCast support.',
  },
];

export function UserAgreementModal({
  mode,
  onAccept,
  onDecline,
  onClose,
}: UserAgreementModalProps) {
  const [submitting, setSubmitting] = useState(false);

  const handleAccept = async () => {
    if (!onAccept || submitting) return;
    setSubmitting(true);
    try {
      await onAccept();
    } finally {
      setSubmitting(false);
    }
  };

  const handleDecline = async () => {
    if (!onDecline || submitting) return;
    setSubmitting(true);
    try {
      await onDecline();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-[#08090C]/95 p-4 backdrop-blur-sm">
      <div className="animate-sheet-up flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-[16px] border border-[#222733] bg-[#12151C]">
        <div className="flex items-start justify-between gap-4 border-b border-[#222733] px-6 py-5">
          <div className="flex items-center gap-3">
            {mode === 'readonly' && onClose && (
              <button
                type="button"
                onClick={onClose}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#222733] bg-[#181C25] text-[#F6F7FA] transition-colors hover:bg-[#1F2430]"
                aria-label="Back"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
            )}
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[#F42A5E]/30 bg-[#F42A5E]/10 text-[#F42A5E]">
              {mode === 'gate' ? <ShieldCheck className="h-5 w-5" /> : <FileCheck2 className="h-5 w-5" />}
            </div>
            <div>
              <h1 className="font-display text-lg font-semibold text-[#F6F7FA]">
                TapCast User Agreement
              </h1>
              <p className="text-xs text-[#9CA3B2]">
                Terms of Service &amp; Privacy Policy · Version {TERMS_VERSION}
              </p>
            </div>
          </div>
          {mode === 'readonly' && onClose && (
            <button
              type="button"
              onClick={onClose}
              className="flex h-11 w-11 items-center justify-center rounded-full border border-[#222733] text-[#9CA3B2] transition-colors hover:bg-[#181C25] hover:text-[#F6F7FA]"
              aria-label="Close agreement"
            >
              <X className="h-5 w-5" />
            </button>
          )}
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5 text-sm leading-relaxed text-[#9CA3B2]">
          {mode === 'gate' && (
            <p className="rounded-[10px] border border-[#F59E0B]/25 bg-[#F59E0B]/10 px-4 py-3 text-xs text-[#F59E0B]">
              Please review and accept the TapCast User Agreement before entering live rooms, posting photos, or using your NPR wallet.
            </p>
          )}
          {AGREEMENT_SECTIONS.map((sec) => (
            <section key={sec.title} className="space-y-1.5">
              <h2 className="font-display text-sm font-semibold text-[#F6F7FA]">{sec.title}</h2>
              <p>{sec.body}</p>
            </section>
          ))}
        </div>

        <div className="flex flex-col-reverse gap-3 border-t border-[#222733] bg-[#0D0F14] px-6 py-4 sm:flex-row sm:items-center sm:justify-end">
          {mode === 'gate' ? (
            <>
              <button
                type="button"
                disabled={submitting}
                onClick={handleDecline}
                className="min-h-[46px] rounded-[10px] border border-[#303746] bg-[#181C25] px-5 text-sm font-medium text-[#F6F7FA] transition-colors hover:bg-[#1F2430] disabled:opacity-50"
              >
                Decline &amp; Sign Out
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={handleAccept}
                className="min-h-[46px] rounded-[10px] bg-[#F42A5E] px-6 text-sm font-semibold text-white transition-colors hover:bg-[#e11f52] disabled:opacity-60"
              >
                {submitting ? 'Saving…' : 'Accept & Continue'}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] rounded-[10px] bg-[#181C25] px-6 text-sm font-medium text-[#F6F7FA] border border-[#303746] transition-colors hover:bg-[#1F2430]"
            >
              Close
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
