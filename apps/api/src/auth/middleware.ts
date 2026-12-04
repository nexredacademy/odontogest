import type { RequestHandler } from 'express';
import type { Pool } from 'pg';
import type { AuthSettings } from '../config.js';
import { verifyAccessToken } from './tokens.js';
import { loadAuthUser, type RoleCode } from './users.js';

export function createAuthMiddleware(pool: Pool, settings: AuthSettings) {
  function requireAuth(opts: { allowPasswordChange?: boolean } = {}): RequestHandler {
    return async (req, res, next) => {
      try {
        const header = req.headers.authorization;
        if (!header || !header.startsWith('Bearer ')) {
          res.status(401).json({ error: 'No autenticado.' });
          return;
        }
        let userId: number;
        try {
          ({ userId } = await verifyAccessToken(settings, header.slice(7).trim()));
        } catch {
          res.status(401).json({ error: 'Sesión inválida o expirada.' });
          return;
        }
        const user = await loadAuthUser(pool, userId);
        if (!user) {
          res.status(401).json({ error: 'Sesión inválida o expirada.' });
          return;
        }
        if (user.mustChangePassword && !opts.allowPasswordChange) {
          res.status(403).json({ error: 'Debe cambiar su contraseña antes de continuar.', code: 'PASSWORD_CHANGE_REQUIRED' });
          return;
        }
        req.auth = user;
        next();
      } catch (err) {
        next(err);
      }
    };
  }

  function requireRole(...roles: RoleCode[]): RequestHandler {
    return (req, res, next) => {
      if (!req.auth) {
        res.status(401).json({ error: 'No autenticado.' });
        return;
      }
      if (!roles.includes(req.auth.roleCode)) {
        res.status(403).json({ error: 'Acceso denegado: permisos insuficientes.' });
        return;
      }
      next();
    };
  }

  return { requireAuth, requireRole };
}

// Protección adicional para endpoints que usan cookie: si el navegador envía Origin, debe ser conocido.
export function createOriginGuard(settings: AuthSettings): RequestHandler {
  return (req, res, next) => {
    const origin = req.get('origin');
    if (!origin) {
      next();
      return;
    }
    const self = `${req.protocol}://${req.get('host')}`;
    if (origin === self || settings.allowedOrigins.includes(origin)) {
      next();
      return;
    }
    res.status(403).json({ error: 'Origen no permitido.' });
  };
}
