import { createHash, randomBytes } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import type { AuthSettings } from '../config.js';

const ISSUER = 'odontogest';
const AUDIENCE = 'odontogest-api';

export function hashToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

export function newRefreshToken(): { raw: string; hash: string } {
  const raw = randomBytes(32).toString('base64url');
  return { raw, hash: hashToken(raw) };
}

export async function signAccessToken(settings: AuthSettings, userId: number, role: string): Promise<string> {
  const key = new TextEncoder().encode(settings.jwtSecret);
  return new SignJWT({ role })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(String(userId))
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) + settings.accessTtlSeconds)
    .sign(key);
}

export async function verifyAccessToken(settings: AuthSettings, token: string): Promise<{ userId: number }> {
  const key = new TextEncoder().encode(settings.jwtSecret);
  const { payload } = await jwtVerify(token, key, {
    issuer: ISSUER,
    audience: AUDIENCE,
    algorithms: ['HS256'],
  });
  const userId = Number(payload.sub);
  if (!Number.isSafeInteger(userId)) throw new Error('sub inválido');
  return { userId };
}
