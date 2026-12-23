// ════════════════════════════════════════════════════════════════════════════
// routes/leaves.js — 🆕 🌴 छुट्टी: आवेदन → मैनेजर → मालिक (अंतिम) → वेतन
// server.js में:  app.use('/api/leaves', require('./routes/leaves'));
// ════════════════════════════════════════════════════════════════════════════
//   GET  /                 आवेदन (स्टाफ़: अपने · मैनेजर, मालिक: सबके) — वेतन का हिसाब भी इसी से
//   GET  /page             पन्ने के लिए: मैं कौन, मैनेजर कौन, नियम, स्टाफ़ सूची
//   GET  /record?month=    किसने कितनी छुट्टी ली, कब, क्यों, कितना कटा (बिना आवेदन वाली भी)
//   POST /                 आवेदन भरो
//   POST /:id/manager      { ok, note }
//   POST /:id/final        { ok, pay:'paid'|'cut', penalty, note }   सिर्फ़ मालिक; बाद में बदल भी सकते हैं
//   POST /:id/cancel       आवेदन वापस
//   PUT  /rules            { managerId, penalty, from }              सिर्फ़ मालिक
// पहचान req.auth से (utils/apiLock.js — login का token). वेतन पर असर: utils/salaryCalc.js
// ════════════════════════════════════════════════════════════════════════════
const router       = require('express').Router();
const mongoose     = require('mongoose');
const Leave        = require('../models/Leave');
const ShopSettings = require('../models/ShopSettings');
const C            = require('../utils/assistantCore');
const SL           = require('../utils/salaryCalc');

const fail = (http, message) => Object.assign(new Error(message), { http });
const wrap = fn => async (req, res) => {
  try {
    if (!req.auth) throw fail(401, '🔒 पहले login करें।');
    await fn(req, res, req.body || {});
  } catch (e) {
    if (!e.http) console.error('[leaves]', req.path, e.message);
    res.status(e.http || 500).json({ error: e.http ? e.message : 'सर्वर पर गड़बड़ी — थोड़ी देर बाद फिर करें।' });
  }
};
const isDay = s => { const d = /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) ? new Date(`${s}T00:00:00Z`) : null; return !!d && !Number.isNaN(+d) && d.toISOString().slice(0, 10) === String(s); };   // 30 फ़रवरी जैसी तारीख़ नहीं
const txt = (v, n) => String(v || '').trim().slice(0, n);
const sidOf = s => String(s.staffId ?? s._id);
const isSun = d => new Date(`${d}T12:00:00Z`).getUTCDay() === 0;
const workDays = (a, b) => { let n = 0; for (let d = a, i = 0; d <= b && i < 400; d = SL.addDays(d, 1), i++) if (!isSun(d)) n++; return n; };
const range = l => (l.from === l.to ? `${SL.fmtFull(l.from)}${l.half ? ' (आधा दिन)' : ''}` : `${SL.fmtFull(l.from)} से ${SL.fmtFull(l.to)}`);

const settings = async () => (await ShopSettings.findOne({ key: 'main' }).lean()) || {};
const staffList = async () => {
  const S = mongoose.models.Staff;
  return S ? (await S.find({ active: { $ne: false } }).select('staffId name position phone').lean()).filter(s => String(s.name || '').trim()) : [];
};
/** मंज़ूरी देने वाला मैनेजर: सेटिंग में चुना हुआ, वरना "सागर तोमर" */
function managerOf(shop, staff) {
  if (shop.leaveManagerId) return staff.find(s => sidOf(s) === String(shop.leaveManagerId)) || null;
  const sagar = staff.filter(s => /sagar|सागर/i.test(s.name));
  return sagar.find(s => /tomar|तोमर/i.test(s.name)) || (sagar.length === 1 ? sagar[0] : null);
}
async function who(req) {
  const [shop, staff] = await Promise.all([settings(), staffList()]);
  const mgr = managerOf(shop, staff), owner = req.auth.role === 'admin';
  return { shop, staff, mgr, owner, isMgr: !owner && !!mgr && sidOf(mgr) === req.auth.staffId };
}

