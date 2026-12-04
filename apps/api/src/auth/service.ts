import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { recordAudit } from '../audit.js';
import type { AuthSettings } from '../config.js';
import { withTx } from '../db/tx.js';
import { hashPassword, validatePasswordPolicy, verifyDummy, verifyPassword } from './password.js';
import { hashToken, newRefreshToken, signAccessToken } from './tokens.js';
import { loadAuthUser, type AuthUser } from './users.js';

export interface ClientContext {
  ip: string | null;
  userAgent: string | null;
}

export type LoginResult =
  | { kind: 'ok'; accessToken: string; expiresIn: number; refreshToken: string; user: AuthUser }
  | { kind: 'invalid' }
  | { kind: 'locked' };

export type RefreshResult =
  | { kind: 'ok'; accessToken: string; expiresIn: number; refreshToken: string; user: AuthUser }
  | { kind: 'invalid' }
  | { kind: 'retry' };

export type ChangePasswordResult = 'ok' | 'invalid_current' | 'same_password' | { policy: string };

type RefreshOutcome = { kind: 'invalid' } | { kind: 'retry' } | { kind: 'rotated'; user: AuthUser; raw: string };

export class AuthService {
  constructor(
    private readonly pool: Pool,
    private readonly settings: AuthSettings,
  ) {}

  private async issueRefreshToken(
    c: PoolClient,
    userId: number,
    familyId: string,
    ctx: ClientContext,
  ): Promise<{ raw: string; id: string }> {
    const t = newRefreshToken();
    const r = await c.query<{ id: string }>(
      `INSERT INTO refresh_tokens (user_id, family_id, token_hash, expires_at, source_ip, user_agent)
       VALUES ($1, $2, $3, now() + make_interval(days => $4::int), $5, $6)
       RETURNING id`,
      [userId, familyId, t.hash, this.settings.refreshTtlDays, ctx.ip, ctx.userAgent],
    );
    return { raw: t.raw, id: r.rows[0]!.id };
  }

  private async registerFailure(userId: number, ctx: ClientContext): Promise<void> {
    await withTx<void>(this.pool, async (c) => {
      const r = await c.query<{ fails: number; expired: boolean }>(
        `SELECT failed_login_count AS fails,
                (locked_until IS NOT NULL AND locked_until <= now()) AS expired
           FROM users WHERE id = $1 FOR UPDATE`,
        [userId],
      );
      const row = r.rows[0];
      if (!row) return;
      const fails = row.expired ? 1 : row.fails + 1;
      const lock = fails >= this.settings.maxFailedLogins;
      await c.query(
        `UPDATE users
            SET failed_login_count = $2,
                locked_until = CASE WHEN $3::boolean THEN now() + make_interval(mins => $4::int) ELSE NULL END
          WHERE id = $1`,
        [userId, fails, lock, this.settings.lockMinutes],
      );
      await recordAudit(c, {
        userId,
        action: 'LOGIN_FAILED',
        entityName: 'users',
        entityId: userId,
        sourceIp: ctx.ip,
        userAgent: ctx.userAgent,
        reason: 'invalid_password',
      });
      if (lock) {
        await recordAudit(c, {
          userId,
          action: 'ACCOUNT_LOCKED',
          entityName: 'users',
          entityId: userId,
          sourceIp: ctx.ip,
          userAgent: ctx.userAgent,
          reason: `${fails} intentos fallidos consecutivos`,
        });
      }
    });
  }

  async login(identifier: string, password: string, ctx: ClientContext): Promise<LoginResult> {
    const id = identifier.trim().toLowerCase();
    const found = await this.pool.query<{
      id: number;
      password_hash: string;
      is_active: boolean;
      deleted_at: Date | null;
      locked: boolean;
    }>(
      `SELECT id, password_hash, is_active, deleted_at,
              (locked_until IS NOT NULL AND locked_until > now()) AS locked
         FROM users
        WHERE username = $1 OR lower(email) = $1
        LIMIT 1`,
      [id],
    );
    const row = found.rows[0];

    if (!row) {
      await verifyDummy(password);
      await recordAudit(this.pool, {
        action: 'LOGIN_FAILED',
        entityName: 'users',
        sourceIp: ctx.ip,
        userAgent: ctx.userAgent,
        reason: 'unknown_user',
      });
      return { kind: 'invalid' };
    }

    if (row.locked) {
      await recordAudit(this.pool, {
        userId: row.id,
        action: 'LOGIN_BLOCKED',
        entityName: 'users',
        entityId: row.id,
        sourceIp: ctx.ip,
        userAgent: ctx.userAgent,
        reason: 'account_locked',
      });
      return { kind: 'locked' };
    }

    const ok = await verifyPassword(row.password_hash, password);
    if (!ok) {
      await this.registerFailure(row.id, ctx);
      return { kind: 'invalid' };
    }
    if (!row.is_active || row.deleted_at) {
      await recordAudit(this.pool, {
        userId: row.id,
        action: 'LOGIN_FAILED',
        entityName: 'users',
        entityId: row.id,
        sourceIp: ctx.ip,
        userAgent: ctx.userAgent,
        reason: 'inactive_user',
      });
      return { kind: 'invalid' };
    }

    const user = await loadAuthUser(this.pool, row.id);
    if (!user) {
      await recordAudit(this.pool, {
        userId: row.id,
        action: 'LOGIN_FAILED',
        entityName: 'users',
        entityId: row.id,
        sourceIp: ctx.ip,
        userAgent: ctx.userAgent,
        reason: 'inactive_profile',
      });
      return { kind: 'invalid' };
    }

    const refreshToken = await withTx<string>(this.pool, async (c) => {
      await c.query('UPDATE users SET failed_login_count = 0, locked_until = NULL, last_login_at = now() WHERE id = $1', [row.id]);
      const t = await this.issueRefreshToken(c, row.id, randomUUID(), ctx);
      await recordAudit(c, {
        userId: row.id,
        action: 'LOGIN',
        entityName: 'users',
        entityId: row.id,
        sourceIp: ctx.ip,
        userAgent: ctx.userAgent,
      });
      return t.raw;
    });

    const accessToken = await signAccessToken(this.settings, user.id, user.roleCode);
    return { kind: 'ok', accessToken, expiresIn: this.settings.accessTtlSeconds, refreshToken, user };
  }

