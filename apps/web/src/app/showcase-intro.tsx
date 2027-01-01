"use client";

import { useEffect, useState } from "react";
import { HandMotion } from "./hand-motion";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LoginForm } from "./login/page";
import styles from "./showcase-intro.module.css";

const links = [
  ["Overview", "#top"],
  ["Features", "#features"],
  ["Architecture", "#architecture"],
  ["Workspace", "#workspace"],
  ["Developers", "#developers"],
  ["Benchmarks", "#benchmarks"],
  ["GitHub", "https://github.com/nareshchandu17/report-flow"],
];

export function ShowcaseHeader() {
  const router = useRouter();
  const [loginOpen, setLoginOpen] = useState(false);

  useEffect(() => {
    if (!loginOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setLoginOpen(false);
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [loginOpen]);

  return <>
    <header className={styles.header}>
      <div className={styles.headerInner}>
        <Link href="/" className={styles.brand} aria-label="ReportFlow home">ReportFlow</Link>
        <nav className={styles.nav} aria-label="Main navigation">
          {links.map(([label, href]) => <a key={label} href={href}>{label}</a>)}
        </nav>
        <div className={styles.actions}>
          <details className={styles.mobileMenu} onKeyDown={event => {
            if (event.key === "Escape") event.currentTarget.open = false;
          }}>
            <summary>Menu</summary>
            <nav aria-label="Mobile navigation" onClick={event => {
              if ((event.target as HTMLElement).closest("a")) {
                const details = event.currentTarget.closest("details");
                if (details) details.open = false;
              }
            }}>
              {links.map(([label, href]) => <a key={label} href={href}>{label}</a>)}
            </nav>
          </details>
          <button
            type="button"
            className={`${styles.open} ${styles.liquidBtn}`}
            onClick={() => setLoginOpen(true)}
          >
            <span>Sign in</span>
          </button>
        </div>
      </div>
    </header>
    {loginOpen && (
      <div
        className={styles.modalOverlay}
        role="dialog"
        aria-modal="true"
        aria-label="Sign in"
        onClick={(e) => {
          if (e.target === e.currentTarget) setLoginOpen(false);
        }}
      >
        <div className={styles.modalContainer}>
          <LoginForm
            onClose={() => setLoginOpen(false)}
            onSuccess={() => {
              setLoginOpen(false);
              router.push("/dashboard");
            }}
          />
        </div>
      </div>
    )}
  </>;
}

export function ShowcaseHero() {
  return <section className={styles.hero} aria-labelledby="hero-title">
      <div className={styles.art} aria-hidden="true">
        <HandMotion />
      </div>
      <div className={styles.copy}>
        <h1 id="hero-title">From data to<br />finished reports.</h1>
        <p>Turn CSV datasets into branded PDF reports with streaming analytics, custom formulas and background rendering.</p>
        <Link href="/builder" className={styles.heroButton}>Open report builder</Link>
      </div>
  </section>;
}




