import { ArtifactStorage } from './ArtifactStorage';
import fs from 'fs/promises';
import path from 'path';

function sanitizeSegment(input: string, fallback: string): string {
  const cleaned = path.basename(input || fallback).replace(/[^a-zA-Z0-9._-]/g, '_');
  return cleaned && cleaned !== '.' && cleaned !== '..' ? cleaned : fallback;
}

export class LocalArtifactStorage implements ArtifactStorage {
  private baseDir: string;

  constructor(baseDir: string = path.join(process.cwd(), 'storage', 'reports')) {
    this.baseDir = path.resolve(baseDir);
  }

  async store(jobId: string, fileName: string, buffer: Buffer): Promise<{ path: string; size: number }> {
    await fs.mkdir(this.baseDir, { recursive: true });

    const safeJobId = sanitizeSegment(jobId, 'job');
    const safeFileName = sanitizeSegment(fileName, 'report.pdf');
    const targetPath = path.resolve(this.baseDir, `${safeJobId}_${safeFileName}`);

    // Prevent path traversal outside baseDir
    if (!targetPath.startsWith(this.baseDir + path.sep)) {
      throw new Error('Invalid artifact storage path');
    }

    // Atomic write via temp file + rename so partial PDFs never remain on crash
    const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
    try {
      await fs.writeFile(tmpPath, buffer);
      await fs.rename(tmpPath, targetPath);
    } catch (err) {
      await fs.unlink(tmpPath).catch(() => {});
      throw err;
    }

    const stats = await fs.stat(targetPath);
    return {
      path: targetPath,
      size: stats.size,
    };
  }
}
