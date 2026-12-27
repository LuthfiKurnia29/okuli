import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth, getBusinessDate } from "@/lib/auth";
import { nowIso, withImmediateTransaction } from "@/lib/db";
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
    const mutations = withImmediateTransaction((db) => {
      const ref = db
        .prepare(
          `SELECT r.*, t.branch_id, t.completed_at
           FROM refunds r
           JOIN transactions t ON t.id = r.transaction_id
           WHERE r.id = ? AND t.branch_id = ?`
        )
        .get(id, user.branchId) as
        | {
            id: string;
            transaction_id: string;
            type: "VOID" | "REFUND";
            status: string;
            business_date: string;
            branch_id: string;
            completed_at: string;
          }
        | undefined;

      if (!ref) throw new Error("NOT_FOUND");
      if (ref.status !== "PENDING") throw new Error("ALREADY_PROCESSED");

      const now = nowIso();
      if (parsed.data.action === "REJECT") {
        db.prepare(
          `UPDATE refunds SET status = 'REJECTED', approved_by = ?, approved_at = ?, updated_at = ? WHERE id = ?`
        ).run(user.id, now, now, id);
        logAudit(db, {
          branchId: user.branchId,
          actorId: user.id,
          action: "REFUND_REJECTED",
          entityType: "REFUND",
          entityId: id,
        });
        return [];
      }

      // Re-verify same business_date on approval
      if (getBusinessDate(ref.completed_at) !== getBusinessDate()) {
        throw new Error("REFUND_WINDOW_EXPIRED");
      }

      const items = db
        .prepare(`SELECT * FROM refund_items WHERE refund_id = ?`)
        .all(id) as Array<{
        transaction_item_id: string;
        product_id: string;
        qty: number;
        is_restockable: number;
      }>;

      const allMut = [];
      for (const item of items) {
        const ti = db
          .prepare(`SELECT qty, refunded_qty FROM transaction_items WHERE id = ?`)
          .get(item.transaction_item_id) as { qty: number; refunded_qty: number };

        if (ti.refunded_qty + item.qty > ti.qty) {
          throw new Error("REFUND_QTY_EXCEEDED");
        }

        db.prepare(`UPDATE transaction_items SET refunded_qty = refunded_qty + ? WHERE id = ?`).run(
          item.qty,
          item.transaction_item_id
        );

        // US-06: Stok kembali hanya untuk barang yang ditandai layak jual
        if (item.is_restockable === 1) {
          allMut.push(
            applyStockMutation(db, {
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
      const remaining = db
        .prepare(`SELECT SUM(qty - refunded_qty) as rem FROM transaction_items WHERE transaction_id = ?`)
        .get(ref.transaction_id) as { rem: number };

      const nextTrxStatus =
        ref.type === "VOID"
          ? "VOIDED"
          : remaining.rem === 0
          ? "REFUNDED"
          : "PARTIALLY_REFUNDED";

      db.prepare(`UPDATE transactions SET status = ?, updated_at = ? WHERE id = ?`).run(
        nextTrxStatus,
        now,
        ref.transaction_id
      );

      db.prepare(
        `UPDATE refunds SET status = 'APPROVED', approved_by = ?, approved_at = ?, updated_at = ? WHERE id = ?`
      ).run(user.id, now, now, id);

      logAudit(db, {
        branchId: user.branchId,
        actorId: user.id,
        action: `REFUND_${ref.type}_APPROVED`,
        entityType: "REFUND",
        entityId: id,
        newValues: { nextTrxStatus },
      });

      return allMut;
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
