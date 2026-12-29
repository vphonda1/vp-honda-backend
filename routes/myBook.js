// ════════════════════════════════════════════════════════════════════════════
// routes/myBook.js — 💼 मालिक का पूरा हिसाब: तीनों धंधे, लोन, OD, पेंशन 🆕   server.js: app.use('/api/my-book', …)
// ════════════════════════════════════════════════════════════════════════════
//   GET  /?fy=2026      साल का हर महीना (utils/ownerBook.js)      ·   GET /line   Dashboard की एक पंक्ति
//   PUT  /loan          लोन या OD जोड़ो / बदलो                     ·   DELETE /loan/:id
//   PUT  /prop          🏠 प्रॉपर्टी, FD, सोना जोड़ो / बदलो        ·   DELETE /prop/:id   ·   GET /spend?fy  हर महीने का ख़र्च, नाम से 🆕
//   PUT  /account       बैंक खाता जोड़ो / बदलो                    ·   DELETE /account/:id
//   PUT  /learn         स्टेटमेंट में मिला नंबर, दर, बाक़ी रक़म ख़ाली खानों में   ·   PUT /assign { id, to }  यह स्टेटमेंट किस खाते का
//   GET  /tx?fy&id      एक खाते के सारे लेन-देन                    ·   GET /files?fy  सारे काग़ज़ (utils/ownerFiles.js)
//   POST /file · GET|PUT|DELETE /file/:id   असली file रखो, खोलो, बदलो, हटाओ
//   GET  /bills?fy      📸 पक्के बिल और उनका मिलान (utils/purchaseBills.js)   ·   POST /bill, DELETE /bill/:id, PUT /bill/:id/link, POST /bill/read   ·   GET /match?fy  सब कुछ आपस में मिलाना (utils/ownerCheck.js)   ·   GET /years  शुरू से अब तक हर महीना
//   PUT  /pens          पेंशन          ·   PUT /hand  { list }  MD, फ़ाइनेंस का मुनाफ़ा हाथ से   ·   PUT /pick  EMI का ब्याज किस ऐप से
//   POST /link { code } MD / फ़ाइनेंस ऐप का कोड                    ·   DELETE /link/:app     ·   POST /pull  अभी ताज़ा करो
// ताला: सिर्फ़ मालिक (utils/apiLock.js)
// ════════════════════════════════════════════════════════════════════════════
const router = require('express').Router();
const B = require('../utils/ownerBook'), D = require('../utils/ownerFiles'), PB = require('../utils/purchaseBills'), nowFy = () => B.fyOf(new Date(Date.now() + 330 * 60000).toISOString());
const wrap = fn => async (req, res) => { try { await fn(req, res); } catch (e) { if (!e.http) console.error('[my-book]', e.message); res.status(e.http || 500).json({ error: e.http ? e.message : 'अभी नहीं हो पाया। 1 मिनट बाद फिर करें।' }); } };
const fyIn = v => (/^20\d\d$/.test(String(v || '')) ? +v : undefined), send = async (req, res) => res.json(await B.build(fyIn(req.query.fy ?? req.body?.fy)));

router.get('/', wrap(send));
router.get('/line', wrap(async (_req, res) => { const o = await B.build(undefined, 600000), l = o.rows.filter(r => !r.live && r.biz !== null).at(-1) || null; res.json({ m: l?.m || null, biz: l?.biz ?? null, tot: o.tot.biz, good: o.tot.good, all: o.tot.all, fy: o.fy, need: o.need }); }));
router.put('/loan', wrap(async (req, res) => { await B.saveLoan(req.body?.loan || {}); await send(req, res); }));
router.delete('/loan/:id', wrap(async (req, res) => { await B.dropLoan(String(req.params.id)); await send(req, res); }));
router.put('/prop', wrap(async (req, res) => { await B.saveProp(req.body?.prop || {}); await send(req, res); }));
router.delete('/prop/:id', wrap(async (req, res) => { await B.dropProp(String(req.params.id)); await send(req, res); }));
router.get('/spend', wrap(async (req, res) => { res.json({ m: await B.spend(fyIn(req.query.fy) || nowFy()) }); }));
router.put('/account', wrap(async (req, res) => { await B.saveAcc(req.body?.acc || {}); await send(req, res); }));
router.delete('/account/:id', wrap(async (req, res) => { await B.dropAcc(String(req.params.id)); await send(req, res); }));
router.put('/learn', wrap(async (req, res) => { const id = await B.learn(req.body || {}); res.json({ id }); }));
router.put('/assign', wrap(async (req, res) => { await B.assign(req.body || {}); await send(req, res); }));
router.get('/tx', wrap(async (req, res) => { res.json(await B.txOf(fyIn(req.query.fy) || B.fyOf(new Date(Date.now() + 330 * 60000).toISOString()), String(req.query.id || ''))); }));
router.get('/files', wrap(async (req, res) => { res.json(await D.list(fyIn(req.query.fy) || B.fyOf(new Date(Date.now() + 330 * 60000).toISOString()))); }));
router.post('/file', wrap(async (req, res) => { res.json(await D.save(req.body || {})); }));
router.get('/file/:id', wrap(async (req, res) => { const f = await D.read(String(req.params.id)); res.json({ name: f.name, type: f.type, b64: f.buf.toString('base64') }); }));
router.put('/file/:id', wrap(async (req, res) => { await D.edit(String(req.params.id), req.body || {}); res.json({ ok: true }); }));
router.delete('/file/:id', wrap(async (req, res) => { await D.drop(String(req.params.id)); res.json({ ok: true }); }));
// ── 📸 पक्के बिल ──
router.get('/bills', wrap(async (req, res) => { res.json(await PB.build(fyIn(req.query.fy) || nowFy())); }));
router.post('/bill/read', wrap(async (req, res) => { res.json(await PB.read(req.body || {})); }));
router.post('/bill', wrap(async (req, res) => { const id = await PB.save(req.body || {}); res.json({ id, ...(await PB.build(fyIn(req.query.fy) || PB.fyOf(String(req.body.d)))) }); }));
router.put('/bill/:id/link', wrap(async (req, res) => { await PB.link(String(req.params.id), req.body || {}); res.json(await PB.build(fyIn(req.query.fy) || nowFy())); }));
router.delete('/bill/:id', wrap(async (req, res) => { await PB.drop(String(req.params.id)); res.json(await PB.build(fyIn(req.query.fy) || nowFy())); }));
router.get('/years', wrap(async (_req, res) => { res.json({ years: await B.years() }); }));
router.get('/match', wrap(async (req, res) => { res.json(await require('../utils/ownerCheck').run(fyIn(req.query.fy) || nowFy())); }));
router.put('/pens', wrap(async (req, res) => { await B.savePens(req.body || {}); await send(req, res); }));
router.put('/hand', wrap(async (req, res) => { await B.saveHand(req.body?.list); await send(req, res); }));
router.put('/pick', wrap(async (req, res) => { await B.savePick(req.body?.pick); await send(req, res); }));
router.post('/link', wrap(async (req, res) => { await B.join(req.body?.code); await send(req, res); }));
router.delete('/link/:app', wrap(async (req, res) => { await B.part(String(req.params.app)); await send(req, res); }));
router.post('/pull', wrap(async (req, res) => { const fy = fyIn(req.body?.fy); await Promise.all(Object.keys(B.APPS).map(a => B.pull(a, fy ? [fy] : undefined))); await send(req, res); }));
module.exports = router;
