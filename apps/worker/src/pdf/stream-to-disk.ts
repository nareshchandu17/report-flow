import fs from 'fs';
import fsp from 'fs/promises';
import path from 'path';

export interface DiskStreamResult {
  storagePath: string;
  sizeBytes: number;
}

/**
 * Pipes a PDFKit PDFDocument directly into a temporary WriteStream on disk
 * (zero full-PDF RAM buffering). On finish, atomically renames tempPath -> targetPath.
 * On any error, cleans up tempPath and rejects cleanly.
 */
export async function streamPdfDocToDisk(
  doc: PDFKit.PDFDocument,
  targetPath: string,
  buildContent: () => void
): Promise<DiskStreamResult> {
  const resolvedTarget = path.resolve(targetPath);
  const dir = path.dirname(resolvedTarget);
  await fsp.mkdir(dir, { recursive: true });

  const tempPath = `${resolvedTarget}.${process.pid}.${Date.now()}.tmp`;

  return new Promise<DiskStreamResult>((resolve, reject) => {
    let settled = false;
    const outStream = fs.createWriteStream(tempPath);

    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      outStream.destroy();
      fsp.unlink(tempPath).catch(() => {});
      reject(err instanceof Error ? err : new Error(String(err)));
    };

    doc.on('error', fail);
    outStream.on('error', fail);

    outStream.on('finish', async () => {
      if (settled) return;
      settled = true;
      try {
        await fsp.rename(tempPath, resolvedTarget);
        const stats = await fsp.stat(resolvedTarget);
        resolve({ storagePath: resolvedTarget, sizeBytes: stats.size });
      } catch (err) {
        await fsp.unlink(tempPath).catch(() => {});
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });

    try {
      doc.pipe(outStream);
      buildContent();
      doc.end();
    } catch (err) {
      fail(err);
    }
  });
}
