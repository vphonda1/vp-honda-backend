// models/ServiceRecord.js — 📗 Excel की "Record" sheet: कौन-सी गाड़ी, कौन-सी सर्विस, कितने KM पर 🆕
// हर import पर पूरी सूची बदलती है (Excel ही असली है). इस्तेमाल: utils/reminderSender.js (सर्विस की किताब)
const mongoose = require('mongoose');
const s = new mongoose.Schema({
  key:     { type: String, unique: true },
  inv:     { type: String, default: '' },      // Record में लिखा bill नंबर
  date:    { type: String, index: true },      // YYYY-MM-DD — सर्विस की असली तारीख़
  name:    { type: String, default: '' }, phone: { type: String, default: '' }, regNo: { type: String, default: '' }, vehicle: { type: String, default: '' },
  km:      { type: Number, default: 0 }, n: { type: Number, default: 0 },     // n = 1st, 2nd, 3rd…
  type:    { type: String, default: '' }, dealer: { type: String, default: '' },
}, { timestamps: true });
module.exports = mongoose.models.ServiceRecord || mongoose.model('ServiceRecord', s);
