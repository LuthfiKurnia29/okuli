import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth, getBusinessDate } from "@/lib/auth";
import { newId, nowIso, withImmediateTransaction } from "@/lib/db";
import { calculateLineItem, DiscountType } from "@/lib/pricing";
import { applyStockMutation, broadcastStockMutations } from "@/lib/inventory";
import { logAudit } from "@/lib/audit";

const resolveSchema = z.object({
  action: z.enum(["FORCE_APPLY", "REJECT"]),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { user, errorResponse } = await requireAuth(["OWNER"]);
  if (errorResponse || !user) return errorResponse;

  const { id } = await context.params;
  const body = await req.json();
  const parsed = resolveSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "VALIDATION_ERROR" }, { status: 400 });
  }

  try {
    const mutations = withImmediateTransaction((db) => {
      const conf = db
        .prepare(`SELECT * FROM offline_transaction_conflicts WHERE id = ? AND branch_id = ?`)
        .get(id, user.branchId) as
        | {
            id: string;
            shift_id: string;
            client_transaction_id: string;
            idempotency_key: string;
            payload_json: string;
            status: string;
          }
        | undefined;

      if (!conf) throw new Error("NOT_FOUND");
      if (conf.status !== "PENDING_REVIEW") throw new Error("ALREADY_RESOLVED");

      const now = nowIso();
      if (parsed.data.action === "REJECT") {
        db.prepare(
          `UPDATE offline_transaction_conflicts
           SET status = 'REJECTED', reviewed_by = ?, reviewed_at = ?, updated_at = ?
           WHERE id = ?`
        ).run(user.id, now, now, id);

        logAudit(db, {
          branchId: user.branchId,
          actorId: user.id,
          action: "OFFLINE_CONFLICT_REJECTED",
          entityType: "OFFLINE_CONFLICT",
          entityId: id,
        });
        return [];
      }

      // FORCE_APPLY
      const payload = JSON.parse(conf.payload_json) as {
        cashierId: string;
        receivedAmount: number;
        createdAt: string;
        items: Array<{ productId: string; qty: number }>;
      };

      const trxId = newId("trx");
      const dateCompact = getBusinessDate(payload.createdAt).replace(/-/g, "");
      const seqRow = db
        .prepare(`SELECT COUNT(*) as cnt FROM transactions WHERE receipt_number LIKE ?`)
        .get(`INV-OFF-${dateCompact}-%`) as { cnt: number };
      const receiptNumber = `INV-OFF-${dateCompact}-${String(seqRow.cnt + 1).padStart(4, "0")}`;

      let subtotal = 0;
      let totalDiscount = 0;
      let totalAmount = 0;
      const itemsToSave = [];

      for (const item of payload.items) {
        const prod = db
          .prepare(`SELECT * FROM products WHERE id = ?`)
          .get(item.productId) as {
          id: string;
          name: string;
          sku: string;
          selling_price: number;
          discount_type: DiscountType;
          discount_value: number;
          discount_is_active: number;
        };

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
        itemsToSave.push({ ...calc, productId: prod.id, name: prod.name, sku: prod.sku, qty: item.qty, discountType: prod.discount_type, discountValue: prod.discount_value });
      }

      db.prepare(
        `INSERT INTO transactions (
          id, branch_id, shift_id, cashier_id, receipt_number, idempotency_key,
          status, subtotal_amount, total_discount_amount, total_amount,
          print_count, is_offline_created, sync_status, completed_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'COMPLETED', ?, ?, ?, 0, 1, 'SYNCED', ?, ?, ?)`
      ).run(
        trxId,
        user.branchId,
        conf.shift_id,
        payload.cashierId || user.id,
        receiptNumber,
        conf.idempotency_key,
        subtotal,
        totalDiscount,
        totalAmount,
        payload.createdAt,
        payload.createdAt,
        now
      );

      const allMut = [];
      for (const ci of itemsToSave) {
        db.prepare(
          `INSERT INTO transaction_items (
            id, transaction_id, product_id, product_name, sku, qty,
            unit_price, discount_type, discount_value, discount_per_unit,
            final_unit_price, line_total, refunded_qty
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
        ).run(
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
        allMut.push(
          applyStockMutation(db, {
            branchId: user.branchId,
            productId: ci.productId,
            actorId: user.id,
            movementType: "SALE",
            qtyDelta: -ci.qty,
            referenceType: "OFFLINE_FORCE_APPLY",
            referenceId: trxId,
            note: `Force apply konflik offline ${receiptNumber}`,
            allowNegativeOverride: true,
          })
        );
      }

      db.prepare(
        `INSERT INTO payments (
          id, transaction_id, method, amount, received_amount, change_amount, created_at
        ) VALUES (?, ?, 'CASH', ?, ?, ?, ?)`
      ).run(
        newId("pay"),
        trxId,
        totalAmount,
        payload.receivedAmount,
        Math.max(0, payload.receivedAmount - totalAmount),
        payload.createdAt
      );

      db.prepare(
        `UPDATE offline_transaction_conflicts
         SET status = 'RESOLVED_APPLIED', reviewed_by = ?, reviewed_at = ?, updated_at = ?
         WHERE id = ?`
      ).run(user.id, now, now, id);

      logAudit(db, {
        branchId: user.branchId,
        actorId: user.id,
        action: "OFFLINE_CONFLICT_FORCE_APPLIED",
        entityType: "OFFLINE_CONFLICT",
        entityId: id,
        newValues: { trxId, receiptNumber },
      });

      return allMut;
    });

    if (mutations.length > 0) {
      broadcastStockMutations(user.branchId, "SALE", mutations);
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg === "NOT_FOUND") return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
    if (msg === "ALREADY_RESOLVED") return NextResponse.json({ error: "ALREADY_RESOLVED" }, { status: 422 });
    return NextResponse.json({ error: "INTERNAL_ERROR" }, { status: 500 });
  }
}
