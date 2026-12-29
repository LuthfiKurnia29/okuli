import { getBusinessDate, SessionUser } from "@/lib/auth";
import { D1Database, newId, nowIso } from "@/lib/db";
import { logAudit } from "@/lib/audit";

export interface ActiveShift {
  id: string;
  branch_id: string;
  cashier_id: string;
  status: string;
  opening_cash: number;
  opened_at: string;
}

export interface DailyRecapRow {
  date: string;
  transactionCount: number;
  cashSales: number;
  qrisSales: number;
  cardSales: number;
  grossSales: number;
  cashIn: number;
  totalIncome: number;
  cashOut: number;
  totalRefunds: number;
  totalExpense: number;
  netBalance: number;
  status: "BERJALAN" | "TERTUTUP_OTOMATIS";
}

/**
 * Finalizes any OPEN shift from a previous business day (Asia/Jakarta) automatically,
 * then ensures the current user has an active session for today with opening_cash = 0.
 * Cashiers go straight to POS without any modal awal prompt.
 */
export async function ensureDailySession(
  db: D1Database,
  user: SessionUser,
  options?: { ensureForUser?: boolean }
): Promise<ActiveShift | null> {
  const ensureForUser = options?.ensureForUser ?? true;
  const today = getBusinessDate();
  const now = nowIso();

  // 1. Auto-close any OPEN shifts from previous days in this branch
  const { results: staleShifts } = await db
    .prepare(
      `SELECT id, branch_id, cashier_id, opening_cash, opened_at
       FROM shifts
       WHERE branch_id = ? AND status = 'OPEN'
         AND date(datetime(opened_at, '+7 hours')) < ?`
    )
    .bind(user.branchId, today)
    .all<{
      id: string;
      branch_id: string;
      cashier_id: string;
      opening_cash: number;
      opened_at: string;
    }>();

  for (const stale of staleShifts) {
    const [cashSalesRow, cashRefundsRow, cashInRow, cashOutRow] = await Promise.all([
      db
        .prepare(
          `SELECT COALESCE(SUM(p.amount), 0) as total
           FROM payments p
           JOIN transactions t ON t.id = p.transaction_id
           WHERE t.shift_id = ? AND p.method = 'CASH'
             AND t.status IN ('COMPLETED','PARTIALLY_REFUNDED','REFUNDED','VOIDED')`
        )
        .bind(stale.id)
        .first<{ total: number }>(),
      db
        .prepare(
          `SELECT COALESCE(SUM(total_refund_amount), 0) as total
           FROM refunds
           WHERE shift_id = ? AND status = 'APPROVED' AND refund_method = 'CASH'`
        )
        .bind(stale.id)
        .first<{ total: number }>(),
      db
        .prepare(
          `SELECT COALESCE(SUM(amount), 0) as total
           FROM cash_movements WHERE shift_id = ? AND type = 'CASH_IN'`
        )
        .bind(stale.id)
        .first<{ total: number }>(),
      db
        .prepare(
          `SELECT COALESCE(SUM(amount), 0) as total
           FROM cash_movements WHERE shift_id = ? AND type = 'CASH_OUT'`
        )
        .bind(stale.id)
        .first<{ total: number }>(),
    ]);

    const cashSales = cashSalesRow?.total ?? 0;
    const cashRefunds = cashRefundsRow?.total ?? 0;
    const cashIn = cashInRow?.total ?? 0;
    const cashOut = cashOutRow?.total ?? 0;
    const expectedCash = stale.opening_cash + cashSales - cashRefunds + cashIn - cashOut;

    const updateRes = await db
      .prepare(
        `UPDATE shifts SET
          status = 'CLOSED',
          expected_cash = ?,
          actual_cash = ?,
          cash_variance = 0,
          variance_note = 'Rekap otomatis pergantian hari',
          closed_at = ?,
          updated_at = ?
        WHERE id = ? AND status = 'OPEN'`
      )
      .bind(expectedCash, expectedCash, now, now, stale.id)
      .run();

    if ((updateRes.meta?.changes ?? 0) > 0) {
      await logAudit(db, {
        branchId: user.branchId,
        actorId: user.id,
        action: "SHIFT_AUTO_CLOSED",
        entityType: "SHIFT",
        entityId: stale.id,
        newValues: {
          businessDate: getBusinessDate(stale.opened_at),
          openingCash: stale.opening_cash,
          cashSales,
          cashRefunds,
          cashIn,
          cashOut,
          expectedCash,
          reason: "Rekap otomatis pergantian hari",
        },
      });
    }
  }

  if (!ensureForUser) {
    return null;
  }

  // 2. Check if user already has an OPEN shift for today
  const existing = await db
    .prepare(
      `SELECT id, branch_id, cashier_id, status, opening_cash, opened_at
       FROM shifts
       WHERE branch_id = ? AND cashier_id = ? AND status = 'OPEN'
         AND date(datetime(opened_at, '+7 hours')) = ?
       ORDER BY opened_at DESC LIMIT 1`
    )
    .bind(user.branchId, user.id, today)
    .first<ActiveShift>();

  if (existing) {
    return existing;
  }

  // 3. Auto-create today's cashier session with opening_cash = 0
  const id = newId("shf");
  await db
    .prepare(
      `INSERT INTO shifts (
        id, branch_id, cashier_id, status, opening_cash, opened_at, created_at, updated_at
      ) VALUES (?, ?, ?, 'OPEN', 0, ?, ?, ?)`
    )
    .bind(id, user.branchId, user.id, now, now, now)
    .run();

  await logAudit(db, {
    branchId: user.branchId,
    actorId: user.id,
    action: "SHIFT_AUTO_OPENED",
    entityType: "SHIFT",
    entityId: id,
    newValues: { businessDate: today, openingCash: 0 },
  });

  return {
    id,
    branch_id: user.branchId,
    cashier_id: user.id,
    status: "OPEN",
    opening_cash: 0,
    opened_at: now,
  };
}

