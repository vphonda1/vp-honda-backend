// ════════════════════════════════════════════════════════════════════════════
// routes/my.js — 📱 ग्राहक ऐप के पते 🆕      server.js: app.use('/api/my', require('./routes/my')) — स्टाफ़ वाले ताले से पहले
// ════════════════════════════════════════════════════════════════════════════
//   बिना login:  GET /shop (परिचय) · POST /captcha · POST /start (code माँगो) · POST /verify (code) · POST /open (WhatsApp वाला link)
//   login के बाद: GET /home · GET /prices · GET /threads · GET /thread/:id · POST /thread (नई बात) · POST /thread/:id (जवाब)
//                POST /me (ईमेल, दूसरा नंबर, संदेश बंद) · POST /push · POST /out
//                POST /form (🆕 नया ग्राहक: अपनी और गाड़ी की जानकारी. utils/custLink.js)
//   🆕 गाड़ी नंबर से login: POST /start { v }. code सिर्फ़ उसी मोबाइल पर जाता है जो उस गाड़ी पर दर्ज है. गाड़ी दर्ज है या नहीं, जवाब में कभी नहीं बताते
// हर जवाब सिर्फ़ उसी मोबाइल नंबर का, जो पहचान (token) में बंद है. नियम: utils/custAuth.js, utils/custApp.js
// ⚠️ log में नंबर या code कभी नहीं.
// ════════════════════════════════════════════════════════════════════════════
const express = require('express'), router = express.Router(), mongoose = require('mongoose');
const U = require('../utils/custAuth'), X = require('../utils/custApp'), A = require('../utils/accounts'), C = require('../utils/assistantCore'), CT = require('../utils/contacts'), RD = require('../utils/reminderData'), G = require('../utils/loginGate'), RT = require('../utils/custRoute'), LK = require('../utils/custLink'), { Acc, Thread, Code } = require('../models/CustApp');

router.use(express.json({ limit: '40kb' }));                       // यहाँ छोटी बात ही आती है
const MIN = 60000, ipOf = req => String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.ip || '', fail = (http, m) => { throw Object.assign(new Error(m), { http }); };
const txt = (v, n) => String(v ?? '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').replace(/\r/g, '').trim().slice(0, n), isDay = s => /^\d{4}-\d\d-\d\d$/.test(String(s || '')) && !Number.isNaN(Date.parse(s));
const wrap = fn => async (req, res) => { res.set('Cache-Control', 'no-store'); try { if (mongoose.connection.readyState !== 1) fail(503, 'सर्वर चालू हो रहा है, आधा मिनट बाद देखें।'); await fn(req, res, req.body && typeof req.body === 'object' ? req.body : {}); } catch (e) { if (!e.http) console.error('[my]', req.path.replace(/[0-9a-f]{24}/, ':id'), e.message); res.status(e.http || 500).json({ error: e.http ? e.message : 'अभी नहीं हो पाया। थोड़ी देर बाद फिर करें।' }); } };
const limit = (name, max, ms) => (req, res, next) => { const k = `my:${name}:${req.cust?.p || ipOf(req)}`; if (C.rateOk(k, max, ms)) return next(); const left = C.rateLeft(k, max, ms); if (!req.cust && ['start', 'verify', 'open'].includes(name)) G.ipFull(ipOf(req), String(req.body?.p || '').replace(/\D/g, '').slice(-10), left); return res.status(429).json({ error: `बहुत बार हो गया। ${G.mins(left)} बाद करें, या showroom पर फ़ोन करें, वे ताला तुरंत हटा देंगे।`, call: true }); };
const phone = v => { const p = String(v || '').replace(/\D/g, '').slice(-10); if (!/^[6-9]\d{9}$/.test(p)) fail(400, 'अपना 10 अंकों का मोबाइल नंबर भरें।'); return p; };
const cap = b => { if (!A.captchaOk(b.capId, b.cap)) throw Object.assign(new Error('तस्वीर वाले अंक ग़लत हैं। नई तस्वीर देखकर भरें।'), { http: 400 }); };
const uaOf = req => A.uaName(req.headers['user-agent'] || '');

