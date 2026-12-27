import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import fs from "node:fs";
import bcrypt from "bcryptjs";
import crypto from "node:crypto";

const DB_DIR = path.join(process.cwd(), "data");
const DB_PATH = path.join(DB_DIR, "okuli.db");
export const UPLOAD_DIR = path.join(DB_DIR, "uploads");

declare global {
  var __okuliDb: DatabaseSync | undefined;
  var __okuliDbInitialized: boolean | undefined;
}

function getDatabaseInstance(): DatabaseSync {
  if (!globalThis.__okuliDb) {
    if (!fs.existsSync(DB_DIR)) {
      fs.mkdirSync(DB_DIR, { recursive: true });
    }
    if (!fs.existsSync(UPLOAD_DIR)) {
      fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    }
    const db = new DatabaseSync(DB_PATH);
    db.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
    `);
    globalThis.__okuliDb = db;
  }
  return globalThis.__okuliDb;
}

export function getDb(): DatabaseSync {
  const db = getDatabaseInstance();
  if (!globalThis.__okuliDbInitialized) {
    initSchemaAndSeed(db);
    globalThis.__okuliDbInitialized = true;
  }
  return db;
}

export function withImmediateTransaction<T>(fn: (db: DatabaseSync) => T): T {
  const db = getDb();
  db.exec("BEGIN IMMEDIATE;");
  try {
    const result = fn(db);
    db.exec("COMMIT;");
    return result;
  } catch (err) {
    try {
      db.exec("ROLLBACK;");
    } catch {
      // Ignore rollback errors if already rolled back
    }
    throw err;
  }
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function newId(prefix = ""): string {
  const uuid = crypto.randomUUID();
  return prefix ? `${prefix}_${uuid}` : uuid;
}

function initSchemaAndSeed(db: DatabaseSync) {
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS branches (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      address TEXT,
      phone TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      branch_id TEXT NOT NULL REFERENCES branches(id),
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('KASIR','ADMIN_GUDANG','OWNER')),
      is_active INTEGER NOT NULL DEFAULT 1,
      failed_login_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT,
      last_login_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS categories (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS units (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS suppliers (
      id TEXT PRIMARY KEY,
      branch_id TEXT NOT NULL REFERENCES branches(id),
      name TEXT NOT NULL,
      contact_name TEXT,
      phone TEXT,
      email TEXT,
      address TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      branch_id TEXT NOT NULL REFERENCES branches(id),
      category_id TEXT NOT NULL REFERENCES categories(id),
      unit_id TEXT NOT NULL REFERENCES units(id),
      default_supplier_id TEXT REFERENCES suppliers(id),
      sku TEXT NOT NULL UNIQUE,
      barcode TEXT UNIQUE,
      name TEXT NOT NULL,
      purchase_price INTEGER NOT NULL CHECK (purchase_price >= 0),
      selling_price INTEGER NOT NULL CHECK (selling_price >= 0),
      min_stock INTEGER NOT NULL DEFAULT 0 CHECK (min_stock >= 0),
      discount_type TEXT CHECK (discount_type IN ('PERCENT','AMOUNT')),
      discount_value INTEGER NOT NULL DEFAULT 0 CHECK (discount_value >= 0),
      discount_is_active INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      has_transactions INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS inventory_balances (
      id TEXT PRIMARY KEY,
      branch_id TEXT NOT NULL REFERENCES branches(id),
      product_id TEXT NOT NULL REFERENCES products(id),
      qty_on_hand INTEGER NOT NULL DEFAULT 0 CHECK (qty_on_hand >= 0),
      version INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      UNIQUE(branch_id, product_id)
    );

    CREATE TABLE IF NOT EXISTS stock_movements (
      id TEXT PRIMARY KEY,
      branch_id TEXT NOT NULL REFERENCES branches(id),
      product_id TEXT NOT NULL REFERENCES products(id),
      actor_id TEXT NOT NULL REFERENCES users(id),
      movement_type TEXT NOT NULL CHECK (movement_type IN ('SALE','REFUND_RESTOCK','PO_RECEIPT','ADJUSTMENT','OPNAME')),
      qty_delta INTEGER NOT NULL,
      balance_before INTEGER NOT NULL,
      balance_after INTEGER NOT NULL,
      reference_type TEXT NOT NULL,
      reference_id TEXT NOT NULL,
      note TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS shifts (
      id TEXT PRIMARY KEY,
      branch_id TEXT NOT NULL REFERENCES branches(id),
      cashier_id TEXT NOT NULL REFERENCES users(id),
      status TEXT NOT NULL CHECK (status IN ('OPEN','CLOSED')),
      opening_cash INTEGER NOT NULL CHECK (opening_cash >= 0),
      expected_cash INTEGER,
      actual_cash INTEGER,
      cash_variance INTEGER,
      variance_note TEXT,
      opened_at TEXT NOT NULL,
      closed_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS cash_movements (
      id TEXT PRIMARY KEY,
      shift_id TEXT NOT NULL REFERENCES shifts(id),
      actor_id TEXT NOT NULL REFERENCES users(id),
      type TEXT NOT NULL CHECK (type IN ('CASH_IN','CASH_OUT')),
      amount INTEGER NOT NULL CHECK (amount > 0),
      note TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id TEXT PRIMARY KEY,
      branch_id TEXT NOT NULL REFERENCES branches(id),
      shift_id TEXT NOT NULL REFERENCES shifts(id),
      cashier_id TEXT NOT NULL REFERENCES users(id),
      receipt_number TEXT UNIQUE,
      idempotency_key TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL CHECK (status IN ('HOLD','COMPLETED','VOIDED','PARTIALLY_REFUNDED','REFUNDED')),
      subtotal_amount INTEGER NOT NULL DEFAULT 0,
      total_discount_amount INTEGER NOT NULL DEFAULT 0,
      total_amount INTEGER NOT NULL DEFAULT 0,
      print_count INTEGER NOT NULL DEFAULT 0,
      is_offline_created INTEGER NOT NULL DEFAULT 0,
      sync_status TEXT NOT NULL DEFAULT 'SYNCED' CHECK (sync_status IN ('SYNCED','PENDING_REVIEW')),
      completed_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS transaction_items (
      id TEXT PRIMARY KEY,
      transaction_id TEXT NOT NULL REFERENCES transactions(id),
      product_id TEXT NOT NULL REFERENCES products(id),
      product_name TEXT NOT NULL,
      sku TEXT NOT NULL,
      qty INTEGER NOT NULL CHECK (qty > 0),
      unit_price INTEGER NOT NULL CHECK (unit_price >= 0),
      discount_type TEXT CHECK (discount_type IN ('PERCENT','AMOUNT')),
      discount_value INTEGER NOT NULL DEFAULT 0,
      discount_per_unit INTEGER NOT NULL DEFAULT 0,
      final_unit_price INTEGER NOT NULL CHECK (final_unit_price >= 0),
      line_total INTEGER NOT NULL CHECK (line_total >= 0),
      refunded_qty INTEGER NOT NULL DEFAULT 0 CHECK (refunded_qty >= 0)
    );

    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      transaction_id TEXT NOT NULL REFERENCES transactions(id),
      method TEXT NOT NULL CHECK (method IN ('CASH','QRIS','CARD')),
      amount INTEGER NOT NULL CHECK (amount >= 0),
      received_amount INTEGER NOT NULL CHECK (received_amount >= 0),
      change_amount INTEGER NOT NULL DEFAULT 0 CHECK (change_amount >= 0),
      reference_number TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS refunds (
      id TEXT PRIMARY KEY,
      transaction_id TEXT NOT NULL REFERENCES transactions(id),
      shift_id TEXT NOT NULL REFERENCES shifts(id),
      business_date TEXT NOT NULL,
      requested_by TEXT NOT NULL REFERENCES users(id),
      approved_by TEXT REFERENCES users(id),
      type TEXT NOT NULL CHECK (type IN ('VOID','REFUND')),
      status TEXT NOT NULL CHECK (status IN ('PENDING','APPROVED','REJECTED')),
      refund_method TEXT NOT NULL CHECK (refund_method IN ('CASH','QRIS','CARD')),
      total_refund_amount INTEGER NOT NULL CHECK (total_refund_amount >= 0),
      reason TEXT NOT NULL,
      approved_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS refund_items (
      id TEXT PRIMARY KEY,
      refund_id TEXT NOT NULL REFERENCES refunds(id),
      transaction_item_id TEXT NOT NULL REFERENCES transaction_items(id),
      product_id TEXT NOT NULL REFERENCES products(id),
      qty INTEGER NOT NULL CHECK (qty > 0),
      unit_refund_amount INTEGER NOT NULL CHECK (unit_refund_amount >= 0),
      line_refund_amount INTEGER NOT NULL CHECK (line_refund_amount >= 0),
      is_restockable INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS stock_opnames (
      id TEXT PRIMARY KEY,
      branch_id TEXT NOT NULL REFERENCES branches(id),
      created_by TEXT NOT NULL REFERENCES users(id),
      approved_by TEXT REFERENCES users(id),
      status TEXT NOT NULL CHECK (status IN ('DRAFT','PENDING_APPROVAL','APPROVED','REJECTED')),
      note TEXT,
      approved_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS stock_opname_items (
      id TEXT PRIMARY KEY,
      stock_opname_id TEXT NOT NULL REFERENCES stock_opnames(id),
      product_id TEXT NOT NULL REFERENCES products(id),
      system_qty_snapshot INTEGER NOT NULL,
      physical_qty INTEGER NOT NULL,
      sold_after_counted_qty INTEGER NOT NULL DEFAULT 0,
      adjusted_qty INTEGER,
      variance_qty INTEGER,
      counted_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS purchase_orders (
      id TEXT PRIMARY KEY,
      branch_id TEXT NOT NULL REFERENCES branches(id),
      supplier_id TEXT NOT NULL REFERENCES suppliers(id),
      po_number TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL CHECK (status IN ('DRAFT','APPROVED','SENT','PARTIALLY_RECEIVED','COMPLETED','CANCELLED')),
      expected_delivery_date TEXT,
      total_amount INTEGER NOT NULL DEFAULT 0,
      share_token_hash TEXT UNIQUE,
      share_token_expires_at TEXT,
      share_token_revoked_at TEXT,
      sent_via TEXT CHECK (sent_via IN ('EMAIL','WHATSAPP')),
      sent_at TEXT,
      note TEXT,
      created_by TEXT NOT NULL REFERENCES users(id),
      approved_by TEXT REFERENCES users(id),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS purchase_order_items (
      id TEXT PRIMARY KEY,
      purchase_order_id TEXT NOT NULL REFERENCES purchase_orders(id),
      product_id TEXT NOT NULL REFERENCES products(id),
      ordered_qty INTEGER NOT NULL CHECK (ordered_qty > 0),
      received_qty INTEGER NOT NULL DEFAULT 0 CHECK (received_qty >= 0),
      unit_cost INTEGER NOT NULL CHECK (unit_cost >= 0),
      line_total INTEGER NOT NULL CHECK (line_total >= 0)
    );

    CREATE TABLE IF NOT EXISTS po_receipts (
      id TEXT PRIMARY KEY,
      purchase_order_id TEXT NOT NULL REFERENCES purchase_orders(id),
      received_by TEXT NOT NULL REFERENCES users(id),
      approved_by TEXT REFERENCES users(id),
      has_over_receipt INTEGER NOT NULL DEFAULT 0,
      note TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS po_receipt_items (
      id TEXT PRIMARY KEY,
      po_receipt_id TEXT NOT NULL REFERENCES po_receipts(id),
      purchase_order_item_id TEXT NOT NULL REFERENCES purchase_order_items(id),
      product_id TEXT NOT NULL REFERENCES products(id),
      received_qty INTEGER NOT NULL CHECK (received_qty >= 0),
      damaged_qty INTEGER NOT NULL DEFAULT 0 CHECK (damaged_qty >= 0),
      actual_unit_cost INTEGER NOT NULL CHECK (actual_unit_cost >= 0),
      note TEXT
    );

    CREATE TABLE IF NOT EXISTS supplier_communications (
      id TEXT PRIMARY KEY,
      branch_id TEXT NOT NULL REFERENCES branches(id),
      supplier_id TEXT NOT NULL REFERENCES suppliers(id),
      purchase_order_id TEXT REFERENCES purchase_orders(id),
      actor_id TEXT NOT NULL REFERENCES users(id),
      channel TEXT NOT NULL CHECK (channel IN ('WHATSAPP','EMAIL','PHONE','IN_PERSON','NOTE')),
      content TEXT NOT NULL,
      attachment_name TEXT,
      attachment_path TEXT,
      attachment_size INTEGER,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS offline_transaction_conflicts (
      id TEXT PRIMARY KEY,
      branch_id TEXT NOT NULL REFERENCES branches(id),
      shift_id TEXT NOT NULL REFERENCES shifts(id),
      client_transaction_id TEXT NOT NULL UNIQUE,
      idempotency_key TEXT NOT NULL UNIQUE,
      payload_json TEXT NOT NULL,
      conflict_reason TEXT NOT NULL,
      conflict_details_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING_REVIEW' CHECK (status IN ('PENDING_REVIEW','RESOLVED_APPLIED','REJECTED')),
      reviewed_by TEXT REFERENCES users(id),
      reviewed_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      branch_id TEXT NOT NULL REFERENCES branches(id),
      actor_id TEXT NOT NULL REFERENCES users(id),
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      old_values_json TEXT,
      new_values_json TEXT,
      reason TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_stock_mov_prod_time ON stock_movements(product_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_trx_branch_date ON transactions(branch_id, completed_at);
    CREATE INDEX IF NOT EXISTS idx_refunds_trx_date ON refunds(transaction_id, business_date);
    CREATE INDEX IF NOT EXISTS idx_offline_conflicts_status ON offline_transaction_conflicts(branch_id, status, created_at);
  `);

  const branchCount = db.prepare("SELECT COUNT(*) as cnt FROM branches").get() as { cnt: number };
  if (branchCount.cnt === 0) {
    seedInitialData(db);
  }
}

