// ════════════════════════════════════════════════════════════════════════════
// routes/cust.js — 📱 ग्राहक ऐप, दुकान की तरफ़ से 🆕      server.js: app.use('/api/cust', require('./routes/cust'))
// ════════════════════════════════════════════════════════════════════════════
//   जिनके पास "ग्राहक ऐप के संदेश" का हक़ है (utils/perms.js: capp):
//     GET /desk                 बातें, जिनका जवाब बाक़ी है · code भेजने बाक़ी · कौन-कौन जुड़ा
//     GET /thread/:id           पढ़ना · POST /thread/:id { text } जवाब · POST /thread/:id/st { st } · POST /thread/:id/call { link } वीडियो कॉल
//     POST /code/:id            login का code WhatsApp से भेज दिया
//     GET  /joined              🆕 जिन्होंने ऐप में ख़ुद अपनी गाड़ी की जानकारी भरी · POST /joined { p, reg, on } bill पर दूसरा नंबर हो तो गाड़ी जोड़ना (utils/custLink.js)
//   जो भी ग्राहक से मिलते हैं (customers | sale | enquiry | msg | service | capp):
//     POST /invite { p, n }     ऐप का link और WhatsApp का संदेश
//     POST /visit               👁️ showroom विज़िटर: नाम, नंबर, किसलिए, साथ वाले · POST /visit/ok { id, i, code } नंबर पक्का
//   मालिक: GET|PUT /set · POST /news · GET /people · POST /block
// ════════════════════════════════════════════════════════════════════════════
const router = require('express').Router(), mongoose = require('mongoose');
const U = require('../utils/custAuth'), X = require('../utils/custApp'), H = require('../utils/homeData'), CT = require('../utils/contacts'), RD = require('../utils/reminderData'), N = require('../utils/notify'), { Acc, Thread, Code, News } = require('../models/CustApp'), Info = require('../models/ContactInfo');

const fail = (http, m) => { throw Object.assign(new Error(m), { http }); }, txt = (v, n) => String(v ?? '').replace(/\r/g, '').trim().slice(0, n);
const wrap = fn => async (req, res) => { try { const me = await H.meOf(req.auth || { role: 'admin', name: '' }); await fn(req, res, req.body || {}, me); } catch (e) { if (!e.http) console.error('[cust]', e.message); res.status(e.http || 500).json({ error: e.http ? e.message : 'सर्वर पर गड़बड़ी, थोड़ी देर बाद फिर करें।' }); } };
const by = me => (me.owner ? 'मालिक' : me.name || 'स्टाफ़'), ph = v => { const p = CT.mobs(v)[0]; if (!p) fail(400, 'मोबाइल नंबर 10 अंकों का सही भरें।'); return p; };
const first = n => CT.nice(n).toLowerCase().replace(/(^|\s)([a-z])/g, (_, a, b) => a + b.toUpperCase());

