"use client";

import React, { useState } from "react";
import { Printer, X, CheckCircle2 } from "lucide-react";
import { formatDateTime, formatRupiah } from "@/lib/client";

export interface ReceiptTransaction {
  id: string;
  receipt_number: string;
  completed_at: string;
  cashier_name?: string;
  subtotal_amount: number;
  total_discount_amount: number;
  total_amount: number;
  print_count: number;
  is_offline_created?: number;
  items: Array<{
    id: string;
    product_name: string;
    qty: number;
    unit_price: number;
    discount_per_unit: number;
    final_unit_price: number;
    line_total: number;
  }>;
  payment?: {
    method: string;
    received_amount: number;
    change_amount: number;
    reference_number?: string | null;
  } | null;
  payment_method?: string;
  received_amount?: number;
  change_amount?: number;
  reference_number?: string | null;
}

export function ReceiptModal({
  transaction,
  onClose,
}: {
  transaction: ReceiptTransaction;
  onClose: () => void;
}) {
  const [printCount, setPrintCount] = useState(transaction.print_count || 0);
  const [printing, setPrinting] = useState(false);

  const method = transaction.payment?.method || transaction.payment_method || "CASH";
  const received = transaction.payment?.received_amount ?? transaction.received_amount ?? transaction.total_amount;
  const change = transaction.payment?.change_amount ?? transaction.change_amount ?? 0;
  const refNo = transaction.payment?.reference_number ?? transaction.reference_number;

  async function handlePrint() {
    setPrinting(true);
    try {
      if (!transaction.id.startsWith("offline_")) {
        const res = await fetch(`/api/v1/transactions/${transaction.id}`, { method: "POST" });
        if (res.ok) {
          const data = await res.json();
          setPrintCount(data.printCount);
        }
      }
      setTimeout(() => {
        window.print();
      }, 150);
    } finally {
      setPrinting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-xl max-w-md w-full overflow-hidden border border-slate-200">
        <div className="no-print px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-2 text-emerald-700 font-semibold text-sm">
            <CheckCircle2 className="h-4 w-4" />
            <span>Struk Transaksi</span>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-200 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 max-h-[70vh] overflow-y-auto flex justify-center bg-slate-100">
          <div
            id="thermal-receipt"
            className="w-[80mm] bg-white p-4 shadow-sm border border-slate-200 font-mono text-xs text-slate-900 space-y-2"
          >
            <div className="text-center border-b border-dashed border-slate-300 pb-2">
              <div className="font-bold text-sm tracking-wide">OKULISTORE</div>
              <div className="text-[10px] text-slate-600">Jl. Merdeka No. 88, Jakarta Pusat</div>
              {printCount > 1 && (
                <div className="mt-1 inline-block border border-slate-900 px-2 py-0.5 text-[10px] font-bold">
                  SALINAN (CETAK KE-{printCount})
                </div>
              )}
              {transaction.is_offline_created === 1 && (
                <div className="mt-1 text-[10px] font-bold">[TRANSAKSI OFFLINE]</div>
              )}
            </div>

            <div className="text-[11px] space-y-0.5 border-b border-dashed border-slate-300 pb-2">
              <div className="flex justify-between">
                <span>No:</span>
                <span className="font-semibold">{transaction.receipt_number}</span>
              </div>
              <div className="flex justify-between">
                <span>Waktu:</span>
                <span>{formatDateTime(transaction.completed_at)}</span>
              </div>
              <div className="flex justify-between">
                <span>Kasir:</span>
                <span>{transaction.cashier_name || "-"}</span>
              </div>
            </div>

            <div className="space-y-1.5 border-b border-dashed border-slate-300 pb-2">
              {transaction.items.map((item) => (
                <div key={item.id}>
                  <div className="font-semibold">{item.product_name}</div>
                  <div className="flex justify-between text-[11px]">
                    <span>
                      {item.qty} x{" "}
                      {item.discount_per_unit > 0 ? (
                        <>
                          <span className="line-through text-slate-400">
                            {formatRupiah(item.unit_price)}
                          </span>{" "}
                          <span className="font-semibold">
                            {formatRupiah(item.final_unit_price)}
                          </span>
                        </>
                      ) : (
                        formatRupiah(item.unit_price)
                      )}
                    </span>
                    <span>{formatRupiah(item.line_total)}</span>
                  </div>
                  {item.discount_per_unit > 0 && (
                    <div className="text-[10px] text-slate-600">
                      Diskon: -{formatRupiah(item.discount_per_unit)}/unit (Total -{formatRupiah(item.discount_per_unit * item.qty)})
                    </div>
                  )}
                </div>
              ))}
            </div>

            <div className="space-y-1 text-[11px] border-b border-dashed border-slate-300 pb-2">
              {transaction.total_discount_amount > 0 && (
                <div className="flex justify-between">
                  <span>Subtotal</span>
                  <span>{formatRupiah(transaction.subtotal_amount)}</span>
                </div>
              )}
              {transaction.total_discount_amount > 0 && (
                <div className="flex justify-between">
                  <span>Total Diskon</span>
                  <span>-{formatRupiah(transaction.total_discount_amount)}</span>
                </div>
              )}
              <div className="flex justify-between font-bold text-sm pt-1">
                <span>TOTAL</span>
                <span>{formatRupiah(transaction.total_amount)}</span>
              </div>
              <div className="flex justify-between">
                <span>Bayar ({method})</span>
                <span>{formatRupiah(received)}</span>
              </div>
              {method === "CASH" && (
                <div className="flex justify-between font-bold">
                  <span>Kembalian</span>
                  <span>{formatRupiah(change)}</span>
                </div>
              )}
              {refNo && (
                <div className="flex justify-between">
                  <span>Ref:</span>
                  <span>{refNo}</span>
                </div>
              )}
            </div>

            <div className="text-center text-[10px] text-slate-600 pt-1">
              Terima kasih telah berbelanja di OkuliStore!
            </div>
          </div>
        </div>

        <div className="no-print p-4 border-t border-slate-200 flex gap-2 justify-end bg-white">
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            Tutup
          </button>
          <button
            onClick={handlePrint}
            disabled={printing}
            className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 flex items-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <Printer className="h-4 w-4" />
            {printCount > 0 ? "Cetak Ulang (Salinan)" : "Cetak Struk"}
          </button>
        </div>
      </div>
    </div>
  );
}
