import { and, desc, eq, inArray } from 'drizzle-orm';
import { Router } from 'express';
import { db } from '../../db/index.ts';
import {
  auditLogs,
  branches,
  clinicSettings,
  patients,
  professionalBranches,
  professionals,
  roles,
  treatmentPlans,
  users,
  clinicalSessions,
  payments,
  charges,
} from '../../db/schema.ts';
import { getSourceIp, recordAuditLog } from '../audit.ts';
import { hashPin, verifyPin } from '../crypto.ts';
import {
  type AuthRequest,
  requireAdmin,
  requireAppUser,
  requireFirebaseToken,
} from '../middleware/auth.ts';

export const adminRouter = Router();

adminRouter.use(requireFirebaseToken, requireAppUser);

adminRouter.get('/me', async (req: AuthRequest, res) => {
  try {
    const [clinic] = await db.select().from(clinicSettings).limit(1);
    const activeBranches =
      req.appUser!.roleCode === 'ADMIN_GENERAL'
        ? await db.select().from(branches).orderBy(branches.tradeName)
        : req.appUser!.assignedBranchIds.length > 0
          ? await db
              .select()
              .from(branches)
              .where(inArray(branches.id, req.appUser!.assignedBranchIds))
              .orderBy(branches.tradeName)
          : [];

    return res.json({
      user: req.appUser,
      clinic: clinic ?? null,
      branches: activeBranches,
    });
  } catch (error) {
    console.error('GET /api/me failed:', error);
    return res.status(500).json({ error: 'Error al cargar el perfil de sesión.' });
  }
});

adminRouter.post('/pin/verify', async (req: AuthRequest, res) => {
  try {
    const { pin } = req.body ?? {};
    if (!pin || typeof pin !== 'string') {
      return res.status(400).json({ error: 'Debe ingresar su PIN clínico.' });
    }
    const [row] = await db
      .select({ pinHash: users.pinHash })
      .from(users)
      .where(eq(users.id, req.appUser!.id))
      .limit(1);

    if (!row?.pinHash) {
      return res.json({ valid: true, note: 'Usuario sin PIN configurado aún.' });
    }

    const valid = verifyPin(pin.trim(), row.pinHash);
    if (!valid) {
      return res.status(401).json({ valid: false, error: 'PIN clínico incorrecto.' });
    }
    return res.json({ valid: true });
  } catch (error) {
    console.error('PIN verify failed:', error);
    return res.status(500).json({ error: 'Error al verificar PIN.' });
  }
});

adminRouter.get('/clinic-settings', async (_req: AuthRequest, res) => {
  try {
    const [clinic] = await db.select().from(clinicSettings).limit(1);
    return res.json(clinic ?? null);
  } catch (error) {
    console.error('GET clinic-settings failed:', error);
    return res.status(500).json({ error: 'Error al consultar configuración institucional.' });
  }
});

adminRouter.patch('/clinic-settings', requireAdmin, async (req: AuthRequest, res) => {
  try {
    const [current] = await db.select().from(clinicSettings).limit(1);
    if (!current) {
      return res.status(404).json({ error: 'Configuración institucional no encontrada.' });
    }

    const { clinicName, legalName, taxId, address, city, department, phone, email, dataRetentionPolicy } =
      req.body ?? {};

    const [updated] = await db
      .update(clinicSettings)
      .set({
        clinicName: clinicName?.trim() || current.clinicName,
        legalName: legalName !== undefined ? legalName?.trim() || null : current.legalName,
        taxId: taxId !== undefined ? taxId?.trim() || null : current.taxId,
        address: address !== undefined ? address?.trim() || null : current.address,
        city: city !== undefined ? city?.trim() || null : current.city,
        department: department !== undefined ? department?.trim() || null : current.department,
        phone: phone !== undefined ? phone?.trim() || null : current.phone,
        email: email !== undefined ? email?.trim() || null : current.email,
        dataRetentionPolicy:
          dataRetentionPolicy?.trim() || current.dataRetentionPolicy,
        updatedAt: new Date(),
      })
      .where(eq(clinicSettings.id, current.id))
      .returning();

    await recordAuditLog({
      userId: req.appUser!.id,
      action: 'CLINIC_SETTINGS_UPDATED',
      entityTable: 'clinic_settings',
      entityId: current.id,
      sourceIp: getSourceIp(req),
      previousData: current,
      newData: updated,
      reason: 'Actualización de datos institucionales',
    });

    return res.json(updated);
  } catch (error) {
    console.error('PATCH clinic-settings failed:', error);
    return res.status(500).json({ error: 'No se pudo actualizar la configuración.' });
  }
});

