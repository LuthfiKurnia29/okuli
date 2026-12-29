import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { getDb, nowIso } from "@/lib/db";
import { logAudit } from "@/lib/audit";

const updateBranchSchema = z.object({
  name: z.string().min(2).max(120),
  address: z.string().max(300).optional().nullable(),
  phone: z.string().max(40).optional().nullable(),
});

export async function GET() {
  const { user, errorResponse } = await requireAuth(["ADMIN_GUDANG", "OWNER"]);
  if (errorResponse || !user) return errorResponse;

  const db = await getDb();
  const branch = await db
    .prepare(`SELECT id, code, name, address, phone, is_active, updated_at FROM branches WHERE id = ?`)
    .bind(user.branchId)
    .first();

  return NextResponse.json({ branch });
}

export async function PATCH(req: NextRequest) {
  const { user, errorResponse } = await requireAuth(["OWNER"]);
  if (errorResponse || !user) return errorResponse;

  const body = await req.json();
  const parsed = updateBranchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "Nama cabang wajib diisi (min 2 karakter)" },
      { status: 400 }
    );
  }

  const db = await getDb();
  const existing = await db
    .prepare(`SELECT id, code, name, address, phone FROM branches WHERE id = ?`)
    .bind(user.branchId)
    .first<Record<string, unknown>>();

  if (!existing) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "Cabang tidak ditemukan" },
      { status: 404 }
    );
  }

  const name = parsed.data.name.trim();
  const address = parsed.data.address?.trim() || null;
  const phone = parsed.data.phone?.trim() || null;

  await db
    .prepare(`UPDATE branches SET name = ?, address = ?, phone = ?, updated_at = ? WHERE id = ?`)
    .bind(name, address, phone, nowIso(), user.branchId)
    .run();

  await logAudit(db, {
    branchId: user.branchId,
    actorId: user.id,
    action: "BRANCH_UPDATED",
    entityType: "BRANCH",
    entityId: user.branchId,
    oldValues: existing,
    newValues: { name, address, phone },
  });

  return NextResponse.json({ ok: true });
}
