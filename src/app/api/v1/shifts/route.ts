import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { getDb, newId, nowIso } from "@/lib/db";
import { logAudit } from "@/lib/audit";

export async function GET(req: NextRequest) {
  const { user, errorResponse } = await requireAuth();
  if (errorResponse || !user) return errorResponse;

  const { searchParams } = new URL(req.url);
  const scope = searchParams.get("scope") || "mine";

  const db = await getDb();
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
    return NextResponse.json({ shifts });
  }

  const [openShift, recentShiftsRes] = await Promise.all([
    db
      .prepare(
        `SELECT id, branch_id, cashier_id, status, opening_cash, opened_at
         FROM shifts
         WHERE branch_id = ? AND cashier_id = ? AND status = 'OPEN'
         ORDER BY opened_at DESC LIMIT 1`
      )
      .bind(user.branchId, user.id)
      .first<{
        id: string;
        branch_id: string;
        cashier_id: string;
        status: string;
        opening_cash: number;
        opened_at: string;
      }>(),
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
  ]);

  let cashMovements: unknown[] = [];
  if (openShift) {
    const movRes = await db
      .prepare(`SELECT id, type, amount, note, created_at FROM cash_movements WHERE shift_id = ? ORDER BY created_at DESC`)
      .bind(openShift.id)
      .all();
    cashMovements = movRes.results;
  }

  return NextResponse.json({
    openShift: openShift ?? null,
    cashMovements,
    recentShifts: recentShiftsRes.results,
  });
}

const openShiftSchema = z.object({
  openingCash: z.number().int().min(0),
});

export async function POST(req: NextRequest) {
  const { user, errorResponse } = await requireAuth(["KASIR", "OWNER"]);
  if (errorResponse || !user) return errorResponse;

  const body = await req.json();
  const parsed = openShiftSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "Modal awal harus bilangan bulat >= 0" },
      { status: 400 }
    );
  }

  const db = await getDb();
  const existingOpen = await db
    .prepare(`SELECT id FROM shifts WHERE branch_id = ? AND cashier_id = ? AND status = 'OPEN'`)
    .bind(user.branchId, user.id)
    .first();

  if (existingOpen) {
    return NextResponse.json(
      { error: "SHIFT_ALREADY_OPEN", message: "Anda masih memiliki shift yang terbuka" },
      { status: 409 }
    );
  }

  const id = newId("shf");
  const now = nowIso();
  await db
    .prepare(
      `INSERT INTO shifts (
        id, branch_id, cashier_id, status, opening_cash, opened_at, created_at, updated_at
      ) VALUES (?, ?, ?, 'OPEN', ?, ?, ?, ?)`
    )
    .bind(id, user.branchId, user.id, parsed.data.openingCash, now, now, now)
    .run();

  await logAudit(db, {
    branchId: user.branchId,
    actorId: user.id,
    action: "SHIFT_OPENED",
    entityType: "SHIFT",
    entityId: id,
    newValues: { openingCash: parsed.data.openingCash },
  });

  return NextResponse.json({ id, openingCash: parsed.data.openingCash, openedAt: now }, { status: 201 });
}
