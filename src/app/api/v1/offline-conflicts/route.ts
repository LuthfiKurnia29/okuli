import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { getDb } from "@/lib/db";

export async function GET() {
  const { user, errorResponse } = await requireAuth(["OWNER", "KASIR"]);
  if (errorResponse || !user) return errorResponse;

  const db = await getDb();
  const { results: rows } = await db
    .prepare(
      `SELECT * FROM offline_transaction_conflicts
       WHERE branch_id = ?
       ORDER BY CASE WHEN status = 'PENDING_REVIEW' THEN 0 ELSE 1 END, created_at DESC
       LIMIT 50`
    )
    .bind(user.branchId)
    .all();

  return NextResponse.json({ conflicts: rows });
}
