import { formatDateTime, formatRupiah } from "@/lib/client";

export interface DailyRecapRow {
  date: string;
  transactionCount: number;
  cashSales: number;
  qrisSales: number;
  cardSales: number;
  grossSales: number;
  cashIn: number;
  totalIncome: number;
  cashOut: number;
  totalRefunds: number;
  totalExpense: number;
  netBalance: number;
  status: "BERJALAN" | "TERTUTUP_OTOMATIS";
}

export interface ReportData {
  summary: {
    grossSales: number;
    totalRefunds: number;
    netSales: number;
    totalIncome: number;
    totalExpense: number;
    netBalance: number;
    transactionCount: number;
    refundCount: number;
    lowStockCount: number;
  };
  dailyRecap: DailyRecapRow[];
  transactions: Array<{
    id: string;
    receipt_number: string;
    status: string;
    subtotal_amount: number;
    total_discount_amount: number;
    total_amount: number;
    completed_at: string;
    is_offline_created?: number;
    cashier_name: string;
    payment_method: string | null;
    reference_number: string | null;
  }>;
  approvedRefunds: Array<{
    id: string;
    type: string;
    refund_method: string;
    total_refund_amount: number;
    business_date: string;
    reason: string;
    receipt_number: string;
  }>;
  bestSellers: Array<{
    product_id: string;
    product_name: string;
    sku: string;
    net_qty: number;
    net_revenue: number;
  }>;
  lowStockProducts: Array<{
    id: string;
    sku: string;
    name: string;
    min_stock: number;
    purchase_price: number;
    default_supplier_id: string | null;
    supplier_name: string | null;
    qty_on_hand: number;
  }>;
  shifts: Array<{
    id: string;
    cashier_name: string;
    status: string;
    opening_cash: number;
    expected_cash: number | null;
    actual_cash: number | null;
    cash_variance: number | null;
    variance_note: string | null;
    opened_at: string;
  }>;
}

export interface ReportExportContext {
  startDate: string;
  endDate: string;
  cashierLabel: string;
  categoryLabel: string;
  paymentMethodLabel: string;
  printedBy: string;
  branchName?: string;
}

const RUPIAH_EXCEL_FORMAT = '"Rp" #,##0;-"Rp" #,##0;"Rp" 0';
const HEADER_FILL = {
  type: "pattern" as const,
  pattern: "solid" as const,
  fgColor: { argb: "FF3730A3" },
};
const HEADER_FONT = {
  bold: true,
  color: { argb: "FFFFFFFF" },
  size: 10,
};
const HEADER_BORDER = {
  top: { style: "thin" as const, color: { argb: "FFE2E8F0" } },
  bottom: { style: "thin" as const, color: { argb: "FFE2E8F0" } },
  left: { style: "thin" as const, color: { argb: "FFE2E8F0" } },
  right: { style: "thin" as const, color: { argb: "FFE2E8F0" } },
};

function buildFilename(startDate: string, endDate: string, ext: "xlsx" | "pdf"): string {
  return `laporan-okulistore-${startDate}-sd-${endDate}.${ext}`;
}

