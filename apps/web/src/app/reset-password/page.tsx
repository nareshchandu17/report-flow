"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { FileText, Loader2 } from "lucide-react";
import { api } from "@/lib/api";

function ResetPasswordForm() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token") || "";

  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!token) {
      setError("Reset link is missing or incomplete.");
      return;
    }
    if (password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    setIsLoading(true);
    try {
      await api.resetPassword(token, password);
      setDone(true);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to reset password.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div
      className="relative w-full max-w-[420px] rounded-2xl border border-[#e5e5e5] bg-[#ffffff] text-[#111111] shadow-[0_24px_80px_rgba(0,0,0,0.22)]"
      style={{ backgroundColor: "#ffffff", color: "#111111", colorScheme: "light" }}
    >
      <div className="px-8 pt-8 pb-5 space-y-3 text-left">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#111111] flex items-center justify-center shrink-0">
            <FileText className="w-4 h-4 text-[#ffffff]" />
          </div>
          <span className="font-serif text-lg tracking-[-0.04em] text-[#111111]">ReportFlow</span>
        </div>
        <div className="space-y-1 pt-1">
          <h1 className="font-serif text-[30px] font-normal leading-tight tracking-[-0.03em] text-[#111111]">
            {done ? "Password updated" : "Choose a new password"}
          </h1>
          <p className="text-sm text-[#525252]">
            {done
              ? "Your password has been reset and previous sessions were signed out."
              : "Enter a strong password (minimum 8 characters)."}
          </p>
        </div>
      </div>

      <div className="px-8 pb-8">
        {!token && !done ? (
          <div className="space-y-4">
            <div className="px-3.5 py-2.5 rounded-lg bg-[#f5f5f5] border border-[#d4d4d4] border-l-2 border-l-[#111111] text-[#111111] text-xs font-medium leading-relaxed">
              This password reset link is invalid or incomplete. Request a new link from the sign-in screen.
            </div>
            <Link
              href="/login"
              className="w-full h-11 inline-flex items-center justify-center rounded-lg bg-[#111111] hover:bg-[#2a2a2a] text-[#ffffff] text-sm font-medium transition-all"
            >
              Back to sign in
            </Link>
          </div>
        ) : done ? (
          <Link
            href="/login"
            className="w-full h-11 inline-flex items-center justify-center rounded-lg bg-[#111111] hover:bg-[#2a2a2a] text-[#ffffff] text-sm font-medium transition-all"
          >
            Sign in with new password
          </Link>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="new-password" className="block text-xs font-medium text-[#262626]">
                New password
              </label>
              <input
                id="new-password"
                type="password"
                placeholder="Minimum 8 characters"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={8}
                style={{ outline: "none", boxShadow: "none" }}
                className="flex h-11 w-full rounded-lg border border-[#d4d4d4] bg-[#fafafa] px-3.5 text-sm text-[#111111] placeholder:text-[#737373] transition-colors focus:bg-[#ffffff] focus:border-[#111111]"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="confirm-password" className="block text-xs font-medium text-[#262626]">
                Confirm password
              </label>
              <input
                id="confirm-password"
                type="password"
                placeholder="Re-enter your password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
                minLength={8}
                style={{ outline: "none", boxShadow: "none" }}
                className="flex h-11 w-full rounded-lg border border-[#d4d4d4] bg-[#fafafa] px-3.5 text-sm text-[#111111] placeholder:text-[#737373] transition-colors focus:bg-[#ffffff] focus:border-[#111111]"
              />
            </div>

            {error && (
              <div className="px-3.5 py-2.5 rounded-lg bg-[#f5f5f5] border border-[#d4d4d4] border-l-2 border-l-[#111111] text-[#111111] text-xs font-medium leading-relaxed">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={isLoading}
              className="w-full h-11 mt-2 inline-flex items-center justify-center rounded-lg bg-[#111111] hover:bg-[#2a2a2a] text-[#ffffff] text-sm font-medium transition-all active:scale-[0.99] disabled:opacity-60 cursor-pointer"
            >
              {isLoading ? (
                <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Updating password...</>
              ) : (
                "Update password"
              )}
            </button>

            <div className="pt-3 text-center text-xs text-[#525252] border-t border-[#ececec]">
              <Link
                href="/login"
                className="text-[#111111] underline underline-offset-4 hover:text-[#404040] font-semibold"
              >
                Back to sign in
              </Link>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

export default function ResetPasswordPage() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-[#fafafa] p-4">
      <Suspense fallback={<div className="text-sm text-[#525252]">Loading...</div>}>
        <ResetPasswordForm />
      </Suspense>
    </div>
  );
}
