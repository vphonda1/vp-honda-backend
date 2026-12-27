// ════════════════════════════════════════════════════════════════════════════
// routes/caReport.js — 🧾 CA को GST रिपोर्ट: सिर्फ़ parts / सर्विस के Tax Invoice, तिमाही से 🆕
// ════════════════════════════════════════════════════════════════════════════
//   GET  /            किस तिमाही में कितने bill, CA का पता, पहले क्या भेजा
//   GET  /bills?from&to   उस तिमाही के पूरे bill (ग्राहक के ब्योरे समेत) + सही HSN की सूची
//   PUT  /set         CA का नाम, ईमेल, मोबाइल
//   POST /mail        तीनों file CA के ईमेल पर    ·    POST /sent  WhatsApp से भेजा, यह लिख लो
// गाड़ी के Tax Invoice यहाँ कभी नहीं आते (मालिक का नियम). तारीख़ = bill पर छपी तारीख़: GST उसी से गिना जाता है, सर्विस की तारीख़ से नहीं.
// ताला: सिर्फ़ मालिक (utils/apiLock.js)
// ════════════════════════════════════════════════════════════════════════════
const router = require('express').Router();
const Invoice = require('../models/Invoice');
const Part = require('../models/Part');
const Shop = require('../models/ShopSettings');
const K = require('../utils/billKey');
const { partyOf } = require('../utils/billParty');

const wrap = fn => async (req, res) => { try { await fn(req, res); } catch (e) { if (!e.code) console.error('[ca-report]', e.message); res.status(e.code || 500).json({ error: e.code ? e.message : 'अभी नहीं हो पाया। 1 मिनट बाद फिर करें।' }); } };
const fail = (code, m) => Object.assign(new Error(m), { code });
const isDay = s => /^\d{4}-\d\d-\d\d$/.test(String(s || ''));
const mailOk = s => /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(s);
const quarter = d => `${d.slice(0, 4)}-${Math.ceil(+d.slice(5, 7) / 3)}`;                      // 2026-4 = अक्टूबर से दिसंबर 2026
const conf = async () => (await Shop.findOne({ key: 'ca' }).select('ca').lean())?.ca || {};
const out = c => ({ name: c.name || '', email: c.email || '', phone: c.phone || '', sent: (c.sent || []).slice(0, 12) });
const save = set => Shop.updateOne({ key: 'ca' }, { $set: Object.fromEntries(Object.entries(set).map(([k, v]) => [`ca.${k}`, v])) }, { upsert: true });
/** भेजने का record: कब, किस तिमाही का, कितने bill */
async function mark(b, how, to) { const c = await conf(); await save({ sent: [{ q: String(b.q || '').slice(0, 10), how, to, n: Number(b.n) || 0, total: Number(b.total) || 0, at: new Date().toISOString() }, ...(c.sent || [])].slice(0, 24) }); }

const LITE = 'invoiceNumber invoiceType invoiceDate customerName importedFrom isManualEntry needsNo totals.totalAmount totalAmount grandTotal amount total items.qty parts.qty';
router.get('/', wrap(async (_req, res) => {
  const [list, c] = await Promise.all([Invoice.find({}).select(LITE).lean(), conf()]), Q = new Map();
  const at = k => Q.get(k) || Q.set(k, { k, n: 0, total: 0, veh: 0 }).get(k); let noDate = 0;
  for (const i of list) {
    const d = K.ymd(i.invoiceDate), veh = K.typeOf(i) === 'vehicle'; if (!d) { if (!veh) noDate++; continue; }
    const q = at(quarter(d)); if (veh) q.veh++; else { q.n++; q.total += K.amountOf(i); }
  }
  res.json({ quarters: [...Q.values()].sort((a, b) => (a.k < b.k ? 1 : -1)), noDate, ...out(c) });
}));

