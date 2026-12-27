"use client";

import React, { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Printer, AlertCircle } from "lucide-react";
import { formatDateTime, formatRupiah } from "@/lib/client";

interface SharedPo {
  po_number: string;
  status: string;
  expected_delivery_date: string | null;
  total_amount: number;
  created_at: string;
  branch_name: string;
  branch_address: string | null;
  branch_phone: string | null;
  supplier_name: string;
  supplier_contact: string | null;
  supplier_phone: string | null;
  supplier_email: string | null;
  supplier_address: string | null;
  items: Array<{
    id: string;
    sku: string;
    product_name: string;
    unit_name: string;
    ordered_qty: number;
    unit_cost: number;
    line_total: number;
  }>;
}

export default function SharedPoPage() {
  const params = useParams<{ token: string }>();
  const [po, setPo] = useState<SharedPo | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(`/api/v1/po-share/${params.token}`)
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) {
          setError(data.message || "Dokumen tidak tersedia");
        } else {
          setPo(data.purchaseOrder);
        }
      })
      .catch(() => setError("Gagal memuat dokumen"))
      .finally(() => setLoading(false));
  }, [params.token]);

  if (loading) return <div className="p-12 text-center text-sm text-slate-500">Memuat dokumen PO...</div>;

  if (error || !po) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 p-4">
        <div className="bg-white rounded-2xl border border-rose-200 p-6 max-w-md text-center space-y-2 shadow-sm">
          <AlertCircle className="h-8 w-8 text-rose-600 mx-auto" />
          <h1 className="font-bold text-slate-900">Dokumen PO Tidak Tersedia</h1>
          <p className="text-sm text-slate-600">{error}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-100 py-8 px-4">
      <div className="max-w-3xl mx-auto space-y-4">
        <div className="no-print flex justify-end">
          <button
            onClick={() => window.print()}
            className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
          >
            <Printer className="h-4 w-4" /> Cetak / Simpan PDF
          </button>
        </div>

        <div id="po-printable" className="bg-white rounded-xl border border-slate-200 p-8 shadow-sm space-y-6">
          <div className="flex justify-between items-start border-b border-slate-200 pb-6">
            <div>
              <h1 className="text-2xl font-bold text-slate-900">PURCHASE ORDER</h1>
              <div className="text-sm font-mono font-bold text-indigo-700 mt-1">{po.po_number}</div>
              <div className="text-xs text-slate-500 mt-1">Tanggal: {formatDateTime(po.created_at)}</div>
              {po.expected_delivery_date && (
                <div className="text-xs text-slate-600">Target Kirim: {po.expected_delivery_date}</div>
              )}
            </div>
            <div className="text-right text-sm">
              <div className="font-bold text-slate-900">{po.branch_name}</div>
              <div className="text-xs text-slate-600">{po.branch_address}</div>
              <div className="text-xs text-slate-600">{po.branch_phone}</div>
            </div>
          </div>

          <div className="text-sm">
            <div className="text-xs font-bold text-slate-500 uppercase">Kepada Supplier:</div>
            <div className="font-bold text-slate-900 mt-1">{po.supplier_name}</div>
            <div className="text-xs text-slate-600">
              {po.supplier_contact} &middot; {po.supplier_phone} &middot; {po.supplier_email}
            </div>
            <div className="text-xs text-slate-500">{po.supplier_address}</div>
          </div>

          <table className="w-full text-sm text-left border border-slate-200">
            <thead className="bg-slate-50 text-xs uppercase text-slate-600">
              <tr>
                <th className="px-4 py-3 border-b">SKU</th>
                <th className="px-4 py-3 border-b">Produk</th>
                <th className="px-4 py-3 border-b text-right">Jumlah</th>
                <th className="px-4 py-3 border-b text-right">Harga Satuan</th>
                <th className="px-4 py-3 border-b text-right">Subtotal</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {po.items.map((it) => (
                <tr key={it.id}>
                  <td className="px-4 py-3 font-mono text-xs">{it.sku}</td>
                  <td className="px-4 py-3 font-medium">{it.product_name}</td>
                  <td className="px-4 py-3 text-right">
                    {it.ordered_qty} {it.unit_name}
                  </td>
                  <td className="px-4 py-3 text-right">{formatRupiah(it.unit_cost)}</td>
                  <td className="px-4 py-3 text-right font-semibold">{formatRupiah(it.line_total)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="bg-slate-50 font-bold">
                <td colSpan={4} className="px-4 py-3 text-right">
                  TOTAL PO
                </td>
                <td className="px-4 py-3 text-right text-indigo-700">{formatRupiah(po.total_amount)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </div>
  );
}
