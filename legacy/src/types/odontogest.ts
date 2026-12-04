export type RoleCode = 'ADMIN_GENERAL' | 'ODONTOLOGO';

export interface ClinicSettings {
  id: number;
  clinicName: string;
  legalName: string | null;
  taxId: string | null;
  address: string | null;
  city: string | null;
  department: string | null;
  phone: string | null;
  email: string | null;
  currency: string;
  dataRetentionPolicy: string;
  isInitialized: boolean;
}

export interface Branch {
  id: number;
  internalCode: string;
  tradeName: string;
  address: string;
  city: string;
  department: string;
  phone: string;
  email: string | null;
  adminResponsible: string | null;
  isActive: boolean;
  createdAt: string;
}

export interface AppUser {
  id: number;
  uid: string | null;
  email: string;
  displayName: string;
  roleCode: RoleCode;
  roleName: string;
  isPrimaryAdmin: boolean;
  isActive: boolean;
  professionalId: number | null;
  assignedBranchIds: number[];
}

export interface ManagedUser {
  id: number;
  uid: string | null;
  email: string;
  displayName: string;
  roleCode: RoleCode;
  roleName: string;
  isPrimaryAdmin: boolean;
  isActive: boolean;
  branchIds: number[];
  professional: {
    id: number;
    fullName: string;
    ci: string | null;
    licenseNumber: string | null;
    specialty: string;
    phone: string | null;
    isActive: boolean;
  } | null;
}

export interface PatientSummary {
  id: number;
  patientCode: string;
  firstNames: string;
  lastNames: string;
  ci: string | null;
  birthDate: string;
  age: number;
  isMinor: boolean;
  phone: string;
  profession: string | null;
  initialReason: string | null;
  generalNotes: string | null;
  primaryBranchId: number;
  branchName: string;
  registeredAt: string;
}

export interface DentalPiece {
  id: number;
  fdiCode: string;
  dentitionType: 'PERMANENT' | 'TEMPORARY';
  quadrant: number;
  position: number;
  toothName: string;
  toothClass: 'MOLAR' | 'PREMOLAR' | 'CANINE' | 'INCISOR';
}

export interface DentalSurface {
  id: number;
  code: 'M' | 'D' | 'V' | 'L' | 'O';
  name: string;
}

export interface DentalCondition {
  id: number;
  code: string;
  name: string;
  colorHex: string;
  category: string;
  allowsMultiple: boolean;
  isSurfaceSpecific: boolean;
  isActive: boolean;
}

export interface DentalFinding {
  id: number;
  pieceId: number;
  fdiCode: string;
  toothName: string;
  surfaceId: number | null;
  surfaceCode: string | null;
  surfaceName: string | null;
  conditionId: number;
  conditionCode: string;
  conditionName: string;
  colorHex: string;
  category: string;
  notes: string | null;
  recordedAt: string;
  professionalName: string;
  branchId: number;
  branchName: string;
}
