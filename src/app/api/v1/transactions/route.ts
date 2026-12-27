import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth, getBusinessDate } from "@/lib/auth";
import { getDb, newId, nowIso, withImmediateTransaction } from "@/lib/db";
import { calculateLineItem, DiscountType } from "@/lib/pricing";
import { applyStockMutation, broadcastStockMutations } from "@/lib/inventory";
import { logAudit } from "@/lib/audit";

export async function GET(req: NextRequest) {
  const { user, errorResponse } = await requireAuth();
  if (errorResponse || !user) return errorResponse;

  const { searchParams } = new URL(req.url);
  const status = searchParams.get("status");
  const shiftId = searchParams.get("shiftId");
  const q = (searchParams.get("q") || "").trim();
  const limit = Math.min(Number(searchParams.get("limit") || 50), 200);

  const db = getDb();
  const where: string[] = ["t.branch_id = ?"];
  const params: (string | number)[] = [user.branchId];

  if (user.role === "KASIR") {
    where.push("t.cashier_id = ?");
    params.push(user.id);
  }
  if (status) {
    where.push("t.status = ?");
    params.push(status);
  }
  if (shiftId) {
    where.push("t.shift_id = ?");
    params.push(shiftId);
  }
  if (q) {
    where.push("(LOWER(t.receipt_number) LIKE LOWER(?) OR LOWER(u.full_name) LIKE LOWER(?))");
    params.push(`%${q}%`, `%${q}%`);
  }

  const rows = db
    .prepare(
      `SELECT t.*, u.full_name as cashier_name,
              p.method as payment_method, p.received_amount, p.change_amount, p.reference_number
       FROM transactions t
       JOIN users u ON u.id = t.cashier_id
       LEFT JOIN payments p ON p.transaction_id = t.id
       WHERE ${where.join(" AND ")}
       ORDER BY t.created_at DESC
       LIMIT ?`
    )
    .all(...params, limit) as Array<Record<string, unknown>>;

  const itemsStmt = db.prepare(`SELECT * FROM transaction_items WHERE transaction_id = ?`);
  const transactions = rows.map((r) => ({
    ...r,
    items: itemsStmt.all(r.id as string),
  }));

  return NextResponse.json({ transactions });
}

const createTrxSchema = z.object({
  mode: z.enum(["HOLD", "COMPLETE"]).default("COMPLETE"),
  idempotencyKey: z.string().min(8).max(120),
  holdTransactionId: z.string().optional().nullable(),
  items: z
    .array(
      z.object({
        productId: z.string().min(1),
        qty: z.number().int().positive(),
      })
    )
    .min(1),
  payment: z
    .object({
      method: z.enum(["CASH", "QRIS", "CARD"]),
      receivedAmount: z.number().int().min(0),
      referenceNumber: z.string().max(100).optional().nullable(),
    })
    .optional(),
});