  async refresh(raw: string, ctx: ClientContext): Promise<RefreshResult> {
    const outcome = await withTx<RefreshOutcome>(this.pool, async (c) => {
      const r = await c.query<{
        id: string;
        user_id: number;
        family_id: string;
        revoked_at: Date | null;
        expired: boolean;
      }>(
        `SELECT id, user_id, family_id, revoked_at, (expires_at <= now()) AS expired
           FROM refresh_tokens WHERE token_hash = $1 FOR UPDATE`,
        [hashToken(raw)],
      );
      const row = r.rows[0];
      if (!row) return { kind: 'invalid' };

      if (row.revoked_at) {
        const age = Date.now() - row.revoked_at.getTime();
        if (age < this.settings.refreshReuseGraceMs) return { kind: 'retry' };
        await c.query('UPDATE refresh_tokens SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL', [row.family_id]);
        await recordAudit(c, {
          userId: row.user_id,
          action: 'REFRESH_REUSE_DETECTED',
          entityName: 'refresh_tokens',
          entityId: row.family_id,
          sourceIp: ctx.ip,
          userAgent: ctx.userAgent,
          reason: 'Token de renovación reutilizado: sesión revocada',
        });
        return { kind: 'invalid' };
      }
      if (row.expired) return { kind: 'invalid' };

      const user = await loadAuthUser(this.pool, row.user_id);
      if (!user) {
        await c.query('UPDATE refresh_tokens SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL', [row.family_id]);
        return { kind: 'invalid' };
      }

      const next = await this.issueRefreshToken(c, row.user_id, row.family_id, ctx);
      await c.query('UPDATE refresh_tokens SET revoked_at = now(), replaced_by = $2 WHERE id = $1', [row.id, next.id]);
      return { kind: 'rotated', user, raw: next.raw };
    });

    if (outcome.kind === 'invalid') return { kind: 'invalid' };
    if (outcome.kind === 'retry') return { kind: 'retry' };
    const accessToken = await signAccessToken(this.settings, outcome.user.id, outcome.user.roleCode);
    return {
      kind: 'ok',
      accessToken,
      expiresIn: this.settings.accessTtlSeconds,
      refreshToken: outcome.raw,
      user: outcome.user,
    };
  }

  async logout(raw: string, ctx: ClientContext): Promise<void> {
    await withTx<void>(this.pool, async (c) => {
      const r = await c.query<{ user_id: number; family_id: string }>(
        'SELECT user_id, family_id FROM refresh_tokens WHERE token_hash = $1',
        [hashToken(raw)],
      );
      const row = r.rows[0];
      if (!row) return;
      await c.query('UPDATE refresh_tokens SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL', [row.family_id]);
      await recordAudit(c, {
        userId: row.user_id,
        action: 'LOGOUT',
        entityName: 'users',
        entityId: row.user_id,
        sourceIp: ctx.ip,
        userAgent: ctx.userAgent,
      });
    });
  }

  async changePassword(user: AuthUser, current: string, next: string, ctx: ClientContext): Promise<ChangePasswordResult> {
    const policy = validatePasswordPolicy(next, user.username);
    if (policy) return { policy };

    return withTx<ChangePasswordResult>(this.pool, async (c) => {
      const r = await c.query<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1 FOR UPDATE', [user.id]);
      const stored = r.rows[0]?.password_hash;
      if (!stored || !(await verifyPassword(stored, current))) return 'invalid_current';
      if (await verifyPassword(stored, next)) return 'same_password';

      const newHash = await hashPassword(next);
      await c.query('UPDATE users SET password_hash = $2, must_change_password = false WHERE id = $1', [user.id, newHash]);
      await c.query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [user.id]);
      await recordAudit(c, {
        userId: user.id,
        action: 'PASSWORD_CHANGED',
        entityName: 'users',
        entityId: user.id,
        sourceIp: ctx.ip,
        userAgent: ctx.userAgent,
        reason: 'Cambio de contraseña por el propio usuario; sesiones anteriores revocadas',
      });
      return 'ok';
    });
  }
}
