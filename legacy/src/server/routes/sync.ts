import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { Router } from 'express';
import { db } from '../../db/index.ts';
import {
  clinicalRecords,
  clinicalSessions,
  dentalFindings,
  medicalConditions,
  medicalHistories,
  odontogramSnapshotItems,
  odontogramSnapshots,
  odontograms,
  patientAssignments,
  patients,
  professionals,
  syncOperations,
  treatmentPlans,
} from '../../db/schema.ts';
import { getSourceIp, recordAuditLog } from '../audit.ts';
import { sha256Hex } from '../crypto.ts';
import {
  type AuthRequest,
  hasBranchAccess,
  hasPatientAccess,
  requireAppUser,
  requireFirebaseToken,
} from '../middleware/auth.ts';

export const syncRouter = Router();

syncRouter.use(requireFirebaseToken, requireAppUser);

// Selective authorized bundle: ONLY assigned patients for dentists (never indiscriminate full-chain dump)
syncRouter.get('/bundle', async (req: AuthRequest, res) => {
  try {
    const isAdmin = req.appUser!.roleCode === 'ADMIN_GENERAL';
    const branchIdFilter = req.query.branchId ? Number(req.query.branchId) : null;

    let allowedPatientIds: number[] = [];
    if (!isAdmin) {
      if (!req.appUser!.professionalId) {
        return res.json({ syncedAt: new Date().toISOString(), patients: [] });
      }
      const assigned = await db
        .select({ patientId: patientAssignments.patientId })
        .from(patientAssignments)
        .where(
          and(
            eq(patientAssignments.professionalId, req.appUser!.professionalId),
            eq(patientAssignments.status, 'ACTIVE')
          )
        );
      allowedPatientIds = [...new Set(assigned.map((a) => a.patientId))];
    } else {
      // Admin downloads only selected branch (or latest 50 if none selected) to avoid indiscriminate storage
      const rows = branchIdFilter
        ? await db
            .select({ id: patients.id })
            .from(patients)
            .where(eq(patients.primaryBranchId, branchIdFilter))
            .limit(100)
        : await db.select({ id: patients.id }).from(patients).limit(50);
      allowedPatientIds = rows.map((r) => r.id);
    }

    if (allowedPatientIds.length === 0) {
      return res.json({ syncedAt: new Date().toISOString(), patients: [] });
    }

    const [ptRows, histRows, odontoRows, planRows, sessionRows] = await Promise.all([
      db.select().from(patients).where(inArray(patients.id, allowedPatientIds)),
      db
        .select()
        .from(medicalHistories)
        .where(inArray(medicalHistories.patientId, allowedPatientIds)),
      db.select().from(odontograms).where(inArray(odontograms.patientId, allowedPatientIds)),
      db
        .select()
        .from(treatmentPlans)
        .where(inArray(treatmentPlans.patientId, allowedPatientIds)),
      db
        .select()
        .from(clinicalSessions)
        .where(inArray(clinicalSessions.patientId, allowedPatientIds))
        .orderBy(desc(clinicalSessions.createdAt)),
    ]);

    const histIds = histRows.map((h) => h.id);
    const odontoIds = odontoRows.map((o) => o.id);

    const [condRows, findingRows] = await Promise.all([
      histIds.length > 0
        ? db
            .select()
            .from(medicalConditions)
            .where(inArray(medicalConditions.medicalHistoryId, histIds))
        : Promise.resolve([]),
      odontoIds.length > 0
        ? db
            .select()
            .from(dentalFindings)
            .where(
              and(
                inArray(dentalFindings.odontogramId, odontoIds),
                eq(dentalFindings.isActive, true)
              )
            )
        : Promise.resolve([]),
    ]);

    const bundle = ptRows.map((pt) => {
      const hist = histRows.find((h) => h.patientId === pt.id) || null;
      const odonto = odontoRows.find((o) => o.patientId === pt.id) || null;
      return {
        patient: pt,
        medicalHistory: hist
          ? {
              ...hist,
              conditions: condRows.filter((c) => c.medicalHistoryId === hist.id),
            }
          : null,
        odontogram: odonto
          ? {
              ...odonto,
              findings: findingRows.filter((f) => f.odontogramId === odonto.id),
            }
          : null,
        treatmentPlans: planRows.filter((p) => p.patientId === pt.id),
        recentSessions: sessionRows
          .filter((s) => s.patientId === pt.id)
          .slice(0, 15),
      };
    });

    return res.json({
      syncedAt: new Date().toISOString(),
      userEmail: req.appUser!.email,
      patients: bundle,
    });
  } catch (error) {
    console.error('GET /api/sync/bundle failed:', error);
    return res.status(500).json({ error: 'Error al descargar paquete de sincronización.' });
  }
});