// Branches management
adminRouter.get('/branches', async (req: AuthRequest, res) => {
  try {
    if (req.appUser!.roleCode === 'ADMIN_GENERAL') {
      const list = await db.select().from(branches).orderBy(branches.tradeName);
      return res.json(list);
    }
    if (req.appUser!.assignedBranchIds.length === 0) {
      return res.json([]);
    }
    const list = await db
      .select()
      .from(branches)
      .where(inArray(branches.id, req.appUser!.assignedBranchIds))
      .orderBy(branches.tradeName);
    return res.json(list);
  } catch (error) {
    console.error('GET /api/branches failed:', error);
    return res.status(500).json({ error: 'Error al consultar sucursales.' });
  }
});

adminRouter.post('/branches', requireAdmin, async (req: AuthRequest, res) => {
  try {
    const {
      internalCode,
      tradeName,
      address,
      city,
      department,
      phone,
      email,
      adminResponsible,
    } = req.body ?? {};

    if (!internalCode || !tradeName || !address || !city || !department || !phone) {
      return res.status(400).json({
        error:
          'Código interno, nombre comercial, dirección, ciudad, departamento y teléfono son obligatorios.',
      });
    }

    const codeNorm = String(internalCode).trim().toUpperCase();
    const existing = await db
      .select({ id: branches.id })
      .from(branches)
      .where(eq(branches.internalCode, codeNorm))
      .limit(1);

    if (existing.length > 0) {
      return res.status(409).json({
        error: `Ya existe una sucursal con el código interno ${codeNorm}.`,
      });
    }

    const [created] = await db
      .insert(branches)
      .values({
        internalCode: codeNorm,
        tradeName: String(tradeName).trim(),
        address: String(address).trim(),
        city: String(city).trim(),
        department: String(department).trim(),
        phone: String(phone).trim(),
        email: email?.trim() || null,
        adminResponsible: adminResponsible?.trim() || null,
        isActive: true,
      })
      .returning();

    await recordAuditLog({
      userId: req.appUser!.id,
      branchId: created.id,
      action: 'BRANCH_CREATED',
      entityTable: 'branches',
      entityId: created.id,
      sourceIp: getSourceIp(req),
      newData: created,
      reason: 'Alta de sucursal',
    });

    return res.status(201).json(created);
  } catch (error) {
    console.error('POST /api/branches failed:', error);
    return res.status(500).json({ error: 'Error al registrar la sucursal.' });
  }
});

adminRouter.patch('/branches/:id', requireAdmin, async (req: AuthRequest, res) => {
  try {
    const branchId = Number(req.params.id);
    if (!Number.isInteger(branchId) || branchId <= 0) {
      return res.status(400).json({ error: 'Identificador de sucursal inválido.' });
    }

    const [current] = await db
      .select()
      .from(branches)
      .where(eq(branches.id, branchId))
      .limit(1);

    if (!current) {
      return res.status(404).json({ error: 'Sucursal no encontrada.' });
    }

    const {
      tradeName,
      address,
      city,
      department,
      phone,
      email,
      adminResponsible,
      isActive,
      reason,
    } = req.body ?? {};

    // Deactivating a branch NEVER deletes patients, histories, sessions, or financial records
    const [updated] = await db
      .update(branches)
      .set({
        tradeName: tradeName?.trim() || current.tradeName,
        address: address?.trim() || current.address,
        city: city?.trim() || current.city,
        department: department?.trim() || current.department,
        phone: phone?.trim() || current.phone,
        email: email !== undefined ? email?.trim() || null : current.email,
        adminResponsible:
          adminResponsible !== undefined
            ? adminResponsible?.trim() || null
            : current.adminResponsible,
        isActive: typeof isActive === 'boolean' ? isActive : current.isActive,
        updatedAt: new Date(),
      })
      .where(eq(branches.id, branchId))
      .returning();

    await recordAuditLog({
      userId: req.appUser!.id,
      branchId: updated.id,
      action:
        typeof isActive === 'boolean' && isActive !== current.isActive
          ? isActive
            ? 'BRANCH_ACTIVATED'
            : 'BRANCH_DEACTIVATED'
          : 'BRANCH_UPDATED',
      entityTable: 'branches',
      entityId: updated.id,
      sourceIp: getSourceIp(req),
      previousData: current,
      newData: updated,
      reason: reason?.trim() || 'Modificación administrativa de sucursal',
    });

    return res.json(updated);
  } catch (error) {
    console.error('PATCH /api/branches/:id failed:', error);
    return res.status(500).json({ error: 'Error al actualizar la sucursal.' });
  }
});

