import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AppError } from './errors';

// Payment screenshots are kept on disk (a Docker volume in production), not in Postgres,
// so the frequent database backups stay small.
const directory = process.env.PROOF_DIR ?? join(process.cwd(), 'data', 'proofs');
const types = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' } as const;
type Extension = keyof typeof types;
const fileName = /^[A-Z0-9-]{1,40}-\d{13}\.(jpg|png|webp)$/;

/** Detects the real image type from its first bytes; the declared Content-Type is not trusted. */
export function imageExtension(data: Buffer): Extension | null {
  if (data.length > 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff)
    return 'jpg';
  if (
    data.length > 8 &&
    data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  )
    return 'png';
  if (
    data.length > 12 &&
    data.toString('ascii', 0, 4) === 'RIFF' &&
    data.toString('ascii', 8, 12) === 'WEBP'
  )
    return 'webp';
  return null;
}

export async function saveProof(orderId: string, data: unknown) {
  if (!Buffer.isBuffer(data) || !data.length)
    throw new AppError('VALIDATION_ERROR', 400, 'Choose a payment screenshot to upload.');
  const extension = imageExtension(data);
  if (!extension)
    throw new AppError('VALIDATION_ERROR', 400, 'Upload the screenshot as a JPG, PNG or WebP image.');
  const name = `${orderId}-${Date.now()}.${extension}`;
  if (!fileName.test(name)) throw new AppError('VALIDATION_ERROR', 400);
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, name), data);
  return name;
}

export async function readProof(name: string | null | undefined) {
  if (!name || !fileName.test(name))
    throw new AppError('NOT_FOUND', 404, 'No payment screenshot for this order.');
  try {
    const data = await readFile(join(directory, name));
    return { data, type: types[name.split('.').pop() as Extension] };
  } catch {
    throw new AppError('NOT_FOUND', 404, 'No payment screenshot for this order.');
  }
}

export async function removeProof(name: string | null | undefined) {
  if (!name || !fileName.test(name)) return;
  await unlink(join(directory, name)).catch(() => undefined);
}