// ── notification — सिर्फ़ उसी के फ़ोन पर जिसे कुछ करना है ─────────────────────────
async function tell(userId, title, body) {
  try {
    const Sub = mongoose.models.PushSubscription;
    if (!Sub || !userId) return;
    const subs = await Sub.find({ userId: String(userId) }).select('endpoint keys').lean();
    const payload = JSON.stringify({ title, body, url: '/leave', tag: `vph-leave-${Date.now()}`, icon: '/icons/icon-192x192.png', badge: '/icons/icon-96x96.png' });
    await Promise.allSettled(subs.map(s => require('web-push').sendNotification({ endpoint: s.endpoint, keys: s.keys }, payload, { TTL: 86400, urgency: 'high', timeout: 10000 })));
  } catch (e) { console.error('[leaves] push:', e.message); }
}
const changed = () => { try { require('../utils/salaryBooks').clear(); } catch { /* */ } };

router.get('/', wrap(async (req, res) => {
  const { owner, isMgr } = await who(req);
  const q = owner || isMgr ? {} : { staffId: req.auth.staffId };
  res.json(await Leave.find(q).select('-__v -updatedAt').sort({ from: -1 }).limit(3000).lean());
}));

const rulesOut = (shop) => ({
  penalty: Number(shop.leavePenalty ?? 50) || 0, from: isDay(shop.leaveRulesStartDate) ? shop.leaveRulesStartDate : SL.LEAVE_RULES_FROM,
  attendanceFrom: isDay(shop.attendanceRulesStartDate) ? shop.attendanceRulesStartDate : '',
});
router.get('/page', wrap(async (req, res) => {
  const { shop, staff, mgr, owner, isMgr } = await who(req);
  const me = staff.find(s => sidOf(s) === req.auth.staffId);
  const pick = s => ({ id: sidOf(s), name: s.name, position: s.position || '', phone: s.phone || '' });
  res.json({
    role: owner ? 'owner' : isMgr ? 'manager' : 'staff', me: me ? pick(me) : null, manager: mgr ? pick(mgr) : null, today: SL.istToday(),
    rules: rulesOut(shop), staff: owner ? staff.map(pick) : [],
  });
}));

router.put('/rules', wrap(async (req, res, b) => {
  if (req.auth.role !== 'admin') throw fail(403, '🔒 यह सिर्फ़ मालिक बदल सकते हैं।');
  const set = {};
  if (b.managerId !== undefined) {
    if (b.managerId && !(await staffList()).some(s => sidOf(s) === String(b.managerId))) throw fail(400, 'यह कर्मचारी चालू सूची में नहीं है।');
    set.leaveManagerId = String(b.managerId || '');
  }
  if (b.penalty !== undefined) set.leavePenalty = Math.max(0, Math.min(5000, Math.round(Number(b.penalty) || 0)));
  if (b.from !== undefined) { if (!isDay(b.from)) throw fail(400, 'तारीख़ सही भरें।'); set.leaveRulesStartDate = b.from; }
  const s = await ShopSettings.findOneAndUpdate({ key: 'main' }, { $set: set }, { new: true, upsert: true }).lean();
  changed();
  res.json({ ok: true, rules: rulesOut(s || {}) });
}));

