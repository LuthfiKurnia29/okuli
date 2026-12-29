import { NextRequest, NextResponse } from "next/server";
import fs from "node:fs";
import path from "node:path";
import { requireAuth } from "@/lib/auth";
import { getDb, UPLOAD_DIR } from "@/lib/db";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { user, errorResponse } = await requireAuth(["ADMIN_GUDANG", "OWNER"]);
  if (errorResponse || !user) return errorResponse;

  const { id } = await context.params;
  const db = await getDb();
  const row = await db
    .prepare(
      `SELECT attachment_name, attachment_path FROM supplier_communications
       WHERE id = ? AND branch_id = ?`
    )
    .bind(id, user.branchId)
    .first<{ attachment_name: string | null; attachment_path: string | null }>();

  if (!row || !row.attachment_path) {
    return new NextResponse("Not found", { status: 404 });
  }

  const fullPath = path.join(UPLOAD_DIR, row.attachment_path);
  if (!fs.existsSync(fullPath)) {
    return new NextResponse("File missing", { status: 404 });
  }

  const data = fs.readFileSync(fullPath);
  const ext = path.extname(row.attachment_path).toLowerCase();
  const contentType =
    ext === ".pdf"
      ? "application/pdf"
      : ext === ".png"
      ? "image/png"
      : ext === ".webp"
      ? "image/webp"
      : "image/jpeg";

  return new NextResponse(data, {
    headers: {
      "Content-Type": contentType,
      "Content-Disposition": `inline; filename="${row.attachment_name || "attachment"}"`,
    },
  });
}
