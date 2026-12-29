import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth, getBusinessDate } from "@/lib/auth";
import { getDb, newId, nowIso } from "@/lib/db";
import { logAudit } from "@/lib/audit";
import { ensureDailySession, getDailyRecap } from "@/lib/daily-session";

function shiftDateDaysAgo(days: number): string {
  const d = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  return getBusinessDate(d.toISOString());
}

export async function GET(req: NextRequest) {
  const { user, errorResponse } = await requireAuth();
  if (errorResponse || !user) return errorResponse;

  const { searchParams } = new URL(req.url);
  const scope = searchParams.get("scope") || "mine";
  const today = getBusinessDate();
  const startDate = searchParams.get("startDate") || shiftDateDaysAgo(30);
  const endDate = searchParams.get("endDate") || today;

  const db = await getDb();
  const openShift = await ensureDailySession(db, user, {
    ensureForUser: user.role === "KASIR" || user.role === "OWNER",
  });

  if (scope === "all" && user.role === "OWNER") {
    const { results: shifts } = await db
      .prepare(
        `SELECT s.*, u.full_name as cashier_name
         FROM shifts s
         JOIN users u ON u.id = s.cashier_id
         WHERE s.branch_id = ?
         ORDER BY s.opened_at DESC
         LIMIT 50`
      )
      .bind(user.branchId)
      .all();
    const dailyRecap = await getDailyRecap(db, user.branchId, { startDate, endDate });
    return NextResponse.json({ shifts, dailyRecap, todayDate: today });
  }

  const [recentShiftsRes, dailyRecap] = await Promise.all([
    db
      .prepare(
        `SELECT id, branch_id, cashier_id, status, opening_cash, expected_cash,
                actual_cash, cash_variance, variance_note, opened_at, closed_at
         FROM shifts
         WHERE branch_id = ? AND cashier_id = ?
         ORDER BY opened_at DESC
         LIMIT 10`
      )
      .bind(user.branchId, user.id)
      .all(),
    getDailyRecap(db, user.branchId, {
      startDate,
      endDate,
      cashierId: user.role === "KASIR" ? user.id : undefined,
    }),
  ]);

  let cashMovements: unknown[] = [];
  if (openShift) {
    const movRes = await db
      .prepare(`SELECT id, type, amount, note, created_at FROM cash_movements WHERE shift_id = ? ORDER BY created_at DESC`)
      .bind(openShift.id)
      .all();
    cashMovements = movRes.results;
  }

  const todayRecap = dailyRecap.find((r) => r.date === today) ?? {
    date: today,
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
    status: "BERJALAN" as const,
  };

  return NextResponse.json({
    openShift: openShift ?? null,
    todayDate: today,
    todayRecap,
    dailyRecap,
    cashMovements,
    recentShifts: recentShiftsRes.results,
  });
}

const openShiftSchema = z.object({
  openingCash: z.number().int().min(0).default(0),
});

export async function POST(req: NextRequest) {
  const { user, errorResponse } = await requireAuth(["KASIR", "OWNER"]);
  if (errorResponse || !user) return errorResponse;

  const body = await req.json().catch(() => ({}));
  const parsed = openShiftSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "Data sesi tidak valid" },
      { status: 400 }
    );
  }

  const db = await getDb();
  const active = await ensureDailySession(db, user, { ensureForUser: true });
  if (active) {
    return NextResponse.json(
      { id: active.id, openingCash: active.opening_cash, openedAt: active.opened_at },
      { status: 200 }
    );
  }

  const id = newId("shf");
  const now = nowIso();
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
    newValues: { openingCash: 0 },
  });

  return NextResponse.json({ id, openingCash: 0, openedAt: now }, { status: 201 });
}
