// models/OwnerBook.js — 💼 मालिक का अपना हिसाब: लोन, OD, पेंशन, और MD Automobile / फ़ाइनेंस ऐप से आए महीने के जोड़ 🆕
// एक ही record (key 'main'), कुछ KB. हिसाब utils/ownerBook.js में, पता routes/myBook.js में. सिर्फ़ मालिक.
const mongoose = require('mongoose');
const Any = mongoose.Schema.Types.Mixed;
const s = new mongoose.Schema({
  key:   { type: String, default: 'main', unique: true },
  loans: { type: [Any], default: [] },              // { id, k:'emi'|'od', n:नाम, use:'biz'|'home'|'me', ac:किस खाते से, emi, day, rate, left:मूलधन बाक़ी, at:किस दिन, amt:कुल लिया, from:पहली किस्त, end:बंद, lim, mi:महीने का ब्याज, l4:आख़िरी 4 अंक }
  pens:  { type: Any, default: null },              // { a:रक़म, day, from:'2024-04' }
  hand:  { type: Any, default: {} },                // { '2026-11': { md: 18000, fin: 9000 } } ऐप न जुड़ा हो तब हाथ से
  feed:  { type: Any, default: {} },                // { md: { at, err, name, now, m: { '2026-11': { sale, profit, finance… } } }, fin: {…} }
  link:  { type: Any, default: {}, select: false }, // { md: { u:सर्वर का पता, k:चाबी } } फ़ोन तक कभी नहीं जाता
  pick:  { type: String, default: 'auto' },         // EMI का ब्याज किस ऐप से: auto | fin | md | both
  sent:  { type: Any, default: {} },                // { emi, mon, pull } सूचना दो बार न जाए
}, { timestamps: true, minimize: false });
module.exports = mongoose.models.OwnerBook || mongoose.model('OwnerBook', s);
