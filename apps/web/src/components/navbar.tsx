"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ChevronDown, LogOut, X } from "lucide-react";
import { api, User } from "@/lib/api";

function BrandMark() {
  return (
    <svg width="24" height="24" viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect width="32" height="32" fill="#0A0A0C" />
      <rect x="7" y="7" width="18" height="3" fill="#F5F4F0" />
      <rect x="7" y="14" width="12" height="3" fill="#F5F4F0" />
      <rect x="7" y="21" width="18" height="3" fill="#0047FF" />
    </svg>
  );
}

const NAV_ITEMS = [
  { href: "/dashboard", label: "Dashboard", match: (p: string) => p === "/dashboard" },
  { href: "/reports", label: "Reports History", match: (p: string) => p.startsWith("/reports") },
  { href: "/builder", label: "Report Builder", match: (p: string) => p.startsWith("/builder") },
];

export function Navbar() {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [showLogoutModal, setShowLogoutModal] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const isLoginPage = pathname === "/login" || pathname === "/reset-password" || pathname === "/verify-email";

  useEffect(() => {
    if (isLoginPage) return;
    let active = true;
    api.getSessionUser().then((u) => {
      if (active) setUser(u);
    });
    return () => {
      active = false;
    };
  }, [isLoginPage]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  const handleConfirmLogout = async () => {
    await api.logout();
    setShowLogoutModal(false);
    setMenuOpen(false);
    router.replace("/");
  };

  if (isLoginPage) return null;

  const initials = (user?.name || user?.email || "RF")
    .split(/[\s@]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || "")
    .join("");

  return (
    <>
      <header
        className="sticky top-0 z-50 w-full h-16 border-b"
        style={{
          backgroundColor: "#FAF9F6",
          borderBottomColor: "#D8D6CE",
          color: "#0A0A0C",
        }}
      >
        <div className="mx-auto grid h-full max-w-[1440px] grid-cols-[1fr_auto] items-center gap-6 px-6 md:grid-cols-[1fr_auto_1fr] md:px-10">
          {/* Left: Geometric Mark + Wordmark */}
          <Link
            href="/dashboard"
            className="flex w-fit items-center gap-2.5 text-[#0A0A0C] no-underline transition-opacity hover:opacity-80"
          >
            <BrandMark />
            <span
              className="text-[15px] font-semibold tracking-[-0.02em]"
              style={{ fontFamily: "var(--font-display)" }}
            >
              REPORTFLOW
            </span>
          </Link>

          {/* Center: Borderless nav links with 2px cobalt bottom rule */}
          <nav
            aria-label="Workspace navigation"
            className="hidden h-full items-center gap-7 md:flex"
          >
            {NAV_ITEMS.map((item) => {
              const active = item.match(pathname);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className="relative flex h-full items-center text-[13px] font-medium transition-colors"
                  style={{ color: active ? "#0A0A0C" : "#5C5C60" }}
                >
                  <span>{item.label}</span>
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-0 bottom-0 h-[2px]"
                      style={{ backgroundColor: "#0047FF" }}
                    />
                  )}
                </Link>
              );
            })}
          </nav>

          {/* Right: Compact Account Dropdown */}
          <div className="relative flex items-center justify-end" ref={menuRef}>
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              aria-expanded={menuOpen}
              aria-haspopup="menu"
              className="flex h-9 items-center gap-2.5 border border-[#D8D6CE] bg-[#F5F4F0] px-2.5 rounded-[2px] text-[12px] text-[#0A0A0C] hover:border-[#0A0A0C] transition-colors cursor-pointer"
            >
              <span
                className="flex h-6 w-6 items-center justify-center bg-[#0A0A0C] text-[10px] font-medium text-[#F5F4F0]"
                style={{ fontFamily: "var(--font-mono)" }}
              >
                {initials || "RF"}
              </span>
              <span
                className="hidden max-w-[160px] truncate text-[12px] text-[#0A0A0C] sm:inline"
                style={{ fontFamily: "var(--font-mono)" }}
              >
                {user?.email || "Account"}
              </span>
              <ChevronDown className="h-3.5 w-3.5 text-[#5C5C60]" />
            </button>

            {menuOpen && (
              <div
                role="menu"
                className="absolute right-0 top-[calc(100%+6px)] z-50 w-56 border border-[#D8D6CE] bg-[#FAF9F6]"
              >
                <div className="border-b border-[#D8D6CE] px-3.5 py-2.5">
                  <p className="truncate text-[13px] font-medium text-[#0A0A0C]">
                    {user?.name || "Workspace User"}
                  </p>
                  <p
                    className="truncate text-[11px] text-[#5C5C60]"
                    style={{ fontFamily: "var(--font-mono)" }}
                  >
                    {user?.email || ""}
                  </p>
                </div>
                <div className="md:hidden border-b border-[#D8D6CE] py-1">
                  {NAV_ITEMS.map((item) => (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={() => setMenuOpen(false)}
                      className="block px-3.5 py-2 text-[13px] text-[#0A0A0C] hover:bg-[#EAE8E2]"
                    >
                      {item.label}
                    </Link>
                  ))}
                </div>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    setShowLogoutModal(true);
                  }}
                  className="flex w-full items-center gap-2 px-3.5 py-2.5 text-left text-[13px] font-medium text-[#0A0A0C] hover:bg-[#EAE8E2] transition-colors cursor-pointer"
                >
                  <LogOut className="h-3.5 w-3.5 text-[#5C5C60]" />
                  <span>Log out</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Architectural Logout Confirmation Modal */}
      {showLogoutModal && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4 backdrop-blur-[4px]"
          onClick={() => setShowLogoutModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-[420px] border border-[#D8D6CE] bg-[#FAF9F6] p-7 text-[#0A0A0C]"
          >
            <button
              type="button"
              onClick={() => setShowLogoutModal(false)}
              className="absolute right-4 top-4 p-1 text-[#5C5C60] hover:bg-[#EAE8E2] hover:text-[#0A0A0C] cursor-pointer"
              aria-label="Close modal"
            >
              <X className="h-4 w-4" />
            </button>

            <p
              className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#5C5C60]"
              style={{ fontFamily: "var(--font-mono)" }}
            >
              SESSION
            </p>
            <h3
              className="mt-2 text-[22px] font-medium leading-tight tracking-[-0.02em] text-[#0A0A0C]"
              style={{ fontFamily: "var(--font-display)" }}
            >
              Sign out of ReportFlow?
            </h3>
            <p className="mt-2 text-[14px] leading-relaxed text-[#5C5C60]">
              Your current session token will be revoked immediately. Sign back in anytime to access your datasets and reports.
            </p>

            <div className="mt-6 flex items-center justify-end gap-2.5 border-t border-[#D8D6CE] pt-4">
              <button
                type="button"
                onClick={() => setShowLogoutModal(false)}
                className="h-9 rounded-[2px] border border-[#D8D6CE] bg-transparent px-4 text-[13px] font-medium text-[#0A0A0C] hover:border-[#0A0A0C] transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmLogout}
                className="h-9 rounded-[2px] bg-[#0A0A0C] px-4 text-[13px] font-medium text-[#F5F4F0] hover:bg-[#0047FF] transition-colors cursor-pointer"
              >
                Log out
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
