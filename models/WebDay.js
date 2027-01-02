// models/WebDay.js — 🌐 website का एक दिन: कितने लोग, कौन-सा पन्ना, कितनों ने फ़ोन / WhatsApp दबाया 🆕
// एक दिन = एक छोटा record. किसी का नाम, नंबर या IP इसमें कभी नहीं.
const mongoose = require('mongoose');
const s = new mongoose.Schema({
  day:    { type: String, unique: true },                          // 2027-01-02 (भारत का दिन)
  people: { type: Number, default: 0 },                            // उस दिन पहली बार खोला
  views:  { type: Number, default: 0 },                            // कुल पन्ने
  call:   { type: Number, default: 0 },
  wa:     { type: Number, default: 0 },
  ask:    { type: Number, default: 0 },                            // form भरे
  pages:  { type: mongoose.Schema.Types.Mixed, default: {} },      // { home: 12, 'activa-110': 7 }
}, { timestamps: false, minimize: true });
module.exports = mongoose.models.WebDay || mongoose.model('WebDay', s);
