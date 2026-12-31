import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { getDb, newId, nowIso } from "@/lib/db";
import { calculateDiscountPerUnit, DiscountType } from "@/lib/pricing";
import { logAudit } from "@/lib/audit";
import { applyStockMutation, broadcastStockMutations } from "@/lib/inventory";

export async function GET(req: NextRequest) {
  const { user, errorResponse } = await requireAuth();
  if (errorResponse || !user) return errorResponse;

  const { searchParams } = new URL(req.url);
  const q = (searchParams.get("q") || "").trim();
  const barcode = (searchParams.get("barcode") || "").trim();
  const categoryId = searchParams.get("categoryId") || "";
  const activeOnly = searchParams.get("activeOnly") === "true";
  const lowStockOnly = searchParams.get("lowStockOnly") === "true";
  const limit = Math.min(Number(searchParams.get("limit") || 200), 500);
  const offset = Math.max(Number(searchParams.get("offset") || 0), 0);

  const db = await getDb();
  const where: string[] = ["p.branch_id = ?", "p.deleted_at IS NULL"];
  const params: (string | number)[] = [user.branchId];

  if (barcode) {
    where.push("p.barcode = ?");
    params.push(barcode);
  } else if (q) {
    where.push("(LOWER(p.name) LIKE LOWER(?) OR LOWER(p.sku) LIKE LOWER(?) OR p.barcode = ?)");
    const like = `%${q}%`;
    params.push(like, like, q);
  }

  if (categoryId) {
    where.push("p.category_id = ?");
    params.push(categoryId);
  }
  if (activeOnly) {
    where.push("p.is_active = 1");
  }
  if (lowStockOnly) {
    where.push("p.is_active = 1 AND COALESCE(ib.qty_on_hand, 0) <= p.min_stock");
  }

  const { results: rows } = await db
    .prepare(
      `SELECT
        p.id, p.branch_id, p.category_id, c.name as category_name,
        p.unit_id, u.name as unit_name, p.default_supplier_id,
        s.name as supplier_name,
        p.sku, p.barcode, p.name, p.purchase_price, p.selling_price,
        p.min_stock, p.discount_type, p.discount_value, p.discount_is_active,
        p.is_active, p.has_transactions, p.created_at, p.updated_at,
        COALESCE(ib.qty_on_hand, 0) as qty_on_hand
      FROM products p
      JOIN categories c ON c.id = p.category_id
      JOIN units u ON u.id = p.unit_id
      LEFT JOIN suppliers s ON s.id = p.default_supplier_id
      LEFT JOIN inventory_balances ib ON ib.product_id = p.id AND ib.branch_id = p.branch_id
      WHERE ${where.join(" AND ")}
      ORDER BY p.name ASC
      LIMIT ? OFFSET ?`
    )
    .bind(...params, limit, offset)
    .all<{
      id: string;
      branch_id: string;
      category_id: string;
      category_name: string;
      unit_id: string;
      unit_name: string;
      default_supplier_id: string | null;
      supplier_name: string | null;
      sku: string;
      barcode: string | null;
      name: string;
      purchase_price: number;
      selling_price: number;
      min_stock: number;
      discount_type: DiscountType;
      discount_value: number;
      discount_is_active: number;
      is_active: number;
      has_transactions: number;
      created_at: string;
      updated_at: string;
      qty_on_hand: number;
    }>();

  const products = rows.map((r) => {
    const discountPerUnit = calculateDiscountPerUnit(
      r.selling_price,
      r.discount_type,
      r.discount_value,
      r.discount_is_active
    );
    return {
      ...r,
      discount_per_unit: discountPerUnit,
      final_price: r.selling_price - discountPerUnit,
    };
  });

  return NextResponse.json({ products });
}

const createProductSchema = z.object({
  sku: z.string().max(50).optional().nullable(),
  barcode: z.string().max(64).optional().nullable(),
  name: z.string().min(1).max(150),
  categoryId: z.string().min(1),
  unitId: z.string().min(1),
  defaultSupplierId: z.string().optional().nullable(),
  purchasePrice: z.number().int().min(0),
  sellingPrice: z.number().int().min(0),
  minStock: z.number().int().min(0).default(0),
  initialStock: z.number().int().min(0).default(0),
  discountType: z.enum(["PERCENT", "AMOUNT"]).optional().nullable(),
  discountValue: z.number().int().min(0).default(0),
  discountIsActive: z.boolean().default(false),
});

