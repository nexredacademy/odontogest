import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { Router } from 'express';
import { db } from '../../db/index.ts';
import {
  branches,
  charges,
  clinicalRecords,
  clinicalSessions,
  dentalFindings,
  dentalPieces,
  dentalSurfaces,
  odontogramSnapshotItems,
  odontogramSnapshots,
  odontograms,
  procedures,
  professionals,
  treatmentPlans,
} from '../../db/schema.ts';
import { getSourceIp, recordAuditLog } from '../audit.ts';
import {
  type AuthRequest,
  hasBranchAccess,
  hasPatientAccess,
  requireAppUser,
  requireFirebaseToken,
} from '../middleware/auth.ts';

export const treatmentsRouter = Router();

treatmentsRouter.use(requireFirebaseToken, requireAppUser);

const VALID_PLAN_STATUSES = [
  'PROPOSED',
  'PENDING_APPROVAL',
  'APPROVED',
  'IN_TREATMENT',
  'SUSPENDED',
  'COMPLETED',
  'CANCELLED',
] as const;

treatmentsRouter.get('/patients/:id/treatment-plans', async (req: AuthRequest, res) => {
  try {
    const patientId = Number(req.params.id);
    if (!(await hasPatientAccess(req.appUser!, patientId))) {
      return res.status(403).json({ error: 'Acceso denegado.' });
    }

    const plans = await db
      .select({
        plan: treatmentPlans,
        professionalName: professionals.fullName,
        branchName: branches.tradeName,
      })
      .from(treatmentPlans)
      .innerJoin(professionals, eq(treatmentPlans.professionalId, professionals.id))
      .innerJoin(branches, eq(treatmentPlans.branchId, branches.id))
      .where(eq(treatmentPlans.patientId, patientId))
      .orderBy(desc(treatmentPlans.createdAt));

    const planIds = plans.map((p) => p.plan.id);
    const procRows =
      planIds.length > 0
        ? await db
            .select({
              id: procedures.id,
              treatmentPlanId: procedures.treatmentPlanId,
              pieceId: procedures.pieceId,
              fdiCode: dentalPieces.fdiCode,
              surfaceId: procedures.surfaceId,
              surfaceCode: dentalSurfaces.code,
              procedureName: procedures.procedureName,
              clinicalNotes: procedures.clinicalNotes,
              unitCostBs: procedures.unitCostBs,
              status: procedures.status,
              createdAt: procedures.createdAt,
            })
            .from(procedures)
            .leftJoin(dentalPieces, eq(procedures.pieceId, dentalPieces.id))
            .leftJoin(dentalSurfaces, eq(procedures.surfaceId, dentalSurfaces.id))
            .where(inArray(procedures.treatmentPlanId, planIds))
            .orderBy(procedures.id)
        : [];

    const result = plans.map((p) => ({
      ...p.plan,
      professionalName: p.professionalName,
      branchName: p.branchName,
      procedures: procRows.filter((pr) => pr.treatmentPlanId === p.plan.id),
    }));

    return res.json(result);
  } catch (error) {
    console.error('GET treatment-plans failed:', error);
    return res.status(500).json({ error: 'Error al consultar planes de tratamiento.' });
  }
});

