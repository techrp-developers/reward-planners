const PDFDocument = require("pdfkit");
const fs = require("fs");
const path = require("path");
const db = require("../../config/database");
const { orderOfferColumns, orderOffer } = require("../../utils/orderOffer");

async function generateInvoice(parentOrderId) {
  const [[existingInvoice]] = await db.execute(
    `SELECT invoice_number, invoice_url, total_amount
     FROM service_invoices
     WHERE parent_order_id = ?
     LIMIT 1`,
    [parentOrderId]
  );

  // --------------------------------------------------
  // FETCH ORDERS
  // --------------------------------------------------

  const [orders] = await db.execute(
    `SELECT 
        so.*, 
        ${orderOfferColumns("so")},
        s.name AS service_name
     FROM service_orders so
     JOIN services s 
       ON s.id = so.service_id
     WHERE so.parent_order_id = ?`,
    [parentOrderId]
  );

  if (!orders.length) {
    return null;
  }

  // --------------------------------------------------
  // FETCH COMPANY DETAILS
  // --------------------------------------------------

  const [companyDetails] = await db.execute(
    `SELECT 
        company_name,
        address1,
        address2,
        company_phone,
        company_email
     FROM app_settings
     LIMIT 1`
  );

  const company = companyDetails[0] || {};

  // --------------------------------------------------
  // CALCULATE TOTAL
  // --------------------------------------------------

  const subtotal = orders.reduce(
    (sum, order) => sum + Number(order.price),
    0
  );
  const rewardDiscount = orders.reduce(
    (sum, order) => sum + Number(order.reward_coins_used || 0),
    0
  );
  const total = Math.max(0, subtotal - rewardDiscount);

  // Service Master GST lines are invoiced from the immutable order snapshot,
  // never from the current catalogue price.
  const tax = gstTotals(orders);

  // Older cached PDFs may have the correct net total but not contain the
  // reward-discount row. Reuse the cache only for invoices without rewards.
  if (
    existingInvoice &&
    String(existingInvoice.invoice_url || "").endsWith("-branded.pdf") &&
    rewardDiscount === 0 &&
    !tax &&
    Number(existingInvoice.total_amount) === total
  ) {
    return {
      success: true,
      invoice_number: existingInvoice.invoice_number,
      invoice_url: `/uploads/service-invoices/${existingInvoice.invoice_url}`,
      subtotal,
      reward_discount: rewardDiscount,
      total_amount: total,
    };
  }

  // --------------------------------------------------
  // GENERATE FILE DETAILS
  // --------------------------------------------------

  const invoiceNumber = existingInvoice?.invoice_number || `INV-${Date.now()}`;
  const fileName = `${invoiceNumber}-branded.pdf`;

  const invoiceDir = path.join(
    __dirname,
    "../../uploads/service-invoices"
  );

  const filePath = path.join(invoiceDir, fileName);

  // Ensure folder exists
  fs.mkdirSync(invoiceDir, { recursive: true });

  // --------------------------------------------------
  // CREATE PDF
  // --------------------------------------------------

  const doc = new PDFDocument({
    size: "A4",
    margin: 50,
  });

  const stream = fs.createWriteStream(filePath);

  doc.pipe(stream);

  // --------------------------------------------------
  // COLORS
  // --------------------------------------------------

  const primaryColor = "#0F172A";
  const secondaryColor = "#475569";
  const borderColor = "#E2E8F0";
  const lightBg = "#F8FAFC";
  const successColor = "#16A34A";

  // --------------------------------------------------
  // HEADER
  // --------------------------------------------------

  doc.image(path.join(__dirname, "../../templates/assets/invoice-logo.png"), 50, 32, {
    fit: [135, 62],
  });

  doc
    .fillColor(primaryColor)
    .font("Helvetica-Bold")
    .fontSize(23)
    .text("SERVICE INVOICE", 210, 50, {
      width: 335,
      align: "right",
    });

  doc.moveDown(1);

  // --------------------------------------------------
  // COMPANY DETAILS
  // --------------------------------------------------

  doc
    .fillColor(primaryColor)
    .font("Helvetica-Bold")
    .fontSize(14)
    .text(company.company_name || "Company Name", 50, 100);

  doc
    .fillColor(secondaryColor)
    .font("Helvetica")
    .fontSize(11)
    .text(company.address1 || "", 50, 125)
    .text(company.address2 || "", 50, 142)
    .text(`Phone: ${company.company_phone || "-"}`, 50, 159)
    .text(`Email: ${company.company_email || "-"}`, 50, 176);

  // Divider
  doc
    .moveTo(50, 210)
    .lineTo(550, 210)
    .strokeColor(borderColor)
    .lineWidth(1)
    .stroke();

  // --------------------------------------------------
  // INVOICE DETAILS BOX
  // --------------------------------------------------

  doc
    .roundedRect(50, 230, 500, 90, 8)
    .fillAndStroke(lightBg, borderColor);

  doc
    .fillColor(primaryColor)
    .font("Helvetica-Bold")
    .fontSize(13)
    .text("Invoice Details", 70, 248);

  doc
    .font("Helvetica")
    .fontSize(11)
    .fillColor("#111827")
    .text(`Invoice Number: ${invoiceNumber}`, 70, 275)
    .text(`Order ID: ${parentOrderId}`, 70, 295);

  doc
    .text(
      `Date: ${new Date().toLocaleDateString()}`,
      350,
      275
    );

  // --------------------------------------------------
  // SERVICES TABLE
  // --------------------------------------------------

  const tableTop = 360;

  // Table Header
  doc
    .roundedRect(50, tableTop, 500, 32, 5)
    .fill(primaryColor);

  doc
    .fillColor("#FFFFFF")
    .font("Helvetica-Bold")
    .fontSize(12)
    .text("#", 70, tableTop + 10)
    .text("Service Name", 120, tableTop + 10)
    .text("Amount", 450, tableTop + 10);

  // --------------------------------------------------
  // TABLE ROWS
  // --------------------------------------------------

  let position = tableTop + 32;

  orders.forEach((order, index) => {
    const rowBg =
      index % 2 === 0 ? "#FFFFFF" : "#F8FAFC";
    const offer = orderOffer(order, order.price);
    const gstLine = order.pricing_mode === "fixed_price" && order.gst_amount != null;
    const rowHeight = gstLine ? 50 : 38;

    // Row Background
    doc
      .rect(50, position, 500, rowHeight)
      .fillAndStroke(rowBg, borderColor);

    if (gstLine) {
      // Amount column shows what was charged for the line (after redeemed coins).
      doc
        .fillColor(secondaryColor)
        .font("Helvetica")
        .fontSize(8)
        .text(
          `${order.variant_code || ""} HSN/SAC ${order.hsn_sac || "-"} · Taxable Rs. ${Number(order.taxable_amount).toFixed(2)} · GST ${Number(order.gst_rate).toFixed(2)}% Rs. ${Number(order.gst_amount).toFixed(2)}` +
            (Number(order.govt_fee_amount) > 0 ? ` · Govt fee Rs. ${Number(order.govt_fee_amount).toFixed(2)}` : "") +
            (Number(order.follow_up_fee_amount) > 0 ? ` · Follow-up Rs. ${Number(order.follow_up_fee_amount).toFixed(2)}` : "") +
            (Number(order.has_additional_fees) === 1 ? " · Additional fees at actuals, billed separately" : ""),
          120,
          position + 36,
          { width: 420, lineBreak: false }
        );
    }

    // Row Data
    doc
      .fillColor("#111827")
      .font("Helvetica")
      .fontSize(11)
      .text(index + 1, 70, position + 13)
      .text(order.service_name, 120, position + (offer ? 7 : 13))
      .text(
        `Rs. ${Number(gstLine ? order.final_payable_amount : order.price).toFixed(2)}`,
        450,
        position + 13
      );

    if (offer) {
      doc
        .fillColor(successColor)
        .fontSize(8)
        .text(
          `Offer: ${offer.title}${offer.original_price === null ? "" : ` (normal price Rs. ${offer.original_price.toFixed(2)})`}`,
          120,
          position + 23,
          { width: 320, lineBreak: false }
        );
    }

    position += rowHeight;
  });

  // --------------------------------------------------
  // TOTAL SECTION
  // --------------------------------------------------

  position += 25;

  const bill = orderBill(orders);

  if (tax && !bill) {
    // GST summary (left) — figures come from order-time snapshots.
    const lines = [
      ["Taxable value", tax.taxable],
      ...(tax.split
        ? [["CGST", tax.cgst], ["SGST", tax.sgst], ["IGST", tax.igst]].filter(([, value]) => value > 0)
        : [["GST", tax.gst]]),
      ...(tax.govt > 0 ? [["Govt / statutory fees", tax.govt]] : []),
      ...(tax.followUp > 0 ? [["Follow-up fees (incl. GST)", tax.followUp]] : []),
      ...(tax.redeemed > 0 ? [["Reward redemption (in taxable value)", -tax.redeemed]] : []),
    ];
    doc.roundedRect(50, position, 240, 30 + lines.length * 18, 8).fillAndStroke(lightBg, borderColor);
    doc.fillColor(primaryColor).font("Helvetica-Bold").fontSize(10).text("Tax summary", 62, position + 10);
    doc.font("Helvetica").fontSize(9);
    lines.forEach(([label, value], i) => {
      doc.fillColor(secondaryColor).text(label, 62, position + 28 + i * 18)
        .text(`${value < 0 ? "- " : ""}Rs. ${Math.abs(value).toFixed(2)}`, 190, position + 28 + i * 18, { align: "right", width: 90 });
    });
    const meta = [process.env.SERVICE_SUPPLIER_GSTIN ? `Supplier GSTIN: ${process.env.SERVICE_SUPPLIER_GSTIN}` : null, tax.placeOfSupply ? `Place of supply: ${tax.placeOfSupply}` : null].filter(Boolean).join("   ");
    if (meta) doc.fontSize(8).fillColor(secondaryColor).text(meta, 50, position + 34 + lines.length * 18, { width: 240 });
  }

  if (bill) {
    // Bill Details: same rows as checkout's Review & Pay, from the order-time snapshot.
    const t = bill.totals;
    const rate = bill.gst_rates.length === 1 ? ` (${bill.gst_rates[0]}%)` : "";
    const rows = [
      ["MRP excl. GST", Number(t.display_price), "", "#111827"],
      ...(t.rp_deduction ? [[`Redeem Rewards (${t.rp_coins} coins)`, Number(t.rp_deduction), "- ", successColor]] : []),
      ...(Number(t.gst_amount) > 0 ? [[`GST${rate}`, Number(t.gst_amount), "+ ", secondaryColor]] : []),
      ...(t.cgst_amount && Number(t.cgst_amount) > 0 ? [["   CGST", Number(t.cgst_amount), "", "#94A3B8"]] : []),
      ...(t.sgst_amount && Number(t.sgst_amount) > 0 ? [["   SGST", Number(t.sgst_amount), "", "#94A3B8"]] : []),
      ...(t.igst_amount && Number(t.igst_amount) > 0 ? [["   IGST", Number(t.igst_amount), "", "#94A3B8"]] : []),
      ...(Number(t.govt_fee) > 0 ? [["Govt. / Statutory Fees", Number(t.govt_fee), "+ ", secondaryColor]] : []),
      ...(Number(t.follow_up_fee) > 0 ? [["Follow-up Fees", Number(t.follow_up_fee), "+ ", secondaryColor]] : []),
    ];
    const left = 50, width = 500, pad = 20, rowH = 22;
    const meta = [process.env.SERVICE_SUPPLIER_GSTIN ? `Supplier GSTIN: ${process.env.SERVICE_SUPPLIER_GSTIN}` : null, tax?.placeOfSupply ? `Place of supply: ${tax.placeOfSupply}` : null].filter(Boolean).join("   ·   ");
    const totalBand = 44;
    const boxHeight = 42 + rows.length * rowH + 10 + totalBand;

    doc.roundedRect(left, position, width, boxHeight, 8).fillAndStroke(lightBg, borderColor);
    doc.fillColor(primaryColor).font("Helvetica-Bold").fontSize(13).text("Bill Details", left + pad, position + 14);

    rows.forEach(([label, value, sign, color], i) => {
      const y = position + 42 + i * rowH;
      const small = label.startsWith("   ");
      doc.font("Helvetica").fontSize(small ? 9 : 11).fillColor(color)
        .text(label.trim(), left + pad + (small ? 14 : 0), y, { width: 300 })
        .text(`${sign}Rs. ${value.toFixed(2)}`, left + width - pad - 160, y, { align: "right", width: 160 });
    });

    // Total band
    const bandY = position + boxHeight - totalBand;
    doc.roundedRect(left, bandY, width, totalBand, 8).fill(primaryColor);
    doc.rect(left, bandY, width, 10).fill(primaryColor);
    doc.fillColor("#FFFFFF").font("Helvetica-Bold").fontSize(14)
      .text("Total Payable", left + pad, bandY + 15)
      .text(`Rs. ${Number(t.final_payable).toFixed(2)}`, left + width - pad - 200, bandY + 15, { align: "right", width: 200 });

    if (meta) doc.font("Helvetica").fontSize(8).fillColor(secondaryColor).text(meta, left, position + boxHeight + 8, { width, align: "center" });
  } else {
  // GST lines are listed at their charged amount; only legacy lines carry a separate reward discount.
  const shownSubtotal = tax ? tax.shownSubtotal : subtotal;
  const shownDiscount = tax ? tax.legacyRewardDiscount : rewardDiscount;

  doc
    .roundedRect(300, position, 250, shownDiscount > 0 ? 105 : 75, 8)
    .fillAndStroke(lightBg, borderColor);

  doc
    .fillColor(primaryColor)
    .font("Helvetica")
    .fontSize(11)
    .text("Subtotal", 320, position + 15)
    .text(`Rs. ${shownSubtotal.toFixed(2)}`, 430, position + 15, { align: "right", width: 100 });

  if (shownDiscount > 0) {
    doc
      .fillColor(successColor)
      .text("Reward Discount", 320, position + 38)
      .text(`- Rs. ${shownDiscount.toFixed(2)}`, 430, position + 38, { align: "right", width: 100 });
  }

  doc
    .fillColor(successColor)
    .font("Helvetica-Bold")
    .fontSize(18)
    .text("Total", 320, position + (shownDiscount > 0 ? 70 : 42))
    .text(`Rs. ${Number(total).toFixed(2)}`, 420, position + (shownDiscount > 0 ? 70 : 42), { align: "right", width: 110 });
  }

  // --------------------------------------------------
  // FOOTER
  // --------------------------------------------------

  doc
    .moveTo(50, 730)
    .lineTo(550, 730)
    .strokeColor(borderColor)
    .stroke();

  doc
    .font("Helvetica")
    .fontSize(10)
    .fillColor("#64748B")
    .text(
      "Thank you for choosing our services!",
      50,
      745,
      {
        align: "center",
      }
    );

  doc
    .fontSize(9)
    .text(
      "This is a computer-generated invoice.",
      50,
      760,
      {
        align: "center",
      }
    );

  // --------------------------------------------------
  // FINALIZE PDF
  // --------------------------------------------------

  doc.end();

  // Wait until file fully written
  await new Promise((resolve, reject) => {
    stream.on("finish", resolve);
    stream.on("error", reject);
  });

  // --------------------------------------------------
  // SAVE IN DATABASE
  // --------------------------------------------------

  if (existingInvoice) {
    await db.execute(
      `UPDATE service_invoices
       SET invoice_number = ?, invoice_url = ?, total_amount = ?
       WHERE parent_order_id = ?`,
      [invoiceNumber, fileName, total, parentOrderId]
    );
  } else {
    await db.execute(
      `INSERT INTO service_invoices
        (parent_order_id, invoice_number, invoice_url, total_amount)
       VALUES (?, ?, ?, ?)`,
      [parentOrderId, invoiceNumber, fileName, total]
    );
  }
  if (tax) {
    await db.execute(
      `UPDATE service_invoices SET taxable_amount = ?, gst_amount = ?, cgst_amount = ?, sgst_amount = ?, igst_amount = ?,
         govt_fee_amount = ?, follow_up_fee_amount = ?, supplier_gstin = ?, place_of_supply = ?, tax_breakdown = ?
       WHERE parent_order_id = ?`,
      [tax.taxable.toFixed(2), tax.gst.toFixed(2), tax.split ? tax.cgst.toFixed(2) : null, tax.split ? tax.sgst.toFixed(2) : null,
        tax.split ? tax.igst.toFixed(2) : null, tax.govt.toFixed(2), tax.followUp.toFixed(2), process.env.SERVICE_SUPPLIER_GSTIN || null,
        tax.placeOfSupply, JSON.stringify(tax.lines), parentOrderId]
    );
  }

  // --------------------------------------------------
  // RETURN RESPONSE
  // --------------------------------------------------

  return {
    success: true,
    invoice_number: invoiceNumber,
    invoice_url: `/uploads/service-invoices/${fileName}`,
    subtotal,
    reward_discount: rewardDiscount,
    total_amount: total,
  };
}

