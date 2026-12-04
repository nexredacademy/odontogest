import { Router } from 'express';
import type { Pool, PoolClient } from 'pg';
import { recordAudit } from '../audit.js';
import type { createAuthMiddleware } from '../auth/middleware.js';
import { hashPassword } from '../auth/password.js';
import { generateTemporaryPassword } from '../auth/temporaryPassword.js';
import type { RoleCode } from '../auth/users.js';
import { withTx } from '../db/tx.js';
import { HttpError, changedFields, clientContext, escapeLike, parseBody, parseId, wrap } from '../http.js';
import {
  branchIdsBody,
  optionalReasonBody,
  professionalUpdate,
  reasonBody,
  userCreate,
  userListParams,
  userUpdate,
} from './schemas.js';

type Auth = ReturnType<typeof createAuthMiddleware>;

type DetailRow = {
  id: number;
  username: string;
  email: string;
  full_name: string;
  is_active: boolean;
  must_change_password: boolean;
  last_login_at: Date | null;
  created_at: Date;
  role_code: RoleCode;
  professional_id: number | null;
  license_number: string | null;
  specialty: string | null;
  prof_phone: string | null;
  professional_active: boolean | null;
};

export async function fetchUserDetail(pool: Pool, id: number) {
  const r = await pool.query<DetailRow>(
    `SELECT u.id, u.username, u.email, u.full_name, u.is_active, u.must_change_password, u.last_login_at, u.created_at,
            ro.code AS role_code,
            p.id AS professional_id, p.license_number, p.specialty, p.phone AS prof_phone, p.is_active AS professional_active
       FROM users u
       JOIN roles ro ON ro.id = u.role_id
       LEFT JOIN professionals p ON p.user_id = u.id
      WHERE u.id = $1 AND u.deleted_at IS NULL`,
    [id],
  );
  const row = r.rows[0];
  if (!row) return null;
  let branches: Array<{ id: number; internalCode: string; commercialName: string; isActive: boolean }> = [];
  if (row.professional_id !== null) {
    const b = await pool.query<{ id: number; internal_code: string; commercial_name: string; is_active: boolean }>(
      `SELECT br.id, br.internal_code, br.commercial_name, br.is_active
         FROM professional_branches pb JOIN branches br ON br.id = pb.branch_id
        WHERE pb.professional_id = $1 AND pb.is_active ORDER BY br.id`,
      [row.professional_id],
    );
    branches = b.rows.map((x) => ({
      id: x.id,
      internalCode: x.internal_code,
      commercialName: x.commercial_name,
      isActive: x.is_active,
    }));
  }
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    fullName: row.full_name,
    roleCode: row.role_code,
    isActive: row.is_active,
    mustChangePassword: row.must_change_password,
    lastLoginAt: row.last_login_at,
    createdAt: row.created_at,
    professional:
      row.professional_id === null
        ? null
        : {
            id: row.professional_id,
            licenseNumber: row.license_number,
            specialty: row.specialty,
            phone: row.prof_phone,
            isActive: row.professional_active,
          },
    branches,
  };
}

// Reemplaza el conjunto de sucursales activas de un profesional (valida existencia y estado).
async function setBranches(c: PoolClient, professionalId: number, branchIds: number[]) {
  const ids = [...new Set(branchIds)].sort((a, b) => a - b);
  if (ids.length > 0) {
    const ok = await c.query<{ id: number }>('SELECT id FROM branches WHERE id = ANY($1::bigint[]) AND is_active', [ids]);
    if (ok.rows.length !== ids.length) {
      throw new HttpError(400, 'Alguna sucursal no existe o está inactiva.', 'INVALID_BRANCH');
    }
  }
  const prev = await c.query<{ branch_id: number }>(
    'SELECT branch_id FROM professional_branches WHERE professional_id = $1 AND is_active ORDER BY branch_id',
    [professionalId],
  );
  for (const branchId of ids) {
    await c.query(
      `INSERT INTO professional_branches (professional_id, branch_id) VALUES ($1, $2)
       ON CONFLICT (professional_id, branch_id) DO UPDATE
         SET is_active = true,
             assigned_at = CASE WHEN professional_branches.is_active THEN professional_branches.assigned_at ELSE now() END`,
      [professionalId, branchId],
    );
  }
  await c.query(
    'UPDATE professional_branches SET is_active = false WHERE professional_id = $1 AND is_active AND NOT (branch_id = ANY($2::bigint[]))',
    [professionalId, ids],
  );
  return { previous: prev.rows.map((r) => r.branch_id), next: ids };
}

