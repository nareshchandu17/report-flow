"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { EdgeAura } from "edge-aura/react";
import { Navbar } from "@/components/navbar";
import { api } from "@/lib/api";

const PROTECTED_PREFIXES = ["/dashboard", "/reports", "/builder", "/import"];

function isProtectedPath(pathname: string): boolean {
  return PROTECTED_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

function hasValidToken(): boolean {
  if (typeof window === "undefined") return false;
  const token = localStorage.getItem("auth_token");
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(atob(base64)) as { exp?: number };
    if (typeof payload.exp === "number" && payload.exp * 1000 <= Date.now()) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const isLanding = pathname === "/";
  const isProtected = isProtectedPath(pathname);
  const isDashboard = pathname === "/dashboard" || pathname === "/reports" || pathname === "/builder" || pathname === "/import";
  const [authStatus, setAuthStatus] = useState<"checking" | "authorized" | "unauthorized">(() =>
    isProtected ? "checking" : "authorized"
  );

  useEffect(() => {
    if (!isProtected) {
      queueMicrotask(() => setAuthStatus("authorized"));
      return;
    }
    if (hasValidToken()) {
      queueMicrotask(() => setAuthStatus("authorized"));
    } else {
      api.logout();
      queueMicrotask(() => setAuthStatus("unauthorized"));
      router.replace("/");
    }
  }, [isProtected, pathname, router]);

  if (isLanding) return <>{children}</>;

  if (isProtected && authStatus !== "authorized") {
    return (
      <div className="min-h-screen flex items-center justify-center bg-zinc-950 text-zinc-400 text-sm">
        {authStatus === "unauthorized" ? "Redirecting to sign in..." : "Checking authentication..."}
      </div>
    );
  }

  return (
    <div className={isDashboard ? "rf-light-shell" : "flex min-h-screen flex-col"}>
      {!isDashboard && (
        <EdgeAura
          options={{
            geometry: { band: 40, cornerFill: true },
            palette: { pastel: 0.22, ringAlpha: 0.53, normalize: false, background: "dark", blendMode: "plus-lighter" },
            motion: { hueDriftDeg: 0 },
            input: { tapEnergy: 1.1, keyEnergy: 1.2 },
          }}
        />
      )}
      <Navbar />
      <main className={isDashboard ? "rf-dashboard-main" : "flex-1 container mx-auto p-4 py-8"}>
        {children}
      </main>
    </div>
  );
}
