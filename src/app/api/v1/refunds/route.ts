import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth, getBusinessDate } from "@/lib/auth";
import { getDb, newId, nowIso } from "@/lib/db";
import { logAudit } from "@/lib/audit";

export async function GET() {
  const { user, errorResponse } = await requireAuth(["KASIR", "OWNER"]);
  if (errorResponse || !user) return errorResponse;

  const db = await getDb();
  const where = user.role === "KASIR" ? "t.branch_id = ? AND r.requested_by = ?" : "t.branch_id = ?";
  const params = user.role === "KASIR" ? [user.branchId, user.id] : [user.branchId];

  const { results: rows } = await db
    .prepare(
      `SELECT r.*, t.receipt_number, t.total_amount as transaction_total,
              req_u.full_name as requested_by_name,
              app_u.full_name as approved_by_name
       FROM refunds r
       JOIN transactions t ON t.id = r.transaction_id
       JOIN users req_u ON req_u.id = r.requested_by
       LEFT JOIN users app_u ON app_u.id = r.approved_by
       WHERE ${where}
       ORDER BY CASE WHEN r.status = 'PENDING' THEN 0 ELSE 1 END, r.created_at DESC
       LIMIT 100`
    )
    .bind(...params)
    .all<Record<string, unknown>>();

  const refunds = await Promise.all(
    rows.map(async (r) => {
      const { results: items } = await db
        .prepare(
          `SELECT ri.*, p.name as product_name, p.sku
           FROM refund_items ri
           JOIN products p ON p.id = ri.product_id
           WHERE ri.refund_id = ?`
        )
        .bind(r.id as string)
        .all();
      return { ...r, items };
    })
  );

  return NextResponse.json({ refunds });
}

const requestRefundSchema = z.object({
  transactionId: z.string().min(1),
  type: z.enum(["VOID", "REFUND"]),
  reason: z.string().min(3).max(500),
  items: z
    .array(
      z.object({
        transactionItemId: z.string().min(1),
        qty: z.number().int().positive(),
        isRestockable: z.boolean().default(true),
      })
    )
    .optional(),
});

