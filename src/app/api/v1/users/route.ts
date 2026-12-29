import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { getDb, newId, nowIso } from "@/lib/db";
import { logAudit } from "@/lib/audit";

const createUserSchema = z.object({
  username: z.string().min(3).max(50).regex(/^[a-zA-Z0-9_.-]+$/),
  password: z.string().min(6).max(100),
  fullName: z.string().min(2).max(100),
  role: z.enum(["KASIR", "ADMIN_GUDANG", "OWNER"]),
});

export async function GET() {
  const { user, errorResponse } = await requireAuth(["OWNER"]);
  if (errorResponse || !user) return errorResponse;

  const db = await getDb();
  const { results: users } = await db
    .prepare(
      `SELECT id, branch_id, username, full_name, role, is_active,
              failed_login_attempts, locked_until, last_login_at, created_at, updated_at
       FROM users
       WHERE branch_id = ? AND deleted_at IS NULL
       ORDER BY created_at ASC`
    )
    .bind(user.branchId)
    .all();

  return NextResponse.json({ users });
}

export async function POST(req: NextRequest) {
  const { user, errorResponse } = await requireAuth(["OWNER"]);
  if (errorResponse || !user) return errorResponse;

  const body = await req.json();
  const parsed = createUserSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "Data pengguna tidak valid", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const db = await getDb();
  const existing = await db
    .prepare(`SELECT id FROM users WHERE LOWER(username) = LOWER(?)`)
    .bind(parsed.data.username.trim())
    .first();
  if (existing) {
    return NextResponse.json(
      { error: "DUPLICATE_USERNAME", message: "Username sudah digunakan" },
      { status: 409 }
    );
  }

  const id = newId("usr");
  const now = nowIso();
  const hash = bcrypt.hashSync(parsed.data.password, 10);

  await db
    .prepare(
      `INSERT INTO users (
        id, branch_id, username, password_hash, full_name, role, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`
    )
    .bind(
      id,
      user.branchId,
      parsed.data.username.trim(),
      hash,
      parsed.data.fullName.trim(),
      parsed.data.role,
      now,
      now
    )
    .run();

  await logAudit(db, {
    branchId: user.branchId,
    actorId: user.id,
    action: "USER_CREATED",
    entityType: "USER",
    entityId: id,
    newValues: {
      username: parsed.data.username.trim(),
      fullName: parsed.data.fullName.trim(),
      role: parsed.data.role,
    },
  });

  return NextResponse.json({ id }, { status: 201 });
}
