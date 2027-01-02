// ════════════════════════════════════════════════════════════════════════════
// routes/sop.js — VP Honda SOP v1.2 online 🆕
// server.js:  app.use('/api/sop', require('./routes/sop'));
//
// पहचान: वही token जो login पर बनता है (सहायक/दैनिक पॉप-अप वाला — /api/assistant/session).
//   • कर्मचारी: अपनी दैनिक रिपोर्ट भरे/बदले (आज या कल की, जब तक मालिक ने जाँची नहीं)
//   • सर्विस मैनेजर (SOP पद 'service'): मैकेनिक की रिपोर्ट देखे और "सर्विस मैनेजर जाँच" लिखे
//   • मालिक: सबकी रिपोर्ट, टीम का दिन, हर कर्मचारी का लेखा-जोखा, समीक्षा, मालिक मॉनिटरिंग,
//            साप्ताहिक बैठक (एक्शन आइटम → रिमाइंडर में काम), मासिक स्टॉक मिलान, पद/लक्ष्य
// सारा रिकॉर्ड एक ही collection में — models/SopEntry.js
// ════════════════════════════════════════════════════════════════════════════
const router   = require('express').Router();
const mongoose = require('mongoose');
const C        = require('../utils/assistantCore');
const Sop        = require('../models/SopEntry');
const Attendance = require('../models/Attendance');
const Reminder   = require('../models/Reminder');
const Part       = require('../models/Part');

const Staff = () => mongoose.models.Staff || null;   // routes/staff.js में बनता है
const ROLES = ['sales', 'reception', 'service', 'parts', 'mechanic'];
const DAY = 86400000;
const today = () => C.isoDay(Date.now());
const isDay = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
const isMonth = s => /^\d{4}-\d{2}$/.test(String(s || ''));
const addDays = (d, n) => C.isoDay(new Date(`${d}T12:00:00+05:30`).getTime() + n * DAY);
const sendErr = (res, code, error) => res.status(code).json({ error });
const wrap = fn => (req, res) => fn(req, res).catch(err => {
  console.error('[sop]', err.message);
  sendErr(res, 500, 'सर्वर पर गड़बड़ी — थोड़ी देर बाद फिर कोशिश करें।');
});
const limit = (name, max, ms) => (req, res, next) =>
  C.rateOk(`sop:${name}:${req.user?.uid || req.ip}`, max, ms) ? next() : sendErr(res, 429, 'बहुत जल्दी-जल्दी — एक मिनट रुकें।');

const Score = require('../utils/staffScore');      // 🆕 🏆 टारगेट, अंक, चेतावनी, इंसेंटिव

// ── पहचान (login वाला token) ─────────────────────────────────────────────────
router.use((req, res, next) => {
  const h = req.headers.authorization || '';
  const user = C.verifyToken(h.startsWith('Bearer ') ? h.slice(7) : '');
  if (!user) return sendErr(res, 401, 'पहचान पुरानी हो गई — PIN डालकर दोबारा खोलें।');
  req.user = user;
  req.owner = user.role === 'admin';
  req.sid = req.owner ? 'admin-1' : String(user.staffId ?? '');
  next();
});
const ownerOnly = (req, res, next) => (req.owner ? next() : sendErr(res, 403, '🔒 यह हिस्सा सिर्फ़ मालिक के लिए है।'));

// ── कर्मचारी का SOP पद ──────────────────────────────────────────────────────
// मालिक ने तय किया हो तो वही; वरना पद/विभाग से अंदाज़ा
function guessRole(position = '', department = '') {
  const p = String(position).toLowerCase(), d = String(department).toLowerCase();
  if (/sales|सेल्स/.test(p) || d === 'sales') return 'sales';
  if (/recep|front|रिसेप/.test(p) || /front/.test(d)) return 'reception';
  if (/part|पार्ट/.test(p) || /spare|part/.test(d)) return 'parts';
  if (/mechanic|helper|मैकेनिक|technician/.test(p)) return 'mechanic';
  if (/service|सर्विस|advisor/.test(p) || d === 'service' || /manager/.test(p)) return 'service';
  return '';
}
async function getConfig() {
  const c = await Sop.findOne({ key: 'config' }).lean();
  return { roles: c?.data?.roles || {}, targets: c?.data?.targets || {} };
}
async function staffList() {
  const S = Staff();
  if (!S) return [];
  const rows = await S.find({ active: { $ne: false } }).select('staffId name position department').lean();
  return rows.map(s => ({ id: String(s.staffId ?? s._id), name: s.name || '', position: s.position || '', department: s.department || '' }));
}
async function roleOf(sid, cfg) {
  if (cfg.roles[sid]) return cfg.roles[sid];
  const me = (await staffList()).find(s => s.id === sid);
  return me ? guessRole(me.position, me.department) : '';
}

