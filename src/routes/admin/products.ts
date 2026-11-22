import { Router } from 'express';
import { z } from 'zod';
import { pool, transaction } from '../../db/pool';
import { productJson } from '../../db/catalog';
import { AppError } from '../../lib/errors';
import { tangyuanFillingIds, tangyuanId } from '../../lib/tangyuan';
import { invalidateCatalog } from '../user/catalog';

const price = z.number().int().min(0).max(10000000);
const imageRef = z.string().max(1000).regex(/^\/(?:images\/(?:[\w-]+\/)*[\w.-]+\.(?:png|jpe?g|webp)|api\/catalog-images\/[a-f0-9]{64})$/i, 'Choose a catalog image.');
const choice = z
  .object({
    id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(100),
    name: z.string().trim().min(1).max(160),
    description: z.string().max(1000),
    price,
    image: imageRef.optional(),
    badge: z.string().max(100).optional(),
    portion: z.string().trim().max(60).optional(),
  })
  .strict();
const uniqueChoices = z
  .array(choice)
  .max(100)
  .refine(
    (values) => new Set(values.map((v) => v.id)).size === values.length,
    'Duplicate choice IDs.',
  );
const includedChoices = uniqueChoices.refine(
  (choices) => choices.every((choice) => choice.price === 0), 'Included choices cannot add to the price.',
);
const fillingGroup = z.strictObject({
  label: z.string().trim().min(1).max(80),
  requiredTotal: z.number().int().min(1).max(20),
  choices: includedChoices.refine((choices) => choices.length >= 1 && choices.length <= 20, 'Choose between 1 and 20 fillings.'),
  mode: z.enum(['custom', 'fixed']).optional(),
});
const productSchema = z
  .object({
    id: z
      .string()
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
      .max(100),
    name: z.string().trim().min(1).max(160),
    shortName: z.string().trim().min(1).max(160),
    description: z.string().max(2000),
    category: z.string().min(1).max(80),
    price,
    image: z.union([imageRef, z.string().max(850000).regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/)]).optional(),
    badge: z.string().max(100).optional(),
    tag: z.string().max(100).optional(),
    active: z.boolean().default(true),
    available: z.boolean().optional(),
    imageAlt: z.string().max(160).default(''),
    sugarLevels: z.array(z.number().int().min(0).max(100)).max(101).optional(),
    defaultSugar: z.number().int().min(0).max(100).nullable().optional(),
    temperatures: z.array(z.enum(['Cold','Warm'])).max(2).optional(),
    iceLevels: z.array(z.enum(['No ice','Less ice','Regular ice','Extra ice'])).max(4).optional(),
    defaultIce: z.string().nullable().optional(),
    maxToppings: z.number().int().min(0).max(100).optional(),
    customization: z
      .object({
        temperature: z.enum(['Cold', 'Warm']).optional(),
        defaultBase: z.string().optional(),
        bases: uniqueChoices,
        broths: includedChoices.optional(),
        defaultBrothId: z.string().max(100).optional(),
        includedFillings: fillingGroup.optional(),
        toppings: uniqueChoices.refine((choices) => new Set(choices.map((choice) => choice.name.toLowerCase())).size === choices.length, 'Add-on names must be unique.'),
      })
      .strict()
      .refine(
        (c) => !c.defaultBase || c.bases.some((b) => b.id === c.defaultBase),
        'Invalid default base.',
      ),
  })
  .strict().superRefine((p,ctx)=>{
    const fail=(path:string,message:string)=>ctx.addIssue({code:'custom',path:[path],message});
    for(const key of ['sugarLevels','temperatures','iceLevels'] as const){const values=p[key];if(values&&new Set<string|number>(values).size!==values.length)fail(key,'Duplicate options.');}
    if(p.sugarLevels && (p.sugarLevels.length ? !p.sugarLevels.includes(p.defaultSugar as number) : p.defaultSugar!=null))fail('defaultSugar','Choose an allowed default sugar.');
    if(p.temperatures && (p.temperatures.length ? !p.temperatures.includes(p.customization.temperature as 'Cold'|'Warm') : p.customization.temperature!==undefined))fail('temperatures','Choose an allowed default temperature.');
    if(p.iceLevels?.length && (!p.customization.temperature || p.temperatures && !p.temperatures.includes('Cold') || !p.iceLevels.includes(p.defaultIce as 'No ice')))fail('defaultIce','Ice requires Cold and an allowed default.');
    if(p.maxToppings!==undefined && p.maxToppings>p.customization.toppings.length)fail('maxToppings','Maximum exceeds available toppings.');
    const { broths, defaultBrothId, includedFillings } = p.customization;
    if(defaultBrothId && !broths?.some((broth) => broth.id === defaultBrothId)) fail('customization', 'Choose an allowed default broth.');
    if (p.id === tangyuanId) {
      if (includedFillings?.requiredTotal !== 3) fail('customization', 'Tangyuan Bowl must include exactly 3 pieces.');
      else if (!tangyuanFillingIds.every(id => includedFillings.choices.some(choice => choice.id === id))) fail('customization', 'Keep Black Sesame, Peanut, and Red Bean for random filling selection.');
    } else if (includedFillings?.mode === 'fixed') fail('customization', 'Random filling selection is only available for Tangyuan Bowl.');
  });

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
        parsed.error.issues[0]?.message,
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
    await transaction(async client=>{
    const result =
      method === 'post'
        ? await client.query(
            `INSERT INTO products(id,name,short_name,description,category,price,image,badge,tag,customization,active)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
            args,
          )
        : await client.query(
            `UPDATE products SET name=$2,short_name=$3,description=$4,category=$5,price=$6,
          image=$7,badge=$8,tag=$9,customization=$10,active=$11 WHERE id=$1`,
            args,
          );
    if (!result.rowCount) throw new AppError('NOT_FOUND', 404);
    const { imageAlt, sugarLevels, defaultSugar, temperatures, iceLevels, defaultIce, maxToppings } = p;
    await client.query('UPDATE products SET options=$2,available=COALESCE($3,available) WHERE id=$1',[p.id,JSON.stringify({imageAlt,sugarLevels,temperatures,defaultSugar,iceLevels,defaultIce,maxToppings}),p.available]);
    });
    invalidateCatalog();
    res.status(method === 'post' ? 201 : 200).json({ data: p });
  });
}
r.patch('/:id/availability', async (req, res) => {
  const parsed = z.strictObject({ available: z.boolean() }).safeParse(req.body);
  if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Choose Available or Sold out.');
  const { rows } = await pool.query('UPDATE products SET available=$2 WHERE id=$1 RETURNING available', [req.params.id, parsed.data.available]);
  if (!rows[0]) throw new AppError('NOT_FOUND', 404);
  invalidateCatalog();
  res.json({ data: rows[0] });
});
r.delete('/:id', async (req, res) => {
  const result = await pool.query(
    'UPDATE products SET active = false WHERE id = $1',
    [req.params.id],
  );
  if (!result.rowCount) throw new AppError('NOT_FOUND', 404);
  invalidateCatalog();
  res.status(204).end();
});
export default r;
