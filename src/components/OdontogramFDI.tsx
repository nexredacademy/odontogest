import { Check, History, Layers, Plus, RotateCcw } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { apiFetch } from '../lib/api.ts';
import {
  generateCurrentOdontogramPdf,
  generateHistoricalOdontogramPdf,
} from '../lib/pdfGenerator.ts';
import type {
  DentalCondition,
  DentalFinding,
  DentalPiece,
  DentalSurface,
} from '../types/odontogest.ts';

interface OdontogramFDIProps {
  patientId: number;
  patientName: string;
  patientCode: string;
  clinicName: string;
  activeBranchId: number;
  activeBranchName: string;
  catalog: {
    pieces: DentalPiece[];
    surfaces: DentalSurface[];
    conditions: DentalCondition[];
  };
  isOffline: boolean;
  offlineOdontogram?: {
    dentitionMode: string;
    findings: any[];
  } | null;
}

export const OdontogramFDI: React.FC<OdontogramFDIProps> = ({
  patientId,
  patientName,
  patientCode,
  clinicName,
  activeBranchId,
  activeBranchName,
  catalog,
  isOffline,
  offlineOdontogram,
}) => {
  const [dentitionMode, setDentitionMode] = useState<'PERMANENT' | 'TEMPORARY' | 'MIXED'>(
    'PERMANENT'
  );
  const [findings, setFindings] = useState<DentalFinding[]>([]);
  const [history, setHistory] = useState<any[]>([]);
  const [snapshots, setSnapshots] = useState<any[]>([]);
  const [selectedPiece, setSelectedPiece] = useState<DentalPiece | null>(null);
  const [selectedSurfaceId, setSelectedSurfaceId] = useState<number | null>(null);
  const [selectedConditionId, setSelectedConditionId] = useState<number>(
    catalog.conditions[1]?.id || catalog.conditions[0]?.id || 0
  );
  const [notes, setNotes] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [activeSnapshotId, setActiveSnapshotId] = useState<number | null>(null);
  const [snapshotItems, setSnapshotItems] = useState<any[] | null>(null);
  const [snapshotMeta, setSnapshotMeta] = useState<any | null>(null);

  const loadOdontogram = async () => {
    if (isOffline && offlineOdontogram) {
      setDentitionMode(
        (offlineOdontogram.dentitionMode as any) || 'PERMANENT'
      );
      setFindings(offlineOdontogram.findings || []);
      return;
    }
    try {
      const data = await apiFetch(`/api/patients/${patientId}/odontogram`);
      setDentitionMode(data.odontogram.dentitionMode || 'PERMANENT');
      setFindings(data.findings || []);
      setHistory(data.history || []);
      setSnapshots(data.snapshots || []);
    } catch (err: any) {
      setError(err.message || 'No se pudo cargar el odontograma.');
    }
  };

  useEffect(() => {
    loadOdontogram();
  }, [patientId, isOffline]);

  useEffect(() => {
    if (catalog.conditions.length > 0 && !selectedConditionId) {
      setSelectedConditionId(catalog.conditions[1]?.id || catalog.conditions[0].id);
    }
  }, [catalog.conditions]);

  const handleModeChange = async (mode: 'PERMANENT' | 'TEMPORARY' | 'MIXED') => {
    setDentitionMode(mode);
    if (isOffline) return;
    try {
      await apiFetch(`/api/patients/${patientId}/odontogram/mode`, {
        method: 'PATCH',
        body: JSON.stringify({ dentitionMode: mode }),
      });
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleInspectSnapshot = async (snapId: number | null) => {
    setActiveSnapshotId(snapId);
    if (!snapId) {
      setSnapshotItems(null);
      setSnapshotMeta(null);
      return;
    }
    try {
      const res = await apiFetch(
        `/api/patients/${patientId}/odontogram/snapshots/${snapId}`
      );
      setSnapshotMeta(res.snapshot);
      setSnapshotItems(res.items);
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleAddFinding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPiece || !selectedConditionId) return;
    setSaving(true);
    setError(null);
    try {
      await apiFetch(`/api/patients/${patientId}/odontogram/findings`, {
        method: 'POST',
        body: JSON.stringify({
          pieceId: selectedPiece.id,
          surfaceId: selectedSurfaceId,
          conditionId: selectedConditionId,
          notes,
          reason: reason || 'Registro clínico de odontograma',
          branchId: activeBranchId,
        }),
      });
      setNotes('');
      setReason('');
      setSelectedSurfaceId(null);
      await loadOdontogram();
    } catch (err: any) {
      setError(err.message || 'Error al registrar hallazgo.');
    } finally {
      setSaving(false);
    }
  };

  const handleResolveFinding = async (findingId: number) => {
    setSaving(true);
    setError(null);
    try {
      await apiFetch(`/api/patients/${patientId}/odontogram/findings`, {
        method: 'POST',
        body: JSON.stringify({
          resolveFindingId: findingId,
          reason: reason || 'Tratamiento completado / condición resuelta',
          branchId: activeBranchId,
        }),
      });
      setReason('');
      await loadOdontogram();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const displayedFindings = activeSnapshotId && snapshotItems ? snapshotItems : findings;

  const getPieceFindings = (pieceId: number) =>
    displayedFindings.filter((f) => f.pieceId === pieceId);

  // Build anatomical quadrant ordering (Patient's perspective: viewer left = patient right Q1/Q5/Q4/Q8; viewer right = patient left Q2/Q6/Q3/Q7)
  const getQuadrantPieces = (quadrant: number, reverseOrder: boolean) => {
    const list = catalog.pieces
      .filter((p) => p.quadrant === quadrant)
      .sort((a, b) => (reverseOrder ? b.position - a.position : a.position - b.position));
    return list;
  };

  const selectSurfaceByCode = (code: 'M' | 'D' | 'V' | 'L' | 'O') => {
    const found = catalog.surfaces.find((s) => s.code === code);
    setSelectedSurfaceId(found ? found.id : null);
  };

  const renderAnatomicalSilhouette = (
    piece: DentalPiece,
    isUpper: boolean,
    opts: {
      isAbsent: boolean;
      isExtraction: boolean;
      isCrown: boolean;
      isEndo: boolean;
      isImplant: boolean;
      isProsthesis: boolean;
      isRetained: boolean;
      hasFracture: boolean;
      primarySurfaceColor: string | null;
    }
  ) => {
    const {
      isAbsent,
      isExtraction,
      isCrown,
      isEndo,
      isImplant,
      isProsthesis,
      isRetained,
      hasFracture,
      primarySurfaceColor,
    } = opts;

    // Anatomical paths in canonical UPPER orientation (roots top y=3..28, crown bottom y=26..52)
    // For LOWER teeth we vertically mirror around y=28 so crown faces occlusal midline (top) and roots go down!
    let rootPath = '';
    let crownPath = '';
    let endoPaths: string[] = [];

    if (piece.toothClass === 'MOLAR') {
      rootPath = isUpper
        ? 'M11,27 C9,18 7,9 11,4 C14,4 16,14 18,24 C20,13 21,3 23,3 C25,3 26,13 27,24 C29,14 31,4 34,4 C38,9 36,18 34,27 Z'
        : 'M12,27 C10,18 9,8 13,4 C16,4 18,13 21,23 L23,23 C26,13 28,4 31,4 C35,8 34,18 32,27 Z';
      crownPath =
        'M8,27 C7,34 8,45 13,49 C16,51 19,48 22,49 C25,48 28,51 31,49 C36,45 37,34 36,27 C31,25 13,25 8,27 Z';
      endoPaths = isUpper
        ? ['M13,27 L12,7', 'M22,27 L22,6', 'M31,27 L32,7']
        : ['M16,27 L14,7', 'M28,27 L30,7'];
    } else if (piece.toothClass === 'PREMOLAR') {
      rootPath =
        'M15,27 C14,17 15,7 19,4 C21,4 22,12 22,18 C22,12 23,4 25,4 C29,7 30,17 29,27 Z';
      crownPath =
        'M11,27 C10,35 12,46 17,50 C20,51 22,47 24,50 C29,46 34,35 33,27 C27,25 17,25 11,27 Z';
      endoPaths = ['M19,27 L19,7', 'M25,27 L25,7'];
    } else if (piece.toothClass === 'CANINE') {
      rootPath = 'M16,27 C16,17 18,5 22,2 C26,5 28,17 28,27 Z';
      crownPath =
        'M12,27 C11,36 14,44 22,52 C30,44 33,36 32,27 C26,25 18,25 12,27 Z';
      endoPaths = ['M22,27 L22,5'];
    } else {
      // INCISOR
      rootPath = 'M16,27 C16,17 18,6 22,4 C26,6 28,17 28,27 Z';
      crownPath =
        'M12,27 C11,36 12,46 14,50 C18,51 26,51 30,50 C32,46 33,36 32,27 C26,25 18,25 12,27 Z';
      endoPaths = ['M22,27 L22,7'];
    }

    const crownFill = isAbsent
      ? 'rgba(148,163,184,0.18)'
      : isCrown
        ? '#FEF3C7'
        : isProsthesis
          ? '#E0E7FF'
          : '#FFFFFF';

    const crownStroke = isAbsent
      ? '#94A3B8'
      : isCrown
        ? '#D97706'
        : isProsthesis
          ? '#4F46E5'
          : '#64748B';

    return (
      <svg viewBox="0 0 44 56" className="h-12 w-10 sm:h-14 sm:w-11 shrink-0">
        <g transform={isUpper ? undefined : 'translate(0, 56) scale(1, -1)'}>
          {/* Root or Titanium Implant */}
          {isImplant ? (
            <g>
              <rect
                x="17"
                y="6"
                width="10"
                height="21"
                rx="2"
                fill="#CCFBF1"
                stroke="#0D9488"
                strokeWidth="1.5"
              />
              <line x1="17" y1="11" x2="27" y2="11" stroke="#0D9488" strokeWidth="1.3" />
              <line x1="17" y1="15" x2="27" y2="15" stroke="#0D9488" strokeWidth="1.3" />
              <line x1="17" y1="19" x2="27" y2="19" stroke="#0D9488" strokeWidth="1.3" />
              <line x1="17" y1="23" x2="27" y2="23" stroke="#0D9488" strokeWidth="1.3" />
            </g>
          ) : (
            <path
              d={rootPath}
              fill={isAbsent ? 'rgba(148,163,184,0.14)' : '#F1F5F9'}
              className="dark:fill-slate-800"
              stroke={isAbsent ? '#94A3B8' : '#94A3B8'}
              strokeWidth="1.2"
              strokeDasharray={isRetained ? '3 2' : undefined}
            />
          )}

          {/* Anatomical Enamel Crown */}
          <path
            d={crownPath}
            fill={crownFill}
            className={!isAbsent && !isCrown && !isProsthesis ? 'dark:fill-slate-900' : ''}
            stroke={crownStroke}
            strokeWidth={isCrown || isProsthesis ? '2' : '1.4'}
            strokeDasharray={isRetained ? '3 2' : undefined}
          />

          {/* Subtle occlusal / incisal contour */}
          {primarySurfaceColor && !isAbsent && (
            <circle
              cx="22"
              cy="38"
              r="5"
              fill={primarySurfaceColor}
              opacity="0.88"
            />
          )}

          {/* Endodontic Root Canal Fill */}
          {isEndo &&
            endoPaths.map((d, i) => (
              <path
                key={i}
                d={d}
                stroke="#7C3AED"
                strokeWidth="2"
                strokeLinecap="round"
                fill="none"
              />
            ))}

          {/* Fracture jagged line */}
          {hasFracture && (
            <polyline
              points="14,32 20,38 17,43 26,48"
              fill="none"
              stroke="#EA580C"
              strokeWidth="2"
              strokeLinecap="round"
            />
          )}
        </g>

        {/* Absent or Extraction X overlay */}
        {isAbsent && (
          <g stroke="#64748B" strokeWidth="2.4" strokeLinecap="round">
            <line x1="9" y1="12" x2="35" y2="46" />
            <line x1="35" y1="12" x2="9" y2="46" />
          </g>
        )}
        {isExtraction && (
          <g stroke="#DC2626" strokeWidth="2.6" strokeLinecap="round">
            <line x1="9" y1="12" x2="35" y2="46" />
            <line x1="35" y1="12" x2="9" y2="46" />
          </g>
        )}
      </svg>
    );
  };

  const renderToothSvg = (piece: DentalPiece, isLeftSideOfMouth: boolean) => {
    const pieceFindings = getPieceFindings(piece.id);
    const isSelected = selectedPiece?.id === piece.id;

    // Determine surface colors
    const surfaceColor = (code: 'M' | 'D' | 'V' | 'L' | 'O') => {
      const match = pieceFindings.find((f) => f.surfaceCode === code);
      if (match) return match.colorHex;
      const whole = pieceFindings.find((f) => !f.surfaceCode && f.category !== 'HEALTHY');
      if (whole && whole.category === 'ABSENT') return 'rgba(148,163,184,0.28)';
      return 'transparent';
    };

    const isUpper = [1, 2, 5, 6].includes(piece.quadrant);
    const topSurf: 'V' | 'L' = isUpper ? 'V' : 'L';
    const bottomSurf: 'V' | 'L' = isUpper ? 'L' : 'V';
    const leftSurf: 'M' | 'D' = isLeftSideOfMouth ? 'D' : 'M';
    const rightSurf: 'M' | 'D' = isLeftSideOfMouth ? 'M' : 'D';

    const wholeFindings = pieceFindings.filter((f) => !f.surfaceCode);
    const primarySurface = pieceFindings.find((f) => f.surfaceCode);
    const isAbsent = wholeFindings.some((f) => f.conditionCode === 'AUSENTE');
    const isCrown = wholeFindings.some((f) => f.conditionCode === 'CORONA');
    const isEndo = wholeFindings.some((f) => f.conditionCode === 'ENDODONCIA');
    const isImplant = wholeFindings.some((f) => f.conditionCode === 'IMPLANTE');
    const isProsthesis = wholeFindings.some((f) => f.conditionCode === 'PROTESIS');
    const isRetained = wholeFindings.some((f) => f.conditionCode === 'DIENTE_RETENIDO');
    const hasFracture = pieceFindings.some((f) => f.conditionCode === 'FRACTURA');
    const isExtraction = wholeFindings.some(
      (f) => f.conditionCode === 'EXTRACCION_INDICADA'
    );

    const centralColor = surfaceColor('O');

    const surfaceDiagram = (
      <svg viewBox="0 0 36 36" className="h-7 w-7 sm:h-8 sm:w-8 shrink-0">
        {/* Top surface */}
        <polygon
          points="3,3 33,3 25,11 11,11"
          fill={surfaceColor(topSurf)}
          className="stroke-slate-400 dark:stroke-slate-600 hover:stroke-teal-500 cursor-pointer"
          strokeWidth="1.2"
          onClick={(e) => {
            e.stopPropagation();
            setSelectedPiece(piece);
            selectSurfaceByCode(topSurf);
          }}
        />
        {/* Bottom surface */}
        <polygon
          points="11,25 25,25 33,33 3,33"
          fill={surfaceColor(bottomSurf)}
          className="stroke-slate-400 dark:stroke-slate-600 hover:stroke-teal-500 cursor-pointer"
          strokeWidth="1.2"
          onClick={(e) => {
            e.stopPropagation();
            setSelectedPiece(piece);
            selectSurfaceByCode(bottomSurf);
          }}
        />
        {/* Left surface */}
        <polygon
          points="3,3 11,11 11,25 3,33"
          fill={surfaceColor(leftSurf)}
          className="stroke-slate-400 dark:stroke-slate-600 hover:stroke-teal-500 cursor-pointer"
          strokeWidth="1.2"
          onClick={(e) => {
            e.stopPropagation();
            setSelectedPiece(piece);
            selectSurfaceByCode(leftSurf);
          }}
        />
        {/* Right surface */}
        <polygon
          points="33,3 33,33 25,25 25,11"
          fill={surfaceColor(rightSurf)}
          className="stroke-slate-400 dark:stroke-slate-600 hover:stroke-teal-500 cursor-pointer"
          strokeWidth="1.2"
          onClick={(e) => {
            e.stopPropagation();
            setSelectedPiece(piece);
            selectSurfaceByCode(rightSurf);
          }}
        />
        {/* Center: Oclusal or Incisal */}
        {piece.toothClass === 'INCISOR' || piece.toothClass === 'CANINE' ? (
          <rect
            x="11"
            y="14"
            width="14"
            height="8"
            rx="2"
            fill={centralColor}
            className="stroke-slate-400 dark:stroke-slate-600 hover:stroke-teal-500 cursor-pointer"
            strokeWidth="1.2"
            onClick={(e) => {
              e.stopPropagation();
              setSelectedPiece(piece);
              selectSurfaceByCode('O');
            }}
          />
        ) : (
          <rect
            x="11"
            y="11"
            width="14"
            height="14"
            fill={centralColor}
            className="stroke-slate-400 dark:stroke-slate-600 hover:stroke-teal-500 cursor-pointer"
            strokeWidth="1.2"
            onClick={(e) => {
              e.stopPropagation();
              setSelectedPiece(piece);
              selectSurfaceByCode('O');
            }}
          />
        )}
      </svg>
    );

    const anatomicalImg = renderAnatomicalSilhouette(piece, isUpper, {
      isAbsent,
      isExtraction,
      isCrown,
      isEndo,
      isImplant,
      isProsthesis,
      isRetained,
      hasFracture,
      primarySurfaceColor: primarySurface ? primarySurface.colorHex : null,
    });

    return (
      <div
        key={piece.id}
        role="button"
        tabIndex={0}
        onClick={() => {
          setSelectedPiece(piece);
          setSelectedSurfaceId(null);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setSelectedPiece(piece);
            setSelectedSurfaceId(null);
          }
        }}
        className={`group flex flex-col items-center gap-1 rounded-lg p-1 transition border cursor-pointer select-none ${
          isSelected
            ? 'border-teal-600 bg-teal-600/10 ring-1 ring-teal-600'
            : 'border-transparent hover:border-slate-300 dark:hover:border-slate-700 hover:bg-slate-100/60 dark:hover:bg-slate-800/60'
        }`}
        title={`${piece.fdiCode} · ${piece.toothName} (Clic en cara o pieza)`}
      >
        {isUpper ? (
          <>
            <span className="font-mono-tabular text-[11px] font-semibold text-slate-700 dark:text-slate-300">
              {piece.fdiCode}
            </span>
            {anatomicalImg}
            {surfaceDiagram}
          </>
        ) : (
          <>
            {surfaceDiagram}
            {anatomicalImg}
            <span className="font-mono-tabular text-[11px] font-semibold text-slate-700 dark:text-slate-300">
              {piece.fdiCode}
            </span>
          </>
        )}

        <span
          className="h-1 w-5 rounded-full"
          style={{
            backgroundColor:
              pieceFindings.length > 0 ? pieceFindings[0].colorHex : 'transparent',
          }}
        />
      </div>
    );
  };

  const showPermanent = dentitionMode === 'PERMANENT' || dentitionMode === 'MIXED';
  const showTemporary = dentitionMode === 'TEMPORARY' || dentitionMode === 'MIXED';

  const selectedPieceFindings = selectedPiece ? getPieceFindings(selectedPiece.id) : [];
  const selectedPieceHistory = selectedPiece
    ? history.filter((h) => h.pieceId === selectedPiece.id)
    : [];

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
            {(
              [
                { id: 'PERMANENT', label: 'Permanente (FDI 1–4)' },
                { id: 'TEMPORARY', label: 'Temporal (FDI 5–8)' },
                { id: 'MIXED', label: 'Mixta' },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => handleModeChange(m.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition whitespace-nowrap ${
                  dentitionMode === m.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          {snapshots.length > 0 && (
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-slate-500" />
              <select
                value={activeSnapshotId ?? ''}
                onChange={(e) =>
                  handleInspectSnapshot(e.target.value ? Number(e.target.value) : null)
                }
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
              >
                <option value="">Estado Actual Vigente</option>
                {snapshots.map((s) => (
                  <option key={s.id} value={s.id}>
                    Fotografía {new Date(s.capturedAt).toLocaleString('es-BO')} ·{' '}
                    {s.branchName}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              generateCurrentOdontogramPdf({
                meta: {
                  clinicName,
                  branchName: activeBranchName,
                  documentTitle: 'Odontograma Actual',
                  patientName,
                  patientCode,
                },
                dentitionMode,
                findings,
              })
            }
            className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            PDF Odontograma Actual
          </button>
          <button
            type="button"
            onClick={() =>
              generateHistoricalOdontogramPdf({
                meta: {
                  clinicName,
                  branchName: activeBranchName,
                  documentTitle: 'Odontograma Histórico',
                  patientName,
                  patientCode,
                },
                history,
                snapshotItems: snapshotItems || undefined,
                snapshotDate: snapshotMeta
                  ? new Date(snapshotMeta.capturedAt).toLocaleString('es-BO')
                  : undefined,
              })
            }
            className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            PDF Histórico
          </button>
        </div>
      </div>

      {activeSnapshotId && snapshotMeta && (
        <div className="flex items-center justify-between gap-4 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-300">
          <span>
            Visualizando fotografía lógica histórica capturada el{' '}
            <strong>{new Date(snapshotMeta.capturedAt).toLocaleString('es-BO')}</strong>{' '}
            por {snapshotMeta.professionalName} ({snapshotMeta.branchName}). Solo lectura.
          </span>
          <button
            type="button"
            onClick={() => handleInspectSnapshot(null)}
            className="inline-flex items-center gap-1 font-medium underline shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Volver al actual
          </button>
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
        {/* Interactive Dental Chart (2 columns) */}
        <div className="xl:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 overflow-x-auto">
          <div className="min-w-[780px] space-y-6">
            <div className="flex justify-between text-xs text-slate-500 dark:text-slate-400 px-2">
              <span>Derecha anatómica del paciente</span>
              <span>Línea media · Clic en diente o superficie</span>
              <span>Izquierda anatómica del paciente</span>
            </div>

            {showPermanent && (
              <div className="space-y-4">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Dentición Permanente (FDI)
                </p>
                {/* Upper Permanent: Q1 (18..11) | Q2 (21..28) */}
                <div className="grid grid-cols-2 gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
                  <div className="flex justify-end gap-0.5 border-r border-slate-200 dark:border-slate-800 pr-2">
                    {getQuadrantPieces(1, true).map((p) => renderToothSvg(p, true))}
                  </div>
                  <div className="flex justify-start gap-0.5 pl-1">
                    {getQuadrantPieces(2, false).map((p) => renderToothSvg(p, false))}
                  </div>
                </div>
                {/* Lower Permanent: Q4 (48..41) | Q3 (31..38) */}
                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div className="flex justify-end gap-0.5 border-r border-slate-200 dark:border-slate-800 pr-2">
                    {getQuadrantPieces(4, true).map((p) => renderToothSvg(p, true))}
                  </div>
                  <div className="flex justify-start gap-0.5 pl-1">
                    {getQuadrantPieces(3, false).map((p) => renderToothSvg(p, false))}
                  </div>
                </div>
              </div>
            )}

            {showTemporary && (
              <div className="space-y-4 pt-2 border-t border-slate-200 dark:border-slate-800">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Dentición Temporal / Decidua (FDI)
                </p>
                {/* Upper Temporary: Q5 (55..51) | Q6 (61..65) */}
                <div className="grid grid-cols-2 gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
                  <div className="flex justify-end gap-0.5 border-r border-slate-200 dark:border-slate-800 pr-2">
                    {getQuadrantPieces(5, true).map((p) => renderToothSvg(p, true))}
                  </div>
                  <div className="flex justify-start gap-0.5 pl-1">
                    {getQuadrantPieces(6, false).map((p) => renderToothSvg(p, false))}
                  </div>
                </div>
                {/* Lower Temporary: Q8 (85..81) | Q7 (71..75) */}
                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div className="flex justify-end gap-0.5 border-r border-slate-200 dark:border-slate-800 pr-2">
                    {getQuadrantPieces(8, true).map((p) => renderToothSvg(p, true))}
                  </div>
                  <div className="flex justify-start gap-0.5 pl-1">
                    {getQuadrantPieces(7, false).map((p) => renderToothSvg(p, false))}
                  </div>
                </div>
              </div>
            )}

            {/* Legend */}
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap gap-x-4 gap-y-2 text-xs text-slate-600 dark:text-slate-400">
              {catalog.conditions.map((c) => (
                <div key={c.id} className="flex items-center gap-1.5">
                  <span
                    className="h-2.5 w-2.5 rounded-sm shrink-0"
                    style={{ backgroundColor: c.colorHex }}
                  />
                  <span>{c.name}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Contextual Tooth Inspector Panel */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-5">
          {!selectedPiece ? (
            <div className="py-12 text-center">
              <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                Selecciona una pieza dental FDI
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Haz clic en cualquier diente para registrar condiciones, superficies afectadas, observaciones y consultar su historial clínico.
              </p>
            </div>
          ) : (
            <>
              <div className="border-b border-slate-200 dark:border-slate-800 pb-3">
                <div className="flex items-center justify-between">
                  <span className="font-mono-tabular text-lg font-bold text-teal-700 dark:text-teal-400">
                    Pieza {selectedPiece.fdiCode}
                  </span>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    {selectedPiece.dentitionType === 'PERMANENT'
                      ? 'Permanente'
                      : 'Temporal'}
                  </span>
                </div>
                <p className="mt-0.5 text-sm font-medium text-slate-900 dark:text-slate-100">
                  {selectedPiece.toothName}
                </p>
              </div>

              {/* Active conditions on this tooth */}
              <div className="space-y-2">
                <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Estado actual ({selectedPieceFindings.length})
                </h4>
                {selectedPieceFindings.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Sin hallazgos registrados (Sano).
                  </p>
                ) : (
                  <div className="space-y-2">
                    {selectedPieceFindings.map((f) => (
                      <div
                        key={f.id}
                        className="flex items-start justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800 p-2.5 text-xs"
                      >
                        <div>
                          <div className="flex items-center gap-2 font-medium text-slate-900 dark:text-slate-100">
                            <span
                              className="h-2.5 w-2.5 rounded-sm shrink-0"
                              style={{ backgroundColor: f.colorHex }}
                            />
                            <span>{f.conditionName}</span>
                            {f.surfaceCode && (
                              <span className="text-slate-500">
                                · Sup. {f.surfaceName || f.surfaceCode}
                              </span>
                            )}
                          </div>
                          {f.notes && (
                            <p className="mt-1 text-slate-600 dark:text-slate-400">
                              {f.notes}
                            </p>
                          )}
                          {f.professionalName && (
                            <p className="mt-1 text-[11px] text-slate-500">
                              {f.professionalName} · {f.branchName} ·{' '}
                              {new Date(f.recordedAt).toLocaleDateString('es-BO')}
                            </p>
                          )}
                        </div>
                        {!activeSnapshotId && !isOffline && (
                          <button
                            type="button"
                            onClick={() => handleResolveFinding(f.id)}
                            disabled={saving}
                            title="Marcar condición como resuelta"
                            className="rounded border border-slate-300 dark:border-slate-700 p-1 text-slate-600 dark:text-slate-300 hover:bg-emerald-50 hover:text-emerald-700 dark:hover:bg-emerald-950"
                          >
                            <Check className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Add condition form (only when viewing live odontogram and online) */}
              {!activeSnapshotId && (
                <form
                  onSubmit={handleAddFinding}
                  className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-4"
                >
                  <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Registrar condición / tratamiento
                  </h4>

                  <div>
                    <label className="block text-xs text-slate-600 dark:text-slate-400">
                      Condición dental
                    </label>
                    <select
                      value={selectedConditionId}
                      onChange={(e) => setSelectedConditionId(Number(e.target.value))}
                      className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                    >
                      {catalog.conditions.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                      Superficie afectada (opcional)
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => setSelectedSurfaceId(null)}
                        className={`rounded-md border px-2.5 py-1 text-xs font-medium ${
                          selectedSurfaceId === null
                            ? 'border-teal-600 bg-teal-600/10 text-teal-700 dark:text-teal-300'
                            : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        Pieza completa
                      </button>
                      {catalog.surfaces.map((s) => {
                        const surfaceLabel =
                          s.code === 'O' &&
                          (selectedPiece.toothClass === 'INCISOR' ||
                            selectedPiece.toothClass === 'CANINE')
                            ? 'Incisal'
                            : s.code === 'O'
                              ? 'Oclusal'
                              : s.name;
                        return (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => setSelectedSurfaceId(s.id)}
                            className={`rounded-md border px-2.5 py-1 text-xs font-medium ${
                              selectedSurfaceId === s.id
                                ? 'border-teal-600 bg-teal-600/10 text-teal-700 dark:text-teal-300'
                                : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            {s.code} · {surfaceLabel}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs text-slate-600 dark:text-slate-400">
                      Observaciones clínicas
                    </label>
                    <input
                      type="text"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Detalle clínico de la pieza..."
                      className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                    />
                  </div>

                  <div>
                    <label className="block text-xs text-slate-600 dark:text-slate-400">
                      Motivo de actualización
                    </label>
                    <input
                      type="text"
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder="Ej. Evaluación inicial / control"
                      className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={saving || isOffline}
                    className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 text-xs font-medium text-white hover:bg-teal-700 disabled:opacity-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {isOffline
                      ? 'Edición directa requiere conexión'
                      : saving
                        ? 'Guardando...'
                        : 'Agregar al Odontograma'}
                  </button>
                </form>
              )}

              {/* Tooth History */}
              <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-2">
                <h4 className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
                  <History className="h-3.5 w-3.5" />
                  Historial de la pieza ({selectedPieceHistory.length})
                </h4>
                {selectedPieceHistory.length === 0 ? (
                  <p className="text-xs text-slate-500">Sin intervenciones previas.</p>
                ) : (
                  <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
                    {selectedPieceHistory.map((h) => (
                      <div
                        key={h.id}
                        className="rounded border border-slate-200 dark:border-slate-800 p-2 text-[11px]"
                      >
                        <div className="font-medium text-slate-800 dark:text-slate-200">
                          {h.action === 'RESOLVED' ? 'Resuelto' : 'Registrado'}:{' '}
                          {h.newConditionName}
                          {h.surfaceCode ? ` (${h.surfaceCode})` : ''}
                        </div>
                        <div className="text-slate-500">
                          {h.reason} · {h.professionalName} · {h.branchName} ·{' '}
                          {new Date(h.changedAt).toLocaleString('es-BO')}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
