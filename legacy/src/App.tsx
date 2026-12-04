/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { type User, onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import {
  BarChart3,
  Building2,
  LogOut,
  Menu,
  Moon,
  RefreshCw,
  Shield,
  ShieldAlert,
  Sun,
  Users,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AdminConsoleView } from './components/AdminConsoleView.tsx';
import { DashboardReportsView } from './components/DashboardReportsView.tsx';
import { LoginView } from './components/LoginView.tsx';
import { PatientWorkspace } from './components/PatientWorkspace.tsx';
import { PatientsModule } from './components/PatientsModule.tsx';
import { PdfPreviewModal } from './components/PdfPreviewModal.tsx';
import { SetupWizardView } from './components/SetupWizardView.tsx';
import { SyncConflictModal } from './components/SyncConflictModal.tsx';
import { apiFetch, setInMemoryToken, setTokenProvider } from './lib/api.ts';
import { auth, googleAuthProvider } from './lib/firebase.ts';
import {
  type PdfPreviewPayload,
  registerPdfPreviewHandler,
} from './lib/pdfGenerator.ts';
import {
  type OfflineSyncQueueItem,
  enqueueOfflineOperationEncrypted,
  listOfflineQueueEncrypted,
  loadAuthorizedBundleEncrypted,
  purgeOfflineVaultOnLogout,
  removeOfflineOperation,
  saveAuthorizedBundleEncrypted,
} from './lib/offlineVault.ts';
import { OfflineIndicator, PWAInstallButton, useOnlineStatus } from './lib/pwa.tsx';
import type {
  AppUser,
  Branch,
  ClinicSettings,
  DentalCondition,
  DentalPiece,
  DentalSurface,
  PatientSummary,
} from './types/odontogest.ts';

type NavSection = 'patients' | 'reports' | 'admin';

function calculateClientAge(birthDateStr: string): number {
  const parts = String(birthDateStr || '').split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return 0;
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

function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `op-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export default function App() {
  const isOnline = useOnlineStatus();

  const [darkMode, setDarkMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem('odontogest_theme') === 'dark';
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    localStorage.setItem('odontogest_theme', darkMode ? 'dark' : 'light');
  }, [darkMode]);

  const [bootLoading, setBootLoading] = useState(true);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [accessDeniedMsg, setAccessDeniedMsg] = useState<string | null>(null);

  const [setupStatus, setSetupStatus] = useState<{
    initialized: boolean;
    clinicName: string | null;
    currency: string;
  }>({ initialized: true, clinicName: null, currency: 'Bs' });

  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [currentUser, setCurrentUser] = useState<AppUser | null>(null);
  const [clinic, setClinic] = useState<ClinicSettings | null>(null);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [activeBranchId, setActiveBranchId] = useState<number>(0);

  const [catalog, setCatalog] = useState<{
    pieces: DentalPiece[];
    surfaces: DentalSurface[];
    conditions: DentalCondition[];
  }>({ pieces: [], surfaces: [], conditions: [] });

  const [patients, setPatients] = useState<PatientSummary[]>([]);
  const [selectedPatientId, setSelectedPatientId] = useState<number | null>(null);
  const [nav, setNav] = useState<NavSection>('patients');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Offline encrypted vault state
  const [offlineBundle, setOfflineBundle] = useState<any | null>(null);
  const [pendingQueue, setPendingQueue] = useState<OfflineSyncQueueItem[]>([]);
  const [serverConflicts, setServerConflicts] = useState<any[]>([]);
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [pdfPreview, setPdfPreview] = useState<PdfPreviewPayload | null>(null);

  useEffect(() => {
    registerPdfPreviewHandler((payload) => setPdfPreview(payload));
    return () => registerPdfPreviewHandler(null);
  }, []);

  const vaultSecretSeed = useMemo(() => {
    if (!firebaseUser) return '';
    return `${firebaseUser.uid}:${firebaseUser.email || ''}`;
  }, [firebaseUser]);

  const refreshSetupStatus = useCallback(async () => {
    try {
      const status = await apiFetch<{
        initialized: boolean;
        clinicName: string | null;
        currency: string;
      }>('/api/setup/status');
      setSetupStatus(status);
      return status;
    } catch {
      return setupStatus;
    }
  }, []);

  const refreshOfflineVaultState = useCallback(
    async (email: string, seed: string) => {
      try {
        const [bundle, queue] = await Promise.all([
          loadAuthorizedBundleEncrypted<any>(email, seed),
          listOfflineQueueEncrypted(email, seed),
        ]);
        setOfflineBundle(bundle);
        setPendingQueue(queue);
        return { bundle, queue };
      } catch {
        return { bundle: null, queue: [] };
      }
    },
    []
  );

  const refreshAuthorizedBundleFromServer = useCallback(
    async (email: string, seed: string, branchId?: number) => {
      if (!navigator.onLine) return;
      try {
        const qs = branchId ? `?branchId=${branchId}` : '';
        const bundle = await apiFetch(`/api/sync/bundle${qs}`);
        await saveAuthorizedBundleEncrypted(email, seed, bundle);
        setOfflineBundle(bundle);
      } catch {
        // Non-blocking background sync cache update
      }
    },
    []
  );

  const loadAppSession = useCallback(
    async (fbUser: User) => {
      setAccessDeniedMsg(null);
      setAuthError(null);
      const email = fbUser.email || '';
      const seed = `${fbUser.uid}:${email}`;

      const status = await refreshSetupStatus();
      if (!status.initialized) {
        setCurrentUser(null);
        setBootLoading(false);
        return;
      }

      // Always restore encrypted offline vault first for instant offline resilience
      const cached = await refreshOfflineVaultState(email, seed);

      if (!navigator.onLine) {
        if (cached.bundle?.patients) {
          const branchMap = new Map(branches.map((b) => [b.id, b.tradeName]));
          setPatients(
            cached.bundle.patients.map((entry: any) => {
              const p = entry.patient;
              const age = calculateClientAge(p.birthDate);
              return {
                ...p,
                age,
                isMinor: age < 18,
                branchName: branchMap.get(p.primaryBranchId) || 'Sucursal',
              };
            })
          );
        }
        setBootLoading(false);
        return;
      }

      try {
        const me = await apiFetch<{
          user: AppUser;
          clinic: ClinicSettings | null;
          branches: Branch[];
        }>('/api/me');

        setCurrentUser(me.user);
        setClinic(me.clinic);
        setBranches(me.branches || []);

        const firstActiveBranch =
          me.branches.find((b) => b.isActive)?.id || me.branches[0]?.id || 0;
        setActiveBranchId((prev) =>
          prev && me.branches.some((b) => b.id === prev) ? prev : firstActiveBranch
        );

        const [catRes, ptsRes, conflictsRes] = await Promise.all([
          apiFetch('/api/catalog'),
          apiFetch<PatientSummary[]>('/api/patients'),
          apiFetch<any[]>('/api/sync/conflicts'),
        ]);

        setCatalog(catRes);
        setPatients(ptsRes);
        setServerConflicts(conflictsRes || []);

        await refreshAuthorizedBundleFromServer(email, seed, firstActiveBranch);
      } catch (err: any) {
        if (err.status === 403) {
          setCurrentUser(null);
          setAccessDeniedMsg(
            err.message ||
              'Tu cuenta de Google aún no ha sido habilitada en ODONTOGEST.'
          );
        } else {
          setAuthError(err.message || 'No se pudo cargar la sesión clínica.');
        }
      } finally {
        setBootLoading(false);
      }
    },
    [branches, refreshAuthorizedBundleFromServer, refreshOfflineVaultState, refreshSetupStatus]
  );

  useEffect(() => {
    setTokenProvider(async () => {
      if (!auth.currentUser) return null;
      return auth.currentUser.getIdToken();
    });

    refreshSetupStatus().then(() => {
      if (!auth.currentUser) {
        setBootLoading(false);
      }
    });

    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      setFirebaseUser(fbUser);
      if (!fbUser) {
        setInMemoryToken(null);
        setCurrentUser(null);
        setPatients([]);
        setSelectedPatientId(null);
        setBootLoading(false);
        return;
      }
      try {
        const token = await fbUser.getIdToken();
        setInMemoryToken(token);
        await loadAppSession(fbUser);
      } catch (err: any) {
        setAuthError(err.message || 'Error al validar sesión.');
        setBootLoading(false);
      }
    });

    return () => unsub();
  }, []);

  const refreshPatients = useCallback(async () => {
    if (!isOnline) return;
    const pts = await apiFetch<PatientSummary[]>('/api/patients');
    setPatients(pts);
    if (firebaseUser?.email) {
      await refreshAuthorizedBundleFromServer(
        firebaseUser.email,
        vaultSecretSeed,
        activeBranchId
      );
    }
  }, [activeBranchId, firebaseUser, isOnline, refreshAuthorizedBundleFromServer, vaultSecretSeed]);

  const handleGoogleSignIn = async () => {
    setAuthLoading(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleAuthProvider);
    } catch (err: any) {
      if (err.code !== 'auth/popup-closed-by-user') {
        setAuthError(err.message || 'No se pudo iniciar sesión con Google.');
      }
    } finally {
      setAuthLoading(false);
    }
  };

  const handleSignOut = async () => {
    try {
      await purgeOfflineVaultOnLogout();
    } catch {
      // ignore IndexedDB purge error on signout
    }
    setInMemoryToken(null);
    setOfflineBundle(null);
    setCurrentUser(null);
    setSelectedPatientId(null);
    await signOut(auth);
  };

  const handleQueueOfflineSession = async (op: {
    patientId: number;
    patientName: string;
    branchId: number;
    baseVersion: number | null;
    payload: any;
  }) => {
    if (!firebaseUser?.email) return;
    const item: OfflineSyncQueueItem = {
      clientOpUuid: generateUuid(),
      userEmail: firebaseUser.email,
      branchId: op.branchId,
      patientId: op.patientId,
      patientName: op.patientName,
      entityType: 'CLINICAL_SESSION',
      baseVersion: op.baseVersion,
      createdAt: new Date().toISOString(),
      payload: op.payload,
    };
    await enqueueOfflineOperationEncrypted(item, vaultSecretSeed);
    await refreshOfflineVaultState(firebaseUser.email, vaultSecretSeed);
  };

  const handleSyncNow = useCallback(async () => {
    if (!isOnline || !firebaseUser?.email || pendingQueue.length === 0) return;
    setSyncing(true);
    try {
      const response = await apiFetch<{
        results: Array<{
          clientOpUuid: string;
          status: 'SYNCED' | 'CONFLICT' | 'REJECTED' | 'DEDUPLICATED';
        }>;
      }>('/api/sync/push', {
        method: 'POST',
        body: JSON.stringify({ operations: pendingQueue }),
      });

      let hasConflict = false;
      for (const r of response.results || []) {
        if (r.status === 'SYNCED' || r.status === 'DEDUPLICATED' || r.status === 'CONFLICT') {
          await removeOfflineOperation(r.clientOpUuid);
        }
        if (r.status === 'CONFLICT') {
          hasConflict = true;
        }
      }

      await refreshOfflineVaultState(firebaseUser.email, vaultSecretSeed);
      const conflicts = await apiFetch<any[]>('/api/sync/conflicts');
      setServerConflicts(conflicts || []);
      await refreshPatients();
      if (hasConflict || (conflicts && conflicts.length > 0)) {
        setSyncModalOpen(true);
      }
    } finally {
      setSyncing(false);
    }
  }, [
    firebaseUser,
    isOnline,
    pendingQueue,
    refreshOfflineVaultState,
    refreshPatients,
    vaultSecretSeed,
  ]);

  // Auto-sync when connectivity returns and queue has items
  useEffect(() => {
    if (isOnline && currentUser && pendingQueue.length > 0 && !syncing) {
      handleSyncNow();
    }
  }, [isOnline, currentUser, pendingQueue.length]);

  const handleResolveConflict = async (
    syncOpId: number,
    resolution: 'KEEP_SERVER' | 'APPLY_OFFLINE_AS_ADDENDUM',
    notes: string
  ) => {
    await apiFetch(`/api/sync/conflicts/${syncOpId}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ resolution, resolutionNotes: notes }),
    });
    const conflicts = await apiFetch<any[]>('/api/sync/conflicts');
    setServerConflicts(conflicts || []);
    await refreshPatients();
  };

  // Offline patient fallback list
  const displayedPatients = useMemo(() => {
    if (isOnline || !offlineBundle?.patients) return patients;
    const branchMap = new Map(branches.map((b) => [b.id, b.tradeName]));
    return offlineBundle.patients.map((entry: any) => {
      const p = entry.patient;
      const age = calculateClientAge(p.birthDate);
      return {
        ...p,
        age,
        isMinor: age < 18,
        branchName: branchMap.get(p.primaryBranchId) || 'Sucursal',
      } as PatientSummary;
    });
  }, [branches, isOnline, offlineBundle, patients]);

  const offlineBundlePatient = useMemo(() => {
    if (!selectedPatientId || !offlineBundle?.patients) return null;
    return (
      offlineBundle.patients.find(
        (entry: any) => entry.patient?.id === selectedPatientId
      ) || null
    );
  }, [offlineBundle, selectedPatientId]);

  const activeBranch = branches.find((b) => b.id === activeBranchId) || branches[0];

  if (bootLoading) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="text-center space-y-3">
          <div className="mx-auto h-9 w-9 animate-spin rounded-full border-2 border-teal-600 border-t-transparent" />
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Iniciando entorno clínico ODONTOGEST...
          </p>
        </div>
      </div>
    );
  }

  // 1. Unauthenticated -> Login
  if (!firebaseUser) {
    return (
      <LoginView
        clinicName={setupStatus.clinicName}
        initialized={setupStatus.initialized}
        loading={authLoading}
        error={authError}
        darkMode={darkMode}
        onToggleDark={() => setDarkMode((d) => !d)}
        onGoogleSignIn={handleGoogleSignIn}
      />
    );
  }

  // 2. Empty DB -> Setup Wizard
  if (!setupStatus.initialized) {
    return (
      <SetupWizardView
        userEmail={firebaseUser.email || ''}
        userName={firebaseUser.displayName || ''}
        onInitialized={async () => {
          await loadAppSession(firebaseUser);
        }}
        onSignOut={handleSignOut}
      />
    );
  }

  // 3. Authenticated with Google but not invited/authorized in ODONTOGEST
  if (accessDeniedMsg || !currentUser) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 space-y-4">
          <div className="flex items-center gap-2.5 text-amber-600 dark:text-amber-400">
            <ShieldAlert className="h-5 w-5" />
            <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
              Acceso pendiente de autorización
            </h1>
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            {accessDeniedMsg ||
              'No pudimos verificar tu perfil dentro del sistema.'}
          </p>
          <p className="text-xs text-slate-500">
            Cuenta conectada: <strong>{firebaseUser.email}</strong>
          </p>
          <button
            type="button"
            onClick={handleSignOut}
            className="w-full rounded-lg bg-slate-900 dark:bg-slate-100 py-2.5 text-sm font-medium text-white dark:text-slate-900"
          >
            Cerrar sesión y cambiar cuenta
          </button>
        </div>
      </div>
    );
  }

  const pageTitle = selectedPatientId
    ? 'Expediente Clínico del Paciente'
    : nav === 'patients'
      ? 'Pacientes y Expedientes'
      : nav === 'reports'
        ? 'Dashboard y Reportes'
        : 'Administración Multisucursal';

  const roleLabel = currentUser.isPrimaryAdmin
    ? 'Administrador Principal'
    : currentUser.roleCode === 'ADMIN_GENERAL'
      ? 'Administrador General'
      : 'Odontólogo';

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/50 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* 256px Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-64 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col justify-between transition-transform lg:static lg:translate-x-0 no-print ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="p-5 space-y-6">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 truncate">
                {clinic?.clinicName || 'ODONTOGEST'}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Bolivia · Moneda Bs
              </div>
            </div>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="lg:hidden rounded p-1 text-slate-500"
              aria-label="Cerrar menú"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <nav className="space-y-1">
            <button
              type="button"
              onClick={() => {
                setNav('patients');
                setSelectedPatientId(null);
                setMobileMenuOpen(false);
              }}
              className={`flex w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-sm font-medium transition ${
                nav === 'patients'
                  ? 'bg-teal-600/10 text-teal-700 dark:text-teal-300'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Users className="h-4 w-4 shrink-0" />
              <span>Pacientes</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setNav('reports');
                setSelectedPatientId(null);
                setMobileMenuOpen(false);
              }}
              className={`flex w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-sm font-medium transition ${
                nav === 'reports'
                  ? 'bg-teal-600/10 text-teal-700 dark:text-teal-300'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <BarChart3 className="h-4 w-4 shrink-0" />
              <span>Dashboard y Reportes</span>
            </button>

            {currentUser.roleCode === 'ADMIN_GENERAL' && (
              <button
                type="button"
                onClick={() => {
                  setNav('admin');
                  setSelectedPatientId(null);
                  setMobileMenuOpen(false);
                }}
                className={`flex w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-sm font-medium transition ${
                  nav === 'admin'
                    ? 'bg-teal-600/10 text-teal-700 dark:text-teal-300'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Shield className="h-4 w-4 shrink-0" />
                <span>Administración</span>
              </button>
            )}
          </nav>
        </div>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <button
            type="button"
            onClick={() => setSyncModalOpen(true)}
            className="flex w-full items-center justify-between rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <span className="inline-flex items-center gap-2">
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
              Bóveda Offline
            </span>
            <span className="font-mono-tabular text-slate-500">
              {pendingQueue.length + serverConflicts.length}
            </span>
          </button>

          <div className="rounded-lg bg-slate-50 dark:bg-slate-950 p-3 text-xs space-y-1">
            <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
              {currentUser.displayName}
            </div>
            <div className="text-teal-700 dark:text-teal-400 font-medium">
              {roleLabel}
            </div>
            <div className="text-slate-500 truncate">{currentUser.email}</div>
          </div>

          <button
            type="button"
            onClick={handleSignOut}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <LogOut className="h-3.5 w-3.5" />
            Cerrar sesión segura
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Utility Header */}
        <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 backdrop-blur px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden rounded-lg border border-slate-200 dark:border-slate-800 p-2"
              aria-label="Abrir navegación"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="min-w-0">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                ODONTOGEST · {activeBranch?.tradeName || 'Sucursal'}
              </div>
              <h1 className="text-base sm:text-lg font-bold tracking-tight truncate">
                {pageTitle}
              </h1>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <OfflineIndicator pendingCount={pendingQueue.length} />

            {serverConflicts.length > 0 && (
              <button
                type="button"
                onClick={() => setSyncModalOpen(true)}
                className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700 whitespace-nowrap"
              >
                {serverConflicts.length} conflicto(s) por resolver
              </button>
            )}

            {branches.length > 0 && (
              <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs">
                <Building2 className="h-3.5 w-3.5 text-teal-600 shrink-0" />
                <select
                  aria-label="Sucursal activa"
                  value={activeBranchId}
                  onChange={(e) => setActiveBranchId(Number(e.target.value))}
                  className="bg-transparent text-xs font-medium focus:outline-none"
                >
                  {branches
                    .filter((b) => b.isActive || b.id === activeBranchId)
                    .map((b) => (
                      <option
                        key={b.id}
                        value={b.id}
                        className="bg-white dark:bg-slate-900"
                      >
                        {b.tradeName}
                      </option>
                    ))}
                </select>
              </div>
            )}

            <PWAInstallButton />

            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              aria-label="Cambiar modo claro o oscuro"
              className="rounded-lg border border-slate-300 dark:border-slate-700 p-2 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </header>

        {/* Active View */}
        <main className="flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto">
          {selectedPatientId ? (
            <PatientWorkspace
              patientId={selectedPatientId}
              currentUser={currentUser}
              clinicName={clinic?.clinicName || 'ODONTOGEST'}
              branches={branches}
              activeBranchId={activeBranchId || branches[0]?.id || 1}
              catalog={catalog}
              isOffline={!isOnline}
              offlineBundlePatient={offlineBundlePatient}
              onQueueOfflineSession={handleQueueOfflineSession}
              onBack={() => {
                setSelectedPatientId(null);
                refreshPatients();
              }}
            />
          ) : nav === 'patients' ? (
            <PatientsModule
              patients={displayedPatients}
              branches={branches}
              activeBranchId={activeBranchId || branches[0]?.id || 1}
              currentUser={currentUser}
              isOffline={!isOnline}
              onSelectPatient={(id) => setSelectedPatientId(id)}
              onPatientCreated={refreshPatients}
            />
          ) : nav === 'reports' ? (
            isOnline ? (
              <DashboardReportsView
                currentUser={currentUser}
                clinicName={clinic?.clinicName || 'ODONTOGEST'}
                branches={branches}
              />
            ) : (
              <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-6 text-sm text-amber-800 dark:text-amber-200">
                Los reportes consolidados multisucursal requieren conexión activa con el servidor central.
              </div>
            )
          ) : currentUser.roleCode === 'ADMIN_GENERAL' ? (
            isOnline ? (
              <AdminConsoleView
                clinic={clinic}
                branches={branches}
                onRefreshAll={async () => {
                  if (firebaseUser) await loadAppSession(firebaseUser);
                }}
              />
            ) : (
              <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-6 text-sm text-amber-800 dark:text-amber-200">
                La consola administrativa requiere conexión activa con el servidor central.
              </div>
            )
          ) : null}
        </main>
      </div>

      {syncModalOpen && (
        <SyncConflictModal
          pendingQueue={pendingQueue}
          serverConflicts={serverConflicts}
          isOnline={isOnline}
          syncing={syncing}
          onDownloadBundle={async () => {
            if (firebaseUser?.email) {
              await refreshAuthorizedBundleFromServer(
                firebaseUser.email,
                vaultSecretSeed,
                activeBranchId
              );
            }
          }}
          onSyncNow={handleSyncNow}
          onResolveConflict={handleResolveConflict}
          onClose={() => setSyncModalOpen(false)}
        />
      )}

      <PdfPreviewModal
        preview={pdfPreview}
        onClose={() => setPdfPreview(null)}
      />
    </div>
  );
}
