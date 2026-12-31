import { useEffect, useRef, useState } from 'react';
import {
  RecaptchaVerifier,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPhoneNumber,
  signInWithPopup,
  type ConfirmationResult,
} from 'firebase/auth';
import { Eye, EyeOff, Loader2, Mail, Phone } from 'lucide-react';
import { auth, googleProvider } from '../lib/firebase';
import { STAGE_BACKDROP_WIDE, friendlyAuthError } from '../lib/constants';

type AuthMode = 'email' | 'phone';

interface AuthScreenProps {
  onToast: (text: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

export function AuthScreen({ onToast }: AuthScreenProps) {
  const [authMode, setAuthMode] = useState<AuthMode>('email');
  const [isSignUp, setIsSignUp] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [phone, setPhone] = useState('+977');
  const [otp, setOtp] = useState('');
  const [confirmation, setConfirmation] = useState<ConfirmationResult | null>(null);
  const [resendCooldown, setResendCooldown] = useState(0);

  const [error, setError] = useState('');
  const [busyGoogle, setBusyGoogle] = useState(false);
  const [busySubmit, setBusySubmit] = useState(false);

  const googleInFlightRef = useRef(false);
  const recaptchaRef = useRef<RecaptchaVerifier | null>(null);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = window.setInterval(() => {
      setResendCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(t);
  }, [resendCooldown]);

  useEffect(() => {
    return () => {
      if (recaptchaRef.current) {
        try {
          recaptchaRef.current.clear();
        } catch {
          // ignore
        }
        recaptchaRef.current = null;
      }
    };
  }, []);

  const handleGoogleSignIn = async () => {
    if (googleInFlightRef.current || busyGoogle) return;
    googleInFlightRef.current = true;
    setBusyGoogle(true);
    setError('');
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setError(friendlyAuthError(err));
    } finally {
      googleInFlightRef.current = false;
      setBusyGoogle(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busySubmit) return;
    setError('');

    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setError('Please enter your email address.');
      return;
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }

    setBusySubmit(true);
    try {
      if (isSignUp) {
        await createUserWithEmailAndPassword(auth, cleanEmail, password);
        onToast('Welcome to TapCast!', 'success');
      } else {
        await signInWithEmailAndPassword(auth, cleanEmail, password);
      }
    } catch (err) {
      setError(friendlyAuthError(err));
    } finally {
      setBusySubmit(false);
    }
  };

  const handleForgotPassword = async () => {
    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setError('Enter your email address above first to reset your password.');
      return;
    }
    setError('');
    try {
      await sendPasswordResetEmail(auth, cleanEmail);
      onToast('Password reset link sent to your email.', 'success');
    } catch (err) {
      setError(friendlyAuthError(err));
    }
  };

  const ensureRecaptcha = () => {
    if (recaptchaRef.current) return recaptchaRef.current;
    const verifier = new RecaptchaVerifier(auth, 'tapcast-recaptcha', {
      size: 'invisible',
    });
    recaptchaRef.current = verifier;
    return verifier;
  };

