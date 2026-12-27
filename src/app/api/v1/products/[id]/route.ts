import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { getDb, nowIso, withImmediateTransaction } from "@/lib/db";
import { logAudit } from "@/lib/audit";

const updateProductSchema = z.object({
  sku: z.string().min(1).max(50).optional(),
  barcode: z.string().max(64).optional().nullable(),
  name: z.string().min(1).max(150).optional(),
  categoryId: z.string().min(1).optional(),
  unitId: z.string().min(1).optional(),
  defaultSupplierId: z.string().optional().nullable(),
  purchasePrice: z.number().int().min(0).optional(),
  sellingPrice: z.number().int().min(0).optional(),
  minStock: z.number().int().min(0).optional(),
  discountType: z.enum(["PERCENT", "AMOUNT"]).optional().nullable(),
  discountValue: z.number().int().min(0).optional(),
  discountIsActive: z.boolean().optional(),
  isActive: z.boolean().optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { user, errorResponse } = await requireAuth(["ADMIN_GUDANG", "OWNER"]);
  if (errorResponse || !user) return errorResponse;

  const { id } = await context.params;
  const body = await req.json();
  const parsed = updateProductSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "Data pembaruan produk tidak valid" },
      { status: 400 }
    );
  }

  const d = parsed.data;

  try {
    withImmediateTransaction((db) => {
      const existing = db
        .prepare(`SELECT * FROM products WHERE id = ? AND branch_id = ? AND deleted_at IS NULL`)
        .get(id, user.branchId) as Record<string, unknown> | undefined;

      if (!existing) {
        throw new Error("NOT_FOUND");
      }

      // PRD Section 3: Admin Gudang cannot change selling_price
      if (
        d.sellingPrice !== undefined &&
        d.sellingPrice !== existing.selling_price &&
        user.role !== "OWNER"
      ) {
        throw new Error("FORBIDDEN_PRICE_CHANGE");
      }

      const nextSellingPrice = d.sellingPrice ?? (existing.selling_price as number);
      const nextDiscountType =
        d.discountType !== undefined ? d.discountType : (existing.discount_type as "PERCENT" | "AMOUNT" | null);
      const nextDiscountValue =
        d.discountValue !== undefined ? d.discountValue : (existing.discount_value as number);

      if (nextDiscountType === "PERCENT" && nextDiscountValue > 100) {
        throw new Error("INVALID_DISCOUNT_PERCENT");
      }
      if (nextDiscountType === "AMOUNT" && nextDiscountValue > nextSellingPrice) {
        throw new Error("INVALID_DISCOUNT_AMOUNT");
      }

      if (d.sku !== undefined && d.sku.trim().toLowerCase() !== String(existing.sku).toLowerCase()) {
        const dupSku = db
          .prepare(`SELECT id FROM products WHERE LOWER(sku) = LOWER(?) AND id != ?`)
          .get(d.sku.trim(), id);
        if (dupSku) throw new Error("DUPLICATE_SKU");
      }

      const nextBarcode = d.barcode === undefined ? existing.barcode : d.barcode?.trim() || null;
      if (nextBarcode && nextBarcode !== existing.barcode) {
        const dupBarcode = db
          .prepare(`SELECT id FROM products WHERE barcode = ? AND id != ?`)
          .get(nextBarcode, id);
        if (dupBarcode) throw new Error("DUPLICATE_BARCODE");
      }

      const now = nowIso();
      db.prepare(
        `UPDATE products SET
          sku = ?,
          barcode = ?,
          name = ?,
          category_id = ?,
          unit_id = ?,
          default_supplier_id = ?,
          purchase_price = ?,
          selling_price = ?,
          min_stock = ?,
          discount_type = ?,
          discount_value = ?,
          discount_is_active = ?,
          is_active = ?,
          updated_at = ?
        WHERE id = ?`
      ).run(
        d.sku !== undefined ? d.sku.trim() : existing.sku,
        nextBarcode as string | null,
        d.name !== undefined ? d.name.trim() : existing.name,
        d.categoryId ?? existing.category_id,
        d.unitId ?? existing.unit_id,
        d.defaultSupplierId === undefined ? (existing.default_supplier_id as string | null) : d.defaultSupplierId,
        d.purchasePrice ?? existing.purchase_price,
        nextSellingPrice,
        d.minStock ?? existing.min_stock,
        nextDiscountType,
        nextDiscountValue,
        d.discountIsActive !== undefined ? (d.discountIsActive ? 1 : 0) : existing.discount_is_active,
        d.isActive !== undefined ? (d.isActive ? 1 : 0) : existing.is_active,
        now,
        id
      );

      // Log price or discount changes specifically (US-02 & US-15)
      const priceChanged =
        (d.sellingPrice !== undefined && d.sellingPrice !== existing.selling_price) ||
        (d.purchasePrice !== undefined && d.purchasePrice !== existing.purchase_price);
      const discountChanged =
        (d.discountType !== undefined && d.discountType !== existing.discount_type) ||
        (d.discountValue !== undefined && d.discountValue !== existing.discount_value) ||
        (d.discountIsActive !== undefined && (d.discountIsActive ? 1 : 0) !== existing.discount_is_active);

      if (priceChanged) {
        logAudit(db, {
          branchId: user.branchId,
          actorId: user.id,
          action: "PRODUCT_PRICE_UPDATED",
          entityType: "PRODUCT",
          entityId: id,
          oldValues: {
            purchasePrice: existing.purchase_price,
            sellingPrice: existing.selling_price,
          },
          newValues: {
            purchasePrice: d.purchasePrice ?? existing.purchase_price,
            sellingPrice: nextSellingPrice,
          },
        });
      }

      if (discountChanged) {
        logAudit(db, {
          branchId: user.branchId,
          actorId: user.id,
          action: "PRODUCT_DISCOUNT_UPDATED",
          entityType: "PRODUCT",
          entityId: id,
          oldValues: {
            discountType: existing.discount_type,
            discountValue: existing.discount_value,
            discountIsActive: Boolean(existing.discount_is_active),
          },
          newValues: {
            discountType: nextDiscountType,
            discountValue: nextDiscountValue,
            discountIsActive:
              d.discountIsActive !== undefined ? d.discountIsActive : Boolean(existing.discount_is_active),
          },
        });
      }

      if (!priceChanged && !discountChanged) {
        logAudit(db, {
          branchId: user.branchId,
          actorId: user.id,
          action: "PRODUCT_UPDATED",
          entityType: "PRODUCT",
          entityId: id,
          oldValues: { name: existing.name, isActive: existing.is_active },
          newValues: d,
        });
      }
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg === "NOT_FOUND") {
      return NextResponse.json({ error: "NOT_FOUND", message: "Produk tidak ditemukan" }, { status: 404 });
    }
    if (msg === "FORBIDDEN_PRICE_CHANGE") {
      return NextResponse.json(
        { error: "FORBIDDEN", message: "Hanya Owner yang dapat mengubah harga jual" },
        { status: 403 }
      );
    }
    if (msg === "INVALID_DISCOUNT_PERCENT") {
      return NextResponse.json(
        { error: "INVALID_DISCOUNT", message: "Diskon persen maksimal 100%" },
        { status: 400 }
      );
    }
    if (msg === "INVALID_DISCOUNT_AMOUNT") {
      return NextResponse.json(
        { error: "INVALID_DISCOUNT", message: "Diskon nominal tidak boleh melebihi harga jual" },
        { status: 400 }
      );
    }
    if (msg === "DUPLICATE_SKU") {
      return NextResponse.json({ error: "DUPLICATE_SKU", message: "SKU sudah digunakan" }, { status: 409 });
    }
    if (msg === "DUPLICATE_BARCODE") {
      return NextResponse.json({ error: "DUPLICATE_BARCODE", message: "Barcode sudah digunakan" }, { status: 409 });
    }
    return NextResponse.json({ error: "INTERNAL_ERROR", message: "Gagal memperbarui produk" }, { status: 500 });
  }
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { user, errorResponse } = await requireAuth(["ADMIN_GUDANG", "OWNER"]);
  if (errorResponse || !user) return errorResponse;

  const { id } = await context.params;
  const db = getDb();
  const existing = db
    .prepare(`SELECT id, has_transactions, name FROM products WHERE id = ? AND branch_id = ? AND deleted_at IS NULL`)
    .get(id, user.branchId) as { id: string; has_transactions: number; name: string } | undefined;

  if (!existing) {
    return NextResponse.json({ error: "NOT_FOUND", message: "Produk tidak ditemukan" }, { status: 404 });
  }

  // US-02: Produk yang pernah ditransaksikan hanya bisa dinonaktifkan, tidak dihapus.
  if (existing.has_transactions === 1) {
    return NextResponse.json(
      {
        error: "PRODUCT_HAS_TRANSACTIONS",
        message: "Produk sudah pernah ditransaksikan sehingga tidak dapat dihapus. Nonaktifkan produk sebagai gantinya.",
      },
      { status: 422 }
    );
  }

  const now = nowIso();
  db.prepare(`UPDATE products SET deleted_at = ?, is_active = 0, updated_at = ? WHERE id = ?`).run(now, now, id);
  logAudit(db, {
    branchId: user.branchId,
    actorId: user.id,
    action: "PRODUCT_DELETED",
    entityType: "PRODUCT",
    entityId: id,
    oldValues: { name: existing.name },
  });

  return NextResponse.json({ ok: true });
}
