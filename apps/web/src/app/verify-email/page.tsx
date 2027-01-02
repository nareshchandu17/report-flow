"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { FileText, Loader2 } from "lucide-react";
import { api } from "@/lib/api";

function VerifyEmailContent() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token") || "";
  const [status, setStatus] = useState<"loading" | "ok" | "error">(() =>
    token ? "loading" : "error"
  );
  const [message, setMessage] = useState<string>(() =>
    token ? "" : "This verification link is invalid or incomplete."
  );

  useEffect(() => {
    if (!token) return;
    let active = true;
    api
      .verifyEmail(token)
      .then((res) => {
        if (!active) return;
        setStatus("ok");
        setMessage(res.message || "Your email address has been verified.");
      })
      .catch((err: unknown) => {
        if (!active) return;
        setStatus("error");
        setMessage(err instanceof Error ? err.message : "Verification link is invalid or expired.");
      });
    return () => {
      active = false;
    };
  }, [token]);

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
            {status === "loading" ? "Verifying email" : status === "ok" ? "Email verified" : "Verification failed"}
          </h1>
          <p className="text-sm text-[#525252]">
            {status === "loading" ? "Please wait while we confirm your link." : message}
          </p>
        </div>
      </div>

      <div className="px-8 pb-8">
        {status === "loading" ? (
          <div className="flex items-center gap-2 text-sm text-[#525252]">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Confirming token...</span>
          </div>
        ) : (
          <Link
            href="/dashboard"
            className="w-full h-11 inline-flex items-center justify-center rounded-lg bg-[#111111] hover:bg-[#2a2a2a] text-[#ffffff] text-sm font-medium transition-all"
          >
            {status === "ok" ? "Continue to workspace" : "Back to workspace"}
          </Link>
        )}
      </div>
    </div>
  );
}

export default function VerifyEmailPage() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-[#fafafa] p-4">
      <Suspense fallback={<div className="text-sm text-[#525252]">Loading...</div>}>
        <VerifyEmailContent />
      </Suspense>
    </div>
  );
}
