"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Users, ShieldAlert, FileText, Plus, AlertCircle, CheckCircle2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { formatDateTime, ROLE_LABEL, SessionUser, UserRole } from "@/lib/client";

interface UserRow {
  id: string;
  username: string;
  full_name: string;
  role: UserRole;
  is_active: number;
  failed_login_attempts: number;
  locked_until: string | null;
  last_login_at: string | null;
}

interface ConflictRow {
  id: string;
  client_transaction_id: string;
  conflict_reason: string;
  conflict_details_json: string;
  status: string;
  created_at: string;
}

interface AuditRow {
  id: string;
  actor_name: string;
  actor_role: string;
  action: string;
  entity_type: string;
  entity_id: string;
  reason: string | null;
  created_at: string;
}

function SettingsContent({ user }: { user: SessionUser }) {
  const [tab, setTab] = useState<"users" | "conflicts" | "audit">("users");
  const [users, setUsers] = useState<UserRow[]>([]);
  const [conflicts, setConflicts] = useState<ConflictRow[]>([]);
  const [logs, setLogs] = useState<AuditRow[]>([]);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const [showNewUser, setShowNewUser] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [role, setRole] = useState<UserRole>("KASIR");

  const load = useCallback(async () => {
    if (user.role !== "OWNER") return;
    const [uRes, cRes, aRes] = await Promise.all([
      fetch("/api/v1/users"),
      fetch("/api/v1/offline-conflicts"),
      fetch("/api/v1/audit-logs"),
    ]);
    if (uRes.ok) setUsers((await uRes.json()).users);
    if (cRes.ok) setConflicts((await cRes.json()).conflicts);
    if (aRes.ok) setLogs((await aRes.json()).logs);
  }, [user.role]);

  useEffect(() => {
    load();
  }, [load]);

  if (user.role !== "OWNER") {
    return (
      <div className="p-8 text-center text-sm text-rose-700 bg-rose-50 rounded-xl border border-rose-200">
        Halaman ini hanya dapat diakses oleh Owner / Manajer.
      </div>
    );
  }

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const res = await fetch("/api/v1/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password, fullName, role }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message || "Gagal menambah pengguna");
      return;
    }
    setShowNewUser(false);
    setUsername("");
    setPassword("");
    setFullName("");
    setSuccess("Akun staf baru berhasil dibuat.");
    load();
  }

  async function toggleUserActive(u: UserRow) {
    setError("");
    const res = await fetch(`/api/v1/users/${u.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: u.is_active !== 1 }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message || "Gagal mengubah status akun");
      return;
    }
    setSuccess("Status akun diperbarui.");
    load();
  }

  async function unlockUser(u: UserRow) {
    const res = await fetch(`/api/v1/users/${u.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ unlock: true }),
    });
    if (res.ok) {
      setSuccess(`Akun ${u.username} dibuka kuncinya.`);
      load();
    }
  }

  async function resolveConflict(id: string, action: "FORCE_APPLY" | "REJECT") {
    setError("");
    const res = await fetch(`/api/v1/offline-conflicts/${id}/resolve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    if (!res.ok) {
      setError("Gagal memproses konflik offline");
      return;
    }
    setSuccess(action === "FORCE_APPLY" ? "Transaksi offline diterapkan paksa." : "Transaksi offline ditolak.");
    load();
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Pengaturan &amp; Kontrol Owner</h1>
        <p className="text-sm text-slate-500">Manajemen akun staf, penyelesaian konflik offline, dan jejak audit.</p>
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

      <div className="flex gap-2 border-b border-slate-200">
        <button
          onClick={() => setTab("users")}
          className={`px-4 py-2.5 text-sm font-semibold border-b-2 cursor-pointer inline-flex items-center gap-2 ${
            tab === "users" ? "border-indigo-600 text-indigo-700" : "border-transparent text-slate-500"
          }`}
        >
          <Users className="h-4 w-4" /> Akun &amp; Peran
        </button>
        <button
          onClick={() => setTab("conflicts")}
          className={`px-4 py-2.5 text-sm font-semibold border-b-2 cursor-pointer inline-flex items-center gap-2 ${
            tab === "conflicts" ? "border-indigo-600 text-indigo-700" : "border-transparent text-slate-500"
          }`}
        >
          <ShieldAlert className="h-4 w-4" /> Konflik Offline ({conflicts.filter((c) => c.status === "PENDING_REVIEW").length})
        </button>
        <button
          onClick={() => setTab("audit")}
          className={`px-4 py-2.5 text-sm font-semibold border-b-2 cursor-pointer inline-flex items-center gap-2 ${
            tab === "audit" ? "border-indigo-600 text-indigo-700" : "border-transparent text-slate-500"
          }`}
        >
          <FileText className="h-4 w-4" /> Audit Log
        </button>
      </div>

      {tab === "users" && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button
              onClick={() => setShowNewUser(true)}
              className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="h-4 w-4" /> Tambah Staf
            </button>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 text-xs text-slate-600 uppercase">
                <tr>
                  <th className="px-4 py-3">Nama</th>
                  <th className="px-4 py-3">Username</th>
                  <th className="px-4 py-3">Peran</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Login Terakhir</th>
                  <th className="px-4 py-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => {
                  const isLocked = u.locked_until && new Date(u.locked_until) > new Date();
                  return (
                    <tr key={u.id}>
                      <td className="px-4 py-3 font-semibold">{u.full_name}</td>
                      <td className="px-4 py-3 font-mono text-xs">{u.username}</td>
                      <td className="px-4 py-3 text-xs">{ROLE_LABEL[u.role]}</td>
                      <td className="px-4 py-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                            isLocked
                              ? "bg-amber-100 text-amber-800"
                              : u.is_active === 1
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-slate-200 text-slate-600"
                          }`}
                        >
                          {isLocked ? "Terkunci" : u.is_active === 1 ? "Aktif" : "Nonaktif"}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-500">{formatDateTime(u.last_login_at)}</td>
                      <td className="px-4 py-3 text-right space-x-2">
                        {isLocked && (
                          <button
                            onClick={() => unlockUser(u)}
                            className="px-2.5 py-1 rounded border border-amber-300 text-amber-800 text-xs font-semibold cursor-pointer"
                          >
                            Buka Kunci
                          </button>
                        )}
                        <button
                          onClick={() => toggleUserActive(u)}
                          className="px-2.5 py-1 rounded border border-slate-300 text-xs font-medium hover:bg-slate-100 cursor-pointer"
                        >
                          {u.is_active === 1 ? "Nonaktifkan" : "Aktifkan"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === "conflicts" && (
        <div className="space-y-3">
          {conflicts.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500 bg-white rounded-xl border border-slate-200">
              Tidak ada konflik sinkronisasi offline.
            </div>
          ) : (
            conflicts.map((c) => (
              <div key={c.id} className="bg-white rounded-xl border border-slate-200 p-4 flex items-center justify-between gap-4">
                <div>
                  <div className="font-bold text-sm text-slate-900">
                    {c.client_transaction_id} &middot;{" "}
                    <span className="text-xs px-2 py-0.5 rounded bg-slate-100">{c.status}</span>
                  </div>
                  <div className="text-xs text-rose-700 mt-1">{c.conflict_details_json}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">{formatDateTime(c.created_at)}</div>
                </div>
                {c.status === "PENDING_REVIEW" && (
                  <div className="flex gap-2">
                    <button
                      onClick={() => resolveConflict(c.id, "FORCE_APPLY")}
                      className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold cursor-pointer"
                    >
                      Terapkan Paksa
                    </button>
                    <button
                      onClick={() => resolveConflict(c.id, "REJECT")}
                      className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold cursor-pointer"
                    >
                      Tolak
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {tab === "audit" && (
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 uppercase">
                <tr>
                  <th className="px-4 py-3">Waktu</th>
                  <th className="px-4 py-3">Aktor</th>
                  <th className="px-4 py-3">Aksi</th>
                  <th className="px-4 py-3">Entitas</th>
                  <th className="px-4 py-3">Catatan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {logs.map((l) => (
                  <tr key={l.id}>
                    <td className="px-4 py-2.5 text-slate-500">{formatDateTime(l.created_at)}</td>
                    <td className="px-4 py-2.5 font-semibold">
                      {l.actor_name} ({l.actor_role})
                    </td>
                    <td className="px-4 py-2.5 font-mono">{l.action}</td>
                    <td className="px-4 py-2.5 font-mono">
                      {l.entity_type}:{l.entity_id}
                    </td>
                    <td className="px-4 py-2.5 text-slate-600">{l.reason || "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {showNewUser && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <form onSubmit={handleCreateUser} className="bg-white rounded-2xl max-w-md w-full p-5 space-y-3">
            <h2 className="font-bold text-slate-900">Tambah Akun Staf</h2>
            <input
              placeholder="Nama Lengkap"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              required
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
            />
            <input
              placeholder="Username (tanpa spasi)"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
            />
            <input
              type="password"
              placeholder="Password (minimal 6 karakter)"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              minLength={6}
              required
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
            />
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as UserRole)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
            >
              <option value="KASIR">Kasir</option>
              <option value="ADMIN_GUDANG">Admin Gudang</option>
              <option value="OWNER">Owner / Manajer</option>
            </select>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowNewUser(false)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-sm"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold cursor-pointer"
              >
                Simpan Akun
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

export default function SettingsPage() {
  return <AppShell>{({ user }) => <SettingsContent user={user} />}</AppShell>;
}
