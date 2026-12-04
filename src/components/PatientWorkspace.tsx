import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CreditCard,
  FileText,
  FolderOpen,
  Plus,
  Printer,
  ShieldAlert,
  Stethoscope,
  UserPlus,
  X,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { apiFetch } from '../lib/api.ts';
import {
  generateAccountStatementPdf,
  generateCompleteClinicalHistoryPdf,
  generateCurrentOdontogramPdf,
  generateHistoricalOdontogramPdf,
  generateInformedConsentPdf,
  generateMedicalHistoryPdf,
  generatePaymentReceiptPdf,
  generateSessionRecordPdf,
  generateTreatmentEvolutionPdf,
  generateTreatmentPlanPdf,
} from '../lib/pdfGenerator.ts';
import type {
  AppUser,
  Branch,
  DentalCondition,
  DentalPiece,
  DentalSurface,
} from '../types/odontogest.ts';
import { OdontogramFDI } from './OdontogramFDI.tsx';

interface PatientWorkspaceProps {
  patientId: number;
  currentUser: AppUser;
  clinicName: string;
  branches: Branch[];
  activeBranchId: number;
  catalog: {
    pieces: DentalPiece[];
    surfaces: DentalSurface[];
    conditions: DentalCondition[];
  };
  isOffline: boolean;
  offlineBundlePatient?: any;
  onQueueOfflineSession: (op: {
    patientId: number;
    patientName: string;
    branchId: number;
    baseVersion: number | null;
    payload: any;
  }) => Promise<void>;
  onBack: () => void;
}

type TabKey =
  | 'resumen'
  | 'antecedentes'
  | 'odontograma'
  | 'tratamientos'
  | 'finanzas'
  | 'documentos';

const PLAN_STATUS_LABELS: Record<string, string> = {
  PROPOSED: 'Propuesto',
  PENDING_APPROVAL: 'Pendiente de aprobación',
  APPROVED: 'Aprobado',
  IN_TREATMENT: 'En tratamiento',
  SUSPENDED: 'Suspendido',
  COMPLETED: 'Finalizado',
  CANCELLED: 'Cancelado',
};

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  CASH: 'Efectivo',
  BANK_TRANSFER: 'Transferencia bancaria',
  QR: 'Pago mediante QR',
  OTHER: 'Otros',
};

