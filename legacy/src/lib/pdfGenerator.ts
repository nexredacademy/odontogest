import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';

export interface PdfHeaderMeta {
  clinicName: string;
  branchName: string;
  professionalName?: string;
  documentTitle: string;
  patientName?: string;
  patientCode?: string;
}

export interface PdfPreviewPayload {
  title: string;
  filename: string;
  blobUrl: string;
  save: () => void;
}

let previewHandler: ((payload: PdfPreviewPayload) => void) | null = null;

export function registerPdfPreviewHandler(
  handler: ((payload: PdfPreviewPayload) => void) | null
) {
  previewHandler = handler;
}

function presentPdf(doc: jsPDF, title: string, filename: string) {
  if (previewHandler && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    const blob = doc.output('blob');
    const blobUrl = URL.createObjectURL(blob);
    previewHandler({
      title,
      filename,
      blobUrl,
      save: () => doc.save(filename),
    });
    return;
  }
  doc.save(filename);
}

function initPdfDocument(meta: PdfHeaderMeta) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const nowStr = new Date().toLocaleString('es-BO');

  doc.setFillColor(13, 148, 136);
  doc.rect(0, 0, 210, 22, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text(meta.clinicName || 'ODONTOGEST', 14, 10);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.text(`Sucursal: ${meta.branchName} · Emitido: ${nowStr}`, 14, 16);

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(13);
  doc.setFont('helvetica', 'bold');
  doc.text(meta.documentTitle, 14, 32);

  let y = 38;
  if (meta.patientName) {
    doc.setFontSize(9.5);
    doc.setFont('helvetica', 'normal');
    doc.text(
      `Paciente: ${meta.patientName}${meta.patientCode ? ` (${meta.patientCode})` : ''}`,
      14,
      y
    );
    y += 5;
  }
  if (meta.professionalName) {
    doc.setFontSize(9.5);
    doc.text(`Profesional responsable: ${meta.professionalName}`, 14, y);
    y += 6;
  }

  doc.setDrawColor(226, 232, 240);
  doc.line(14, y, 196, y);
  return { doc, startY: y + 6 };
}

// 1. Historia Clínica Completa
export function generateCompleteClinicalHistoryPdf(params: {
  meta: PdfHeaderMeta;
  patient: any;
  alerts: any[];
  conditions: any[];
  findings: any[];
  plans: any[];
  sessions: any[];
}) {
  const { doc, startY } = initPdfDocument({
    ...params.meta,
    documentTitle: '1. Historia Clínica Odontológica Completa',
  });

  autoTable(doc, {
    startY,
    head: [['Campo', 'Detalle']],
    body: [
      ['Código', params.patient.patientCode],
      ['Nombre completo', `${params.patient.firstNames} ${params.patient.lastNames}`],
      ['CI', params.patient.ci || 'No registrado'],
      ['Fecha de nacimiento / Edad', `${params.patient.birthDate} (${params.patient.age} años)`],
      ['Teléfono', params.patient.phone],
      ['Profesión', params.patient.profession || '—'],
      ['Motivo inicial', params.patient.initialReason || '—'],
    ],
  });

  const afterInfo = (doc as any).lastAutoTable.finalY + 6;
  autoTable(doc, {
    startY: afterInfo,
    head: [['Antecedente Médico', 'Respuesta', 'Detalles']],
    body: params.conditions.map((c) => [
      c.label,
      c.answer === 'YES' ? 'Sí' : c.answer === 'NO' ? 'No' : 'No aplica',
      c.details || '—',
    ]),
  });

  const afterMed = (doc as any).lastAutoTable.finalY + 6;
  autoTable(doc, {
    startY: afterMed,
    head: [['Pieza FDI', 'Superficie', 'Condición Actual', 'Profesional']],
    body:
      params.findings.length > 0
        ? params.findings.map((f) => [
            f.fdiCode,
            f.surfaceCode || 'Pieza completa',
            f.conditionName,
            f.professionalName,
          ])
        : [['Sin hallazgos activos', '—', '—', '—']],
  });

  const afterOdonto = (doc as any).lastAutoTable.finalY + 6;
  autoTable(doc, {
    startY: afterOdonto,
    head: [['Sesión', 'Fecha', 'Descripción Clínica', 'Profesional']],
    body:
      params.sessions.length > 0
        ? params.sessions.map((s) => [
            s.sessionCode,
            s.sessionDate,
            s.clinicalDescription,
            s.professionalName,
          ])
        : [['Sin sesiones registradas', '—', '—', '—']],
  });

  presentPdf(
    doc,
    '1. Historia Clínica Odontológica Completa',
    `Historia_Clinica_${params.patient.patientCode}.pdf`
  );
}

