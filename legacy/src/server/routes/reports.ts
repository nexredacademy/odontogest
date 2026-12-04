import { and, eq, inArray } from 'drizzle-orm';
import { Router } from 'express';
import { db } from '../../db/index.ts';
import {
  branches,
  charges,
  clinicalSessions,
  discounts,
  patientAssignments,
  patients,
  payments,
  professionals,
  treatmentPlans,
} from '../../db/schema.ts';
import {
  type AuthRequest,
  requireAppUser,
  requireFirebaseToken,
} from '../middleware/auth.ts';
import { round2 } from './finance.ts';

export const reportsRouter = Router();

reportsRouter.use(requireFirebaseToken, requireAppUser);

reportsRouter.get('/dashboard', async (req: AuthRequest, res) => {
  try {
    const {
      startDate,
      endDate,
      branchId,
      professionalId,
      patientId,
      treatmentStatus,
      paymentMethod,
    } = req.query;

    const isAdmin = req.appUser!.roleCode === 'ADMIN_GENERAL';
    const selfProfId = req.appUser!.professionalId;

    // Dentist scope: only their assigned patients and their own professionalId
    let scopedPatientIds: Set<number> | null = null;
    if (!isAdmin) {
      if (!selfProfId) {
        return res.json({
          kpis: {
            totalPatients: 0,
            newPatients: 0,
            totalSessions: 0,
            activePlans: 0,
            completedPlans: 0,
            totalIncomeBs: '0.00',
            totalDiscountsBs: '0.00',
            pendingAccountsCount: 0,
            totalReceivableBs: '0.00',
          },
          byBranch: [],
          byProfessional: [],
          sessions: [],
          payments: [],
          debts: [],
        });
      }
      const assigned = await db
        .select({ patientId: patientAssignments.patientId })
        .from(patientAssignments)
        .where(
          and(
            eq(patientAssignments.professionalId, selfProfId),
            eq(patientAssignments.status, 'ACTIVE')
          )
        );
      scopedPatientIds = new Set(assigned.map((a) => a.patientId));
    }

    const branchFilter = branchId ? Number(branchId) : null;
    const profFilter = isAdmin
      ? professionalId
        ? Number(professionalId)
        : null
      : selfProfId;
    const patientFilter = patientId ? Number(patientId) : null;
    const sDate = startDate ? String(startDate) : null;
    const eDate = endDate ? String(endDate) : null;

    const [
      allBranches,
      allProfs,
      allPatients,
      allPlans,
      allSessions,
      allCharges,
      allDiscounts,
      allPayments,
    ] = await Promise.all([
      db.select().from(branches),
      db.select().from(professionals),
      db.select().from(patients),
      db.select().from(treatmentPlans),
      db.select().from(clinicalSessions),
      db.select().from(charges),
      db.select().from(discounts),
      db.select().from(payments),
    ]);

    const branchMap = new Map(allBranches.map((b) => [b.id, b]));
    const profMap = new Map(allProfs.map((p) => [p.id, p]));
    const patientMap = new Map(allPatients.map((p) => [p.id, p]));

    const matchPatientScope = (pId: number) => {
      if (patientFilter && pId !== patientFilter) return false;
      if (scopedPatientIds && !scopedPatientIds.has(pId)) return false;
      return true;
    };

    const inDateRange = (isoOrDate: string | Date) => {
      const d =
        isoOrDate instanceof Date
          ? isoOrDate.toISOString().slice(0, 10)
          : String(isoOrDate).slice(0, 10);
      if (sDate && d < sDate) return false;
      if (eDate && d > eDate) return false;
      return true;
    };

    const filteredPatients = allPatients.filter((p) => {
      if (!matchPatientScope(p.id)) return false;
      if (branchFilter && p.primaryBranchId !== branchFilter) return false;
      return true;
    });

    const newPatientsCount = filteredPatients.filter((p) =>
      inDateRange(p.registeredAt)
    ).length;

    const filteredSessions = allSessions.filter((s) => {
      if (!matchPatientScope(s.patientId)) return false;
      if (branchFilter && s.branchId !== branchFilter) return false;
      if (profFilter && s.professionalId !== profFilter) return false;
      if (!inDateRange(s.sessionDate)) return false;
      return true;
    });

    const filteredPlans = allPlans.filter((pl) => {
      if (!matchPatientScope(pl.patientId)) return false;
      if (branchFilter && pl.branchId !== branchFilter) return false;
      if (profFilter && pl.professionalId !== profFilter) return false;
      if (treatmentStatus && pl.status !== String(treatmentStatus)) return false;
      return true;
    });

    const activePlansCount = filteredPlans.filter((p) =>
      ['PROPOSED', 'PENDING_APPROVAL', 'APPROVED', 'IN_TREATMENT'].includes(p.status)
    ).length;
    const completedPlansCount = filteredPlans.filter(
      (p) => p.status === 'COMPLETED'
    ).length;

    const filteredPayments = allPayments.filter((pay) => {
      if (pay.status !== 'CONFIRMED') return false;
      if (!matchPatientScope(pay.patientId)) return false;
      if (branchFilter && pay.branchId !== branchFilter) return false;
      if (paymentMethod && pay.method !== String(paymentMethod)) return false;
      if (!inDateRange(pay.paymentDate)) return false;
      return true;
    });

    const totalIncomeBs = filteredPayments.reduce(
      (acc, p) => round2(acc + Number(p.amountBs)),
      0
    );

    const activeCharges = allCharges.filter((c) => {
      if (c.status !== 'ACTIVE') return false;
      if (!matchPatientScope(c.patientId)) return false;
      if (branchFilter && c.branchId !== branchFilter) return false;
      return true;
    });

    const activeChargeIds = new Set(activeCharges.map((c) => c.id));
    const approvedDiscounts = allDiscounts.filter(
      (d) =>
        d.status === 'APPROVED' &&
        activeChargeIds.has(d.chargeId) &&
        (!d.resolvedAt || inDateRange(d.resolvedAt))
    );

    const totalDiscountsBs = approvedDiscounts.reduce(
      (acc, d) => round2(acc + Number(d.approvedAmountBs)),
      0
    );

    // Patient-level receivables
    const debts: Array<{
      patientId: number;
      patientCode: string;
      patientName: string;
      branchName: string;
      finalChargesBs: string;
      paidBs: string;
      pendingBalanceBs: string;
    }> = [];

    for (const pt of filteredPatients) {
      const ptCharges = allCharges.filter(
        (c) => c.patientId === pt.id && c.status === 'ACTIVE'
      );
      const ptChargeIds = new Set(ptCharges.map((c) => c.id));
      const ptInitial = ptCharges.reduce((s, c) => s + Number(c.initialAmountBs), 0);
      const ptDisc = allDiscounts
        .filter((d) => d.status === 'APPROVED' && ptChargeIds.has(d.chargeId))
        .reduce((s, d) => s + Number(d.approvedAmountBs), 0);
      const ptPaid = allPayments
        .filter((p) => p.patientId === pt.id && p.status === 'CONFIRMED')
        .reduce((s, p) => s + Number(p.amountBs), 0);

      const finalCh = Math.max(0, round2(ptInitial - ptDisc));
      const balance = Math.max(0, round2(finalCh - ptPaid));
      if (balance > 0) {
        debts.push({
          patientId: pt.id,
          patientCode: pt.patientCode,
          patientName: `${pt.firstNames} ${pt.lastNames}`,
          branchName: branchMap.get(pt.primaryBranchId)?.tradeName || '—',
          finalChargesBs: finalCh.toFixed(2),
          paidBs: round2(ptPaid).toFixed(2),
          pendingBalanceBs: balance.toFixed(2),
        });
      }
    }

    const totalReceivableBs = debts.reduce(
      (acc, d) => round2(acc + Number(d.pendingBalanceBs)),
      0
    );

    // Breakdown by branch
    const byBranch = allBranches
      .filter((b) => (branchFilter ? b.id === branchFilter : true))
      .map((b) => {
        const bSessions = filteredSessions.filter((s) => s.branchId === b.id).length;
        const bIncome = filteredPayments
          .filter((p) => p.branchId === b.id)
          .reduce((acc, p) => round2(acc + Number(p.amountBs)), 0);
        const bPatients = filteredPatients.filter(
          (p) => p.primaryBranchId === b.id
        ).length;
        return {
          branchId: b.id,
          internalCode: b.internalCode,
          tradeName: b.tradeName,
          city: b.city,
          isActive: b.isActive,
          patientsCount: bPatients,
          sessionsCount: bSessions,
          incomeBs: bIncome.toFixed(2),
        };
      });

    // Breakdown by professional
    const byProfessional = allProfs
      .filter((pr) => (profFilter ? pr.id === profFilter : true))
      .map((pr) => {
        const prSessions = filteredSessions.filter(
          (s) => s.professionalId === pr.id
        ).length;
        const prPlans = filteredPlans.filter((pl) => pl.professionalId === pr.id).length;
        return {
          professionalId: pr.id,
          fullName: pr.fullName,
          specialty: pr.specialty,
          sessionsCount: prSessions,
          plansCount: prPlans,
        };
      });

    return res.json({
      kpis: {
        totalPatients: filteredPatients.length,
        newPatients: newPatientsCount,
        totalSessions: filteredSessions.length,
        activePlans: activePlansCount,
        completedPlans: completedPlansCount,
        totalIncomeBs: totalIncomeBs.toFixed(2),
        totalDiscountsBs: totalDiscountsBs.toFixed(2),
        pendingAccountsCount: debts.length,
        totalReceivableBs: totalReceivableBs.toFixed(2),
      },
      byBranch,
      byProfessional,
      sessions: filteredSessions.slice(0, 100).map((s) => ({
        id: s.id,
        sessionCode: s.sessionCode,
        sessionDate: s.sessionDate,
        startTime: s.startTime,
        patientCode: patientMap.get(s.patientId)?.patientCode || '—',
        patientName: patientMap.get(s.patientId)
          ? `${patientMap.get(s.patientId)!.firstNames} ${patientMap.get(s.patientId)!.lastNames}`
          : '—',
        branchName: branchMap.get(s.branchId)?.tradeName || '—',
        professionalName: profMap.get(s.professionalId)?.fullName || '—',
        clinicalDescription: s.clinicalDescription,
      })),
      payments: filteredPayments.slice(0, 100).map((p) => ({
        id: p.id,
        transactionCode: p.transactionCode,
        paymentDate: p.paymentDate,
        paymentTime: p.paymentTime,
        patientCode: patientMap.get(p.patientId)?.patientCode || '—',
        patientName: patientMap.get(p.patientId)
          ? `${patientMap.get(p.patientId)!.firstNames} ${patientMap.get(p.patientId)!.lastNames}`
          : '—',
        branchName: branchMap.get(p.branchId)?.tradeName || '—',
        method: p.method,
        amountBs: Number(p.amountBs).toFixed(2),
      })),
      debts,
    });
  } catch (error) {
    console.error('GET /api/reports/dashboard failed:', error);
    return res.status(500).json({ error: 'Error al generar reportes y estadísticas.' });
  }
});
