"use client";

import Link from "next/link";
import { ArrowRight, ArrowUpRight } from "lucide-react";
import { useEffect, useRef } from "react";
import styles from "./closing-experience.module.css";

function ParticleField({ wordmark = false }: { wordmark?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const stage = canvas.closest<HTMLElement>("[data-particle-stage]");
    if (!stage) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let width = 0, height = 0, frame = 0, last = 0, visible = true;
    let pointerX = -10000, pointerY = -10000, smoothX = -10000, smoothY = -10000;
    let points: { x: number; y: number }[] = [];
    let origin = 0;

    const resize = () => {
      const box = canvas.getBoundingClientRect();
      width = box.width; height = box.height;
      if (!width || !height) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      points = [];
      const gap = wordmark ? Math.max(6, Math.min(13, width / 110)) : 14;
      let mask: ImageData | undefined;
      if (wordmark) {
        const scratch = document.createElement("canvas");
        scratch.width = Math.ceil(width); scratch.height = Math.ceil(height);
        const brush = scratch.getContext("2d");
        if (!brush) return;
        let size = height * .88;
        brush.font = `700 ${size}px Arial, Helvetica, sans-serif`;
        size *= Math.min(1, width * .92 / brush.measureText("ReportFlow").width);
        brush.font = `700 ${size}px Arial, Helvetica, sans-serif`;
        brush.textAlign = "center";
        brush.textBaseline = "middle";
        brush.fillText("ReportFlow", width / 2, height / 2);
        mask = brush.getImageData(0, 0, scratch.width, scratch.height);
      }
      for (let y = gap / 2; y < height; y += gap) {
        for (let x = gap / 2; x < width; x += gap) {
          if (mask && mask.data[(Math.floor(y) * mask.width + Math.floor(x)) * 4 + 3] < 100) continue;
          points.push({ x, y });
        }
      }
      schedule();
    };

    const draw = (time: number) => {
      frame = 0;
      if (!visible || document.hidden) return;
      if (!reduced.matches && time - last < 32) { schedule(); return; }
      last = time;
      if (!origin) origin = time;
      const elapsed = reduced.matches ? 0 : time - origin;
      const phase = (elapsed % 2800) / 2800;
      const pulse = Math.sin(Math.PI * phase);
      const targetX = reduced.matches ? -10000 : pointerX;
      const targetY = reduced.matches ? -10000 : pointerY;
      if (smoothX < -1000 && targetX > -1000) { smoothX = targetX; smoothY = targetY; }
      smoothX += (targetX - smoothX) * .12;
      smoothY += (targetY - smoothY) * .12;
      ctx.clearRect(0, 0, width, height);
      for (const point of points) {
        const { x, y } = point;
        const dx = x - smoothX, dy = y - smoothY;
        const distance = Math.hypot(dx, dy);
        const influence = Math.max(0, 1 - distance / 145);
        const wave = Math.sin(x * .008 + y * .009 - phase * Math.PI * 2);
        const crest = Math.pow(Math.max(0, wave), 3) * pulse;
        const shift = influence * influence * 27;
        const px = x + (distance ? dx / distance * shift : 0) + wave * pulse * (wordmark ? 1.5 : 3);
        const py = y + (distance ? dy / distance * shift : 0) + crest * (wordmark ? 2 : 8);
        const alpha = wordmark
          ? .68 + crest * .32
          : Math.min(.75, .10 + .09 * (1 + Math.sin(x * .012 - y * .005)) / 2 + crest * .36 + influence * .22);
        const radius = wordmark ? 1.65 + crest * 1.1 : .65 + crest * 1.1 + influence * .8;
        ctx.fillStyle = `rgba(242, 244, 246, ${alpha})`;
        ctx.beginPath();
        ctx.arc(px, py, radius, 0, Math.PI * 2);
        ctx.fill();
      }
      if (!reduced.matches) schedule();
    };
    const schedule = () => {
      if (!frame && visible && !document.hidden) frame = requestAnimationFrame(draw);
    };
    const move = (event: PointerEvent) => {
      if (reduced.matches) return;
      const box = canvas.getBoundingClientRect();
      pointerX = event.clientX - box.left; pointerY = event.clientY - box.top;
    };
    const leave = () => { pointerX = -10000; pointerY = -10000; };
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (!visible && frame) { cancelAnimationFrame(frame); frame = 0; }
      if (visible) schedule();
    });
    const size = new ResizeObserver(resize);
    observer.observe(canvas); size.observe(canvas);
    stage.addEventListener("pointermove", move);
    stage.addEventListener("pointerleave", leave);
    document.addEventListener("visibilitychange", schedule);
    reduced.addEventListener("change", schedule);
    resize();
    return () => {
      cancelAnimationFrame(frame); observer.disconnect(); size.disconnect();
      stage.removeEventListener("pointermove", move);
      stage.removeEventListener("pointerleave", leave);
      document.removeEventListener("visibilitychange", schedule);
      reduced.removeEventListener("change", schedule);
    };
  }, [wordmark]);

  return <canvas ref={ref} className={styles.particles} aria-hidden="true" />;
}

const groups = [
  { title: "Workspace", links: [["Dashboard", "/dashboard"], ["Report builder", "/builder"], ["Reports", "/reports"], ["Import CSV", "/import"]] },
  { title: "Explore", links: [["Architecture", "#architecture"], ["Product workspace", "#workspace"], ["Technical proof", "#benchmarks"]] },
  { title: "Engineering", links: [["Source code", "https://github.com/nareshchandu17/report-flow"], ["Benchmarks", "#benchmarks"]] },
];

export function ClosingExperience() {
  return <div className={styles.experience} data-particle-stage>
    <ParticleField />
    <section className={styles.cta} aria-labelledby="closing-title">
      <h2 id="closing-title">Ready to generate<br /><span>your next report?</span></h2>
      <div className={styles.actions}>
        <Link href="/builder" className={styles.primary}>Open report builder <ArrowUpRight size={17} /></Link>
        <a href="#architecture" className={styles.secondary}>Explore architecture <ArrowRight size={17} /></a>
      </div>
    </section>
    <footer className={styles.footer}>
      <nav className={styles.links} aria-label="Footer navigation">
        {groups.map(group => <div key={group.title}>
          <h3>{group.title}</h3>
          {group.links.map(([label, href]) => href.startsWith("/") ?
            <Link key={label} href={href}>{label}</Link> :
            <a key={label} href={href}>{label}</a>)}
        </div>)}
      </nav>
      <div className={styles.wordmark}><ParticleField wordmark /><span className={styles.srOnly}>ReportFlow</span></div>
      <div className={styles.bottom}>
        <span>REPORTFLOW / OPEN SOURCE</span>
        <span>MIT LICENSE</span>
        <a href="#top">Back to top <ArrowUpRight size={14} /></a>
      </div>
    </footer>
  </div>;
}


