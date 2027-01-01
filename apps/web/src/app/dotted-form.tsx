"use client";

import { useEffect, useRef } from "react";
import styles from "./showcase.module.css";

/** A projected, dotted torus knot. All artwork is drawn locally. */
export function DottedForm({ wide = false }: { wide?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let width = 0, height = 0, frame = 0, visible = true, last = 0;
    let pointerX = 0, pointerY = 0, tiltX = 0, tiltY = 0;
    const points: [number, number, number][] = [];
    for (let i = 0; i < 168; i++) {
      const t = i / 168 * Math.PI * 2;
      const r = 1.55 + .55 * Math.cos(3 * t);
      const x = r * Math.cos(2 * t), y = r * Math.sin(2 * t), z = .65 * Math.sin(3 * t);
      for (let j = 0; j < 22; j++) {
        const a = j / 22 * Math.PI * 2;
        const tube = .27;
        points.push([x + tube * Math.cos(a) * Math.cos(2*t), y + tube * Math.cos(a) * Math.sin(2*t), z + tube * Math.sin(a)]);
      }
    }
    const draw = (time: number) => {
      frame = 0;
      if (!visible || document.hidden) return;
      if (time - last < 30 && !reduced.matches) { frame = requestAnimationFrame(draw); return; }
      last = time;
      tiltX += (pointerY - tiltX) * .065;
      tiltY += (pointerX - tiltY) * .065;
      ctx.clearRect(0, 0, width, height);
      if (wide) {
        // A projected field of contour lines, distinct from the hero sculpture.
        const phase = reduced.matches ? 0 : time / 3200;
        const step = Math.max(4, Math.min(8, width / 145));
        for (let row = 0; row < 42; row++) {
          const depth = row / 41;
          for (let col = 0; col < width / step + 8; col++) {
            const u = col * step / width;
            const ridge = Math.sin(u * 7.5 - depth * 3.6 + phase + tiltY * .8);
            const fold = Math.cos(u * 4.8 + depth * 5.2 + tiltX * .6);
            const elevation = ridge * .17 + fold * .09;
            const px = (u - .5) * width * (.74 + depth * .46) + width * .5;
            const py = height * (.25 + depth * .63 + elevation * (1 - depth * .55));
            const alpha = Math.max(.13, Math.min(.78, .23 + depth * .43 + ridge * .1));
            ctx.fillStyle = `rgba(29, 34, 31, ${alpha})`;
            ctx.beginPath();
            ctx.arc(px, py, .65 + depth * .75, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        if (!reduced.matches) frame = requestAnimationFrame(draw);
        return;
      }
      const ry = -.35 + (reduced.matches ? 0 : Math.sin(time / 4500) * .16) + tiltY * .38;
      const rx = .42 + tiltX * .3;
      const rz = -.32;
      const sx = Math.sin(rx), cx = Math.cos(rx), sy = Math.sin(ry), cy = Math.cos(ry), sz = Math.sin(rz), cz = Math.cos(rz);
      const scale = Math.min(width * (wide ? .42 : .21), height * (wide ? .37 : .22));
      for (const [x, y, z] of points) {
        const y1 = y * cx - z * sx, z1 = y * sx + z * cx;
        const x2 = x * cy + z1 * sy, z2 = -x * sy + z1 * cy;
        const x3 = x2 * cz - y1 * sz, y3 = x2 * sz + y1 * cz;
        const perspective = 7 / (7 - z2);
        const px = width * .5 + x3 * scale * perspective;
        const py = height * (wide ? .49 : .47) + y3 * scale * perspective;
        const alpha = Math.max(.18, Math.min(.93, .56 + z2 * .19));
        ctx.fillStyle = `rgba(29, 34, 31, ${alpha})`;
        ctx.beginPath();
        ctx.arc(px, py, Math.max(.65, scale * .011 * perspective), 0, Math.PI * 2);
        ctx.fill();
      }
      if (!reduced.matches) frame = requestAnimationFrame(draw);
    };
    const start = () => { if (!frame && visible && !document.hidden) frame = requestAnimationFrame(draw); };
    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = rect.width; height = rect.height;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      start();
    };
    const move = (event: PointerEvent) => {
      if (reduced.matches) return;
      const rect = canvas.getBoundingClientRect();
      pointerX = (event.clientX - rect.left) / rect.width * 2 - 1;
      pointerY = (event.clientY - rect.top) / rect.height * 2 - 1;
    };
    const leave = () => { pointerX = 0; pointerY = 0; };
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (!visible && frame) { cancelAnimationFrame(frame); frame = 0; }
      if (visible) start();
    });
    const sizeObserver = new ResizeObserver(resize);
    observer.observe(canvas); sizeObserver.observe(canvas);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerleave", leave);
    document.addEventListener("visibilitychange", start);
    reduced.addEventListener("change", start);
    resize();
    return () => {
      cancelAnimationFrame(frame); observer.disconnect(); sizeObserver.disconnect();
      canvas.removeEventListener("pointermove", move); canvas.removeEventListener("pointerleave", leave);
      document.removeEventListener("visibilitychange", start); reduced.removeEventListener("change", start);
    };
  }, [wide]);

  return <canvas ref={canvasRef} className={styles.dotsCanvas} aria-hidden="true" />;
}
