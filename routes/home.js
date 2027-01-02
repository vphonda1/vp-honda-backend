// ════════════════════════════════════════════════════════════════════════════
// routes/home.js — 🪞 एक ही Dashboard के लिए एक ही पता 🆕
// server.js:  app.use('/api/home', require('./routes/home'));
//   GET /            ?range=today|yesterday|week|month|lastmonth|year|all|2026-11|2025|2026-12-05   पूरा हाल (भूमिका के हिसाब से)
//   GET /list        ?type=sales&range=month&status=   उसी जगह खुलने वाली पूरी सूची (सहायक वाली ही रिपोर्ट)
//   GET /sheet       ?what=sales|service|parts|money|pays|staff|profit&range=   Excel के लिए पंक्तियाँ
//   GET /onepage     ?range=all|fy2025|2026|2026-11   📄 पूरे ऐप का सार, एक पन्ने की PDF के लिए — मालिक
//   GET /day         ?for=staffId   📄 आज के काम: साझे + अपने (utils/dayPlan.js)
//   PUT /goal        { sales, amount }   इस महीने का लक्ष्य — सिर्फ़ मालिक
//   🩺 GET /health      ऐप में क्या ख़राबी है, क्यों, कैसे ठीक होगी (utils/health.js) — मालिक
//   🔧 POST /fix        { what: 'dates'|'stock'|'bills'|'errors' }   एक बटन से ठीक — मालिक
//   💥 POST /crash      { page, msg }   फ़ोन पर पेज टूटा (हर login)
//   ⚙️ GET/PUT /settings  सारी सेटिंग्स एक जगह — मालिक
// हिसाब सब utils/homeData.js में.
// ════════════════════════════════════════════════════════════════════════════
const router = require('express').Router();
const H = require('../utils/homeData');
const C = require('../utils/assistantCore');
const { REPORTS } = require('./assistant');
const Shop = require('../models/ShopSettings');

const wrap = fn => async (req, res) => {
  try { await fn(req, res); }
  catch (e) { if (!e.http && !e.code) console.error('[home]', req.path, e.message); res.status(e.http || (e.code === 403 ? 403 : 500)).json({ error: e.http ? e.message : e.code === 403 ? '🔒 यह सिर्फ़ मालिक देख सकते हैं।' : 'सर्वर पर गड़बड़ी — थोड़ी देर बाद फिर करें।' }); }
};
const authOf = req => req.auth || { role: 'admin', staffId: '', name: '' };          // ताला बंद हो (सिर्फ़ जाँच में) तो मालिक जैसा

router.get('/', wrap(async (req, res) => res.json(await H.home(authOf(req), req.query.range))));

router.get('/list', wrap(async (req, res) => {
  const type = String(req.query.type || ''), me = await H.meOf(authOf(req));
  if (!C.ALL_TYPES.includes(type) || type === 'summary') return res.status(400).json({ error: 'यह सूची नहीं पहचानी।' });
  if (!me.can(type)) return res.status(403).json({ error: '🔒 यह जानकारी आपकी भूमिका में नहीं है।' });
  const q = { tier: me.tier, allowed: me.allowed, ptag: me.keys ? [...me.keys].sort().join() : '', user: { uid: me.uid, role: me.owner ? 'admin' : 'staff', staffId: me.id, name: me.name } };
  const r = await REPORTS[type](q, { type, range: String(req.query.range || ''), status: String(req.query.status || '').slice(0, 20), model: '', color: '', q: '', no: '' });
  res.json({ title: r.title, say: r.say, note: r.note || '', rows: (r.rows || []).map(({ pick, phoneMasked, ...x }) => x), total: r.total || 0, link: r.link });
}));

router.get('/sheet', wrap(async (req, res) => {
  const rows = await H.sheet(authOf(req), String(req.query.what || ''), req.query.range);
  if (!rows) return res.status(400).json({ error: 'यह सूची नहीं पहचानी।' });
  res.json({ rows });
}));

// 📊 🆕 चार पेजों का तैयार हिसाब (utils/pageData.js): Vehicle Sales, ग्राहक का पन्ना, Calendar, Payments
const PG = require('../utils/pageData');
router.get('/vehicles', wrap(async (req, res) => res.json(await PG.vehicles(authOf(req), String(req.query.range || 'all').slice(0, 12)))));
router.get('/customer/:id', wrap(async (req, res) => { const d = await PG.customer(authOf(req), String(req.params.id)); if (!d) return res.status(404).json({ error: 'यह ग्राहक नहीं मिला।' }); res.json(d); }));
router.get('/outside', wrap(async (req, res) => res.json(await PG.outside(authOf(req)))));      // 🆕 बाहर की गाड़ियाँ
router.get('/calendar', wrap(async (req, res) => res.json(await PG.calendar(authOf(req), String(req.query.m || '')))));
router.get('/payments', wrap(async (req, res) => res.json(await PG.payments(authOf(req)))));

