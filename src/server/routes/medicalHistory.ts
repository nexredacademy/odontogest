import { and, desc, eq } from 'drizzle-orm';
import { Router } from 'express';
import { db } from '../../db/index.ts';
import {
  branches,
  medicalConditions,
  medicalHistories,
  medicalHistoryLogs,
  users,
} from '../../db/schema.ts';
import { getSourceIp, recordAuditLog } from '../audit.ts';
import {
  type AuthRequest,
  hasBranchAccess,
  hasPatientAccess,
  requireAppUser,
  requireFirebaseToken,
} from '../middleware/auth.ts';

export const medicalHistoryRouter = Router({ mergeParams: true });

medicalHistoryRouter.use(requireFirebaseToken, requireAppUser);

export const MANDATORY_CONDITION_KEYS = [
  'diabetes',
  'gastritis',
  'hypertension',
  'hypotension',
  'drug_allergies',
  'pregnancy',
  'coagulation_issues',
  'heart_disease',
  'medication_use',
  'prior_surgeries',
] as const;

medicalHistoryRouter.get('/', async (req: AuthRequest, res) => {
  try {
    const patientId = Number(req.params.id);
    if (!Number.isInteger(patientId) || patientId <= 0) {
      return res.status(400).json({ error: 'ID de paciente inválido.' });
    }
    if (!(await hasPatientAccess(req.appUser!, patientId))) {
      return res.status(403).json({ error: 'Acceso denegado al expediente.' });
    }

    const [history] = await db
      .select()
      .from(medicalHistories)
      .where(eq(medicalHistories.patientId, patientId))
      .limit(1);

    if (!history) {
      return res.status(404).json({ error: 'Historia médica no encontrada.' });
    }

    const [conditions, logs] = await Promise.all([
      db
        .select()
        .from(medicalConditions)
        .where(eq(medicalConditions.medicalHistoryId, history.id))
        .orderBy(medicalConditions.id),
      db
        .select({
          id: medicalHistoryLogs.id,
          conditionKey: medicalHistoryLogs.conditionKey,
          previousValue: medicalHistoryLogs.previousValue,
          newValue: medicalHistoryLogs.newValue,
          reason: medicalHistoryLogs.reason,
          changedAt: medicalHistoryLogs.changedAt,
          changedByName: users.displayName,
          branchName: branches.tradeName,
        })
        .from(medicalHistoryLogs)
        .innerJoin(users, eq(medicalHistoryLogs.changedBy, users.id))
        .innerJoin(branches, eq(medicalHistoryLogs.branchId, branches.id))
        .where(eq(medicalHistoryLogs.medicalHistoryId, history.id))
        .orderBy(desc(medicalHistoryLogs.changedAt)),
    ]);

    const alerts = conditions
      .filter((c) => c.answer === 'YES')
      .map((c) => ({
        conditionKey: c.conditionKey,
        label: c.label,
        details: c.details,
      }));

    return res.json({
      history,
      conditions,
      alerts,
      logs,
    });
  } catch (error) {
    console.error('GET medical-history failed:', error);
    return res.status(500).json({ error: 'Error al consultar antecedentes médicos.' });
  }
});

