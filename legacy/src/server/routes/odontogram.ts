import { and, desc, eq } from 'drizzle-orm';
import { Router } from 'express';
import { ensureReferenceCatalogs } from '../../db/catalog.ts';
import { db } from '../../db/index.ts';
import {
  branches,
  dentalConditionCatalog,
  dentalFindings,
  dentalPieces,
  dentalSurfaces,
  odontogramHistory,
  odontogramSnapshotItems,
  odontogramSnapshots,
  odontograms,
  professionals,
} from '../../db/schema.ts';
import { getSourceIp, recordAuditLog } from '../audit.ts';
import {
  type AuthRequest,
  hasBranchAccess,
  hasPatientAccess,
  requireAdmin,
  requireAppUser,
  requireFirebaseToken,
} from '../middleware/auth.ts';

export const odontogramRouter = Router();

odontogramRouter.use(requireFirebaseToken, requireAppUser);

odontogramRouter.get('/catalog', async (_req: AuthRequest, res) => {
  try {
    await ensureReferenceCatalogs();
    const [pieces, surfaces, conditions] = await Promise.all([
      db.select().from(dentalPieces).orderBy(dentalPieces.quadrant, dentalPieces.position),
      db.select().from(dentalSurfaces).orderBy(dentalSurfaces.id),
      db
        .select()
        .from(dentalConditionCatalog)
        .where(eq(dentalConditionCatalog.isActive, true))
        .orderBy(dentalConditionCatalog.sortOrder),
    ]);
    return res.json({ pieces, surfaces, conditions });
  } catch (error) {
    console.error('GET odontogram catalog failed:', error);
    return res.status(500).json({ error: 'Error al cargar catálogo odontológico FDI.' });
  }
});

odontogramRouter.post('/catalog/conditions', requireAdmin, async (req: AuthRequest, res) => {
  try {
    const { code, name, colorHex, category, allowsMultiple, isSurfaceSpecific } =
      req.body ?? {};
    if (!code || !name || !colorHex || !category) {
      return res.status(400).json({
        error: 'Código, nombre, color y categoría son obligatorios.',
      });
    }
    const [created] = await db
      .insert(dentalConditionCatalog)
      .values({
        code: String(code).trim().toUpperCase(),
        name: String(name).trim(),
        colorHex: String(colorHex).trim(),
        category: String(category).trim(),
        allowsMultiple: allowsMultiple !== false,
        isSurfaceSpecific: isSurfaceSpecific !== false,
        isActive: true,
        sortOrder: 99,
      })
      .returning();

    await recordAuditLog({
      userId: req.appUser!.id,
      action: 'ODONTOGRAM_CONDITION_CREATED',
      entityTable: 'dental_condition_catalog',
      entityId: created.id,
      sourceIp: getSourceIp(req),
      newData: created,
      reason: 'Alta de condición clínica en catálogo de odontograma',
    });

    return res.status(201).json(created);
  } catch (error) {
    console.error('POST catalog condition failed:', error);
    return res.status(500).json({ error: 'No se pudo agregar la condición dental.' });
  }
});