router.get('/bills', wrap(async (req, res) => {
  const { from, to } = req.query; if (!isDay(from) || !isDay(to) || from > to) throw fail(400, 'तिमाही चुनें।');
  const all = (await Invoice.find({}).select(LITE).lean()).filter(i => K.typeOf(i) === 'service').map(i => ({ id: i._id, no: String(i.invoiceNumber || ''), d: K.ymd(i.invoiceDate), junk: K.isJunkNo(i) || !String(i.invoiceNumber || '').trim(), n: i.customerName || '' }));
  const pick = all.filter(i => i.d && i.d >= from && i.d <= to), before = all.filter(i => i.d && i.d < from && !i.junk && /^\d+$/.test(i.no)).map(i => +i.no);
  if (pick.length > 1500) throw fail(400, 'एक बार में 1,500 से ज़्यादा bill नहीं।');
  const bills = await Invoice.find({ _id: { $in: pick.map(i => i.id) } }).lean();
  // ग्राहक का पता, रंग, इंजन नंबर: 10-10 करके, ताकि database पर एक साथ ज़ोर न पड़े
  for (let i = 0; i < bills.length; i += 10) await Promise.all(bills.slice(i, i + 10).map(async b => { b.party = await partyOf(b).catch(() => null); b.junk = K.isJunkNo(b) || !String(b.invoiceNumber || '').trim(); b.day = K.ymd(b.invoiceDate); }));
  // जिन parts का HSN 4, 6 या 8 अंक का नहीं (Excel में बिगड़ा), उनका सही HSN stock की सूची से
  const bad = new Set(); for (const b of bills) for (const it of K.itemsOf(b)) { const h = String(it.hsnCode || it.hsn || '').trim(); if (/^\d+$/.test(h) && ![4, 6, 8].includes(h.length) && it.partNo) bad.add(String(it.partNo).trim().toUpperCase()); }
  const hsn = {}; if (bad.size) for (const p of await Part.find({ $or: [{ partNo: { $in: [...bad] } }, { partNumber: { $in: [...bad] } }] }).select('partNo partNumber hsnCode').lean()) if (/^(\d{4}|\d{6}|\d{8})$/.test(String(p.hsnCode || '').trim())) hsn[String(p.partNo || p.partNumber).trim().toUpperCase()] = String(p.hsnCode).trim();
  res.json({ bills, hsn, lastNo: before.length ? Math.max(...before) : 0 });
}));

router.put('/set', wrap(async (req, res) => {
  const b = req.body || {}, name = String(b.name || '').trim().slice(0, 60), email = String(b.email || '').trim().slice(0, 100), phone = String(b.phone || '').replace(/\D/g, '').slice(-10);
  if (email && !mailOk(email)) throw fail(400, 'ईमेल सही नहीं लिखा।'); if (phone && !/^[6-9]\d{9}$/.test(phone)) throw fail(400, 'मोबाइल 10 अंकों का भरें।');
  await save({ name, email, phone }); res.json({ ok: true, ...out(await conf()) });
}));

const FILE = /^[\w .()-]{3,90}\.(pdf|xlsx)$/i;
router.post('/mail', wrap(async (req, res) => {
  const b = req.body || {}, c = await conf(); if (!mailOk(c.email || '')) throw fail(400, 'पहले CA का ईमेल भरें।');      // पता हमेशा सेव किया हुआ ही, request से नहीं
  const files = (Array.isArray(b.files) ? b.files : []).slice(0, 4).filter(f => FILE.test(f?.name || '') && /^[A-Za-z0-9+/=]+$/.test(f?.content || '')); if (!files.length) throw fail(400, 'कोई file नहीं मिली।');
  if (files.reduce((t, f) => t + f.content.length, 0) > 14e6) throw fail(413, 'files ईमेल के लिए बड़ी हैं। WhatsApp से भेजें।');
  const e = s => String(s ?? '').replace(/[<>&]/g, x => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[x])), lines = String(b.text || '').slice(0, 2500).split('\n'), subject = String(b.subject || 'V P HONDA: GST Report').replace(/[\r\n]/g, ' ').slice(0, 140);
  await require('../utils/accounts').sendCustom({ to: c.email, name: c.name, subject, text: lines.join('\n'), html: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6">${lines.map(l => (l.trim() ? `<div>${e(l)}</div>` : '<br>')).join('')}</div>`, attachment: files.map(f => ({ name: f.name, content: f.content })), timeout: 60000 })
    .catch(x => { throw fail(502, x.why || 'ईमेल नहीं गया।'); });
  await mark(b, 'mail', c.email); res.json({ ok: true, to: c.email, ...out(await conf()) });
}));
router.post('/sent', wrap(async (req, res) => { await mark(req.body || {}, 'share', ''); res.json({ ok: true, ...out(await conf()) }); }));

module.exports = router;
