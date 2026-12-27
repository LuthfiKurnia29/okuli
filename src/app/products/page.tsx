"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Plus,
  Search,
  Upload,
  Edit2,
  Power,
  AlertCircle,
  CheckCircle2,
  Tag,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { formatRupiah, ProductDTO, SessionUser } from "@/lib/client";
import { calculateDiscountPerUnit } from "@/lib/pricing";

interface MetaData {
  categories: Array<{ id: string; name: string }>;
  units: Array<{ id: string; name: string }>;
  suppliers: Array<{ id: string; name: string }>;
}

function ProductsContent({ user }: { user: SessionUser }) {
  const [products, setProducts] = useState<ProductDTO[]>([]);
  const [meta, setMeta] = useState<MetaData>({ categories: [], units: [], suppliers: [] });
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const [editing, setEditing] = useState<ProductDTO | null>(null);
  const [showForm, setShowForm] = useState(false);

  // Form fields
  const [sku, setSku] = useState("");
  const [barcode, setBarcode] = useState("");
  const [name, setName] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [unitId, setUnitId] = useState("");
  const [defaultSupplierId, setDefaultSupplierId] = useState("");
  const [purchasePrice, setPurchasePrice] = useState("0");
  const [sellingPrice, setSellingPrice] = useState("0");
  const [minStock, setMinStock] = useState("5");
  const [initialStock, setInitialStock] = useState("0");
  const [discountType, setDiscountType] = useState<"" | "PERCENT" | "AMOUNT">("");
  const [discountValue, setDiscountValue] = useState("0");
  const [discountIsActive, setDiscountIsActive] = useState(false);

  // CSV Import state
  const [showImport, setShowImport] = useState(false);
  const [csvText, setCsvText] = useState(
    "sku,barcode,name,category,unit,purchase_price,selling_price,min_stock,initial_stock\nSKU-101,899100100101,Gula Pasir 1kg,Sembako,Kg,14000,17500,10,25"
  );
  const [previewRows, setPreviewRows] = useState<
    Array<{
      rowNumber: number;
      sku: string;
      name: string;
      sellingPrice: number;
      errors: string[];
    }>
  >([]);

  const canManage = user.role === "ADMIN_GUDANG" || user.role === "OWNER";
  const canEditSellingPrice = user.role === "OWNER";

  const load = useCallback(async () => {
    try {
      const [pRes, mRes] = await Promise.all([
        fetch(`/api/v1/products?q=${encodeURIComponent(q)}&limit=500`),
        fetch("/api/v1/meta"),
      ]);
      if (pRes.ok) setProducts((await pRes.json()).products);
      if (mRes.ok) {
        const m = await mRes.json();
        setMeta(m);
        if (!categoryId && m.categories[0]) setCategoryId(m.categories[0].id);
        if (!unitId && m.units[0]) setUnitId(m.units[0].id);
      }
    } finally {
      setLoading(false);
    }
  }, [q, categoryId, unitId]);

  useEffect(() => {
    load();
  }, [load]);

  function openNew() {
    setEditing(null);
    setSku("");
    setBarcode("");
    setName("");
    setCategoryId(meta.categories[0]?.id || "");
    setUnitId(meta.units[0]?.id || "");
    setDefaultSupplierId(meta.suppliers[0]?.id || "");
    setPurchasePrice("0");
    setSellingPrice("0");
    setMinStock("5");
    setInitialStock("0");
    setDiscountType("");
    setDiscountValue("0");
    setDiscountIsActive(false);
    setShowForm(true);
    setError("");
  }

  function openEdit(p: ProductDTO) {
    setEditing(p);
    setSku(p.sku);
    setBarcode(p.barcode || "");
    setName(p.name);
    setCategoryId(p.category_id);
    setUnitId(p.unit_id);
    setDefaultSupplierId(p.default_supplier_id || "");
    setPurchasePrice(String(p.purchase_price));
    setSellingPrice(String(p.selling_price));
    setMinStock(String(p.min_stock));
    setDiscountType(p.discount_type || "");
    setDiscountValue(String(p.discount_value));
    setDiscountIsActive(Boolean(p.discount_is_active));
    setShowForm(true);
    setError("");
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setSuccess("");

    const payload = {
      sku,
      barcode: barcode.trim() || null,
      name,
      categoryId,
      unitId,
      defaultSupplierId: defaultSupplierId || null,
      purchasePrice: Number(purchasePrice),
      ...(editing && !canEditSellingPrice ? {} : { sellingPrice: Number(sellingPrice) }),
      minStock: Number(minStock),
      ...(!editing ? { initialStock: Number(initialStock) } : {}),
      discountType: discountType || null,
      discountValue: Number(discountValue || 0),
      discountIsActive,
    };

    const url = editing ? `/api/v1/products/${editing.id}` : "/api/v1/products";
    const method = editing ? "PATCH" : "POST";

    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message || "Gagal menyimpan produk");
      return;
    }

    setShowForm(false);
    setSuccess(editing ? "Produk berhasil diperbarui." : "Produk baru berhasil ditambahkan.");
    load();
  }

  async function toggleActive(p: ProductDTO) {
    setError("");
    const res = await fetch(`/api/v1/products/${p.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: p.is_active !== 1 }),
    });
    if (res.ok) {
      load();
    }
  }

  async function handleCsvPreview() {
    setError("");
    const res = await fetch("/api/v1/products/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ csvText, mode: "preview" }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message || "Gagal memproses CSV");
      return;
    }
    setPreviewRows(data.rows || []);
  }

  async function handleCsvCommit() {
    setError("");
    const res = await fetch("/api/v1/products/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ csvText, mode: "commit" }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message || "Gagal mengimpor CSV");
      return;
    }
    setShowImport(false);
    setPreviewRows([]);
    setSuccess(`${data.importedCount} produk berhasil diimpor (${data.skippedErrorCount} dilewati).`);
    load();
  }

  const previewDiscount = calculateDiscountPerUnit(
    Number(sellingPrice || 0),
    discountType || null,
    Number(discountValue || 0),
    discountIsActive
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Produk &amp; Diskon per Item</h1>
          <p className="text-sm text-slate-500">
            Master SKU, barcode, harga, dan pengaturan diskon manual per produk.
          </p>
        </div>
        {canManage && (
          <div className="flex gap-2">
            <button
              onClick={() => setShowImport(true)}
              className="px-3.5 py-2 rounded-lg bg-white border border-slate-300 text-slate-700 text-sm font-semibold hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Upload className="h-4 w-4" /> Impor CSV
            </button>
            <button
              onClick={openNew}
              className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="h-4 w-4" /> Tambah Produk
            </button>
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

      <div className="bg-white rounded-xl border border-slate-200 p-3 shadow-xs">
        <div className="relative max-w-md">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Cari nama produk, SKU, atau barcode..."
            className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 text-xs text-slate-600 uppercase">
              <tr>
                <th className="px-4 py-3">SKU / Barcode</th>
                <th className="px-4 py-3">Nama Produk</th>
                <th className="px-4 py-3">Kategori</th>
                <th className="px-4 py-3 text-right">Harga Beli</th>
                <th className="px-4 py-3 text-right">Harga Jual</th>
                <th className="px-4 py-3">Diskon Aktif</th>
                <th className="px-4 py-3 text-right">Stok</th>
                <th className="px-4 py-3">Status</th>
                {canManage && <th className="px-4 py-3 text-right">Aksi</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={9} className="p-8 text-center text-slate-500">
                    Memuat data produk...
                  </td>
                </tr>
              ) : (
                products.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <div className="font-mono text-xs font-bold text-slate-900">{p.sku}</div>
                      <div className="font-mono text-[11px] text-slate-400">{p.barcode || "-"}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">{p.name}</div>
                      <div className="text-xs text-slate-500">{p.supplier_name || "Tanpa supplier default"}</div>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">{p.category_name}</td>
                    <td className="px-4 py-3 text-right text-slate-600">{formatRupiah(p.purchase_price)}</td>
                    <td className="px-4 py-3 text-right font-bold text-slate-900">
                      {formatRupiah(p.selling_price)}
                    </td>
                    <td className="px-4 py-3">
                      {p.discount_per_unit > 0 ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-100 text-rose-800 text-xs font-semibold">
                          <Tag className="h-3 w-3" />
                          {p.discount_type === "PERCENT"
                            ? `${p.discount_value}%`
                            : formatRupiah(p.discount_value)}{" "}
                          (&rarr; {formatRupiah(p.final_price)})
                        </span>
                      ) : (
                        <span className="text-xs text-slate-400">-</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-bold">
                      <span
                        className={
                          p.qty_on_hand <= p.min_stock ? "text-rose-600" : "text-slate-900"
                        }
                      >
                        {p.qty_on_hand} {p.unit_name}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                          p.is_active === 1
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-slate-200 text-slate-600"
                        }`}
                      >
                        {p.is_active === 1 ? "Aktif" : "Nonaktif"}
                      </span>
                    </td>
                    {canManage && (
                      <td className="px-4 py-3 text-right space-x-1.5 whitespace-nowrap">
                        <button
                          onClick={() => openEdit(p)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 text-xs font-medium hover:bg-slate-100 cursor-pointer"
                        >
                          <Edit2 className="h-3 w-3" /> Edit
                        </button>
                        <button
                          onClick={() => toggleActive(p)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 text-xs font-medium hover:bg-slate-100 cursor-pointer"
                        >
                          <Power className="h-3 w-3" /> {p.is_active === 1 ? "Nonaktifkan" : "Aktifkan"}
                        </button>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add/Edit Modal */}
      {showForm && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleSave}
            className="bg-white rounded-2xl max-w-2xl w-full p-6 space-y-4 shadow-xl max-h-[90vh] overflow-y-auto"
          >
            <h2 className="font-bold text-lg text-slate-900">
              {editing ? `Edit Produk: ${editing.name}` : "Tambah Produk Baru"}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">SKU (Unik)</label>
                <input
                  value={sku}
                  onChange={(e) => setSku(e.target.value)}
                  required
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Barcode</label>
                <input
                  value={barcode}
                  onChange={(e) => setBarcode(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Produk</label>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Kategori</label>
                <select
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                >
                  {meta.categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Satuan</label>
                <select
                  value={unitId}
                  onChange={(e) => setUnitId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                >
                  {meta.units.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Supplier Default</label>
                <select
                  value={defaultSupplierId}
                  onChange={(e) => setDefaultSupplierId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                >
                  <option value="">- Pilih Supplier -</option>
                  {meta.suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Stok Minimum</label>
                <input
                  type="number"
                  min={0}
                  value={minStock}
                  onChange={(e) => setMinStock(e.target.value)}
                  required
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Harga Beli (Rp)</label>
                <input
                  type="number"
                  min={0}
                  value={purchasePrice}
                  onChange={(e) => setPurchasePrice(e.target.value)}
                  required
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Harga Jual (Rp) {!canEditSellingPrice && editing && "(Khusus Owner)"}
                </label>
                <input
                  type="number"
                  min={0}
                  value={sellingPrice}
                  disabled={Boolean(editing && !canEditSellingPrice)}
                  onChange={(e) => setSellingPrice(e.target.value)}
                  required
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 disabled:bg-slate-100"
                />
              </div>
              {!editing && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Stok Awal</label>
                  <input
                    type="number"
                    min={0}
                    value={initialStock}
                    onChange={(e) => setInitialStock(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>
              )}
            </div>

            {/* Per-Item Discount (US-15) */}
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800 uppercase">Diskon Per Item (US-15)</span>
                <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={discountIsActive}
                    onChange={(e) => setDiscountIsActive(e.target.checked)}
                  />
                  Aktifkan Diskon
                </label>
              </div>
              <div className="grid grid-cols-2 gap-3 text-sm">
                <select
                  value={discountType}
                  onChange={(e) => setDiscountType(e.target.value as "" | "PERCENT" | "AMOUNT")}
                  className="px-3 py-2 rounded-lg border border-slate-300 bg-white"
                >
                  <option value="">Tanpa Diskon</option>
                  <option value="PERCENT">Persen (%)</option>
                  <option value="AMOUNT">Nominal (Rp/unit)</option>
                </select>
                <input
                  type="number"
                  min={0}
                  value={discountValue}
                  onChange={(e) => setDiscountValue(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-300 bg-white"
                />
              </div>
              <div className="text-xs text-slate-600">
                Pratinjau harga akhir kasir:{" "}
                <span className="font-bold text-indigo-700">
                  {formatRupiah(Number(sellingPrice || 0) - previewDiscount)}
                </span>{" "}
                (potongan {formatRupiah(previewDiscount)}/unit)
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-sm font-medium cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 cursor-pointer"
              >
                Simpan Produk
              </button>
            </div>
          </form>
        </div>
      )}

      {/* CSV Import Modal */}
      {showImport && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-6 space-y-4 shadow-xl max-h-[90vh] overflow-y-auto">
            <h2 className="font-bold text-lg text-slate-900">Impor Produk dari CSV</h2>
            <p className="text-xs text-slate-500">
              Format kolom: <code>sku,barcode,name,category,unit,purchase_price,selling_price,min_stock,initial_stock</code>
            </p>
            <textarea
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              rows={6}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-xs"
            />
            {previewRows.length > 0 && (
              <div className="border border-slate-200 rounded-xl overflow-hidden max-h-52 overflow-y-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50">
                    <tr>
                      <th className="px-3 py-2">Baris</th>
                      <th className="px-3 py-2">SKU</th>
                      <th className="px-3 py-2">Nama</th>
                      <th className="px-3 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {previewRows.map((r) => (
                      <tr key={r.rowNumber}>
                        <td className="px-3 py-2">{r.rowNumber}</td>
                        <td className="px-3 py-2 font-mono">{r.sku}</td>
                        <td className="px-3 py-2">{r.name}</td>
                        <td className="px-3 py-2">
                          {r.errors.length === 0 ? (
                            <span className="text-emerald-700 font-semibold">Valid</span>
                          ) : (
                            <span className="text-rose-700 font-semibold">{r.errors.join(", ")}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowImport(false)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-sm cursor-pointer"
              >
                Tutup
              </button>
              <button
                type="button"
                onClick={handleCsvPreview}
                className="px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-semibold cursor-pointer"
              >
                Pratinjau Validasi
              </button>
              {previewRows.some((r) => r.errors.length === 0) && (
                <button
                  type="button"
                  onClick={handleCsvCommit}
                  className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold cursor-pointer"
                >
                  Simpan Baris Valid
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function ProductsPage() {
  return <AppShell>{({ user }) => <ProductsContent user={user} />}</AppShell>;
}
