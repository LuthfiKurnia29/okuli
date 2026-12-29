import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { getDb, newId, nowIso } from "@/lib/db";
import { logAudit } from "@/lib/audit";

const createSchema = z.object({
  name: z.string().min(1, "Nama kategori wajib diisi").max(60),
});

export async function GET() {
  const { user, errorResponse } = await requireAuth(["ADMIN_GUDANG", "OWNER"]);
  if (errorResponse || !user) return errorResponse;

  const db = await getDb();
  const { results: categories } = await db
    .prepare(
      `SELECT c.id, c.name, c.is_active, c.created_at, c.updated_at,
              (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id AND p.deleted_at IS NULL) as product_count
       FROM categories c
       WHERE c.deleted_at IS NULL
       ORDER BY c.is_active DESC, c.name ASC`
    )
    .all();

  return NextResponse.json({ categories });
}

export async function POST(req: NextRequest) {
  const { user, errorResponse } = await requireAuth(["ADMIN_GUDANG", "OWNER"]);
  if (errorResponse || !user) return errorResponse;

  const body = await req.json();
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "Nama kategori wajib diisi (maks 60 karakter)" },
      { status: 400 }
    );
  }

  const name = parsed.data.name.trim();
  const db = await getDb();
  const existing = await db
    .prepare(`SELECT id, deleted_at FROM categories WHERE LOWER(name) = LOWER(?)`)
    .bind(name)
    .first<{ id: string; deleted_at: string | null }>();

  if (existing && !existing.deleted_at) {
    return NextResponse.json(
      { error: "DUPLICATE", message: "Kategori dengan nama tersebut sudah ada" },
      { status: 409 }
    );
  }

  const now = nowIso();
  if (existing && existing.deleted_at) {
    await db
      .prepare(`UPDATE categories SET name = ?, is_active = 1, deleted_at = NULL, updated_at = ? WHERE id = ?`)
      .bind(name, now, existing.id)
      .run();
    await logAudit(db, {
      branchId: user.branchId,
      actorId: user.id,
      action: "CATEGORY_RESTORED",
      entityType: "CATEGORY",
      entityId: existing.id,
      newValues: { name },
    });
    return NextResponse.json({ id: existing.id, name }, { status: 201 });
  }

  const id = newId("cat");
  await db
    .prepare(`INSERT INTO categories (id, name, is_active, created_at, updated_at) VALUES (?, ?, 1, ?, ?)`)
    .bind(id, name, now, now)
    .run();

  await logAudit(db, {
    branchId: user.branchId,
    actorId: user.id,
    action: "CATEGORY_CREATED",
    entityType: "CATEGORY",
    entityId: id,
    newValues: { name },
  });

  return NextResponse.json({ id, name }, { status: 201 });
}
