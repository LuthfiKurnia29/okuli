"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Truck,
  Plus,
  Send,
  PackageCheck,
  MessageSquare,
  AlertCircle,
  CheckCircle2,
  Sparkles,
  ExternalLink,
  Paperclip,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { formatDateTime, formatRupiah, ProductDTO, SessionUser } from "@/lib/client";

interface SupplierRow {
  id: string;
  name: string;
  contact_name: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  is_active: number;
}

interface PoItemRow {
  id: string;
  product_id: string;
  product_name: string;
  sku: string;
  unit_name: string;
  ordered_qty: number;
  received_qty: number;
  unit_cost: number;
  line_total: number;
}

interface PoRow {
  id: string;
  supplier_id: string;
  supplier_name: string;
  supplier_phone: string | null;
  supplier_email: string | null;
  po_number: string;
  status: string;
  expected_delivery_date: string | null;
  total_amount: number;
  sent_via: string | null;
  sent_at: string | null;
  created_by_name: string;
  created_at: string;
  items: PoItemRow[];
}

interface CommRow {
  id: string;
  supplier_id: string;
  supplier_name: string;
  po_number: string | null;
  actor_name: string;
  channel: string;
  content: string;
  attachment_name: string | null;
  created_at: string;
}

function PurchasingContent({ user }: { user: SessionUser }) {
  const [tab, setTab] = useState<"po" | "suppliers" | "comms">("po");
  const [pos, setPos] = useState<PoRow[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierRow[]>([]);
  const [products, setProducts] = useState<ProductDTO[]>([]);
  const [comms, setComms] = useState<CommRow[]>([]);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  // Create PO Modal
  const [showCreatePo, setShowCreatePo] = useState(false);
  const [poSupplierId, setPoSupplierId] = useState("");
  const [poDate, setPoDate] = useState("");
  const [poNote, setPoNote] = useState("");
  const [poItems, setPoItems] = useState<Array<{ productId: string; orderedQty: number; unitCost: number }>>([]);

  // Receive Modal
  const [receiveTarget, setReceiveTarget] = useState<PoRow | null>(null);
  const [receiveInputs, setReceiveInputs] = useState<
    Record<string, { receivedQty: number; damagedQty: number; actualUnitCost: number }>
  >({});
  const [receiveNote, setReceiveNote] = useState("");

  // Supplier Form
  const [showSupplierForm, setShowSupplierForm] = useState(false);
  const [supName, setSupName] = useState("");
  const [supContact, setSupContact] = useState("");
  const [supPhone, setSupPhone] = useState("");
  const [supEmail, setSupEmail] = useState("");
  const [supAddress, setSupAddress] = useState("");

  // Comm Form
  const [commSupplierId, setCommSupplierId] = useState("");
  const [commPoId, setCommPoId] = useState("");
  const [commChannel, setCommChannel] = useState("WHATSAPP");
  const [commContent, setCommContent] = useState("");
  const [commFile, setCommFile] = useState<File | null>(null);

  const [lastShareUrl, setLastShareUrl] = useState("");

  const load = useCallback(async () => {
    const [poRes, supRes, prodRes, commRes] = await Promise.all([
      fetch("/api/v1/purchase-orders"),
      fetch("/api/v1/suppliers"),
      fetch("/api/v1/products?activeOnly=true&limit=500"),
      fetch("/api/v1/communications"),
    ]);
    if (poRes.ok) setPos((await poRes.json()).purchaseOrders);
    if (supRes.ok) {
      const s = (await supRes.json()).suppliers;
      setSuppliers(s);
      if (!poSupplierId && s[0]) setPoSupplierId(s[0].id);
      if (!commSupplierId && s[0]) setCommSupplierId(s[0].id);
    }
    if (prodRes.ok) setProducts((await prodRes.json()).products);
    if (commRes.ok) setComms((await commRes.json()).communications);
  }, [poSupplierId, commSupplierId]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleAutoDraftLowStock() {
    setError("");
    const lowStock = products.filter((p) => p.qty_on_hand <= p.min_stock && p.default_supplier_id);
    if (lowStock.length === 0) {
      setError("Tidak ada produk stok menipis yang memiliki supplier default.");
      return;
    }
    const res = await fetch("/api/v1/purchase-orders/from-low-stock", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: lowStock.map((p) => ({
          productId: p.id,
          supplierId: p.default_supplier_id!,
          orderedQty: Math.max(10, p.min_stock * 2 - p.qty_on_hand),
          unitCost: p.purchase_price,
        })),
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message || "Gagal membuat draf PO");
      return;
    }
    setSuccess(
      `${data.createdPurchaseOrders.length} Draf PO berhasil dibuat (dikelompokkan per supplier).`
    );
    load();
  }

  async function handleCreatePo(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (poItems.length === 0) {
      setError("Tambahkan minimal 1 item PO");
      return;
    }
    const res = await fetch("/api/v1/purchase-orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        supplierId: poSupplierId,
        expectedDeliveryDate: poDate || null,
        note: poNote,
        items: poItems,
      }),
    });
    if (!res.ok) {
      setError("Gagal membuat PO");
      return;
    }
    setShowCreatePo(false);
    setPoItems([]);
    setPoNote("");
    setSuccess("Draf PO berhasil dibuat.");
    load();
  }

  async function handlePoAction(po: PoRow, action: "APPROVE" | "SEND" | "CANCEL", sentVia?: "EMAIL" | "WHATSAPP") {
    setError("");
    setLastShareUrl("");
    const res = await fetch(`/api/v1/purchase-orders/${po.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, sentVia }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message || "Gagal memperbarui PO");
      return;
    }
    if (action === "SEND" && data.shareToken) {
      const url = `${window.location.origin}/po/${data.shareToken}`;
      setLastShareUrl(url);
      if (sentVia === "WHATSAPP" && po.supplier_phone) {
        const msg = encodeURIComponent(
          `Halo ${po.supplier_name}, berikut Purchase Order ${po.po_number} dari OkuliStore (total ${formatRupiah(
            po.total_amount
          )}). Lihat dokumen: ${url}`
        );
        window.open(`https://wa.me/${po.supplier_phone.replace(/\D/g, "")}?text=${msg}`, "_blank");
      } else if (sentVia === "EMAIL" && po.supplier_email) {
        const subject = encodeURIComponent(`Purchase Order ${po.po_number} - OkuliStore`);
        const body = encodeURIComponent(`Halo ${po.supplier_name},\n\nBerikut tautan dokumen PO ${po.po_number}:\n${url}`);
        window.open(`mailto:${po.supplier_email}?subject=${subject}&body=${body}`, "_blank");
      }
      setSuccess(`PO ${po.po_number} ditandai Terkirim (${sentVia}).`);
    } else {
      setSuccess(`Status PO ${po.po_number} diperbarui.`);
    }
    load();
  }

  function openReceiveModal(po: PoRow) {
    setReceiveTarget(po);
    setReceiveNote("");
    const init: Record<string, { receivedQty: number; damagedQty: number; actualUnitCost: number }> = {};
    for (const item of po.items) {
      init[item.id] = {
        receivedQty: Math.max(0, item.ordered_qty - item.received_qty),
        damagedQty: 0,
        actualUnitCost: item.unit_cost,
      };
    }
    setReceiveInputs(init);
  }

  async function handleReceiveSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!receiveTarget) return;
    setError("");
    const res = await fetch(`/api/v1/purchase-orders/${receiveTarget.id}/receive`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        note: receiveNote,
        items: Object.entries(receiveInputs).map(([purchaseOrderItemId, v]) => ({
          purchaseOrderItemId,
          ...v,
        })),
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message || "Gagal mencatat penerimaan barang");
      return;
    }
    setReceiveTarget(null);
    setSuccess("Penerimaan barang tercatat dan stok bertambah.");
    load();
  }

  async function handleCreateSupplier(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const res = await fetch("/api/v1/suppliers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: supName,
        contactName: supContact,
        phone: supPhone,
        email: supEmail,
        address: supAddress,
      }),
    });
    if (!res.ok) {
      setError("Gagal menambah supplier");
      return;
    }
    setShowSupplierForm(false);
    setSupName("");
    setSupContact("");
    setSupPhone("");
    setSupEmail("");
    setSupAddress("");
    setSuccess("Supplier baru ditambahkan.");
    load();
  }

  async function handleCreateComm(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const fd = new FormData();
    fd.append("supplierId", commSupplierId);
    if (commPoId) fd.append("purchaseOrderId", commPoId);
    fd.append("channel", commChannel);
    fd.append("content", commContent);
    if (commFile) fd.append("attachment", commFile);

    const res = await fetch("/api/v1/communications", { method: "POST", body: fd });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message || "Gagal menyimpan catatan komunikasi");
      return;
    }
    setCommContent("");
    setCommFile(null);
    setSuccess("Catatan komunikasi tersimpan.");
    load();
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Supplier &amp; Purchase Order</h1>
          <p className="text-sm text-slate-500">Kelola PO, penerimaan barang, tautan dokumen, dan log komunikasi.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={handleAutoDraftLowStock}
            className="px-3.5 py-2 rounded-lg bg-amber-100 border border-amber-300 text-amber-900 text-sm font-semibold hover:bg-amber-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Sparkles className="h-4 w-4" /> PO dari Stok Menipis
          </button>
          <button
            onClick={() => {
              setPoItems(
                products[0]
                  ? [{ productId: products[0].id, orderedQty: 10, unitCost: products[0].purchase_price }]
                  : []
              );
              setShowCreatePo(true);
            }}
            className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="h-4 w-4" /> Buat PO Baru
          </button>
        </div>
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
      {lastShareUrl && (
        <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-900 text-xs flex items-center justify-between gap-2">
          <span>
            Tautan Dokumen PO (berlaku 7 hari):{" "}
            <a href={lastShareUrl} target="_blank" rel="noreferrer" className="underline font-bold">
              {lastShareUrl}
            </a>
          </span>
          <ExternalLink className="h-4 w-4 shrink-0" />
        </div>
      )}

      {/* Tabs */}
      <div className="flex gap-2 border-b border-slate-200">
        <button
          onClick={() => setTab("po")}
          className={`px-4 py-2.5 text-sm font-semibold border-b-2 cursor-pointer inline-flex items-center gap-2 ${
            tab === "po" ? "border-indigo-600 text-indigo-700" : "border-transparent text-slate-500"
          }`}
        >
          <Truck className="h-4 w-4" /> Purchase Order ({pos.length})
        </button>
        <button
          onClick={() => setTab("suppliers")}
          className={`px-4 py-2.5 text-sm font-semibold border-b-2 cursor-pointer ${
            tab === "suppliers" ? "border-indigo-600 text-indigo-700" : "border-transparent text-slate-500"
          }`}
        >
          Data Supplier ({suppliers.length})
        </button>
        <button
          onClick={() => setTab("comms")}
          className={`px-4 py-2.5 text-sm font-semibold border-b-2 cursor-pointer inline-flex items-center gap-2 ${
            tab === "comms" ? "border-indigo-600 text-indigo-700" : "border-transparent text-slate-500"
          }`}
        >
          <MessageSquare className="h-4 w-4" /> Catatan Komunikasi
        </button>
      </div>

      {tab === "po" && (
        <div className="space-y-4">
          {pos.map((po) => (
            <div key={po.id} className="bg-white rounded-xl border border-slate-200 p-5 space-y-3 shadow-xs">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-slate-900">{po.po_number}</span>
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-slate-100 text-slate-800">
                      {po.status}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    Supplier: <span className="font-semibold text-slate-700">{po.supplier_name}</span> &middot; Total:{" "}
                    <span className="font-bold text-slate-900">{formatRupiah(po.total_amount)}</span> &middot; Dibuat:{" "}
                    {formatDateTime(po.created_at)}
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  {po.status === "DRAFT" && user.role === "OWNER" && (
                    <button
                      onClick={() => handlePoAction(po, "APPROVE")}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 cursor-pointer"
                    >
                      Setujui PO
                    </button>
                  )}
                  {(po.status === "APPROVED" || po.status === "SENT") && (
                    <>
                      <button
                        onClick={() => handlePoAction(po, "SEND", "WHATSAPP")}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Send className="h-3.5 w-3.5" /> Kirim WhatsApp
                      </button>
                      <button
                        onClick={() => handlePoAction(po, "SEND", "EMAIL")}
                        className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Send className="h-3.5 w-3.5" /> Kirim Email
                      </button>
                    </>
                  )}
                  {(po.status === "APPROVED" || po.status === "SENT" || po.status === "PARTIALLY_RECEIVED") && (
                    <button
                      onClick={() => openReceiveModal(po)}
                      className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <PackageCheck className="h-3.5 w-3.5" /> Terima Barang
                    </button>
                  )}
                  {po.status !== "COMPLETED" && po.status !== "CANCELLED" && (
                    <button
                      onClick={() => handlePoAction(po, "CANCEL")}
                      className="px-3 py-1.5 rounded-lg border border-rose-300 text-rose-700 text-xs font-semibold hover:bg-rose-50 cursor-pointer"
                    >
                      Batalkan
                    </button>
                  )}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-3 py-2">Produk</th>
                      <th className="px-3 py-2 text-right">Dipesan</th>
                      <th className="px-3 py-2 text-right">Diterima</th>
                      <th className="px-3 py-2 text-right">Harga Beli</th>
                      <th className="px-3 py-2 text-right">Subtotal</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {po.items.map((it) => (
                      <tr key={it.id}>
                        <td className="px-3 py-2 font-medium">{it.product_name}</td>
                        <td className="px-3 py-2 text-right">
                          {it.ordered_qty} {it.unit_name}
                        </td>
                        <td className="px-3 py-2 text-right font-bold">{it.received_qty}</td>
                        <td className="px-3 py-2 text-right">{formatRupiah(it.unit_cost)}</td>
                        <td className="px-3 py-2 text-right font-semibold">{formatRupiah(it.line_total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === "suppliers" && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button
              onClick={() => setShowSupplierForm(true)}
              className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold cursor-pointer"
            >
              Tambah Supplier
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {suppliers.map((s) => (
              <div key={s.id} className="bg-white rounded-xl border border-slate-200 p-4 space-y-1 shadow-xs">
                <div className="font-bold text-slate-900">{s.name}</div>
                <div className="text-xs text-slate-600">Kontak: {s.contact_name || "-"}</div>
                <div className="text-xs text-slate-600">
                  HP/WA: {s.phone || "-"} &middot; Email: {s.email || "-"}
                </div>
                <div className="text-xs text-slate-500">{s.address || "-"}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === "comms" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleCreateComm}
            className="lg:col-span-5 bg-white rounded-xl border border-slate-200 p-5 space-y-3 h-fit shadow-xs"
          >
            <h3 className="font-bold text-slate-900 text-sm">Catat Komunikasi Supplier</h3>
            <select
              value={commSupplierId}
              onChange={(e) => setCommSupplierId(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
            >
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <select
              value={commPoId}
              onChange={(e) => setCommPoId(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
            >
              <option value="">(Opsional) Terkait PO...</option>
              {pos.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.po_number} - {p.supplier_name}
                </option>
              ))}
            </select>
            <select
              value={commChannel}
              onChange={(e) => setCommChannel(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
            >
              <option value="WHATSAPP">WhatsApp</option>
              <option value="EMAIL">Email</option>
              <option value="PHONE">Telepon</option>
              <option value="IN_PERSON">Tatap Muka</option>
              <option value="NOTE">Catatan Internal</option>
            </select>
            <textarea
              value={commContent}
              onChange={(e) => setCommContent(e.target.value)}
              rows={3}
              required
              placeholder="Ringkasan komunikasi atau balasan supplier..."
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
            />
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                Lampiran (PDF/Gambar, maks 5 MB)
              </label>
              <input
                type="file"
                accept=".pdf,image/*"
                onChange={(e) => setCommFile(e.target.files?.[0] || null)}
                className="text-xs"
              />
            </div>
            <button
              type="submit"
              className="w-full py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold cursor-pointer"
            >
              Simpan Catatan
            </button>
          </form>

          <div className="lg:col-span-7 space-y-3">
            {comms.map((c) => (
              <div key={c.id} className="bg-white rounded-xl border border-slate-200 p-4 space-y-1.5 shadow-xs">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-slate-900">
                    {c.supplier_name} {c.po_number ? `(${c.po_number})` : ""}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-slate-100 font-semibold">{c.channel}</span>
                </div>
                <p className="text-sm text-slate-800">{c.content}</p>
                <div className="flex items-center justify-between text-[11px] text-slate-500 pt-1">
                  <span>
                    Oleh {c.actor_name} &middot; {formatDateTime(c.created_at)}
                  </span>
                  {c.attachment_name && (
                    <a
                      href={`/api/v1/communications/attachment/${c.id}`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-indigo-600 font-semibold inline-flex items-center gap-1 hover:underline"
                    >
                      <Paperclip className="h-3 w-3" /> {c.attachment_name}
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Create PO Modal */}
      {showCreatePo && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreatePo}
            className="bg-white rounded-2xl max-w-2xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <h2 className="font-bold text-lg text-slate-900">Buat Purchase Order Baru</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Supplier</label>
                <select
                  value={poSupplierId}
                  onChange={(e) => setPoSupplierId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                >
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Tanggal Kirim Diharapkan</label>
                <input
                  type="date"
                  value={poDate}
                  onChange={(e) => setPoDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>
            </div>

            <div className="space-y-2">
              {poItems.map((it, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-center text-xs">
                  <select
                    value={it.productId}
                    onChange={(e) => {
                      const prod = products.find((p) => p.id === e.target.value);
                      setPoItems((prev) =>
                        prev.map((row, i) =>
                          i === idx
                            ? {
                                ...row,
                                productId: e.target.value,
                                unitCost: prod?.purchase_price ?? row.unitCost,
                              }
                            : row
                        )
                      );
                    }}
                    className="col-span-6 px-2 py-2 rounded border border-slate-300"
                  >
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={1}
                    value={it.orderedQty}
                    onChange={(e) =>
                      setPoItems((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, orderedQty: Number(e.target.value) } : row))
                      )
                    }
                    className="col-span-2 px-2 py-2 rounded border border-slate-300 text-right"
                  />
                  <input
                    type="number"
                    min={0}
                    value={it.unitCost}
                    onChange={(e) =>
                      setPoItems((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, unitCost: Number(e.target.value) } : row))
                      )
                    }
                    className="col-span-3 px-2 py-2 rounded border border-slate-300 text-right"
                  />
                  <button
                    type="button"
                    onClick={() => setPoItems((prev) => prev.filter((_, i) => i !== idx))}
                    className="col-span-1 text-rose-600 font-bold"
                  >
                    &times;
                  </button>
                </div>
              ))}
              <button
                type="button"
                onClick={() =>
                  products[0] &&
                  setPoItems((prev) => [
                    ...prev,
                    { productId: products[0].id, orderedQty: 10, unitCost: products[0].purchase_price },
                  ])
                }
                className="text-xs font-semibold text-indigo-600 hover:underline"
              >
                + Tambah Baris Item
              </button>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreatePo(false)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-sm"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold cursor-pointer"
              >
                Simpan Draf PO
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Receive Modal */}
      {receiveTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleReceiveSubmit}
            className="bg-white rounded-2xl max-w-2xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <h2 className="font-bold text-lg text-slate-900">Penerimaan Barang: {receiveTarget.po_number}</h2>
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-2 py-2">Produk</th>
                  <th className="px-2 py-2 text-right">Sisa PO</th>
                  <th className="px-2 py-2 text-right">Diterima Baik</th>
                  <th className="px-2 py-2 text-right">Rusak</th>
                  <th className="px-2 py-2 text-right">Harga Beli Aktual</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {receiveTarget.items.map((it) => {
                  const val = receiveInputs[it.id] || { receivedQty: 0, damagedQty: 0, actualUnitCost: it.unit_cost };
                  return (
                    <tr key={it.id}>
                      <td className="px-2 py-2 font-medium">{it.product_name}</td>
                      <td className="px-2 py-2 text-right">{Math.max(0, it.ordered_qty - it.received_qty)}</td>
                      <td className="px-2 py-2 text-right">
                        <input
                          type="number"
                          min={0}
                          value={val.receivedQty}
                          onChange={(e) =>
                            setReceiveInputs((p) => ({
                              ...p,
                              [it.id]: { ...val, receivedQty: Number(e.target.value) },
                            }))
                          }
                          className="w-16 px-2 py-1 border rounded text-right"
                        />
                      </td>
                      <td className="px-2 py-2 text-right">
                        <input
                          type="number"
                          min={0}
                          value={val.damagedQty}
                          onChange={(e) =>
                            setReceiveInputs((p) => ({
                              ...p,
                              [it.id]: { ...val, damagedQty: Number(e.target.value) },
                            }))
                          }
                          className="w-16 px-2 py-1 border rounded text-right"
                        />
                      </td>
                      <td className="px-2 py-2 text-right">
                        <input
                          type="number"
                          min={0}
                          value={val.actualUnitCost}
                          onChange={(e) =>
                            setReceiveInputs((p) => ({
                              ...p,
                              [it.id]: { ...val, actualUnitCost: Number(e.target.value) },
                            }))
                          }
                          className="w-24 px-2 py-1 border rounded text-right"
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <input
              type="text"
              placeholder="Catatan penerimaan (surat jalan / selisih)"
              value={receiveNote}
              onChange={(e) => setReceiveNote(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReceiveTarget(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-sm"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-emerald-600 text-white text-sm font-semibold cursor-pointer"
              >
                Konfirmasi Penerimaan
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Supplier Modal */}
      {showSupplierForm && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <form onSubmit={handleCreateSupplier} className="bg-white rounded-2xl max-w-md w-full p-5 space-y-3">
            <h2 className="font-bold text-slate-900">Tambah Supplier</h2>
            <input
              placeholder="Nama Supplier *"
              value={supName}
              onChange={(e) => setSupName(e.target.value)}
              required
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
            />
            <input
              placeholder="Nama Kontak"
              value={supContact}
              onChange={(e) => setSupContact(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
            />
            <input
              placeholder="No. WhatsApp (628...)"
              value={supPhone}
              onChange={(e) => setSupPhone(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
            />
            <input
              type="email"
              placeholder="Email"
              value={supEmail}
              onChange={(e) => setSupEmail(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
            />
            <input
              placeholder="Alamat"
              value={supAddress}
              onChange={(e) => setSupAddress(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowSupplierForm(false)}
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
    </div>
  );
}

export default function PurchasingPage() {
  return <AppShell>{({ user }) => <PurchasingContent user={user} />}</AppShell>;
}
