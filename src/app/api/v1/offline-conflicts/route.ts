import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { getDb } from "@/lib/db";

export async function GET() {
  const { user, errorResponse } = await requireAuth(["OWNER", "KASIR"]);
  if (errorResponse || !user) return errorResponse;

  const db = getDb();
  const rows = db
    .prepare(
      `SELECT * FROM offline_transaction_conflicts
       WHERE branch_id = ?
       ORDER BY CASE WHEN status = 'PENDING_REVIEW' THEN 0 ELSE 1 END, created_at DESC
       LIMIT 50`
    )
    .all(user.branchId);

  return NextResponse.json({ conflicts: rows });
}
