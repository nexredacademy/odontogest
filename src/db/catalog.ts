import { count } from 'drizzle-orm';
import { db } from './index.ts';
import {
  dentalConditionCatalog,
  dentalPieces,
  dentalSurfaces,
  roles,
} from './schema.ts';

let catalogEnsured = false;

const TOOTH_NAMES_PERM: Record<number, { name: string; toothClass: string }> = {
  1: { name: 'Incisivo central', toothClass: 'INCISOR' },
  2: { name: 'Incisivo lateral', toothClass: 'INCISOR' },
  3: { name: 'Canino', toothClass: 'CANINE' },
  4: { name: 'Primer premolar', toothClass: 'PREMOLAR' },
  5: { name: 'Segundo premolar', toothClass: 'PREMOLAR' },
  6: { name: 'Primer molar', toothClass: 'MOLAR' },
  7: { name: 'Segundo molar', toothClass: 'MOLAR' },
  8: { name: 'Tercer molar', toothClass: 'MOLAR' },
};

const TOOTH_NAMES_TEMP: Record<number, { name: string; toothClass: string }> = {
  1: { name: 'Incisivo central temporal', toothClass: 'INCISOR' },
  2: { name: 'Incisivo lateral temporal', toothClass: 'INCISOR' },
  3: { name: 'Canino temporal', toothClass: 'CANINE' },
  4: { name: 'Primer molar temporal', toothClass: 'MOLAR' },
  5: { name: 'Segundo molar temporal', toothClass: 'MOLAR' },
};

const QUADRANT_LABELS: Record<number, string> = {
  1: 'superior derecho',
  2: 'superior izquierdo',
  3: 'inferior izquierdo',
  4: 'inferior derecho',
  5: 'superior derecho',
  6: 'superior izquierdo',
  7: 'inferior izquierdo',
  8: 'inferior derecho',
};

