// ════════════════════════════════════════════════════════════════════════════
// utils/trueProfit.js — 🆕 💹 असली मुनाफ़ा: Excel की Summary जो छोड़ती या दो बार गिनती है, वह ठीक करके
// ════════════════════════════════════════════════════════════════════════════
//  Excel का मुनाफ़ा = Access + RTO + बीमा + सर्विस − Gift − accessory ख़रीद − वेतन/किराया − ख़र्च − parts ख़रीद
//  1) 🎁 accessories दो बार: हर गाड़ी के Access में से (S W/ Accsr, Helmat) भी कटती हैं और पूरी ख़रीद अलग से भी → गाड़ी वाला हिस्सा वापस
//  2) 🎁 जो ख़रीदी पर किसी गाड़ी में नहीं लगी = दुकान में होनी चाहिए → ख़र्च नहीं, सामान है
//  3) 🔩 parts: ख़रीदते ही पूरा ख़र्च लिख जाता है → जो अभी बचा है वह वापस, बाक़ी जिस महीने लगा उसी में
//  4) 🚲 पुरानी गाड़ी: बेचकर जो बचा वह Summary में आता ही नहीं
//  5) 🔧 जिस महीने की सर्विस की कमाई Excel में नहीं लिखी, वहाँ ऐप के सर्विस bill
//  अलग से दिखता है (मुनाफ़े में नहीं जोड़ते): घर का ख़र्च, और एक बार का पक्का सामान (tiles, tools…; मालिक बदल सकते हैं)
//  खड़ी गाड़ियाँ मुनाफ़े में नहीं आतीं: Excel उनकी ख़रीद को ख़र्च लिखता ही नहीं, सिर्फ़ बिकने पर बचत गिनता है.
//  GET /api/pnl/true (सिर्फ़ मालिक) → pages/ProfitPage.jsx
// ════════════════════════════════════════════════════════════════════════════
const V = require('./inventory'), { partKey, stockOf } = require('./partStock');
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], r0 = v => Math.round(Number(v) || 0), r2 = v => Math.round((Number(v) || 0) * 100) / 100, n0 = v => Number(v) || 0, sum = (l, f) => l.reduce((t, x) => t + n0(f(x)), 0);
const mOf = d => String(d || '').slice(0, 7), dayMs = 864e5;
const ONCE = /tiles|metro|\btools?\b|panel|shisha|board|chadd?ar|pipe|block|welder|cement|churi|mistri|vinay|rack|counter|chair|gazibo|\bremp\b|compressor|camera|\btv\b|cooler|\bfan\b|carpet|pa sys|frame|meter connection/i;
const capKey = x => `${x.m}|${x.n}|${x.a}`;
const isOnce = (x, set) => (set.has(capKey(x)) ? !!set.get(capKey(x)) : x.k === 'other' && !x.s && n0(x.a) >= 4000 && ONCE.test(x.n));

