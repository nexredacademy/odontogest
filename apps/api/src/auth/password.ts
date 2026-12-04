import { hash, verify } from '@node-rs/argon2';

// Argon2id (algoritmo por defecto de la librería). Parámetros OWASP: 19 MiB, 2 iteraciones, 1 hilo.
const OPTIONS = { memoryCost: 19456, timeCost: 2, parallelism: 1 };

export function hashPassword(password: string): Promise<string> {
  return hash(password, OPTIONS);
}

export async function verifyPassword(stored: string, password: string): Promise<boolean> {
  try {
    return await verify(stored, password);
  } catch {
    return false; // hash corrupto o con formato inválido: nunca valida
  }
}

let dummyHash: Promise<string> | null = null;

// Igualar el tiempo de respuesta cuando el usuario no existe (evita enumeración por tiempos).
export async function verifyDummy(password: string): Promise<void> {
  dummyHash ??= hashPassword('contraseña-de-relleno-para-igualar-tiempos');
  await verifyPassword(await dummyHash, password);
}

const COMMON = new Set([
  '1234567890',
  '12345678910',
  'contraseña123',
  'contrasena123',
  'password123',
  'odontogest',
  'qwertyuiop',
  '1q2w3e4r5t',
]);

export function validatePasswordPolicy(password: string, username?: string): string | null {
  if (password.length < 10) return 'La contraseña debe tener al menos 10 caracteres.';
  if (password.length > 128) return 'La contraseña no puede superar los 128 caracteres.';
  const lower = password.toLowerCase();
  if (COMMON.has(lower) || /^(.)\1+$/.test(password)) return 'La contraseña es demasiado común.';
  if (username && username.length >= 3 && lower.includes(username.toLowerCase())) {
    return 'La contraseña no puede contener el nombre de usuario.';
  }
  return null;
}
