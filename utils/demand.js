// ════════════════════════════════════════════════════════════════════════════
// utils/demand.js — 📝 Parts की डिमांड: किस ग्राहक को क्या चाहिए, दुकान में क्या ख़त्म है, और एक ही मँगाने की सूची 🆕
// ════════════════════════════════════════════════════════════════════════════
// एक माँग का रास्ता:  लिखी (new) → मँगा ली (asked) → आ गया (came) → दे दिया (given)     या बंद (off)
// अपने-आप क्या होता है (sync):
//   • वह part stock में चढ़ा (फ़ॉर्म से या Excel से) → जिसने पहले माँगा उसका "आ गया". एक ही माल दो लोगों में नहीं गिना जाता (got)
//   • उसी गाड़ी या ग्राहक के bill में वह part लग गया → "दे दिया"
//   • ग्राहक ने अपने ऐप से माँगा था, या उसका ऐप चालू है → "आ गया" की सूचना उसे भी
// मँगाने की सूची (buy) = ग्राहकों की माँग + चलने वाले parts जो ख़त्म या कम हैं + आने वाली सर्विस में कम पड़ने वाले − जो पहले मँगा लिए
// ════════════════════════════════════════════════════════════════════════════
const mongoose = require('mongoose');
const RD = require('./reminderData'), V = require('./inventory'), S = require('./saleSync'), { partKey, stockOf, isWork } = require('./partStock'), { Demand } = require('../models/PartDemand');
const M = n => mongoose.models[n], n0 = v => Number(v) || 0, today = RD.istToday, istDay = d => new Date(+new Date(d) + 330 * 60000).toISOString().slice(0, 10);
const OPEN = ['new', 'asked', 'came'], keyOf = d => partKey(d.code) || (d.partId ? '' : partKey(d.part));
const same = (d, x) => (d.partId && x.partId && String(x.partId) === d.partId) || (!!keyOf(d) && (partKey(x.code ?? x.partNumber) === keyOf(d) || (!partKey(x.code ?? x.partNumber) && partKey(x.name ?? x.partName) === partKey(d.part))));
const bump = (d, st, day = today()) => ({ st, [`at.${st}`]: day });

/** ग्राहक को बताओ: उसकी ऐप वाली बातचीत में, और फ़ोन पर सूचना (ऐप चालू हो तभी) */
const SAY = { asked: n => `🛒 आपका part मँगा लिया है: ${n}। आते ही यहीं बताएँगे।`, came: n => `🎉 आपका part आ गया है: ${n}। showroom आ जाएँ, या सर्विस बुक कर लें।`, given: n => `✅ ${n} दे दिया गया। धन्यवाद।`, off: n => `${n} की माँग बंद कर दी है। कुछ और चाहिए हो तो यहीं लिखें।` };
async function tell(d, st, by = 'V P HONDA') {
  if (d.who !== 'cust' || !d.p || !SAY[st]) return 0; const X = require('./custApp'), { Thread } = require('../models/CustApp'), n = `${(d.thread && !d.code ? '' : require('./partFit').hiOf(d.code, d.part).split(' ⚠️')[0]) || d.part || d.code}${d.qty > 1 ? ` (${d.qty})` : ''}`, now = new Date();
  try {
    if (d.thread && mongoose.isValidObjectId(d.thread)) await Thread.updateOne({ _id: d.thread }, { $push: { msgs: { $each: [{ w: 's', n: by, t: SAY[st](n), at: now }], $slice: -400 } }, $inc: { newC: 1 }, $set: { last: now, newS: 0, st: ['given', 'off'].includes(st) ? 'done' : 'doing' } });
    else if (st !== 'came') return 0;
    const r = await X.pushCust([d.p], st === 'came' ? '🎉 आपका part आ गया' : '🔩 आपके part की ख़बर', SAY[st](n), d.thread ? `/my/?t=${d.thread}` : '/my/', `vpc-part-${d._id}`); if (st === 'came' && r.people) await Demand.updateOne({ _id: d._id }, { $set: { told: today() } });
    return r.people;
  } catch (e) { console.error('[demand] सूचना', e.message); return 0; }
}

