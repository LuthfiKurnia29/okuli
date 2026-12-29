import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth, getBusinessDate } from "@/lib/auth";
import { getDb, nowIso } from "@/lib/db";
import { applyStockMutation, broadcastStockMutations } from "@/lib/inventory";
import { logAudit } from "@/lib/audit";

const approveSchema = z.object({
  action: z.enum(["APPROVE", "REJECT"]),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { user, errorResponse } = await requireAuth(["OWNER"]);
  if (errorResponse || !user) return errorResponse;

  const { id } = await context.params;
  const body = await req.json();
  const parsed = approveSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "VALIDATION_ERROR" }, { status: 400 });
  }

  try {
    const db = await getDb();
    const ref = await db
      .prepare(
        `SELECT r.*, t.branch_id, t.completed_at
         FROM refunds r
         JOIN transactions t ON t.id = r.transaction_id
         WHERE r.id = ? AND t.branch_id = ?`
      )
      .bind(id, user.branchId)
      .first<{
        id: string;
        transaction_id: string;
        type: "VOID" | "REFUND";
        status: string;
        business_date: string;
        branch_id: string;
        completed_at: string;
      }>();

    if (!ref) throw new Error("NOT_FOUND");
    if (ref.status !== "PENDING") throw new Error("ALREADY_PROCESSED");

    const now = nowIso();
    if (parsed.data.action === "REJECT") {
      await db
        .prepare(
          `UPDATE refunds SET status = 'REJECTED', approved_by = ?, approved_at = ?, updated_at = ? WHERE id = ? AND status = 'PENDING'`
        )
        .bind(user.id, now, now, id)
        .run();
      await logAudit(db, {
        branchId: user.branchId,
        actorId: user.id,
        action: "REFUND_REJECTED",
        entityType: "REFUND",
        entityId: id,
      });
      return NextResponse.json({ ok: true });
    }

    // Re-verify same business_date on approval
    if (getBusinessDate(ref.completed_at) !== getBusinessDate()) {
      throw new Error("REFUND_WINDOW_EXPIRED");
    }

    const { results: items } = await db
      .prepare(`SELECT * FROM refund_items WHERE refund_id = ?`)
      .bind(id)
      .all<{
        transaction_item_id: string;
        product_id: string;
        qty: number;
        is_restockable: number;
      }>();

    const mutations = [];
    for (const item of items) {
      const ti = await db
        .prepare(`SELECT qty, refunded_qty FROM transaction_items WHERE id = ?`)
        .bind(item.transaction_item_id)
        .first<{ qty: number; refunded_qty: number }>();

      if (!ti || ti.refunded_qty + item.qty > ti.qty) {
        throw new Error("REFUND_QTY_EXCEEDED");
      }

      await db
        .prepare(`UPDATE transaction_items SET refunded_qty = refunded_qty + ? WHERE id = ?`)
        .bind(item.qty, item.transaction_item_id)
        .run();

      // US-06: Stok kembali hanya untuk barang yang ditandai layak jual
      if (item.is_restockable === 1) {
        mutations.push(
          await applyStockMutation(db, {
            branchId: user.branchId,
            productId: item.product_id,
            actorId: user.id,
            movementType: "REFUND_RESTOCK",
            qtyDelta: item.qty,
            referenceType: ref.type,
            referenceId: id,
            note: `Pengembalian stok ${ref.type}`,
          })
        );
      }
    }

    // Update transaction status
    const remaining = await db
      .prepare(`SELECT SUM(qty - refunded_qty) as rem FROM transaction_items WHERE transaction_id = ?`)
      .bind(ref.transaction_id)
      .first<{ rem: number }>();

    const nextTrxStatus =
      ref.type === "VOID"
        ? "VOIDED"
        : (remaining?.rem ?? 0) === 0
        ? "REFUNDED"
        : "PARTIALLY_REFUNDED";

    await db.batch([
      db
        .prepare(`UPDATE transactions SET status = ?, updated_at = ? WHERE id = ?`)
        .bind(nextTrxStatus, now, ref.transaction_id),
      db
        .prepare(
          `UPDATE refunds SET status = 'APPROVED', approved_by = ?, approved_at = ?, updated_at = ? WHERE id = ?`
        )
        .bind(user.id, now, now, id),
    ]);

    await logAudit(db, {
      branchId: user.branchId,
      actorId: user.id,
      action: `REFUND_${ref.type}_APPROVED`,
      entityType: "REFUND",
      entityId: id,
      newValues: { nextTrxStatus },
    });

    if (mutations.length > 0) {
      broadcastStockMutations(user.branchId, "REFUND_RESTOCK", mutations);
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg === "REFUND_WINDOW_EXCEEDED") {
      return NextResponse.json(
        { error: "REFUND_WINDOW_EXPIRED", message: "Melewati batas hari transaksi" },
        { status: 422 }
      );
    }
    if (msg === "NOT_FOUND") return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
    if (msg === "ALREADY_PROCESSED") return NextResponse.json({ error: "ALREADY_PROCESSED" }, { status: 422 });
    return NextResponse.json({ error: "INTERNAL_ERROR" }, { status: 500 });
  }
}
