import express from 'express';
import { Client, type Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createAuthMiddleware } from '../src/auth/middleware.js';
import { signAccessToken } from '../src/auth/tokens.js';
import { TEST_DB, loadAuthSettings, ownerConfig } from '../src/config.js';
import { createAppPool } from '../src/db/pool.js';
import { createUser } from './helpers.js';

const settings = loadAuthSettings({ refreshReuseGraceMs: 0 });
const WRONG = 'Contraseña-incorrecta-123';

let owner: Client;
let pool: Pool;
let app: ReturnType<typeof createApp>;

const login = (identifier: string, password: string) =>
  request(app).post('/api/auth/login').send({ identifier, password });

function setCookies(res: request.Response): string[] {
  return ([] as string[]).concat(res.headers['set-cookie'] ?? []);
}

function refreshCookie(res: request.Response): string {
  const raw = setCookies(res).find((c) => c.startsWith('odg_rt='));
  if (!raw) throw new Error('No se recibió la cookie de renovación');
  return raw.split(';')[0]!;
}

beforeAll(async () => {
  owner = new Client(ownerConfig(TEST_DB));
  await owner.connect();
  pool = createAppPool(TEST_DB);
  app = createApp({ pool, settings, loginRateLimit: { limit: 100000, windowMs: 60_000 } });
});

afterAll(async () => {
  await pool.end();
  await owner.end();
});

describe('Inicio de sesión', () => {
  it('entrega token de acceso y cookie de renovación segura', async () => {
    const u = await createUser(owner);
    const res = await login(u.username, u.password);
    expect(res.status).toBe(200);
    expect(typeof res.body.accessToken).toBe('string');
    expect(res.body.user).toMatchObject({ username: u.username, roleCode: 'ODONTOLOGO' });
    expect(JSON.stringify(res.body)).not.toMatch(/hash/i);
    const raw = setCookies(res).find((c) => c.startsWith('odg_rt='))!;
    expect(raw).toMatch(/HttpOnly/i);
    expect(raw).toMatch(/SameSite=Strict/i);
    expect(raw).toMatch(/Path=\/api\/auth/);
  });

  it('también permite ingresar con el correo electrónico', async () => {
    const u = await createUser(owner);
    expect((await login(u.email.toUpperCase(), u.password)).status).toBe(200);
  });

  it('usa el mismo mensaje para usuario inexistente y contraseña incorrecta', async () => {
    const u = await createUser(owner);
    const a = await login(u.username, WRONG);
    const b = await login('usuario-que-no-existe', WRONG);
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.body).toEqual(b.body);
  });

  it('bloquea la cuenta tras 5 intentos fallidos, incluso con la contraseña correcta', async () => {
    const u = await createUser(owner);
    for (let i = 0; i < 5; i++) expect((await login(u.username, WRONG)).status).toBe(401);
    expect((await login(u.username, u.password)).status).toBe(423);

    await owner.query("UPDATE users SET locked_until = now() - interval '1 second' WHERE id = $1", [u.id]);
    expect((await login(u.username, u.password)).status).toBe(200);
    const s = await owner.query<{ failed_login_count: number; locked_until: Date | null }>(
      'SELECT failed_login_count, locked_until FROM users WHERE id = $1',
      [u.id],
    );
    expect(s.rows[0]).toMatchObject({ failed_login_count: 0, locked_until: null });
  });

  it('rechaza usuarios inactivos aunque la contraseña sea correcta', async () => {
    const u = await createUser(owner, { active: false });
    expect((await login(u.username, u.password)).status).toBe(401);
  });

  it('limita los intentos de inicio de sesión por IP', async () => {
    const limited = createApp({ pool, settings, loginRateLimit: { limit: 3, windowMs: 60_000 } });
    for (let i = 0; i < 3; i++) {
      await request(limited).post('/api/auth/login').send({ identifier: 'nadie', password: 'x' });
    }
    const res = await request(limited).post('/api/auth/login').send({ identifier: 'nadie', password: 'x' });
    expect(res.status).toBe(429);
  });
});

