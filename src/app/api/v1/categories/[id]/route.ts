import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { getDb, nowIso } from "@/lib/db";
import { logAudit } from "@/lib/audit";

const updateSchema = z.object({
  name: z.string().min(1).max(60).optional(),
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
  const parsed = updateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "Data kategori tidak valid" },
      { status: 400 }
    );
  }

  const db = await getDb();
  const existing = await db
    .prepare(`SELECT id, name, is_active FROM categories WHERE id = ? AND deleted_at IS NULL`)
    .bind(id)
    .first<{ id: string; name: string; is_active: number }>();

  if (!existing) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "Kategori tidak ditemukan" },
      { status: 404 }
    );
  }

  const nextName = parsed.data.name !== undefined ? parsed.data.name.trim() : existing.name;
  if (nextName.toLowerCase() !== existing.name.toLowerCase()) {
    const dup = await db
      .prepare(`SELECT id FROM categories WHERE LOWER(name) = LOWER(?) AND id != ?`)
      .bind(nextName, id)
      .first();
    if (dup) {
      return NextResponse.json(
        { error: "DUPLICATE", message: "Nama kategori sudah digunakan" },
        { status: 409 }
      );
    }
  }

  const nextActive =
    parsed.data.isActive !== undefined ? (parsed.data.isActive ? 1 : 0) : existing.is_active;

  await db
    .prepare(`UPDATE categories SET name = ?, is_active = ?, updated_at = ? WHERE id = ?`)
    .bind(nextName, nextActive, nowIso(), id)
    .run();

  await logAudit(db, {
    branchId: user.branchId,
    actorId: user.id,
    action: "CATEGORY_UPDATED",
    entityType: "CATEGORY",
    entityId: id,
    oldValues: existing,
    newValues: { name: nextName, is_active: nextActive },
  });

  return NextResponse.json({ ok: true });
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { user, errorResponse } = await requireAuth(["ADMIN_GUDANG", "OWNER"]);
  if (errorResponse || !user) return errorResponse;

  const { id } = await context.params;
  const db = await getDb();
  const existing = await db
    .prepare(`SELECT id, name FROM categories WHERE id = ? AND deleted_at IS NULL`)
    .bind(id)
    .first<{ id: string; name: string }>();

  if (!existing) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "Kategori tidak ditemukan" },
      { status: 404 }
    );
  }

  const used = await db
    .prepare(`SELECT COUNT(*) as cnt FROM products WHERE category_id = ? AND deleted_at IS NULL`)
    .bind(id)
    .first<{ cnt: number }>();

  if ((used?.cnt ?? 0) > 0) {
    return NextResponse.json(
      {
        error: "IN_USE",
        message: "Kategori masih digunakan oleh produk. Nonaktifkan saja atau pindahkan produk terlebih dahulu.",
      },
      { status: 422 }
    );
  }

  const now = nowIso();
  await db
    .prepare(`UPDATE categories SET is_active = 0, deleted_at = ?, updated_at = ? WHERE id = ?`)
    .bind(now, now, id)
    .run();

  await logAudit(db, {
    branchId: user.branchId,
    actorId: user.id,
    action: "CATEGORY_DELETED",
    entityType: "CATEGORY",
    entityId: id,
    oldValues: existing,
  });

  return NextResponse.json({ ok: true });
}
