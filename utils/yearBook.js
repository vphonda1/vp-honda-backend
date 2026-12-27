// ════════════════════════════════════════════════════════════════════════════
// utils/yearBook.js — 📘 एक वित्तीय साल (1 अप्रैल से 31 मार्च) का पूरा हिसाब, ITR के लिए 🆕
// ════════════════════════════════════════════════════════════════════════════
// यहाँ सिर्फ़ दर्ज आँकड़े इकट्ठे होते हैं; लाभ-हानि का खाता frontend की utils/itrYear.js बनाती है (parts / सर्विस की बिक्री वहीं, GST रिपोर्ट वाले ही हिसाब से).
//   GET /api/ca-report/year?fy=2026 (सिर्फ़ मालिक) → build(2026) = अप्रैल 2026 से मार्च 2027
// stock किसी पुरानी तारीख़ का = आज का stock − उसके बाद आया + उसके बाद निकला. गिनती नहीं, हिसाब है (मालिक पन्ने पर गिना हुआ भर सकते हैं).
// ════════════════════════════════════════════════════════════════════════════
const V = require('./inventory'), { partKey, stockOf } = require('./partStock');
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], n0 = v => Number(v) || 0, r2 = v => Math.round(n0(v) * 100) / 100, r0 = v => Math.round(n0(v)), sum = (l, f) => l.reduce((t, x) => t + n0(f(x)), 0);
const prev = d => new Date(Date.parse(d) - 864e5).toISOString().slice(0, 10), KIND = { gift: 'gift', other: 'other' };

