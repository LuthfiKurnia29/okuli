import { DatabaseSync } from "node:sqlite";
import { newId, nowIso } from "./db";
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
 * Must be called inside `withImmediateTransaction(db => ...)`.
 * Enforces append-only `stock_movements` + atomic `inventory_balances` update.
 */
export function applyStockMutation(
  db: DatabaseSync,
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
): StockMutationResult {
  const now = nowIso();

  const bal = db
    .prepare(
      `SELECT ib.id, ib.qty_on_hand, ib.version, p.min_stock, p.name
       FROM inventory_balances ib
       JOIN products p ON p.id = ib.product_id
       WHERE ib.branch_id = ? AND ib.product_id = ?`
    )
    .get(params.branchId, params.productId) as
    | {
        id: string;
        qty_on_hand: number;
        version: number;
        min_stock: number;
        name: string;
      }
    | undefined;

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

  db.prepare(
    `UPDATE inventory_balances
     SET qty_on_hand = ?, version = version + 1, updated_at = ?
     WHERE id = ?`
  ).run(safeBalanceAfter, now, bal.id);

  db.prepare(
    `INSERT INTO stock_movements (
      id, branch_id, product_id, actor_id, movement_type,
      qty_delta, balance_before, balance_after,
      reference_type, reference_id, note, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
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
