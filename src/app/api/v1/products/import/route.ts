import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { getDb, newId, nowIso, withImmediateTransaction } from "@/lib/db";
import { applyStockMutation, broadcastStockMutations } from "@/lib/inventory";
import { logAudit } from "@/lib/audit";

interface ParsedImportRow {
  rowNumber: number;
  sku: string;
  barcode: string | null;
  name: string;
  category: string;
  unit: string;
  purchasePrice: number;
  sellingPrice: number;
  minStock: number;
  initialStock: number;
  errors: string[];
}

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if ((ch === "," || ch === ";") && !inQuotes) {
      result.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

export async function POST(req: NextRequest) {
  const { user, errorResponse } = await requireAuth(["ADMIN_GUDANG", "OWNER"]);
  if (errorResponse || !user) return errorResponse;

  const body = (await req.json()) as { csvText?: string; mode?: "preview" | "commit" };
  const csvText = body.csvText || "";
  const mode = body.mode || "preview";

  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 2) {
    return NextResponse.json(
      { error: "INVALID_CSV", message: "CSV minimal berisi header dan 1 baris data" },
      { status: 400 }
    );
  }

  const db = getDb();
  const existingSkus = new Set(
    (db.prepare(`SELECT LOWER(sku) as sku FROM products`).all() as Array<{ sku: string }>).map((r) => r.sku)
  );
  const existingBarcodes = new Set(
    (
      db.prepare(`SELECT barcode FROM products WHERE barcode IS NOT NULL`).all() as Array<{ barcode: string }>
    ).map((r) => r.barcode)
  );

  const seenSkus = new Set<string>();
  const seenBarcodes = new Set<string>();
  const parsedRows: ParsedImportRow[] = [];

  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    const [
      sku = "",
      barcodeRaw = "",
      name = "",
      category = "",
      unit = "",
      purchaseRaw = "0",
      sellingRaw = "0",
      minStockRaw = "0",
      initialStockRaw = "0",
    ] = cols;

    const errors: string[] = [];
    const barcode = barcodeRaw.trim() || null;
    const purchasePrice = Number(purchaseRaw);
    const sellingPrice = Number(sellingRaw);
    const minStock = Number(minStockRaw || 0);
    const initialStock = Number(initialStockRaw || 0);

    if (!sku) errors.push("SKU wajib diisi");
    if (!name) errors.push("Nama produk wajib diisi");
    if (!category) errors.push("Kategori wajib diisi");
    if (!unit) errors.push("Satuan wajib diisi");

    if (sku) {
      const lowerSku = sku.toLowerCase();
      if (existingSkus.has(lowerSku)) errors.push("SKU sudah terdaftar di database");
      if (seenSkus.has(lowerSku)) errors.push("SKU duplikat di file CSV");
      seenSkus.add(lowerSku);
    }

    if (barcode) {
      if (existingBarcodes.has(barcode)) errors.push("Barcode sudah terdaftar di database");
      if (seenBarcodes.has(barcode)) errors.push("Barcode duplikat di file CSV");
      seenBarcodes.add(barcode);
    }

    if (!Number.isInteger(purchasePrice) || purchasePrice < 0) errors.push("Harga beli harus bilangan bulat >= 0");
    if (!Number.isInteger(sellingPrice) || sellingPrice < 0) errors.push("Harga jual harus bilangan bulat >= 0");
    if (!Number.isInteger(minStock) || minStock < 0) errors.push("Stok minimum harus bilangan bulat >= 0");
    if (!Number.isInteger(initialStock) || initialStock < 0) errors.push("Stok awal harus bilangan bulat >= 0");

    parsedRows.push({
      rowNumber: i + 1,
      sku,
      barcode,
      name,
      category,
      unit,
      purchasePrice: Number.isFinite(purchasePrice) ? purchasePrice : 0,
      sellingPrice: Number.isFinite(sellingPrice) ? sellingPrice : 0,
      minStock: Number.isFinite(minStock) ? minStock : 0,
      initialStock: Number.isFinite(initialStock) ? initialStock : 0,
      errors,
    });
  }

  const validRows = parsedRows.filter((r) => r.errors.length === 0);
  const invalidRows = parsedRows.filter((r) => r.errors.length > 0);

  if (mode === "preview") {
    return NextResponse.json({
      totalRows: parsedRows.length,
      validCount: validRows.length,
      errorCount: invalidRows.length,
      rows: parsedRows,
    });
  }

  if (validRows.length === 0) {
    return NextResponse.json(
      { error: "NO_VALID_ROWS", message: "Tidak ada baris valid untuk diimpor" },
      { status: 400 }
    );
  }

  const mutations = withImmediateTransaction((txDb) => {
    const now = nowIso();
    const allMutations = [];

    for (const row of validRows) {
      let cat = txDb
        .prepare(`SELECT id FROM categories WHERE LOWER(name) = LOWER(?)`)
        .get(row.category) as { id: string } | undefined;
      if (!cat) {
        const catId = newId("cat");
        txDb
          .prepare(`INSERT INTO categories (id, name, is_active, created_at, updated_at) VALUES (?, ?, 1, ?, ?)`)
          .run(catId, row.category, now, now);
        cat = { id: catId };
      }

      let unit = txDb
        .prepare(`SELECT id FROM units WHERE LOWER(name) = LOWER(?)`)
        .get(row.unit) as { id: string } | undefined;
      if (!unit) {
        const unitId = newId("unit");
        txDb
          .prepare(`INSERT INTO units (id, name, is_active, created_at, updated_at) VALUES (?, ?, 1, ?, ?)`)
          .run(unitId, row.unit, now, now);
        unit = { id: unitId };
      }

      const prodId = newId("prd");
      txDb
        .prepare(
          `INSERT INTO products (
            id, branch_id, category_id, unit_id, sku, barcode, name,
            purchase_price, selling_price, min_stock,
            discount_type, discount_value, discount_is_active,
            is_active, has_transactions, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, 0, 1, 0, ?, ?)`
        )
        .run(
          prodId,
          user.branchId,
          cat.id,
          unit.id,
          row.sku,
          row.barcode,
          row.name,
          row.purchasePrice,
          row.sellingPrice,
          row.minStock,
          now,
          now
        );

      txDb
        .prepare(
          `INSERT INTO inventory_balances (id, branch_id, product_id, qty_on_hand, version, updated_at)
           VALUES (?, ?, ?, 0, 1, ?)`
        )
        .run(newId("bal"), user.branchId, prodId, now);

      if (row.initialStock > 0) {
        allMutations.push(
          applyStockMutation(txDb, {
            branchId: user.branchId,
            productId: prodId,
            actorId: user.id,
            movementType: "ADJUSTMENT",
            qtyDelta: row.initialStock,
            referenceType: "CSV_IMPORT",
            referenceId: prodId,
            note: "Impor CSV stok awal",
          })
        );
      }
    }

    logAudit(txDb, {
      branchId: user.branchId,
      actorId: user.id,
      action: "PRODUCTS_IMPORTED_CSV",
      entityType: "PRODUCT",
      entityId: "BATCH",
      newValues: { importedCount: validRows.length, skippedErrorCount: invalidRows.length },
    });

    return allMutations;
  });

  if (mutations.length > 0) {
    broadcastStockMutations(user.branchId, "ADJUSTMENT", mutations);
  }

  return NextResponse.json({
    importedCount: validRows.length,
    skippedErrorCount: invalidRows.length,
  });
}
