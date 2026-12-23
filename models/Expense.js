// models/Expense.js — 🆕 🧾 दुकान / मकान के ख़र्च (बिजली, मेंटेनेंस, पानी…) — वेतन और किराये से अलग
const mongoose = require('mongoose');

const CATS = ['electricity', 'maintenance', 'water', 'internet', 'repair', 'cleaning', 'security', 'tea', 'stationery', 'tax', 'other'];
const expenseSchema = new mongoose.Schema({
  category: { type: String, required: true, enum: CATS },
  label:    { type: String, default: '' },               // "अन्य" में अपना नाम
  place:    { type: String, default: '' },               // किस जगह का — किराये वाला खाता या "दुकान / शोरूम"
  amount:   { type: Number, required: true },
  date:     { type: String, required: true },            // YYYY-MM-DD कब दिया
  month:    { type: String, required: true, index: true },   // YYYY-MM किस महीने का
  mode:     { type: String, default: 'CASH' },
  billNo:   { type: String, default: '' },
  notes:    { type: String, default: '' },
  cancelled:{ type: Boolean, default: false },           // हटाया — रिकॉर्ड में रहे, हिसाब में नहीं
}, { timestamps: true });

const M = mongoose.models.Expense || mongoose.model('Expense', expenseSchema);
M.CATS = CATS;
module.exports = M;
