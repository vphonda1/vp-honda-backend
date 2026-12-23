// ════════════════════════════════════════════════════════════════════════════
// routes/rto.js — 🚗 RTO बाक़ी की याद 🆕
// server.js:  app.use('/api/rto', require('./routes/rto'));
//
// नियम (मालिक के बताए):
//   • आधार तारीख़ = सिर्फ़ Insurance की तारीख़ (Excel "Insu Date" या ऐप में "🛡️ बीमा हो गया")।
//   • 🆕 तारीख़ ख़ाली = बीमा अभी हुआ ही नहीं → 'noins': पेनल्टी नहीं गिनी जाती (पहले बिक्री की
//     तारीख़ से गिनकर ग़लत पेनल्टी दिखती थी)। पहला काम बीमा कराना है, उसी दिन से 7 दिन चलेंगे।
//   • आख़िरी दिन = आधार + 7 दिन — उसके बाद पेनल्टी शुरू।
//   • आधार + 3 दिन से रोज़ याद: "अभी 4 / 3 / 2 / 1 दिन बाक़ी", "आज आख़िरी दिन",
//     फिर "⚠️ X दिन से पेनल्टी"।
//   • RTO हुआ माना जाता है जब: Excel में "Date of RTO" भरी हो, या "RTO No"
//     (गाड़ी नंबर) आ गया हो, या app में "✅ RTO हो गया" दबाया हो।
// ════════════════════════════════════════════════════════════════════════════
const { isStaff } = require('../utils/apiLock');      // 🆕
const router = require('express').Router();
const mongoose = require('mongoose');
const Rto = require('../models/RtoRecord');
const { tail, nameKey, regArrived, insuredOn } = require('../utils/saleSync');      // 🆕 बिक्री फ़ॉर्म से जोड़

const DAY = 86400000;
const START_AFTER = 3, LIMIT = 7;
const istToday = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const isDay = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
const dayNum = s => Math.round(new Date(`${s}T00:00:00Z`).getTime() / DAY);
const addDays = (s, n) => new Date((dayNum(s) + n) * DAY).toISOString().slice(0, 10);
const realReg = s => /^[A-Z]{2}\s*\d{1,2}\s*[A-Z]{0,3}\s*\d{3,4}$/.test(String(s || '').toUpperCase().replace(/[\s-]/g, ''));
const okDate = (s, today) => isDay(s) && s >= '2024-06-01' && s <= addDays(today, 1);

/** एक रिकॉर्ड की स्थिति */
function stateOf(r, today = istToday()) {
  const done = !!(r.rtoDate || realReg(r.regNo) || r.doneInApp);
  const base = okDate(r.insDate, today) ? r.insDate : '';
  const out = { done, base, baseFrom: base ? 'insurance' : '' };
  if (done) return { ...out, stage: 'done' };
  if (!base) return { ...out, stage: 'noins', sold: okDate(r.saleDate, today) ? dayNum(today) - dayNum(r.saleDate) : null };
  const deadline = addDays(base, LIMIT);
  const left = dayNum(deadline) - dayNum(today);
  const since = dayNum(today) - dayNum(base);
  const stage = since < START_AFTER ? 'wait' : left > 0 ? 'due' : left === 0 ? 'last' : 'penalty';
  return { ...out, deadline, left, since, stage, remindFrom: addDays(base, START_AFTER) };
}
const MON = ['जन', 'फ़र', 'मार्च', 'अप्रै', 'मई', 'जून', 'जुला', 'अग', 'सित', 'अक्टू', 'नव', 'दिस'];
const RANK = { penalty: 0, last: 1, noins: 2, due: 3, wait: 4, done: 5 };
const msgOf = (s) => s.stage === 'noins' ? 'बीमा बाक़ी' : s.stage === 'due' ? `अभी ${s.left} दिन बाक़ी` : s.stage === 'last' ? 'आज आख़िरी दिन!' :
  s.stage === 'penalty' ? `⚠️ ${-s.left} दिन से पेनल्टी लग रही` : s.stage === 'wait' ? `${+s.remindFrom.slice(8)} ${MON[+s.remindFrom.slice(5, 7) - 1]} से याद दिलाएँगे` : '';
