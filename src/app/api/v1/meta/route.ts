import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { getDb, newId, nowIso } from "@/lib/db";

export async function GET() {
  const { user, errorResponse } = await requireAuth();
  if (errorResponse || !user) return errorResponse;

  const db = await getDb();
  const [categoriesRes, unitsRes, suppliersRes, cashiersRes] = await Promise.all([
    db
      .prepare(`SELECT id, name FROM categories WHERE is_active = 1 AND deleted_at IS NULL ORDER BY name ASC`)
      .all(),
    db
      .prepare(`SELECT id, name FROM units WHERE is_active = 1 AND deleted_at IS NULL ORDER BY name ASC`)
      .all(),
    db
      .prepare(`SELECT id, name, contact_name, phone, email FROM suppliers WHERE branch_id = ? AND is_active = 1 ORDER BY name ASC`)
      .bind(user.branchId)
      .all(),
    db
      .prepare(`SELECT id, full_name, username, role FROM users WHERE branch_id = ? AND deleted_at IS NULL ORDER BY full_name ASC`)
      .bind(user.branchId)
      .all(),
  ]);

  return NextResponse.json({
    categories: categoriesRes.results,
    units: unitsRes.results,
    suppliers: suppliersRes.results,
    cashiers: cashiersRes.results,
  });
}

const createMetaSchema = z.object({
  type: z.enum(["category", "unit"]),
  name: z.string().min(1).max(60),
});

export async function POST(req: NextRequest) {
  const { user, errorResponse } = await requireAuth(["ADMIN_GUDANG", "OWNER"]);
  if (errorResponse || !user) return errorResponse;

  const body = await req.json();
  const parsed = createMetaSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "VALIDATION_ERROR", message: "Nama wajib diisi" }, { status: 400 });
  }

  const db = await getDb();
  const table = parsed.data.type === "category" ? "categories" : "units";
  const prefix = parsed.data.type === "category" ? "cat" : "unit";
  const existing = await db
    .prepare(`SELECT id FROM ${table} WHERE LOWER(name) = LOWER(?)`)
    .bind(parsed.data.name.trim())
    .first();
  if (existing) {
    return NextResponse.json({ error: "DUPLICATE", message: "Nama sudah ada" }, { status: 409 });
  }

  const id = newId(prefix);
  const now = nowIso();
  await db
    .prepare(`INSERT INTO ${table} (id, name, is_active, created_at, updated_at) VALUES (?, ?, 1, ?, ?)`)
    .bind(id, parsed.data.name.trim(), now, now)
    .run();

  return NextResponse.json({ id, name: parsed.data.name.trim() }, { status: 201 });
}