const RT = require('../utils/custRoute');      // 🆕 🧭 किसका काम
/** हर हिस्से में अभी कौन-कौन, और उनमें यह login किसमें है */
const depts = async (route, id) => { const all = await X.staffAll(), o = {}; for (const [k, [i, n]] of Object.entries(RT.DEPT)) { const w = RT.people(k, all, route); o[k] = { i, n, who: w.map(x => x.name.split(' ')[0]), ids: w.map(x => x.id), me: w.some(x => x.id === id) }; } return o; };
// ── 💬 बातें ──────────────────────────────────────────────────────────────────
const row = t => ({ id: String(t._id), p: t.p, n: t.name, k: t.kind, t: t.title, st: t.st, new: t.newS || 0, last: t.last, dept: t.data?.dept || (t.kind === 'feedback' ? 'front' : RT.deptOf(t.kind, t.title)), show: t.data?.show ? (t.data.ok ? 2 : 1) : 0, say: String(t.msgs?.at(-1)?.t || '').slice(0, 90), w: t.msgs?.at(-1)?.w || 'c', stars: t.data?.stars || 0, day: t.data?.day || '', slot: t.data?.slot || '', car: t.data?.car || '' });
router.get('/desk', wrap(async (req, res, _b, me) => {
  const [l, codes, acc, push, ct] = await Promise.all([Thread.find({}).select({ p: 1, name: 1, kind: 1, title: 1, st: 1, newS: 1, last: 1, data: 1, msgs: { $slice: -1 } }).sort({ last: -1 }).limit(200).lean(), Code.find({ why: 'login', used: 0, sent: '', exp: { $gt: new Date() } }).sort({ createdAt: -1 }).limit(30).lean(), Acc.countDocuments({}), Acc.countDocuments({ 'devices.push.endpoint': { $exists: true } }), CT.all().catch(() => ({ list: [] }))]);
  const who = new Map(ct.list.map(x => [x.p, x])), stars = l.filter(t => t.kind === 'feedback' && t.data?.stars).map(t => t.data.stars);
  const dp = await depts((await X.conf()).route, String(req.auth?.staffId || '')).catch(() => ({}));
  res.json({ owner: me.owner, depts: Object.fromEntries(Object.entries(dp).map(([k, { ids, ...x }]) => [k, x])), kinds: Object.fromEntries(Object.entries(X.KINDS).map(([k, [i, , t]]) => [k, [i, t]])), rows: l.map(row), acc, push, avg: stars.length ? Math.round(stars.reduce((a, b) => a + b, 0) / stars.length * 10) / 10 : 0, nStars: stars.length,
    codes: codes.map(c => { const w = who.get(c.p); return { id: c._id, p: c.p, n: w?.n || c.name || '', known: !!w, veh: w?.veh || '', at: c.createdAt, code: U.digitsOf(c) }; }) });
}));
const get = async id => { const t = mongoose.isValidObjectId(id) ? await Thread.findById(id).lean() : null; if (!t) fail(404, 'यह बात नहीं मिली, शायद हट गई।'); return t; };
const full = async t => { const w = (await CT.all().catch(() => ({ list: [] }))).list.find(x => x.p === t.p), a = await Acc.findOne({ p: t.p }).select('devices on').lean(); return { ...row(t), msgs: (t.msgs || []).slice(-300), to: w?.to || '', veh: w?.veh || '', reg: w?.reg || '', bell: !!a?.devices?.some(d => d.push?.endpoint), topic: t.data?.topic || '', link: t.data?.link || '', pick: !!t.data?.pick }; };
router.get('/thread/:id', wrap(async (req, res) => { const t = await get(req.params.id); if (t.newS) { await Thread.updateOne({ _id: t._id }, { $set: { newS: 0 } }); RD.clear(); } res.json(await full(t)); }));
const say = async (t, me, text, set = {}) => { const now = new Date(); await Thread.updateOne({ _id: t._id }, { $push: { msgs: { $each: [{ w: 's', n: by(me), t: text, at: now }], $slice: -400 } }, $inc: { newC: 1 }, $set: { last: now, newS: 0, ...(t.st === 'new' ? { st: 'doing' } : {}), ...set } }); RD.clear(); };
router.post('/thread/:id', wrap(async (req, res, b, me) => {
  const t = await get(req.params.id), text = txt(b.text, 1200); if (!text) fail(400, 'जवाब लिखें।'); await say(t, me, text);
  const r = await X.pushCust([t.p], '💬 V P HONDA का जवाब आया', text.slice(0, 140), `/my/?t=${t._id}`, `vpc-${t._id}`); res.json({ ...(await full(await get(t._id))), sent: r.sent });
}));
// 🧭 यह काम किसी और का है → उसके पास भेजो
router.post('/thread/:id/to', wrap(async (req, res, b, me) => {
  const t = await get(req.params.id), d = String(b.dept || ''); if (!RT.DEPT[d]) fail(400, 'किसके पास भेजना है, चुनें।'); await Thread.updateOne({ _id: t._id }, { $set: { 'data.dept': d } }); RD.clear();
  const r = await X.pushShop(t.kind, `➡️ ${t.name}: ${t.title || 'बातचीत'}`, `${by(me)} ने आपके पास भेजा। ${String(t.msgs?.at(-1)?.t || '').replace(/\n/g, ' · ').slice(0, 100)}`, `/cust-app?id=${t._id}`, d); res.json({ ...(await full(await get(t._id))), sentTo: r.names });
}));
// ⭐ राय showroom वाले पन्ने पर दिखाना (सिर्फ़ मालिक, और तभी जब ग्राहक ने हाँ कहा हो)
router.post('/thread/:id/show', wrap(async (req, res, b) => { const t = await get(req.params.id); if (t.kind !== 'feedback' || !t.data?.show) fail(400, 'ग्राहक ने यह राय दिखाने की इजाज़त नहीं दी है।'); await Thread.updateOne({ _id: t._id }, { $set: { 'data.ok': !!b.on } }); RD.clear(); res.json(await full(await get(t._id))); }));
router.post('/thread/:id/st', wrap(async (req, res, b, me) => { const t = await get(req.params.id), st = ['new', 'doing', 'done'].includes(b.st) ? b.st : fail(400, 'क्या करना है, नहीं समझा।'); if (st === 'done' && t.st !== 'done') { await say(t, me, '✅ यह काम पूरा हुआ। कुछ और हो तो यहीं लिखें।', { st }); X.pushCust([t.p], `✅ ${t.title || 'आपका काम'} पूरा हुआ`, 'कुछ और हो तो ऐप में लिखें', `/my/?t=${t._id}`, `vpc-${t._id}`); if (t.data?.appt) await mongoose.models.Appointment?.updateOne({ _id: t.data.appt }, { $set: { status: 'done' } }).catch(() => {}); } else await Thread.updateOne({ _id: t._id }, { $set: { st, newS: 0 } }); RD.clear(); res.json(await full(await get(t._id))); }));
// 📹 हर कॉल का नया link. दुकान का पक्का Meet link ग्राहक को कभी नहीं जाता, वरना वह हमारी मीटिंग में आ सकता है
router.post('/thread/:id/call', wrap(async (req, res, b, me) => {
  const t = await get(req.params.id), shop = (await require('../models/ShopSettings').findOne({ key: 'main' }).select('meetLink').lean())?.meetLink || '', own = b.link ? require('./meetings').cleanLink(b.link) : ''; if (b.link && !own) fail(400, 'यह वीडियो कॉल का link नहीं लगता।'); if (own && shop && own === shop) fail(400, 'यह दुकान की मीटिंग वाला पक्का link है। ग्राहक को यह न दें, Google Meet में नई मीटिंग बनाकर उसका link डालें।');
  const link = own || `https://meet.jit.si/VPHonda-${require('crypto').randomBytes(9).toString('hex')}`; await say(t, me, '📹 वीडियो कॉल शुरू हो गई है। ऊपर "जुड़ें" दबाएँ।', { 'data.link': link, st: 'doing' });
  const r = await X.pushCust([t.p], '📹 V P HONDA वीडियो कॉल पर है', 'जुड़ने के लिए दबाएँ', `/my/?t=${t._id}`, `vpc-call-${t._id}`, { call: 1 }); res.json({ link, sent: r.sent, thread: await full(await get(t._id)) });
}));
router.post('/code/:id', wrap(async (req, res, _b, me) => { const r = await Code.updateOne({ _id: String(req.params.id).slice(0, 40), why: 'login' }, { $set: { sent: 'wa', by: by(me) } }); if (!r.matchedCount) fail(404, 'यह code पुराना हो गया।'); RD.clear(); res.json({ ok: true }); }));

