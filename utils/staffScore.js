// ════════════════════════════════════════════════════════════════════════════
// utils/staffScore.js — 🏆 हर कर्मचारी का महीना: टारगेट, 100 में से अंक, चेतावनी, इंसेंटिव 🆕
// ════════════════════════════════════════════════════════════════════════════
// अंक (जिस हिस्से का data न हो वह गिनती से बाहर, बाक़ी को 100 माना जाता है):
//   🎯 टारगेट 35 · 📝 रोज़ का फ़ॉर्म 20 · 🕘 हाज़िरी 12 + समय पर 8 · 🤝 व्यवहार 15 (मालिक के स्टार) · 📋 दिए काम 10
// ⚠️ चेतावनी: जिस दिन काम पर आया और उसी दिन (सुबह 5 बजे तक) फ़ॉर्म जमा नहीं किया = 1. तीसरी पर 10 अंक कटे + "लापरवाह", आगे हर एक पर 3 और.
// 🔒 gate(): पिछले काम वाले दिन का फ़ॉर्म जमा नहीं → आज की हाज़िरी नहीं लगेगी (routes/attendance.js). मालिक "माफ़" कर सकते हैं.
// कहाँ रखा है: models/SopEntry  key "month:<YYYY-MM>:<staffId>" { target, beh, cheer }  और "config" { start, waive, pay }
// जो दिन इस सुविधा के चालू होने (config.start) से पहले के हैं, उन पर चेतावनी या टारगेट का अंक नहीं.
// इंसेंटिव की रक़म सिर्फ़ मालिक के बटन से SalaryPayment में जाती है, अपने-आप कभी नहीं.
// ════════════════════════════════════════════════════════════════════════════
const mongoose = require('mongoose');
const C = require('./assistantCore'), Sop = require('../models/SopEntry'), Attendance = require('../models/Attendance'), Reminder = require('../models/Reminder'), LAB = require('./sopLabels');

const DAY = 86400000, IST = 330 * 60000;
const GOAL = { sales: ['visitors', 'leads', 'test_drives', 'bookings', 'deliveries', 'sales_amount'], reception: ['calls', 'connected', 'visit_confirmed', 'service_reminders'], service: ['received', 'delivered', 'billing'], parts: ['retail_amount', 'retail_bills', 'received'], mechanic: ['jobs_received', 'jobs_done'] };
const MAX = { target: 35, report: 20, att: 20, beh: 15, task: 10 };
const today = () => C.isoDay(Date.now());
const add = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const endOf = m => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).toISOString().slice(0, 10);
const isSun = d => new Date(`${d}T00:00:00Z`).getUTCDay() === 0;
const isMonth = m => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(m || ''));
const num = v => { const n = Number(v); return v === '' || v === null || v === undefined || !isFinite(n) ? null : n; };
const r1 = n => Math.round(n * 10) / 10;
const okId = s => /^[\w-]{1,40}$/.test(String(s || ''));
/** उसी दिन जमा हुआ? अगली सुबह 5 बजे तक उसी दिन का माना */
const onTime = r => r.submittedAt && Date.parse(r.submittedAt) < Date.parse(`${add(r.date, 1)}T05:00:00+05:30`);
const came = a => !!a && (!!a.checkInTime || /^(present|half)/i.test(a.status || ''));

const GRADES = [[85, 'best', 'एक्सीलेंट', '🏆'], [70, 'good', 'अच्छा', '👍'], [50, 'ok', 'ठीक-ठाक', '🙂'], [0, 'poor', 'कमज़ोर', '⚠️']];
const gradeOf = s => { if (s === null) return null; const g = GRADES.find(x => s >= x[0]); return { k: g[1], t: g[2], ic: g[3] }; };
const cut = w => (w >= 3 ? Math.min(30, 10 + (w - 3) * 3) : 0);

async function conf() {
  const c = await Sop.findOne({ key: 'config' }).lean(); let start = c?.data?.start;
  if (!start) {      // पहली बार: आज से गिनती शुरू
    start = today(); await Sop.updateOne({ key: 'config' }, { $set: { kind: 'config', 'data.start': start } }, { upsert: true }).catch(e => { if (e.code !== 11000) throw e; });
  }
  return { roles: c?.data?.roles || {}, targets: c?.data?.targets || {}, waive: c?.data?.waive || {}, pay: c?.data?.pay || {}, start };
}