/**
 * Totals for Service Master GST lines (pricing_mode = fixed_price), read only from
 * the order snapshot. Returns null when the invoice has no GST lines.
 * Amounts are summed in paise to avoid floating-point drift.
 */
function gstTotals(orders) {
  const gstLines = orders.filter((order) => order.pricing_mode === "fixed_price" && order.gst_amount != null);
  if (!gstLines.length) return null;
  const paise = (value) => Math.round(Number(value || 0) * 100);
  const sum = (rows, key) => rows.reduce((total, row) => total + paise(row[key]), 0) / 100;
  const split = gstLines.every((order) => order.cgst_amount != null || order.igst_amount != null);
  const legacy = orders.filter((order) => !gstLines.includes(order));
  const snapshotOf = (order) => { try { return JSON.parse(order.pricing_snapshot || "{}"); } catch { return {}; } };
  return {
    taxable: sum(gstLines, "taxable_amount"),
    gst: sum(gstLines, "gst_amount"),
    cgst: sum(gstLines, "cgst_amount"),
    sgst: sum(gstLines, "sgst_amount"),
    igst: sum(gstLines, "igst_amount"),
    split,
    govt: sum(gstLines, "govt_fee_amount"),
    followUp: sum(gstLines, "follow_up_fee_amount"),
    redeemed: sum(gstLines, "reward_coins_used"),
    shownSubtotal: (gstLines.reduce((t, o) => t + paise(o.final_payable_amount), 0) + legacy.reduce((t, o) => t + paise(o.price), 0)) / 100,
    legacyRewardDiscount: sum(legacy, "reward_coins_used"),
    placeOfSupply: snapshotOf(gstLines[0]).customer_state || null,
    lines: gstLines.map((order) => ({
      order_id: order.id, variant_code: order.variant_code, hsn_sac: order.hsn_sac, taxable_amount: order.taxable_amount,
      gst_rate: order.gst_rate, gst_amount: order.gst_amount, cgst_amount: order.cgst_amount, sgst_amount: order.sgst_amount,
      igst_amount: order.igst_amount, govt_fee_amount: order.govt_fee_amount, follow_up_fee_amount: order.follow_up_fee_amount,
      final_payable_amount: order.final_payable_amount, has_additional_fees: order.has_additional_fees,
    })),
  };
}