router.post('/', wrap(async (req, res, b) => {
  const { staff, mgr, owner, isMgr } = await who(req);
  const today = SL.istToday();
  const s = staff.find(x => sidOf(x) === (owner ? String(b.staffId || '') : req.auth.staffId));
  if (!s) throw fail(400, owner ? 'किस कर्मचारी की छुट्टी है, चुनें।' : 'आपका नाम स्टाफ़ सूची में नहीं मिला।');
  const from = String(b.from || ''), half = !!b.half, to = half ? from : String(b.to || from);
  if (!isDay(from) || !isDay(to)) throw fail(400, 'छुट्टी की तारीख़ भरें।');
  if (to < from) throw fail(400, '"कब तक" की तारीख़ "कब से" के बाद की हो।');
  const kind = b.kind === 'emergency' ? 'emergency' : 'normal';
  // बीती तारीख़: अचानक वाली छुट्टी बाद में भी लिखी जा सके, पर बहुत पुरानी नहीं
  if (from < SL.addDays(today, owner ? -60 : -7)) throw fail(400, owner ? '60 दिन से पुरानी तारीख़ नहीं भर सकते।' : '7 दिन से पुरानी छुट्टी का आवेदन नहीं हो सकता — मालिक से बात करें।');
  if (from > SL.addDays(today, 180) || SL.daysBetween(from, to) > 60) throw fail(400, 'तारीख़ें जाँचें — छुट्टी 60 दिन से लंबी या 6 महीने आगे की नहीं हो सकती।');
  const days = half ? (isSun(from) ? 0 : 0.5) : workDays(from, to);
  if (!days) throw fail(400, 'यह रविवार है — उस दिन वैसे ही छुट्टी रहती है।');
  const reason = txt(b.reason, 500);
  if (reason.length < 5) throw fail(400, 'छुट्टी का कारण लिखें।');
  const clash = await Leave.findOne({ staffId: sidOf(s), status: { $in: ['pending', 'manager_ok', 'approved'] }, from: { $lte: to }, to: { $gte: from } }).lean();
  if (clash) throw fail(409, `इन तारीख़ों पर पहले से एक आवेदन है (${range(clash)})।`);
  const last = await Leave.findOne({}).sort({ no: -1 }).select('no').lean();
  // मैनेजर की अपनी छुट्टी, या मालिक ने भरी, या मैनेजर तय नहीं → सीधे मालिक के पास
  const direct = owner || isMgr || !mgr || sidOf(mgr) === sidOf(s);
  const doc = await Leave.create({
    no: (last?.no || 0) + 1, staffId: sidOf(s), staffName: s.name, position: s.position || '', phone: s.phone || '',
    from, to, half, days, kind, category: txt(b.category, 40), reason, handover: txt(b.handover, 80),
    applied: today, sudden: kind === 'normal' && from <= today, filledBy: owner ? 'मालिक' : '',
    status: direct ? 'manager_ok' : 'pending',
  });
  changed();
  const body = `${range(doc)} · ${days} दिन · ${doc.category || ''}${kind === 'emergency' ? ' 🚨 आपातकाल' : ''} — ${reason.slice(0, 80)}`;
  if (!owner) tell(direct ? 'admin-1' : sidOf(mgr), `🌴 ${s.name} की छुट्टी का आवेदन`, body);
  res.status(201).json(doc);
}));

const byId = async (id) => {
  const l = mongoose.isValidObjectId(String(id)) ? await Leave.findById(id).lean() : null;
  if (!l) throw fail(404, 'यह आवेदन नहीं मिला।');
  return l;
};
const save = async (id, set) => { const d = await Leave.findByIdAndUpdate(id, { $set: set }, { new: true }).lean(); changed(); return d; };