/** B = homeData का data · cars = VehicleStock · bikes = OldBike · per = ग्राहक (accessory ख़र्च, दाम) · rows = CostBook · app = ऐप के ख़र्च · isOnce = एक बार का पक्का सामान? */
function compute(fy, B, { cars = [], bikes = [], per = [], rows = [], app = [], isOnce = () => false } = {}) {
  const from = `${fy}-04-01`, to = `${fy + 1}-03-31`, today = B.today, live = today <= to, end = live ? today : to, m0 = from.slice(0, 7), m1 = to.slice(0, 7), inY = d => !!d && String(d) >= from && String(d).slice(0, 10) <= to, inM = m => m >= m0 && m <= m1;
  const months = Array.from({ length: 12 }, (_, i) => `${i < 9 ? fy : fy + 1}-${String(i < 9 ? i + 4 : i - 8).padStart(2, '0')}`).filter(m => m <= today.slice(0, 7));
  const pnl = B.pnl.map(r => ({ r, k: `${r.y}-${String(MON.indexOf(r.m) + 1).padStart(2, '0')}` })).filter(x => inM(x.k)), have = new Set(pnl.filter(x => x.r.source !== 'app').map(x => x.k));

  // ── 🏍️ गाड़ी: Excel की Summary से बचत. accessories, helmet का ख़र्च उसमें से पहले ही कटा होता है और ख़रीद में भी है, इसलिए वापस जोड़ते हैं
  // net = ex-showroom में से GST घटाकर (22-9-2025 से 18%, उससे पहले 28%)
  const cust = per.filter(c => inY(c.invoiceDate)), fit = r2(sum(cust, c => Math.max(0, -n0(c.swAccsr)) + Math.max(0, -n0(c.helmet)))), S = f => r2(sum(pnl, x => x.r[f]));
  const veh = { n: cust.length, price: r0(sum(cust, c => c.price)), net: r0(sum(cust, c => n0(c.price) / (c.invoiceDate >= '2025-09-22' ? 1.18 : 1.28))), noPrice: cust.filter(c => !(n0(c.price) > 0)).length, access: S('access'), fit, rto: S('rto'), ins: S('ins'), ew: S('ew'), xl: S('service'), xlBuy: r2(-S('parts') - S('accesory')) };
  const byM = months.map(m => { const p = pnl.find(x => x.k === m)?.r || {}, c = cust.filter(x => String(x.invoiceDate).startsWith(m)); return { m, veh: c.length, price: r0(sum(c, x => x.price)), access: r2(p.access), rto: r2(p.rto), ins: r2(p.ins), ew: r2(p.ew) }; });

  // ── 🧾 ख़र्च: एक-एक पंक्ति. ब्योरा न हो या P&L में हाथ से बदला हो तो बाक़ी रक़म एक पंक्ति में, ताकि जोड़ P&L से मिले
  const costs = rows.filter(x => inM(x.m)).map(x => ({ d: x.d || x.m, m: x.m, n: x.n, a: r2(x.a), k: x.k === 'pay' ? (x.c === 'rent' ? 'rent' : x.c === 'home' ? 'home' : 'staff') : x.c === 'home' ? 'home' : isOnce(x) ? 'once' : KIND[x.k] || 'other' }));
  for (const x of app.filter(x => inM(x.m))) costs.push({ d: x.d || x.m, m: x.m, n: x.n, a: r2(x.a), k: /घर|मकान|home|house|room/i.test(x.p || '') ? 'home' : 'other', app: 1 });
  for (const { r, k } of pnl) for (const [f, ks, n] of [['rent', ['staff', 'rent', 'home'], 'वेतन, किराया (ब्योरा नहीं)'], ['gift', ['gift'], 'Gift (ब्योरा नहीं)']]) { const got = sum(costs.filter(c => c.m === k && ks.includes(c.k)), c => c.a), d = r2(-n0(r[f]) - got); if (d > 1) costs.push({ d: k, m: k, n, a: d, k: ks[0], sum: 1 }); }
  for (const { r, k } of pnl) { const got = sum(costs.filter(c => c.m === k && ['other', 'once'].includes(c.k)), c => c.a), d = r2(-n0(r.other) - got); if (d > 1) costs.push({ d: k, m: k, n: 'दूसरे ख़र्च (ब्योरा नहीं)', a: d, k: 'other', sum: 1 }); }
  costs.sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));

  // ── 📦 parts का stock, ख़रीद के दाम (बिना GST) पर, किसी भी तारीख़ का
  const cost = new Map(), ins = B.flow.ins.filter(x => x.kind !== 'acc'), key = x => partKey(x.code) || partKey(x.name);
  for (const x of [...ins].sort((a, b) => String(a.date).localeCompare(String(b.date)))) { const k = key(x), v = n0(x.taxable) || n0(x.total) / (n0(x.gstRate) > 0 ? 1 + n0(x.gstRate) / 100 : 1); if (k && n0(x.qty) > 0 && v > 0) cost.set(k, v / n0(x.qty)); }
  const accKeys = new Set(B.flow.ins.filter(x => x.kind === 'acc').map(key)); for (const x of ins) accKeys.delete(key(x));
  const day = x => (x._d !== null && x._d !== undefined ? new Date(x._d + 330 * 60000).toISOString().slice(0, 10) : String(x.date || '').slice(0, 10));
  const partsAt = d => { const mv = new Map(), add = (k, q) => k && mv.set(k, (mv.get(k) || 0) + q); if (d < today) { for (const x of ins) if (day(x) > d) add(key(x), -n0(x.qty)); for (const x of B.flow.outs) if (day(x) > d) add(partKey(x.partNumber) || partKey(x.partName), n0(x.quantity)); }
    let v = 0, q = 0; for (const p of B.parts) { if (B.states.get(String(p._id)) === 'work') continue; const k = partKey(V.codeOf(p)) || partKey(V.nameOf(p)); if (accKeys.has(k)) continue; const left = Math.max(0, stockOf(p) + (mv.get(k) || 0)); if (!left) continue; q += left; v += left * (cost.get(k) || n0(p.unitPrice) || (n0(p.mrp) * 0.85) / 1.18); } return { q: r2(q), v: r0(v) }; };
  // accessories: ख़रीदी − गाड़ियों में लगी (ऐप में इनका stock अलग से पक्का नहीं रहता)
  const accV = x => n0(x.taxable) || n0(x.total), accAt = d => Math.max(0, r0(sum(B.flow.ins.filter(x => x.kind === 'acc' && String(x.date).slice(0, 10) <= d), accV) - sum(per.filter(c => c.invoiceDate && c.invoiceDate <= d), c => Math.max(0, -n0(c.swAccsr)) + Math.max(0, -n0(c.helmet)))));
  const net = c => Math.max(0, n0(c.price) - n0(c.margin)), carsAt = d => { const l = cars.filter(c => (!c.challanDate || c.challanDate <= d) && (c.status === 'in_stock' || (c.soldAt && c.soldAt > d))); return { n: l.length, v: r0(sum(l, net)) }; };
  const bikeAt = d => { const l = bikes.filter(b => n0(b.psPrice) > 0 && b.exchangeDate && b.exchangeDate <= d && (n0(b.slPrice) > 0 ? b.sellDate && b.sellDate > d : !/sold/i.test(b.status || ''))); return { n: l.length, v: r0(sum(l, b => b.psPrice)) }; };
  const at = d => ({ d, parts: partsAt(d), acc: accAt(d), cars: carsAt(d), bikes: bikeAt(d) });
  const bs = bikes.filter(b => n0(b.slPrice) > 0 && inY(b.sellDate)), bb = bikes.filter(b => n0(b.psPrice) > 0 && inY(b.exchangeDate));

  // ── 👥 आज किससे लेना, किसे देना
  const pos = l => r0(sum(l, x => Math.max(0, n0(x.totals?.netToday)))), act = (B.books || []).filter(x => x.active), Z = B.sura;
  const cash2 = [...B.receipts.filter(r => r._d !== null && r._d !== undefined && /cash|नक/i.test(r.paymentMethod || '')).reduce((m, r) => { const d = day(r); if (!inY(d)) return m; const k = `${r.customerName}|${d}`; return m.set(k, (m.get(k) || 0) + n0(r.amount)); }, new Map())].filter(([, a]) => a >= 200000).map(([k, a]) => ({ n: k.split('|')[0], d: k.split('|')[1], a }));
  return {
    fy, from, to, today, live, end, months, noSummary: months.filter(m => !have.has(m) && m < today.slice(0, 7)), veh, byM, costs, open: at(prev(from)), close: at(end), bikes: { sale: r0(sum(bs, b => b.slPrice)), n: bs.length, buy: r0(sum(bb, b => b.psPrice)), nb: bb.length },
    due: { v: r0(B.due.total), n: B.due.rows.length }, owe: [...(Z && n0(Z.stmt) ? [{ l: `सुराना${Z.z ? ` (${String(Z.z).split('-').reverse().join('-')} तक)` : ''}`, v: r0(Z.stmt) }] : []), { l: 'वेतन बाक़ी', v: pos(act.filter(x => x.e?.type !== 'rent')) }, { l: 'किराया बाक़ी', v: pos(act.filter(x => x.e?.type === 'rent')) }].filter(x => x.v), cash2, miss: B.miss || [],
  };
}