describe('Token de acceso', () => {
  it('/me exige un token válido', async () => {
    const u = await createUser(owner);
    expect((await request(app).get('/api/auth/me')).status).toBe(401);
    expect((await request(app).get('/api/auth/me').set('Authorization', 'Bearer basura')).status).toBe(401);

    const token = (await login(u.username, u.password)).body.accessToken as string;
    const ok = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    expect(ok.status).toBe(200);
    expect(ok.body.user.roleCode).toBe('ODONTOLOGO');

    const expired = await signAccessToken({ ...settings, accessTtlSeconds: -60 }, u.id, 'ODONTOLOGO');
    expect((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${expired}`)).status).toBe(401);

    const forged = await signAccessToken({ ...settings, jwtSecret: 'x'.repeat(48) }, u.id, 'ADMIN_GENERAL');
    expect((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${forged}`)).status).toBe(401);
  });

  it('un usuario desactivado pierde acceso aunque su token no haya expirado', async () => {
    const u = await createUser(owner);
    const token = (await login(u.username, u.password)).body.accessToken as string;
    expect((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`)).status).toBe(200);
    await owner.query('UPDATE users SET is_active = false WHERE id = $1', [u.id]);
    expect((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`)).status).toBe(401);
  });
});

describe('Renovación y cierre de sesión', () => {
  it('rota el token de renovación en cada uso', async () => {
    const u = await createUser(owner);
    const c1 = refreshCookie(await login(u.username, u.password));
    const r1 = await request(app).post('/api/auth/refresh').set('Cookie', c1);
    expect(r1.status).toBe(200);
    const c2 = refreshCookie(r1);
    expect(c2).not.toBe(c1);
    expect((await request(app).post('/api/auth/refresh').set('Cookie', c2)).status).toBe(200);
  });

  it('reutilizar un token ya rotado revoca toda la sesión y queda auditado', async () => {
    const u = await createUser(owner);
    const c1 = refreshCookie(await login(u.username, u.password));
    const c2 = refreshCookie(await request(app).post('/api/auth/refresh').set('Cookie', c1));
    expect((await request(app).post('/api/auth/refresh').set('Cookie', c1)).status).toBe(401);
    expect((await request(app).post('/api/auth/refresh').set('Cookie', c2)).status).toBe(401);
    const a = await owner.query("SELECT count(*)::int AS n FROM audit_logs WHERE user_id = $1 AND action = 'REFRESH_REUSE_DETECTED'", [u.id]);
    expect(a.rows[0].n).toBeGreaterThanOrEqual(1);
  });

  it('tolera pestañas simultáneas dentro de la ventana de gracia sin cerrar la sesión', async () => {
    const tolerant = createApp({
      pool,
      settings: loadAuthSettings({ refreshReuseGraceMs: 10_000 }),
      loginRateLimit: { limit: 100000, windowMs: 60_000 },
    });
    const u = await createUser(owner);
    const first = await request(tolerant).post('/api/auth/login').send({ identifier: u.username, password: u.password });
    const c1 = refreshCookie(first);
    const rotated = await request(tolerant).post('/api/auth/refresh').set('Cookie', c1);
    expect(rotated.status).toBe(200);
    const c2 = refreshCookie(rotated);
    expect((await request(tolerant).post('/api/auth/refresh').set('Cookie', c1)).status).toBe(409);
    expect((await request(tolerant).post('/api/auth/refresh').set('Cookie', c2)).status).toBe(200);
  });

  it('el cierre de sesión revoca el token de renovación', async () => {
    const u = await createUser(owner);
    const c1 = refreshCookie(await login(u.username, u.password));
    expect((await request(app).post('/api/auth/logout').set('Cookie', c1)).status).toBe(204);
    expect((await request(app).post('/api/auth/refresh').set('Cookie', c1)).status).toBe(401);
  });

  it('rechaza renovar sin cookie y con origen ajeno', async () => {
    expect((await request(app).post('/api/auth/refresh')).status).toBe(401);
    const u = await createUser(owner);
    const c1 = refreshCookie(await login(u.username, u.password));
    const res = await request(app).post('/api/auth/refresh').set('Cookie', c1).set('Origin', 'http://sitio-malicioso.example');
    expect(res.status).toBe(403);
  });
});

