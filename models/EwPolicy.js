const mongoose = require('mongoose');

// ════════════════════════════════════════════════════════════════════════════
// EwPolicy — 🆕 🛡️ Extended Warranty की हर policy (सुराना से आई), और वह किस ग्राहक की है
//
//   v       पहचान: voucher के आख़िरी 10 अक्षर (MP01000224S00920 → 0224S00920), sheet और Statement दोनों में यही मिलता है
//   x…      Excel की "EW 25" sheet में क्या लिखा है      s…  सुराना के Statement में क्या लिखा है
//   custId  ऐप में किस ग्राहक को दी (how: hand = हाथ से, sug = सुझाव मान लिया). ख़ाली हो तो ऐप नाम से मिलाता है, नहीं तो सुझाव देता है
// v = '_meta': महीने का जोड़ (sheet वाला), छूट, Statement कब तक का है
// नियम: utils/ewBook.js
// ════════════════════════════════════════════════════════════════════════════
const schema = new mongoose.Schema({
  v:      { type: String, unique: true },
  no:     { type: String, default: '' },
  d:      { type: String, default: '' },          // YYYY-MM-DD
  amt:    { type: Number, default: 0 },
  inX:    { type: Boolean, default: false }, xName: { type: String, default: '' }, xRow: { type: Number, default: 0 }, xD: { type: String, default: '' }, xAmt: { type: Number, default: 0 },
  inS:    { type: Boolean, default: false }, sName: { type: String, default: '' }, sD: { type: String, default: '' }, sAmt: { type: Number, default: 0 },
  custId: { type: String, default: '' }, how: { type: String, default: '' }, by: { type: String, default: '' }, at: { type: String, default: '' },
  meta:   { type: mongoose.Schema.Types.Mixed },
}, { timestamps: true });

module.exports = mongoose.models.EwPolicy || mongoose.model('EwPolicy', schema);
