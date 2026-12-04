import { AlertTriangle, CheckCircle2, RefreshCw, ShieldAlert } from 'lucide-react';
import React, { useState } from 'react';
import type { OfflineSyncQueueItem } from '../lib/offlineVault.ts';

interface SyncConflictModalProps {
  pendingQueue: OfflineSyncQueueItem[];
  serverConflicts: any[];
  isOnline: boolean;
  syncing: boolean;
  onDownloadBundle: () => Promise<void>;
  onSyncNow: () => Promise<void>;
  onResolveConflict: (
    syncOpId: number,
    resolution: 'KEEP_SERVER' | 'APPLY_OFFLINE_AS_ADDENDUM',
    notes: string
  ) => Promise<void>;
  onClose: () => void;
}

export const SyncConflictModal: React.FC<SyncConflictModalProps> = ({
  pendingQueue,
  serverConflicts,
  isOnline,
  syncing,
  onDownloadBundle,
  onSyncNow,
  onResolveConflict,
  onClose,
}) => {
  const [notesByOp, setNotesByOp] = useState<Record<number, string>>({});

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-2xl max-h-[88vh] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5 shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
          <div>
            <h3 className="text-base font-semibold">
              Sincronización Offline y Resolución de Conflictos
            </h3>
            <p className="text-xs text-slate-500">
              Solo se almacenan localmente de forma cifrada (AES-GCM) los expedientes autorizados para tu cuenta.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
          >
            Cerrar
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={!isOnline || syncing}
            onClick={onDownloadBundle}
            className="rounded-lg border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
          >
            Actualizar caché cifrada de pacientes asignados
          </button>
          <button
            type="button"
            disabled={!isOnline || syncing || pendingQueue.length === 0}
            onClick={onSyncNow}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 text-xs font-medium text-white hover:bg-teal-700 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
            Sincronizar cola ({pendingQueue.length})
          </button>
        </div>

        {/* Pending local queue */}
        <div className="space-y-2">
          <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            Operaciones pendientes de sincronización ({pendingQueue.length})
          </h4>
          {pendingQueue.length === 0 ? (
            <div className="flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 p-3 text-xs text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="h-4 w-4" />
              Sin operaciones locales pendientes.
            </div>
          ) : (
            <div className="space-y-2">
              {pendingQueue.map((item) => (
                <div
                  key={item.clientOpUuid}
                  className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-3 text-xs"
                >
                  <div className="font-semibold">
                    {item.patientName} · Atención pendiente de sincronizar
                  </div>
                  <div className="text-slate-600 dark:text-slate-400">
                    {item.payload.sessionDate} {item.payload.startTime} ·{' '}
                    {item.payload.clinicalDescription}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Server conflicts */}
        <div className="space-y-2">
          <h4 className="flex items-center gap-1.5 text-xs font-semibold text-red-700 dark:text-red-400">
            <ShieldAlert className="h-4 w-4" />
            Conflictos clínicos concurrentes ({serverConflicts.length})
          </h4>
          {serverConflicts.length === 0 ? (
            <p className="text-xs text-slate-500">
              No existen conflictos de concurrencia pendientes.
            </p>
          ) : (
            <div className="space-y-3">
              {serverConflicts.map((c) => {
                const detail = c.conflictDetail ? JSON.parse(c.conflictDetail) : {};
                return (
                  <div
                    key={c.id}
                    className="rounded-lg border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/30 p-4 space-y-2.5 text-xs"
                  >
                    <div className="flex items-center gap-2 font-semibold text-red-800 dark:text-red-200">
                      <AlertTriangle className="h-4 w-4" />
                      Conflicto en Paciente #{c.entityId} (Versión esperada:{' '}
                      {detail.expectedVersion}, Servidor: {detail.currentServerVersion})
                    </div>
                    <p className="text-red-700 dark:text-red-300">{detail.reason}</p>
                    {detail.offlinePayload && (
                      <div className="rounded border border-red-200 dark:border-red-800 bg-white dark:bg-slate-900 p-2.5">
                        <strong>Registro offline:</strong>{' '}
                        {detail.offlinePayload.clinicalDescription} (
                        {detail.offlinePayload.sessionDate})
                      </div>
                    )}
                    <input
                      type="text"
                      placeholder="Nota de resolución clínica..."
                      value={notesByOp[c.id] || ''}
                      onChange={(e) =>
                        setNotesByOp({ ...notesByOp, [c.id]: e.target.value })
                      }
                      className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs"
                    />
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          onResolveConflict(
                            c.id,
                            'APPLY_OFFLINE_AS_ADDENDUM',
                            notesByOp[c.id] || 'Aplicado como adenda tras revisión'
                          )
                        }
                        className="rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-700"
                      >
                        Conservar ambos (agregar como adenda auditada)
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onResolveConflict(
                            c.id,
                            'KEEP_SERVER',
                            notesByOp[c.id] || 'Descartado en favor del servidor'
                          )
                        }
                        className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs"
                      >
                        Mantener estado del servidor
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
