"use client";

import { HandMotion } from "./hand-motion";
import Link from "next/link";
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
          <Link href="/dashboard" className={styles.open}>Open app</Link>
        </div>
      </div>
    </header>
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




