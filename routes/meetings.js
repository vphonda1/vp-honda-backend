// ════════════════════════════════════════════════════════════════════════════
// routes/meetings.js — 🎥 वीडियो मीटिंग 🆕      server.js: app.use('/api/meetings', require('./routes/meetings'))
// ════════════════════════════════════════════════════════════════════════════
// वीडियो Google Meet (या Jitsi) में चलता है; ऐप बुलाता है, याद दिलाता है और लिखता है कि कौन कब जुड़ा.
//   GET  /              चालू, आने वाली, पुरानी (स्टाफ़: सिर्फ़ जिनमें बुलाए गए), स्टाफ़ सूची, दुकान का link
//   POST /              { title, at|'' = अभी, who:[ids], link }     link ख़ाली → दुकान का पक्का link, वह भी नहीं → Jitsi
//   POST /:id/join      जुड़े (समय दर्ज) · POST /:id/remind  जो नहीं आए उन्हें फिर सूचना
//   POST /:id/end       { note } · POST /:id/off  रद्द      — बुलाने वाला या मालिक
//   PUT  /link          { link }   दुकान का पक्का link — मालिक
//   nudge()             15 मिनट पहले याद; 3 घंटे बाद अपने-आप ख़त्म (routes/reminderPush.js हर 10 मिनट)
// ════════════════════════════════════════════════════════════════════════════
const router = require('express').Router(), mongoose = require('mongoose'), crypto = require('crypto');
const Meeting = require('../models/Meeting'), Shop = require('../models/ShopSettings'), N = require('../utils/notify');

const fail = (http, m) => { throw Object.assign(new Error(m), { http }); };
const wrap = fn => async (req, res) => {
  try { const a = req.auth || { role: 'admin' }, me = a.role === 'admin' ? { id: 'admin-1', name: 'मालिक', owner: true } : { id: String(a.staffId || ''), name: a.name || '', owner: false }; await fn(req, res, me, req.body || {}); }
  catch (e) { if (!e.http) console.error('[meetings]', e.message); res.status(e.http || 500).json({ error: e.http ? e.message : 'सर्वर पर गड़बड़ी, थोड़ी देर बाद फिर करें।' }); }
};
const hm = d => new Date(+new Date(d) + 330 * 60000).toISOString().slice(11, 16), dayOf = d => new Date(+new Date(d) + 330 * 60000).toISOString().slice(0, 10);
const clock = d => { const [h, m] = hm(d).split(':').map(Number); return `${h < 12 ? 'सुबह' : h < 16 ? 'दोपहर' : h < 20 ? 'शाम' : 'रात'} ${h % 12 || 12}:${String(m).padStart(2, '0')}`; };
const MON = ['जन', 'फ़र', 'मार्च', 'अप्रै', 'मई', 'जून', 'जुला', 'अग', 'सित', 'अक्टू', 'नव', 'दिस'], whenT = d => { const x = dayOf(d), t = dayOf(Date.now()), k = Math.round((Date.parse(x) - Date.parse(t)) / 864e5); return `${k === 0 ? 'आज' : k === 1 ? 'कल' : `${+x.slice(8)} ${MON[+x.slice(5, 7) - 1]}`} ${clock(d)}`; };
/** सिर्फ़ जाने-पहचाने वीडियो वाले पते — कोई और link स्टाफ़ के फ़ोन पर न जाए */
function cleanLink(v) {
  let s = String(v || '').trim(); if (!s) return '';
  const code = /(?:^|\/|\s)([a-z]{3}-[a-z]{4}-[a-z]{3})(?=$|[\s?/])/i.exec(s); if (code && !/https?:\/\/(?!meet\.google\.com)/i.test(s)) return `https://meet.google.com/${code[1].toLowerCase()}`;
  s = (/https?:\/\/\S+/i.exec(s) || [`https://${s}`])[0];
  try { const u = new URL(s); if (u.protocol === 'https:' && u.pathname.length > 1 && /(^|\.)(meet\.jit\.si|zoom\.us|teams\.microsoft\.com|teams\.live\.com)$/i.test(u.hostname)) return u.href.slice(0, 400); } catch { /* */ }
  return null;
}
const staff = async () => { const S = mongoose.models.Staff; return S ? (await S.find({ active: { $ne: false } }).select('staffId name position phone').lean()).filter(s => String(s.name || '').trim()).map(s => ({ id: String(s.staffId ?? s._id), name: s.name, pos: s.position || '', ph: String(s.phone || '').replace(/\D/g, '').slice(-10) })) : []; };
const mine = (m, me) => me.owner || m.by?.id === me.id, inIt = (m, me) => mine(m, me) || (m.who || []).some(w => w.id === me.id);
const out = (m, me) => ({ id: String(m._id), title: m.title, link: m.link, by: m.by?.name || '', at: m.at, st: m.status, mine: mine(m, me), note: m.note || '', endAt: m.endAt || null, who: (m.who || []).map(w => ({ id: w.id, name: w.name, at: w.at || null })), joined: !!(m.who || []).find(w => w.id === me.id)?.at });
async function get(req, me, own) { if (!mongoose.isValidObjectId(req.params.id)) fail(404, 'मीटिंग नहीं मिली।'); const m = await Meeting.findById(req.params.id).lean(); if (!m || !inIt(m, me)) fail(404, 'यह मीटिंग नहीं मिली, या आप इसमें नहीं बुलाए गए।'); if (own && !mine(m, me)) fail(403, `🔒 यह ${m.by?.name || 'बुलाने वाला'} या मालिक ही कर सकते हैं।`); return m; }

