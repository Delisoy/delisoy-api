import { Router, type RequestHandler } from 'express';
import { randomBytes, randomUUID, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { z } from 'zod';
import { pool } from '../db/pool';
import { AppError } from '../lib/errors';
import { requireUser } from '../middleware/auth';
import { accountContactSchema, contactName, contactPhone } from '../schemas/accountContact';

const derive = promisify(scrypt);
export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  const key = await derive(password, salt, 64) as Buffer;
  return `${salt}:${key.toString('hex')}`;
}
export async function verifyPassword(password: string, stored: string) {
  const [salt, hex] = stored.split(':');
  const expected = Buffer.from(hex, 'hex');
  const actual = await derive(password, salt, 64) as Buffer;
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const cookieName = 'delisoy_session';
export const authenticate: RequestHandler = async (req, res, next) => {
  try {
    const token = req.headers.cookie?.split(';').map(v => v.trim()).find(v => v.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
    if (token && /^[a-f0-9]{64}$/.test(token)) {
      const { rows } = await pool.query('SELECT a.id,a.role FROM sessions s JOIN accounts a ON a.id=s.account_id WHERE s.token_hash=$1 AND s.expires_at>now()', [digest(token)]);
      if (rows[0]) res.locals.identity = { subject: rows[0].id, role: rows[0].role };
    }
    next();
  } catch (error) { next(error); }
};
export const protectOrigin: RequestHandler = (req, _res, next) => {
  if (['GET','HEAD','OPTIONS'].includes(req.method)) return next();
  const origin = req.headers.origin;
  const allowed = (process.env.CORS_ORIGINS ?? '').split(',').map(v => v.trim());
  if (!origin || !allowed.includes(origin)) return next(new AppError('FORBIDDEN', 403, 'Untrusted request origin.'));
  next();
};
// ponytail: single-process login throttle; use shared gateway limits before multiple API replicas.
const attempts = new Map<string, { count: number; until: number }>();
const throttle: RequestHandler = (req, _res, next) => {
  const now = Date.now();
  for (const [key, value] of attempts) if (value.until <= now) attempts.delete(key);
  const key = req.ip ?? 'unknown';
  const value = attempts.get(key) ?? { count: 0, until: now + 15 * 60_000 };
  attempts.set(key, value);
  if (++value.count > 30) return next(new AppError('FORBIDDEN', 429, 'Too many attempts. Try again later.'));
  next();
};
const credentials = z.object({ email: z.email().max(254).transform(v => v.toLowerCase()), password: z.string().min(12).max(128) });
const registration = credentials.extend({ name: contactName, phone: contactPhone }).strict();
const r = Router();
r.post('/register', throttle, async (req, res) => {
  const parsed = registration.safeParse(req.body);
  if (!parsed.success) throw new AppError('VALIDATION_ERROR',400,undefined,parsed.error.issues);
  const p = parsed.data;
  await pool.query('INSERT INTO accounts(id,email,name,phone,password_hash) VALUES ($1,$2,$3,$4,$5)', [randomUUID(),p.email,p.name,p.phone,await hashPassword(p.password)]);
  res.status(201).json({ data: { registered: true } });
});
r.post('/login', throttle, async (req, res) => {
  const parsed = credentials.strict().safeParse(req.body);
  if (!parsed.success) throw new AppError('VALIDATION_ERROR',400,undefined,parsed.error.issues);
  const { rows } = await pool.query('SELECT * FROM accounts WHERE email=$1',[parsed.data.email]);
  const account = rows[0];
  // Perform scrypt even for unknown accounts to avoid a cheap account-enumeration timing signal.
  const hash = account?.password_hash ?? `00000000000000000000000000000000:${'00'.repeat(64)}`;
  if (!await verifyPassword(parsed.data.password,hash) || !account) throw new AppError('UNAUTHORIZED',401,'Email or password is incorrect.');
  const token = randomBytes(32).toString('hex');
  await pool.query("INSERT INTO sessions(token_hash,account_id,expires_at) VALUES ($1,$2,now()+interval '7 days')",[digest(token),account.id]);
  res.cookie(cookieName,token,{ httpOnly:true,secure:process.env.NODE_ENV === 'production',sameSite:'lax',path:'/',maxAge:7*86400_000 });
  res.json({ data: { id:account.id,name:account.name,phone:account.phone,email:account.email,role:account.role } });
});
r.get('/me', requireUser, async (_req,res) => {
  const { rows } = await pool.query('SELECT id,name,phone,email,role,reminder_email AS "reminderEmail" FROM accounts WHERE id=$1',[res.locals.identity!.subject]);
  if (!rows[0]) throw new AppError('UNAUTHORIZED',401);
  res.json({ data:rows[0] });
});
r.patch('/me/contact', requireUser, async (req, res) => {
  const parsed = accountContactSchema.safeParse(req.body);
  if (!parsed.success)
    throw new AppError('VALIDATION_ERROR', 400, 'Check your name, WhatsApp number and reminder email.', parsed.error.issues);
  const { name, phone, reminderEmail } = parsed.data;
  const { rows } = await pool.query(
    `UPDATE accounts SET name=$2, phone=$3, reminder_email=$4 WHERE id=$1
     RETURNING id,name,phone,email,role,reminder_email AS "reminderEmail"`,
    [res.locals.identity!.subject, name, phone, reminderEmail],
  );
  if (!rows[0]) throw new AppError('UNAUTHORIZED', 401);
  res.json({ data: rows[0] });
});
r.post('/logout', async (req,res) => {
  const token = req.headers.cookie?.split(';').map(v=>v.trim()).find(v=>v.startsWith(`${cookieName}=`))?.slice(cookieName.length+1);
  if (token) await pool.query('DELETE FROM sessions WHERE token_hash=$1',[digest(token)]);
  res.clearCookie(cookieName,{path:'/',httpOnly:true,secure:process.env.NODE_ENV === 'production',sameSite:'lax'});
  res.status(204).end();
});
export default r;