// ── data एक साथ ─────────────────────────────────────────────────────────────
async function load(from, to, sid) {
  const one = sid ? { staffId: String(sid) } : {}, rng = { $gte: from, $lte: to }, Leave = require('../models/Leave'), Pay = require('../models/SalaryPayment'), S = mongoose.models.Staff, m0 = from.slice(0, 7), m1 = to.slice(0, 7);
  const ids = sid ? [String(sid), `staff-${sid}`] : null;
  const [cfg, staff, att, reps, tasks, leaves, months, pays] = await Promise.all([
    conf(), S ? S.find({ active: { $ne: false } }).select('staffId name position department joinDate').lean() : [],
    Attendance.find({ ...one, date: rng }).select('staffId date checkInTime checkOutTime isLate status').lean(),
    Sop.find({ kind: 'report', ...one, date: rng }).select('date staffId formKey status submittedAt data.items review').lean(),
    Reminder.find({ type: { $ne: 'feedback' }, dueDate: rng, ...(ids ? { assignedTo: { $in: ids } } : {}) }).select('assignedTo status dueDate').lean(),
    Leave.find({ ...one, status: 'approved', from: { $lte: to }, to: { $gte: from } }).select('staffId from to half').lean(),
    Sop.find({ kind: 'month', ...one, date: { $gte: m0, $lte: m1 } }).lean(),
    Pay.find({ ...one, type: { $in: ['incentive', 'bonus'] }, cancelled: { $ne: true }, forYear: { $gte: +m0.slice(0, 4), $lte: +m1.slice(0, 4) } }).select('staffId type amount forMonth forYear notes reference').lean(),
  ]);
  const list = staff.map(s => ({ id: String(s.staffId ?? s._id), name: s.name || '', position: s.position || '', department: s.department || '', join: /^\d{4}-\d\d-\d\d/.test(s.joinDate || '') ? s.joinDate.slice(0, 10) : '' })).filter(s => !sid || s.id === String(sid));
  return { cfg, list, att, reps, tasks, leaves, months, pays };
}