export function createUsersRouter(pool: Pool, auth: Auth): Router {
  const router = Router();
  router.use(auth.requireAuth(), auth.requireRole('ADMIN_GENERAL'));

  router.get(
    '/',
    wrap(async (req, res) => {
      const p = parseBody(userListParams, req.query);
      const where: string[] = ['u.deleted_at IS NULL'];
      const params: unknown[] = [];
      if (p.role) {
        params.push(p.role);
        where.push(`ro.code = $${params.length}`);
      }
      if (p.active !== undefined) {
        params.push(p.active === 'true');
        where.push(`u.is_active = $${params.length}`);
      }
      if (p.q) {
        params.push(`%${escapeLike(p.q)}%`);
        where.push(`(u.username ILIKE $${params.length} OR u.email ILIKE $${params.length} OR u.full_name ILIKE $${params.length})`);
      }
      params.push(p.limit, p.offset);
      const r = await pool.query<{
        id: number;
        username: string;
        email: string;
        full_name: string;
        is_active: boolean;
        last_login_at: Date | null;
        role_code: RoleCode;
        total: number;
      }>(
        `SELECT u.id, u.username, u.email, u.full_name, u.is_active, u.last_login_at, ro.code AS role_code,
                count(*) OVER() AS total
           FROM users u JOIN roles ro ON ro.id = u.role_id
          WHERE ${where.join(' AND ')}
          ORDER BY u.id LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params,
      );
      res.json({
        items: r.rows.map((u) => ({
          id: u.id,
          username: u.username,
          email: u.email,
          fullName: u.full_name,
          roleCode: u.role_code,
          isActive: u.is_active,
          lastLoginAt: u.last_login_at,
        })),
        total: r.rows[0]?.total ?? 0,
      });
    }),
  );

  router.get(
    '/:id',
    wrap(async (req, res) => {
      const user = await fetchUserDetail(pool, parseId(req.params.id));
      if (!user) throw new HttpError(404, 'Usuario no encontrado.');
      res.json({ user });
    }),
  );

  router.post(
    '/',
    wrap(async (req, res) => {
      const body = parseBody(userCreate, req.body);
      const branchIds = [...new Set(body.branchIds ?? [])];
      if (body.roleCode === 'ADMIN_GENERAL' && (body.professional || branchIds.length > 0)) {
        throw new HttpError(400, 'Un administrador no lleva perfil profesional ni sucursales.', 'VALIDATION');
      }
      const temporaryPassword = generateTemporaryPassword(body.username);
      const passwordHash = await hashPassword(temporaryPassword);
      const ctx = clientContext(req);

      const userId = await withTx<number>(pool, async (c) => {
        const u = await c.query<{ id: number }>(
          `INSERT INTO users (role_id, username, email, password_hash, full_name, must_change_password)
           VALUES ($1, $2, $3, $4, $5, true) RETURNING id`,
          [body.roleCode === 'ADMIN_GENERAL' ? 1 : 2, body.username, body.email, passwordHash, body.fullName],
        );
        const id = u.rows[0]!.id;
        if (body.roleCode === 'ODONTOLOGO') {
          const p = await c.query<{ id: number }>(
            `INSERT INTO professionals (user_id, license_number, specialty, phone)
             VALUES ($1, $2, COALESCE($3::text, 'Odontología general'), $4) RETURNING id`,
            [id, body.professional?.licenseNumber ?? null, body.professional?.specialty ?? null, body.professional?.phone ?? null],
          );
          if (branchIds.length > 0) await setBranches(c, p.rows[0]!.id, branchIds);
        }
        await recordAudit(c, {
          userId: req.auth!.id,
          action: 'USER_CREATED',
          entityName: 'users',
          entityId: id,
          sourceIp: ctx.ip,
          userAgent: ctx.userAgent,
          next: {
            username: body.username,
            email: body.email,
            fullName: body.fullName,
            roleCode: body.roleCode,
            professional: body.professional ?? null,
            branchIds,
          },
          reason: 'Alta de usuario por administrador',
        });
        return id;
      });

      res.status(201).json({ user: await fetchUserDetail(pool, userId), temporaryPassword });
    }),
  );

  router.patch(
    '/:id',
    wrap(async (req, res) => {
      const id = parseId(req.params.id);
      const patch = parseBody(userUpdate, req.body);
      const ctx = clientContext(req);
      await withTx<void>(pool, async (c) => {
        const cur = await c.query<{ id: number; email: string; full_name: string }>(
          'SELECT id, email, full_name FROM users WHERE id = $1 AND deleted_at IS NULL FOR UPDATE',
          [id],
        );
        const before = cur.rows[0];
        if (!before) throw new HttpError(404, 'Usuario no encontrado.');
        const upd = await c.query<{ id: number; email: string; full_name: string }>(
          'UPDATE users SET full_name = COALESCE($2::text, full_name), email = COALESCE($3::text, email) WHERE id = $1 RETURNING id, email, full_name',
          [id, patch.fullName ?? null, patch.email ?? null],
        );
        const diff = changedFields(before, upd.rows[0]!);
        if (diff.changed) {
          await recordAudit(c, {
            userId: req.auth!.id,
            action: 'USER_UPDATED',
            entityName: 'users',
            entityId: id,
            sourceIp: ctx.ip,
            userAgent: ctx.userAgent,
            previous: diff.previous,
            next: diff.next,
          });
        }
      });
      res.json({ user: await fetchUserDetail(pool, id) });
    }),
  );

  router.patch(
    '/:id/professional',
    wrap(async (req, res) => {
      const id = parseId(req.params.id);
      const patch = parseBody(professionalUpdate, req.body);
      const ctx = clientContext(req);
      type ProfRow = { license_number: string | null; specialty: string; phone: string | null };
      await withTx<void>(pool, async (c) => {
        const cur = await c.query<ProfRow>(
          'SELECT license_number, specialty, phone FROM professionals WHERE user_id = $1 FOR UPDATE',
          [id],
        );
        const before = cur.rows[0];
        if (!before) throw new HttpError(400, 'El usuario no tiene perfil profesional.', 'NO_PROFESSIONAL');
        const next = {
          license_number: patch.licenseNumber !== undefined ? patch.licenseNumber : before.license_number,
          specialty: patch.specialty ?? before.specialty,
          phone: patch.phone !== undefined ? patch.phone : before.phone,
        };
        await c.query('UPDATE professionals SET license_number = $2, specialty = $3, phone = $4 WHERE user_id = $1', [
          id,
          next.license_number,
          next.specialty,
          next.phone,
        ]);
        const diff = changedFields(before, next);
        if (diff.changed) {
          await recordAudit(c, {
            userId: req.auth!.id,
            action: 'PROFESSIONAL_UPDATED',
            entityName: 'users',
            entityId: id,
            sourceIp: ctx.ip,
            userAgent: ctx.userAgent,
            previous: diff.previous,
            next: diff.next,
          });
        }
      });
      res.json({ user: await fetchUserDetail(pool, id) });
    }),
  );

  router.put(
    '/:id/branches',
    wrap(async (req, res) => {
      const id = parseId(req.params.id);
      const { branchIds } = parseBody(branchIdsBody, req.body);
      const ctx = clientContext(req);
      await withTx<void>(pool, async (c) => {
        const p = await c.query<{ id: number }>('SELECT id FROM professionals WHERE user_id = $1 FOR UPDATE', [id]);
        if (!p.rows[0]) throw new HttpError(400, 'El usuario no tiene perfil profesional.', 'NO_PROFESSIONAL');
        const { previous, next } = await setBranches(c, p.rows[0].id, branchIds);
        await recordAudit(c, {
          userId: req.auth!.id,
          action: 'PROFESSIONAL_BRANCHES_SET',
          entityName: 'users',
          entityId: id,
          sourceIp: ctx.ip,
          userAgent: ctx.userAgent,
          previous: { branchIds: previous },
          next: { branchIds: next },
        });
      });
      res.json({ user: await fetchUserDetail(pool, id) });
    }),
  );

  router.post(
    '/:id/deactivate',
    wrap(async (req, res) => {
      const id = parseId(req.params.id);
      const { reason } = parseBody(reasonBody, req.body);
      if (id === req.auth!.id) throw new HttpError(400, 'No puede desactivar su propio usuario.', 'SELF_ACTION');
      const ctx = clientContext(req);
      await withTx<void>(pool, async (c) => {
        const u = await c.query<{ is_active: boolean; role_id: number }>(
          'SELECT is_active, role_id FROM users WHERE id = $1 AND deleted_at IS NULL FOR UPDATE',
          [id],
        );
        const row = u.rows[0];
        if (!row) throw new HttpError(404, 'Usuario no encontrado.');
        if (!row.is_active) return;
        if (row.role_id === 1) {
          const admins = await c.query<{ id: number }>(
            'SELECT id FROM users WHERE role_id = 1 AND is_active AND deleted_at IS NULL ORDER BY id FOR UPDATE',
          );
          if (!admins.rows.some((a) => a.id !== id)) {
            throw new HttpError(409, 'Debe existir al menos un administrador activo.', 'LAST_ADMIN');
          }
        }
        await c.query('UPDATE users SET is_active = false WHERE id = $1', [id]);
        await c.query('UPDATE professionals SET is_active = false WHERE user_id = $1', [id]);
        await c.query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [id]);
        await recordAudit(c, {
          userId: req.auth!.id,
          action: 'USER_DEACTIVATED',
          entityName: 'users',
          entityId: id,
          sourceIp: ctx.ip,
          userAgent: ctx.userAgent,
          previous: { isActive: true },
          next: { isActive: false },
          reason,
        });
      });
      res.json({ user: await fetchUserDetail(pool, id) });
    }),
  );

  router.post(
    '/:id/activate',
    wrap(async (req, res) => {
      const id = parseId(req.params.id);
      const { reason } = parseBody(optionalReasonBody, req.body ?? {});
      const ctx = clientContext(req);
      await withTx<void>(pool, async (c) => {
        const u = await c.query<{ is_active: boolean }>(
          'SELECT is_active FROM users WHERE id = $1 AND deleted_at IS NULL FOR UPDATE',
          [id],
        );
        if (!u.rows[0]) throw new HttpError(404, 'Usuario no encontrado.');
        if (u.rows[0].is_active) return;
        await c.query('UPDATE users SET is_active = true, failed_login_count = 0, locked_until = NULL WHERE id = $1', [id]);
        await c.query('UPDATE professionals SET is_active = true WHERE user_id = $1', [id]);
        await recordAudit(c, {
          userId: req.auth!.id,
          action: 'USER_ACTIVATED',
          entityName: 'users',
          entityId: id,
          sourceIp: ctx.ip,
          userAgent: ctx.userAgent,
          previous: { isActive: false },
          next: { isActive: true },
          reason: reason ?? null,
        });
      });
      res.json({ user: await fetchUserDetail(pool, id) });
    }),
  );

  router.post(
    '/:id/reset-password',
    wrap(async (req, res) => {
      const id = parseId(req.params.id);
      const { reason } = parseBody(optionalReasonBody, req.body ?? {});
      if (id === req.auth!.id) {
        throw new HttpError(400, 'Para cambiar su propia contraseña use el cambio de contraseña.', 'SELF_ACTION');
      }
      const target = await fetchUserDetail(pool, id);
      if (!target) throw new HttpError(404, 'Usuario no encontrado.');
      const temporaryPassword = generateTemporaryPassword(target.username);
      const passwordHash = await hashPassword(temporaryPassword);
      const ctx = clientContext(req);
      await withTx<void>(pool, async (c) => {
        await c.query(
          'UPDATE users SET password_hash = $2, must_change_password = true, failed_login_count = 0, locked_until = NULL WHERE id = $1',
          [id, passwordHash],
        );
        await c.query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [id]);
        await recordAudit(c, {
          userId: req.auth!.id,
          action: 'USER_PASSWORD_RESET',
          entityName: 'users',
          entityId: id,
          sourceIp: ctx.ip,
          userAgent: ctx.userAgent,
          reason: reason ?? 'Restablecimiento de contraseña por administrador',
        });
      });
      res.json({ temporaryPassword });
    }),
  );

  return router;
}
