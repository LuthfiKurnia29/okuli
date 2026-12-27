"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { Store, Lock, User, AlertCircle } from "lucide-react";

export default function LoginPage() {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await fetch("/api/v1/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.message || "Gagal masuk");
        return;
      }
      localStorage.setItem("okuli_user", JSON.stringify(data.user));
      if (data.user.role === "KASIR") {
        router.replace("/pos");
      } else {
        router.replace("/");
      }
    } catch {
      setError("Tidak dapat terhubung ke server");
    } finally {
      setLoading(false);
    }
  }

  function fillDemo(u: string, p: string) {
    setUsername(u);
    setPassword(p);
    setError("");
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-950 px-4 py-8">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl overflow-hidden border border-slate-200">
        <div className="bg-indigo-600 px-6 py-6 text-white">
          <div className="flex items-center gap-3">
            <div className="h-11 w-11 rounded-xl bg-white/15 flex items-center justify-center">
              <Store className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight">OkuliStore</h1>
              <p className="text-indigo-100 text-xs">Sistem Point of Sales & Manajemen Stok</p>
            </div>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-sm flex items-start gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">Username</label>
            <div className="relative">
              <User className="h-4 w-4 text-slate-400 absolute left-3 top-3" />
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Masukkan username"
                required
                autoFocus
                className="w-full pl-9 pr-3 py-2.5 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">Password</label>
            <div className="relative">
              <Lock className="h-4 w-4 text-slate-400 absolute left-3 top-3" />
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Masukkan password"
                required
                className="w-full pl-9 pr-3 py-2.5 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-sm transition-colors cursor-pointer disabled:opacity-50"
          >
            {loading ? "Memverifikasi..." : "Masuk ke Aplikasi"}
          </button>

          <div className="pt-4 border-t border-slate-100">
            <p className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-2">
              Akun Demo (Persona PRD)
            </p>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => fillDemo("sari", "owner123")}
                className="px-2 py-2 rounded-lg border border-slate-200 hover:border-indigo-300 hover:bg-indigo-50 text-left cursor-pointer"
              >
                <div className="text-xs font-bold text-slate-800">Sari</div>
                <div className="text-[10px] text-slate-500">Owner</div>
              </button>
              <button
                type="button"
                onClick={() => fillDemo("budi", "gudang123")}
                className="px-2 py-2 rounded-lg border border-slate-200 hover:border-indigo-300 hover:bg-indigo-50 text-left cursor-pointer"
              >
                <div className="text-xs font-bold text-slate-800">Budi</div>
                <div className="text-[10px] text-slate-500">Admin Gudang</div>
              </button>
              <button
                type="button"
                onClick={() => fillDemo("rina", "kasir123")}
                className="px-2 py-2 rounded-lg border border-slate-200 hover:border-indigo-300 hover:bg-indigo-50 text-left cursor-pointer"
              >
                <div className="text-xs font-bold text-slate-800">Rina</div>
                <div className="text-[10px] text-slate-500">Kasir</div>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
