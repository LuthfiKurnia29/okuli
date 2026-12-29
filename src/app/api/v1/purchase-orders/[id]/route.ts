import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import crypto from "node:crypto";
import { requireAuth } from "@/lib/auth";
import { getDb, nowIso } from "@/lib/db";
import { logAudit } from "@/lib/audit";

const actionSchema = z.object({
  action: z.enum(["APPROVE", "SEND", "CANCEL"]),
  sentVia: z.enum(["EMAIL", "WHATSAPP"]).optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { user, errorResponse } = await requireAuth(["ADMIN_GUDANG", "OWNER"]);
  if (errorResponse || !user) return errorResponse;

  const { id } = await context.params;
  const body = await req.json();
  const parsed = actionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "VALIDATION_ERROR" }, { status: 400 });
  }

  const d = parsed.data;
  if (d.action === "APPROVE" && user.role !== "OWNER") {
    return NextResponse.json(
      { error: "FORBIDDEN", message: "Hanya Owner yang dapat menyetujui PO" },
      { status: 403 }
    );
  }

  try {
    const db = await getDb();
    const po = await db
      .prepare(`SELECT * FROM purchase_orders WHERE id = ? AND branch_id = ?`)
      .bind(id, user.branchId)
      .first<{ id: string; status: string; po_number: string; share_token_hash: string | null }>();

    if (!po) throw new Error("NOT_FOUND");
    const now = nowIso();

    if (d.action === "APPROVE") {
      if (po.status !== "DRAFT") throw new Error("INVALID_STATUS");
      await db
        .prepare(
          `UPDATE purchase_orders SET status = 'APPROVED', approved_by = ?, updated_at = ? WHERE id = ?`
        )
        .bind(user.id, now, id)
        .run();
      await logAudit(db, {
        branchId: user.branchId,
        actorId: user.id,
        action: "PO_APPROVED",
        entityType: "PURCHASE_ORDER",
        entityId: id,
      });
      return NextResponse.json({ status: "APPROVED" });
    }

    if (d.action === "SEND") {
      if (po.status !== "APPROVED" && po.status !== "SENT") {
        throw new Error("MUST_BE_APPROVED_FIRST");
      }
      // design.md Decision #4: 7-day token
      const rawToken = crypto.randomBytes(24).toString("hex");
      const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

      await db
        .prepare(
          `UPDATE purchase_orders
           SET status = 'SENT',
               sent_via = ?,
               sent_at = ?,
               share_token_hash = ?,
               share_token_expires_at = ?,
               share_token_revoked_at = NULL,
               updated_at = ?
           WHERE id = ?`
        )
        .bind(d.sentVia || "WHATSAPP", now, tokenHash, expiresAt, now, id)
        .run();

      await logAudit(db, {
        branchId: user.branchId,
        actorId: user.id,
        action: "PO_SENT",
        entityType: "PURCHASE_ORDER",
        entityId: id,
        newValues: { sentVia: d.sentVia || "WHATSAPP", expiresAt },
      });

      return NextResponse.json({ status: "SENT", shareToken: rawToken, expiresAt });
    }

    if (d.action === "CANCEL") {
      if (po.status === "COMPLETED") throw new Error("CANNOT_CANCEL_COMPLETED");
      // design.md Decision #4: revoke share_token_revoked_at when CANCELLED
      await db
        .prepare(
          `UPDATE purchase_orders
           SET status = 'CANCELLED', share_token_revoked_at = ?, updated_at = ?
           WHERE id = ?`
        )
        .bind(now, now, id)
        .run();
      await logAudit(db, {
        branchId: user.branchId,
        actorId: user.id,
        action: "PO_CANCELLED",
        entityType: "PURCHASE_ORDER",
        entityId: id,
      });
      return NextResponse.json({ status: "CANCELLED" });
    }

    return NextResponse.json({});
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg === "NOT_FOUND") return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
    if (msg === "MUST_BE_APPROVED_FIRST") {
      return NextResponse.json(
        { error: "INVALID_STATUS", message: "PO harus disetujui Owner terlebih dahulu sebelum dikirim" },
        { status: 422 }
      );
    }
    if (msg === "INVALID_STATUS" || msg === "CANNOT_CANCEL_COMPLETED") {
      return NextResponse.json({ error: msg, message: "Status PO tidak mengizinkan tindakan ini" }, { status: 422 });
    }
    return NextResponse.json({ error: "INTERNAL_ERROR" }, { status: 500 });
  }
}