router.get('/day', wrap(async (req, res) => res.json(await require('../utils/dayPlan').plan(authOf(req), String(req.query.for || '').slice(0, 30)))));      // 🆕 📄
router.put('/goal', wrap(async (req, res) => {
  if (authOf(req).role !== 'admin') return res.status(403).json({ error: '🔒 लक्ष्य सिर्फ़ मालिक बदल सकते हैं।' });
  const n = Math.round(Number(req.body?.sales)), amt = Math.round(Number(req.body?.amount) || 0);
  if (!(n >= 1 && n <= 2000)) return res.status(400).json({ error: '1 से 2000 के बीच गाड़ियों की संख्या लिखें।' });
  if (amt < 0 || amt > 1e10) return res.status(400).json({ error: 'रक़म ठीक से लिखें।' });
  await Shop.updateOne({ key: 'main' }, { $set: { salesTarget: n, salesTargetAmt: amt } }, { upsert: true });
  H.clear();
  res.json({ ok: true, sales: n, amount: amt });
}));


// ── 🩺 दिक़्क़तें और उनका इलाज ─────────────────────────────────────────────────────
const owner = (req, res, next) => (authOf(req).role === 'admin' ? next() : res.status(403).json({ error: '🔒 यह सिर्फ़ मालिक देख सकते हैं।' }));
// 📄 🆕 पूरे ऐप का सार, एक पन्ने पर (utils/onePage.js)
router.get('/onepage', owner, wrap(async (req, res) => res.json(await require('../utils/onePage').onePage(req.query.range))));
let sick = null;                                                              // 60 सेकंड याद (सारे bill पढ़ने पड़ते हैं)
router.get('/health', owner, wrap(async (req, res) => {
  if (req.query.fresh) { sick = null; H.clear(); }
  const ver = String(req.query.ver || '').slice(0, 20);
  if (!sick || sick.ver !== ver || Date.now() - sick.t > 60000) { const mine = { t: Date.now(), ver, p: require('../utils/health').report(ver) }; sick = mine; mine.p.catch(() => { if (sick === mine) sick = null; }); }
  res.json({ ...(await sick.p), up: Math.round(process.uptime()) });      // 🆕 up = सर्वर कितनी देर से जागा है (देर का सही कारण इसी से)
}));
require('../utils/reminderData').also.push(() => { sick = null; });
router.post('/fix', owner, wrap(async (req, res) => {
  const what = String(req.body?.what || ''), { serial } = require('../utils/partStock');
  if (what === 'dates') { const r = await serial(require('../utils/billDates').settleDates); return res.json({ ok: true, say: r.records ? `✅ ${r.changed} bill अपनी असली तारीख़ में आ गए` : 'पहले Excel की Record sheet import करें।' }); }
  if (what === 'stock') { const r = await serial(() => require('../utils/inventory').settle()); H.clear(); return res.json({ ok: true, say: `✅ stock मिलाया: ${r.filled} parts का हिसाब ताज़ा, ${r.merged} दोहरे जुड़े` }); }
  if (what === 'bills') {                                                      // 🆕 🏍️ पुराने import वाले गाड़ी bill: नंबर और रक़म Excel की बिक्री से
    const I = require('../utils/billImport'), r = await serial(async () => { I.cool(); const x = await I.healVehicles(I.importCtx()); I.cool(); return x; }); H.clear(); require('../utils/reminderData').clear(); sick = null;
    const did = [r.renumbered && `${r.renumbered} को सही नंबर`, r.priced && `${r.priced} को रक़म`, r.removed && `${r.removed} दोहरे हटे (60 दिन तक इंपोर्ट केंद्र से वापस ला सकते हैं)`].filter(Boolean);
    return res.json({ ok: true, ...r, say: `${did.length ? `✅ ${did.join(', ')}।` : 'इनमें से कोई bill Excel की बिक्री से पक्का नहीं मिला।'}${r.left ? ` ${r.left} bill की PDF फिर से डालनी होगी, उनमें नाम, फ़ोन और चेसिस में से कुछ नहीं मिला।` : ''}` });
  }
  if (what === 'errors') { await require('../models/ErrorLog').deleteMany({}); sick = null; return res.json({ ok: true, say: '✅ पुरानी गड़बड़ियों की सूची साफ़' }); }
  res.status(400).json({ error: 'यह काम नहीं पहचाना।' });
}));
router.post('/crash', wrap(async (req, res) => {
  const a = authOf(req);
  if (C.rateOk(`crash:${a.uid || a.staffId}`, 10, 10 * 60000)) await require('../utils/errorLog').note('page', String(req.body?.page || '').slice(0, 80), String(req.body?.msg || '').slice(0, 300), a.name, String(req.body?.ver || ''));
  res.json({ ok: true });
}));

