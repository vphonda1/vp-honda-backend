// utils/insBook.js — 🆕 🛡️ Excel की Insurence sheet → हर ग्राहक की बिक्री (तारीख़, जमा, Pay Out, नोट; कंपनी और policy नंबर भी, अगर sheet में कॉलम हों)
// • ग्राहक S No और नाम दोनों से मिलता है. न मिले तो छोड़कर नाम बताते हैं, अंदाज़े से किसी और में नहीं भरते.
// • Excel में ख़ाली खाना ऐप में भरा हुआ नहीं मिटाता. तारीख़ बदली तो RTO के 7 दिन और बीमे की याद भी उसी से.
// • प्रीमियम: ग्राहक से जो लिया (cost_detl) वही रहता है, सिर्फ़ ख़ाली हो तो यहाँ से. sheet का प्रीमियम आज की Rate List उठाता है, इसलिए पुरानी बिक्री में अलग आता है.
const Customer = require('../models/Customer'), Rto = require('../models/RtoRecord'), S = require('./saleSync');
const gap = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;

async function save(list) {
  const rows = (Array.isArray(list) ? list : []).slice(0, 5000).filter(r => r && r.sNo && r.name); if (!rows.length) throw Object.assign(new Error('Insurence sheet में कोई ग्राहक नहीं मिला।'), { http: 400 });
  const cust = await Customer.find({}).select('sNo customerName name chassisNo registrationNo insurance insDepo insPay insNote insCo insNo insDate appFields').lean(), by = new Map(), today = S.istToday();
  for (const c of cust) { const k = String(c.sNo || '').trim().toUpperCase(); if (k) by.set(k, [...(by.get(k) || []), c]); }
  const ops = [], miss = [], dated = []; let found = 0, same = 0;
  for (const r of rows) {
    const nk = S.nameKey(r.name), c = (by.get(String(r.sNo).trim().toUpperCase()) || []).find(x => S.nameKey(x.customerName || x.name) === nk);
    if (!c) { miss.push(String(r.name).trim().slice(0, 40)); continue; }
    found++; const set = {}, n = (f, v) => { v = Math.round((Number(v) || 0) * 100) / 100; if (v && v !== Number(c[f] || 0)) set[f] = v; }, t = (f, v, m) => { v = String(v ?? '').trim().slice(0, m); if (v && v !== String(c[f] || '')) set[f] = v; };
    n('insDepo', r.depo); n('insPay', r.pay); t('insNote', r.note, 60); t('insCo', r.co, 50); t('insNo', r.no, 40); if (!Number(c.insurance)) n('insurance', r.prem);
    const day = S.isDay(r.date) && r.date >= '2024-09-01' && r.date <= today ? r.date : ''; if (day) { dated.push([c, day]); if (day !== c.insDate) set.insDate = day; }
    if (Object.keys(set).length) ops.push({ updateOne: { filter: { _id: c._id }, update: { $set: set } } }); else same++;
  }
  for (let i = 0; i < ops.length; i += 500) await Customer.bulkWrite(ops.slice(i, i + 500), { ordered: false });

  // 🚗 RTO के 7 दिन और 🛡️ बीमा ख़त्म होने की याद, दोनों इसी तारीख़ से
  const M = require('mongoose').models.ServiceData, [rto, sd] = await Promise.all([Rto.find({}).select('key name insDate customerId').lean(), M ? M.find({}).select('regNo insuranceStartDate').lean() : []]);
  const rk = new Map(rto.map(x => [x.key, x])), rc = new Map(rto.filter(x => x.customerId).map(x => [String(x.customerId), x])), sk = new Map(sd.map(x => [x.regNo, x])), a = [], b = [];
  for (const [c, day] of dated) {
    const o = rk.get(`S:${String(c.sNo).trim().toUpperCase()}`), r = o && S.nameKey(o.name) === S.nameKey(c.customerName || c.name) ? o : rc.get(String(c._id));
    if (r && r.insDate !== day) a.push({ updateOne: { filter: { _id: r._id }, update: { $set: { insDate: day } } } });
    const s = sk.get(S.sdKeyOf(c)); if (s && s.insuranceStartDate !== day && (!S.isDay(s.insuranceStartDate) || gap(s.insuranceStartDate, day) < 300)) b.push({ updateOne: { filter: { _id: s._id }, update: { $set: { insuranceStartDate: day } } } });      // साल भर बाद वाली तारीख़ = renew, उसे नहीं छूते
  }
  if (a.length) await Rto.bulkWrite(a, { ordered: false }); if (b.length) await M.bulkWrite(b, { ordered: false });
  try { require('./reminderData').clear(); } catch { /* */ }
  return { found, updated: ops.length, same, miss: miss.slice(0, 30), missN: miss.length, rto: a.length };
}
module.exports = { save };
