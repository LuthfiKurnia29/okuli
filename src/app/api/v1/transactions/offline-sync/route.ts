import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth, getBusinessDate } from "@/lib/auth";
import { getDb, newId, nowIso } from "@/lib/db";
import { calculateLineItem, DiscountType } from "@/lib/pricing";
import { applyStockMutation, broadcastStockMutations } from "@/lib/inventory";
import { logAudit } from "@/lib/audit";

const offlineSyncSchema = z.object({
  transactions: z.array(
    z.object({
      clientTransactionId: z.string().min(4),
      idempotencyKey: z.string().min(8),
      shiftId: z.string().min(1),
      receivedAmount: z.number().int().min(0),
      createdAt: z.string(),
      items: z
        .array(
          z.object({
            productId: z.string().min(1),
            qty: z.number().int().positive(),
          })
        )
        .min(1),
    })
  ),
});

export async function POST(req: NextRequest) {
  const { user, errorResponse } = await requireAuth(["KASIR", "OWNER"]);
  if (errorResponse || !user) return errorResponse;

  const body = await req.json();
  const parsed = offlineSyncSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "VALIDATION_ERROR" }, { status: 400 });
  }

  const db = await getDb();
  const syncedIds: string[] = [];
  const conflictIds: string[] = [];
  const allMutations = [];

  for (const offTrx of parsed.data.transactions) {
    // Deduplicate against transactions and conflicts
    const existingTrx = await db
      .prepare(`SELECT id FROM transactions WHERE idempotency_key = ?`)
      .bind(offTrx.idempotencyKey)
      .first();
    if (existingTrx) {
      syncedIds.push(offTrx.clientTransactionId);
      continue;
    }

    const existingConf = await db
      .prepare(`SELECT id FROM offline_transaction_conflicts WHERE idempotency_key = ? OR client_transaction_id = ?`)
      .bind(offTrx.idempotencyKey, offTrx.clientTransactionId)
      .first();
    if (existingConf) {
      syncedIds.push(offTrx.clientTransactionId);
      continue;
    }

    const conflicts: Array<{ productId: string; name: string; requested: number; available: number }> = [];
    let subtotal = 0;
    let totalDiscount = 0;
    let totalAmount = 0;
    const computedItems: Array<{
      productId: string;
      name: string;
      sku: string;
      qty: number;
      unitPrice: number;
      discountType: DiscountType;
      discountValue: number;
      discountPerUnit: number;
      finalUnitPrice: number;
      lineTotal: number;
    }> = [];

    for (const item of offTrx.items) {
      const prod = await db
        .prepare(
          `SELECT p.*, COALESCE(ib.qty_on_hand, 0) as qty_on_hand
           FROM products p
           LEFT JOIN inventory_balances ib ON ib.product_id = p.id AND ib.branch_id = p.branch_id
           WHERE p.id = ? AND p.branch_id = ?`
        )
        .bind(item.productId, user.branchId)
        .first<{
          id: string;
          name: string;
          sku: string;
          selling_price: number;
          discount_type: DiscountType;
          discount_value: number;
          discount_is_active: number;
          qty_on_hand: number;
        }>();

      if (!prod) {
        conflicts.push({ productId: item.productId, name: "Produk tidak ditemukan", requested: item.qty, available: 0 });
        continue;
      }
      if (prod.qty_on_hand < item.qty) {
        conflicts.push({ productId: prod.id, name: prod.name, requested: item.qty, available: prod.qty_on_hand });
      }

      const calc = calculateLineItem(
        prod.selling_price,
        item.qty,
        prod.discount_type,
        prod.discount_value,
        prod.discount_is_active
      );
      subtotal += calc.lineSubtotal;
      totalDiscount += calc.lineDiscount;
      totalAmount += calc.lineTotal;
      computedItems.push({
        productId: prod.id,
        name: prod.name,
        sku: prod.sku,
        qty: item.qty,
        unitPrice: calc.unitPrice,
        discountType: prod.discount_type,
        discountValue: prod.discount_value,
        discountPerUnit: calc.discountPerUnit,
        finalUnitPrice: calc.finalUnitPrice,
        lineTotal: calc.lineTotal,
      });
    }

    const now = nowIso();
    if (conflicts.length > 0) {
      const confId = newId("conf");
      await db
        .prepare(
          `INSERT INTO offline_transaction_conflicts (
            id, branch_id, shift_id, client_transaction_id, idempotency_key,
            payload_json, conflict_reason, conflict_details_json, status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, 'INSUFFICIENT_STOCK_ON_SYNC', ?, 'PENDING_REVIEW', ?, ?)`
        )
        .bind(
          confId,
          user.branchId,
          offTrx.shiftId,
          offTrx.clientTransactionId,
          offTrx.idempotencyKey,
          JSON.stringify({ ...offTrx, cashierId: user.id }),
          JSON.stringify(conflicts),
          now,
          now
        )
        .run();
      conflictIds.push(offTrx.clientTransactionId);
      continue;
    }

    const trxId = newId("trx");
    const dateCompact = getBusinessDate(offTrx.createdAt).replace(/-/g, "");
    const seqRow = await db
      .prepare(`SELECT COUNT(*) as cnt FROM transactions WHERE receipt_number LIKE ?`)
      .bind(`INV-OFF-${dateCompact}-%`)
      .first<{ cnt: number }>();
    const receiptNumber = `INV-OFF-${dateCompact}-${String((seqRow?.cnt ?? 0) + 1).padStart(4, "0")}`;

    const changeAmount = Math.max(0, offTrx.receivedAmount - totalAmount);
    const batchStmts = [
      db
        .prepare(
          `INSERT INTO transactions (
            id, branch_id, shift_id, cashier_id, receipt_number, idempotency_key,
            status, subtotal_amount, total_discount_amount, total_amount,
            print_count, is_offline_created, sync_status, completed_at, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, 'COMPLETED', ?, ?, ?, 0, 1, 'SYNCED', ?, ?, ?)`
        )
        .bind(
          trxId,
          user.branchId,
          offTrx.shiftId,
          user.id,
          receiptNumber,
          offTrx.idempotencyKey,
          subtotal,
          totalDiscount,
          totalAmount,
          offTrx.createdAt,
          offTrx.createdAt,
          now
        ),
      ...computedItems.map((ci) =>
        db
          .prepare(
            `INSERT INTO transaction_items (
              id, transaction_id, product_id, product_name, sku, qty,
              unit_price, discount_type, discount_value, discount_per_unit,
              final_unit_price, line_total, refunded_qty
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
          )
          .bind(
            newId("tri"),
            trxId,
            ci.productId,
            ci.name,
            ci.sku,
            ci.qty,
            ci.unitPrice,
            ci.discountType,
            ci.discountValue,
            ci.discountPerUnit,
            ci.finalUnitPrice,
            ci.lineTotal
          )
      ),
      db
        .prepare(
          `INSERT INTO payments (
            id, transaction_id, method, amount, received_amount, change_amount, created_at
          ) VALUES (?, ?, 'CASH', ?, ?, ?, ?)`
        )
        .bind(newId("pay"), trxId, totalAmount, offTrx.receivedAmount, changeAmount, offTrx.createdAt),
    ];

    await db.batch(batchStmts);

    for (const ci of computedItems) {
      allMutations.push(
        await applyStockMutation(db, {
          branchId: user.branchId,
          productId: ci.productId,
          actorId: user.id,
          movementType: "SALE",
          qtyDelta: -ci.qty,
          referenceType: "OFFLINE_TRANSACTION",
          referenceId: trxId,
          note: `Sinkronisasi offline ${receiptNumber}`,
        })
      );
      await db
        .prepare(`UPDATE products SET has_transactions = 1 WHERE id = ? AND has_transactions = 0`)
        .bind(ci.productId)
        .run();
    }

    await logAudit(db, {
      branchId: user.branchId,
      actorId: user.id,
      action: "OFFLINE_TRANSACTION_SYNCED",
      entityType: "TRANSACTION",
      entityId: trxId,
      newValues: { clientTransactionId: offTrx.clientTransactionId, receiptNumber, totalAmount },
    });

    syncedIds.push(offTrx.clientTransactionId);
  }

  if (allMutations.length > 0) {
    broadcastStockMutations(user.branchId, "SALE", allMutations);
  }

  return NextResponse.json({ syncedIds, conflictIds });
}