odontogramRouter.get('/patients/:id/odontogram', async (req: AuthRequest, res) => {
  try {
    const patientId = Number(req.params.id);
    if (!(await hasPatientAccess(req.appUser!, patientId))) {
      return res.status(403).json({ error: 'Acceso denegado al paciente.' });
    }

    const [odonto] = await db
      .select()
      .from(odontograms)
      .where(eq(odontograms.patientId, patientId))
      .limit(1);

    if (!odonto) {
      return res.status(404).json({ error: 'Odontograma no encontrado.' });
    }

    const [findings, history, snapshots] = await Promise.all([
      db
        .select({
          id: dentalFindings.id,
          pieceId: dentalFindings.pieceId,
          fdiCode: dentalPieces.fdiCode,
          toothName: dentalPieces.toothName,
          surfaceId: dentalFindings.surfaceId,
          surfaceCode: dentalSurfaces.code,
          surfaceName: dentalSurfaces.name,
          conditionId: dentalFindings.conditionId,
          conditionCode: dentalConditionCatalog.code,
          conditionName: dentalConditionCatalog.name,
          colorHex: dentalConditionCatalog.colorHex,
          category: dentalConditionCatalog.category,
          notes: dentalFindings.notes,
          recordedAt: dentalFindings.recordedAt,
          professionalName: professionals.fullName,
          branchId: dentalFindings.branchId,
          branchName: branches.tradeName,
        })
        .from(dentalFindings)
        .innerJoin(dentalPieces, eq(dentalFindings.pieceId, dentalPieces.id))
        .leftJoin(dentalSurfaces, eq(dentalFindings.surfaceId, dentalSurfaces.id))
        .innerJoin(
          dentalConditionCatalog,
          eq(dentalFindings.conditionId, dentalConditionCatalog.id)
        )
        .innerJoin(professionals, eq(dentalFindings.recordedBy, professionals.id))
        .innerJoin(branches, eq(dentalFindings.branchId, branches.id))
        .where(
          and(
            eq(dentalFindings.odontogramId, odonto.id),
            eq(dentalFindings.isActive, true)
          )
        )
        .orderBy(desc(dentalFindings.recordedAt)),
      db
        .select({
          id: odontogramHistory.id,
          pieceId: odontogramHistory.pieceId,
          fdiCode: dentalPieces.fdiCode,
          surfaceCode: dentalSurfaces.code,
          previousConditionId: odontogramHistory.previousConditionId,
          newConditionId: odontogramHistory.newConditionId,
          newConditionName: dentalConditionCatalog.name,
          action: odontogramHistory.action,
          reason: odontogramHistory.reason,
          notes: odontogramHistory.notes,
          professionalName: professionals.fullName,
          branchName: branches.tradeName,
          changedAt: odontogramHistory.changedAt,
        })
        .from(odontogramHistory)
        .innerJoin(dentalPieces, eq(odontogramHistory.pieceId, dentalPieces.id))
        .leftJoin(dentalSurfaces, eq(odontogramHistory.surfaceId, dentalSurfaces.id))
        .innerJoin(
          dentalConditionCatalog,
          eq(odontogramHistory.newConditionId, dentalConditionCatalog.id)
        )
        .innerJoin(professionals, eq(odontogramHistory.professionalId, professionals.id))
        .innerJoin(branches, eq(odontogramHistory.branchId, branches.id))
        .where(eq(odontogramHistory.odontogramId, odonto.id))
        .orderBy(desc(odontogramHistory.changedAt))
        .limit(200),
      db
        .select({
          id: odontogramSnapshots.id,
          capturedAt: odontogramSnapshots.capturedAt,
          professionalName: professionals.fullName,
          branchName: branches.tradeName,
        })
        .from(odontogramSnapshots)
        .innerJoin(
          professionals,
          eq(odontogramSnapshots.professionalId, professionals.id)
        )
        .innerJoin(branches, eq(odontogramSnapshots.branchId, branches.id))
        .where(eq(odontogramSnapshots.odontogramId, odonto.id))
        .orderBy(desc(odontogramSnapshots.capturedAt)),
    ]);

    return res.json({
      odontogram: odonto,
      findings,
      history,
      snapshots,
    });
  } catch (error) {
    console.error('GET odontogram failed:', error);
    return res.status(500).json({ error: 'Error al consultar el odontograma.' });
  }
});

odontogramRouter.patch('/patients/:id/odontogram/mode', async (req: AuthRequest, res) => {
  try {
    const patientId = Number(req.params.id);
    if (!(await hasPatientAccess(req.appUser!, patientId))) {
      return res.status(403).json({ error: 'Acceso denegado.' });
    }
    const { dentitionMode } = req.body ?? {};
    if (
      dentitionMode !== 'PERMANENT' &&
      dentitionMode !== 'TEMPORARY' &&
      dentitionMode !== 'MIXED'
    ) {
      return res.status(400).json({ error: 'Modo de dentición inválido.' });
    }
    const [updated] = await db
      .update(odontograms)
      .set({ dentitionMode, updatedAt: new Date() })
      .where(eq(odontograms.patientId, patientId))
      .returning();

    return res.json(updated);
  } catch (error) {
    console.error('PATCH odontogram mode failed:', error);
    return res.status(500).json({ error: 'No se pudo cambiar la dentición.' });
  }
});

