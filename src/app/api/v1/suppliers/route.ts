import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { getDb, newId, nowIso } from "@/lib/db";

export async function GET() {
  const { user, errorResponse } = await requireAuth(["ADMIN_GUDANG", "OWNER"]);
  if (errorResponse || !user) return errorResponse;

  const db = await getDb();
  const { results: suppliers } = await db
    .prepare(`SELECT * FROM suppliers WHERE branch_id = ? ORDER BY is_active DESC, name ASC`)
    .bind(user.branchId)
    .all();

  return NextResponse.json({ suppliers });
}

const supplierSchema = z.object({
  name: z.string().min(2).max(120),
  contactName: z.string().max(100).optional().nullable(),
  phone: z.string().max(40).optional().nullable(),
  email: z.string().email().optional().or(z.literal("")).nullable(),
  address: z.string().max(300).optional().nullable(),
});

export async function POST(req: NextRequest) {
  const { user, errorResponse } = await requireAuth(["ADMIN_GUDANG", "OWNER"]);
  if (errorResponse || !user) return errorResponse;

  const body = await req.json();
  const parsed = supplierSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "VALIDATION_ERROR", message: "Nama supplier wajib diisi" }, { status: 400 });
  }

  const db = await getDb();
  const id = newId("sup");
  const now = nowIso();
  await db
    .prepare(
      `INSERT INTO suppliers (id, branch_id, name, contact_name, phone, email, address, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
    )
    .bind(
      id,
      user.branchId,
      parsed.data.name.trim(),
      parsed.data.contactName?.trim() || null,
      parsed.data.phone?.trim() || null,
      parsed.data.email?.trim() || null,
      parsed.data.address?.trim() || null,
      now,
      now
    )
    .run();

  return NextResponse.json({ id }, { status: 201 });
}