export async function POST(req: NextRequest) {
  const { user, errorResponse } = await requireAuth(["ADMIN_GUDANG", "OWNER"]);
  if (errorResponse || !user) return errorResponse;

  const body = await req.json();
  const parsed = createProductSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "Data produk tidak valid", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const d = parsed.data;
  const barcode = d.barcode?.trim() ? d.barcode.trim() : null;

  // Validate discount (US-15)
  if (d.discountType === "PERCENT" && d.discountValue > 100) {
    return NextResponse.json(
      { error: "INVALID_DISCOUNT", message: "Diskon persen tidak boleh lebih dari 100%" },
      { status: 400 }
    );
  }
  const discPerUnit = calculateDiscountPerUnit(
    d.sellingPrice,
    d.discountType ?? null,
    d.discountValue,
    true
  );
  if (d.discountType === "AMOUNT" && d.discountValue > d.sellingPrice) {
    return NextResponse.json(
      { error: "INVALID_DISCOUNT", message: "Diskon nominal tidak boleh melebihi harga jual" },
      { status: 400 }
    );
  }
  if (discPerUnit > d.sellingPrice) {
    return NextResponse.json(
      { error: "INVALID_DISCOUNT", message: "Nilai diskon melebihi harga jual" },
      { status: 400 }
    );
  }

  try {
    const db = await getDb();
    let finalSku = d.sku?.trim() || "";
    if (finalSku) {
      const dupSku = await db
        .prepare(`SELECT id FROM products WHERE LOWER(sku) = LOWER(?)`)
        .bind(finalSku)
        .first();
      if (dupSku) {
        throw new Error("DUPLICATE_SKU");
      }
    } else {
      for (let attempt = 0; attempt < 5; attempt++) {
        const candidate = `SKU-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
        const dup = await db
          .prepare(`SELECT id FROM products WHERE LOWER(sku) = LOWER(?)`)
          .bind(candidate)
          .first();
        if (!dup) {
          finalSku = candidate;
          break;
        }
      }
      if (!finalSku) {
        throw new Error("SKU_GENERATION_FAILED");
      }
    }
    if (barcode) {
      const dupBarcode = await db
        .prepare(`SELECT id FROM products WHERE barcode = ?`)
        .bind(barcode)
        .first();
      if (dupBarcode) {
        throw new Error("DUPLICATE_BARCODE");
      }
    }

    const id = newId("prd");
    const now = nowIso();
    await db.batch([
      db
        .prepare(
          `INSERT INTO products (
            id, branch_id, category_id, unit_id, default_supplier_id,
            sku, barcode, name, purchase_price, selling_price, min_stock,
            discount_type, discount_value, discount_is_active,
            is_active, has_transactions, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?)`
        )
        .bind(
          id,
          user.branchId,
          d.categoryId,
          d.unitId,
          d.defaultSupplierId || null,
          finalSku,
          barcode,
          d.name.trim(),
          d.purchasePrice,
          d.sellingPrice,
          d.minStock,
          d.discountType ?? null,
          d.discountValue,
          d.discountIsActive ? 1 : 0,
          now,
          now
        ),
      db
        .prepare(
          `INSERT INTO inventory_balances (id, branch_id, product_id, qty_on_hand, version, updated_at)
           VALUES (?, ?, ?, 0, 1, ?)`
        )
        .bind(newId("bal"), user.branchId, id, now),
    ]);

    const mutations = [];
    if (d.initialStock > 0) {
      mutations.push(
        await applyStockMutation(db, {
          branchId: user.branchId,
          productId: id,
          actorId: user.id,
          movementType: "ADJUSTMENT",
          qtyDelta: d.initialStock,
          referenceType: "PRODUCT_INIT",
          referenceId: id,
          note: "Stok awal produk baru",
        })
      );
    }

    await logAudit(db, {
      branchId: user.branchId,
      actorId: user.id,
      action: "PRODUCT_CREATED",
      entityType: "PRODUCT",
      entityId: id,
      newValues: { ...d, sku: finalSku, barcode },
    });

    if (mutations.length > 0) {
      broadcastStockMutations(user.branchId, "ADJUSTMENT", mutations);
    }

    return NextResponse.json({ id }, { status: 201 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg === "DUPLICATE_SKU") {
      return NextResponse.json({ error: "DUPLICATE_SKU", message: "SKU sudah digunakan" }, { status: 409 });
    }
    if (msg === "DUPLICATE_BARCODE") {
      return NextResponse.json({ error: "DUPLICATE_BARCODE", message: "Barcode sudah digunakan" }, { status: 409 });
    }
    console.error("Create product error:", err);
    return NextResponse.json({ error: "INTERNAL_ERROR", message: "Gagal membuat produk" }, { status: 500 });
  }
}
