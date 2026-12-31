import { Worker } from 'worker_threads';
import path from 'path';
import fs from 'fs';
import { RenderJobRequest, RenderJobResponse } from './pdf-render.worker';

export interface RenderResult {
  storagePath: string;
  sizeBytes: number;
}

const DEFAULT_TIMEOUT_MS = Number(process.env.PDF_RENDER_TIMEOUT_MS) || 60_000;

function resolveWorkerScript(): { scriptPath: string; execArgv?: string[] } {
  const jsCandidate = path.resolve(__dirname, 'pdf-render.worker.js');
  if (fs.existsSync(jsCandidate)) {
    return { scriptPath: jsCandidate };
  }
  const distCandidate = path.resolve(__dirname, '../../dist/threads/pdf-render.worker.js');
  if (fs.existsSync(distCandidate)) {
    return { scriptPath: distCandidate };
  }
  // Fallback for running under ts-node / ts-jest before dist exists
  const tsCandidate = path.resolve(__dirname, 'pdf-render.worker.ts');
  return { scriptPath: tsCandidate, execArgv: ['-r', 'ts-node/register'] };
}

/**
 * Offloads CPU-bound PDFKit rendering to a dedicated Node.js worker_thread
 * so the BullMQ event loop stays free to renew job locks and emit progress.
 */
export function renderPdfInThread(
  request: RenderJobRequest,
  timeoutMs: number = DEFAULT_TIMEOUT_MS
): Promise<RenderResult> {
  const { scriptPath, execArgv } = resolveWorkerScript();

  return new Promise<RenderResult>((resolve, reject) => {
    let settled = false;
    const worker = new Worker(scriptPath, {
      workerData: request,
      ...(execArgv ? { execArgv } : {}),
    });

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      worker.terminate().catch(() => {});
      reject(new Error(`PDF rendering timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    worker.once('message', (msg: RenderJobResponse) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (msg.ok) {
        resolve({ storagePath: msg.storagePath, sizeBytes: msg.sizeBytes });
      } else {
        reject(new Error(msg.error || 'PDF rendering failed in worker thread'));
      }
    });

    worker.once('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });

    worker.once('exit', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(
        new Error(
          code !== 0
            ? `PDF render worker exited unexpectedly with code ${code}`
            : 'PDF render worker exited without sending a result'
        )
      );
    });
  });
}
