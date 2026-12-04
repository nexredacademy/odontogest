import { Moon, Shield, Sun } from 'lucide-react';
import React from 'react';
import { PWAInstallButton } from '../lib/pwa.tsx';

interface LoginViewProps {
  clinicName: string | null;
  initialized: boolean;
  loading: boolean;
  error: string | null;
  darkMode: boolean;
  onToggleDark: () => void;
  onGoogleSignIn: () => Promise<void>;
}

export const LoginView: React.FC<LoginViewProps> = ({
  clinicName,
  initialized,
  loading,
  error,
  darkMode,
  onToggleDark,
  onGoogleSignIn,
}) => {
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col justify-between p-6">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between gap-4">
        <span className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0">
          {clinicName || 'ODONTOGEST'}
        </span>
        <div className="flex items-center gap-3 shrink-0">
          <PWAInstallButton />
          <button
            type="button"
            onClick={onToggleDark}
            aria-label="Cambiar tema claro u oscuro"
            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>
      </header>

      <main className="mx-auto my-auto w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8">
        <div className="flex items-center gap-2.5 text-teal-700 dark:text-teal-400">
          <Shield className="h-5 w-5" />
          <span className="text-xs font-medium">
            Acceso clínico multisucursal · Bolivia (Bs)
          </span>
        </div>

        <h1 className="mt-3 text-2xl font-bold text-slate-900 dark:text-slate-100">
          {initialized
            ? 'Ingresar al sistema clínico'
            : 'Inicializar ODONTOGEST'}
        </h1>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
          {initialized
            ? 'Inicia sesión con tu cuenta autorizada por la administración para consultar tus expedientes asignados, odontograma FDI y control financiero.'
            : 'El sistema aún no ha sido configurado. Inicia sesión con la cuenta que asumirá como Administrador Principal para completar el asistente inicial.'}
        </p>

        {error && (
          <div className="mt-4 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        <button
          type="button"
          disabled={loading}
          onClick={onGoogleSignIn}
          className="mt-6 flex w-full items-center justify-center gap-3 rounded-lg bg-teal-600 px-4 py-3 text-sm font-medium text-white hover:bg-teal-700 disabled:opacity-50 transition"
        >
          <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="currentColor"
              d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27c3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10c5.35 0 9.25-3.67 9.25-9.09c0-1.15-.15-1.81-.15-1.81Z"
            />
          </svg>
          {loading ? 'Verificando credenciales...' : 'Continuar con Google'}
        </button>
      </main>

      <footer className="mx-auto w-full max-w-5xl text-center text-xs text-slate-500 dark:text-slate-500">
        ODONTOGEST · Historias clínicas odontológicas con trazabilidad multisucursal
      </footer>
    </div>
  );
};
