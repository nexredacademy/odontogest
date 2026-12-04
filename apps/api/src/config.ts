import type { ClientConfig } from 'pg';

export const TEST_DB = 'odontogest_test';

const IDENT = /^[a-z_][a-z0-9_]*$/;

function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Falta la variable de entorno ${name}`);
  return v;
}

export function appRoleName(): string {
  const r = need('DB_APP_USER');
  if (!IDENT.test(r)) throw new Error('DB_APP_USER no es un identificador válido');
  return r;
}

function base() {
  return {
    host: process.env.DB_HOST ?? '127.0.0.1',
    port: Number(process.env.DB_PORT ?? 5433),
  };
}

// Credenciales del dueño: SOLO para migraciones y pruebas. La API nunca las usa.
export function ownerConfig(database: string = need('DB_NAME')): ClientConfig {
  return { ...base(), user: need('DB_OWNER_USER'), password: need('DB_OWNER_PASSWORD'), database };
}

// Credenciales de la aplicación (permisos mínimos).
export function appConfig(database: string = need('DB_NAME')): ClientConfig {
  return { ...base(), user: need('DB_APP_USER'), password: need('DB_APP_PASSWORD'), database };
}

export interface AuthSettings {
  jwtSecret: string;
  accessTtlSeconds: number;
  refreshTtlDays: number;
  cookieSecure: boolean;
  allowedOrigins: string[];
  refreshReuseGraceMs: number;
  maxFailedLogins: number;
  lockMinutes: number;
  trustProxy: boolean | number | string;
}

export function loadAuthSettings(overrides: Partial<AuthSettings> = {}): AuthSettings {
  const secret = overrides.jwtSecret ?? need('JWT_SECRET');
  if (secret.length < 32) throw new Error('JWT_SECRET debe tener al menos 32 caracteres');
  const tp = process.env.TRUST_PROXY;
  const settings: AuthSettings = {
    jwtSecret: secret,
    accessTtlSeconds: Number(process.env.ACCESS_TOKEN_TTL_SECONDS ?? 900),
    refreshTtlDays: Number(process.env.REFRESH_TOKEN_TTL_DAYS ?? 14),
    cookieSecure: (process.env.COOKIE_SECURE ?? 'true') === 'true',
    allowedOrigins: (process.env.ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    refreshReuseGraceMs: Number(process.env.REFRESH_REUSE_GRACE_MS ?? 10000),
    maxFailedLogins: 5,
    lockMinutes: 15,
    trustProxy: !tp || tp === 'false' ? false : /^\d+$/.test(tp) ? Number(tp) : tp,
  };
  return { ...settings, ...overrides };
}
