import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { Router } from 'express';
import { db } from '../../db/index.ts';
import {
  branches,
  charges,
  discounts,
  patients,
  paymentAllocations,
  payments,
  receipts,
  users,
} from '../../db/schema.ts';
import { getSourceIp, recordAuditLog } from '../audit.ts';
import {
  type AuthRequest,
  hasBranchAccess,
  hasPatientAccess,
  requireAdmin,
  requireAppUser,
  requireFirebaseToken,
} from '../middleware/auth.ts';

export const financeRouter = Router();

financeRouter.use(requireFirebaseToken, requireAppUser);

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export async function computePatientFinancialSummary(patientId: number) {
  const [chargeRows, paymentRows] = await Promise.all([
    db
      .select({
        charge: charges,
        branchName: branches.tradeName,
      })
      .from(charges)
      .innerJoin(branches, eq(charges.branchId, branches.id))
      .where(eq(charges.patientId, patientId))
      .orderBy(desc(charges.createdAt)),
    db
      .select({
        payment: payments,
        branchName: branches.tradeName,
        recordedByName: users.displayName,
        receipt: receipts,
      })
      .from(payments)
      .innerJoin(branches, eq(payments.branchId, branches.id))
      .innerJoin(users, eq(payments.recordedBy, users.id))
      .leftJoin(receipts, eq(receipts.paymentId, payments.id))
      .where(eq(payments.patientId, patientId))
      .orderBy(desc(payments.createdAt)),
  ]);

  const chargeIds = chargeRows.map((c) => c.charge.id);
  const paymentIds = paymentRows.map((p) => p.payment.id);

  const [discountRows, allocRows] = await Promise.all([
    chargeIds.length > 0
      ? db
          .select({
            discount: discounts,
            requestedByName: users.displayName,
          })
          .from(discounts)
          .innerJoin(users, eq(discounts.requestedBy, users.id))
          .where(inArray(discounts.chargeId, chargeIds))
          .orderBy(desc(discounts.requestedAt))
      : Promise.resolve([]),
    paymentIds.length > 0
      ? db
          .select()
          .from(paymentAllocations)
          .where(inArray(paymentAllocations.paymentId, paymentIds))
      : Promise.resolve([]),
  ]);

  const validPaymentIds = new Set(
    paymentRows.filter((p) => p.payment.status === 'CONFIRMED').map((p) => p.payment.id)
  );

  let totalInitialBs = 0;
  let totalApprovedDiscountsBs = 0;
  let totalPaidBs = 0;

  const enrichedCharges = chargeRows.map((c) => {
    const initial = Number(c.charge.initialAmountBs);
    const chargeDiscounts = discountRows.filter(
      (d) => d.discount.chargeId === c.charge.id
    );
    const approvedDisc = chargeDiscounts
      .filter((d) => d.discount.status === 'APPROVED')
      .reduce((acc, d) => acc + Number(d.discount.approvedAmountBs), 0);

    const paidOnCharge = allocRows
      .filter((a) => a.chargeId === c.charge.id && validPaymentIds.has(a.paymentId))
      .reduce((acc, a) => acc + Number(a.allocatedAmountBs), 0);

    const finalAmount =
      c.charge.status === 'ACTIVE' ? Math.max(0, round2(initial - approvedDisc)) : 0;
    const balance =
      c.charge.status === 'ACTIVE' ? Math.max(0, round2(finalAmount - paidOnCharge)) : 0;

    if (c.charge.status === 'ACTIVE') {
      totalInitialBs = round2(totalInitialBs + initial);
      totalApprovedDiscountsBs = round2(totalApprovedDiscountsBs + approvedDisc);
    }

    return {
      ...c.charge,
      branchName: c.branchName,
      initialAmountBs: round2(initial).toFixed(2),
      approvedDiscountBs: round2(approvedDisc).toFixed(2),
      finalAmountBs: finalAmount.toFixed(2),
      paidAmountBs: round2(paidOnCharge).toFixed(2),
      pendingBalanceBs: balance.toFixed(2),
      discounts: chargeDiscounts.map((d) => ({
        ...d.discount,
        requestedByName: d.requestedByName,
      })),
    };
  });

  totalPaidBs = paymentRows
    .filter((p) => p.payment.status === 'CONFIRMED')
    .reduce((acc, p) => round2(acc + Number(p.payment.amountBs)), 0);

  const finalAmountTotalBs = Math.max(
    0,
    round2(totalInitialBs - totalApprovedDiscountsBs)
  );
  const pendingBalanceTotalBs = Math.max(0, round2(finalAmountTotalBs - totalPaidBs));

  return {
    summary: {
      currency: 'Bs',
      totalInitialBs: totalInitialBs.toFixed(2),
      totalApprovedDiscountsBs: totalApprovedDiscountsBs.toFixed(2),
      finalAmountBs: finalAmountTotalBs.toFixed(2),
      totalPaidBs: totalPaidBs.toFixed(2),
      pendingBalanceBs: pendingBalanceTotalBs.toFixed(2),
    },
    charges: enrichedCharges,
    payments: paymentRows.map((p) => ({
      ...p.payment,
      branchName: p.branchName,
      recordedByName: p.recordedByName,
      receipt: p.receipt,
    })),
  };
}

