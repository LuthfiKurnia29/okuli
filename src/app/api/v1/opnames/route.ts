import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { getDb, newId, nowIso } from "@/lib/db";
import { logAudit } from "@/lib/audit";

export async function GET() {
  const { user, errorResponse } = await requireAuth(["ADMIN_GUDANG", "OWNER"]);
  if (errorResponse || !user) return errorResponse;

  const db = await getDb();
  const { results: opnames } = await db
    .prepare(
      `SELECT so.*, c.full_name as created_by_name, a.full_name as approved_by_name
       FROM stock_opnames so
       JOIN users c ON c.id = so.created_by
       LEFT JOIN users a ON a.id = so.approved_by
       WHERE so.branch_id = ?
       ORDER BY so.created_at DESC
       LIMIT 50`
    )
    .bind(user.branchId)
    .all<Record<string, unknown>>();

  const enriched = await Promise.all(
    opnames.map(async (o) => {
      const { results: items } = await db
        .prepare(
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
        )
        .bind(user.branchId, user.branchId, o.id as string)
        .all();
      return { ...o, items };
    })
  );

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
  const db = await getDb();
  const opId = newId("opn");
  const now = nowIso();
  const status = d.submitForApproval ? "PENDING_APPROVAL" : "DRAFT";

  const itemStmts = [];
  for (const item of d.items) {
    const bal = await db
      .prepare(`SELECT qty_on_hand FROM inventory_balances WHERE branch_id = ? AND product_id = ?`)
      .bind(user.branchId, item.productId)
      .first<{ qty_on_hand: number }>();
    itemStmts.push(
      db
        .prepare(
          `INSERT INTO stock_opname_items (
            id, stock_opname_id, product_id, system_qty_snapshot, physical_qty,
            sold_after_counted_qty, counted_at
          ) VALUES (?, ?, ?, ?, ?, 0, ?)`
        )
        .bind(newId("opi"), opId, item.productId, bal?.qty_on_hand ?? 0, item.physicalQty, now)
    );
  }

  await db.batch([
    db
      .prepare(
        `INSERT INTO stock_opnames (id, branch_id, created_by, status, note, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(opId, user.branchId, user.id, status, d.note?.trim() || null, now, now),
    ...itemStmts,
  ]);

  await logAudit(db, {
    branchId: user.branchId,
    actorId: user.id,
    action: "OPNAME_CREATED",
    entityType: "STOCK_OPNAME",
    entityId: opId,
    newValues: { status, itemCount: d.items.length },
  });

  return NextResponse.json({ id: opId }, { status: 201 });
}
