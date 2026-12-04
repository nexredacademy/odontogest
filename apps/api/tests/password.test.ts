import { describe, expect, it } from 'vitest';
import { hashPassword, validatePasswordPolicy, verifyPassword } from '../src/auth/password.js';

describe('Contraseñas', () => {
  it('usa Argon2id y verifica correctamente', async () => {
    const h = await hashPassword('Clave-Segura-2026!');
    expect(h.startsWith('$argon2id$')).toBe(true);
    expect(await verifyPassword(h, 'Clave-Segura-2026!')).toBe(true);
    expect(await verifyPassword(h, 'otra-clave-distinta')).toBe(false);
  });

  it('un hash corrupto nunca valida', async () => {
    expect(await verifyPassword('esto-no-es-un-hash', 'x')).toBe(false);
  });

  it('aplica la política de contraseñas', () => {
    expect(validatePasswordPolicy('corta1')).toMatch(/10 caracteres/);
    expect(validatePasswordPolicy('x'.repeat(129))).toMatch(/128/);
    expect(validatePasswordPolicy('aaaaaaaaaaaa')).toMatch(/común/);
    expect(validatePasswordPolicy('Password123')).toMatch(/común/);
    expect(validatePasswordPolicy('mi-dr.quispe-2026', 'dr.quispe')).toMatch(/nombre de usuario/);
    expect(validatePasswordPolicy('Clave-Segura-2026!', 'dr.quispe')).toBeNull();
  });
});
