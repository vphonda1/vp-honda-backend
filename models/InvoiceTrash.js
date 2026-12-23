// models/InvoiceTrash.js — हटाए गए दोहरे bill, 60 दिन तक (फिर अपने आप साफ़ — जगह नहीं घिरती) 🆕
const mongoose = require('mongoose');

const s = new mongoose.Schema({
  batch: { type: String, index: true },                 // एक बार की सफ़ाई = एक batch ("वापस लाएँ" इसी से)
  why:   { type: String, default: '' },
  doc:   { type: mongoose.Schema.Types.Mixed },          // पूरा bill जैसा था
  at:    { type: Date, default: Date.now, expires: 60 * 24 * 3600 },
});

module.exports = mongoose.models.InvoiceTrash || mongoose.model('InvoiceTrash', s);