const out = (r, today) => {
  const s = stateOf(r, today);
  return { id: String(r._id), sNo: r.sNo, name: r.name, father: r.father, phone: r.phone, model: r.model, color: r.color,
    finance: r.finance, regNo: r.regNo, rtoDate: r.rtoDate, insDate: r.insDate, saleDate: r.saleDate,
    doneInApp: r.doneInApp, doneBy: r.doneBy, doneAt: r.doneAt, note: r.note, ...s, msg: msgOf(s) };
};

/** याद दिलाने वाली सूची (पॉप-अप / सहायक) — पहले सबसे ज़रूरी */
async function dueList(limit = 40) {
  const today = istToday();
  const rows = await Rto.find({ rtoDate: { $in: ['', null] }, doneInApp: { $ne: true } }).lean();
  return rows.map(r => out(r, today)).filter(r => ['due', 'last', 'penalty', 'noins'].includes(r.stage))
    .sort((a, b) => (RANK[a.stage] - RANK[b.stage]) || ((a.left ?? 0) - (b.left ?? 0))).slice(0, limit);
}

const wrap = fn => (req, res) => fn(req, res).catch(e => { console.error('[rto]', e.message); res.status(500).json({ error: 'सर्वर पर गड़बड़ी — फिर कोशिश करें।' }); });

// GET /?status=pending|all&q=
router.get('/', wrap(async (req, res) => {
  const today = istToday();
  const q = String(req.query.q || '').trim();
  const find = {};
  if (q) {
    const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    find.$or = [{ name: rx }, { sNo: rx }, { regNo: rx }, { phone: rx }, { model: rx }];
  }
  let list = (await Rto.find(find).lean()).map(r => out(r, today));
  const counts = { total: list.length, pending: list.filter(r => !r.done).length,
    due: list.filter(r => ['due', 'last'].includes(r.stage)).length, penalty: list.filter(r => r.stage === 'penalty').length, noins: list.filter(r => r.stage === 'noins').length };
  if (req.query.status !== 'all') list = list.filter(r => !r.done);
  list.sort((a, b) => (RANK[a.stage] - RANK[b.stage]) || ((a.left ?? 99) - (b.left ?? 99)) || String(b.base || b.rtoDate).localeCompare(String(a.base || a.rtoDate)));
  res.json({ today, counts, list: list.slice(0, 500) });
}));

router.get('/due', wrap(async (req, res) => res.json(await dueList(Number(req.query.limit) || 40))));