/** एक आदमी, एक महीना */
function person(D, p, m, now = today()) {
  const { cfg } = D, G = require('../routes/sop').guessRole, role = cfg.roles[p.id] || G(p.position, p.department), cur = now.slice(0, 7), a0 = `${m}-01`, a1 = endOf(m), last = a1 < now ? a1 : now, start = cfg.start, same = x => String(x.staffId) === p.id;
  const att = new Map(D.att.filter(a => same(a) && a.date.startsWith(m)).map(a => [a.date, a])), reps = D.reps.filter(r => same(r) && r.date.startsWith(m)), sent = new Map();
  for (const r of reps) if (r.status === 'submitted') { const o = sent.get(r.date); if (!o || Date.parse(r.submittedAt) < Date.parse(o.submittedAt)) sent.set(r.date, r); }
  const off = new Set(); for (const l of D.leaves) if (same(l) && !l.half) for (let d = l.from < a0 ? a0 : l.from; d <= l.to && d <= a1; d = add(d, 1)) off.add(d);
  const doc = D.months.find(x => x.date === m && same(x))?.data || {}, waive = cfg.waive[p.id] || {};

  // रोज़ का हाल
  const days = [], W = []; let work = 0, here = 0, late = 0, due = 0, good = 0;
  for (let d = a0; d <= a1; d = add(d, 1)) {
    if (d > last) { days.push({ d, a: '', r: '' }); continue; }
    const a = att.get(d), c = came(a), r = sent.get(d), half = reps.some(x => x.date === d); let s = c ? (a.isLate ? 'late' : 'in') : isSun(d) ? 'sun' : off.has(d) ? 'leave' : p.join && d < p.join ? '' : d === now ? '' : 'no', f = '';
    if (c) { here++; if (a.isLate) late++; }
    if (c || (s === 'no')) work++;
    if (r) f = onTime(r) || d < start ? 'ok' : 'late'; else if (half) f = 'half';
    if (c && d < now && d >= start) {
      due++; if (!r) f = 'miss';
      if (f === 'ok') good++; else { const w = !!waive[d]; if (w) good++; else if (f === 'late') good += 0.5; W.push({ d, k: r ? 'late' : 'miss', off: w, why: w ? String(waive[d]) : '' }); }
    }
    days.push({ d, a: s, r: f });
  }
  const warn = W.filter(x => !x.off).length;

  // टारगेट: गिनती वाले रोज़ के फ़ॉर्म से, ख़ुद के लिखे काम हाँ / ठीक-ठाक / नहीं से
  const sums = {}; for (const r of sent.values()) for (const [k, x] of Object.entries(r.data?.items || {})) { const n = num(x?.v); if (n !== null) sums[k] = r1((sums[k] || 0) + n); }
  const T = doc.target || null, rows = (T?.rows || []).map(x => ({ k: x.k, n: x.n, done: sums[x.k] || 0, p: x.n > 0 ? Math.round((sums[x.k] || 0) / x.n * 100) : 0 })), free = (T?.free || []).map(x => ({ l: x.l, st: x.st || '', p: x.st === 'yes' ? 100 : x.st === 'ok' ? 50 : 0 }));
  const all = [...rows, ...free], has = all.length > 0, avg = f => all.reduce((s, x) => s + f(x.p), 0) / all.length, tp = has ? Math.round(avg(v => Math.min(150, v))) : null, full = has && all.every(x => x.p >= 100);
  // 🏃 चालू महीना: अंक अब तक के काम के दिनों की रफ़्तार से (2 तारीख़ को पूरे महीने का टारगेट माँगना ग़लत है). पहले 5 दिन गिनती में नहीं
  const wd = (a, b) => { let n = 0; for (let d = a; d <= b; d = add(d, 1)) if (!isSun(d) && !off.has(d)) n++; return n; }, live = m === cur, pace = live ? Math.min(100, Math.round(wd(a0, now) / Math.max(1, wd(a0, a1)) * 100)) : 100;
  const judge = [...rows.map(x => Math.min(100, x.p / Math.max(1, pace) * 100)), ...free.filter(x => !live || x.st).map(x => x.p)];
  const writeBy = add(a0 < start ? start : a0, 5), need = !has && m >= start.slice(0, 7) && m <= cur;

  const stars = num(doc.beh?.v) || (() => { const l = reps.map(r => r.review?.rating).filter(Boolean); return l.length ? r1(l.reduce((s, x) => s + x, 0) / l.length) : 0; })();
  const mine = D.tasks.filter(t => [p.id, `staff-${p.id}`].includes(String(t.assignedTo)) && String(t.dueDate).startsWith(m) && t.dueDate <= last), done = mine.filter(t => t.status === 'completed').length;
  const parts = {
    target: has ? (judge.length && m <= cur && (!live || now >= writeBy || full) ? r1(judge.reduce((s, v) => s + v, 0) / judge.length / 100 * MAX.target) : null) : need && now >= writeBy ? 0 : null,
    report: due ? r1(good / due * MAX.report) : null,
    att: work ? r1(Math.min(1, here / work) * 12 + (here ? (here - late) / here * 8 : 0)) : null,
    beh: stars ? r1(stars / 5 * MAX.beh) : null,
    task: mine.length ? r1(done / mine.length * MAX.task) : null,
  };
  const on = Object.keys(MAX).filter(k => parts[k] !== null), top = on.reduce((s, k) => s + MAX[k], 0), minus = cut(warn);
  const score = top >= 40 && m >= start.slice(0, 7) && (here || sent.size) ? Math.max(0, Math.round(on.reduce((s, k) => s + parts[k], 0) / top * 100) - minus) : null;

  // इंसेंटिव: मालिक की रक़म के हिसाब से क्या बनता है; दिया जा चुका
  const P = { ...(cfg.pay.all || {}), ...Object.fromEntries(Object.entries(cfg.pay[p.id] || {}).filter(([, v]) => num(v) !== null)) }, earn = [];
  if (full && num(P.t)) earn.push({ k: 't', l: 'टारगेट पूरा', v: num(P.t) }); if (full && tp >= 120 && num(P.x)) earn.push({ k: 'x', l: 'टारगेट 120% से ऊपर', v: num(P.x) }); if (score >= 85 && num(P.e)) earn.push({ k: 'e', l: 'एक्सीलेंट रिज़ल्ट', v: num(P.e) });
  const given = D.pays.filter(x => same(x) && `${x.forYear}-${String(x.forMonth).padStart(2, '0')}` === m).map(x => ({ id: String(x._id), type: x.type, v: x.amount, note: x.notes || '', own: String(x.reference || '').startsWith('score:') }));
  return {
    id: p.id, name: p.name, position: p.position, role, m, live: m === cur, score, grade: gradeOf(score), minus, max: MAX, parts,
    n: { work, here, late, due, good: days.filter(x => x.r === 'ok').length, tasks: mine.length, tasksDone: done },
    target: { rows, free, p: tp, pace, full, need, by: writeBy, note: T?.note || '', ok: !!T?.ok, at: T?.at || '', from: T?.by || '' },
    warn: { n: warn, list: W }, careless: warn >= 3, days, sums, beh: { v: num(doc.beh?.v) || 0, note: doc.beh?.note || '', auto: !num(doc.beh?.v) && !!stars, avg: stars },
    pay: { rule: { t: num(P.t), x: num(P.x), e: num(P.e) }, earn, sum: earn.reduce((s, x) => s + x.v, 0), given }, cheer: doc.cheer || '',
  };
}
const light = ({ days, sums, ...x }) => x;