// रिपोर्ट से संख्याएँ (data.items[k].v)
const numOf = v => (v === '' || v === null || v === undefined || !isFinite(Number(v)) ? null : Number(v));
function sumItems(reports) {
  const out = {};
  for (const r of reports) {
    const f = (out[r.formKey] = out[r.formKey] || { count: 0, items: {} });
    f.count++;
    for (const [k, x] of Object.entries(r.data?.items || {})) {
      const n = numOf(x?.v);
      if (n !== null) f.items[k] = (f.items[k] || 0) + n;
    }
  }
  return out;
}
const reportOut = r => r && ({
  id: String(r._id), date: r.date, staffId: r.staffId, staffName: r.staffName, formKey: r.formKey,
  data: r.data || {}, status: r.status, submittedAt: r.submittedAt, updatedAt: r.updatedAt,
  review: r.review?.at ? r.review : null, smCheck: r.smCheck?.at ? r.smCheck : null,
});

// ════════════════════════════════════════════════════════════════════════════
// GET /me — मेरा पद, आज की तारीख़, लक्ष्य, SOP पढ़ने की पुष्टि
// ════════════════════════════════════════════════════════════════════════════
router.get('/me', wrap(async (req, res) => {
  const cfg = await getConfig();
  const role = req.owner ? 'owner' : await roleOf(req.sid, cfg);
  const ack = req.owner ? null : await Sop.findOne({ key: `ack:${req.sid}` }).select('data date').lean();
  res.json({
    owner: req.owner, staffId: req.sid, name: req.user.name, role, today: today(),
    targets: role && cfg.targets[role] ? cfg.targets[role] : {},
    ack: ack ? { date: ack.date, version: ack.data?.version || '' } : null,
  });
}));

// कर्मचारी घोषणा — "मैंने SOP पढ़ और समझ लिया"
router.post('/ack', limit('ack', 10, 60000), wrap(async (req, res) => {
  if (req.owner) return res.json({ ok: true });
  const version = String(req.body?.version || '1.2').slice(0, 10);
  await Sop.findOneAndUpdate({ key: `ack:${req.sid}` },
    { key: `ack:${req.sid}`, kind: 'ack', date: today(), staffId: req.sid, staffName: req.user.name, data: { version, at: new Date().toISOString() } },
    { upsert: true });
  res.json({ ok: true, date: today() });
}));

// ════════════════════════════════════════════════════════════════════════════
// पद और लक्ष्य (मालिक)
// ════════════════════════════════════════════════════════════════════════════
router.get('/config', ownerOnly, wrap(async (req, res) => {
  const [cfg, staff, acks] = await Promise.all([getConfig(), staffList(), Sop.find({ kind: 'ack' }).select('staffId date').lean()]);
  const ackBy = Object.fromEntries(acks.map(a => [a.staffId, a.date]));
  res.json({
    staff: staff.map(s => ({ ...s, role: cfg.roles[s.id] || '', guess: guessRole(s.position, s.department), ack: ackBy[s.id] || '' })),
    targets: cfg.targets,
  });
}));

router.put('/config', ownerOnly, wrap(async (req, res) => {
  const b = req.body || {};
  const roles = {};
  for (const [id, r] of Object.entries(b.roles || {})) if (ROLES.includes(r)) roles[String(id).slice(0, 40)] = r;
  const targets = {};
  for (const [f, items] of Object.entries(b.targets || {})) {
    if (!ROLES.includes(f)) continue;
    targets[f] = {};
    for (const [k, v] of Object.entries(items || {})) { const n = numOf(v); if (n !== null && n >= 0) targets[f][String(k).slice(0, 40)] = n; }
  }
  await Sop.findOneAndUpdate({ key: 'config' }, { $set: { kind: 'config', 'data.roles': roles, 'data.targets': targets } }, { upsert: true });      // 🆕 बाक़ी सेटिंग (इंसेंटिव, माफ़ी) न मिटे
  res.json({ ok: true });
}));

