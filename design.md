# OkuliStore v1.1 — Technical Architecture & Execution Prompt Package
Tanggal: 26 Desember 2026
Target RDBMS: SQLite (WAL mode, ISO-8601 UTC, uang dalam INTEGER Rupiah)
Gaya API: RESTful JSON (`/api/v1`) + Auth JWT + SSE stok realtime

## 1. Prompt Eksekusi untuk Coding Agent / Backend Lead
Gunakan spesifikasi di bawah ini sebagai *single source of truth* untuk mengimplementasikan backend dan migrasi database OkuliStore:
- Aktifkan `PRAGMA foreign_keys = ON;`, `PRAGMA journal_mode = WAL;`, `PRAGMA busy_timeout = 5000;` pada setiap koneksi.
- Seluruh mutasi stok wajib melalui `inventory_balances` + `stock_movements` (*append-only*) dalam transaksi `BEGIN IMMEDIATE;`.
- Terapkan 5 keputusan final:
  1. Void/refund hanya berlaku pada hari yang sama (`business_date` sesuai zona waktu toko); lewat hari ditolak (`422 REFUND_WINDOW_EXPIRED`).
  2. Pembuatan PO dari peringatan stok menipis selalu dikelompokkan per `supplier_id`.
  3. Persetujuan stock opname memakai `adjusted_qty = physical_qty - sold_after_counted_qty` dan `variance_qty = adjusted_qty - system_qty_snapshot`.
  4. Tautan PDF PO berlaku 7 hari dan otomatis tidak valid/dicabut (`share_token_revoked_at`) bila PO `CANCELLED`.
  5. Konflik stok sinkronisasi offline ditahan di `offline_transaction_conflicts` (`PENDING_REVIEW`) dan baru diproses via `FORCE_APPLY` / `REJECT`.

## 2. DDL SQLite Inti (Siap Eksekusi)
```sql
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

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  category_id TEXT NOT NULL REFERENCES categories(id),
  unit_id TEXT NOT NULL REFERENCES units(id),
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
  supplier_id TEXT NOT NULL,
  po_number TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('DRAFT','APPROVED','SENT','PARTIALLY_RECEIVED','COMPLETED','CANCELLED')),
  expected_delivery_date TEXT,
  total_amount INTEGER NOT NULL DEFAULT 0,
  share_token_hash TEXT UNIQUE,
  share_token_expires_at TEXT,
  share_token_revoked_at TEXT,
  sent_via TEXT CHECK (sent_via IN ('EMAIL','WHATSAPP')),
  sent_at TEXT,
  created_by TEXT NOT NULL REFERENCES users(id),
  approved_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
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