import { Router, Request, Response } from 'express';
import { prisma } from 'database';
import { CreateTemplateSchema, UpdateTemplateSchema, ReportLayoutConfig } from 'shared';
import { authMiddleware } from '../middleware/auth';

const router = Router();
router.use(authMiddleware);

function formatTemplate(t: any) {
  let layoutConfig: ReportLayoutConfig | null = null;
  try {
    layoutConfig = JSON.parse(t.layoutConfig);
  } catch {
    layoutConfig = null;
  }
  return {
    id: t.id,
    userId: t.userId,
    name: t.name,
    description: t.description,
    layoutConfig,
    isDefault: t.isDefault,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
  };
}

// GET /api/templates
router.get('/', async (req: Request, res: Response) => {
  try {
    const templates = await prisma.reportTemplate.findMany({
      where: { userId: req.currentUser.id },
      orderBy: [{ isDefault: 'desc' }, { updatedAt: 'desc' }],
    });
    res.json(templates.map(formatTemplate));
  } catch (error) {
    req.log?.error(error);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to load templates' } });
  }
});

// POST /api/templates
router.post('/', async (req: Request, res: Response) => {
  try {
    const parsed = CreateTemplateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: {
          code: 'INVALID_INPUT',
          message: parsed.error.issues.map((i) => i.message).join('; '),
        },
      });
    }

    const userId = req.currentUser.id;
    const { name, description, layoutConfig, isDefault } = parsed.data;

    // Verify logoAssetId ownership if specified
    if (layoutConfig.branding.logoAssetId) {
      const asset = await prisma.brandAsset.findUnique({
        where: { id: layoutConfig.branding.logoAssetId },
      });
      if (!asset || asset.userId !== userId) {
        return res.status(403).json({
          error: { code: 'FORBIDDEN', message: 'Invalid or unauthorized logo asset reference' },
        });
      }
    }

    const template = await prisma.$transaction(async (tx) => {
      if (isDefault) {
        await tx.reportTemplate.updateMany({
          where: { userId, isDefault: true },
          data: { isDefault: false },
        });
      }
      return tx.reportTemplate.create({
        data: {
          userId,
          name,
          description: description || null,
          layoutConfig: JSON.stringify(layoutConfig),
          isDefault: Boolean(isDefault),
        },
      });
    });

    res.status(201).json(formatTemplate(template));
  } catch (error) {
    req.log?.error(error);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to create template' } });
  }
});

// GET /api/templates/:id
router.get('/:id', async (req: Request, res: Response) => {
  try {
    const template = await prisma.reportTemplate.findUnique({ where: { id: req.params.id } });
    if (!template) {
      return res.status(404).json({ error: { code: 'TEMPLATE_NOT_FOUND', message: 'Template not found' } });
    }
    if (template.userId !== req.currentUser.id) {
      return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'You do not have access to this template' } });
    }
    res.json(formatTemplate(template));
  } catch (error) {
    req.log?.error(error);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to fetch template' } });
  }
});

// PATCH /api/templates/:id
router.patch('/:id', async (req: Request, res: Response) => {
  try {
    const userId = req.currentUser.id;
    const existing = await prisma.reportTemplate.findUnique({ where: { id: req.params.id } });
    if (!existing) {
      return res.status(404).json({ error: { code: 'TEMPLATE_NOT_FOUND', message: 'Template not found' } });
    }
    if (existing.userId !== userId) {
      return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'You do not have access to this template' } });
    }

    const parsed = UpdateTemplateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: {
          code: 'INVALID_INPUT',
          message: parsed.error.issues.map((i) => i.message).join('; '),
        },
      });
    }

    if (parsed.data.layoutConfig?.branding.logoAssetId) {
      const asset = await prisma.brandAsset.findUnique({
        where: { id: parsed.data.layoutConfig.branding.logoAssetId },
      });
      if (!asset || asset.userId !== userId) {
        return res.status(403).json({
          error: { code: 'FORBIDDEN', message: 'Invalid or unauthorized logo asset reference' },
        });
      }
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (parsed.data.isDefault) {
        await tx.reportTemplate.updateMany({
          where: { userId, isDefault: true, id: { not: existing.id } },
          data: { isDefault: false },
        });
      }
      return tx.reportTemplate.update({
        where: { id: existing.id },
        data: {
          ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
          ...(parsed.data.description !== undefined ? { description: parsed.data.description } : {}),
          ...(parsed.data.layoutConfig !== undefined
            ? { layoutConfig: JSON.stringify(parsed.data.layoutConfig) }
            : {}),
          ...(parsed.data.isDefault !== undefined ? { isDefault: parsed.data.isDefault } : {}),
        },
      });
    });

    res.json(formatTemplate(updated));
  } catch (error) {
    req.log?.error(error);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to update template' } });
  }
});

// DELETE /api/templates/:id
router.delete('/:id', async (req: Request, res: Response) => {
  try {
    const existing = await prisma.reportTemplate.findUnique({ where: { id: req.params.id } });
    if (!existing) {
      return res.status(404).json({ error: { code: 'TEMPLATE_NOT_FOUND', message: 'Template not found' } });
    }
    if (existing.userId !== req.currentUser.id) {
      return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'You do not have access to this template' } });
    }

    await prisma.reportTemplate.delete({ where: { id: existing.id } });
    res.json({ success: true });
  } catch (error) {
    req.log?.error(error);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to delete template' } });
  }
});

export default router;
