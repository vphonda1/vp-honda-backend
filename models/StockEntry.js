const mongoose = require('mongoose');

// ════════════════════════════════════════════════════════════════════════════
// StockEntry — 🆕 🔩 Parts और 🎁 Accessories का आना / निकलना (हर पंक्ति एक record)
//
// खाने वही जो Excel की "Parts" और "AcS_SUR" sheet में हैं.
//   source 'app'   = ऐप के फ़ॉर्म से        source 'excel' = Excel import से
//   added          = इस पंक्ति से stock में सचमुच कितना जुड़ा (0 = सिर्फ़ रिकॉर्ड)
//   inExcel        = यह ख़रीद Excel में भी लिखी जा चुकी (तब P&L में दोबारा नहीं जुड़ती)
// नियम: utils/stockEntry.js
// ════════════════════════════════════════════════════════════════════════════
const schema = new mongoose.Schema({
  group:     { type: String, index: true },          // एक bill / एक बार की entry
  kind:      { type: String, default: 'parts' },     // parts | acc
  dir:       { type: String, default: 'in' },        // in = आया · out = बिना bill निकला
  date:      { type: String, index: true },          // YYYY-MM-DD
  supplier:  { type: String, default: '' },
  sheet:     { type: String },                       // 🆕 Excel की कौन-सी sheet: Parts | RAJ | Akash | AcS_SUR | AcS SAHU
  billNo:    { type: String, default: '' },
  partId:    { type: String, default: '' },
  code:      { type: String, default: '' },
  name:      { type: String, default: '' },
  hsn:       { type: String, default: '' },
  mrp:       { type: Number, default: 0 },
  unitPrice: { type: Number, default: 0 },
  qty:       { type: Number, default: 0 },
  uom:       { type: String, default: '' },
  discPct:   { type: Number, default: 0 },
  discAmt:   { type: Number, default: 0 },
  taxable:   { type: Number, default: 0 },
  gstRate:   { type: Number, default: 0 },           // SGST + CGST
  gst:       { type: Number, default: 0 },
  total:     { type: Number, default: 0 },
  remark:    { type: String, default: '' },
  source:    { type: String, default: 'app' },
  inExcel:   { type: Boolean, default: false },
  xKey:      { type: String, default: '' },          // Excel की पंक्ति की पहचान
  added:     { type: Number, default: 0 },
  by:        { type: String, default: '' },
  undone:    { type: Boolean, default: false },
}, { timestamps: true });

module.exports = mongoose.models.StockEntry || mongoose.model('StockEntry', schema);
