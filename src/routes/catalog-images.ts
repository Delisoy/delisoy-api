import { createHash } from 'node:crypto';
import { raw, Router } from 'express';
import { pool } from '../db/pool';
import { AppError } from '../lib/errors';
import { imageExtension } from '../lib/proofs';

const mime = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' } as const;
export const catalogImages = Router();
catalogImages.get('/:id', async (req, res) => {
  const { id } = req.params;
  if (!/^[a-f0-9]{64}$/.test(id)) throw new AppError('NOT_FOUND', 404);
  const { rows: [image] } = await pool.query('SELECT data, mime FROM catalog_images WHERE id=$1', [id]);
  if (!image) throw new AppError('NOT_FOUND', 404);
  res.set({ 'Content-Type': image.mime, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'public, max-age=31536000, immutable' });
  res.send(image.data);
});

export const adminCatalogImages = Router();
adminCatalogImages.post('/', raw({ type: Object.values(mime), limit: 600 * 1024 }), async (req, res) => {
  const file: unknown = req.body;
  const extension = Buffer.isBuffer(file) && imageExtension(file);
  if (!extension || !Buffer.isBuffer(file) || !req.is(mime[extension]))
    throw new AppError('VALIDATION_ERROR', 400, 'Choose a valid PNG, JPEG or WebP image.');
  const id = createHash('sha256').update(file).digest('hex');
  // ponytail: Files are capped and deduplicated; add reference-aware cleanup or object storage if volume grows.
  await pool.query('INSERT INTO catalog_images(id,mime,data) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [id, mime[extension], file]);
  res.status(201).json({ data: `/api/catalog-images/${id}` });
});
