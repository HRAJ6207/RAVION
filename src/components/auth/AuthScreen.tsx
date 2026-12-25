/**
 * RAVION Unified Authentication & Email Verification Screen
 *
 * Uses Firebase Authentication as the single source of truth for:
 * - Email/Password Sign Up (with atomic Firestore username handle reservation)
 * - Email or Username Sign In
 * - Password Reset (by Email or Username)
 * - Google Sign-In
 * - Mandatory Email Verification gate blocking Dashboard & live voice access until verified
 */
import React, { useEffect, useState } from 'react';
import { RavionLogo } from '../RavionLogo.tsx';
import { UserSession } from '../../packages/auth/types.ts';
import { VionAvatar } from '../../packages/vion/VionAvatar.tsx';
import { useFirebase } from '../../contexts/FirebaseContext.tsx';
import { validateUsername } from '../../packages/auth/firebaseAuthHelpers.ts';
import {
  Lock,
  Mail,
  User,
  Eye,
  EyeOff,
  ShieldCheck,
  Sparkles,
  AlertCircle,
  CheckCircle2,
  ArrowLeft,
  ArrowRight,
  RefreshCw,
  LogOut,
  KeyRound,
  MailCheck,
} from 'lucide-react';

interface AuthScreenProps {
  onAuthenticated: (session: UserSession) => void;
  initialMode?: 'login' | 'signup';
  onBackToLanding?: () => void;
}

export interface EmailVerificationScreenProps {
  email: string;
  onVerified: (session: UserSession) => void;
  onSignOut: () => Promise<void>;
  onBackToLanding?: () => void;
}

const GoogleBadgeIcon: React.FC = () => (
  <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
    <path
      fill="#4285F4"
      d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
    />
    <path
      fill="#34A853"
      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
    />
    <path
      fill="#FBBC05"
      d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
    />
    <path
      fill="#EA4335"
      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
    />
  </svg>
);

