import { stdin, stdout } from 'node:process';
import readline from 'node:readline/promises';
import { recordAudit } from '../src/audit.js';
import { hashPassword, validatePasswordPolicy } from '../src/auth/password.js';
import { createAppPool } from '../src/db/pool.js';

async function ask(question: string): Promise<string> {
  const rl = readline.createInterface({ input: stdin, output: stdout });
  try {
    return (await rl.question(question)).trim();
  } finally {
    rl.close();
  }
}

function askHidden(question: string): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!stdin.isTTY) {
      reject(new Error('Se requiere una terminal interactiva para ingresar la contraseña.'));
      return;
    }
    stdout.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let value = '';
    const cleanup = () => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.removeListener('data', onData);
    };
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === '\u0003') {
          cleanup();
          stdout.write('\n');
          process.exit(130);
        }
        if (ch === '\r' || ch === '\n') {
          cleanup();
          stdout.write('\n');
          resolve(value);
          return;
        }
        if (ch === '\u007f' || ch === '\b') {
          value = value.slice(0, -1);
          continue;
        }
        value += ch;
      }
    };
    stdin.on('data', onData);
  });
}

async function main() {
  const pool = createAppPool();
  try {
    const existing = await pool.query('SELECT 1 FROM users WHERE role_id = 1 AND deleted_at IS NULL LIMIT 1');
    if (existing.rowCount) {
      console.error('Ya existe un administrador general. Use la administración de usuarios del sistema.');
      process.exitCode = 1;
      return;
    }
    const fullName = await ask('Nombre completo del administrador: ');
    const username = (await ask('Usuario (minúsculas; letras, números, punto, guion; 3-40 caracteres): ')).toLowerCase();
    const email = (await ask('Correo electrónico: ')).toLowerCase();
    if (!fullName) throw new Error('El nombre es obligatorio.');
    if (!/^[a-z0-9._-]{3,40}$/.test(username)) throw new Error('Formato de usuario inválido.');
    if (!email.includes('@')) throw new Error('Correo electrónico inválido.');

    const p1 = await askHidden('Contraseña (mínimo 10 caracteres): ');
    const p2 = await askHidden('Repita la contraseña: ');
    if (p1 !== p2) throw new Error('Las contraseñas no coinciden.');
    const policy = validatePasswordPolicy(p1, username);
    if (policy) throw new Error(policy);

    const hash = await hashPassword(p1);
    const r = await pool.query<{ id: number }>(
      'INSERT INTO users (role_id, username, email, password_hash, full_name) VALUES (1, $1, $2, $3, $4) RETURNING id',
      [username, email, hash, fullName],
    );
    const id = r.rows[0]!.id;
    await recordAudit(pool, {
      userId: id,
      action: 'USER_CREATED',
      entityName: 'users',
      entityId: id,
      reason: 'Administrador inicial (bootstrap)',
      next: { username, email, role: 'ADMIN_GENERAL' },
    });
    console.log(`Administrador creado (id ${id}). Ya puede iniciar sesión con el usuario "${username}".`);
  } catch (err) {
    console.error('Error:', err instanceof Error ? err.message : err);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

await main();
