export type UserRole = "KASIR" | "ADMIN_GUDANG" | "OWNER";

export interface SessionUser {
  id: string;
  branchId: string;
  username: string;
  fullName: string;
  role: UserRole;
}

export interface ProductDTO {
  id: string;
  branch_id: string;
  category_id: string;
  category_name: string;
  unit_id: string;
  unit_name: string;
  default_supplier_id: string | null;
  supplier_name: string | null;
  sku: string;
  barcode: string | null;
  name: string;
  purchase_price: number;
  selling_price: number;
  min_stock: number;
  discount_type: "PERCENT" | "AMOUNT" | null;
  discount_value: number;
  discount_is_active: number;
  discount_per_unit: number;
  final_price: number;
  is_active: number;
  has_transactions: number;
  qty_on_hand: number;
}

export function formatRupiah(amount: number): string {
  const abs = Math.abs(Math.round(amount || 0));
  const formatted = abs.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return amount < 0 ? `-Rp${formatted}` : `Rp${formatted}`;
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "-";
  return new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

export const ROLE_LABEL: Record<UserRole, string> = {
  OWNER: "Owner / Manajer",
  ADMIN_GUDANG: "Admin Gudang",
  KASIR: "Kasir",
};
