"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  TrendingUp,
  ShoppingBag,
  AlertTriangle,
  Clock,
  ArrowRight,
  CheckCircle2,
  Package,
  Truck,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { formatDateTime, formatRupiah, SessionUser } from "@/lib/client";

interface DashboardData {
  summary: {
    grossSales: number;
    totalRefunds: number;
    netSales: number;
    transactionCount: number;
    refundCount: number;
    lowStockCount: number;
  };
  lowStockProducts: Array<{
    id: string;
    sku: string;
    name: string;
    qty_on_hand: number;
    min_stock: number;
    supplier_name: string | null;
  }>;
  bestSellers: Array<{
    product_id: string;
    product_name: string;
    net_qty: number;
    net_revenue: number;
  }>;
  transactions: Array<{
    id: string;
    receipt_number: string;
    total_amount: number;
    payment_method: string;
    status: string;
    completed_at: string;
    cashier_name: string;
  }>;
}

function DashboardContent({ user }: { user: SessionUser }) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [pendingCounts, setPendingCounts] = useState({
    refunds: 0,
    opnames: 0,
    pos: 0,
    conflicts: 0,
  });
  const [openShift, setOpenShift] = useState<{ id: string; opening_cash: number; opened_at: string } | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const repRes = await fetch("/api/v1/reports");
      if (repRes.ok) {
        setData(await repRes.json());
      }
      if (user.role === "KASIR" || user.role === "OWNER") {
        const shRes = await fetch("/api/v1/shifts");
        if (shRes.ok) {
          const sh = await shRes.json();
          setOpenShift(sh.openShift);
        }
      }
      if (user.role === "OWNER") {
        const [refRes, opnRes, poRes, confRes] = await Promise.all([
          fetch("/api/v1/refunds"),
          fetch("/api/v1/opnames"),
          fetch("/api/v1/purchase-orders"),
          fetch("/api/v1/offline-conflicts"),
        ]);
        const refData = refRes.ok ? await refRes.json() : { refunds: [] };
        const opnData = opnRes.ok ? await opnRes.json() : { opnames: [] };
        const poData = poRes.ok ? await poRes.json() : { purchaseOrders: [] };
        const confData = confRes.ok ? await confRes.json() : { conflicts: [] };
        setPendingCounts({
          refunds: refData.refunds.filter((r: { status: string }) => r.status === "PENDING").length,
          opnames: opnData.opnames.filter((o: { status: string }) => o.status === "PENDING_APPROVAL").length,
          pos: poData.purchaseOrders.filter((p: { status: string }) => p.status === "DRAFT").length,
          conflicts: confData.conflicts.filter((c: { status: string }) => c.status === "PENDING_REVIEW").length,
        });
      }
    } finally {
      setLoading(false);
    }
  }, [user.role]);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) {
    return <div className="py-12 text-center text-sm text-slate-500">Memuat ringkasan toko...</div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Selamat Datang, {user.fullName}</h1>
          <p className="text-sm text-slate-500">Ringkasan operasional OkuliStore hari ini</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {(user.role === "KASIR" || user.role === "OWNER") && (
            <Link
              href="/pos"
              className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 inline-flex items-center gap-2"
            >
              Buka Layar Kasir <ArrowRight className="h-4 w-4" />
            </Link>
          )}
          {(user.role === "ADMIN_GUDANG" || user.role === "OWNER") && (
            <Link
              href="/purchasing"
              className="px-4 py-2 rounded-lg bg-white border border-slate-300 text-slate-700 text-sm font-semibold hover:bg-slate-50 inline-flex items-center gap-2"
            >
              <Truck className="h-4 w-4" /> Kelola PO
            </Link>
          )}
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs">
          <div className="flex items-center justify-between text-slate-500 text-xs font-semibold uppercase">
            <span>Omzet Bersih Hari Ini</span>
            <TrendingUp className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">
            {formatRupiah(data?.summary.netSales ?? 0)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Kotor: {formatRupiah(data?.summary.grossSales ?? 0)}
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs">
          <div className="flex items-center justify-between text-slate-500 text-xs font-semibold uppercase">
            <span>Transaksi Hari Ini</span>
            <ShoppingBag className="h-4 w-4 text-indigo-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">
            {data?.summary.transactionCount ?? 0}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Void/Refund disetujui: {data?.summary.refundCount ?? 0}
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs">
          <div className="flex items-center justify-between text-slate-500 text-xs font-semibold uppercase">
            <span>Stok Menipis</span>
            <AlertTriangle
              className={`h-4 w-4 ${(data?.summary.lowStockCount ?? 0) > 0 ? "text-amber-600" : "text-emerald-600"}`}
            />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">
            {data?.summary.lowStockCount ?? 0} SKU
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Stok &le; batas minimum
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs">
          <div className="flex items-center justify-between text-slate-500 text-xs font-semibold uppercase">
            <span>Status Shift Anda</span>
            <Clock className="h-4 w-4 text-slate-500" />
          </div>
          {user.role === "ADMIN_GUDANG" ? (
            <>
              <div className="mt-2 text-lg font-bold text-slate-900">Mode Gudang</div>
              <div className="mt-1 text-xs text-slate-500">Fokus stok & pembelian</div>
            </>
          ) : openShift ? (
            <>
              <div className="mt-2 text-lg font-bold text-emerald-700 inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4" /> Shift Terbuka
              </div>
              <div className="mt-1 text-xs text-slate-500">
                Modal: {formatRupiah(openShift.opening_cash)}
              </div>
            </>
          ) : (
            <>
              <div className="mt-2 text-lg font-bold text-amber-700">Belum Buka Shift</div>
              <Link href="/shifts" className="mt-1 text-xs text-indigo-600 font-semibold hover:underline inline-block">
                Buka Shift Sekarang &rarr;
              </Link>
            </>
          )}
        </div>
      </div>

      {/* Owner Pending Approvals */}
      {user.role === "OWNER" &&
        (pendingCounts.refunds > 0 ||
          pendingCounts.opnames > 0 ||
          pendingCounts.pos > 0 ||
          pendingCounts.conflicts > 0) && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-4">
            <h2 className="text-sm font-bold text-amber-900 mb-2">Menunggu Persetujuan Owner</h2>
            <div className="flex flex-wrap gap-3 text-xs">
              {pendingCounts.refunds > 0 && (
                <Link href="/shifts" className="px-3 py-1.5 rounded-lg bg-white border border-amber-300 font-semibold text-amber-900 hover:bg-amber-100">
                  {pendingCounts.refunds} Pengajuan Void/Refund
                </Link>
              )}
              {pendingCounts.opnames > 0 && (
                <Link href="/inventory" className="px-3 py-1.5 rounded-lg bg-white border border-amber-300 font-semibold text-amber-900 hover:bg-amber-100">
                  {pendingCounts.opnames} Stock Opname
                </Link>
              )}
              {pendingCounts.pos > 0 && (
                <Link href="/purchasing" className="px-3 py-1.5 rounded-lg bg-white border border-amber-300 font-semibold text-amber-900 hover:bg-amber-100">
                  {pendingCounts.pos} Draf Purchase Order
                </Link>
              )}
              {pendingCounts.conflicts > 0 && (
                <Link href="/settings" className="px-3 py-1.5 rounded-lg bg-white border border-rose-300 font-semibold text-rose-900 hover:bg-rose-100">
                  {pendingCounts.conflicts} Konflik Stok Offline
                </Link>
              )}
            </div>
          </div>
        )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Low Stock Alert Table */}
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <div className="flex items-center gap-2 font-bold text-slate-900 text-sm">
              <Package className="h-4 w-4 text-amber-600" />
              <span>Peringatan Stok Menipis</span>
            </div>
            {(user.role === "ADMIN_GUDANG" || user.role === "OWNER") && (
              <Link href="/purchasing" className="text-xs font-semibold text-indigo-600 hover:underline">
                Buat PO Otomatis &rarr;
              </Link>
            )}
          </div>
          <div className="divide-y divide-slate-100">
            {!data || data.lowStockProducts.length === 0 ? (
              <div className="p-6 text-center text-sm text-slate-500">Semua stok aman di atas batas minimum.</div>
            ) : (
              data.lowStockProducts.slice(0, 6).map((item) => (
                <div key={item.id} className="px-5 py-3 flex items-center justify-between text-sm">
                  <div>
                    <div className="font-semibold text-slate-900">{item.name}</div>
                    <div className="text-xs text-slate-500">
                      {item.sku} &middot; Supplier: {item.supplier_name || "Belum diatur"}
                    </div>
                  </div>
                  <div className="text-right">
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-rose-100 text-rose-800">
                      Sisa {item.qty_on_hand}
                    </span>
                    <div className="text-[11px] text-slate-500 mt-0.5">Min: {item.min_stock}</div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Recent Transactions */}
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <span className="font-bold text-slate-900 text-sm">Transaksi Terakhir</span>
            <Link href="/reports" className="text-xs font-semibold text-indigo-600 hover:underline">
              Lihat Laporan &rarr;
            </Link>
          </div>
          <div className="divide-y divide-slate-100">
            {!data || data.transactions.length === 0 ? (
              <div className="p-6 text-center text-sm text-slate-500">Belum ada transaksi hari ini.</div>
            ) : (
              data.transactions.slice(0, 6).map((trx) => (
                <div key={trx.id} className="px-5 py-3 flex items-center justify-between text-sm">
                  <div>
                    <div className="font-semibold text-slate-900">{trx.receipt_number}</div>
                    <div className="text-xs text-slate-500">
                      {trx.cashier_name} &middot; {formatDateTime(trx.completed_at)}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-bold text-slate-900">{formatRupiah(trx.total_amount)}</div>
                    <div className="text-[11px] text-slate-500">
                      {trx.payment_method} &middot; {trx.status}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function HomePage() {
  return <AppShell>{({ user }) => <DashboardContent user={user} />}</AppShell>;
}
