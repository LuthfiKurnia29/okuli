"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Tag,
  Ruler,
  Truck,
  Store,
  Plus,
  Pencil,
  Trash2,
  AlertCircle,
  CheckCircle2,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SessionUser } from "@/lib/client";

interface SimpleMasterRow {
  id: string;
  name: string;
  is_active: number;
  product_count: number;
}

interface SupplierRow {
  id: string;
  name: string;
  contact_name: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  is_active: number;
}

interface BranchRow {
  id: string;
  code: string;
  name: string;
  address: string | null;
  phone: string | null;
}

function MasterContent({ user }: { user: SessionUser }) {
  const [tab, setTab] = useState<"categories" | "units" | "suppliers" | "branch">("categories");
  const [categories, setCategories] = useState<SimpleMasterRow[]>([]);
  const [units, setUnits] = useState<SimpleMasterRow[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierRow[]>([]);
  const [branch, setBranch] = useState<BranchRow | null>(null);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  // Modal state for Category / Unit
  const [simpleModal, setSimpleModal] = useState<{
    type: "category" | "unit";
    editing: SimpleMasterRow | null;
  } | null>(null);
  const [simpleName, setSimpleName] = useState("");

  // Modal state for Supplier
  const [supplierModal, setSupplierModal] = useState<{
    editing: SupplierRow | null;
  } | null>(null);
  const [supName, setSupName] = useState("");
  const [supContact, setSupContact] = useState("");
  const [supPhone, setSupPhone] = useState("");
  const [supEmail, setSupEmail] = useState("");
  const [supAddress, setSupAddress] = useState("");

  // Branch form state
  const [branchName, setBranchName] = useState("");
  const [branchPhone, setBranchPhone] = useState("");
  const [branchAddress, setBranchAddress] = useState("");

  const canAccess = user.role === "OWNER" || user.role === "ADMIN_GUDANG";

  const load = useCallback(async () => {
    if (!canAccess) return;
    const [cRes, uRes, sRes, bRes] = await Promise.all([
      fetch("/api/v1/categories"),
      fetch("/api/v1/units"),
      fetch("/api/v1/suppliers"),
      fetch("/api/v1/branches"),
    ]);
    if (cRes.ok) setCategories((await cRes.json()).categories);
    if (uRes.ok) setUnits((await uRes.json()).units);
    if (sRes.ok) setSuppliers((await sRes.json()).suppliers);
    if (bRes.ok) {
      const b = (await bRes.json()).branch as BranchRow | null;
      setBranch(b);
      if (b) {
        setBranchName(b.name || "");
        setBranchPhone(b.phone || "");
        setBranchAddress(b.address || "");
      }
    }
  }, [canAccess]);

  useEffect(() => {
    load();
  }, [load]);

  if (!canAccess) {
    return (
      <div className="p-8 text-center text-sm text-rose-700 bg-rose-50 rounded-xl border border-rose-200">
        Halaman ini hanya dapat diakses oleh Admin Gudang atau Owner.
      </div>
    );
  }

  function flashSuccess(msg: string) {
    setError("");
    setSuccess(msg);
  }

  function openSimpleModal(type: "category" | "unit", editing: SimpleMasterRow | null = null) {
    setError("");
    setSimpleName(editing?.name || "");
    setSimpleModal({ type, editing });
  }

  async function handleSaveSimple(e: React.FormEvent) {
    e.preventDefault();
    if (!simpleModal) return;
    setError("");

    const base = simpleModal.type === "category" ? "/api/v1/categories" : "/api/v1/units";
    const label = simpleModal.type === "category" ? "Kategori" : "Satuan";
    const res = await fetch(simpleModal.editing ? `${base}/${simpleModal.editing.id}` : base, {
      method: simpleModal.editing ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: simpleName }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message || `Gagal menyimpan ${label.toLowerCase()}`);
      return;
    }
    setSimpleModal(null);
    setSimpleName("");
    flashSuccess(`${label} berhasil ${simpleModal.editing ? "diperbarui" : "ditambahkan"}.`);
    load();
  }

  async function toggleSimpleActive(type: "category" | "unit", row: SimpleMasterRow) {
    setError("");
    const base = type === "category" ? "/api/v1/categories" : "/api/v1/units";
    const res = await fetch(`${base}/${row.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: row.is_active !== 1 }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message || "Gagal mengubah status");
      return;
    }
    flashSuccess(`Status ${type === "category" ? "kategori" : "satuan"} diperbarui.`);
    load();
  }

  async function deleteSimple(type: "category" | "unit", row: SimpleMasterRow) {
    setError("");
    const label = type === "category" ? "kategori" : "satuan";
    if (!confirm(`Hapus ${label} "${row.name}"?`)) return;

    const base = type === "category" ? "/api/v1/categories" : "/api/v1/units";
    const res = await fetch(`${base}/${row.id}`, { method: "DELETE" });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message || `Gagal menghapus ${label}`);
      return;
    }
    flashSuccess(`${label === "kategori" ? "Kategori" : "Satuan"} "${row.name}" dihapus.`);
    load();
  }

  function openSupplierModal(editing: SupplierRow | null = null) {
    setError("");
    setSupName(editing?.name || "");
    setSupContact(editing?.contact_name || "");
    setSupPhone(editing?.phone || "");
    setSupEmail(editing?.email || "");
    setSupAddress(editing?.address || "");
    setSupplierModal({ editing });
  }

  async function handleSaveSupplier(e: React.FormEvent) {
    e.preventDefault();
    if (!supplierModal) return;
    setError("");

    const payload = {
      name: supName,
      contactName: supContact || null,
      phone: supPhone || null,
      email: supEmail || null,
      address: supAddress || null,
    };

    const url = supplierModal.editing
      ? `/api/v1/suppliers/${supplierModal.editing.id}`
      : "/api/v1/suppliers";
    const res = await fetch(url, {
      method: supplierModal.editing ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message || "Gagal menyimpan supplier");
      return;
    }
    setSupplierModal(null);
    flashSuccess(`Supplier berhasil ${supplierModal.editing ? "diperbarui" : "ditambahkan"}.`);
    load();
  }

  async function toggleSupplierActive(row: SupplierRow) {
    setError("");
    const res = await fetch(`/api/v1/suppliers/${row.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: row.is_active !== 1 }),
    });
    if (!res.ok) {
      setError("Gagal mengubah status supplier");
      return;
    }
    flashSuccess("Status supplier diperbarui.");
    load();
  }

  async function handleSaveBranch(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const res = await fetch("/api/v1/branches", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: branchName,
        phone: branchPhone || null,
        address: branchAddress || null,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message || "Gagal memperbarui data cabang");
      return;
    }
    flashSuccess("Informasi cabang / toko berhasil diperbarui.");
    load();
  }

  function renderSimpleTable(type: "category" | "unit", rows: SimpleMasterRow[]) {
    const label = type === "category" ? "Kategori" : "Satuan";
    return (
      <div className="space-y-4">
        <div className="flex justify-end">
          <button
            onClick={() => openSimpleModal(type)}
            className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="h-4 w-4" /> Tambah {label}
          </button>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 text-xs text-slate-600 uppercase">
              <tr>
                <th className="px-4 py-3">Nama {label}</th>
                <th className="px-4 py-3">Jumlah Produk</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-slate-500">
                    Belum ada data {label.toLowerCase()}.
                  </td>
                </tr>
              ) : (
                rows.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-3 font-semibold text-slate-900">{r.name}</td>
                    <td className="px-4 py-3 text-slate-600">{r.product_count} produk</td>
                    <td className="px-4 py-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                          r.is_active === 1
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-slate-200 text-slate-600"
                        }`}
                      >
                        {r.is_active === 1 ? "Aktif" : "Nonaktif"}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                      <button
                        onClick={() => openSimpleModal(type, r)}
                        className="px-2.5 py-1 rounded border border-slate-300 text-xs font-medium hover:bg-slate-100 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Pencil className="h-3 w-3" /> Edit
                      </button>
                      <button
                        onClick={() => toggleSimpleActive(type, r)}
                        className="px-2.5 py-1 rounded border border-slate-300 text-xs font-medium hover:bg-slate-100 cursor-pointer"
                      >
                        {r.is_active === 1 ? "Nonaktifkan" : "Aktifkan"}
                      </button>
                      <button
                        onClick={() => deleteSimple(type, r)}
                        disabled={r.product_count > 0}
                        title={r.product_count > 0 ? "Masih digunakan oleh produk" : `Hapus ${label.toLowerCase()}`}
                        className="px-2.5 py-1 rounded border border-rose-200 text-rose-700 text-xs font-medium hover:bg-rose-50 disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" /> Hapus
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Data Master</h1>
        <p className="text-sm text-slate-500">
          Kelola kategori produk, satuan, supplier, dan informasi toko / cabang.
        </p>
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

      <div className="flex flex-wrap gap-2 border-b border-slate-200">
        <button
          onClick={() => setTab("categories")}
          className={`px-4 py-2.5 text-sm font-semibold border-b-2 cursor-pointer inline-flex items-center gap-2 ${
            tab === "categories" ? "border-indigo-600 text-indigo-700" : "border-transparent text-slate-500"
          }`}
        >
          <Tag className="h-4 w-4" /> Kategori ({categories.length})
        </button>
        <button
          onClick={() => setTab("units")}
          className={`px-4 py-2.5 text-sm font-semibold border-b-2 cursor-pointer inline-flex items-center gap-2 ${
            tab === "units" ? "border-indigo-600 text-indigo-700" : "border-transparent text-slate-500"
          }`}
        >
          <Ruler className="h-4 w-4" /> Satuan ({units.length})
        </button>
        <button
          onClick={() => setTab("suppliers")}
          className={`px-4 py-2.5 text-sm font-semibold border-b-2 cursor-pointer inline-flex items-center gap-2 ${
            tab === "suppliers" ? "border-indigo-600 text-indigo-700" : "border-transparent text-slate-500"
          }`}
        >
          <Truck className="h-4 w-4" /> Supplier ({suppliers.length})
        </button>
        <button
          onClick={() => setTab("branch")}
          className={`px-4 py-2.5 text-sm font-semibold border-b-2 cursor-pointer inline-flex items-center gap-2 ${
            tab === "branch" ? "border-indigo-600 text-indigo-700" : "border-transparent text-slate-500"
          }`}
        >
          <Store className="h-4 w-4" /> Cabang / Toko
        </button>
      </div>

      {tab === "categories" && renderSimpleTable("category", categories)}
      {tab === "units" && renderSimpleTable("unit", units)}

      {tab === "suppliers" && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button
              onClick={() => openSupplierModal(null)}
              className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="h-4 w-4" /> Tambah Supplier
            </button>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto shadow-xs">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 text-xs text-slate-600 uppercase">
                <tr>
                  <th className="px-4 py-3">Nama Supplier</th>
                  <th className="px-4 py-3">Kontak</th>
                  <th className="px-4 py-3">Telepon / Email</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {suppliers.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                      Belum ada data supplier.
                    </td>
                  </tr>
                ) : (
                  suppliers.map((s) => (
                    <tr key={s.id}>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900">{s.name}</div>
                        {s.address && <div className="text-xs text-slate-500">{s.address}</div>}
                      </td>
                      <td className="px-4 py-3 text-slate-700">{s.contact_name || "-"}</td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        <div>{s.phone || "-"}</div>
                        <div>{s.email || ""}</div>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                            s.is_active === 1
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-slate-200 text-slate-600"
                          }`}
                        >
                          {s.is_active === 1 ? "Aktif" : "Nonaktif"}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                        <button
                          onClick={() => openSupplierModal(s)}
                          className="px-2.5 py-1 rounded border border-slate-300 text-xs font-medium hover:bg-slate-100 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Pencil className="h-3 w-3" /> Edit
                        </button>
                        <button
                          onClick={() => toggleSupplierActive(s)}
                          className="px-2.5 py-1 rounded border border-slate-300 text-xs font-medium hover:bg-slate-100 cursor-pointer"
                        >
                          {s.is_active === 1 ? "Nonaktifkan" : "Aktifkan"}
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === "branch" && branch && (
        <form
          onSubmit={handleSaveBranch}
          className="bg-white rounded-xl border border-slate-200 p-5 max-w-xl space-y-4 shadow-xs"
        >
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Kode Cabang</label>
            <input
              value={branch.code}
              disabled
              className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-sm font-mono text-slate-600"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Nama Toko / Cabang</label>
            <input
              value={branchName}
              onChange={(e) => setBranchName(e.target.value)}
              disabled={user.role !== "OWNER"}
              required
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm disabled:bg-slate-50"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Nomor Telepon</label>
            <input
              value={branchPhone}
              onChange={(e) => setBranchPhone(e.target.value)}
              disabled={user.role !== "OWNER"}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm disabled:bg-slate-50"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Alamat</label>
            <textarea
              value={branchAddress}
              onChange={(e) => setBranchAddress(e.target.value)}
              disabled={user.role !== "OWNER"}
              rows={3}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm disabled:bg-slate-50"
            />
          </div>
          {user.role === "OWNER" ? (
            <div className="flex justify-end">
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold cursor-pointer"
              >
                Simpan Perubahan
              </button>
            </div>
          ) : (
            <p className="text-xs text-slate-500">Hanya Owner yang dapat mengubah profil cabang.</p>
          )}
        </form>
      )}

      {simpleModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <form onSubmit={handleSaveSimple} className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4">
            <h2 className="font-bold text-slate-900">
              {simpleModal.editing ? "Edit" : "Tambah"}{" "}
              {simpleModal.type === "category" ? "Kategori" : "Satuan"}
            </h2>
            <input
              autoFocus
              placeholder={`Nama ${simpleModal.type === "category" ? "kategori" : "satuan"}`}
              value={simpleName}
              onChange={(e) => setSimpleName(e.target.value)}
              required
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSimpleModal(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-sm cursor-pointer"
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

      {supplierModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <form onSubmit={handleSaveSupplier} className="bg-white rounded-2xl max-w-md w-full p-5 space-y-3">
            <h2 className="font-bold text-slate-900">
              {supplierModal.editing ? "Edit Supplier" : "Tambah Supplier"}
            </h2>
            <input
              autoFocus
              placeholder="Nama Supplier *"
              value={supName}
              onChange={(e) => setSupName(e.target.value)}
              required
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
            />
            <input
              placeholder="Nama Kontak / Sales"
              value={supContact}
              onChange={(e) => setSupContact(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
            />
            <input
              placeholder="Nomor Telepon / WhatsApp"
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
            <textarea
              placeholder="Alamat"
              value={supAddress}
              onChange={(e) => setSupAddress(e.target.value)}
              rows={2}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSupplierModal(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-sm cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold cursor-pointer"
              >
                Simpan Supplier
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

export default function MasterPage() {
  return <AppShell>{({ user }) => <MasterContent user={user} />}</AppShell>;
}
