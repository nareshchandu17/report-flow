"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, ArrowUpRight, Check, ChevronRight, Copy, Pause, Play } from "lucide-react";
import styles from "./product-sections.module.css";

function Reveal({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element || !("IntersectionObserver" in window)) return;
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    let visible = false;
    let listening = false;

    const update = () => {
      frame = 0;
      const rect = element.getBoundingClientRect();
      const progress = Math.max(0, Math.min(1, (window.innerHeight - rect.top) / (window.innerHeight + rect.height)));
      const shift = (0.5 - progress) * 36;
      element.style.setProperty("--scroll-shift", `${shift.toFixed(2)}px`);
      element.style.setProperty("--scroll-reverse", `${(-shift * .65).toFixed(2)}px`);
      element.style.setProperty("--section-progress", String(progress));
    };
    const schedule = () => { if (!frame) frame = window.requestAnimationFrame(update); };
    const stop = () => {
      if (listening) {
        window.removeEventListener("scroll", schedule);
        window.removeEventListener("resize", schedule);
        listening = false;
      }
      if (frame) window.cancelAnimationFrame(frame);
      frame = 0;
    };
    const sync = () => {
      stop();
      if (visible && !preference.matches) {
        window.addEventListener("scroll", schedule, { passive: true });
        window.addEventListener("resize", schedule);
        listening = true;
        schedule();
      } else {
        element.style.removeProperty("--scroll-shift");
        element.style.removeProperty("--scroll-reverse");
        element.style.removeProperty("--section-progress");
      }
    };
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (visible) setEntered(true);
      sync();
    }, { rootMargin: "0px 0px -5% 0px", threshold: .05 });
    observer.observe(element);
    preference.addEventListener("change", sync);
    return () => {
      observer.disconnect();
      preference.removeEventListener("change", sync);
      stop();
    };
  }, []);
  return <div ref={ref} className={`${className} ${entered ? styles.entered : ""}`}>{children}</div>;
}

const features = [
  { title: "CSV ingestion", label: "01", text: "Import tabular data with automatic schema detection and editable column types." },
  { title: "Streaming analytics", label: "02", text: "Calculate summaries and chart data in bounded batches as records are read." },
  { title: "Formula metrics", label: "03", text: "Define calculated fields for the measures your report needs." },
  { title: "Branded PDFs", label: "04", text: "Compose vector charts, tables and notes with custom colors and fonts." },
];

function FeatureDrawing({ index }: { index: number }) {
  return <svg viewBox="0 0 220 126" className={styles.featureDrawing} aria-hidden="true">
    <g className={styles.drawingGuide}>
      <path d="M16 18H204 M16 108H204 M30 8V118 M190 8V118" />
      <path d="M20 18h20 M30 8v20 M180 108h20 M190 98v20" />
    </g>
    {index === 0 && <g>
      {[0, 1, 2].map(i => <g key={i} transform={`translate(${i * 9} ${-i * 9})`}>
        <path d="M43 47L121 47 157 70 79 70Z" />
        <path d="M43 47v25l36 23h78V70 M79 70v25" />
        <path d="M62 47l36 23 M82 47l36 23 M102 47l36 23 M61 59h78" />
      </g>)}
    </g>}
    {index === 1 && <g>
      <path d="M35 95H184 M35 95V30" />
      {[26, 45, 37, 63, 54, 75].map((h, i) => <g key={h}><path d={`M${47+i*22} 94v-${h}h13v${h}z`} /><path d={`M${47+i*22} ${94-h}l5 -5h13l-5 5 M${60+i*22} ${94-h}l5 -5v${h}l-5 5`} /></g>)}
      <path d="M39 68l28 -18 27 5 28 -24 26 5 34 -18" strokeDasharray="3 3" />
    </g>}
    {index === 2 && <g>
      <rect x="79" y="39" width="62" height="48" rx="3" />
      <path d="M99 72l8 -23h5l8 23 M102 64h15" />
      <rect x="27" y="48" width="32" height="27" rx="2" /><rect x="161" y="48" width="32" height="27" rx="2" />
      <path d="M59 61h20 M141 61h20 M35 58h16 M35 65h11 M169 58h16 M169 65h11 M110 25v14 M110 87v15" />
      <circle cx="110" cy="22" r="3" /><circle cx="110" cy="105" r="3" />
    </g>}
    {index === 3 && <g>
      <path d="M67 20h64l22 22v65H67z M131 20v23h22 M78 52h59 M78 59h40" />
      <path d="M79 94h61 M79 94V69 M82 88l13 -10 12 5 14 -14 15 7" />
      <path d="M58 29h-8v84h93v-5 M59 38h-3v69" />
    </g>}
  </svg>;
}

