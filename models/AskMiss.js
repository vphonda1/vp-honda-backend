// models/AskMiss.js — 🆕 🔍 सहायक से पूछे वे सवाल जिनका ठीक जवाब नहीं मिला (मदद पेज पर मालिक को दिखते हैं). 90 दिन बाद अपने-आप मिटते हैं
const mongoose = require('mongoose');
const s = new mongoose.Schema({
  key:  { type: String, unique: true },
  q:    { type: String, default: '' },
  kind: { type: String, default: 'miss' },      // miss = कुछ नहीं मिला · bad = "यह जवाब नहीं चाहिए था" दबाया
  who:  { type: String, default: '' },
  n:    { type: Number, default: 0 },
  last: { type: Date, default: Date.now, expires: 90 * 86400 },
});
module.exports = mongoose.models.AskMiss || mongoose.model('AskMiss', s);
