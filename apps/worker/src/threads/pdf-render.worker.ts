import { parentPort, workerData } from 'worker_threads';
import fs from 'fs/promises';
import path from 'path';
import { generatePDF, generateDynamicPDF, ReportData } from '../pdf/generator';
import { generateBrandedPDF, generateBrandedDynamicPDF, BrandedPdfInput, BrandedDynamicPdfInput } from '../pdf/branded-generator';
import { DynamicReportData } from 'shared';

export type RenderJobRequest =
  | { mode: 'branded'; targetPath: string; payload: BrandedPdfInput }
  | { mode: 'branded_dynamic'; targetPath: string; payload: BrandedDynamicPdfInput }
  | { mode: 'dynamic'; targetPath: string; payload: DynamicReportData }
  | { mode: 'legacy'; targetPath: string; payload: ReportData }
  | { mode: 'throw_test'; targetPath: string; payload: { message?: string } };

export type RenderJobResponse =
  | { ok: true; storagePath: string; sizeBytes: number }
  | { ok: false; error: string };

async function writeAtomicPdf(targetPath: string, buffer: Buffer): Promise<{ storagePath: string; sizeBytes: number }> {
  const resolvedTarget = path.resolve(targetPath);
  await fs.mkdir(path.dirname(resolvedTarget), { recursive: true });
  const tempPath = `${resolvedTarget}.${process.pid}.${Date.now()}.tmp`;

  try {
    await fs.writeFile(tempPath, buffer);
    await fs.rename(tempPath, resolvedTarget);
    const stats = await fs.stat(resolvedTarget);
    return { storagePath: resolvedTarget, sizeBytes: stats.size };
  } catch (err) {
    await fs.unlink(tempPath).catch(() => {});
    throw err;
  }
}

async function run() {
  if (!parentPort) {
    throw new Error('pdf-render.worker must be run inside a worker_thread');
  }

  const req = workerData as RenderJobRequest;
  const resolvedTarget = path.resolve(req.targetPath);
  const tempPath = `${resolvedTarget}.${process.pid}.${Date.now()}.tmp`;

  try {
    if (req.mode === 'throw_test') {
      await fs.mkdir(path.dirname(tempPath), { recursive: true });
      await fs.writeFile(tempPath, '%PDF-partial');
      throw new Error(req.payload?.message || 'Simulated render failure');
    }

    let pdfBuffer: Buffer;
    if (req.mode === 'branded') {
      pdfBuffer = await generateBrandedPDF(req.payload);
    } else if (req.mode === 'branded_dynamic') {
      pdfBuffer = await generateBrandedDynamicPDF(req.payload);
    } else if (req.mode === 'dynamic') {
      pdfBuffer = await generateDynamicPDF(req.payload);
    } else {
      pdfBuffer = await generatePDF(req.payload);
    }

    const result = await writeAtomicPdf(resolvedTarget, pdfBuffer);
    parentPort.postMessage({ ok: true, ...result } satisfies RenderJobResponse);
  } catch (err: any) {
    await fs.unlink(tempPath).catch(() => {});
    parentPort.postMessage({
      ok: false,
      error: err?.message || 'PDF worker thread render error',
    } satisfies RenderJobResponse);
  }
}

void run();