export async function ensureReferenceCatalogs(): Promise<void> {
  if (catalogEnsured) return;

  try {
    const [{ value: roleCount }] = await db.select({ value: count() }).from(roles);
    if (roleCount === 0) {
      await db
        .insert(roles)
        .values([
          {
            code: 'ADMIN_GENERAL',
            name: 'Administrador General',
            description:
              'Control global de sucursales, profesionales, pacientes, finanzas, autorización de descuentos, reportes y auditoría.',
          },
          {
            code: 'ODONTOLOGO',
            name: 'Odontólogo',
            description:
              'Atención clínica de pacientes asignados en sucursales autorizadas, odontograma FDI, planes, sesiones y consulta de saldos.',
          },
        ])
        .onConflictDoNothing();
    }

    const [{ value: surfaceCount }] = await db
      .select({ value: count() })
      .from(dentalSurfaces);
    if (surfaceCount === 0) {
      await db
        .insert(dentalSurfaces)
        .values([
          { code: 'M', name: 'Mesial' },
          { code: 'D', name: 'Distal' },
          { code: 'V', name: 'Vestibular' },
          { code: 'L', name: 'Lingual / Palatina' },
          { code: 'O', name: 'Oclusal / Incisal' },
        ])
        .onConflictDoNothing();
    }

    const [{ value: pieceCount }] = await db
      .select({ value: count() })
      .from(dentalPieces);
    if (pieceCount === 0) {
      const piecesToInsert: Array<{
        fdiCode: string;
        dentitionType: string;
        quadrant: number;
        position: number;
        toothName: string;
        toothClass: string;
      }> = [];

      for (const q of [1, 2, 3, 4]) {
        for (let p = 1; p <= 8; p++) {
          const meta = TOOTH_NAMES_PERM[p];
          piecesToInsert.push({
            fdiCode: `${q}${p}`,
            dentitionType: 'PERMANENT',
            quadrant: q,
            position: p,
            toothName: `${meta.name} ${QUADRANT_LABELS[q]}`,
            toothClass: meta.toothClass,
          });
        }
      }

      for (const q of [5, 6, 7, 8]) {
        for (let p = 1; p <= 5; p++) {
          const meta = TOOTH_NAMES_TEMP[p];
          piecesToInsert.push({
            fdiCode: `${q}${p}`,
            dentitionType: 'TEMPORARY',
            quadrant: q,
            position: p,
            toothName: `${meta.name} ${QUADRANT_LABELS[q]}`,
            toothClass: meta.toothClass,
          });
        }
      }

      await db.insert(dentalPieces).values(piecesToInsert).onConflictDoNothing();
    }

    const [{ value: condCount }] = await db
      .select({ value: count() })
      .from(dentalConditionCatalog);
    if (condCount === 0) {
      await db
        .insert(dentalConditionCatalog)
        .values([
          {
            code: 'SANO',
            name: 'Sano',
            colorHex: '#16A34A',
            category: 'HEALTHY',
            allowsMultiple: false,
            isSurfaceSpecific: false,
            sortOrder: 1,
          },
          {
            code: 'CARIES',
            name: 'Caries',
            colorHex: '#DC2626',
            category: 'PATHOLOGY',
            allowsMultiple: true,
            isSurfaceSpecific: true,
            sortOrder: 2,
          },
          {
            code: 'RESTAURACION',
            name: 'Restauración / Obturación',
            colorHex: '#0284C7',
            category: 'RESTORATION',
            allowsMultiple: true,
            isSurfaceSpecific: true,
            sortOrder: 3,
          },
          {
            code: 'AUSENTE',
            name: 'Ausente',
            colorHex: '#64748B',
            category: 'ABSENT',
            allowsMultiple: false,
            isSurfaceSpecific: false,
            sortOrder: 4,
          },
          {
            code: 'EXTRACCION_INDICADA',
            name: 'Extracción indicada',
            colorHex: '#B91C1C',
            category: 'PATHOLOGY',
            allowsMultiple: true,
            isSurfaceSpecific: false,
            sortOrder: 5,
          },
          {
            code: 'CORONA',
            name: 'Corona',
            colorHex: '#D97706',
            category: 'PROSTHESIS',
            allowsMultiple: true,
            isSurfaceSpecific: false,
            sortOrder: 6,
          },
          {
            code: 'ENDODONCIA',
            name: 'Endodoncia',
            colorHex: '#7C3AED',
            category: 'RESTORATION',
            allowsMultiple: true,
            isSurfaceSpecific: false,
            sortOrder: 7,
          },
          {
            code: 'FRACTURA',
            name: 'Fractura',
            colorHex: '#EA580C',
            category: 'PATHOLOGY',
            allowsMultiple: true,
            isSurfaceSpecific: true,
            sortOrder: 8,
          },
          {
            code: 'MOVILIDAD',
            name: 'Movilidad',
            colorHex: '#CA8A04',
            category: 'PATHOLOGY',
            allowsMultiple: true,
            isSurfaceSpecific: false,
            sortOrder: 9,
          },
          {
            code: 'IMPLANTE',
            name: 'Implante',
            colorHex: '#0D9488',
            category: 'PROSTHESIS',
            allowsMultiple: true,
            isSurfaceSpecific: false,
            sortOrder: 10,
          },
          {
            code: 'PROTESIS',
            name: 'Prótesis',
            colorHex: '#4F46E5',
            category: 'PROSTHESIS',
            allowsMultiple: true,
            isSurfaceSpecific: false,
            sortOrder: 11,
          },
          {
            code: 'DIENTE_RETENIDO',
            name: 'Diente retenido',
            colorHex: '#9333EA',
            category: 'PATHOLOGY',
            allowsMultiple: true,
            isSurfaceSpecific: false,
            sortOrder: 12,
          },
          {
            code: 'SELLANTE',
            name: 'Sellante',
            colorHex: '#059669',
            category: 'RESTORATION',
            allowsMultiple: true,
            isSurfaceSpecific: true,
            sortOrder: 13,
          },
          {
            code: 'OTROS',
            name: 'Otros',
            colorHex: '#475569',
            category: 'OTHER',
            allowsMultiple: true,
            isSurfaceSpecific: true,
            sortOrder: 14,
          },
        ])
        .onConflictDoNothing();
    }

    catalogEnsured = true;
  } catch (error) {
    console.error('Failed to ensure reference catalogs:', error);
    throw new Error('Error al inicializar catálogos de referencia en base de datos.', {
      cause: error,
    });
  }
}

export function resetCatalogCacheForTest() {
  catalogEnsured = false;
}