router.get('/shop', limit('shop', 60, 10 * MIN), wrap(async (_q, res) => res.json(await X.shopOut())));
router.post('/captcha', limit('cap', 40, 10 * MIN), wrap(async (_q, res) => res.json(A.captcha())));

// ── code ─────────────────────────────────────────────────────────────────────
const newRid = () => require('crypto').randomBytes(9).toString('base64url');
router.post('/start', limit('start', 20, 60 * MIN), wrap(async (req, res, b) => {
  if (b.v !== undefined) {      // 🆕 🏍️ गाड़ी नंबर से: जवाब हमेशा एक जैसा और उतनी ही देर में, भेजने का काम पीछे चलता है
    const reg = LK.regOf(b.v); if (!reg) fail(400, 'गाड़ी नंबर ऐसे लिखें: MP04AB1234'); cap(b); if (!C.rateOk(`my:veh:${reg}`, 4, 60 * MIN)) fail(429, 'इस गाड़ी के लिए बहुत बार code माँगा गया। एक घंटे बाद करें, या अपने मोबाइल नंबर से आएँ।');
    const rid = newRid(); res.json({ rid, veh: true });
    LK.phoneOfReg(reg).then(p => (p && G.ask(p, ipOf(req), '').ok && C.rateOk('my:codes', 60, 60 * MIN) ? sendCode(p, '', rid) : null)).catch(e => console.error('[my] गाड़ी से code', e.message)); return;
  }
  const p = phone(b.p); cap(b); const g = G.ask(p, ipOf(req), txt(b.name, 40));      // 🆕 1 घंटे की जगह 1 मिनट का अंतर; पूरा ताला 10 बार पर. मालिक उसी समय हटा सकते हैं (routes/cust.js /unlock)
  if (g.first) X.lockNote(p).catch(() => {});
  if (!g.ok) return res.status(429).json({ error: g.full ? `इस नंबर पर बहुत बार code माँगा गया। ${G.mins(g.wait)} बाद करें, या showroom पर फ़ोन करें, वे ताला तुरंत हटा देंगे।` : `अभी-अभी code माँगा है। ${G.mins(g.wait)} बाद दोबारा माँगें।`, wait: Math.ceil(g.wait / 1000), call: g.full });
  if (!C.rateOk('my:codes', 60, 60 * MIN)) fail(429, 'अभी बहुत लोग code माँग रहे हैं। थोड़ी देर बाद करें, या showroom पर फ़ोन करें।');
  res.json(await sendCode(p, txt(b.name, 40)));
}));
/** code बनाओ और भेजो → { rid, sms, wa }.  rid दिया हो (गाड़ी नंबर से) तो नया code उसी नाम से बने, क्योंकि जवाब पहले जा चुका है */
async function sendCode(p, name, rid = '') {
  const a = await Acc.findOne({ p }).select('on').lean();
  if (a?.on === false) return { rid: newRid(), sms: false, wa: false };      // बंद खाते को भी वही जवाब
  // 🆕 💰 आधे घंटे के अंदर दोबारा माँगा तो वही code: पहले वाला SMS भी काम आए, और हर बार नया पैसा न लगे
  const old = rid ? null : (await Code.find({ p, why: 'login', used: 0, exp: { $gt: new Date(Date.now() + 30 * MIN) } }).lean()).filter(x => (x.tries || 0) < 5).pop(); let c = old;
  if (!c) { if (!rid) await Code.updateMany({ p, why: 'login', used: 0 }, { $set: { used: 1 } }); c = await U.newCode(p, 'login', { name, id: rid }); }
  const code = U.digitsOf(c), OS = require('../utils/otpSms'); let sms = false, wa = false;
  // WhatsApp (Fast2SMS से जुड़ा हो तो) और SMS साथ-साथ. एक नंबर पर घंटे में SMS 3, महँगा Quick 1; दिन में कुल 40 / 15
  if (OS.on()) [wa, sms] = await Promise.all([C.rateOk(`my:wa:${p}`, 3, 60 * MIN) ? OS.sendWa(p, code).catch(() => false) : false, C.rateOk(`my:smsp:${p}`, 3, 60 * MIN) && C.rateOk('my:sms', 40, 24 * 60 * MIN) ? OS.send(p, code, 60, () => C.rateOk(`my:q:${p}`, 1, 60 * MIN) && C.rateOk('my:quick', 15, 24 * 60 * MIN)).then(r => r.ok, () => false) : false]);
  if (!sms && old?.sent === 'sms') sms = true; if (!wa && old?.sent === 'waapi') wa = true;      // पहले वाला अभी भी चलता है
  const known = (await CT.all().catch(() => null))?.list.find(x => x.p === p);
  if (known?.e && A.senders().email) A.sendCustom({ to: known.e, name: known.n, subject: `V P HONDA ऐप का code: ${code}`, html: `<div style="font-family:Arial,sans-serif;font-size:16px"><p>V P HONDA ऐप में आने का आपका code:</p><p style="font-size:30px;font-weight:bold;letter-spacing:4px">${code}</p><p>1 घंटे चलेगा। किसी को न बताएँ।</p></div>`, text: `V P HONDA ऐप का code: ${code} (1 घंटा)` }).catch(() => {});
  // 🆕 यही नंबर हमारे स्टाफ़ या मालिक का है → उनके जुड़े फ़ोन पर दुकान वाले ऐप की सूचना और उनका ईमेल. जिसके फ़ोन में ग्राहक ऐप पहले से चालू है उसे वहीं.
  //    (जवाब में यह नहीं बताते कि नंबर किसका है, इसलिए रुककर इंतज़ार भी नहीं)
  const line = '1 घंटे चलेगा। किसी को न बताएँ।';
  A.lookup(p).catch(() => null).then(async w => {
    if (!w) return; const mail = w.staff ? w.staff.email : w.acc.email; await A.pushDevices(w.acc, `🏍️ ग्राहक ऐप का code: ${code}`, line, '/').catch(() => 0);
    if (mail && mail !== known?.e && A.senders().email) await A.sendMail(mail, w.staff?.name || known?.n, `V P HONDA ऐप का code: ${code}`, [`ग्राहक ऐप में आने का आपका code: ${code}`, line]);
  }).catch(e => console.error('[my] code', e.message));
  X.pushCust([p], `V P HONDA का code: ${code}`, line, '/my/', 'vpc-code').catch(() => {});
  if (sms || wa) await Code.updateOne({ _id: c._id }, { $set: { sent: sms ? 'sms' : 'waapi' } });
  else { RD.clear(); X.pushShop('code', `📲 ${known?.n || c.name || 'एक ग्राहक'} को ऐप का code भेजें`, 'एक बटन में WhatsApp पर जाएगा', '/cust-app?tab=code'); }
  return { rid: c._id, sms: !!sms, wa: !!wa };
}
router.post('/verify', limit('verify', 20, 60 * MIN), wrap(async (req, res, b) => {
  const c = await U.checkCode(b.rid, b.code, 'login'); if (!c) fail(403, 'code ग़लत है या पुराना हो गया। दोबारा माँगें।');
  const s = await U.enter(c.p, { via: 'code', name: c.name, dev: txt(b.dev, 80), ua: uaOf(req) }); if (!s) fail(403, 'यह ऐप इस नंबर पर चालू नहीं है। showroom पर फ़ोन करें।'); RD.clear(); res.json(s);
}));
router.post('/open', limit('open', 20, 60 * MIN), wrap(async (req, res, b) => {
  const p = phone(b.p); cap(b); const c = await U.checkLink(b.k, p); if (!c) fail(403, 'यह link इस नंबर का नहीं है, या पुराना हो गया। नीचे "code माँगें" दबाएँ।');
  const s = await U.enter(p, { via: 'link', name: c.name, dev: txt(b.dev, 80), ua: uaOf(req) }); if (!s) fail(403, 'यह ऐप इस नंबर पर चालू नहीं है। showroom पर फ़ोन करें।');
  await require('../models/ContactInfo').updateOne({ p }, { $set: { ok: true } }, { upsert: true }).catch(() => {}); res.json(s);      // नंबर पक्का: WhatsApp उसी पर खुला
}));

