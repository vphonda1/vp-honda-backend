// ════════════════════════════════════════════════════════════════════════════
// models/RtoRecord.js — गाड़ी का RTO (registration) बाक़ी / हो गया 🆕
// स्रोत: Veh_Details Excel की "RTO" sheet (S No, Name, Veh, RTO No, Date of RTO,
// Insu Date …) — "📥 इंपोर्ट केंद्र" से. app में "✅ RTO हो गया" भी दर्ज होता है.
// नियम: insurance की तारीख़ से 7 दिन में RTO ज़रूरी (उसके बाद पेनल्टी);
//        3वें दिन से रोज़ याद दिलाना — "अभी X दिन बाक़ी".
// ════════════════════════════════════════════════════════════════════════════
const mongoose = require('mongoose');

const rtoSchema = new mongoose.Schema({
  key:       { type: String, required: true, unique: true },   // S No (बड़े अक्षर) या नाम|मॉडल
  sNo:       { type: String, default: '' },
  name:      { type: String, default: '' },
  father:    { type: String, default: '' },
  phone:     { type: String, default: '' },
  model:     { type: String, default: '' },
  color:     { type: String, default: '' },
  chassisNo: { type: String, default: '' },
  finance:   { type: String, default: '' },
  rtoAmount: { type: Number, default: 0 },
  regNo:     { type: String, default: '' },        // RTO No (गाड़ी नंबर)
  rtoDate:   { type: String, default: '' },        // Date of RTO (YYYY-MM-DD) — भरी = RTO हो गया
  insDate:   { type: String, default: '' },        // Insu Date
  saleDate:  { type: String, default: '' },        // cost_detl की तारीख़ (insurance की तारीख़ ग़लत/ख़ाली हो तो)
  doneInApp: { type: Boolean, default: false },    // app में "✅ हो गया" दबाया
  doneBy:    { type: String, default: '' },
  doneAt:    { type: String, default: '' },
  note:      { type: String, default: '' },
  source:    { type: String, default: 'excel' },
  customerId:{ type: String, default: '', index: true },     // 🆕 बिक्री फ़ॉर्म वाला ग्राहक
}, { timestamps: true });

rtoSchema.index({ rtoDate: 1 });

module.exports = mongoose.models.RtoRecord || mongoose.model('RtoRecord', rtoSchema);
