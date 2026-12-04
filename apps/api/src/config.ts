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
