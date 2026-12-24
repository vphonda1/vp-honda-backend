// models/ErrorLog.js — 🩺 कहाँ क्या टूटा (Reports पेज पर दिखता है). एक जैसी गड़बड़ी एक ही पंक्ति में गिनी जाती है; 14 दिन बाद अपने-आप मिटती है.
const mongoose = require('mongoose');
const s = new mongoose.Schema({
  key:   { type: String, unique: true },
  kind:  { type: String, default: 'server' },      // server = सर्वर पर · page = फ़ोन पर पेज टूटा
  where: { type: String, default: '' },            // POST /api/… या /parts
  msg:   { type: String, default: '' },
  who:   { type: String, default: '' },            // आख़िरी बार किसके साथ
  ver:   { type: String, default: '' },            // 🆕 आख़िरी बार किस version में (फ़ोन का या सर्वर का)
  n:     { type: Number, default: 0 },
  first: { type: Date, default: Date.now },
  last:  { type: Date, default: Date.now, expires: 14 * 86400 },
});
module.exports = mongoose.models.ErrorLog || mongoose.model('ErrorLog', s);
