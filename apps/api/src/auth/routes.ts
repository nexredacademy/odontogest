import { Router, type Request, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import type { AuthSettings } from '../config.js';
import type { createAuthMiddleware } from './middleware.js';
import type { AuthService, ClientContext } from './service.js';

const COOKIE_NAME = 'odg_rt';

const loginSchema = z.object({
  identifier: z.string().min(1).max(254),
  password: z.string().min(1).max(256),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(256),
  newPassword: z.string().min(1).max(256),
});

type AsyncHandler = (req: Request, res: Response) => Promise<void>;

const wrap =
  (fn: AsyncHandler): RequestHandler =>
  (req, res, next) => {
    fn(req, res).catch(next);
  };

function clientContext(req: Request): ClientContext {
  return { ip: req.ip ?? null, userAgent: req.get('user-agent')?.slice(0, 300) ?? null };
}

function readCookie(req: Request, name: string): string | null {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) {
      try {
        return decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

function cookieBase(settings: AuthSettings) {
  return { httpOnly: true, secure: settings.cookieSecure, sameSite: 'strict' as const, path: '/api/auth' };
}

function setRefreshCookie(res: Response, settings: AuthSettings, token: string): void {
  res.cookie(COOKIE_NAME, token, { ...cookieBase(settings), maxAge: settings.refreshTtlDays * 86_400_000 });
}

function clearRefreshCookie(res: Response, settings: AuthSettings): void {
  res.clearCookie(COOKIE_NAME, cookieBase(settings));
}

export function createAuthRouter(deps: {
  settings: AuthSettings;
  service: AuthService;
  auth: ReturnType<typeof createAuthMiddleware>;
  loginLimiter: RequestHandler;
  originGuard: RequestHandler;
}): Router {
  const { settings, service, auth, loginLimiter, originGuard } = deps;
  const router = Router();

  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.post(
    '/login',
    loginLimiter,
    wrap(async (req, res) => {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Debe indicar usuario y contraseña.' });
        return;
      }
      const result = await service.login(parsed.data.identifier, parsed.data.password, clientContext(req));
      if (result.kind === 'locked') {
        res.status(423).json({ error: 'Cuenta bloqueada temporalmente por intentos fallidos. Intente más tarde.' });
        return;
      }
      if (result.kind === 'invalid') {
        res.status(401).json({ error: 'Credenciales inválidas.' });
        return;
      }
      setRefreshCookie(res, settings, result.refreshToken);
      res.json({ accessToken: result.accessToken, expiresIn: result.expiresIn, user: result.user });
    }),
  );

  router.post(
    '/refresh',
    originGuard,
    wrap(async (req, res) => {
      const raw = readCookie(req, COOKIE_NAME);
      if (!raw) {
        res.status(401).json({ error: 'Sesión no válida.' });
        return;
      }
      const result = await service.refresh(raw, clientContext(req));
      if (result.kind === 'retry') {
        // Otra pestaña ya renovó la sesión hace instantes: reintentar con la cookie nueva.
        res.status(409).json({ error: 'Sesión renovada en paralelo, reintente.', code: 'REFRESH_RETRY' });
        return;
      }
      if (result.kind === 'invalid') {
        clearRefreshCookie(res, settings);
        res.status(401).json({ error: 'Sesión no válida.' });
        return;
      }
      setRefreshCookie(res, settings, result.refreshToken);
      res.json({ accessToken: result.accessToken, expiresIn: result.expiresIn, user: result.user });
    }),
  );

  router.post(
    '/logout',
    originGuard,
    wrap(async (req, res) => {
      const raw = readCookie(req, COOKIE_NAME);
      if (raw) await service.logout(raw, clientContext(req));
      clearRefreshCookie(res, settings);
      res.status(204).end();
    }),
  );

  router.get('/me', auth.requireAuth({ allowPasswordChange: true }), (req, res) => {
    res.json({ user: req.auth });
  });

  router.post(
    '/change-password',
    loginLimiter,
    auth.requireAuth({ allowPasswordChange: true }),
    wrap(async (req, res) => {
      const parsed = changePasswordSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Debe indicar la contraseña actual y la nueva.' });
        return;
      }
      const result = await service.changePassword(
        req.auth!,
        parsed.data.currentPassword,
        parsed.data.newPassword,
        clientContext(req),
      );
      if (result === 'ok') {
        clearRefreshCookie(res, settings);
        res.status(204).end();
        return;
      }
      if (result === 'invalid_current') {
        res.status(400).json({ error: 'La contraseña actual no es correcta.', code: 'INVALID_CURRENT_PASSWORD' });
        return;
      }
      if (result === 'same_password') {
        res.status(400).json({ error: 'La nueva contraseña debe ser distinta de la actual.', code: 'WEAK_PASSWORD' });
        return;
      }
      res.status(400).json({ error: result.policy, code: 'WEAK_PASSWORD' });
    }),
  );

  return router;
}
