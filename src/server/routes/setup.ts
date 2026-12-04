import { count, eq } from 'drizzle-orm';
import { Router } from 'express';
import { ensureReferenceCatalogs } from '../../db/catalog.ts';
import { db } from '../../db/index.ts';
import {
  branches,
  clinicSettings,
  professionalBranches,
  professionals,
  roles,
  users,
} from '../../db/schema.ts';
import { getSourceIp, recordAuditLog } from '../audit.ts';
import { hashPin } from '../crypto.ts';
import { type AuthRequest, requireFirebaseToken } from '../middleware/auth.ts';

export const setupRouter = Router();

setupRouter.get('/status', async (_req, res) => {
  try {
    await ensureReferenceCatalogs();
    const settings = await db.select().from(clinicSettings).limit(1);
    const [{ value: userCount }] = await db.select({ value: count() }).from(users);
    const initialized =
      settings.length > 0 && settings[0].isInitialized && userCount > 0;

    return res.json({
      initialized,
      clinicName: initialized ? settings[0].clinicName : null,
      currency: initialized ? settings[0].currency : 'Bs',
    });
  } catch (error) {
    console.error('Setup status error:', error);
    return res.status(500).json({ error: 'Error al consultar el estado inicial del sistema.' });
  }
});

setupRouter.post('/initialize', requireFirebaseToken, async (req: AuthRequest, res) => {
  try {
    await ensureReferenceCatalogs();

    const {
      clinicName,
      legalName,
      taxId,
      clinicAddress,
      clinicCity,
      clinicDepartment,
      clinicPhone,
      clinicEmail,
      branchTradeName,
      branchCode,
      branchAddress,
      branchCity,
      branchDepartment,
      branchPhone,
      branchEmail,
      branchResponsible,
      adminDisplayName,
      clinicalPin,
      alsoPracticeAsDentist,
      licenseNumber,
      specialty,
    } = req.body ?? {};

    if (!clinicName || typeof clinicName !== 'string' || clinicName.trim().length < 2) {
      return res.status(400).json({ error: 'El nombre comercial de la clínica es obligatorio.' });
    }
    if (!branchTradeName || !branchCode || !branchAddress || !branchCity || !branchDepartment || !branchPhone) {
      return res.status(400).json({
        error: 'Complete todos los campos obligatorios de la primera sucursal.',
      });
    }
    if (!clinicalPin || typeof clinicalPin !== 'string' || clinicalPin.trim().length < 4) {
      return res.status(400).json({
        error: 'Debe definir un PIN clínico de al menos 4 caracteres para resguardo.',
      });
    }

    const fb = req.firebaseUser!;

    const result = await db.transaction(async (tx) => {
      const [{ value: existingUsers }] = await tx.select({ value: count() }).from(users);
      if (existingUsers > 0) {
        return { conflict: true as const };
      }

      const [adminRole] = await tx
        .select()
        .from(roles)
        .where(eq(roles.code, 'ADMIN_GENERAL'))
        .limit(1);

      if (!adminRole) {
        throw new Error('Rol ADMIN_GENERAL no encontrado.');
      }

      const [createdClinic] = await tx
        .insert(clinicSettings)
        .values({
          clinicName: clinicName.trim(),
          legalName: legalName?.trim() || null,
          taxId: taxId?.trim() || null,
          address: clinicAddress?.trim() || branchAddress.trim(),
          city: clinicCity?.trim() || branchCity.trim(),
          department: clinicDepartment?.trim() || branchDepartment.trim(),
          phone: clinicPhone?.trim() || branchPhone.trim(),
          email: clinicEmail?.trim() || fb.email,
          currency: 'Bs',
          isInitialized: true,
          initializedAt: new Date(),
        })
        .returning();

      const [createdBranch] = await tx
        .insert(branches)
        .values({
          internalCode: branchCode.trim().toUpperCase(),
          tradeName: branchTradeName.trim(),
          address: branchAddress.trim(),
          city: branchCity.trim(),
          department: branchDepartment.trim(),
          phone: branchPhone.trim(),
          email: branchEmail?.trim() || null,
          adminResponsible:
            branchResponsible?.trim() ||
            adminDisplayName?.trim() ||
            fb.name ||
            fb.email,
          isActive: true,
        })
        .returning();

      const [primaryAdmin] = await tx
        .insert(users)
        .values({
          uid: fb.uid,
          email: fb.email,
          displayName: adminDisplayName?.trim() || fb.name || fb.email.split('@')[0],
          roleId: adminRole.id,
          isPrimaryAdmin: true,
          pinHash: hashPin(clinicalPin.trim()),
          isActive: true,
        })
        .returning();

      let professionalRecord = null;
      if (alsoPracticeAsDentist) {
        const [prof] = await tx
          .insert(professionals)
          .values({
            userId: primaryAdmin.id,
            fullName: primaryAdmin.displayName,
            licenseNumber: licenseNumber?.trim() || null,
            specialty: specialty?.trim() || 'Odontología General',
            phone: branchPhone.trim(),
            isActive: true,
          })
          .returning();

        await tx.insert(professionalBranches).values({
          professionalId: prof.id,
          branchId: createdBranch.id,
          isActive: true,
        });
        professionalRecord = prof;
      }

      await recordAuditLog(
        {
          userId: primaryAdmin.id,
          branchId: createdBranch.id,
          action: 'SYSTEM_INITIALIZED',
          entityTable: 'users',
          entityId: primaryAdmin.id,
          sourceIp: getSourceIp(req),
          newData: {
            clinicName: createdClinic.clinicName,
            branchCode: createdBranch.internalCode,
            primaryAdminEmail: primaryAdmin.email,
          },
          reason: 'Configuración inicial del sistema y designación de Administrador Principal',
        },
        tx
      );

      return {
        conflict: false as const,
        clinic: createdClinic,
        branch: createdBranch,
        primaryAdmin,
        professional: professionalRecord,
      };
    });

    if (result.conflict) {
      return res.status(409).json({
        error: 'El sistema ya fue inicializado previamente.',
      });
    }

    return res.status(201).json({
      message: 'ODONTOGEST inicializado correctamente.',
      clinic: result.clinic,
      branch: result.branch,
      user: {
        id: result.primaryAdmin.id,
        email: result.primaryAdmin.email,
        displayName: result.primaryAdmin.displayName,
        isPrimaryAdmin: result.primaryAdmin.isPrimaryAdmin,
      },
    });
  } catch (error) {
    console.error('Setup initialize failed:', error);
    return res.status(500).json({ error: 'No se pudo completar la configuración inicial.' });
  }
});