// ── 🆕 नए ग्राहक ───────────────────────────────────────────────────────────────
const LK = require('../utils/custLink');
router.get('/joined', wrap(async (_q, res) => res.json({ rows: await LK.rows() })));
router.post('/joined', wrap(async (_q, res, b, me) => { await LK.link(ph(b.p), b.reg, b.on !== false, by(me)); res.json({ rows: await LK.rows() }); }));

// ── 📱 ऐप का link ──────────────────────────────────────────────────────────────
const linkFor = async (p, n, who) => `${X.APP}?k=${(await U.newCode(p, 'link', { name: first(n), by: who }))._id}`;
const inviteText = (n, url, cust) => `नमस्ते ${first(n) || ''} जी 🙏\n\n${cust ? 'आपकी गाड़ी की पूरी जानकारी अब आपके फ़ोन में: गाड़ी के नंबर, सर्विस की तारीख़, सर्विस बुकिंग, शिकायत और सीधे हमसे बात।' : 'V P HONDA का ऐप: नई गाड़ी, test ride, सर्विस और सीधे हमसे बात।'}\n\n📱 यह link सिर्फ़ आपके इसी नंबर के लिए है, 7 दिन चलेगा:\n${url}\n\nखोलकर अपना मोबाइल नंबर भरें, फिर "फ़ोन में रखें" दबाएँ।\n\n*V P HONDA*, भोपाल`;
router.post('/invite', wrap(async (_q, res, b, me) => {
  const p = ph(b.p), ct = (await CT.all()).list.find(x => x.p === p), a = await Acc.findOne({ p }).select('on seen').lean(); if (a?.on === false) fail(400, 'इनका ऐप मालिक ने बंद किया है।'); if (ct?.two && ct.who !== 'self' && ct.who !== 'nom') fail(400, 'यह ग्राहक का दूसरा नंबर है। पहले पक्का करें कि किसका है, या मुख्य नंबर पर भेजें।');
  const n = txt(b.n, 60) || ct?.n || '', url = await linkFor(p, n, by(me)); res.json({ url, text: inviteText(n, url, !!ct?.g?.sale || ct?.g?.sale === ''), joined: !!a?.seen });
}));

