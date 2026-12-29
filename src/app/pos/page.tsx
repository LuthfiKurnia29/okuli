"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Barcode,
  Search,
  Plus,
  Minus,
  Trash2,
  PauseCircle,
  PlayCircle,
  CreditCard,
  Banknote,
  QrCode,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  WifiOff,
  Clock,
} from "lucide-react";
import { AppShell, StockSSEPayload } from "@/components/AppShell";
import { ReceiptModal, ReceiptTransaction } from "@/components/ReceiptModal";
import { formatDateTime, formatRupiah, ProductDTO, SessionUser } from "@/lib/client";
import { calculateLineItem } from "@/lib/pricing";

interface CartItem {
  product: ProductDTO;
  qty: number;
}

interface HeldTrx {
  id: string;
  total_amount: number;
  created_at: string;
  items: Array<{
    product_id: string;
    product_name: string;
    qty: number;
  }>;
}

interface OfflineQueuedTrx {
  clientTransactionId: string;
  idempotencyKey: string;
  shiftId: string;
  receivedAmount: number;
  createdAt: string;
  items: Array<{ productId: string; qty: number }>;
  receiptSnapshot: ReceiptTransaction;
}

const OFFLINE_QUEUE_KEY = "okuli_offline_queue";
const OFFLINE_PRODUCTS_KEY = "okuli_cached_products";
const OFFLINE_SHIFT_KEY = "okuli_cached_shift";

