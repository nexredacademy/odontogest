import { Router, type Request } from 'express';
import type { Pool, PoolClient } from 'pg';
import { recordAudit } from '../audit.js';
import type { createAuthMiddleware } from '../auth/middleware.js';
import { withTx } from '../db/tx.js';
import { HttpError, changedFields, clientContext, escapeLike, parseBody, parseId, wrap } from '../http.js';
import { branchCreate, branchUpdate, listParams, optionalReasonBody, reasonBody } from './schemas.js';

type Auth = ReturnType<typeof createAuthMiddleware>;

const COLS =
  'id, internal_code, commercial_name, address, city, department, phone, email, admin_responsible_name, is_active, created_at, updated_at';

const FIELDS: Record<string, string> = {
  internalCode: 'internal_code',
  commercialName: 'commercial_name',
  address: 'address',
  city: 'city',
  department: 'department',
  phone: 'phone',
  email: 'email',
  adminResponsibleName: 'admin_responsible_name',
};

type BranchRow = {
  id: number;
  internal_code: string;
  commercial_name: string;
  address: string;
  city: string;
  department: string;
  phone: string;
  email: string | null;
  admin_responsible_name: string | null;
  is_active: boolean;
  created_at: Date;
  updated_at: Date;
};

export function branchDto(r: BranchRow) {
  return {
    id: r.id,
    internalCode: r.internal_code,
    commercialName: r.commercial_name,
    address: r.address,
    city: r.city,
    department: r.department,
    phone: r.phone,
    email: r.email,
    adminResponsibleName: r.admin_responsible_name,
    isActive: r.is_active,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function createBranchesRouter(pool: Pool, auth: Auth): Router {
  const router = Router();
  const adminOnly = auth.requireRole('ADMIN_GENERAL');
  router.use(auth.requireAuth());

  async function setActive(req: Request, id: number, active: boolean, reason: string | undefined) {
    const ctx = clientContext(req);
    return withTx<BranchRow>(pool, async (c: PoolClient) => {
      const cur = await c.query<BranchRow>(`SELECT ${COLS} FROM branches WHERE id = $1 FOR UPDATE`, [id]);
      const row = cur.rows[0];
      if (!row) throw new HttpError(404, 'Sucursal no encontrada.');
      if (row.is_active === active) return row;
      const upd = await c.query<BranchRow>(`UPDATE branches SET is_active = $2 WHERE id = $1 RETURNING ${COLS}`, [id, active]);
      await recordAudit(c, {
        userId: req.auth!.id,
        action: active ? 'BRANCH_ACTIVATED' : 'BRANCH_DEACTIVATED',
        entityName: 'branches',
        entityId: id,
        branchId: id,
        sourceIp: ctx.ip,
        userAgent: ctx.userAgent,
        previous: { isActive: row.is_active },
        next: { isActive: active },
        reason: reason ?? null,
      });
      return upd.rows[0]!;
    });
  }

  router.get(
    '/',
    wrap(async (req, res) => {
      const p = parseBody(listParams, req.query);
      const where: string[] = [];
      const params: unknown[] = [];
      if (req.auth!.roleCode === 'ODONTOLOGO') {
        params.push(req.auth!.branchIds);
        where.push(`id = ANY($${params.length}::bigint[])`);
      }
      if (p.active !== undefined) {
        params.push(p.active === 'true');
        where.push(`is_active = $${params.length}`);
      }
      if (p.q) {
        params.push(`%${escapeLike(p.q)}%`);
        where.push(`(commercial_name ILIKE $${params.length} OR internal_code ILIKE $${params.length} OR city ILIKE $${params.length})`);
      }
      params.push(p.limit, p.offset);
      const r = await pool.query<BranchRow & { total: number }>(
        `SELECT ${COLS}, count(*) OVER() AS total FROM branches
          ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
          ORDER BY commercial_name, id LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params,
      );
      res.json({ items: r.rows.map(branchDto), total: r.rows[0]?.total ?? 0 });
    }),
  );

  router.get(
    '/:id',
    wrap(async (req, res) => {
      const id = parseId(req.params.id);
      if (req.auth!.roleCode === 'ODONTOLOGO' && !req.auth!.branchIds.includes(id)) {
        throw new HttpError(404, 'Sucursal no encontrada.');
      }
      const r = await pool.query<BranchRow>(`SELECT ${COLS} FROM branches WHERE id = $1`, [id]);
      if (!r.rows[0]) throw new HttpError(404, 'Sucursal no encontrada.');
      res.json(branchDto(r.rows[0]));
    }),
  );

  router.post(
    '/',
    adminOnly,
    wrap(async (req, res) => {
      const b = parseBody(branchCreate, req.body);
      const ctx = clientContext(req);
      const created = await withTx<BranchRow>(pool, async (c) => {
        const r = await c.query<BranchRow>(
          `INSERT INTO branches (internal_code, commercial_name, address, city, department, phone, email, admin_responsible_name)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING ${COLS}`,
          [b.internalCode, b.commercialName, b.address, b.city, b.department, b.phone, b.email ?? null, b.adminResponsibleName ?? null],
        );
        const row = r.rows[0]!;
        await recordAudit(c, {
          userId: req.auth!.id,
          action: 'BRANCH_CREATED',
          entityName: 'branches',
          entityId: row.id,
          branchId: row.id,
          sourceIp: ctx.ip,
          userAgent: ctx.userAgent,
          next: branchDto(row),
        });
        return row;
      });
      res.status(201).json(branchDto(created));
    }),
  );

  router.patch(
    '/:id',
    adminOnly,
    wrap(async (req, res) => {
      const id = parseId(req.params.id);
      const patch = parseBody(branchUpdate, req.body) as Record<string, unknown>;
      const ctx = clientContext(req);
      const after = await withTx<BranchRow>(pool, async (c) => {
        const cur = await c.query<BranchRow>(`SELECT ${COLS} FROM branches WHERE id = $1 FOR UPDATE`, [id]);
        const before = cur.rows[0];
        if (!before) throw new HttpError(404, 'Sucursal no encontrada.');
        const sets: string[] = [];
        const values: unknown[] = [id];
        for (const [key, value] of Object.entries(patch)) {
          const col = FIELDS[key];
          if (!col || value === undefined) continue;
          values.push(value);
          sets.push(`${col} = $${values.length}`);
        }
        if (sets.length === 0) return before;
        const upd = await c.query<BranchRow>(`UPDATE branches SET ${sets.join(', ')} WHERE id = $1 RETURNING ${COLS}`, values);
        const row = upd.rows[0]!;
        const diff = changedFields(before, row);
        if (diff.changed) {
          await recordAudit(c, {
            userId: req.auth!.id,
            action: 'BRANCH_UPDATED',
            entityName: 'branches',
            entityId: id,
            branchId: id,
            sourceIp: ctx.ip,
            userAgent: ctx.userAgent,
            previous: diff.previous,
            next: diff.next,
          });
        }
        return row;
      });
      res.json(branchDto(after));
    }),
  );

  router.post(
    '/:id/deactivate',
    adminOnly,
    wrap(async (req, res) => {
      const id = parseId(req.params.id);
      const { reason } = parseBody(reasonBody, req.body);
      res.json(branchDto(await setActive(req, id, false, reason)));
    }),
  );

  router.post(
    '/:id/activate',
    adminOnly,
    wrap(async (req, res) => {
      const id = parseId(req.params.id);
      const { reason } = parseBody(optionalReasonBody, req.body ?? {});
      res.json(branchDto(await setActive(req, id, true, reason)));
    }),
  );

  return router;
}
