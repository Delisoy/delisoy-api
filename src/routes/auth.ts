import { Router, type RequestHandler, type Response } from 'express';
import { randomBytes, randomUUID, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { z } from 'zod';
import { pool, transaction } from '../db/pool';
import { AppError } from '../lib/errors';
import { requireUser } from '../middleware/auth';
import { googleClientId, verifyGoogleCredential } from '../lib/google';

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
const guestCookie = 'delisoy_guest';
const readCookie = (header: string | undefined, name: string) =>
  header?.split(';').map(v => v.trim()).find(v => v.startsWith(`${name}=`))?.slice(name.length + 1);
export const authenticate: RequestHandler = async (req, res, next) => {
  try {
    const token = readCookie(req.headers.cookie, cookieName);
    if (token && /^[a-f0-9]{64}$/.test(token)) {
      const { rows } = await pool.query('SELECT a.id,a.role FROM sessions s JOIN accounts a ON a.id=s.account_id WHERE s.token_hash=$1 AND s.expires_at>now()', [digest(token)]);
      if (rows[0]) res.locals.identity = { subject: rows[0].id, role: rows[0].role };
    }
    const guest = readCookie(req.headers.cookie, guestCookie);
    if (!res.locals.identity && guest && /^[a-f0-9]{64}$/.test(guest))
      res.locals.identity = { subject: `guest:${digest(guest)}`, role: 'guest' };
    next();
  } catch (error) { next(error); }
};
async function startSession(res: Response, accountId: string) {
  const token = randomBytes(32).toString('hex');
  await pool.query("INSERT INTO sessions(token_hash,account_id,expires_at) VALUES ($1,$2,now()+interval '7 days')",[digest(token),accountId]);
  res.cookie(cookieName,token,{ httpOnly:true,secure:process.env.NODE_ENV === 'production',sameSite:'lax',path:'/',maxAge:7*86400_000 });
}
/** Moves orders placed as a guest on this device into the account that just signed in. */
async function claimGuestOrders(cookieHeader: string | undefined, accountId: string) {
  const guest = readCookie(cookieHeader, guestCookie);
  if (!guest || !/^[a-f0-9]{64}$/.test(guest)) return;
  const subject = `guest:${digest(guest)}`;
  await transaction(async (client) => {
    await client.query('INSERT INTO customers(id) VALUES ($1) ON CONFLICT DO NOTHING', [accountId]);
    await client.query('UPDATE orders SET customer_id=$1 WHERE customer_id=$2', [accountId, subject]);
    await client.query('UPDATE checkout_drafts SET owner=$1 WHERE owner=$2', [accountId, subject]);
    await client.query('UPDATE reward_grants SET customer_id=$1 WHERE customer_id=$2', [accountId, subject]);
  });
}
/** Gives a first-time customer a device identity so they can order without an account. */
export function issueGuest(res: Response) {
  const token = randomBytes(32).toString('hex');
  res.cookie(guestCookie, token, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 120 * 86400_000 });
  res.locals.identity = { subject: `guest:${digest(token)}`, role: 'guest' };
}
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
const credentials = z.object({ email: z.email().max(254).transform(v => v.toLowerCase()), password: z.string().min(8).max(128) });
const r = Router();
// Customers join and sign in with Google only; email + password is for staff accounts.
r.post('/login', throttle, async (req, res) => {
  const parsed = credentials.strict().safeParse(req.body);
  if (!parsed.success) throw new AppError('VALIDATION_ERROR',400,undefined,parsed.error.issues);
  const { rows } = await pool.query('SELECT * FROM accounts WHERE email=$1',[parsed.data.email]);
  const account = rows[0];
  // Perform scrypt even for unknown accounts to avoid a cheap account-enumeration timing signal.
  const hash = account?.password_hash ?? `00000000000000000000000000000000:${'00'.repeat(64)}`;
  if (!await verifyPassword(parsed.data.password,hash) || !account) throw new AppError('UNAUTHORIZED',401,'Email or password is incorrect.');
  if (account.role === 'user') throw new AppError('FORBIDDEN',403,'Members sign in with Google.');
  await startSession(res, String(account.id));
  res.json({ data: { id:account.id,name:account.name,phone:account.phone,email:account.email,role:account.role } });
});
// Public: the web app reads the Google client id at runtime, so it can change without a rebuild.
r.get('/config', (_req, res) => res.json({ data: { googleClientId: googleClientId() || null } }));
const googleSignIn = z.object({
  credential: z.string().min(20).max(4096),
  // From the customer's order, so a new member keeps the name and WhatsApp staff already know.
  name: z.string().trim().min(2).max(80).optional(),
  phone: z.string().trim().regex(/^\+?[\d\s()-]{8,20}$/).optional(),
}).strict();
r.post('/google', throttle, async (req, res) => {
  const parsed = googleSignIn.safeParse(req.body);
  if (!parsed.success) throw new AppError('VALIDATION_ERROR',400,undefined,parsed.error.issues);
  const google = await verifyGoogleCredential(parsed.data.credential);
  const accountId = await transaction(async (client) => {
    const { rows } = await client.query(
      'SELECT id, role, google_sub FROM accounts WHERE google_sub=$1 OR email=$2 ORDER BY (google_sub IS NOT DISTINCT FROM $1) DESC LIMIT 1',
      [google.sub, google.email],
    );
    const found = rows[0];
    if (found && found.role !== 'user')
      throw new AppError('FORBIDDEN',403,'Staff accounts sign in with email and password.');
    if (found && found.google_sub && found.google_sub !== google.sub)
      throw new AppError('CONFLICT',409,'This email is already linked to another Google account.');
    if (found) {
      await client.query(
        "UPDATE accounts SET google_sub=$2, phone=CASE WHEN phone='' AND $3::text IS NOT NULL THEN $3 ELSE phone END WHERE id=$1",
        [found.id, google.sub, parsed.data.phone ?? null],
      );
      return String(found.id);
    }
    const id = randomUUID();
    await client.query(
      'INSERT INTO accounts(id,email,name,phone,password_hash,google_sub) VALUES ($1,$2,$3,$4,NULL,$5)',
      [id, google.email, parsed.data.name ?? google.name, parsed.data.phone ?? '', google.sub],
    );
    return id;
  });
  await startSession(res, accountId);
  await claimGuestOrders(req.headers.cookie, accountId);
  const { rows } = await pool.query('SELECT id,name,phone,email,role FROM accounts WHERE id=$1',[accountId]);
  res.json({ data: rows[0] });
});
r.get('/me', requireUser, async (_req,res) => {
  const { rows } = await pool.query('SELECT id,name,phone,email,role FROM accounts WHERE id=$1',[res.locals.identity!.subject]);
  if (!rows[0]) throw new AppError('UNAUTHORIZED',401);
  res.json({ data:rows[0] });
});
const accountDetails = z.strictObject({
  name: z.string().trim().min(2).max(80),
  phone: z.string().regex(/^(?:08\d{7,12})?$/),
});
r.patch('/me', requireUser, async (req, res) => {
  const identity = res.locals.identity!;
  if (identity.role !== 'user') throw new AppError('FORBIDDEN', 403);
  const parsed = accountDetails.safeParse(req.body);
  if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Check your name and WhatsApp number.', parsed.error.issues);
  const { name, phone } = parsed.data;
  const { rows } = await pool.query(
    'UPDATE accounts SET name=$2, phone=$3 WHERE id=$1 AND role=$4 RETURNING id,name,phone,email,role',
    [identity.subject, name, phone, 'user'],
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