/** मालिक: पूरी टीम, सबसे अच्छा ऊपर */
async function board(m) {
  if (!isMonth(m)) m = today().slice(0, 7);
  const D = await load(`${m}-01`, endOf(m)), l = D.list.map(p => light(person(D, p, m))).sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || a.name.localeCompare(b.name));
  return { m, today: today(), start: D.cfg.start, pay: D.cfg.pay, staff: l };
}
/** एक आदमी: पूरा महीना + पिछले 6 महीने */
async function one(sid, m) {
  if (!isMonth(m)) m = today().slice(0, 7);
  const ms = []; for (let i = 5; i >= 0; i--) ms.push(new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 1 - i, 1)).toISOString().slice(0, 7));
  const D = await load(`${ms[0]}-01`, endOf(m), sid), p = D.list[0]; if (!p) return null;
  const H = ms.map(k => person(D, p, k)), x = H.at(-1), prev = H.at(-2);
  return { ...x, today: today(), start: D.cfg.start, goals: GOAL[x.role] || [], last: prev.sums, hist: H.map(h => ({ m: h.m, s: h.score, p: h.target.p, w: h.warn.n })), raise: H.slice(-3).every(h => h.score >= 85 && !h.live) };
}
/** popup के लिए छोटा */
async function mini(sid) { const m = today().slice(0, 7), D = await load(`${m}-01`, today(), sid), p = D.list[0]; return p ? light(person(D, p, m)) : null; }

// ── 🔒 कल का फ़ॉर्म ────────────────────────────────────────────────────────────
async function gate(sid) {
  const now = today(), id = String(sid), cfg = await conf(), from = [add(now, -10), cfg.start].sort().pop();
  const l = (await Attendance.find({ staffId: id, date: { $gte: from, $lte: now } }).select('date checkInTime status').lean()).filter(came).map(a => a.date).sort(); if (l.includes(now)) return null;
  const d = l.pop(); if (!d || cfg.waive[id]?.[d] || await Sop.exists({ kind: 'report', staffId: id, date: d, status: 'submitted' })) return null;
  const D = await load(`${d.slice(0, 7)}-01`, d, id), n = D.list[0] ? person(D, D.list[0], d.slice(0, 7)).warn.n : 1;
  return { date: d, n: Math.max(1, n), cut: cut(n), yest: d === add(now, -1) };
}
const gateText = g => `🔒 पहले ${g.yest ? 'कल' : g.date.split('-').reverse().join('-')} का काम भरें: उस दिन आपने क्या-क्या किया। जमा होते ही हाज़िरी खुल जाएगी। ⚠️ यह इस महीने की चेतावनी नंबर ${g.n} है${g.n >= 3 ? `, आपके ${g.cut} अंक कट चुके हैं` : '। तीसरी चेतावनी पर 10 अंक कटेंगे'}।`;
/** तीसरी चेतावनी → मालिक को एक बार */
async function tellOwner(sid, name, g) {
  if (g.n < 3) return; const k = `sent:warn${g.n}-${sid}:${g.date.slice(0, 7)}`;
  try { await Sop.create({ key: k, kind: 'sent', date: g.date }); } catch { return; }
  await require('./notify').push(['admin-1'], `⚠️ ${name}: ${g.n} चेतावनी`, `रोज़ का काम नहीं भर रहे। इस महीने ${g.cut} अंक कटे।`, `/sop?tab=result&staff=${encodeURIComponent(sid)}`, `vph-warn-${sid}`);
}

