// ════════════════════════════════════════════════════════════════════════════
// models/StockChallan.js — 🆕 Excel की "Challan" sheet की हर पंक्ति (गाड़ियाँ आईं)
// ════════════════════════════════════════════════════════════════════════════
// Challan sheet में चेसिस नंबर नहीं होते — सिर्फ़ तारीख़, PI No, DESCRIPTION
// (जैसे "YAKUZA RUBIE 60V"), QTY और दाम. इसलिए स्टॉक मॉडल-वार गिना जाता है:
//     स्टॉक = Challan में आईं (QTY का जोड़) − Vehicle Sales में बिकीं
// • key = तारीख़|PI No|S NO|DESCRIPTION — वही file दोबारा import करें तो
//   पंक्ति दोबारा नहीं जुड़ती, सिर्फ़ अपडेट होती है
// • modelKey = मॉडल का छोटा नाम ("RUBIE"), बिक्री से इसी से मिलान होता है
// ════════════════════════════════════════════════════════════════════════════
const mongoose = require('mongoose');

const stockChallanSchema = new mongoose.Schema({
  key:         { type: String, required: true, unique: true },
  date:        { type: String, default: '' },        // YYYY-MM-DD
  piNo:        { type: String, default: '' },
  sNo:         { type: String, default: '' },
  description: { type: String, default: '' },        // Excel में जैसा लिखा
  model:       { type: String, default: '' },        // पहचाना गया मॉडल: "RUBIE"
  modelKey:    { type: String, default: '', index: true },
  variant:     { type: String, default: '' },        // "60V", "72V 43AH", "W/O BATTERY CHARGER"
  qty:         { type: Number, default: 0 },
  unitPrice:   { type: Number, default: 0 },
  total:       { type: Number, default: 0 },         // GD TOTAL (टैक्स सहित)
  margin:      { type: Number, default: 0 },
  importFile:  { type: String, default: '' },
}, { timestamps: true });

module.exports = mongoose.models.StockChallan || mongoose.model('StockChallan', stockChallanSchema);
