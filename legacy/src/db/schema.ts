import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  numeric,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

// 1. Institutional settings (single-row configuration)
export const clinicSettings = pgTable('clinic_settings', {
  id: serial('id').primaryKey(),
  clinicName: text('clinic_name').notNull(),
  legalName: text('legal_name'),
  taxId: text('tax_id'),
  address: text('address'),
  city: text('city'),
  department: text('department'),
  phone: text('phone'),
  email: text('email'),
  currency: text('currency').default('Bs').notNull(),
  dataRetentionPolicy: text('data_retention_policy')
    .default(
      'Conservación sujeta al marco jurídico vigente en Bolivia. Historias clínicas confirmadas no eliminables; rectificaciones únicamente por adenda auditada.'
    )
    .notNull(),
  isInitialized: boolean('is_initialized').default(false).notNull(),
  initializedAt: timestamp('initialized_at'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 2. Roles catalog
export const roles = pgTable('roles', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(), // ADMIN_GENERAL | ODONTOLOGO
  name: text('name').notNull(),
  description: text('description'),
});

// 3. System users (supports multiple ADMIN_GENERAL, immutable Primary Admin)
export const users = pgTable(
  'users',
  {
    id: serial('id').primaryKey(),
    uid: text('uid').unique(), // Firebase UID, bound on first Google sign-in if pre-invited
    email: text('email').notNull().unique(),
    displayName: text('display_name').notNull(),
    roleId: integer('role_id')
      .references(() => roles.id)
      .notNull(),
    isPrimaryAdmin: boolean('is_primary_admin').default(false).notNull(),
    roleUpdatedBy: integer('role_updated_by'),
    pinHash: text('pin_hash'), // salt:scrypt hash for clinical signature & offline vault key check
    isActive: boolean('is_active').default(true).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('users_single_primary_admin_idx')
      .on(table.isPrimaryAdmin)
      .where(sql`${table.isPrimaryAdmin} = true`),
  ]
);

// 4. Branches (Sucursales en Bolivia)
export const branches = pgTable('branches', {
  id: serial('id').primaryKey(),
  internalCode: text('internal_code').notNull().unique(),
  tradeName: text('trade_name').notNull(),
  address: text('address').notNull(),
  city: text('city').notNull(),
  department: text('department').notNull(),
  phone: text('phone').notNull(),
  email: text('email'),
  adminResponsible: text('admin_responsible'),
  isActive: boolean('is_active').default(true).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 5. Professionals (Odontólogos / Perfil profesional)
export const professionals = pgTable('professionals', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id)
    .notNull()
    .unique(),
  fullName: text('full_name').notNull(),
  ci: text('ci'),
  licenseNumber: text('license_number'),
  specialty: text('specialty').default('Odontología General').notNull(),
  phone: text('phone'),
  isActive: boolean('is_active').default(true).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 6. Professional-Branch assignments (M:N)
export const professionalBranches = pgTable(
  'professional_branches',
  {
    id: serial('id').primaryKey(),
    professionalId: integer('professional_id')
      .references(() => professionals.id)
      .notNull(),
    branchId: integer('branch_id')
      .references(() => branches.id)
      .notNull(),
    assignedAt: timestamp('assigned_at').defaultNow().notNull(),
    isActive: boolean('is_active').default(true).notNull(),
  },
  (table) => [
    uniqueIndex('prof_branch_unique_idx').on(table.professionalId, table.branchId),
  ]
);

// 7. Patients (Unique chain-wide file; age is NEVER stored independently)
export const patients = pgTable(
  'patients',
  {
    id: serial('id').primaryKey(),
    patientCode: text('patient_code').notNull().unique(),
    firstNames: text('first_names').notNull(),
    lastNames: text('last_names').notNull(),
    ci: text('ci'),
    birthDate: text('birth_date').notNull(), // YYYY-MM-DD
    phone: text('phone').notNull(),
    profession: text('profession'),
    initialReason: text('initial_reason'),
    generalNotes: text('general_notes'),
    primaryBranchId: integer('primary_branch_id')
      .references(() => branches.id)
      .notNull(),
    createdBy: integer('created_by')
      .references(() => users.id)
      .notNull(),
    registeredAt: timestamp('registered_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('patients_ci_unique_idx')
      .on(table.ci)
      .where(sql`${table.ci} IS NOT NULL AND ${table.ci} <> ''`),
    index('patients_name_idx').on(table.lastNames, table.firstNames),
    index('patients_phone_idx').on(table.phone),
  ]
);

// 8. Patient-Professional assignments (supports multiple simultaneous dentists)
export const patientAssignments = pgTable(
  'patient_assignments',
  {
    id: serial('id').primaryKey(),
    patientId: integer('patient_id')
      .references(() => patients.id)
      .notNull(),
    professionalId: integer('professional_id')
      .references(() => professionals.id)
      .notNull(),
    branchId: integer('branch_id')
      .references(() => branches.id)
      .notNull(),
    assignedAt: timestamp('assigned_at').defaultNow().notNull(),
    status: text('status').default('ACTIVE').notNull(), // ACTIVE | INACTIVE
    assignedBy: integer('assigned_by')
      .references(() => users.id)
      .notNull(),
  },
  (table) => [
    index('patient_assignments_patient_idx').on(table.patientId, table.status),
    index('patient_assignments_prof_idx').on(table.professionalId, table.status),
  ]
);

// 9. Guardians for minors
export const guardians = pgTable('guardians', {
  id: serial('id').primaryKey(),
  patientId: integer('patient_id')
    .references(() => patients.id)
    .notNull(),
  fullName: text('full_name').notNull(),
  ci: text('ci').notNull(),
  phone: text('phone').notNull(),
  relationship: text('relationship').notNull(),
  authorizationNotes: text('authorization_notes').notNull(),
  isActive: boolean('is_active').default(true).notNull(),
  createdBy: integer('created_by')
    .references(() => users.id)
    .notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 10. Documents attached to patient record
export const documents = pgTable('documents', {
  id: serial('id').primaryKey(),
  patientId: integer('patient_id')
    .references(() => patients.id)
    .notNull(),
  branchId: integer('branch_id')
    .references(() => branches.id)
    .notNull(),
  uploadedBy: integer('uploaded_by')
    .references(() => users.id)
    .notNull(),
  docType: text('doc_type').notNull(), // CONSENT | RADIOGRAPHY | ID_CARD | OTHER
  title: text('title').notNull(),
  mimeType: text('mime_type').notNull(),
  contentBase64: text('content_base64'),
  checksum: text('checksum'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 11. Informed consents
export const consents = pgTable('consents', {
  id: serial('id').primaryKey(),
  patientId: integer('patient_id')
    .references(() => patients.id)
    .notNull(),
  guardianId: integer('guardian_id').references(() => guardians.id),
  branchId: integer('branch_id')
    .references(() => branches.id)
    .notNull(),
  professionalId: integer('professional_id')
    .references(() => professionals.id)
    .notNull(),
  consentType: text('consent_type').notNull(),
  consentText: text('consent_text').notNull(),
  acceptedByName: text('accepted_by_name').notNull(),
  acceptanceEvidence: text('acceptance_evidence').notNull(),
  acceptedAt: timestamp('accepted_at').defaultNow().notNull(),
  documentId: integer('document_id').references(() => documents.id),
});

// 12. Medical Histories (1 per patient chain-wide)
export const medicalHistories = pgTable('medical_histories', {
  id: serial('id').primaryKey(),
  patientId: integer('patient_id')
    .references(() => patients.id)
    .notNull()
    .unique(),
  branchId: integer('branch_id')
    .references(() => branches.id)
    .notNull(),
  createdBy: integer('created_by')
    .references(() => users.id)
    .notNull(),
  isConfirmed: boolean('is_confirmed').default(true).notNull(),
  currentMedications: text('current_medications'),
  allergyType: text('allergy_type'),
  allergyMedications: text('allergy_medications'),
  medicalObservations: text('medical_observations'),
  otherConditions: text('other_conditions'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 13. Medical Conditions (the 10 mandatory Yes/No/N/A items)
export const medicalConditions = pgTable(
  'medical_conditions',
  {
    id: serial('id').primaryKey(),
    medicalHistoryId: integer('medical_history_id')
      .references(() => medicalHistories.id)
      .notNull(),
    conditionKey: text('condition_key').notNull(),
    label: text('label').notNull(),
    answer: text('answer').notNull(), // YES | NO | NOT_APPLICABLE
    details: text('details'),
    updatedBy: integer('updated_by')
      .references(() => users.id)
      .notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('med_history_condition_unique_idx').on(
      table.medicalHistoryId,
      table.conditionKey
    ),
  ]
);

// 14. Immutable medical history change logs
export const medicalHistoryLogs = pgTable('medical_history_logs', {
  id: serial('id').primaryKey(),
  medicalHistoryId: integer('medical_history_id')
    .references(() => medicalHistories.id)
    .notNull(),
  conditionKey: text('condition_key').notNull(),
  previousValue: text('previous_value'),
  newValue: text('new_value').notNull(),
  reason: text('reason').notNull(),
  changedBy: integer('changed_by')
    .references(() => users.id)
    .notNull(),
  branchId: integer('branch_id')
    .references(() => branches.id)
    .notNull(),
  changedAt: timestamp('changed_at').defaultNow().notNull(),
});

// 15. FDI Dental Pieces catalog (32 permanent + 20 temporary)
export const dentalPieces = pgTable('dental_pieces', {
  id: serial('id').primaryKey(),
  fdiCode: text('fdi_code').notNull().unique(),
  dentitionType: text('dentition_type').notNull(), // PERMANENT | TEMPORARY
  quadrant: integer('quadrant').notNull(), // 1-4 or 5-8
  position: integer('position').notNull(), // 1-8 or 1-5
  toothName: text('tooth_name').notNull(),
  toothClass: text('tooth_class').notNull(), // MOLAR | PREMOLAR | CANINE | INCISOR
});

// 16. Dental Surfaces catalog (M, D, V, L, O)
export const dentalSurfaces = pgTable('dental_surfaces', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(), // M | D | V | L | O
  name: text('name').notNull(),
});

// 17. Configurable Dental Condition Catalog
export const dentalConditionCatalog = pgTable('dental_condition_catalog', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  colorHex: text('color_hex').notNull(),
  category: text('category').notNull(), // HEALTHY | PATHOLOGY | RESTORATION | ABSENT | PROSTHESIS | OTHER
  allowsMultiple: boolean('allows_multiple').default(true).notNull(),
  isSurfaceSpecific: boolean('is_surface_specific').default(true).notNull(),
  isActive: boolean('is_active').default(true).notNull(),
  sortOrder: integer('sort_order').default(0).notNull(),
});

// 18. Patient Odontogram header
export const odontograms = pgTable('odontograms', {
  id: serial('id').primaryKey(),
  patientId: integer('patient_id')
    .references(() => patients.id)
    .notNull()
    .unique(),
  dentitionMode: text('dentition_mode').default('PERMANENT').notNull(), // PERMANENT | TEMPORARY | MIXED
  version: integer('version').default(1).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 19. Active Dental Findings (supports multiple findings per tooth)
export const dentalFindings = pgTable(
  'dental_findings',
  {
    id: serial('id').primaryKey(),
    odontogramId: integer('odontogram_id')
      .references(() => odontograms.id)
      .notNull(),
    pieceId: integer('piece_id')
      .references(() => dentalPieces.id)
      .notNull(),
    surfaceId: integer('surface_id').references(() => dentalSurfaces.id),
    conditionId: integer('condition_id')
      .references(() => dentalConditionCatalog.id)
      .notNull(),
    notes: text('notes'),
    isActive: boolean('is_active').default(true).notNull(),
    recordedBy: integer('recorded_by')
      .references(() => professionals.id)
      .notNull(),
    branchId: integer('branch_id')
      .references(() => branches.id)
      .notNull(),
    recordedAt: timestamp('recorded_at').defaultNow().notNull(),
  },
  (table) => [
    index('dental_findings_odontogram_idx').on(table.odontogramId, table.isActive),
  ]
);

// 20. Immutable Odontogram History
export const odontogramHistory = pgTable(
  'odontogram_history',
  {
    id: serial('id').primaryKey(),
    odontogramId: integer('odontogram_id')
      .references(() => odontograms.id)
      .notNull(),
    pieceId: integer('piece_id')
      .references(() => dentalPieces.id)
      .notNull(),
    surfaceId: integer('surface_id').references(() => dentalSurfaces.id),
    previousConditionId: integer('previous_condition_id').references(
      () => dentalConditionCatalog.id
    ),
    newConditionId: integer('new_condition_id')
      .references(() => dentalConditionCatalog.id)
      .notNull(),
    action: text('action').notNull(), // ADDED | RESOLVED | UPDATED
    reason: text('reason').notNull(),
    notes: text('notes'),
    professionalId: integer('professional_id')
      .references(() => professionals.id)
      .notNull(),
    branchId: integer('branch_id')
      .references(() => branches.id)
      .notNull(),
    changedAt: timestamp('changed_at').defaultNow().notNull(),
  },
  (table) => [
    index('odontogram_history_odontogram_idx').on(table.odontogramId, table.changedAt),
  ]
);

// 21. Logical Odontogram Snapshots
export const odontogramSnapshots = pgTable('odontogram_snapshots', {
  id: serial('id').primaryKey(),
  odontogramId: integer('odontogram_id')
    .references(() => odontograms.id)
    .notNull(),
  patientId: integer('patient_id')
    .references(() => patients.id)
    .notNull(),
  branchId: integer('branch_id')
    .references(() => branches.id)
    .notNull(),
  professionalId: integer('professional_id')
    .references(() => professionals.id)
    .notNull(),
  capturedAt: timestamp('captured_at').defaultNow().notNull(),
});

// 22. Normalized Snapshot Items
export const odontogramSnapshotItems = pgTable(
  'odontogram_snapshot_items',
  {
    id: serial('id').primaryKey(),
    snapshotId: integer('snapshot_id')
      .references(() => odontogramSnapshots.id)
      .notNull(),
    pieceId: integer('piece_id')
      .references(() => dentalPieces.id)
      .notNull(),
    surfaceId: integer('surface_id').references(() => dentalSurfaces.id),
    conditionId: integer('condition_id')
      .references(() => dentalConditionCatalog.id)
      .notNull(),
    notes: text('notes'),
  },
  (table) => [index('snapshot_items_snapshot_idx').on(table.snapshotId)]
);

// 23. Treatment Plans
export const treatmentPlans = pgTable(
  'treatment_plans',
  {
    id: serial('id').primaryKey(),
    planCode: text('plan_code').notNull().unique(),
    patientId: integer('patient_id')
      .references(() => patients.id)
      .notNull(),
    professionalId: integer('professional_id')
      .references(() => professionals.id)
      .notNull(),
    branchId: integer('branch_id')
      .references(() => branches.id)
      .notNull(),
    diagnosis: text('diagnosis').notNull(),
    status: text('status').default('PROPOSED').notNull(), // PROPOSED | PENDING_APPROVAL | APPROVED | IN_TREATMENT | SUSPENDED | COMPLETED | CANCELLED
    estimatedTotalBs: numeric('estimated_total_bs', { precision: 12, scale: 2 })
      .default('0.00')
      .notNull(),
    notes: text('notes'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('treatment_plans_patient_idx').on(table.patientId)]
);

// 24. Planned Procedures inside Treatment Plans
export const procedures = pgTable('procedures', {
  id: serial('id').primaryKey(),
  treatmentPlanId: integer('treatment_plan_id')
    .references(() => treatmentPlans.id)
    .notNull(),
  pieceId: integer('piece_id').references(() => dentalPieces.id),
  surfaceId: integer('surface_id').references(() => dentalSurfaces.id),
  procedureName: text('procedure_name').notNull(),
  clinicalNotes: text('clinical_notes'),
  unitCostBs: numeric('unit_cost_bs', { precision: 12, scale: 2 })
    .default('0.00')
    .notNull(),
  status: text('status').default('PLANNED').notNull(), // PLANNED | IN_PROGRESS | COMPLETED | CANCELLED
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 25. Clinical Sessions (Atenciones realizadas)
export const clinicalSessions = pgTable(
  'clinical_sessions',
  {
    id: serial('id').primaryKey(),
    sessionCode: text('session_code').notNull().unique(),
    patientId: integer('patient_id')
      .references(() => patients.id)
      .notNull(),
    treatmentPlanId: integer('treatment_plan_id').references(() => treatmentPlans.id),
    professionalId: integer('professional_id')
      .references(() => professionals.id)
      .notNull(),
    branchId: integer('branch_id')
      .references(() => branches.id)
      .notNull(),
    sessionDate: text('session_date').notNull(), // YYYY-MM-DD
    startTime: text('start_time').notNull(), // HH:MM
    endTime: text('end_time'),
    clinicalDescription: text('clinical_description').notNull(),
    observations: text('observations'),
    snapshotId: integer('snapshot_id').references(() => odontogramSnapshots.id),
    clientOpUuid: text('client_op_uuid').unique(), // offline idempotency
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('clinical_sessions_patient_idx').on(table.patientId, table.sessionDate),
    index('clinical_sessions_branch_idx').on(table.branchId, table.sessionDate),
  ]
);

// 26. Clinical Records (Detail per piece/procedure inside a session)
export const clinicalRecords = pgTable('clinical_records', {
  id: serial('id').primaryKey(),
  sessionId: integer('session_id')
    .references(() => clinicalSessions.id)
    .notNull(),
  procedureId: integer('procedure_id').references(() => procedures.id),
  pieceId: integer('piece_id')
    .references(() => dentalPieces.id)
    .notNull(),
  surfaceId: integer('surface_id').references(() => dentalSurfaces.id),
  workPerformed: text('work_performed').notNull(),
  procedureCostBs: numeric('procedure_cost_bs', { precision: 12, scale: 2 })
    .default('0.00')
    .notNull(),
  evolutionNotes: text('evolution_notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 27. Appointments (Reserved for v2+ future scheduling module)
export const appointments = pgTable('appointments', {
  id: serial('id').primaryKey(),
  patientId: integer('patient_id')
    .references(() => patients.id)
    .notNull(),
  professionalId: integer('professional_id')
    .references(() => professionals.id)
    .notNull(),
  branchId: integer('branch_id')
    .references(() => branches.id)
    .notNull(),
  scheduledStart: timestamp('scheduled_start').notNull(),
  scheduledEnd: timestamp('scheduled_end').notNull(),
  status: text('status').default('RESERVED').notNull(),
  notes: text('notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 28. Financial Charges (Separated from clinical records, linked by reference)
export const charges = pgTable(
  'charges',
  {
    id: serial('id').primaryKey(),
    chargeCode: text('charge_code').notNull().unique(),
    patientId: integer('patient_id')
      .references(() => patients.id)
      .notNull(),
    branchId: integer('branch_id')
      .references(() => branches.id)
      .notNull(),
    treatmentPlanId: integer('treatment_plan_id').references(() => treatmentPlans.id),
    sessionId: integer('session_id').references(() => clinicalSessions.id),
    concept: text('concept').notNull(),
    initialAmountBs: numeric('initial_amount_bs', { precision: 12, scale: 2 }).notNull(),
    status: text('status').default('ACTIVE').notNull(), // ACTIVE | VOIDED
    voidReason: text('void_reason'),
    voidedBy: integer('voided_by').references(() => users.id),
    createdBy: integer('created_by')
      .references(() => users.id)
      .notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('charges_patient_idx').on(table.patientId, table.status)]
);

// 29. Discounts (Requested by dentists/admin, authorized ONLY by ADMIN_GENERAL)
export const discounts = pgTable('discounts', {
  id: serial('id').primaryKey(),
  chargeId: integer('charge_id')
    .references(() => charges.id)
    .notNull(),
  treatmentPlanId: integer('treatment_plan_id').references(() => treatmentPlans.id),
  discountType: text('discount_type').notNull(), // AMOUNT | PERCENT
  requestedValue: numeric('requested_value', { precision: 12, scale: 2 }).notNull(),
  approvedAmountBs: numeric('approved_amount_bs', { precision: 12, scale: 2 })
    .default('0.00')
    .notNull(),
  reason: text('reason').notNull(),
  status: text('status').default('PENDING').notNull(), // PENDING | APPROVED | REJECTED
  requestedBy: integer('requested_by')
    .references(() => users.id)
    .notNull(),
  approvedBy: integer('approved_by').references(() => users.id),
  resolutionNotes: text('resolution_notes'),
  requestedAt: timestamp('requested_at').defaultNow().notNull(),
  resolvedAt: timestamp('resolved_at'),
});

// 30. Payments (Immutable; errors corrected ONLY via audited reversal)
export const payments = pgTable(
  'payments',
  {
    id: serial('id').primaryKey(),
    transactionCode: text('transaction_code').notNull().unique(),
    patientId: integer('patient_id')
      .references(() => patients.id)
      .notNull(),
    branchId: integer('branch_id')
      .references(() => branches.id)
      .notNull(),
    recordedBy: integer('recorded_by')
      .references(() => users.id)
      .notNull(),
    paymentDate: text('payment_date').notNull(), // YYYY-MM-DD
    paymentTime: text('payment_time').notNull(), // HH:MM:SS
    amountBs: numeric('amount_bs', { precision: 12, scale: 2 }).notNull(),
    method: text('method').notNull(), // CASH | BANK_TRANSFER | QR | OTHER
    observations: text('observations'),
    status: text('status').default('CONFIRMED').notNull(), // CONFIRMED | REVERSED
    reversalReason: text('reversal_reason'),
    reversedBy: integer('reversed_by').references(() => users.id),
    reversedAt: timestamp('reversed_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('payments_patient_idx').on(table.patientId, table.status),
    index('payments_branch_date_idx').on(table.branchId, table.paymentDate),
  ]
);

// 31. Payment Allocations (links payments to specific charges)
export const paymentAllocations = pgTable('payment_allocations', {
  id: serial('id').primaryKey(),
  paymentId: integer('payment_id')
    .references(() => payments.id)
    .notNull(),
  chargeId: integer('charge_id')
    .references(() => charges.id)
    .notNull(),
  allocatedAmountBs: numeric('allocated_amount_bs', { precision: 12, scale: 2 }).notNull(),
});

// 32. Non-fiscal Payment Receipts
export const receipts = pgTable('receipts', {
  id: serial('id').primaryKey(),
  receiptCode: text('receipt_code').notNull().unique(),
  paymentId: integer('payment_id')
    .references(() => payments.id)
    .notNull()
    .unique(),
  branchId: integer('branch_id')
    .references(() => branches.id)
    .notNull(),
  issuedBy: integer('issued_by')
    .references(() => users.id)
    .notNull(),
  patientSnapshotName: text('patient_snapshot_name').notNull(),
  concept: text('concept').notNull(),
  amountBs: numeric('amount_bs', { precision: 12, scale: 2 }).notNull(),
  pendingBalanceBs: numeric('pending_balance_bs', { precision: 12, scale: 2 }).notNull(),
  nonFiscalLegend: text('non_fiscal_legend')
    .default('COMPROBANTE INTERNO DE PAGO — NO VÁLIDO COMO FACTURA FISCAL')
    .notNull(),
  issuedAt: timestamp('issued_at').defaultNow().notNull(),
});

// 33. Immutable Audit Logs
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').references(() => users.id),
    branchId: integer('branch_id').references(() => branches.id),
    action: text('action').notNull(),
    entityTable: text('entity_table').notNull(),
    entityId: text('entity_id').notNull(),
    sourceIp: text('source_ip'),
    previousData: text('previous_data'),
    newData: text('new_data'),
    reason: text('reason'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('audit_logs_created_idx').on(table.createdAt),
    index('audit_logs_entity_idx').on(table.entityTable, table.entityId),
  ]
);

// 34. Offline Synchronization Operations
export const syncOperations = pgTable('sync_operations', {
  id: serial('id').primaryKey(),
  clientOpUuid: text('client_op_uuid').notNull().unique(),
  userId: integer('user_id')
    .references(() => users.id)
    .notNull(),
  branchId: integer('branch_id')
    .references(() => branches.id)
    .notNull(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id').notNull(),
  payloadHash: text('payload_hash').notNull(),
  baseVersion: integer('base_version'),
  status: text('status').notNull(), // SYNCED | CONFLICT | REJECTED
  conflictDetail: text('conflict_detail'),
  resolvedBy: integer('resolved_by').references(() => users.id),
  resolvedAt: timestamp('resolved_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// Drizzle Relations
export const usersRelations = relations(users, ({ one }) => ({
  role: one(roles, { fields: [users.roleId], references: [roles.id] }),
  professional: one(professionals, {
    fields: [users.id],
    references: [professionals.userId],
  }),
}));

export const professionalsRelations = relations(professionals, ({ one, many }) => ({
  user: one(users, { fields: [professionals.userId], references: [users.id] }),
  branches: many(professionalBranches),
  assignments: many(patientAssignments),
}));

export const patientsRelations = relations(patients, ({ one, many }) => ({
  primaryBranch: one(branches, {
    fields: [patients.primaryBranchId],
    references: [branches.id],
  }),
  assignments: many(patientAssignments),
  guardians: many(guardians),
  medicalHistory: one(medicalHistories, {
    fields: [patients.id],
    references: [medicalHistories.patientId],
  }),
  odontogram: one(odontograms, {
    fields: [patients.id],
    references: [odontograms.patientId],
  }),
  treatmentPlans: many(treatmentPlans),
  sessions: many(clinicalSessions),
  charges: many(charges),
  payments: many(payments),
}));