treatmentsRouter.post('/patients/:id/treatment-plans', async (req: AuthRequest, res) => {
  try {
    const patientId = Number(req.params.id);
    if (!(await hasPatientAccess(req.appUser!, patientId))) {
      return res.status(403).json({ error: 'Acceso denegado.' });
    }

    const { branchId, professionalId, diagnosis, status, notes, items, generateCharge } =
      req.body ?? {};

    const resolvedBranchId = Number(
      branchId || req.appUser!.assignedBranchIds[0]
    );
    if (!resolvedBranchId || !hasBranchAccess(req.appUser!, resolvedBranchId)) {
      return res.status(403).json({ error: 'Sucursal no autorizada.' });
    }

    let resolvedProfId = Number(professionalId || req.appUser!.professionalId);
    if (!resolvedProfId && req.appUser!.roleCode === 'ADMIN_GENERAL') {
      const [anyProf] = await db.select().from(professionals).limit(1);
      resolvedProfId = anyProf?.id ?? 0;
    }
    if (!resolvedProfId || !diagnosis) {
      return res.status(400).json({
        error: 'Profesional responsable y diagnóstico clínico son obligatorios.',
      });
    }

    const planStatus = VALID_PLAN_STATUSES.includes(status) ? status : 'PROPOSED';
    const procItems = Array.isArray(items) ? items : [];
    const totalEstimated = procItems.reduce(
      (sum, item) => sum + Math.max(0, Number(item.unitCostBs || 0)),
      0
    );

    const created = await db.transaction(async (tx) => {
      const [{ maxId }] = await tx
        .select({ maxId: sql<number>`COALESCE(MAX(${treatmentPlans.id}), 0)` })
        .from(treatmentPlans);
      const planCode = `PT-${String(Number(maxId) + 1).padStart(6, '0')}`;

      const [plan] = await tx
        .insert(treatmentPlans)
        .values({
          planCode,
          patientId,
          professionalId: resolvedProfId,
          branchId: resolvedBranchId,
          diagnosis: String(diagnosis).trim(),
          status: planStatus,
          estimatedTotalBs: totalEstimated.toFixed(2),
          notes: notes?.trim() || null,
        })
        .returning();

      const insertedProcs = [];
      for (const item of procItems) {
        if (!item.procedureName) continue;
        const [p] = await tx
          .insert(procedures)
          .values({
            treatmentPlanId: plan.id,
            pieceId: item.pieceId ? Number(item.pieceId) : null,
            surfaceId: item.surfaceId ? Number(item.surfaceId) : null,
            procedureName: String(item.procedureName).trim(),
            clinicalNotes: item.clinicalNotes?.trim() || null,
            unitCostBs: Math.max(0, Number(item.unitCostBs || 0)).toFixed(2),
            status: 'PLANNED',
          })
          .returning();
        insertedProcs.push(p);
      }

      if (generateCharge && totalEstimated > 0) {
        const [{ maxChargeId }] = await tx
          .select({ maxChargeId: sql<number>`COALESCE(MAX(${charges.id}), 0)` })
          .from(charges);
        const chargeCode = `CRG-${String(Number(maxChargeId) + 1).padStart(6, '0')}`;
        await tx.insert(charges).values({
          chargeCode,
          patientId,
          branchId: resolvedBranchId,
          treatmentPlanId: plan.id,
          concept: `Plan ${plan.planCode}: ${plan.diagnosis}`,
          initialAmountBs: totalEstimated.toFixed(2),
          status: 'ACTIVE',
          createdBy: req.appUser!.id,
        });
      }

      await recordAuditLog(
        {
          userId: req.appUser!.id,
          branchId: resolvedBranchId,
          action: 'TREATMENT_PLAN_CREATED',
          entityTable: 'treatment_plans',
          entityId: plan.id,
          sourceIp: getSourceIp(req),
          newData: { planCode: plan.planCode, status: plan.status, totalEstimated },
          reason: 'Creación de plan de tratamiento odontológico',
        },
        tx
      );

      return { ...plan, procedures: insertedProcs };
    });

    return res.status(201).json(created);
  } catch (error) {
    console.error('POST treatment-plan failed:', error);
    return res.status(500).json({ error: 'No se pudo crear el plan de tratamiento.' });
  }
});

treatmentsRouter.patch(
  '/patients/:id/treatment-plans/:planId',
  async (req: AuthRequest, res) => {
    try {
      const patientId = Number(req.params.id);
      const planId = Number(req.params.planId);
      if (!(await hasPatientAccess(req.appUser!, patientId))) {
        return res.status(403).json({ error: 'Acceso denegado.' });
      }

      const [current] = await db
        .select()
        .from(treatmentPlans)
        .where(
          and(
            eq(treatmentPlans.id, planId),
            eq(treatmentPlans.patientId, patientId)
          )
        )
        .limit(1);

      if (!current) {
        return res.status(404).json({ error: 'Plan de tratamiento no encontrado.' });
      }

      const { status, notes, diagnosis, reason } = req.body ?? {};
      if (status && !VALID_PLAN_STATUSES.includes(status)) {
        return res.status(400).json({ error: 'Estado de plan inválido.' });
      }

      const [updated] = await db
        .update(treatmentPlans)
        .set({
          status: status || current.status,
          notes: notes !== undefined ? notes?.trim() || null : current.notes,
          diagnosis: diagnosis?.trim() || current.diagnosis,
          updatedAt: new Date(),
        })
        .where(eq(treatmentPlans.id, planId))
        .returning();

      await recordAuditLog({
        userId: req.appUser!.id,
        branchId: current.branchId,
        action: 'TREATMENT_PLAN_UPDATED',
        entityTable: 'treatment_plans',
        entityId: planId,
        sourceIp: getSourceIp(req),
        previousData: { status: current.status },
        newData: { status: updated.status },
        reason: reason?.trim() || 'Actualización de estado de plan de tratamiento',
      });

      return res.json(updated);
    } catch (error) {
      console.error('PATCH treatment-plan failed:', error);
      return res.status(500).json({ error: 'No se pudo actualizar el plan.' });
    }
  }
);

