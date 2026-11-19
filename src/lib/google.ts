import { createPublicKey, verify } from 'node:crypto';
import { AppError } from './errors';

// Verifies the ID token ("credential") that Google Identity Services hands to the browser.
// Uses Google's published signing keys directly, so no extra dependency is needed.
const CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const ISSUERS = ['accounts.google.com', 'https://accounts.google.com'];

type GoogleKey = { kid: string; kty: string; n: string; e: string; alg?: string; use?: string };
let cache: { at: number; keys: Map<string, GoogleKey> } | null = null;

export const googleClientId = () => process.env.GOOGLE_CLIENT_ID?.trim() ?? '';

async function signingKey(kid: string) {
  const fresh = cache && Date.now() - cache.at < 60 * 60_000 && cache.keys.has(kid);
  if (!fresh) {
    const response = await fetch(CERTS_URL, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error('certs unavailable');
    const body = (await response.json()) as { keys: GoogleKey[] };
    cache = { at: Date.now(), keys: new Map(body.keys.map((key) => [key.kid, key])) };
  }
  return cache?.keys.get(kid);
}

const decode = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));

export async function verifyGoogleCredential(credential: string) {
  const clientId = googleClientId();
  if (!clientId) throw new AppError('NOT_FOUND', 404, 'Google sign-in is not set up yet.');
  const rejected = new AppError('UNAUTHORIZED', 401, 'Google sign-in failed. Please try again.');
  try {
    const [head, body, signature] = credential.split('.');
    if (!head || !body || !signature) throw rejected;
    const header = decode(head);
    if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw rejected;
    const key = await signingKey(header.kid);
    if (!key) throw rejected;
    const valid = verify(
      'RSA-SHA256',
      Buffer.from(`${head}.${body}`),
      createPublicKey({ key, format: 'jwk' } as Parameters<typeof createPublicKey>[0]),
      Buffer.from(signature, 'base64url'),
    );
    if (!valid) throw rejected;
    const claims = decode(body);
    const now = Date.now() / 1000;
    if (
      !ISSUERS.includes(claims.iss) ||
      claims.aud !== clientId ||
      typeof claims.exp !== 'number' ||
      claims.exp < now - 60 ||
      typeof claims.sub !== 'string' ||
      typeof claims.email !== 'string' ||
      !(claims.email_verified === true || claims.email_verified === 'true')
    )
      throw rejected;
    const email = String(claims.email).toLowerCase();
    const name =
      typeof claims.name === 'string' && claims.name.trim().length >= 2
        ? claims.name.trim().slice(0, 80)
        : email.split('@')[0].slice(0, 80);
    return { sub: claims.sub as string, email, name };
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (error instanceof Error && error.message === 'certs unavailable')
      throw new AppError('INTERNAL_ERROR', 503, 'Google sign-in is unavailable right now. Please try again.');
    throw rejected;
  }
}