financeRouter.get('/patients/:id/finance', async (req: AuthRequest, res) => {
  try {
    const patientId = Number(req.params.id);
    if (!(await hasPatientAccess(req.appUser!, patientId))) {
      return res.status(403).json({ error: 'Acceso denegado.' });
    }
    const summary = await computePatientFinancialSummary(patientId);
    return res.json(summary);
  } catch (error) {
    console.error('GET patient finance failed:', error);
    return res.status(500).json({ error: 'Error al calcular estado financiero.' });
  }
});

financeRouter.post('/patients/:id/charges', async (req: AuthRequest, res) => {
  try {
    const patientId = Number(req.params.id);
    if (!(await hasPatientAccess(req.appUser!, patientId))) {
      return res.status(403).json({ error: 'Acceso denegado.' });
    }

    const { branchId, treatmentPlanId, sessionId, concept, initialAmountBs } =
      req.body ?? {};
    const resolvedBranchId = Number(
      branchId || req.appUser!.assignedBranchIds[0]
    );
    if (!resolvedBranchId || !hasBranchAccess(req.appUser!, resolvedBranchId)) {
      return res.status(403).json({ error: 'Sucursal no autorizada.' });
    }

    const amount = round2(Number(initialAmountBs));
    if (!concept || !Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({
        error: 'El concepto y un importe inicial positivo en Bs son obligatorios.',
      });
    }

    const [{ maxId }] = await db
      .select({ maxId: sql<number>`COALESCE(MAX(${charges.id}), 0)` })
      .from(charges);
    const chargeCode = `CRG-${String(Number(maxId) + 1).padStart(6, '0')}`;

    const [created] = await db
      .insert(charges)
      .values({
        chargeCode,
        patientId,
        branchId: resolvedBranchId,
        treatmentPlanId: treatmentPlanId ? Number(treatmentPlanId) : null,
        sessionId: sessionId ? Number(sessionId) : null,
        concept: String(concept).trim(),
        initialAmountBs: amount.toFixed(2),
        status: 'ACTIVE',
        createdBy: req.appUser!.id,
      })
      .returning();

    await recordAuditLog({
      userId: req.appUser!.id,
      branchId: resolvedBranchId,
      action: 'CHARGE_CREATED',
      entityTable: 'charges',
      entityId: created.id,
      sourceIp: getSourceIp(req),
      newData: created,
      reason: 'Registro de cargo administrativo en Bs',
    });

    return res.status(201).json(created);
  } catch (error) {
    console.error('POST charge failed:', error);
    return res.status(500).json({ error: 'No se pudo registrar el cargo.' });
  }
});

