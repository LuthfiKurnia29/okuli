import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth, getBusinessDate } from "@/lib/auth";
import { newId, nowIso, withImmediateTransaction } from "@/lib/db";
import { logAudit } from "@/lib/audit";

const fromLowStockSchema = z.object({
  items: z
    .array(
      z.object({
        productId: z.string().min(1),
        supplierId: z.string().min(1),
        orderedQty: z.number().int().positive(),
        unitCost: z.number().int().min(0),
      })
    )
    .min(1),
  expectedDeliveryDate: z.string().optional().nullable(),
});

/**
 * design.md Decision #2:
 * Pembuatan PO dari peringatan stok menipis selalu dikelompokkan per supplier_id.
 */
export async function POST(req: NextRequest) {
  const { user, errorResponse } = await requireAuth(["ADMIN_GUDANG", "OWNER"]);
  if (errorResponse || !user) return errorResponse;

  const body = await req.json();
  const parsed = fromLowStockSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "VALIDATION_ERROR" }, { status: 400 });
  }

  const createdPos = withImmediateTransaction((db) => {
    const grouped = new Map<string, typeof parsed.data.items>();
    for (const item of parsed.data.items) {
      const list = grouped.get(item.supplierId) || [];
      list.push(item);
      grouped.set(item.supplierId, list);
    }

    const now = nowIso();
    const dateCompact = getBusinessDate(now).replace(/-/g, "");
    const results: Array<{ id: string; poNumber: string; supplierId: string }> = [];

    for (const [supplierId, groupItems] of grouped.entries()) {
      const seqRow = db
        .prepare(`SELECT COUNT(*) as cnt FROM purchase_orders WHERE po_number LIKE ?`)
        .get(`PO-${dateCompact}-%`) as { cnt: number };
      const poNumber = `PO-${dateCompact}-${String(seqRow.cnt + 1).padStart(3, "0")}`;
      const id = newId("po");
      const totalAmount = groupItems.reduce((sum, i) => sum + i.orderedQty * i.unitCost, 0);

      db.prepare(
        `INSERT INTO purchase_orders (
          id, branch_id, supplier_id, po_number, status, expected_delivery_date,
          total_amount, note, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'DRAFT', ?, ?, 'Draf otomatis dari peringatan stok menipis', ?, ?, ?)`
      ).run(
        id,
        user.branchId,
        supplierId,
        poNumber,
        parsed.data.expectedDeliveryDate || null,
        totalAmount,
        user.id,
        now,
        now
      );

      const insItem = db.prepare(
        `INSERT INTO purchase_order_items (
          id, purchase_order_id, product_id, ordered_qty, received_qty, unit_cost, line_total
        ) VALUES (?, ?, ?, ?, 0, ?, ?)`
      );
      for (const item of groupItems) {
        insItem.run(newId("poi"), id, item.productId, item.orderedQty, item.unitCost, item.orderedQty * item.unitCost);
      }

      logAudit(db, {
        branchId: user.branchId,
        actorId: user.id,
        action: "PO_CREATED_FROM_LOW_STOCK",
        entityType: "PURCHASE_ORDER",
        entityId: id,
        newValues: { poNumber, supplierId, totalAmount },
      });

      results.push({ id, poNumber, supplierId });
    }

    return results;
  });

  return NextResponse.json({ createdPurchaseOrders: createdPos }, { status: 201 });
}
