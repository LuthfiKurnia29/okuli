"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Clock,
  DollarSign,
  RotateCcw,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Printer,
  Lock,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { ReceiptModal, ReceiptTransaction } from "@/components/ReceiptModal";
import { formatDateTime, formatRupiah, SessionUser } from "@/lib/client";

interface ShiftRow {
  id: string;
  status: "OPEN" | "CLOSED";
  opening_cash: number;
  expected_cash: number | null;
  actual_cash: number | null;
  cash_variance: number | null;
  variance_note: string | null;
  opened_at: string;
  closed_at: string | null;
  cashier_name?: string;
}

interface RefundRow {
  id: string;
  transaction_id: string;
  receipt_number: string;
  type: "VOID" | "REFUND";
  status: "PENDING" | "APPROVED" | "REJECTED";
  refund_method: string;
  total_refund_amount: number;
  reason: string;
  requested_by_name: string;
  approved_by_name: string | null;
  created_at: string;
  items: Array<{
    id: string;
    product_name: string;
    qty: number;
    line_refund_amount: number;
    is_restockable: number;
  }>;
}

interface TrxRow extends ReceiptTransaction {
  status: string;
  items: Array<{
    id: string;
    product_id: string;
    product_name: string;
    qty: number;
    refunded_qty: number;
    unit_price: number;
    discount_per_unit: number;
    final_unit_price: number;
    line_total: number;
  }>;
}

