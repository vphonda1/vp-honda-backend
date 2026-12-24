// ════════════════════════════════════════════════════════════════════════════
// utils/suranaLinks.js — 🤝 सुराना का मिलान बाक़ी पेजों पर 🆕
// ════════════════════════════════════════════════════════════════════════════
// मिलान सुराना पोर्टल (या इंपोर्ट केंद्र) पर बनता है और यहाँ छोटी सूची में रहता है (SuranaBook kind 'links').
//   list = जो नहीं मिला, हर एक bill / चालान / policy नंबर के साथ · cars = ग्राहक → चालान, कितने में आई · buys = ख़रीद की पंक्ति → सुराना का bill
// पढ़ने वाले: routes/surana.js (GET /open), routes/inventory.js (Parts, Accessories की sheet), utils/pageData.js (ग्राहक का पन्ना). सब सिर्फ़ मालिक के लिए.
// ════════════════════════════════════════════════════════════════════════════
const { keep } = require('./reminderData');
const load = () => keep('sura:links', async () => {
  const B = require('../models/SuranaBook'), [d, s] = await Promise.all([B.findOne({ kind: 'links' }).lean(), B.findOne({ kind: 'state' }).select('marks').lean()]); if (!d?.links) return null;
  const L = d.links, M = s?.marks || {};
  return { z: L.z, head: L.head, pft: L.pft || null, mod: L.mod || [], at: d.at, h: d.hash, list: (L.list || []).filter(r => M[r.k]?.st !== 'ok').map(r => ({ ...r, told: M[r.k]?.st === 'told' ? M[r.k].at : '' })), cars: new Map((L.cars || []).map(c => [c[0], { no: c[1], d: c[2], amt: c[3], vno: c[4], mg: c[5] || 0, ew: c[6] || 0, acc: c[7] || 0, pft: c[8] || 0 }])), buys: new Map((L.buys || []).map(b => [b[0], { no: b[1], d: b[2], st: b[3] }])) };
}).catch(() => null);
/** एक ग्राहक की गाड़ी: सुराना का चालान और उसमें कोई गड़बड़ी */
async function ofCustomer(id) { const L = await load(), c = L?.cars.get(String(id)); if (!c) return null; return { ...c, bad: L.list.filter(r => r.dept === 'veh' && (r.cust === String(id) || (c.no && r.nos.includes(c.no)))).map(r => ({ t: r.t, why: r.why, todo: r.todo, v: r.v, who: r.who, told: r.told })) }; }
module.exports = { load, ofCustomer };