export async function POST(req: NextRequest) {
  const { user, errorResponse } = await requireAuth(["KASIR", "OWNER"]);
  if (errorResponse || !user) return errorResponse;

  const body = await req.json();
  const parsed = requestRefundSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "Alasan dan item refund wajib diisi" },
      { status: 400 }
    );
  }

  const d = parsed.data;
  try {
    const db = await getDb();
    const trx = await db
      .prepare(
        `SELECT t.*, p.method as payment_method
         FROM transactions t
         LEFT JOIN payments p ON p.transaction_id = t.id
         WHERE t.id = ? AND t.branch_id = ?`
      )
      .bind(d.transactionId, user.branchId)
      .first<{
        id: string;
        shift_id: string;
        status: string;
        completed_at: string | null;
        payment_method: "CASH" | "QRIS" | "CARD" | null;
      }>();

    if (!trx || !trx.completed_at) throw new Error("NOT_FOUND");
    if (trx.status === "VOIDED" || trx.status === "REFUNDED") {
      throw new Error("ALREADY_VOIDED_OR_REFUNDED");
    }

    // design.md Decision #1: same business_date only
    const trxBusinessDate = getBusinessDate(trx.completed_at);
    const todayBusinessDate = getBusinessDate();
    if (trxBusinessDate !== todayBusinessDate) {
      throw new Error("REFUND_WINDOW_EXPIRED");
    }

    const { results: trxItems } = await db
      .prepare(`SELECT * FROM transaction_items WHERE transaction_id = ?`)
      .bind(trx.id)
      .all<{
        id: string;
        product_id: string;
        qty: number;
        refunded_qty: number;
        final_unit_price: number;
      }>();

    const requestedItems =
      d.type === "VOID"
        ? trxItems
            .filter((ti) => ti.qty - ti.refunded_qty > 0)
            .map((ti) => ({
              transactionItemId: ti.id,
              qty: ti.qty - ti.refunded_qty,
              isRestockable: true,
            }))
        : d.items || [];

    if (requestedItems.length === 0) {
      throw new Error("NO_ITEMS_TO_REFUND");
    }

    let totalRefundAmount = 0;
    const refundItemsToInsert: Array<{
      transactionItemId: string;
      productId: string;
      qty: number;
      unitRefundAmount: number;
      lineRefundAmount: number;
      isRestockable: number;
    }> = [];

    for (const reqItem of requestedItems) {
      const ti = trxItems.find((x) => x.id === reqItem.transactionItemId);
      if (!ti) throw new Error("ITEM_NOT_FOUND");
      const remainingQty = ti.qty - ti.refunded_qty;
      if (reqItem.qty > remainingQty) {
        throw new Error("REFUND_QTY_EXCEEDED");
      }
      const lineRefund = ti.final_unit_price * reqItem.qty;
      totalRefundAmount += lineRefund;
      refundItemsToInsert.push({
        transactionItemId: ti.id,
        productId: ti.product_id,
        qty: reqItem.qty,
        unitRefundAmount: ti.final_unit_price,
        lineRefundAmount: lineRefund,
        isRestockable: reqItem.isRestockable ? 1 : 0,
      });
    }

    const refundId = newId("ref");
    const now = nowIso();
    await db.batch([
      db
        .prepare(
          `INSERT INTO refunds (
            id, transaction_id, shift_id, business_date, requested_by,
            type, status, refund_method, total_refund_amount, reason, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, ?, ?)`
        )
        .bind(
          refundId,
          trx.id,
          trx.shift_id,
          todayBusinessDate,
          user.id,
          d.type,
          trx.payment_method || "CASH",
          totalRefundAmount,
          d.reason.trim(),
          now,
          now
        ),
      ...refundItemsToInsert.map((ri) =>
        db
          .prepare(
            `INSERT INTO refund_items (
              id, refund_id, transaction_item_id, product_id, qty,
              unit_refund_amount, line_refund_amount, is_restockable
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            newId("rfi"),
            refundId,
            ri.transactionItemId,
            ri.productId,
            ri.qty,
            ri.unitRefundAmount,
            ri.lineRefundAmount,
            ri.isRestockable
          )
      ),
    ]);

    await logAudit(db, {
      branchId: user.branchId,
      actorId: user.id,
      action: `REFUND_${d.type}_REQUESTED`,
      entityType: "REFUND",
      entityId: refundId,
      newValues: { transactionId: trx.id, totalRefundAmount, reason: d.reason.trim() },
    });

    return NextResponse.json({ id: refundId }, { status: 201 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg === "REFUND_WINDOW_EXPIRED") {
      return NextResponse.json(
        {
          error: "REFUND_WINDOW_EXPIRED",
          message: "Void/refund hanya berlaku pada hari transaksi yang sama.",
        },
        { status: 422 }
      );
    }
    if (msg === "REFUND_QTY_EXCEEDED") {
      return NextResponse.json(
        { error: "REFUND_QTY_EXCEEDED", message: "Jumlah refund melebihi jumlah yang dibeli" },
        { status: 422 }
      );
    }
    if (msg === "ALREADY_VOIDED_OR_REFUNDED" || msg === "NO_ITEMS_TO_REFUND") {
      return NextResponse.json(
        { error: msg, message: "Transaksi sudah di-void atau tidak ada item tersisa untuk di-refund" },
        { status: 422 }
      );
    }
    if (msg === "NOT_FOUND") {
      return NextResponse.json({ error: "NOT_FOUND", message: "Transaksi tidak ditemukan" }, { status: 404 });
    }
    return NextResponse.json({ error: "INTERNAL_ERROR", message: "Gagal mengajukan void/refund" }, { status: 500 });
  }
}
