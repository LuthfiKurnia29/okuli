import { D1Database, newId, nowIso } from "./db";
import { emitStockUpdate } from "./events";

export type MovementType =
  | "SALE"
  | "REFUND_RESTOCK"
  | "PO_RECEIPT"
  | "ADJUSTMENT"
  | "OPNAME";

export interface StockMutationResult {
  productId: string;
  balanceBefore: number;
  balanceAfter: number;
  qtyDelta: number;
  minStock: number;
}

/**
 * Enforces append-only `stock_movements` + atomic `inventory_balances` update on D1.
 * Uses conditional UPDATE + db.batch() to keep balance and ledger consistent.
 */
export async function applyStockMutation(
  db: D1Database,
  params: {
    branchId: string;
    productId: string;
    actorId: string;
    movementType: MovementType;
    qtyDelta: number;
    referenceType: string;
    referenceId: string;
    note?: string | null;
    allowNegativeOverride?: boolean;
  }
): Promise<StockMutationResult> {
  const now = nowIso();

  const bal = await db
    .prepare(
      `SELECT ib.id, ib.qty_on_hand, ib.version, p.min_stock, p.name
       FROM inventory_balances ib
       JOIN products p ON p.id = ib.product_id
       WHERE ib.branch_id = ? AND ib.product_id = ?`
    )
    .bind(params.branchId, params.productId)
    .first<{
      id: string;
      qty_on_hand: number;
      version: number;
      min_stock: number;
      name: string;
    }>();

  if (!bal) {
    throw new Error(`INVENTORY_NOT_FOUND:${params.productId}`);
  }

  const balanceBefore = bal.qty_on_hand;
  const balanceAfter = balanceBefore + params.qtyDelta;

  if (balanceAfter < 0 && !params.allowNegativeOverride) {
    throw new Error(
      `INSUFFICIENT_STOCK:${bal.name} (tersedia ${balanceBefore}, diminta ${Math.abs(params.qtyDelta)})`
    );
  }

  const safeBalanceAfter = Math.max(0, balanceAfter);

  const updateStmt = db
    .prepare(
      `UPDATE inventory_balances
       SET qty_on_hand = ?, version = version + 1, updated_at = ?
       WHERE id = ? AND version = ?`
    )
    .bind(safeBalanceAfter, now, bal.id, bal.version);

  const insertMovStmt = db
    .prepare(
      `INSERT INTO stock_movements (
        id, branch_id, product_id, actor_id, movement_type,
        qty_delta, balance_before, balance_after,
        reference_type, reference_id, note, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      newId("mov"),
      params.branchId,
      params.productId,
      params.actorId,
      params.movementType,
      params.qtyDelta,
      balanceBefore,
      safeBalanceAfter,
      params.referenceType,
      params.referenceId,
      params.note ?? null,
      now
    );

  const [updateRes] = await db.batch([updateStmt, insertMovStmt]);
  if ((updateRes.meta?.changes ?? 0) === 0) {
    throw new Error(
      `STOCK_CONFLICT:${bal.name} sedang diubah oleh transaksi lain, silakan coba lagi`
    );
  }

  return {
    productId: params.productId,
    balanceBefore,
    balanceAfter: safeBalanceAfter,
    qtyDelta: params.qtyDelta,
    minStock: bal.min_stock,
  };
}

export function broadcastStockMutations(
  branchId: string,
  movementType: string,
  mutations: StockMutationResult[]
) {
  const ts = nowIso();
  for (const m of mutations) {
    emitStockUpdate({
      type: m.balanceAfter <= m.minStock ? "LOW_STOCK_ALERT" : "STOCK_UPDATED",
      branchId,
      productId: m.productId,
      qtyOnHand: m.balanceAfter,
      movementType,
      timestamp: ts,
    });
  }
}