// ── ✍️ लिखना ─────────────────────────────────────────────────────────────────
const bad = (t, http = 400) => Object.assign(new Error(t), { http });
const put = (m, sid, name, set) => Sop.updateOne({ key: `month:${m}:${sid}` }, { $set: { kind: 'month', date: m, staffId: String(sid), staffName: name, ...set } }, { upsert: true });
async function setTarget({ sid, m, body, owner, by }) {
  const now = today(), cur = now.slice(0, 7), next = add(endOf(cur), 1).slice(0, 7); if (!isMonth(m)) m = cur;
  if (!owner && m !== cur && m !== next) throw bad('टारगेट सिर्फ़ इस महीने या अगले महीने का लिख सकते हैं।', 403);
  const x = await one(sid, m); if (!x) throw bad('कर्मचारी नहीं मिला', 404);
  const old = (await Sop.findOne({ key: `month:${m}:${sid}` }).lean())?.data?.target || null, lock = !owner && !!old?.ok, known = new Set((LAB[x.role]?.items || []).filter(i => i[2] !== 'text' && i[2] !== 'yn').map(i => i[0]));
  const ST = ['yes', 'ok', 'no'], st = v => (ST.includes(v) ? v : ''), str = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
  let rows = (Array.isArray(body.rows) ? body.rows : []).map(r => ({ k: String(r?.k || ''), n: num(r?.n) })).filter((r, i, a) => known.has(r.k) && r.n > 0 && r.n < 1e9 && a.findIndex(y => y.k === r.k) === i).slice(0, 12);
  let free = (Array.isArray(body.free) ? body.free : []).map(r => ({ l: str(r?.l, 120), st: st(r?.st) })).filter(r => r.l).slice(0, 12);
  if (lock) {      // मालिक पक्का कर चुके: अब सिर्फ़ "हुआ / ठीक / नहीं" और बात बदल सकता है
    rows = old.rows || []; free = (old.free || []).map(o => ({ ...o, st: free.find(f => f.l === o.l)?.st ?? o.st }));
  }
  if (!rows.length && !free.length) throw bad('कम से कम एक टारगेट लिखें।');
  await put(m, sid, x.name, { 'data.target': { rows, free, note: str(body.note, 400), ok: owner ? body.ok !== false : !!old?.ok, by, at: new Date().toISOString() } });
  const N = require('./notify');
  if (!owner && !old) N.push(['admin-1'], `🎯 ${x.name} ने टारगेट लिखा`, 'देखकर पक्का करें या बदल दें।', `/sop?tab=result&staff=${encodeURIComponent(sid)}&m=${m}`, `vph-tgt-${sid}`);
  if (owner && !old?.ok && body.ok !== false) N.push([String(sid)], '🎯 आपका टारगेट पक्का हो गया', 'मालिक ने देख लिया। दबाकर देखें।', '/sop?tab=month', `vph-tgt-${sid}`);
  await cheer(sid, m);
}
async function setBeh(sid, m, v, note, by) {
  const x = await one(sid, m); if (!x) throw bad('कर्मचारी नहीं मिला', 404); v = Math.max(0, Math.min(5, Math.round(num(v) || 0)));
  await put(x.m, sid, x.name, { 'data.beh': { v, note: String(note || '').trim().slice(0, 400), by, at: new Date().toISOString() } });
}
async function setWaive(sid, d, on, by) {
  if (!okId(sid) || !/^\d{4}-\d\d-\d\d$/.test(String(d))) throw bad('तारीख़ ग़लत है'); await conf(); const f = `data.waive.${sid}.${d}`;
  await Sop.updateOne({ key: 'config' }, on ? { $set: { [f]: `${by} ने माफ़ की` } } : { $unset: { [f]: '' } });
  if (on) require('./notify').push([String(sid)], '🙏 चेतावनी माफ़ हो गई', `${d.split('-').reverse().join('-')} की चेतावनी हट गई। हाज़िरी लगा सकते हैं।`, '/dashboard?brief=1', `vph-warn-${sid}`);
}
async function setPay(pay) {
  const out = {}; for (const [id, x] of Object.entries(pay || {}).slice(0, 60)) { if (!okId(id)) continue; const o = {}; for (const k of ['t', 'x', 'e']) { const n = num(x?.[k]); if (n !== null && n >= 0 && n <= 1e6) o[k] = n; } if (Object.keys(o).length) out[id] = o; }
  await conf(); await Sop.updateOne({ key: 'config' }, { $set: { 'data.pay': out } }); return out;
}
/** 💰 मालिक ने दिया → उसी महीने की सैलरी में जुड़ा */
async function award({ sid, m, type, amount, note, by }) {
  const x = await one(sid, m), v = Math.round(num(amount) || 0); if (!x) throw bad('कर्मचारी नहीं मिला', 404);
  if (!['incentive', 'bonus'].includes(type)) throw bad('इंसेंटिव या बोनस चुनें'); if (!(v > 0 && v <= 1e6)) throw bad('रक़म सही भरें');
  const ref = `score:${x.m}:${sid}:${type}`, Pay = require('../models/SalaryPayment');
  if (await Pay.exists({ reference: ref, cancelled: { $ne: true } })) throw bad(`इस महीने का ${type === 'bonus' ? 'बोनस' : 'इंसेंटिव'} पहले ही जुड़ चुका है। बदलना हो तो वेतन पेज से।`, 409);
  await Pay.create({ staffId: String(sid), staffName: x.name, staffPosition: x.position, type, amount: v, paymentDate: today(), forMonth: +x.m.slice(5, 7), forYear: +x.m.slice(0, 4), paymentMode: 'CASH', reference: ref, notes: String(note || '').trim().slice(0, 200) || (type === 'bonus' ? 'अच्छे काम का बोनस' : 'टारगेट का इंसेंटिव'), paidBy: by });
  try { require('./homeData').clear(); } catch { /* अगली बार ताज़ा */ }
  await require('./notify').push([String(sid)], `🎉 बधाई हो! ₹${v.toLocaleString('en-IN')} ${type === 'bonus' ? 'बोनस' : 'इंसेंटिव'}`, 'आपके अच्छे काम के लिए। सैलरी में जुड़ गया।', `/sop?tab=month&m=${x.m}`, `vph-award-${sid}`);
}
/** 🎉 टारगेट पूरा होते ही एक बार बधाई */
async function cheer(sid, m = today().slice(0, 7)) {
  try {
    const x = await one(sid, m); if (!x?.target.full || x.cheer) return; const r = await Sop.updateOne({ key: `month:${m}:${sid}`, 'data.cheer': { $exists: false } }, { $set: { 'data.cheer': today() } }); if (r && r.modifiedCount === 0) return;
    const N = require('./notify'); await N.push([String(sid)], '🎉 शुभकामनाएँ! टारगेट पूरा', `${x.name.split(' ')[0]}, आपने इस महीने का पूरा टारगेट पा लिया। बहुत बढ़िया!`, '/sop?tab=month', `vph-cheer-${sid}`);
    await N.push(['admin-1'], `🎉 ${x.name} का टारगेट पूरा`, x.pay.sum ? `₹${x.pay.sum.toLocaleString('en-IN')} इंसेंटिव बनता है। दबाकर दें।` : 'दबाकर देखें और इंसेंटिव दें।', `/sop?tab=result&staff=${encodeURIComponent(sid)}`, `vph-cheer-${sid}`);
  } catch (e) { console.error('[score] बधाई', e.message); }
}

