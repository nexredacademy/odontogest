import { and, eq } from 'drizzle-orm';
import type { NextFunction, Request, Response } from 'express';
import { db } from '../../db/index.ts';
import {
  patientAssignments,
  professionalBranches,
  professionals,
  roles,
  users,
} from '../../db/schema.ts';
import { adminAuth } from '../../lib/firebase-admin.ts';

export type TokenVerifier = (
  token: string
) => Promise<{ uid: string; email?: string; name?: string }>;

let customTokenVerifier: TokenVerifier | null = null;

export function setTokenVerifierForTest(verifier: TokenVerifier | null) {
  customTokenVerifier = verifier;
}

export interface AppUserContext {
  id: number;
  uid: string | null;
  email: string;
  displayName: string;
  roleCode: 'ADMIN_GENERAL' | 'ODONTOLOGO';
  roleName: string;
  isPrimaryAdmin: boolean;
  isActive: boolean;
  professionalId: number | null;
  assignedBranchIds: number[];
}

export interface AuthRequest extends Request {
  firebaseUser?: {
    uid: string;
    email: string;
    name?: string;
  };
  appUser?: AppUserContext;
}

async function verifyToken(token: string) {
  if (customTokenVerifier) {
    return customTokenVerifier(token);
  }
  return adminAuth.verifyIdToken(token);
}

export async function requireFirebaseToken(
  req: AuthRequest,
  res: Response,
  next: NextFunction
) {
  if (req.firebaseUser) {
    return next();
  }
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'No autorizado: falta el token de sesión.' });
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return res.status(401).json({ error: 'No autorizado: token vacío.' });
  }

  try {
    const decoded = await verifyToken(token);
    if (!decoded.email) {
      return res
        .status(401)
        .json({ error: 'La cuenta autenticada no incluye un correo electrónico válido.' });
    }
    req.firebaseUser = {
      uid: decoded.uid,
      email: decoded.email.toLowerCase(),
      name: decoded.name,
    };
    next();
  } catch (error) {
    console.error('Firebase token verification error:', error);
    return res.status(401).json({ error: 'Sesión inválida o expirada.' });
  }
}

export async function requireAppUser(
  req: AuthRequest,
  res: Response,
  next: NextFunction
) {
  if (req.appUser) {
    return next();
  }
  if (!req.firebaseUser) {
    return res.status(401).json({ error: 'No autenticado.' });
  }

  try {
    const { uid, email } = req.firebaseUser;

    // 1. Lookup by Firebase UID first
    let found = await db
      .select({
        user: users,
        roleCode: roles.code,
        roleName: roles.name,
      })
      .from(users)
      .innerJoin(roles, eq(users.roleId, roles.id))
      .where(eq(users.uid, uid))
      .limit(1);

    // 2. If not linked by UID yet, look up pre-invited user by normalized email
    if (found.length === 0) {
      const byEmail = await db
        .select({
          user: users,
          roleCode: roles.code,
          roleName: roles.name,
        })
        .from(users)
        .innerJoin(roles, eq(users.roleId, roles.id))
        .where(eq(users.email, email))
        .limit(1);

      if (byEmail.length > 0 && byEmail[0].user.uid === null) {
        // Bind Firebase UID on first login for invited non-primary users
        await db
          .update(users)
          .set({ uid, updatedAt: new Date() })
          .where(and(eq(users.id, byEmail[0].user.id), eq(users.isPrimaryAdmin, false)));
        found = await db
          .select({
            user: users,
            roleCode: roles.code,
            roleName: roles.name,
          })
          .from(users)
          .innerJoin(roles, eq(users.roleId, roles.id))
          .where(eq(users.id, byEmail[0].user.id))
          .limit(1);
      }
    }

    if (found.length === 0) {
      return res.status(403).json({
        error:
          'Cuenta no autorizada en ODONTOGEST. Solicite a un Administrador General el alta de su usuario.',
      });
    }

    const row = found[0];
    if (!row.user.isActive) {
      return res.status(403).json({
        error: 'Su cuenta de usuario se encuentra desactivada.',
      });
    }

    const profRows = await db
      .select()
      .from(professionals)
      .where(eq(professionals.userId, row.user.id))
      .limit(1);

    const prof = profRows[0] ?? null;
    if (prof && !prof.isActive && row.roleCode !== 'ADMIN_GENERAL') {
      return res.status(403).json({
        error: 'Su perfil profesional está desactivado.',
      });
    }

    let assignedBranchIds: number[] = [];
    if (prof) {
      const branchLinks = await db
        .select({ branchId: professionalBranches.branchId })
        .from(professionalBranches)
        .where(
          and(
            eq(professionalBranches.professionalId, prof.id),
            eq(professionalBranches.isActive, true)
          )
        );
      assignedBranchIds = branchLinks.map((b) => b.branchId);
    }

    req.appUser = {
      id: row.user.id,
      uid: row.user.uid,
      email: row.user.email,
      displayName: row.user.displayName,
      roleCode: row.roleCode as 'ADMIN_GENERAL' | 'ODONTOLOGO',
      roleName: row.roleName,
      isPrimaryAdmin: row.user.isPrimaryAdmin,
      isActive: row.user.isActive,
      professionalId: prof?.id ?? null,
      assignedBranchIds,
    };

    next();
  } catch (error) {
    console.error('requireAppUser failed:', error);
    return res.status(500).json({ error: 'Error al verificar permisos de usuario.' });
  }
}

export function requireAdmin(req: AuthRequest, res: Response, next: NextFunction) {
  if (!req.appUser) {
    return res.status(401).json({ error: 'No autenticado.' });
  }
  if (req.appUser.roleCode !== 'ADMIN_GENERAL') {
    return res.status(403).json({
      error: 'Acceso denegado: esta operación requiere perfil de Administrador General.',
    });
  }
  next();
}

export function hasBranchAccess(appUser: AppUserContext, branchId: number): boolean {
  if (appUser.roleCode === 'ADMIN_GENERAL') return true;
  return appUser.assignedBranchIds.includes(branchId);
}

export async function hasPatientAccess(
  appUser: AppUserContext,
  patientId: number
): Promise<boolean> {
  if (appUser.roleCode === 'ADMIN_GENERAL') return true;
  if (!appUser.professionalId) return false;

  const activeAssignment = await db
    .select({ id: patientAssignments.id })
    .from(patientAssignments)
    .where(
      and(
        eq(patientAssignments.patientId, patientId),
        eq(patientAssignments.professionalId, appUser.professionalId),
        eq(patientAssignments.status, 'ACTIVE')
      )
    )
    .limit(1);

  return activeAssignment.length > 0;
}
