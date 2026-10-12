import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../../db/pool';
import { productJson } from '../../db/catalog';
import { AppError } from '../../lib/errors';

const price = z.number().int().min(0).max(1000000);
const choice = z
  .object({
    id: z.string().min(1).max(100),
    name: z.string().min(1).max(160),
    description: z.string().max(1000),
    price,
    image: z.string().max(1000).optional(),
    badge: z.string().max(100).optional(),
  })
  .strict();
const uniqueChoices = z
  .array(choice)
  .max(100)
  .refine(
    (values) => new Set(values.map((v) => v.id)).size === values.length,
    'Duplicate choice IDs.',
  );
const productSchema = z
  .object({
    id: z
      .string()
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
      .max(100)
      .refine((id) => id !== 'custom-bowl'),
    name: z.string().trim().min(1).max(160),
    shortName: z.string().trim().min(1).max(160),
    description: z.string().max(2000),
    category: z.string().min(1).max(80),
    price,
    image: z.string().max(1000).optional(),
    badge: z.string().max(100).optional(),
    tag: z.string().max(100).optional(),
    active: z.boolean().default(true),
    customization: z
      .object({
        temperature: z.enum(['Cold', 'Warm']).optional(),
        defaultBase: z.string().optional(),
        bases: uniqueChoices,
        toppings: uniqueChoices,
      })
      .strict()
      .refine(
        (c) => !c.defaultBase || c.bases.some((b) => b.id === c.defaultBase),
        'Invalid default base.',
      ),
  })
  .strict();

const r = Router();
r.get('/', async (req, res) => {
  const parsed = z
    .object({
      limit: z.coerce.number().int().min(1).max(100).default(20),
      offset: z.coerce.number().int().min(0).max(100000).default(0),
    })
    .safeParse(req.query);
  if (!parsed.success)
    throw new AppError('VALIDATION_ERROR', 400, undefined, parsed.error.issues);
  const { limit, offset } = parsed.data;
  const { rows } = await pool.query(
    `SELECT ${productJson} AS product, active FROM products p ORDER BY position,id LIMIT $1 OFFSET $2`,
    [limit, offset],
  );
  res.json({
    data: rows.map((row) => ({ ...row.product, active: row.active })),
    meta: { limit, offset },
  });
});

for (const method of ['post', 'put'] as const) {
  r[method](method === 'post' ? '/' : '/:id', async (req, res) => {
    const parsed = productSchema.safeParse(req.body);
    if (!parsed.success)
      throw new AppError(
        'VALIDATION_ERROR',
        400,
        undefined,
        parsed.error.issues,
      );
    const p = parsed.data;
    if (method === 'put' && (!('id' in req.params) || p.id !== req.params.id))
      throw new AppError('VALIDATION_ERROR', 400, 'Product ID cannot change.');
    const args = [
      p.id,
      p.name,
      p.shortName,
      p.description,
      p.category,
      p.price,
      p.image,
      p.badge,
      p.tag,
      JSON.stringify(p.customization),
      p.active,
    ];
    const result =
      method === 'post'
        ? await pool.query(
            `INSERT INTO products(id,name,short_name,description,category,price,image,badge,tag,customization,active)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
            args,
          )
        : await pool.query(
            `UPDATE products SET name=$2,short_name=$3,description=$4,category=$5,price=$6,
          image=$7,badge=$8,tag=$9,customization=$10,active=$11 WHERE id=$1`,
            args,
          );
    if (!result.rowCount) throw new AppError('NOT_FOUND', 404);
    res.status(method === 'post' ? 201 : 200).json({ data: p });
  });
}
r.delete('/:id', async (req, res) => {
  const result = await pool.query(
    'UPDATE products SET active = false WHERE id = $1',
    [req.params.id],
  );
  if (!result.rowCount) throw new AppError('NOT_FOUND', 404);
  res.status(204).end();
});
export default r;