// POST /import { rows:[{ sNo, name, father, phone, model, color, chassisNo, finance, rtoAmount, regNo, rtoDate, insDate, saleDate }] }
//   Excel से — पर app में "✅ हो गया" दबाया हो और Excel में अभी तारीख़ न हो, तो वह बना रहता है.
router.post('/import', wrap(async (req, res) => {
  const rows = Array.isArray(req.body?.rows) ? req.body.rows.slice(0, 5000) : [];
  if (!rows.length) return res.status(400).json({ error: 'कोई पंक्ति नहीं मिली' });
  const s = v => String(v ?? '').trim().slice(0, 120);
  const d = v => (isDay(v) ? v : '');
  const ops = [], drop = [];
  const keys = new Set();
  const old = await Rto.find({}).lean(), have = new Set(old.map(o => o.key)), fromForm = old.filter(o => String(o.key).startsWith('C:'));
  for (const r of rows) {
    const name = s(r.name);
    if (!name) continue;
    const key = s(r.sNo) ? `S:${s(r.sNo).toUpperCase()}` : `N:${name.toUpperCase()}|${s(r.model).toUpperCase()}`;
    if (keys.has(key)) continue;
    keys.add(key);
    const set = { key, sNo: s(r.sNo), name, father: s(r.father), model: s(r.model), color: s(r.color), chassisNo: s(r.chassisNo).toUpperCase(),
      finance: s(r.finance), rtoAmount: Number(r.rtoAmount) || 0, source: 'excel' };
    // 🆕 Excel में ख़ाली हो तो ऐप में भरा हुआ (गाड़ी नंबर, insurance तारीख़) न मिटे
    if (realReg(r.regNo)) set.regNo = s(r.regNo).toUpperCase();
    if (d(r.insDate)) set.insDate = d(r.insDate);
    if (d(r.saleDate)) set.saleDate = d(r.saleDate);
    if (s(r.phone)) set.phone = s(r.phone).replace(/\D/g, '').slice(-10);
    if (d(r.rtoDate)) set.rtoDate = d(r.rtoDate);           // ख़ाली हो तो app वाली स्थिति न मिटे
    // 🆕 यही गाड़ी बिक्री फ़ॉर्म से पहले आ चुकी है? → उसी record को Excel वाला बनाओ, दूसरा नहीं
    const i = fromForm.findIndex(a => tail(a.chassisNo) && tail(a.chassisNo) === tail(r.chassisNo) && (nameKey(a.name) === nameKey(name) || (a.phone && a.phone === set.phone) || !have.has(key)));
    if (i >= 0) {
      const a = fromForm.splice(i, 1)[0];
      if (have.has(key)) { drop.push(a._id); for (const f of ['rtoDate', 'doneInApp', 'doneBy', 'doneAt', 'note', 'customerId', 'insDate', 'regNo']) if (a[f] && !set[f]) set[f] = a[f]; }
      else { ops.push({ updateOne: { filter: { _id: a._id }, update: { $set: set } } }); continue; }
    }
    ops.push({ updateOne: { filter: { key }, update: { $set: set, ...(set.doneInApp === undefined ? { $setOnInsert: { doneInApp: false } } : {}) }, upsert: true } });
  }
  const r = ops.length ? await Rto.bulkWrite(ops, { ordered: false }) : { upsertedCount: 0, matchedCount: 0 };
  if (drop.length) await Rto.deleteMany({ _id: { $in: drop } });
  const due = await dueList(500);
  res.json({ ok: true, added: r.upsertedCount || 0, updated: r.matchedCount || 0, total: keys.size,
    due: due.filter(x => ['due', 'last'].includes(x.stage)).length, noins: due.filter(x => x.stage === 'noins').length, penalty: due.filter(x => x.stage === 'penalty').length });
}));