function PosWorkspace({
  user,
  isOnline,
  registerStockHandler,
}: {
  user: SessionUser;
  isOnline: boolean;
  registerStockHandler: (fn: (evt: StockSSEPayload) => void) => void;
}) {
  const [products, setProducts] = useState<ProductDTO[]>([]);
  const [categories, setCategories] = useState<Array<{ id: string; name: string }>>([]);
  const [selectedCategory, setSelectedCategory] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [barcodeInput, setBarcodeInput] = useState("");

  const [openShift, setOpenShift] = useState<{ id: string; opening_cash: number; opened_at: string } | null>(null);
  const [shiftLoading, setShiftLoading] = useState(true);

  const [cart, setCart] = useState<CartItem[]>([]);
  const [holdTrxId, setHoldTrxId] = useState<string | null>(null);
  const [heldList, setHeldList] = useState<HeldTrx[]>([]);
  const [showHeldModal, setShowHeldModal] = useState(false);
  const [showConfirmModal, setShowConfirmModal] = useState(false);

  const [paymentMethod, setPaymentMethod] = useState<"CASH" | "QRIS" | "CARD">("CASH");
  const [receivedCash, setReceivedCash] = useState("");
  const [referenceNumber, setReferenceNumber] = useState("");
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());

  const [submitting, setSubmitting] = useState(false);
  const [bannerError, setBannerError] = useState("");
  const [bannerSuccess, setBannerSuccess] = useState("");
  const [receiptTrx, setReceiptTrx] = useState<ReceiptTransaction | null>(null);
  const [offlineQueue, setOfflineQueue] = useState<OfflineQueuedTrx[]>([]);
  const [syncingOffline, setSyncingOffline] = useState(false);

  const barcodeRef = useRef<HTMLInputElement>(null);
  const cashInputRef = useRef<HTMLInputElement>(null);

  // Realtime SSE handler
  useEffect(() => {
    registerStockHandler((evt) => {
      setProducts((prev) =>
        prev.map((p) => (p.id === evt.productId ? { ...p, qty_on_hand: evt.qtyOnHand } : p))
      );
    });
  }, [registerStockHandler]);

  const loadInitial = useCallback(async () => {
    try {
      const [prodRes, metaRes, shiftRes, heldRes] = await Promise.all([
        fetch("/api/v1/products?activeOnly=true&limit=500"),
        fetch("/api/v1/meta"),
        fetch("/api/v1/shifts"),
        fetch("/api/v1/transactions?status=HOLD"),
      ]);
      if (prodRes.ok) {
        const d = await prodRes.json();
        setProducts(d.products);
        localStorage.setItem(OFFLINE_PRODUCTS_KEY, JSON.stringify(d.products));
      }
      if (metaRes.ok) {
        const m = await metaRes.json();
        setCategories(m.categories);
      }
      if (shiftRes.ok) {
        const s = await shiftRes.json();
        setOpenShift(s.openShift);
        if (s.openShift) localStorage.setItem(OFFLINE_SHIFT_KEY, JSON.stringify(s.openShift));
      }
      if (heldRes.ok) {
        const h = await heldRes.json();
        setHeldList(h.transactions);
      }
    } catch {
      // Load from offline cache
      const cachedProds = localStorage.getItem(OFFLINE_PRODUCTS_KEY);
      if (cachedProds) setProducts(JSON.parse(cachedProds));
      const cachedShift = localStorage.getItem(OFFLINE_SHIFT_KEY);
      if (cachedShift) setOpenShift(JSON.parse(cachedShift));
    } finally {
      setShiftLoading(false);
    }
  }, []);

  useEffect(() => {
    loadInitial();
    const rawQueue = localStorage.getItem(OFFLINE_QUEUE_KEY);
    if (rawQueue) {
      try {
        setOfflineQueue(JSON.parse(rawQueue));
      } catch {
        // ignore
      }
    }
  }, [loadInitial]);

  // Auto-sync offline queue when coming back online
  const syncOfflineTransactions = useCallback(async () => {
    const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
    if (!raw) return;
    const queue = JSON.parse(raw) as OfflineQueuedTrx[];
    if (queue.length === 0) return;

    setSyncingOffline(true);
    try {
      const res = await fetch("/api/v1/transactions/offline-sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transactions: queue.map((q) => ({
            clientTransactionId: q.clientTransactionId,
            idempotencyKey: q.idempotencyKey,
            shiftId: q.shiftId,
            receivedAmount: q.receivedAmount,
            createdAt: q.createdAt,
            items: q.items,
          })),
        }),
      });
      if (res.ok) {
        const result = await res.json();
        localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify([]));
        setOfflineQueue([]);
        if (result.conflictIds?.length > 0) {
          setBannerError(
            `${result.syncedIds.length} transaksi tersinkron, ${result.conflictIds.length} transaksi memiliki konflik stok dan ditahan untuk tinjauan Owner.`
          );
        } else {
          setBannerSuccess(`${result.syncedIds.length} transaksi offline berhasil disinkronkan.`);
        }
        loadInitial();
      }
    } finally {
      setSyncingOffline(false);
    }
  }, [loadInitial]);

  useEffect(() => {
    if (isOnline && offlineQueue.length > 0) {
      syncOfflineTransactions();
    }
  }, [isOnline, offlineQueue.length, syncOfflineTransactions]);

  // Keyboard shortcuts (F2 scan, F8 hold, F9 bayar)
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "F2") {
        e.preventDefault();
        barcodeRef.current?.focus();
      } else if (e.key === "F9") {
        e.preventDefault();
        cashInputRef.current?.focus();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products.filter((p) => {
      if (selectedCategory && p.category_id !== selectedCategory) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode && p.barcode.includes(q))
      );
    });
  }, [products, selectedCategory, searchQuery]);

  const addProductToCart = useCallback((prod: ProductDTO) => {
    setBannerError("");
    setCart((prev) => {
      const existing = prev.find((c) => c.product.id === prod.id);
      const nextQty = existing ? existing.qty + 1 : 1;
      if (nextQty > prod.qty_on_hand) {
        setBannerError(`Stok ${prod.name} tidak mencukupi (tersedia ${prod.qty_on_hand}).`);
        return prev;
      }
      if (existing) {
        return prev.map((c) => (c.product.id === prod.id ? { ...c, qty: nextQty } : c));
      }
      return [...prev, { product: prod, qty: 1 }];
    });
  }, []);

  function updateQty(productId: string, delta: number) {
    setBannerError("");
    setCart((prev) => {
      const target = prev.find((c) => c.product.id === productId);
      if (!target) return prev;
      const nextQty = target.qty + delta;
      if (nextQty <= 0) {
        return prev.filter((c) => c.product.id !== productId);
      }
      if (nextQty > target.product.qty_on_hand) {
        setBannerError(`Stok ${target.product.name} hanya tersisa ${target.product.qty_on_hand}.`);
        return prev;
      }
      return prev.map((c) => (c.product.id === productId ? { ...c, qty: nextQty } : c));
    });
  }

  function handleBarcodeSubmit(e: React.FormEvent) {
    e.preventDefault();
    const code = barcodeInput.trim();
    if (!code) return;
    const found = products.find(
      (p) => p.barcode === code || p.sku.toLowerCase() === code.toLowerCase()
    );
    if (!found) {
      setBannerError(`Barcode / SKU "${code}" tidak dikenal. Keranjang tetap aman.`);
      setBarcodeInput("");
      barcodeRef.current?.focus();
      return;
    }
    addProductToCart(found);
    setBarcodeInput("");
    barcodeRef.current?.focus();
  }

  // Exact PRD US-04 calculation preview
  const cartSummary = useMemo(() => {
    let subtotal = 0;
    let totalDiscount = 0;
    let totalAmount = 0;
    const lines = cart.map((item) => {
      const calc = calculateLineItem(
        item.product.selling_price,
        item.qty,
        item.product.discount_type,
        item.product.discount_value,
        item.product.discount_is_active
      );
      subtotal += calc.lineSubtotal;
      totalDiscount += calc.lineDiscount;
      totalAmount += calc.lineTotal;
      return { ...item, calc };
    });
    return { lines, subtotal, totalDiscount, totalAmount };
  }, [cart]);

  const receivedNum = Number(receivedCash || 0);
  const changeAmount = paymentMethod === "CASH" ? receivedNum - cartSummary.totalAmount : 0;
  const canCheckout =
    cart.length > 0 &&
    !submitting &&
    (paymentMethod === "CASH"
      ? receivedNum >= cartSummary.totalAmount
      : referenceNumber.trim().length > 0 && isOnline);

  async function handleHoldTransaction() {
    if (cart.length === 0 || !isOnline) return;
    setSubmitting(true);
    setBannerError("");
    try {
      const res = await fetch("/api/v1/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "HOLD",
          idempotencyKey,
          holdTransactionId: holdTrxId,
          items: cart.map((c) => ({ productId: c.product.id, qty: c.qty })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBannerError(data.message || "Gagal menahan transaksi");
        return;
      }
      setCart([]);
      setHoldTrxId(null);
      setIdempotencyKey(crypto.randomUUID());
      setBannerSuccess("Transaksi berhasil ditahan (stok tidak berkurang).");
      const heldRes = await fetch("/api/v1/transactions?status=HOLD");
      if (heldRes.ok) setHeldList((await heldRes.json()).transactions);
    } finally {
      setSubmitting(false);
    }
  }

  function handleResumeHeld(held: HeldTrx) {
    const resumed: CartItem[] = [];
    for (const hi of held.items) {
      const prod = products.find((p) => p.id === hi.product_id);
      if (prod) {
        resumed.push({ product: prod, qty: Math.min(hi.qty, prod.qty_on_hand || hi.qty) });
      }
    }
    setCart(resumed);
    setHoldTrxId(held.id);
    setShowHeldModal(false);
    setBannerSuccess("Transaksi yang ditahan dilanjutkan.");
  }

  async function handleCheckout() {
    if (!canCheckout) return;
    setSubmitting(true);
    setBannerError("");
    setBannerSuccess("");

    // Offline Cash Mode (US-16)
    if (!isOnline) {
      if (paymentMethod !== "CASH") {
        setBannerError("Saat offline, hanya pembayaran tunai yang diizinkan.");
        setSubmitting(false);
        return;
      }
      if (!openShift) {
        setBannerError("Sesi kasir offline belum tersedia. Hubungkan internet sekali untuk memuat sesi hari ini.");
        setSubmitting(false);
        return;
      }
      const clientTrxId = `offline_${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      const receiptSnapshot: ReceiptTransaction = {
        id: clientTrxId,
        receipt_number: `OFF-${Date.now().toString().slice(-6)}`,
        completed_at: now,
        cashier_name: user.fullName,
        subtotal_amount: cartSummary.subtotal,
        total_discount_amount: cartSummary.totalDiscount,
        total_amount: cartSummary.totalAmount,
        print_count: 0,
        is_offline_created: 1,
        items: cartSummary.lines.map((l) => ({
          id: l.product.id,
          product_name: l.product.name,
          qty: l.qty,
          unit_price: l.calc.unitPrice,
          discount_per_unit: l.calc.discountPerUnit,
          final_unit_price: l.calc.finalUnitPrice,
          line_total: l.calc.lineTotal,
        })),
        payment: {
          method: "CASH",
          received_amount: receivedNum,
          change_amount: changeAmount,
        },
      };

      const queued: OfflineQueuedTrx = {
        clientTransactionId: clientTrxId,
        idempotencyKey,
        shiftId: openShift.id,
        receivedAmount: receivedNum,
        createdAt: now,
        items: cart.map((c) => ({ productId: c.product.id, qty: c.qty })),
        receiptSnapshot,
      };

      const nextQueue = [...offlineQueue, queued];
      localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(nextQueue));
      setOfflineQueue(nextQueue);

      // Update local stock cache optimistically
      setProducts((prev) => {
        const updated = prev.map((p) => {
          const sold = cart.find((c) => c.product.id === p.id);
          return sold ? { ...p, qty_on_hand: Math.max(0, p.qty_on_hand - sold.qty) } : p;
        });
        localStorage.setItem(OFFLINE_PRODUCTS_KEY, JSON.stringify(updated));
        return updated;
      });

      setReceiptTrx(receiptSnapshot);
      setShowConfirmModal(false);
      setCart([]);
      setReceivedCash("");
      setIdempotencyKey(crypto.randomUUID());
      setSubmitting(false);
      return;
    }

    try {
      const res = await fetch("/api/v1/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "COMPLETE",
          idempotencyKey,
          holdTransactionId: holdTrxId,
          items: cart.map((c) => ({ productId: c.product.id, qty: c.qty })),
          payment: {
            method: paymentMethod,
            receivedAmount: paymentMethod === "CASH" ? receivedNum : cartSummary.totalAmount,
            referenceNumber: paymentMethod === "CASH" ? null : referenceNumber.trim(),
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBannerError(data.message || "Gagal menyimpan transaksi");
        return;
      }

      setReceiptTrx(data.transaction);
      setShowConfirmModal(false);
      setCart([]);
      setHoldTrxId(null);
      setReceivedCash("");
      setReferenceNumber("");
      setIdempotencyKey(crypto.randomUUID());
      loadInitial();
      barcodeRef.current?.focus();
    } catch {
      setShowConfirmModal(false);
      setBannerError("Koneksi terputus saat mengirim transaksi. Periksa status jaringan atau coba lagi.");
    } finally {
      setSubmitting(false);
    }
  }

  if (shiftLoading) {
    return <div className="py-12 text-center text-sm text-slate-500">Memuat layar kasir...</div>;
  }

  return (
    <div className="space-y-4">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Layar Kasir (POS)</h1>
          <p className="text-xs text-slate-500">
            Shortcut: <kbd className="px-1.5 py-0.5 bg-slate-200 rounded">F2</kbd> Scan/Cari &middot;{" "}
            <kbd className="px-1.5 py-0.5 bg-slate-200 rounded">F9</kbd> Input Bayar
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {offlineQueue.length > 0 && (
            <button
              onClick={syncOfflineTransactions}
              disabled={!isOnline || syncingOffline}
              className="px-3 py-1.5 rounded-lg bg-amber-100 border border-amber-300 text-amber-900 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncingOffline ? "animate-spin" : ""}`} />
              {offlineQueue.length} Antrean Offline
            </button>
          )}
          <button
            onClick={() => setShowHeldModal(true)}
            className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 text-xs font-semibold hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <PlayCircle className="h-4 w-4 text-indigo-600" />
            Ditahan ({heldList.length})
          </button>
          <Link
            href="/shifts"
            className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 inline-flex items-center gap-1.5"
          >
            <Clock className="h-3.5 w-3.5" />
            Kas &amp; Rekap
          </Link>
        </div>
      </div>

      {bannerError && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-sm flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{bannerError}</span>
        </div>
      )}
      {bannerSuccess && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{bannerSuccess}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Scanner + Search + Product Grid */}
        <div className="lg:col-span-7 space-y-4">
          <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3 shadow-xs">
            <form onSubmit={handleBarcodeSubmit} className="flex gap-2">
              <div className="relative flex-1">
                <Barcode className="h-4 w-4 text-indigo-600 absolute left-3 top-3" />
                <input
                  ref={barcodeRef}
                  type="text"
                  value={barcodeInput}
                  onChange={(e) => setBarcodeInput(e.target.value)}
                  placeholder="Scan barcode atau ketik SKU lalu tekan Enter..."
                  autoFocus
                  className="w-full pl-9 pr-3 py-2 rounded-lg border border-indigo-300 bg-indigo-50/30 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 cursor-pointer"
              >
                Tambah
              </button>
            </form>

            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <Search className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Cari nama produk atau SKU..."
                  className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <select
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value)}
                className="px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
              >
                <option value="">Semua Kategori</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {filteredProducts.map((p) => {
              const outOfStock = p.qty_on_hand <= 0;
              const lowStock = p.qty_on_hand > 0 && p.qty_on_hand <= p.min_stock;
              return (
                <button
                  key={p.id}
                  type="button"
                  disabled={outOfStock}
                  onClick={() => addProductToCart(p)}
                  className={`text-left p-3.5 rounded-xl border transition-all flex flex-col justify-between min-h-[120px] ${
                    outOfStock
                      ? "bg-slate-100 border-slate-200 opacity-60 cursor-not-allowed"
                      : "bg-white border-slate-200 hover:border-indigo-400 hover:shadow-sm cursor-pointer active:scale-[0.99]"
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-1">
                      <span className="text-[11px] font-mono text-slate-500">{p.sku}</span>
                      {p.discount_per_unit > 0 && (
                        <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 text-[10px] font-bold">
                          {p.discount_type === "PERCENT"
                            ? `-${p.discount_value}%`
                            : `-${formatRupiah(p.discount_value)}`}
                        </span>
                      )}
                    </div>
                    <div className="font-semibold text-sm text-slate-900 mt-1 line-clamp-2">{p.name}</div>
                  </div>

                  <div className="mt-3 pt-2 border-t border-slate-100 flex items-end justify-between">
                    <div>
                      {p.discount_per_unit > 0 && (
                        <div className="text-[11px] line-through text-slate-400">
                          {formatRupiah(p.selling_price)}
                        </div>
                      )}
                      <div className="font-bold text-sm text-indigo-700">{formatRupiah(p.final_price)}</div>
                    </div>
                    <span
                      className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                        outOfStock
                          ? "bg-rose-100 text-rose-700"
                          : lowStock
                          ? "bg-amber-100 text-amber-800"
                          : "bg-emerald-50 text-emerald-700"
                      }`}
                    >
                      Stok: {p.qty_on_hand}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right: Cart & Payment */}
        <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden sticky top-4">
          <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between">
            <span className="font-bold text-sm">Keranjang Belanja ({cart.length} item)</span>
            {cart.length > 0 && isOnline && (
              <button
                onClick={handleHoldTransaction}
                disabled={submitting}
                className="text-xs text-amber-300 hover:text-amber-200 font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <PauseCircle className="h-3.5 w-3.5" /> Tahan
              </button>
            )}
          </div>

          {/* Cart Items */}
          <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
            {cartSummary.lines.length === 0 ? (
              <div className="py-10 text-center text-sm text-slate-400">
                Scan barcode atau klik produk untuk menambahkan ke keranjang.
              </div>
            ) : (
              cartSummary.lines.map(({ product, qty, calc }) => (
                <div key={product.id} className="px-4 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-sm text-slate-900 truncate">{product.name}</div>
                    <div className="text-xs text-slate-500 flex flex-wrap items-center gap-x-1.5">
                      {calc.discountPerUnit > 0 && (
                        <span className="line-through text-slate-400">
                          {formatRupiah(calc.unitPrice)}
                        </span>
                      )}
                      <span className={calc.discountPerUnit > 0 ? "text-indigo-700 font-semibold" : ""}>
                        {formatRupiah(calc.finalUnitPrice)} / {product.unit_name}
                      </span>
                      {calc.discountPerUnit > 0 && (
                        <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 text-[10px] font-bold">
                          -{product.discount_type === "PERCENT"
                            ? `${product.discount_value}%`
                            : formatRupiah(calc.discountPerUnit)}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => updateQty(product.id, -1)}
                      className="h-7 w-7 rounded-md border border-slate-300 flex items-center justify-center hover:bg-slate-100 cursor-pointer"
                    >
                      <Minus className="h-3.5 w-3.5" />
                    </button>
                    <span className="w-7 text-center text-sm font-bold">{qty}</span>
                    <button
                      onClick={() => updateQty(product.id, 1)}
                      className="h-7 w-7 rounded-md border border-slate-300 flex items-center justify-center hover:bg-slate-100 cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                    <button
                      onClick={() => updateQty(product.id, -qty)}
                      className="h-7 w-7 rounded-md text-rose-500 hover:bg-rose-50 flex items-center justify-center cursor-pointer ml-1"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="w-24 text-right">
                    {calc.lineDiscount > 0 && (
                      <div className="text-[11px] line-through text-slate-400">
                        {formatRupiah(calc.lineSubtotal)}
                      </div>
                    )}
                    <div className="font-bold text-sm text-slate-900">
                      {formatRupiah(calc.lineTotal)}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Totals & Payment */}
          <div className="p-5 bg-slate-50 border-t border-slate-200 space-y-4">
            <div className="space-y-1 text-sm">
              {cartSummary.totalDiscount > 0 && (
                <>
                  <div className="flex justify-between text-slate-600">
                    <span>Subtotal</span>
                    <span>{formatRupiah(cartSummary.subtotal)}</span>
                  </div>
                  <div className="flex justify-between text-rose-600 font-medium">
                    <span>Total Diskon Item</span>
                    <span>-{formatRupiah(cartSummary.totalDiscount)}</span>
                  </div>
                </>
              )}
              <div className="flex justify-between items-baseline pt-1">
                <span className="font-bold text-slate-700 text-base">TOTAL BAYAR</span>
                <span className="font-extrabold text-3xl text-indigo-700 tracking-tight">
                  {formatRupiah(cartSummary.totalAmount)}
                </span>
              </div>
            </div>

            {/* Payment Method */}
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setPaymentMethod("CASH")}
                className={`py-2 px-2 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                  paymentMethod === "CASH"
                    ? "bg-indigo-600 text-white border-indigo-600"
                    : "bg-white text-slate-700 border-slate-300"
                }`}
              >
                <Banknote className="h-4 w-4" /> Tunai
              </button>
              <button
                type="button"
                disabled={!isOnline}
                onClick={() => setPaymentMethod("QRIS")}
                className={`py-2 px-2 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40 ${
                  paymentMethod === "QRIS"
                    ? "bg-indigo-600 text-white border-indigo-600"
                    : "bg-white text-slate-700 border-slate-300"
                }`}
              >
                <QrCode className="h-4 w-4" /> QRIS
              </button>
              <button
                type="button"
                disabled={!isOnline}
                onClick={() => setPaymentMethod("CARD")}
                className={`py-2 px-2 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40 ${
                  paymentMethod === "CARD"
                    ? "bg-indigo-600 text-white border-indigo-600"
                    : "bg-white text-slate-700 border-slate-300"
                }`}
              >
                <CreditCard className="h-4 w-4" /> Kartu
              </button>
            </div>

            {paymentMethod === "CASH" ? (
              <div className="space-y-2.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Uang Diterima (Rp)
                  </label>
                  <input
                    ref={cashInputRef}
                    type="number"
                    min={0}
                    value={receivedCash}
                    onChange={(e) => setReceivedCash(e.target.value)}
                    placeholder="Masukkan nominal tunai..."
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-lg font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {[cartSummary.totalAmount, 20000, 50000, 100000]
                    .filter((v, idx, arr) => v > 0 && arr.indexOf(v) === idx)
                    .map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => setReceivedCash(String(amt))}
                        className="px-2.5 py-1 rounded-md bg-white border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                      >
                        {amt === cartSummary.totalAmount ? "Uang Pas" : formatRupiah(amt)}
                      </button>
                    ))}
                </div>
                <div className="flex justify-between items-center p-3 rounded-xl bg-white border border-slate-200">
                  <span className="text-xs font-bold text-slate-600 uppercase">Kembalian</span>
                  <span
                    className={`text-2xl font-extrabold ${
                      changeAmount >= 0 ? "text-emerald-700" : "text-rose-600"
                    }`}
                  >
                    {formatRupiah(changeAmount)}
                  </span>
                </div>
              </div>
            ) : (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nomor Referensi {paymentMethod} (Wajib)
                </label>
                <input
                  type="text"
                  value={referenceNumber}
                  onChange={(e) => setReferenceNumber(e.target.value)}
                  placeholder="Contoh: REF-882910 / No. Approval EDC"
                  className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
            )}

            <button
              type="button"
              disabled={!canCheckout}
              onClick={() => setShowConfirmModal(true)}
              className="w-full py-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-base shadow-sm transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2"
            >
              {!isOnline && <WifiOff className="h-4 w-4" />}
              {submitting
                ? "Menyimpan Transaksi..."
                : isOnline
                ? "Bayar & Cetak Struk"
                : "Simpan Tunai (Mode Offline)"}
            </button>
          </div>
        </div>
      </div>

      {/* Payment Confirmation Modal */}
      {showConfirmModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-xl border border-slate-200">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h2 className="font-bold text-base text-slate-900">Konfirmasi Pembayaran</h2>
                <p className="text-xs text-slate-500">
                  Pastikan item, diskon, dan nominal pembayaran sudah sesuai
                </p>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setShowConfirmModal(false)}
                className="text-xs font-semibold text-slate-500 hover:text-slate-800 cursor-pointer disabled:opacity-40"
              >
                Tutup
              </button>
            </div>

            {!isOnline && (
              <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center gap-2">
                <WifiOff className="h-4 w-4 shrink-0" />
                <span>Transaksi akan disimpan sebagai pembayaran tunai offline.</span>
              </div>
            )}

            {/* Item Summary with Per-Item Discount */}
            <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl px-3">
              {cartSummary.lines.map(({ product, qty, calc }) => (
                <div key={product.id} className="py-2.5 flex items-start justify-between gap-3 text-xs">
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-slate-900 truncate">{product.name}</div>
                    <div className="text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-1.5">
                      <span>{qty} x</span>
                      {calc.discountPerUnit > 0 && (
                        <span className="line-through text-slate-400">
                          {formatRupiah(calc.unitPrice)}
                        </span>
                      )}
                      <span className={calc.discountPerUnit > 0 ? "text-indigo-700 font-semibold" : ""}>
                        {formatRupiah(calc.finalUnitPrice)}
                      </span>
                      {calc.discountPerUnit > 0 && (
                        <span className="text-rose-600 font-semibold">
                          (Diskon -{formatRupiah(calc.discountPerUnit)}/item)
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    {calc.lineDiscount > 0 && (
                      <div className="text-[10px] line-through text-slate-400">
                        {formatRupiah(calc.lineSubtotal)}
                      </div>
                    )}
                    <div className="font-bold text-slate-900">{formatRupiah(calc.lineTotal)}</div>
                  </div>
                </div>
              ))}
            </div>

            {/* Totals & Payment Details */}
            <div className="bg-slate-50 rounded-xl p-3.5 border border-slate-200 space-y-1.5 text-sm">
              {cartSummary.totalDiscount > 0 && (
                <>
                  <div className="flex justify-between text-slate-600 text-xs">
                    <span>Subtotal</span>
                    <span>{formatRupiah(cartSummary.subtotal)}</span>
                  </div>
                  <div className="flex justify-between text-rose-600 font-semibold text-xs">
                    <span>Total Diskon Item</span>
                    <span>-{formatRupiah(cartSummary.totalDiscount)}</span>
                  </div>
                </>
              )}
              <div className="flex justify-between items-baseline pt-1 border-t border-slate-200">
                <span className="font-bold text-slate-800">Total Bayar</span>
                <span className="font-extrabold text-xl text-indigo-700">
                  {formatRupiah(cartSummary.totalAmount)}
                </span>
              </div>
              <div className="flex justify-between text-xs text-slate-600 pt-1">
                <span>Metode Pembayaran</span>
                <span className="font-bold text-slate-900">
                  {paymentMethod === "CASH" ? "Tunai" : paymentMethod === "QRIS" ? "QRIS" : "Kartu"}
                  {paymentMethod !== "CASH" && referenceNumber.trim()
                    ? ` (Ref: ${referenceNumber.trim()})`
                    : ""}
                </span>
              </div>
              {paymentMethod === "CASH" && (
                <>
                  <div className="flex justify-between text-xs text-slate-600">
                    <span>Uang Diterima</span>
                    <span className="font-semibold text-slate-900">{formatRupiah(receivedNum)}</span>
                  </div>
                  <div className="flex justify-between text-xs">
                    <span className="font-semibold text-slate-700">Kembalian</span>
                    <span className="font-bold text-emerald-700">{formatRupiah(changeAmount)}</span>
                  </div>
                </>
              )}
            </div>

            <div className="flex gap-2 justify-end pt-1">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setShowConfirmModal(false)}
                className="px-4 py-2.5 rounded-xl border border-slate-300 text-sm font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-40"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={handleCheckout}
                className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold shadow-sm cursor-pointer disabled:opacity-50 inline-flex items-center gap-2"
              >
                <CheckCircle2 className="h-4 w-4" />
                {submitting ? "Memproses..." : "Konfirmasi & Bayar"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Held Transactions Modal */}
      {showHeldModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h2 className="font-bold text-slate-900">Transaksi Ditahan (Hold)</h2>
              <button onClick={() => setShowHeldModal(false)} className="text-sm text-slate-500 cursor-pointer">
                Tutup
              </button>
            </div>
            {heldList.length === 0 ? (
              <p className="text-sm text-slate-500 py-6 text-center">Tidak ada transaksi ditahan.</p>
            ) : (
              <div className="space-y-2 max-h-80 overflow-y-auto">
                {heldList.map((h) => (
                  <div
                    key={h.id}
                    className="p-3 rounded-xl border border-slate-200 flex items-center justify-between gap-3"
                  >
                    <div>
                      <div className="font-bold text-sm text-slate-900">{formatRupiah(h.total_amount)}</div>
                      <div className="text-xs text-slate-500">
                        {h.items.length} item &middot; {formatDateTime(h.created_at)}
                      </div>
                    </div>
                    <button
                      onClick={() => handleResumeHeld(h)}
                      className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 cursor-pointer"
                    >
                      Lanjutkan
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {receiptTrx && <ReceiptModal transaction={receiptTrx} onClose={() => setReceiptTrx(null)} />}
    </div>
  );
}

export default function PosPage() {
  const handlerRef = useRef<(evt: StockSSEPayload) => void>(() => {});
  return (
    <AppShell onStockEvent={(evt) => handlerRef.current(evt)}>
      {({ user, isOnline }) => (
        <PosWorkspace
          user={user}
          isOnline={isOnline}
          registerStockHandler={(fn) => {
            handlerRef.current = fn;
          }}
        />
      )}
    </AppShell>
  );
}
