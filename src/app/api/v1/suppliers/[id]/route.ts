import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { getDb, nowIso } from "@/lib/db";

const updateSupplierSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  contactName: z.string().max(100).optional().nullable(),
  phone: z.string().max(40).optional().nullable(),
  email: z.string().email().optional().or(z.literal("")).nullable(),
  address: z.string().max(300).optional().nullable(),
  isActive: z.boolean().optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { user, errorResponse } = await requireAuth(["ADMIN_GUDANG", "OWNER"]);
  if (errorResponse || !user) return errorResponse;

  const { id } = await context.params;
  const body = await req.json();
  const parsed = updateSupplierSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "VALIDATION_ERROR" }, { status: 400 });
  }

  const db = await getDb();
  const existing = await db
    .prepare(`SELECT * FROM suppliers WHERE id = ? AND branch_id = ?`)
    .bind(id, user.branchId)
    .first<Record<string, unknown>>();
  if (!existing) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }

  const d = parsed.data;
  await db
    .prepare(
      `UPDATE suppliers SET
        name = ?, contact_name = ?, phone = ?, email = ?, address = ?, is_active = ?, updated_at = ?
       WHERE id = ?`
    )
    .bind(
      d.name !== undefined ? d.name.trim() : existing.name,
      d.contactName !== undefined ? d.contactName?.trim() || null : existing.contact_name,
      d.phone !== undefined ? d.phone?.trim() || null : existing.phone,
      d.email !== undefined ? d.email?.trim() || null : existing.email,
      d.address !== undefined ? d.address?.trim() || null : existing.address,
      d.isActive !== undefined ? (d.isActive ? 1 : 0) : existing.is_active,
      nowIso(),
      id
    )
    .run();

  return NextResponse.json({ ok: true });
}
