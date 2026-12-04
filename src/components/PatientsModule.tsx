import { AlertTriangle, Plus, Search, UserCheck } from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { apiFetch } from '../lib/api.ts';
import type { AppUser, Branch, PatientSummary } from '../types/odontogest.ts';

interface PatientsModuleProps {
  patients: PatientSummary[];
  branches: Branch[];
  activeBranchId: number;
  currentUser: AppUser;
  isOffline: boolean;
  onSelectPatient: (id: number) => void;
  onPatientCreated: () => Promise<void>;
}

function calcAgeClient(birthDateStr: string): number {
  const parts = birthDateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return 18;
  const now = new Date();
  let age = now.getFullYear() - parts[0];
  if (
    now.getMonth() + 1 < parts[1] ||
    (now.getMonth() + 1 === parts[1] && now.getDate() < parts[2])
  ) {
    age--;
  }
  return Math.max(0, age);
}

export const PatientsModule: React.FC<PatientsModuleProps> = ({
  patients,
  branches,
  activeBranchId,
  currentUser,
  isOffline,
  onSelectPatient,
  onPatientCreated,
}) => {
  const [search, setSearch] = useState('');
  const [branchFilter, setBranchFilter] = useState<string>('');
  const [showCreate, setShowCreate] = useState(false);

  const [firstNames, setFirstNames] = useState('');
  const [lastNames, setLastNames] = useState('');
  const [ci, setCi] = useState('');
  const [birthDate, setBirthDate] = useState('1995-01-01');
  const [phone, setPhone] = useState('');
  const [profession, setProfession] = useState('');
  const [initialReason, setInitialReason] = useState('');
  const [generalNotes, setGeneralNotes] = useState('');
  const [primaryBranchId, setPrimaryBranchId] = useState<number>(activeBranchId);

  const [guardian, setGuardian] = useState({
    fullName: '',
    ci: '',
    phone: '',
    relationship: 'Madre / Padre',
    authorizationNotes: '',
  });

  const [duplicateMatches, setDuplicateMatches] = useState<any[] | null>(null);
  const [exactCiConflict, setExactCiConflict] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const age = useMemo(() => calcAgeClient(birthDate), [birthDate]);
  const isMinor = age < 18;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return patients.filter((p) => {
      if (branchFilter && p.primaryBranchId !== Number(branchFilter)) return false;
      if (!q) return true;
      return `${p.patientCode} ${p.firstNames} ${p.lastNames} ${p.ci || ''} ${p.phone}`
        .toLowerCase()
        .includes(q);
    });
  }, [patients, search, branchFilter]);

  const submitPatient = async (confirmNotDuplicate: boolean) => {
    setSubmitting(true);
    setError(null);
    try {
      const created = await apiFetch('/api/patients', {
        method: 'POST',
        body: JSON.stringify({
          firstNames,
          lastNames,
          ci: ci || null,
          birthDate,
          phone,
          profession,
          initialReason,
          generalNotes,
          primaryBranchId: primaryBranchId || activeBranchId,
          guardian: isMinor ? guardian : undefined,
          confirmNotDuplicate,
        }),
      });
      setShowCreate(false);
      setDuplicateMatches(null);
      setFirstNames('');
      setLastNames('');
      setCi('');
      setPhone('');
      setProfession('');
      setInitialReason('');
      setGeneralNotes('');
      await onPatientCreated();
      onSelectPatient(created.id);
    } catch (err: any) {
      if (err.status === 409 && err.payload?.matches) {
        setDuplicateMatches(err.payload.matches);
        setExactCiConflict(Boolean(err.payload.exactCiConflict));
      } else {
        setError(err.message || 'No se pudo registrar el paciente.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Search & Action Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
        <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[260px]">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por código, nombre, CI o teléfono..."
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
            />
          </div>
          <select
            value={branchFilter}
            onChange={(e) => setBranchFilter(e.target.value)}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
          >
            <option value="">Todas las sucursales</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.tradeName}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          disabled={isOffline}
          onClick={() => {
            setShowCreate(true);
            setDuplicateMatches(null);
            setError(null);
          }}
          className="inline-flex items-center gap-2 rounded-lg bg-teal-600 px-4 py-2 text-sm font-medium text-white hover:bg-teal-700 disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          <Plus className="h-4 w-4" />
          Registrar Paciente
        </button>
      </div>

      {/* Create Patient Form Drawer/Panel */}
      {showCreate && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
            <div>
              <h3 className="text-base font-semibold">
                Nuevo Expediente Digital Único
              </h3>
              <p className="text-xs text-slate-500">
                El sistema verifica coincidencias por CI, nombre completo y teléfono para evitar duplicidades entre sucursales.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
            >
              Cerrar
            </button>
          </div>

          {error && (
            <div className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {duplicateMatches && (
            <div className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-4 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-amber-800 dark:text-amber-200">
                <AlertTriangle className="h-4 w-4" />
                Posibles expedientes duplicados detectados
              </div>
              <div className="space-y-2">
                {duplicateMatches.map((m) => (
                  <div
                    key={m.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded border border-amber-200 dark:border-amber-800 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
                  >
                    <div>
                      <span className="font-mono-tabular font-bold">{m.patientCode}</span> ·{' '}
                      <strong>{m.fullName}</strong> · CI: {m.ci || '—'} · Tel: {m.phone} ·{' '}
                      {m.branchName}
                      <div className="text-amber-700 dark:text-amber-300">
                        Coincidencia: {m.matchReasons.join(', ')}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-3 pt-1">
                {!exactCiConflict && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => submitPatient(true)}
                    className="rounded-lg bg-amber-600 px-4 py-2 text-xs font-medium text-white hover:bg-amber-700"
                  >
                    Confirmar que es otra persona y crear expediente
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDuplicateMatches(null)}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs"
                >
                  Revisar datos ingresados
                </button>
              </div>
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              submitPatient(false);
            }}
            className="space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Nombres *
                </label>
                <input
                  type="text"
                  required
                  value={firstNames}
                  onChange={(e) => setFirstNames(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Apellidos *
                </label>
                <input
                  type="text"
                  required
                  value={lastNames}
                  onChange={(e) => setLastNames(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  CI (Opcional)
                </label>
                <input
                  type="text"
                  value={ci}
                  onChange={(e) => setCi(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono-tabular"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Fecha de nacimiento * (Edad calculada: {age} años)
                </label>
                <input
                  type="date"
                  required
                  value={birthDate}
                  onChange={(e) => setBirthDate(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Teléfono *
                </label>
                <input
                  type="text"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Profesión
                </label>
                <input
                  type="text"
                  value={profession}
                  onChange={(e) => setProfession(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Sucursal de apertura *
                </label>
                <select
                  value={primaryBranchId}
                  onChange={(e) => setPrimaryBranchId(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                >
                  {branches
                    .filter((b) => b.isActive)
                    .map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.tradeName}
                      </option>
                    ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Motivo de consulta inicial
                </label>
                <input
                  type="text"
                  value={initialReason}
                  onChange={(e) => setInitialReason(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Observaciones generales
                </label>
                <input
                  type="text"
                  value={generalNotes}
                  onChange={(e) => setGeneralNotes(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
            </div>

            {isMinor && (
              <div className="rounded-lg border border-teal-600/30 bg-teal-600/5 p-4 space-y-3">
                <p className="text-xs font-semibold text-teal-800 dark:text-teal-300">
                  Paciente menor de edad ({age} años) — Datos obligatorios del responsable legal
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <input
                    type="text"
                    required
                    placeholder="Nombre del padre/madre/tutor *"
                    value={guardian.fullName}
                    onChange={(e) =>
                      setGuardian({ ...guardian, fullName: e.target.value })
                    }
                    className="sm:col-span-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  />
                  <input
                    type="text"
                    required
                    placeholder="CI del responsable *"
                    value={guardian.ci}
                    onChange={(e) => setGuardian({ ...guardian, ci: e.target.value })}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  />
                  <input
                    type="text"
                    required
                    placeholder="Teléfono responsable *"
                    value={guardian.phone}
                    onChange={(e) =>
                      setGuardian({ ...guardian, phone: e.target.value })
                    }
                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <input
                    type="text"
                    required
                    placeholder="Relación con el paciente *"
                    value={guardian.relationship}
                    onChange={(e) =>
                      setGuardian({ ...guardian, relationship: e.target.value })
                    }
                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  />
                  <input
                    type="text"
                    required
                    placeholder="Datos de autorización del representante *"
                    value={guardian.authorizationNotes}
                    onChange={(e) =>
                      setGuardian({
                        ...guardian,
                        authorizationNotes: e.target.value,
                      })
                    }
                    className="sm:col-span-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  />
                </div>
              </div>
            )}

            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-sm"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-2 rounded-lg bg-teal-600 px-5 py-2 text-sm font-medium text-white hover:bg-teal-700 disabled:opacity-50"
              >
                <UserCheck className="h-4 w-4" />
                {submitting ? 'Verificando y guardando...' : 'Guardar Expediente'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Patients Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-12 text-center">
            <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
              {patients.length === 0
                ? 'Aún no hay pacientes registrados'
                : 'No se encontraron coincidencias para tu búsqueda'}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {currentUser.roleCode === 'ODONTOLOGO'
                ? 'Solo visualizas los pacientes asignados a tu cuenta profesional.'
                : 'Registra el primer expediente para comenzar a operar.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-medium">Código</th>
                  <th className="px-4 py-3 font-medium">Paciente</th>
                  <th className="px-4 py-3 font-medium">CI</th>
                  <th className="px-4 py-3 font-medium">Edad</th>
                  <th className="px-4 py-3 font-medium">Teléfono</th>
                  <th className="px-4 py-3 font-medium">Sucursal Origen</th>
                  <th className="px-4 py-3 font-medium text-right">Acción</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {filtered.map((pt) => (
                  <tr
                    key={pt.id}
                    onClick={() => onSelectPatient(pt.id)}
                    className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50 transition"
                  >
                    <td className="px-4 py-3 font-mono-tabular text-xs font-semibold text-teal-700 dark:text-teal-400">
                      {pt.patientCode}
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-900 dark:text-slate-100">
                      {pt.firstNames} {pt.lastNames}
                      {pt.isMinor && (
                        <span className="ml-2 text-xs text-amber-700 dark:text-amber-400">
                          · Menor
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono-tabular text-xs text-slate-600 dark:text-slate-400">
                      {pt.ci || '—'}
                    </td>
                    <td className="px-4 py-3 tabular-nums text-xs">
                      {pt.age} años
                    </td>
                    <td className="px-4 py-3 font-mono-tabular text-xs">
                      {pt.phone}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-400">
                      {pt.branchName}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectPatient(pt.id);
                        }}
                        className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1 text-xs font-medium hover:border-teal-600"
                      >
                        Abrir ficha
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