/** 📲 फ़ॉर्म में मदद: उस दिन ऐप में क्या-क्या दर्ज हुआ (range = दिन या महीना) */
async function inApp(role, range) {
  const H = require('./homeData'), B = await H.base(), P = H.period(range), me = { owner: false, tier: 'manager', can: () => true, has: () => true }, n = l => l.filter(x => x._d !== null && x._d >= P.from && x._d < P.to);
  if (role === 'sales') { const s = H.SEC.sales(B, P, me); return { visitors: n(B.visitors).length, deliveries: s.n, sales_amount: s.amt }; }
  if (role === 'service') { const s = H.SEC.service(B, P, me); return { received: s.n, free: s.free, paid: s.paid, billing: s.bill.amt || 0 }; }
  if (role === 'parts') return { received: Math.round(n(B.flow.ins).reduce((t, x) => t + (+x.quantity || 0), 0)), issued: Math.round(n(B.flow.outs).reduce((t, x) => t + (+x.quantity || 0), 0)) };
  if (role === 'mechanic') return { jobs_received: H.SEC.service(B, P, me).n };
  return {};
}
module.exports = { GOAL, MAX, GRADES, board, one, mini, gate, gateText, tellOwner, setTarget, setBeh, setWaive, setPay, award, cheer, inApp, conf, person, load, cut };