/**
 * Computes automatic daily recap of income (pemasukan) and expenses (pengeluaran)
 * grouped by Asia/Jakarta business date (YYYY-MM-DD).
 *
 * Pemasukan  = Penjualan (CASH + QRIS + CARD) + Kas Masuk (CASH_IN)
 * Pengeluaran = Kas Keluar (CASH_OUT) + Void/Refund Disetujui (APPROVED)
 * Saldo Bersih = Total Pemasukan - Total Pengeluaran
 */
export async function getDailyRecap(
  db: D1Database,
  branchId: string,
  filters: {
    startDate: string;
    endDate: string;
    cashierId?: string;
    paymentMethod?: string;
    categoryId?: string;
  }
): Promise<DailyRecapRow[]> {
  const { startDate, endDate, cashierId, paymentMethod, categoryId } = filters;
  const today = getBusinessDate();

  // Sales per day
  const trxWhere = [
    "t.branch_id = ?",
    "t.status IN ('COMPLETED','PARTIALLY_REFUNDED','REFUNDED','VOIDED')",
    "date(datetime(t.completed_at, '+7 hours')) >= ?",
    "date(datetime(t.completed_at, '+7 hours')) <= ?",
  ];
  const trxParams: string[] = [branchId, startDate, endDate];
  if (cashierId) {
    trxWhere.push("t.cashier_id = ?");
    trxParams.push(cashierId);
  }
  if (paymentMethod) {
    trxWhere.push("p.method = ?");
    trxParams.push(paymentMethod);
  }
  if (categoryId) {
    trxWhere.push(
      "EXISTS (SELECT 1 FROM transaction_items ti JOIN products pr ON pr.id = ti.product_id WHERE ti.transaction_id = t.id AND pr.category_id = ?)"
    );
    trxParams.push(categoryId);
  }

  const { results: salesRows } = await db
    .prepare(
      `SELECT date(datetime(t.completed_at, '+7 hours')) as business_date,
              COUNT(DISTINCT t.id) as trx_count,
              COALESCE(SUM(CASE WHEN p.method = 'CASH' THEN t.total_amount ELSE 0 END), 0) as cash_sales,
              COALESCE(SUM(CASE WHEN p.method = 'QRIS' THEN t.total_amount ELSE 0 END), 0) as qris_sales,
              COALESCE(SUM(CASE WHEN p.method = 'CARD' THEN t.total_amount ELSE 0 END), 0) as card_sales,
              COALESCE(SUM(t.total_amount), 0) as gross_sales
       FROM transactions t
       LEFT JOIN payments p ON p.transaction_id = t.id
       WHERE ${trxWhere.join(" AND ")}
       GROUP BY business_date`
    )
    .bind(...trxParams)
    .all<{
      business_date: string;
      trx_count: number;
      cash_sales: number;
      qris_sales: number;
      card_sales: number;
      gross_sales: number;
    }>();

  // Manual cash movements per day (CASH_IN = pemasukan, CASH_OUT = pengeluaran)
  const cmWhere = [
    "s.branch_id = ?",
    "date(datetime(cm.created_at, '+7 hours')) >= ?",
    "date(datetime(cm.created_at, '+7 hours')) <= ?",
  ];
  const cmParams: string[] = [branchId, startDate, endDate];
  if (cashierId) {
    cmWhere.push("s.cashier_id = ?");
    cmParams.push(cashierId);
  }

  const { results: cmRows } =
    paymentMethod && paymentMethod !== "CASH"
      ? { results: [] as Array<{ business_date: string; cash_in: number; cash_out: number }> }
      : await db
          .prepare(
            `SELECT date(datetime(cm.created_at, '+7 hours')) as business_date,
                    COALESCE(SUM(CASE WHEN cm.type = 'CASH_IN' THEN cm.amount ELSE 0 END), 0) as cash_in,
                    COALESCE(SUM(CASE WHEN cm.type = 'CASH_OUT' THEN cm.amount ELSE 0 END), 0) as cash_out
             FROM cash_movements cm
             JOIN shifts s ON s.id = cm.shift_id
             WHERE ${cmWhere.join(" AND ")}
             GROUP BY business_date`
          )
          .bind(...cmParams)
          .all<{ business_date: string; cash_in: number; cash_out: number }>();

  // Approved refunds per day
  const refWhere = [
    "t.branch_id = ?",
    "r.status = 'APPROVED'",
    "r.business_date >= ?",
    "r.business_date <= ?",
  ];
  const refParams: string[] = [branchId, startDate, endDate];
  if (cashierId) {
    refWhere.push("t.cashier_id = ?");
    refParams.push(cashierId);
  }
  if (paymentMethod) {
    refWhere.push("r.refund_method = ?");
    refParams.push(paymentMethod);
  }

  const { results: refRows } = await db
    .prepare(
      `SELECT r.business_date,
              COALESCE(SUM(r.total_refund_amount), 0) as total_refunds
       FROM refunds r
       JOIN transactions t ON t.id = r.transaction_id
       WHERE ${refWhere.join(" AND ")}
       GROUP BY r.business_date`
    )
    .bind(...refParams)
    .all<{ business_date: string; total_refunds: number }>();

  const byDate = new Map<string, DailyRecapRow>();

  const ensureDate = (date: string): DailyRecapRow => {
    let row = byDate.get(date);
    if (!row) {
      row = {
        date,
        transactionCount: 0,
        cashSales: 0,
        qrisSales: 0,
        cardSales: 0,
        grossSales: 0,
        cashIn: 0,
        totalIncome: 0,
        cashOut: 0,
        totalRefunds: 0,
        totalExpense: 0,
        netBalance: 0,
        status: date === today ? "BERJALAN" : "TERTUTUP_OTOMATIS",
      };
      byDate.set(date, row);
    }
    return row;
  };

  for (const s of salesRows) {
    const row = ensureDate(s.business_date);
    row.transactionCount = Number(s.trx_count || 0);
    row.cashSales = Number(s.cash_sales || 0);
    row.qrisSales = Number(s.qris_sales || 0);
    row.cardSales = Number(s.card_sales || 0);
    row.grossSales = Number(s.gross_sales || 0);
  }

  for (const m of cmRows) {
    const row = ensureDate(m.business_date);
    row.cashIn = Number(m.cash_in || 0);
    row.cashOut = Number(m.cash_out || 0);
  }

  for (const r of refRows) {
    const row = ensureDate(r.business_date);
    row.totalRefunds = Number(r.total_refunds || 0);
  }

  const rows = Array.from(byDate.values()).map((r) => {
    const totalIncome = r.grossSales + r.cashIn;
    const totalExpense = r.cashOut + r.totalRefunds;
    return {
      ...r,
      totalIncome,
      totalExpense,
      netBalance: totalIncome - totalExpense,
    };
  });

  rows.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  return rows;
}
