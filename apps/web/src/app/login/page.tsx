"use client";

import { useState } from "react";
import { Loader2, FileText, X } from "lucide-react";
import { api } from "@/lib/api";
import { useRouter } from "next/navigation";

export interface LoginFormProps {
  onSuccess?: () => void;
  onClose?: () => void;
}

type AuthMode = "login" | "register" | "forgot";

export function LoginForm({ onSuccess, onClose }: LoginFormProps = {}) {
  const router = useRouter();
  const [mode, setMode] = useState<AuthMode>("login");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [formData, setFormData] = useState({
    name: '',
    email: '',
    password: ''
  });

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setError(null);
    setNotice(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setError(null);
    setNotice(null);

    try {
      if (mode === "forgot") {
        const res = await api.forgotPassword(formData.email);
        setNotice(res.message || 'If an account exists for that email, a password reset link has been sent.');
        return;
      }

      if (mode === "login") {
        await api.login(formData.email, formData.password);
      } else {
        await api.register(formData.name, formData.email, formData.password);
      }

      if (onSuccess) {
        onSuccess();
      } else {
        router.push('/dashboard');
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setIsLoading(false);
    }
  };

  const heading =
    mode === "forgot"
      ? 'Reset password'
      : mode === "login"
      ? 'Welcome back'
      : 'Create an account';

  const subtitle =
    mode === "forgot"
      ? 'Enter your email and we will send you a one-time reset link.'
      : mode === "login"
      ? 'Sign in to access your workspace and generated reports.'
      : 'Set up your account to start generating reports.';

  const submitLabel =
    mode === "forgot"
      ? 'Send reset link'
      : mode === "login"
      ? 'Sign in'
      : 'Create account';

  const loadingLabel =
    mode === "forgot"
      ? 'Sending link...'
      : mode === "login"
      ? 'Signing in...'
      : 'Creating account...';

  return (
    <div
      className="relative w-full max-w-[420px] rounded-2xl border border-[#e5e5e5] bg-[#ffffff] text-[#111111] shadow-[0_24px_80px_rgba(0,0,0,0.22)]"
      style={{ backgroundColor: '#ffffff', color: '#111111', colorScheme: 'light' }}
    >
      {onClose && (
        <button
          type="button"
          onClick={onClose}
          aria-label="Close sign in dialog"
          className="absolute right-4 top-4 rounded-full p-1.5 text-[#525252] hover:bg-[#f2f2f2] hover:text-[#111111] transition-colors cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      )}

      <div className="px-8 pt-8 pb-5 space-y-3 text-left">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#111111] flex items-center justify-center shrink-0">
            <FileText className="w-4 h-4 text-[#ffffff]" />
          </div>
          <span className="font-serif text-lg tracking-[-0.04em] text-[#111111]">ReportFlow</span>
        </div>
        <div className="space-y-1 pt-1">
          <h2 className="font-serif text-[30px] font-normal leading-tight tracking-[-0.03em] text-[#111111]">
            {heading}
          </h2>
          <p className="text-sm text-[#525252]">{subtitle}</p>
        </div>
      </div>

      <div className="px-8 pb-8">
        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === "register" && (
            <div className="space-y-1.5">
              <label htmlFor="name" className="block text-xs font-medium text-[#262626]">
                Name
              </label>
              <input
                id="name"
                type="text"
                placeholder="Your name"
                value={formData.name}
                onChange={e => setFormData({ ...formData, name: e.target.value })}
                required
                style={{ outline: 'none', boxShadow: 'none' }}
                className="flex h-11 w-full rounded-lg border border-[#d4d4d4] bg-[#fafafa] px-3.5 text-sm text-[#111111] placeholder:text-[#737373] transition-colors focus:bg-[#ffffff] focus:border-[#111111]"
              />
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor="email" className="block text-xs font-medium text-[#262626]">
              Email
            </label>
            <input
              id="email"
              type="email"
              placeholder="you@example.com"
              value={formData.email}
              onChange={e => setFormData({ ...formData, email: e.target.value })}
              required
              style={{ outline: 'none', boxShadow: 'none' }}
              className="flex h-11 w-full rounded-lg border border-[#d4d4d4] bg-[#fafafa] px-3.5 text-sm text-[#111111] placeholder:text-[#737373] transition-colors focus:bg-[#ffffff] focus:border-[#111111]"
            />
          </div>

          {mode !== "forgot" && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label htmlFor="password" className="block text-xs font-medium text-[#262626]">
                  Password
                </label>
                {mode === "login" && (
                  <button
                    type="button"
                    onClick={() => switchMode("forgot")}
                    className="text-xs text-[#525252] underline underline-offset-4 hover:text-[#111111] cursor-pointer"
                  >
                    Forgot password?
                  </button>
                )}
              </div>
              <input
                id="password"
                type="password"
                placeholder={mode === "login" ? 'Enter your password' : 'Minimum 8 characters'}
                value={formData.password}
                onChange={e => setFormData({ ...formData, password: e.target.value })}
                required
                minLength={8}
                style={{ outline: 'none', boxShadow: 'none' }}
                className="flex h-11 w-full rounded-lg border border-[#d4d4d4] bg-[#fafafa] px-3.5 text-sm text-[#111111] placeholder:text-[#737373] transition-colors focus:bg-[#ffffff] focus:border-[#111111]"
              />
            </div>
          )}

          {error && (
            <div className="px-3.5 py-2.5 rounded-lg bg-[#f5f5f5] border border-[#d4d4d4] border-l-2 border-l-[#111111] text-[#111111] text-xs font-medium leading-relaxed">
              {error}
            </div>
          )}

          {notice && (
            <div className="px-3.5 py-2.5 rounded-lg bg-[#fafafa] border border-[#d4d4d4] border-l-2 border-l-[#111111] text-[#262626] text-xs leading-relaxed">
              {notice}
            </div>
          )}

          <button
            type="submit"
            className="w-full h-11 mt-2 inline-flex items-center justify-center rounded-lg bg-[#111111] hover:bg-[#2a2a2a] text-[#ffffff] text-sm font-medium transition-all active:scale-[0.99] disabled:opacity-60 cursor-pointer"
            disabled={isLoading}
          >
            {isLoading ? (
              <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> {loadingLabel}</>
            ) : (
              submitLabel
            )}
          </button>

          <div className="pt-3 text-center text-xs text-[#525252] border-t border-[#ececec]">
            {mode === "forgot" ? (
              <button
                type="button"
                onClick={() => switchMode("login")}
                className="text-[#111111] underline underline-offset-4 hover:text-[#404040] font-semibold cursor-pointer"
              >
                Back to sign in
              </button>
            ) : (
              <>
                {mode === "login" ? "Don't have an account? " : "Already have an account? "}
                <button
                  type="button"
                  onClick={() => switchMode(mode === "login" ? "register" : "login")}
                  className="text-[#111111] underline underline-offset-4 hover:text-[#404040] font-semibold cursor-pointer"
                >
                  {mode === "login" ? 'Sign up' : 'Sign in'}
                </button>
              </>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-[#fafafa] p-4">
      <LoginForm />
    </div>
  );
}