// Request Discount (Dentist or Admin)
financeRouter.post('/patients/:id/discounts', async (req: AuthRequest, res) => {
  try {
    const patientId = Number(req.params.id);
    if (!(await hasPatientAccess(req.appUser!, patientId))) {
      return res.status(403).json({ error: 'Acceso denegado.' });
    }

    const { chargeId, discountType, requestedValue, reason } = req.body ?? {};
    const val = round2(Number(requestedValue));
    if (
      !chargeId ||
      (discountType !== 'AMOUNT' && discountType !== 'PERCENT') ||
      !Number.isFinite(val) ||
      val <= 0 ||
      !reason
    ) {
      return res.status(400).json({
        error: 'Cargo, tipo (AMOUNT/PERCENT), valor positivo y motivo son obligatorios.',
      });
    }

    if (discountType === 'PERCENT' && val > 100) {
      return res.status(400).json({ error: 'El porcentaje no puede superar 100%.' });
    }

    const [charge] = await db
      .select()
      .from(charges)
      .where(and(eq(charges.id, Number(chargeId)), eq(charges.patientId, patientId)))
      .limit(1);

    if (!charge || charge.status !== 'ACTIVE') {
      return res.status(404).json({ error: 'Cargo activo no encontrado.' });
    }

    const [created] = await db
      .insert(discounts)
      .values({
        chargeId: charge.id,
        treatmentPlanId: charge.treatmentPlanId,
        discountType,
        requestedValue: val.toFixed(2),
        approvedAmountBs: '0.00',
        reason: String(reason).trim(),
        status: 'PENDING',
        requestedBy: req.appUser!.id,
      })
      .returning();

    await recordAuditLog({
      userId: req.appUser!.id,
      branchId: charge.branchId,
      action: 'DISCOUNT_REQUESTED',
      entityTable: 'discounts',
      entityId: created.id,
      sourceIp: getSourceIp(req),
      newData: created,
      reason: created.reason,
    });

    return res.status(201).json(created);
  } catch (error) {
    console.error('POST discount failed:', error);
    return res.status(500).json({ error: 'Error al solicitar descuento.' });
  }
});

// List pending discounts (Admin sees all; dentist sees for assigned patients)
financeRouter.get('/discounts/pending', requireAdmin, async (_req: AuthRequest, res) => {
  try {
    const rows = await db
      .select({
        discount: discounts,
        chargeConcept: charges.concept,
        chargeCode: charges.chargeCode,
        initialAmountBs: charges.initialAmountBs,
        patientId: patients.id,
        patientCode: patients.patientCode,
        patientName: sql<string>`${patients.firstNames} || ' ' || ${patients.lastNames}`,
        branchName: branches.tradeName,
        requestedByName: users.displayName,
      })
      .from(discounts)
      .innerJoin(charges, eq(discounts.chargeId, charges.id))
      .innerJoin(patients, eq(charges.patientId, patients.id))
      .innerJoin(branches, eq(charges.branchId, branches.id))
      .innerJoin(users, eq(discounts.requestedBy, users.id))
      .where(eq(discounts.status, 'PENDING'))
      .orderBy(desc(discounts.requestedAt));

    return res.json(rows);
  } catch (error) {
    console.error('GET pending discounts failed:', error);
    return res.status(500).json({ error: 'Error al listar descuentos pendientes.' });
  }
});

// Authorize or Reject Discount (STRICTLY ADMIN_GENERAL ONLY)
financeRouter.patch(
  '/discounts/:discountId/authorize',
  requireAdmin,
  async (req: AuthRequest, res) => {
    try {
      const discountId = Number(req.params.discountId);
      const { decision, resolutionNotes } = req.body ?? {};
      if (decision !== 'APPROVED' && decision !== 'REJECTED') {
        return res
          .status(400)
          .json({ error: 'La decisión debe ser APPROVED o REJECTED.' });
      }

      const [disc] = await db
        .select()
        .from(discounts)
        .where(eq(discounts.id, discountId))
        .limit(1);

      if (!disc) {
        return res.status(404).json({ error: 'Solicitud de descuento no encontrada.' });
      }
      if (disc.status !== 'PENDING') {
        return res
          .status(409)
          .json({ error: 'Esta solicitud de descuento ya fue resuelta.' });
      }

      const [charge] = await db
        .select()
        .from(charges)
        .where(eq(charges.id, disc.chargeId))
        .limit(1);
      if (!charge) {
        return res.status(404).json({ error: 'Cargo asociado no encontrado.' });
      }

      let approvedAmount = 0;
      if (decision === 'APPROVED') {
        const chargeInitial = Number(charge.initialAmountBs);
        const val = Number(disc.requestedValue);
        approvedAmount =
          disc.discountType === 'PERCENT'
            ? round2((chargeInitial * val) / 100)
            : round2(val);
        approvedAmount = Math.min(chargeInitial, Math.max(0, approvedAmount));
      }

      const [updated] = await db
        .update(discounts)
        .set({
          status: decision,
          approvedAmountBs: approvedAmount.toFixed(2),
          approvedBy: req.appUser!.id,
          resolutionNotes: resolutionNotes?.trim() || null,
          resolvedAt: new Date(),
        })
        .where(eq(discounts.id, discountId))
        .returning();

      await recordAuditLog({
        userId: req.appUser!.id,
        branchId: charge.branchId,
        action:
          decision === 'APPROVED' ? 'DISCOUNT_APPROVED' : 'DISCOUNT_REJECTED',
        entityTable: 'discounts',
        entityId: discountId,
        sourceIp: getSourceIp(req),
        previousData: { status: disc.status },
        newData: { status: decision, approvedAmountBs: updated.approvedAmountBs },
        reason: resolutionNotes?.trim() || disc.reason,
      });

      return res.json(updated);
    } catch (error) {
      console.error('PATCH discount authorize failed:', error);
      return res.status(500).json({ error: 'No se pudo resolver el descuento.' });
    }
  }
);