  const handleSendOtp = async () => {
    if (busySubmit) return;
    setError('');
    const formatted = phone.trim().replace(/\s+/g, '');
    if (!/^\+[1-9]\d{7,14}$/.test(formatted)) {
      setError('Enter a valid international number starting with + (e.g. +97798XXXXXXXX).');
      return;
    }
    setBusySubmit(true);
    try {
      const verifier = ensureRecaptcha();
      const result = await signInWithPhoneNumber(auth, formatted, verifier);
      setConfirmation(result);
      setResendCooldown(30);
      onToast('Verification code sent.', 'success');
    } catch (err) {
      setError(friendlyAuthError(err));
      if (recaptchaRef.current) {
        try {
          recaptchaRef.current.clear();
        } catch {
          // ignore
        }
        recaptchaRef.current = null;
      }
    } finally {
      setBusySubmit(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmation || busySubmit) return;
    setError('');
    const cleanOtp = otp.trim();
    if (cleanOtp.length < 6) {
      setError('Enter the 6-digit verification code.');
      return;
    }
    setBusySubmit(true);
    try {
      await confirmation.confirm(cleanOtp);
    } catch (err) {
      setError(friendlyAuthError(err));
    } finally {
      setBusySubmit(false);
    }
  };

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-[#08090C] px-4 py-10">
      <img
        src={STAGE_BACKDROP_WIDE}
        alt=""
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 h-full w-full object-cover opacity-35"
      />
      <div className="pointer-events-none fixed inset-0 bg-gradient-to-b from-[#08090C]/70 via-[#08090C]/80 to-[#08090C]" />

      <div className="relative z-10 flex w-full max-w-[420px] flex-col gap-6">
        {/* Brand */}
        <div className="flex flex-col items-center text-center">
          <div className="mb-3 flex items-center gap-2.5">
            <span className="h-3 w-3 rounded-full bg-[#F42A5E]" />
            <span className="font-display text-3xl font-bold tracking-tight text-[#F6F7FA]">
              TapCast
            </span>
          </div>
          <p className="text-sm text-[#9CA3B2]">
            Go live, host with friends, share moments, and earn in NPR.
          </p>
        </div>

        {/* Auth Card */}
        <div className="rounded-[16px] border border-[#222733] bg-[#12151C]/95 p-6 backdrop-blur-md">
          {/* Google Sign-In */}
          <button
            type="button"
            disabled={busyGoogle || busySubmit}
            onClick={handleGoogleSignIn}
            className="flex min-h-[48px] w-full items-center justify-center gap-3 rounded-[10px] border border-[#303746] bg-[#181C25] px-4 text-sm font-semibold text-[#F6F7FA] transition-colors hover:bg-[#1F2430] disabled:opacity-60"
          >
            {busyGoogle ? (
              <Loader2 className="h-4 w-4 animate-spin text-[#F42A5E]" />
            ) : (
              <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.49 12.27c0-.85-.08-1.68-.22-2.48H12v4.69h6.44a5.5 5.5 0 0 1-2.39 3.61v3h3.87c2.26-2.08 3.57-5.15 3.57-8.82Z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.45 1.15-4.06 1.15-3.13 0-5.78-2.11-6.72-4.95H1.28v3.1A12 12 0 0 0 12 24Z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.28 14.29a7.2 7.2 0 0 1 0-4.58v-3.1H1.28a12 12 0 0 0 0 10.78l4-3.1Z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.76c1.76 0 3.34.6 4.58 1.79l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.61l4 3.1C6.22 6.87 8.87 4.76 12 4.76Z"
                />
              </svg>
            )}
            <span>Continue with Google</span>
          </button>

          <div className="my-5 flex items-center gap-3 text-xs text-[#636B7D]">
            <span className="h-px flex-1 bg-[#222733]" />
            <span>or continue with</span>
            <span className="h-px flex-1 bg-[#222733]" />
          </div>

          {/* Method Switch */}
          <div className="mb-5 grid grid-cols-2 gap-1 rounded-[10px] border border-[#222733] bg-[#0D0F14] p-1">
            <button
              type="button"
              onClick={() => {
                setAuthMode('email');
                setError('');
              }}
              className={`flex min-h-[40px] items-center justify-center gap-2 rounded-[8px] text-xs font-semibold transition-colors ${
                authMode === 'email'
                  ? 'bg-[#181C25] text-[#F6F7FA]'
                  : 'text-[#9CA3B2] hover:text-[#F6F7FA]'
              }`}
            >
              <Mail className="h-3.5 w-3.5" />
              <span>Email</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthMode('phone');
                setError('');
              }}
              className={`flex min-h-[40px] items-center justify-center gap-2 rounded-[8px] text-xs font-semibold transition-colors ${
                authMode === 'phone'
                  ? 'bg-[#181C25] text-[#F6F7FA]'
                  : 'text-[#9CA3B2] hover:text-[#F6F7FA]'
              }`}
            >
              <Phone className="h-3.5 w-3.5" />
              <span>Phone OTP</span>
            </button>
          </div>

          {error && (
            <div
              role="alert"
              className="mb-4 rounded-[8px] border border-[#EF4444]/35 bg-[#EF4444]/10 px-3.5 py-2.5 text-xs leading-relaxed text-[#EF4444]"
            >
              {error}
            </div>
          )}

