import { parentPort, workerData } from 'worker_threads';
import fs from 'fs';
import fsp from 'fs/promises';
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
  await fsp.mkdir(path.dirname(resolvedTarget), { recursive: true });
  const tempPath = `${resolvedTarget}.${process.pid}.${Date.now()}.tmp`;

  try {
    await fsp.writeFile(tempPath, buffer);
    await fsp.rename(tempPath, resolvedTarget);
    const stats = await fsp.stat(resolvedTarget);
    return { storagePath: resolvedTarget, sizeBytes: stats.size };
  } catch (err) {
    await fsp.unlink(tempPath).catch(() => {});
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
      await fsp.mkdir(path.dirname(tempPath), { recursive: true });
      await fsp.writeFile(tempPath, '%PDF-partial');
      throw new Error(req.payload?.message || 'Simulated render failure');
    }

    let result: { storagePath: string; sizeBytes: number };
    if (req.mode === 'branded' || req.mode === 'branded_dynamic') {
      // Stream PDFKit directly to disk inside worker thread (zero full-PDF RAM buffering)
      await fsp.mkdir(path.dirname(resolvedTarget), { recursive: true });
      const outStream = fs.createWriteStream(tempPath);
      try {
        if (req.mode === 'branded') {
          await generateBrandedPDF({ ...req.payload, outputStream: outStream });
        } else {
          await generateBrandedDynamicPDF({ ...req.payload, outputStream: outStream });
        }
        await fsp.rename(tempPath, resolvedTarget);
        const stats = await fsp.stat(resolvedTarget);
        result = { storagePath: resolvedTarget, sizeBytes: stats.size };
      } catch (streamErr) {
        outStream.destroy();
        await fsp.unlink(tempPath).catch(() => {});
        throw streamErr;
      }
    } else if (req.mode === 'dynamic') {
      const pdfBuffer = await generateDynamicPDF(req.payload);
      result = await writeAtomicPdf(resolvedTarget, pdfBuffer);
    } else {
      const pdfBuffer = await generatePDF(req.payload);
      result = await writeAtomicPdf(resolvedTarget, pdfBuffer);
    }

    parentPort.postMessage({ ok: true, ...result } satisfies RenderJobResponse);
  } catch (err: any) {
    await fsp.unlink(tempPath).catch(() => {});
    parentPort.postMessage({
      ok: false,
      error: err?.message || 'PDF worker thread render error',
    } satisfies RenderJobResponse);
  }
}

void run();
