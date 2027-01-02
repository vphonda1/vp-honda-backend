// ════════════════════════════════════════════════════════════════════════════
// routes/web.js — 🌐 website के पते 🆕      server.js: app.use('/api/web', require('./routes/web'))
// ════════════════════════════════════════════════════════════════════════════
//   सबके लिए:   GET /site (सिर्फ़ चुने हुए खाने, utils/webSite.js) · POST /ask (form) · POST /captcha · POST /seen (गिनती)
//   website पर ही बदलना (utils/webEdit.js): POST /enter { t } पर्ची → चाबी · POST /edit { key, op … } · POST /rates { key, …rate list }
//   सिर्फ़ मालिक: POST /ticket · GET /desk · PUT /set      ← ताला utils/apiLock.js में (OPEN में /desk, /set, /ticket नहीं हैं)
// form बिना captcha चलता है. एक ही जगह से बार-बार आए, या अचानक बहुत सारे आने लगें, तभी captcha माँगता है.
// ⚠️ log में नाम या नंबर कभी नहीं.
// ════════════════════════════════════════════════════════════════════════════
const express = require('express'), router = express.Router(), mongoose = require('mongoose');
const ED = require('../utils/webEdit'), W = require('../utils/webSite'), A = require('../utils/accounts'), C = require('../utils/assistantCore');
const MIN = 60000, ipOf = req => String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.ip || '';
const wrap = fn => async (req, res) => { res.set('Cache-Control', 'no-store'); try { if (mongoose.connection.readyState !== 1) throw Object.assign(new Error('सर्वर चालू हो रहा है, आधा मिनट बाद करें।'), { http: 503 }); await fn(req, res, req.body && typeof req.body === 'object' ? req.body : {}); } catch (e) { if (!e.http) console.error('[web]', req.path, e.message); res.status(e.http || 500).json({ error: e.http ? e.message : 'अभी नहीं हो पाया। थोड़ी देर बाद करें।' }); } };
const limit = (name, max, ms) => (req, res, next) => (C.rateOk(`web:${name}:${ipOf(req)}`, max, ms) ? next() : res.status(429).json({ error: 'बहुत बार हो गया। थोड़ी देर बाद करें, या सीधे फ़ोन करें।' }));

router.get('/site', limit('site', 120, 10 * MIN), wrap(async (_q, res) => { const d = await W.siteOut(); res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=600'); res.json(d); }));
router.post('/captcha', limit('cap', 30, 10 * MIN), wrap(async (_q, res) => res.json(A.captcha())));
router.post('/seen', limit('seen', 120, 10 * MIN), (req, res) => { try { W.seen(req.body && typeof req.body === 'object' ? req.body : {}); } catch { /* गिनती छूटे तो छूटे */ } res.status(204).end(); });
router.post('/ask', limit('ask', 12, 60 * MIN), wrap(async (req, res, b) => {
  if (String(b.site || '').trim() || Number(b.ms) < 2500) return res.json({ ok: true });      // छिपा खाना भरा या 2.5 सेकंड से पहले भेजा = robot. उसे पता न चले
  const calm = C.rateOk(`webcalm:${ipOf(req)}`, 2, 60 * MIN) && C.rateOk('webcalm:all', 40, 60 * MIN);
  if (!calm && !A.captchaOk(b.capId, b.cap)) return res.status(428).json({ error: b.capId ? 'तस्वीर वाले अंक ग़लत हैं। नई तस्वीर देखकर भरें।' : 'तस्वीर वाले अंक भर दें, फिर भेजें।', captcha: A.captcha() });
  res.json(await W.ask(b));
}));

// ── ✏️ website पर ही ─────────────────────────────────────────────────────────────
router.post('/enter', limit('enter', 20, 60 * MIN), wrap(async (_q, res, b) => res.json({ ...ED.enter(b.t), site: await W.siteOut() })));
router.post('/edit', limit('edit', 600, 60 * MIN), wrap(async (_q, res, b) => { ED.check(b.key); await ED.edit(W, b); W.fresh(); res.json({ ok: true, site: await W.siteOut() }); }));
router.post('/rates', limit('rates', 30, 60 * MIN), wrap(async (_q, res, b) => { ED.check(b.key); const r = await ED.rates(b); if (b.mode) await W.save({ price: b.mode }); W.fresh(); res.json({ ...r, site: await W.siteOut() }); }));

// ── 👑 मालिक ───────────────────────────────────────────────────────────────────
router.post('/ticket', wrap(async (_q, res, b) => res.json({ t: ED.ticket(b.media) })));
router.get('/desk', wrap(async (_q, res) => res.json(await W.desk())));
router.put('/set', wrap(async (_q, res, b) => { await W.save(b); res.json({ ok: true, ...(await W.desk()) }); }));
module.exports = router;
