import { Client, type Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { TEST_DB, loadAuthSettings, ownerConfig } from '../src/config.js';
import { createAppPool } from '../src/db/pool.js';
import { createUser, refreshCookieOf } from './helpers.js';

const settings = loadAuthSettings({ refreshReuseGraceMs: 0 });

let owner: Client;
let pool: Pool;
let app: ReturnType<typeof createApp>;
let adminToken: string;
let adminId: number;
let seq = 0;

const login = (identifier: string, password: string) =>
  request(app).post('/api/auth/login').send({ identifier, password });

const api = (token: string) => ({
  get: (url: string) => request(app).get(url).set('Authorization', `Bearer ${token}`),
  post: (url: string, body: object = {}) => request(app).post(url).set('Authorization', `Bearer ${token}`).send(body),
  patch: (url: string, body: object = {}) => request(app).patch(url).set('Authorization', `Bearer ${token}`).send(body),
  put: (url: string, body: object = {}) => request(app).put(url).set('Authorization', `Bearer ${token}`).send(body),
});

const branchBody = () => {
  const n = ++seq;
  return {
    internalCode: `T${Date.now().toString(36)}${n}`.toUpperCase(),
    commercialName: `Sucursal de prueba ${n}`,
    address: 'Av. Prueba 123',
    city: 'Santa Cruz de la Sierra',
    department: 'Santa Cruz',
    phone: '3-3000000',
  };
};

async function newBranch() {
  const res = await api(adminToken).post('/api/branches', branchBody());
  expect(res.status).toBe(201);
  return res.body as { id: number; internalCode: string };
}

async function newDentist() {
  const user = await createUser(owner);
  const res = await login(user.username, user.password);
  return { user, token: res.body.accessToken as string, res };
}

beforeAll(async () => {
  owner = new Client(ownerConfig(TEST_DB));
  await owner.connect();
  pool = createAppPool(TEST_DB);
  app = createApp({ pool, settings, loginRateLimit: { limit: 100000, windowMs: 60_000 } });
  const admin = await createUser(owner, { role: 'ADMIN_GENERAL' });
  adminId = admin.id;
  adminToken = (await login(admin.username, admin.password)).body.accessToken as string;
});

afterAll(async () => {
  await pool.end();
  await owner.end();
});

describe('Sucursales', () => {
  it('el administrador crea sucursales con código en mayúsculas y se rechazan duplicados y datos inválidos', async () => {
    const body = branchBody();
    const res = await api(adminToken).post('/api/branches', { ...body, internalCode: body.internalCode.toLowerCase() });
    expect(res.status).toBe(201);
    expect(res.body.internalCode).toBe(body.internalCode);
    expect(res.body.isActive).toBe(true);

    const dup = await api(adminToken).post('/api/branches', body);
    expect(dup.status).toBe(409);
    expect(dup.body.error).toMatch(/código/i);

    const { city: _omit, ...sinCiudad } = branchBody();
    expect((await api(adminToken).post('/api/branches', sinCiudad)).status).toBe(400);
    expect((await api(adminToken).post('/api/branches', { ...branchBody(), isActive: false })).status).toBe(400);
  });

  it('el odontólogo no puede crear ni modificar sucursales y sin sesión se recibe 401', async () => {
    const { token } = await newDentist();
    const b = await newBranch();
    expect((await api(token).post('/api/branches', branchBody())).status).toBe(403);
    expect((await api(token).patch(`/api/branches/${b.id}`, { city: 'Otra' })).status).toBe(403);
    expect((await api(token).post(`/api/branches/${b.id}/deactivate`, { reason: 'no autorizado' })).status).toBe(403);
    expect((await request(app).get('/api/branches')).status).toBe(401);
  });

  it('el odontólogo solo ve sus sucursales asignadas', async () => {
    const a = await newBranch();
    const b = await newBranch();
    const { user, token } = await newDentist();
    expect((await api(adminToken).put(`/api/users/${user.id}/branches`, { branchIds: [a.id] })).status).toBe(200);

    const list = await api(token).get('/api/branches');
    const ids = list.body.items.map((x: { id: number }) => x.id);
    expect(ids).toContain(a.id);
    expect(ids).not.toContain(b.id);
    expect((await api(token).get(`/api/branches/${a.id}`)).status).toBe(200);
    expect((await api(token).get(`/api/branches/${b.id}`)).status).toBe(404);
  });

  it('modificar una sucursal queda auditado con valores anteriores y nuevos', async () => {
    const b = await newBranch();
    const res = await api(adminToken).patch(`/api/branches/${b.id}`, { city: 'Montero' });
    expect(res.status).toBe(200);
    expect(res.body.city).toBe('Montero');
    const a = await owner.query<{ previous_values: { city: string }; new_values: { city: string }; user_id: number }>(
      "SELECT previous_values, new_values, user_id FROM audit_logs WHERE action = 'BRANCH_UPDATED' AND entity_id = $1",
      [String(b.id)],
    );
    expect(a.rows).toHaveLength(1);
    expect(a.rows[0]!.previous_values.city).toBe('Santa Cruz de la Sierra');
    expect(a.rows[0]!.new_values.city).toBe('Montero');
    expect(a.rows[0]!.user_id).toBe(adminId);
  });

  it('desactivar exige motivo, conserva el registro y quita la sucursal del contexto del odontólogo', async () => {
    const b = await newBranch();
    const { user, token } = await newDentist();
    await api(adminToken).put(`/api/users/${user.id}/branches`, { branchIds: [b.id] });
    const branchesOf = async () => (await api(token).get('/api/auth/me')).body.user.branchIds as number[];
    expect(await branchesOf()).toContain(b.id);

    expect((await api(adminToken).post(`/api/branches/${b.id}/deactivate`, {})).status).toBe(400);
    const off = await api(adminToken).post(`/api/branches/${b.id}/deactivate`, { reason: 'Cierre temporal de la sucursal' });
    expect(off.status).toBe(200);
    expect(off.body.isActive).toBe(false);
    expect(await branchesOf()).not.toContain(b.id);

    const inactive = await api(adminToken).get('/api/branches?active=false&limit=200');
    expect(inactive.body.items.map((x: { id: number }) => x.id)).toContain(b.id);

    expect((await api(adminToken).post(`/api/branches/${b.id}/activate`, {})).status).toBe(200);
    expect(await branchesOf()).toContain(b.id);
  });
});

describe('Usuarios y profesionales', () => {
  it('crea un odontólogo con perfil y sucursales y entrega una contraseña temporal una sola vez', async () => {
    const b = await newBranch();
    const n = ++seq;
    const username = `dr.prueba${Date.now().toString(36)}${n}`;
    const res = await api(adminToken).post('/api/users', {
      username,
      email: `${username}@clinica.test`,
      fullName: 'Dra. Prueba',
      roleCode: 'ODONTOLOGO',
      professional: { licenseNumber: 'LIC-001', specialty: 'Endodoncia' },
      branchIds: [b.id],
    });
    expect(res.status).toBe(201);
    const temp = res.body.temporaryPassword as string;
    expect(temp.length).toBeGreaterThanOrEqual(12);
    expect(res.body.user).toMatchObject({ username, roleCode: 'ODONTOLOGO', mustChangePassword: true });
    expect(res.body.user.professional).toMatchObject({ licenseNumber: 'LIC-001', specialty: 'Endodoncia' });
    expect(res.body.user.branches.map((x: { id: number }) => x.id)).toEqual([b.id]);
    expect(JSON.stringify(res.body)).not.toMatch(/password_?hash/i);

    const id = res.body.user.id as number;
    const detail = await api(adminToken).get(`/api/users/${id}`);
    expect(JSON.stringify(detail.body)).not.toContain(temp);

    const first = await login(username, temp);
    expect(first.status).toBe(200);
    expect(first.body.user.mustChangePassword).toBe(true);

    const audit = await owner.query<{ nv: string }>(
      "SELECT new_values::text AS nv FROM audit_logs WHERE action = 'USER_CREATED' AND entity_id = $1",
      [String(id)],
    );
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]!.nv).not.toContain(temp);
  });

  it('rechaza usuarios duplicados, administradores con perfil profesional y datos inválidos', async () => {
    const dentist = await createUser(owner);
    const base = { fullName: 'Otro Usuario', roleCode: 'ODONTOLOGO' };
    const n = ++seq;
    const dupUser = await api(adminToken).post('/api/users', { ...base, username: dentist.username, email: `nuevo${n}@clinica.test` });
    expect(dupUser.status).toBe(409);
    expect(dupUser.body.error).toMatch(/usuario/i);

    const dupMail = await api(adminToken).post('/api/users', { ...base, username: `nuevo${Date.now().toString(36)}${n}`, email: dentist.email.toUpperCase() });
    expect(dupMail.status).toBe(409);
    expect(dupMail.body.error).toMatch(/correo/i);

    const adminConPerfil = await api(adminToken).post('/api/users', {
      username: `adm${Date.now().toString(36)}${n}`,
      email: `adm${n}@clinica.test`,
      fullName: 'Admin',
      roleCode: 'ADMIN_GENERAL',
      professional: { specialty: 'Ortodoncia' },
    });
    expect(adminConPerfil.status).toBe(400);

    expect((await api(adminToken).post('/api/users', { ...base, username: 'AB', email: 'no-es-correo' })).status).toBe(400);
  });

  it('los odontólogos no acceden a la administración de usuarios ni a la auditoría', async () => {
    const { token } = await newDentist();
    expect((await api(token).get('/api/users')).status).toBe(403);
    expect((await api(token).get('/api/audit-logs')).status).toBe(403);
    expect((await api(token).post('/api/users', {})).status).toBe(403);
    expect((await request(app).get('/api/users')).status).toBe(401);
  });

  it('desactivar un usuario corta su sesión y reactivarlo la restablece', async () => {
    const { user, token, res } = await newDentist();
    const cookie = refreshCookieOf(res);

    expect((await api(adminToken).post(`/api/users/${user.id}/deactivate`, {})).status).toBe(400);
    const off = await api(adminToken).post(`/api/users/${user.id}/deactivate`, { reason: 'Baja temporal del profesional' });
    expect(off.status).toBe(200);
    expect(off.body.user.isActive).toBe(false);

    expect((await api(token).get('/api/auth/me')).status).toBe(401);
    expect((await request(app).post('/api/auth/refresh').set('Cookie', cookie)).status).toBe(401);
    expect((await login(user.username, user.password)).status).toBe(401);

    expect((await api(adminToken).post(`/api/users/${user.id}/activate`, {})).status).toBe(200);
    expect((await login(user.username, user.password)).status).toBe(200);

    const self = await api(adminToken).post(`/api/users/${adminId}/deactivate`, { reason: 'intento sobre mí mismo' });
    expect(self.status).toBe(400);
    expect(self.body.code).toBe('SELF_ACTION');
  });

  it('restablecer la contraseña entrega una temporal, revoca sesiones y obliga a cambiarla', async () => {
    const { user, res } = await newDentist();
    const cookie = refreshCookieOf(res);
    const reset = await api(adminToken).post(`/api/users/${user.id}/reset-password`, {});
    expect(reset.status).toBe(200);
    const temp = reset.body.temporaryPassword as string;

    expect((await login(user.username, user.password)).status).toBe(401);
    const again = await login(user.username, temp);
    expect(again.status).toBe(200);
    expect(again.body.user.mustChangePassword).toBe(true);
    expect((await request(app).post('/api/auth/refresh').set('Cookie', cookie)).status).toBe(401);

    const audit = await owner.query<{ n: number; txt: string }>(
      "SELECT count(*)::int AS n, string_agg(coalesce(new_values::text, '') || coalesce(reason, ''), ' ') AS txt FROM audit_logs WHERE action = 'USER_PASSWORD_RESET' AND entity_id = $1",
      [String(user.id)],
    );
    expect(audit.rows[0]!.n).toBe(1);
    expect(audit.rows[0]!.txt).not.toContain(temp);
  });

  it('asignar sucursales reemplaza el conjunto, valida existencia y estado, y queda auditado', async () => {
    const a = await newBranch();
    const b = await newBranch();
    const c = await newBranch();
    const { user } = await newDentist();
    const ids = async () =>
      ((await api(adminToken).get(`/api/users/${user.id}`)).body.user.branches as Array<{ id: number }>).map((x) => x.id);

    expect((await api(adminToken).put(`/api/users/${user.id}/branches`, { branchIds: [a.id, b.id] })).status).toBe(200);
    expect(await ids()).toEqual([a.id, b.id]);
    expect((await api(adminToken).put(`/api/users/${user.id}/branches`, { branchIds: [b.id] })).status).toBe(200);
    expect(await ids()).toEqual([b.id]);

    expect((await api(adminToken).put(`/api/users/${user.id}/branches`, { branchIds: [987654321] })).status).toBe(400);
    await api(adminToken).post(`/api/branches/${c.id}/deactivate`, { reason: 'Sucursal cerrada' });
    expect((await api(adminToken).put(`/api/users/${user.id}/branches`, { branchIds: [c.id] })).status).toBe(400);
    expect(await ids()).toEqual([b.id]);

    const audit = await owner.query<{ previous_values: { branchIds: number[] }; new_values: { branchIds: number[] } }>(
      "SELECT previous_values, new_values FROM audit_logs WHERE action = 'PROFESSIONAL_BRANCHES_SET' AND entity_id = $1 ORDER BY id DESC LIMIT 1",
      [String(user.id)],
    );
    expect(audit.rows[0]!.previous_values.branchIds).toEqual([a.id, b.id]);
    expect(audit.rows[0]!.new_values.branchIds).toEqual([b.id]);
  });

  it('actualiza datos del usuario y del perfil profesional; rechaza correos duplicados', async () => {
    const one = await createUser(owner);
    const two = await createUser(owner);
    const dup = await api(adminToken).patch(`/api/users/${one.id}`, { email: two.email });
    expect(dup.status).toBe(409);

    const ok = await api(adminToken).patch(`/api/users/${one.id}`, { fullName: 'Nombre Actualizado' });
    expect(ok.status).toBe(200);
    expect(ok.body.user.fullName).toBe('Nombre Actualizado');

    const prof = await api(adminToken).patch(`/api/users/${one.id}/professional`, { specialty: 'Ortodoncia', licenseNumber: 'LIC-777' });
    expect(prof.status).toBe(200);
    expect(prof.body.user.professional).toMatchObject({ specialty: 'Ortodoncia', licenseNumber: 'LIC-777' });

    const admin = await createUser(owner, { role: 'ADMIN_GENERAL' });
    expect((await api(adminToken).patch(`/api/users/${admin.id}/professional`, { specialty: 'X' })).status).toBe(400);
  });
});

describe('Consulta de auditoría', () => {
  it('el administrador consulta, filtra y pagina el registro de auditoría', async () => {
    await newBranch();
    const res = await api(adminToken).get('/api/audit-logs?action=BRANCH_CREATED&limit=5');
    expect(res.status).toBe(200);
    expect(res.body.items.length).toBeGreaterThanOrEqual(1);
    expect(res.body.items.length).toBeLessThanOrEqual(5);
    expect(res.body.items.every((x: { action: string }) => x.action === 'BRANCH_CREATED')).toBe(true);
    expect(typeof res.body.total).toBe('number');
    expect(res.body.items[0].userName).toBeTruthy();

    const one = await api(adminToken).get('/api/audit-logs?limit=1');
    expect(one.body.items).toHaveLength(1);
    expect((await api(adminToken).get('/api/audit-logs?limit=1000')).status).toBe(400);
  });
});
