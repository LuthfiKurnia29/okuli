import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { getDb, withImmediateTransaction } from "@/lib/db";
import { applyStockMutation, broadcastStockMutations } from "@/lib/inventory";
import { logAudit } from "@/lib/audit";

export async function GET(req: NextRequest) {
  const { user, errorResponse } = await requireAuth();
  if (errorResponse || !user) return errorResponse;

  const { searchParams } = new URL(req.url);
  const productId = searchParams.get("productId");
  const limit = Math.min(Number(searchParams.get("limit") || 100), 300);

  const db = getDb();
  const where = ["sm.branch_id = ?"];
  const params: (string | number)[] = [user.branchId];
  if (productId) {
    where.push("sm.product_id = ?");
    params.push(productId);
  }

  const movements = db
    .prepare(
      `SELECT sm.*, p.name as product_name, p.sku, u.full_name as actor_name
       FROM stock_movements sm
       JOIN products p ON p.id = sm.product_id
       JOIN users u ON u.id = sm.actor_id
       WHERE ${where.join(" AND ")}
       ORDER BY sm.created_at DESC
       LIMIT ?`
    )
    .all(...params, limit);

  return NextResponse.json({ movements });
}

const adjustSchema = z.object({
  productId: z.string().min(1),
  qtyDelta: z.number().int().refine((v) => v !== 0, "Perubahan stok tidak boleh 0"),
  note: z.string().min(3).max(300),
});

export async function POST(req: NextRequest) {
  const { user, errorResponse } = await requireAuth(["ADMIN_GUDANG", "OWNER"]);
  if (errorResponse || !user) return errorResponse;

  const body = await req.json();
  const parsed = adjustSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "Produk, jumlah perubahan, dan alasan wajib diisi" },
      { status: 400 }
    );
  }

  try {
    const mut = withImmediateTransaction((db) => {
      const m = applyStockMutation(db, {
        branchId: user.branchId,
        productId: parsed.data.productId,
        actorId: user.id,
        movementType: "ADJUSTMENT",
        qtyDelta: parsed.data.qtyDelta,
        referenceType: "MANUAL_ADJUSTMENT",
        referenceId: parsed.data.productId,
        note: parsed.data.note.trim(),
      });

      logAudit(db, {
        branchId: user.branchId,
        actorId: user.id,
        action: "STOCK_ADJUSTMENT",
        entityType: "PRODUCT",
        entityId: parsed.data.productId,
        oldValues: { qtyOnHand: m.balanceBefore },
        newValues: { qtyOnHand: m.balanceAfter, qtyDelta: m.qtyDelta },
        reason: parsed.data.note.trim(),
      });

      return m;
    });

    broadcastStockMutations(user.branchId, "ADJUSTMENT", [mut]);
    return NextResponse.json({ movement: mut }, { status: 201 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg.startsWith("INSUFFICIENT_STOCK:")) {
      return NextResponse.json(
        { error: "INSUFFICIENT_STOCK", message: "Stok tidak boleh menjadi negatif" },
        { status: 422 }
      );
    }
    return NextResponse.json({ error: "INTERNAL_ERROR" }, { status: 500 });
  }
}
