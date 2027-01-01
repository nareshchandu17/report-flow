"use client";

import { usePathname } from "next/navigation";
import { EdgeAura } from "edge-aura/react";
import { Navbar } from "@/components/navbar";

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isLanding = pathname === "/";
  const isDashboard = pathname === "/dashboard" || pathname === "/reports" || pathname === "/builder" || pathname === "/import";
  if (isLanding) return <>{children}</>;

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
