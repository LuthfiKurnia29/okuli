import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { getDb, newId, nowIso } from "@/lib/db";

export async function GET() {
  const { user, errorResponse } = await requireAuth();
  if (errorResponse || !user) return errorResponse;

  const db = getDb();
  const categories = db
    .prepare(`SELECT id, name FROM categories WHERE is_active = 1 AND deleted_at IS NULL ORDER BY name ASC`)
    .all();
  const units = db
    .prepare(`SELECT id, name FROM units WHERE is_active = 1 AND deleted_at IS NULL ORDER BY name ASC`)
    .all();
  const suppliers = db
    .prepare(`SELECT id, name, contact_name, phone, email FROM suppliers WHERE branch_id = ? AND is_active = 1 ORDER BY name ASC`)
    .all(user.branchId);
  const cashiers = db
    .prepare(`SELECT id, full_name, username, role FROM users WHERE branch_id = ? AND deleted_at IS NULL ORDER BY full_name ASC`)
    .all(user.branchId);

  return NextResponse.json({ categories, units, suppliers, cashiers });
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

  const db = getDb();
  const table = parsed.data.type === "category" ? "categories" : "units";
  const prefix = parsed.data.type === "category" ? "cat" : "unit";
  const existing = db.prepare(`SELECT id FROM ${table} WHERE LOWER(name) = LOWER(?)`).get(parsed.data.name.trim());
  if (existing) {
    return NextResponse.json({ error: "DUPLICATE", message: "Nama sudah ada" }, { status: 409 });
  }

  const id = newId(prefix);
  const now = nowIso();
  db.prepare(`INSERT INTO ${table} (id, name, is_active, created_at, updated_at) VALUES (?, ?, 1, ?, ?)`).run(
    id,
    parsed.data.name.trim(),
    now,
    now
  );

  return NextResponse.json({ id, name: parsed.data.name.trim() }, { status: 201 });
}