/** नया माल और नए bill देखकर माँग आगे बढ़ाओ. बार-बार चलाना सुरक्षित. लौटाता है: कितनी बदलीं */
let running = null;
const sync = () => (running = running || work().catch(e => { console.error('[demand]', e.message); return 0; }).finally(() => { running = null; }));
async function work() {
  const l = await Demand.find({ st: { $in: OPEN } }).sort({ createdAt: 1 }).lean(); if (!l.length) return 0;
  const from = istDay(l[0].createdAt), after = (d, x) => +new Date(x.createdAt || 0) > +new Date(d.createdAt), SE = M('StockEntry'), PC = M('PartConsumption'); let n = 0; const came = [];
  const outs = PC && l.some(d => d.who === 'cust') ? await PC.find({ reverted: { $ne: true }, consumedAt: { $gte: from } }).select('partId partNumber partName customerName regNo invoiceNumber invoiceId consumedAt createdAt').lean() : [];
  const gone = new Set(), taken = new Set();
  for (const d of l) if (d.who === 'cust') {      // bill में लग गया
    const reg = S.regKey(d.reg), o = outs.find(x => !taken.has(String(x._id)) && !/^(USE|SALE)-/.test(x.invoiceId || '') && after(d, x) && same(d, x) && (reg.length > 5 && S.regKey(x.regNo) ? S.regKey(x.regNo) === reg : !!S.nameKey(d.name) && S.nameKey(x.customerName) === S.nameKey(d.name))); if (!o) continue;
    taken.add(String(o._id)); gone.add(String(d._id)); await Demand.updateOne({ _id: d._id }, { $set: { ...bump(d, 'given', V.dayOf(o.consumedAt)), bill: String(o.invoiceNumber || ''), last: 'bill से' } }); n++; if (d.thread) tell(d, 'given');
  }
  const wait = l.filter(d => d.st !== 'came' && !gone.has(String(d._id)) && (d.partId || keyOf(d))); if (!wait.length) return n;
  const ins = SE ? (await SE.find({ dir: 'in', undone: { $ne: true }, date: { $gte: from } }).select('partId code name qty date createdAt').sort({ createdAt: 1 }).lean()) : [], used = new Map(); if (!ins.length) return n;
  for (const d of await Demand.find({ 'got.0': { $exists: true }, updatedAt: { $gte: new Date(Date.now() - 200 * 864e5) } }).select('got').lean()) for (const g of d.got || []) used.set(g.e, (used.get(g.e) || 0) + n0(g.q));
  for (const d of [...wait.filter(x => x.who === 'cust'), ...wait.filter(x => x.who !== 'cust')]) {
    const got = []; let left = d.qty, day = '';
    for (const x of ins) { if (left <= 0) break; if (!same(d, x) || !after(d, x) || x.date < istDay(d.createdAt)) continue; const id = String(x._id), have = n0(x.qty) - (used.get(id) || 0); if (have <= 0) continue; const q = Math.min(have, left); got.push({ e: id, q }); left -= q; day = x.date; }
    if (!got.length || (left > 0 && d.who === 'cust')) continue;      // ग्राहक को पूरे नग चाहिए; दुकान की सूची में जितना आया उतना ठीक
    got.forEach(g => used.set(g.e, (used.get(g.e) || 0) + g.q)); await Demand.updateOne({ _id: d._id }, { $set: { ...bump(d, d.who === 'cust' ? 'came' : 'given', day), got, last: 'stock से' } }); n++; if (d.who === 'cust') came.push(d);
  }
  if (came.length) {
    for (const d of came) d.app = await tell(d, 'came');
    const no = came.filter(d => !d.app), nm = d => require('./partFit').hiOf(d.code, d.part).split(' ⚠️')[0] || d.part || d.code; if (no.length) require('./custApp').pushShop('part', no.length === 1 ? `📦 ${no[0].name} का part आ गया` : `📦 ${no.length} ग्राहकों के parts आ गए`, `${no.slice(0, 3).map(d => (no.length === 1 ? nm(d) : `${d.name}: ${nm(d)}`)).join(', ')}। उन्हें बता दें।`, '/parts?tab=demand');
  }
  return n;
}
/** stock या bill बदला → कुछ सेकंड बाद एक बार देख लो (Excel की 500 पंक्तियों पर भी एक ही बार) */
let timer = null;
const soon = () => { clearTimeout(timer); timer = setTimeout(() => sync().then(n => n && RD.clear()), 4000); timer.unref?.(); };

/** सारी चालू माँग, part की ताज़ा जानकारी के साथ */
const open = () => RD.keep('demand', async () => {
  await sync(); const [l, parts] = await Promise.all([Demand.find({ st: { $in: OPEN } }).sort({ createdAt: 1 }).lean(), M('Part').find({}).select('partNo partNumber description partName stock quantity mrp aliases').lean()]), find = V.indexParts(parts), T = today(), free = new Map(), rows = [];
  for (const d of l) if (d.st === 'came') { const p = find(d.partId, d.code, d.part); if (p) free.set(String(p._id), (free.get(String(p._id)) || 0) - d.qty); }      // आ चुका माल उसी के नाम का है
  for (const d of l) {
    const p = find(d.partId, d.code, d.part), id = p ? String(p._id) : '', stock = p ? stockOf(p) : null; let ready = false;
    if (p && d.who === 'cust' && d.st !== 'came') { const f = free.get(id) || 0; if (stock + f >= d.qty) { ready = true; free.set(id, f - d.qty); } }
    rows.push(rowOf(d, { id, stock, mrp: p ? V.r2(p.mrp) : 0, name: p ? V.nameOf(p) : '', code: p ? V.codeOf(p) : '', ready, T }));
  }
  return { today: T, rows };
});
const rowOf = (d, x) => ({ id: String(d._id), group: d.group, who: d.who, n: d.name, p: d.p, cid: d.cid, model: d.model, reg: d.reg, ch: d.ch ? d.ch.slice(-6) : '', part: { id: x.id || d.partId || '', code: x.code || d.code, name: d.part || x.name, hi: require('./partFit').hiOf(x.code || d.code, d.part || x.name), stock: x.stock ?? null, mrp: x.mrp || 0 }, qty: d.qty, need: d.need, note: d.note, sup: d.sup, st: d.st, at: d.at || {}, d: istDay(d.createdAt), days: Math.round((Date.parse(x.T) - Date.parse(istDay(d.createdAt))) / 864e5), late: OPEN.includes(d.st) && !!d.need && d.need < x.T, told: d.told, bill: d.bill, why: d.why, app: d.src === 'app', thread: d.thread, by: d.by, last: d.last, ...(x.ready ? { ready: true } : {}) });

