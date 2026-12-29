// models/OwnerBook.js — 💼 मालिक का अपना हिसाब: बैंक खाते, लोन, OD, पेंशन, और MD Automobile / फ़ाइनेंस ऐप से आए महीने के जोड़ 🆕
// एक ही record (key 'main'), कुछ KB. हिसाब utils/ownerBook.js में, पता routes/myBook.js में. सिर्फ़ मालिक.
const mongoose = require('mongoose');
const Any = mongoose.Schema.Types.Mixed;
const s = new mongoose.Schema({
  key:   { type: String, default: 'main', unique: true },
  acs:   { type: [Any], default: undefined },       // 🆕 { id, k:'sav'|'cur', bank, n:नाम, no:खाता नंबर, l4, ifsc, br:शाखा, of:'vp'|'md'|'me', jt:1 = जॉइंट }. ख़ाली हो तो utils/ownerAcs.js वाले चार
  loans: { type: [Any], default: [] },              // { id, k:'emi'|'od', n:नाम, use:'biz'|'home'|'me', ac:किस खाते से, aid:उस खाते की id, no:लोन नंबर, ifsc, br, tot:कुल किस्त, emi, day, rate, left:मूलधन बाक़ी, at:किस दिन, src:'bank' = स्टेटमेंट से, amt:कुल लिया, from:पहली किस्त, end:बंद, lim, mi:महीने का ब्याज, l4:आख़िरी 4 अंक }
  pens:  { type: Any, default: null },              // { a:रक़म, day, from:'2024-04' }
  props: { type: [Any], default: undefined },       // 🆕 प्रॉपर्टी, FD, सोना, अपनी गाड़ी: { id, k:'land'|'home'|'shop'|'car'|'gold'|'fd'|'other', n:नाम, d:कब ली, p:कितने में, v:आज की क़ीमत, at:कब लिखी, note, lid:रजिस्ट्री वाली ज़मीन की पहचान }
  hand:  { type: Any, default: {} },                // { '2026-11': { md: 18000, fin: 9000 } } ऐप न जुड़ा हो तब हाथ से
  feed:  { type: Any, default: {} },                // { md: { at, err, name, now, m: { '2026-11': { sale, profit, finance… } } }, fin: {…} }
  link:  { type: Any, default: {}, select: false }, // { md: { u:सर्वर का पता, k:चाबी } } फ़ोन तक कभी नहीं जाता
  pick:  { type: String, default: 'auto' },         // EMI का ब्याज किस ऐप से: auto | fin | md | both
  sent:  { type: Any, default: {} },                // { emi, mon, pull, gstq, itr } सूचना दो बार न जाए
}, { timestamps: true, minimize: false });
module.exports = mongoose.models.OwnerBook || mongoose.model('OwnerBook', s);