// ════════════════════════════════════════════════════════════════════════════
// दैनिक रिपोर्ट
// ════════════════════════════════════════════════════════════════════════════
// GET /report?date=&formKey=&staffId=
router.get('/report', wrap(async (req, res) => {
  const date = isDay(req.query.date) ? req.query.date : today();
  let sid = req.sid;
  if (req.query.staffId && String(req.query.staffId) !== req.sid) {
    if (!req.owner) {
      // सर्विस मैनेजर सिर्फ़ मैकेनिक की रिपोर्ट देख सकता है
      const cfg = await getConfig();
      if ((await roleOf(req.sid, cfg)) !== 'service' || (await roleOf(String(req.query.staffId), cfg)) !== 'mechanic') return sendErr(res, 403, '🔒 यह रिपोर्ट आपकी नहीं।');
    }
    sid = String(req.query.staffId);
  }
  const q = { kind: 'report', date, staffId: sid };
  if (ROLES.includes(req.query.formKey)) q.formKey = req.query.formKey;
  const r = await Sop.findOne(q).sort({ updatedAt: -1 }).lean();
  res.json({ report: reportOut(r) });
}));

// POST /report { date, formKey, data:{items,checks,extra}, submit, staffId? (सिर्फ़ मालिक) }
router.post('/report', limit('report', 40, 60000), wrap(async (req, res) => {
  const b = req.body || {};
  const date = isDay(b.date) ? b.date : today();
  const t = today();
  if (date > t) return sendErr(res, 400, 'आगे की तारीख़ की रिपोर्ट नहीं भर सकते।');
  if (!ROLES.includes(b.formKey)) return sendErr(res, 400, 'फॉर्म चुनें।');
  let sid = req.sid, name = req.user.name;
  if (req.owner && b.staffId) {
    sid = String(b.staffId);
    name = (await staffList()).find(s => s.id === sid)?.name || String(b.staffName || '');
  } else if (req.owner) return sendErr(res, 400, 'किस कर्मचारी की रिपोर्ट है — चुनें।');
  if (!req.owner && date < addDays(t, -1) && (await Score.gate(req.sid))?.date !== date) return sendErr(res, 403, 'सिर्फ़ आज या कल की रिपोर्ट भर/बदल सकते हैं — पुरानी के लिए मालिक से कहें।');      // 🆕 छुट्टी से लौटा हो तो पिछले काम वाले दिन की भी

  const key = `report:${date}:${sid}:${b.formKey}`;
  const old = await Sop.findOne({ key }).select('review status submittedAt').lean();
  if (!req.owner && old?.review?.at) return sendErr(res, 403, 'मालिक इस रिपोर्ट को जाँच चुके हैं — अब बदलाव मालिक ही करेंगे।');

  // खाने साफ़ करो: छोटे पाठ, बहुत ज़्यादा नहीं
  const clean = (o, max) => Object.fromEntries(Object.entries(o || {}).slice(0, max));
  const items = {};
  for (const [k, x] of Object.entries(clean(b.data?.items, 60))) {
    items[String(k).slice(0, 40)] = { v: String(x?.v ?? '').slice(0, 300), note: String(x?.note ?? '').slice(0, 300) };
  }
  const checks = {};
  for (const [k, v] of Object.entries(clean(b.data?.checks, 60))) checks[String(k).slice(0, 40)] = !!v;
  const extra = {};
  for (const [k, v] of Object.entries(clean(b.data?.extra, 20))) extra[String(k).slice(0, 40)] = String(v ?? '').slice(0, 600);

  // 🆕 ख़ुद के जोड़े काम और "आज का दिन" के जवाब: हाँ / ठीक-ठाक / नहीं
  const YN = ['yes', 'ok', 'no'], free = (Array.isArray(b.data?.free) ? b.data.free : []).slice(0, 12).map(x => ({ l: String(x?.l ?? '').trim().slice(0, 160), v: String(x?.v ?? '').trim().slice(0, 300), st: YN.includes(x?.st) ? x.st : '' })).filter(x => x.l || x.v);
  const feel = {}; for (const [k, v] of Object.entries(clean(b.data?.feel, 12))) if (YN.includes(v)) feel[String(k).slice(0, 20)] = v;
  if (b.submit && !req.owner && !free.length && !extra.work?.trim() && !Object.values(items).some(x => x.v.trim())) return sendErr(res, 400, 'फ़ॉर्म ख़ाली है। आज क्या-क्या किया, कम से कम एक बात भरें।');

  const submit = !!b.submit || old?.status === 'submitted';
  const set = {
    key, kind: 'report', date, staffId: sid, staffName: name, formKey: b.formKey,
    data: { items, checks, extra, free, feel }, status: submit ? 'submitted' : 'draft', updatedBy: req.user.name,
    submittedAt: submit ? (old?.submittedAt || new Date().toISOString()) : '',
  };
  const r = await Sop.findOneAndUpdate({ key }, set, { upsert: true, new: true }).lean();
  if (!req.owner && submit && old?.status !== 'submitted') require('../utils/sopDay').late(date, sid, name);      // 🆕 7 बजे के बाद जमा हुई → मालिक को बताओ
  if (submit) Score.cheer(sid, date.slice(0, 7));      // 🆕 🎉 टारगेट पूरा हुआ तो बधाई
  res.json({ ok: true, report: reportOut(r) });
}));