// ── इसके नीचे सब login के बाद ─────────────────────────────────────────────────────
router.use(U.need, limit('all', 240, 10 * MIN));
router.get('/home', wrap(async (req, res) => { const d = await X.home(req.cust); if (Date.now() - req.cust.iat > 30 * 24 * 60 * MIN) d.token = U.sign(req.cust.p);      // 🆕 रोज़ चलाने वाले का login ख़ुद न टूटे
  Acc.updateOne({ p: req.cust.p }, { $set: { seen: new Date(), ...(d.name && !req.cust.name ? { name: d.name } : {}) } }).catch(() => {}); res.json(d); }));
// ── 👆 फिंगरप्रिंट / Face ID का ताला 🆕 ─────────────────────────────────────────────
// ग्राहक OTP (code) से अंदर आ चुका है, तभी यहाँ पहुँचता है. ताला सिर्फ़ उसी के फ़ोन की स्क्रीन का. नियम वही: utils/webauthn.js
const W = require('../utils/webauthn'), keysOf = async p => (await Acc.findOne({ p }).select('+keys').lean())?.keys || [];
const pose = (p, rec) => Acc.updateOne({ p }, { $set: { chal: rec } }), solve = async (p, cred, check) => check((await Acc.findOneAndUpdate({ p, 'chal.h': W.chalOf(cred) }, { $set: { chal: null } }, { new: false }).select('+chal').lean())?.chal || null);
router.post('/lock/new', wrap(async (req, res) => { const { p } = req.cust, at = W.place(req.headers.origin), ch = W.challenge('reg', at); await pose(p, ch.rec); res.json(W.options.reg(ch.text, at, { id: `cust-${p}`, username: `ग्राहक ${p.slice(-4)}`, name: 'V P HONDA ग्राहक सेवा' }, await keysOf(p))); }));
router.post('/lock/add', wrap(async (req, res, b) => { const { p } = req.cust; W.place(req.headers.origin); const k = await solve(p, b, rec => W.made(b, rec)), keys = [...(await keysOf(p)).filter(x => x.id !== k.id), { ...k, name: uaOf(req), at: Date.now(), last: Date.now() }].slice(-5); await Acc.updateOne({ p }, { $set: { keys } }); res.json({ ok: true, id: k.id }); }));
router.post('/lock/ask', wrap(async (req, res) => { const { p } = req.cust, keys = await keysOf(p); if (!keys.length) fail(410, 'इस फ़ोन का फिंगरप्रिंट हटा दिया गया है।'); const at = W.place(req.headers.origin), ch = W.challenge('auth', at); await pose(p, ch.rec); res.json(W.options.get(ch.text, at, keys)); }));
router.post('/lock/open', wrap(async (req, res, b) => { const { p } = req.cust, keys = await keysOf(p), w = await solve(p, b, rec => W.opened(b, rec, keys, 'auth')); await Acc.updateOne({ p, 'keys.id': w.id }, { $set: { 'keys.$.count': w.count, 'keys.$.last': Date.now() } }); res.json({ ok: true, id: w.id, token: U.sign(p) }); }));      // पहचान भी आगे बढ़ी: logout करने तक code नहीं
router.post('/lock/off', wrap(async (req, res, b) => { const { p } = req.cust; await Acc.updateOne({ p }, { $set: { keys: (await keysOf(p)).filter(x => x.id !== String(b.id || '')) } }); res.json({ ok: true }); }));
router.get('/prices', wrap(async (_q, res) => res.json((await X.conf()).price ? await X.prices() : [])));