function ShiftsContent({ user }: { user: SessionUser }) {
  const [openShift, setOpenShift] = useState<ShiftRow | null>(null);
  const [cashMovements, setCashMovements] = useState<
    Array<{ id: string; type: string; amount: number; note: string; created_at: string }>
  >([]);
  const [recentShifts, setRecentShifts] = useState<ShiftRow[]>([]);
  const [transactions, setTransactions] = useState<TrxRow[]>([]);
  const [refunds, setRefunds] = useState<RefundRow[]>([]);
  const [loading, setLoading] = useState(true);

  const [openingCash, setOpeningCash] = useState("200000");
  const [cmType, setCmType] = useState<"CASH_IN" | "CASH_OUT">("CASH_IN");
  const [cmAmount, setCmAmount] = useState("");
  const [cmNote, setCmNote] = useState("");

  const [actualCash, setActualCash] = useState("");
  const [varianceNote, setVarianceNote] = useState("");
  const [closeResult, setCloseResult] = useState<{
    expectedCash: number;
    actualCash: number;
    cashVariance: number;
  } | null>(null);

  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [receiptTrx, setReceiptTrx] = useState<TrxRow | null>(null);

  // Refund modal state
  const [refundTarget, setRefundTarget] = useState<TrxRow | null>(null);
  const [refundType, setRefundType] = useState<"VOID" | "REFUND">("VOID");
  const [refundReason, setRefundReason] = useState("");
  const [refundQtys, setRefundQtys] = useState<Record<string, { qty: number; restock: boolean }>>({});

  const load = useCallback(async () => {
    try {
      const [shRes, trxRes, refRes] = await Promise.all([
        fetch("/api/v1/shifts"),
        fetch("/api/v1/transactions?limit=30"),
        fetch("/api/v1/refunds"),
      ]);
      if (shRes.ok) {
        const s = await shRes.json();
        setOpenShift(s.openShift);
        setCashMovements(s.cashMovements || []);
        setRecentShifts(s.recentShifts || []);
      }
      if (trxRes.ok) {
        const t = await trxRes.json();
        setTransactions(t.transactions.filter((x: TrxRow) => x.status !== "HOLD"));
      }
      if (refRes.ok) {
        setRefunds((await refRes.json()).refunds);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleOpenShift(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const res = await fetch("/api/v1/shifts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ openingCash: Number(openingCash || 0) }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message || "Gagal membuka shift");
      return;
    }
    setSuccess("Shift berhasil dibuka.");
    load();
  }

  async function handleCashMovement(e: React.FormEvent) {
    e.preventDefault();
    if (!openShift) return;
    setError("");
    const res = await fetch(`/api/v1/shifts/${openShift.id}/cash-movements`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: cmType, amount: Number(cmAmount), note: cmNote }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message || "Gagal mencatat kas");
      return;
    }
    setCmAmount("");
    setCmNote("");
    setSuccess("Mutasi kas shift tercatat.");
    load();
  }

  async function handleCloseShift(e: React.FormEvent) {
    e.preventDefault();
    if (!openShift) return;
    setError("");
    setSuccess("");

    const rawOffline = localStorage.getItem("okuli_offline_queue");
    const unsyncedCount = rawOffline ? JSON.parse(rawOffline).length : 0;

    const res = await fetch(`/api/v1/shifts/${openShift.id}/close`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        actualCash: Number(actualCash || 0),
        varianceNote: varianceNote.trim() || null,
        clientUnsyncedCount: unsyncedCount,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message || "Gagal menutup shift");
      return;
    }
    setCloseResult(data.summary);
    setActualCash("");
    setVarianceNote("");
    setSuccess("Shift berhasil ditutup dan dikunci.");
    load();
  }

  function openRefundDialog(trx: TrxRow) {
    setRefundTarget(trx);
    setRefundType("VOID");
    setRefundReason("");
    const initial: Record<string, { qty: number; restock: boolean }> = {};
    for (const item of trx.items) {
      initial[item.id] = { qty: 0, restock: true };
    }
    setRefundQtys(initial);
  }

  async function submitRefundRequest(e: React.FormEvent) {
    e.preventDefault();
    if (!refundTarget) return;
    setError("");

    const items =
      refundType === "REFUND"
        ? Object.entries(refundQtys)
            .filter(([, v]) => v.qty > 0)
            .map(([transactionItemId, v]) => ({
              transactionItemId,
              qty: v.qty,
              isRestockable: v.restock,
            }))
        : undefined;

    const res = await fetch("/api/v1/refunds", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        transactionId: refundTarget.id,
        type: refundType,
        reason: refundReason,
        items,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message || "Gagal mengajukan void/refund");
      return;
    }
    setRefundTarget(null);
    setSuccess("Pengajuan void/refund dikirim dan menunggu persetujuan Owner.");
    load();
  }

  async function handleApproveRefund(id: string, action: "APPROVE" | "REJECT") {
    setError("");
    const res = await fetch(`/api/v1/refunds/${id}/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message || "Gagal memproses persetujuan");
      return;
    }
    setSuccess(action === "APPROVE" ? "Void/Refund disetujui." : "Void/Refund ditolak.");
    load();
  }

  if (loading) return <div className="py-12 text-center text-sm text-slate-500">Memuat data shift...</div>;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Shift Kasir &amp; Void / Refund</h1>
        <p className="text-sm text-slate-500">Kelola modal awal, kas masuk/keluar, tutup shift buta, dan koreksi transaksi.</p>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-sm flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {success && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{success}</span>
        </div>
      )}

      {closeResult && (
        <div className="p-5 rounded-xl bg-indigo-50 border border-indigo-200 space-y-2">
          <h3 className="font-bold text-indigo-900 text-sm">Ringkasan Penutupan Shift</h3>
          <div className="grid grid-cols-3 gap-4 text-sm">
            <div>
              <div className="text-xs text-indigo-700">Kas Seharusnya</div>
              <div className="font-bold text-slate-900">{formatRupiah(closeResult.expectedCash)}</div>
            </div>
            <div>
              <div className="text-xs text-indigo-700">Uang Fisik</div>
              <div className="font-bold text-slate-900">{formatRupiah(closeResult.actualCash)}</div>
            </div>
            <div>
              <div className="text-xs text-indigo-700">Selisih</div>
              <div
                className={`font-bold ${
                  closeResult.cashVariance === 0 ? "text-emerald-700" : "text-rose-700"
                }`}
              >
                {formatRupiah(closeResult.cashVariance)}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Open / Close Shift Section */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {!openShift ? (
          <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs space-y-4">
            <div className="flex items-center gap-2 font-bold text-slate-900">
              <Clock className="h-4 w-4 text-indigo-600" />
              <span>Buka Shift Baru</span>
            </div>
            <form onSubmit={handleOpenShift} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Modal Awal (Rp)</label>
                <input
                  type="number"
                  min={0}
                  value={openingCash}
                  onChange={(e) => setOpeningCash(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                  required
                />
              </div>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 cursor-pointer"
              >
                Buka Shift
              </button>
            </form>
          </div>
        ) : (
          <>
            <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 font-bold text-slate-900">
                  <DollarSign className="h-4 w-4 text-emerald-600" />
                  <span>Kas Masuk / Keluar Shift Aktif</span>
                </div>
                <span className="text-xs px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-semibold">
                  Modal: {formatRupiah(openShift.opening_cash)}
                </span>
              </div>
              <form onSubmit={handleCashMovement} className="space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={cmType}
                    onChange={(e) => setCmType(e.target.value as "CASH_IN" | "CASH_OUT")}
                    className="px-3 py-2 rounded-lg border border-slate-300 text-sm"
                  >
                    <option value="CASH_IN">Kas Masuk</option>
                    <option value="CASH_OUT">Kas Keluar</option>
                  </select>
                  <input
                    type="number"
                    min={1}
                    placeholder="Nominal (Rp)"
                    value={cmAmount}
                    onChange={(e) => setCmAmount(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-300 text-sm"
                    required
                  />
                </div>
                <input
                  type="text"
                  placeholder="Keterangan (misal: Beli plastik / Tambah uang receh)"
                  value={cmNote}
                  onChange={(e) => setCmNote(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                  required
                />
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 cursor-pointer"
                >
                  Simpan Mutasi Kas
                </button>
              </form>
              {cashMovements.length > 0 && (
                <div className="pt-2 border-t border-slate-100 space-y-1 max-h-36 overflow-y-auto text-xs">
                  {cashMovements.map((m) => (
                    <div key={m.id} className="flex justify-between text-slate-600">
                      <span>
                        {m.type === "CASH_IN" ? "[Masuk]" : "[Keluar]"} {m.note}
                      </span>
                      <span className="font-semibold">{formatRupiah(m.amount)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs space-y-4">
              <div className="flex items-center gap-2 font-bold text-slate-900">
                <Lock className="h-4 w-4 text-rose-600" />
                <span>Tutup Shift (Blind Close)</span>
              </div>
              <p className="text-xs text-slate-500">
                Hitung uang fisik di laci kas dan masukkan jumlahnya. Angka kas seharusnya akan ditampilkan setelah Anda mengirim form ini.
              </p>
              <form onSubmit={handleCloseShift} className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Uang Fisik di Laci (Rp)</label>
                  <input
                    type="number"
                    min={0}
                    value={actualCash}
                    onChange={(e) => setActualCash(e.target.value)}
                    placeholder="Masukkan total uang fisik"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-bold"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Catatan Selisih (Wajib bila ada selisih)
                  </label>
                  <input
                    type="text"
                    value={varianceNote}
                    onChange={(e) => setVarianceNote(e.target.value)}
                    placeholder="Jelaskan bila kas fisik berbeda"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-rose-600 text-white text-sm font-semibold hover:bg-rose-700 cursor-pointer"
                >
                  Tutup &amp; Kunci Shift
                </button>
              </form>
            </div>
          </>
        )}
      </div>

      {/* Pending / History Refunds */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
        <div className="px-5 py-3.5 border-b border-slate-200 font-bold text-sm text-slate-900 flex items-center gap-2">
          <RotateCcw className="h-4 w-4 text-amber-600" />
          <span>Daftar Pengajuan Void &amp; Refund</span>
        </div>
        <div className="divide-y divide-slate-100">
          {refunds.length === 0 ? (
            <div className="p-6 text-center text-sm text-slate-500">Belum ada pengajuan void atau refund.</div>
          ) : (
            refunds.map((r) => (
              <div key={r.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-slate-900">{r.receipt_number}</span>
                    <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-slate-100 text-slate-700">
                      {r.type}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                        r.status === "APPROVED"
                          ? "bg-emerald-100 text-emerald-800"
                          : r.status === "REJECTED"
                          ? "bg-rose-100 text-rose-800"
                          : "bg-amber-100 text-amber-800"
                      }`}
                    >
                      {r.status}
                    </span>
                  </div>
                  <div className="text-xs text-slate-600 mt-1">
                    Alasan: {r.reason} &middot; Diajukan oleh {r.requested_by_name}
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <div className="font-bold text-slate-900">{formatRupiah(r.total_refund_amount)}</div>
                  {user.role === "OWNER" && r.status === "PENDING" && (
                    <div className="flex gap-1.5">
                      <button
                        onClick={() => handleApproveRefund(r.id, "APPROVE")}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 cursor-pointer"
                      >
                        Setujui
                      </button>
                      <button
                        onClick={() => handleApproveRefund(r.id, "REJECT")}
                        className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 cursor-pointer"
                      >
                        Tolak
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Recent Transactions for Reprint / Void / Refund */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
        <div className="px-5 py-3.5 border-b border-slate-200 font-bold text-sm text-slate-900">
          Riwayat Transaksi (Cetak Ulang / Ajukan Void &amp; Refund)
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 text-xs text-slate-600 uppercase">
              <tr>
                <th className="px-4 py-3">No. Struk</th>
                <th className="px-4 py-3">Waktu</th>
                <th className="px-4 py-3">Metode</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Total</th>
                <th className="px-4 py-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {transactions.map((t) => (
                <tr key={t.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3 font-semibold text-slate-900">{t.receipt_number}</td>
                  <td className="px-4 py-3 text-xs text-slate-500">{formatDateTime(t.completed_at)}</td>
                  <td className="px-4 py-3 text-xs">{t.payment_method}</td>
                  <td className="px-4 py-3 text-xs font-semibold">{t.status}</td>
                  <td className="px-4 py-3 text-right font-bold">{formatRupiah(t.total_amount)}</td>
                  <td className="px-4 py-3 text-right space-x-2">
                    <button
                      onClick={() => setReceiptTrx(t)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 text-xs font-medium hover:bg-slate-100 cursor-pointer"
                    >
                      <Printer className="h-3.5 w-3.5" /> Struk
                    </button>
                    {t.status !== "VOIDED" && t.status !== "REFUNDED" && (
                      <button
                        onClick={() => openRefundDialog(t)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-rose-300 text-rose-700 text-xs font-medium hover:bg-rose-50 cursor-pointer"
                      >
                        <RotateCcw className="h-3.5 w-3.5" /> Void/Refund
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Recent Shifts Table */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
        <div className="px-5 py-3.5 border-b border-slate-200 font-bold text-sm text-slate-900">
          Riwayat Shift Anda
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 text-xs text-slate-600 uppercase">
              <tr>
                <th className="px-4 py-3">Dibuka</th>
                <th className="px-4 py-3">Ditutup</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Modal</th>
                <th className="px-4 py-3 text-right">Seharusnya</th>
                <th className="px-4 py-3 text-right">Fisik</th>
                <th className="px-4 py-3 text-right">Selisih</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {recentShifts.map((s) => (
                <tr key={s.id}>
                  <td className="px-4 py-3 text-xs">{formatDateTime(s.opened_at)}</td>
                  <td className="px-4 py-3 text-xs">{formatDateTime(s.closed_at)}</td>
                  <td className="px-4 py-3 text-xs font-bold">{s.status}</td>
                  <td className="px-4 py-3 text-right">{formatRupiah(s.opening_cash)}</td>
                  <td className="px-4 py-3 text-right">
                    {s.status === "CLOSED" && s.expected_cash !== null ? formatRupiah(s.expected_cash) : "-"}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {s.status === "CLOSED" && s.actual_cash !== null ? formatRupiah(s.actual_cash) : "-"}
                  </td>
                  <td className="px-4 py-3 text-right font-bold">
                    {s.status === "CLOSED" && s.cash_variance !== null ? formatRupiah(s.cash_variance) : "-"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Void/Refund Modal */}
      {refundTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <form
            onSubmit={submitRefundRequest}
            className="bg-white rounded-2xl max-w-lg w-full p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h2 className="font-bold text-slate-900">Ajukan Koreksi {refundTarget.receipt_number}</h2>
              <button type="button" onClick={() => setRefundTarget(null)} className="text-slate-400 hover:text-slate-700">
                <XCircle className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setRefundType("VOID")}
                className={`py-2 rounded-lg border text-xs font-bold cursor-pointer ${
                  refundType === "VOID" ? "bg-rose-600 text-white border-rose-600" : "bg-white text-slate-700"
                }`}
              >
                VOID (Batal Penuh)
              </button>
              <button
                type="button"
                onClick={() => setRefundType("REFUND")}
                className={`py-2 rounded-lg border text-xs font-bold cursor-pointer ${
                  refundType === "REFUND" ? "bg-amber-600 text-white border-amber-600" : "bg-white text-slate-700"
                }`}
              >
                REFUND (Sebagian Item)
              </button>
            </div>

            {refundType === "REFUND" && (
              <div className="space-y-2 max-h-52 overflow-y-auto border border-slate-200 rounded-xl p-3">
                {refundTarget.items.map((item) => {
                  const maxQty = item.qty - item.refunded_qty;
                  const state = refundQtys[item.id] || { qty: 0, restock: true };
                  return (
                    <div key={item.id} className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex-1">
                        <div className="font-semibold">{item.product_name}</div>
                        <div className="text-slate-500">Bisa direfund: {maxQty}</div>
                      </div>
                      <label className="flex items-center gap-1 text-[11px]">
                        <input
                          type="checkbox"
                          checked={state.restock}
                          onChange={(e) =>
                            setRefundQtys((prev) => ({
                              ...prev,
                              [item.id]: { ...state, restock: e.target.checked },
                            }))
                          }
                        />
                        Layak jual
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={maxQty}
                        value={state.qty}
                        onChange={(e) =>
                          setRefundQtys((prev) => ({
                            ...prev,
                            [item.id]: { ...state, qty: Math.min(maxQty, Math.max(0, Number(e.target.value))) },
                          }))
                        }
                        className="w-16 px-2 py-1 border border-slate-300 rounded text-center"
                      />
                    </div>
                  );
                })}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Alasan Wajib Diisi</label>
              <textarea
                value={refundReason}
                onChange={(e) => setRefundReason(e.target.value)}
                rows={2}
                required
                placeholder="Contoh: Pelanggan salah pilih ukuran / barang cacat"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRefundTarget(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-sm font-medium"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-rose-600 text-white text-sm font-semibold hover:bg-rose-700 cursor-pointer"
              >
                Kirim Pengajuan
              </button>
            </div>
          </form>
        </div>
      )}

      {receiptTrx && <ReceiptModal transaction={receiptTrx} onClose={() => setReceiptTrx(null)} />}
    </div>
  );
}

export default function ShiftsPage() {
  return <AppShell>{({ user }) => <ShiftsContent user={user} />}</AppShell>;
}