// Record partial or full payment in Bs + create non-fiscal receipt
financeRouter.post('/patients/:id/payments', async (req: AuthRequest, res) => {
  try {
    const patientId = Number(req.params.id);
    if (!(await hasPatientAccess(req.appUser!, patientId))) {
      return res.status(403).json({ error: 'Acceso denegado.' });
    }

    const { branchId, chargeId, amountBs, method, observations, paymentDate, paymentTime } =
      req.body ?? {};
    const resolvedBranchId = Number(
      branchId || req.appUser!.assignedBranchIds[0]
    );
    if (!resolvedBranchId || !hasBranchAccess(req.appUser!, resolvedBranchId)) {
      return res.status(403).json({ error: 'Sucursal no autorizada.' });
    }

    const amount = round2(Number(amountBs));
    const validMethods = ['CASH', 'BANK_TRANSFER', 'QR', 'OTHER'];
    if (!Number.isFinite(amount) || amount <= 0 || !validMethods.includes(method)) {
      return res.status(400).json({
        error: 'Importe positivo en Bs y método de pago válido son obligatorios.',
      });
    }

    const [patientRow] = await db
      .select()
      .from(patients)
      .where(eq(patients.id, patientId))
      .limit(1);
    if (!patientRow) {
      return res.status(404).json({ error: 'Paciente no encontrado.' });
    }

    const currentFin = await computePatientFinancialSummary(patientId);
    const currentTotalPending = Number(currentFin.summary.pendingBalanceBs);
    if (currentTotalPending <= 0) {
      return res.status(400).json({
        error: 'El paciente no mantiene saldo pendiente para abonar.',
      });
    }
    if (amount > currentTotalPending) {
      return res.status(400).json({
        error: `El importe (${amount.toFixed(2)} Bs) supera el saldo pendiente actual (${currentTotalPending.toFixed(2)} Bs).`,
      });
    }

    const now = new Date();
    const pDate = paymentDate || now.toISOString().slice(0, 10);
    const pTime = paymentTime || now.toISOString().slice(11, 19);

    const created = await db.transaction(async (tx) => {
      const [{ maxPayId }] = await tx
        .select({ maxPayId: sql<number>`COALESCE(MAX(${payments.id}), 0)` })
        .from(payments);
      const transactionCode = `PAG-${String(Number(maxPayId) + 1).padStart(6, '0')}`;

      const [payment] = await tx
        .insert(payments)
        .values({
          transactionCode,
          patientId,
          branchId: resolvedBranchId,
          recordedBy: req.appUser!.id,
          paymentDate: String(pDate),
          paymentTime: String(pTime),
          amountBs: amount.toFixed(2),
          method,
          observations: observations?.trim() || null,
          status: 'CONFIRMED',
        })
        .returning();

      // Allocate across specified charge first, then oldest active charges with remaining balance
      let remainingToAllocate = amount;
      const orderedCharges = [...currentFin.charges].filter(
        (c) => c.status === 'ACTIVE' && Number(c.pendingBalanceBs) > 0
      );
      if (chargeId) {
        orderedCharges.sort((a, b) =>
          a.id === Number(chargeId) ? -1 : b.id === Number(chargeId) ? 1 : 0
        );
      }

      const conceptParts: string[] = [];
      for (const ch of orderedCharges) {
        if (remainingToAllocate <= 0) break;
        const chBalance = Number(ch.pendingBalanceBs);
        const alloc = Math.min(remainingToAllocate, chBalance);
        if (alloc > 0) {
          await tx.insert(paymentAllocations).values({
            paymentId: payment.id,
            chargeId: ch.id,
            allocatedAmountBs: round2(alloc).toFixed(2),
          });
          conceptParts.push(ch.concept);
          remainingToAllocate = round2(remainingToAllocate - alloc);
        }
      }

      const newPendingBalance = Math.max(0, round2(currentTotalPending - amount));

      const [{ maxRecId }] = await tx
        .select({ maxRecId: sql<number>`COALESCE(MAX(${receipts.id}), 0)` })
        .from(receipts);
      const receiptCode = `CMP-${String(Number(maxRecId) + 1).padStart(6, '0')}`;

      const [receipt] = await tx
        .insert(receipts)
        .values({
          receiptCode,
          paymentId: payment.id,
          branchId: resolvedBranchId,
          issuedBy: req.appUser!.id,
          patientSnapshotName: `${patientRow.firstNames} ${patientRow.lastNames}`,
          concept: conceptParts.join(' · ') || 'Abono a cuenta odontológica',
          amountBs: amount.toFixed(2),
          pendingBalanceBs: newPendingBalance.toFixed(2),
          nonFiscalLegend:
            'COMPROBANTE INTERNO DE PAGO — NO VÁLIDO COMO FACTURA FISCAL',
        })
        .returning();

      await recordAuditLog(
        {
          userId: req.appUser!.id,
          branchId: resolvedBranchId,
          action: 'PAYMENT_RECORDED',
          entityTable: 'payments',
          entityId: payment.id,
          sourceIp: getSourceIp(req),
          newData: {
            transactionCode: payment.transactionCode,
            receiptCode: receipt.receiptCode,
            amountBs: payment.amountBs,
            method: payment.method,
            newPendingBalance: newPendingBalance.toFixed(2),
          },
          reason: 'Registro de abono/pago en bolivianos',
        },
        tx
      );

      return { payment, receipt, newPendingBalance: newPendingBalance.toFixed(2) };
    });

    return res.status(201).json(created);
  } catch (error) {
    console.error('POST payment failed:', error);
    return res.status(500).json({ error: 'No se pudo registrar el pago.' });
  }
});

