"use client";

import { useEffect } from "react";
import Link from "next/link";
import { FileText } from "lucide-react";

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("Unhandled route error:", error.message);
  }, [error]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#fafafa] p-4">
      <div
        className="w-full max-w-[420px] rounded-2xl border border-[#e5e5e5] bg-[#ffffff] p-8 text-[#111111] shadow-[0_24px_80px_rgba(0,0,0,0.12)]"
        style={{ backgroundColor: "#ffffff", color: "#111111", colorScheme: "light" }}
      >
        <div className="flex items-center gap-2.5 mb-5">
          <div className="w-8 h-8 rounded-lg bg-[#111111] flex items-center justify-center shrink-0">
            <FileText className="w-4 h-4 text-[#ffffff]" />
          </div>
          <span className="font-serif text-lg tracking-[-0.04em] text-[#111111]">ReportFlow</span>
        </div>
        <h1 className="font-serif text-[28px] font-normal leading-tight tracking-[-0.03em] text-[#111111]">
          Something went wrong
        </h1>
        <p className="mt-2 text-sm text-[#525252]">
          An unexpected error occurred while rendering this page. You can try again or return home.
        </p>
        {error.digest && (
          <p className="mt-3 text-[11px] font-mono text-[#737373]">Ref: {error.digest}</p>
        )}
        <div className="mt-6 flex items-center gap-2.5">
          <button
            type="button"
            onClick={reset}
            className="flex-1 h-10 rounded-lg bg-[#111111] hover:bg-[#2a2a2a] text-[#ffffff] text-sm font-medium transition-colors cursor-pointer"
          >
            Try again
          </button>
          <Link
            href="/"
            className="flex-1 h-10 inline-flex items-center justify-center rounded-lg border border-[#d4d4d4] bg-[#fafafa] hover:bg-[#f2f2f2] text-[#111111] text-sm font-medium transition-colors"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}
