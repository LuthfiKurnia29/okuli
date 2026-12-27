import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { nowIso, withImmediateTransaction } from "@/lib/db";
import { logAudit } from "@/lib/audit";

const closeShiftSchema = z.object({
  actualCash: z.number().int().min(0),
  varianceNote: z.string().max(500).optional().nullable(),
  clientUnsyncedCount: z.number().int().min(0).default(0),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { user, errorResponse } = await requireAuth(["KASIR", "OWNER"]);
  if (errorResponse || !user) return errorResponse;

  const { id: shiftId } = await context.params;
  const body = await req.json();
  const parsed = closeShiftSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "Nominal uang fisik wajib diisi (>= 0)" },
      { status: 400 }
    );
  }

  if (parsed.data.clientUnsyncedCount > 0) {
    return NextResponse.json(
      {
        error: "OFFLINE_UNSYNCED",
        message: "Masih ada transaksi offline yang belum disinkronkan. Sinkronkan terlebih dahulu sebelum menutup shift.",
      },
      { status: 422 }
    );
  }

  try {
    const summary = withImmediateTransaction((db) => {
      const shift = db
        .prepare(`SELECT * FROM shifts WHERE id = ? AND branch_id = ?`)
        .get(shiftId, user.branchId) as
        | {
            id: string;
            cashier_id: string;
            status: string;
            opening_cash: number;
          }
        | undefined;

      if (!shift) throw new Error("NOT_FOUND");
      if (shift.status !== "OPEN") throw new Error("ALREADY_CLOSED");
      if (shift.cashier_id !== user.id && user.role !== "OWNER") throw new Error("FORBIDDEN");

      // Check held transactions (PRD Flow C.1)
      const heldCount = (
        db
          .prepare(`SELECT COUNT(*) as cnt FROM transactions WHERE shift_id = ? AND status = 'HOLD'`)
          .get(shiftId) as { cnt: number }
      ).cnt;
      if (heldCount > 0) throw new Error("HELD_TRANSACTIONS_EXIST");

      // Check pending offline conflicts for this shift
      const conflictCount = (
        db
          .prepare(
            `SELECT COUNT(*) as cnt FROM offline_transaction_conflicts
             WHERE shift_id = ? AND status = 'PENDING_REVIEW'`
          )
          .get(shiftId) as { cnt: number }
      ).cnt;
      if (conflictCount > 0) throw new Error("OFFLINE_CONFLICTS_PENDING");

      // expected_cash = opening_cash + cash_sales - cash_refunds + cash_in - cash_out
      const cashSalesRow = db
        .prepare(
          `SELECT COALESCE(SUM(p.amount), 0) as total
           FROM payments p
           JOIN transactions t ON t.id = p.transaction_id
           WHERE t.shift_id = ? AND p.method = 'CASH' AND t.status IN ('COMPLETED','PARTIALLY_REFUNDED','REFUNDED','VOIDED')`
        )
        .get(shiftId) as { total: number };

      const cashRefundsRow = db
        .prepare(
          `SELECT COALESCE(SUM(total_refund_amount), 0) as total
           FROM refunds
           WHERE shift_id = ? AND status = 'APPROVED' AND refund_method = 'CASH'`
        )
        .get(shiftId) as { total: number };

      const cashInRow = db
        .prepare(
          `SELECT COALESCE(SUM(amount), 0) as total FROM cash_movements WHERE shift_id = ? AND type = 'CASH_IN'`
        )
        .get(shiftId) as { total: number };

      const cashOutRow = db
        .prepare(
          `SELECT COALESCE(SUM(amount), 0) as total FROM cash_movements WHERE shift_id = ? AND type = 'CASH_OUT'`
        )
        .get(shiftId) as { total: number };

      const expectedCash =
        shift.opening_cash +
        cashSalesRow.total -
        cashRefundsRow.total +
        cashInRow.total -
        cashOutRow.total;

      const actualCash = parsed.data.actualCash;
      const cashVariance = actualCash - expectedCash;
      const note = parsed.data.varianceNote?.trim() || null;

      if (cashVariance !== 0 && !note) {
        throw new Error(`VARIANCE_NOTE_REQUIRED:${expectedCash}:${cashVariance}`);
      }

      const now = nowIso();
      db.prepare(
        `UPDATE shifts SET
          status = 'CLOSED',
          expected_cash = ?,
          actual_cash = ?,
          cash_variance = ?,
          variance_note = ?,
          closed_at = ?,
          updated_at = ?
        WHERE id = ?`
      ).run(expectedCash, actualCash, cashVariance, note, now, now, shiftId);

      logAudit(db, {
        branchId: user.branchId,
        actorId: user.id,
        action: "SHIFT_CLOSED",
        entityType: "SHIFT",
        entityId: shiftId,
        newValues: {
          openingCash: shift.opening_cash,
          cashSales: cashSalesRow.total,
          cashRefunds: cashRefundsRow.total,
          cashIn: cashInRow.total,
          cashOut: cashOutRow.total,
          expectedCash,
          actualCash,
          cashVariance,
          varianceNote: note,
        },
      });

      return {
        shiftId,
        openingCash: shift.opening_cash,
        cashSales: cashSalesRow.total,
        cashRefunds: cashRefundsRow.total,
        cashIn: cashInRow.total,
        cashOut: cashOutRow.total,
        expectedCash,
        actualCash,
        cashVariance,
        varianceNote: note,
        closedAt: now,
      };
    });

    return NextResponse.json({ summary });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg === "NOT_FOUND") {
      return NextResponse.json({ error: "NOT_FOUND", message: "Shift tidak ditemukan" }, { status: 404 });
    }
    if (msg === "ALREADY_CLOSED") {
      return NextResponse.json({ error: "ALREADY_CLOSED", message: "Shift sudah ditutup" }, { status: 422 });
    }
    if (msg === "FORBIDDEN") {
      return NextResponse.json({ error: "FORBIDDEN", message: "Bukan shift Anda" }, { status: 403 });
    }
    if (msg === "HELD_TRANSACTIONS_EXIST") {
      return NextResponse.json(
        {
          error: "HELD_TRANSACTIONS_EXIST",
          message: "Masih ada transaksi yang ditahan (Hold). Selesaikan atau batalkan sebelum tutup shift.",
        },
        { status: 422 }
      );
    }
    if (msg === "OFFLINE_CONFLICTS_PENDING") {
      return NextResponse.json(
        {
          error: "OFFLINE_CONFLICTS_PENDING",
          message: "Masih ada konflik transaksi offline yang menunggu tinjauan Owner.",
        },
        { status: 422 }
      );
    }
    if (msg.startsWith("VARIANCE_NOTE_REQUIRED:")) {
      const [, exp, varVal] = msg.split(":");
      return NextResponse.json(
        {
          error: "VARIANCE_NOTE_REQUIRED",
          message: "Terdapat selisih kas. Catatan selisih wajib diisi.",
          expectedCash: Number(exp),
          cashVariance: Number(varVal),
        },
        { status: 400 }
      );
    }
    console.error("Close shift error:", err);
    return NextResponse.json({ error: "INTERNAL_ERROR", message: "Gagal menutup shift" }, { status: 500 });
  }
}
