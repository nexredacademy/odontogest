import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_DB, appConfig, ownerConfig } from '../src/config.js';
import { runMigrations } from '../src/db/runner.js';

let owner: Client;
let app: Client;

async function inRollback(client: Client, fn: () => Promise<void>) {
  await client.query('BEGIN');
  try {
    await fn();
  } finally {
    await client.query('ROLLBACK');
  }
}

const insertUser = (username: string, email: string) =>
  app.query(
    "INSERT INTO users (role_id, username, email, password_hash, full_name) VALUES (2, $1, $2, 'hash', 'Usuario de prueba')",
    [username, email],
  );

beforeAll(async () => {
  owner = new Client(ownerConfig(TEST_DB));
  app = new Client(appConfig(TEST_DB));
  await owner.connect();
  await app.connect();
});

afterAll(async () => {
  await app.end();
  await owner.end();
});

describe('Base de datos: migraciones y catálogos', () => {
  it('las migraciones son idempotentes (la segunda ejecución no aplica nada)', async () => {
    expect(await runMigrations(ownerConfig(TEST_DB))).toEqual([]);
  });

  it('los roles del sistema existen', async () => {
    const r = await owner.query('SELECT code FROM roles ORDER BY id');
    expect(r.rows.map((x) => x.code)).toEqual(['ADMIN_GENERAL', 'ODONTOLOGO']);
  });
});

describe('Base de datos: permisos del rol de la aplicación', () => {
  it('el rol de la aplicación no es superusuario', async () => {
    const r = await app.query('SELECT rolsuper FROM pg_roles WHERE rolname = current_user');
    expect(r.rows[0].rolsuper).toBe(false);
  });

  it('no puede borrar usuarios ni sucursales (sin permiso DELETE)', async () => {
    await expect(app.query('DELETE FROM users')).rejects.toMatchObject({ code: '42501' });
    await expect(app.query('DELETE FROM branches')).rejects.toMatchObject({ code: '42501' });
  });

  it('no puede crear tablas ni modificar el esquema', async () => {
    await expect(app.query('CREATE TABLE intruso (id int)')).rejects.toMatchObject({ code: '42501' });
  });
});

describe('Base de datos: auditoría append-only', () => {
  it('la aplicación puede insertar registros de auditoría', async () => {
    await inRollback(app, async () => {
      const r = await app.query(
        "INSERT INTO audit_logs (action, entity_name, entity_id, reason) VALUES ('TEST', 'tests', '1', 'prueba') RETURNING id",
      );
      expect(r.rowCount).toBe(1);
    });
  });

  it('la aplicación NO puede actualizar, borrar ni truncar auditoría (permisos)', async () => {
    await expect(app.query("UPDATE audit_logs SET reason = 'x'")).rejects.toMatchObject({ code: '42501' });
    await expect(app.query('DELETE FROM audit_logs')).rejects.toMatchObject({ code: '42501' });
    await expect(app.query('TRUNCATE audit_logs')).rejects.toMatchObject({ code: '42501' });
  });

  it('incluso el dueño (superusuario) es bloqueado por el trigger', async () => {
    await inRollback(owner, async () => {
      await owner.query("INSERT INTO audit_logs (action, entity_name) VALUES ('TEST', 'tests')");
      await expect(owner.query("UPDATE audit_logs SET reason = 'x'")).rejects.toThrow(/append-only/);
    });
    await inRollback(owner, async () => {
      await owner.query("INSERT INTO audit_logs (action, entity_name) VALUES ('TEST', 'tests')");
      await expect(owner.query('DELETE FROM audit_logs')).rejects.toThrow(/append-only/);
    });
    await expect(owner.query('TRUNCATE audit_logs')).rejects.toThrow(/append-only/);
  });
});

describe('Base de datos: restricciones de integridad de usuarios', () => {
  it('rechaza nombres de usuario con formato inválido', async () => {
    await inRollback(app, async () => {
      await expect(insertUser('AB', 'a@clinica.bo')).rejects.toMatchObject({ code: '23514' });
    });
  });

  it('el correo es único sin distinguir mayúsculas', async () => {
    await inRollback(app, async () => {
      await insertUser('dr.uno', 'Uno@clinica.bo');
      await expect(insertUser('dr.dos', 'uno@CLINICA.bo')).rejects.toMatchObject({ code: '23505' });
    });
  });
});
