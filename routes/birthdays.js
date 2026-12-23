// ════════════════════════════════════════════════════════════════════════════
// routes/birthdays.js — 🎂 जन्मदिन का पन्ना 🆕     server.js: app.use('/api/birthdays', require('./routes/birthdays'))
//   GET  /        सारे जन्मदिन (ग्राहक + नॉमिनी), जिनकी तारीख़ नहीं भरी, संदेश
//   POST /wish    { k, undo }          बधाई भेजी / ग़लती से दबा
//   POST /dob     { id, w:'c'|'n', dob }   असली जन्मदिन भरना (bill वाली DOB नहीं बदलती). भरा हुआ बदलना: मालिक
//   PUT  /msg     { cust, nom, jan1, offer }   संदेश — मालिक
// हिसाब: utils/birthday.js
// ════════════════════════════════════════════════════════════════════════════
const router = require('express').Router(), mongoose = require('mongoose');
const B = require('../utils/birthday'), H = require('../utils/homeData'), RD = require('../utils/reminderData'), Wish = require('../models/BirthdayWish'), Shop = require('../models/ShopSettings');
const fail = (http, m) => { throw Object.assign(new Error(m), { http }); };
const wrap = fn => async (req, res) => {
  try { const auth = req.auth || { role: 'admin', name: '' }, me = await H.meOf(auth); if (!me.can('customers')) fail(403, '🔒 ग्राहकों की जानकारी आपकी भूमिका में नहीं है।'); await fn(req, res, me, req.body || {}); }
  catch (e) { if (!e.http) console.error('[birthdays]', e.message); res.status(e.http || 500).json({ error: e.http ? e.message : 'सर्वर पर गड़बड़ी, थोड़ी देर बाद फिर करें।' }); }
};
const find = async k => (await B.people()).list.find(x => x.k === k);

router.get('/', wrap(async (_q, res, me) => res.json({ ...(await B.page()), owner: me.owner })));
router.post('/wish', wrap(async (_q, res, me, b) => {
  const x = await find(String(b.k || '')); if (!x) fail(404, 'यह नाम सूची में नहीं मिला। पेज ताज़ा करें।');
  const key = `${x.k}:${B.when(x.md).yy}`;
  if (b.undo) { const w = await Wish.findOne({ key }).lean(); if (w && !me.owner && w.by !== me.name) fail(403, `यह ${w.by || 'मालिक'} ने भेजी थी, वही वापस कर सकते हैं।`); await Wish.deleteOne({ key }); return res.json({ ok: true }); }
  let w = await Wish.findOne({ key }).lean();
  if (!w) w = await Wish.create({ key, name: x.name, by: me.owner ? 'मालिक' : me.name }).catch(() => Wish.findOne({ key }).lean());          // उसी पल दूसरे ने भेजी हो तो उसका नाम रहे
  res.json({ ok: true, by: w?.by || 'मालिक', at: w?.createdAt || new Date() });
}));
router.post('/dob', wrap(async (_q, res, me, b) => {
  const s = String(b.dob || ''), d = B.dateOf(s), id = String(b.id || ''), nom = b.w === 'n', f = nom ? 'wishNomDob' : 'wishDob';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !d || !d.y || s > RD.istToday()) fail(400, 'जन्म तारीख़ सही भरें।');
  if (!mongoose.isValidObjectId(id)) fail(400, 'ग्राहक नहीं पहचाना गया।');
  const L = [mongoose.models.Customer, mongoose.models.ServiceCustomer].filter(Boolean); let Model = null, c = null;
  for (const X of L) { c = await X.findById(id).lean(); if (c) { Model = X; break; } } if (!c) fail(404, 'यह ग्राहक नहीं मिला।');
  const had = c[f] || (nom ? '' : c.dob), was = B.dateOf(nom ? c[f] || c.nomineeName : had);
  if (!me.owner && was && (c[f] || was.md !== '01-01')) fail(403, '🔒 भरी हुई तारीख़ सिर्फ़ मालिक बदल सकते हैं।');
  await Model.updateOne({ _id: c._id }, { $set: { [f]: s, ...(!nom && !String(c.dob || '').trim() ? { dob: s, appFields: [...new Set([...(Array.isArray(c.appFields) ? c.appFields : []), 'dob'])] } : {})      /* appFields: Excel में ख़ाली हो तो भी import इसे न मिटाए */ } }, { strict: false });
  RD.clear(); res.json({ ok: true });
}));
router.put('/msg', wrap(async (_q, res, me, b) => {
  if (!me.owner) fail(403, '🔒 संदेश सिर्फ़ मालिक बदल सकते हैं।');
  const v = {}; for (const k of ['cust', 'nom', 'jan1', 'offer']) { const t = String(b[k] || '').replace(/\r/g, '').trim().slice(0, 800); if (t && t !== B.MSG[k]) v[k] = t; }
  for (const k of ['cust', 'nom']) if (v[k] && !v[k].includes('{नाम}')) fail(400, `${k === 'nom' ? 'नॉमिनी' : 'ग्राहक'} वाले संदेश में {नाम} रहने दें, नाम वहीं भरता है।`);
  await Shop.updateOne({ key: 'main' }, { $set: { birthday: v } }, { upsert: true }); res.json({ ok: true, msg: await B.messages() });
}));
module.exports = router;
