import { useState } from 'react';
import { AlertTriangle, Loader2, ShieldAlert, Trash2, X } from 'lucide-react';
import { auth } from '../lib/firebase';
import { deleteMyAccountDataAndAuth } from '../lib/db';

interface DeleteAccountModalProps {
  uid: string;
  username: string;
  email: string;
  onDeleted: () => void;
  onClose: () => void;
  onToast: (text: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

export function DeleteAccountModal({
  uid,
  username,
  email,
  onDeleted,
  onClose,
  onToast,
}: DeleteAccountModalProps) {
  const [confirmText, setConfirmText] = useState('');
  const [busy, setBusy] = useState(false);
  const [needsReauth, setNeedsReauth] = useState(false);
  const [password, setPassword] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const providerIds = (auth.currentUser?.providerData || []).map((p) => p.providerId);
  const hasPasswordProvider = providerIds.includes('password');
  const hasGoogleProvider = providerIds.includes('google.com');

  const isConfirmed = confirmText.trim().toUpperCase() === 'DELETE';

  const runDelete = async (reauth?: { password?: string; provider?: 'password' | 'google' }) => {
    setBusy(true);
    setErrorMsg('');
    try {
      await deleteMyAccountDataAndAuth(uid, reauth);
      onToast('Your account has been permanently deleted.', 'info');
      onDeleted();
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code: unknown }).code)
          : '';
      if (code === 'auth/requires-recent-login') {
        setNeedsReauth(true);
        setErrorMsg('For your security, please confirm your identity once to finish deleting your account.');
      } else if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
        setErrorMsg('Incorrect password. Please try again.');
      } else if (code === 'auth/popup-closed-by-user') {
        setErrorMsg('Verification window was closed before completing.');
      } else {
        setErrorMsg(
          err instanceof Error ? err.message : 'Could not delete your account right now.'
        );
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[120] flex items-end justify-center bg-[#08090C]/85 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="animate-sheet-up w-full max-w-md overflow-hidden rounded-t-[20px] border border-[#EF4444]/40 bg-[#12151C] shadow-2xl sm:rounded-[16px]"
      >
        <div className="flex items-center justify-between border-b border-[#222733] bg-[#1A0D10] px-5 py-4">
          <div className="flex items-center gap-2.5 text-[#EF4444]">
            <ShieldAlert className="h-5 w-5" />
            <h2 className="font-display text-base font-bold">Delete Account</h2>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Close"
            className="flex h-9 w-9 items-center justify-center rounded-full text-[#9CA3B2] hover:bg-white/10 hover:text-[#F6F7FA]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          <div className="flex gap-3 rounded-[12px] border border-[#EF4444]/25 bg-[#EF4444]/10 p-3.5 text-xs leading-relaxed text-[#FCA5A5]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#EF4444]" />
            <p>
              This action is <strong className="text-white">permanent and cannot be undone</strong>.
              Your profile (<span className="font-mono-num">@{username}</span>), posts, active live
              rooms, and sign-in access will be permanently removed.
            </p>
          </div>

          {!needsReauth ? (
            <div className="space-y-1.5">
              <label
                htmlFor="delete-confirm-input"
                className="block text-xs font-medium text-[#9CA3B2]"
              >
                Type <span className="font-mono-num font-bold text-[#F6F7FA]">DELETE</span> to confirm
              </label>
              <input
                id="delete-confirm-input"
                type="text"
                autoComplete="off"
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                placeholder="DELETE"
                className="font-mono-num min-h-[44px] w-full rounded-[8px] border border-[#303746] bg-[#0D0F14] px-3.5 text-sm text-[#F6F7FA] placeholder-[#636B7D] outline-none focus:border-[#EF4444]"
              />
            </div>
          ) : (
            <div className="space-y-3 rounded-[12px] border border-[#222733] bg-[#0D0F14] p-4">
              <p className="text-xs font-semibold text-[#F6F7FA]">Verify your identity</p>
              {hasPasswordProvider && (
                <div className="space-y-2">
                  <label className="block text-[11px] text-[#9CA3B2]" htmlFor="reauth-pw">
                    Enter password for {email || 'your account'}
                  </label>
                  <input
                    id="reauth-pw"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Password"
                    className="min-h-[42px] w-full rounded-[8px] border border-[#303746] bg-[#12151C] px-3 text-sm text-[#F6F7FA] outline-none focus:border-[#EF4444]"
                  />
                  <button
                    type="button"
                    disabled={busy || !password}
                    onClick={() => void runDelete({ provider: 'password', password })}
                    className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-full bg-[#EF4444] text-xs font-semibold text-white hover:bg-[#DC2626] disabled:opacity-45"
                  >
                    {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    <span>Verify &amp; Permanently Delete</span>
                  </button>
                </div>
              )}
              {hasGoogleProvider && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runDelete({ provider: 'google' })}
                  className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-full border border-[#303746] bg-[#181C25] text-xs font-semibold text-[#F6F7FA] hover:bg-[#1F2430] disabled:opacity-50"
                >
                  {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>Verify with Google &amp; Delete</span>
                </button>
              )}
              {!hasPasswordProvider && !hasGoogleProvider && (
                <p className="text-xs text-[#9CA3B2]">
                  Please sign out, sign back in, and open Delete Account again to confirm deletion.
                </p>
              )}
            </div>
          )}

          {errorMsg && (
            <p className="rounded-[8px] border border-[#EF4444]/30 bg-[#EF4444]/10 px-3 py-2 text-xs text-[#FCA5A5]">
              {errorMsg}
            </p>
          )}

          {!needsReauth && (
            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={onClose}
                className="min-h-[42px] rounded-full border border-[#303746] px-5 text-xs font-medium text-[#F6F7FA] hover:bg-[#181C25]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!isConfirmed || busy}
                onClick={() => void runDelete()}
                className="flex min-h-[42px] items-center gap-1.5 rounded-full bg-[#EF4444] px-5 text-xs font-semibold text-white hover:bg-[#DC2626] disabled:opacity-40"
              >
                {busy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Trash2 className="h-3.5 w-3.5" />
                )}
                <span>Permanently Delete</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