// मालिक की समीक्षा  { note, rating 1-5 }
router.post('/review/:id', ownerOnly, wrap(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return sendErr(res, 400, 'ग़लत रिपोर्ट');
  const rating = Math.max(0, Math.min(5, Math.round(Number(req.body?.rating) || 0)));
  const r = await Sop.findByIdAndUpdate(req.params.id, { review: {
    by: req.user.name, note: String(req.body?.note || '').slice(0, 500), rating, at: new Date().toISOString(),
  } }, { new: true }).lean();
  if (!r) return sendErr(res, 404, 'रिपोर्ट नहीं मिली');
  res.json({ ok: true, report: reportOut(r) });
}));

// मैकेनिक रिपोर्ट — सर्विस मैनेजर (या मालिक)
router.get('/mechanics', wrap(async (req, res) => {
  const cfg = await getConfig();
  if (!req.owner && (await roleOf(req.sid, cfg)) !== 'service') return sendErr(res, 403, '🔒 सिर्फ़ सर्विस मैनेजर / मालिक');
  const date = isDay(req.query.date) ? req.query.date : today();
  const staff = await staffList();
  const mech = staff.filter(s => (cfg.roles[s.id] || guessRole(s.position, s.department)) === 'mechanic');
  const reps = await Sop.find({ kind: 'report', date, formKey: 'mechanic' }).lean();
  res.json({ date, mechanics: mech.map(m => ({ ...m, report: reportOut(reps.find(r => r.staffId === m.id)) })) });
}));
router.post('/smcheck/:id', wrap(async (req, res) => {
  const cfg = await getConfig();
  if (!req.owner && (await roleOf(req.sid, cfg)) !== 'service') return sendErr(res, 403, '🔒 सिर्फ़ सर्विस मैनेजर / मालिक');
  if (!mongoose.isValidObjectId(req.params.id)) return sendErr(res, 400, 'ग़लत रिपोर्ट');
  const r = await Sop.findOneAndUpdate({ _id: req.params.id, formKey: 'mechanic' }, { smCheck: {
    by: req.user.name, note: String(req.body?.note || '').slice(0, 500), at: new Date().toISOString(),
  } }, { new: true }).lean();
  if (!r) return sendErr(res, 404, 'रिपोर्ट नहीं मिली');
  res.json({ ok: true, report: reportOut(r) });
}));

