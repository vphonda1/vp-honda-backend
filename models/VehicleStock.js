// ════════════════════════════════════════════════════════════════════════════
// models/VehicleStock.js — 🆕 नई गाड़ियों का स्टॉक (Excel की "Challan" sheet से)
// ════════════════════════════════════════════════════════════════════════════
// • हर गाड़ी = एक record, पहचान = चेसिस नंबर (unique)
// • Challan Excel दोबारा import करें → वही गाड़ी नई नहीं बनती, सिर्फ़ ब्योरा अपडेट
// • जैसे ही उसी चेसिस (या इंजन) नंबर का ग्राहक Vehicle Sales में आता है,
//   गाड़ी अपने-आप "बिक गई" हो जाती है और स्टॉक से हट जाती है
// • बिकी गाड़ी का record इतिहास के लिए रहता है (≈300 bytes) — चाहें तो हटा सकते हैं
// ════════════════════════════════════════════════════════════════════════════
const mongoose = require('mongoose');

const vehicleStockSchema = new mongoose.Schema({
  chassisNo:   { type: String, required: true, unique: true },   // साफ़ किया हुआ: बड़े अक्षर, बिना space
  engineNo:    { type: String, default: '', index: true },
  model:       { type: String, default: '' },
  variant:     { type: String, default: '' },
  color:       { type: String, default: '' },
  modelCode:   { type: String, default: '' },
  keyNo:       { type: String, default: '' },
  batteryNo:   { type: String, default: '' },
  challanNo:   { type: String, default: '' },
  challanDate: { type: String, default: '' },                     // YYYY-MM-DD
  price:       { type: Number, default: 0 },                       // EX SH
  margin:      { type: Number, default: 0 },                       // 🆕 Margine: सुराना का दिया (सिर्फ़ मालिक को दिखता है)
  notes:       { type: String, default: '' },

  status:      { type: String, default: 'in_stock', index: true }, // in_stock | sold
  soldAt:      { type: String, default: '' },                      // YYYY-MM-DD (बिक्री की तारीख़)
  soldTo:      { type: String, default: '' },                      // ग्राहक का नाम
  customerId:  { type: String, default: '' },
  soldBy:      { type: String, default: '' },                      // auto (बिक्री से मिला) | manual

  importFile:  { type: String, default: '' },
  importedAt:  { type: String, default: '' },
}, { timestamps: true });

vehicleStockSchema.index({ status: 1, model: 1 });

module.exports = mongoose.models.VehicleStock || mongoose.model('VehicleStock', vehicleStockSchema);