// Users & Professionals management (Multi-Admin + Immutable Primary Admin)
adminRouter.get('/users', requireAdmin, async (_req: AuthRequest, res) => {
  try {
    const userRows = await db
      .select({
        id: users.id,
        uid: users.uid,
        email: users.email,
        displayName: users.displayName,
        roleCode: roles.code,
        roleName: roles.name,
        isPrimaryAdmin: users.isPrimaryAdmin,
        isActive: users.isActive,
        createdAt: users.createdAt,
        updatedAt: users.updatedAt,
      })
      .from(users)
      .innerJoin(roles, eq(users.roleId, roles.id))
      .orderBy(desc(users.isPrimaryAdmin), users.displayName);

    const profRows = await db.select().from(professionals);
    const profBranchRows = await db
      .select()
      .from(professionalBranches)
      .where(eq(professionalBranches.isActive, true));

    const enriched = userRows.map((u) => {
      const prof = profRows.find((p) => p.userId === u.id) || null;
      const branchIds = prof
        ? profBranchRows
            .filter((pb) => pb.professionalId === prof.id)
            .map((pb) => pb.branchId)
        : [];
      return {
        ...u,
        professional: prof,
        branchIds,
      };
    });

    return res.json(enriched);
  } catch (error) {
    console.error('GET /api/users failed:', error);
    return res.status(500).json({ error: 'Error al consultar usuarios del sistema.' });
  }
});

adminRouter.get('/professionals', async (req: AuthRequest, res) => {
  try {
    const profRows = await db
      .select({
        id: professionals.id,
        userId: professionals.userId,
        fullName: professionals.fullName,
        ci: professionals.ci,
        licenseNumber: professionals.licenseNumber,
        specialty: professionals.specialty,
        phone: professionals.phone,
        isActive: professionals.isActive,
        email: users.email,
        roleCode: roles.code,
      })
      .from(professionals)
      .innerJoin(users, eq(professionals.userId, users.id))
      .innerJoin(roles, eq(users.roleId, roles.id))
      .where(eq(professionals.isActive, true))
      .orderBy(professionals.fullName);

    const links = await db
      .select()
      .from(professionalBranches)
      .where(eq(professionalBranches.isActive, true));

    const result = profRows
      .filter((p) => {
        if (req.appUser!.roleCode === 'ADMIN_GENERAL') return true;
        return p.id === req.appUser!.professionalId;
      })
      .map((p) => ({
        ...p,
        branchIds: links
          .filter((l) => l.professionalId === p.id)
          .map((l) => l.branchId),
      }));

    return res.json(result);
  } catch (error) {
    console.error('GET /api/professionals failed:', error);
    return res.status(500).json({ error: 'Error al consultar profesionales.' });
  }
});

