// models/MsgLog.js — 📨 🆕 ग्राहक को कौन सा संदेश कब, किस रास्ते गया (एक संदेश = एक पंक्ति). 400 दिन बाद अपने-आप हटती है
// key अनोखी है: एक ही बात का संदेश उसी रास्ते दोबारा नहीं जा सकता, चाहे सर्वर बीच में बंद होकर चालू हो.
const mongoose = require('mongoose');
const s = new mongoose.Schema({
  key:  { type: String, unique: true },           // svc:<रिमाइंडर>:<तारीख़>|email  ·  camp:<id>:<नंबर>|sms
  k:    { type: String, default: '', index: true },      // वही key, रास्ते के बिना
  ch:   { type: String, default: '' },            // email | sms | wa | no (मालिक ने रोका)
  kind: { type: String, default: 'one' },         // auto | camp | one
  tpl:  { type: String, default: '' },
  p:    { type: String, default: '', index: true },
  n:    { type: String, default: '' },
  to:   { type: String, default: '' },            // ईमेल पता (SMS / WhatsApp में ख़ाली, नंबर p में)
  ok:   { type: Boolean, default: null },         // null = जा रहा है
  why:  { type: String, default: undefined },
  temp: { type: Boolean, default: undefined },    // नेट या सीमा की वजह से रुका: फिर कोशिश होगी
  try:  { type: Number, default: 1 },
  sms:  { type: Number, default: undefined },     // SMS के कितने हिस्से लगे
  by:   { type: String, default: '' },
}, { timestamps: true });
s.index({ createdAt: 1 }, { expireAfterSeconds: 400 * 86400 });
module.exports = mongoose.models.MsgLog || mongoose.model('MsgLog', s);