export async function POST(req: NextRequest) {
  const { user, errorResponse } = await requireAuth(["KASIR", "OWNER"]);
  if (errorResponse || !user) return errorResponse;

  const body = await req.json();
  const parsed = createTrxSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "Data transaksi tidak valid", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const d = parsed.data;
  if (d.mode === "COMPLETE" && !d.payment) {
    return NextResponse.json(
      { error: "PAYMENT_REQUIRED", message: "Metode pembayaran wajib diisi" },
      { status: 400 }
    );
  }
  if (
    d.mode === "COMPLETE" &&
    d.payment &&
    (d.payment.method === "QRIS" || d.payment.method === "CARD") &&
    !d.payment.referenceNumber?.trim()
  ) {
    return NextResponse.json(
      { error: "REFERENCE_REQUIRED", message: "Nomor referensi wajib diisi untuk pembayaran QRIS atau Kartu" },
      { status: 400 }
    );
  }

  try {
    const result = withImmediateTransaction((db) => {
      // Idempotency check (US-05)
      const existingIdem = db
        .prepare(`SELECT * FROM transactions WHERE idempotency_key = ?`)
        .get(d.idempotencyKey) as Record<string, unknown> | undefined;

      if (existingIdem) {
        const items = db
          .prepare(`SELECT * FROM transaction_items WHERE transaction_id = ?`)
          .all(existingIdem.id as string);
        const payment = db
          .prepare(`SELECT * FROM payments WHERE transaction_id = ?`)
          .get(existingIdem.id as string);
        return { transaction: { ...existingIdem, items, payment }, mutations: [], deduplicated: true };
      }

      // Open shift check (US-07)
      const openShift = db
        .prepare(
          `SELECT id FROM shifts WHERE branch_id = ? AND cashier_id = ? AND status = 'OPEN' LIMIT 1`
        )
        .get(user.branchId, user.id) as { id: string } | undefined;

      if (!openShift) {
        throw new Error("NO_OPEN_SHIFT");
      }

      // Aggregate duplicate productIds in payload just in case
      const mergedQty = new Map<string, number>();
      for (const item of d.items) {
        mergedQty.set(item.productId, (mergedQty.get(item.productId) || 0) + item.qty);
      }

      let subtotalAmount = 0;
      let totalDiscountAmount = 0;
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

      for (const [productId, qty] of mergedQty.entries()) {
        const prod = db
          .prepare(
            `SELECT p.*, COALESCE(ib.qty_on_hand, 0) as qty_on_hand
             FROM products p
             LEFT JOIN inventory_balances ib ON ib.product_id = p.id AND ib.branch_id = p.branch_id
             WHERE p.id = ? AND p.branch_id = ? AND p.deleted_at IS NULL`
          )
          .get(productId, user.branchId) as
          | {
              id: string;
              name: string;
              sku: string;
              selling_price: number;
              discount_type: DiscountType;
              discount_value: number;
              discount_is_active: number;
              is_active: number;
              qty_on_hand: number;
            }
          | undefined;

        if (!prod || prod.is_active !== 1) {
          throw new Error(`PRODUCT_UNAVAILABLE:${productId}`);
        }
        if (d.mode === "COMPLETE" && prod.qty_on_hand < qty) {
          throw new Error(`INSUFFICIENT_STOCK:${prod.name} (tersedia ${prod.qty_on_hand}, diminta ${qty})`);
        }

        const calc = calculateLineItem(
          prod.selling_price,
          qty,
          prod.discount_type,
          prod.discount_value,
          prod.discount_is_active
        );

        subtotalAmount += calc.lineSubtotal;
        totalDiscountAmount += calc.lineDiscount;
        totalAmount += calc.lineTotal;

        computedItems.push({
          productId: prod.id,
          name: prod.name,
          sku: prod.sku,
          qty,
          unitPrice: calc.unitPrice,
          discountType: prod.discount_type,
          discountValue: prod.discount_value,
          discountPerUnit: calc.discountPerUnit,
          finalUnitPrice: calc.finalUnitPrice,
          lineTotal: calc.lineTotal,
        });
      }

      const now = nowIso();
      const trxId = newId("trx");
      let receiptNumber: string | null = null;
      let changeAmount = 0;
      let receivedAmount = 0;

      if (d.mode === "COMPLETE" && d.payment) {
        if (d.payment.method === "CASH") {
          if (d.payment.receivedAmount < totalAmount) {
            throw new Error("INSUFFICIENT_PAYMENT");
          }
          receivedAmount = d.payment.receivedAmount;
          changeAmount = receivedAmount - totalAmount;
        } else {
          receivedAmount = totalAmount;
          changeAmount = 0;
        }

        const dateCompact = getBusinessDate(now).replace(/-/g, "");
        const seqRow = db
          .prepare(`SELECT COUNT(*) as cnt FROM transactions WHERE receipt_number LIKE ?`)
          .get(`INV-${dateCompact}-%`) as { cnt: number };
        receiptNumber = `INV-${dateCompact}-${String(seqRow.cnt + 1).padStart(4, "0")}`;
      }

      // If resuming a HOLD transaction, delete the old HOLD record inside same transaction
      if (d.holdTransactionId) {
        const held = db
          .prepare(`SELECT id FROM transactions WHERE id = ? AND status = 'HOLD' AND shift_id = ?`)
          .get(d.holdTransactionId, openShift.id);
        if (held) {
          db.prepare(`DELETE FROM transaction_items WHERE transaction_id = ?`).run(d.holdTransactionId);
          db.prepare(`DELETE FROM transactions WHERE id = ?`).run(d.holdTransactionId);
        }
      }

      db.prepare(
        `INSERT INTO transactions (
          id, branch_id, shift_id, cashier_id, receipt_number, idempotency_key,
          status, subtotal_amount, total_discount_amount, total_amount,
          print_count, is_offline_created, sync_status, completed_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'SYNCED', ?, ?, ?)`
      ).run(
        trxId,
        user.branchId,
        openShift.id,
        user.id,
        receiptNumber,
        d.idempotencyKey,
        d.mode === "COMPLETE" ? "COMPLETED" : "HOLD",
        subtotalAmount,
        totalDiscountAmount,
        totalAmount,
        d.mode === "COMPLETE" ? now : null,
        now,
        now
      );

      const insertItem = db.prepare(
        `INSERT INTO transaction_items (
          id, transaction_id, product_id, product_name, sku, qty,
          unit_price, discount_type, discount_value, discount_per_unit,
          final_unit_price, line_total, refunded_qty
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
      );

      const mutations = [];
      for (const ci of computedItems) {
        insertItem.run(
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
        );

        if (d.mode === "COMPLETE") {
          mutations.push(
            applyStockMutation(db, {
              branchId: user.branchId,
              productId: ci.productId,
              actorId: user.id,
              movementType: "SALE",
              qtyDelta: -ci.qty,
              referenceType: "TRANSACTION",
              referenceId: trxId,
              note: `Penjualan ${receiptNumber}`,
            })
          );
          db.prepare(`UPDATE products SET has_transactions = 1 WHERE id = ? AND has_transactions = 0`).run(
            ci.productId
          );
        }
      }

      let paymentRecord = null;
      if (d.mode === "COMPLETE" && d.payment) {
        const payId = newId("pay");
        db.prepare(
          `INSERT INTO payments (
            id, transaction_id, method, amount, received_amount, change_amount, reference_number, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          payId,
          trxId,
          d.payment.method,
          totalAmount,
          receivedAmount,
          changeAmount,
          d.payment.referenceNumber?.trim() || null,
          now
        );
        paymentRecord = {
          id: payId,
          method: d.payment.method,
          amount: totalAmount,
          received_amount: receivedAmount,
          change_amount: changeAmount,
          reference_number: d.payment.referenceNumber?.trim() || null,
        };
      }

      logAudit(db, {
        branchId: user.branchId,
        actorId: user.id,
        action: d.mode === "COMPLETE" ? "TRANSACTION_COMPLETED" : "TRANSACTION_HELD",
        entityType: "TRANSACTION",
        entityId: trxId,
        newValues: { receiptNumber, totalAmount, itemCount: computedItems.length },
      });

      const savedTrx = db.prepare(`SELECT * FROM transactions WHERE id = ?`).get(trxId) as Record<string, unknown>;
      const savedItems = db.prepare(`SELECT * FROM transaction_items WHERE transaction_id = ?`).all(trxId);

      return {
        transaction: {
          ...savedTrx,
          cashier_name: user.fullName,
          items: savedItems,
          payment: paymentRecord,
        },
        mutations,
        deduplicated: false,
      };
    });

    if (result.mutations.length > 0) {
      broadcastStockMutations(user.branchId, "SALE", result.mutations);
    }

    return NextResponse.json(
      { transaction: result.transaction, deduplicated: result.deduplicated },
      { status: result.deduplicated ? 200 : 201 }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg === "NO_OPEN_SHIFT") {
      return NextResponse.json(
        { error: "NO_OPEN_SHIFT", message: "Buka shift terlebih dahulu sebelum melakukan transaksi" },
        { status: 422 }
      );
    }
    if (msg.startsWith("INSUFFICIENT_STOCK:")) {
      return NextResponse.json(
        { error: "INSUFFICIENT_STOCK", message: msg.replace("INSUFFICIENT_STOCK:", "Stok tidak cukup: ") },
        { status: 422 }
      );
    }
    if (msg === "INSUFFICIENT_PAYMENT") {
      return NextResponse.json(
        { error: "INSUFFICIENT_PAYMENT", message: "Uang diterima kurang dari total bayar" },
        { status: 400 }
      );
    }
    if (msg.startsWith("PRODUCT_UNAVAILABLE:")) {
      return NextResponse.json(
        { error: "PRODUCT_UNAVAILABLE", message: "Produk tidak tersedia atau nonaktif" },
        { status: 422 }
      );
    }
    console.error("Transaction error:", err);
    return NextResponse.json({ error: "INTERNAL_ERROR", message: "Gagal memproses transaksi" }, { status: 500 });
  }
}
