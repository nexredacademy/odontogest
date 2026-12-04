import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { ZodType } from 'zod';
import type { ClientContext } from './auth/service.js';

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

const CONSTRAINT_MESSAGES: Record<string, string> = {
  users_username_uq: 'El nombre de usuario ya está en uso.',
  users_email_uq: 'El correo electrónico ya está registrado.',
  branches_code_uq: 'El código interno de la sucursal ya existe.',
};

type AsyncHandler = (req: Request, res: Response) => Promise<void>;

function handleError(err: unknown, res: Response, next: NextFunction): void {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message, code: err.code });
    return;
  }
  const pg = err as { code?: string; constraint?: string } | null;
  if (pg?.code === '23505') {
    res.status(409).json({
      error: CONSTRAINT_MESSAGES[pg.constraint ?? ''] ?? 'Ya existe un registro con esos datos.',
      code: 'DUPLICATE',
    });
    return;
  }
  if (pg?.code === '23503') {
    res.status(400).json({ error: 'Referencia a un registro inexistente.', code: 'INVALID_REFERENCE' });
    return;
  }
  next(err);
}

export const wrap =
  (fn: AsyncHandler): RequestHandler =>
  (req, res, next) => {
    fn(req, res).catch((err: unknown) => handleError(err, res, next));
  };

export function parseBody<T>(schema: ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) {
    const detail = r.error.issues
      .map((i) => `${i.path.map(String).join('.') || 'solicitud'}: ${i.message}`)
      .join('; ');
    throw new HttpError(400, `Datos inválidos: ${detail}`, 'VALIDATION');
  }
  return r.data;
}

export function parseId(value: unknown): number {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0) throw new HttpError(400, 'Identificador inválido.', 'VALIDATION');
  return n;
}

export function clientContext(req: Request): ClientContext {
  return { ip: req.ip ?? null, userAgent: req.get('user-agent')?.slice(0, 300) ?? null };
}

export function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (m) => `\\${m}`);
}

// Campos que cambiaron entre dos versiones de un registro (para la auditoría).
export function changedFields(before: object, after: object, ignore: string[] = ['updated_at', 'created_at']) {
  const b = before as Record<string, unknown>;
  const a = after as Record<string, unknown>;
  const previous: Record<string, unknown> = {};
  const next: Record<string, unknown> = {};
  for (const key of Object.keys(a)) {
    if (ignore.includes(key)) continue;
    if (JSON.stringify(b[key]) !== JSON.stringify(a[key])) {
      previous[key] = b[key];
      next[key] = a[key];
    }
  }
  return { previous, next, changed: Object.keys(next).length > 0 };
}
