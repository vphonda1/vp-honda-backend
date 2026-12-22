// models/SalaryEntity.js — Unified staff & rent entity with replacement tracking
const mongoose = require('mongoose');

const salaryEntitySchema = new mongoose.Schema({
  name:          { type: String, required: true, unique: true },
  type:          { type: String, enum: ['staff', 'rent'], required: true },   // 'staff' or 'rent' (house)
  monthlyAmount: { type: Number, default: 0 },                                 // monthly salary or rent
  startDate:     { type: String, required: true },                             // YYYY-MM-DD when hired/started
  endDate:       { type: String, default: null },                              // YYYY-MM-DD when ended (null = active)
  active:        { type: Boolean, default: true },
  replacedBy:    { type: String, default: null },                              // name of next entity
  replaces:      { type: String, default: null },                              // name of previous entity
  photo:         { type: String, default: '' },                                // base64 image or URL
  notes:         { type: String, default: '' },

  // 🆕 वेतन का इतिहास — हर बदलाव "किस तारीख़ (वेतन-महीने) से" लागू. पुराने महीने
  //     पुराने वेतन से ही गिने जाते हैं; ख़ाली हो तो हर महीना monthlyAmount से.
  salaryHistory: [{ amount: { type: Number, default: 0 }, from: { type: String, default: '' }, note: { type: String, default: '' }, at: { type: String, default: '' } }],
  // 🆕 बिना-वेतन छुट्टी — { 'YYYY-MM-DD' (वेतन-महीने की शुरुआत): दिन }
  leaves:        { type: Object, default: {} },
  // 🆕 वेतन ढाँचा: { basic, da, hra, other (₹), pf:bool, esi:bool, pt:'auto'|'off', pan, uan, esic, at }
  structure:     { type: Object, default: null },
  // 🆕 हटाया हुआ (कहीं नहीं दिखता, पर पुराना हिसाब/भुगतान सुरक्षित)
  hidden:        { type: Boolean, default: false },
  phone:         { type: String, default: '' },
  staffRef:      { type: String, default: '' },     // Staff (login) सूची का id — हाज़िरी मिलाने के लिए
}, { timestamps: true, minimize: false });

module.exports = mongoose.model('SalaryEntity', salaryEntitySchema);