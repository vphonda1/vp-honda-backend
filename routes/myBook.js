// ════════════════════════════════════════════════════════════════════════════
// routes/myBook.js — 💼 मालिक का पूरा हिसाब: तीनों धंधे, लोन, OD, पेंशन 🆕   server.js: app.use('/api/my-book', …)
// ════════════════════════════════════════════════════════════════════════════
//   GET  /?fy=2026      साल का हर महीना (utils/ownerBook.js)      ·   GET /line   Dashboard की एक पंक्ति
//   PUT  /loan          लोन या OD जोड़ो / बदलो                     ·   DELETE /loan/:id
//   PUT  /pens          पेंशन          ·   PUT /hand  { list }  MD, फ़ाइनेंस का मुनाफ़ा हाथ से   ·   PUT /pick  EMI का ब्याज किस ऐप से
//   POST /link { code } MD / फ़ाइनेंस ऐप का कोड                    ·   DELETE /link/:app     ·   POST /pull  अभी ताज़ा करो
// ताला: सिर्फ़ मालिक (utils/apiLock.js)
// ════════════════════════════════════════════════════════════════════════════
const router = require('express').Router();
const B = require('../utils/ownerBook');
const wrap = fn => async (req, res) => { try { await fn(req, res); } catch (e) { if (!e.http) console.error('[my-book]', e.message); res.status(e.http || 500).json({ error: e.http ? e.message : 'अभी नहीं हो पाया। 1 मिनट बाद फिर करें।' }); } };
const fyIn = v => (/^20\d\d$/.test(String(v || '')) ? +v : undefined), send = async (req, res) => res.json(await B.build(fyIn(req.query.fy ?? req.body?.fy)));

router.get('/', wrap(send));
router.get('/line', wrap(async (_req, res) => { const o = await B.build(undefined, 600000), l = o.rows.filter(r => !r.live && r.biz !== null).at(-1) || null; res.json({ m: l?.m || null, biz: l?.biz ?? null, tot: o.tot.biz, good: o.tot.good, all: o.tot.all, fy: o.fy, need: o.need }); }));
router.put('/loan', wrap(async (req, res) => { await B.saveLoan(req.body?.loan || {}); await send(req, res); }));
router.delete('/loan/:id', wrap(async (req, res) => { await B.dropLoan(String(req.params.id)); await send(req, res); }));
router.put('/pens', wrap(async (req, res) => { await B.savePens(req.body || {}); await send(req, res); }));
router.put('/hand', wrap(async (req, res) => { await B.saveHand(req.body?.list); await send(req, res); }));
router.put('/pick', wrap(async (req, res) => { await B.savePick(req.body?.pick); await send(req, res); }));
router.post('/link', wrap(async (req, res) => { await B.join(req.body?.code); await send(req, res); }));
router.delete('/link/:app', wrap(async (req, res) => { await B.part(String(req.params.app)); await send(req, res); }));
router.post('/pull', wrap(async (req, res) => { const fy = fyIn(req.body?.fy); await Promise.all(Object.keys(B.APPS).map(a => B.pull(a, fy ? [fy] : undefined))); await send(req, res); }));
module.exports = router;
