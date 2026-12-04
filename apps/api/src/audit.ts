interface Queryable {
  query(text: string, values?: unknown[]): Promise<unknown>;
}

export interface AuditEntry {
  userId?: number | null;
  action: string;
  entityName: string;
  entityId?: string | number | null;
  branchId?: number | null;
  sourceIp?: string | null;
  userAgent?: string | null;
  previous?: unknown;
  next?: unknown;
  reason?: string | null;
}

// Nunca debe recibir contraseñas ni tokens en previous/next.
export async function recordAudit(db: Queryable, e: AuditEntry): Promise<void> {
  await db.query(
    `INSERT INTO audit_logs
       (user_id, action, entity_name, entity_id, branch_id, source_ip, user_agent, previous_values, new_values, reason)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      e.userId ?? null,
      e.action,
      e.entityName,
      e.entityId == null ? null : String(e.entityId),
      e.branchId ?? null,
      e.sourceIp ?? null,
      e.userAgent ?? null,
      e.previous === undefined ? null : JSON.stringify(e.previous),
      e.next === undefined ? null : JSON.stringify(e.next),
      e.reason ?? null,
    ],
  );
}
