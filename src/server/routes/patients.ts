import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { Router } from 'express';
import { db } from '../../db/index.ts';
import {
  branches,
  consents,
  documents,
  guardians,
  medicalConditions,
  medicalHistories,
  odontograms,
  patientAssignments,
  patients,
  professionals,
  users,
} from '../../db/schema.ts';
import { getSourceIp, recordAuditLog } from '../audit.ts';
import { sha256Hex } from '../crypto.ts';
import {
  type AuthRequest,
  hasBranchAccess,
  hasPatientAccess,
  requireAdmin,
  requireAppUser,
  requireFirebaseToken,
} from '../middleware/auth.ts';

export const patientsRouter = Router();

patientsRouter.use(requireFirebaseToken, requireAppUser);

export function calculateAge(birthDateStr: string, refDate = new Date()): number {
  const parts = birthDateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return 0;
  const [y, m, d] = parts;
  let age = refDate.getUTCFullYear() - y;
  const currentMonth = refDate.getUTCMonth() + 1;
  const currentDay = refDate.getUTCDate();
  if (currentMonth < m || (currentMonth === m && currentDay < d)) {
    age--;
  }
  return Math.max(0, age);
}

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizePhone(value: string): string {
  return value.replace(/\D/g, '');
}

async function findPotentialDuplicates(input: {
  ci?: string | null;
  firstNames?: string;
  lastNames?: string;
  phone?: string;
}) {
  const all = await db
    .select({
      id: patients.id,
      patientCode: patients.patientCode,
      firstNames: patients.firstNames,
      lastNames: patients.lastNames,
      ci: patients.ci,
      birthDate: patients.birthDate,
      phone: patients.phone,
      primaryBranchId: patients.primaryBranchId,
      branchName: branches.tradeName,
    })
    .from(patients)
    .innerJoin(branches, eq(patients.primaryBranchId, branches.id));

  const ciNorm = input.ci ? input.ci.trim().toLowerCase() : '';
  const nameNorm =
    input.firstNames && input.lastNames
      ? normalizeText(`${input.firstNames} ${input.lastNames}`)
      : '';
  const phoneNorm = input.phone ? normalizePhone(input.phone) : '';

  const matches: Array<{
    id: number;
    patientCode: string;
    fullName: string;
    ci: string | null;
    phone: string;
    branchName: string;
    matchReasons: string[];
  }> = [];

  for (const p of all) {
    const reasons: string[] = [];
    if (ciNorm && p.ci && p.ci.trim().toLowerCase() === ciNorm) {
      reasons.push('CI coincidente');
    }
    if (
      nameNorm &&
      normalizeText(`${p.firstNames} ${p.lastNames}`) === nameNorm
    ) {
      reasons.push('Nombre completo coincidente');
    }
    if (phoneNorm && normalizePhone(p.phone) === phoneNorm && phoneNorm.length >= 6) {
      reasons.push('Teléfono coincidente');
    }
    if (reasons.length > 0) {
      matches.push({
        id: p.id,
        patientCode: p.patientCode,
        fullName: `${p.firstNames} ${p.lastNames}`,
        ci: p.ci,
        phone: p.phone,
        branchName: p.branchName,
        matchReasons: reasons,
      });
    }
  }

  return matches;
}

patientsRouter.post('/check-duplicates', async (req: AuthRequest, res) => {
  try {
    const { ci, firstNames, lastNames, phone } = req.body ?? {};
    const matches = await findPotentialDuplicates({ ci, firstNames, lastNames, phone });
    return res.json({ hasDuplicates: matches.length > 0, matches });
  } catch (error) {
    console.error('Duplicate check failed:', error);
    return res.status(500).json({ error: 'Error al verificar posibles duplicados.' });
  }
});

