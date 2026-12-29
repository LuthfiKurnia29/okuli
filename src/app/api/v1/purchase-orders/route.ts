import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth, getBusinessDate } from "@/lib/auth";
import { getDb, newId, nowIso } from "@/lib/db";
import { logAudit } from "@/lib/audit";

export async function GET() {
  const { user, errorResponse } = await requireAuth(["ADMIN_GUDANG", "OWNER"]);
  if (errorResponse || !user) return errorResponse;

  const db = await getDb();
  const { results: pos } = await db
    .prepare(
      `SELECT po.*, s.name as supplier_name, s.phone as supplier_phone, s.email as supplier_email,
              c.full_name as created_by_name, a.full_name as approved_by_name
       FROM purchase_orders po
       JOIN suppliers s ON s.id = po.supplier_id
       JOIN users c ON c.id = po.created_by
       LEFT JOIN users a ON a.id = po.approved_by
       WHERE po.branch_id = ?
       ORDER BY po.created_at DESC
       LIMIT 100`
    )
    .bind(user.branchId)
    .all<Record<string, unknown>>();

  const enriched = await Promise.all(
    pos.map(async (po) => {
      const [itemsRes, receiptsRes] = await Promise.all([
        db
          .prepare(
            `SELECT poi.*, p.name as product_name, p.sku, u.name as unit_name
             FROM purchase_order_items poi
             JOIN products p ON p.id = poi.product_id
             JOIN units u ON u.id = p.unit_id
             WHERE poi.purchase_order_id = ?`
          )
          .bind(po.id as string)
          .all(),
        db
          .prepare(
            `SELECT pr.*, u.full_name as received_by_name
             FROM po_receipts pr
             JOIN users u ON u.id = pr.received_by
             WHERE pr.purchase_order_id = ?
             ORDER BY pr.created_at DESC`
          )
          .bind(po.id as string)
          .all(),
      ]);
      return { ...po, items: itemsRes.results, receipts: receiptsRes.results };
    })
  );

  return NextResponse.json({ purchaseOrders: enriched });
}

const createPoSchema = z.object({
  supplierId: z.string().min(1),
  expectedDeliveryDate: z.string().optional().nullable(),
  note: z.string().max(400).optional().nullable(),
  items: z
    .array(
      z.object({
        productId: z.string().min(1),
        orderedQty: z.number().int().positive(),
        unitCost: z.number().int().min(0),
      })
    )
    .min(1),
});

export async function POST(req: NextRequest) {
  const { user, errorResponse } = await requireAuth(["ADMIN_GUDANG", "OWNER"]);
  if (errorResponse || !user) return errorResponse;

  const body = await req.json();
  const parsed = createPoSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "VALIDATION_ERROR", message: "Data PO tidak valid" }, { status: 400 });
  }

  const d = parsed.data;
  const db = await getDb();
  const poId = newId("po");
  const now = nowIso();
  const dateCompact = getBusinessDate(now).replace(/-/g, "");
  const seqRow = await db
    .prepare(`SELECT COUNT(*) as cnt FROM purchase_orders WHERE po_number LIKE ?`)
    .bind(`PO-${dateCompact}-%`)
    .first<{ cnt: number }>();
  const poNumber = `PO-${dateCompact}-${String((seqRow?.cnt ?? 0) + 1).padStart(3, "0")}`;

  let totalAmount = 0;
  for (const item of d.items) {
    totalAmount += item.orderedQty * item.unitCost;
  }

  await db.batch([
    db
      .prepare(
        `INSERT INTO purchase_orders (
          id, branch_id, supplier_id, po_number, status, expected_delivery_date,
          total_amount, note, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'DRAFT', ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        poId,
        user.branchId,
        d.supplierId,
        poNumber,
        d.expectedDeliveryDate || null,
        totalAmount,
        d.note?.trim() || null,
        user.id,
        now,
        now
      ),
    ...d.items.map((item) =>
      db
        .prepare(
          `INSERT INTO purchase_order_items (
            id, purchase_order_id, product_id, ordered_qty, received_qty, unit_cost, line_total
          ) VALUES (?, ?, ?, ?, 0, ?, ?)`
        )
        .bind(newId("poi"), poId, item.productId, item.orderedQty, item.unitCost, item.orderedQty * item.unitCost)
    ),
  ]);

  await logAudit(db, {
    branchId: user.branchId,
    actorId: user.id,
    action: "PO_CREATED",
    entityType: "PURCHASE_ORDER",
    entityId: poId,
    newValues: { poNumber, supplierId: d.supplierId, totalAmount },
  });

  return NextResponse.json({ id: poId }, { status: 201 });
}