const out = t => ({ id: String(t._id), kind: t.kind, title: t.title, st: t.st, new: t.newC || 0, last: t.last, day: t.data?.day || '', slot: t.data?.slot || '', stars: t.data?.stars || 0, link: t.st === 'done' ? '' : t.data?.link || '', team: RT.DEPT[t.data?.dept]?.[2] || '' });
const full = t => ({ ...out(t), msgs: (t.msgs || []).slice(-200).map(m => ({ w: m.w, n: m.w === 's' ? 'V P HONDA' : '', t: m.t, at: m.at })) });
const mineT = async req => { const t = mongoose.isValidObjectId(req.params.id) ? await Thread.findOne({ _id: req.params.id, p: req.cust.p }).lean() : null; if (!t) fail(404, 'यह बात नहीं मिली।'); return t; };
router.get('/threads', wrap(async (req, res) => res.json((await Thread.find({ p: req.cust.p }).select('-msgs').sort({ last: -1 }).limit(60).lean()).map(out))));
router.get('/thread/:id', wrap(async (req, res) => { const t = await mineT(req); if (t.newC) await Thread.updateOne({ _id: t._id }, { $set: { newC: 0 } }); res.json(full(t)); }));
router.post('/thread', limit('new', 15, 60 * MIN), wrap(async (req, res, b) => {
  const { p } = req.cust, cf = await X.conf(), kind = String(b.kind || 'chat'); if (!X.KINDS[kind] || cf.off.includes(kind)) fail(400, 'यह सेवा अभी चालू नहीं है।');
  const text = txt(b.text, 800), H = await X.home(req.cust), car = H.cars[Number(b.car) || 0] || null, name = H.name || txt(b.name, 40) || 'ग्राहक', now = new Date(), d = {}, today = RD.istToday();
  if (['service', 'ride'].includes(kind)) { if (!isDay(b.day) || b.day < today || b.day > new Date(Date.parse(today) + 60 * 864e5).toISOString().slice(0, 10)) fail(400, 'आने का दिन चुनें।'); d.day = b.day; d.slot = ['सुबह', 'दोपहर', 'शाम'].includes(b.slot) ? b.slot : 'सुबह'; d.pick = !!b.pick; }
  if (kind === 'feedback') { d.stars = Math.round(Number(b.stars)); if (!(d.stars >= 1 && d.stars <= 5)) fail(400, 'कितने तारे देंगे, चुनें।'); }
  if (['issue', 'complaint', 'chat', 'paper', 'part'].includes(kind) && text.length < 2) fail(400, 'थोड़ा लिखकर बताएँ।'); if (b.topic) d.topic = txt(b.topic, 60); if (car) d.car = [car.model, car.regHid ? '' : car.reg].filter(Boolean).join(' · ');
  d.dept = kind === 'feedback' ? 'front' : RT.deptOf(kind, text, d.topic); if (kind === 'feedback') { d.show = !!b.show && text.length > 2; d.say = text; }      // 🆕 🧭 किसका काम · ⭐ राय दिखाने की इजाज़त
  const say = [d.topic, d.day && `${d.day.split('-').reverse().join('-')}, ${d.slot}${d.pick ? ', गाड़ी घर से ले जाएँ' : ''}`, d.stars && '⭐'.repeat(d.stars), text].filter(Boolean).join('\n') || X.KINDS[kind][1];
  // चैट एक ही रहती है; बाक़ी हर बात अलग. वही बात 20 सेकंड में दोबारा = एक ही
  const same = await Thread.findOne(kind === 'chat' ? { p, kind: 'chat' } : { p, kind, createdAt: { $gte: new Date(+now - 20000) } }).lean(); let id;
  if (same && kind !== 'chat') return res.json({ id: String(same._id), again: true });
  if (same) { await Thread.updateOne({ _id: same._id }, { $push: { msgs: { $each: [{ w: 'c', n: name, t: say, at: now }], $slice: -400 } }, $inc: { newS: 1 }, $set: { last: now, st: 'new', name, 'data.dept': d.dept } }); id = String(same._id); }
  else {
    const title = kind === 'chat' ? 'बातचीत' : [X.KINDS[kind][2], d.topic].filter(Boolean).join(': '); const t = await Thread.create({ p, name, kind, title, st: 'new', data: d, msgs: [{ w: 'c', n: name, t: say, at: now }], newS: 1, newC: 0, last: now }); id = String(t._id);
    if (kind === 'part') {      // 🔩 दुकान की डिमांड सूची में. Part No दुकान वाले चुनेंगे
      const { Demand } = require('../models/PartDemand'), mine = car ? (await X.carsOf(p))[Number(b.car) || 0] : null, cid = mine && mongoose.isValidObjectId(mine.id) ? mine.id : '', reg = cid ? (await mongoose.models.Customer.findById(cid).select('registrationNo').lean())?.registrationNo || '' : car?.reg || '';
      await Demand.create({ group: `app-${id}`, who: 'cust', name: CT.nice(name), p, cid, model: car?.model || '', reg: /^[A-Z]{2}\d/i.test(reg) ? reg.toUpperCase().replace(/[^A-Z0-9]/g, '') : '', ch: car?.chassis || '', part: text.replace(/\s+/g, ' ').slice(0, 90), qty: 1, note: text.length > 90 ? text.slice(0, 200) : '', src: 'app', thread: id, by: 'ग्राहक ने ऐप से', st: 'new' });
    }
    if (d.day) { const Ap = mongoose.models.Appointment; if (Ap) { const a = await Ap.create({ localId: `cust-${id}`, title: `📱 ${X.KINDS[kind][2]}`, customerName: name, customerPhone: p, type: kind === 'service' ? 'Service' : 'Test Drive', date: d.day, time: { 'सुबह': '10:30', 'दोपहर': '13:00', 'शाम': '16:30' }[d.slot], notes: [d.car, text, d.pick && 'गाड़ी घर से लानी है'].filter(Boolean).join(' · ').slice(0, 300), status: 'scheduled', source: 'cust-app' }).catch(() => null); if (a) await Thread.updateOne({ _id: id }, { $set: { 'data.appt': String(a._id) } }); } }
  }
  RD.clear(); const [ic, , t2] = X.KINDS[kind]; X.pushShop(kind, `${ic} ${name}: ${t2}`, say.replace(/\n/g, ' · ').slice(0, 140), kind === 'part' ? '/parts?tab=demand' : `/cust-app?id=${id}`, d.dept); res.status(201).json({ id });
}));
router.post('/thread/:id', limit('say', 60, 60 * MIN), wrap(async (req, res, b) => {
  const t = await mineT(req), text = txt(b.text, 800); if (!text) fail(400, 'कुछ लिखें।'); const now = new Date();
  const dept = (['chat', 'video'].includes(t.kind) && RT.guess(text)) || t.data?.dept || RT.deptOf(t.kind, text);
  await Thread.updateOne({ _id: t._id }, { $push: { msgs: { $each: [{ w: 'c', n: t.name, t: text, at: now }], $slice: -400 } }, $inc: { newS: 1 }, $set: { last: now, 'data.dept': dept, ...(t.st === 'done' ? { st: 'new' } : {}) } }); RD.clear();
  X.pushShop(t.kind === 'complaint' ? 'complaint' : 'chat', `💬 ${t.name}`, text.slice(0, 140), `/cust-app?id=${t._id}`, dept); res.json(full(await mineT(req)));
}));

