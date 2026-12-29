import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { getDb, newId, nowIso } from "@/lib/db";
import { applyStockMutation, broadcastStockMutations } from "@/lib/inventory";
import { logAudit } from "@/lib/audit";

const receiveSchema = z.object({
  note: z.string().max(400).optional().nullable(),
  items: z
    .array(
      z.object({
        purchaseOrderItemId: z.string().min(1),
        receivedQty: z.number().int().min(0),
        damagedQty: z.number().int().min(0).default(0),
        actualUnitCost: z.number().int().min(0),
        note: z.string().max(200).optional().nullable(),
      })
    )
    .min(1),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { user, errorResponse } = await requireAuth(["ADMIN_GUDANG", "OWNER"]);
  if (errorResponse || !user) return errorResponse;

  const { id: poId } = await context.params;
  const body = await req.json();
  const parsed = receiveSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "VALIDATION_ERROR", message: "Data penerimaan tidak valid" }, { status: 400 });
  }

  try {
    const db = await getDb();
    const po = await db
      .prepare(`SELECT * FROM purchase_orders WHERE id = ? AND branch_id = ?`)
      .bind(poId, user.branchId)
      .first<{ id: string; status: string; po_number: string }>();

    if (!po) throw new Error("NOT_FOUND");
    if (po.status !== "SENT" && po.status !== "PARTIALLY_RECEIVED" && po.status !== "APPROVED") {
      throw new Error("INVALID_PO_STATUS");
    }

    const { results: poItems } = await db
      .prepare(`SELECT * FROM purchase_order_items WHERE purchase_order_id = ?`)
      .bind(poId)
      .all<{
        id: string;
        product_id: string;
        ordered_qty: number;
        received_qty: number;
        unit_cost: number;
      }>();

    let hasOverReceipt = false;
    let totalReceivedThisBatch = 0;

    for (const item of parsed.data.items) {
      const poi = poItems.find((x) => x.id === item.purchaseOrderItemId);
      if (!poi) throw new Error("PO_ITEM_NOT_FOUND");
      totalReceivedThisBatch += item.receivedQty + item.damagedQty;
      if (poi.received_qty + item.receivedQty > poi.ordered_qty) {
        hasOverReceipt = true;
      }
    }

    if (totalReceivedThisBatch === 0) {
      throw new Error("EMPTY_RECEIPT");
    }

    // US-13: Penerimaan melebihi PO memerlukan persetujuan manajer (Owner)
    if (hasOverReceipt && user.role !== "OWNER") {
      throw new Error("OVER_RECEIPT_REQUIRES_OWNER");
    }

    const now = nowIso();
    const receiptId = newId("rcp");
    await db.batch([
      db
        .prepare(
          `INSERT INTO po_receipts (
            id, purchase_order_id, received_by, approved_by, has_over_receipt, note, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          receiptId,
          poId,
          user.id,
          hasOverReceipt ? user.id : null,
          hasOverReceipt ? 1 : 0,
          parsed.data.note?.trim() || null,
          now
        ),
      ...parsed.data.items.map((item) => {
        const poi = poItems.find((x) => x.id === item.purchaseOrderItemId)!;
        return db
          .prepare(
            `INSERT INTO po_receipt_items (
              id, po_receipt_id, purchase_order_item_id, product_id,
              received_qty, damaged_qty, actual_unit_cost, note
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            newId("pri"),
            receiptId,
            poi.id,
            poi.product_id,
            item.receivedQty,
            item.damagedQty,
            item.actualUnitCost,
            item.note?.trim() || null
          );
      }),
    ]);

    const mutations = [];
    for (const item of parsed.data.items) {
      const poi = poItems.find((x) => x.id === item.purchaseOrderItemId)!;
      if (item.receivedQty > 0) {
        await db
          .prepare(`UPDATE purchase_order_items SET received_qty = received_qty + ? WHERE id = ?`)
          .bind(item.receivedQty, poi.id)
          .run();

        mutations.push(
          await applyStockMutation(db, {
            branchId: user.branchId,
            productId: poi.product_id,
            actorId: user.id,
            movementType: "PO_RECEIPT",
            qtyDelta: item.receivedQty,
            referenceType: "PO_RECEIPT",
            referenceId: receiptId,
            note: `Penerimaan ${po.po_number}${item.damagedQty > 0 ? ` (rusak: ${item.damagedQty})` : ""}`,
          })
        );
      }
    }

    // Check if all PO items are fully received
    const { results: updatedItems } = await db
      .prepare(`SELECT ordered_qty, received_qty FROM purchase_order_items WHERE purchase_order_id = ?`)
      .bind(poId)
      .all<{ ordered_qty: number; received_qty: number }>();

    const allDone = updatedItems.every((i) => i.received_qty >= i.ordered_qty);
    const nextStatus = allDone ? "COMPLETED" : "PARTIALLY_RECEIVED";

    await db
      .prepare(`UPDATE purchase_orders SET status = ?, updated_at = ? WHERE id = ?`)
      .bind(nextStatus, now, poId)
      .run();

    await logAudit(db, {
      branchId: user.branchId,
      actorId: user.id,
      action: "PO_RECEIVED",
      entityType: "PURCHASE_ORDER",
      entityId: poId,
      newValues: { receiptId, nextStatus, hasOverReceipt },
    });

    if (mutations.length > 0) {
      broadcastStockMutations(user.branchId, "PO_RECEIPT", mutations);
    }

    return NextResponse.json({ ok: true, status: nextStatus });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg === "OVER_RECEIPT_REQUIRES_OWNER") {
      return NextResponse.json(
        {
          error: "OVER_RECEIPT_REQUIRES_OWNER",
          message: "Jumlah diterima melebihi jumlah PO. Diperlukan persetujuan/eksekusi oleh Owner.",
        },
        { status: 403 }
      );
    }
    if (msg === "EMPTY_RECEIPT") {
      return NextResponse.json({ error: "EMPTY_RECEIPT", message: "Isi minimal 1 barang diterima" }, { status: 400 });
    }
    if (msg === "INVALID_PO_STATUS") {
      return NextResponse.json(
        { error: "INVALID_PO_STATUS", message: "Status PO belum disetujui atau sudah selesai/dibatalkan" },
        { status: 422 }
      );
    }
    if (msg === "NOT_FOUND") return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
    return NextResponse.json({ error: "INTERNAL_ERROR" }, { status: 500 });
  }
}
