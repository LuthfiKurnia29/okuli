import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { getDb, nowIso } from "@/lib/db";
import { applyStockMutation, broadcastStockMutations } from "@/lib/inventory";
import { logAudit } from "@/lib/audit";

const actionSchema = z.object({
  action: z.enum(["APPROVE", "REJECT"]),
  note: z.string().max(300).optional().nullable(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { user, errorResponse } = await requireAuth(["OWNER"]);
  if (errorResponse || !user) return errorResponse;

  const { id } = await context.params;
  const body = await req.json();
  const parsed = actionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "VALIDATION_ERROR" }, { status: 400 });
  }

  try {
    const db = await getDb();
    const op = await db
      .prepare(`SELECT * FROM stock_opnames WHERE id = ? AND branch_id = ?`)
      .bind(id, user.branchId)
      .first<{ id: string; status: string }>();

    if (!op) throw new Error("NOT_FOUND");
    if (op.status !== "PENDING_APPROVAL" && op.status !== "DRAFT") {
      throw new Error("ALREADY_PROCESSED");
    }

    const now = nowIso();
    if (parsed.data.action === "REJECT") {
      await db
        .prepare(
          `UPDATE stock_opnames SET status = 'REJECTED', approved_by = ?, approved_at = ?, updated_at = ? WHERE id = ?`
        )
        .bind(user.id, now, now, id)
        .run();
      await logAudit(db, {
        branchId: user.branchId,
        actorId: user.id,
        action: "OPNAME_REJECTED",
        entityType: "STOCK_OPNAME",
        entityId: id,
        reason: parsed.data.note ?? null,
      });
      return NextResponse.json({ ok: true });
    }

    const { results: items } = await db
      .prepare(`SELECT * FROM stock_opname_items WHERE stock_opname_id = ?`)
      .bind(id)
      .all<{
        id: string;
        product_id: string;
        system_qty_snapshot: number;
        physical_qty: number;
        counted_at: string;
      }>();

    const mutations = [];
    for (const item of items) {
      // design.md Decision #3:
      // adjusted_qty = physical_qty - sold_after_counted_qty
      // variance_qty = adjusted_qty - system_qty_snapshot
      const soldRow = await db
        .prepare(
          `SELECT COALESCE(SUM(ti.qty), 0) as sold
           FROM transaction_items ti
           JOIN transactions t ON t.id = ti.transaction_id
           WHERE ti.product_id = ?
             AND t.branch_id = ?
             AND t.status IN ('COMPLETED','PARTIALLY_REFUNDED','REFUNDED','VOIDED')
             AND t.completed_at > ?`
        )
        .bind(item.product_id, user.branchId, item.counted_at)
        .first<{ sold: number }>();

      const soldAfterCounted = soldRow?.sold ?? 0;
      const adjustedQty = Math.max(0, item.physical_qty - soldAfterCounted);
      const varianceQty = adjustedQty - item.system_qty_snapshot;

      await db
        .prepare(
          `UPDATE stock_opname_items
           SET sold_after_counted_qty = ?, adjusted_qty = ?, variance_qty = ?
           WHERE id = ?`
        )
        .bind(soldAfterCounted, adjustedQty, varianceQty, item.id)
        .run();

      const bal = await db
        .prepare(`SELECT qty_on_hand FROM inventory_balances WHERE branch_id = ? AND product_id = ?`)
        .bind(user.branchId, item.product_id)
        .first<{ qty_on_hand: number }>();

      const delta = adjustedQty - (bal?.qty_on_hand ?? 0);
      if (delta !== 0) {
        mutations.push(
          await applyStockMutation(db, {
            branchId: user.branchId,
            productId: item.product_id,
            actorId: user.id,
            movementType: "OPNAME",
            qtyDelta: delta,
            referenceType: "STOCK_OPNAME",
            referenceId: id,
            note: `Opname disetujui (fisik=${item.physical_qty}, terjual setelah hitung=${soldAfterCounted}, selisih=${varianceQty})`,
          })
        );
      }
    }

    await db
      .prepare(
        `UPDATE stock_opnames
         SET status = 'APPROVED', approved_by = ?, approved_at = ?, updated_at = ?
         WHERE id = ?`
      )
      .bind(user.id, now, now, id)
      .run();

    await logAudit(db, {
      branchId: user.branchId,
      actorId: user.id,
      action: "OPNAME_APPROVED",
      entityType: "STOCK_OPNAME",
      entityId: id,
      reason: parsed.data.note ?? null,
    });

    if (mutations.length > 0) {
      broadcastStockMutations(user.branchId, "OPNAME", mutations);
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg === "NOT_FOUND") return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
    if (msg === "ALREADY_PROCESSED") return NextResponse.json({ error: "ALREADY_PROCESSED" }, { status: 422 });
    return NextResponse.json({ error: "INTERNAL_ERROR" }, { status: 500 });
  }
}