/** B = homeData का data; more = { cars, bikes, per (हर ग्राहक का accessory ख़र्च), book } */
function compute(B, { cars = [], bikes = [], per = [], book = null }) {
  const rows = B.pnl.filter(r => r.source !== 'app').map(r => ({ r, k: `${r.y}-${String(MON.indexOf(r.m) + 1).padStart(2, '0')}` })).sort((a, b) => a.k.localeCompare(b.k)); if (!rows.length) return { none: true };
  const by = l => { const m = new Map(); for (const [k, v] of l) m.set(k, (m.get(k) || 0) + n0(v)); return k => m.get(k) || 0; }, first = rows[0].k, last = rows.at(-1).k, clamp = k => (!k || k < first ? first : k > last ? last : k);

  // ── parts और accessories का बचा माल, ख़रीद के दाम (GST सहित) पर
  const cost = new Map(), kinds = new Map(), key = x => partKey(x.code) || partKey(x.name);
  for (const x of [...B.flow.ins].sort((a, b) => String(a.date).localeCompare(String(b.date)))) { const k = key(x); if (!k) continue; if (n0(x.qty) > 0 && n0(x.total) > 0) cost.set(k, n0(x.total) / n0(x.qty)); kinds.set(k, x.kind === 'acc' ? kinds.get(k) || 'acc' : 'parts'); }
  const pk = p => partKey(V.codeOf(p)) || partKey(V.nameOf(p)), stock = B.parts.filter(p => B.states.get(String(p._id)) !== 'work' && stockOf(p) > 0).map(p => { const k = pk(p), c = cost.get(k) || n0(p.unitPrice) * 1.18 || n0(p.mrp) * 0.85; return { n: V.nameOf(p) || V.codeOf(p), no: V.codeOf(p), q: Math.round(stockOf(p) * 100) / 100, c, v: stockOf(p) * c, acc: kinds.get(k) === 'acc', ok: !!p.stockSetAt }; });
  const parts = stock.filter(x => !x.acc), acc = stock.filter(x => x.acc), later = B.pnl.filter(r => r.source === 'app'), partsBuy = -sum(rows, x => x.r.parts), accBuy = -sum(rows, x => x.r.accesory);
  const partsHave = sum(parts, x => x.v), partsLeft = Math.min(Math.max(0, partsHave + sum(later, r => r.parts)), partsBuy), partsUsed = partsBuy - partsLeft;
  const accKeys = new Set([...kinds].filter(([, v]) => v === 'acc').map(([k]) => k)), outM = by(B.flow.outs.filter(x => !accKeys.has(partKey(x.partNumber) || partKey(x.partName))).map(x => [clamp(x._d ? new Date(x._d + 330 * 60000).toISOString().slice(0, 7) : ''), x.totalValue])), outT = sum(rows, x => outM(x.k));
  const perM = by(per.map(c => [clamp(mOf(c.invoiceDate)), Math.max(0, -n0(c.swAccsr)) + Math.max(0, -n0(c.helmet))])), perAll = sum(rows, x => perM(x.k)), dup = Math.min(perAll, accBuy), accLeft = accBuy - dup;

  // ── पुरानी गाड़ियाँ, सर्विस, घर और एक बार का ख़र्च
  const sold = bikes.filter(b => n0(b.slPrice) > 0 && n0(b.psPrice) > 0), left = bikes.filter(b => !n0(b.slPrice) && n0(b.psPrice) > 0 && !/sold/i.test(b.status || '')), bikeM = by(sold.map(b => [clamp(mOf(b.sellDate) || mOf(b.exchangeDate)), n0(b.slPrice) - n0(b.psPrice)]));
  const svcM = by(B.bills.filter(b => b._t === 'service' && b._d).map(b => [new Date(b._d + 330 * 60000).toISOString().slice(0, 7), b._a]));
  const caps = new Map(Array.isArray(book?.cap) ? book.cap : []), L = book?.rows || [], homeM = by(L.filter(x => x.c === 'home').map(x => [x.m, x.a])), once = L.filter(x => isOnce(x, caps)), onceM = by(once.map(x => [x.m, x.a]));
  const inc = ['access', 'rto', 'ins', 'service', 'ew'], exp = ['rent', 'parts', 'accesory', 'gift', 'other'];
  const months = rows.map(({ r, k }) => {
    const base = sum([...inc, ...exp], f => r[f]), svc = n0(r.service) ? 0 : svcM(k), used = outT > 0 ? partsUsed * outM(k) / outT : partsBuy ? partsUsed * -n0(r.parts) / partsBuy : 0, bike = bikeM(k);
    const real = base - n0(r.accesory) - n0(r.parts) - used + bike + svc;
    return { k, veh: n0(r.veh), car: r2(sum(['access', 'rto', 'ins', 'ew'], f => r[f])), xl: r2(base), real: r2(real), run: r2(real + homeM(k) + onceM(k)), inc: r2(sum(inc, f => r[f]) + svc + bike), pay: r2(-n0(r.rent)), home: r2(homeM(k)), gift: r2(-n0(r.gift)), other: r2(-n0(r.other)), once: r2(onceM(k)), used: r2(used), svc: r2(svc) };
  });
  const T = f => sum(months, x => x[f]), svcAdd = T('svc'), bikeAdd = sum(sold, b => n0(b.slPrice) - n0(b.psPrice)), home = T('home'), onceAll = T('once');
  const steps = [
    { l: 'Excel की Summary से', v: T('xl'), base: 1, why: 'Access, RTO, बीमा, सर्विस में से Gift, वेतन, किराया, ख़र्च और पूरी ख़रीद घटाकर।' },
    { l: 'Accessories दो बार कटी थीं', v: dup, why: `हर गाड़ी के मुनाफ़े में से accessories और helmet का ख़र्च पहले ही कटता है। Excel उसी सामान की पूरी ख़रीद फिर से घटाता है।` },
    { l: 'Accessories जो बची होनी चाहिए', v: accLeft, why: `${r0(accBuy).toLocaleString('en-IN')} की ख़रीदीं, ${r0(dup).toLocaleString('en-IN')} की गाड़ियों में लगीं। बाक़ी दुकान में सामान है, ख़र्च नहीं। गिनकर मिला लें।`, check: 1 },
    { l: 'Parts जो अभी stock में हैं', v: partsLeft, why: 'Excel ख़रीदते ही पूरा ख़र्च लिख देता है। जो नहीं बिका वह सामान है।', check: 1 },
    { l: 'पुरानी गाड़ियों की बिक्री से', v: bikeAdd, why: `${sold.length} पुरानी गाड़ियाँ बेचकर बचा। यह Summary में आता ही नहीं।` },
    ...(svcAdd ? [{ l: 'सर्विस जो Excel में नहीं लिखी', v: svcAdd, why: `${months.filter(x => x.svc).map(x => x.k.split('-').reverse().join('-')).join(', ')} की कमाई Summary में ख़ाली है, ऐप के bill से ली।` }] : []),
  ].map(s => ({ ...s, v: r2(s.v) }));
  const real = sum(steps, s => s.v);

  // ── आज मेरे पास क्या है
  const today = B.today, age = d => (/^\d{4}-\d\d-\d\d$/.test(d || '') ? Math.max(0, Math.round((Date.parse(today) - Date.parse(d)) / dayMs)) : null), net = c => Math.max(0, n0(c.price) - n0(c.margin)), models = new Map();
  for (const c of cars) { const k = `${c.model || '—'} ${c.variant || ''}`.replace(/\s+/g, ' ').trim().toUpperCase(), col = String(c.color || '—').toUpperCase().replace(/\s*\/\s*/g, '/').trim(), e = models.get(k) || { n: k, q: 0, v: 0, old: 0, col: new Map() }; e.q++; e.v += net(c); e.old = Math.max(e.old, age(c.challanDate) || 0); e.col.set(col, (e.col.get(col) || 0) + 1); models.set(k, e); }
  const S = B.sura, pos = l => sum(l, x => Math.max(0, n0(x.totals?.netToday))), act = (B.books || []).filter(x => x.active);
  const have = [{ l: 'नई गाड़ियाँ', q: cars.length, u: 'गाड़ी', v: r0(sum(cars, net)), to: '/vehicle-stock' }, { l: 'Parts', q: r0(sum(parts, x => x.q)), u: 'नग', v: r0(partsHave), to: '/parts' }, { l: 'Accessories (होनी चाहिए)', q: null, v: r0(accLeft), to: '/parts?tab=acc' }, { l: 'पुरानी गाड़ियाँ', q: left.length, u: 'गाड़ी', v: r0(sum(left, b => b.psPrice)), to: '/customers' }, { l: 'ग्राहकों से लेना', q: B.due.rows.length, u: 'लोग', v: r0(B.due.total), to: '/payments' }];
  const owe = [...(S && n0(S.stmt) ? [{ l: `सुराना${S.z ? ` (${String(S.z).split('-').reverse().join('-')} तक)` : ''}`, v: r0(S.stmt), to: '/surana' }] : []), { l: 'वेतन बाक़ी', v: r0(pos(act.filter(x => x.e?.type !== 'rent'))), to: '/salary-management' }, { l: 'किराया बाक़ी', v: r0(pos(act.filter(x => x.e?.type === 'rent'))), to: '/salary-management' }].filter(x => x.v);

  const note = [], add = (t, s, to) => note.push({ t, s, to }), inr = v => `₹${r0(v).toLocaleString('en-IN')}`;
  const cr = sum(per, c => c.oldVehAmt), bought = sum(bikes, b => b.psPrice); if (cr - bought > 20000) add(`${inr(cr - bought)} की पुरानी गाड़ियों का पता नहीं`, `बदले में ली गई पुरानी गाड़ियों के ${inr(cr)} कमाई में गिने हैं, पर OLD BIKE sheet में सिर्फ़ ${inr(bought)} की गाड़ियाँ लिखी हैं। बाक़ी किस दाम में बिकीं, यह लिखें।`, '/customers');
  const un = parts.filter(x => !x.ok).length; if (un) add(`${un} parts का stock गिना हुआ नहीं है`, `यह ख़रीद में से बिक्री घटाकर निकाला अंदाज़ा है। गिनकर भरेंगे तो मुनाफ़ा और पक्का होगा।`, '/parts');
  if (accLeft > 1000) add('Accessories गिनकर मिलाएँ', `हिसाब से ${inr(accLeft)} की दुकान में होनी चाहिए। ऐप के stock में ${inr(sum(acc, x => x.v))} की दर्ज है। असल में जितनी कम निकले, मुनाफ़ा उतना कम।`, '/parts?tab=acc');
  const slow = cars.filter(c => (age(c.challanDate) || 0) > 90); if (slow.length) add(`${slow.length} गाड़ियाँ 90 दिन से ज़्यादा खड़ी हैं`, `इनमें ${inr(sum(slow, net))} फँसे हैं।`, '/vehicle-stock');
  if (B.due.total > 0) add(`${inr(B.due.total)} ग्राहकों से आना बाक़ी`, 'Excel इसे मिला हुआ मानकर गिनता है। जो नहीं आएगा, उतना मुनाफ़ा घटेगा।', '/payments');
  const low = (book?.rows || []).length ? null : 'x'; if (low) add('Gift, वेतन और ख़र्च का ब्योरा अभी नहीं आया', 'इंपोर्ट केंद्र में Excel एक बार चुनें, तभी घर का और एक बार का ख़र्च अलग दिखेगा।', '/data-import');
  const lm = months.at(-1); if (lm.k === mOf(today)) add('चालू महीना अभी अधूरा है', 'RTO और बीमे का Pay Out बाद में आता है, इसलिए इस महीने का मुनाफ़ा बढ़ेगा।', '');
  return {
    steps, real: r2(real), xl: steps[0].v, home: r2(home), once: r2(onceAll), run: r2(real + home + onceAll), months, from: first, to: last, have, owe, note,
    income: [['गाड़ी (Access)', 'access'], ['RTO', 'rto'], ['बीमा', 'ins'], ['सर्विस', 'service'], ['EW', 'ew']].map(([l, f]) => ({ l, v: r0(sum(rows, x => x.r[f]) + (f === 'service' ? svcAdd : 0)) })).concat({ l: 'पुरानी गाड़ी', v: r0(bikeAdd) }).filter(x => x.v),
    spend: [['वेतन, किराया', T('pay') - home], ['घर', home], ['Parts जो बिके', T('used')], ['एक बार का सामान', onceAll], ['बाक़ी दुकान ख़र्च', T('other') - onceAll], ['Gift', T('gift')]].map(([l, v]) => ({ l, v: r0(v) })).filter(x => x.v),
    cars: [...models.values()].sort((a, b) => b.q - a.q).map(e => ({ n: e.n, q: e.q, v: r0(e.v), old: e.old, col: [...e.col].map(([c, q]) => `${c} ${q}`).join(', ') })),
    parts: [...parts].sort((a, b) => b.v - a.v).slice(0, 60).map(x => ({ n: x.n, no: x.no, q: x.q, v: r0(x.v), ok: x.ok })), partsN: parts.length, acc: [...acc].sort((a, b) => b.v - a.v).slice(0, 60).map(x => ({ n: x.n, no: x.no, q: x.q, v: r0(x.v), ok: x.ok })), accN: acc.length,
    bikes: left.map(b => ({ n: `${b.veh || '—'} ${b.mdl || ''}`.trim(), no: b.regNo || '', d: b.exchangeDate || '', v: r0(b.psPrice) })), bikeSold: { n: sold.length, buy: r0(sum(sold, b => b.psPrice)), sale: r0(sum(sold, b => b.slPrice)) },
    big: L.filter(x => x.k === 'other' && !x.s && (n0(x.a) >= 4000 || caps.has(capKey(x)))).sort((a, b) => b.a - a.a).slice(0, 80).map(x => ({ key: capKey(x), m: x.m, n: x.n, a: x.a, on: isOnce(x, caps) })), at: today,
  };
}
async function build() {
  const M = require('mongoose').models, list = (n, q, sel) => (M[n] ? M[n].find(q).select(sel).lean() : []);
  const [B, cars, bikes, per, book] = await Promise.all([require('./homeData').base(), list('VehicleStock', { status: 'in_stock' }, 'model variant color price margin challanDate'), list('OldBike', {}, 'veh mdl regNo psPrice slPrice status exchangeDate sellDate'), list('Customer', {}, 'invoiceDate swAccsr helmet oldVehAmt'), require('../models/CostBook').findOne({ key: 'main' }).select('rows cap').lean()]);
  return { ...compute(B, { cars, bikes, per, book }), miss: B.miss };
}
/** मालिक ने कहा: यह ख़र्च एक बार का है / नहीं है */
async function mark(key, on) {
  const C = require('../models/CostBook'), b = await C.findOne({ key: 'main' }).select('rows cap').lean(); key = String(key || '').slice(0, 200);
  if (!b?.rows?.some(x => capKey(x) === key)) throw Object.assign(new Error('यह ख़र्च नहीं मिला, पन्ना ताज़ा करें।'), { http: 404 });
  const m = new Map(Array.isArray(b.cap) ? b.cap : []); m.set(key, on ? 1 : 0); await C.updateOne({ key: 'main' }, { $set: { cap: [...m].slice(-500) } });
}
module.exports = { build, compute, mark, isOnce };