function CoreFeatures() {
  const [active, setActive] = useState(1);
  return <section id="features" className={styles.section}>
    <Reveal className={styles.inner}>
      <div className={styles.headingRow}>
        <h2>From raw rows to<br /><em>finished reports.</em></h2>
        <p>Four capabilities bring data ingestion, analysis and document creation into one workspace.</p>
      </div>
      <div className={styles.featureGrid}>
        {features.map((feature, index) => <button type="button" key={feature.title}
          aria-pressed={active === index} onClick={() => setActive(index)} className={styles.featureCard}>
          <span className={styles.cardNumber}>{feature.label} / 04</span>
          <FeatureDrawing index={index} />
          <span className={styles.featureTitle}>{feature.title}<ArrowUpRight size={15} /></span>
        </button>)}
      </div>
      <div className={styles.featureDetail} aria-live="polite">
        <span>{features[active].label} / {features[active].title}</span><p>{features[active].text}</p>
      </div>
    </Reveal>
  </section>;
}

const stages = [
  { title: "CSV input", sub: "Ingest and infer", detail: "Read the uploaded CSV and infer the dataset schema.", output: "Dataset ready", tech: "CSV ingestion" },
  { title: "Queue", sub: "Schedule a job", detail: "Place the report job in the background queue for processing.", output: "Job queued", tech: "BullMQ / Redis" },
  { title: "Worker", sub: "Stream and compute", detail: "Process records in bounded cursor batches and build the report data.", output: "500 rows / batch", tech: "Cursor streaming" },
  { title: "PDF", sub: "Render the document", detail: "Render the branded vector document in a worker thread.", output: "PDF ready", tech: "PDFKit / worker threads" },
];

function Architecture() {
  const [active, setActive] = useState(0);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => {
      setActive(current => {
        if (current >= stages.length - 1) return current;
        return current + 1;
      });
    }, 1300);
    return () => window.clearInterval(timer);
  }, [playing]);
  useEffect(() => {
    if (active === stages.length - 1 && playing) setPlaying(false);
  }, [active, playing]);
  const stage = stages[active];
  return <section id="architecture" className={`${styles.section} ${styles.archSection}`}>
    <Reveal className={styles.inner}>
      <div className={styles.headingRow}>
        <h2>Follow the report<br /><em>through the system.</em></h2>
        <p>Explore the background pipeline, from the first CSV row to the finished PDF.</p>
      </div>
      <div className={styles.bento}>
        <div className={styles.flowCard}>
          <div className={styles.cardEyebrow}>REPORT PIPELINE <span>01 — 04</span></div>
          <h3>One report, four stages.</h3>
          <div className={styles.flowScene} aria-label={`Current stage: ${stage.title}`}>
            <div className={styles.flowRail} />
            {stages.map((item, index) => <button key={item.title} type="button" className={styles.flowNode}
              aria-pressed={active === index} onClick={() => { setPlaying(false); setActive(index); }}>
              <span className={styles.nodeGlyph} aria-hidden="true">
                {index === 0 ? <svg viewBox="0 0 36 36"><path d="M8 5h14l6 6v20H8z M22 5v7h6 M12 17h12 M12 22h12 M12 27h8" /></svg> :
                index === 1 ? <svg viewBox="0 0 36 36"><path d="M6 10h24v5H6z M6 19h24v5H6z M6 28h24v3H6z" /></svg> :
                index === 2 ? <svg viewBox="0 0 36 36"><path d="M11 8l-7 10 7 10 M25 8l7 10-7 10 M21 5l-6 26" /></svg> :
                <svg viewBox="0 0 36 36"><path d="M8 5h14l6 6v20H8z M22 5v7h6 M12 23h12 M12 27h9" /></svg>}
              </span>
              <span>{item.title}</span>
            </button>)}
          </div>
          <div className={styles.flowReadout} aria-live="polite"><div><strong>{stage.output}</strong><p>{stage.detail}</p></div><span>{stage.tech}</span></div>
          <button type="button" className={styles.playButton} onClick={() => {
            if (!playing && active === stages.length - 1) setActive(0);
            setPlaying(value => !value);
          }}>{playing ? <Pause size={14} /> : <Play size={14} />} {playing ? "Pause flow" : "Play flow"}</button>
        </div>
        <div className={styles.streamCard}>
          <div className={styles.cardEyebrow}>DATA WINDOW</div>
          <h3>Bounded batches.</h3>
          <p>Cursor reads keep processing windows manageable.</p>
          <div className={styles.batchArt} aria-hidden="true">
            {[0, 1, 2, 3, 4].map(i => <span key={i} style={{ animationDelay: `${i * 140}ms` }} />)}
          </div>
          <span className={styles.cardFoot}>500 ROWS / BATCH</span>
        </div>
        <div className={styles.queueCard}>
          <div><div className={styles.cardEyebrow}>BACKGROUND JOBS</div><h3>Render off the request path.</h3></div>
          <div className={styles.jobStates}><span>Queued</span><ChevronRight size={14} /><span>Processing</span><ChevronRight size={14} /><span>Ready <Check size={13} /></span></div>
        </div>
      </div>
    </Reveal>
  </section>;
}