describe('Cambio de contraseña', () => {
  it('valida la actual, aplica la política, revoca sesiones y permite el nuevo acceso', async () => {
    const u = await createUser(owner);
    const first = await login(u.username, u.password);
    const token = first.body.accessToken as string;
    const cookie = refreshCookie(first);
    const change = (cur: string, next: string) =>
      request(app)
        .post('/api/auth/change-password')
        .set('Authorization', `Bearer ${token}`)
        .send({ currentPassword: cur, newPassword: next });

    expect((await change(WRONG, 'Nueva-Clave-Segura-2027!')).body.code).toBe('INVALID_CURRENT_PASSWORD');
    expect((await change(u.password, 'corta')).body.code).toBe('WEAK_PASSWORD');
    expect((await change(u.password, u.password)).status).toBe(400);
    expect((await change(u.password, 'Nueva-Clave-Segura-2027!')).status).toBe(204);

    expect((await login(u.username, u.password)).status).toBe(401);
    expect((await login(u.username, 'Nueva-Clave-Segura-2027!')).status).toBe(200);
    expect((await request(app).post('/api/auth/refresh').set('Cookie', cookie)).status).toBe(401);
  });
});

describe('Control de acceso por rol', () => {
  const mini = express();
  const mw = createAuthMiddleware(
    // el pool se resuelve de forma perezosa porque se crea en beforeAll
    new Proxy({} as Pool, { get: (_t, prop) => (pool as never)[prop] }),
    settings,
  );
  mini.get('/protegido', mw.requireAuth(), (req, res) => {
    res.json({ id: req.auth!.id });
  });
  mini.get('/solo-admin', mw.requireAuth(), mw.requireRole('ADMIN_GENERAL'), (_req, res) => {
    res.json({ ok: true });
  });

  it('el odontólogo recibe 403 en rutas de administrador y el administrador accede', async () => {
    const dentist = await createUser(owner, { role: 'ODONTOLOGO' });
    const admin = await createUser(owner, { role: 'ADMIN_GENERAL' });
    const dt = (await login(dentist.username, dentist.password)).body.accessToken as string;
    const at = (await login(admin.username, admin.password)).body.accessToken as string;

    expect((await request(mini).get('/solo-admin')).status).toBe(401);
    expect((await request(mini).get('/solo-admin').set('Authorization', `Bearer ${dt}`)).status).toBe(403);
    expect((await request(mini).get('/solo-admin').set('Authorization', `Bearer ${at}`)).status).toBe(200);
  });

  it('un usuario obligado a cambiar su contraseña no accede a nada más hasta cambiarla', async () => {
    const u = await createUser(owner, { mustChange: true });
    const first = await login(u.username, u.password);
    expect(first.body.user.mustChangePassword).toBe(true);
    const token = first.body.accessToken as string;

    const blocked = await request(mini).get('/protegido').set('Authorization', `Bearer ${token}`);
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe('PASSWORD_CHANGE_REQUIRED');
    expect((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`)).status).toBe(200);

    const done = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPassword: u.password, newPassword: 'Otra-Clave-Segura-2028!' });
    expect(done.status).toBe(204);

    const again = await login(u.username, 'Otra-Clave-Segura-2028!');
    expect(again.body.user.mustChangePassword).toBe(false);
    expect((await request(mini).get('/protegido').set('Authorization', `Bearer ${again.body.accessToken}`)).status).toBe(200);
  });
});

describe('Auditoría y cabeceras de seguridad', () => {
  it('registra LOGIN y LOGIN_FAILED con IP, sin guardar contraseñas', async () => {
    const u = await createUser(owner);
    await login(u.username, WRONG);
    await login(u.username, u.password);
    const rows = await owner.query<{ action: string; source_ip: string | null }>(
      'SELECT action, source_ip, new_values, reason FROM audit_logs WHERE user_id = $1 ORDER BY id',
      [u.id],
    );
    const actions = rows.rows.map((r) => r.action);
    expect(actions).toContain('LOGIN_FAILED');
    expect(actions).toContain('LOGIN');
    expect(rows.rows.every((r) => !!r.source_ip)).toBe(true);
    expect(JSON.stringify(rows.rows)).not.toContain('incorrecta');
  });

  it('el health check responde y no expone la tecnología del servidor', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });
});
