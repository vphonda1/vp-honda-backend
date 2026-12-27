// models/GstFiling.js — 🔍 CA ने जो GST return भरा उसका पढ़ा हुआ हिसाब (असली file नहीं रखते, सिर्फ़ उसके आँकड़े: कुछ KB) 🆕
// kind: r1 = GSTR-1 · r3b = GSTR-3B · r2b = GSTR-2B · reg = CA की अपनी bill सूची · other = MD Automobile ऐप का हिसाब · void = रद्द हुआ bill नंबर
//       साल वाले (q = 'FY2026'): bank = बैंक स्टेटमेंट के जोड़ · oyear = MD Automobile का साल का हिसाब · itr = हाथ से भरी बातें
const mongoose = require('mongoose');
const s = new mongoose.Schema({
  key:  { type: String, unique: true },            // तिमाही|kind|महीना : वही file दोबारा डालें तो पुरानी की जगह
  q:    { type: String, index: true },             // 2026-4 = अक्टूबर से दिसंबर 2026
  kind: { type: String }, fp: { type: String, default: '' }, name: { type: String, default: '' },
  data: { type: mongoose.Schema.Types.Mixed, default: {} },
}, { timestamps: true, minimize: false });
module.exports = mongoose.models.GstFiling || mongoose.model('GstFiling', s);
