import { Router, Request, Response } from 'express';
import { prisma } from 'database';
import { authMiddleware } from '../middleware/auth';
import { env } from '../config/env';
import multer from 'multer';
import path from 'path';
import fs from 'fs/promises';
import { createReadStream } from 'fs';
import { randomUUID } from 'crypto';

const router = Router();
router.use(authMiddleware);

const MAX_LOGO_SIZE_BYTES = 2 * 1024 * 1024; // 2 MB
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);

function detectImageTypeByMagicBytes(buf: Buffer): { mimeType: 'image/png' | 'image/jpeg'; ext: '.png' | '.jpg' } | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(PNG_MAGIC)) {
    return { mimeType: 'image/png', ext: '.png' };
  }
  if (buf.length >= 3 && buf.subarray(0, 3).equals(JPEG_MAGIC)) {
    return { mimeType: 'image/jpeg', ext: '.jpg' };
  }
  return null;
}

const uploadLogo = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_LOGO_SIZE_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['image/png', 'image/jpeg', 'image/jpg'];
    if (allowed.includes((file.mimetype || '').toLowerCase())) {
      cb(null, true);
    } else {
      cb(new Error('Only PNG and JPEG images are allowed'));
    }
  },
});

function sanitizeLogoResponse(asset: any) {
  return {
    id: asset.id,
    filename: asset.filename,
    mimeType: asset.mimeType,
    sizeBytes: asset.sizeBytes,
    createdAt: asset.createdAt,
  };
}

// GET /api/branding/logos (list current user's logos)
router.get('/logos', async (req: Request, res: Response) => {
  try {
    const assets = await prisma.brandAsset.findMany({
      where: { userId: req.currentUser.id },
      orderBy: { createdAt: 'desc' },
    });
    res.json(assets.map(sanitizeLogoResponse));
  } catch (error) {
    req.log?.error(error);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to list logos' } });
  }
});

// POST /api/branding/logo
router.post('/logo', (req: Request, res: Response, next) => {
  uploadLogo.single('file')(req, res, (err: any) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({
          error: { code: 'FILE_TOO_LARGE', message: 'Logo image must be 2 MB or smaller' },
        });
      }
      return res.status(400).json({
        error: { code: 'INVALID_FILE', message: err.message || 'Invalid image upload' },
      });
    }
    next();
  });
}, async (req: Request, res: Response) => {
  const file = req.file;
  if (!file || !file.buffer) {
    return res.status(400).json({
      error: { code: 'INVALID_INPUT', message: 'A PNG or JPEG logo file is required (field name: "file")' },
    });
  }

  // Verify magic bytes (never trust client MIME header alone)
  const detected = detectImageTypeByMagicBytes(file.buffer);
  if (!detected) {
    return res.status(400).json({
      error: {
        code: 'INVALID_IMAGE_SIGNATURE',
        message: 'File content does not match a valid PNG or JPEG image',
      },
    });
  }

  try {
    const logosDir = path.resolve(env.LOGOS_STORAGE_DIR);
    await fs.mkdir(logosDir, { recursive: true });

    const storedName = `${randomUUID()}${detected.ext}`;
    const targetPath = path.resolve(logosDir, storedName);
    if (!targetPath.startsWith(logosDir + path.sep)) {
      return res.status(400).json({ error: { code: 'INVALID_PATH', message: 'Invalid storage path' } });
    }

    await fs.writeFile(targetPath, file.buffer);

    const safeOriginalName = path.basename(file.originalname || storedName).replace(/[^\w.\- ]/g, '_');
    const asset = await prisma.brandAsset.create({
      data: {
        userId: req.currentUser.id,
        filename: safeOriginalName,
        mimeType: detected.mimeType,
        storagePath: targetPath,
        sizeBytes: file.size,
      },
    });

    res.status(201).json(sanitizeLogoResponse(asset));
  } catch (error) {
    req.log?.error(error);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to store logo' } });
  }
});

// GET /api/branding/logo/:id (owner-only stream)
router.get('/logo/:id', async (req: Request, res: Response) => {
  try {
    const asset = await prisma.brandAsset.findUnique({ where: { id: req.params.id } });
    if (!asset) {
      return res.status(404).json({ error: { code: 'LOGO_NOT_FOUND', message: 'Logo not found' } });
    }
    if (asset.userId !== req.currentUser.id) {
      return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'You do not have access to this logo' } });
    }

    const logosDir = path.resolve(env.LOGOS_STORAGE_DIR);
    const resolvedPath = path.resolve(asset.storagePath);
    if (!resolvedPath.startsWith(logosDir + path.sep)) {
      return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Invalid logo storage path' } });
    }

    try {
      await fs.stat(resolvedPath);
    } catch {
      return res.status(404).json({ error: { code: 'FILE_NOT_FOUND', message: 'Logo file missing from storage' } });
    }

    res.setHeader('Content-Type', asset.mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=300');

    const stream = createReadStream(resolvedPath);
    stream.on('error', (err) => {
      req.log?.error({ err, assetId: asset.id }, 'Error streaming logo asset');
      if (!res.headersSent) {
        res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to read logo file' } });
      }
    });
    stream.pipe(res);
  } catch (error) {
    req.log?.error(error);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to fetch logo' } });
  }
});

// DELETE /api/branding/logo/:id (owner-only delete + disk cleanup)
router.delete('/logo/:id', async (req: Request, res: Response) => {
  try {
    const asset = await prisma.brandAsset.findUnique({ where: { id: req.params.id } });
    if (!asset) {
      return res.status(404).json({ error: { code: 'LOGO_NOT_FOUND', message: 'Logo not found' } });
    }
    if (asset.userId !== req.currentUser.id) {
      return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'You do not have access to this logo' } });
    }

    const logosDir = path.resolve(env.LOGOS_STORAGE_DIR);
    const resolvedPath = path.resolve(asset.storagePath);
    if (resolvedPath.startsWith(logosDir + path.sep)) {
      await fs.unlink(resolvedPath).catch(() => {});
    }

    await prisma.brandAsset.delete({ where: { id: asset.id } });
    res.json({ success: true });
  } catch (error) {
    req.log?.error(error);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to delete logo' } });
  }
});

export default router;