// ════════════════════════════════════════════════════════════════════════════
// 🆕 🏆 महीने का टारगेट और रिज़ल्ट (utils/staffScore.js). कर्मचारी सिर्फ़ अपना, मालिक सबका
// ════════════════════════════════════════════════════════════════════════════
const safe = fn => wrap(async (req, res) => { try { await fn(req, res); } catch (e) { if (!e.http) throw e; sendErr(res, e.http, e.message); } });
const whose = req => (req.owner ? String(req.query.staffId || req.body?.staffId || '') : req.sid);
router.get('/score', safe(async (req, res) => res.json(req.owner ? await Score.board(req.query.month) : await Score.one(req.sid, req.query.month) || {})));
router.get('/score/one', safe(async (req, res) => { const x = await Score.one(whose(req), req.query.month); if (!x) return sendErr(res, 404, 'कर्मचारी नहीं मिला'); return res.json(x); }));
router.get('/gate', safe(async (req, res) => { const g = req.owner ? null : await Score.gate(req.sid); res.json({ gate: g && { ...g, text: Score.gateText(g) } }); }));
router.get('/app', limit('app', 30, 60000), safe(async (req, res) => {
  const range = isDay(req.query.date) ? req.query.date : isMonth(req.query.month) ? req.query.month : today(), sid = whose(req) || req.sid, role = await roleOf(sid, await getConfig());
  res.json({ range, role, v: await Score.inApp(role, range).catch(e => { console.error('[sop] ऐप की गिनती', e.message); return {}; }) });
}));
router.post('/score/target', limit('tgt', 20, 60000), safe(async (req, res) => { const b = req.body || {}; await Score.setTarget({ sid: whose(req), m: b.month, body: b, owner: req.owner, by: req.user.name }); res.json(await Score.one(whose(req), b.month)); }));
router.post('/score/beh', ownerOnly, safe(async (req, res) => { const b = req.body || {}; await Score.setBeh(String(b.staffId || ''), b.month, b.v, b.note, req.user.name); res.json(await Score.one(b.staffId, b.month)); }));
router.post('/score/waive', ownerOnly, safe(async (req, res) => { const b = req.body || {}; await Score.setWaive(String(b.staffId || ''), b.date, b.on !== false, req.user.name); res.json(await Score.one(b.staffId, String(b.date).slice(0, 7))); }));
router.put('/score/pay', ownerOnly, safe(async (req, res) => res.json({ pay: await Score.setPay(req.body?.pay) })));
router.post('/score/award', ownerOnly, limit('award', 20, 60000), safe(async (req, res) => { const b = req.body || {}; await Score.award({ sid: String(b.staffId || ''), m: b.month, type: b.type, amount: b.amount, note: b.note, by: req.user.name }); res.json(await Score.one(b.staffId, b.month)); }));

// ════════════════════════════════════════════════════════════════════════════
// 👥 टीम का दिन (मालिक) — हर कर्मचारी: हाज़िरी · रिपोर्ट · काम · फ़ीडबैक
// ════════════════════════════════════════════════════════════════════════════
const idsOf = sid => [sid, `staff-${sid}`];
async function teamDay(date) {
  const [cfg, staff, att, reps, tasks, fb] = await Promise.all([
    getConfig(), staffList(),
    Attendance.find({ date }).select('staffId staffName checkInTime checkOutTime isLate status hoursWorked checkInValid').lean(),
    Sop.find({ kind: 'report', date }).lean(),
    Reminder.find({ type: { $ne: 'feedback' }, $or: [{ dueDate: date }, { completedAt: { $regex: `^${date}` } }] })
      .select('title assignedTo assignedToName status dueDate completedAt followUps priority').limit(300).lean(),
    Reminder.find({ type: 'feedback', dueDate: date }).select('notes createdBy createdAt').lean(),
  ]);
  return staff.map(s => {
    const a = att.find(x => String(x.staffId) === s.id);
    const ids = idsOf(s.id);
    const mine = tasks.filter(t => ids.includes(String(t.assignedTo)));
    return {
      ...s,
      role: cfg.roles[s.id] || guessRole(s.position, s.department),
      attendance: a ? { in: a.checkInTime, out: a.checkOutTime, late: !!a.isLate, status: a.status, hours: a.hoursWorked || 0, gpsOk: !!a.checkInValid } : null,
      reports: reps.filter(r => r.staffId === s.id).map(reportOut),
      tasks: mine.map(t => ({ id: String(t._id), title: t.title, status: t.status, due: t.dueDate, priority: t.priority,
        last: (t.followUps || []).slice(-1)[0]?.notes || '' })),
      feedback: fb.filter(f => f.createdBy === s.name).map(f => ({ text: f.notes, at: f.createdAt })),
    };
  });
}

router.get('/day', ownerOnly, wrap(async (req, res) => {
  const date = isDay(req.query.date) ? req.query.date : today();
  const [team, ownerDay, meeting, cfg] = await Promise.all([
    teamDay(date),
    Sop.findOne({ key: `owner_day:${date}` }).lean(),
    Sop.findOne({ key: `meeting:${date}` }).select('date').lean(),
    getConfig(),
  ]);
  res.json({ date, team, targets: cfg.targets, ownerDay: ownerDay ? { data: ownerDay.data, updatedAt: ownerDay.updatedAt } : null, meeting: !!meeting });
}));

