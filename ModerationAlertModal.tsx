import { useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  Ban,
  Clock3,
  LogOut,
  ShieldAlert,
} from 'lucide-react';
import { formatSuspensionRemaining, getSurfaceLabel } from '../lib/moderation';
import type { ModerationAlertPayload } from '../lib/types';

interface ModerationAlertModalProps {
  alert: ModerationAlertPayload;
  onAcknowledge: () => void;
}

const LADDER_STEPS = [
  { step: 1, label: 'Strike 1', detail: 'Strict Warning' },
  { step: 2, label: 'Strike 2', detail: '10-Day Feature Ban' },
  { step: 3, label: 'Strike 3', detail: 'Permanent Feature Ban' },
  { step: 4, label: 'Strike 4', detail: 'Account Suspended' },
];

export function ModerationAlertModal({ alert, onAcknowledge }: ModerationAlertModalProps) {
  const [confirmed, setConfirmed] = useState(false);

  const surfaceLabel = getSurfaceLabel(alert.surface);
  const clampedStrike = Math.min(4, Math.max(1, alert.strikeNumber));

  const config = (() => {
    switch (alert.penalty) {
      case 'warning':
        return {
          title: 'STRICT CONTENT WARNING',
          subtitle: 'Explicit or abusive language was detected and blocked.',
          badge: 'STRIKE 1 OF 4 · WARNING',
          accentBorder: 'border-[#F59E0B]',
          accentBg: 'bg-[#F59E0B]/15',
          accentText: 'text-[#F59E0B]',
          barColor: 'bg-[#F59E0B]',
          btnBg: 'bg-[#F59E0B] text-[#08090C] hover:bg-[#e59209]',
          Icon: AlertTriangle,
          consequence: `Your ${surfaceLabel.toLowerCase()} submission was blocked. One more violation will immediately suspend ${surfaceLabel.toLowerCase()} for 10 days.`,
        };
      case 'suspend_10d':
        return {
          title: 'FEATURE SUSPENDED · 10 DAYS',
          subtitle: `Repeated violation detected in ${surfaceLabel}.`,
          badge: 'STRIKE 2 OF 4 · 10-DAY BAN',
          accentBorder: 'border-[#EF4444]',
          accentBg: 'bg-[#EF4444]/15',
          accentText: 'text-[#EF4444]',
          barColor: 'bg-[#EF4444]',
          btnBg: 'bg-[#EF4444] text-white hover:bg-[#dc2626]',
          Icon: Clock3,
          consequence: `${surfaceLabel} is now suspended for 10 days${
            alert.suspendedUntilMs
              ? ` (${formatSuspensionRemaining(alert.suspendedUntilMs)} remaining, until ${new Date(
                  alert.suspendedUntilMs
                ).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })})`
              : ''
          }. A 3rd violation will permanently ban this feature.`,
        };
      case 'suspend_perm':
        return {
          title: 'PERMANENT FEATURE BAN',
          subtitle: `Third explicit-content violation recorded on your account.`,
          badge: 'STRIKE 3 OF 4 · PERMANENT',
          accentBorder: 'border-[#EF4444]',
          accentBg: 'bg-[#EF4444]/20',
          accentText: 'text-[#EF4444]',
          barColor: 'bg-[#EF4444]',
          btnBg: 'bg-[#EF4444] text-white hover:bg-[#dc2626]',
          Icon: Ban,
          consequence: `${surfaceLabel} has been permanently suspended on your account. One more violation anywhere on TapCast will automatically suspend your entire account.`,
        };
      case 'suspend_account':
        return {
          title: 'ACCOUNT SUSPENDED',
          subtitle: 'Fourth explicit-content violation triggered automatic lockout.',
          badge: 'STRIKE 4 OF 4 · LOCKED',
          accentBorder: 'border-[#F42A5E]',
          accentBg: 'bg-[#F42A5E]/20',
          accentText: 'text-[#F42A5E]',
          barColor: 'bg-[#F42A5E]',
          btnBg: 'bg-[#F42A5E] text-white hover:bg-[#e11f52]',
          Icon: AlertOctagon,
          consequence:
            'Your TapCast account has been automatically suspended for repeated severe policy violations. Access to live rooms, feed, comments, and messaging is disabled.',
        };
    }
  })();

  const Icon = config.Icon;

  return (
    <div
      className="fixed inset-0 z-[150] flex items-center justify-center bg-black/92 p-4 backdrop-blur-md"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="moderation-alert-title"
    >
      <div
        className={`animate-sheet-up w-full max-w-md overflow-hidden rounded-[16px] border-2 ${config.accentBorder} bg-[#0B0D12] shadow-2xl shadow-black/80`}
      >
        {/* Top hazard bar */}
        <div className={`h-1.5 w-full ${config.barColor}`} />

        <div className="p-6">
          <div className="flex items-start gap-3.5">
            <div
              className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-[12px] border ${config.accentBorder} ${config.accentBg} ${config.accentText}`}
            >
              <Icon className="h-6 w-6" />
            </div>
            <div className="min-w-0 flex-1">
              <p className={`font-mono-num text-[10px] font-bold tracking-[0.14em] ${config.accentText}`}>
                {config.badge}
              </p>
              <h2
                id="moderation-alert-title"
                className="mt-1 font-display text-lg font-bold tracking-tight text-[#F6F7FA]"
              >
                {config.title}
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-[#9CA3B2]">{config.subtitle}</p>
            </div>
          </div>

          {/* Strike Meter */}
          <div className="mt-5 grid grid-cols-4 gap-1.5">
            {LADDER_STEPS.map((item) => {
              const reached = clampedStrike >= item.step;
              const isCurrent = clampedStrike === item.step;
              return (
                <div
                  key={item.step}
                  className={`rounded-[8px] border px-2 py-2 text-center ${
                    isCurrent
                      ? `${config.accentBorder} ${config.accentBg}`
                      : reached
                        ? 'border-[#EF4444]/50 bg-[#EF4444]/10'
                        : 'border-[#222733] bg-[#12151C]'
                  }`}
                >
                  <p
                    className={`font-mono-num text-[10px] font-bold ${
                      isCurrent
                        ? config.accentText
                        : reached
                          ? 'text-[#EF4444]'
                          : 'text-[#636B7D]'
                    }`}
                  >
                    {item.label}
                  </p>
                  <p className="mt-0.5 text-[9px] font-medium leading-tight text-[#9CA3B2]">
                    {item.detail}
                  </p>
                </div>
              );
            })}
          </div>

          {/* Penalty details */}
          <div className="mt-4 space-y-2 rounded-[10px] border border-[#222733] bg-[#12151C] p-3.5 text-xs leading-relaxed text-[#F6F7FA]">
            <div className="flex items-center justify-between border-b border-[#222733] pb-2">
              <span className="text-[#9CA3B2]">Violation Area</span>
              <span className="font-semibold text-[#F6F7FA]">{surfaceLabel}</span>
            </div>
            <div className="flex items-center justify-between border-b border-[#222733] pb-2">
              <span className="text-[#9CA3B2]">Detection Reason</span>
              <span className={`font-semibold ${config.accentText}`}>
                {alert.matchedCategory || 'Explicit or abusive language'}
              </span>
            </div>
            <p className="pt-1 text-[#D1D5DB]">{config.consequence}</p>
          </div>

          {/* Strict acknowledgement checkbox */}
          {alert.penalty !== 'suspend_account' && (
            <label className="mt-4 flex cursor-pointer items-start gap-2.5 rounded-[10px] border border-[#222733] bg-[#0D0F14] p-3 text-xs text-[#9CA3B2]">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[#EF4444]"
              />
              <span>
                I understand TapCast strictly prohibits explicit or abusive words and accept automatic
                suspension penalties for further violations.
              </span>
            </label>
          )}

          <button
            type="button"
            disabled={alert.penalty !== 'suspend_account' && !confirmed}
            onClick={onAcknowledge}
            className={`mt-4 flex min-h-[46px] w-full items-center justify-center gap-2 rounded-[10px] text-xs font-bold tracking-wider uppercase transition-colors disabled:opacity-35 ${config.btnBg}`}
          >
            <ShieldAlert className="h-4 w-4" />
            <span>
              {alert.penalty === 'suspend_account'
                ? 'View Account Lockout'
                : 'I Understand & Acknowledge'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}

interface AccountSuspendedScreenProps {
  reason?: string | null;
  strikeCount: number;
  onSignOut: () => Promise<void>;
}

export function AccountSuspendedScreen({
  reason,
  strikeCount,
  onSignOut,
}: AccountSuspendedScreenProps) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#06070A] p-6 text-[#F6F7FA]">
      <div className="w-full max-w-md overflow-hidden rounded-[18px] border-2 border-[#EF4444] bg-[#0D0F14] shadow-2xl shadow-black/80">
        <div className="h-2 w-full bg-[#EF4444]" />
        <div className="space-y-5 p-7 text-center">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-[14px] border border-[#EF4444]/60 bg-[#EF4444]/15 text-[#EF4444]">
            <AlertOctagon className="h-8 w-8" />
          </div>

          <div className="space-y-2">
            <p className="font-mono-num text-[11px] font-bold tracking-[0.16em] text-[#EF4444]">
              ENFORCEMENT LOCKOUT · {Math.max(4, strikeCount)} STRIKES
            </p>
            <h1 className="font-display text-2xl font-bold tracking-tight text-[#F6F7FA]">
              Account Suspended
            </h1>
            <p className="text-sm leading-relaxed text-[#9CA3B2]">
              {reason ||
                'Your TapCast account has been automatically suspended after repeated violations of our explicit-language and safety policy.'}
            </p>
          </div>

          <div className="rounded-[12px] border border-[#222733] bg-[#12151C] p-4 text-left text-xs leading-relaxed text-[#9CA3B2]">
            <p className="font-semibold text-[#F6F7FA]">Disabled Features</p>
            <ul className="mt-2 space-y-1.5">
              <li>• Live broadcasting and room participation</li>
              <li>• Feed post uploads and photo sharing</li>
              <li>• Post comments and live room chat</li>
              <li>• Direct messaging and profile edits</li>
            </ul>
          </div>

          <button
            type="button"
            onClick={() => void onSignOut()}
            className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-[10px] border border-[#303746] bg-[#181C25] text-sm font-semibold text-[#F6F7FA] transition-colors hover:bg-[#1F2430]"
          >
            <LogOut className="h-4 w-4" />
            <span>Sign Out</span>
          </button>
        </div>
      </div>
    </div>
  );
}
