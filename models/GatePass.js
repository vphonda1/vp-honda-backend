// models/GatePass.js — 🆕 🚪 गेट पास: एक बिक्री = एक गेट पास (routes/gatePass.js)
const mongoose = require('mongoose');
const s = { type: String, default: '' };
const schema = new mongoose.Schema({
  saleId: { type: String, unique: true }, no: { type: Number, unique: true },
  status: { type: String, default: 'issued', index: true },      // issued = बना, गाड़ी दुकान में · delivered = गाड़ी दे दी · cancelled = रद्द
  name: s, father: s, phone: s, model: s, color: s, chassisNo: s, engineNo: s, keyNo: s, invoiceNo: s, sNo: s, saleDate: s,
  issuedBy: s, issuedAt: Date, byOwner: { type: Boolean, default: false }, why: s,      // byOwner = कुछ बाक़ी था, मालिक ने मंज़ूरी दी (why = क्या बाक़ी था)
  givenBy: s, givenAt: Date, toName: s, toRel: s, km: s, note: s,
  mail: { type: mongoose.Schema.Types.Mixed, default: undefined },                       // { issued: ['नाम'], delivered: ['नाम'] } किस-किसको ईमेल गया
}, { timestamps: true });
schema.index({ createdAt: -1 });
module.exports = mongoose.models.GatePass || mongoose.model('GatePass', schema);