// 📅 एक कर्मचारी का महीने भर का लेखा-जोखा
router.get('/ledger', ownerOnly, wrap(async (req, res) => {
  const sid = String(req.query.staffId || '');
  const month = isMonth(req.query.month) ? req.query.month : today().slice(0, 7);
  if (!sid) return sendErr(res, 400, 'कर्मचारी चुनें');
  const me = (await staffList()).find(s => s.id === sid);
  const ids = idsOf(sid);
  const re = { $regex: `^${month}` };
  const [cfg, att, reps, tasks, fb] = await Promise.all([
    getConfig(),
    Attendance.find({ staffId: sid, date: re }).select('date checkInTime checkOutTime isLate status hoursWorked').lean(),
    Sop.find({ kind: 'report', staffId: sid, date: re }).lean(),
    Reminder.find({ type: { $ne: 'feedback' }, assignedTo: { $in: ids }, $or: [{ dueDate: re }, { completedAt: re }] })
      .select('title status dueDate completedAt').lean(),
    me ? Reminder.find({ type: 'feedback', createdBy: me.name, dueDate: re }).select('dueDate notes').lean() : [],
  ]);
  const days = {};
  const D = d => (days[d] = days[d] || { date: d, attendance: null, reports: [], tasksDue: 0, tasksDone: 0, feedback: 0 });
  att.forEach(a => { D(a.date).attendance = { in: a.checkInTime, out: a.checkOutTime, late: !!a.isLate, status: a.status, hours: a.hoursWorked || 0 }; });
  reps.forEach(r => D(r.date).reports.push(reportOut(r)));
  tasks.forEach(t => {
    if (String(t.dueDate || '').startsWith(month)) D(t.dueDate).tasksDue++;
    const c = String(t.completedAt || '').slice(0, 10);
    if (t.status === 'completed' && c.startsWith(month)) D(c).tasksDone++;
  });
  fb.forEach(f => { D(f.dueDate).feedback++; });
  const list = Object.values(days).sort((a, b) => b.date.localeCompare(a.date));
  const ratings = reps.map(r => r.review?.rating).filter(Boolean);
  res.json({
    staff: me ? { ...me, role: cfg.roles[sid] || guessRole(me.position, me.department) } : { id: sid, name: '' },
    month, days: list, targets: cfg.targets,
    totals: {
      present: att.filter(a => a.checkInTime).length, late: att.filter(a => a.isLate).length,
      hours: Math.round(att.reduce((t, a) => t + (a.hoursWorked || 0), 0) * 10) / 10,
      reports: reps.filter(r => r.status === 'submitted').length,
      tasksDone: list.reduce((t, d) => t + d.tasksDone, 0),
      avgRating: ratings.length ? Math.round(ratings.reduce((t, x) => t + x, 0) / ratings.length * 10) / 10 : 0,
      sums: sumItems(reps),
    },
  });
}));

// ════════════════════════════════════════════════════════════════════════════
// 👑 मालिक एक-पेज दैनिक मॉनिटरिंग — स्टाफ़ रिपोर्ट + हाज़िरी से अपने-आप, बाक़ी मालिक भरें
// ════════════════════════════════════════════════════════════════════════════
router.get('/owner-day', ownerOnly, wrap(async (req, res) => {
  const date = isDay(req.query.date) ? req.query.date : today();
  const [saved, reps, att, staff] = await Promise.all([
    Sop.findOne({ key: `owner_day:${date}` }).lean(),
    Sop.find({ kind: 'report', date }).lean(),
    Attendance.find({ date }).select('staffId checkInTime isLate status').lean(),
    staffList(),
  ]);
  const present = att.filter(a => a.checkInTime).length;
  res.json({
    date, saved: saved ? saved.data : null,
    auto: {
      sums: sumItems(reps), submitted: reps.filter(r => r.status === 'submitted').length,
      staff: { total: staff.length, present, late: att.filter(a => a.isLate).length, absent: Math.max(0, staff.length - present) },
    },
  });
}));
router.post('/owner-day', ownerOnly, wrap(async (req, res) => {
  const date = isDay(req.body?.date) ? req.body.date : today();
  const data = {};
  for (const [k, v] of Object.entries(req.body?.data || {}).slice(0, 40)) data[String(k).slice(0, 40)] = String(v ?? '').slice(0, 800);
  await Sop.findOneAndUpdate({ key: `owner_day:${date}` }, { key: `owner_day:${date}`, kind: 'owner_day', date, data, updatedBy: req.user.name }, { upsert: true });
  res.json({ ok: true });
}));

