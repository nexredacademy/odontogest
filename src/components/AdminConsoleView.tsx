import {
  Building2,
  Check,
  DatabaseBackup,
  Lock,
  Plus,
  Shield,
  Users,
  X,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { apiFetch } from '../lib/api.ts';
import type { Branch, ClinicSettings, ManagedUser } from '../types/odontogest.ts';

const BOLIVIA_DEPARTMENTS = [
  'La Paz',
  'Santa Cruz',
  'Cochabamba',
  'Chuquisaca',
  'Oruro',
  'Potosí',
  'Tarija',
  'Beni',
  'Pando',
];

interface AdminConsoleViewProps {
  clinic: ClinicSettings | null;
  branches: Branch[];
  onRefreshAll: () => Promise<void>;
}

export const AdminConsoleView: React.FC<AdminConsoleViewProps> = ({
  clinic,
  branches,
  onRefreshAll,
}) => {
  const [subtab, setSubtab] = useState<
    'branches' | 'users' | 'discounts' | 'audit' | 'settings'
  >('branches');
  const [usersList, setUsersList] = useState<ManagedUser[]>([]);
  const [pendingDiscounts, setPendingDiscounts] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Branch form
  const [branchForm, setBranchForm] = useState({
    internalCode: '',
    tradeName: '',
    address: '',
    city: 'Santa Cruz de la Sierra',
    department: 'Santa Cruz',
    phone: '',
    email: '',
    adminResponsible: '',
  });

  // User form (Admin or Dentist)
  const [userForm, setUserForm] = useState({
    email: '',
    displayName: '',
    roleCode: 'ODONTOLOGO' as 'ADMIN_GENERAL' | 'ODONTOLOGO',
    clinicalPin: '',
    ci: '',
    licenseNumber: '',
    specialty: 'Odontología General',
    phone: '',
    branchIds: branches.length > 0 ? [branches[0].id] : [],
    createProfessionalProfile: true,
  });

  // Clinic settings form
  const [clinicNameEdit, setClinicNameEdit] = useState(clinic?.clinicName || '');
  const [clinicPhoneEdit, setClinicPhoneEdit] = useState(clinic?.phone || '');
  const [clinicPolicyEdit, setClinicPolicyEdit] = useState(
    clinic?.dataRetentionPolicy || ''
  );

  // Condition catalog form
  const [condCode, setCondCode] = useState('');
  const [condName, setCondName] = useState('');
  const [condColor, setCondColor] = useState('#0EA5E9');

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  };

  const loadAdminData = async () => {
    setError(null);
    try {
      const [uRes, dRes, aRes] = await Promise.all([
        apiFetch<ManagedUser[]>('/api/users'),
        apiFetch<any[]>('/api/discounts/pending'),
        apiFetch<any[]>('/api/audit-logs?limit=150'),
      ]);
      setUsersList(uRes);
      setPendingDiscounts(dRes);
      setAuditLogs(aRes);
    } catch (err: any) {
      setError(err.message);
    }
  };

  useEffect(() => {
    loadAdminData();
  }, []);

  const handleCreateBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch('/api/branches', {
        method: 'POST',
        body: JSON.stringify(branchForm),
      });
      setBranchForm({
        internalCode: '',
        tradeName: '',
        address: '',
        city: 'Santa Cruz de la Sierra',
        department: 'Santa Cruz',
        phone: '',
        email: '',
        adminResponsible: '',
      });
      notify('Sucursal creada correctamente.');
      await onRefreshAll();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleToggleBranch = async (b: Branch) => {
    setError(null);
    try {
      await apiFetch(`/api/branches/${b.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          isActive: !b.isActive,
          reason: b.isActive ? 'Desactivación administrativa' : 'Reactivación',
        }),
      });
      notify(
        b.isActive
          ? 'Sucursal desactivada (su historial permanece intacto).'
          : 'Sucursal reactivada.'
      );
      await onRefreshAll();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch('/api/users', {
        method: 'POST',
        body: JSON.stringify(userForm),
      });
      setUserForm({
        email: '',
        displayName: '',
        roleCode: 'ODONTOLOGO',
        clinicalPin: '',
        ci: '',
        licenseNumber: '',
        specialty: 'Odontología General',
        phone: '',
        branchIds: branches.length > 0 ? [branches[0].id] : [],
        createProfessionalProfile: true,
      });
      notify('Usuario creado. Podrá ingresar con su cuenta de Google.');
      await loadAdminData();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleToggleAdminRole = async (u: ManagedUser) => {
    setError(null);
    const nextRole = u.roleCode === 'ADMIN_GENERAL' ? 'ODONTOLOGO' : 'ADMIN_GENERAL';
    try {
      await apiFetch(`/api/users/${u.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          roleCode: nextRole,
          reason:
            nextRole === 'ADMIN_GENERAL'
              ? 'Designación como Administrador General'
              : 'Revocación de rol Administrador General',
        }),
      });
      notify(
        nextRole === 'ADMIN_GENERAL'
          ? `${u.displayName} designado como Administrador General.`
          : `Rol de Administrador revocado a ${u.displayName}.`
      );
      await loadAdminData();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleToggleUserActive = async (u: ManagedUser) => {
    setError(null);
    try {
      await apiFetch(`/api/users/${u.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          isActive: !u.isActive,
          reason: u.isActive ? 'Desactivación de cuenta' : 'Reactivación de cuenta',
        }),
      });
      await loadAdminData();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleToggleUserBranch = async (u: ManagedUser, branchId: number) => {
    setError(null);
    const has = u.branchIds.includes(branchId);
    const next = has
      ? u.branchIds.filter((id) => id !== branchId)
      : [...u.branchIds, branchId];
    try {
      await apiFetch(`/api/users/${u.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ branchIds: next }),
      });
      await loadAdminData();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleResolveDiscount = async (
    discountId: number,
    decision: 'APPROVED' | 'REJECTED'
  ) => {
    setError(null);
    try {
      await apiFetch(`/api/discounts/${discountId}/authorize`, {
        method: 'PATCH',
        body: JSON.stringify({ decision }),
      });
      notify(decision === 'APPROVED' ? 'Descuento autorizado.' : 'Descuento rechazado.');
      await loadAdminData();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleDownloadBackup = async () => {
    try {
      const data = await apiFetch('/api/backup/export');
      const blob = new Blob([JSON.stringify(data, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ODONTOGEST_Respaldo_${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      notify('Respaldo descargado y registrado en auditoría.');
      await loadAdminData();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleUpdateClinicSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch('/api/clinic-settings', {
        method: 'PATCH',
        body: JSON.stringify({
          clinicName: clinicNameEdit,
          phone: clinicPhoneEdit,
          dataRetentionPolicy: clinicPolicyEdit,
        }),
      });
      notify('Configuración institucional actualizada.');
      await onRefreshAll();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleAddCondition = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch('/api/catalog/conditions', {
        method: 'POST',
        body: JSON.stringify({
          code: condCode,
          name: condName,
          colorHex: condColor,
          category: 'OTHER',
        }),
      });
      setCondCode('');
      setCondName('');
      notify('Condición agregada al catálogo del odontograma.');
      await onRefreshAll();
    } catch (err: any) {
      setError(err.message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap gap-1 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-1.5">
          {[
            { id: 'branches', label: 'Sucursales', icon: Building2 },
            { id: 'users', label: 'Usuarios y Administradores', icon: Users },
            {
              id: 'discounts',
              label: `Descuentos (${pendingDiscounts.length})`,
              icon: Shield,
            },
            { id: 'audit', label: 'Auditoría y Respaldos', icon: DatabaseBackup },
            { id: 'settings', label: 'Configuración', icon: Shield },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubtab(t.id as any)}
                className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-medium transition whitespace-nowrap ${
                  subtab === t.id
                    ? 'bg-teal-600 text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>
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

      {/* BRANCHES */}
      {subtab === 'branches' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
            <h3 className="text-base font-semibold">Sucursales Registradas</h3>
            <div className="space-y-3">
              {branches.map((b) => (
                <div
                  key={b.id}
                  className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 dark:border-slate-800 p-4 text-sm"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono-tabular text-xs font-bold text-teal-700 dark:text-teal-400">
                        {b.internalCode}
                      </span>
                      <span className="font-semibold">{b.tradeName}</span>
                      <span
                        className={`text-xs ${
                          b.isActive ? 'text-emerald-600' : 'text-slate-500'
                        }`}
                      >
                        · {b.isActive ? 'Activa' : 'Inactiva'}
                      </span>
                    </div>
                    <div className="mt-1 text-xs text-slate-500">
                      {b.address} · {b.city}, {b.department} · Tel: {b.phone}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleToggleBranch(b)}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    {b.isActive ? 'Desactivar' : 'Reactivar'}
                  </button>
                </div>
              ))}
            </div>
          </div>

          <form
            onSubmit={handleCreateBranch}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-3"
          >
            <h3 className="text-base font-semibold">Nueva Sucursal</h3>
            <input
              type="text"
              required
              placeholder="Código interno (ej. SUC-SCZ-01) *"
              value={branchForm.internalCode}
              onChange={(e) =>
                setBranchForm({ ...branchForm, internalCode: e.target.value })
              }
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono-tabular"
            />
            <input
              type="text"
              required
              placeholder="Nombre comercial *"
              value={branchForm.tradeName}
              onChange={(e) =>
                setBranchForm({ ...branchForm, tradeName: e.target.value })
              }
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
            />
            <input
              type="text"
              required
              placeholder="Dirección *"
              value={branchForm.address}
              onChange={(e) =>
                setBranchForm({ ...branchForm, address: e.target.value })
              }
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
            />
            <div className="grid grid-cols-2 gap-2">
              <select
                value={branchForm.department}
                onChange={(e) =>
                  setBranchForm({ ...branchForm, department: e.target.value })
                }
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs"
              >
                {BOLIVIA_DEPARTMENTS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
              <input
                type="text"
                required
                placeholder="Ciudad *"
                value={branchForm.city}
                onChange={(e) =>
                  setBranchForm({ ...branchForm, city: e.target.value })
                }
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
              />
            </div>
            <input
              type="text"
              required
              placeholder="Teléfono *"
              value={branchForm.phone}
              onChange={(e) =>
                setBranchForm({ ...branchForm, phone: e.target.value })
              }
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
            />
            <input
              type="text"
              placeholder="Responsable administrativo"
              value={branchForm.adminResponsible}
              onChange={(e) =>
                setBranchForm({ ...branchForm, adminResponsible: e.target.value })
              }
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
            />
            <button
              type="submit"
              className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 text-xs font-medium text-white hover:bg-teal-700"
            >
              <Plus className="h-3.5 w-3.5" />
              Registrar Sucursal
            </button>
          </form>
        </div>
      )}

      {/* USERS & MULTI-ADMIN */}
      {subtab === 'users' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
            <div>
              <h3 className="text-base font-semibold">
                Equipo de Usuarios y Administradores
              </h3>
              <p className="text-xs text-slate-500">
                Un administrador puede designar nuevos administradores o revocar ese rol a administradores secundarios. El Administrador Principal es inmutable y protegido contra cualquier eliminación o cambio.
              </p>
            </div>

            <div className="space-y-3">
              {usersList.map((u) => (
                <div
                  key={u.id}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 text-sm font-semibold">
                        <span>{u.displayName}</span>
                        <span className="text-xs font-normal text-slate-500">
                          · {u.roleName}
                        </span>
                        {u.isPrimaryAdmin && (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 dark:text-teal-400">
                            <Lock className="h-3 w-3" />
                            Administrador Principal (Inmutable)
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500">
                        {u.email} · {u.isActive ? 'Activo' : 'Desactivado'}
                        {u.professional?.licenseNumber
                          ? ` · Matrícula: ${u.professional.licenseNumber}`
                          : ''}
                      </div>
                    </div>

                    {!u.isPrimaryAdmin && (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleToggleAdminRole(u)}
                          className="rounded-lg border border-teal-600/40 px-3 py-1 text-xs font-medium text-teal-700 dark:text-teal-300 hover:bg-teal-600/10"
                        >
                          {u.roleCode === 'ADMIN_GENERAL'
                            ? 'Revocar rol Admin'
                            : 'Designar Administrador'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleUserActive(u)}
                          className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1 text-xs hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          {u.isActive ? 'Desactivar' : 'Reactivar'}
                        </button>
                      </div>
                    )}
                  </div>

                  {!u.isPrimaryAdmin && u.professional && (
                    <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 dark:border-slate-800 pt-2 text-xs">
                      <span className="text-slate-500">Sucursales asignadas:</span>
                      {branches.map((b) => {
                        const assigned = u.branchIds.includes(b.id);
                        return (
                          <button
                            key={b.id}
                            type="button"
                            onClick={() => handleToggleUserBranch(u, b.id)}
                            className={`rounded border px-2.5 py-0.5 text-xs transition ${
                              assigned
                                ? 'border-teal-600 bg-teal-600/10 text-teal-700 dark:text-teal-300'
                                : 'border-slate-300 dark:border-slate-700 text-slate-500'
                            }`}
                          >
                            {b.tradeName}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          <form
            onSubmit={handleCreateUser}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-3"
          >
            <h3 className="text-base font-semibold">Crear Cuenta de Usuario</h3>
            <input
              type="email"
              required
              placeholder="Correo Google del usuario *"
              value={userForm.email}
              onChange={(e) => setUserForm({ ...userForm, email: e.target.value })}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
            />
            <input
              type="text"
              required
              placeholder="Nombre completo *"
              value={userForm.displayName}
              onChange={(e) =>
                setUserForm({ ...userForm, displayName: e.target.value })
              }
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
            />
            <select
              value={userForm.roleCode}
              onChange={(e) =>
                setUserForm({
                  ...userForm,
                  roleCode: e.target.value as 'ADMIN_GENERAL' | 'ODONTOLOGO',
                })
              }
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
            >
              <option value="ODONTOLOGO">Odontólogo</option>
              <option value="ADMIN_GENERAL">Administrador General (Secundario)</option>
            </select>
            <input
              type="password"
              placeholder="PIN clínico opcional (mín. 4 dígitos)"
              value={userForm.clinicalPin}
              onChange={(e) =>
                setUserForm({ ...userForm, clinicalPin: e.target.value })
              }
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                placeholder="CI"
                value={userForm.ci}
                onChange={(e) => setUserForm({ ...userForm, ci: e.target.value })}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
              />
              <input
                type="text"
                placeholder="Matrícula prof."
                value={userForm.licenseNumber}
                onChange={(e) =>
                  setUserForm({ ...userForm, licenseNumber: e.target.value })
                }
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <p className="text-xs text-slate-500">Asignar a sucursales:</p>
              <div className="flex flex-wrap gap-1.5">
                {branches.map((b) => {
                  const selected = userForm.branchIds.includes(b.id);
                  return (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() =>
                        setUserForm({
                          ...userForm,
                          branchIds: selected
                            ? userForm.branchIds.filter((id) => id !== b.id)
                            : [...userForm.branchIds, b.id],
                        })
                      }
                      className={`rounded border px-2.5 py-1 text-xs ${
                        selected
                          ? 'border-teal-600 bg-teal-600/10 text-teal-700 dark:text-teal-300'
                          : 'border-slate-300 dark:border-slate-700 text-slate-500'
                      }`}
                    >
                      {b.tradeName}
                    </button>
                  );
                })}
              </div>
            </div>
            <button
              type="submit"
              className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 text-xs font-medium text-white hover:bg-teal-700"
            >
              <Plus className="h-3.5 w-3.5" />
              Registrar Usuario
            </button>
          </form>
        </div>
      )}

      {/* PENDING DISCOUNTS */}
      {subtab === 'discounts' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
          <h3 className="text-base font-semibold">
            Autorización Administrativa de Descuentos
          </h3>
          {pendingDiscounts.length === 0 ? (
            <p className="text-sm text-slate-500">
              No hay solicitudes de descuento pendientes de autorización.
            </p>
          ) : (
            <div className="space-y-3">
              {pendingDiscounts.map((row) => (
                <div
                  key={row.discount.id}
                  className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 dark:border-slate-800 p-4 text-xs"
                >
                  <div>
                    <div className="font-semibold text-sm">
                      {row.patientName} ({row.patientCode}) · Cargo {row.chargeCode}
                    </div>
                    <div className="mt-0.5 text-slate-500">
                      Concepto: {row.chargeConcept} · Monto original: Bs{' '}
                      {Number(row.initialAmountBs).toFixed(2)} · Sucursal: {row.branchName}
                    </div>
                    <div className="mt-1 text-amber-700 dark:text-amber-300 font-medium">
                      Solicitado por {row.requestedByName}:{' '}
                      {row.discount.discountType === 'PERCENT'
                        ? `${row.discount.requestedValue}%`
                        : `Bs ${row.discount.requestedValue}`}{' '}
                      · Motivo: {row.discount.reason}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        handleResolveDiscount(row.discount.id, 'APPROVED')
                      }
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
                    >
                      <Check className="h-3.5 w-3.5" />
                      Autorizar
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        handleResolveDiscount(row.discount.id, 'REJECTED')
                      }
                      className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700"
                    >
                      <X className="h-3.5 w-3.5" />
                      Rechazar
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* AUDIT & BACKUPS */}
      {subtab === 'audit' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="text-base font-semibold">
                Historial de Auditoría y Respaldos
              </h3>
              <p className="text-xs text-slate-500">
                Registro inmutable de acciones clínicas, financieras y administrativas con usuario, origen y motivo.
              </p>
            </div>
            <button
              type="button"
              onClick={handleDownloadBackup}
              className="inline-flex items-center gap-2 rounded-lg bg-teal-600 px-4 py-2 text-xs font-medium text-white hover:bg-teal-700"
            >
              <DatabaseBackup className="h-4 w-4" />
              Exportar Respaldo Completo (.json)
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <tr>
                  <th className="py-2 pr-3 font-medium">Fecha / Hora</th>
                  <th className="py-2 pr-3 font-medium">Usuario</th>
                  <th className="py-2 pr-3 font-medium">Acción</th>
                  <th className="py-2 pr-3 font-medium">Entidad</th>
                  <th className="py-2 pr-3 font-medium">Origen IP</th>
                  <th className="py-2 font-medium">Motivo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {auditLogs.map((l) => (
                  <tr key={l.id}>
                    <td className="py-2 pr-3 font-mono-tabular whitespace-nowrap">
                      {new Date(l.createdAt).toLocaleString('es-BO')}
                    </td>
                    <td className="py-2 pr-3">{l.userEmail || 'Sistema'}</td>
                    <td className="py-2 pr-3 font-mono-tabular font-medium">
                      {l.action}
                    </td>
                    <td className="py-2 pr-3 font-mono-tabular">
                      {l.entityTable} #{l.entityId}
                    </td>
                    <td className="py-2 pr-3 font-mono-tabular text-slate-500">
                      {l.sourceIp || '—'}
                    </td>
                    <td className="py-2 text-slate-600 dark:text-slate-400">
                      {l.reason || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SETTINGS & CATALOG */}
      {subtab === 'settings' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form
            onSubmit={handleUpdateClinicSettings}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4"
          >
            <h3 className="text-base font-semibold">Datos Institucionales</h3>
            <div>
              <label className="block text-xs text-slate-500">Nombre de la clínica</label>
              <input
                type="text"
                required
                value={clinicNameEdit}
                onChange={(e) => setClinicNameEdit(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-500">Teléfono central</label>
              <input
                type="text"
                value={clinicPhoneEdit}
                onChange={(e) => setClinicPhoneEdit(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-500">
                Política de conservación y tratamiento de datos (Bolivia)
              </label>
              <textarea
                rows={3}
                value={clinicPolicyEdit}
                onChange={(e) => setClinicPolicyEdit(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
              />
            </div>
            <button
              type="submit"
              className="rounded-lg bg-teal-600 px-4 py-2 text-xs font-medium text-white hover:bg-teal-700"
            >
              Guardar configuración
            </button>
          </form>

          <form
            onSubmit={handleAddCondition}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4"
          >
            <h3 className="text-base font-semibold">
              Catálogo Configurable de Condiciones Dentales
            </h3>
            <p className="text-xs text-slate-500">
              Agrega condiciones clínicas adicionales al catálogo estándar de 14 estados del odontograma FDI.
            </p>
            <div className="grid grid-cols-3 gap-2">
              <input
                type="text"
                required
                placeholder="Código (ej. BRUXISMO)"
                value={condCode}
                onChange={(e) => setCondCode(e.target.value.toUpperCase())}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono-tabular"
              />
              <input
                type="text"
                required
                placeholder="Nombre visible"
                value={condName}
                onChange={(e) => setCondName(e.target.value)}
                className="col-span-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
              />
            </div>
            <div className="flex items-center gap-3">
              <label className="text-xs text-slate-500">Color indicador:</label>
              <input
                type="color"
                value={condColor}
                onChange={(e) => setCondColor(e.target.value)}
                className="h-8 w-12 rounded border border-slate-300"
              />
            </div>
            <button
              type="submit"
              className="rounded-lg border border-teal-600 px-4 py-2 text-xs font-medium text-teal-700 dark:text-teal-300 hover:bg-teal-600/10"
            >
              Agregar al catálogo
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
