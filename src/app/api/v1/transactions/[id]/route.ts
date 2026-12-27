import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { getDb, nowIso } from "@/lib/db";

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { user, errorResponse } = await requireAuth(["KASIR", "OWNER"]);
  if (errorResponse || !user) return errorResponse;

  const { id } = await context.params;
  const db = getDb();
  const trx = db
    .prepare(`SELECT id, status, cashier_id FROM transactions WHERE id = ? AND branch_id = ?`)
    .get(id, user.branchId) as { id: string; status: string; cashier_id: string } | undefined;

  if (!trx) {
    return NextResponse.json({ error: "NOT_FOUND", message: "Transaksi tidak ditemukan" }, { status: 404 });
  }
  if (trx.status !== "HOLD") {
    return NextResponse.json(
      { error: "CANNOT_DELETE_COMPLETED", message: "Hanya transaksi ditahan (Hold) yang dapat dihapus" },
      { status: 422 }
    );
  }
  if (trx.cashier_id !== user.id && user.role !== "OWNER") {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  db.prepare(`DELETE FROM transaction_items WHERE transaction_id = ?`).run(id);
  db.prepare(`DELETE FROM transactions WHERE id = ?`).run(id);
  return NextResponse.json({ ok: true });
}

export async function POST(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { user, errorResponse } = await requireAuth();
  if (errorResponse || !user) return errorResponse;

  const { id } = await context.params;
  const db = getDb();
  const trx = db
    .prepare(`SELECT id, print_count FROM transactions WHERE id = ? AND branch_id = ?`)
    .get(id, user.branchId) as { id: string; print_count: number } | undefined;

  if (!trx) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }

  const nextCount = trx.print_count + 1;
  db.prepare(`UPDATE transactions SET print_count = ?, updated_at = ? WHERE id = ?`).run(
    nextCount,
    nowIso(),
    id
  );

  return NextResponse.json({ printCount: nextCount, isCopy: nextCount > 1 });
}
