import { Router } from 'express';
import type { Pool } from 'pg';
import type { createAuthMiddleware } from '../auth/middleware.js';
import { parseBody, wrap } from '../http.js';
import { auditParams } from './schemas.js';

type Auth = ReturnType<typeof createAuthMiddleware>;

export function createAuditLogsRouter(pool: Pool, auth: Auth): Router {
  const router = Router();
  router.use(auth.requireAuth(), auth.requireRole('ADMIN_GENERAL'));

  router.get(
    '/',
    wrap(async (req, res) => {
      const p = parseBody(auditParams, req.query);
      const where: string[] = [];
      const params: unknown[] = [];
      const add = (sql: (n: number) => string, value: unknown) => {
        params.push(value);
        where.push(sql(params.length));
      };
      if (p.entityName) add((n) => `a.entity_name = $${n}`, p.entityName);
      if (p.entityId) add((n) => `a.entity_id = $${n}`, p.entityId);
      if (p.userId) add((n) => `a.user_id = $${n}`, p.userId);
      if (p.action) add((n) => `a.action = $${n}`, p.action);
      if (p.from) add((n) => `a.created_at >= $${n}`, p.from);
      if (p.to) add((n) => `a.created_at <= $${n}`, p.to);
      params.push(p.limit, p.offset);

      const r = await pool.query<{
        id: number;
        user_id: number | null;
        user_name: string | null;
        action: string;
        entity_name: string;
        entity_id: string | null;
        branch_id: number | null;
        source_ip: string | null;
        previous_values: unknown;
        new_values: unknown;
        reason: string | null;
        created_at: Date;
        total: number;
      }>(
        `SELECT a.id, a.user_id, u.full_name AS user_name, a.action, a.entity_name, a.entity_id, a.branch_id,
                a.source_ip, a.previous_values, a.new_values, a.reason, a.created_at, count(*) OVER() AS total
           FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id
          ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
          ORDER BY a.id DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params,
      );
      res.json({
        items: r.rows.map((a) => ({
          id: a.id,
          userId: a.user_id,
          userName: a.user_name,
          action: a.action,
          entityName: a.entity_name,
          entityId: a.entity_id,
          branchId: a.branch_id,
          sourceIp: a.source_ip,
          previousValues: a.previous_values,
          newValues: a.new_values,
          reason: a.reason,
          createdAt: a.created_at,
        })),
        total: r.rows[0]?.total ?? 0,
      });
    }),
  );

  return router;
}