// Clinical Sessions (Atenciones y evolución; captures automatic odontogram snapshot)
treatmentsRouter.get('/patients/:id/sessions', async (req: AuthRequest, res) => {
  try {
    const patientId = Number(req.params.id);
    if (!(await hasPatientAccess(req.appUser!, patientId))) {
      return res.status(403).json({ error: 'Acceso denegado.' });
    }

    const sessions = await db
      .select({
        session: clinicalSessions,
        professionalName: professionals.fullName,
        branchName: branches.tradeName,
        planCode: treatmentPlans.planCode,
      })
      .from(clinicalSessions)
      .innerJoin(professionals, eq(clinicalSessions.professionalId, professionals.id))
      .innerJoin(branches, eq(clinicalSessions.branchId, branches.id))
      .leftJoin(
        treatmentPlans,
        eq(clinicalSessions.treatmentPlanId, treatmentPlans.id)
      )
      .where(eq(clinicalSessions.patientId, patientId))
      .orderBy(desc(clinicalSessions.sessionDate), desc(clinicalSessions.createdAt));

    const sessionIds = sessions.map((s) => s.session.id);
    const records =
      sessionIds.length > 0
        ? await db
            .select({
              id: clinicalRecords.id,
              sessionId: clinicalRecords.sessionId,
              procedureId: clinicalRecords.procedureId,
              pieceId: clinicalRecords.pieceId,
              fdiCode: dentalPieces.fdiCode,
              toothName: dentalPieces.toothName,
              surfaceId: clinicalRecords.surfaceId,
              surfaceCode: dentalSurfaces.code,
              workPerformed: clinicalRecords.workPerformed,
              procedureCostBs: clinicalRecords.procedureCostBs,
              evolutionNotes: clinicalRecords.evolutionNotes,
            })
            .from(clinicalRecords)
            .innerJoin(dentalPieces, eq(clinicalRecords.pieceId, dentalPieces.id))
            .leftJoin(dentalSurfaces, eq(clinicalRecords.surfaceId, dentalSurfaces.id))
            .where(inArray(clinicalRecords.sessionId, sessionIds))
            .orderBy(clinicalRecords.id)
        : [];

    const result = sessions.map((s) => ({
      ...s.session,
      professionalName: s.professionalName,
      branchName: s.branchName,
      planCode: s.planCode,
      records: records.filter((r) => r.sessionId === s.session.id),
    }));

    return res.json(result);
  } catch (error) {
    console.error('GET sessions failed:', error);
    return res.status(500).json({ error: 'Error al consultar atenciones clínicas.' });
  }
});

