import { Download, FileSpreadsheet } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { apiFetch } from '../lib/api.ts';
import { exportReportToExcel } from '../lib/excelExport.ts';
import { generateAdminReportPdf } from '../lib/pdfGenerator.ts';
import type { AppUser, Branch } from '../types/odontogest.ts';

interface DashboardReportsViewProps {
  currentUser: AppUser;
  clinicName: string;
  branches: Branch[];
}

export const DashboardReportsView: React.FC<DashboardReportsViewProps> = ({
  currentUser,
  clinicName,
  branches,
}) => {
  const [data, setData] = useState<any>(null);
  const [professionals, setProfessionals] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [branchId, setBranchId] = useState('');
  const [professionalId, setProfessionalId] = useState('');
  const [treatmentStatus, setTreatmentStatus] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('');

  const loadDashboard = async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (startDate) qs.set('startDate', startDate);
      if (endDate) qs.set('endDate', endDate);
      if (branchId) qs.set('branchId', branchId);
      if (professionalId) qs.set('professionalId', professionalId);
      if (treatmentStatus) qs.set('treatmentStatus', treatmentStatus);
      if (paymentMethod) qs.set('paymentMethod', paymentMethod);

      const [rep, profs] = await Promise.all([
        apiFetch(`/api/reports/dashboard?${qs.toString()}`),
        apiFetch('/api/professionals'),
      ]);
      setData(rep);
      setProfessionals(profs || []);
    } catch (err: any) {
      setError(err.message || 'Error al cargar indicadores.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDashboard();
  }, [startDate, endDate, branchId, professionalId, treatmentStatus, paymentMethod]);

  if (loading && !data) {
    return (
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="h-24 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse"
          />
        ))}
      </div>
    );
  }

  const kpis = data?.kpis || {
    totalPatients: 0,
    newPatients: 0,
    totalSessions: 0,
    activePlans: 0,
    completedPlans: 0,
    totalIncomeBs: '0.00',
    totalDiscountsBs: '0.00',
    pendingAccountsCount: 0,
    totalReceivableBs: '0.00',
  };

  return (
    <div className="space-y-6">
      {/* 6 Filters */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div>
            <label className="block text-[11px] text-slate-500">Fecha inicial</label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono-tabular"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-500">Fecha final</label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono-tabular"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-500">Sucursal</label>
            <select
              value={branchId}
              onChange={(e) => setBranchId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
            >
              <option value="">Todas</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.tradeName}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-slate-500">Odontólogo</label>
            <select
              disabled={currentUser.roleCode !== 'ADMIN_GENERAL'}
              value={professionalId}
              onChange={(e) => setProfessionalId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs disabled:opacity-60"
            >
              <option value="">
                {currentUser.roleCode === 'ADMIN_GENERAL'
                  ? 'Todos'
                  : currentUser.displayName}
              </option>
              {professionals.map((pr) => (
                <option key={pr.id} value={pr.id}>
                  {pr.fullName}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-slate-500">Estado plan</label>
            <select
              value={treatmentStatus}
              onChange={(e) => setTreatmentStatus(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
            >
              <option value="">Todos</option>
              <option value="PROPOSED">Propuesto</option>
              <option value="PENDING_APPROVAL">Pendiente aprobación</option>
              <option value="APPROVED">Aprobado</option>
              <option value="IN_TREATMENT">En tratamiento</option>
              <option value="SUSPENDED">Suspendido</option>
              <option value="COMPLETED">Finalizado</option>
              <option value="CANCELLED">Cancelado</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-slate-500">Método pago</label>
            <select
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
            >
              <option value="">Todos</option>
              <option value="CASH">Efectivo</option>
              <option value="BANK_TRANSFER">Transferencia</option>
              <option value="QR">QR</option>
              <option value="OTHER">Otros</option>
            </select>
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
        {[
          { label: 'Total pacientes', value: kpis.totalPatients },
          { label: 'Pacientes nuevos', value: kpis.newPatients },
          { label: 'Total atenciones', value: kpis.totalSessions },
          { label: 'Planes activos', value: kpis.activePlans },
          { label: 'Tratamientos finalizados', value: kpis.completedPlans },
          { label: 'Ingresos registrados', value: `Bs ${kpis.totalIncomeBs}` },
          { label: 'Descuentos otorgados', value: `Bs ${kpis.totalDiscountsBs}` },
          { label: 'Cuentas pendientes', value: kpis.pendingAccountsCount },
          { label: 'Saldos por cobrar', value: `Bs ${kpis.totalReceivableBs}` },
        ].map((card) => (
          <div
            key={card.label}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4"
          >
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {card.label}
            </div>
            <div className="mt-1.5 font-mono-tabular text-xl font-bold text-slate-900 dark:text-slate-100">
              {card.value}
            </div>
          </div>
        ))}
      </div>

      {/* Comparative by Branch & Professional */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Estadísticas por Sucursal</h3>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() =>
                  generateAdminReportPdf({
                    clinicName,
                    title: 'Estadísticas Comparativas por Sucursal',
                    headers: ['Código', 'Sucursal', 'Ciudad', 'Pacientes', 'Atenciones', 'Ingresos (Bs)'],
                    rows: (data?.byBranch || []).map((b: any) => [
                      b.internalCode,
                      b.tradeName,
                      b.city,
                      b.patientsCount,
                      b.sessionsCount,
                      b.incomeBs,
                    ]),
                    filename: 'Comparativa_Sucursales.pdf',
                  })
                }
                className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-xs"
              >
                <Download className="h-3 w-3" /> PDF
              </button>
              <button
                type="button"
                onClick={() =>
                  exportReportToExcel({
                    sheetName: 'Sucursales',
                    filename: 'Comparativa_Sucursales.xlsx',
                    columns: [
                      { header: 'Código', key: 'internalCode' },
                      { header: 'Sucursal', key: 'tradeName' },
                      { header: 'Ciudad', key: 'city' },
                      { header: 'Pacientes', key: 'patientsCount' },
                      { header: 'Atenciones', key: 'sessionsCount' },
                      { header: 'Ingresos Bs', key: 'incomeBs' },
                    ],
                    rows: data?.byBranch || [],
                  })
                }
                className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-xs"
              >
                <FileSpreadsheet className="h-3 w-3" /> Excel
              </button>
            </div>
          </div>
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr>
                <th className="py-2">Sucursal</th>
                <th className="py-2 text-right">Pacientes</th>
                <th className="py-2 text-right">Atenciones</th>
                <th className="py-2 text-right">Ingresos (Bs)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {(data?.byBranch || []).map((b: any) => (
                <tr key={b.branchId}>
                  <td className="py-2 font-medium">{b.tradeName}</td>
                  <td className="py-2 text-right font-mono-tabular">{b.patientsCount}</td>
                  <td className="py-2 text-right font-mono-tabular">{b.sessionsCount}</td>
                  <td className="py-2 text-right font-mono-tabular">{b.incomeBs}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <h3 className="text-sm font-semibold">Atenciones por Odontólogo</h3>
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr>
                <th className="py-2">Profesional</th>
                <th className="py-2">Especialidad</th>
                <th className="py-2 text-right">Atenciones</th>
                <th className="py-2 text-right">Planes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {(data?.byProfessional || []).map((pr: any) => (
                <tr key={pr.professionalId}>
                  <td className="py-2 font-medium">{pr.fullName}</td>
                  <td className="py-2 text-slate-500">{pr.specialty}</td>
                  <td className="py-2 text-right font-mono-tabular">{pr.sessionsCount}</td>
                  <td className="py-2 text-right font-mono-tabular">{pr.plansCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Exportable Reports: Sessions, Payments, Debts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Sessions Export */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-semibold">Historial de Atenciones</h4>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() =>
                  generateAdminReportPdf({
                    clinicName,
                    title: 'Historial de Atenciones Clínicas',
                    headers: ['Código', 'Fecha', 'Paciente', 'Sucursal', 'Odontólogo'],
                    rows: (data?.sessions || []).map((s: any) => [
                      s.sessionCode,
                      s.sessionDate,
                      s.patientName,
                      s.branchName,
                      s.professionalName,
                    ]),
                    filename: 'Reporte_Atenciones.pdf',
                  })
                }
                className="rounded border border-slate-300 dark:border-slate-700 px-2 py-1 text-xs"
              >
                PDF
              </button>
              <button
                type="button"
                onClick={() =>
                  exportReportToExcel({
                    sheetName: 'Atenciones',
                    filename: 'Reporte_Atenciones.xlsx',
                    columns: [
                      { header: 'Código', key: 'sessionCode' },
                      { header: 'Fecha', key: 'sessionDate' },
                      { header: 'Paciente', key: 'patientName' },
                      { header: 'Sucursal', key: 'branchName' },
                      { header: 'Odontólogo', key: 'professionalName' },
                      { header: 'Descripción', key: 'clinicalDescription' },
                    ],
                    rows: data?.sessions || [],
                  })
                }
                className="rounded border border-slate-300 dark:border-slate-700 px-2 py-1 text-xs"
              >
                Excel
              </button>
            </div>
          </div>
          <p className="text-xs text-slate-500">
            {(data?.sessions || []).length} atenciones bajo el filtro actual.
          </p>
        </div>

        {/* Payments Export */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-semibold">Reporte de Pagos (Bs)</h4>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() =>
                  generateAdminReportPdf({
                    clinicName,
                    title: 'Reporte de Pagos Registrados (Bs)',
                    headers: ['Código', 'Fecha', 'Paciente', 'Sucursal', 'Método', 'Importe Bs'],
                    rows: (data?.payments || []).map((p: any) => [
                      p.transactionCode,
                      p.paymentDate,
                      p.patientName,
                      p.branchName,
                      p.method,
                      p.amountBs,
                    ]),
                    filename: 'Reporte_Pagos.pdf',
                  })
                }
                className="rounded border border-slate-300 dark:border-slate-700 px-2 py-1 text-xs"
              >
                PDF
              </button>
              <button
                type="button"
                onClick={() =>
                  exportReportToExcel({
                    sheetName: 'Pagos',
                    filename: 'Reporte_Pagos.xlsx',
                    columns: [
                      { header: 'Código', key: 'transactionCode' },
                      { header: 'Fecha', key: 'paymentDate' },
                      { header: 'Paciente', key: 'patientName' },
                      { header: 'Sucursal', key: 'branchName' },
                      { header: 'Método', key: 'method' },
                      { header: 'Importe Bs', key: 'amountBs' },
                    ],
                    rows: data?.payments || [],
                  })
                }
                className="rounded border border-slate-300 dark:border-slate-700 px-2 py-1 text-xs"
              >
                Excel
              </button>
            </div>
          </div>
          <p className="text-xs text-slate-500">
            {(data?.payments || []).length} movimientos confirmados.
          </p>
        </div>

        {/* Debts Export */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-semibold">Reporte de Deudas (Bs)</h4>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() =>
                  generateAdminReportPdf({
                    clinicName,
                    title: 'Reporte de Cuentas y Saldos Pendientes (Bs)',
                    headers: ['Código', 'Paciente', 'Sucursal', 'Cargo Final', 'Pagado', 'Saldo Bs'],
                    rows: (data?.debts || []).map((d: any) => [
                      d.patientCode,
                      d.patientName,
                      d.branchName,
                      d.finalChargesBs,
                      d.paidBs,
                      d.pendingBalanceBs,
                    ]),
                    filename: 'Reporte_Deudas.pdf',
                  })
                }
                className="rounded border border-slate-300 dark:border-slate-700 px-2 py-1 text-xs"
              >
                PDF
              </button>
              <button
                type="button"
                onClick={() =>
                  exportReportToExcel({
                    sheetName: 'Deudas',
                    filename: 'Reporte_Deudas.xlsx',
                    columns: [
                      { header: 'Código', key: 'patientCode' },
                      { header: 'Paciente', key: 'patientName' },
                      { header: 'Sucursal', key: 'branchName' },
                      { header: 'Final Bs', key: 'finalChargesBs' },
                      { header: 'Pagado Bs', key: 'paidBs' },
                      { header: 'Saldo Pendiente Bs', key: 'pendingBalanceBs' },
                    ],
                    rows: data?.debts || [],
                  })
                }
                className="rounded border border-slate-300 dark:border-slate-700 px-2 py-1 text-xs"
              >
                Excel
              </button>
            </div>
          </div>
          <p className="text-xs text-slate-500">
            {(data?.debts || []).length} pacientes con saldo pendiente.
          </p>
        </div>
      </div>
    </div>
  );
};