// ── 👁️ showroom में आए लोग ───────────────────────────────────────────────────────
const WHY = ['Purchase', 'Service', 'Spare Parts', 'Insurance', 'Look', 'General Inquiry'], REL = ['परिवार', 'दोस्त', 'साथ में', 'दूसरा'];
/** एक आदमी के लिए स्वागत का संदेश: code (नंबर पक्का करने को), ऐप का link, group का link */
async function welcome(p, n, who) {
  const cf = await X.conf(), c = await U.newCode(p, 'visit', { name: first(n), by: who }), url = await linkFor(p, n, who), body = cf.welcome || 'V P HONDA में आने के लिए धन्यवाद।';
  return { code: c._id, text: `नमस्ते ${first(n)} जी 🙏\n\n${body}\n\n🔢 आपका code: *${U.digitsOf(c)}*\n(showroom में बता दें, ताकि आपका नंबर पक्का हो जाए)\n\n📱 हमारा ऐप: नई गाड़ी, test ride, सर्विस और सीधे हमसे बात। link सिर्फ़ आपके नंबर के लिए है:\n${url}${cf.group ? `\n\n📢 ऑफ़र और नई गाड़ी की ख़बर के लिए जुड़ें:\n${cf.group}` : ''}\n\nसंदेश न चाहिए तो "बंद" लिखकर भेज दें।\n\n*V P HONDA*, नरसिंहगढ़ रोड, भोपाल` };
}
router.post('/visit', wrap(async (_q, res, b, me) => {
  const V = require('../models/Visitor'), name = txt(b.name, 60), p = b.phone ? ph(b.phone) : ''; if (name.length < 2) fail(400, 'नाम भरें।'); if (!p) fail(400, 'मोबाइल नंबर भरें।'); if (!b.ok) fail(400, 'संदेश भेजने से पहले उनसे पूछ लें, फिर "पूछ लिया" पर निशान लगाएँ।');
  const party = (Array.isArray(b.party) ? b.party : []).slice(0, 8).map(x => ({ name: txt(x.name, 60), phone: String(x.phone || '').trim() ? ph(x.phone) : '', rel: REL.includes(x.rel) ? x.rel : 'साथ में', ok: false })).filter(x => x.name || x.phone); if (party.some(x => x.phone === p) || new Set(party.map(x => x.phone).filter(Boolean)).size !== party.filter(x => x.phone).length) fail(400, 'एक ही मोबाइल नंबर दो बार लिखा है।');
  const why = WHY.includes(b.purpose) ? b.purpose : 'Look', localId = txt(b.formId, 40) || `v-${Date.now()}`, day = s => (/^\d{4}-\d\d-\d\d$/.test(String(s || '')) ? s : '');
  let v = await V.findOne({ localId }).lean(); const again = !!v;
  if (!v) { const d = await V.create({ localId, name, phone: p, email: CT.mailOf(b.email), purpose: why, interestedModel: txt(b.model, 60), budget: txt(b.budget, 12), notes: txt(b.notes, 300), source: txt(b.source, 30) || 'Walk-in', handledBy: txt(b.handledBy, 60) || (me.owner ? '' : me.name), visitTime: new Date().toISOString(), stage: why === 'Look' ? 'contacted' : 'new', nextFollowUp: day(b.next), followUps: [], converted: false, party, consent: new Date().toISOString(), addedBy: by(me) }); v = d.toObject ? d.toObject() : d; }
  RD.clear(); const known = (await CT.all().catch(() => ({ list: [] }))).list.find(x => x.p === p), all = [{ i: -1, name, phone: p }, ...(v.party || []).map((x, i) => ({ i, name: x.name, phone: x.phone }))].filter(x => x.phone), people = [];
  for (const x of all) people.push({ ...x, ...(await welcome(x.phone, x.name || name, by(me))) }); const cf = await X.conf();
  let sms = false; if (require('../utils/accounts').senders().sms && b.sms) sms = true;
  res.status(again ? 200 : 201).json({ id: String(v._id), people, group: !!cf.group, sms, cust: known && 'sale' in (known.g || {}) ? { n: known.n, veh: known.veh, to: known.to } : null });
}));
router.post('/visit/ok', wrap(async (_q, res, b) => {
  const V = require('../models/Visitor'), v = mongoose.isValidObjectId(String(b.id)) ? await V.findById(b.id).lean() : null; if (!v) fail(404, 'यह विज़िटर नहीं मिला।'); const i = Number(b.i), at = i < 0 ? v : v.party?.[i]; if (!at) fail(404, 'यह नाम नहीं मिला।');
  const c = await U.checkCode(b.code, b.digits, 'visit'); if (!c || c.p !== at.phone) fail(400, 'code नहीं मिला। WhatsApp में आए 6 अंक देखकर भरें।');
  await V.updateOne({ _id: v._id }, { $set: i < 0 ? { phoneOk: true } : { [`party.${i}.ok`]: true } }); await Info.updateOne({ p: at.phone }, { $set: { ok: true } }, { upsert: true }); RD.clear(); res.json({ ok: true });
}));

