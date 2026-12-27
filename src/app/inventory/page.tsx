"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Boxes,
  ClipboardCheck,
  History,
  SlidersHorizontal,
  AlertCircle,
  CheckCircle2,
  AlertTriangle,
} from "lucide-react";
import { AppShell, StockSSEPayload } from "@/components/AppShell";
import { formatDateTime, ProductDTO, SessionUser } from "@/lib/client";

interface MovementRow {
  id: string;
  product_id: string;
  product_name: string;
  sku: string;
  actor_name: string;
  movement_type: string;
  qty_delta: number;
  balance_before: number;
  balance_after: number;
  reference_type: string;
  reference_id: string;
  note: string | null;
  created_at: string;
}

interface OpnameRow {
  id: string;
  status: string;
  note: string | null;
  created_by_name: string;
  approved_by_name: string | null;
  created_at: string;
  items: Array<{
    id: string;
    product_id: string;
    product_name: string;
    sku: string;
    system_qty_snapshot: number;
    physical_qty: number;
    sold_after_counted_qty: number;
    live_sold_after_counted: number;
    adjusted_qty: number | null;
    variance_qty: number | null;
  }>;
}

function InventoryContent({
  user,
  registerStockHandler,
}: {
  user: SessionUser;
  registerStockHandler: (fn: (evt: StockSSEPayload) => void) => void;
}) {
  const [tab, setTab] = useState<"stock" | "movements" | "opname">("stock");
  const [products, setProducts] = useState<ProductDTO[]>([]);
  const [movements, setMovements] = useState<MovementRow[]>([]);
  const [opnames, setOpnames] = useState<OpnameRow[]>([]);
  const [selectedProductId, setSelectedProductId] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  // Adjustment modal
  const [adjProduct, setAdjProduct] = useState<ProductDTO | null>(null);
  const [adjDelta, setAdjDelta] = useState("0");
  const [adjNote, setAdjNote] = useState("");

  // Opname form
  const [showOpnameForm, setShowOpnameForm] = useState(false);
  const [opnameNote, setOpnameNote] = useState("");
  const [opnameCounts, setOpnameCounts] = useState<Record<string, string>>({});

  const canManage = user.role === "ADMIN_GUDANG" || user.role === "OWNER";

  const load = useCallback(async () => {
    const [pRes, mRes] = await Promise.all([
      fetch("/api/v1/products?activeOnly=true&limit=500"),
      fetch(`/api/v1/stock/movements${selectedProductId ? `?productId=${selectedProductId}` : ""}`),
    ]);
    if (pRes.ok) setProducts((await pRes.json()).products);
    if (mRes.ok) setMovements((await mRes.json()).movements);
    if (canManage) {
      const oRes = await fetch("/api/v1/opnames");
      if (oRes.ok) setOpnames((await oRes.json()).opnames);
    }
  }, [selectedProductId, canManage]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    registerStockHandler((evt) => {
      setProducts((prev) =>
        prev.map((p) => (p.id === evt.productId ? { ...p, qty_on_hand: evt.qtyOnHand } : p))
      );
      load();
    });
  }, [registerStockHandler, load]);

  async function handleAdjustSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!adjProduct) return;
    setError("");
    const res = await fetch("/api/v1/stock/movements", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        productId: adjProduct.id,
        qtyDelta: Number(adjDelta),
        note: adjNote,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message || "Gagal menyesuaikan stok");
      return;
    }
    setAdjProduct(null);
    setAdjDelta("0");
    setAdjNote("");
    setSuccess("Penyesuaian stok berhasil disimpan ke kartu stok.");
    load();
  }

  async function handleCreateOpname(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const items = Object.entries(opnameCounts)
      .filter(([, val]) => val !== "")
      .map(([productId, val]) => ({ productId, physicalQty: Number(val) }));
    if (items.length === 0) {
      setError("Isi minimal 1 hitungan fisik produk.");
      return;
    }
    const res = await fetch("/api/v1/opnames", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ note: opnameNote, submitForApproval: true, items }),
    });
    if (!res.ok) {
      setError("Gagal menyimpan stock opname");
      return;
    }
    setShowOpnameForm(false);
    setOpnameNote("");
    setOpnameCounts({});
    setSuccess("Stock opname dikirim untuk persetujuan Owner.");
    load();
  }

  async function handleOpnameAction(id: string, action: "APPROVE" | "REJECT") {
    setError("");
    const res = await fetch(`/api/v1/opnames/${id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    if (!res.ok) {
      setError("Gagal memproses stock opname");
      return;
    }
    setSuccess(action === "APPROVE" ? "Stock opname disetujui & stok diperbarui." : "Stock opname ditolak.");
    load();
  }

  const lowStockCount = products.filter((p) => p.qty_on_hand <= p.min_stock).length;

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Stok Realtime &amp; Opname</h1>
          <p className="text-sm text-slate-500">Pantau saldo stok langsung, kartu stok, dan stock opname.</p>
        </div>
        {lowStockCount > 0 && (
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-amber-100 text-amber-900 text-xs font-bold">
            <AlertTriangle className="h-4 w-4" /> {lowStockCount} Produk Stok Menipis
          </div>
        )}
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

      {/* Tabs */}
      <div className="flex gap-2 border-b border-slate-200">
        <button
          onClick={() => setTab("stock")}
          className={`px-4 py-2.5 text-sm font-semibold border-b-2 cursor-pointer inline-flex items-center gap-2 ${
            tab === "stock" ? "border-indigo-600 text-indigo-700" : "border-transparent text-slate-500"
          }`}
        >
          <Boxes className="h-4 w-4" /> Saldo Stok
        </button>
        <button
          onClick={() => setTab("movements")}
          className={`px-4 py-2.5 text-sm font-semibold border-b-2 cursor-pointer inline-flex items-center gap-2 ${
            tab === "movements" ? "border-indigo-600 text-indigo-700" : "border-transparent text-slate-500"
          }`}
        >
          <History className="h-4 w-4" /> Kartu Stok
        </button>
        {canManage && (
          <button
            onClick={() => setTab("opname")}
            className={`px-4 py-2.5 text-sm font-semibold border-b-2 cursor-pointer inline-flex items-center gap-2 ${
              tab === "opname" ? "border-indigo-600 text-indigo-700" : "border-transparent text-slate-500"
            }`}
          >
            <ClipboardCheck className="h-4 w-4" /> Stock Opname
          </button>
        )}
      </div>

      {tab === "stock" && (
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 text-xs text-slate-600 uppercase">
                <tr>
                  <th className="px-4 py-3">SKU</th>
                  <th className="px-4 py-3">Produk</th>
                  <th className="px-4 py-3 text-right">Stok Tersedia</th>
                  <th className="px-4 py-3 text-right">Stok Minimum</th>
                  <th className="px-4 py-3">Status</th>
                  {canManage && <th className="px-4 py-3 text-right">Aksi</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {products.map((p) => {
                  const isLow = p.qty_on_hand <= p.min_stock;
                  return (
                    <tr key={p.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-mono text-xs">{p.sku}</td>
                      <td className="px-4 py-3 font-semibold text-slate-900">{p.name}</td>
                      <td className="px-4 py-3 text-right font-bold text-slate-900">
                        {p.qty_on_hand} {p.unit_name}
                      </td>
                      <td className="px-4 py-3 text-right text-slate-500">{p.min_stock}</td>
                      <td className="px-4 py-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                            p.qty_on_hand === 0
                              ? "bg-rose-100 text-rose-800"
                              : isLow
                              ? "bg-amber-100 text-amber-800"
                              : "bg-emerald-100 text-emerald-800"
                          }`}
                        >
                          {p.qty_on_hand === 0 ? "Habis" : isLow ? "Menipis" : "Aman"}
                        </span>
                      </td>
                      {canManage && (
                        <td className="px-4 py-3 text-right">
                          <button
                            onClick={() => {
                              setAdjProduct(p);
                              setAdjDelta("0");
                              setAdjNote("");
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 text-xs font-medium hover:bg-slate-100 cursor-pointer"
                          >
                            <SlidersHorizontal className="h-3 w-3" /> Sesuaikan
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === "movements" && (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <select
              value={selectedProductId}
              onChange={(e) => setSelectedProductId(e.target.value)}
              className="px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
            >
              <option value="">Semua Produk</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.sku} - {p.name}
                </option>
              ))}
            </select>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 text-xs text-slate-600 uppercase">
                  <tr>
                    <th className="px-4 py-3">Waktu</th>
                    <th className="px-4 py-3">Produk</th>
                    <th className="px-4 py-3">Tipe</th>
                    <th className="px-4 py-3 text-right">Perubahan</th>
                    <th className="px-4 py-3 text-right">Saldo Akhir</th>
                    <th className="px-4 py-3">Pengguna</th>
                    <th className="px-4 py-3">Catatan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {movements.map((m) => (
                    <tr key={m.id}>
                      <td className="px-4 py-3 text-xs text-slate-500">{formatDateTime(m.created_at)}</td>
                      <td className="px-4 py-3 font-medium text-slate-900">{m.product_name}</td>
                      <td className="px-4 py-3 text-xs font-mono">{m.movement_type}</td>
                      <td
                        className={`px-4 py-3 text-right font-bold ${
                          m.qty_delta > 0 ? "text-emerald-700" : "text-rose-700"
                        }`}
                      >
                        {m.qty_delta > 0 ? `+${m.qty_delta}` : m.qty_delta}
                      </td>
                      <td className="px-4 py-3 text-right font-semibold">{m.balance_after}</td>
                      <td className="px-4 py-3 text-xs">{m.actor_name}</td>
                      <td className="px-4 py-3 text-xs text-slate-600">{m.note || "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === "opname" && canManage && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button
              onClick={() => setShowOpnameForm(true)}
              className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 cursor-pointer"
            >
              Buat Stock Opname Baru
            </button>
          </div>

          <div className="space-y-4">
            {opnames.map((op) => (
              <div key={op.id} className="bg-white rounded-xl border border-slate-200 p-4 space-y-3 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-sm text-slate-900">{op.id}</span>
                      <span className="px-2 py-0.5 rounded text-xs font-bold bg-slate-100 text-slate-800">
                        {op.status}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500">
                      Dibuat oleh {op.created_by_name} &middot; {formatDateTime(op.created_at)}
                    </div>
                  </div>
                  {user.role === "OWNER" && op.status === "PENDING_APPROVAL" && (
                    <div className="flex gap-2">
                      <button
                        onClick={() => handleOpnameAction(op.id, "APPROVE")}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 cursor-pointer"
                      >
                        Setujui &amp; Terapkan
                      </button>
                      <button
                        onClick={() => handleOpnameAction(op.id, "REJECT")}
                        className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 cursor-pointer"
                      >
                        Tolak
                      </button>
                    </div>
                  )}
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-50 text-slate-600">
                      <tr>
                        <th className="px-3 py-2">Produk</th>
                        <th className="px-3 py-2 text-right">Saldo Sistem</th>
                        <th className="px-3 py-2 text-right">Hitungan Fisik</th>
                        <th className="px-3 py-2 text-right">Terjual Setelah Hitung</th>
                        <th className="px-3 py-2 text-right">Selisih</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {op.items.map((it) => {
                        const sold =
                          op.status === "APPROVED" ? it.sold_after_counted_qty : it.live_sold_after_counted;
                        const adj = it.adjusted_qty ?? Math.max(0, it.physical_qty - sold);
                        const variance = it.variance_qty ?? adj - it.system_qty_snapshot;
                        return (
                          <tr key={it.id}>
                            <td className="px-3 py-2 font-medium">{it.product_name}</td>
                            <td className="px-3 py-2 text-right">{it.system_qty_snapshot}</td>
                            <td className="px-3 py-2 text-right font-bold">{it.physical_qty}</td>
                            <td className="px-3 py-2 text-right">{sold}</td>
                            <td
                              className={`px-3 py-2 text-right font-bold ${
                                variance === 0 ? "text-emerald-700" : "text-rose-700"
                              }`}
                            >
                              {variance > 0 ? `+${variance}` : variance}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Adjust Stock Modal */}
      {adjProduct && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <form onSubmit={handleAdjustSubmit} className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4">
            <h2 className="font-bold text-slate-900">Penyesuaian Stok: {adjProduct.name}</h2>
            <div className="text-xs text-slate-500">Stok saat ini: {adjProduct.qty_on_hand}</div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Perubahan Jumlah (+/-)
              </label>
              <input
                type="number"
                value={adjDelta}
                onChange={(e) => setAdjDelta(e.target.value)}
                required
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Alasan Wajib Diisi</label>
              <input
                type="text"
                value={adjNote}
                onChange={(e) => setAdjNote(e.target.value)}
                required
                placeholder="Contoh: Barang rusak / koreksi hitung"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAdjProduct(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-sm"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold cursor-pointer"
              >
                Simpan
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Opname Modal */}
      {showOpnameForm && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateOpname}
            className="bg-white rounded-2xl max-w-2xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <h2 className="font-bold text-lg text-slate-900">Input Hitungan Stock Opname</h2>
            <input
              type="text"
              placeholder="Catatan opname (opsional)"
              value={opnameNote}
              onChange={(e) => setOpnameNote(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
            />
            <div className="border border-slate-200 rounded-xl overflow-hidden max-h-80 overflow-y-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="px-3 py-2">Produk</th>
                    <th className="px-3 py-2 text-right">Stok Sistem</th>
                    <th className="px-3 py-2 text-right">Hitungan Fisik</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {products.map((p) => (
                    <tr key={p.id}>
                      <td className="px-3 py-2 font-medium">{p.name}</td>
                      <td className="px-3 py-2 text-right">{p.qty_on_hand}</td>
                      <td className="px-3 py-2 text-right">
                        <input
                          type="number"
                          min={0}
                          placeholder="-"
                          value={opnameCounts[p.id] ?? ""}
                          onChange={(e) =>
                            setOpnameCounts((prev) => ({ ...prev, [p.id]: e.target.value }))
                          }
                          className="w-20 px-2 py-1 border border-slate-300 rounded text-right"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowOpnameForm(false)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-sm"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold cursor-pointer"
              >
                Ajukan Persetujuan Owner
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

export default function InventoryPage() {
  const handlerRef = useRef<(evt: StockSSEPayload) => void>(() => {});
  return (
    <AppShell onStockEvent={(evt) => handlerRef.current(evt)}>
      {({ user }) => (
        <InventoryContent
          user={user}
          registerStockHandler={(fn) => {
            handlerRef.current = fn;
          }}
        />
      )}
    </AppShell>
  );
}