router.post('/:id/manager', wrap(async (req, res, b) => {
  const { isMgr, mgr } = await who(req);
  if (!isMgr) throw fail(403, '🔒 यह मंज़ूरी सिर्फ़ मैनेजर दे सकते हैं।');
  const l = await byId(req.params.id);
  if (l.staffId === req.auth.staffId) throw fail(403, 'अपनी छुट्टी ख़ुद मंज़ूर नहीं कर सकते — यह मालिक के पास है।');
  if (l.status !== 'pending') throw fail(409, 'इस आवेदन पर पहले ही फ़ैसला हो चुका है।');
  const ok = b.ok === true, note = txt(b.note, 200);
  if (!ok && note.length < 3) throw fail(400, 'मना करने का कारण लिखें।');
  const d = await save(l._id, { manager: { ok, by: mgr.name, note, at: new Date() }, status: ok ? 'manager_ok' : 'rejected' });
  if (ok) tell('admin-1', `🌴 ${l.staffName} की छुट्टी — आपकी मंज़ूरी बाक़ी`, `${mgr.name} ने मंज़ूर की · ${range(l)} · ${l.days} दिन — ${l.reason.slice(0, 80)}`);
  else { tell(l.staffId, '❌ छुट्टी मंज़ूर नहीं हुई', `${range(l)} · ${mgr.name}: ${note}`); tell('admin-1', `❌ ${mgr.name} ने ${l.staffName} की छुट्टी मना की`, `${range(l)} · ${note}`); }
  res.json(d);
}));

router.post('/:id/final', wrap(async (req, res, b) => {
  if (req.auth.role !== 'admin') throw fail(403, '🔒 अंतिम मंज़ूरी सिर्फ़ मालिक देते हैं।');
  const l = await byId(req.params.id);
  if (l.status === 'cancelled') throw fail(409, 'यह आवेदन वापस ले लिया गया है।');
  const ok = b.ok === true, note = txt(b.note, 200);
  if (ok && !['paid', 'cut'].includes(b.pay)) throw fail(400, 'चुनें: उस दिन का वेतन कटेगा या नहीं।');
  const d = await save(l._id, { owner: { ok, by: 'मालिक', note, at: new Date() }, status: ok ? 'approved' : 'rejected', pay: ok ? b.pay : '', penalty: ok ? b.penalty === true : false });
  const fine = Number((await settings()).leavePenalty ?? 50) || 0;
  if (ok) tell(l.staffId, '✅ आपकी छुट्टी मंज़ूर हो गई', `${range(l)} · ${b.pay === 'paid' ? 'वेतन नहीं कटेगा' : 'उस दिन का वेतन कटेगा'}${b.penalty === true ? ` · ₹${fine} जुर्माना` : ''}${note ? ` · ${note}` : ''}`);
  else tell(l.staffId, '❌ छुट्टी मंज़ूर नहीं हुई', `${range(l)}${note ? ` · ${note}` : ''} · नहीं आए तो उस दिन का वेतन और ₹${fine} जुर्माना कटेगा।`);
  res.json(d);
}));

router.post('/:id/cancel', wrap(async (req, res) => {
  const l = await byId(req.params.id), owner = req.auth.role === 'admin';
  if (!owner && l.staffId !== req.auth.staffId) throw fail(403, 'यह आपका आवेदन नहीं है।');
  if (l.status === 'cancelled') return res.json(l);
  if (!owner && (l.status === 'rejected' || l.to < SL.istToday())) throw fail(409, 'यह आवेदन अब वापस नहीं हो सकता।');
  const d = await save(l._id, { status: 'cancelled' });
  if (!owner && l.status !== 'pending') tell('admin-1', `↩️ ${l.staffName} ने छुट्टी वापस ली`, range(l));
  res.json(d);
}));

