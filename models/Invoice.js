const mongoose = require('mongoose');

const invoiceSchema = new mongoose.Schema({
  invoiceNumber: { type: String, index: true },
  invoiceType: { type: String, default: 'service' },   // 'vehicle' = गाड़ी · 'service' = पार्ट्स/सर्विस
  invKey: { type: String, index: true },               // 🆕 type + नंबर = bill की असली पहचान (utils/billKey.js)
  customerName: { type: String, default: '' },
  customerPhone: { type: String, default: '' },
  customerId: { type: String, default: '' },
  vehicle: { type: String, default: '' },
  regNo: { type: String, default: '', index: true },
  frameNo: { type: String, default: '' },
  engineNo: { type: String, default: '' },
  invoiceDate: { type: String, default: '' },          // bill पर छपी तारीख़
  svcDate:     { type: String, default: '' },          // 🆕 गिनती की तारीख़ — सर्विस असल में जिस दिन हुई (छपी तारीख़ से अलग हो तभी). utils/billDates.js
  paymentMode: { type: String, default: 'CASH' },
  serviceKm: { type: Number, default: 0 },
  serviceType: { type: String, default: '' },
  serviceNumber: { type: Number, default: null },
  items: [{
    srNo: Number, partNo: String, hsn: String, description: String,
    qty: Number, mrp: Number, unitPrice: Number, quantity: Number,
    taxableAmount: Number, total: Number,
    gstRate: Number, gstAmount: Number, sgst: Number, cgst: Number,
  }],
  totals: {
    subtotal: { type: Number, default: 0 },
    gstRate: { type: Number, default: 18 },
    gstAmount: { type: Number, default: 0 },
    totalAmount: { type: Number, default: 0 },
  },
  importedFrom: { type: String, default: '' },
  importedAt: { type: String, default: '' },
  status: { type: String, default: 'Active' },
  source: { type: String, default: '' },
}, { timestamps: true, strict: false });

module.exports = mongoose.models.Invoice || mongoose.model('Invoice', invoiceSchema);