          {authMode === 'email' ? (
            <form onSubmit={handleEmailSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#9CA3B2]" htmlFor="auth-email">
                  Email address
                </label>
                <input
                  id="auth-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="min-h-[46px] w-full rounded-[8px] border border-[#222733] bg-[#0D0F14] px-3.5 text-sm text-[#F6F7FA] placeholder-[#636B7D] outline-none transition-colors focus:border-[#F42A5E]"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-[#9CA3B2]" htmlFor="auth-password">
                    Password
                  </label>
                  {!isSignUp && (
                    <button
                      type="button"
                      onClick={handleForgotPassword}
                      className="text-xs font-medium text-[#F42A5E] hover:underline"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={isSignUp ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="At least 6 characters"
                    className="min-h-[46px] w-full rounded-[8px] border border-[#222733] bg-[#0D0F14] pr-12 pl-3.5 text-sm text-[#F6F7FA] placeholder-[#636B7D] outline-none transition-colors focus:border-[#F42A5E]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute top-1/2 right-1 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-md text-[#9CA3B2] hover:text-[#F6F7FA]"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={busySubmit || busyGoogle}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[10px] bg-[#F42A5E] text-sm font-semibold text-white transition-colors hover:bg-[#e11f52] disabled:opacity-60"
              >
                {busySubmit && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>{isSignUp ? 'Create Account' : 'Sign In'}</span>
              </button>

              <p className="text-center text-xs text-[#9CA3B2]">
                {isSignUp ? 'Already have an account?' : 'New to TapCast?'}{' '}
                <button
                  type="button"
                  onClick={() => {
                    setIsSignUp((v) => !v);
                    setError('');
                  }}
                  className="font-semibold text-[#F6F7FA] hover:text-[#F42A5E]"
                >
                  {isSignUp ? 'Sign In' : 'Create Account'}
                </button>
              </p>
            </form>
          ) : (
            <div className="space-y-4">
              {!confirmation ? (
                <>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-[#9CA3B2]" htmlFor="auth-phone">
                      Phone number (international format)
                    </label>
                    <input
                      id="auth-phone"
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+97798XXXXXXXX"
                      className="font-mono-num min-h-[46px] w-full rounded-[8px] border border-[#222733] bg-[#0D0F14] px-3.5 text-sm text-[#F6F7FA] placeholder-[#636B7D] outline-none transition-colors focus:border-[#F42A5E]"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={busySubmit || busyGoogle}
                    onClick={handleSendOtp}
                    className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[10px] bg-[#F42A5E] text-sm font-semibold text-white transition-colors hover:bg-[#e11f52] disabled:opacity-60"
                  >
                    {busySubmit && <Loader2 className="h-4 w-4 animate-spin" />}
                    <span>Send Verification Code</span>
                  </button>
                </>
              ) : (
                <form onSubmit={handleVerifyOtp} className="space-y-4">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-[#9CA3B2]" htmlFor="auth-otp">
                      6-digit code sent to {phone}
                    </label>
                    <input
                      id="auth-otp"
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={otp}
                      onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                      placeholder="123456"
                      className="font-mono-num min-h-[48px] w-full rounded-[8px] border border-[#222733] bg-[#0D0F14] px-3.5 text-center text-lg tracking-[0.28em] text-[#F6F7FA] placeholder-[#636B7D] outline-none transition-colors focus:border-[#F42A5E]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busySubmit}
                    className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[10px] bg-[#F42A5E] text-sm font-semibold text-white transition-colors hover:bg-[#e11f52] disabled:opacity-60"
                  >
                    {busySubmit && <Loader2 className="h-4 w-4 animate-spin" />}
                    <span>Verify &amp; Continue</span>
                  </button>
                  <div className="flex items-center justify-between text-xs text-[#9CA3B2]">
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmation(null);
                        setOtp('');
                      }}
                      className="hover:text-[#F6F7FA]"
                    >
                      Change number
                    </button>
                    <button
                      type="button"
                      disabled={resendCooldown > 0 || busySubmit}
                      onClick={handleSendOtp}
                      className="font-medium text-[#F42A5E] disabled:text-[#636B7D]"
                    >
                      {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend code'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          <div id="tapcast-recaptcha" />
        </div>

        {/* Exact required footer credit */}
        <footer className="pt-1 text-center text-xs text-[#636B7D]">Developed by Prince</footer>
      </div>
    </div>
  );
}