odontogramRouter.post(
  '/patients/:id/odontogram/findings',
  async (req: AuthRequest, res) => {
    try {
      const patientId = Number(req.params.id);
      if (!(await hasPatientAccess(req.appUser!, patientId))) {
        return res.status(403).json({ error: 'Acceso denegado al paciente.' });
      }

      const {
        pieceId,
        surfaceId,
        conditionId,
        notes,
        branchId,
        reason,
        resolveFindingId,
      } = req.body ?? {};

      const resolvedBranchId = Number(
        branchId || req.appUser!.assignedBranchIds[0]
      );
      if (!resolvedBranchId || !hasBranchAccess(req.appUser!, resolvedBranchId)) {
        return res.status(403).json({ error: 'Sucursal no autorizada.' });
      }

      // Determine professionalId (if Admin without prof profile, pick first active or require professional)
      let profId = req.appUser!.professionalId;
      if (!profId && req.appUser!.roleCode === 'ADMIN_GENERAL') {
        const [anyProf] = await db.select().from(professionals).limit(1);
        profId = anyProf?.id ?? null;
      }
      if (!profId) {
        return res.status(400).json({
          error: 'Se requiere un perfil profesional activo para registrar hallazgos clínicos.',
        });
      }

      const [odonto] = await db
        .select()
        .from(odontograms)
        .where(eq(odontograms.patientId, patientId))
        .limit(1);
      if (!odonto) {
        return res.status(404).json({ error: 'Odontograma no encontrado.' });
      }

      const result = await db.transaction(async (tx) => {
        if (resolveFindingId) {
          const [existingFinding] = await tx
            .select()
            .from(dentalFindings)
            .where(
              and(
                eq(dentalFindings.id, Number(resolveFindingId)),
                eq(dentalFindings.odontogramId, odonto.id)
              )
            )
            .limit(1);

          if (!existingFinding) {
            throw new Error('FINDING_NOT_FOUND');
          }

          await tx
            .update(dentalFindings)
            .set({ isActive: false })
            .where(eq(dentalFindings.id, existingFinding.id));

          const [healthyCond] = await tx
            .select()
            .from(dentalConditionCatalog)
            .where(eq(dentalConditionCatalog.code, 'SANO'))
            .limit(1);

          await tx.insert(odontogramHistory).values({
            odontogramId: odonto.id,
            pieceId: existingFinding.pieceId,
            surfaceId: existingFinding.surfaceId,
            previousConditionId: existingFinding.conditionId,
            newConditionId: conditionId
              ? Number(conditionId)
              : healthyCond?.id || existingFinding.conditionId,
            action: 'RESOLVED',
            reason: reason?.trim() || 'Resolución o cambio de estado dental',
            notes: notes?.trim() || null,
            professionalId: profId!,
            branchId: resolvedBranchId,
          });
        }

        let createdFinding = null;
        if (pieceId && conditionId && !resolveFindingId) {
          const [condMeta] = await tx
            .select()
            .from(dentalConditionCatalog)
            .where(eq(dentalConditionCatalog.id, Number(conditionId)))
            .limit(1);
          if (!condMeta) {
            throw new Error('CONDITION_NOT_FOUND');
          }

          const existingOnPiece = await tx
            .select()
            .from(dentalFindings)
            .where(
              and(
                eq(dentalFindings.odontogramId, odonto.id),
                eq(dentalFindings.pieceId, Number(pieceId)),
                eq(dentalFindings.isActive, true)
              )
            );

          // If new condition is exclusive (e.g. SANO or AUSENTE), deactivate incompatible active findings
          if (!condMeta.allowsMultiple) {
            for (const f of existingOnPiece) {
              await tx
                .update(dentalFindings)
                .set({ isActive: false })
                .where(eq(dentalFindings.id, f.id));
            }
          } else {
            // If piece was marked SANO, replace SANO with actual finding
            const [healthyCond] = await tx
              .select()
              .from(dentalConditionCatalog)
              .where(eq(dentalConditionCatalog.code, 'SANO'))
              .limit(1);
            if (healthyCond) {
              for (const f of existingOnPiece) {
                if (f.conditionId === healthyCond.id) {
                  await tx
                    .update(dentalFindings)
                    .set({ isActive: false })
                    .where(eq(dentalFindings.id, f.id));
                }
              }
            }
          }

          const [inserted] = await tx
            .insert(dentalFindings)
            .values({
              odontogramId: odonto.id,
              pieceId: Number(pieceId),
              surfaceId: surfaceId ? Number(surfaceId) : null,
              conditionId: Number(conditionId),
              notes: notes?.trim() || null,
              isActive: true,
              recordedBy: profId!,
              branchId: resolvedBranchId,
            })
            .returning();
          createdFinding = inserted;

          await tx.insert(odontogramHistory).values({
            odontogramId: odonto.id,
            pieceId: Number(pieceId),
            surfaceId: surfaceId ? Number(surfaceId) : null,
            previousConditionId: existingOnPiece[0]?.conditionId ?? null,
            newConditionId: Number(conditionId),
            action: 'ADDED',
            reason: reason?.trim() || 'Registro clínico en odontograma',
            notes: notes?.trim() || null,
            professionalId: profId!,
            branchId: resolvedBranchId,
          });
        }

        const [updatedOdonto] = await tx
          .update(odontograms)
          .set({ version: odonto.version + 1, updatedAt: new Date() })
          .where(eq(odontograms.id, odonto.id))
          .returning();

        await recordAuditLog(
          {
            userId: req.appUser!.id,
            branchId: resolvedBranchId,
            action: resolveFindingId
              ? 'ODONTOGRAM_FINDING_RESOLVED'
              : 'ODONTOGRAM_FINDING_ADDED',
            entityTable: 'odontograms',
            entityId: odonto.id,
            sourceIp: getSourceIp(req),
            newData: { pieceId, surfaceId, conditionId, resolveFindingId },
            reason: reason?.trim() || 'Actualización clínica de odontograma',
          },
          tx
        );

        return { finding: createdFinding, version: updatedOdonto.version };
      });

      return res.status(201).json(result);
    } catch (error: any) {
      if (error?.message === 'FINDING_NOT_FOUND') {
        return res.status(404).json({ error: 'Hallazgo dental no encontrado.' });
      }
      if (error?.message === 'CONDITION_NOT_FOUND') {
        return res.status(404).json({ error: 'Condición dental no encontrada.' });
      }
      console.error('POST odontogram finding failed:', error);
      return res.status(500).json({ error: 'No se pudo actualizar el odontograma.' });
    }
  }
);