const themes = [
  { name: "Slate", color: "#26394d", accent: "#708ca6" },
  { name: "Cobalt", color: "#2847a6", accent: "#7798ef" },
  { name: "Ivory", color: "#685947", accent: "#b5a28b" },
];
const widgets = ["KPI summary", "Revenue trend", "Category breakdown", "Executive notes"];

function Workspace() {
  const [theme, setTheme] = useState(0);
  const [enabled, setEnabled] = useState([true, true, true, true]);
  const selected = themes[theme];
  return <section id="workspace" className={styles.section}>
    <Reveal className={styles.inner}>
      <div className={styles.headingRow}>
        <h2>Compose the report<br /><em>your way.</em></h2>
        <p>Explore a sample layout, switch its theme and choose the sections that appear in the document.</p>
      </div>
      <div className={styles.workspaceScene}>
        <div className={styles.previewToolbar}><span>REPORT BUILDER / PREVIEW</span><Link href="/builder">Open builder <ArrowUpRight size={14} /></Link></div>
        <div className={styles.previewBody}>
          <div className={styles.inspector}>
            <h3>Report sections</h3>
            {widgets.map((widget, i) => <label key={widget}><input type="checkbox" checked={enabled[i]} onChange={() => setEnabled(prev => prev.map((v, n) => n === i ? !v : v))} />{widget}</label>)}
            <h3>Document theme</h3>
            <div className={styles.themeOptions}>{themes.map((t, i) => <button type="button" key={t.name} aria-pressed={theme === i}
              onClick={() => setTheme(i)}><i style={{ background: t.color }} />{t.name}</button>)}</div>
          </div>
          <div className={styles.paperArea}>
            <div className={styles.paperStack}>
              <div className={styles.paper} style={{ color: selected.color }}>
                <div className={styles.paperHeader}><span>REPORTFLOW</span><span>01</span></div>
                <h4>Revenue report</h4><p>Performance summary</p>
                {enabled[0] && <div className={styles.paperKpi}><span>NET REVENUE</span><strong>$2.62M</strong></div>}
                {enabled[1] && <div className={styles.paperChart}><span>REVENUE TREND</span>
                  <svg viewBox="0 0 260 75" preserveAspectRatio="none" aria-hidden="true">
                    <path d="M0 15H260 M0 40H260 M0 65H260" stroke="#d8dce2" strokeDasharray="3 4" fill="none" />
                    <path d="M0 65L24 55 48 58 74 41 98 47 125 30 151 34 180 18 205 24 235 9 260 4V75H0Z" fill={selected.accent} opacity=".18" />
                    <path d="M0 65L24 55 48 58 74 41 98 47 125 30 151 34 180 18 205 24 235 9 260 4" fill="none" stroke={selected.accent} strokeWidth="2.5" />
                  </svg></div>}
                {enabled[2] && <div className={styles.paperBars}><span>CATEGORY BREAKDOWN</span><i style={{ width: "82%", background: selected.accent }} /><i style={{ width: "62%", background: selected.accent }} /></div>}
                {enabled[3] && <div className={styles.paperNote}>Executive notes · Sample report summary.</div>}
                <div className={styles.paperFooter}>SAMPLE DOCUMENT <span>PAGE 01</span></div>
              </div>
            </div>
          </div>
        </div>
      </div>
      <p className={styles.caption}>Interactive sample preview · Changes here stay on this page.</p>
    </Reveal>
  </section>;
}

