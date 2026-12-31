"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard,
  ShoppingCart,
  Clock,
  Package,
  Boxes,
  Truck,
  BarChart3,
  Database,
  Settings,
  LogOut,
  Wifi,
  WifiOff,
  Store,
  Menu,
  X,
} from "lucide-react";
import { ROLE_LABEL, SessionUser, UserRole } from "@/lib/client";

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  roles: UserRole[];
}

const NAV_ITEMS: NavItem[] = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard, roles: ["OWNER", "ADMIN_GUDANG", "KASIR"] },
  { href: "/pos", label: "Kasir (POS)", icon: ShoppingCart, roles: ["OWNER", "KASIR"] },
  { href: "/shifts", label: "Kas & Rekap", icon: Clock, roles: ["OWNER", "KASIR"] },
  { href: "/products", label: "Produk & Diskon", icon: Package, roles: ["OWNER", "ADMIN_GUDANG", "KASIR"] },
  { href: "/inventory", label: "Stok & Opname", icon: Boxes, roles: ["OWNER", "ADMIN_GUDANG", "KASIR"] },
  { href: "/purchasing", label: "Supplier & PO", icon: Truck, roles: ["OWNER", "ADMIN_GUDANG"] },
  { href: "/reports", label: "Laporan", icon: BarChart3, roles: ["OWNER", "ADMIN_GUDANG", "KASIR"] },
  { href: "/master", label: "Data Master", icon: Database, roles: ["OWNER", "ADMIN_GUDANG"] },
  { href: "/settings", label: "Pengaturan", icon: Settings, roles: ["OWNER"] },
];

export interface StockSSEPayload {
  type: "STOCK_UPDATED" | "LOW_STOCK_ALERT";
  productId: string;
  qtyOnHand: number;
  movementType: string;
  timestamp: string;
}

