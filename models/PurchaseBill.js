// models/PurchaseBill.js — 🧾 सामान और ख़र्च के पक्के बिल: सप्लायर, नंबर, तारीख़, रक़म, GST 🆕
// बिल की असली फ़ोटो / PDF models/OwnerFile.js में (kind 'pbill'), यहाँ सिर्फ़ उसकी id. हिसाब और मिलान utils/purchaseBills.js में, पता routes/myBook.js में. सिर्फ़ मालिक.
const mongoose = require('mongoose');
const s = new mongoose.Schema({
  key:   { type: String, unique: true },             // साल | सप्लायर | नंबर : वही बिल दो बार न चढ़े
  d:     { type: String, index: true },              // बिल पर छपी तारीख़ YYYY-MM-DD
  kind:  { type: String, default: 'parts' },         // parts | acc | cost (दुकान का ख़र्च) | asset (मशीन, औज़ार, board: दुकान का पक्का सामान)
  pro:   { type: String, default: '' },              // 'perf' Performa · 'quote' Quotation: पक्का बिल नहीं, किसी जोड़ में नहीं गिनते
  nc:    { type: Number, default: 0 },               // 1 = इस पर GST की छूट नहीं लेनी (tiles, सीमेंट, खाना, निजी)
  sup:   { type: String, default: '' }, gstin: { type: String, default: '' }, no: { type: String, default: '' },
  t:     { type: Number, default: 0 }, g: { type: Number, default: 0 }, v: { type: Number, default: 0 },      // बिना GST, GST, कुल (बिल पर छपी आख़िरी रक़म)
  ro:    { type: Number, default: 0 },               // Round Off: v − (t + g), 9242.78 → 9243 तो 0.22
  own:   { type: Number, default: -1 },              // बिल पर V P HONDA का GSTIN: 1 है, 0 नहीं, -1 देखा नहीं
  lines: { type: [mongoose.Schema.Types.Mixed], default: undefined },      // { c, n, h, m, q, t, g, v } एक-एक सामान, पढ़ा गया हो तो
  file:  { type: String, default: '' }, how: { type: String, default: 'hand' }, irn: { type: String, default: '' },
  to:    { type: [String], default: undefined },     // मालिक ने ख़ुद जोड़ा: Excel की ख़रीद की पंक्तियाँ
  grp:   { type: String, default: '' },              // इसी बिल से stock में चढ़ाया (StockEntry.group)
  note:  { type: String, default: '' },
}, { timestamps: true });
module.exports = mongoose.models.PurchaseBill || mongoose.model('PurchaseBill', s);
