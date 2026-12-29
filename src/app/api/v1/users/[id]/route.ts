import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { getDb, nowIso } from "@/lib/db";
import { logAudit } from "@/lib/audit";

const updateUserSchema = z.object({
  fullName: z.string().min(2).max(100).optional(),
  role: z.enum(["KASIR", "ADMIN_GUDANG", "OWNER"]).optional(),
  isActive: z.boolean().optional(),
  password: z.string().min(6).max(100).optional(),
  unlock: z.boolean().optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { user, errorResponse } = await requireAuth(["OWNER"]);
  if (errorResponse || !user) return errorResponse;

  const { id } = await context.params;
  const body = await req.json();
  const parsed = updateUserSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "Data pembaruan tidak valid" },
      { status: 400 }
    );
  }

  const db = await getDb();
  const existing = await db
    .prepare(`SELECT id, full_name, role, is_active FROM users WHERE id = ? AND branch_id = ?`)
    .bind(id, user.branchId)
    .first<{ id: string; full_name: string; role: string; is_active: number }>();

  if (!existing) {
    return NextResponse.json({ error: "NOT_FOUND", message: "Pengguna tidak ditemukan" }, { status: 404 });
  }

  if (id === user.id && parsed.data.isActive === false) {
    return NextResponse.json(
      { error: "CANNOT_DEACTIVATE_SELF", message: "Tidak dapat menonaktifkan akun sendiri" },
      { status: 400 }
    );
  }

  const updates: string[] = [];
  const params: (string | number | null)[] = [];

  if (parsed.data.fullName !== undefined) {
    updates.push("full_name = ?");
    params.push(parsed.data.fullName.trim());
  }
  if (parsed.data.role !== undefined) {
    updates.push("role = ?");
    params.push(parsed.data.role);
  }
  if (parsed.data.isActive !== undefined) {
    updates.push("is_active = ?");
    params.push(parsed.data.isActive ? 1 : 0);
  }
  if (parsed.data.password !== undefined) {
    updates.push("password_hash = ?");
    params.push(bcrypt.hashSync(parsed.data.password, 10));
  }
  if (parsed.data.unlock) {
    updates.push("failed_login_attempts = 0", "locked_until = NULL");
  }

  if (updates.length > 0) {
    updates.push("updated_at = ?");
    params.push(nowIso());
    params.push(id);
    await db
      .prepare(`UPDATE users SET ${updates.join(", ")} WHERE id = ?`)
      .bind(...params)
      .run();

    await logAudit(db, {
      branchId: user.branchId,
      actorId: user.id,
      action: "USER_UPDATED",
      entityType: "USER",
      entityId: id,
      oldValues: existing,
      newValues: {
        fullName: parsed.data.fullName,
        role: parsed.data.role,
        isActive: parsed.data.isActive,
        passwordChanged: Boolean(parsed.data.password),
        unlocked: Boolean(parsed.data.unlock),
      },
    });
  }

  return NextResponse.json({ ok: true });
}
