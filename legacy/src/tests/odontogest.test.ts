import { describe, expect, it } from 'vitest';
import { hashPin, sha256Hex, verifyPin } from '../server/crypto.ts';
import { hasBranchAccess } from '../server/middleware/auth.ts';
import { round2 } from '../server/routes/finance.ts';
import { MANDATORY_CONDITION_KEYS } from '../server/routes/medicalHistory.ts';
import { calculateAge } from '../server/routes/patients.ts';

describe('ODONTOGEST — Reglas de Negocio, Seguridad y Cálculos Clínicos', () => {
  it('calcula edad dinámicamente a partir de fecha de nacimiento (Bolivia)', () => {
    const ref = new Date('2026-06-15T12:00:00Z');
    expect(calculateAge('2000-06-14', ref)).toBe(26);
    expect(calculateAge('2000-06-16', ref)).toBe(25);
    expect(calculateAge('2015-03-10', ref)).toBe(11);
    expect(calculateAge('2008-06-15', ref)).toBe(18);
    expect(calculateAge('2008-06-16', ref)).toBe(17);
  });

  it('redondea importes monetarios en Bolivianos (Bs) a exactamente 2 decimales', () => {
    expect(round2(100.125)).toBe(100.13);
    expect(round2(250.333 + 100.667)).toBe(351);
    expect(round2(19.994)).toBe(19.99);
  });

  it('verifica hash scrypt de PIN clínico y rechaza pines incorrectos o corruptos', () => {
    const hash = hashPin('4829');
    expect(hash).toContain(':');
    expect(verifyPin('4829', hash)).toBe(true);
    expect(verifyPin('0000', hash)).toBe(false);
    expect(verifyPin('4829', null)).toBe(false);
    expect(verifyPin('4829', 'invalid-format')).toBe(false);
  });

  it('genera checksums SHA-256 deterministas para documentos e idempotencia', () => {
    const a = sha256Hex('odontograma-snapshot-1');
    const b = sha256Hex('odontograma-snapshot-1');
    const c = sha256Hex('odontograma-snapshot-2');
    expect(a).toHaveLength(64);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it('exige las 10 preguntas médicas obligatorias en el cuestionario de antecedentes', () => {
    expect(MANDATORY_CONDITION_KEYS).toHaveLength(10);
    expect(MANDATORY_CONDITION_KEYS).toContain('diabetes');
    expect(MANDATORY_CONDITION_KEYS).toContain('drug_allergies');
    expect(MANDATORY_CONDITION_KEYS).toContain('pregnancy');
    expect(MANDATORY_CONDITION_KEYS).toContain('coagulation_issues');
  });

  it('aplica aislamiento de sucursal para Odontólogo y acceso global para Administrador', () => {
    const dentist = {
      id: 2,
      uid: 'u-2',
      email: 'dra@clinica.bo',
      displayName: 'Dra. Perez',
      roleCode: 'ODONTOLOGO' as const,
      roleName: 'Odontólogo',
      isPrimaryAdmin: false,
      isActive: true,
      professionalId: 10,
      assignedBranchIds: [1, 3],
    };

    const admin = {
      ...dentist,
      id: 1,
      roleCode: 'ADMIN_GENERAL' as const,
      roleName: 'Administrador General',
      isPrimaryAdmin: true,
      assignedBranchIds: [1],
    };

    expect(hasBranchAccess(dentist, 1)).toBe(true);
    expect(hasBranchAccess(dentist, 2)).toBe(false);
    expect(hasBranchAccess(dentist, 3)).toBe(true);
    expect(hasBranchAccess(admin, 2)).toBe(true);
  });
});