// POST /:id/done { date, regNo, by, note }  — ✅ RTO हो गया
router.post('/:id/done', wrap(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'ग़लत रिकॉर्ड' });
  const b = req.body || {};
  const set = { doneInApp: true, doneBy: String(b.by || '').slice(0, 60), doneAt: new Date().toISOString(),
    rtoDate: isDay(b.date) ? b.date : istToday(), note: String(b.note || '').slice(0, 300) };
  if (realReg(b.regNo)) set.regNo = String(b.regNo).toUpperCase().trim();
  if (isStaff(req) && (await Rto.findById(req.params.id).lean())?.doneInApp) return res.status(403).json({ error: '🔒 यह RTO पहले ही दर्ज है। बदलना हो तो सिर्फ़ मालिक।' });      // 🆕
  const r = await Rto.findByIdAndUpdate(req.params.id, { $set: set }, { new: true }).lean();
  if (!r) return res.status(404).json({ error: 'रिकॉर्ड नहीं मिला' });
  // 🆕 गाड़ी नंबर ग्राहक / Vehicle Sales में भी (वहाँ ख़ाली हो तो)
  if (set.regNo) await regArrived({ customerId: r.customerId, chassisNo: r.chassisNo, name: r.name, phone: r.phone, regNo: set.regNo }).catch(e => console.warn('[rto] reg:', e.message));
  res.json({ ok: true, item: out(r) });
}));
// 🆕 POST /:id/insured { date }  — 🛡️ बीमा हो गया: इसी दिन से RTO के 7 दिन. ग्राहक और सर्विस/बीमा की याद में भी
router.post('/:id/insured', wrap(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'ग़लत रिकॉर्ड' });
  const date = String(req.body?.date || istToday()), today = istToday();
  if (!okDate(date, today) || date > today) return res.status(400).json({ error: 'बीमे की तारीख़ जाँचें — आज या उससे पहले की हो।' });
  const old = await Rto.findById(req.params.id).lean();
  if (!old) return res.status(404).json({ error: 'रिकॉर्ड नहीं मिला' });
  if (isStaff(req) && okDate(old.insDate, today)) return res.status(403).json({ error: '🔒 बीमे की तारीख़ पहले से दर्ज है। बदलना हो तो सिर्फ़ मालिक।' });
  const r = await Rto.findByIdAndUpdate(req.params.id, { $set: { insDate: date } }, { new: true }).lean();
  await insuredOn({ customerId: r.customerId, chassisNo: r.chassisNo, name: r.name, phone: r.phone, date, force: !isStaff(req) }).catch(e => console.warn('[rto] बीमा:', e.message));
  res.json({ ok: true, item: out(r) });
}));
// गलती से दबा दिया — वापस बाक़ी में
router.post('/:id/undo', wrap(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'ग़लत रिकॉर्ड' });
  const r = await Rto.findByIdAndUpdate(req.params.id, { $set: { doneInApp: false, rtoDate: '', doneAt: '', doneBy: '' } }, { new: true }).lean();
  if (!r) return res.status(404).json({ error: 'रिकॉर्ड नहीं मिला' });
  res.json({ ok: true, item: out(r) });
}));
// फ़ोन / नोट / insurance तारीख़ सुधारें
router.put('/:id', wrap(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'ग़लत रिकॉर्ड' });
  const b = req.body || {}, set = {};
  if (b.phone !== undefined) set.phone = String(b.phone).replace(/\D/g, '').slice(-10);
  if (b.note !== undefined) set.note = String(b.note).slice(0, 300);
  if (b.insDate !== undefined) set.insDate = isDay(b.insDate) ? b.insDate : '';
  const r = await Rto.findByIdAndUpdate(req.params.id, { $set: set }, { new: true }).lean();
  if (!r) return res.status(404).json({ error: 'रिकॉर्ड नहीं मिला' });
  res.json({ ok: true, item: out(r) });
}));

module.exports = router;
module.exports.dueList = dueList;
module.exports.stateOf = stateOf;
/** सारे बाक़ी (सहायक / Dashboard के लिए) — { has, rows } ; has=false → RTO Excel अभी import नहीं हुई */
module.exports.pending = async () => {
  const today = istToday();
  const all = await Rto.find().lean();
  return { has: all.length > 0, rows: all.map(r => out(r, today)).filter(r => !r.done).sort((a, b) => (RANK[a.stage] - RANK[b.stage]) || ((a.left ?? 99) - (b.left ?? 99))) };
};
/** एक गाड़ी का RTO — chassis / गाड़ी नंबर / मोबाइल से (सहायक के ग्राहक-कार्ड के लिए) */
module.exports.stateFor = async ({ chassis, regNo, phone }) => {
  const end = (v, n) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(-n);
  const ch = end(chassis, 6), rg = end(regNo, 10), ph = String(phone || '').replace(/\D/g, '').slice(-10);
  const or = [];
  if (ch.length === 6) or.push({ chassisNo: new RegExp(ch + '$', 'i') });
  if (rg.length >= 6) or.push({ regNo: new RegExp('^' + rg.split('').join('[\\s-]*') + '$', 'i') });
  if (ph.length === 10) or.push({ phone: new RegExp(ph + '$') });
  if (!or.length) return null;
  const list = await Rto.find({ $or: or }).limit(5).lean();
  // एक मोबाइल पर दो गाड़ियाँ हों तो चेसिस / नंबर वाली पहले
  const r = list.find(x => ch.length === 6 && end(x.chassisNo, 6) === ch) || list.find(x => rg.length >= 6 && end(x.regNo, 10) === rg) || (list.length === 1 ? list[0] : null);
  return r ? out(r, istToday()) : null;
};