adminRouter.post('/users', requireAdmin, async (req: AuthRequest, res) => {
  try {
    const {
      email,
      displayName,
      roleCode,
      clinicalPin,
      ci,
      licenseNumber,
      specialty,
      phone,
      branchIds,
      createProfessionalProfile,
    } = req.body ?? {};

    if (!email || !displayName) {
      return res.status(400).json({ error: 'Correo electrónico y nombre son obligatorios.' });
    }

    const targetRoleCode =
      roleCode === 'ADMIN_GENERAL' ? 'ADMIN_GENERAL' : 'ODONTOLOGO';
    const normalizedEmail = String(email).trim().toLowerCase();

    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, normalizedEmail))
      .limit(1);

    if (existing.length > 0) {
      return res.status(409).json({
        error: `Ya existe un usuario registrado con el correo ${normalizedEmail}.`,
      });
    }

    const [roleRow] = await db
      .select()
      .from(roles)
      .where(eq(roles.code, targetRoleCode))
      .limit(1);

    if (!roleRow) {
      return res.status(500).json({ error: 'Rol no encontrado en el catálogo.' });
    }

    const createdResult = await db.transaction(async (tx) => {
      const [newUser] = await tx
        .insert(users)
        .values({
          uid: null,
          email: normalizedEmail,
          displayName: String(displayName).trim(),
          roleId: roleRow.id,
          isPrimaryAdmin: false, // NEVER assignable via creation endpoint
          roleUpdatedBy: req.appUser!.id,
          pinHash:
            clinicalPin && String(clinicalPin).trim().length >= 4
              ? hashPin(String(clinicalPin).trim())
              : null,
          isActive: true,
        })
        .returning();

      let prof = null;
      const shouldCreateProf =
        targetRoleCode === 'ODONTOLOGO' || Boolean(createProfessionalProfile);

      if (shouldCreateProf) {
        const [createdProf] = await tx
          .insert(professionals)
          .values({
            userId: newUser.id,
            fullName: String(displayName).trim(),
            ci: ci?.trim() || null,
            licenseNumber: licenseNumber?.trim() || null,
            specialty: specialty?.trim() || 'Odontología General',
            phone: phone?.trim() || null,
            isActive: true,
          })
          .returning();
        prof = createdProf;

        if (Array.isArray(branchIds) && branchIds.length > 0) {
          const validBranchIds = branchIds
            .map((id) => Number(id))
            .filter((id) => Number.isInteger(id) && id > 0);
          for (const bId of validBranchIds) {
            await tx
              .insert(professionalBranches)
              .values({
                professionalId: createdProf.id,
                branchId: bId,
                isActive: true,
              })
              .onConflictDoNothing();
          }
        }
      }

      await recordAuditLog(
        {
          userId: req.appUser!.id,
          action:
            targetRoleCode === 'ADMIN_GENERAL'
              ? 'ADMIN_USER_CREATED'
              : 'PROFESSIONAL_USER_CREATED',
          entityTable: 'users',
          entityId: newUser.id,
          sourceIp: getSourceIp(req),
          newData: {
            email: newUser.email,
            roleCode: targetRoleCode,
            branchIds: branchIds ?? [],
          },
          reason:
            targetRoleCode === 'ADMIN_GENERAL'
              ? 'Designación de nuevo Administrador General'
              : 'Alta de cuenta de odontólogo',
        },
        tx
      );

      return { newUser, prof };
    });

    return res.status(201).json({
      id: createdResult.newUser.id,
      email: createdResult.newUser.email,
      displayName: createdResult.newUser.displayName,
      roleCode: targetRoleCode,
      isPrimaryAdmin: false,
      isActive: createdResult.newUser.isActive,
      professional: createdResult.prof,
      branchIds: Array.isArray(branchIds) ? branchIds : [],
    });
  } catch (error) {
    console.error('POST /api/users failed:', error);
    return res.status(500).json({ error: 'No se pudo registrar el usuario.' });
  }
});