// ── 📱 code का SMS (सिर्फ़ मालिक: utils/apiLock.js) 🆕 ─────────────────────────────────────
const OS = require('../utils/otpSms');
router.get('/sms', wrap(async (req, res) => res.json(await OS.state(!!req.query.new))));
router.put('/sms', wrap(async (_q, res, b) => { await OS.choose(b); res.json(await OS.state()); }));
router.post('/sms/test', wrap(async (_q, res, b) => { const p = ph(b.p); if (!require('../utils/assistantCore').rateOk('smstest', 10, 3600000)) fail(429, 'एक घंटे में 10 जाँच हो चुकीं। थोड़ी देर बाद करें।'); const r = await OS.send(p, '123456', 10); res.json({ ...(await OS.state()), test: { ok: r.ok, why: r.why || '' } }); }));

// ── 🔓 ताला हटाना: ग्राहक का या स्टाफ़ का (सिर्फ़ मालिक: utils/apiLock.js) 🆕 ──────────────────────
const G = require('../utils/loginGate'), AC = require('../utils/accounts');
const locks = async () => { const who = new Map(((await CT.all().catch(() => null))?.list || []).map(x => [x.p, x.n])); return { cust: G.locked().map(x => ({ ...x, name: who.get(x.p) || x.name || '' })), staff: await AC.lockedStaff() }; };
router.get('/locks', wrap(async (_q, res) => res.json(await locks())));
router.post('/unlock', wrap(async (_q, res, b) => { let who = ''; if (b.uid) who = await AC.unlockStaff(String(b.uid)); else { const p = ph(b.p); G.unlock(p); who = p; } res.json({ ...(await locks()), done: who }); }));

