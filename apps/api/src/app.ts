import express, { type NextFunction, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import type { Pool } from 'pg';
import { createAuthMiddleware, createOriginGuard } from './auth/middleware.js';
import { createAuthRouter } from './auth/routes.js';
import { AuthService } from './auth/service.js';
import type { AuthSettings } from './config.js';

export interface AppOptions {
  pool: Pool;
  settings: AuthSettings;
  loginRateLimit?: { limit: number; windowMs: number };
}

export function createApp(opts: AppOptions) {
  const { pool, settings } = opts;
  const app = express();

  app.disable('x-powered-by');
  if (settings.trustProxy !== false) app.set('trust proxy', settings.trustProxy);
  app.use(helmet());
  app.use(express.json({ limit: '100kb' }));

  app.get('/api/health', async (_req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ ok: true, service: 'odontogest-api' });
    } catch {
      res.status(503).json({ ok: false });
    }
  });

  const rl = opts.loginRateLimit ?? { limit: 20, windowMs: 15 * 60 * 1000 };
  const loginLimiter = rateLimit({
    windowMs: rl.windowMs,
    limit: rl.limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Demasiados intentos. Intente nuevamente más tarde.' },
  });

  const auth = createAuthMiddleware(pool, settings);
  const service = new AuthService(pool, settings);
  app.use(
    '/api/auth',
    createAuthRouter({ settings, service, auth, loginLimiter, originGuard: createOriginGuard(settings) }),
  );

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Recurso no encontrado.' });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const e = err as { type?: string };
    if (e?.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'JSON inválido.' });
      return;
    }
    if (e?.type === 'entity.too.large') {
      res.status(413).json({ error: 'Solicitud demasiado grande.' });
      return;
    }
    console.error('Error no controlado:', err instanceof Error ? err.message : 'desconocido');
    res.status(500).json({ error: 'Error interno del servidor.' });
  });

  return app;
}
