import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getDb } from "./db";

export type UserRole = "KASIR" | "ADMIN_GUDANG" | "OWNER";

export interface SessionUser {
  id: string;
  branchId: string;
  username: string;
  fullName: string;
  role: UserRole;
}

export const TOKEN_COOKIE_NAME = "okuli_token";
const JWT_SECRET = new TextEncoder().encode(
  process.env.OKULI_JWT_SECRET || "okuli-store-secret-key-dev-2026-change-in-prod"
);

export async function signUserToken(user: SessionUser): Promise<string> {
  return new SignJWT({
    sub: user.id,
    branchId: user.branchId,
    username: user.username,
    fullName: user.fullName,
    role: user.role,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("12h")
    .sign(JWT_SECRET);
}

export async function verifyUserToken(token: string): Promise<SessionUser | null> {
  try {
    const { payload } = await jwtVerify(token, JWT_SECRET);
    if (!payload.sub) return null;
    return {
      id: payload.sub,
      branchId: String(payload.branchId),
      username: String(payload.username),
      fullName: String(payload.fullName),
      role: payload.role as UserRole,
    };
  } catch {
    return null;
  }
}

/**
 * Validates token AND verifies in SQLite that the user is still active.
 * PRD US-01: "Akun nonaktif langsung kehilangan sesi" & "Akses divalidasi di server".
 */
export async function getCurrentUser(): Promise<SessionUser | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(TOKEN_COOKIE_NAME)?.value;
  if (!token) return null;

  const parsed = await verifyUserToken(token);
  if (!parsed) return null;

  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, branch_id, username, full_name, role, is_active, deleted_at
       FROM users WHERE id = ?`
    )
    .get(parsed.id) as
    | {
        id: string;
        branch_id: string;
        username: string;
        full_name: string;
        role: UserRole;
        is_active: number;
        deleted_at: string | null;
      }
    | undefined;

  if (!row || row.is_active !== 1 || row.deleted_at !== null) {
    return null;
  }

  return {
    id: row.id,
    branchId: row.branch_id,
    username: row.username,
    fullName: row.full_name,
    role: row.role,
  };
}

export async function requireAuth(allowedRoles?: UserRole[]) {
  const user = await getCurrentUser();
  if (!user) {
    return {
      user: null,
      errorResponse: NextResponse.json(
        { error: "UNAUTHORIZED", message: "Sesi tidak valid atau telah berakhir" },
        { status: 401 }
      ),
    };
  }
  if (allowedRoles && !allowedRoles.includes(user.role)) {
    return {
      user: null,
      errorResponse: NextResponse.json(
        { error: "FORBIDDEN", message: "Anda tidak memiliki hak akses untuk tindakan ini" },
        { status: 403 }
      ),
    };
  }
  return { user, errorResponse: null };
}

/**
 * Store business date in Asia/Jakarta (UTC+7) -> YYYY-MM-DD.
 * Used for same-day void/refund window validation (design.md Decision #1).
 */
export function getBusinessDate(isoDate?: string): string {
  const d = isoDate ? new Date(isoDate) : new Date();
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}