// ── ⚙️ सारी सेटिंग्स एक जगह ─────────────────────────────────────────────────────
const PU = require('../utils/popup'), LV = require('./leaves'), SL = require('../utils/salaryCalc');
const day = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(v)), hm = v => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || ''));
const bad = (m, f) => Object.assign(new Error(m), { http: 400, field: f });
async function settingsOut() {
  const [s0, stamp, staff] = await Promise.all([Shop.findOne({ key: 'main' }).lean(), Shop.findOne({ key: 'stamp' }).select('stamp').lean(), require('mongoose').models.Staff.find({ active: { $ne: false } }).select('staffId name position').lean()]), s = s0 || {}, mgr = LV.managerOf(s, staff);
  const roles = {}; for (const st of staff) { const id = String(st.staffId ?? st._id); roles[id] = await require('./sop').roleOfStaff(id).catch(() => ''); }
  const people = staff.map(x => ({ id: String(x.staffId ?? x._id), name: x.name, position: x.position || '', role: roles[String(x.staffId ?? x._id)] || 'other' }));
  return {
    att: { lat: s.shopLat ?? null, lng: s.shopLng ?? null, radius: Number(s.allowedRadius) || 100, start: s.workStartTime || '09:00', late: s.lateAfter || '09:30', end: s.workEndTime || '19:00', latePenalty: Number(s.latePenalty ?? 50) || 0, from: s.attendanceRulesStartDate || '' },
    leave: { managerId: s.leaveManagerId || '', manager: mgr ? mgr.name : '', penalty: Number(s.leavePenalty ?? 50) || 0, from: s.leaveRulesStartDate || SL.LEAVE_RULES_FROM || '2027-01-01' },
    goal: { sales: Number(s.salesTarget) || '', amount: Number(s.salesTargetAmt) || '' },
    service: { firstDays: 30, firstKm: 1000, gapDays: 120, gapKm: 5000, ...(s.service || {}) },
    popup: { parts: Object.fromEntries(Object.entries(PU.PARTS).map(([k, [ic, t, d]]) => [k, { ic, t, d }])), roles: PU.ROLES, now: Object.fromEntries(Object.keys(PU.ROLES).map(r => [r, PU.listFor(s.popup, r, false)])), std: PU.DEFAULT, notice: s.popup?.notice || '', noticeTill: s.popup?.noticeTill || '' },
    remind: { single: Array.isArray(s.remind?.single) ? s.remind.single : [], now: require('../utils/reminderSender').singleIds(staff, s), phones: [...await require('../utils/notify').phones()] },      // 🆕 🔔
    perms: await (async () => { const P = require('../utils/perms'), T = await P.table(); return { keys: P.KEYS, roles: P.ROLES, std: P.DEFAULT, now: Object.fromEntries(Object.keys(P.ROLES).map(r => [r, P.known(s.perms?.roles?.[r]) || P.DEFAULT[r]])), staff: people.map(x => { const t = T.by.get(x.id); return { id: x.id, name: x.name, pos: x.position, role: t?.role || 'other', keys: t ? [...t.keys] : [], own: !!t?.own }; }) }; })(),      // 🆕 🔐
    stamp: !!stamp?.stamp, staff: people, mail: require('../utils/accounts').senders().email,
  };
}
router.get('/settings', owner, wrap(async (_req, res) => res.json(await settingsOut())));
router.put('/settings', owner, wrap(async (req, res) => {
  const b = req.body || {}, v = b.value || {}, set = {}, int = (x, lo, hi, m, f) => { const n = Math.round(Number(x)); if (x === '' || x === null || x === undefined || !(n >= lo && n <= hi)) throw bad(m, f); return n; };
  if (b.part === 'att') {
    if (v.lat !== null && v.lat !== '' && v.lat !== undefined) { const la = Number(v.lat), ln = Number(v.lng); if (!(la > 6 && la < 38 && ln > 68 && ln < 98)) throw bad('GPS जगह भारत के अंदर की नहीं लग रही। दोबारा "📍 यही जगह लें" दबाएँ।', 'lat'); set.shopLat = la; set.shopLng = ln; }
    set.allowedRadius = int(v.radius, 100, 2000, 'दूरी 100 से 2000 मीटर के बीच रखें।', 'radius');
    for (const [k, f] of [['start', 'workStartTime'], ['late', 'lateAfter'], ['end', 'workEndTime']]) { if (!hm(v[k])) throw bad('समय सही भरें।', k); set[f] = v[k]; }
    if (v.late < v.start) throw bad('"देर कब से" खुलने के समय से पहले नहीं हो सकता।', 'late');
    set.latePenalty = int(v.latePenalty, 0, 5000, 'देर की कटौती ₹0 से ₹5000 के बीच रखें।', 'latePenalty');
    if (v.from && !day(v.from)) throw bad('तारीख़ सही भरें।', 'from'); set.attendanceRulesStartDate = v.from || '';
  } else if (b.part === 'leave') {
    const staff = await require('mongoose').models.Staff.find({ active: { $ne: false } }).select('staffId').lean();
    if (v.managerId && !staff.some(s => String(s.staffId ?? s._id) === String(v.managerId))) throw bad('यह कर्मचारी चालू सूची में नहीं है।', 'managerId');
    set.leaveManagerId = String(v.managerId || ''); set.leavePenalty = int(v.penalty, 0, 5000, 'कटौती ₹0 से ₹5000 के बीच रखें।', 'penalty');
    if (!day(v.from)) throw bad('तारीख़ सही भरें।', 'from'); set.leaveRulesStartDate = v.from;
  } else if (b.part === 'goal') {
    set.salesTarget = int(v.sales, 1, 2000, '1 से 2000 के बीच गाड़ियों की संख्या लिखें।', 'sales'); set.salesTargetAmt = v.amount ? int(v.amount, 0, 1e10, 'रक़म ठीक से लिखें।', 'amount') : 0;
  } else if (b.part === 'service') {
    set.service = { firstDays: int(v.firstDays, 7, 120, 'पहली सर्विस 7 से 120 दिन के बीच रखें।', 'firstDays'), firstKm: int(v.firstKm, 300, 5000, 'पहली सर्विस 300 से 5000 KM के बीच रखें।', 'firstKm'), gapDays: int(v.gapDays, 45, 365, 'सर्विस का अंतर 45 से 365 दिन के बीच रखें।', 'gapDays'), gapKm: int(v.gapKm, 1000, 15000, 'सर्विस का अंतर 1000 से 15000 KM के बीच रखें।', 'gapKm') };
  } else if (b.part === 'remind') {                                             // 🆕 🔔 एक-एक रिमाइंडर किसके फ़ोन पर
    const ids = (await require('mongoose').models.Staff.find({ active: { $ne: false } }).select('staffId').lean()).map(x => String(x.staffId ?? x._id)), l = [...new Set((Array.isArray(v.single) ? v.single : []).map(String))]; if (l.some(x => x !== 'admin-1' && !ids.includes(x))) throw bad('यह कर्मचारी चालू सूची में नहीं है।', 'single'); set.remind = { single: l };
  } else if (b.part === 'perms') {                                              // 🆕 🔐 किसको क्या दिखे: { role | id, keys | null (= पहले जैसा) }
    const P = require('../utils/perms'), old = (await Shop.findOne({ key: 'main' }).select('perms').lean())?.perms || {}, p = { roles: { ...(old.roles || {}) }, staff: { ...(old.staff || {}) } }, keys = v.keys === null ? null : P.known(v.keys); if (v.keys !== null && !keys) throw bad('सूची सही नहीं आई, पेज 🔄 करके फिर करें।');
    const at = v.id ? p.staff : p.roles, k = String(v.id || v.role || ''); if (v.id ? !(await P.table()).by.has(k) : !P.ROLES[k]) throw bad(v.id ? 'यह कर्मचारी चालू सूची में नहीं है।' : 'यह पद नहीं पहचाना।'); if (keys) at[k] = keys; else delete at[k]; set.perms = p; P.clear();
  } else if (b.part === 'popup') {
    const old = (await Shop.findOne({ key: 'main' }).select('popup').lean())?.popup || {}, p = { ...old, roles: { ...(old.roles || {}) } };
    if (v.role !== undefined) { if (!PU.ROLES[v.role]) throw bad('यह पद नहीं पहचाना।'); if (v.list === null) delete p.roles[v.role]; else p.roles[v.role] = PU.known(v.list) || []; }
    if (v.notice !== undefined) { p.notice = String(v.notice || '').trim().slice(0, 300); if (v.noticeTill && !day(v.noticeTill)) throw bad('तारीख़ सही भरें।', 'noticeTill'); p.noticeTill = v.noticeTill || ''; }
    set.popup = p;
  } else throw bad('यह सेटिंग नहीं पहचानी।');
  await Shop.updateOne({ key: 'main' }, { $set: set }, { upsert: true });
  H.clear(); require('../utils/reminderData').clear();
  res.json({ ok: true, ...(await settingsOut()) });
}));

module.exports = router;
