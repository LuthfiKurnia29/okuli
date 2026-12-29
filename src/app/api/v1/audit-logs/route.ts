import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { getDb } from "@/lib/db";

export async function GET() {
  const { user, errorResponse } = await requireAuth(["OWNER"]);
  if (errorResponse || !user) return errorResponse;

  const db = await getDb();
  const { results: logs } = await db
    .prepare(
      `SELECT al.*, u.full_name as actor_name, u.role as actor_role
       FROM audit_logs al
       JOIN users u ON u.id = al.actor_id
       WHERE al.branch_id = ?
       ORDER BY al.created_at DESC
       LIMIT 150`
    )
    .bind(user.branchId)
    .all();

  return NextResponse.json({ logs });
}
