import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { getDb, newId, nowIso, withImmediateTransaction } from "@/lib/db";
import { logAudit } from "@/lib/audit";

export async function GET() {
  const { user, errorResponse } = await requireAuth(["ADMIN_GUDANG", "OWNER"]);
  if (errorResponse || !user) return errorResponse;

  const db = getDb();
  const opnames = db
    .prepare(
      `SELECT so.*, c.full_name as created_by_name, a.full_name as approved_by_name
       FROM stock_opnames so
       JOIN users c ON c.id = so.created_by
       LEFT JOIN users a ON a.id = so.approved_by
       WHERE so.branch_id = ?
       ORDER BY so.created_at DESC
       LIMIT 50`
    )
    .all(user.branchId) as Array<Record<string, unknown>>;

  const itemsStmt = db.prepare(
    `SELECT soi.*, p.name as product_name, p.sku,
            COALESCE(ib.qty_on_hand, 0) as current_qty_on_hand,
            COALESCE((
              SELECT SUM(ti.qty)
              FROM transaction_items ti
              JOIN transactions t ON t.id = ti.transaction_id
              WHERE ti.product_id = soi.product_id
                AND t.branch_id = ?
                AND t.status IN ('COMPLETED','PARTIALLY_REFUNDED','REFUNDED','VOIDED')
                AND t.completed_at > soi.counted_at
            ), 0) as live_sold_after_counted
     FROM stock_opname_items soi
     JOIN products p ON p.id = soi.product_id
     LEFT JOIN inventory_balances ib ON ib.product_id = p.id AND ib.branch_id = ?
     WHERE soi.stock_opname_id = ?`
  );

  const enriched = opnames.map((o) => ({
    ...o,
    items: itemsStmt.all(user.branchId, user.branchId, o.id as string),
  }));

  return NextResponse.json({ opnames: enriched });
}

const createOpnameSchema = z.object({
  note: z.string().max(300).optional().nullable(),
  submitForApproval: z.boolean().default(true),
  items: z
    .array(
      z.object({
        productId: z.string().min(1),
        physicalQty: z.number().int().min(0),
      })
    )
    .min(1),
});

export async function POST(req: NextRequest) {
  const { user, errorResponse } = await requireAuth(["ADMIN_GUDANG", "OWNER"]);
  if (errorResponse || !user) return errorResponse;

  const body = await req.json();
  const parsed = createOpnameSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "VALIDATION_ERROR" }, { status: 400 });
  }

  const d = parsed.data;
  const id = withImmediateTransaction((db) => {
    const opId = newId("opn");
    const now = nowIso();
    const status = d.submitForApproval ? "PENDING_APPROVAL" : "DRAFT";

    db.prepare(
      `INSERT INTO stock_opnames (id, branch_id, created_by, status, note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(opId, user.branchId, user.id, status, d.note?.trim() || null, now, now);

    const insItem = db.prepare(
      `INSERT INTO stock_opname_items (
        id, stock_opname_id, product_id, system_qty_snapshot, physical_qty,
        sold_after_counted_qty, counted_at
      ) VALUES (?, ?, ?, ?, ?, 0, ?)`
    );

    for (const item of d.items) {
      const bal = db
        .prepare(`SELECT qty_on_hand FROM inventory_balances WHERE branch_id = ? AND product_id = ?`)
        .get(user.branchId, item.productId) as { qty_on_hand: number } | undefined;
      insItem.run(
        newId("opi"),
        opId,
        item.productId,
        bal?.qty_on_hand ?? 0,
        item.physicalQty,
        now
      );
    }

    logAudit(db, {
      branchId: user.branchId,
      actorId: user.id,
      action: "OPNAME_CREATED",
      entityType: "STOCK_OPNAME",
      entityId: opId,
      newValues: { status, itemCount: d.items.length },
    });

    return opId;
  });

  return NextResponse.json({ id }, { status: 201 });
}
