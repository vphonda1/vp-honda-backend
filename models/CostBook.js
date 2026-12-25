// models/CostBook.js — 🆕 🧾 Excel की Gift_other, Expense और Sallery sheet, एक ही record में (हल्का: पूरी सूची एक बार में खुलती है)
const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  key: { type: String, default: 'main', unique: true },
  rows: { type: [mongoose.Schema.Types.Mixed], default: [] },     // { k:'gift|pay|other', m:'2026-09', d:'2026-09-17', n:नाम, a:रक़म, t:नोट, c:'staff|rent|home', x:पंक्ति, s:1 = सिर्फ़ जोड़ मिला }
  sums: { type: mongoose.Schema.Types.Mixed, default: {} },       // { '2026-09': { gift, pay, other } } असली जोड़ (एक-एक पंक्ति से)
  diffs: { type: [mongoose.Schema.Types.Mixed], default: [] },    // { m, k, xl, real } जहाँ Excel का अपना जोड़ ग़लत है
  cap: { type: [mongoose.Schema.Types.Mixed], default: [] },      // [[पहचान, 1|0]] मालिक ने चुना: एक बार का पक्का सामान है या नहीं (utils/trueProfit.js)
  file: { type: String, default: '' }, at: { type: String, default: '' },
}, { timestamps: true, minimize: false });
module.exports = mongoose.models.CostBook || mongoose.model('CostBook', schema);
