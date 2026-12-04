import type { Request } from 'express';
import { db } from '../db/index.ts';
import { auditLogs } from '../db/schema.ts';

export function getSourceIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

export interface AuditInput {
  userId: number | null;
  branchId?: number | null;
  action: string;
  entityTable: string;
  entityId: string | number;
  sourceIp?: string;
  previousData?: unknown;
  newData?: unknown;
  reason?: string | null;
}

export async function recordAuditLog(
  input: AuditInput,
  tx?: Parameters<Parameters<typeof db.transaction>[0]>[0]
) {
  const executor = tx || db;
  await executor.insert(auditLogs).values({
    userId: input.userId,
    branchId: input.branchId ?? null,
    action: input.action,
    entityTable: input.entityTable,
    entityId: String(input.entityId),
    sourceIp: input.sourceIp ?? null,
    previousData:
      input.previousData !== undefined ? JSON.stringify(input.previousData) : null,
    newData: input.newData !== undefined ? JSON.stringify(input.newData) : null,
    reason: input.reason ?? null,
  });
}
