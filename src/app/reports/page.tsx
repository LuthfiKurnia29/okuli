"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Download, Filter, BarChart3 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { formatDateTime, formatRupiah, SessionUser } from "@/lib/client";

function todayJakarta(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

interface DailyRecapRow {
  date: string;
  transactionCount: number;
  cashSales: number;
  qrisSales: number;
  cardSales: number;
  grossSales: number;
  cashIn: number;
  totalIncome: number;
  cashOut: number;
  totalRefunds: number;
  totalExpense: number;
  netBalance: number;
  status: "BERJALAN" | "TERTUTUP_OTOMATIS";
}

interface ReportResponse {
  summary: {
    grossSales: number;
    totalRefunds: number;
    netSales: number;
    totalIncome: number;
    totalExpense: number;
    netBalance: number;
    transactionCount: number;
    refundCount: number;
    lowStockCount: number;
  };
  dailyRecap: DailyRecapRow[];
  transactions: Array<{
    id: string;
    receipt_number: string;
    status: string;
    subtotal_amount: number;
    total_discount_amount: number;
    total_amount: number;
    completed_at: string;
    cashier_name: string;
    payment_method: string;
    reference_number: string | null;
  }>;
  bestSellers: Array<{
    product_id: string;
    product_name: string;
    sku: string;
    net_qty: number;
    net_revenue: number;
  }>;
  shifts: Array<{
    id: string;
    cashier_name: string;
    status: string;
    opening_cash: number;
    expected_cash: number | null;
    actual_cash: number | null;
    cash_variance: number | null;
    variance_note: string | null;
    opened_at: string;
  }>;
}

function ReportsContent({ user }: { user: SessionUser }) {
  const [startDate, setStartDate] = useState(todayJakarta());
  const [endDate, setEndDate] = useState(todayJakarta());
  const [cashierId, setCashierId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("");

  const [meta, setMeta] = useState<{
    categories: Array<{ id: string; name: string }>;
    cashiers: Array<{ id: string; full_name: string }>;
  }>({ categories: [], cashiers: [] });
  const [report, setReport] = useState<ReportResponse | null>(null);

  const load = useCallback(async () => {
    const params = new URLSearchParams({ startDate, endDate });
    if (cashierId) params.set("cashierId", cashierId);
    if (categoryId) params.set("categoryId", categoryId);
    if (paymentMethod) params.set("paymentMethod", paymentMethod);

    const [repRes, metaRes] = await Promise.all([
      fetch(`/api/v1/reports?${params.toString()}`),
      fetch("/api/v1/meta"),
    ]);
    if (repRes.ok) setReport(await repRes.json());
    if (metaRes.ok) setMeta(await metaRes.json());
  }, [startDate, endDate, cashierId, categoryId, paymentMethod]);

  useEffect(() => {
    load();
  }, [load]);

  function exportCsv() {
    if (!report) return;
    const headers = ["No Struk", "Waktu", "Kasir", "Metode", "Referensi", "Status", "Diskon", "Total"];
    const rows = report.transactions.map((t) => [
      t.receipt_number,
      t.completed_at,
      t.cashier_name,
      t.payment_method,
      t.reference_number || "",
      t.status,
      t.total_discount_amount,
      t.total_amount,
    ]);
    const csv = [headers, ...rows]
      .map((r) => r.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(","))
      .join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `laporan-okulistore-${startDate}-sd-${endDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Laporan Penjualan, Stok &amp; Kas</h1>
          <p className="text-sm text-slate-500">Rekonsiliasi omzet, produk terlaris, selisih kas shift, dan ekspor CSV.</p>
        </div>
        <button
          onClick={exportCsv}
          disabled={!report}
          className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 inline-flex items-center gap-2 cursor-pointer"
        >
          <Download className="h-4 w-4" /> Ekspor CSV
        </button>
      </div>

      {/* Filters */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
        <div className="flex items-center gap-2 text-xs font-bold text-slate-600 uppercase mb-3">
          <Filter className="h-3.5 w-3.5" /> Filter Laporan
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-sm">
          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="px-3 py-2 rounded-lg border border-slate-300"
          />
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="px-3 py-2 rounded-lg border border-slate-300"
          />
          {user.role !== "KASIR" && (
            <select
              value={cashierId}
              onChange={(e) => setCashierId(e.target.value)}
              className="px-3 py-2 rounded-lg border border-slate-300"
            >
              <option value="">Semua Kasir</option>
              {meta.cashiers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.full_name}
                </option>
              ))}
            </select>
          )}
          <select
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
            className="px-3 py-2 rounded-lg border border-slate-300"
          >
            <option value="">Semua Kategori</option>
            {meta.categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <select
            value={paymentMethod}
            onChange={(e) => setPaymentMethod(e.target.value)}
            className="px-3 py-2 rounded-lg border border-slate-300"
          >
            <option value="">Semua Metode Bayar</option>
            <option value="CASH">Tunai</option>
            <option value="QRIS">QRIS</option>
            <option value="CARD">Kartu</option>
          </select>
        </div>
      </div>

      {/* Summary */}
      {report && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <div className="text-xs font-semibold text-slate-500">Omzet Kotor</div>
              <div className="text-xl font-bold text-slate-900 mt-1">{formatRupiah(report.summary.grossSales)}</div>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <div className="text-xs font-semibold text-slate-500">Void / Refund</div>
              <div className="text-xl font-bold text-rose-700 mt-1">-{formatRupiah(report.summary.totalRefunds)}</div>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <div className="text-xs font-semibold text-slate-500">Omzet Bersih</div>
              <div className="text-xl font-bold text-emerald-700 mt-1">{formatRupiah(report.summary.netSales)}</div>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <div className="text-xs font-semibold text-slate-500">Jumlah Transaksi</div>
              <div className="text-xl font-bold text-slate-900 mt-1">{report.summary.transactionCount}</div>
            </div>
          </div>

          {/* Automatic Daily Income & Expense Recap */}
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
              <span className="font-bold text-sm text-slate-900">
                Rekapan Pemasukan &amp; Pengeluaran Harian (Otomatis)
              </span>
              <span className="text-xs text-slate-500">
                Otomatis dirangkum setiap pergantian hari (WIB)
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 text-xs text-slate-600 uppercase">
                  <tr>
                    <th className="px-4 py-3">Tanggal</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Trx</th>
                    <th className="px-4 py-3 text-right">Penjualan</th>
                    <th className="px-4 py-3 text-right">Kas Masuk</th>
                    <th className="px-4 py-3 text-right">Total Pemasukan</th>
                    <th className="px-4 py-3 text-right">Kas Keluar</th>
                    <th className="px-4 py-3 text-right">Refund</th>
                    <th className="px-4 py-3 text-right">Total Pengeluaran</th>
                    <th className="px-4 py-3 text-right">Saldo Bersih</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {report.dailyRecap.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="px-4 py-6 text-center text-slate-500 text-sm">
                        Belum ada data pemasukan atau pengeluaran pada rentang tanggal ini.
                      </td>
                    </tr>
                  ) : (
                    report.dailyRecap.map((d) => (
                      <tr key={d.date} className="hover:bg-slate-50">
                        <td className="px-4 py-3 font-semibold text-slate-900 whitespace-nowrap">{d.date}</td>
                        <td className="px-4 py-3">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                              d.status === "BERJALAN"
                                ? "bg-indigo-100 text-indigo-800"
                                : "bg-emerald-100 text-emerald-800"
                            }`}
                          >
                            {d.status === "BERJALAN" ? "Hari Ini" : "Rekap Otomatis"}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right">{d.transactionCount}</td>
                        <td className="px-4 py-3 text-right">{formatRupiah(d.grossSales)}</td>
                        <td className="px-4 py-3 text-right">{formatRupiah(d.cashIn)}</td>
                        <td className="px-4 py-3 text-right font-bold text-emerald-700">
                          {formatRupiah(d.totalIncome)}
                        </td>
                        <td className="px-4 py-3 text-right">{formatRupiah(d.cashOut)}</td>
                        <td className="px-4 py-3 text-right">{formatRupiah(d.totalRefunds)}</td>
                        <td className="px-4 py-3 text-right font-bold text-rose-700">
                          {formatRupiah(d.totalExpense)}
                        </td>
                        <td
                          className={`px-4 py-3 text-right font-extrabold ${
                            d.netBalance >= 0 ? "text-slate-900" : "text-rose-700"
                          }`}
                        >
                          {formatRupiah(d.netBalance)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
              <div className="px-5 py-3.5 border-b border-slate-200 font-bold text-sm text-slate-900 flex items-center gap-2">
                <BarChart3 className="h-4 w-4 text-indigo-600" /> Produk Terlaris
              </div>
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 text-xs text-slate-600">
                  <tr>
                    <th className="px-4 py-2.5">Produk</th>
                    <th className="px-4 py-2.5 text-right">Qty Terjual</th>
                    <th className="px-4 py-2.5 text-right">Omzet</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {report.bestSellers.map((b) => (
                    <tr key={b.product_id}>
                      <td className="px-4 py-2.5 font-medium">{b.product_name}</td>
                      <td className="px-4 py-2.5 text-right font-bold">{b.net_qty}</td>
                      <td className="px-4 py-2.5 text-right">{formatRupiah(b.net_revenue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
              <div className="px-5 py-3.5 border-b border-slate-200 font-bold text-sm text-slate-900">
                Laporan Sesi Harian Kasir
              </div>
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 text-xs text-slate-600">
                  <tr>
                    <th className="px-4 py-2.5">Kasir</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5 text-right">Saldo Kas</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {report.shifts.map((s) => (
                    <tr key={s.id}>
                      <td className="px-4 py-2.5">
                        <div className="font-medium">{s.cashier_name}</div>
                        <div className="text-[11px] text-slate-500">{formatDateTime(s.opened_at)}</div>
                      </td>
                      <td className="px-4 py-2.5 text-xs font-bold">
                        {s.status === "OPEN" ? "BERJALAN" : "TEREKAP"}
                      </td>
                      <td className="px-4 py-2.5 text-right font-bold text-slate-900">
                        {s.expected_cash !== null ? formatRupiah(s.expected_cash) : "-"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
            <div className="px-5 py-3.5 border-b border-slate-200 font-bold text-sm text-slate-900">
              Rincian Transaksi ({report.transactions.length})
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 text-xs text-slate-600 uppercase">
                  <tr>
                    <th className="px-4 py-3">No. Struk</th>
                    <th className="px-4 py-3">Waktu</th>
                    <th className="px-4 py-3">Kasir</th>
                    <th className="px-4 py-3">Metode</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {report.transactions.map((t) => (
                    <tr key={t.id}>
                      <td className="px-4 py-3 font-semibold">{t.receipt_number}</td>
                      <td className="px-4 py-3 text-xs text-slate-500">{formatDateTime(t.completed_at)}</td>
                      <td className="px-4 py-3 text-xs">{t.cashier_name}</td>
                      <td className="px-4 py-3 text-xs">{t.payment_method}</td>
                      <td className="px-4 py-3 text-xs font-bold">{t.status}</td>
                      <td className="px-4 py-3 text-right font-bold">{formatRupiah(t.total_amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export default function ReportsPage() {
  return <AppShell>{({ user }) => <ReportsContent user={user} />}</AppShell>;
}
