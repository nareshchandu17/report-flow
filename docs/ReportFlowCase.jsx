import React from "react";
import "./ReportFlowCase.css";

const stages = [
  ["01", "Express API", "Accept report requests and return a job receipt."],
  ["02", "BullMQ + Redis", "Queue report work for background processing."],
  ["03", "Cursor stream", "Aggregate records in batches of 500."],
  ["04", "PDFKit workers", "Render vector PDFs in worker threads."],
];

export default function ReportFlowCase({ onBack }) {
  return <main className="rf-case">
    <header><button onClick={onBack}>← All projects</button><span>ENGINEERING CASE STUDY</span></header>
    <section className="rf-case-hero">
      <div><small>REPORTING INFRASTRUCTURE</small><h1>ReportFlow<span>.</span></h1>
        <p>A background reporting engine that transforms large CSV datasets into branded PDF documents.</p>
        <a href="https://github.com/nareshchandu17/report-flow">View source ↗</a>
      </div>
      <img src={import.meta.env.BASE_URL + "assets/proyek/reportflow.svg"} alt="Illustrated ReportFlow document pipeline" />
    </section>
    <section className="rf-case-stats">
      {[["10,000","Benchmark rows"],["500","Rows per batch"],["655 ms","Warm worker processing"],["+3.69 MB","Standalone peak heap delta"]].map(([value,label]) => <div key={label}><strong>{value}</strong><span>{label}</span></div>)}
    </section>
    <section className="rf-case-architecture"><small>01 / ARCHITECTURE</small><h2>From request to document.</h2>
      <div>{stages.map(([n,title,desc]) => <article key={n}><small>{n}</small><h3>{title}</h3><p>{desc}</p></article>)}</div>
    </section>
    <section className="rf-case-notes"><small>02 / ENGINEERING NOTES</small><h2>Built for bounded memory.</h2>
      <p>Streaming aggregation keeps the working set bounded while PDF rendering runs outside the API request path. The workspace includes schema inference, calculated metrics and a configurable report builder.</p>
      <p>Measurements are from the repository’s recorded benchmarks and vary by environment.</p>
      <button onClick={onBack}>Back to projects →</button>
    </section>
  </main>;
}
