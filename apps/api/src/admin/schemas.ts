import { z } from 'zod';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const text = (max: number) => z.string().trim().min(1).max(max);
const nullableText = (max: number) => z.string().trim().max(max).nullable();
const email = z.string().trim().toLowerCase().max(254).regex(EMAIL, 'correo electrónico inválido');
const reason = z.string().trim().min(5, 'indique un motivo (mínimo 5 caracteres)').max(500);
const id = z.number().int().positive();
const atLeastOne = (o: object) => Object.keys(o).length > 0;

export const listParams = z.object({
  q: z.string().trim().max(100).optional(),
  active: z.enum(['true', 'false']).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const branchCreate = z.strictObject({
  internalCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9_-]{2,20}$/, 'código interno: 2 a 20 caracteres (A-Z, 0-9, _ o -)'),
  commercialName: text(120),
  address: text(200),
  city: text(80),
  department: text(80),
  phone: text(40),
  email: email.nullable().optional(),
  adminResponsibleName: nullableText(120).optional(),
});

export const branchUpdate = branchCreate.partial().refine(atLeastOne, 'indique al menos un campo');
export const reasonBody = z.strictObject({ reason });
export const optionalReasonBody = z.strictObject({ reason: reason.optional() });

const username = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9._-]{3,40}$/, 'usuario: 3 a 40 caracteres (a-z, 0-9, punto, guion, guion bajo)');

const professionalFields = {
  licenseNumber: nullableText(60).optional(),
  specialty: text(80).optional(),
  phone: nullableText(40).optional(),
};

export const userCreate = z.strictObject({
  username,
  email,
  fullName: text(120),
  roleCode: z.enum(['ADMIN_GENERAL', 'ODONTOLOGO']),
  professional: z.strictObject(professionalFields).optional(),
  branchIds: z.array(id).max(50).optional(),
});

export const userUpdate = z
  .strictObject({ fullName: text(120).optional(), email: email.optional() })
  .refine(atLeastOne, 'indique al menos un campo');

export const professionalUpdate = z.strictObject(professionalFields).refine(atLeastOne, 'indique al menos un campo');
export const branchIdsBody = z.strictObject({ branchIds: z.array(id).max(50) });
export const userListParams = listParams.extend({ role: z.enum(['ADMIN_GENERAL', 'ODONTOLOGO']).optional() });

export const auditParams = z.object({
  entityName: z.string().trim().max(60).optional(),
  entityId: z.string().trim().max(60).optional(),
  userId: z.coerce.number().int().positive().optional(),
  action: z.string().trim().max(60).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});