// ════════════════════════════════════════════════════════════════════════════
// 🗓️ साप्ताहिक बैठक — हर सोमवार
// ════════════════════════════════════════════════════════════════════════════
router.get('/meetings', ownerOnly, wrap(async (req, res) => {
  const list = await Sop.find({ kind: 'meeting' }).select('date data.actions data.attendees updatedAt').sort({ date: -1 }).limit(30).lean();
  res.json(list.map(m => ({ date: m.date, actions: (m.data?.actions || []).length, attendees: (m.data?.attendees || []).length })));
}));

router.get('/meeting', ownerOnly, wrap(async (req, res) => {
  const date = isDay(req.query.date) ? req.query.date : today();
  const from = addDays(date, -7), to = addDays(date, -1);
  const [m, prev, reps] = await Promise.all([
    Sop.findOne({ key: `meeting:${date}` }).lean(),
    Sop.findOne({ kind: 'meeting', date: { $lt: date } }).sort({ date: -1 }).lean(),
    Sop.find({ kind: 'report', date: { $gte: from, $lte: to } }).lean(),
  ]);
  // पिछली बैठक के एक्शन आइटम — रिमाइंडर से आज की स्थिति
  let prevActions = [];
  if (prev?.data?.actions?.length) {
    const ids = prev.data.actions.map(a => a.taskId).filter(x => x && mongoose.isValidObjectId(x));
    const ts = ids.length ? await Reminder.find({ _id: { $in: ids } }).select('status completedAt').lean() : [];
    prevActions = prev.data.actions.map(a => {
      const t = ts.find(x => String(x._id) === a.taskId);
      return { ...a, status: t ? t.status : (a.done ? 'completed' : 'pending') };
    });
  }
  res.json({
    date, saved: m ? m.data : null,
    week: { from, to, sums: sumItems(reps), reports: reps.length },
    prev: prev ? { date: prev.date, actions: prevActions } : null,
  });
}));

// { date, data:{ attendees:[id], points:{1..8}, actions:[{text, who, whoName, due}], ownerNote, nextDate }, createTasks }
router.post('/meeting', ownerOnly, wrap(async (req, res) => {
  const b = req.body || {};
  const date = isDay(b.date) ? b.date : today();
  const d = b.data || {};
  const old = await Sop.findOne({ key: `meeting:${date}` }).lean();
  const oldActions = old?.data?.actions || [];
  const actions = [];
  let created = 0;
  for (const a of (Array.isArray(d.actions) ? d.actions : []).slice(0, 20)) {
    const text = String(a?.text || '').trim().slice(0, 300);
    if (!text) continue;
    const act = { text, who: String(a.who || '').slice(0, 40), whoName: String(a.whoName || '').slice(0, 80),
      due: isDay(a.due) ? a.due : '', taskId: String(a.taskId || '') };
    // पहले से बना काम दोबारा न बने
    const had = oldActions.find(o => o.text === act.text && o.who === act.who && o.taskId);
    if (had) act.taskId = had.taskId;
    if (b.createTasks && !act.taskId && act.who) {
      const t = await Reminder.create({
        title: `🗓️ बैठक: ${text.slice(0, 80)}`, notes: `साप्ताहिक बैठक ${date} का एक्शन आइटम`, type: 'manual',
        priority: 'high', dueDate: act.due || addDays(date, 7), assignedTo: act.who, assignedToName: act.whoName,
        createdBy: req.user.name, status: 'pending',
      });
      act.taskId = String(t._id); created++;
    }
    actions.push(act);
  }
  const points = {};
  for (const [k, v] of Object.entries(d.points || {}).slice(0, 12)) points[String(k).slice(0, 10)] = String(v ?? '').slice(0, 1500);
  const data = {
    attendees: (Array.isArray(d.attendees) ? d.attendees : []).slice(0, 30).map(x => String(x).slice(0, 40)),
    points, actions, ownerNote: String(d.ownerNote || '').slice(0, 1500), nextDate: isDay(d.nextDate) ? d.nextDate : '',
    time: String(d.time || '').slice(0, 20),
  };
  await Sop.findOneAndUpdate({ key: `meeting:${date}` }, { key: `meeting:${date}`, kind: 'meeting', date, data, updatedBy: req.user.name }, { upsert: true });
  res.json({ ok: true, created, actions });
}));