export function AppShell({
  children,
  onStockEvent,
}: {
  children: (ctx: { user: SessionUser; isOnline: boolean; sseConnected: boolean; branchName: string }) => React.ReactNode;
  onStockEvent?: (evt: StockSSEPayload) => void;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [branchName, setBranchName] = useState("OkuliStore");
  const [loading, setLoading] = useState(true);
  const [isOnline, setIsOnline] = useState(true);
  const [sseConnected, setSseConnected] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    setIsOnline(typeof navigator !== "undefined" ? navigator.onLine : true);
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/v1/auth/me")
      .then(async (res) => {
        if (!res.ok) {
          router.replace("/login");
          return;
        }
        const data = await res.json();
        if (!cancelled) {
          setUser(data.user);
          if (data.branch?.name) setBranchName(data.branch.name);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          // Allow offline POS if user was cached locally
          const cached = localStorage.getItem("okuli_user");
          if (cached && pathname === "/pos") {
            setUser(JSON.parse(cached));
            setLoading(false);
          } else {
            router.replace("/login");
          }
        }
      });
    return () => {
      cancelled = true;
    };
  }, [router, pathname]);

  useEffect(() => {
    if (!user) return;
    localStorage.setItem("okuli_user", JSON.stringify(user));

    const es = new EventSource("/api/v1/events/stock");
    es.addEventListener("connected", () => setSseConnected(true));
    es.addEventListener("stock", (e) => {
      try {
        const payload = JSON.parse((e as MessageEvent).data) as StockSSEPayload;
        onStockEvent?.(payload);
      } catch {
        // ignore parse errors
      }
    });
    es.onerror = () => {
      setSseConnected(false);
    };
    return () => {
      es.close();
      setSseConnected(false);
    };
  }, [user, onStockEvent]);

  async function handleLogout() {
    await fetch("/api/v1/auth/logout", { method: "POST" }).catch(() => {});
    localStorage.removeItem("okuli_user");
    router.replace("/login");
  }

  if (loading || !user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="flex flex-col items-center gap-3">
          <div className="h-9 w-9 rounded-full border-4 border-indigo-600 border-t-transparent animate-spin" />
          <p className="text-sm font-medium text-slate-600">Memuat OkuliStore...</p>
        </div>
      </div>
    );
  }

  const visibleNav = NAV_ITEMS.filter((item) => item.roles.includes(user.role));

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-slate-50">
      {/* Sidebar Desktop */}
      <aside className="no-print hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-slate-950 text-slate-100 border-r border-slate-800">
        <div className="flex items-center gap-3 px-5 h-16 border-b border-slate-800">
          <div className="h-9 w-9 rounded-lg bg-indigo-600 flex items-center justify-center text-white">
            <Store className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="font-bold text-base tracking-tight text-white truncate">OkuliStore</div>
            <div className="text-xs text-slate-400 truncate">{branchName}</div>
          </div>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {visibleNav.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                  active
                    ? "bg-indigo-600 text-white shadow-sm"
                    : "text-slate-300 hover:bg-slate-800/80 hover:text-white"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-800 space-y-3">
          <div className="flex items-center gap-2 text-xs px-2.5 py-1.5 rounded-md bg-slate-900 border border-slate-800">
            {isOnline ? (
              <>
                <Wifi className={`h-3.5 w-3.5 ${sseConnected ? "text-emerald-400" : "text-amber-400"}`} />
                <span className={sseConnected ? "text-emerald-300" : "text-amber-300"}>
                  {sseConnected ? "Stok Realtime Aktif" : "Menghubungkan SSE..."}
                </span>
              </>
            ) : (
              <>
                <WifiOff className="h-3.5 w-3.5 text-rose-400" />
                <span className="text-rose-300 font-medium">Mode Offline</span>
              </>
            )}
          </div>

          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-sm font-semibold text-white truncate">{user.fullName}</div>
              <div className="text-xs text-indigo-300 truncate">{ROLE_LABEL[user.role]}</div>
            </div>
            <button
              onClick={handleLogout}
              title="Keluar"
              className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Topbar */}
      <header className="no-print lg:hidden bg-slate-950 text-white px-4 h-14 flex items-center justify-between sticky top-0 z-30">
        <div className="flex items-center gap-2.5">
          <Store className="h-5 w-5 text-indigo-400" />
          <span className="font-bold">OkuliStore</span>
        </div>
        <div className="flex items-center gap-3">
          <span
            className={`inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full ${
              isOnline ? "bg-emerald-950 text-emerald-300" : "bg-rose-950 text-rose-300"
            }`}
          >
            {isOnline ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
            {isOnline ? "Online" : "Offline"}
          </span>
          <button
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="p-1.5 rounded-md hover:bg-slate-800"
          >
            {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </header>

      {mobileMenuOpen && (
        <div className="no-print lg:hidden bg-slate-900 text-slate-100 border-b border-slate-800 px-3 py-3 space-y-1">
          {visibleNav.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileMenuOpen(false)}
                className={`flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium ${
                  active ? "bg-indigo-600 text-white" : "text-slate-300 hover:bg-slate-800"
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{item.label}</span>
              </Link>
            );
          })}
          <div className="pt-2 border-t border-slate-800 flex items-center justify-between px-3">
            <span className="text-xs text-slate-400">
              {user.fullName} ({ROLE_LABEL[user.role]})
            </span>
            <button
              onClick={handleLogout}
              className="text-xs text-rose-400 font-medium flex items-center gap-1"
            >
              <LogOut className="h-3.5 w-3.5" /> Keluar
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 lg:pl-64 min-w-0">
        {!isOnline && (
          <div className="no-print bg-amber-50 border-b border-amber-200 px-4 py-2 text-xs text-amber-900 flex items-center gap-2 font-medium">
            <WifiOff className="h-4 w-4 text-amber-600 shrink-0" />
            Koneksi internet terputus. Kasir tetap dapat mencatat penjualan tunai secara offline; data akan disinkronkan otomatis saat kembali online.
          </div>
        )}
        <div className="p-4 sm:p-6 max-w-7xl mx-auto">
          {children({ user, isOnline, sseConnected, branchName })}
        </div>
      </main>
    </div>
  );
}
