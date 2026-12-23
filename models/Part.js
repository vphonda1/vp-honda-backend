const mongoose = require('mongoose');

const partSchema = new mongoose.Schema({
  partName: { type: String, default: '' },
  partNumber: { type: String, default: '' },
  partNo: { type: String },        // Parts पेज और Excel import यही नाम लिखते हैं
  description: { type: String },
  stockSetAt: { type: Date },      // 🆕 stock हाथ से कब भरा — इससे पुराने bill से stock नहीं कटता
  stockAsOf: { type: Date },
  aliases: { type: [String], default: undefined },     // 🆕 इसी part के दूसरे नाम (Akash sheet का "AIR FILTER ACT") — अगली बार अपने-आप यहीं जुड़े
  solo: { type: Boolean },         // 🆕 "यह अलग ही चीज़ है" — जोड़ने का सुझाव दोबारा मत दिखाओ
  est: { type: Boolean },          // 🆕 कभी गिना नहीं गया — stock = कुल ख़रीदा − कुल लगा (utils/inventory.js)
  hsnCode: { type: String, default: '' },
  category: { type: String, default: '' },
  unitPrice: { type: Number, default: 0 },
  mrp: { type: Number, default: 0 },
  priceAt: { type: String },       // 🆕 यह दाम किस तारीख़ का है — इससे पुरानी ख़रीद/bill इसे नहीं बदलती
  salePrice: { type: Number, default: 0 },
  stock: { type: Number, default: 0 },
  quantity: { type: Number, default: 0 },
  minStock: { type: Number, default: 0 },
  supplier: { type: String, default: '' },
  location: { type: String, default: '' },
  gstRate: { type: Number, default: 18 },
  notes: { type: String, default: '' },
}, { timestamps: true, strict: false });

partSchema.index({ partName: 'text', partNumber: 'text' });

module.exports = mongoose.model('Part', partSchema);
