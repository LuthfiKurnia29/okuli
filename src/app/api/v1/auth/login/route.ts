import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { getDb, nowIso } from "@/lib/db";
import { signUserToken, TOKEN_COOKIE_NAME, UserRole } from "@/lib/auth";
import { logAudit } from "@/lib/audit";

const loginSchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
});

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_MINUTES = 15;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "Username dan password wajib diisi" },
        { status: 400 }
      );
    }

    const { username, password } = parsed.data;
    const db = await getDb();
    const user = await db
      .prepare(
        `SELECT id, branch_id, username, password_hash, full_name, role,
                is_active, failed_login_attempts, locked_until, deleted_at
         FROM users WHERE LOWER(username) = LOWER(?)`
      )
      .bind(username.trim())
      .first<{
        id: string;
        branch_id: string;
        username: string;
        password_hash: string;
        full_name: string;
        role: UserRole;
        is_active: number;
        failed_login_attempts: number;
        locked_until: string | null;
        deleted_at: string | null;
      }>();

    if (!user || user.deleted_at !== null) {
      return NextResponse.json(
        { error: "INVALID_CREDENTIALS", message: "Username atau password salah" },
        { status: 401 }
      );
    }

    if (user.is_active !== 1) {
      return NextResponse.json(
        { error: "ACCOUNT_INACTIVE", message: "Akun ini telah dinonaktifkan oleh Owner" },
        { status: 403 }
      );
    }

    const now = new Date();
    if (user.locked_until && new Date(user.locked_until) > now) {
      const remainingMin = Math.ceil(
        (new Date(user.locked_until).getTime() - now.getTime()) / 60000
      );
      return NextResponse.json(
        {
          error: "ACCOUNT_LOCKED",
          message: `Akun terkunci karena terlalu banyak percobaan gagal. Coba lagi dalam ${remainingMin} menit.`,
          lockedUntil: user.locked_until,
        },
        { status: 423 }
      );
    }

    const valid = bcrypt.compareSync(password, user.password_hash);
    if (!valid) {
      const nextAttempts =
        user.locked_until && new Date(user.locked_until) <= now
          ? 1
          : user.failed_login_attempts + 1;
      const shouldLock = nextAttempts >= MAX_FAILED_ATTEMPTS;
      const lockedUntil = shouldLock
        ? new Date(now.getTime() + LOCK_MINUTES * 60 * 1000).toISOString()
        : null;

      await db
        .prepare(
          `UPDATE users SET failed_login_attempts = ?, locked_until = ?, updated_at = ? WHERE id = ?`
        )
        .bind(nextAttempts, lockedUntil, nowIso(), user.id)
        .run();

      if (shouldLock) {
        return NextResponse.json(
          {
            error: "ACCOUNT_LOCKED",
            message: `Gagal login 5 kali. Akun terkunci selama ${LOCK_MINUTES} menit.`,
          },
          { status: 423 }
        );
      }

      return NextResponse.json(
        {
          error: "INVALID_CREDENTIALS",
          message: `Username atau password salah (${MAX_FAILED_ATTEMPTS - nextAttempts} percobaan tersisa)`,
        },
        { status: 401 }
      );
    }

    const ts = nowIso();
    await db
      .prepare(
        `UPDATE users SET failed_login_attempts = 0, locked_until = NULL, last_login_at = ?, updated_at = ? WHERE id = ?`
      )
      .bind(ts, ts, user.id)
      .run();

    await logAudit(db, {
      branchId: user.branch_id,
      actorId: user.id,
      action: "USER_LOGIN",
      entityType: "USER",
      entityId: user.id,
    });

    const sessionUser = {
      id: user.id,
      branchId: user.branch_id,
      username: user.username,
      fullName: user.full_name,
      role: user.role,
    };

    const token = await signUserToken(sessionUser);
    const res = NextResponse.json({ user: sessionUser });
    res.cookies.set(TOKEN_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 12,
    });
    return res;
  } catch (err) {
    console.error("Login error:", err);
    return NextResponse.json(
      { error: "INTERNAL_ERROR", message: "Terjadi kesalahan pada server" },
      { status: 500 }
    );
  }
}