// Process queued offline operations with idempotency + explicit conflict detection
syncRouter.post('/push', async (req: AuthRequest, res) => {
  try {
    const { operations } = req.body ?? {};
    if (!Array.isArray(operations)) {
      return res.status(400).json({ error: 'Debe enviar un arreglo de operaciones.' });
    }

    const results: Array<{
      clientOpUuid: string;
      status: 'SYNCED' | 'CONFLICT' | 'REJECTED' | 'DEDUPLICATED';
      syncOperationId?: number;
      message: string;
      serverState?: unknown;
    }> = [];

    for (const op of operations) {
      const clientOpUuid = String(op.clientOpUuid || '');
      if (!clientOpUuid) continue;

      // 1. Check idempotency
      const existingSync = await db
        .select()
        .from(syncOperations)
        .where(eq(syncOperations.clientOpUuid, clientOpUuid))
        .limit(1);

      if (existingSync.length > 0) {
        results.push({
          clientOpUuid,
          status: 'DEDUPLICATED',
          syncOperationId: existingSync[0].id,
          message: 'Operación ya procesada anteriormente (sin duplicación).',
        });
        continue;
      }

      const branchId = Number(op.branchId);
      const patientId = Number(op.patientId);
      const payloadHash = sha256Hex(JSON.stringify(op.payload || {}));

      // 2. Re-validate permissions and branch access
      if (!hasBranchAccess(req.appUser!, branchId)) {
        const [rejected] = await db
          .insert(syncOperations)
          .values({
            clientOpUuid,
            userId: req.appUser!.id,
            branchId: branchId || req.appUser!.assignedBranchIds[0] || 1,
            entityType: String(op.entityType || 'CLINICAL_SESSION'),
            entityId: String(patientId),
            payloadHash,
            baseVersion: op.baseVersion ?? null,
            status: 'REJECTED',
            conflictDetail: 'Permiso de sucursal revocado o no autorizado.',
          })
          .returning();
        results.push({
          clientOpUuid,
          status: 'REJECTED',
          syncOperationId: rejected.id,
          message: 'Permiso de sucursal no válido.',
        });
        continue;
      }

      if (!(await hasPatientAccess(req.appUser!, patientId))) {
        const [rejected] = await db
          .insert(syncOperations)
          .values({
            clientOpUuid,
            userId: req.appUser!.id,
            branchId,
            entityType: String(op.entityType || 'CLINICAL_SESSION'),
            entityId: String(patientId),
            payloadHash,
            baseVersion: op.baseVersion ?? null,
            status: 'REJECTED',
            conflictDetail: 'El profesional ya no está asignado a este paciente.',
          })
          .returning();
        results.push({
          clientOpUuid,
          status: 'REJECTED',
          syncOperationId: rejected.id,
          message: 'Paciente no asignado al profesional.',
        });
        continue;
      }

      // 3. Conflict detection (never silent overwrite on concurrent clinical modifications)
      const [odonto] = await db
        .select()
        .from(odontograms)
        .where(eq(odontograms.patientId, patientId))
        .limit(1);

      if (
        op.baseVersion !== undefined &&
        op.baseVersion !== null &&
        odonto &&
        Number(op.baseVersion) !== odonto.version
      ) {
        const [conflictRow] = await db
          .insert(syncOperations)
          .values({
            clientOpUuid,
            userId: req.appUser!.id,
            branchId,
            entityType: String(op.entityType || 'CLINICAL_SESSION'),
            entityId: String(patientId),
            payloadHash,
            baseVersion: Number(op.baseVersion),
            status: 'CONFLICT',
            conflictDetail: JSON.stringify({
              reason:
                'El expediente/odontograma del paciente fue actualizado en el servidor mientras operaba sin conexión.',
              expectedVersion: Number(op.baseVersion),
              currentServerVersion: odonto.version,
              offlinePayload: op.payload,
            }),
          })
          .returning();

        results.push({
          clientOpUuid,
          status: 'CONFLICT',
          syncOperationId: conflictRow.id,
          message:
            'Conflicto detectado: el expediente cambió en el servidor. Requiere resolución manual.',
          serverState: {
            currentVersion: odonto.version,
            updatedAt: odonto.updatedAt,
          },
        });
        continue;
      }

      // 4. Apply offline CLINICAL_SESSION safely inside transaction
      if (op.entityType === 'CLINICAL_SESSION') {
        let profId = req.appUser!.professionalId;
        if (!profId && req.appUser!.roleCode === 'ADMIN_GENERAL') {
          const [anyProf] = await db.select().from(professionals).limit(1);
          profId = anyProf?.id ?? null;
        }
        if (!profId) {
          results.push({
            clientOpUuid,
            status: 'REJECTED',
            message: 'Falta perfil profesional.',
          });
          continue;
        }

        const p = op.payload || {};
        const syncResult = await db.transaction(async (tx) => {
          let snapshotId: number | null = null;
          if (odonto) {
            const [snap] = await tx
              .insert(odontogramSnapshots)
              .values({
                odontogramId: odonto.id,
                patientId,
                branchId,
                professionalId: profId!,
              })
              .returning();
            snapshotId = snap.id;
            const activeFindings = await tx
              .select()
              .from(dentalFindings)
              .where(
                and(
                  eq(dentalFindings.odontogramId, odonto.id),
                  eq(dentalFindings.isActive, true)
                )
              );
            if (activeFindings.length > 0) {
              await tx.insert(odontogramSnapshotItems).values(
                activeFindings.map((f) => ({
                  snapshotId: snap.id,
                  pieceId: f.pieceId,
                  surfaceId: f.surfaceId,
                  conditionId: f.conditionId,
                  notes: f.notes,
                }))
              );
            }
          }

          const [{ maxId }] = await tx
            .select({ maxId: sql<number>`COALESCE(MAX(${clinicalSessions.id}), 0)` })
            .from(clinicalSessions);
          const sessionCode = `AT-${String(Number(maxId) + 1).padStart(6, '0')}`;

          const [session] = await tx
            .insert(clinicalSessions)
            .values({
              sessionCode,
              patientId,
              treatmentPlanId: p.treatmentPlanId ? Number(p.treatmentPlanId) : null,
              professionalId: profId!,
              branchId,
              sessionDate: String(p.sessionDate || new Date().toISOString().slice(0, 10)),
              startTime: String(p.startTime || '09:00'),
              endTime: p.endTime || null,
              clinicalDescription: String(p.clinicalDescription || 'Atención offline'),
              observations: p.observations || null,
              snapshotId,
              clientOpUuid,
            })
            .returning();

          if (Array.isArray(p.records)) {
            for (const rec of p.records) {
              await tx.insert(clinicalRecords).values({
                sessionId: session.id,
                procedureId: rec.procedureId ? Number(rec.procedureId) : null,
                pieceId: Number(rec.pieceId),
                surfaceId: rec.surfaceId ? Number(rec.surfaceId) : null,
                workPerformed: String(rec.workPerformed || 'Procedimiento registrado offline'),
                procedureCostBs: Number(rec.procedureCostBs || 0).toFixed(2),
                evolutionNotes: rec.evolutionNotes || null,
              });
            }
          }

          const [syncRow] = await tx
            .insert(syncOperations)
            .values({
              clientOpUuid,
              userId: req.appUser!.id,
              branchId,
              entityType: 'CLINICAL_SESSION',
              entityId: String(session.id),
              payloadHash,
              baseVersion: op.baseVersion ?? null,
              status: 'SYNCED',
              resolvedBy: req.appUser!.id,
              resolvedAt: new Date(),
            })
            .returning();

          await recordAuditLog(
            {
              userId: req.appUser!.id,
              branchId,
              action: 'OFFLINE_OPERATION_SYNCED',
              entityTable: 'clinical_sessions',
              entityId: session.id,
              sourceIp: getSourceIp(req),
              newData: { clientOpUuid, sessionCode: session.sessionCode },
              reason: 'Sincronización automática de operación registrada offline',
            },
            tx
          );

          return { session, syncRow };
        });

        results.push({
          clientOpUuid,
          status: 'SYNCED',
          syncOperationId: syncResult.syncRow.id,
          message: `Sesión ${syncResult.session.sessionCode} sincronizada correctamente.`,
        });
      }
    }

    return res.json({ results });
  } catch (error) {
    console.error('POST /api/sync/push failed:', error);
    return res.status(500).json({ error: 'Error al sincronizar cola offline.' });
  }
});