medicalHistoryRouter.put('/', async (req: AuthRequest, res) => {
  try {
    const patientId = Number(req.params.id);
    if (!Number.isInteger(patientId) || patientId <= 0) {
      return res.status(400).json({ error: 'ID de paciente inválido.' });
    }
    if (!(await hasPatientAccess(req.appUser!, patientId))) {
      return res.status(403).json({ error: 'Acceso denegado al expediente.' });
    }

    const {
      branchId,
      conditions,
      currentMedications,
      allergyType,
      allergyMedications,
      medicalObservations,
      otherConditions,
      reason,
      confirmHistory,
    } = req.body ?? {};

    const [history] = await db
      .select()
      .from(medicalHistories)
      .where(eq(medicalHistories.patientId, patientId))
      .limit(1);

    if (!history) {
      return res.status(404).json({ error: 'Historia clínica no encontrada.' });
    }

    const resolvedBranchId = Number(branchId || history.branchId);
    if (!hasBranchAccess(req.appUser!, resolvedBranchId)) {
      return res.status(403).json({ error: 'No tiene acceso a la sucursal especificada.' });
    }

    if (history.isConfirmed && (!reason || String(reason).trim().length < 3)) {
      return res.status(400).json({
        error:
          'Los antecedentes confirmados requieren un motivo explícito de modificación o adenda auditada.',
      });
    }

    if (!Array.isArray(conditions)) {
      return res.status(400).json({ error: 'Debe enviar la lista de condiciones médicas.' });
    }

    // Validate YES responses require details
    for (const item of conditions) {
      if (item.answer === 'YES' && (!item.details || String(item.details).trim().length === 0)) {
        return res.status(400).json({
          error: `Debe especificar los detalles para la respuesta afirmativa en: ${item.label || item.conditionKey}.`,
        });
      }
      if (item.conditionKey !== 'pregnancy' && item.answer === 'NOT_APPLICABLE') {
        return res.status(400).json({
          error: `La opción "No aplica" solo está habilitada para Embarazo.`,
        });
      }
    }

    const changeReason =
      reason?.trim() || 'Registro inicial de antecedentes médicos';

    const updated = await db.transaction(async (tx) => {
      const existingConds = await tx
        .select()
        .from(medicalConditions)
        .where(eq(medicalConditions.medicalHistoryId, history.id));

      for (const item of conditions) {
        const prev = existingConds.find((c) => c.conditionKey === item.conditionKey);
        const nextAnswer = String(item.answer);
        const nextDetails = item.details?.trim() || null;

        if (prev) {
          const prevCombined = `${prev.answer}${prev.details ? `: ${prev.details}` : ''}`;
          const nextCombined = `${nextAnswer}${nextDetails ? `: ${nextDetails}` : ''}`;

          if (prevCombined !== nextCombined) {
            await tx.insert(medicalHistoryLogs).values({
              medicalHistoryId: history.id,
              conditionKey: item.conditionKey,
              previousValue: prevCombined,
              newValue: nextCombined,
              reason: changeReason,
              changedBy: req.appUser!.id,
              branchId: resolvedBranchId,
            });
          }

          await tx
            .update(medicalConditions)
            .set({
              answer: nextAnswer,
              details: nextDetails,
              updatedBy: req.appUser!.id,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(medicalConditions.medicalHistoryId, history.id),
                eq(medicalConditions.conditionKey, item.conditionKey)
              )
            );
        }
      }

      const summaryFields: Array<{
        key: string;
        prevVal: string | null;
        nextVal: string | null;
      }> = [
        {
          key: 'current_medications',
          prevVal: history.currentMedications,
          nextVal: currentMedications?.trim() || null,
        },
        {
          key: 'allergy_type',
          prevVal: history.allergyType,
          nextVal: allergyType?.trim() || null,
        },
        {
          key: 'allergy_medications',
          prevVal: history.allergyMedications,
          nextVal: allergyMedications?.trim() || null,
        },
        {
          key: 'medical_observations',
          prevVal: history.medicalObservations,
          nextVal: medicalObservations?.trim() || null,
        },
        {
          key: 'other_conditions',
          prevVal: history.otherConditions,
          nextVal: otherConditions?.trim() || null,
        },
      ];

      for (const f of summaryFields) {
        if ((f.prevVal || '') !== (f.nextVal || '')) {
          await tx.insert(medicalHistoryLogs).values({
            medicalHistoryId: history.id,
            conditionKey: f.key,
            previousValue: f.prevVal || 'Sin registro',
            newValue: f.nextVal || 'Sin registro',
            reason: changeReason,
            changedBy: req.appUser!.id,
            branchId: resolvedBranchId,
          });
        }
      }

      const [updatedHist] = await tx
        .update(medicalHistories)
        .set({
          currentMedications: currentMedications?.trim() || null,
          allergyType: allergyType?.trim() || null,
          allergyMedications: allergyMedications?.trim() || null,
          medicalObservations: medicalObservations?.trim() || null,
          otherConditions: otherConditions?.trim() || null,
          isConfirmed: confirmHistory !== false ? true : history.isConfirmed,
          updatedAt: new Date(),
        })
        .where(eq(medicalHistories.id, history.id))
        .returning();

      await recordAuditLog(
        {
          userId: req.appUser!.id,
          branchId: resolvedBranchId,
          action: history.isConfirmed
            ? 'MEDICAL_HISTORY_AMENDED'
            : 'MEDICAL_HISTORY_CONFIRMED',
          entityTable: 'medical_histories',
          entityId: history.id,
          sourceIp: getSourceIp(req),
          newData: { patientId, reason: changeReason },
          reason: changeReason,
        },
        tx
      );

      return updatedHist;
    });

    return res.json(updated);
  } catch (error) {
    console.error('PUT medical-history failed:', error);
    return res.status(500).json({ error: 'No se pudieron guardar los antecedentes médicos.' });
  }
});