/**
 * Order-time bill in the same shape as checkout's summary.bill, so the app and the invoice
 * show exactly what the customer paid:
 *   MRP excl. GST − Redeem Rewards + GST + Govt. / Statutory Fees + Follow-up Fees = Total Payable
 * Only when every line is a Service Master (GST) line; legacy orders return null.
 * MRP excl. GST is taken back from the stored total so the rows always add up to it.
 */
function orderBill(orders) {
  const live = (orders || []).filter((order) => order.status !== "cancelled" || orders.every((o) => o.status === "cancelled"));
  if (!live.length || !live.every((order) => order.pricing_mode === "fixed_price" && order.gst_amount != null && order.final_payable_amount != null)) return null;
  const paise = (value) => Math.round(Number(value || 0) * 100);
  const sum = (key) => live.reduce((total, row) => total + paise(row[key]), 0);
  const money = (p) => (p / 100).toFixed(2);
  const final = sum("final_payable_amount"), gst = sum("gst_amount"), govt = sum("govt_fee_amount"), followUp = sum("follow_up_fee_amount");
  const redeem = sum("reward_redemption_amount");
  const coins = live.reduce((total, row) => total + Math.max(0, Math.floor(Number(row.reward_coins_used || 0))), 0);
  const display = final + redeem - gst - govt - followUp;
  if (display < 0) return null;
  const split = live.every((order) => order.cgst_amount != null || order.igst_amount != null);
  const rates = [...new Set(live.map((order) => Number(order.gst_rate)).filter((rate) => rate > 0))];
  return {
    contract: "order_bill.v1",
    totals: {
      display_price: money(display),
      rp_deduction: redeem > 0 ? money(redeem) : null,
      rp_coins: redeem > 0 ? coins : 0,
      gst_amount: money(gst),
      cgst_amount: split ? money(sum("cgst_amount")) : null,
      sgst_amount: split ? money(sum("sgst_amount")) : null,
      igst_amount: split ? money(sum("igst_amount")) : null,
      govt_fee: money(govt),
      follow_up_fee: money(followUp),
      final_payable: money(final),
    },
    gst_rates: rates,
    lines: live.map((order) => ({
      name: order.service_name || order.variant_name || "Service",
      quantity: 1,
      display_price: money(paise(order.final_payable_amount) + paise(order.reward_redemption_amount) - paise(order.gst_amount) - paise(order.govt_fee_amount) - paise(order.follow_up_fee_amount)),
      gst_rate: order.gst_rate,
    })),
  };
}

module.exports = {
  generateInvoice,
  gstTotals,
  orderBill,
};
