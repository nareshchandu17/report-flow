"use client";

import { useState } from "react";
import { ArrowRight } from "lucide-react";
import styles from "./showcase.module.css";

const stages = [
  { title: "API ingress", tech: "Express", text: "Accept the report request and return a job reference while rendering continues in the background.", output: "202 Accepted", detail: "Request received" },
  { title: "Job queue", tech: "BullMQ / Redis", text: "Place the job in the queue so the worker can process it independently of the incoming request.", output: "Job queued", detail: "Worker assigned" },
  { title: "Data streaming", tech: "Cursor batches", text: "Read records in bounded batches to keep the processing window manageable as datasets grow.", output: "500 rows / batch", detail: "Cursor advancing" },
  { title: "PDF rendering", tech: "PDFKit / worker threads", text: "Render the selected report sections into a branded vector PDF and write the completed document to disk.", output: "PDF ready", detail: "Document written" },
];

function StageDiagram({ stage }: { stage: number }) {
  return <svg className={styles.stageDiagram} viewBox="0 0 500 158" role="img" aria-label={[
    "Request enters the API and returns an accepted response",
    "Jobs move through a queue to a worker",
    "A cursor reads successive batches of records",
    "Report sections are assembled into a PDF document",
  ][stage]}>
    <defs>
      <pattern id="pipeline-grid" width="12" height="12" patternUnits="userSpaceOnUse">
        <circle cx="1" cy="1" r=".8" fill="#adb5a3" />
      </pattern>
    </defs>
    <rect width="500" height="158" fill="url(#pipeline-grid)" />
    {stage === 0 && <g>
      <rect x="24" y="48" width="112" height="54" rx="3" className={styles.diagramBox} />
      <text x="80" y="69">CLIENT</text><text x="80" y="88" className={styles.diagramMuted}>POST</text>
      <path d="M136 66H222 M214 60L222 66 214 72 M278 91H364 M356 85L364 91 356 97" className={styles.diagramPath} />
      <rect x="222" y="35" width="56" height="78" rx="3" className={styles.diagramDark} />
      <text x="250" y="79" className={styles.diagramWhite}>API</text>
      <rect x="364" y="62" width="112" height="54" rx="3" className={styles.diagramBox} />
      <text x="420" y="83">RESPONSE</text><text x="420" y="102" className={styles.diagramMuted}>202</text>
    </g>}
    {stage === 1 && <g>
      <text x="187" y="23" className={styles.diagramMuted}>JOB QUEUE</text>
      {[0, 1, 2].map(i => <g key={i}><rect x={45 + i * 92} y="43" width="78" height="62" rx="3" className={i === 0 ? styles.diagramDark : styles.diagramBox} /><text x={84 + i * 92} y="79" className={i === 0 ? styles.diagramWhite : ""}>JOB 0{i + 1}</text></g>)}
      <path d="M321 74H365 M357 68L365 74 357 80" className={styles.diagramPath} />
      <rect x="365" y="43" width="104" height="62" rx="3" className={styles.diagramBox} /><text x="417" y="79">WORKER</text>
      <text x="84" y="127" className={styles.diagramMuted}>CLAIM</text>
    </g>}
    {stage === 2 && <g>
      <text x="85" y="22" className={styles.diagramMuted}>RECORDS</text>
      {[0, 1, 2, 3, 4, 5].map(i => <rect key={i} x="40" y={32 + i * 16} width="90" height="11" rx="1" className={i === 2 ? styles.diagramDark : styles.diagramBox} />)}
      <path d="M131 69H201 M193 63L201 69 193 75" className={styles.diagramPath} />
      {[0, 1, 2].map(i => <g key={i}><rect x={207+i*88} y="42" width="77" height="54" rx="3" className={i===0 ? styles.diagramDark : styles.diagramBox} /><text x={245.5+i*88} y="74" className={i===0 ? styles.diagramWhite : ""}>BATCH {i+1}</text></g>)}
      <text x="333" y="121" className={styles.diagramMuted}>500 ROWS / WINDOW</text>
    </g>}
    {stage === 3 && <g>
      {[0, 1, 2].map(i => <g key={i}><rect x="30" y={29+i*34} width="116" height="26" rx="2" className={styles.diagramBox} /><text x="88" y={47+i*34}>SECTION 0{i+1}</text></g>)}
      <path d="M146 42H180V110H146 M146 76H180 M180 76H261 M253 70L261 76 253 82" className={styles.diagramPath} />
      <path d="M284 16H356L378 38V138H284Z" className={styles.diagramDark} />
      <path d="M356 16V38H378" fill="none" stroke="#cdd5c5" />
      <text x="331" y="82" className={styles.diagramWhite}>PDF</text><text x="430" y="81" className={styles.diagramMuted}>OUTPUT</text>
    </g>}
  </svg>;
}

export function ReportPipeline() {
  const [active, setActive] = useState(0);
  const stage = stages[active];
  return <div className={styles.pipelineInteractive}>
    <div className={styles.stageList} aria-label="Select a pipeline stage">
      {stages.map((item, index) => <button key={item.title} type="button" aria-pressed={index === active} className={index === active ? styles.stageActive : ""} onClick={() => setActive(index)}>
        <span className={styles.stageIndex}>0{index + 1}</span><span>{item.title}</span><ArrowRight size={16} />
      </button>)}
    </div>
    <div className={styles.stageVisual} aria-live="polite">
      <div className={styles.visualTop}><span>PIPELINE / STAGE 0{active + 1}</span><span>FIG. 02</span></div>
      <StageDiagram stage={active} />
      <div className={styles.visualInfo}><div><span>{stage.tech}</span><h3>{stage.output}</h3></div><span className={styles.visualStatus}><i /> {stage.detail}</span></div>
      <p>{stage.text}</p>
    </div>
  </div>;
}
