import '../src/db/types.js';
import type { Client } from 'pg';
import { hashPassword } from '../src/auth/password.js';

process.env.JWT_SECRET ??= 'secreto-solo-para-pruebas-'.padEnd(48, 'x');

let counter = 0;

export interface TestUser {
  id: number;
  username: string;
  email: string;
  password: string;
}

export async function createUser(
  owner: Client,
  opts: { role?: 'ADMIN_GENERAL' | 'ODONTOLOGO'; password?: string; mustChange?: boolean; active?: boolean } = {},
): Promise<TestUser> {
  const role = opts.role ?? 'ODONTOLOGO';
  const password = opts.password ?? 'Clave-Segura-2026!';
  const username = `u${Date.now().toString(36)}${(++counter).toString(36)}`;
  const email = `${username}@clinica.test`;
  const hash = await hashPassword(password);
  const r = await owner.query<{ id: number }>(
    `INSERT INTO users (role_id, username, email, password_hash, full_name, must_change_password, is_active)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [role === 'ADMIN_GENERAL' ? 1 : 2, username, email, hash, `Usuario ${username}`, opts.mustChange ?? false, opts.active ?? true],
  );
  const id = r.rows[0]!.id;
  if (role === 'ODONTOLOGO') await owner.query('INSERT INTO professionals (user_id) VALUES ($1)', [id]);
  return { id, username, email, password };
}

export function refreshCookieOf(res: { headers: Record<string, unknown> }): string {
  const all = ([] as string[]).concat((res.headers['set-cookie'] as string | string[] | undefined) ?? []);
  const raw = all.find((c) => c.startsWith('odg_rt='));
  if (!raw) throw new Error('No se recibió la cookie de renovación');
  return raw.split(';')[0]!;
}