const examples = [
  { title: "Create a report", description: "Submit a report from the web application using the selected dataset and layout.", file: "create-report.ts", code: `import { api } from "@/lib/api";

const report = await api.createReport({
  reportType: "SALES_SUMMARY",
  datasetId: selectedDatasetId,
  layoutConfig: layout,
});

console.log(report);` },
  { title: "Run a benchmark", description: "Run the recorded 10K streaming benchmark from the project root.", file: "terminal", code: `# From the project root
npm run benchmark:10k

# Compare with the legacy baseline
npm run test:benchmark` },
  { title: "Start the workspace", description: "Launch the web app and supporting services with the development scripts.", file: "terminal", code: `# Start the development workspace
npm run dev

# Or run the web app separately
npm run dev:web` },
];

function CodeTokens({ line }: { line: string }) {
  const tokens = line.split(/(\/\/.*|#.*|"[^"]*"|'[^']*'|\b(?:import|from|const|await|console|undefined)\b)/g);
  return <span>{tokens.map((token, i) => {
    const tone = /^(\/\/|#)/.test(token) ? styles.tokenComment
      : /^["']/.test(token) ? styles.tokenString
      : /^(import|from|const|await|console|undefined)$/.test(token) ? styles.tokenKeyword : "";
    return <span key={i} className={tone}>{token}</span>;
  })}</span>;
}

function DeveloperSection() {
  const [active, setActive] = useState(0);
  const [copyState, setCopyState] = useState("");
  const chapters = useRef<(HTMLButtonElement | null)[]>([]);
  useEffect(() => {
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) if (entry.isIntersecting) {
        const index = Number((entry.target as HTMLElement).dataset.index);
        setActive(index);
      }
    }, { rootMargin: "-30% 0px -45% 0px", threshold: 0 });
    chapters.current.forEach(node => { if (node) observer.observe(node); });
    return () => observer.disconnect();
  }, []);
  const copy = async () => {
    try { await navigator.clipboard.writeText(examples[active].code); setCopyState("Copied"); }
    catch { setCopyState("Copy unavailable"); }
  };
  return <section id="developers" className={`${styles.section} ${styles.devSection}`}>
    <Reveal className={styles.inner}>
      <div className={styles.headingRow}>
        <h2>Built to run<br /><em>from the code.</em></h2>
        <p>Inspect the application’s report workflow and the commands used to run it locally.</p>
      </div>
      <div className={styles.devGrid}>
        <div className={styles.chapters}>
          {examples.map((example, i) => <button type="button" key={example.title} data-index={i}
            ref={node => { chapters.current[i] = node; }} aria-pressed={active === i}
            onClick={() => { setActive(i); setCopyState(""); }}>
            <span>0{i + 1} /</span><strong>{example.title}</strong><p>{example.description}</p>
          </button>)}
        </div>
        <div className={styles.codePanel}>
          <div className={styles.codeBar}><span><i /><i /><i /></span><span>{examples[active].file}</span>
            <button type="button" onClick={copy} aria-label="Copy code"><Copy size={15} /> {copyState || "Copy"}</button>
          </div>
          <pre key={active}><code>{examples[active].code.split("\n").map((line, i) => <span className={styles.codeLine} key={i}>
            <span aria-hidden="true">{String(i + 1).padStart(2, "0")}</span><CodeTokens line={line || " "} />
          </span>)}</code></pre>
          <div className={styles.codeFooter}><span>REPORTFLOW / EXAMPLES</span><span>READ ONLY</span></div>
        </div>
      </div>
      <Link href="https://github.com/nareshchandu17/report-flow" className={styles.sourceLink}>Explore source code <ArrowRight size={16} /></Link>
    </Reveal>
  </section>;
}

export function ProductSections() {
  return <><CoreFeatures /><Architecture /><Workspace /><DeveloperSection /></>;
}


