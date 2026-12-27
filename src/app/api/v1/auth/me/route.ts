import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getDb } from "@/lib/db";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const db = getDb();
  const branch = db
    .prepare(`SELECT id, code, name, address, phone FROM branches WHERE id = ?`)
    .get(user.branchId);
  return NextResponse.json({ user, branch });
}