router.get('/', wrap(async (_q, res, me) => {
  const q = me.owner ? {} : { $or: [{ 'by.id': me.id }, { 'who.id': me.id }] };
  const [now, old, st, ph, shop] = await Promise.all([Meeting.find({ ...q, status: { $in: ['set', 'live'] } }).sort({ at: 1 }).limit(40).lean(), Meeting.find({ ...q, status: 'done' }).sort({ at: -1 }).limit(20).lean(), staff(), N.phones(), Shop.findOne({ key: 'main' }).select('meetLink').lean()]);
  const list = st.filter(s => s.id !== me.id).map(s => ({ ...s, bell: ph.has(s.id), ...(me.owner ? {} : { ph: '' }) }));
  if (!me.owner) list.unshift({ id: 'admin-1', name: 'मालिक', pos: '', ph: '', bell: ph.has('admin-1') });
  res.json({ me: { id: me.id, owner: me.owner }, shop: shop?.meetLink || '', staff: list, now: now.map(m => out(m, me)), old: old.map(m => out(m, me)) });
}));
router.put('/link', wrap(async (_q, res, me, b) => {
  if (!me.owner) fail(403, '🔒 दुकान का link सिर्फ़ मालिक बदल सकते हैं।');
  const l = cleanLink(b.link); if (l === null) fail(400, 'यह वीडियो मीटिंग का link नहीं लगता। Google Meet का link ऐसा होता है: meet.google.com/abc-defg-hij');
  await Shop.updateOne({ key: 'main' }, { $set: { meetLink: l } }, { upsert: true }); res.json({ ok: true, shop: l });
}));
router.post('/', wrap(async (_q, res, me, b) => {
  const st = await staff(), all = [...st, { id: 'admin-1', name: 'मालिक' }], ids = [...new Set((Array.isArray(b.who) ? b.who : []).map(String))].filter(i => i !== me.id), who = all.filter(s => ids.includes(s.id)).map(s => ({ id: s.id, name: s.name }));
  if (!who.length) fail(400, 'कम से कम एक व्यक्ति चुनें।');
  const at = b.at ? new Date(b.at) : new Date(), live = !b.at || +at - Date.now() < 60000; if (Number.isNaN(+at)) fail(400, 'समय सही चुनें।'); if (b.at && +at < Date.now() - 5 * 60000) fail(400, 'यह समय निकल चुका है।'); if (+at > Date.now() + 90 * 864e5) fail(400, '90 दिन के अंदर की तारीख़ चुनें।');
  let link = cleanLink(b.link); if (link === null) fail(400, 'यह वीडियो मीटिंग का link नहीं लगता।');
  link = link || (await Shop.findOne({ key: 'main' }).select('meetLink').lean())?.meetLink || `https://meet.jit.si/VPHonda-${crypto.randomBytes(8).toString('hex')}`;
  const title = String(b.title || '').trim().slice(0, 80) || 'मीटिंग';
  const dup = await Meeting.findOne({ 'by.id': me.id, title, status: { $in: ['set', 'live'] }, createdAt: { $gte: new Date(Date.now() - 20000) } }).lean(); if (dup) return res.json({ ok: true, again: true, sent: 0, meeting: out(dup, me) });
  const m = await Meeting.create({ title, link, by: { id: me.id, name: me.name }, who, at, status: live ? 'live' : 'set', remind: live });
  const doc = m.toObject ? m.toObject() : m, sent = await N.push(who.map(w => w.id), live ? `🎥 ${me.name} मीटिंग में बुला रहे हैं` : `📅 मीटिंग: ${whenT(at)}`, live ? `${title} · अभी जुड़ें` : `${title} · ${me.name} ने रखी है`, `/meeting?id=${doc._id}`, `vph-meet-${doc._id}`, live ? { requireInteraction: true } : {});
  res.status(201).json({ ok: true, sent, meeting: out(doc, me) });
}));
router.post('/:id/join', wrap(async (req, res, me) => {
  const m = await get(req, me); if (['done', 'off'].includes(m.status)) fail(400, m.status === 'off' ? 'यह मीटिंग रद्द हो चुकी है।' : 'यह मीटिंग ख़त्म हो चुकी है।');
  const who = (m.who || []).map(w => (w.id === me.id && !w.at ? { ...w, at: new Date() } : w)), first = m.status === 'set';
  await Meeting.updateOne({ _id: m._id }, { $set: { who, ...(first && (mine(m, me) || +new Date(m.at) <= Date.now()) ? { status: 'live', remind: true } : {}) } });
  if (first && mine(m, me)) N.push(who.filter(w => w.id !== me.id && !w.at).map(w => w.id), `🎥 मीटिंग शुरू हो गई`, `${m.title} · अभी जुड़ें`, `/meeting?id=${m._id}`, `vph-meet-${m._id}`, { requireInteraction: true });
  res.json({ ok: true, link: m.link });
}));
router.post('/:id/remind', wrap(async (req, res, me) => {
  const m = await get(req, me, true), left = (m.who || []).filter(w => !w.at); if (['done', 'off'].includes(m.status)) fail(400, 'यह मीटिंग अब चालू नहीं है।'); if (!left.length) fail(400, 'सब जुड़ चुके हैं।');
  res.json({ ok: true, left: left.length, sent: await N.push(left.map(w => w.id), m.status === 'live' ? '🎥 मीटिंग चल रही है, आपका इंतज़ार है' : `⏰ मीटिंग: ${whenT(m.at)}`, m.title, `/meeting?id=${m._id}`, `vph-meet-${m._id}`, { requireInteraction: true }) });
}));
router.post('/:id/end', wrap(async (req, res, me, b) => { const m = await get(req, me, true); await Meeting.updateOne({ _id: m._id }, { $set: { status: 'done', note: String(b.note ?? m.note ?? '').trim().slice(0, 1500), endAt: m.endAt || new Date() } }); res.json({ ok: true }); }));
router.post('/:id/off', wrap(async (req, res, me) => { const m = await get(req, me, true); if (m.status === 'done') fail(400, 'ख़त्म हो चुकी मीटिंग रद्द नहीं होती।'); await Meeting.updateOne({ _id: m._id }, { $set: { status: 'off' } }); N.push((m.who || []).map(w => w.id), '❌ मीटिंग रद्द', `${m.title} · ${whenT(m.at)}`, '/meeting', `vph-meet-${m._id}`); res.json({ ok: true }); }));

