"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Download, FileSpreadsheet, FileText, Filter, BarChart3, Loader2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { formatDateTime, formatRupiah, SessionUser } from "@/lib/client";
import {
  exportReportToExcel,
  exportReportToPdf,
  ReportData,
} from "@/lib/report-export";

function todayJakarta(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

const PAYMENT_METHOD_LABEL: Record<string, string> = {
  CASH: "Tunai",
  QRIS: "QRIS",
  CARD: "Kartu",
};

function ReportsContent({ user, branchName }: { user: SessionUser; branchName: string }) {
  const [startDate, setStartDate] = useState(todayJakarta());
  const [endDate, setEndDate] = useState(todayJakarta());
  const [cashierId, setCashierId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("");
  const [exportingType, setExportingType] = useState<"excel" | "pdf" | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const [meta, setMeta] = useState<{
    categories: Array<{ id: string; name: string }>;
    cashiers: Array<{ id: string; full_name: string }>;
  }>({ categories: [], cashiers: [] });
  const [report, setReport] = useState<ReportData | null>(null);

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

  function getExportContext() {
    const selectedCashier =
      user.role === "KASIR"
        ? user.fullName
        : meta.cashiers.find((c) => c.id === cashierId)?.full_name || "Semua Kasir";
    const selectedCategory =
      meta.categories.find((c) => c.id === categoryId)?.name || "Semua Kategori";
    const selectedPayment = paymentMethod
      ? PAYMENT_METHOD_LABEL[paymentMethod] || paymentMethod
      : "Semua Metode Bayar";

    return {
      startDate,
      endDate,
      cashierLabel: selectedCashier,
      categoryLabel: selectedCategory,
      paymentMethodLabel: selectedPayment,
      printedBy: user.fullName,
      branchName,
    };
  }

  async function handleExportExcel() {
    if (!report || exportingType) return;
    setExportError(null);
    setExportingType("excel");
    try {
      await exportReportToExcel(report, getExportContext());
    } catch (err) {
      console.error("Gagal membuat laporan Excel:", err);
      setExportError("Gagal membuat file Excel. Silakan coba lagi.");
    } finally {
      setExportingType(null);
    }
  }

  async function handleExportPdf() {
    if (!report || exportingType) return;
    setExportError(null);
    setExportingType("pdf");
    try {
      await exportReportToPdf(report, getExportContext());
    } catch (err) {
      console.error("Gagal membuat laporan PDF:", err);
      setExportError("Gagal membuat file PDF. Silakan coba lagi.");
    } finally {
      setExportingType(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Laporan Penjualan, Stok &amp; Kas</h1>
          <p className="text-sm text-slate-500">
            Rekonsiliasi omzet, produk terlaris, selisih kas shift, serta ekspor PDF, Excel, dan CSV.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleExportPdf}
            disabled={!report || exportingType !== null}
            className="px-3.5 py-2 rounded-lg bg-rose-600 text-white text-sm font-semibold hover:bg-rose-700 disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-2 cursor-pointer"
          >
            {exportingType === "pdf" ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <FileText className="h-4 w-4" />
            )}
            Download PDF
          </button>
          <button
            onClick={handleExportExcel}
            disabled={!report || exportingType !== null}
            className="px-3.5 py-2 rounded-lg bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-2 cursor-pointer"
          >
            {exportingType === "excel" ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <FileSpreadsheet className="h-4 w-4" />
            )}
            Download Excel
          </button>
          <button
            onClick={exportCsv}
            disabled={!report || exportingType !== null}
            className="px-3.5 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-2 cursor-pointer"
          >
            <Download className="h-4 w-4" /> Ekspor CSV
          </button>
        </div>
      </div>

      {exportError && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-800">
          {exportError}
        </div>
      )}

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
  return (
    <AppShell>
      {({ user, branchName }) => <ReportsContent user={user} branchName={branchName} />}
    </AppShell>
  );
}