// ════════════════════════════════════════════════════════════════════════════
// 📦 मासिक फिजिकल स्टॉक मिलान — हर महीने का अंतिम शनिवार
// ════════════════════════════════════════════════════════════════════════════
router.get('/stock-audit', ownerOnly, wrap(async (req, res) => {
  const month = isMonth(req.query.month) ? req.query.month : today().slice(0, 7);
  const [a, list] = await Promise.all([
    Sop.findOne({ key: `stock_audit:${month}` }).lean(),
    Sop.find({ kind: 'stock_audit' }).select('date data.date data.rows').sort({ date: -1 }).limit(24).lean(),
  ]);
  res.json({ month, saved: a ? a.data : null,
    history: list.map(x => ({ month: x.date, date: x.data?.date || '', rows: (x.data?.rows || []).length,
      diff: (x.data?.rows || []).reduce((t, r) => t + (Number(r.physical) - Number(r.book) || 0), 0) })) });
}));

// बुक स्टॉक के लिए पार्ट खोजो
router.get('/parts', ownerOnly, wrap(async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 40);
  if (q.length < 2) return res.json([]);
  const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  // Parts पेज partNo/description लिखता है, पुराने रिकॉर्ड में partNumber/partName — दोनों खोजो
  const parts = await Part.find({ $or: [{ partNo: rx }, { description: rx }, { partNumber: rx }, { partName: rx }] })
    .select('partNo description partNumber partName stock category').limit(15).lean();
  res.json(parts.map(p => ({ partNo: p.partNo || p.partNumber || '', description: p.description || p.partName || '', stock: p.stock || 0, category: p.category || '' })));
}));

router.post('/stock-audit', ownerOnly, wrap(async (req, res) => {
  const b = req.body || {};
  const month = isMonth(b.month) ? b.month : today().slice(0, 7);
  const d = b.data || {};
  const rows = (Array.isArray(d.rows) ? d.rows : []).slice(0, 200).map(r => ({
    partNo: String(r.partNo || '').slice(0, 40), description: String(r.description || '').slice(0, 120),
    book: numOf(r.book) ?? 0, physical: numOf(r.physical) ?? '', note: String(r.note || '').slice(0, 200),
  })).filter(r => r.partNo || r.description);
  const data = { date: isDay(d.date) ? d.date : today(), present: String(d.present || '').slice(0, 200), rows,
    summary: String(d.summary || '').slice(0, 1500), nextDate: isDay(d.nextDate) ? d.nextDate : '' };
  await Sop.findOneAndUpdate({ key: `stock_audit:${month}` }, { key: `stock_audit:${month}`, kind: 'stock_audit', date: month, data, updatedBy: req.user.name }, { upsert: true });
  res.json({ ok: true, rows: rows.length });
}));

// 📅 कैलेंडर पर निशान — किस तारीख़ बैठक / मिलान हुआ
router.get('/calendar', wrap(async (req, res) => {
  const list = await Sop.find({ kind: { $in: ['meeting', 'stock_audit'] } }).select('kind date data.date').limit(200).lean();
  res.json({
    meetings: list.filter(x => x.kind === 'meeting').map(x => x.date),
    audits: list.filter(x => x.kind === 'stock_audit').map(x => x.data?.date || ''),
  });
}));

// मालिक के पॉप-अप के लिए छोटी गिनती (assistant /brief भी यही इस्तेमाल करता है)
async function todayCount() {
  const t = today();
  const [n, staff] = await Promise.all([Sop.countDocuments({ kind: 'report', date: t, status: 'submitted' }), staffList()]);
  return { submitted: n, total: staff.length };
}
router.get('/today-count', ownerOnly, wrap(async (req, res) => res.json(await todayCount())));

module.exports = router;
module.exports.todayCount = todayCount;
module.exports.guessRole = guessRole;
module.exports.teamDay = teamDay;      // 🆕 utils/sopDay.js
module.exports.roleOfStaff = async (sid) => roleOf(String(sid), await getConfig());