async function nudge(now = Date.now()) {
  try {
    if (mongoose.connection.readyState !== 1) return;
    for (const m of await Meeting.find({ status: 'set', remind: { $ne: true }, at: { $lte: new Date(now + 15 * 60000) } }).lean()) {
      await Meeting.updateOne({ _id: m._id }, { $set: { remind: true } });
      if (+new Date(m.at) > now - 30 * 60000) await N.push([m.by?.id, ...(m.who || []).map(w => w.id)], `⏰ मीटिंग ${whenT(m.at)} पर`, `${m.title} · जुड़ने के लिए दबाएँ`, `/meeting?id=${m._id}`, `vph-meet-${m._id}`, { requireInteraction: true });
    }
    await Meeting.updateMany({ status: { $in: ['set', 'live'] }, at: { $lte: new Date(now - 3 * 3600000) } }, { $set: { status: 'done' } });
  } catch (e) { console.error('[meetings] nudge', e.message); }
}
/** Dashboard, popup, Calendar: इस व्यक्ति की चालू और आने वाली */
const forMe = async (id, owner) => (await Meeting.find({ status: { $in: ['set', 'live'] }, ...(owner ? {} : { $or: [{ 'by.id': id }, { 'who.id': id }] }) }).sort({ at: 1 }).limit(60).lean().catch(() => [])).map(m => ({ id: String(m._id), title: m.title, at: m.at, day: dayOf(m.at), t: clock(m.at), when: whenT(m.at), live: m.status === 'live', by: m.by?.name || '', n: (m.who || []).length }));
module.exports = Object.assign(router, { nudge, forMe, cleanLink });