export const PatientWorkspace: React.FC<PatientWorkspaceProps> = ({
  patientId,
  currentUser,
  clinicName,
  branches,
  activeBranchId,
  catalog,
  isOffline,
  offlineBundlePatient,
  onQueueOfflineSession,
  onBack,
}) => {
  const [tab, setTab] = useState<TabKey>('resumen');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [detail, setDetail] = useState<any>(null);
  const [medHistory, setMedHistory] = useState<any>(null);
  const [plans, setPlans] = useState<any[]>([]);
  const [sessions, setSessions] = useState<any[]>([]);
  const [finance, setFinance] = useState<any>(null);
  const [professionals, setProfessionals] = useState<any[]>([]);

  // Medical history form state
  const [medConditionsForm, setMedConditionsForm] = useState<any[]>([]);
  const [currentMedications, setCurrentMedications] = useState('');
  const [allergyType, setAllergyType] = useState('');
  const [allergyMedications, setAllergyMedications] = useState('');
  const [medicalObservations, setMedicalObservations] = useState('');
  const [otherConditions, setOtherConditions] = useState('');
  const [medChangeReason, setMedChangeReason] = useState('');

  // Assignment & Guardian & Consent state
  const [assignProfId, setAssignProfId] = useState<number>(0);
  const [assignBranchId, setAssignBranchId] = useState<number>(activeBranchId);
  const [guardianForm, setGuardianForm] = useState({
    fullName: '',
    ci: '',
    phone: '',
    relationship: 'Madre / Padre',
    authorizationNotes: '',
  });
  const [consentForm, setConsentForm] = useState({
    consentType: 'Consentimiento Informado Odontológico',
    consentText:
      'Autorizo la realización de los procedimientos odontológicos explicados por el profesional tratante.',
    acceptedByName: '',
    acceptanceEvidence: 'Firma presencial registrada en ficha clínica',
    guardianId: '',
  });

  // Plan form state
  const [planDiagnosis, setPlanDiagnosis] = useState('');
  const [planStatus, setPlanStatus] = useState('PROPOSED');
  const [planNotes, setPlanNotes] = useState('');
  const [planGenerateCharge, setPlanGenerateCharge] = useState(true);
  const [planItems, setPlanItems] = useState<
    Array<{ pieceId: string; surfaceId: string; procedureName: string; unitCostBs: string }>
  >([{ pieceId: '', surfaceId: '', procedureName: '', unitCostBs: '' }]);

  // Session form state
  const [sessionPlanId, setSessionPlanId] = useState('');
  const [sessionDate, setSessionDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [sessionStart, setSessionStart] = useState(() => new Date().toTimeString().slice(0, 5));
  const [sessionEnd, setSessionEnd] = useState('');
  const [sessionDesc, setSessionDesc] = useState('');
  const [sessionObs, setSessionObs] = useState('');
  const [sessionCreateCharge, setSessionCreateCharge] = useState(false);
  const [sessionRecords, setSessionRecords] = useState<
    Array<{
      pieceId: string;
      surfaceId: string;
      procedureId: string;
      workPerformed: string;
      procedureCostBs: string;
      evolutionNotes: string;
    }>
  >([
    {
      pieceId: String(catalog.pieces[0]?.id || ''),
      surfaceId: '',
      procedureId: '',
      workPerformed: '',
      procedureCostBs: '0',
      evolutionNotes: '',
    },
  ]);

  // Finance forms
  const [chargeConcept, setChargeConcept] = useState('');
  const [chargeAmount, setChargeAmount] = useState('');
  const [discountChargeId, setDiscountChargeId] = useState('');
  const [discountType, setDiscountType] = useState<'AMOUNT' | 'PERCENT'>('AMOUNT');
  const [discountValue, setDiscountValue] = useState('');
  const [discountReason, setDiscountReason] = useState('');
  const [paymentChargeId, setPaymentChargeId] = useState('');
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'CASH' | 'BANK_TRANSFER' | 'QR' | 'OTHER'>('CASH');
  const [paymentObs, setPaymentObs] = useState('');
  const [reversingPaymentId, setReversingPaymentId] = useState<number | null>(null);
  const [reversalReason, setReversalReason] = useState('');

  const activeBranch = branches.find((b) => b.id === activeBranchId) || branches[0];

  const loadAll = async () => {
    setLoading(true);
    setError(null);
    if (isOffline && offlineBundlePatient) {
      setDetail({
        patient: {
          ...offlineBundlePatient.patient,
          age: 0,
          isMinor: false,
          branchName: activeBranch?.tradeName || 'Sucursal',
        },
        assignments: [],
        guardians: [],
        consents: [],
        documents: [],
        medicalAlerts: (offlineBundlePatient.medicalHistory?.conditions || []).filter(
          (c: any) => c.answer === 'YES'
        ),
      });
      setMedHistory({
        history: offlineBundlePatient.medicalHistory,
        conditions: offlineBundlePatient.medicalHistory?.conditions || [],
        alerts: (offlineBundlePatient.medicalHistory?.conditions || []).filter(
          (c: any) => c.answer === 'YES'
        ),
        logs: [],
      });
      setPlans(offlineBundlePatient.treatmentPlans || []);
      setSessions(offlineBundlePatient.recentSessions || []);
      setLoading(false);
      return;
    }

    try {
      const [ptRes, mhRes, plRes, ssRes, fnRes, prRes] = await Promise.all([
        apiFetch(`/api/patients/${patientId}`),
        apiFetch(`/api/patients/${patientId}/medical-history`),
        apiFetch(`/api/patients/${patientId}/treatment-plans`),
        apiFetch(`/api/patients/${patientId}/sessions`),
        apiFetch(`/api/patients/${patientId}/finance`),
        apiFetch('/api/professionals'),
      ]);

      setDetail(ptRes);
      setMedHistory(mhRes);
      setMedConditionsForm(mhRes.conditions || []);
      setCurrentMedications(mhRes.history?.currentMedications || '');
      setAllergyType(mhRes.history?.allergyType || '');
      setAllergyMedications(mhRes.history?.allergyMedications || '');
      setMedicalObservations(mhRes.history?.medicalObservations || '');
      setOtherConditions(mhRes.history?.otherConditions || '');
      setPlans(plRes || []);
      setSessions(ssRes || []);
      setFinance(fnRes);
      setProfessionals(prRes || []);
      if (prRes?.length > 0 && !assignProfId) setAssignProfId(prRes[0].id);
      if (fnRes?.charges?.length > 0) {
        setDiscountChargeId(String(fnRes.charges[0].id));
        setPaymentChargeId(String(fnRes.charges[0].id));
      }
    } catch (err: any) {
      setError(err.message || 'No se pudo cargar el expediente del paciente.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, [patientId, isOffline]);

  const showSuccess = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  };

  const handleSaveMedicalHistory = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch(`/api/patients/${patientId}/medical-history`, {
        method: 'PUT',
        body: JSON.stringify({
          branchId: activeBranchId,
          conditions: medConditionsForm,
          currentMedications,
          allergyType,
          allergyMedications,
          medicalObservations,
          otherConditions,
          reason: medChangeReason,
          confirmHistory: true,
        }),
      });
      setMedChangeReason('');
      showSuccess('Antecedentes médicos guardados con registro de auditoría.');
      await loadAll();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleAssignProfessional = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignProfId) return;
    setError(null);
    try {
      await apiFetch(`/api/patients/${patientId}/assignments`, {
        method: 'POST',
        body: JSON.stringify({
          professionalId: assignProfId,
          branchId: assignBranchId || activeBranchId,
        }),
      });
      showSuccess('Odontólogo asignado al paciente.');
      await loadAll();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleToggleAssignment = async (assignmentId: number, currentStatus: string) => {
    setError(null);
    try {
      await apiFetch(`/api/patients/${patientId}/assignments/${assignmentId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: currentStatus === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE',
        }),
      });
      await loadAll();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleAddGuardian = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch(`/api/patients/${patientId}/guardians`, {
        method: 'POST',
        body: JSON.stringify(guardianForm),
      });
      setGuardianForm({
        fullName: '',
        ci: '',
        phone: '',
        relationship: 'Madre / Padre',
        authorizationNotes: '',
      });
      showSuccess('Responsable legal registrado.');
      await loadAll();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleAddConsent = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch(`/api/patients/${patientId}/consents`, {
        method: 'POST',
        body: JSON.stringify({
          ...consentForm,
          guardianId: consentForm.guardianId ? Number(consentForm.guardianId) : null,
          branchId: activeBranchId,
          professionalId: currentUser.professionalId || professionals[0]?.id,
        }),
      });
      setConsentForm((prev) => ({ ...prev, acceptedByName: '' }));
      showSuccess('Consentimiento informado guardado.');
      await loadAll();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleCreatePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch(`/api/patients/${patientId}/treatment-plans`, {
        method: 'POST',
        body: JSON.stringify({
          branchId: activeBranchId,
          diagnosis: planDiagnosis,
          status: planStatus,
          notes: planNotes,
          generateCharge: planGenerateCharge,
          items: planItems
            .filter((i) => i.procedureName.trim())
            .map((i) => ({
              pieceId: i.pieceId ? Number(i.pieceId) : null,
              surfaceId: i.surfaceId ? Number(i.surfaceId) : null,
              procedureName: i.procedureName,
              unitCostBs: Number(i.unitCostBs || 0),
            })),
        }),
      });
      setPlanDiagnosis('');
      setPlanNotes('');
      setPlanItems([{ pieceId: '', surfaceId: '', procedureName: '', unitCostBs: '' }]);
      showSuccess('Plan de tratamiento creado.');
      await loadAll();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleUpdatePlanStatus = async (planId: number, status: string) => {
    setError(null);
    try {
      await apiFetch(`/api/patients/${patientId}/treatment-plans/${planId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await loadAll();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleCreateSession = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const formattedRecords = sessionRecords
      .filter((r) => r.pieceId && r.workPerformed.trim())
      .map((r) => ({
        pieceId: Number(r.pieceId),
        surfaceId: r.surfaceId ? Number(r.surfaceId) : null,
        procedureId: r.procedureId ? Number(r.procedureId) : null,
        workPerformed: r.workPerformed,
        procedureCostBs: Number(r.procedureCostBs || 0),
        evolutionNotes: r.evolutionNotes,
      }));

    if (formattedRecords.length === 0) {
      setError('Agrega al menos una pieza dental y descripción del trabajo realizado.');
      return;
    }

    if (isOffline) {
      await onQueueOfflineSession({
        patientId,
        patientName: `${detail.patient.firstNames} ${detail.patient.lastNames}`,
        branchId: activeBranchId,
        baseVersion: offlineBundlePatient?.odontogram?.version ?? null,
        payload: {
          treatmentPlanId: sessionPlanId ? Number(sessionPlanId) : null,
          sessionDate,
          startTime: sessionStart,
          endTime: sessionEnd || undefined,
          clinicalDescription: sessionDesc,
          observations: sessionObs,
          records: formattedRecords,
        },
      });
      setSessionDesc('');
      setSessionObs('');
      showSuccess(
        'Sin conexión: atención guardada en bóveda cifrada local y encolada para sincronización.'
      );
      return;
    }

    try {
      await apiFetch(`/api/patients/${patientId}/sessions`, {
        method: 'POST',
        body: JSON.stringify({
          branchId: activeBranchId,
          treatmentPlanId: sessionPlanId ? Number(sessionPlanId) : null,
          sessionDate,
          startTime: sessionStart,
          endTime: sessionEnd || null,
          clinicalDescription: sessionDesc,
          observations: sessionObs,
          createChargeFromSession: sessionCreateCharge,
          records: formattedRecords,
        }),
      });
      setSessionDesc('');
      setSessionObs('');
      showSuccess('Atención clínica registrada con fotografía lógica del odontograma.');
      await loadAll();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleCreateCharge = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch(`/api/patients/${patientId}/charges`, {
        method: 'POST',
        body: JSON.stringify({
          branchId: activeBranchId,
          concept: chargeConcept,
          initialAmountBs: Number(chargeAmount),
        }),
      });
      setChargeConcept('');
      setChargeAmount('');
      showSuccess('Cargo registrado en Bs.');
      await loadAll();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleRequestDiscount = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch(`/api/patients/${patientId}/discounts`, {
        method: 'POST',
        body: JSON.stringify({
          chargeId: Number(discountChargeId),
          discountType,
          requestedValue: Number(discountValue),
          reason: discountReason,
        }),
      });
      setDiscountValue('');
      setDiscountReason('');
      showSuccess('Solicitud de descuento enviada a autorización administrativa.');
      await loadAll();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleAuthorizeDiscount = async (
    discountId: number,
    decision: 'APPROVED' | 'REJECTED'
  ) => {
    setError(null);
    try {
      await apiFetch(`/api/discounts/${discountId}/authorize`, {
        method: 'PATCH',
        body: JSON.stringify({ decision }),
      });
      showSuccess(
        decision === 'APPROVED' ? 'Descuento autorizado.' : 'Descuento rechazado.'
      );
      await loadAll();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch(`/api/patients/${patientId}/payments`, {
        method: 'POST',
        body: JSON.stringify({
          branchId: activeBranchId,
          chargeId: paymentChargeId ? Number(paymentChargeId) : null,
          amountBs: Number(paymentAmount),
          method: paymentMethod,
          observations: paymentObs,
        }),
      });
      setPaymentAmount('');
      setPaymentObs('');
      showSuccess('Pago registrado y comprobante interno generado.');
      await loadAll();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleReversePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reversingPaymentId) return;
    setError(null);
    try {
      await apiFetch(`/api/payments/${reversingPaymentId}/reverse`, {
        method: 'POST',
        body: JSON.stringify({ reversalReason }),
      });
      setReversingPaymentId(null);
      setReversalReason('');
      showSuccess('Pago anulado/reversado con trazabilidad en auditoría.');
      await loadAll();
    } catch (err: any) {
      setError(err.message);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-20 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse" />
        <div className="h-96 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse" />
      </div>
    );
  }

  if (!detail?.patient) {
    return (
      <div className="rounded-xl border border-red-200 dark:border-red-900 bg-white dark:bg-slate-900 p-6">
        <p className="text-sm text-red-700 dark:text-red-300">
          {error || 'No fue posible abrir el expediente.'}
        </p>
        <button
          type="button"
          onClick={onBack}
          className="mt-4 rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-medium"
        >
          Volver a pacientes
        </button>
      </div>
    );
  }

  const p = detail.patient;
  const alerts: Array<{ conditionKey: string; label: string; details: string | null }> =
    medHistory?.alerts || detail.medicalAlerts || [];

  const pdfMeta = {
    clinicName,
    branchName: activeBranch?.tradeName || p.branchName,
    professionalName: currentUser.displayName,
    documentTitle: 'Documento Clínico',
    patientName: `${p.firstNames} ${p.lastNames}`,
    patientCode: p.patientCode,
  };

  return (
    <div className="space-y-6">
      {/* Patient Header */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <button
              type="button"
              onClick={onBack}
              className="mt-0.5 rounded-lg border border-slate-200 dark:border-slate-800 p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              title="Volver al listado"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span className="font-mono-tabular font-semibold text-teal-700 dark:text-teal-400">
                  {p.patientCode}
                </span>
                <span aria-hidden="true">·</span>
                <span>CI: {p.ci || 'Sin CI'}</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{p.age} años</span>
                <span aria-hidden="true">·</span>
                <span>{p.isMinor ? 'Menor de edad' : 'Adulto'}</span>
                <span aria-hidden="true">·</span>
                <span>Sucursal origen: {p.branchName}</span>
              </div>
              <h2 className="mt-1 text-xl font-bold text-slate-900 dark:text-slate-100">
                {p.firstNames} {p.lastNames}
              </h2>
            </div>
          </div>

          {finance?.summary && (
            <div className="flex items-center gap-6 text-right">
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Total abonado
                </div>
                <div className="font-mono-tabular text-sm font-semibold text-emerald-700 dark:text-emerald-400">
                  Bs {finance.summary.totalPaidBs}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Saldo pendiente
                </div>
                <div
                  className={`font-mono-tabular text-base font-bold ${
                    Number(finance.summary.pendingBalanceBs) > 0
                      ? 'text-amber-700 dark:text-amber-400'
                      : 'text-slate-900 dark:text-slate-100'
                  }`}
                >
                  Bs {finance.summary.pendingBalanceBs}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Medical Alerts Banner (Visible without issuing diagnoses) */}
        {alerts.length > 0 && (
          <div className="mt-4 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-xs text-red-800 dark:text-red-200">
            <div className="flex items-center gap-2 font-semibold">
              <ShieldAlert className="h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
              <span>
                Alertas médicas declaradas ({alerts.length}): revisar antes de cualquier intervención
              </span>
            </div>
            <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-red-700 dark:text-red-300">
              {alerts.map((a) => (
                <span key={a.conditionKey}>
                  <strong>{a.label}</strong>
                  {a.details ? `: ${a.details}` : ''}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-1.5">
        {(
          [
            { id: 'resumen', label: 'Resumen y Tutores', icon: FolderOpen },
            { id: 'antecedentes', label: 'Antecedentes Médicos', icon: AlertTriangle },
            { id: 'odontograma', label: 'Odontograma FDI', icon: Stethoscope },
            { id: 'tratamientos', label: 'Planes y Sesiones', icon: FileText },
            { id: 'finanzas', label: 'Pagos y Deudas (Bs)', icon: CreditCard },
            { id: 'documentos', label: 'Documentos PDF', icon: Printer },
          ] as const
        ).map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-medium transition whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-teal-600 text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {toast && (
        <div className="rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 px-4 py-3 text-sm text-emerald-800 dark:text-emerald-200">
          {toast}
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* TAB 1: RESUMEN, ASIGNACIONES, TUTORES Y CONSENTIMIENTOS */}
      {tab === 'resumen' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Datos del Expediente Único
            </h3>
            <dl className="grid grid-cols-2 gap-y-3 gap-x-4 text-sm">
              <div>
                <dt className="text-xs text-slate-500">Teléfono</dt>
                <dd className="font-mono-tabular font-medium">{p.phone}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Fecha de nacimiento</dt>
                <dd className="font-mono-tabular font-medium">
                  {p.birthDate} ({p.age} años)
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Profesión</dt>
                <dd>{p.profession || '—'}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Fecha de registro</dt>
                <dd className="font-mono-tabular">
                  {new Date(p.registeredAt).toLocaleDateString('es-BO')}
                </dd>
              </div>
              <div className="col-span-2">
                <dt className="text-xs text-slate-500">Motivo de consulta inicial</dt>
                <dd className="mt-0.5">{p.initialReason || '—'}</dd>
              </div>
              <div className="col-span-2">
                <dt className="text-xs text-slate-500">Observaciones generales</dt>
                <dd className="mt-0.5 text-slate-600 dark:text-slate-400">
                  {p.generalNotes || '—'}
                </dd>
              </div>
            </dl>

            {/* Professional assignments */}
            <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-3">
              <h4 className="text-sm font-semibold">Odontólogos Asignados</h4>
              <div className="space-y-2">
                {(detail.assignments || []).map((a: any) => (
                  <div
                    key={a.id}
                    className="flex items-center justify-between rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs"
                  >
                    <div>
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        {a.professionalName}
                      </div>
                      <div className="text-slate-500">
                        {a.branchName} · Desde{' '}
                        {new Date(a.assignedAt).toLocaleDateString('es-BO')} ·{' '}
                        {a.status === 'ACTIVE' ? 'Activa' : 'Inactiva'}
                      </div>
                    </div>
                    {currentUser.roleCode === 'ADMIN_GENERAL' && !isOffline && (
                      <button
                        type="button"
                        onClick={() => handleToggleAssignment(a.id, a.status)}
                        className="rounded border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-xs hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        {a.status === 'ACTIVE' ? 'Desactivar' : 'Reactivar'}
                      </button>
                    )}
                  </div>
                ))}
              </div>

              {currentUser.roleCode === 'ADMIN_GENERAL' && !isOffline && (
                <form
                  onSubmit={handleAssignProfessional}
                  className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2"
                >
                  <select
                    value={assignProfId}
                    onChange={(e) => setAssignProfId(Number(e.target.value))}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs"
                  >
                    {professionals.map((pr) => (
                      <option key={pr.id} value={pr.id}>
                        {pr.fullName}
                      </option>
                    ))}
                  </select>
                  <select
                    value={assignBranchId}
                    onChange={(e) => setAssignBranchId(Number(e.target.value))}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs"
                  >
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.tradeName}
                      </option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    className="inline-flex items-center justify-center gap-1 rounded-lg bg-teal-600 px-3 py-2 text-xs font-medium text-white hover:bg-teal-700"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    Asignar
                  </button>
                </form>
              )}
            </div>
          </div>

          {/* Guardians (ONLY when patient < 18) & Informed Consents */}
          <div className="space-y-6">
            {p.isMinor && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
                <h3 className="text-base font-semibold">
                  Responsables Legales (Obligatorio por menoría de edad · {p.age} años)
                </h3>
                {(detail.guardians || []).map((g: any) => (
                  <div
                    key={g.id}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 text-xs space-y-1"
                  >
                    <div className="font-semibold">
                      {g.fullName} · {g.relationship}
                    </div>
                    <div className="text-slate-500 font-mono-tabular">
                      CI: {g.ci} · Tel: {g.phone}
                    </div>
                    <div className="text-slate-600 dark:text-slate-400">
                      Autorización: {g.authorizationNotes}
                    </div>
                  </div>
                ))}

                {!isOffline && (
                  <form onSubmit={handleAddGuardian} className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <p className="text-xs font-medium text-slate-600 dark:text-slate-400">
                      Agregar padre, madre o tutor
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        required
                        placeholder="Nombre completo"
                        value={guardianForm.fullName}
                        onChange={(e) =>
                          setGuardianForm({ ...guardianForm, fullName: e.target.value })
                        }
                        className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                      />
                      <input
                        type="text"
                        required
                        placeholder="CI del responsable"
                        value={guardianForm.ci}
                        onChange={(e) =>
                          setGuardianForm({ ...guardianForm, ci: e.target.value })
                        }
                        className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                      />
                      <input
                        type="text"
                        required
                        placeholder="Teléfono"
                        value={guardianForm.phone}
                        onChange={(e) =>
                          setGuardianForm({ ...guardianForm, phone: e.target.value })
                        }
                        className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                      />
                      <input
                        type="text"
                        required
                        placeholder="Relación (Madre/Padre/Tutor)"
                        value={guardianForm.relationship}
                        onChange={(e) =>
                          setGuardianForm({ ...guardianForm, relationship: e.target.value })
                        }
                        className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                      />
                    </div>
                    <input
                      type="text"
                      required
                      placeholder="Detalle de autorización"
                      value={guardianForm.authorizationNotes}
                      onChange={(e) =>
                        setGuardianForm({
                          ...guardianForm,
                          authorizationNotes: e.target.value,
                        })
                      }
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                    />
                    <button
                      type="submit"
                      className="rounded-lg border border-teal-600 px-3 py-1.5 text-xs font-medium text-teal-700 dark:text-teal-300 hover:bg-teal-600/10"
                    >
                      Guardar responsable
                    </button>
                  </form>
                )}
              </div>
            )}

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
              <h3 className="text-base font-semibold">Consentimientos Informados</h3>
              {(detail.consents || []).map((c: any) => (
                <div
                  key={c.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800 p-3 text-xs"
                >
                  <div>
                    <div className="font-semibold">{c.consentType}</div>
                    <div className="text-slate-500">
                      Aceptado por {c.acceptedByName} · {c.acceptanceEvidence} ·{' '}
                      {new Date(c.acceptedAt).toLocaleString('es-BO')}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => generateInformedConsentPdf({ meta: pdfMeta, consent: c })}
                    className="rounded border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-xs hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                  >
                    PDF
                  </button>
                </div>
              ))}

              {!isOffline && (
                <form
                  onSubmit={handleAddConsent}
                  className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800"
                >
                  <input
                    type="text"
                    required
                    placeholder="Tipo de consentimiento"
                    value={consentForm.consentType}
                    onChange={(e) =>
                      setConsentForm({ ...consentForm, consentType: e.target.value })
                    }
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  />
                  <textarea
                    rows={2}
                    required
                    value={consentForm.consentText}
                    onChange={(e) =>
                      setConsentForm({ ...consentForm, consentText: e.target.value })
                    }
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      required
                      placeholder="Nombre quien acepta/firma"
                      value={consentForm.acceptedByName}
                      onChange={(e) =>
                        setConsentForm({
                          ...consentForm,
                          acceptedByName: e.target.value,
                        })
                      }
                      className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                    />
                    <input
                      type="text"
                      required
                      placeholder="Evidencia de aceptación"
                      value={consentForm.acceptanceEvidence}
                      onChange={(e) =>
                        setConsentForm({
                          ...consentForm,
                          acceptanceEvidence: e.target.value,
                        })
                      }
                      className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                    />
                  </div>
                  <button
                    type="submit"
                    className="rounded-lg bg-teal-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-teal-700"
                  >
                    Registrar consentimiento
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: ANTECEDENTES MÉDICOS */}
      {tab === 'antecedentes' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <form
            onSubmit={handleSaveMedicalHistory}
            className="lg:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5"
          >
            <div className="flex items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
              <div>
                <h3 className="text-base font-semibold">
                  Cuestionario de Antecedentes Médicos
                </h3>
                <p className="text-xs text-slate-500">
                  Las respuestas afirmativas habilitan detalle obligatorio. Cada cambio se registra históricamente sin sobrescribir evidencia previa.
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  generateMedicalHistoryPdf({
                    meta: pdfMeta,
                    history: medHistory?.history,
                    conditions: medConditionsForm,
                  })
                }
                className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium whitespace-nowrap"
              >
                PDF Antecedentes
              </button>
            </div>

            <div className="space-y-3">
              {medConditionsForm.map((c, idx) => (
                <div
                  key={c.conditionKey}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      {idx + 1}. {c.label}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {(['YES', 'NO', ...(c.conditionKey === 'pregnancy' ? ['NOT_APPLICABLE'] : [])] as const).map(
                        (opt) => (
                          <button
                            key={opt}
                            type="button"
                            onClick={() => {
                              const next = [...medConditionsForm];
                              next[idx] = { ...c, answer: opt };
                              setMedConditionsForm(next);
                            }}
                            className={`rounded-md px-3 py-1 text-xs font-medium border transition ${
                              c.answer === opt
                                ? opt === 'YES'
                                  ? 'border-red-600 bg-red-600 text-white'
                                  : 'border-teal-600 bg-teal-600 text-white'
                                : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {opt === 'YES' ? 'Sí' : opt === 'NO' ? 'No' : 'No aplica'}
                          </button>
                        )
                      )}
                    </div>
                  </div>
                  {c.answer === 'YES' && (
                    <input
                      type="text"
                      required
                      placeholder={`Especifique detalles sobre ${c.label.toLowerCase()}...`}
                      value={c.details || ''}
                      onChange={(e) => {
                        const next = [...medConditionsForm];
                        next[idx] = { ...c, details: e.target.value };
                        setMedConditionsForm(next);
                      }}
                      className="w-full rounded-lg border border-red-300 dark:border-red-800 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                    />
                  )}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Medicamentos actuales
                </label>
                <input
                  type="text"
                  value={currentMedications}
                  onChange={(e) => setCurrentMedications(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Tipo de alergia
                </label>
                <input
                  type="text"
                  value={allergyType}
                  onChange={(e) => setAllergyType(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Medicamentos que provocan alergia
                </label>
                <input
                  type="text"
                  value={allergyMedications}
                  onChange={(e) => setAllergyMedications(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Otros antecedentes
                </label>
                <input
                  type="text"
                  value={otherConditions}
                  onChange={(e) => setOtherConditions(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                Observaciones médicas
              </label>
              <textarea
                rows={2}
                value={medicalObservations}
                onChange={(e) => setMedicalObservations(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
              />
            </div>

            {medHistory?.history?.isConfirmed && (
              <div>
                <label className="block text-xs font-medium text-amber-700 dark:text-amber-300">
                  Motivo de adenda / rectificación (obligatorio para historial confirmado) *
                </label>
                <input
                  type="text"
                  required
                  value={medChangeReason}
                  onChange={(e) => setMedChangeReason(e.target.value)}
                  placeholder="Ej. Paciente reporta nuevo medicamento recetado"
                  className="mt-1 w-full rounded-lg border border-amber-400 dark:border-amber-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={isOffline}
              className="rounded-lg bg-teal-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-teal-700 disabled:opacity-50"
            >
              {medHistory?.history?.isConfirmed
                ? 'Registrar Adenda Auditada'
                : 'Confirmar Antecedentes Médicos'}
            </button>
          </form>

          {/* Modification History */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
            <h4 className="text-sm font-semibold">Historial de Modificaciones</h4>
            {(medHistory?.logs || []).length === 0 ? (
              <p className="text-xs text-slate-500">Sin modificaciones registradas.</p>
            ) : (
              <div className="space-y-2 max-h-[520px] overflow-y-auto pr-1">
                {medHistory.logs.map((l: any) => (
                  <div
                    key={l.id}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 text-xs space-y-1"
                  >
                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                      {l.conditionKey}
                    </div>
                    <div className="text-slate-600 dark:text-slate-400">
                      Anterior: {l.previousValue || '—'} → Nuevo: {l.newValue}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Motivo: {l.reason} · {l.changedByName} · {l.branchName} ·{' '}
                      {new Date(l.changedAt).toLocaleString('es-BO')}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: ODONTOGRAMA FDI */}
      {tab === 'odontograma' && (
        <OdontogramFDI
          patientId={patientId}
          patientName={`${p.firstNames} ${p.lastNames}`}
          patientCode={p.patientCode}
          clinicName={clinicName}
          activeBranchId={activeBranchId}
          activeBranchName={activeBranch?.tradeName || p.branchName}
          catalog={catalog}
          isOffline={isOffline}
          offlineOdontogram={offlineBundlePatient?.odontogram || null}
        />
      )}

      {/* TAB 4: PLANES DE TRATAMIENTO Y SESIONES */}
      {tab === 'tratamientos' && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
          {/* Treatment Plans */}
          <div className="space-y-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
              <h3 className="text-base font-semibold">Planes de Tratamiento</h3>
              {plans.length === 0 ? (
                <p className="text-xs text-slate-500">Sin planes creados aún.</p>
              ) : (
                <div className="space-y-3">
                  {plans.map((pl) => (
                    <div
                      key={pl.id}
                      className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="font-mono-tabular text-xs font-bold text-teal-700 dark:text-teal-400">
                            {pl.planCode}
                          </span>{' '}
                          <span className="text-sm font-semibold">{pl.diagnosis}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <select
                            disabled={isOffline}
                            value={pl.status}
                            onChange={(e) => handleUpdatePlanStatus(pl.id, e.target.value)}
                            className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-xs"
                          >
                            {Object.entries(PLAN_STATUS_LABELS).map(([k, v]) => (
                              <option key={k} value={k}>
                                {v}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => generateTreatmentPlanPdf({ meta: pdfMeta, plan: pl })}
                            className="rounded border border-slate-300 dark:border-slate-700 px-2 py-1 text-xs"
                          >
                            PDF
                          </button>
                        </div>
                      </div>
                      <div className="text-xs text-slate-500">
                        {pl.professionalName} · {pl.branchName} · Estimado:{' '}
                        <strong className="font-mono-tabular text-slate-900 dark:text-slate-100">
                          Bs {Number(pl.estimatedTotalBs).toFixed(2)}
                        </strong>
                      </div>
                      {(pl.procedures || []).length > 0 && (
                        <ul className="space-y-1 border-t border-slate-200 dark:border-slate-800 pt-2 text-xs">
                          {pl.procedures.map((pr: any) => (
                            <li
                              key={pr.id}
                              className="flex justify-between text-slate-700 dark:text-slate-300"
                            >
                              <span>
                                {pr.fdiCode ? `[${pr.fdiCode}] ` : ''}
                                {pr.procedureName} ({pr.status})
                              </span>
                              <span className="font-mono-tabular">
                                Bs {Number(pr.unitCostBs).toFixed(2)}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {!isOffline && (
                <form
                  onSubmit={handleCreatePlan}
                  className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-4"
                >
                  <h4 className="text-xs font-semibold">Nuevo Plan de Tratamiento</h4>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      type="text"
                      required
                      placeholder="Diagnóstico clínico *"
                      value={planDiagnosis}
                      onChange={(e) => setPlanDiagnosis(e.target.value)}
                      className="sm:col-span-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                    />
                    <select
                      value={planStatus}
                      onChange={(e) => setPlanStatus(e.target.value)}
                      className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                    >
                      {Object.entries(PLAN_STATUS_LABELS).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-2">
                    <div className="grid grid-cols-12 gap-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      <span className="col-span-3">Pieza FDI</span>
                      <span className="col-span-6">Procedimiento previsto *</span>
                      <span className="col-span-3">Costo (Bs)</span>
                    </div>
                    {planItems.map((item, idx) => (
                      <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                        <select
                          aria-label="Pieza dental FDI"
                          value={item.pieceId}
                          onChange={(e) => {
                            const next = [...planItems];
                            next[idx].pieceId = e.target.value;
                            setPlanItems(next);
                          }}
                          className="col-span-3 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 text-xs"
                        >
                          <option value="">General</option>
                          {catalog.pieces.map((pc) => (
                            <option key={pc.id} value={pc.id}>
                              FDI {pc.fdiCode}
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          required
                          placeholder="Ej. Endodoncia unirradicular *"
                          value={item.procedureName}
                          onChange={(e) => {
                            const next = [...planItems];
                            next[idx].procedureName = e.target.value;
                            setPlanItems(next);
                          }}
                          className="col-span-6 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
                        />
                        <input
                          type="number"
                          step="1"
                          min="0"
                          placeholder="0"
                          value={item.unitCostBs}
                          onChange={(e) => {
                            const next = [...planItems];
                            next[idx].unitCostBs = e.target.value;
                            setPlanItems(next);
                          }}
                          className="col-span-3 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono-tabular"
                        />
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        setPlanItems([
                          ...planItems,
                          { pieceId: '', surfaceId: '', procedureName: '', unitCostBs: '' },
                        ])
                      }
                      className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 dark:text-teal-400"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Añadir procedimiento
                    </button>
                  </div>

                  <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                    <input
                      type="checkbox"
                      checked={planGenerateCharge}
                      onChange={(e) => setPlanGenerateCharge(e.target.checked)}
                    />
                    Generar cargo administrativo asociado en módulo financiero (Bs)
                  </label>

                  <button
                    type="submit"
                    className="rounded-lg bg-teal-600 px-4 py-2 text-xs font-medium text-white hover:bg-teal-700"
                  >
                    Crear Plan de Tratamiento
                  </button>
                </form>
              )}
            </div>
          </div>

          {/* Clinical Sessions & Evolution */}
          <div className="space-y-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold">
                  Atenciones y Sesiones Clínicas
                </h3>
                <button
                  type="button"
                  onClick={() =>
                    generateTreatmentEvolutionPdf({ meta: pdfMeta, sessions })
                  }
                  className="rounded border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-xs"
                >
                  PDF Evolución
                </button>
              </div>

              {/* New Session Form (Works both online & offline via queue) */}
              <form
                onSubmit={handleCreateSession}
                className="space-y-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4"
              >
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-semibold">
                    Registrar Atención Realizada {isOffline ? '(Modo Offline Cifrado)' : ''}
                  </h4>
                  <span className="text-[11px] text-slate-500">
                    Sucursal: {activeBranch?.tradeName}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      Fecha de atención *
                    </label>
                    <input
                      type="date"
                      required
                      value={sessionDate}
                      onChange={(e) => setSessionDate(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      Hora de inicio *
                    </label>
                    <input
                      type="time"
                      required
                      value={sessionStart}
                      onChange={(e) => setSessionStart(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      Hora de finalización (opcional)
                    </label>
                    <input
                      type="time"
                      value={sessionEnd}
                      onChange={(e) => setSessionEnd(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono-tabular"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                    Plan de tratamiento vinculado (opcional)
                  </label>
                  <select
                    value={sessionPlanId}
                    onChange={(e) => setSessionPlanId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
                  >
                    <option value="">Sin plan asociado (atención clínica independiente)</option>
                    {plans.map((pl) => (
                      <option key={pl.id} value={pl.id}>
                        {pl.planCode} · {pl.diagnosis}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                    Descripción clínica general de la atención *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Ej. Anestesia infiltrativa, aislamiento absoluto y restauración con resina"
                    value={sessionDesc}
                    onChange={(e) => setSessionDesc(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                    Observaciones clínicas / indicaciones post-atención (opcional)
                  </label>
                  <textarea
                    rows={2}
                    placeholder="Ej. Control en 7 días, evitar alimentos duros por 24 horas..."
                    value={sessionObs}
                    onChange={(e) => setSessionObs(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
                  />
                </div>

                <div className="space-y-2.5 pt-1">
                  <div className="flex items-center justify-between">
                    <p className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                      Detalle por pieza dental intervenida (puedes registrar múltiples piezas):
                    </p>
                  </div>
                  {sessionRecords.map((rec, idx) => (
                    <div
                      key={idx}
                      className="space-y-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3"
                    >
                      <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
                        <span>Pieza intervenida #{idx + 1}</span>
                        {sessionRecords.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              setSessionRecords(
                                sessionRecords.filter((_, rIdx) => rIdx !== idx)
                              )
                            }
                            className="text-red-600 hover:underline"
                          >
                            Quitar pieza
                          </button>
                        )}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                        <div className="sm:col-span-4">
                          <label className="block text-[11px] text-slate-500">
                            Pieza dental (FDI) *
                          </label>
                          <select
                            value={rec.pieceId}
                            onChange={(e) => {
                              const next = [...sessionRecords];
                              next[idx].pieceId = e.target.value;
                              setSessionRecords(next);
                            }}
                            className="mt-1 w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 text-xs"
                          >
                            {catalog.pieces.map((pc) => (
                              <option key={pc.id} value={pc.id}>
                                FDI {pc.fdiCode} · {pc.toothName}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="sm:col-span-3">
                          <label className="block text-[11px] text-slate-500">
                            Superficie afectada
                          </label>
                          <select
                            value={rec.surfaceId}
                            onChange={(e) => {
                              const next = [...sessionRecords];
                              next[idx].surfaceId = e.target.value;
                              setSessionRecords(next);
                            }}
                            className="mt-1 w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 text-xs"
                          >
                            <option value="">Pieza completa</option>
                            {catalog.surfaces.map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.code} · {s.name}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="sm:col-span-5">
                          <label className="block text-[11px] text-slate-500">
                            Costo referencial (Bs)
                          </label>
                          <input
                            type="number"
                            step="1"
                            min="0"
                            placeholder="0"
                            value={rec.procedureCostBs}
                            onChange={(e) => {
                              const next = [...sessionRecords];
                              next[idx].procedureCostBs = e.target.value;
                              setSessionRecords(next);
                            }}
                            className="mt-1 w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono-tabular"
                          />
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] text-slate-500">
                            Trabajo realizado en esta pieza *
                          </label>
                          <input
                            type="text"
                            required
                            placeholder="Ej. Obturación con resina A2"
                            value={rec.workPerformed}
                            onChange={(e) => {
                              const next = [...sessionRecords];
                              next[idx].workPerformed = e.target.value;
                              setSessionRecords(next);
                            }}
                            className="mt-1 w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-slate-500">
                            Notas de evolución clínica (opcional)
                          </label>
                          <input
                            type="text"
                            placeholder="Ej. Sin sensibilidad postoperatoria"
                            value={rec.evolutionNotes}
                            onChange={(e) => {
                              const next = [...sessionRecords];
                              next[idx].evolutionNotes = e.target.value;
                              setSessionRecords(next);
                            }}
                            className="mt-1 w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() =>
                      setSessionRecords([
                        ...sessionRecords,
                        {
                          pieceId: String(catalog.pieces[0]?.id || ''),
                          surfaceId: '',
                          procedureId: '',
                          workPerformed: '',
                          procedureCostBs: '0',
                          evolutionNotes: '',
                        },
                      ])
                    }
                    className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 dark:text-teal-400"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Agregar otra pieza intervenida
                  </button>
                </div>

                {!isOffline && (
                  <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                    <input
                      type="checkbox"
                      checked={sessionCreateCharge}
                      onChange={(e) => setSessionCreateCharge(e.target.checked)}
                    />
                    Generar cargo financiero por el importe de esta sesión
                  </label>
                )}

                <button
                  type="submit"
                  className="rounded-lg bg-teal-600 px-4 py-2 text-xs font-medium text-white hover:bg-teal-700"
                >
                  {isOffline
                    ? 'Guardar en Cola Offline Cifrada'
                    : 'Registrar Atención y Capturar Odontograma'}
                </button>
              </form>

              {/* Session History */}
              <div className="space-y-2.5 pt-2">
                {sessions.map((s) => (
                  <div
                    key={s.id}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 text-xs space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <span className="font-mono-tabular font-bold text-teal-700 dark:text-teal-400">
                          {s.sessionCode}
                        </span>{' '}
                        <span className="font-semibold">{s.clinicalDescription}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          generateSessionRecordPdf({ meta: pdfMeta, session: s })
                        }
                        className="rounded border border-slate-300 dark:border-slate-700 px-2 py-1 text-[11px]"
                      >
                        PDF
                      </button>
                    </div>
                    <div className="text-slate-500">
                      {s.sessionDate} {s.startTime} · {s.professionalName} · {s.branchName}
                      {s.planCode ? ` · Plan ${s.planCode}` : ''}
                    </div>
                    {(s.records || []).length > 0 && (
                      <div className="text-slate-700 dark:text-slate-300 pt-1">
                        {s.records.map((r: any) => (
                          <div key={r.id}>
                            • Pieza {r.fdiCode}
                            {r.surfaceCode ? ` (${r.surfaceCode})` : ''}: {r.workPerformed}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: CONTROL FINANCIERO INDEPENDIENTE (Bs) */}
      {tab === 'finanzas' && (
        <div className="space-y-6">
          {isOffline ? (
            <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-6 text-sm text-amber-800 dark:text-amber-200">
              El módulo financiero requiere conexión activa para garantizar la integridad transaccional de pagos, descuentos autorizados y comprobantes en Bs.
            </div>
          ) : finance ? (
            <>
              {/* Economic Summary */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
                {[
                  { label: 'Precio Inicial', val: finance.summary.totalInitialBs },
                  {
                    label: 'Descuentos Autorizados',
                    val: finance.summary.totalApprovedDiscountsBs,
                  },
                  { label: 'Importe Final', val: finance.summary.finalAmountBs },
                  { label: 'Total Abonado', val: finance.summary.totalPaidBs },
                  { label: 'Saldo Pendiente', val: finance.summary.pendingBalanceBs },
                ].map((k) => (
                  <div
                    key={k.label}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4"
                  >
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {k.label}
                    </div>
                    <div className="mt-1 font-mono-tabular text-lg font-bold text-slate-900 dark:text-slate-100">
                      Bs {k.val}
                    </div>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Charges & Discounts */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-base font-semibold">Cargos y Descuentos</h3>
                    <button
                      type="button"
                      onClick={() =>
                        generateAccountStatementPdf({ meta: pdfMeta, finance })
                      }
                      className="rounded border border-slate-300 dark:border-slate-700 px-3 py-1 text-xs font-medium"
                    >
                      PDF Estado de Cuenta
                    </button>
                  </div>

                  <div className="space-y-3">
                    {finance.charges.map((ch: any) => (
                      <div
                        key={ch.id}
                        className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 text-xs space-y-2"
                      >
                        <div className="flex justify-between gap-2">
                          <div>
                            <span className="font-mono-tabular font-bold text-teal-700 dark:text-teal-400">
                              {ch.chargeCode}
                            </span>{' '}
                            <span className="font-medium">{ch.concept}</span>
                          </div>
                          <span className="font-mono-tabular font-semibold">
                            Saldo: Bs {ch.pendingBalanceBs}
                          </span>
                        </div>
                        <div className="text-slate-500 font-mono-tabular">
                          Inicial: Bs {ch.initialAmountBs} · Desc.: Bs{' '}
                          {ch.approvedDiscountBs} · Final: Bs {ch.finalAmountBs} · Pagado:
                          Bs {ch.paidAmountBs}
                        </div>
                        {(ch.discounts || []).map((d: any) => (
                          <div
                            key={d.id}
                            className="flex items-center justify-between gap-2 rounded bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
                          >
                            <span>
                              Descuento{' '}
                              {d.discountType === 'PERCENT'
                                ? `${d.requestedValue}%`
                                : `Bs ${d.requestedValue}`}{' '}
                              ({d.status}) · {d.reason}
                            </span>
                            {d.status === 'PENDING' &&
                              currentUser.roleCode === 'ADMIN_GENERAL' && (
                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleAuthorizeDiscount(d.id, 'APPROVED')
                                    }
                                    className="rounded bg-emerald-600 p-1 text-white hover:bg-emerald-700"
                                    title="Autorizar descuento"
                                  >
                                    <Check className="h-3 w-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleAuthorizeDiscount(d.id, 'REJECTED')
                                    }
                                    className="rounded bg-red-600 p-1 text-white hover:bg-red-700"
                                    title="Rechazar descuento"
                                  >
                                    <X className="h-3 w-3" />
                                  </button>
                                </div>
                              )}
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>

                  {/* New Charge */}
                  <form
                    onSubmit={handleCreateCharge}
                    className="grid grid-cols-12 gap-2 pt-3 border-t border-slate-200 dark:border-slate-800"
                  >
                    <input
                      type="text"
                      required
                      placeholder="Concepto de nuevo cargo *"
                      value={chargeConcept}
                      onChange={(e) => setChargeConcept(e.target.value)}
                      className="col-span-6 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                    />
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      required
                      placeholder="Bs *"
                      value={chargeAmount}
                      onChange={(e) => setChargeAmount(e.target.value)}
                      className="col-span-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono-tabular"
                    />
                    <button
                      type="submit"
                      className="col-span-3 rounded-lg bg-slate-900 dark:bg-slate-100 px-3 py-2 text-xs font-medium text-white dark:text-slate-900"
                    >
                      + Cargo
                    </button>
                  </form>

                  {/* Request Discount */}
                  {finance.charges.length > 0 && (
                    <form
                      onSubmit={handleRequestDiscount}
                      className="space-y-2 pt-3 border-t border-slate-200 dark:border-slate-800"
                    >
                      <p className="text-xs font-medium text-slate-600 dark:text-slate-400">
                        Solicitar descuento (requiere autorización de Administrador General)
                      </p>
                      <div className="grid grid-cols-12 gap-2">
                        <select
                          value={discountChargeId}
                          onChange={(e) => setDiscountChargeId(e.target.value)}
                          className="col-span-5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 text-xs"
                        >
                          {finance.charges.map((ch: any) => (
                            <option key={ch.id} value={ch.id}>
                              {ch.chargeCode}
                            </option>
                          ))}
                        </select>
                        <select
                          value={discountType}
                          onChange={(e) =>
                            setDiscountType(e.target.value as 'AMOUNT' | 'PERCENT')
                          }
                          className="col-span-4 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 text-xs"
                        >
                          <option value="AMOUNT">Monto (Bs)</option>
                          <option value="PERCENT">Porcentaje (%)</option>
                        </select>
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          required
                          placeholder="Valor"
                          value={discountValue}
                          onChange={(e) => setDiscountValue(e.target.value)}
                          className="col-span-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 text-xs font-mono-tabular"
                        />
                      </div>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          required
                          placeholder="Motivo del descuento *"
                          value={discountReason}
                          onChange={(e) => setDiscountReason(e.target.value)}
                          className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
                        />
                        <button
                          type="submit"
                          className="rounded-lg border border-teal-600 px-3 py-1.5 text-xs font-medium text-teal-700 dark:text-teal-300"
                        >
                          Solicitar
                        </button>
                      </div>
                    </form>
                  )}
                </div>

                {/* Payments & Receipts */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
                  <h3 className="text-base font-semibold">
                    Registro de Pagos y Abonos (Bs)
                  </h3>

                  <form
                    onSubmit={handleRecordPayment}
                    className="space-y-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <select
                        value={paymentChargeId}
                        onChange={(e) => setPaymentChargeId(e.target.value)}
                        className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs"
                      >
                        <option value="">Abono automático</option>
                        {finance.charges
                          .filter((c: any) => Number(c.pendingBalanceBs) > 0)
                          .map((ch: any) => (
                            <option key={ch.id} value={ch.id}>
                              {ch.chargeCode} (Bs {ch.pendingBalanceBs})
                            </option>
                          ))}
                      </select>
                      <input
                        type="number"
                        step="0.01"
                        min="0.01"
                        required
                        placeholder="Importe Bs *"
                        value={paymentAmount}
                        onChange={(e) => setPaymentAmount(e.target.value)}
                        className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono-tabular"
                      />
                      <select
                        value={paymentMethod}
                        onChange={(e) => setPaymentMethod(e.target.value as any)}
                        className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs"
                      >
                        {Object.entries(PAYMENT_METHOD_LABELS).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ))}
                      </select>
                    </div>
                    <input
                      type="text"
                      placeholder="Observaciones del pago"
                      value={paymentObs}
                      onChange={(e) => setPaymentObs(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
                    />
                    <button
                      type="submit"
                      disabled={Number(finance.summary.pendingBalanceBs) <= 0}
                      className="rounded-lg bg-teal-600 px-4 py-2 text-xs font-medium text-white hover:bg-teal-700 disabled:opacity-50"
                    >
                      Registrar Pago y Emitir Comprobante
                    </button>
                  </form>

                  <div className="space-y-2.5">
                    {finance.payments.map((pay: any) => (
                      <div
                        key={pay.id}
                        className={`rounded-lg border p-3 text-xs space-y-1.5 ${
                          pay.status === 'REVERSED'
                            ? 'border-red-200 dark:border-red-900 bg-red-50/50 dark:bg-red-950/20'
                            : 'border-slate-200 dark:border-slate-800'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <span className="font-mono-tabular font-bold">
                              {pay.transactionCode}
                            </span>{' '}
                            · {PAYMENT_METHOD_LABELS[pay.method] || pay.method} ·{' '}
                            <span className="font-mono-tabular font-bold">
                              Bs {Number(pay.amountBs).toFixed(2)}
                            </span>
                            {pay.status === 'REVERSED' && (
                              <span className="ml-2 font-semibold text-red-600">
                                ANULADO ({pay.reversalReason})
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                generatePaymentReceiptPdf({
                                  meta: pdfMeta,
                                  payment: pay,
                                  receipt: pay.receipt,
                                })
                              }
                              className="rounded border border-slate-300 dark:border-slate-700 px-2 py-1 text-[11px]"
                            >
                              PDF Comprobante
                            </button>
                            {pay.status === 'CONFIRMED' &&
                              currentUser.roleCode === 'ADMIN_GENERAL' && (
                                <button
                                  type="button"
                                  onClick={() => setReversingPaymentId(pay.id)}
                                  className="rounded border border-red-300 dark:border-red-800 px-2 py-1 text-[11px] text-red-700 dark:text-red-300"
                                >
                                  Anular
                                </button>
                              )}
                          </div>
                        </div>
                        <div className="text-slate-500">
                          {pay.paymentDate} {pay.paymentTime} · {pay.branchName} ·{' '}
                          {pay.recordedByName}
                        </div>
                      </div>
                    ))}
                  </div>

                  {reversingPaymentId && (
                    <form
                      onSubmit={handleReversePayment}
                      className="rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 p-3.5 space-y-2"
                    >
                      <p className="text-xs font-semibold text-red-800 dark:text-red-200">
                        Confirmar anulación auditada (el movimiento no se elimina)
                      </p>
                      <input
                        type="text"
                        required
                        minLength={5}
                        placeholder="Motivo obligatorio de anulación *"
                        value={reversalReason}
                        onChange={(e) => setReversalReason(e.target.value)}
                        className="w-full rounded border border-red-300 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs"
                      />
                      <div className="flex gap-2">
                        <button
                          type="submit"
                          className="rounded bg-red-600 px-3 py-1.5 text-xs font-medium text-white"
                        >
                          Confirmar Reverso
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setReversingPaymentId(null);
                            setReversalReason('');
                          }}
                          className="rounded border border-slate-300 px-3 py-1.5 text-xs"
                        >
                          Cancelar
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              </div>
            </>
          ) : null}
        </div>
      )}

      {/* TAB 6: CENTRO DE DOCUMENTOS PDF (Los 10 documentos) */}
      {tab === 'documentos' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
          <h3 className="text-base font-semibold">
            Centro de Emisión de Documentos Clínicos y Administrativos (PDF)
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <button
              type="button"
              onClick={async () => {
                const od = await apiFetch(`/api/patients/${patientId}/odontogram`);
                generateCompleteClinicalHistoryPdf({
                  meta: pdfMeta,
                  patient: p,
                  alerts,
                  conditions: medConditionsForm,
                  findings: od.findings || [],
                  plans,
                  sessions,
                });
              }}
              className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 text-left hover:border-teal-600 transition"
            >
              <div className="text-sm font-semibold">1. Historia Clínica Completa</div>
              <div className="mt-1 text-xs text-slate-500">
                Expediente integral consolidado del paciente
              </div>
            </button>

            <button
              type="button"
              onClick={() =>
                generateMedicalHistoryPdf({
                  meta: pdfMeta,
                  history: medHistory?.history,
                  conditions: medConditionsForm,
                })
              }
              className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 text-left hover:border-teal-600 transition"
            >
              <div className="text-sm font-semibold">2. Ficha de Antecedentes Médicos</div>
              <div className="mt-1 text-xs text-slate-500">
                Cuestionario médico y alergias declaradas
              </div>
            </button>

            <button
              type="button"
              onClick={async () => {
                const od = await apiFetch(`/api/patients/${patientId}/odontogram`);
                generateCurrentOdontogramPdf({
                  meta: pdfMeta,
                  dentitionMode: od.odontogram.dentitionMode,
                  findings: od.findings || [],
                });
              }}
              className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 text-left hover:border-teal-600 transition"
            >
              <div className="text-sm font-semibold">3. Odontograma Actual</div>
              <div className="mt-1 text-xs text-slate-500">
                Estado FDI vigente por pieza y superficie
              </div>
            </button>

            <button
              type="button"
              onClick={async () => {
                const od = await apiFetch(`/api/patients/${patientId}/odontogram`);
                generateHistoricalOdontogramPdf({
                  meta: pdfMeta,
                  history: od.history || [],
                });
              }}
              className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 text-left hover:border-teal-600 transition"
            >
              <div className="text-sm font-semibold">4. Odontograma Histórico</div>
              <div className="mt-1 text-xs text-slate-500">
                Trazabilidad cronológica de cambios dentales
              </div>
            </button>

            <button
              type="button"
              disabled={plans.length === 0}
              onClick={() => generateTreatmentPlanPdf({ meta: pdfMeta, plan: plans[0] })}
              className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 text-left hover:border-teal-600 disabled:opacity-50 transition"
            >
              <div className="text-sm font-semibold">5. Plan de Tratamiento</div>
              <div className="mt-1 text-xs text-slate-500">
                {plans[0] ? `Último plan: ${plans[0].planCode}` : 'Sin planes creados'}
              </div>
            </button>

            <button
              type="button"
              disabled={sessions.length === 0}
              onClick={() =>
                generateSessionRecordPdf({ meta: pdfMeta, session: sessions[0] })
              }
              className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 text-left hover:border-teal-600 disabled:opacity-50 transition"
            >
              <div className="text-sm font-semibold">6. Registro de Atención</div>
              <div className="mt-1 text-xs text-slate-500">
                {sessions[0]
                  ? `Última sesión: ${sessions[0].sessionCode}`
                  : 'Sin atenciones registradas'}
              </div>
            </button>

            <button
              type="button"
              onClick={() => generateTreatmentEvolutionPdf({ meta: pdfMeta, sessions })}
              className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 text-left hover:border-teal-600 transition"
            >
              <div className="text-sm font-semibold">7. Evolución de Tratamiento</div>
              <div className="mt-1 text-xs text-slate-500">
                Seguimiento clínico longitudinal por pieza
              </div>
            </button>

            <button
              type="button"
              disabled={(detail.consents || []).length === 0}
              onClick={() =>
                generateInformedConsentPdf({
                  meta: pdfMeta,
                  consent: detail.consents[0],
                })
              }
              className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 text-left hover:border-teal-600 disabled:opacity-50 transition"
            >
              <div className="text-sm font-semibold">8. Consentimiento Informado</div>
              <div className="mt-1 text-xs text-slate-500">
                {(detail.consents || []).length > 0
                  ? `Último: ${detail.consents[0].consentType}`
                  : 'Sin consentimientos registrados'}
              </div>
            </button>

            <button
              type="button"
              disabled={(finance?.payments || []).length === 0}
              onClick={() =>
                generatePaymentReceiptPdf({
                  meta: pdfMeta,
                  payment: finance.payments[0],
                  receipt: finance.payments[0].receipt,
                })
              }
              className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 text-left hover:border-teal-600 disabled:opacity-50 transition"
            >
              <div className="text-sm font-semibold">9. Comprobante de Pago</div>
              <div className="mt-1 text-xs text-slate-500">
                Comprobante interno no fiscal (Bs)
              </div>
            </button>

            <button
              type="button"
              disabled={!finance}
              onClick={() => generateAccountStatementPdf({ meta: pdfMeta, finance })}
              className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 text-left hover:border-teal-600 disabled:opacity-50 transition"
            >
              <div className="text-sm font-semibold">10. Estado de Cuenta del Paciente</div>
              <div className="mt-1 text-xs text-slate-500">
                Cargos, descuentos, pagos y saldo pendiente
              </div>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
