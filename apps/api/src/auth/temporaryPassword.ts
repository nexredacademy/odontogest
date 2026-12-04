import { randomInt } from 'node:crypto';
import { validatePasswordPolicy } from './password.js';

// Sin caracteres ambiguos (0/O, 1/l/I).
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

export function generateTemporaryPassword(username: string, length = 16): string {
  for (let attempt = 0; attempt < 10; attempt++) {
    let pw = '';
    for (let i = 0; i < length; i++) pw += ALPHABET[randomInt(ALPHABET.length)];
    if (validatePasswordPolicy(pw, username) === null) return pw;
  }
  throw new Error('No se pudo generar una contraseña temporal válida');
}