// ── रिकॉर्ड — सैलरी वाले ही हिसाब से, ताकि दोनों जगह एक ही गिनती रहे ──────────────────
const inRange = (d, a, b) => d >= a && d <= b;
router.get('/record', wrap(async (req, res) => {
  const { owner, isMgr } = await who(req);
  const today = SL.istToday();
  const m = /^\d{4}-\d{2}$/.test(req.query.month || '') ? req.query.month : '', y = /^\d{4}$/.test(req.query.year || '') ? req.query.year : '';
  const a = m ? `${m}-01` : `${y || today.slice(0, 4)}-01-01`, z = m ? SL.monthEnd(m) : `${y || today.slice(0, 4)}-12-31`;
  let books = (await require('../utils/salaryBooks').books()).filter(L => L.e.type !== 'rent' && !L.e.hidden);
  if (!owner && !isMgr) books = books.filter(L => String(L.e.staffRef || L.staff?.staffId || '') === req.auth.staffId || C.skel(L.e.name) === C.skel(req.auth.name));
  const seeCuts = L => owner || String(L.e.staffRef || L.staff?.staffId || '') === req.auth.staffId;     // मैनेजर को दूसरों की रक़म नहीं
  const people = books.map(L => {
    const months = L.months.filter(x => !x.notStarted && x.end >= a && x.start <= z);
    const days = [];
    for (const x of months) for (const d of x.days) {
      // आज का दिन तब तक "नहीं आए" नहीं, जब तक दिन पूरा न हो (मंज़ूर छुट्टी हो तो दिखाओ)
      if (!(d.miss > 0) || !inRange(d.d, a, z) || (d.d === today && d.st !== 'paid' && d.st !== 'cut')) continue;
      // हाज़िरी के नियम से पहले के दिनों में "नहीं आए" भरोसे लायक नहीं (हाज़िरी शुरू ही नहीं थी)
      if (!x.rulesOn && !d.lv) continue;
      days.push({ d: d.d, miss: d.miss, st: d.st, pen: !!d.pen, no: d.lv?.no || 0, kind: d.lv?.kind || '', category: d.lv?.category || '', reason: d.lv?.reason || '' });
    }
    const n = f => Math.round(days.filter(f).reduce((t, d) => t + d.miss, 0) * 2) / 2;
    const S = f => months.reduce((t, x) => t + x[f], 0);
    return { staffId: String(L.e.staffRef || L.staff?.staffId || ''), name: L.e.name, position: L.staff?.position || '', left: !!L.e.endDate,
      total: n(() => true), paid: n(d => d.st === 'paid'), cut: n(d => d.st === 'cut'), noLeave: n(d => !['paid', 'cut'].includes(d.st)), pen: days.filter(d => d.pen).length,
      ...(seeCuts(L) ? { payCut: S('absentCut'), penCut: S('penCut') } : {}), edited: months.some(x => x.overridden), days: days.reverse() };
  }).filter(p => !p.left || p.days.length).sort((p, q) => q.total - p.total || p.name.localeCompare(q.name));
  res.json({ from: a, to: z, month: m, people, rules: rulesOut(await settings()) });
}));

/** login वाले popup के लिए (routes/assistant.js /brief) */
async function forBrief(auth) {
  const [shop, staff] = await Promise.all([settings(), staffList()]);
  const today = SL.istToday(), mgr = managerOf(shop, staff), owner = auth.role === 'admin', isMgr = !owner && !!mgr && sidOf(mgr) === String(auth.staffId);
  const small = l => ({ id: String(l._id), no: l.no, name: l.staffName, staffId: l.staffId, from: l.from, to: l.to, half: l.half, days: l.days, status: l.status, pay: l.pay, kind: l.kind, category: l.category, reason: String(l.reason || '').slice(0, 120) });
  const [todo, off, mine] = await Promise.all([
    owner ? Leave.find({ status: { $in: ['pending', 'manager_ok'] } }).sort({ from: 1 }).limit(20).lean() : isMgr ? Leave.find({ status: 'pending' }).sort({ from: 1 }).limit(20).lean() : [],
    Leave.find({ status: 'approved', from: { $lte: today }, to: { $gte: today } }).lean(),
    owner ? [] : Leave.find({ staffId: String(auth.staffId), status: { $ne: 'cancelled' }, to: { $gte: today } }).sort({ from: 1 }).limit(3).lean(),
  ]);
  return { todo: todo.map(small), offToday: off.map(small), mine: mine.map(small) };
}

module.exports = router;
module.exports.forBrief = forBrief;
module.exports.managerOf = managerOf;
