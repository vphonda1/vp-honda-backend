// models/MsgCamp.js — 📣 🆕 एक साथ बहुत लोगों को भेजा जाने वाला संदेश (त्योहार, ऑफ़र, सूचना). 400 दिन बाद अपने-आप हटता है
const mongoose = require('mongoose');
const s = new mongoose.Schema({
  key:   { type: String, unique: true, sparse: true },    // त्योहार: fest:diwali:2027 — एक त्योहार का दो बार न बने
  title: { type: String, default: '' },
  tpl:   { type: String, default: '' },
  subj:  { type: String, default: '' },
  text:  { type: String, default: '' },           // ईमेल और WhatsApp का संदेश
  vars:  { type: mongoose.Schema.Types.Mixed, default: undefined },      // { त्योहार, ऑफ़र }
  ch:    { type: [String], default: [] },         // email, sms
  state: { type: String, default: 'run', index: true },   // run | pause | stop | done
  at:    { type: Number, default: 0 },            // कब से (ms)
  note:  { type: String, default: '' },           // क्यों रुका है
  by:    { type: String, default: '' },
  // एक आदमी: { p, e, n, v: गाड़ी, r: गाड़ी नंबर, st: w बाक़ी | s गया | f नहीं गया | m WhatsApp से भेजना है | h WhatsApp से भेज दिया | x छोड़ा, why }
  list:  { type: [mongoose.Schema.Types.Mixed], default: [] },
}, { timestamps: true });
s.index({ createdAt: 1 }, { expireAfterSeconds: 400 * 86400 });
module.exports = mongoose.models.MsgCamp || mongoose.model('MsgCamp', s);
