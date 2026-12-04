import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Mock the PostgreSQL Drizzle client so route RBAC & immutability tests never touch or pollute Cloud SQL
const mockQueryResults: Array<any[]> = [];

function nextResult() {
  return mockQueryResults.shift() ?? [];
}

function makeChain() {
  const chain: any = {
    from: () => chain,
    innerJoin: () => chain,
    leftJoin: () => chain,
    where: () => chain,
    orderBy: () => chain,
    limit: () => Promise.resolve(nextResult()),
    set: () => chain,
    values: () => chain,
    returning: () => Promise.resolve(nextResult()),
    then: (resolve: (val: any) => void) => Promise.resolve(nextResult()).then(resolve),
  };
  return chain;
}

vi.mock('../db/index.ts', () => ({
  pool: { end: vi.fn() },
  db: {
    select: () => makeChain(),
    insert: () => makeChain(),
    update: () => makeChain(),
    transaction: async (fn: any) => fn({ select: () => makeChain(), insert: () => makeChain(), update: () => makeChain() }),
  },
}));

import { createApp } from '../../server.ts';
import { setTokenVerifierForTest } from '../server/middleware/auth.ts';

describe('ODONTOGEST — Seguridad RBAC API y Protección del Administrador Principal', () => {
  const app = createApp();

  beforeAll(() => {
    setTokenVerifierForTest(async (token) => {
      if (token === 'token-dentist') {
        return { uid: 'uid-dentist', email: 'odontologo@clinica.bo', name: 'Dr. Quispe' };
      }
      if (token === 'token-secondary-admin') {
        return { uid: 'uid-sec-admin', email: 'admin2@clinica.bo', name: 'Admin Secundario' };
      }
      throw new Error('Token inválido');
    });
  });

  afterAll(() => {
    setTokenVerifierForTest(null);
  });

  beforeEach(() => {
    mockQueryResults.length = 0;
  });

  it('rechaza peticiones sin token Bearer con HTTP 401', async () => {
    const res = await request(app).get('/api/patients');
    expect(res.status).toBe(401);

    const resFin = await request(app).patch('/api/discounts/1/authorize').send({ decision: 'APPROVED' });
    expect(resFin.status).toBe(401);
  });

  it('bloquea al Odontólogo en rutas administrativas exclusivas con HTTP 403', async () => {
    const dentistUserRow = {
      user: {
        id: 2,
        uid: 'uid-dentist',
        email: 'odontologo@clinica.bo',
        displayName: 'Dr. Quispe',
        roleId: 2,
        isPrimaryAdmin: false,
        isActive: true,
      },
      roleCode: 'ODONTOLOGO',
      roleName: 'Odontólogo',
    };
    const dentistProf = [{ id: 10, userId: 2, isActive: true }];
    const dentistBranches = [{ branchId: 1 }];

    // Test GET /api/users -> 403
    mockQueryResults.push([dentistUserRow], dentistProf, dentistBranches);
    const usersRes = await request(app)
      .get('/api/users')
      .set('Authorization', 'Bearer token-dentist');
    expect(usersRes.status).toBe(403);

    // Test PATCH /api/discounts/1/authorize -> 403
    mockQueryResults.push([dentistUserRow], dentistProf, dentistBranches);
    const discRes = await request(app)
      .patch('/api/discounts/1/authorize')
      .set('Authorization', 'Bearer token-dentist')
      .send({ decision: 'APPROVED' });
    expect(discRes.status).toBe(403);

    // Test POST /api/payments/1/reverse -> 403
    mockQueryResults.push([dentistUserRow], dentistProf, dentistBranches);
    const revRes = await request(app)
      .post('/api/payments/1/reverse')
      .set('Authorization', 'Bearer token-dentist')
      .send({ reversalReason: 'Motivo de prueba' });
    expect(revRes.status).toBe(403);

    // Test GET /api/audit-logs -> 403
    mockQueryResults.push([dentistUserRow], dentistProf, dentistBranches);
    const auditRes = await request(app)
      .get('/api/audit-logs')
      .set('Authorization', 'Bearer token-dentist');
    expect(auditRes.status).toBe(403);
  });

  it('impide que un Odontólogo acceda a un paciente no asignado (aislamiento horizontal 403)', async () => {
    const dentistUserRow = {
      user: {
        id: 2,
        uid: 'uid-dentist',
        email: 'odontologo@clinica.bo',
        displayName: 'Dr. Quispe',
        roleId: 2,
        isPrimaryAdmin: false,
        isActive: true,
      },
      roleCode: 'ODONTOLOGO',
      roleName: 'Odontólogo',
    };
    // 1. user lookup, 2. prof lookup, 3. branch lookup, 4. patient_assignments lookup (empty = unassigned)
    mockQueryResults.push([dentistUserRow], [{ id: 10, userId: 2, isActive: true }], [{ branchId: 1 }], []);

    const res = await request(app)
      .get('/api/patients/999')
      .set('Authorization', 'Bearer token-dentist');

    expect(res.status).toBe(403);
    expect(res.body.error).toContain('no está asignado');
  });

  it('protege al Administrador Principal contra cualquier modificación o eliminación incluso por otro Administrador (403)', async () => {
    const secondaryAdminRow = {
      user: {
        id: 5,
        uid: 'uid-sec-admin',
        email: 'admin2@clinica.bo',
        displayName: 'Admin Secundario',
        roleId: 1,
        isPrimaryAdmin: false,
        isActive: true,
      },
      roleCode: 'ADMIN_GENERAL',
      roleName: 'Administrador General',
    };
    const primaryAdminTarget = {
      user: {
        id: 1,
        uid: 'uid-primary',
        email: 'principal@clinica.bo',
        displayName: 'Fundador',
        roleId: 1,
        isPrimaryAdmin: true,
        isActive: true,
      },
      roleCode: 'ADMIN_GENERAL',
    };

    // PATCH attempt by secondary admin on primary admin
    mockQueryResults.push([secondaryAdminRow], [], [primaryAdminTarget]);
    const patchRes = await request(app)
      .patch('/api/users/1')
      .set('Authorization', 'Bearer token-secondary-admin')
      .send({ roleCode: 'ODONTOLOGO', isActive: false });
    expect(patchRes.status).toBe(403);
    expect(patchRes.body.error).toContain('Administrador Principal es inmutable');

    // DELETE attempt by secondary admin on primary admin
    mockQueryResults.push([secondaryAdminRow], [], [primaryAdminTarget.user]);
    const delRes = await request(app)
      .delete('/api/users/1')
      .set('Authorization', 'Bearer token-secondary-admin');
    expect(delRes.status).toBe(403);
    expect(delRes.body.error).toContain('Administrador Principal es inmutable');
  });

  it('prohíbe la eliminación física de pagos confirmados (HTTP 403)', async () => {
    const secondaryAdminRow = {
      user: {
        id: 5,
        uid: 'uid-sec-admin',
        email: 'admin2@clinica.bo',
        displayName: 'Admin Secundario',
        roleId: 1,
        isPrimaryAdmin: false,
        isActive: true,
      },
      roleCode: 'ADMIN_GENERAL',
      roleName: 'Administrador General',
    };
    mockQueryResults.push([secondaryAdminRow], []);

    const res = await request(app)
      .delete('/api/payments/42')
      .set('Authorization', 'Bearer token-secondary-admin');
    expect(res.status).toBe(403);
    expect(res.body.error).toContain('no pueden eliminarse');
  });
});