/** 🛒 क्या मँगाना है. rows = Parts पेज वाली पूरी सूची (routes/inventory.js board), जिसमें stock, 90 दिन की खपत, किससे आता है सब है */
const stateOf = p => (p.work ? 'work' : p.stock <= 0 ? 'out' : (p.min > 0 ? p.stock <= p.min : p.days !== null && p.days <= 15) ? 'low' : 'ok');
function buyOf(rows, dem, kit = []) {
  const by = new Map(), loose = [], short = new Map(kit.filter(k => k.short > 0).map(k => [partKey(k.code) || partKey(k.name), k.short])), ids = new Set(rows.map(r => r.id));
  for (const d of dem) { if (!ids.has(d.part.id)) { if (d.st === 'new') loose.push(d); continue; } const e = by.get(d.part.id) || { want: [], came: 0, shop: 0 }; if (d.st === 'came') e.came += d.qty; else if (d.who === 'shop') { if (d.st === 'asked') e.shop += d.qty; else e.want.push(d); } else if (d.st === 'new') e.want.push(d); else e.coming = (e.coming || 0) + d.qty; by.set(d.part.id, e); }
  const out = [];
  for (const p of rows) {
    if (p.work) continue; const e = by.get(p.id) || { want: [], came: 0, shop: 0 }, st = stateOf(p), mine = e.want.filter(d => d.who === 'cust').reduce((s, d) => s + d.qty, 0), asked = e.want.filter(d => d.who === 'shop').reduce((s, d) => s + d.qty, 0), free = Math.max(0, p.stock - e.came), k = short.get(partKey(p.code) || partKey(p.name)) || 0;
    const cust = Math.max(0, mine - free), left = Math.max(0, free - mine), runs = (st === 'out' || st === 'low') && (p.used90 > 0 || p.min > 0);
    const base = Math.max(runs ? Math.max(1, Math.ceil(p.used90 / 3) - left, p.min ? p.min * 2 - left : 0) : 0, k, asked) - e.shop, q = cust + Math.max(0, base); if (q <= 0) continue;
    out.push({ id: p.id, code: p.code, name: p.name, hi: require('./partFit').hiOf(p.code, p.name), q, stock: p.stock, mrp: p.mrp, ...(p.cost ? { cost: p.cost } : {}), sup: e.want.find(d => d.sup)?.sup || p.sup || '', used90: p.used90, st, cust, ids: cust ? e.want.filter(d => d.who === 'cust' && !d.ready).map(d => d.id) : [], names: e.want.filter(d => d.who === 'cust' && !d.ready).map(d => d.n), shop: e.want.filter(d => d.who === 'shop').map(d => d.id), kit: k, coming: (e.coming || 0) + e.shop });
  }
  for (const d of loose) out.push({ id: '', code: d.part.code, name: d.part.name, hi: d.part.hi, q: d.qty, stock: null, mrp: 0, sup: d.sup || '', used90: 0, st: 'none', cust: d.who === 'cust' ? d.qty : 0, ids: d.who === 'cust' ? [d.id] : [], names: d.who === 'cust' ? [d.n] : [], shop: d.who === 'shop' ? [d.id] : [], kit: 0, coming: 0, model: d.model });
  return out.sort((a, b) => (b.cust > 0) - (a.cust > 0) || b.used90 - a.used90 || a.name.localeCompare(b.name));
}
/** Dashboard, popup, रोज़ की योजना: सिर्फ़ गिनती और पहले कुछ नाम */
const brief = async () => { const { rows } = await open(), c = rows.filter(d => d.who === 'cust'), got = c.filter(d => d.st === 'came' || d.ready), call = got.filter(d => !d.told), wait = c.filter(d => d.st !== 'came' && !d.ready), one = d => ({ id: d.id, name: d.n, phone: d.p, part: d.part.hi || d.part.name || d.part.code, code: d.part.code, qty: d.qty, days: d.days, need: d.need, late: d.late, st: d.st }); return { n: c.length, wait: wait.length, ask: wait.filter(d => d.st === 'new').length, call: call.length, late: wait.filter(d => d.late).length, top: wait.slice(0, 15).map(one), got: call.slice(0, 15).map(one) }; };
module.exports = { OPEN, sync, soon, open, rowOf, buyOf, stateOf, brief, tell, bump, istDay };