// Audited Reversal (NEVER delete confirmed payments)
financeRouter.post(
  '/payments/:paymentId/reverse',
  requireAdmin,
  async (req: AuthRequest, res) => {
    try {
      const paymentId = Number(req.params.paymentId);
      const { reversalReason } = req.body ?? {};
      if (!reversalReason || String(reversalReason).trim().length < 5) {
        return res.status(400).json({
          error:
            'Debe indicar un motivo detallado (mínimo 5 caracteres) para anular/reversar un movimiento confirmado.',
        });
      }

      const [existing] = await db
        .select()
        .from(payments)
        .where(eq(payments.id, paymentId))
        .limit(1);

      if (!existing) {
        return res.status(404).json({ error: 'Movimiento de pago no encontrado.' });
      }
      if (existing.status === 'REVERSED') {
        return res.status(409).json({ error: 'Este pago ya fue anulado previamente.' });
      }

      const [reversed] = await db
        .update(payments)
        .set({
          status: 'REVERSED',
          reversalReason: String(reversalReason).trim(),
          reversedBy: req.appUser!.id,
          reversedAt: new Date(),
        })
        .where(eq(payments.id, paymentId))
        .returning();

      await recordAuditLog({
        userId: req.appUser!.id,
        branchId: existing.branchId,
        action: 'PAYMENT_REVERSED',
        entityTable: 'payments',
        entityId: paymentId,
        sourceIp: getSourceIp(req),
        previousData: { status: existing.status, amountBs: existing.amountBs },
        newData: { status: 'REVERSED', reversalReason: reversed.reversalReason },
        reason: reversed.reversalReason!,
      });

      return res.json(reversed);
    } catch (error) {
      console.error('POST payment reverse failed:', error);
      return res.status(500).json({ error: 'No se pudo reversar el pago.' });
    }
  }
);

// Prevent physical deletion of payments
financeRouter.delete('/payments/:paymentId', requireAppUser, (_req, res) => {
  return res.status(403).json({
    error:
      'Los movimientos financieros confirmados no pueden eliminarse. Utilice una anulación/reverso auditado.',
  });
});