const BILL = 'invoiceNumber invoiceType invoiceDate svcDate customerName regNo vehicle paymentMode source xl editedAt importedFrom isManualEntry needsNo items parts totals serviceDetails vehicleDetails customerGSTIN customerGstin gstin';
async function build(fy, { buysOf }) {
  const mongoose = require('mongoose'), M = mongoose.models, K = require('./billKey'), list = (n, q, s) => (M[n] ? M[n].find(q).select(s).lean() : []), from = `${fy}-04-01`, to = `${fy + 1}-03-31`;
  const [B, cars, bikes, per, book, buys, inv] = await Promise.all([require('./homeData').base(), list('VehicleStock', {}, 'price margin challanDate status soldAt'), list('OldBike', {}, 'psPrice slPrice status exchangeDate sellDate'), list('Customer', {}, 'invoiceDate swAccsr helmet price'), require('./costBook').get(), buysOf(from, to), M.Invoice.find({}).select('invoiceNumber invoiceType invoiceDate importedFrom isManualEntry needsNo totals.totalAmount totalAmount grandTotal amount total items.qty parts.qty').lean()]);
  const capped = (await require('../models/CostBook').findOne({ key: 'main' }).select('cap').lean())?.cap || [], T = require('./trueProfit'), caps = new Map(Array.isArray(capped) ? capped : []);
  const all = inv.map(i => ({ id: i._id, i, d: K.ymd(i.invoiceDate), t: K.typeOf(i) })), mine = all.filter(x => x.d && x.d >= from && x.d <= to), svc = mine.filter(x => x.t === 'service'), cars2 = mine.filter(x => x.t === 'vehicle');
  if (svc.length > 6000) throw Object.assign(new Error('एक साल में 6,000 से ज़्यादा bill नहीं।'), { code: 400 });
  const bills = (await M.Invoice.find({ _id: { $in: svc.map(x => x.id) } }).select(BILL).lean()).map(b => ({ ...b, junk: K.isJunkNo(b) || !String(b.invoiceNumber || '').trim(), day: K.ymd(b.invoiceDate) }));
  return { ...compute(fy, B, { cars, bikes, per, rows: book.rows, app: book.app, isOnce: x => T.isOnce(x, caps) }), buys, bills, undated: all.filter(x => !x.d && x.t === 'service').length, vehBills: { n: cars2.length, total: r0(sum(cars2, x => K.amountOf(x.i))) } };
}
module.exports = { build, compute };
