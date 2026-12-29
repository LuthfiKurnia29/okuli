import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { getDb, newId, nowIso } from "@/lib/db";

const cashMovementSchema = z.object({
  type: z.enum(["CASH_IN", "CASH_OUT"]),
  amount: z.number().int().positive(),
  note: z.string().min(2).max(200),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { user, errorResponse } = await requireAuth(["KASIR", "OWNER"]);
  if (errorResponse || !user) return errorResponse;

  const { id: shiftId } = await context.params;
  const body = await req.json();
  const parsed = cashMovementSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "Nominal dan catatan kas wajib diisi" },
      { status: 400 }
    );
  }

  const db = await getDb();
  const shift = await db
    .prepare(`SELECT id, cashier_id, status FROM shifts WHERE id = ? AND branch_id = ?`)
    .bind(shiftId, user.branchId)
    .first<{ id: string; cashier_id: string; status: string }>();

  if (!shift) {
    return NextResponse.json({ error: "NOT_FOUND", message: "Shift tidak ditemukan" }, { status: 404 });
  }
  if (shift.status !== "OPEN") {
    return NextResponse.json({ error: "SHIFT_CLOSED", message: "Shift sudah ditutup" }, { status: 422 });
  }
  if (shift.cashier_id !== user.id && user.role !== "OWNER") {
    return NextResponse.json({ error: "FORBIDDEN", message: "Bukan shift Anda" }, { status: 403 });
  }

  const id = newId("cmv");
  const now = nowIso();
  await db
    .prepare(
      `INSERT INTO cash_movements (id, shift_id, actor_id, type, amount, note, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(id, shiftId, user.id, parsed.data.type, parsed.data.amount, parsed.data.note.trim(), now)
    .run();

  return NextResponse.json({ id }, { status: 201 });
}