odontogramRouter.get(
  '/patients/:id/odontogram/snapshots/:snapshotId',
  async (req: AuthRequest, res) => {
    try {
      const patientId = Number(req.params.id);
      const snapshotId = Number(req.params.snapshotId);
      if (!(await hasPatientAccess(req.appUser!, patientId))) {
        return res.status(403).json({ error: 'Acceso denegado.' });
      }

      const [snapshot] = await db
        .select({
          id: odontogramSnapshots.id,
          patientId: odontogramSnapshots.patientId,
          capturedAt: odontogramSnapshots.capturedAt,
          branchName: branches.tradeName,
          professionalName: professionals.fullName,
        })
        .from(odontogramSnapshots)
        .innerJoin(branches, eq(odontogramSnapshots.branchId, branches.id))
        .innerJoin(
          professionals,
          eq(odontogramSnapshots.professionalId, professionals.id)
        )
        .where(
          and(
            eq(odontogramSnapshots.id, snapshotId),
            eq(odontogramSnapshots.patientId, patientId)
          )
        )
        .limit(1);

      if (!snapshot) {
        return res.status(404).json({ error: 'Fotografía lógica no encontrada.' });
      }

      const items = await db
        .select({
          id: odontogramSnapshotItems.id,
          pieceId: odontogramSnapshotItems.pieceId,
          fdiCode: dentalPieces.fdiCode,
          toothName: dentalPieces.toothName,
          surfaceCode: dentalSurfaces.code,
          conditionId: odontogramSnapshotItems.conditionId,
          conditionCode: dentalConditionCatalog.code,
          conditionName: dentalConditionCatalog.name,
          colorHex: dentalConditionCatalog.colorHex,
          notes: odontogramSnapshotItems.notes,
        })
        .from(odontogramSnapshotItems)
        .innerJoin(dentalPieces, eq(odontogramSnapshotItems.pieceId, dentalPieces.id))
        .leftJoin(
          dentalSurfaces,
          eq(odontogramSnapshotItems.surfaceId, dentalSurfaces.id)
        )
        .innerJoin(
          dentalConditionCatalog,
          eq(odontogramSnapshotItems.conditionId, dentalConditionCatalog.id)
        )
        .where(eq(odontogramSnapshotItems.snapshotId, snapshotId));

      return res.json({ snapshot, items });
    } catch (error) {
      console.error('GET snapshot failed:', error);
      return res.status(500).json({ error: 'Error al consultar fotografía histórica.' });
    }
  }
);