// 2. Ficha de Antecedentes Médicos
export function generateMedicalHistoryPdf(params: {
  meta: PdfHeaderMeta;
  history: any;
  conditions: any[];
}) {
  const { doc, startY } = initPdfDocument({
    ...params.meta,
    documentTitle: '2. Ficha de Antecedentes Médicos',
  });

  autoTable(doc, {
    startY,
    head: [['Pregunta Obligatoria', 'Respuesta', 'Detalles Especificados']],
    body: params.conditions.map((c) => [
      c.label,
      c.answer === 'YES' ? 'SÍ' : c.answer === 'NO' ? 'NO' : 'NO APLICA',
      c.details || '—',
    ]),
  });

  const y = (doc as any).lastAutoTable.finalY + 6;
  autoTable(doc, {
    startY: y,
    head: [['Información Complementaria', 'Registro']],
    body: [
      ['Medicamentos actuales', params.history?.currentMedications || 'Ninguno'],
      ['Tipo de alergia', params.history?.allergyType || 'Ninguna'],
      ['Medicamentos que provocan alergia', params.history?.allergyMedications || 'Ninguno'],
      ['Observaciones médicas', params.history?.medicalObservations || '—'],
      ['Otros antecedentes', params.history?.otherConditions || '—'],
    ],
  });

  presentPdf(
    doc,
    '2. Ficha de Antecedentes Médicos',
    `Antecedentes_${params.meta.patientCode || 'Paciente'}.pdf`
  );
}

// 3. Odontograma Actual
export function generateCurrentOdontogramPdf(params: {
  meta: PdfHeaderMeta;
  dentitionMode: string;
  findings: any[];
}) {
  const { doc, startY } = initPdfDocument({
    ...params.meta,
    documentTitle: `3. Odontograma Actual (Dentición: ${params.dentitionMode})`,
  });

  autoTable(doc, {
    startY,
    head: [['Pieza FDI', 'Nombre Anatómico', 'Superficie', 'Condición', 'Sucursal', 'Profesional', 'Notas']],
    body:
      params.findings.length > 0
        ? params.findings.map((f) => [
            f.fdiCode,
            f.toothName,
            f.surfaceCode || 'Completa',
            f.conditionName,
            f.branchName,
            f.professionalName,
            f.notes || '—',
          ])
        : [['Sin hallazgos patológicos o restauraciones activas', '—', '—', 'Sano', '—', '—', '—']],
  });

  presentPdf(
    doc,
    '3. Odontograma Actual',
    `Odontograma_Actual_${params.meta.patientCode || 'Paciente'}.pdf`
  );
}

// 4. Odontograma Histórico
export function generateHistoricalOdontogramPdf(params: {
  meta: PdfHeaderMeta;
  history: any[];
  snapshotItems?: any[];
  snapshotDate?: string;
}) {
  const { doc, startY } = initPdfDocument({
    ...params.meta,
    documentTitle: params.snapshotDate
      ? `4. Odontograma Histórico (Fotografía del ${params.snapshotDate})`
      : '4. Odontograma Histórico y Trazabilidad de Cambios',
  });

  let y = startY;
  if (params.snapshotItems) {
    autoTable(doc, {
      startY: y,
      head: [['Pieza FDI', 'Superficie', 'Condición en Fotografía', 'Notas']],
      body:
        params.snapshotItems.length > 0
          ? params.snapshotItems.map((i) => [
              i.fdiCode,
              i.surfaceCode || 'Completa',
              i.conditionName,
              i.notes || '—',
            ])
          : [['Sin hallazgos en esta fotografía lógica', '—', '—', '—']],
    });
    y = (doc as any).lastAutoTable.finalY + 6;
  }

  autoTable(doc, {
    startY: y,
    head: [['Fecha y Hora', 'Pieza FDI', 'Superficie', 'Acción', 'Nueva Condición', 'Motivo', 'Profesional']],
    body:
      params.history.length > 0
        ? params.history.map((h) => [
            new Date(h.changedAt).toLocaleString('es-BO'),
            h.fdiCode,
            h.surfaceCode || 'Completa',
            h.action,
            h.newConditionName,
            h.reason,
            h.professionalName,
          ])
        : [['Sin historial de modificaciones', '—', '—', '—', '—', '—', '—']],
  });

  presentPdf(
    doc,
    '4. Odontograma Histórico',
    `Odontograma_Historico_${params.meta.patientCode || 'Paciente'}.pdf`
  );
}