export const EmailVerificationScreen: React.FC<EmailVerificationScreenProps> = ({
  email,
  onVerified,
  onSignOut,
  onBackToLanding,
}) => {
  const { resendVerificationEmail, checkEmailVerificationAndContinue } = useFirebase();
  const [isChecking, setIsChecking] = useState(false);
  const [isResending, setIsResending] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setInterval(() => {
      setResendCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [resendCooldown]);

  const handleCheckVerified = async () => {
    setIsChecking(true);
    setErrorMessage(null);
    setInfoMessage(null);
    try {
      const result = await checkEmailVerificationAndContinue();
      if (result.verified && result.session) {
        setInfoMessage('Email verified! Entering RAVION...');
        onVerified(result.session);
      } else {
        setErrorMessage(
          result.error ||
            'Your email is not verified yet. Please click the verification link sent to your inbox.'
        );
      }
    } finally {
      setIsChecking(false);
    }
  };

  const handleResend = async () => {
    if (resendCooldown > 0 || isResending) return;
    setIsResending(true);
    setErrorMessage(null);
    setInfoMessage(null);
    try {
      const result = await resendVerificationEmail();
      if (result.success) {
        setInfoMessage(`Verification link resent to ${email}. Check your inbox and spam folder.`);
        setResendCooldown(45);
      } else {
        setErrorMessage(result.error || 'Could not resend verification email right now.');
      }
    } finally {
      setIsResending(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#05070A] text-slate-100 flex flex-col justify-between relative overflow-hidden bg-grid-cyber selection:bg-cyan-500/30 selection:text-cyan-200">
      <div className="absolute -top-32 -left-32 w-96 h-96 bg-violet-600/15 rounded-full blur-3xl pointer-events-none" />
      <div className="absolute -bottom-32 -right-32 w-96 h-96 bg-cyan-500/15 rounded-full blur-3xl pointer-events-none" />

      <header className="px-4 sm:px-6 py-4 flex items-center justify-between gap-3 border-b border-white/5 bg-[#070A0F]/60 backdrop-blur-md z-10">
        <div className="flex items-center gap-3 min-w-0">
          {onBackToLanding && (
            <button
              type="button"
              onClick={onBackToLanding}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-300 hover:text-white border border-white/10 hover:border-cyan-400/40 bg-white/[0.03] transition-colors shrink-0 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Back</span>
            </button>
          )}
          <RavionLogo size="sm" showWordmark={true} />
        </div>
        <div className="flex items-center gap-2 text-xs font-mono text-amber-300 bg-amber-950/40 px-3 py-1 rounded-full border border-amber-500/30 shrink-0">
          <MailCheck className="w-3.5 h-3.5" />
          <span>VERIFICATION REQUIRED</span>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-4 sm:p-6 z-10">
        <div className="w-full max-w-md bg-[#090D14]/90 border border-cyan-500/20 rounded-2xl shadow-2xl backdrop-blur-xl p-6 sm:p-8 flex flex-col relative">
          <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-cyan-400 via-blue-500 to-purple-500 rounded-t-2xl" />

          <div className="flex items-center gap-3 mb-5">
            <div className="w-12 h-12 rounded-xl bg-cyan-500/10 border border-cyan-400/30 flex items-center justify-center shrink-0">
              <MailCheck className="w-6 h-6 text-cyan-300" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-white tracking-tight">Verify your email</h1>
              <p className="text-xs text-slate-400">
                Confirm your address to unlock the RAVION Dashboard &amp; Live Voice
              </p>
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-white/[0.03] border border-white/10 text-xs text-slate-300 leading-relaxed mb-4">
            We sent a verification link to{' '}
            <span className="font-mono text-cyan-300 break-all">{email}</span>. Open that link in
            your inbox, then click <strong className="text-white">I&apos;ve verified — Continue</strong>{' '}
            below.
          </div>

          {errorMessage && (
            <div
              className="mb-4 p-3 rounded-xl bg-rose-950/60 border border-rose-500/40 flex items-start gap-2.5 text-xs text-rose-200"
              role="alert"
            >
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{errorMessage}</span>
            </div>
          )}

          {infoMessage && (
            <div
              className="mb-4 p-3 rounded-xl bg-emerald-950/60 border border-emerald-500/40 flex items-start gap-2.5 text-xs text-emerald-200"
              role="status"
            >
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <span>{infoMessage}</span>
            </div>
          )}

          <div className="space-y-3">
            <button
              type="button"
              onClick={handleCheckVerified}
              disabled={isChecking}
              className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-cyan-500 via-blue-600 to-purple-600 hover:from-cyan-400 hover:to-purple-500 text-white font-medium text-sm flex items-center justify-center gap-2 shadow-lg shadow-cyan-500/20 disabled:opacity-50 transition-all cursor-pointer"
            >
              {isChecking ? (
                <>
                  <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  <span>Checking verification status...</span>
                </>
              ) : (
                <>
                  <ShieldCheck className="w-4 h-4" />
                  <span>I&apos;ve verified — Continue</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleResend}
              disabled={isResending || resendCooldown > 0}
              className="w-full py-2.5 px-4 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-slate-200 font-medium text-xs flex items-center justify-center gap-2 disabled:opacity-50 transition-all cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isResending ? 'animate-spin' : ''}`} />
              <span>
                {resendCooldown > 0
                  ? `Resend verification email (${resendCooldown}s)`
                  : 'Resend verification email'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => void onSignOut()}
              className="w-full py-2 px-4 rounded-xl text-slate-400 hover:text-slate-200 text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign out and use another account</span>
            </button>
          </div>
        </div>
      </main>

      <footer className="px-6 py-3 border-t border-white/5 bg-[#070A0F]/60 text-center text-xs text-slate-500 font-mono">
        RAVION AI Platform • Verified Identity Protection
      </footer>
    </div>
  );
};

export const AuthScreen: React.FC<AuthScreenProps> = ({
  onAuthenticated,
  initialMode = 'login',
  onBackToLanding,
}) => {
  const {
    signUpWithEmailPassword,
    signInWithEmailOrUsername,
    sendPasswordReset,
    signInWithGoogle,
    isSigningIn,
    clearAuthError,
  } = useFirebase();

  const [mode, setMode] = useState<'login' | 'signup' | 'reset'>(initialMode);
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  useEffect(() => {
    setMode(initialMode);
    setErrorMessage(null);
    setSuccessMessage(null);
  }, [initialMode]);

  const busy = isSubmitting || isSigningIn;

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);
    clearAuthError();
    setIsSubmitting(true);

    try {
      const res = await signInWithEmailOrUsername(identifier, password);
      if (res.success && res.session) {
        onAuthenticated(res.session);
      } else if (res.requiresEmailVerification) {
        setSuccessMessage('Account found — please verify your email to continue.');
      } else {
        setErrorMessage(res.error || 'Sign in failed. Please check your credentials.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSignupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);
    clearAuthError();

    const usernameCheck = validateUsername(username);
    if (!usernameCheck.valid) {
      setErrorMessage(usernameCheck.error || 'Please choose a valid username.');
      return;
    }
    if (password !== confirmPassword) {
      setErrorMessage('Passwords do not match.');
      return;
    }
    if (password.length < 8) {
      setErrorMessage('Password must be at least 8 characters long.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await signUpWithEmailPassword({
        username: usernameCheck.normalized,
        email,
        password,
        displayName,
      });
      if (res.success && res.requiresEmailVerification) {
        setSuccessMessage(
          `Account created! We sent a verification email to ${res.email || email}.`
        );
      } else if (res.success && res.session) {
        onAuthenticated(res.session);
      } else {
        setErrorMessage(res.error || 'Sign up failed. Please try again.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);
    setIsSubmitting(true);

    try {
      const res = await sendPasswordReset(identifier);
      if (res.success) {
        setSuccessMessage(
          `Password reset email sent to ${res.email}. Check your inbox to choose a new password.`
        );
      } else {
        setErrorMessage(res.error || 'Unable to send password reset email.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleGoogleClick = async () => {
    setErrorMessage(null);
    setSuccessMessage(null);
    clearAuthError();
    const res = await signInWithGoogle();
    if (res.success && res.session) {
      onAuthenticated(res.session);
    } else if (res.error) {
      setErrorMessage(res.error);
    }
  };

  return (
    <div className="min-h-screen bg-[#05070A] text-slate-100 flex flex-col justify-between relative overflow-hidden bg-grid-cyber selection:bg-cyan-500/30 selection:text-cyan-200">
      {/* Background Radial Glow Orbs */}
      <div className="absolute -top-32 -left-32 w-96 h-96 bg-violet-600/15 rounded-full blur-3xl pointer-events-none" />
      <div className="absolute -bottom-32 -right-32 w-96 h-96 bg-cyan-500/15 rounded-full blur-3xl pointer-events-none" />

      {/* Top Header */}
      <header className="px-4 sm:px-6 py-4 flex items-center justify-between gap-3 border-b border-white/5 bg-[#070A0F]/60 backdrop-blur-md z-10">
        <div className="flex items-center gap-3 min-w-0">
          {onBackToLanding && (
            <button
              type="button"
              onClick={onBackToLanding}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-300 hover:text-white border border-white/10 hover:border-cyan-400/40 bg-white/[0.03] transition-colors shrink-0 focus:outline-none focus:ring-2 focus:ring-cyan-400 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Back</span>
            </button>
          )}
          <RavionLogo size="sm" showWordmark={true} />
        </div>
        <div className="flex items-center gap-2 text-xs font-mono text-cyan-400 bg-cyan-950/40 px-3 py-1 rounded-full border border-cyan-500/20 shrink-0">
          <span className="w-1.5 h-1.5 rounded-full bg-cyan-400" />
          <span className="hidden sm:inline">VERIFIED CLOUD IDENTITY</span>
        </div>
      </header>

      {/* Main Form Centerpiece */}
      <main className="flex-1 flex items-center justify-center p-4 sm:p-6 z-10">
        <div className="w-full max-w-md bg-[#090D14]/90 border border-white/10 rounded-2xl shadow-2xl backdrop-blur-xl p-6 sm:p-8 flex flex-col relative">
          <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-cyan-400 via-blue-500 to-purple-500 rounded-t-2xl" />

          {/* Companion Presence Header */}
          <div className="flex items-center gap-3 mb-5">
            <div className="w-12 h-12 rounded-xl bg-black/60 border border-violet-500/30 p-1 flex items-center justify-center overflow-hidden shrink-0">
              <VionAvatar size="sm" interactive={false} />
            </div>
            <div>
              <h1 className="text-xl font-bold text-white tracking-tight">
                {mode === 'login'
                  ? 'Welcome Back'
                  : mode === 'signup'
                  ? 'Create RAVION Account'
                  : 'Reset Password'}
              </h1>
              <p className="text-xs text-slate-400">
                {mode === 'login'
                  ? 'Sign in with your email, username, or Google account'
                  : mode === 'signup'
                  ? 'Reserve your unique handle & verify your email to begin'
                  : 'We will email a secure reset link to your registered address'}
              </p>
            </div>
          </div>

          {/* Mode Switcher Tabs */}
          {mode !== 'reset' && (
            <div className="flex p-1 bg-black/50 border border-white/10 rounded-xl mb-5">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setErrorMessage(null);
                  setSuccessMessage(null);
                }}
                className={`flex-1 py-1.5 text-xs font-medium rounded-lg transition-all cursor-pointer ${
                  mode === 'login'
                    ? 'bg-blue-600/30 text-white border border-blue-500/40 shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('signup');
                  setErrorMessage(null);
                  setSuccessMessage(null);
                }}
                className={`flex-1 py-1.5 text-xs font-medium rounded-lg transition-all cursor-pointer ${
                  mode === 'signup'
                    ? 'bg-blue-600/30 text-white border border-blue-500/40 shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Sign Up
              </button>
            </div>
          )}

          {/* Error & Success Alerts */}
          {errorMessage && (
            <div
              className="mb-4 p-3 rounded-xl bg-rose-950/60 border border-rose-500/40 flex items-start gap-2.5 text-xs text-rose-200"
              role="alert"
            >
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{errorMessage}</span>
            </div>
          )}

          {successMessage && (
            <div
              className="mb-4 p-3 rounded-xl bg-emerald-950/60 border border-emerald-500/40 flex items-start gap-2.5 text-xs text-emerald-200"
              role="status"
            >
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <span>{successMessage}</span>
            </div>
          )}

          {/* Sign In Form */}
          {mode === 'login' && (
            <form onSubmit={handleLoginSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="login-identifier"
                  className="block text-xs font-mono text-slate-300 mb-1"
                >
                  Email or Username
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-500">
                    <User className="w-4 h-4" />
                  </div>
                  <input
                    id="login-identifier"
                    type="text"
                    required
                    autoComplete="username"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="you@example.com or username"
                    className="w-full pl-9 pr-3 py-2 bg-black/60 border border-white/10 rounded-xl text-sm text-slate-100 placeholder-slate-600 focus:outline-none focus:border-cyan-400 focus:ring-1 focus:ring-cyan-400 transition-colors"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label
                    htmlFor="login-password"
                    className="block text-xs font-mono text-slate-300"
                  >
                    Password
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('reset');
                      setErrorMessage(null);
                      setSuccessMessage(null);
                    }}
                    className="text-[11px] text-cyan-400 hover:text-cyan-300 transition-colors cursor-pointer"
                  >
                    Forgot password?
                  </button>
                </div>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-500">
                    <Lock className="w-4 h-4" />
                  </div>
                  <input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••••••"
                    className="w-full pl-9 pr-10 py-2 bg-black/60 border border-white/10 rounded-xl text-sm text-slate-100 placeholder-slate-600 focus:outline-none focus:border-cyan-400 focus:ring-1 focus:ring-cyan-400 transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-500 hover:text-slate-300 cursor-pointer"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-cyan-500 via-blue-600 to-purple-600 hover:from-cyan-400 hover:to-purple-500 text-white font-medium text-sm flex items-center justify-center gap-2 shadow-lg shadow-cyan-500/20 disabled:opacity-50 transition-all cursor-pointer"
              >
                {busy ? (
                  <>
                    <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    <span>Signing In...</span>
                  </>
                ) : (
                  <>
                    <span>Enter RAVION Platform</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>
          )}

          {/* Sign Up Form */}
          {mode === 'signup' && (
            <form onSubmit={handleSignupSubmit} className="space-y-3.5">
              <div>
                <label
                  htmlFor="signup-username"
                  className="block text-xs font-mono text-slate-300 mb-1"
                >
                  Unique Username
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-500">
                    <User className="w-4 h-4" />
                  </div>
                  <input
                    id="signup-username"
                    type="text"
                    required
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value.toLowerCase())}
                    placeholder="e.g. operator_one"
                    className="w-full pl-9 pr-3 py-2 bg-black/60 border border-white/10 rounded-xl text-sm text-slate-100 placeholder-slate-600 focus:outline-none focus:border-cyan-400 focus:ring-1 focus:ring-cyan-400 transition-colors"
                  />
                </div>
                <p className="mt-1 text-[10px] text-slate-500 font-mono">
                  3–32 chars • lowercase letters, numbers, underscores, or hyphens
                </p>
              </div>

              <div>
                <label
                  htmlFor="signup-email"
                  className="block text-xs font-mono text-slate-300 mb-1"
                >
                  Email Address
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-500">
                    <Mail className="w-4 h-4" />
                  </div>
                  <input
                    id="signup-email"
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full pl-9 pr-3 py-2 bg-black/60 border border-white/10 rounded-xl text-sm text-slate-100 placeholder-slate-600 focus:outline-none focus:border-cyan-400 focus:ring-1 focus:ring-cyan-400 transition-colors"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="signup-displayname"
                  className="block text-xs font-mono text-slate-300 mb-1"
                >
                  Your Name / Call Sign
                </label>
                <input
                  id="signup-displayname"
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Optional display name"
                  className="w-full px-3 py-2 bg-black/60 border border-white/10 rounded-xl text-sm text-slate-100 placeholder-slate-600 focus:outline-none focus:border-cyan-400 focus:ring-1 focus:ring-cyan-400 transition-colors"
                />
              </div>

              <div>
                <label
                  htmlFor="signup-password"
                  className="block text-xs font-mono text-slate-300 mb-1"
                >
                  Password (min 8 chars)
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-500">
                    <Lock className="w-4 h-4" />
                  </div>
                  <input
                    id="signup-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••••••"
                    className="w-full pl-9 pr-10 py-2 bg-black/60 border border-white/10 rounded-xl text-sm text-slate-100 placeholder-slate-600 focus:outline-none focus:border-cyan-400 focus:ring-1 focus:ring-cyan-400 transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-500 hover:text-slate-300 cursor-pointer"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="signup-confirm-password"
                  className="block text-xs font-mono text-slate-300 mb-1"
                >
                  Confirm Password
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-500">
                    <Lock className="w-4 h-4" />
                  </div>
                  <input
                    id="signup-confirm-password"
                    type={showConfirmPassword ? 'text' : 'password'}
                    required
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="••••••••••••"
                    className="w-full pl-9 pr-10 py-2 bg-black/60 border border-white/10 rounded-xl text-sm text-slate-100 placeholder-slate-600 focus:outline-none focus:border-cyan-400 focus:ring-1 focus:ring-cyan-400 transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                    className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-500 hover:text-slate-300 cursor-pointer"
                    aria-label={showConfirmPassword ? 'Hide password' : 'Show password'}
                  >
                    {showConfirmPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-emerald-500 to-cyan-500 hover:from-emerald-400 hover:to-cyan-400 text-white font-medium text-sm flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/20 disabled:opacity-50 transition-all cursor-pointer mt-2"
              >
                {busy ? (
                  <>
                    <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    <span>Creating Account...</span>
                  </>
                ) : (
                  <>
                    <span>Create RAVION Account</span>
                    <Sparkles className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>
          )}

          {/* Password Reset Form */}
          {mode === 'reset' && (
            <form onSubmit={handleResetSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="reset-identifier"
                  className="block text-xs font-mono text-slate-300 mb-1"
                >
                  Email or Username
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-500">
                    <KeyRound className="w-4 h-4" />
                  </div>
                  <input
                    id="reset-identifier"
                    type="text"
                    required
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="you@example.com or username"
                    className="w-full pl-9 pr-3 py-2 bg-black/60 border border-white/10 rounded-xl text-sm text-slate-100 placeholder-slate-600 focus:outline-none focus:border-cyan-400 focus:ring-1 focus:ring-cyan-400 transition-colors"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-cyan-500 via-blue-600 to-purple-600 hover:from-cyan-400 hover:to-purple-500 text-white font-medium text-sm flex items-center justify-center gap-2 shadow-lg shadow-cyan-500/20 disabled:opacity-50 transition-all cursor-pointer"
              >
                {busy ? (
                  <>
                    <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    <span>Sending Reset Link...</span>
                  </>
                ) : (
                  <>
                    <span>Send Reset Email</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setErrorMessage(null);
                  setSuccessMessage(null);
                }}
                className="w-full py-2 text-xs text-slate-400 hover:text-cyan-300 transition-colors cursor-pointer"
              >
                Back to Sign In
              </button>
            </form>
          )}

          {/* Google Sign-In Divider & Button */}
          {mode !== 'reset' && (
            <>
              <div className="my-4 flex items-center gap-3 text-[11px] font-mono text-slate-500">
                <div className="flex-1 h-px bg-white/10" />
                <span>OR</span>
                <div className="flex-1 h-px bg-white/10" />
              </div>

              <button
                type="button"
                onClick={handleGoogleClick}
                disabled={busy}
                className="w-full py-2.5 px-4 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/15 text-slate-100 font-medium text-sm flex items-center justify-center gap-2.5 disabled:opacity-50 transition-all cursor-pointer"
              >
                <GoogleBadgeIcon />
                <span>Continue with Google</span>
              </button>
            </>
          )}

          {/* Security Notice */}
          <div className="mt-5 p-2.5 rounded-xl bg-black/40 border border-white/5 flex items-start gap-2 text-[10px] text-slate-400 font-mono leading-relaxed">
            <ShieldCheck className="w-3.5 h-3.5 text-cyan-400 shrink-0 mt-0.5" />
            <span>
              Protected by Firebase Authentication, mandatory email verification, stateless JWT
              session verification, and verified-owner Cloud Firestore sync.
            </span>
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="px-6 py-3 border-t border-white/5 bg-[#070A0F]/60 text-center text-xs text-slate-500 font-mono">
        RAVION AI Platform • Unified Cloud Authentication &amp; RIVO / RIVA Companion Foundation
      </footer>
    </div>
  );
};