function seedInitialData(db: DatabaseSync) {
  const now = nowIso();
  const branchId = "br_main";

  db.prepare(`
    INSERT INTO branches (id, code, name, address, phone, is_active, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 1, ?, ?)
  `).run(branchId, "OKL-01", "OkuliStore Pusat", "Jl. Merdeka No. 88, Jakarta Pusat", "021-5550199", now, now);

  // Seed users matching PRD Personas: Sari (Owner), Budi (Admin Gudang), Rina (Kasir)
  const ownerHash = bcrypt.hashSync("owner123", 10);
  const adminHash = bcrypt.hashSync("gudang123", 10);
  const kasirHash = bcrypt.hashSync("kasir123", 10);

  const insertUser = db.prepare(`
    INSERT INTO users (id, branch_id, username, password_hash, full_name, role, is_active, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
  `);
  insertUser.run("usr_owner", branchId, "sari", ownerHash, "Sari (Owner)", "OWNER", now, now);
  insertUser.run("usr_admin", branchId, "budi", adminHash, "Budi (Admin Gudang)", "ADMIN_GUDANG", now, now);
  insertUser.run("usr_kasir", branchId, "rina", kasirHash, "Rina (Kasir)", "KASIR", now, now);

  // Categories
  const categories = [
    ["cat_minuman", "Minuman"],
    ["cat_makanan", "Makanan & Snack"],
    ["cat_sembako", "Sembako"],
    ["cat_kebersihan", "Kebersihan & Rumah Tangga"],
    ["cat_atk", "Alat Tulis"],
  ];
  const insertCat = db.prepare(`
    INSERT INTO categories (id, name, is_active, created_at, updated_at) VALUES (?, ?, 1, ?, ?)
  `);
  for (const [id, name] of categories) {
    insertCat.run(id, name, now, now);
  }

  // Units
  const units = [
    ["unit_pcs", "Pcs"],
    ["unit_btl", "Botol"],
    ["unit_pack", "Pack"],
    ["unit_kg", "Kg"],
    ["unit_dus", "Dus"],
  ];
  const insertUnit = db.prepare(`
    INSERT INTO units (id, name, is_active, created_at, updated_at) VALUES (?, ?, 1, ?, ?)
  `);
  for (const [id, name] of units) {
    insertUnit.run(id, name, now, now);
  }

  // Suppliers
  const insertSup = db.prepare(`
    INSERT INTO suppliers (id, branch_id, name, contact_name, phone, email, address, is_active, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
  `);
  insertSup.run("sup_segar", branchId, "PT Segar Nusantara", "Pak Hendra", "6281234567890", "order@segarnusantara.id", "Kawasan Industri Pulogadung Blok B2", now, now);
  insertSup.run("sup_makmur", branchId, "CV Makmur Jaya", "Ibu Dewi", "6281987654321", "sales@makmurjaya.co.id", "Jl. Raya Bogor KM 24", now, now);

  // Sample Products (including PRD US-04 test case items + low stock items for US-09)
  const sampleProducts = [
    {
      id: "prd_kopi",
      categoryId: "cat_minuman",
      unitId: "unit_btl",
      supplierId: "sup_segar",
      sku: "SKU-001",
      barcode: "899100100001",
      name: "Kopi Susu Gula Aren 250ml",
      purchasePrice: 10000,
      sellingPrice: 15000,
      minStock: 10,
      qty: 45,
      discountType: "PERCENT",
      discountValue: 10,
      discountActive: 1,
    },
    {
      id: "prd_roti",
      categoryId: "cat_makanan",
      unitId: "unit_pcs",
      supplierId: "sup_makmur",
      sku: "SKU-002",
      barcode: "899100100002",
      name: "Roti Cokelat Keju",
      purchasePrice: 8500,
      sellingPrice: 12500,
      minStock: 12,
      qty: 30,
      discountType: null,
      discountValue: 0,
      discountActive: 0,
    },
    {
      id: "prd_air",
      categoryId: "cat_minuman",
      unitId: "unit_btl",
      supplierId: "sup_segar",
      sku: "SKU-003",
      barcode: "899100100003",
      name: "Air Mineral 600ml",
      purchasePrice: 2200,
      sellingPrice: 4000,
      minStock: 24,
      qty: 18, // Low stock!
      discountType: null,
      discountValue: 0,
      discountActive: 0,
    },
    {
      id: "prd_teh",
      categoryId: "cat_minuman",
      unitId: "unit_btl",
      supplierId: "sup_segar",
      sku: "SKU-004",
      barcode: "899100100004",
      name: "Teh Melati Botol 350ml",
      purchasePrice: 3500,
      sellingPrice: 5500,
      minStock: 15,
      qty: 8, // Low stock!
      discountType: "AMOUNT",
      discountValue: 500,
      discountActive: 1,
    },
    {
      id: "prd_beras",
      categoryId: "cat_sembako",
      unitId: "unit_pack",
      supplierId: "sup_makmur",
      sku: "SKU-005",
      barcode: "899100100005",
      name: "Beras Premium 5kg",
      purchasePrice: 64000,
      sellingPrice: 74500,
      minStock: 8,
      qty: 5, // Low stock!
      discountType: null,
      discountValue: 0,
      discountActive: 0,
    },
    {
      id: "prd_sabun",
      categoryId: "cat_kebersihan",
      unitId: "unit_pcs",
      supplierId: "sup_makmur",
      sku: "SKU-006",
      barcode: "899100100006",
      name: "Sabun Cuci Piring 750ml",
      purchasePrice: 11000,
      sellingPrice: 16000,
      minStock: 10,
      qty: 22,
      discountType: null,
      discountValue: 0,
      discountActive: 0,
    },
    {
      id: "prd_mie",
      categoryId: "cat_makanan",
      unitId: "unit_pcs",
      supplierId: "sup_makmur",
      sku: "SKU-007",
      barcode: "899100100007",
      name: "Mi Instan Goreng",
      purchasePrice: 2600,
      sellingPrice: 3500,
      minStock: 40,
      qty: 120,
      discountType: null,
      discountValue: 0,
      discountActive: 0,
    },
    {
      id: "prd_pulpen",
      categoryId: "cat_atk",
      unitId: "unit_pcs",
      supplierId: "sup_makmur",
      sku: "SKU-008",
      barcode: "899100100008",
      name: "Pulpen Gel Hitam 0.5mm",
      purchasePrice: 2500,
      sellingPrice: 4500,
      minStock: 20,
      qty: 50,
      discountType: null,
      discountValue: 0,
      discountActive: 0,
    },
  ];

  const insertProd = db.prepare(`
    INSERT INTO products (
      id, branch_id, category_id, unit_id, default_supplier_id,
      sku, barcode, name, purchase_price, selling_price, min_stock,
      discount_type, discount_value, discount_is_active,
      is_active, has_transactions, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?)
  `);
  const insertBal = db.prepare(`
    INSERT INTO inventory_balances (id, branch_id, product_id, qty_on_hand, version, updated_at)
    VALUES (?, ?, ?, ?, 1, ?)
  `);
  const insertMov = db.prepare(`
    INSERT INTO stock_movements (
      id, branch_id, product_id, actor_id, movement_type, qty_delta,
      balance_before, balance_after, reference_type, reference_id, note, created_at
    ) VALUES (?, ?, ?, 'usr_owner', 'ADJUSTMENT', ?, 0, ?, 'SEED', 'INIT', 'Stok awal sistem', ?)
  `);

  for (const p of sampleProducts) {
    insertProd.run(
      p.id, branchId, p.categoryId, p.unitId, p.supplierId,
      p.sku, p.barcode, p.name, p.purchasePrice, p.sellingPrice, p.minStock,
      p.discountType, p.discountValue, p.discountActive, now, now
    );
    insertBal.run(newId("bal"), branchId, p.id, p.qty, now);
    insertMov.run(newId("mov"), branchId, p.id, p.qty, p.qty, now);
  }
}
