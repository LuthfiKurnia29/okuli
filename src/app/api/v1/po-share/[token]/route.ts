import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import { getDb } from "@/lib/db";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");

  const db = getDb();
  const po = db
    .prepare(
      `SELECT po.*, b.name as branch_name, b.address as branch_address, b.phone as branch_phone,
              s.name as supplier_name, s.contact_name as supplier_contact, s.phone as supplier_phone,
              s.email as supplier_email, s.address as supplier_address
       FROM purchase_orders po
       JOIN branches b ON b.id = po.branch_id
       JOIN suppliers s ON s.id = po.supplier_id
       WHERE po.share_token_hash = ?`
    )
    .get(tokenHash) as Record<string, unknown> | undefined;

  if (!po) {
    return NextResponse.json(
      { error: "INVALID_TOKEN", message: "Tautan dokumen PO tidak ditemukan" },
      { status: 404 }
    );
  }

  if (po.status === "CANCELLED" || po.share_token_revoked_at) {
    return NextResponse.json(
      { error: "TOKEN_REVOKED", message: "Tautan dokumen PO sudah dicabut karena PO dibatalkan" },
      { status: 410 }
    );
  }

  if (po.share_token_expires_at && new Date(String(po.share_token_expires_at)) < new Date()) {
    return NextResponse.json(
      { error: "TOKEN_EXPIRED", message: "Tautan dokumen PO sudah kedaluwarsa (batas 7 hari)" },
      { status: 410 }
    );
  }

  const items = db
    .prepare(
      `SELECT poi.*, p.name as product_name, p.sku, u.name as unit_name
       FROM purchase_order_items poi
       JOIN products p ON p.id = poi.product_id
       JOIN units u ON u.id = p.unit_id
       WHERE poi.purchase_order_id = ?`
    )
    .all(po.id as string);

  return NextResponse.json({ purchaseOrder: { ...po, items } });
}
