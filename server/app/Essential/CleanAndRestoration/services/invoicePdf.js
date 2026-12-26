const PDFDocument = require('pdfkit');
const path = require('node:path');
const assets = path.resolve(__dirname, '../../../../templates/assets');
const amount = value => 'Rs. ' + Number(value).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const navy = '#102B4E', slate = '#516681', blue = '#215EB1', green = '#087256';

module.exports = function renderInvoice(bill) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 0, info: { Title: 'Service invoice CR-' + bill.paymentId } });
    const chunks = [];
    doc.on('data', chunk => chunks.push(chunk));
    doc.on('error', reject);
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    const text = (value, x, y, width, size = 10, color = navy, bold = false, align = 'left', height = 18) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor(color)
        .text(String(value), x, y, { width, height, align, ellipsis: true });
    };
    const right = (value, y, color = navy, bold = false) => text(value, 388, y, 150, 11, color, bold, 'right');
    let page = 0, y;
    function header() {
      if (page++) doc.addPage();
      doc.image(path.join(assets, 'invoice-logo.png'), 44, 28, { fit: [128, 55] });
      text('SERVICE PARTNER', 344, 29, 206, 8, slate, true, 'right');
      const partner = bill.partner;
      if (partner) {
        let drawn = false;
        if (partner.logoPng && partner.logoPng.length) {
          try { doc.image(partner.logoPng, 390, 40, { fit: [160, 34], align: 'right' }); drawn = true; } catch { drawn = false; }
        }
        if (!drawn) text(partner.businessName, 300, 42, 250, 13, navy, true, 'right', 20);
        const line = [partner.gstin && 'GSTIN ' + partner.gstin, [partner.city, partner.state].filter(Boolean).join(', ')]
          .filter(Boolean).join('   /   ');
        if (line) text(line, 250, 78, 300, 7.5, slate, false, 'right', 12);
      } else if (bill.providerCode === 'UNITED_SHINE') {
        doc.image(path.join(assets, 'united-shine.jpg'), 390, 44, { width: 160 });
      } else {
        text(bill.providerName || 'Cleaning & Restoration', 300, 46, 250, 13, navy, true, 'right', 35);
      }
      doc.rect(44, 94, 506, 2).fill(blue);
      text(bill.b2b ? 'B2B invoice' : 'Service invoice', 44, 112, 330, 23, navy, true, 'left', 30);
      text('Cleaning & Restoration', 44, 144, 300, 12, blue);
      right('CR-' + bill.paymentId, 114, navy, true);
      right((bill.b2b ? 'PAID ' : 'PAID   /   ') + new Date(bill.paidAt).toLocaleDateString('en-GB', {
        day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata',
      }), 141, green, true);
      text('BILLED TO', 44, 184, 295, 8, slate, true);
      text(bill.b2b ? 'Reward Planners' : bill.customerName, 44, 199, 295, 12, navy, true, 'left', 32);
      text('ENQUIRY', 350, 184, 188, 8, slate, true, 'right');
      right(bill.enquiryNo, 199);
      text('Cleaning & Restoration   /   CR-' + bill.paymentId, 44, 796, 360, 9, slate);
      right('Page ' + page, 795, slate);
      y = 239;
    }
    function table() {
      header();
      doc.roundedRect(44, y, 506, 30, 4).fill(navy);
      text('SERVICE ITEM', 56, y + 10, 260, 9, 'white', true);
      text('QTY', 350, y + 10, 36, 9, 'white', true);
      right('Amount', y + 9, 'white', true);
      y += 30;
    }
    table();
    for (const item of bill.items) {
      if (y + 58 > 764) table();
      text(item.itemName || item.categoryName, 56, y + 9, 280, 11, navy, true, 'left', 27);
      text(item.categoryName, 56, y + 37, 280, 9, slate);
      text(item.quantity, 355, y + 18, 35);
      right(amount(item.finalPrice), y + 18);
      y += 58;
      doc.rect(44, y - 1, 506, 1).fill('#DBE4EF');
    }
    const rows = [['Service subtotal', amount(bill.subtotal)]];
    if (Number(bill.pickupFee)) rows.push(['Pickup & delivery', '+ ' + amount(bill.pickupFee)]);
    if (Number(bill.coins)) rows.push(['Rewards redeemed (' + bill.coins + ' coins)', '- ' + amount(bill.coins), green]);
    if (y + (bill.partner ? 175 : 150) + rows.length * 24 > 770) header();
    y += 22;
    text('Bill details', 56, y, 300, 14, navy, true);
    y += 30;
    for (const [label, value, color = slate] of rows) {
      text(label, 56, y, 306, 11, color);
      right(value, y, color);
      y += 24;
    }
    doc.roundedRect(44, y, 506, 40, 5).fill('#EAF2FF');
    text(bill.b2b ? 'B2B amount payable' : 'Total paid after rewards', 56, y + 13, 300, 12, navy, true);
    right(amount(bill.paid), y + 13, navy, true);
    text(bill.b2b ? 'Settled by Reward Planners as per partner agreement   /   Customer: ' + bill.customerName : bill.method === 'COINS_ONLY' ? 'Paid in full with reward coins' : 'Razorpay   /   ' + bill.transactionId,
      56, y + 54, 480, 10, slate);
    if (bill.partner) {
      const p = bill.partner;
      const address = [p.addressLine, p.city, p.state, p.pincode].filter(Boolean).join(', ');
      text('Service provided by ' + (p.legalName || p.businessName) + (p.gstin ? '  (GSTIN ' + p.gstin + ')' : ''),
        56, y + 74, 480, 9, slate, true);
      if (address) text(address, 56, y + 88, 480, 9, slate);
      if (!bill.b2b) text('Booked and billed through Reward Planners.', 56, y + (address ? 102 : 88), 480, 9, slate);
    }
    doc.end();
  });
};
