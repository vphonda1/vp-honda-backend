// models/SuranaBook.js — 🤝 सुराना मिलान 🆕
//   kind 'stmt' = सुराना का Statement (आख़िरी 8 file) · 'led' = अपनी Ledger sheet (आख़िरी 2) · 'state' = मिलान का नतीजा, निशान (एक ही) · 'links' = बाक़ी पेजों के लिए छोटी सूची (एक ही)
//   zip = file की पंक्तियाँ gzip में दबी हुई (क़रीब 25–40 KB), ताकि database में जगह कम लगे
const mongoose = require('mongoose');
const S = new mongoose.Schema({
  kind: { type: String, index: true }, name: String, hash: String, at: Date, a: String, z: String, n: Number, info: Object, zip: Buffer,
  sum: Object, probs: Array, prev: Object, marks: Object, led: String, stm: String, links: Object, cfg: Object,
}, { timestamps: true, minimize: false });
module.exports = mongoose.models.SuranaBook || mongoose.model('SuranaBook', S, 'suranabooks');
