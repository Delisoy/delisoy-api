import { randomUUID } from 'node:crypto';
import { pool, validateDatabaseConfig } from './pool';
import { hashPassword } from '../routes/auth';

async function main() {
  validateDatabaseConfig();
  const { ADMIN_EMAIL: email, ADMIN_PASSWORD: password, ADMIN_NAME: name = 'Delisoy Admin' } = process.env;
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !password || password.length < 12 || password.length > 128) throw new Error('Set ADMIN_EMAIL and ADMIN_PASSWORD (12–128 characters) in environment.');
  await pool.query("INSERT INTO accounts(id,email,name,password_hash,role) VALUES ($1,$2,$3,$4,'admin')",[randomUUID(),email.toLowerCase(),name,await hashPassword(password)]);
  console.log('Admin account created. Existing accounts are never overwritten.');
}
void main().catch((error:unknown)=>{ console.error(error instanceof Error && !('code' in error) ? error.message : 'Admin creation failed; check database and duplicate email.');process.exitCode=1; }).finally(()=>pool.end());