syncRouter.get('/conflicts', async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select()
      .from(syncOperations)
      .where(
        and(
          eq(syncOperations.userId, req.appUser!.id),
          eq(syncOperations.status, 'CONFLICT')
        )
      )
      .orderBy(desc(syncOperations.createdAt));
    return res.json(rows);
  } catch (error) {
    console.error('GET /api/sync/conflicts failed:', error);
    return res.status(500).json({ error: 'Error al consultar conflictos.' });
  }
});

syncRouter.post('/conflicts/:syncOpId/resolve', async (req: AuthRequest, res) => {
  try {
    const syncOpId = Number(req.params.syncOpId);
    const { resolution, resolutionNotes } = req.body ?? {};
    if (resolution !== 'KEEP_SERVER' && resolution !== 'APPLY_OFFLINE_AS_ADDENDUM') {
      return res.status(400).json({
        error: 'Resolución inválida (use KEEP_SERVER o APPLY_OFFLINE_AS_ADDENDUM).',
      });
    }

    const [opRow] = await db
      .select()
      .from(syncOperations)
      .where(eq(syncOperations.id, syncOpId))
      .limit(1);

    if (!opRow || opRow.status !== 'CONFLICT') {
      return res.status(404).json({ error: 'Conflicto pendiente no encontrado.' });
    }

    if (
      opRow.userId !== req.appUser!.id &&
      req.appUser!.roleCode !== 'ADMIN_GENERAL'
    ) {
      return res.status(403).json({ error: 'No autorizado para resolver este conflicto.' });
    }

    const detail = opRow.conflictDetail ? JSON.parse(opRow.conflictDetail) : {};
    const patientId = Number(opRow.entityId);

    const resolved = await db.transaction(async (tx) => {
      if (resolution === 'APPLY_OFFLINE_AS_ADDENDUM' && detail.offlinePayload) {
        const p = detail.offlinePayload;
        let profId = req.appUser!.professionalId;
        if (!profId && req.appUser!.roleCode === 'ADMIN_GENERAL') {
          const [anyProf] = await tx.select().from(professionals).limit(1);
          profId = anyProf?.id ?? null;
        }
        if (profId) {
          const [{ maxId }] = await tx
            .select({ maxId: sql<number>`COALESCE(MAX(${clinicalSessions.id}), 0)` })
            .from(clinicalSessions);
          const sessionCode = `AT-${String(Number(maxId) + 1).padStart(6, '0')}`;
          const [session] = await tx
            .insert(clinicalSessions)
            .values({
              sessionCode,
              patientId,
              treatmentPlanId: p.treatmentPlanId ? Number(p.treatmentPlanId) : null,
              professionalId: profId,
              branchId: opRow.branchId,
              sessionDate: String(p.sessionDate || new Date().toISOString().slice(0, 10)),
              startTime: String(p.startTime || '09:00'),
              endTime: p.endTime || null,
              clinicalDescription: `[Adenda tras conflicto offline] ${String(p.clinicalDescription || '')}`,
              observations: `${p.observations || ''} · Resolución: ${resolutionNotes || 'Aplicado manualmente'}`,
              clientOpUuid: opRow.clientOpUuid,
            })
            .returning();

          if (Array.isArray(p.records)) {
            for (const rec of p.records) {
              await tx.insert(clinicalRecords).values({
                sessionId: session.id,
                procedureId: rec.procedureId ? Number(rec.procedureId) : null,
                pieceId: Number(rec.pieceId),
                surfaceId: rec.surfaceId ? Number(rec.surfaceId) : null,
                workPerformed: String(rec.workPerformed || 'Procedimiento resuelto'),
                procedureCostBs: Number(rec.procedureCostBs || 0).toFixed(2),
                evolutionNotes: rec.evolutionNotes || null,
              });
            }
          }
        }
      }

      const [updatedSync] = await tx
        .update(syncOperations)
        .set({
          status: resolution === 'KEEP_SERVER' ? 'REJECTED' : 'SYNCED',
          resolvedBy: req.appUser!.id,
          resolvedAt: new Date(),
        })
        .where(eq(syncOperations.id, syncOpId))
        .returning();

      await recordAuditLog(
        {
          userId: req.appUser!.id,
          branchId: opRow.branchId,
          action: 'SYNC_CONFLICT_RESOLVED',
          entityTable: 'sync_operations',
          entityId: syncOpId,
          sourceIp: getSourceIp(req),
          newData: { resolution, clientOpUuid: opRow.clientOpUuid },
          reason:
            resolutionNotes?.trim() ||
            `Resolución manual de conflicto offline (${resolution})`,
        },
        tx
      );

      return updatedSync;
    });

    return res.json(resolved);
  } catch (error) {
    console.error('Resolve conflict failed:', error);
    return res.status(500).json({ error: 'No se pudo resolver el conflicto.' });
  }
});
