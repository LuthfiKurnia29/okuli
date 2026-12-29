import { NextRequest, NextResponse } from "next/server";
import { requireAuth, getBusinessDate } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { ensureDailySession, getDailyRecap } from "@/lib/daily-session";

export async function GET(req: NextRequest) {
  const { user, errorResponse } = await requireAuth();
  if (errorResponse || !user) return errorResponse;

  const { searchParams } = new URL(req.url);
  const startDate = searchParams.get("startDate") || getBusinessDate();
  const endDate = searchParams.get("endDate") || getBusinessDate();
  const cashierId = searchParams.get("cashierId") || "";
  const categoryId = searchParams.get("categoryId") || "";
  const paymentMethod = searchParams.get("paymentMethod") || "";

  const db = await getDb();
  await ensureDailySession(db, user, { ensureForUser: false });

  // Kasir can only see their own shift summary
  const effectiveCashierId = user.role === "KASIR" ? user.id : cashierId;

  const trxWhere = [
    "t.branch_id = ?",
    "t.status IN ('COMPLETED','PARTIALLY_REFUNDED','REFUNDED','VOIDED')",
    "date(datetime(t.completed_at, '+7 hours')) >= ?",
    "date(datetime(t.completed_at, '+7 hours')) <= ?",
  ];
  const trxParams: string[] = [user.branchId, startDate, endDate];

  if (effectiveCashierId) {
    trxWhere.push("t.cashier_id = ?");
    trxParams.push(effectiveCashierId);
  }
  if (paymentMethod) {
    trxWhere.push("p.method = ?");
    trxParams.push(paymentMethod);
  }
  if (categoryId) {
    trxWhere.push(
      "EXISTS (SELECT 1 FROM transaction_items ti JOIN products pr ON pr.id = ti.product_id WHERE ti.transaction_id = t.id AND pr.category_id = ?)"
    );
    trxParams.push(categoryId);
  }

  const { results: transactions } = await db
    .prepare(
      `SELECT t.id, t.receipt_number, t.status, t.subtotal_amount, t.total_discount_amount,
              t.total_amount, t.completed_at, t.is_offline_created,
              u.full_name as cashier_name, p.method as payment_method, p.reference_number
       FROM transactions t
       JOIN users u ON u.id = t.cashier_id
       LEFT JOIN payments p ON p.transaction_id = t.id
       WHERE ${trxWhere.join(" AND ")}
       ORDER BY t.completed_at DESC`
    )
    .bind(...trxParams)
    .all<{
      id: string;
      receipt_number: string;
      status: string;
      subtotal_amount: number;
      total_discount_amount: number;
      total_amount: number;
      completed_at: string;
      is_offline_created: number;
      cashier_name: string;
      payment_method: string;
      reference_number: string | null;
    }>();

  // Approved refunds in range
  const refundWhere = [
    "t.branch_id = ?",
    "r.status = 'APPROVED'",
    "r.business_date >= ?",
    "r.business_date <= ?",
  ];
  const refundParams: string[] = [user.branchId, startDate, endDate];
  if (effectiveCashierId) {
    refundWhere.push("t.cashier_id = ?");
    refundParams.push(effectiveCashierId);
  }
  if (paymentMethod) {
    refundWhere.push("r.refund_method = ?");
    refundParams.push(paymentMethod);
  }

  const { results: approvedRefunds } = await db
    .prepare(
      `SELECT r.id, r.type, r.refund_method, r.total_refund_amount, r.business_date, r.reason,
              t.receipt_number
       FROM refunds r
       JOIN transactions t ON t.id = r.transaction_id
       WHERE ${refundWhere.join(" AND ")}
       ORDER BY r.approved_at DESC`
    )
    .bind(...refundParams)
    .all<{
      id: string;
      type: string;
      refund_method: string;
      total_refund_amount: number;
      business_date: string;
      reason: string;
      receipt_number: string;
    }>();

  const grossSales = transactions.reduce((s, t) => s + t.total_amount, 0);
  const totalRefunds = approvedRefunds.reduce((s, r) => s + r.total_refund_amount, 0);
  const netSales = grossSales - totalRefunds;

  // Best selling products
  const bestSellersWhere = [
    "t.branch_id = ?",
    "t.status IN ('COMPLETED','PARTIALLY_REFUNDED')",
    "date(datetime(t.completed_at, '+7 hours')) >= ?",
    "date(datetime(t.completed_at, '+7 hours')) <= ?",
  ];
  const bestParams: string[] = [user.branchId, startDate, endDate];
  if (categoryId) {
    bestSellersWhere.push("pr.category_id = ?");
    bestParams.push(categoryId);
  }
  if (effectiveCashierId) {
    bestSellersWhere.push("t.cashier_id = ?");
    bestParams.push(effectiveCashierId);
  }

  const { results: bestSellers } = await db
    .prepare(
      `SELECT ti.product_id, ti.product_name, ti.sku,
              SUM(ti.qty - ti.refunded_qty) as net_qty,
              SUM((ti.qty - ti.refunded_qty) * ti.final_unit_price) as net_revenue
       FROM transaction_items ti
       JOIN transactions t ON t.id = ti.transaction_id
       JOIN products pr ON pr.id = ti.product_id
       WHERE ${bestSellersWhere.join(" AND ")}
       GROUP BY ti.product_id, ti.product_name, ti.sku
       HAVING net_qty > 0
       ORDER BY net_qty DESC
       LIMIT 10`
    )
    .bind(...bestParams)
    .all();

  // Low stock products
  const { results: lowStockProducts } = await db
    .prepare(
      `SELECT p.id, p.sku, p.name, p.min_stock, p.purchase_price, p.default_supplier_id,
              s.name as supplier_name, COALESCE(ib.qty_on_hand, 0) as qty_on_hand
       FROM products p
       LEFT JOIN suppliers s ON s.id = p.default_supplier_id
       LEFT JOIN inventory_balances ib ON ib.product_id = p.id AND ib.branch_id = p.branch_id
       WHERE p.branch_id = ? AND p.is_active = 1 AND p.deleted_at IS NULL
         AND COALESCE(ib.qty_on_hand, 0) <= p.min_stock
       ORDER BY (COALESCE(ib.qty_on_hand, 0) - p.min_stock) ASC`
    )
    .bind(user.branchId)
    .all();

  // Closed shifts with cash variance
  const shiftWhere = [
    "s.branch_id = ?",
    "date(datetime(s.opened_at, '+7 hours')) >= ?",
    "date(datetime(s.opened_at, '+7 hours')) <= ?",
  ];
  const shiftParams: string[] = [user.branchId, startDate, endDate];
  if (effectiveCashierId) {
    shiftWhere.push("s.cashier_id = ?");
    shiftParams.push(effectiveCashierId);
  }
  const { results: shifts } = await db
    .prepare(
      `SELECT s.*, u.full_name as cashier_name
       FROM shifts s
       JOIN users u ON u.id = s.cashier_id
       WHERE ${shiftWhere.join(" AND ")}
       ORDER BY s.opened_at DESC`
    )
    .bind(...shiftParams)
    .all();

  const dailyRecap = await getDailyRecap(db, user.branchId, {
    startDate,
    endDate,
    cashierId: effectiveCashierId || undefined,
    paymentMethod: paymentMethod || undefined,
    categoryId: categoryId || undefined,
  });

  const totalIncome = dailyRecap.reduce((s, d) => s + d.totalIncome, 0);
  const totalExpense = dailyRecap.reduce((s, d) => s + d.totalExpense, 0);

  return NextResponse.json({
    summary: {
      grossSales,
      totalRefunds,
      netSales,
      totalIncome,
      totalExpense,
      netBalance: totalIncome - totalExpense,
      transactionCount: transactions.length,
      refundCount: approvedRefunds.length,
      lowStockCount: lowStockProducts.length,
    },
    dailyRecap,
    transactions,
    approvedRefunds,
    bestSellers,
    lowStockProducts,
    shifts,
  });
}