treatmentsRouter.post('/patients/:id/sessions', async (req: AuthRequest, res) => {
  try {
    const patientId = Number(req.params.id);
    if (!(await hasPatientAccess(req.appUser!, patientId))) {
      return res.status(403).json({ error: 'Acceso denegado.' });
    }

    const {
      branchId,
      professionalId,
      treatmentPlanId,
      sessionDate,
      startTime,
      endTime,
      clinicalDescription,
      observations,
      records,
      createChargeFromSession,
      clientOpUuid,
    } = req.body ?? {};

    const resolvedBranchId = Number(
      branchId || req.appUser!.assignedBranchIds[0]
    );
    if (!resolvedBranchId || !hasBranchAccess(req.appUser!, resolvedBranchId)) {
      return res.status(403).json({ error: 'Sucursal no autorizada.' });
    }

    let resolvedProfId = Number(professionalId || req.appUser!.professionalId);
    if (!resolvedProfId && req.appUser!.roleCode === 'ADMIN_GENERAL') {
      const [anyProf] = await db.select().from(professionals).limit(1);
      resolvedProfId = anyProf?.id ?? 0;
    }

    if (
      !resolvedProfId ||
      !sessionDate ||
      !startTime ||
      !clinicalDescription ||
      !Array.isArray(records) ||
      records.length === 0
    ) {
      return res.status(400).json({
        error:
          'Sucursal, profesional, fecha, hora de inicio, descripción clínica y al menos una pieza intervenida son obligatorios.',
      });
    }

    // Idempotency check if sent from offline queue
    if (clientOpUuid) {
      const existingOp = await db
        .select()
        .from(clinicalSessions)
        .where(eq(clinicalSessions.clientOpUuid, String(clientOpUuid)))
        .limit(1);
      if (existingOp.length > 0) {
        return res.status(200).json({ deduplicated: true, session: existingOp[0] });
      }
    }

    const created = await db.transaction(async (tx) => {
      // 1. Capture logical snapshot of current odontogram at the moment of care
      const [odonto] = await tx
        .select()
        .from(odontograms)
        .where(eq(odontograms.patientId, patientId))
        .limit(1);

      let snapshotId: number | null = null;
      if (odonto) {
        const [snap] = await tx
          .insert(odontogramSnapshots)
          .values({
            odontogramId: odonto.id,
            patientId,
            branchId: resolvedBranchId,
            professionalId: resolvedProfId,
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
          treatmentPlanId: treatmentPlanId ? Number(treatmentPlanId) : null,
          professionalId: resolvedProfId,
          branchId: resolvedBranchId,
          sessionDate: String(sessionDate).trim(),
          startTime: String(startTime).trim(),
          endTime: endTime?.trim() || null,
          clinicalDescription: String(clinicalDescription).trim(),
          observations: observations?.trim() || null,
          snapshotId,
          clientOpUuid: clientOpUuid ? String(clientOpUuid) : null,
        })
        .returning();

      let totalSessionCost = 0;
      const insertedRecords = [];
      for (const rec of records) {
        const cost = Math.max(0, Number(rec.procedureCostBs || 0));
        totalSessionCost += cost;
        const [cr] = await tx
          .insert(clinicalRecords)
          .values({
            sessionId: session.id,
            procedureId: rec.procedureId ? Number(rec.procedureId) : null,
            pieceId: Number(rec.pieceId),
            surfaceId: rec.surfaceId ? Number(rec.surfaceId) : null,
            workPerformed: String(rec.workPerformed).trim(),
            procedureCostBs: cost.toFixed(2),
            evolutionNotes: rec.evolutionNotes?.trim() || null,
          })
          .returning();
        insertedRecords.push(cr);

        if (rec.procedureId && rec.markProcedureStatus) {
          await tx
            .update(procedures)
            .set({ status: String(rec.markProcedureStatus) })
            .where(eq(procedures.id, Number(rec.procedureId)));
        }
      }

      if (treatmentPlanId) {
        const [plan] = await tx
          .select()
          .from(treatmentPlans)
          .where(eq(treatmentPlans.id, Number(treatmentPlanId)))
          .limit(1);
        if (plan && (plan.status === 'APPROVED' || plan.status === 'PROPOSED' || plan.status === 'PENDING_APPROVAL')) {
          await tx
            .update(treatmentPlans)
            .set({ status: 'IN_TREATMENT', updatedAt: new Date() })
            .where(eq(treatmentPlans.id, plan.id));
        }
      }

      if (createChargeFromSession && totalSessionCost > 0) {
        const [{ maxChargeId }] = await tx
          .select({ maxChargeId: sql<number>`COALESCE(MAX(${charges.id}), 0)` })
          .from(charges);
        const chargeCode = `CRG-${String(Number(maxChargeId) + 1).padStart(6, '0')}`;
        await tx.insert(charges).values({
          chargeCode,
          patientId,
          branchId: resolvedBranchId,
          treatmentPlanId: treatmentPlanId ? Number(treatmentPlanId) : null,
          sessionId: session.id,
          concept: `Atención ${session.sessionCode}: ${session.clinicalDescription.slice(0, 80)}`,
          initialAmountBs: totalSessionCost.toFixed(2),
          status: 'ACTIVE',
          createdBy: req.appUser!.id,
        });
      }

      await recordAuditLog(
        {
          userId: req.appUser!.id,
          branchId: resolvedBranchId,
          action: 'CLINICAL_SESSION_RECORDED',
          entityTable: 'clinical_sessions',
          entityId: session.id,
          sourceIp: getSourceIp(req),
          newData: {
            sessionCode: session.sessionCode,
            piecesCount: insertedRecords.length,
            snapshotId,
          },
          reason: 'Registro de atención odontológica y captura lógica de odontograma',
        },
        tx
      );

      return { ...session, records: insertedRecords };
    });

    return res.status(201).json(created);
  } catch (error) {
    console.error('POST clinical session failed:', error);
    return res.status(500).json({ error: 'No se pudo registrar la atención clínica.' });
  }
});