patientsRouter.get('/', async (req: AuthRequest, res) => {
  try {
    const search = req.query.search ? normalizeText(String(req.query.search)) : '';
    const branchIdFilter = req.query.branchId ? Number(req.query.branchId) : null;

    let accessibleIds: number[] | null = null;
    if (req.appUser!.roleCode !== 'ADMIN_GENERAL') {
      if (!req.appUser!.professionalId) {
        return res.json([]);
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
      accessibleIds = [...new Set(assigned.map((a) => a.patientId))];
      if (accessibleIds.length === 0) {
        return res.json([]);
      }
    }

    const baseQuery = db
      .select({
        patient: patients,
        branchName: branches.tradeName,
      })
      .from(patients)
      .innerJoin(branches, eq(patients.primaryBranchId, branches.id));

    const rows =
      accessibleIds !== null
        ? await baseQuery
            .where(inArray(patients.id, accessibleIds))
            .orderBy(desc(patients.registeredAt))
        : await baseQuery.orderBy(desc(patients.registeredAt));

    const filtered = rows
      .filter((r) => {
        if (branchIdFilter && r.patient.primaryBranchId !== branchIdFilter) {
          return false;
        }
        if (!search) return true;
        const haystack = normalizeText(
          `${r.patient.patientCode} ${r.patient.firstNames} ${r.patient.lastNames} ${r.patient.ci || ''} ${r.patient.phone}`
        );
        return haystack.includes(search);
      })
      .map((r) => {
        const age = calculateAge(r.patient.birthDate);
        return {
          ...r.patient,
          age,
          isMinor: age < 18,
          branchName: r.branchName,
        };
      });

    return res.json(filtered);
  } catch (error) {
    console.error('GET /api/patients failed:', error);
    return res.status(500).json({ error: 'Error al consultar pacientes.' });
  }
});

patientsRouter.post('/', async (req: AuthRequest, res) => {
  try {
    const {
      firstNames,
      lastNames,
      ci,
      birthDate,
      phone,
      profession,
      initialReason,
      generalNotes,
      primaryBranchId,
      assignedProfessionalIds,
      guardian,
      confirmNotDuplicate,
    } = req.body ?? {};

    if (!firstNames || !lastNames || !birthDate || !phone || !primaryBranchId) {
      return res.status(400).json({
        error:
          'Nombres, apellidos, fecha de nacimiento, teléfono y sucursal de registro son obligatorios.',
      });
    }

    const branchIdNum = Number(primaryBranchId);
    if (!hasBranchAccess(req.appUser!, branchIdNum)) {
      return res.status(403).json({
        error: 'No tiene permiso para registrar pacientes en la sucursal seleccionada.',
      });
    }

    const age = calculateAge(String(birthDate));
    if (age < 18) {
      if (
        !guardian ||
        !guardian.fullName ||
        !guardian.ci ||
        !guardian.phone ||
        !guardian.relationship ||
        !guardian.authorizationNotes
      ) {
        return res.status(400).json({
          error:
            'El paciente es menor de edad: debe registrar los datos completos del padre, madre o tutor y su autorización.',
        });
      }
    }

    const duplicates = await findPotentialDuplicates({ ci, firstNames, lastNames, phone });
    const exactCiMatch = duplicates.some((d) => d.matchReasons.includes('CI coincidente'));
    if (exactCiMatch) {
      return res.status(409).json({
        error:
          'Ya existe un expediente único registrado con el mismo número de CI. Solicite asignación al expediente existente.',
        matches: duplicates,
        requiresReview: true,
        exactCiConflict: true,
      });
    }

    if (duplicates.length > 0 && !confirmNotDuplicate) {
      return res.status(409).json({
        error:
          'Se detectaron posibles pacientes duplicados por nombre o teléfono. Revise las coincidencias antes de crear un nuevo expediente.',
        matches: duplicates,
        requiresReview: true,
      });
    }

    const created = await db.transaction(async (tx) => {
      const [{ maxId }] = await tx
        .select({ maxId: sql<number>`COALESCE(MAX(${patients.id}), 0)` })
        .from(patients);
      const nextSeq = Number(maxId) + 1;
      const patientCode = `ODG-${String(nextSeq).padStart(6, '0')}`;

      const [newPatient] = await tx
        .insert(patients)
        .values({
          patientCode,
          firstNames: String(firstNames).trim(),
          lastNames: String(lastNames).trim(),
          ci: ci?.trim() || null,
          birthDate: String(birthDate).trim(),
          phone: String(phone).trim(),
          profession: profession?.trim() || null,
          initialReason: initialReason?.trim() || null,
          generalNotes: generalNotes?.trim() || null,
          primaryBranchId: branchIdNum,
          createdBy: req.appUser!.id,
        })
        .returning();

      // Initialize single Odontogram & Medical History container for the chain-wide patient record
      await tx.insert(odontograms).values({
        patientId: newPatient.id,
        dentitionMode: age < 12 ? 'TEMPORARY' : 'PERMANENT',
        version: 1,
      });

      const [medHist] = await tx
        .insert(medicalHistories)
        .values({
          patientId: newPatient.id,
          branchId: branchIdNum,
          createdBy: req.appUser!.id,
          isConfirmed: false,
        })
        .returning();

      // Seed the 10 mandatory medical condition rows in baseline NO/NOT_APPLICABLE state
      const mandatoryItems = [
        { key: 'diabetes', label: 'Diabetes', answer: 'NO' },
        { key: 'gastritis', label: 'Gastritis', answer: 'NO' },
        { key: 'hypertension', label: 'Hipertensión arterial', answer: 'NO' },
        { key: 'hypotension', label: 'Hipotensión arterial', answer: 'NO' },
        { key: 'drug_allergies', label: 'Alergias a medicamentos', answer: 'NO' },
        { key: 'pregnancy', label: 'Embarazo', answer: 'NOT_APPLICABLE' },
        { key: 'coagulation_issues', label: 'Problemas de coagulación', answer: 'NO' },
        { key: 'heart_disease', label: 'Enfermedades cardíacas', answer: 'NO' },
        { key: 'medication_use', label: 'Consumo de medicamentos', answer: 'NO' },
        { key: 'prior_surgeries', label: 'Cirugías anteriores', answer: 'NO' },
      ];
      await tx.insert(medicalConditions).values(
        mandatoryItems.map((item) => ({
          medicalHistoryId: medHist.id,
          conditionKey: item.key,
          label: item.label,
          answer: item.answer,
          updatedBy: req.appUser!.id,
        }))
      );

      if (age < 18 && guardian) {
        await tx.insert(guardians).values({
          patientId: newPatient.id,
          fullName: String(guardian.fullName).trim(),
          ci: String(guardian.ci).trim(),
          phone: String(guardian.phone).trim(),
          relationship: String(guardian.relationship).trim(),
          authorizationNotes: String(guardian.authorizationNotes).trim(),
          isActive: true,
          createdBy: req.appUser!.id,
        });
      }

      // Assign professionals (creator if dentist, plus any specified)
      const targetProfIds = new Set<number>();
      if (req.appUser!.professionalId) {
        targetProfIds.add(req.appUser!.professionalId);
      }
      if (req.appUser!.roleCode === 'ADMIN_GENERAL' && Array.isArray(assignedProfessionalIds)) {
        for (const pId of assignedProfessionalIds) {
          const num = Number(pId);
          if (Number.isInteger(num) && num > 0) targetProfIds.add(num);
        }
      }

      for (const profId of targetProfIds) {
        await tx.insert(patientAssignments).values({
          patientId: newPatient.id,
          professionalId: profId,
          branchId: branchIdNum,
          status: 'ACTIVE',
          assignedBy: req.appUser!.id,
        });
      }

      await recordAuditLog(
        {
          userId: req.appUser!.id,
          branchId: branchIdNum,
          action: 'PATIENT_CREATED',
          entityTable: 'patients',
          entityId: newPatient.id,
          sourceIp: getSourceIp(req),
          newData: {
            patientCode: newPatient.patientCode,
            fullName: `${newPatient.firstNames} ${newPatient.lastNames}`,
            isMinor: age < 18,
          },
          reason: 'Apertura de expediente clínico único',
        },
        tx
      );

      return newPatient;
    });

    return res.status(201).json({
      ...created,
      age: calculateAge(created.birthDate),
      isMinor: calculateAge(created.birthDate) < 18,
    });
  } catch (error) {
    console.error('POST /api/patients failed:', error);
    return res.status(500).json({ error: 'No se pudo crear el expediente del paciente.' });
  }
});

patientsRouter.get('/:id', async (req: AuthRequest, res) => {
  try {
    const patientId = Number(req.params.id);
    if (!Number.isInteger(patientId) || patientId <= 0) {
      return res.status(400).json({ error: 'Identificador de paciente inválido.' });
    }

    const allowed = await hasPatientAccess(req.appUser!, patientId);
    if (!allowed) {
      return res.status(403).json({
        error: 'Acceso denegado: este paciente no está asignado a su perfil.',
      });
    }

    const [row] = await db
      .select({
        patient: patients,
        branchName: branches.tradeName,
      })
      .from(patients)
      .innerJoin(branches, eq(patients.primaryBranchId, branches.id))
      .where(eq(patients.id, patientId))
      .limit(1);

    if (!row) {
      return res.status(404).json({ error: 'Paciente no encontrado.' });
    }

    const [assignments, guardianRows, consentRows, documentRows, medHistRows] =
      await Promise.all([
        db
          .select({
            id: patientAssignments.id,
            professionalId: patientAssignments.professionalId,
            professionalName: professionals.fullName,
            specialty: professionals.specialty,
            branchId: patientAssignments.branchId,
            branchName: branches.tradeName,
            assignedAt: patientAssignments.assignedAt,
            status: patientAssignments.status,
          })
          .from(patientAssignments)
          .innerJoin(
            professionals,
            eq(patientAssignments.professionalId, professionals.id)
          )
          .innerJoin(branches, eq(patientAssignments.branchId, branches.id))
          .where(eq(patientAssignments.patientId, patientId))
          .orderBy(desc(patientAssignments.assignedAt)),
        db
          .select()
          .from(guardians)
          .where(eq(guardians.patientId, patientId))
          .orderBy(desc(guardians.createdAt)),
        db
          .select({
            id: consents.id,
            consentType: consents.consentType,
            consentText: consents.consentText,
            acceptedByName: consents.acceptedByName,
            acceptanceEvidence: consents.acceptanceEvidence,
            acceptedAt: consents.acceptedAt,
            branchName: branches.tradeName,
            professionalName: professionals.fullName,
            guardianId: consents.guardianId,
          })
          .from(consents)
          .innerJoin(branches, eq(consents.branchId, branches.id))
          .innerJoin(professionals, eq(consents.professionalId, professionals.id))
          .where(eq(consents.patientId, patientId))
          .orderBy(desc(consents.acceptedAt)),
        db
          .select({
            id: documents.id,
            docType: documents.docType,
            title: documents.title,
            mimeType: documents.mimeType,
            checksum: documents.checksum,
            createdAt: documents.createdAt,
            branchName: branches.tradeName,
            uploadedByName: users.displayName,
          })
          .from(documents)
          .innerJoin(branches, eq(documents.branchId, branches.id))
          .innerJoin(users, eq(documents.uploadedBy, users.id))
          .where(eq(documents.patientId, patientId))
          .orderBy(desc(documents.createdAt)),
        db
          .select()
          .from(medicalHistories)
          .where(eq(medicalHistories.patientId, patientId))
          .limit(1),
      ]);

    let medicalAlerts: Array<{ conditionKey: string; label: string; details: string | null }> =
      [];
    if (medHistRows[0]) {
      const conds = await db
        .select()
        .from(medicalConditions)
        .where(
          and(
            eq(medicalConditions.medicalHistoryId, medHistRows[0].id),
            eq(medicalConditions.answer, 'YES')
          )
        );
      medicalAlerts = conds.map((c) => ({
        conditionKey: c.conditionKey,
        label: c.label,
        details: c.details,
      }));
    }

    const age = calculateAge(row.patient.birthDate);

    return res.json({
      patient: {
        ...row.patient,
        age,
        isMinor: age < 18,
        branchName: row.branchName,
      },
      assignments,
      guardians: guardianRows,
      consents: consentRows,
      documents: documentRows,
      medicalAlerts,
    });
  } catch (error) {
    console.error('GET /api/patients/:id failed:', error);
    return res.status(500).json({ error: 'Error al obtener el expediente del paciente.' });
  }
});

patientsRouter.patch('/:id', async (req: AuthRequest, res) => {
  try {
    const patientId = Number(req.params.id);
    if (!Number.isInteger(patientId) || patientId <= 0) {
      return res.status(400).json({ error: 'ID inválido.' });
    }
    const allowed = await hasPatientAccess(req.appUser!, patientId);
    if (!allowed) {
      return res.status(403).json({ error: 'Acceso denegado al paciente.' });
    }

    const [current] = await db
      .select()
      .from(patients)
      .where(eq(patients.id, patientId))
      .limit(1);
    if (!current) {
      return res.status(404).json({ error: 'Paciente no encontrado.' });
    }

    const { firstNames, lastNames, ci, birthDate, phone, profession, generalNotes, reason } =
      req.body ?? {};

    const [updated] = await db
      .update(patients)
      .set({
        firstNames: firstNames?.trim() || current.firstNames,
        lastNames: lastNames?.trim() || current.lastNames,
        ci: ci !== undefined ? ci?.trim() || null : current.ci,
        birthDate: birthDate?.trim() || current.birthDate,
        phone: phone?.trim() || current.phone,
        profession:
          profession !== undefined ? profession?.trim() || null : current.profession,
        generalNotes:
          generalNotes !== undefined ? generalNotes?.trim() || null : current.generalNotes,
        updatedAt: new Date(),
      })
      .where(eq(patients.id, patientId))
      .returning();

    await recordAuditLog({
      userId: req.appUser!.id,
      branchId: current.primaryBranchId,
      action: 'PATIENT_UPDATED',
      entityTable: 'patients',
      entityId: patientId,
      sourceIp: getSourceIp(req),
      previousData: current,
      newData: updated,
      reason: reason?.trim() || 'Actualización de datos personales',
    });

    return res.json({
      ...updated,
      age: calculateAge(updated.birthDate),
      isMinor: calculateAge(updated.birthDate) < 18,
    });
  } catch (error) {
    console.error('PATCH /api/patients/:id failed:', error);
    return res.status(500).json({ error: 'No se pudo actualizar el paciente.' });
  }
});

patientsRouter.post('/:id/assignments', requireAdmin, async (req: AuthRequest, res) => {
  try {
    const patientId = Number(req.params.id);
    const { professionalId, branchId } = req.body ?? {};
    if (!patientId || !professionalId || !branchId) {
      return res.status(400).json({
        error: 'Paciente, odontólogo y sucursal son obligatorios para la asignación.',
      });
    }

    const [created] = await db
      .insert(patientAssignments)
      .values({
        patientId,
        professionalId: Number(professionalId),
        branchId: Number(branchId),
        status: 'ACTIVE',
        assignedBy: req.appUser!.id,
      })
      .returning();

    await recordAuditLog({
      userId: req.appUser!.id,
      branchId: Number(branchId),
      action: 'PATIENT_ASSIGNED',
      entityTable: 'patient_assignments',
      entityId: created.id,
      sourceIp: getSourceIp(req),
      newData: created,
      reason: 'Asignación de odontólogo al paciente',
    });

    return res.status(201).json(created);
  } catch (error) {
    console.error('POST assignment failed:', error);
    return res.status(500).json({ error: 'No se pudo asignar el odontólogo.' });
  }
});

patientsRouter.patch(
  '/:id/assignments/:assignmentId',
  requireAdmin,
  async (req: AuthRequest, res) => {
    try {
      const assignmentId = Number(req.params.assignmentId);
      const { status } = req.body ?? {};
      if (status !== 'ACTIVE' && status !== 'INACTIVE') {
        return res.status(400).json({ error: 'Estado inválido (ACTIVE o INACTIVE).' });
      }
      const [updated] = await db
        .update(patientAssignments)
        .set({ status })
        .where(eq(patientAssignments.id, assignmentId))
        .returning();

      if (!updated) {
        return res.status(404).json({ error: 'Asignación no encontrada.' });
      }

      await recordAuditLog({
        userId: req.appUser!.id,
        branchId: updated.branchId,
        action: 'PATIENT_ASSIGNMENT_UPDATED',
        entityTable: 'patient_assignments',
        entityId: updated.id,
        sourceIp: getSourceIp(req),
        newData: updated,
        reason: `Cambio de estado de asignación a ${status}`,
      });

      return res.json(updated);
    } catch (error) {
      console.error('PATCH assignment failed:', error);
      return res.status(500).json({ error: 'No se pudo actualizar la asignación.' });
    }
  }
);

patientsRouter.post('/:id/guardians', async (req: AuthRequest, res) => {
  try {
    const patientId = Number(req.params.id);
    if (!(await hasPatientAccess(req.appUser!, patientId))) {
      return res.status(403).json({ error: 'Acceso denegado al paciente.' });
    }
    const { fullName, ci, phone, relationship, authorizationNotes } = req.body ?? {};
    if (!fullName || !ci || !phone || !relationship || !authorizationNotes) {
      return res.status(400).json({
        error: 'Todos los datos del tutor y la autorización son obligatorios.',
      });
    }

    const [created] = await db
      .insert(guardians)
      .values({
        patientId,
        fullName: String(fullName).trim(),
        ci: String(ci).trim(),
        phone: String(phone).trim(),
        relationship: String(relationship).trim(),
        authorizationNotes: String(authorizationNotes).trim(),
        isActive: true,
        createdBy: req.appUser!.id,
      })
      .returning();

    await recordAuditLog({
      userId: req.appUser!.id,
      action: 'GUARDIAN_ADDED',
      entityTable: 'guardians',
      entityId: created.id,
      sourceIp: getSourceIp(req),
      newData: created,
      reason: 'Registro de padre/madre o tutor responsable',
    });

    return res.status(201).json(created);
  } catch (error) {
    console.error('POST guardian failed:', error);
    return res.status(500).json({ error: 'Error al registrar responsable.' });
  }
});

patientsRouter.post('/:id/consents', async (req: AuthRequest, res) => {
  try {
    const patientId = Number(req.params.id);
    if (!(await hasPatientAccess(req.appUser!, patientId))) {
      return res.status(403).json({ error: 'Acceso denegado al paciente.' });
    }
    const {
      guardianId,
      branchId,
      professionalId,
      consentType,
      consentText,
      acceptedByName,
      acceptanceEvidence,
      attachmentTitle,
      attachmentMimeType,
      attachmentBase64,
    } = req.body ?? {};

    const resolvedBranchId = Number(branchId || req.appUser!.assignedBranchIds[0]);
    const resolvedProfId = Number(professionalId || req.appUser!.professionalId);

    if (!resolvedBranchId || !resolvedProfId || !consentType || !consentText || !acceptedByName || !acceptanceEvidence) {
      return res.status(400).json({
        error: 'Complete sucursal, profesional, tipo, texto, firmante y evidencia de aceptación.',
      });
    }

    const created = await db.transaction(async (tx) => {
      let documentId: number | null = null;
      if (attachmentBase64 && attachmentTitle) {
        const [doc] = await tx
          .insert(documents)
          .values({
            patientId,
            branchId: resolvedBranchId,
            uploadedBy: req.appUser!.id,
            docType: 'CONSENT',
            title: String(attachmentTitle).trim(),
            mimeType: attachmentMimeType || 'application/pdf',
            contentBase64: String(attachmentBase64),
            checksum: sha256Hex(String(attachmentBase64)),
          })
          .returning();
        documentId = doc.id;
      }

      const [consent] = await tx
        .insert(consents)
        .values({
          patientId,
          guardianId: guardianId ? Number(guardianId) : null,
          branchId: resolvedBranchId,
          professionalId: resolvedProfId,
          consentType: String(consentType).trim(),
          consentText: String(consentText).trim(),
          acceptedByName: String(acceptedByName).trim(),
          acceptanceEvidence: String(acceptanceEvidence).trim(),
          documentId,
        })
        .returning();

      await recordAuditLog(
        {
          userId: req.appUser!.id,
          branchId: resolvedBranchId,
          action: 'CONSENT_RECORDED',
          entityTable: 'consents',
          entityId: consent.id,
          sourceIp: getSourceIp(req),
          newData: {
            patientId,
            consentType: consent.consentType,
            acceptedByName: consent.acceptedByName,
          },
          reason: 'Registro de consentimiento informado',
        },
        tx
      );

      return consent;
    });

    return res.status(201).json(created);
  } catch (error) {
    console.error('POST consent failed:', error);
    return res.status(500).json({ error: 'Error al registrar consentimiento informado.' });
  }
});

patientsRouter.post('/:id/documents', async (req: AuthRequest, res) => {
  try {
    const patientId = Number(req.params.id);
    if (!(await hasPatientAccess(req.appUser!, patientId))) {
      return res.status(403).json({ error: 'Acceso denegado al paciente.' });
    }

    const { branchId, docType, title, mimeType, contentBase64 } = req.body ?? {};
    const resolvedBranchId = Number(branchId || req.appUser!.assignedBranchIds[0]);
    if (!resolvedBranchId || !docType || !title) {
      return res.status(400).json({ error: 'Sucursal, tipo y título del documento son obligatorios.' });
    }

    const [created] = await db
      .insert(documents)
      .values({
        patientId,
        branchId: resolvedBranchId,
        uploadedBy: req.appUser!.id,
        docType: String(docType).trim(),
        title: String(title).trim(),
        mimeType: mimeType || 'application/octet-stream',
        contentBase64: contentBase64 || null,
        checksum: contentBase64 ? sha256Hex(String(contentBase64)) : null,
      })
      .returning();

    await recordAuditLog({
      userId: req.appUser!.id,
      branchId: resolvedBranchId,
      action: 'DOCUMENT_ATTACHED',
      entityTable: 'documents',
      entityId: created.id,
      sourceIp: getSourceIp(req),
      newData: { patientId, title: created.title, docType: created.docType },
      reason: 'Adjunto documental al expediente clínico',
    });

    return res.status(201).json(created);
  } catch (error) {
    console.error('POST document failed:', error);
    return res.status(500).json({ error: 'Error al adjuntar documento.' });
  }
});