adminRouter.patch('/users/:id', requireAdmin, async (req: AuthRequest, res) => {
  try {
    const targetId = Number(req.params.id);
    if (!Number.isInteger(targetId) || targetId <= 0) {
      return res.status(400).json({ error: 'Identificador de usuario inválido.' });
    }

    const [target] = await db
      .select({
        user: users,
        roleCode: roles.code,
      })
      .from(users)
      .innerJoin(roles, eq(users.roleId, roles.id))
      .where(eq(users.id, targetId))
      .limit(1);

    if (!target) {
      return res.status(404).json({ error: 'Usuario no encontrado.' });
    }

    // ABSOLUTE IMMUTABILITY GUARD FOR PRIMARY ADMINISTRATOR
    if (target.user.isPrimaryAdmin) {
      return res.status(403).json({
        error:
          'El usuario Administrador Principal es inmutable y no puede ser eliminado ni modificado por nadie.',
      });
    }

    const {
      displayName,
      roleCode,
      isActive,
      branchIds,
      licenseNumber,
      specialty,
      phone,
      ci,
      reason,
      clinicalPin,
    } = req.body ?? {};

    let nextRoleId = target.user.roleId;
    let nextRoleCode = target.roleCode;

    if (roleCode && (roleCode === 'ADMIN_GENERAL' || roleCode === 'ODONTOLOGO')) {
      const [newRoleRow] = await db
        .select()
        .from(roles)
        .where(eq(roles.code, roleCode))
        .limit(1);
      if (newRoleRow) {
        nextRoleId = newRoleRow.id;
        nextRoleCode = roleCode;
      }
    }

    const roleChanged = nextRoleCode !== target.roleCode;

    const updated = await db.transaction(async (tx) => {
      const [updatedUser] = await tx
        .update(users)
        .set({
          displayName: displayName?.trim() || target.user.displayName,
          roleId: nextRoleId,
          roleUpdatedBy: roleChanged ? req.appUser!.id : target.user.roleUpdatedBy,
          isActive: typeof isActive === 'boolean' ? isActive : target.user.isActive,
          pinHash:
            clinicalPin && String(clinicalPin).trim().length >= 4
              ? hashPin(String(clinicalPin).trim())
              : target.user.pinHash,
          updatedAt: new Date(),
        })
        .where(and(eq(users.id, targetId), eq(users.isPrimaryAdmin, false)))
        .returning();

      const [existingProf] = await tx
        .select()
        .from(professionals)
        .where(eq(professionals.userId, targetId))
        .limit(1);

      let prof = existingProf ?? null;
      if (prof) {
        const [updatedProf] = await tx
          .update(professionals)
          .set({
            fullName: displayName?.trim() || prof.fullName,
            ci: ci !== undefined ? ci?.trim() || null : prof.ci,
            licenseNumber:
              licenseNumber !== undefined
                ? licenseNumber?.trim() || null
                : prof.licenseNumber,
            specialty: specialty?.trim() || prof.specialty,
            phone: phone !== undefined ? phone?.trim() || null : prof.phone,
            isActive:
              typeof isActive === 'boolean' ? isActive : prof.isActive,
            updatedAt: new Date(),
          })
          .where(eq(professionals.id, prof.id))
          .returning();
        prof = updatedProf;
      } else if (nextRoleCode === 'ODONTOLOGO') {
        const [createdProf] = await tx
          .insert(professionals)
          .values({
            userId: targetId,
            fullName: updatedUser.displayName,
            ci: ci?.trim() || null,
            licenseNumber: licenseNumber?.trim() || null,
            specialty: specialty?.trim() || 'Odontología General',
            phone: phone?.trim() || null,
            isActive: updatedUser.isActive,
          })
          .returning();
        prof = createdProf;
      }

      if (prof && Array.isArray(branchIds)) {
        const validIds = branchIds
          .map((b) => Number(b))
          .filter((b) => Number.isInteger(b) && b > 0);
        await tx
          .update(professionalBranches)
          .set({ isActive: false })
          .where(eq(professionalBranches.professionalId, prof.id));

        for (const bId of validIds) {
          await tx
            .insert(professionalBranches)
            .values({
              professionalId: prof.id,
              branchId: bId,
              isActive: true,
            })
            .onConflictDoUpdate({
              target: [professionalBranches.professionalId, professionalBranches.branchId],
              set: { isActive: true, assignedAt: new Date() },
            });
        }
      }

      const auditAction = roleChanged
        ? nextRoleCode === 'ADMIN_GENERAL'
          ? 'ADMIN_ROLE_GRANTED'
          : 'ADMIN_ROLE_REVOKED'
        : typeof isActive === 'boolean' && isActive !== target.user.isActive
          ? isActive
            ? 'USER_ACTIVATED'
            : 'USER_DEACTIVATED'
          : 'USER_UPDATED';

      await recordAuditLog(
        {
          userId: req.appUser!.id,
          action: auditAction,
          entityTable: 'users',
          entityId: targetId,
          sourceIp: getSourceIp(req),
          previousData: {
            roleCode: target.roleCode,
            isActive: target.user.isActive,
            displayName: target.user.displayName,
          },
          newData: {
            roleCode: nextRoleCode,
            isActive: updatedUser.isActive,
            displayName: updatedUser.displayName,
            branchIds,
          },
          reason:
            reason?.trim() ||
            (roleChanged
              ? nextRoleCode === 'ADMIN_GENERAL'
                ? 'Designación de rol Administrador General'
                : 'Revocación de rol Administrador General'
              : 'Actualización de usuario'),
        },
        tx
      );

      return { updatedUser, prof };
    });

    return res.json({
      id: updated.updatedUser.id,
      email: updated.updatedUser.email,
      displayName: updated.updatedUser.displayName,
      roleCode: nextRoleCode,
      isPrimaryAdmin: false,
      isActive: updated.updatedUser.isActive,
      professional: updated.prof,
    });
  } catch (error) {
    console.error('PATCH /api/users/:id failed:', error);
    return res.status(500).json({ error: 'No se pudo actualizar el usuario.' });
  }
});

