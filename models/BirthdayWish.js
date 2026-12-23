// models/BirthdayWish.js — 🎂 🆕 किसे किस साल बधाई भेजी (एक जन्मदिन = एक पंक्ति). 400 दिन बाद अपने-आप हटती है
const mongoose = require('mongoose');
const s = new mongoose.Schema({
  key:  { type: String, unique: true },          // c:<ग्राहक id>:2026 | n:<ग्राहक id>:2026 (n = नॉमिनी)
  name: { type: String, default: '' },
  by:   { type: String, default: '' },
}, { timestamps: true });
s.index({ createdAt: 1 }, { expireAfterSeconds: 400 * 86400 });
module.exports = mongoose.models.BirthdayWish || mongoose.model('BirthdayWish', s);