// 5. Plan de Tratamiento
export function generateTreatmentPlanPdf(params: {
  meta: PdfHeaderMeta;
  plan: any;
}) {
  const { doc, startY } = initPdfDocument({
    ...params.meta,
    professionalName: params.plan.professionalName,
    documentTitle: `5. Plan de Tratamiento (${params.plan.planCode})`,
  });

  doc.setFontSize(10);
  doc.text(`Diagnóstico: ${params.plan.diagnosis}`, 14, startY);
  doc.text(
    `Estado: ${params.plan.status} · Total estimado: Bs ${Number(params.plan.estimatedTotalBs).toFixed(2)}`,
    14,
    startY + 6
  );

  autoTable(doc, {
    startY: startY + 12,
    head: [['Procedimiento', 'Pieza FDI', 'Superficie', 'Estado', 'Costo (Bs)']],
    body: (params.plan.procedures || []).map((pr: any) => [
      pr.procedureName,
      pr.fdiCode || 'General',
      pr.surfaceCode || '—',
      pr.status,
      Number(pr.unitCostBs).toFixed(2),
    ]),
  });

  presentPdf(
    doc,
    `5. Plan de Tratamiento (${params.plan.planCode})`,
    `Plan_Tratamiento_${params.plan.planCode}.pdf`
  );
}

// 6. Registro de Atención
export function generateSessionRecordPdf(params: {
  meta: PdfHeaderMeta;
  session: any;
}) {
  const { doc, startY } = initPdfDocument({
    ...params.meta,
    branchName: params.session.branchName,
    professionalName: params.session.professionalName,
    documentTitle: `6. Registro de Atención Clínica (${params.session.sessionCode})`,
  });

  doc.setFontSize(10);
  doc.text(
    `Fecha: ${params.session.sessionDate} · Hora: ${params.session.startTime}${params.session.endTime ? ` - ${params.session.endTime}` : ''}`,
    14,
    startY
  );
  doc.text(`Descripción: ${params.session.clinicalDescription}`, 14, startY + 6);

  autoTable(doc, {
    startY: startY + 14,
    head: [['Pieza FDI', 'Superficie', 'Trabajo Realizado', 'Notas de Evolución', 'Costo Ref. (Bs)']],
    body: (params.session.records || []).map((r: any) => [
      r.fdiCode,
      r.surfaceCode || 'Completa',
      r.workPerformed,
      r.evolutionNotes || '—',
      Number(r.procedureCostBs).toFixed(2),
    ]),
  });

  presentPdf(
    doc,
    `6. Registro de Atención Clínica (${params.session.sessionCode})`,
    `Registro_Atencion_${params.session.sessionCode}.pdf`
  );
}

// 7. Evolución de Tratamiento
export function generateTreatmentEvolutionPdf(params: {
  meta: PdfHeaderMeta;
  sessions: any[];
}) {
  const { doc, startY } = initPdfDocument({
    ...params.meta,
    documentTitle: '7. Evolución Longitudinal de Tratamiento',
  });

  const rows: any[] = [];
  for (const s of params.sessions) {
    for (const r of s.records || []) {
      rows.push([
        s.sessionDate,
        s.sessionCode,
        r.fdiCode,
        r.workPerformed,
        r.evolutionNotes || s.observations || '—',
        s.professionalName,
      ]);
    }
  }

  autoTable(doc, {
    startY,
    head: [['Fecha', 'Atención', 'Pieza FDI', 'Procedimiento', 'Evolución', 'Odontólogo']],
    body: rows.length > 0 ? rows : [['Sin evoluciones registradas', '—', '—', '—', '—', '—']],
  });

  presentPdf(
    doc,
    '7. Evolución Longitudinal de Tratamiento',
    `Evolucion_Tratamiento_${params.meta.patientCode || 'Paciente'}.pdf`
  );
}

// 8. Consentimiento Informado
export function generateInformedConsentPdf(params: {
  meta: PdfHeaderMeta;
  consent: any;
}) {
  const { doc, startY } = initPdfDocument({
    ...params.meta,
    branchName: params.consent.branchName || params.meta.branchName,
    professionalName: params.consent.professionalName || params.meta.professionalName,
    documentTitle: `8. Consentimiento Informado (${params.consent.consentType})`,
  });

  doc.setFontSize(10);
  const splitText = doc.splitTextToSize(params.consent.consentText, 180);
  doc.text(splitText, 14, startY);

  const nextY = startY + splitText.length * 5 + 10;
  autoTable(doc, {
    startY: nextY,
    head: [['Campo de Validación', 'Evidencia']],
    body: [
      ['Aceptado por', params.consent.acceptedByName],
      ['Evidencia / Firma', params.consent.acceptanceEvidence],
      ['Fecha y hora de aceptación', new Date(params.consent.acceptedAt).toLocaleString('es-BO')],
    ],
  });

  presentPdf(
    doc,
    `8. Consentimiento Informado (${params.consent.consentType})`,
    `Consentimiento_${params.meta.patientCode || 'Paciente'}.pdf`
  );
}