router.post('/me', limit('me', 20, 60 * MIN), wrap(async (req, res, b) => {
  const { p } = req.cust, done = [];
  if (b.name !== undefined) { const n = txt(b.name, 40); if (n.length < 2) fail(400, 'अपना नाम लिखें।'); await Acc.updateOne({ p }, { $set: { name: n } }); U.forget(p); done.push('name'); }
  if (b.email !== undefined) { const e = CT.mailOf(b.email); if (txt(b.email, 90) && !e) fail(400, 'ईमेल पता सही लिखें, जैसे ram@gmail.com'); await CT.setMail(p, e, 'ग्राहक ने'); done.push('email'); }
  if (b.stop !== undefined) { await require('../utils/msgEngine').setStop(p, !!b.stop); done.push('stop'); }
  if (b.alt) { const l = (await CT.all()).list.find(x => x.two === p && x.p.slice(-4) === String(b.alt.k)); if (!l) fail(404, 'यह नंबर नहीं मिला।'); await CT.setWho(l.p, { who: String(b.alt.who || ''), name: txt(b.alt.name, 40), by: 'ग्राहक ने' }); done.push('alt'); }
  RD.clear(); res.json({ ok: true, done });
}));
/** 🆕 📝 नया ग्राहक: अपनी और गाड़ी की जानकारी. bill चढ़ने पर असली जानकारी अपने-आप इसकी जगह ले लेती है */
router.post('/form', limit('form', 15, 60 * MIN), wrap(async (req, res, b) => {
  const { p } = req.cust, f = LK.formIn(b), e = txt(b.email, 90), mail = CT.mailOf(e); if (e && !mail) fail(400, 'ईमेल पता सही लिखें, जैसे ram@gmail.com');
  const was = (await Acc.findOne({ p }).select('form').lean())?.form; await Acc.updateOne({ p }, { $set: { form: f, name: f.name } }); if (mail) await CT.setMail(p, mail, 'ग्राहक ने'); U.forget(p); RD.clear();
  const sig = x => JSON.stringify([x?.want, (x?.cars || []).map(c => [c.reg, c.model])]); if (sig(was) !== sig(f)) X.pushShop(f.want === 'new' ? 'ride' : 'service', `🆕 ${f.name} ऐप से जुड़े`, [f.want === 'new' ? 'नई गाड़ी देखनी है' : 'सर्विस के लिए', ...f.cars.map(c => [c.model, c.reg, c.km > 0 && `${c.km.toLocaleString('en-IN')} KM`].filter(Boolean).join(' · '))].join('\n'), '/cust-app?tab=new', f.want === 'new' ? 'sales' : 'service');
  res.json({ ok: true, first: !was });
}));
router.post('/push', wrap(async (req, res, b) => {
  const s = b.sub, ok = s && /^https:\/\/([\w-]+\.)*(googleapis\.com|mozilla\.com|windows\.com|apple\.com)\//.test(String(s.endpoint || '')) && s.keys?.p256dh && s.keys?.auth; if (!b.dev) fail(400, 'फ़ोन नहीं पहचाना।');
  await U.device(req.cust.p, txt(b.dev, 80), uaOf(req), ok ? { endpoint: String(s.endpoint).slice(0, 1000), keys: { p256dh: String(s.keys.p256dh).slice(0, 200), auth: String(s.keys.auth).slice(0, 100) } } : null); res.json({ ok: true, on: !!ok });
}));
router.post('/out', wrap(async (req, res, b) => {
  if (b.all) { await Acc.updateOne({ p: req.cust.p }, { $set: { minIat: Date.now(), devices: [] } }); U.forget(req.cust.p); } else if (b.dev) await U.device(req.cust.p, txt(b.dev, 80), uaOf(req), null); res.json({ ok: true });
}));
router.use((_q, res) => res.status(404).json({ error: 'यह पता नहीं है।' }));
router.use((err, _q, res, _n) => res.status(err.type === 'entity.too.large' ? 413 : 400).json({ error: 'भेजी गई चीज़ सही नहीं है।' }));
module.exports = router;
