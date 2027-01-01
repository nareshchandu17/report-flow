"use client";

import { useEffect, useRef } from "react";
import { Menu } from "lucide-react";
import styles from "./showcase.module.css";

export function SectionMenu() {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const closeOutside = (event: PointerEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) ref.current.open = false;
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && ref.current?.open) {
        ref.current.open = false;
        ref.current.querySelector("summary")?.focus();
      }
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, []);
  return <details ref={ref} className={styles.mobileNav}>
    <summary aria-label="Section navigation"><Menu size={19} /></summary>
    <nav aria-label="Mobile project navigation" onClick={() => { if (ref.current) ref.current.open = false; }}>
      <a href="#architecture">Architecture</a><a href="#workspace">Workspace</a><a href="#benchmarks">Benchmarks</a>
    </nav>
  </details>;
}
