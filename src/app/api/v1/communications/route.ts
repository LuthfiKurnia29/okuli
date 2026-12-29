import { NextRequest, NextResponse } from "next/server";
import fs from "node:fs";
import path from "node:path";
import { requireAuth } from "@/lib/auth";
import { getDb, newId, nowIso, UPLOAD_DIR } from "@/lib/db";

const MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB (PRD US-12)
const ALLOWED_MIME = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
]);

export async function GET(req: NextRequest) {
  const { user, errorResponse } = await requireAuth(["ADMIN_GUDANG", "OWNER"]);
  if (errorResponse || !user) return errorResponse;

  const { searchParams } = new URL(req.url);
  const supplierId = searchParams.get("supplierId");
  const poId = searchParams.get("purchaseOrderId");

  const db = await getDb();
  const where = ["sc.branch_id = ?"];
  const params: string[] = [user.branchId];
  if (supplierId) {
    where.push("sc.supplier_id = ?");
    params.push(supplierId);
  }
  if (poId) {
    where.push("sc.purchase_order_id = ?");
    params.push(poId);
  }

  const { results: communications } = await db
    .prepare(
      `SELECT sc.*, s.name as supplier_name, po.po_number, u.full_name as actor_name
       FROM supplier_communications sc
       JOIN suppliers s ON s.id = sc.supplier_id
       LEFT JOIN purchase_orders po ON po.id = sc.purchase_order_id
       JOIN users u ON u.id = sc.actor_id
       WHERE ${where.join(" AND ")}
       ORDER BY sc.created_at DESC
       LIMIT 100`
    )
    .bind(...params)
    .all();

  return NextResponse.json({ communications });
}

export async function POST(req: NextRequest) {
  const { user, errorResponse } = await requireAuth(["ADMIN_GUDANG", "OWNER"]);
  if (errorResponse || !user) return errorResponse;

  const formData = await req.formData();
  const supplierId = String(formData.get("supplierId") || "");
  const purchaseOrderId = formData.get("purchaseOrderId")
    ? String(formData.get("purchaseOrderId"))
    : null;
  const channel = String(formData.get("channel") || "WHATSAPP");
  const content = String(formData.get("content") || "").trim();
  const file = formData.get("attachment") as File | null;

  if (!supplierId || !content) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "Supplier dan isi catatan wajib diisi" },
      { status: 400 }
    );
  }

  let attachmentName: string | null = null;
  let attachmentPath: string | null = null;
  let attachmentSize: number | null = null;

  if (file && file.size > 0) {
    if (file.size > MAX_FILE_BYTES) {
      return NextResponse.json(
        { error: "FILE_TOO_LARGE", message: "Ukuran lampiran maksimal 5 MB" },
        { status: 400 }
      );
    }
    if (!ALLOWED_MIME.has(file.type)) {
      return NextResponse.json(
        { error: "INVALID_FILE_TYPE", message: "Lampiran harus berupa PDF atau gambar (PNG/JPG/WEBP)" },
        { status: 400 }
      );
    }

    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
    const storedName = `${newId("att")}_${safeName}`;
    const fullPath = path.join(UPLOAD_DIR, storedName);
    const buf = Buffer.from(await file.arrayBuffer());
    fs.writeFileSync(fullPath, buf);

    attachmentName = file.name;
    attachmentPath = storedName;
    attachmentSize = file.size;
  }

  const db = await getDb();
  const id = newId("com");
  const now = nowIso();
  await db
    .prepare(
      `INSERT INTO supplier_communications (
        id, branch_id, supplier_id, purchase_order_id, actor_id,
        channel, content, attachment_name, attachment_path, attachment_size, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      user.branchId,
      supplierId,
      purchaseOrderId || null,
      user.id,
      channel,
      content,
      attachmentName,
      attachmentPath,
      attachmentSize,
      now
    )
    .run();

  return NextResponse.json({ id }, { status: 201 });
}