// 9. Comprobante de Pago (Claramente diferenciado de factura fiscal)
export function generatePaymentReceiptPdf(params: {
  meta: PdfHeaderMeta;
  payment: any;
  receipt: any;
}) {
  const { doc, startY } = initPdfDocument({
    ...params.meta,
    branchName: params.payment.branchName || params.meta.branchName,
    professionalName: params.payment.recordedByName,
    documentTitle: `9. Comprobante Interno de Pago (${params.receipt?.receiptCode || params.payment.transactionCode})`,
  });

  doc.setFillColor(254, 243, 199);
  doc.rect(14, startY, 182, 10, 'F');
  doc.setTextColor(146, 64, 14);
  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'bold');
  doc.text(
    params.receipt?.nonFiscalLegend ||
      'COMPROBANTE INTERNO DE PAGO — NO VÁLIDO COMO FACTURA FISCAL',
    105,
    startY + 6.5,
    { align: 'center' }
  );

  doc.setTextColor(15, 23, 42);
  autoTable(doc, {
    startY: startY + 14,
    head: [['Detalle del Movimiento', 'Valor']],
    body: [
      ['Código de Comprobante', params.receipt?.receiptCode || '—'],
      ['Código de Transacción', params.payment.transactionCode],
      ['Fecha y Hora', `${params.payment.paymentDate} ${params.payment.paymentTime}`],
      ['Paciente', params.receipt?.patientSnapshotName || params.meta.patientName || '—'],
      ['Concepto', params.receipt?.concept || 'Abono a cuenta odontológica'],
      ['Método de Pago', params.payment.method],
      ['Importe Recibido', `Bs ${Number(params.payment.amountBs).toFixed(2)}`],
      [
        'Saldo Pendiente Posterior',
        `Bs ${Number(params.receipt?.pendingBalanceBs ?? 0).toFixed(2)}`,
      ],
      ['Usuario Responsable', params.payment.recordedByName || '—'],
    ],
  });

  presentPdf(
    doc,
    `9. Comprobante Interno de Pago (${params.receipt?.receiptCode || params.payment.transactionCode})`,
    `Comprobante_${params.receipt?.receiptCode || params.payment.transactionCode}.pdf`
  );
}

// 10. Estado de Cuenta del Paciente
export function generateAccountStatementPdf(params: {
  meta: PdfHeaderMeta;
  finance: any;
}) {
  const { doc, startY } = initPdfDocument({
    ...params.meta,
    documentTitle: '10. Estado de Cuenta del Paciente (Moneda: Bolivianos - Bs)',
  });

  autoTable(doc, {
    startY,
    head: [['Resumen Económico', 'Importe (Bs)']],
    body: [
      ['Precio Inicial Total', `Bs ${params.finance.summary.totalInitialBs}`],
      ['Descuentos Autorizados', `Bs ${params.finance.summary.totalApprovedDiscountsBs}`],
      ['Importe Final', `Bs ${params.finance.summary.finalAmountBs}`],
      ['Total Abonado', `Bs ${params.finance.summary.totalPaidBs}`],
      ['Saldo Pendiente', `Bs ${params.finance.summary.pendingBalanceBs}`],
    ],
  });

  const afterSummary = (doc as any).lastAutoTable.finalY + 6;
  autoTable(doc, {
    startY: afterSummary,
    head: [['Cargo', 'Concepto', 'Sucursal', 'Inicial', 'Desc.', 'Final', 'Pagado', 'Saldo']],
    body: (params.finance.charges || []).map((c: any) => [
      c.chargeCode,
      c.concept,
      c.branchName,
      c.initialAmountBs,
      c.approvedDiscountBs,
      c.finalAmountBs,
      c.paidAmountBs,
      c.pendingBalanceBs,
    ]),
  });

  presentPdf(
    doc,
    '10. Estado de Cuenta del Paciente (Bs)',
    `Estado_Cuenta_${params.meta.patientCode || 'Paciente'}.pdf`
  );
}

// Reporte Administrativo PDF (Atenciones / Pagos / Deudas / Comparativa Sucursales)
export function generateAdminReportPdf(params: {
  clinicName: string;
  title: string;
  headers: string[];
  rows: Array<Array<string | number>>;
  filename: string;
}) {
  const { doc, startY } = initPdfDocument({
    clinicName: params.clinicName,
    branchName: 'Reporte Consolidado',
    documentTitle: params.title,
  });

  autoTable(doc, {
    startY,
    head: [params.headers],
    body: params.rows.length > 0 ? params.rows : [['Sin registros para el filtro seleccionado']],
  });

  presentPdf(doc, params.title, params.filename);
}