adminRouter.delete('/users/:id', requireAdmin, async (req: AuthRequest, res) => {
  try {
    const targetId = Number(req.params.id);
    if (!Number.isInteger(targetId) || targetId <= 0) {
      return res.status(400).json({ error: 'Identificador de usuario inválido.' });
    }

    const [target] = await db
      .select()
      .from(users)
      .where(eq(users.id, targetId))
      .limit(1);

    if (!target) {
      return res.status(404).json({ error: 'Usuario no encontrado.' });
    }

    if (target.isPrimaryAdmin) {
      return res.status(403).json({
        error:
          'El usuario Administrador Principal es inmutable y no puede ser eliminado ni modificado por nadie.',
      });
    }

    // Clinical & audit integrity: users with historical records are deactivated rather than hard-deleted
    return res.status(403).json({
      error:
        'Por trazabilidad clínica y de auditoría, las cuentas de usuario se desactivan en lugar de eliminarse físicamente.',
    });
  } catch (error) {
    console.error('DELETE /api/users/:id failed:', error);
    return res.status(500).json({ error: 'Error al procesar solicitud.' });
  }
});

// Audit Logs viewer (Admin only)
adminRouter.get('/audit-logs', requireAdmin, async (req: AuthRequest, res) => {
  try {
    const { entityTable, action, limit } = req.query;
    const maxRows = Math.min(Number(limit) || 150, 500);

    const rows = await db
      .select({
        id: auditLogs.id,
        userId: auditLogs.userId,
        userEmail: users.email,
        userName: users.displayName,
        branchId: auditLogs.branchId,
        branchName: branches.tradeName,
        action: auditLogs.action,
        entityTable: auditLogs.entityTable,
        entityId: auditLogs.entityId,
        sourceIp: auditLogs.sourceIp,
        previousData: auditLogs.previousData,
        newData: auditLogs.newData,
        reason: auditLogs.reason,
        createdAt: auditLogs.createdAt,
      })
      .from(auditLogs)
      .leftJoin(users, eq(auditLogs.userId, users.id))
      .leftJoin(branches, eq(auditLogs.branchId, branches.id))
      .orderBy(desc(auditLogs.createdAt))
      .limit(maxRows);

    const filtered = rows.filter((r) => {
      if (entityTable && r.entityTable !== String(entityTable)) return false;
      if (action && r.action !== String(action)) return false;
      return true;
    });

    return res.json(filtered);
  } catch (error) {
    console.error('GET /api/audit-logs failed:', error);
    return res.status(500).json({ error: 'Error al consultar historial de auditoría.' });
  }
});

// Automated/on-demand full backup export (Admin only)
adminRouter.get('/backup/export', requireAdmin, async (req: AuthRequest, res) => {
  try {
    const [
      clinicData,
      branchesData,
      usersData,
      patientsData,
      plansData,
      sessionsData,
      chargesData,
      paymentsData,
      auditData,
    ] = await Promise.all([
      db.select().from(clinicSettings),
      db.select().from(branches),
      db
        .select({
          id: users.id,
          email: users.email,
          displayName: users.displayName,
          roleId: users.roleId,
          isPrimaryAdmin: users.isPrimaryAdmin,
          isActive: users.isActive,
          createdAt: users.createdAt,
        })
        .from(users),
      db.select().from(patients),
      db.select().from(treatmentPlans),
      db.select().from(clinicalSessions),
      db.select().from(charges),
      db.select().from(payments),
      db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(1000),
    ]);

    await recordAuditLog({
      userId: req.appUser!.id,
      action: 'SYSTEM_BACKUP_EXPORTED',
      entityTable: 'clinic_settings',
      entityId: clinicData[0]?.id ?? 0,
      sourceIp: getSourceIp(req),
      reason: 'Exportación de respaldo administrativo de base de datos',
    });

    return res.json({
      exportedAt: new Date().toISOString(),
      exportedBy: req.appUser!.email,
      data: {
        clinicSettings: clinicData,
        branches: branchesData,
        users: usersData,
        patients: patientsData,
        treatmentPlans: plansData,
        clinicalSessions: sessionsData,
        charges: chargesData,
        payments: paymentsData,
        auditLogs: auditData,
      },
    });
  } catch (error) {
    console.error('Backup export failed:', error);
    return res.status(500).json({ error: 'Error al generar respaldo del sistema.' });
  }
});