// ── 👑 मालिक ───────────────────────────────────────────────────────────────────
router.get('/set', wrap(async (_q, res) => { const c = await X.conf(), all = await X.staffAll().catch(() => []); res.json({ ...c, depts: await depts(c.route, '').catch(() => ({})), people: all.filter(x => x.keys.has('capp')).map(x => ({ id: x.id, name: x.name, pos: x.position })), std: X.STD, kinds: Object.fromEntries(Object.entries(X.KINDS).map(([k, [i, t]]) => [k, [i, t]])), acc: await Acc.countDocuments({}), sms: require('../utils/otpSms').good(), link: X.APP }); }));
router.put('/set', wrap(async (_q, res, b) => {
  const s = {}, url = (v, re, m) => { const u = txt(v, 300); if (u && !re.test(u)) fail(400, m); return u; };
  if (b.about !== undefined) s.about = txt(b.about, 900); if (b.why !== undefined) s.why = (Array.isArray(b.why) ? b.why : []).map(x => txt(x, 120)).filter(Boolean).slice(0, 10); if (b.hours !== undefined) s.hours = txt(b.hours, 60); if (b.address !== undefined) s.address = txt(b.address, 160); if (b.welcome !== undefined) s.welcome = txt(b.welcome, 400);
  if (b.map !== undefined) s.map = url(b.map, /^https:\/\/(maps\.app\.goo\.gl|goo\.gl|maps\.google\.com|www\.google\.com\/maps|g\.co|g\.page)\S*/i, 'Google Maps का link डालें।'); if (b.group !== undefined) s.group = url(b.group, /^https:\/\/(chat\.whatsapp\.com|(www\.)?whatsapp\.com\/channel)\/\S+$/i, 'WhatsApp group (chat.whatsapp.com/…) या channel (whatsapp.com/channel/…) का link डालें।');
  if (b.phones !== undefined) { s.phones = (Array.isArray(b.phones) ? b.phones : []).filter(x => txt(x.p, 20)).slice(0, 5).map(x => ({ n: txt(x.n, 30) || 'Showroom', p: ph(x.p) })); if (!s.phones.length) fail(400, 'कम से कम एक फ़ोन नंबर रखें।'); }
  // 🆕 सजावट वाले शब्द, फ़ोटो, Google review, और किसकी बात किसके पास
  if (b.title !== undefined) s.title = txt(b.title, 90) || X.STD.title; if (b.letter !== undefined) s.letter = txt(b.letter, 1500); if (b.sign !== undefined) s.sign = txt(b.sign, 120);
  if (b.cards !== undefined) s.cards = (Array.isArray(b.cards) ? b.cards : []).map(x => ({ i: txt(x.i, 8), t: txt(x.t, 40), d: txt(x.d, 140) })).filter(x => x.t).slice(0, 8);
  if (b.photos !== undefined) s.photos = (Array.isArray(b.photos) ? b.photos : []).filter(u => /^https:\/\/res\.cloudinary\.com\/[\w\-./%,:]+$/.test(String(u))).slice(0, 6);
  if (b.review !== undefined) s.review = url(b.review, /^https:\/\/(g\.page|g\.co|maps\.app\.goo\.gl|goo\.gl|search\.google\.com|www\.google\.com|maps\.google\.com)\/\S+$/i, 'Google review का link डालें (Google Business Profile → "Ask for reviews")।');
  if (b.route !== undefined) s.route = Object.fromEntries(Object.keys(RT.DEPT).map(k => [k, (Array.isArray(b.route?.[k]) ? b.route[k] : []).map(x => txt(x, 30)).slice(0, 6)]));
  if (b.price !== undefined) s.price = !!b.price; if (b.remind !== undefined) s.remind = !!b.remind; if (b.off !== undefined) s.off = (Array.isArray(b.off) ? b.off : []).filter(k => X.KINDS[k]); if (b.hold !== undefined) s.hold = { on: !!b.hold.on, reg: !!b.hold.reg, ins: !!b.hold.ins };
  if (!Object.keys(s).length) fail(400, 'कुछ बदला नहीं।'); await X.saveConf(s); res.json({ ok: true, ...(await X.conf()) });
}));
router.post('/news', wrap(async (_q, res, b, me) => {
  const title = txt(b.title, 80), body = txt(b.body, 600), to = ['all', 'sale', 'visit'].includes(b.to) ? b.to : 'all'; if (title.length < 3) fail(400, 'सूचना का शीर्षक लिखें।'); if (await News.findOne({ title, body, createdAt: { $gte: new Date(Date.now() - 60000) } }).lean()) fail(409, 'यह सूचना अभी-अभी भेजी जा चुकी है।');
  const acc = await Acc.find({ on: { $ne: false } }).select('p').lean(), sale = new Set((await CT.all()).list.filter(x => 'sale' in x.g).map(x => x.p)), stop = CT.stopSet(await CT.conf()), ps = acc.map(a => a.p).filter(p => !stop.has(p) && (to === 'all' || (to === 'sale') === sale.has(p))), r = ps.length ? await X.pushCust(ps, title, body, '/my/?news=1') : { sent: 0, people: 0 };
  await News.create({ title, body, to, by: by(me), sent: r.people }); res.json({ ok: true, people: ps.length, sent: r.people });
}));
router.get('/people', wrap(async (_q, res) => { const [l, news, ct] = await Promise.all([Acc.find({}).sort({ seen: -1 }).limit(1000).lean(), News.find({}).sort({ createdAt: -1 }).limit(10).lean(), CT.all()]), W = new Map(ct.list.map(x => [x.p, x])); res.json({ rows: l.map(a => { const w = W.get(a.p); return { p: a.p, n: w?.n || a.name || '', veh: w?.veh || '', to: w?.to || '', cust: !!w && 'sale' in w.g, on: a.on !== false, seen: a.seen, bell: !!a.devices?.some(d => d.push?.endpoint), at: a.createdAt }; }), news: news.map(n => ({ t: n.title, b: n.body, to: n.to, n: n.sent, at: n.createdAt })) }); }));
router.post('/block', wrap(async (_q, res, b) => { const p = ph(b.p), on = b.on !== false; await Acc.updateOne({ p }, { $set: { on, ...(on ? {} : { minIat: Date.now(), devices: [] }) } }, { upsert: true }); U.forget(p); res.json({ ok: true, on }); }));
module.exports = router;