function printedAtLabel(): string {
  return formatDateTime(new Date().toISOString());
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function styleHeaderRow(row: { eachCell: (cb: (cell: { fill: unknown; font: unknown; alignment: unknown; border: unknown }) => void) => void; height?: number }): void {
  row.height = 24;
  row.eachCell((cell) => {
    cell.fill = HEADER_FILL;
    cell.font = HEADER_FONT;
    cell.alignment = { vertical: "middle", horizontal: "left", wrapText: true };
    cell.border = HEADER_BORDER;
  });
}

function addEmptyNoticeRow(
  sheet: { addRow: (vals: string[]) => { getCell: (i: number) => { font: unknown; alignment: unknown }; number: number }; mergeCells: (range: string) => void },
  colCount: number,
  message: string
): void {
  const row = sheet.addRow([message]);
  if (colCount > 1) {
    const endCol = String.fromCharCode(64 + colCount);
    sheet.mergeCells(`A${row.number}:${endCol}${row.number}`);
  }
  const cell = row.getCell(1);
  cell.font = { italic: true, color: { argb: "FF64748B" } };
  cell.alignment = { horizontal: "center", vertical: "middle" };
}

export async function exportReportToExcel(
  report: ReportData,
  ctx: ReportExportContext
): Promise<void> {
  const excelModule = await import("exceljs");
  const ExcelJS = (excelModule as unknown as { default?: typeof excelModule }).default ?? excelModule;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "OkuliStore";
  workbook.created = new Date();

  const printedAt = printedAtLabel();
  const branchLabel = ctx.branchName || "OkuliStore";

  // 1. Sheet: Ringkasan
  const summarySheet = workbook.addWorksheet("Ringkasan");
  summarySheet.columns = [
    { header: "Keterangan", key: "label", width: 32 },
    { header: "Nilai", key: "value", width: 36 },
  ];
  summarySheet.getRow(1).values = ["Laporan Penjualan, Stok & Kas — OkuliStore"];
  summarySheet.mergeCells("A1:B1");
  summarySheet.getCell("A1").font = { bold: true, size: 14, color: { argb: "FF1E1B4B" } };
  summarySheet.getRow(1).height = 28;

  summarySheet.addRow(["Cabang", branchLabel]);
  summarySheet.addRow(["Periode", `${ctx.startDate} s/d ${ctx.endDate}`]);
  summarySheet.addRow(["Filter Kasir", ctx.cashierLabel]);
  summarySheet.addRow(["Filter Kategori", ctx.categoryLabel]);
  summarySheet.addRow(["Filter Metode Bayar", ctx.paymentMethodLabel]);
  summarySheet.addRow(["Dicetak Oleh", ctx.printedBy]);
  summarySheet.addRow(["Waktu Unduh", printedAt]);
  summarySheet.addRow([]);

  const metricHeader = summarySheet.addRow(["Metrik Ringkasan", "Nilai"]);
  styleHeaderRow(metricHeader);

  const metrics: Array<[string, number, boolean]> = [
    ["Omzet Kotor", report.summary.grossSales, true],
    ["Total Void / Refund", -report.summary.totalRefunds, true],
    ["Omzet Bersih", report.summary.netSales, true],
    ["Total Pemasukan", report.summary.totalIncome, true],
    ["Total Pengeluaran", report.summary.totalExpense, true],
    ["Saldo Bersih", report.summary.netBalance, true],
    ["Jumlah Transaksi", report.summary.transactionCount, false],
    ["Jumlah Refund Disetujui", report.summary.refundCount, false],
    ["Produk Stok Menipis", report.summary.lowStockCount, false],
  ];

  for (const [label, value, isCurrency] of metrics) {
    const r = summarySheet.addRow([label, value]);
    r.getCell(1).font = { bold: label === "Omzet Bersih" || label === "Saldo Bersih" };
    r.getCell(2).font = { bold: label === "Omzet Bersih" || label === "Saldo Bersih" };
    r.getCell(2).alignment = { horizontal: "right" };
    if (isCurrency) {
      r.getCell(2).numFmt = RUPIAH_EXCEL_FORMAT;
    } else {
      r.getCell(2).numFmt = "#,##0";
    }
  }

  // 2. Sheet: Rekap Harian
  const dailySheet = workbook.addWorksheet("Rekap Harian", {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  dailySheet.columns = [
    { header: "Tanggal", key: "date", width: 14 },
    { header: "Status", key: "status", width: 18 },
    { header: "Jumlah Trx", key: "trx", width: 12 },
    { header: "Tunai", key: "cash", width: 16 },
    { header: "QRIS", key: "qris", width: 16 },
    { header: "Kartu", key: "card", width: 16 },
    { header: "Penjualan", key: "gross", width: 18 },
    { header: "Kas Masuk", key: "cashIn", width: 16 },
    { header: "Total Pemasukan", key: "totalIncome", width: 18 },
    { header: "Kas Keluar", key: "cashOut", width: 16 },
    { header: "Refund", key: "refund", width: 16 },
    { header: "Total Pengeluaran", key: "totalExpense", width: 18 },
    { header: "Saldo Bersih", key: "netBalance", width: 18 },
  ];
  styleHeaderRow(dailySheet.getRow(1));
  if (report.dailyRecap.length === 0) {
    addEmptyNoticeRow(dailySheet, 13, "Belum ada data rekapan harian pada rentang tanggal ini.");
  } else {
    for (const d of report.dailyRecap) {
      const r = dailySheet.addRow({
        date: d.date,
        status: d.status === "BERJALAN" ? "Hari Ini" : "Rekap Otomatis",
        trx: d.transactionCount,
        cash: d.cashSales,
        qris: d.qrisSales,
        card: d.cardSales,
        gross: d.grossSales,
        cashIn: d.cashIn,
        totalIncome: d.totalIncome,
        cashOut: d.cashOut,
        refund: d.totalRefunds,
        totalExpense: d.totalExpense,
        netBalance: d.netBalance,
      });
      r.getCell("trx").numFmt = "#,##0";
      for (const k of ["cash", "qris", "card", "gross", "cashIn", "totalIncome", "cashOut", "refund", "totalExpense", "netBalance"]) {
        r.getCell(k).numFmt = RUPIAH_EXCEL_FORMAT;
      }
    }
  }

  // 3. Sheet: Transaksi
  const trxSheet = workbook.addWorksheet("Transaksi", {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  trxSheet.columns = [
    { header: "No. Struk", key: "receipt", width: 22 },
    { header: "Waktu", key: "time", width: 20 },
    { header: "Kasir", key: "cashier", width: 20 },
    { header: "Metode", key: "method", width: 12 },
    { header: "Referensi", key: "ref", width: 20 },
    { header: "Status", key: "status", width: 18 },
    { header: "Subtotal", key: "subtotal", width: 16 },
    { header: "Diskon", key: "discount", width: 16 },
    { header: "Total", key: "total", width: 16 },
  ];
  styleHeaderRow(trxSheet.getRow(1));
  if (report.transactions.length === 0) {
    addEmptyNoticeRow(trxSheet, 9, "Belum ada transaksi pada rentang tanggal ini.");
  } else {
    for (const t of report.transactions) {
      const r = trxSheet.addRow({
        receipt: t.receipt_number,
        time: formatDateTime(t.completed_at),
        cashier: t.cashier_name,
        method: t.payment_method || "-",
        ref: t.reference_number || "",
        status: t.status,
        subtotal: t.subtotal_amount,
        discount: t.total_discount_amount,
        total: t.total_amount,
      });
      r.getCell("subtotal").numFmt = RUPIAH_EXCEL_FORMAT;
      r.getCell("discount").numFmt = RUPIAH_EXCEL_FORMAT;
      r.getCell("total").numFmt = RUPIAH_EXCEL_FORMAT;
    }
  }

  // 4. Sheet: Produk Terlaris
  const bestSheet = workbook.addWorksheet("Produk Terlaris", {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  bestSheet.columns = [
    { header: "SKU", key: "sku", width: 18 },
    { header: "Nama Produk", key: "name", width: 34 },
    { header: "Qty Terjual", key: "qty", width: 14 },
    { header: "Omzet Bersih", key: "revenue", width: 20 },
  ];
  styleHeaderRow(bestSheet.getRow(1));
  if (report.bestSellers.length === 0) {
    addEmptyNoticeRow(bestSheet, 4, "Belum ada data produk terlaris pada rentang tanggal ini.");
  } else {
    for (const b of report.bestSellers) {
      const r = bestSheet.addRow({
        sku: b.sku,
        name: b.product_name,
        qty: b.net_qty,
        revenue: b.net_revenue,
      });
      r.getCell("qty").numFmt = "#,##0";
      r.getCell("revenue").numFmt = RUPIAH_EXCEL_FORMAT;
    }
  }

  // 5. Sheet: Sesi Kasir
  const shiftSheet = workbook.addWorksheet("Sesi Kasir", {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  shiftSheet.columns = [
    { header: "Kasir", key: "cashier", width: 22 },
    { header: "Waktu Buka", key: "openedAt", width: 20 },
    { header: "Status", key: "status", width: 14 },
    { header: "Modal Awal", key: "opening", width: 16 },
    { header: "Kas Seharusnya", key: "expected", width: 18 },
    { header: "Kas Aktual", key: "actual", width: 16 },
    { header: "Selisih", key: "variance", width: 16 },
    { header: "Catatan", key: "note", width: 30 },
  ];
  styleHeaderRow(shiftSheet.getRow(1));
  if (report.shifts.length === 0) {
    addEmptyNoticeRow(shiftSheet, 8, "Belum ada data sesi kasir pada rentang tanggal ini.");
  } else {
    for (const s of report.shifts) {
      const r = shiftSheet.addRow({
        cashier: s.cashier_name,
        openedAt: formatDateTime(s.opened_at),
        status: s.status === "OPEN" ? "BERJALAN" : "TEREKAP",
        opening: s.opening_cash,
        expected: s.expected_cash ?? "",
        actual: s.actual_cash ?? "",
        variance: s.cash_variance ?? "",
        note: s.variance_note || "",
      });
      r.getCell("opening").numFmt = RUPIAH_EXCEL_FORMAT;
      if (s.expected_cash !== null) r.getCell("expected").numFmt = RUPIAH_EXCEL_FORMAT;
      if (s.actual_cash !== null) r.getCell("actual").numFmt = RUPIAH_EXCEL_FORMAT;
      if (s.cash_variance !== null) r.getCell("variance").numFmt = RUPIAH_EXCEL_FORMAT;
    }
  }

  // 6. Sheet: Refund
  const refundSheet = workbook.addWorksheet("Refund", {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  refundSheet.columns = [
    { header: "No. Struk", key: "receipt", width: 22 },
    { header: "Tanggal Bisnis", key: "date", width: 16 },
    { header: "Tipe", key: "type", width: 16 },
    { header: "Metode", key: "method", width: 14 },
    { header: "Alasan", key: "reason", width: 36 },
    { header: "Nominal", key: "amount", width: 18 },
  ];
  styleHeaderRow(refundSheet.getRow(1));
  if (report.approvedRefunds.length === 0) {
    addEmptyNoticeRow(refundSheet, 6, "Tidak ada refund yang disetujui pada rentang tanggal ini.");
  } else {
    for (const rf of report.approvedRefunds) {
      const r = refundSheet.addRow({
        receipt: rf.receipt_number,
        date: rf.business_date,
        type: rf.type,
        method: rf.refund_method,
        reason: rf.reason,
        amount: rf.total_refund_amount,
      });
      r.getCell("amount").numFmt = RUPIAH_EXCEL_FORMAT;
    }
  }

  // 7. Sheet: Stok Menipis
  const lowStockSheet = workbook.addWorksheet("Stok Menipis", {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  lowStockSheet.columns = [
    { header: "SKU", key: "sku", width: 18 },
    { header: "Nama Produk", key: "name", width: 34 },
    { header: "Supplier", key: "supplier", width: 24 },
    { header: "Stok Saat Ini", key: "qty", width: 14 },
    { header: "Stok Minimum", key: "minStock", width: 14 },
    { header: "Harga Beli", key: "purchasePrice", width: 18 },
  ];
  styleHeaderRow(lowStockSheet.getRow(1));
  if (report.lowStockProducts.length === 0) {
    addEmptyNoticeRow(lowStockSheet, 6, "Tidak ada produk dengan stok menipis.");
  } else {
    for (const p of report.lowStockProducts) {
      const r = lowStockSheet.addRow({
        sku: p.sku,
        name: p.name,
        supplier: p.supplier_name || "-",
        qty: p.qty_on_hand,
        minStock: p.min_stock,
        purchasePrice: p.purchase_price,
      });
      r.getCell("qty").numFmt = "#,##0";
      r.getCell("minStock").numFmt = "#,##0";
      r.getCell("purchasePrice").numFmt = RUPIAH_EXCEL_FORMAT;
    }
  }

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  downloadBlob(blob, buildFilename(ctx.startDate, ctx.endDate, "xlsx"));
}

export async function exportReportToPdf(
  report: ReportData,
  ctx: ReportExportContext
): Promise<void> {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([
    import("jspdf"),
    import("jspdf-autotable"),
  ]);

  const doc = new jsPDF({
    orientation: "landscape",
    unit: "mm",
    format: "a4",
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 14;
  const branchLabel = ctx.branchName || "OkuliStore";
  const printedAt = printedAtLabel();

  const getNextY = (fallback = 20): number => {
    const last = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY;
    return typeof last === "number" ? last + 8 : fallback;
  };

  const drawSectionTitle = (title: string, y: number): number => {
    if (y > pageHeight - 32) {
      doc.addPage();
      y = 16;
    }
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.setTextColor(30, 27, 75);
    doc.text(title, marginX, y);
    return y + 3;
  };

  // Document Header
  doc.setFillColor(55, 48, 163);
  doc.rect(0, 0, pageWidth, 24, "F");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.setTextColor(255, 255, 255);
  doc.text("Laporan Penjualan, Stok & Kas", marginX, 11);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(224, 231, 255);
  doc.text(
    `${branchLabel}  •  Periode: ${ctx.startDate} s/d ${ctx.endDate}`,
    marginX,
    18
  );

  doc.setTextColor(224, 231, 255);
  doc.setFontSize(8.5);
  doc.text(`Dicetak: ${printedAt} oleh ${ctx.printedBy}`, pageWidth - marginX, 18, {
    align: "right",
  });

  // Active Filter Line
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `Filter Aktif — Kasir: ${ctx.cashierLabel}  |  Kategori: ${ctx.categoryLabel}  |  Metode Bayar: ${ctx.paymentMethodLabel}`,
    marginX,
    31
  );

  // 1. Ringkasan Eksekutif
  let currentY = drawSectionTitle("1. Ringkasan Eksekutif", 38);
  autoTable(doc, {
    startY: currentY,
    margin: { left: marginX, right: marginX },
    head: [
      [
        "Omzet Kotor",
        "Void / Refund",
        "Omzet Bersih",
        "Total Pemasukan",
        "Total Pengeluaran",
        "Saldo Bersih",
        "Transaksi",
        "Stok Menipis",
      ],
    ],
    body: [
      [
        formatRupiah(report.summary.grossSales),
        `-${formatRupiah(report.summary.totalRefunds)}`,
        formatRupiah(report.summary.netSales),
        formatRupiah(report.summary.totalIncome),
        formatRupiah(report.summary.totalExpense),
        formatRupiah(report.summary.netBalance),
        String(report.summary.transactionCount),
        String(report.summary.lowStockCount),
      ],
    ],
    theme: "grid",
    headStyles: { fillColor: [55, 48, 163], fontSize: 8.5, halign: "center" },
    bodyStyles: { fontSize: 9.5, fontStyle: "bold", halign: "center", textColor: [15, 23, 42] },
  });

  // 2. Rekapan Harian Otomatis
  currentY = drawSectionTitle("2. Rekapan Pemasukan & Pengeluaran Harian (Otomatis)", getNextY());
  autoTable(doc, {
    startY: currentY,
    margin: { left: marginX, right: marginX },
    head: [
      [
        "Tanggal",
        "Status",
        "Trx",
        "Penjualan",
        "Kas Masuk",
        "Total Pemasukan",
        "Kas Keluar",
        "Refund",
        "Total Pengeluaran",
        "Saldo Bersih",
      ],
    ],
    body:
      report.dailyRecap.length > 0
        ? report.dailyRecap.map((d) => [
            d.date,
            d.status === "BERJALAN" ? "Hari Ini" : "Rekap Otomatis",
            String(d.transactionCount),
            formatRupiah(d.grossSales),
            formatRupiah(d.cashIn),
            formatRupiah(d.totalIncome),
            formatRupiah(d.cashOut),
            formatRupiah(d.totalRefunds),
            formatRupiah(d.totalExpense),
            formatRupiah(d.netBalance),
          ])
        : [["Belum ada data pemasukan atau pengeluaran pada rentang tanggal ini.", "", "", "", "", "", "", "", "", ""]],
    theme: "striped",
    headStyles: { fillColor: [55, 48, 163], fontSize: 8 },
    bodyStyles: { fontSize: 8 },
    columnStyles: {
      2: { halign: "right" },
      3: { halign: "right" },
      4: { halign: "right" },
      5: { halign: "right", fontStyle: "bold" },
      6: { halign: "right" },
      7: { halign: "right" },
      8: { halign: "right", fontStyle: "bold" },
      9: { halign: "right", fontStyle: "bold" },
    },
  });

  // 3. Produk Terlaris
  currentY = drawSectionTitle("3. Produk Terlaris", getNextY());
  autoTable(doc, {
    startY: currentY,
    margin: { left: marginX, right: marginX },
    head: [["SKU", "Nama Produk", "Qty Terjual", "Omzet Bersih"]],
    body:
      report.bestSellers.length > 0
        ? report.bestSellers.map((b) => [
            b.sku,
            b.product_name,
            String(b.net_qty),
            formatRupiah(b.net_revenue),
          ])
        : [["Belum ada data produk terlaris pada rentang tanggal ini.", "", "", ""]],
    theme: "striped",
    headStyles: { fillColor: [55, 48, 163], fontSize: 8 },
    bodyStyles: { fontSize: 8 },
    columnStyles: {
      2: { halign: "right" },
      3: { halign: "right" },
    },
  });

  // 4. Sesi Kasir
  currentY = drawSectionTitle("4. Laporan Sesi Harian Kasir", getNextY());
  autoTable(doc, {
    startY: currentY,
    margin: { left: marginX, right: marginX },
    head: [
      [
        "Kasir",
        "Waktu Buka",
        "Status",
        "Modal Awal",
        "Kas Seharusnya",
        "Kas Aktual",
        "Selisih",
        "Catatan",
      ],
    ],
    body:
      report.shifts.length > 0
        ? report.shifts.map((s) => [
            s.cashier_name,
            formatDateTime(s.opened_at),
            s.status === "OPEN" ? "BERJALAN" : "TEREKAP",
            formatRupiah(s.opening_cash),
            s.expected_cash !== null ? formatRupiah(s.expected_cash) : "-",
            s.actual_cash !== null ? formatRupiah(s.actual_cash) : "-",
            s.cash_variance !== null ? formatRupiah(s.cash_variance) : "-",
            s.variance_note || "-",
          ])
        : [["Belum ada data sesi kasir pada rentang tanggal ini.", "", "", "", "", "", "", ""]],
    theme: "striped",
    headStyles: { fillColor: [55, 48, 163], fontSize: 8 },
    bodyStyles: { fontSize: 8 },
    columnStyles: {
      3: { halign: "right" },
      4: { halign: "right" },
      5: { halign: "right" },
      6: { halign: "right" },
    },
  });

  // 5. Rincian Transaksi
  currentY = drawSectionTitle(`5. Rincian Transaksi (${report.transactions.length})`, getNextY());
  autoTable(doc, {
    startY: currentY,
    margin: { left: marginX, right: marginX },
    head: [["No. Struk", "Waktu", "Kasir", "Metode", "Referensi", "Status", "Diskon", "Total"]],
    body:
      report.transactions.length > 0
        ? report.transactions.map((t) => [
            t.receipt_number,
            formatDateTime(t.completed_at),
            t.cashier_name,
            t.payment_method || "-",
            t.reference_number || "-",
            t.status,
            formatRupiah(t.total_discount_amount),
            formatRupiah(t.total_amount),
          ])
        : [["Belum ada transaksi pada rentang tanggal ini.", "", "", "", "", "", "", ""]],
    theme: "striped",
    headStyles: { fillColor: [55, 48, 163], fontSize: 8 },
    bodyStyles: { fontSize: 7.5 },
    columnStyles: {
      6: { halign: "right" },
      7: { halign: "right", fontStyle: "bold" },
    },
  });

  // 6. Refund Disetujui
  currentY = drawSectionTitle(
    `6. Refund / Void Disetujui (${report.approvedRefunds.length})`,
    getNextY()
  );
  autoTable(doc, {
    startY: currentY,
    margin: { left: marginX, right: marginX },
    head: [["No. Struk", "Tanggal Bisnis", "Tipe", "Metode", "Alasan", "Nominal"]],
    body:
      report.approvedRefunds.length > 0
        ? report.approvedRefunds.map((rf) => [
            rf.receipt_number,
            rf.business_date,
            rf.type,
            rf.refund_method,
            rf.reason,
            formatRupiah(rf.total_refund_amount),
          ])
        : [["Tidak ada refund yang disetujui pada rentang tanggal ini.", "", "", "", "", ""]],
    theme: "striped",
    headStyles: { fillColor: [55, 48, 163], fontSize: 8 },
    bodyStyles: { fontSize: 8 },
    columnStyles: {
      5: { halign: "right", fontStyle: "bold" },
    },
  });

  // 7. Produk Stok Menipis
  currentY = drawSectionTitle(
    `7. Produk Stok Menipis (${report.lowStockProducts.length})`,
    getNextY()
  );
  autoTable(doc, {
    startY: currentY,
    margin: { left: marginX, right: marginX },
    head: [["SKU", "Nama Produk", "Supplier", "Stok Saat Ini", "Stok Min.", "Harga Beli"]],
    body:
      report.lowStockProducts.length > 0
        ? report.lowStockProducts.map((p) => [
            p.sku,
            p.name,
            p.supplier_name || "-",
            String(p.qty_on_hand),
            String(p.min_stock),
            formatRupiah(p.purchase_price),
          ])
        : [["Tidak ada produk dengan stok menipis.", "", "", "", "", ""]],
    theme: "striped",
    headStyles: { fillColor: [55, 48, 163], fontSize: 8 },
    bodyStyles: { fontSize: 8 },
    columnStyles: {
      3: { halign: "right" },
      4: { halign: "right" },
      5: { halign: "right" },
    },
  });

  // Footer on every page
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `${branchLabel} — Laporan Otomatis OkuliStore`,
      marginX,
      pageHeight - 8
    );
    doc.text(`Halaman ${i} dari ${totalPages}`, pageWidth - marginX, pageHeight - 8, {
      align: "right",
    });
  }

  doc.save(buildFilename(ctx.startDate, ctx.endDate, "pdf"));
}
