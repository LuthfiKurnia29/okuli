export type DiscountType = "PERCENT" | "AMOUNT" | null;

/**
 * PRD US-04 exact integer Rupiah calculation:
 * 1. discount_per_unit: if PERCENT, rounded to nearest Rupiah (0.5 rounds up).
 *    Capped at selling_price.
 * 2. price_after_discount = selling_price - discount_per_unit
 * 3. line_total = price_after_discount * qty
 */
export function calculateDiscountPerUnit(
  sellingPrice: number,
  discountType: DiscountType,
  discountValue: number,
  discountIsActive: boolean | number
): number {
  if (!discountIsActive || !discountType || discountValue <= 0) {
    return 0;
  }
  if (discountType === "PERCENT") {
    const raw = Math.round((sellingPrice * discountValue) / 100);
    return Math.min(Math.max(raw, 0), sellingPrice);
  }
  if (discountType === "AMOUNT") {
    return Math.min(Math.max(Math.round(discountValue), 0), sellingPrice);
  }
  return 0;
}

export function calculateLineItem(
  sellingPrice: number,
  qty: number,
  discountType: DiscountType,
  discountValue: number,
  discountIsActive: boolean | number
) {
  const discountPerUnit = calculateDiscountPerUnit(
    sellingPrice,
    discountType,
    discountValue,
    discountIsActive
  );
  const finalUnitPrice = sellingPrice - discountPerUnit;
  const lineTotal = finalUnitPrice * qty;
  const lineDiscount = discountPerUnit * qty;
  const lineSubtotal = sellingPrice * qty;

  return {
    unitPrice: sellingPrice,
    discountPerUnit,
    finalUnitPrice,
    lineTotal,
    lineDiscount,
    lineSubtotal,
  };
}

export function formatRupiah(amount: number): string {
  const abs = Math.abs(Math.round(amount));
  const formatted = abs.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return amount < 0 ? `-Rp${formatted}` : `Rp${formatted}`;
}
