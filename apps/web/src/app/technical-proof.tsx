"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./technical-proof.module.css";

const highlights = [
  { value: 10000, digits: 0, suffix: "", label: "Records processed", note: "10K streaming run" },
  { value: 655, digits: 0, suffix: " ms", label: "Warm worker time", note: "10K streaming run" },
  { value: 3.69, digits: 2, prefix: "+", suffix: " MB", label: "Peak heap delta", note: "Standalone 10K run" },
  { value: 100, digits: 0, suffix: "%", label: "Data integrity", note: "10K totals matched" },
];

const runs = [
  { rows: 5000, time: 769, heap: 24.5, rss: 82 },
  { rows: 50000, time: 2508, heap: 45.1, rss: 119.3 },
  { rows: 100000, time: 4913, heap: 49.3, rss: 136.3 },
];
const series = {
  time: { label: "Total time", unit: "ms", max: 5000, ticks: [0, 1000, 2000, 3000, 4000, 5000] },
  heap: { label: "Peak heap", unit: "MB", max: 60, ticks: [0, 15, 30, 45, 60] },
  rss: { label: "RSS", unit: "MB", max: 160, ticks: [0, 40, 80, 120, 160] },
};
type SeriesKey = keyof typeof series;
const format = (n: number, digits = 0) => n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });

function Counter({ item, active }: { item: typeof highlights[number]; active: boolean }) {
  const [value, setValue] = useState(item.value);
  useEffect(() => {
    if (!active || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0;
    let start = 0;
    const tick = (time: number) => {
      if (!start) start = time;
      const progress = Math.min(1, (time - start) / 1100);
      setValue(item.value * (1 - Math.pow(1 - progress, 3)));
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [active, item.value]);
  return <div className={styles.stat}>
    <div className={styles.statLabel}>{item.label}</div>
    <strong aria-label={`${item.prefix || ""}${format(item.value, item.digits)}${item.suffix}`}>
      <span aria-hidden="true">{item.prefix || ""}{format(value, item.digits)}{item.suffix}</span>
    </strong>
    <span className={styles.statNote}>{item.note}</span>
  </div>;
}

export function TechnicalProof() {
  const ref = useRef<HTMLElement>(null);
  const [active, setActive] = useState(false);
  const [metric, setMetric] = useState<SeriesKey>("time");
  const [selected, setSelected] = useState(2);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { setActive(true); observer.disconnect(); }
    }, { threshold: .12 });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const config = series[metric];
  const x = (i: number) => 100 + i * 365;
  const y = (n: number) => 222 - n / config.max * 196;
  const points = runs.map((run, i) => [x(i), y(run[metric])]);
  const line = points.map(([px, py], i) => `${i ? "L" : "M"}${px} ${py}`).join(" ");
  const area = `${line} L830 222 L100 222 Z`;

  return <section ref={ref} id="benchmarks" className={styles.proof} aria-labelledby="proof-title">
    <div className={styles.inner}>
      <div className={styles.intro}>
        <h2 id="proof-title">Measured in the pipeline.<br /><span>Built for large reports.</span></h2>
        <p>Recorded ReportFlow benchmarks cover streaming, background rendering and dynamic CSV processing. Results vary with runtime and hardware.</p>
      </div>
      <div className={styles.stats}>
        {highlights.map(item => <Counter key={item.label} item={item} active={active} />)}
      </div>
      <div className={styles.chartHeader}>
        <div><div className={styles.eyebrow}>FIG. 04 / DYNAMIC CSV BENCHMARK</div><h3>Processing at scale</h3></div>
        <div className={styles.tabs} role="group" aria-label="Chart metric">
          {(Object.keys(series) as SeriesKey[]).map(key => <button type="button" key={key} aria-pressed={metric === key} onClick={() => setMetric(key)}>{series[key].label}</button>)}
        </div>
      </div>
      <div className={styles.chart}>
        <div className={styles.chartScroll}>
          <svg viewBox="0 0 930 262" className={active ? styles.chartActive : ""} aria-label={`${config.label} across three recorded dataset sizes`} role="group">
            <defs>
              <pattern id="proof-dots" width="8" height="8" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1" fill="#a3a5a8" /></pattern>
            </defs>
            {config.ticks.map(tick => <g key={tick}>
              <line x1="62" x2="878" y1={y(tick)} y2={y(tick)} className={styles.gridLine} />
              <text x="51" y={y(tick) + 4} textAnchor="end" className={styles.axis}>{format(tick)}</text>
            </g>)}
            <text x="12" y="16" className={styles.axis}>{config.unit}</text>
            <path d={area} fill="url(#proof-dots)" opacity=".65" />
            <path d={line} className={styles.plotLine} pathLength="1" />
            {runs.map((run, i) => <g key={run.rows} role="button" tabIndex={0}
              aria-label={`${format(run.rows)} rows, ${format(run[metric], metric === "time" ? 0 : 1)} ${config.unit}`}
              aria-pressed={selected === i} className={styles.point}
              onMouseEnter={() => setSelected(i)} onFocus={() => setSelected(i)} onClick={() => setSelected(i)}
              onKeyDown={event => {
                if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setSelected(i); }
              }}>
              <rect x={x(i) - 20} y="10" width="40" height="222" fill="transparent" />
              {selected === i && <line x1={x(i)} x2={x(i)} y1="26" y2="222" className={styles.guide} />}
              <rect x={x(i) - 4} y={points[i][1] - 4} width="8" height="8" className={selected === i ? styles.selectedPoint : styles.pointMark} />
              <text x={x(i)} y="248" textAnchor="middle" className={styles.axis}>{format(run.rows)} rows</text>
            </g>)}
          </svg>
        </div>
        <div className={styles.readout} aria-live="polite">
          <span>{format(runs[selected].rows)} rows · {config.label}</span>
          <strong>{format(runs[selected][metric], metric === "time" ? 0 : 1)} {config.unit}</strong>
        </div>
      </div>
      <p className={styles.source}>Dynamic CSV run · 4 formulas, analytics, charts and PDF · Three recorded dataset sizes. Lines connect measured points for visual comparison.</p>
    </div>
  </section>;
}

