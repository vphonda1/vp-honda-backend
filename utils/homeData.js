// ════════════════════════════════════════════════════════════════════════════
// utils/homeData.js — 🪞 पूरे ऐप का आईना: एक ही Dashboard का सारा हिसाब 🆕
// ════════════════════════════════════════════════════════════════════════════
// पहले तीन dashboard थे (Dashboard, Reports, Admin) और हर एक 10–14 पूरी सूचियाँ मँगाकर फ़ोन में अपना हिसाब लगाता था.
// अब सर्वर एक बार गिनता है और सिर्फ़ तैयार आँकड़े भेजता है.
//
// नियम:
//   • कोई नया हिसाब नहीं. हर आँकड़ा उसी जगह से जहाँ से उसका अपना पेज लेता है:
//       बाक़ी पैसा, रसीदें → routes/assistant.js      सर्विस, बीमा, RTO की याद → utils/reminderData.js
//       हाज़िरी, वेतन, किराया → utils/salaryBooks.js   Parts → utils/inventory.js      P&L → models/PnlMonth + ऐप की ख़रीद
//       गाड़ी स्टॉक → routes/vehicleStock.js          RTO → routes/rto.js             छुट्टी → routes/leaves.js
//   • डेटा 3 मिनट याद रहता है; ऐप में कुछ भी सेव हो (GET के अलावा कोई request) तो अगली बार ताज़ा.
//   • कौन क्या देखे — सहायक वाली ही अनुमति (assistantCore ALLOWED). मुनाफ़ा, वेतन, ख़र्च सिर्फ़ मालिक को.
// ════════════════════════════════════════════════════════════════════════════
const mongoose = require('mongoose');
const C  = require('./assistantCore');
const K  = require('./billKey');
const V  = require('./inventory');
const RD = require('./reminderData');
const SL = require('./salaryCalc');
const SB = require('./salaryBooks');
const { withPurchases } = require('./stockEntry');
const { stockOf, isWork, partKey } = require('./partStock');
const A  = require('../routes/assistant');
const { DAY, parseD, phone10 } = C;

const DF = require('./docFolders');      // 🆕 📁 Document Wallet वाले ही folder और वही याद रखी सूची
const M = n => mongoose.models[n] || null;
const HOLD = 3 * 60000;
const n0 = v => Number(v) || 0, sum = (l, f) => l.reduce((t, x) => t + n0(f(x)), 0), r0 = v => Math.round(n0(v));
const iso = ms => (ms === null || ms === undefined ? '' : C.isoDay(ms));
const mk = ms => iso(ms).slice(0, 7);
const by = (l, f) => { const m = new Map(); for (const x of l) { const k = f(x); m.set(k, (m.get(k) || 0) + 1); } return m; };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DOCS = ['vp_tax_invoice', 'aadhar', 'pan', 'chassis_trace'];          // बीमा के ज़रूरी काग़ज़ (सहायक वाले ही)

// ── 1) सारा कच्चा डेटा, एक बार ───────────────────────────────────────────────
let memo = null;
const clear = () => { memo = null; SB.clear(); };
RD.also.push(clear);

async function load() {
  const miss = [], t0 = Date.now();
  // एक हिस्सा न मिले तो बाक़ी पूरा Dashboard फिर भी दिखे
  const get = async (name, run, none) => { try { return await run(); } catch (e) { console.error('[home]', name, e.message); miss.push(name); return none; } };
  const list = (model, q, sel, more) => { const X = M(model); if (!X) return []; let c = X.find(q).select(sel); if (more) c = more(c); return c.lean(); };
  const today = SL.istToday();
  const [cust, bills, parts, flow, receipts, trackers, visitors, staff, att, books, pays, exp, pnl, stock, old, docs, tasks, pick, book, inc, remind, rto, leaves, sop, shop, bank, push, jobs, sura, ew] = await Promise.all([
    get('ग्राहक', () => list('Customer', {}, 'customerName name phone mobileNo vehicleModel vehicleColor color invoiceDate financerName financeCompany price registrationNo chassisNo createdAt'), []),
    get('बिल', () => list('Invoice', {}, 'invoiceNumber invoiceType importedFrom isManualEntry customerName customerPhone vehicle regNo frameNo invoiceDate svcDate serviceType totals.totalAmount createdAt'), []),
    get('Parts', () => list('Part', {}, 'partNo partNumber description partName stock quantity minStock mrp unitPrice est stockSetAt'), []),
    get('Parts का आना-जाना', () => V.flows(), { ins: [], outs: [] }),
    get('रसीदें', () => list('PaymentReceipt', {}, 'customerName customerPhone amount paymentMethod receiptDate receiptNumber trackerId entryId'), []),
    get('किस्त', () => list('PaymentTracker', {}, 'customerPhone entries._id entries.amount entries.date entries.mode entries.note'), []),
    get('इंक्वायरी', () => list('Visitor', {}, 'name phone interestedModel purpose stage converted visitTime nextFollowUp'), []),
    get('स्टाफ़', () => list('Staff', { active: { $ne: false } }, 'staffId name position'), []),
    get('हाज़िरी', () => list('Attendance', { date: today }, 'staffId staffName checkInTime checkOutTime status isLate'), []),
    get('वेतन', () => SB.books(), []),
    get('वेतन दिया', () => list('SalaryPayment', { cancelled: { $ne: true } }, 'staffId staffName type amount paymentDate'), []),
    get('ख़र्च', () => list('Expense', { cancelled: { $ne: true } }, 'category amount month date'), []),
    get('मुनाफ़ा', async () => withPurchases(await list('PnlMonth', { key: { $ne: '_meta' } }, 'key m y veh fin cash access rto ins service ew gift accesory rent other parts pft man source')), []),
    get('गाड़ी स्टॉक', () => require('../routes/vehicleStock').modelStock(), null),
    get('पुरानी गाड़ियाँ', () => list('OldBike', { $or: [{ status: 'Available' }, { status: { $exists: false } }, { status: '' }] }, 'veh'), []),
    get('दस्तावेज़', () => DF.all(), []),
    get('काम', () => list('Reminder', { status: 'pending' }, 'title type notes assignedTo assignedToName createdBy customerName phone dueDate createdAt'), []),
    get('Pickup-Drop', () => list('PickupDrop', { status: { $in: ['scheduled', 'in-transit'] } }, 'customerName customerPhone vehicleRegNo vehicleModel type status scheduled handledBy'), []),
    get('बुकिंग', () => list('Appointment', { status: 'scheduled', date: { $gte: today } }, 'title customerName customerPhone type date time handledBy'), []),
    get('इंसेंटिव', () => list('StaffIncentive', {}, 'staffName amount units category month year'), []),
    get('रिमाइंडर', () => RD.full(), null),
    get('RTO', () => require('../routes/rto').pending(), { has: false, rows: [] }),
    get('छुट्टी', () => list('Leave', { status: { $in: ['pending', 'manager_ok', 'approved'] }, to: { $gte: SL.addDays(today, -1) } }, 'staffId staffName from to days status category'), []),
    get('SOP', () => require('../routes/sop').todayCount(), null),
    get('सेटिंग', () => M('ShopSettings').findOne({ key: 'main' }).lean(), null),
    get('जगह', () => require('./dbSpace').used(), null),
    get('फ़ोन', () => mongoose.connection.db.collection('pushsubscriptions').countDocuments({}), null),
    get('जॉब कार्ड', () => list('WorkshopJob', { status: { $in: ['open', 'working', 'ready'] } }, 'no name model status promise'), []),      // 🆕 🎫
    get('सुराना मिलान', async () => { const [s, l] = await Promise.all([M('SuranaBook')?.findOne({ kind: 'state' }).select('sum').lean(), require('./suranaLinks').load()]); return s?.sum ? { ...s.sum, pft: l?.pft || null } : null; }, null),      // 🆕 🤝
    get('EW', async () => { const K = await require('./ewBook').load(); return K.has ? { wait: K.wait.map(c => ({ id: c.id, n: c.n, d: c.d })), blank: K.real.filter(p => p.st === 'sug' || p.st === 'none').length, twins: K.twins.length, noEw: K.noEw.length, days: K.real.map(p => p.d), noX: K.list.filter(p => p.cmp === 'noX').length } : null; }, null),      // 🆕 🛡️
  ]);
  const states = await get('Parts की हालत', () => V.states(parts), new Map());
  const brief  = await get('रिमाइंडर', () => RD.brief(6), null);
  const due    = await get('बाक़ी पैसा', () => A.pendingOf({ range: 'all' }), { rows: [], total: 0, defaulted: 0 });
  // तारीख़ें एक ही बार पढ़ो — अवधि बदलने पर दोबारा नहीं
  cust.forEach(c => { c._d = parseD(c.invoiceDate); });
  bills.forEach(b => { b._d = A.billDay(b); b._t = K.typeOf(b); b._a = n0(b.totals?.totalAmount); });
  flow.outs = flow.outs.filter(x => !x.work); flow.outs.forEach(x => { x._d = parseD(V.dayOf(x.consumedAt)); }); flow.ins.forEach(x => { x._d = parseD(x.date); });
  receipts.forEach(r => { r._d = parseD(r.receiptDate ? new Date(r.receiptDate) : null); });
  const entries = trackers.flatMap(t => (t.entries || []).map(e => ({ amount: n0(e.amount), mode: e.mode, _d: parseD(e.date ? new Date(e.date) : null), t: String(t._id), ph: phone10(t.customerPhone), note: e.note || '', id: String(e._id || '') })));
  // 🆕 रसीद काटते ही वही पैसा खाते में भी चढ़ता है → वह entry "dup" (कुल जमा में एक ही बार गिनो)
  const rcpt = new Map(); receipts.forEach(r => { if (r._d !== null) for (const k of new Set([r.trackerId, phone10(r.customerPhone)].filter(Boolean))) { const x = `${k}|${r._d}|${n0(r.amount)}`; rcpt.set(x, [...(rcpt.get(x) || []), r]); } });
  for (const same of [true, false]) entries.forEach(e => { if (e.dup) return; const r = [...(rcpt.get(`${e.t}|${e._d}|${e.amount}`) || []), ...(e.ph ? rcpt.get(`${e.ph}|${e._d}|${e.amount}`) || [] : [])].find(z => !z._u && (!same || modeOf(z.paymentMethod) === modeOf(e.mode))); if (r) { r._u = true; e.dup = true; } });
  visitors.forEach(v => { v._d = parseD(v.visitTime ? new Date(v.visitTime) : null); });
  pays.forEach(p => { p._d = parseD(p.paymentDate); });
  const visits = remind ? Object.values(remind.map).flatMap(r => (r.vd || []).map(([d, n, t]) => ({ _d: parseD(d), n, t }))).filter(v => v._d !== null && v._d <= Date.now()) : [];
  const ord = r => r.y * 12 + MON.indexOf(r.m);
  pnl.sort((a, b) => ord(a) - ord(b));
  return { at: Date.now(), ms: Date.now() - t0, today, miss, sura, ew, cust, bills, parts, states, flow, receipts, entries, visits, visitors, staff, att, books, pays, exp, pnl, stock, old, docs, tasks, pick, book, inc, remind, brief, rto, leaves, sop, shop, bank, push, jobs, due };
}
function base() {
  const today = SL.istToday();
  if (memo && memo.today === today && Date.now() - memo.at < HOLD) return memo.p;
  const mine = { today, at: Date.now(), p: load() };
  memo = mine; mine.p.then(b => { if (b.miss.length && memo === mine) mine.at = Date.now() - HOLD + 15000; }, () => { if (memo === mine) memo = null; });       // कुछ छूटा हो तो 15 सेकंड बाद फिर कोशिश
  return mine.p;
}

// ── 2) अवधि और उसकी तुलना ───────────────────────────────────────────────────
const RANGES = ['today', 'yesterday', 'week', 'lastweek', 'month', 'lastmonth', 'year', 'all'];
const okRange = r => (RANGES.includes(r) || /^\d{4}(-(0[1-9]|1[0-2])(-([0-2]\d|3[01]))?)?$/.test(r) ? r : 'month');
/** चालू महीना/साल हो तो पिछले वाला भी उसी तारीख़ तक — आधे महीने की पूरे महीने से तुलना ग़लत दिखती है */
function period(range, now = Date.now()) {
  const b = C.rangeBounds(range, 'sales', now), d1 = C.istDay(now) + DAY;
  if (b.from === null) return { ...b, prev: null, live: true };
  const live = b.from < d1 && b.to >= d1, days = Math.round((b.to - b.from) / DAY);
  const p = iso(b.from), Y = +p.slice(0, 4), Mo = +p.slice(5, 7);
  let from, to = b.from, label;
  if (days <= 8) { from = b.from - days * DAY; label = days === 1 ? (range === 'today' ? 'कल' : 'उससे एक दिन पहले') : 'उससे पहले के 7 दिन'; }
  else {
    const year = days > 40; from = C.istMonthStart(year || Mo === 1 ? Y - 1 : Y, year ? 1 : Mo === 1 ? 12 : Mo - 1);
    if (live) {                                                              // साल: वही तारीख़ (leap year का फ़र्क़ न पड़े); महीना: उतने ही दिन
      const t = iso(d1 - DAY);
      to = Math.min(b.from, year ? (parseD(`${Y - 1}-${t.slice(5) === '02-29' ? '02-28' : t.slice(5)}`) + DAY) : from + (d1 - b.from));
      label = year ? 'पिछले साल इसी तारीख़ तक' : 'पिछले महीने की इसी तारीख़ तक';
    } else label = year ? `साल ${Y - 1}` : 'उससे पिछला महीना';
  }
  return { ...b, live, prev: { from, to, label } };
}
const cut = (l, b) => (b ? l.filter(x => x._d !== null && C.inRange(x._d, b)) : []);
/** पिछले 12 महीने (चालू महीना आख़िर में); चुना हुआ महीना उससे पुराना हो तो वहीं तक */
function lastMonths(endMs, n = 12) {
  const e = mk(endMs), out = []; let y = +e.slice(0, 4), m = +e.slice(5, 7);
  for (let i = 0; i < n; i++) { out.unshift(`${y}-${String(m).padStart(2, '0')}`); if (--m === 0) { m = 12; y--; } }
  return out;
}
const perMonth = (l, months, f) => { const o = Object.fromEntries(months.map(k => [k, { k, n: 0, v: 0 }])); for (const x of l) { const e = x._d === null ? null : o[mk(x._d)]; if (e) { e.n++; e.v += f ? n0(f(x)) : 0; } } return months.map(k => ({ ...o[k], v: Math.round(o[k].v) })); };

// ── 3) हर विभाग ──────────────────────────────────────────────────────────────
const who = c => c.customerName || c.name || '—';
const isFin = C.isFin;      // 🆕 CASH लिखा हो तो फ़ाइनेंस नहीं
const SEC = {};

SEC.sales = (B, P, me) => {
  const sold = B.cust.filter(c => c._d !== null), now = cut(sold, P), prev = cut(sold, P.prev), cur = P.from === null ? sold : now;
  const mm = new Map(), T = B.today; for (const c of cur) { const k = (c.vehicleModel || 'अन्य').trim() || 'अन्य', e = mm.get(k) || { m: k, n: 0, v: 0, p: 0 }; e.n++; if (n0(c.price)) { e.v += n0(c.price); e.p++; } mm.set(k, e); }
  const models = [...mm.values()].sort((a, b) => b.n - a.n);
  const vb = B.bills.filter(b => b._t === 'vehicle'), bill = P.from === null ? vb : cut(vb, P);
  // 🎯 लक्ष्य और अनुमान — चालू महीने का
  const mNow = T.slice(0, 7), dim = new Date(Date.UTC(+T.slice(0, 4), +T.slice(5, 7), 0)).getUTCDate(), dd = +T.slice(8), done = sold.filter(c => mk(c._d) === mNow).length;
  const six = perMonth(sold, lastMonths(Date.now(), 7)).slice(0, 6), avg = six.length ? sum(six, x => x.n) / six.length : 0;
  const st = B.stock, old = B.old.length;
  return {
    n: cur.length, prev: P.prev ? prev.length : null, fin: cur.filter(isFin).length, amt: r0(sum(cur, c => c.price)),
    bill: { n: bill.length, amt: r0(sum(bill, b => b._a)) },
    models: models.slice(0, 8).map(x => ({ m: x.m, n: x.n, avg: x.p ? r0(x.v / x.p) : 0 })), more: Math.max(0, models.length - 8),
    months: perMonth(sold, lastMonths(P.live ? Date.now() : P.from)), years: [...by(sold, c => iso(c._d).slice(0, 4))].filter(x => +x[0] >= 2020).sort().map(([y, n]) => ({ y, n })),
    last: [...cur].sort((a, b) => b._d - a._d).slice(0, 6).map(c => ({ id: String(c._id), name: who(c), sub: [c.vehicleModel, c.vehicleColor || c.color].filter(Boolean).join(' · '), d: iso(c._d), fin: isFin(c), phone: phone10(c.phone || c.mobileNo) })),
    stock: st && st.hasChallan ? { n: st.totals.inStock, in: st.totals.received, sold: st.totals.sold, aged: sum(st.models.filter(m => m.inStock && m.ageDays > 60), m => m.inStock),
      models: st.models.filter(m => m.inStock).sort((a, b) => b.inStock - a.inStock).slice(0, 10).map(m => ({ m: m.model, n: m.inStock, age: m.ageDays || 0 })) } : null, old,
    ...(me.owner ? { goal: { n: n0(B.shop?.salesTarget) || null, amt: n0(B.shop?.salesTargetAmt) || null, doneAmt: r0(sum(sold.filter(c => mk(c._d) === mNow), c => c.price)), done, day: dd, days: dim, avg: Math.round(avg * 10) / 10, guess: Math.round(Math.max(done, done / Math.max(1, dd) * dim)) } } : {}),
  };
};

const neverServed = B => { const by = new Map(Object.values(B.remind?.map || {}).filter(r => r.customerId).map(r => [String(r.customerId), r])), now = parseD(B.today); return B.cust.filter(c => { const r = c._d !== null && (c.customerName || c.name) && by.get(String(c._id)); return r && !n0(r.visitCount) && Math.round((now - c._d) / DAY) > 30; }).length; };
SEC.service = (B, P, me) => {
  const all = B.bills.filter(b => b._t === 'service'), cur = P.from === null ? all : cut(all, P), prev = cut(all, P.prev), s = B.brief?.service || null;
  // 🔧 "सर्विस हुईं" = सर्विस की असली तारीख़ से (Excel की Record sheet + ऐप के फ़ॉर्म + bill, एक गाड़ी एक दिन एक बार). bill की गिनती अलग —
  //    Excel में कई bill एक ही दिन चढ़ाए जाते हैं, इसलिए bill की तारीख़ से महीना ग़लत दिखता था
  const vis = B.visits, now = P.from === null ? vis : cut(vis, P), money = me.can('jobcard') || me.can('pending');
  const kind = by(now, v => (/free/i.test(v.t) || (!v.t && v.n >= 1 && v.n <= 3) ? 'free' : /paid/i.test(v.t) || v.n > 3 ? 'paid' : 'other'));
  return {
    n: now.length, prev: P.prev ? cut(vis, P.prev).length : null, free: kind.get('free') || 0, paid: kind.get('paid') || 0, other: kind.get('other') || 0,
    bill: { n: cur.length, prev: P.prev ? prev.length : null, ...(money ? { amt: r0(sum(cur, b => b._a)), prevAmt: P.prev ? r0(sum(prev, b => b._a)) : null } : {}) },
    months: perMonth(vis, lastMonths(P.live ? Date.now() : P.from)),
    due: s ? { today: s.today, tomorrow: s.tomorrow, week: s.week, overdue: s.overdue, top: s.top, late: s.late } : null, lapsed: B.brief?.lapsed || 0,
    need: B.brief?.parts || [],
    // 🆕 🎫 वर्कशॉप में खड़ी गाड़ियाँ (routes/jobs.js) और 🔧 बिकी गाड़ियाँ जो 30 दिन बाद भी एक बार सर्विस पर नहीं आईं (Vehicle Sales पेज वाला ही नियम)
    shop: { n: B.jobs.length, ready: B.jobs.filter(j => j.status === 'ready').length, late: B.jobs.filter(j => j.status !== 'ready' && j.promise && j.promise < new Date(Date.now() + 330 * 60000).toISOString().slice(0, 16)).length, top: B.jobs.filter(j => j.status === 'ready').slice(0, 3).map(j => j.name) },
    never: neverServed(B),
    last: [...cur].sort((a, b) => b._d - a._d).slice(0, 6).map(b => ({ id: String(b._id), name: b.customerName || '—', no: b.invoiceNumber || '', sub: [b.vehicle, b.regNo].filter(Boolean).join(' · '), d: iso(b._d), ...(money ? { amt: r0(b._a) } : {}), phone: phone10(b.customerPhone) })),
  };
};

SEC.parts = (B, P, me) => {
  const goods = B.parts.filter(p => B.states.get(String(p._id)) !== 'work'), st = p => B.states.get(String(p._id));
  const outs = P.from === null ? B.flow.outs : cut(B.flow.outs, P), pOut = cut(B.flow.outs, P.prev), ins = P.from === null ? B.flow.ins : cut(B.flow.ins, P);
  const used = new Map(), d90 = C.istDay(Date.now()) - 90 * DAY, u90 = new Map(), key = x => partKey(x.partNumber) || partKey(x.partName);
  for (const x of outs) { const k = key(x), e = used.get(k) || { name: x.partName || x.partNumber, no: x.partNumber, q: 0, v: 0 }; e.q += n0(x.quantity); e.v += n0(x.totalValue); used.set(k, e); }
  for (const x of B.flow.outs) if (x._d !== null && x._d >= d90) u90.set(key(x), (u90.get(key(x)) || 0) + n0(x.quantity));
  const code = p => p.partNo || p.partNumber || '', name = p => p.description || p.partName || code(p), use = p => u90.get(partKey(code(p)) || partKey(name(p))) || 0;
  const out = goods.filter(p => st(p) === 'out'), low = goods.filter(p => st(p) === 'low');
  const months = lastMonths(P.live ? Date.now() : P.from), mo = perMonth(B.flow.outs, months, x => x.quantity), mi = perMonth(B.flow.ins, months, x => x.qty);
  const kindOf = k => ins.filter(x => (x.kind === 'acc') === (k === 'acc')), r2 = v => Math.round(v * 100) / 100;
  return {
    total: goods.length, out: out.length, low: low.length, value: r0(sum(goods, p => stockOf(p) * n0(p.mrp || p.unitPrice))),
    used: { q: r2(sum(outs, x => x.quantity)), v: r0(sum(outs, x => x.totalValue)), prev: P.prev ? r2(sum(pOut, x => x.quantity)) : null },
    came: ['parts', 'acc'].map(k => ({ k, q: r2(sum(kindOf(k), x => x.qty)), ...(me.owner ? { v: r0(sum(kindOf(k), x => x.total)) } : {}) })),
    from: V.bySupplier(ins).map(x => ({ k: x.kind, name: x.name, q: r2(x.q), d: x.last, ...(me.owner ? { v: r0(x.amt) } : {}) })),        // 🆕 SURANA / RAJ / AKASH …
    months: months.map((k, i) => ({ k, out: r2(mo[i].v), in: r2(mi[i].v) })),
    top: [...used.values()].sort((a, b) => b.q - a.q).slice(0, 8).map(x => ({ ...x, q: r2(x.q), v: r0(x.v) })),
    order: [...out, ...low].map(p => ({ name: name(p), no: code(p), left: stockOf(p), use: r2(use(p)) })).filter(p => p.use > 0).sort((a, b) => b.use - a.use).slice(0, 10),
    need: B.brief?.parts || [],
  };
};

SEC.cust = (B, P) => {
  const cars = B.remind ? Object.values(B.remind.map) : [], sold = B.cust.filter(c => c._d !== null), T = Date.now();
  const ago = r => { const d = parseD(r.lastVisit?.date); return d === null ? null : Math.round((T - d) / DAY); };
  const vs = P.from === null ? B.visitors.filter(v => v._d !== null) : cut(B.visitors, P), won = vs.filter(v => v.converted || v.stage === 'won').length;
  const follow = B.visitors.filter(v => !v.converted && !['won', 'lost'].includes(v.stage) && v.nextFollowUp && String(v.nextFollowUp).slice(0, 10) <= B.today).sort((a, b) => String(a.nextFollowUp).localeCompare(String(b.nextFollowUp)));
  return {
    total: B.cust.length, n: P.from === null ? sold.length : cut(sold, P).length, prev: P.prev ? cut(sold, P.prev).length : null,
    cars: cars.length, ours: cars.filter(r => r.customerId).length, six: cars.filter(r => { const a = ago(r); return a !== null && a <= 180; }).length, lapsed: B.brief?.lapsed || 0,
    enq: { n: vs.length, won, prev: P.prev ? cut(B.visitors, P.prev).length : null, total: B.visitors.length },
    follow: { n: follow.length, top: follow.slice(0, 8).map(v => ({ name: v.name || '—', sub: v.interestedModel || '', d: String(v.nextFollowUp).slice(0, 10), phone: phone10(v.phone) })) },
  };
};

const modeOf = m => { const x = String(m || 'cash').toLowerCase(); return /upi|gpay|phonepe|paytm/.test(x) ? 'UPI' : /cash/.test(x) ? 'कैश' : 'बैंक/चेक'; };
SEC.money = (B, P, me) => {
  const all = P.from === null, rc = all ? B.receipts : cut(B.receipts, P), tr = all ? B.entries : cut(B.entries, P), modes = {};
  for (const x of [...rc.map(r => ({ m: r.paymentMethod, a: r.amount })), ...tr.filter(e => !e.dup).map(e => ({ m: e.mode, a: e.amount }))]) { const k = modeOf(x.m); modes[k] = (modes[k] || 0) + n0(x.a); }
  const pay = B.brief?.payment, bills = all ? B.bills : cut(B.bills, P);
  const o = {
    in: { rc: r0(sum(rc, r => r.amount)), n: rc.length, tr: r0(sum(tr, e => e.amount)), modes: Object.entries(modes).map(([k, v]) => ({ k, v: r0(v) })).sort((a, b) => b.v - a.v), prev: P.prev ? r0(sum(cut(B.receipts, P.prev), r => r.amount)) : null },
    months: perMonth(B.receipts, lastMonths(P.live ? Date.now() : P.from), r => r.amount),        // 🆕 रसीदें, महीने-वार (Dashboard का graph)
    due: { amt: r0(B.due.total), n: B.due.rows.length, def: B.due.defaulted, top: B.due.rows.slice(0, 8).map(r => ({ name: r.name, sub: r.sub, amt: r0(r._v), phone: r.phone || '' })) },
    soon: pay ? { today: pay.today, week: pay.week, overdue: pay.overdue } : null,
    last: [...rc].filter(r => r._d !== null).sort((a, b) => b._d - a._d).slice(0, 5).map(r => ({ name: r.customerName || '—', sub: modeOf(r.paymentMethod), d: iso(r._d), amt: r0(r.amount) })),
  };
  if (me.can('bills') || me.can('jobcard')) o.bills = { veh: { n: bills.filter(b => b._t === 'vehicle').length, v: r0(sum(bills.filter(b => b._t === 'vehicle'), b => b._a)) }, svc: { n: bills.filter(b => b._t === 'service').length, v: r0(sum(bills.filter(b => b._t === 'service'), b => b._a)) } };
  if (me.owner) { o.went = went(B, P); if (B.sura) o.sura = B.sura; }      // 🆕 🤝 सुराना से हिसाब
  return o;
};
/** 💸 जो पैसा गया — वेतन पेज, ख़र्च पेज और Parts/Accessories की ख़रीद से */
function went(B, P) {
  const lc = s => String(s || '').trim().toLowerCase(), rent = new Set(B.books.filter(L => L.e.type === 'rent').map(L => lc(L.e.name))), all = P.from === null;
  const p = (all ? B.pays : cut(B.pays, P)), OUT = ['salary', 'advance', 'incentive', 'bonus'], pay = p.filter(x => OUT.includes(x.type));
  const e = B.exp.filter(x => { const d = parseD(x.date) ?? parseD(`${x.month}-01`); return all || C.inRange(d, P); }), ins = all ? B.flow.ins : cut(B.flow.ins, P);
  const l = [['वेतन दिया', sum(pay.filter(x => !rent.has(lc(x.staffName))), x => x.amount), '/salary-management'], ['किराया दिया', sum(pay.filter(x => rent.has(lc(x.staffName))), x => x.amount), '/salary-management'],
    ['बिजली, मेंटेनेंस, बाक़ी ख़र्च', sum(e, x => x.amount), '/salary-management?tab=exp'], ['Parts ख़रीद', sum(ins.filter(x => x.kind !== 'acc'), x => x.total), '/parts?tab=buy'], ['Accessories ख़रीद', sum(ins.filter(x => x.kind === 'acc'), x => x.total), '/parts?tab=acc']];
  return { total: r0(sum(l, x => x[1])), list: l.map(([k, v, to]) => ({ k, v: r0(v), to })) };
}

SEC.profit = (B, P) => {
  // जिस महीने का Excel अभी नहीं आया और सिर्फ़ ऐप की ख़रीद है, वह घाटा नहीं — अधूरा महीना है
  const ord = r => r.y * 12 + MON.indexOf(r.m), rows = B.pnl.filter(r => r.source !== 'app').map(r => ({ o: ord(r), k: `${r.y}-${String(MON.indexOf(r.m) + 1).padStart(2, '0')}`, r, ...A.pnlNums(r) }));
  if (!rows.length) return { none: true, went: went(B, P) };
  const inP = rows.filter(x => P.from === null || C.inRange(parseD(`${x.k}-01`), P) || (P.to - P.from <= 8 * DAY && x.k === mk(P.from))), hit = inP.length > 0, cur = hit ? inP : [rows.at(-1)];
  const T = f => r0(sum(cur, f)), first = cur[0].o, len = cur.length, before = rows.filter(x => x.o >= first - len && x.o < first);
  // 🆕 "Parts ख़रीद" के अंदर किसका कितना (उन्हीं महीनों की Parts, RAJ और Akash sheet)
  const inCur = new Set(cur.map(x => x.k)), buy = V.bySupplier(B.flow.ins.filter(x => x.kind !== 'acc' && inCur.has(String(x.date).slice(0, 7)))).map(x => ({ name: x.name, v: r0(x.amt) })).filter(x => x.v > 0);
  return {
    buy, hit, months: rows.slice(-12).map(x => ({ k: x.k, v: r0(x.pft), inc: r0(x.inc), exp: r0(x.exp) })), label: cur.length === 1 ? cur[0].k : `${cur[0].k}|${cur.at(-1).k}`, count: cur.length,
    pft: T(x => x.pft), inc: T(x => x.inc), exp: T(x => x.exp), veh: T(x => x.veh), prev: before.length === len && P.from !== null ? r0(sum(before, x => x.pft)) : null,
    income: [['गाड़ी का मुनाफ़ा (Access)', 'access'], ['RTO', 'rto'], ['बीमा', 'ins'], ['सर्विस', 'service'], ['EW', 'ew']].map(([l, k]) => ({ l, v: T(x => x.r[k]) })).filter(x => x.v),
    spend: [['किराया + वेतन', 'rent'], ['Parts ख़रीद', 'parts'], ['Accessory ख़रीद', 'accesory'], ['Gift', 'gift'], ['अन्य ख़र्च', 'other']].map(([l, k]) => ({ l, v: Math.abs(T(x => x.r[k])) })).filter(x => x.v),
    good: rows.filter(x => x.pft > 0).length, all: rows.length, total: r0(sum(rows, x => x.pft)), last: rows.at(-1).k, went: went(B, P),
  };
};

/** हर दिन एक अक्षर: p आए · l देर से · h आधा दिन · v मंज़ूर छुट्टी · a नहीं आए · s रविवार */
const dayCode = (d, today) => (d.a && d.a.v ? (d.a.v === 0.5 ? 'h' : d.a.late ? 'l' : 'p') : d.sun ? 's' : d.st === 'paid' || d.st === 'cut' ? 'v' : d.d === today ? '.' : 'a');
const monthRow = (L, key, today) => { const m = L.months.find(x => x.mk === key && !x.notStarted); return m ? { came: m.present, of: m.elapsed, half: m.half, off: m.autoAbsent, late: m.late, from: +m.start.slice(8), days: m.days.map(d => dayCode(d, today)).join('') } : null; };
const monthKey = P => (P.from === null || P.live ? SL.istToday().slice(0, 7) : mk(P.from));
const lcs = s => String(s || '').trim().toLowerCase();
SEC.staff = (B, P, me) => {
  const T = B.today, key = monthKey(P), sid = s => String(s.staffId ?? s._id), off = new Map(B.leaves.filter(l => l.status === 'approved' && l.from <= T && l.to >= T).map(l => [String(l.staffId), l]));
  const at = new Map(B.att.map(a => [String(a.staffId), a])), sunday = new Date(`${T}T00:00:00Z`).getUTCDay() === 0;
  const rows = B.staff.map(s => {
    const a = at.get(sid(s)), here = !!a?.checkInTime || (a && !['Absent', 'Leave'].includes(a.status)), L = B.books.find(x => x.active && x.e.type !== 'rent' && ((x.e.staffRef && String(x.e.staffRef) === sid(s)) || lcs(x.e.name) === lcs(s.name)));
    return { id: sid(s), name: s.name, pos: s.position || '', st: here ? (a.checkOutTime ? 'out' : 'in') : off.has(sid(s)) ? 'leave' : 'no', in: a?.checkInTime?.slice(0, 5) || '', out: a?.checkOutTime?.slice(0, 5) || '', late: !!a?.isLate,
      m: L ? monthRow(L, key, T) : null, ...(me.owner && L ? { due: r0(L.totals.netToday), rate: r0(L.rateNow) } : {}) };
  });
  const [y, m] = key.split('-').map(Number), inc = B.inc.filter(x => x.month === m && x.year === y), lead = new Map();
  for (const x of inc) { const e = lead.get(x.staffName) || { name: x.staffName, units: 0, amt: 0 }; e.amt += n0(x.amount); if (x.category === 'retail') e.units += n0(x.units); lead.set(x.staffName, e); }
  const act = B.books.filter(L => L.active), pos = l => r0(sum(l, L => Math.max(0, L.totals.netToday)));
  return {
    key, sunday, total: rows.length, here: rows.filter(r => r.st === 'in' || r.st === 'out').length, late: rows.filter(r => r.late).length, leave: rows.filter(r => r.st === 'leave').length, rows,
    sop: B.sop, todo: B.leaves.filter(l => l.status === 'pending' || l.status === 'manager_ok').map(l => ({ name: l.staffName, from: l.from, to: l.to, days: l.days, why: l.category || '', st: l.status })),
    lead: me.owner ? [...lead.values()].sort((a, b) => b.units - a.units || b.amt - a.amt).slice(0, 5) : [],
    ...(me.owner ? { pay: { staff: pos(act.filter(L => L.e.type !== 'rent')), rent: pos(act.filter(L => L.e.type === 'rent')), monthly: r0(sum(act.filter(L => L.e.type !== 'rent'), L => L.rateNow)), paid: r0(sum(act, L => L.months.find(x => x.mk === T.slice(0, 7))?.paid)) } } : {}),
  };
};

SEC.me = (B, P, me) => {
  const L = B.books.find(x => x.active && x.e.type !== 'rent' && ((x.e.staffRef && String(x.e.staffRef) === me.id) || lcs(x.e.name) === lcs(me.name))), a = B.att.find(x => String(x.staffId) === me.id), key = monthKey(P);
  return { key, in: a?.checkInTime?.slice(0, 5) || '', out: a?.checkOutTime?.slice(0, 5) || '', late: !!a?.isLate, m: L ? monthRow(L, key, B.today) : null, ...(L ? { due: r0(L.totals.netToday) } : {}),
    leave: B.leaves.filter(l => String(l.staffId) === me.id).map(l => ({ from: l.from, to: l.to, days: l.days, st: l.status })), tasks: myTasks(B, me) };
};
const NOBODY = ['', 'undefined', 'null'];
const taskRow = t => ({ id: String(t._id), t: t.title || '📌', who: t.assignedToName || '', c: t.customerName || '', d: String(t.dueDate || '').slice(0, 10) });
const myTasks = (B, me) => { const ids = [me.id, me.uid, `staff-${me.id}`]; return B.tasks.filter(t => t.type !== 'feedback' && ids.includes(String(t.assignedTo))).sort((a, b) => String(a.dueDate || '9').localeCompare(String(b.dueDate || '9'))).slice(0, 12).map(taskRow); };

/** 🛡️ EW: कितनी policy आईं, किसकी आनी बाक़ी. 10 दिन से ज़्यादा हो गए तो याद */
const ewOf = (B, P) => { if (!B.ew) return null; const T = parseD(B.today), late = B.ew.wait.filter(w => w.d && T - parseD(w.d) > 10 * DAY); return { n: B.ew.days.filter(d => C.inRange(parseD(d), P)).length, wait: B.ew.wait.length, late: late.length, blank: B.ew.blank, twins: B.ew.twins, top: late.slice(0, 5).map(w => w.n) }; };
SEC.legal = (B, P, me) => {
  const i = B.brief?.insurance, r = B.rto.rows, folders = DF.folders(B.docs);
  const bad = folders.map(f => ({ ...f, miss: DOCS.filter(k => !f.has.has(k)) })).filter(f => f.miss.length), LB = { vp_tax_invoice: 'VP बिल', aadhar: 'आधार', pan: 'PAN', chassis_trace: 'Chassis Trace' };
  return {
    ...(me.can('insurance') && B.ew ? { ew: ewOf(B, P) } : {}),
    ...(me.can('insurance') ? { ins: i ? { today: i.today, week: i.week, month: i.month, overdue: i.overdue, top: i.top } : null } : {}),
    ...(me.can('rto') ? { rto: { has: B.rto.has, n: r.length, penalty: r.filter(x => x.stage === 'penalty').length, last: r.filter(x => ['last', 'due'].includes(x.stage)).length, noins: r.filter(x => x.stage === 'noins').length, today: r.filter(x => x.stage === 'last').length, top: r.slice(0, 8).map(x => ({ name: x.name || '—', sub: [x.model, /^[A-Z]{2}\s*\d/i.test(x.regNo || '') ? x.regNo : '', x.stage === 'noins' && x.sold !== null ? `बिके ${x.sold} दिन` : ''].filter(Boolean).join(' · '), left: x.left ?? null, stage: x.stage, phone: phone10(x.phone) })) } } : {}),
    ...(me.can('docs') ? { docs: { folders: folders.length, files: B.docs.length, bad: bad.length, top: bad.slice(0, 6).map(f => ({ name: f.name, sub: `बाक़ी: ${f.miss.map(k => LB[k]).join(', ')}`, phone: f.phone })) } } : {}),
  };
};

SEC.work = (B, P, me) => {
  const all = me.owner || me.tier === 'manager', T = B.today, tasks = B.tasks.filter(t => t.type !== 'feedback' && !NOBODY.includes(String(t.assignedTo ?? '')) && t.assignedTo !== 'admin-1');
  const late = t => t.dueDate && String(t.dueDate).slice(0, 10) < T, per = new Map();
  for (const t of tasks) { const k = t.assignedToName || t.assignedTo, e = per.get(k) || { name: k, n: 0, late: 0 }; e.n++; if (late(t)) e.late++; per.set(k, e); }
  const own = B.tasks.filter(t => t.type !== 'feedback' && !tasks.includes(t)), mineL = all ? [...tasks, ...own] : [];
  return {
    ...(all ? { tasks: { n: mineL.length, late: mineL.filter(late).length, today: mineL.filter(t => String(t.dueDate || '').slice(0, 10) === T).length, week: mineL.filter(t => { const d = parseD(t.dueDate); return d !== null && d > parseD(T) && d <= parseD(T) + 7 * DAY; }).length, per: [...per.values()].sort((a, b) => b.n - a.n), top: mineL.sort((a, b) => String(a.dueDate || '9').localeCompare(String(b.dueDate || '9'))).slice(0, 8).map(taskRow) },
      say: B.tasks.filter(t => t.type === 'feedback').sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).slice(0, 5).map(t => ({ by: t.createdBy || t.title, t: String(t.notes || '').slice(0, 160), at: t.createdAt })) } : {}),
    pick: { n: B.pick.length, top: B.pick.slice(0, 6).map(p => ({ name: p.customerName || '—', sub: [p.type === 'drop' ? 'छोड़ना है' : 'लाना है', p.vehicleModel, p.vehicleRegNo].filter(Boolean).join(' · '), st: p.status, phone: phone10(p.customerPhone) })) },
    book: { n: B.book.length, today: B.book.filter(x => x.date === T).length, top: [...B.book].sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`)).slice(0, 6).map(x => ({ name: x.customerName || x.title || '—', sub: [x.type, x.time].filter(Boolean).join(' · '), d: x.date, phone: phone10(x.customerPhone) })) },
  };
};

SEC.app = B => {
  const max = (l, f) => l.reduce((m, x) => { const v = f(x); return v && v > m ? v : m; }, ''), T = B.today, sane = d => (d && d <= T ? d : '');
  const vb = B.bills.filter(b => b._t === 'vehicle').length;
  return {
    counts: [['ग्राहक', B.cust.length, '/customers'], ['गाड़ी के bill', vb, '/invoice-management'], ['पार्ट्स / सर्विस bill', B.bills.length - vb, '/invoice-management'], ['सर्विस वाली गाड़ियाँ', B.remind ? Object.keys(B.remind.map).length : 0, '/veh-dashboard'],
      ['सर्विस के record', B.remind?.records || 0, '/veh-dashboard'], ['Parts की list', B.parts.length, '/parts'], ['माल आया-गया', B.flow.ins.length + B.flow.outs.length, '/parts'], ['रसीदें', B.receipts.length, '/received-payments'], ['इंक्वायरी', B.visitors.length, '/visitors'],
      ['काग़ज़', B.docs.length, '/documents'], ['स्टाफ़', B.staff.length, '/staff-management'], ['P&L के महीने', B.pnl.length, '/dashboard?open=profit']].map(([l, n, to]) => ({ l, n, to })),
    last: [['बिक्री', max(B.cust, c => sane(iso(c._d))), '/sale-form'], ['सर्विस', max(B.visits, v => sane(iso(v._d))), '/service-form'], ['सर्विस / पार्ट्स bill', max(B.bills, b => (b._t === 'service' ? sane(iso(b._d)) : '')), '/data-import'], ['रसीद', max(B.receipts, r => sane(iso(r._d))), '/received-payments'],
      ['माल की ख़रीद', max(B.flow.ins, x => sane(iso(x._d))), '/parts-form'], ['इंक्वायरी', max(B.visitors, v => sane(iso(v._d))), '/visitors'], ['वेतन / किराया दिया', max(B.pays, p => sane(iso(p._d))), '/salary-management']].map(([l, d, to]) => ({ l, d, to })),
    pnl: B.pnl.length ? `${B.pnl.at(-1).y}-${String(MON.indexOf(B.pnl.at(-1).m) + 1).padStart(2, '0')}` : '', phones: B.push, mb: B.bank?.mb ?? null, gps: !!B.shop?.shopLat, radius: n0(B.shop?.allowedRadius), rules: B.shop?.attendanceRulesStartDate || '', ms: B.ms,
  };
};

// ── 4) ⚠️ अभी ध्यान दें — ज़रूरत के क्रम में. lv 1 = आज ही, 2 = इस हफ़्ते, 3 = जान लें ─────────────
const many = (n, w) => (n === 1 ? w : `${w}ों`);
function alertsOf(B, me, S) {
  const a = [], add = (lv, icon, t, sub, to, sec) => a.push({ lv, icon, t, sub: sub || '', to, sec }), T = B.today, hr = new Date(Date.now() + 330 * 60000).toISOString().slice(11, 16), rupee = C.rs;
  const s = B.brief?.service, i = B.brief?.insurance, p = B.brief?.payment;
  for (const m of S.extra?.meet || []) if (m.live || m.day === T) add(1, '🎥', m.live ? `मीटिंग चल रही है: ${m.title}` : `आज ${m.t} मीटिंग`, m.live ? 'जुड़ने के लिए दबाएँ' : m.title, `/meeting?id=${m.id}`, 'work');      // 🆕
  const de = S.extra?.dem; if (de?.call) add(1, '📦', `${de.call} ${de.call === 1 ? 'ग्राहक' : 'ग्राहकों'} का part आ गया, बताना है`, de.got.slice(0, 3).map(x => `${x.name} (${x.part})`).join(', '), '/parts?tab=demand', 'parts'); if (de?.ask) add(de.late ? 1 : 2, '📝', `${de.ask} ${de.ask === 1 ? 'ग्राहक' : 'ग्राहकों'} का part मँगाना है${de.late ? `, ${de.late} की तारीख़ निकल गई` : ''}`, de.top.filter(x => x.st === 'new').slice(0, 3).map(x => `${x.name} (${x.part})`).join(', '), '/parts?tab=demand&v=buy', 'parts');      // 🆕 📝
  const ca = S.extra?.capp; if (ca?.n) add(1, '📱', `ग्राहक ऐप: ${ca.n} का जवाब बाक़ी${ca.bad ? `, ${ca.bad} ज़रूरी` : ''}`, ca.top.slice(0, 3).map(x => `${x.name} (${x.what})`).join(', '), '/cust-app', 'cust'); if (ca?.codes) add(1, '📲', `${ca.codes} ग्राहक को ऐप का code भेजना है`, 'एक बटन में WhatsApp पर', '/cust-app?tab=code', 'cust');      // 🆕 📱
  const bd = (S.extra?.bday || []).filter(x => !x.done); if (bd.length) add(1, '🎂', `आज ${bd.length} जन्मदिन, बधाई भेजें`, bd.slice(0, 3).map(x => x.of ? `${x.name} (${x.rel || 'नॉमिनी'}, ${x.of})` : x.name).join(', '), '/birthdays', 'cust');      // 🆕
  if (me.owner && S.staff?.todo.length) add(1, '🌴', `छुट्टी के ${S.staff.todo.length} आवेदन पर फ़ैसला बाक़ी`, S.staff.todo.slice(0, 3).map(x => x.name).join(', '), '/leave', 'staff');
  if (S.legal?.rto?.penalty) add(1, '🚗', `${S.legal.rto.penalty} RTO पर पेनल्टी लग रही है`, S.legal.rto.top.filter(x => x.stage === 'penalty').slice(0, 3).map(x => x.name).join(', '), '/rto', 'legal');
  if (S.legal?.rto?.noins) add(1, '🛡️', `${S.legal.rto.noins} बिकी गाड़ी का बीमा अभी नहीं हुआ`, S.legal.rto.top.filter(x => x.stage === 'noins').slice(0, 3).map(x => x.name).join(', '), '/rto', 'legal');      // 🆕
  if (S.money && p?.overdue) add(1, '💳', `${p.overdue} ${many(p.overdue, 'ग्राहक')} के पैसे की तारीख़ निकल गई`, `कुल बाक़ी ${rupee(B.due.total)}`, '/reminders?type=payment', 'money');
  if (S.service && s?.today) add(1, '🔧', `आज ${s.today} ${s.today === 1 ? 'गाड़ी' : 'गाड़ियों'} की सर्विस है`, s.top.filter(x => x.left === 0).slice(0, 3).map(x => x.name).join(', '), '/reminders?type=service', 'service');
  if (me.can('insurance') && i?.today) add(1, '🛡️', `आज ${i.today} ${i.today === 1 ? 'बीमा ख़त्म हो रहा है' : 'बीमे ख़त्म हो रहे हैं'}`, '', '/reminders?type=insurance-renewal', 'legal');
  if (S.service?.shop.late) add(1, '🎫', `${S.service.shop.late} गाड़ी का बताया समय निकल गया`, 'वर्कशॉप में खड़ी है', '/job-cards', 'service');      // 🆕
  if (S.service?.shop.ready) add(2, '✅', `${S.service.shop.ready} गाड़ी तैयार खड़ी है`, `${S.service.shop.top.join(', ')} को बता दें`, '/job-cards', 'service');
  if (S.work?.book.today) add(1, '📅', `आज ${S.work.book.today} बुकिंग`, S.work.book.top.filter(x => x.d === T).slice(0, 3).map(x => x.name).join(', '), '/calendar', 'work');
  if (S.staff && !S.staff.sunday && hr >= (B.shop?.lateAfter || '09:30')) { const no = S.staff.rows.filter(r => r.st === 'no'); if (no.length) add(2, '🕘', `${no.length} स्टाफ़ की आज हाज़िरी नहीं`, no.slice(0, 4).map(r => r.name).join(', '), me.owner ? '/attendance-dashboard' : '/staff-management', 'staff'); }
  if (S.parts?.need.length) add(2, '🔩', `${S.parts.need.length} ${S.parts.need.length === 1 ? 'part आने वाली सर्विस में कम पड़ेगा' : 'parts आने वाली सर्विस में कम पड़ेंगे'}`, S.parts.need.slice(0, 2).map(x => x.name).join(', '), '/reminders?type=parts', 'parts');
  if (S.parts?.order.length) add(2, '📦', `${S.parts.order.length}${S.parts.order.length === 10 ? '+' : ''} चलने वाले ${S.parts.order.length === 1 ? 'part मँगाना है' : 'parts मँगाने हैं'}`, S.parts.order.slice(0, 2).map(x => x.name).join(', '), '/parts', 'parts');
  if (S.service && s?.week) add(2, '🔧', `7 दिन में ${s.week} सर्विस`, s.tomorrow ? `कल ${s.tomorrow}` : '', '/reminders?type=service', 'service');
  if (S.service && s?.overdue) add(2, '⏰', `${s.overdue} ${s.overdue === 1 ? 'गाड़ी' : 'गाड़ियों'} की सर्विस का समय निकल चुका`, 'इन्हें फ़ोन करें, सर्विस बढ़ेगी', '/reminders?type=service', 'service');
  if (S.legal?.rto?.last) add(2, '🚗', `${S.legal.rto.last} RTO जल्दी कराने हैं`, 'पेनल्टी से पहले', '/rto', 'legal');
  if (me.can('insurance') && (i?.week || i?.overdue)) add(2, '🛡️', i.overdue ? `${i.overdue} ${i.overdue === 1 ? 'बीमा ख़त्म हो चुका' : 'बीमे ख़त्म हो चुके'}` : `7 दिन में ${i.week} ${i.week === 1 ? 'बीमा ख़त्म होगा' : 'बीमे ख़त्म होंगे'}`, i.overdue && i.week ? `7 दिन में ${i.week} और` : '', '/reminders?type=insurance-renewal', 'legal');
  if (S.cust?.msg?.on && S.cust.msg.wa) add(3, '📨', `${S.cust.msg.wa} संदेश WhatsApp से भेजने हैं`, 'ईमेल या SMS का रास्ता नहीं था', '/reminders?v=auto', 'cust');
  if (S.cust?.follow.n) add(2, '📞', `${S.cust.follow.n} इंक्वायरी पर फ़ोन करना है`, S.cust.follow.top.slice(0, 3).map(x => x.name).join(', '), '/visitors', 'cust');
  if (S.work?.tasks?.late) add(2, '📌', `${S.work.tasks.late} काम की तारीख़ निकल गई`, '', '/reminders', 'work');
  if (S.staff?.sop && hr >= '18:30' && S.staff.sop.submitted < S.staff.sop.total) add(2, '📘', `${S.staff.sop.total - S.staff.sop.submitted} की दैनिक रिपोर्ट बाक़ी`, '', '/sop', 'staff');
  if (S.legal?.ew?.late) add(2, '🛡️', `${S.legal.ew.late} ${many(S.legal.ew.late, 'ग्राहक')} की EW policy अभी नहीं आई`, `पैसा लिया, 10 दिन से ज़्यादा हो गए: ${S.legal.ew.top.slice(0, 3).join(', ')}`, '/ew?tab=wait', 'legal');      // 🆕
  if (me.owner && B.ew?.twins) add(2, '🛡️', `${B.ew.twins} ${many(B.ew.twins, 'ग्राहक')} पर दो-दो EW लगी हैं`, 'सुराना से एक का पैसा वापस लें', '/ew?tab=twin', 'legal');
  if (me.owner && B.sura?.n) add(2, '🤝', `सुराना के Statement में ${B.sura.n} गड़बड़ी`, `${rupee(Math.abs(B.sura.diff))} का फ़र्क़${B.sura.open ? ', Opening भी ग़लत' : ''}`, '/surana?tab=bad', 'money');      // 🆕
  if (me.owner && B.push === 0) add(2, '📲', 'रिमाइंडर किसी फ़ोन पर नहीं जा रहे', 'रिमाइंडर पेज पर 🔔 चालू करें', '/reminders', 'app');
  if (S.sales?.stock?.aged) add(3, '🏍️', `${S.sales.stock.aged} नई ${S.sales.stock.aged === 1 ? 'गाड़ी' : 'गाड़ियाँ'} 60 दिन से ज़्यादा पुरानी`, 'पहले इन्हें बेचें', '/vehicle-stock', 'sales');
  if (me.owner && S.profit && !S.profit.none) {
    const L = S.profit.months.at(-1), t = S.profit.last, prevM = lastMonths(Date.now(), 2)[0];
    if (L && L.v < 0) add(3, '📉', `${hiMon(t)} में ${rupee(-L.v)} का घाटा`, '', '/dashboard?open=profit', 'profit');
    if (t < prevM && +T.slice(8) >= 5) add(3, '📊', `${hiMon(prevM)} का P&L अभी नहीं आया`, 'Excel import करें', '/data-import', 'profit');
  }
  if (S.legal?.docs?.bad) add(3, '📂', `${S.legal.docs.bad} ${many(S.legal.docs.bad, 'ग्राहक')} के काग़ज़ अधूरे`, '', '/documents', 'legal');
  if (me.owner && S.app) for (const [l, w, max] of [['बिक्री', 'नई बिक्री', 10], ['सर्विस', 'सर्विस', 4], ['रसीद', 'रसीद', 7]]) { const d = S.app.last.find(x => x.l === l)?.d, n = d ? Math.round((Date.parse(T) - Date.parse(d)) / 864e5) : null; if (n !== null && n > max) add(3, '📥', `${n} दिन से कोई ${w} दर्ज नहीं`, 'फ़ॉर्म भरें या Excel import करें', '/data-import', 'app'); }
  if (me.owner && B.bank?.mb > 400) add(2, '💾', `database ${B.bank.mb} MB भर चुका (मुफ़्त सीमा 512 MB)`, '', '/reports', 'app');
  return a.sort((x, y) => x.lv - y.lv);
}
const HM = ['जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर'];
const hiMon = k => `${HM[+k.slice(5, 7) - 1]} ${k.slice(0, 4)}`;

/** 🗣️ एक वाक्य में आज का हाल */
function sayOf(B, me) {
  const T = { from: C.istDay(Date.now()), to: C.istDay(Date.now()) + DAY }, x = [], sold = cut(B.cust, T).length, svc = cut(B.visits, T).length, rc = sum(cut(B.receipts, T), r => r.amount), enq = cut(B.visitors, T).length;
  if (me.can('sales')) x.push(sold ? `${sold} ${sold === 1 ? 'गाड़ी बिकी' : 'गाड़ियाँ बिकीं'}` : 'अभी कोई गाड़ी नहीं बिकी');
  if (me.can('jobcard') || me.can('servicedue')) x.push(svc ? `${svc} सर्विस ${svc === 1 ? 'हुई' : 'हुईं'}` : 'कोई सर्विस दर्ज नहीं हुई');
  if (me.can('payments') && rc) x.push(`रसीदों से ${C.rs(rc)} आए`);
  if (me.can('enquiry') && enq) x.push(`${enq} इंक्वायरी ${enq === 1 ? 'आई' : 'आईं'}`);
  if (me.can('staff')) { const n = B.staff.length, a = new Set(B.att.filter(z => z.checkInTime).map(z => String(z.staffId))), h = B.staff.filter(s => a.has(String(s.staffId ?? s._id))).length; if (n) x.push(`${n} में से ${h} स्टाफ़ आए`); }
  return x.length ? `आज ${x.join(', ')}।` : '';
}

// ── 5) जवाब ─────────────────────────────────────────────────────────────────
async function meOf(auth) {
  const B = await base(), owner = auth.role === 'admin', s = owner ? null : B.staff.find(x => String(x.staffId ?? x._id) === String(auth.staffId));
  const P = require('./perms'), keys = owner ? null : await P.of(auth.staffId), tier = owner ? 'owner' : P.tierFor({ role: auth.role, position: s?.position }, keys), allowed = owner ? C.ALLOWED.owner : P.typesOf(keys);      // 🆕 🔐 मालिक ने जो हिस्से दिए
  return { owner, tier, allowed, keys, has: k => owner || keys.has(k), can: t => allowed.includes(t), id: String(auth.staffId || ''), uid: auth.uid, name: s?.name || auth.name || '' };
}
async function home(auth, range) {
  const r = okRange(String(range || 'month')), B = await base(), me = await meOf(auth), P = period(r), S = {};
  const want = { sales: me.can('sales'), service: me.can('jobcard') || me.can('servicedue'), parts: me.can('parts'), cust: me.can('customers'), money: me.can('pending') || me.can('payments'), profit: me.can('profit'),
    staff: me.can('staff'), me: !me.owner, legal: me.can('insurance') || me.can('rto') || me.can('docs'), work: me.tier !== 'viewer', app: me.owner };
  const miss = [...B.miss];
  for (const k of Object.keys(want)) if (want[k]) { try { S[k] = SEC[k](B, P, me); } catch (e) { console.error('[home] हिस्सा', k, e.message); miss.push(k); } }
  const [dem, capp, bday, meet] = await Promise.all([['parts', 'service', 'customers', 'capp'].some(k => me.has(k)) ? require('./demand').brief().catch(() => null) : null, me.has('capp') ? require('./custApp').brief().catch(() => null) : null, me.can('customers') ? require('./birthday').todays().catch(() => []) : [], require('../routes/meetings').forMe(me.owner ? 'admin-1' : me.id, me.owner).catch(() => [])]);      // 🆕 🎂 🎥
  if (S.parts && dem) S.parts.dem = { n: dem.n, call: dem.call, ask: dem.ask, wait: dem.wait, late: dem.late };      // 🆕 📝
  if (me.owner && S.cust) S.cust.msg = await require('./msgEngine').brief().catch(() => null);      // 🆕 📨 आज के संदेश
  let alerts = []; try { alerts = alertsOf(B, me, { ...S, extra: { bday, meet, capp, dem } }); } catch (e) { console.error('[home] alerts', e.message); }
  return { tier: me.tier, name: me.name, today: B.today, at: B.at, range: r, label: P.label, from: iso(P.from), to: P.to === null ? '' : iso(P.to - DAY), prev: P.prev ? P.prev.label : '', say: sayOf(B, me), alerts, s: S, ...(miss.length ? { miss: [...new Set(miss)] } : {}) };
}

/** ⬇️ Excel में देखने के लिए पूरी सूची (पुराने Reports पेज के Export बटन यही थे) */
async function sheet(auth, what, range) {
  const B = await base(), me = await meOf(auth), P = period(okRange(String(range || 'month'))), pick = l => (P.from === null ? l.filter(x => x._d !== null) : cut(l, P)).sort((a, b) => a._d - b._d);
  const S = {
    sales: ['sales', () => pick(B.cust).map(c => ({ 'तारीख़': iso(c._d), 'नाम': who(c), 'फ़ोन': phone10(c.phone || c.mobileNo), 'मॉडल': c.vehicleModel || '', 'रंग': c.vehicleColor || c.color || '', 'गाड़ी नंबर': c.registrationNo || '', 'फ़ाइनेंस': c.financerName || c.financeCompany || 'कैश', 'क़ीमत': n0(c.price) || '' }))],
    service: ['jobcard', () => pick(B.bills.filter(b => b._t === 'service')).map(b => ({ 'तारीख़': iso(b._d), 'bill': b.invoiceNumber || '', 'नाम': b.customerName || '', 'फ़ोन': phone10(b.customerPhone), 'गाड़ी': b.vehicle || '', 'गाड़ी नंबर': b.regNo || '', 'सर्विस': b.serviceType || '', 'रक़म': b._a }))],
    parts: ['parts', () => pick(B.flow.outs).map(x => ({ 'तारीख़': iso(x._d), 'part नंबर': x.partNumber || '', 'नाम': x.partName || '', 'नग': n0(x.quantity), 'रक़म': n0(x.totalValue), 'ग्राहक': x.customerName || '', 'bill': x.invoiceNumber || '' }))],
    money: ['pending', () => B.due.rows.map(x => ({ 'नाम': x.name, 'फ़ोन': x.phone || '', 'गाड़ी': x.sub, 'बाक़ी': x._v }))],
    pays: ['profit', () => pick(B.pays).map(p => ({ 'तारीख़': iso(p._d), 'नाम': p.staffName || '', 'क़िस्म': p.type, 'रक़म': n0(p.amount) }))],
    staff: ['staff', () => SEC.staff(B, P, me).rows.map(x => ({ 'नाम': x.name, 'पद': x.pos, 'आए': x.m?.came ?? '', 'काम के दिन': x.m?.of ?? '', 'छुट्टी': x.m?.off ?? '', 'देर से': x.m?.late ?? '', ...(me.owner ? { 'आज तक देना': x.due ?? '' } : {}) }))],
    profit: ['profit', () => B.pnl.map(x => ({ 'महीना': `${x.m} ${x.y}`, 'गाड़ियाँ': x.veh, Access: x.access, RTO: x.rto, Insurance: x.ins, Service: x.service, EW: x.ew, Gift: x.gift, Accessory: x.accesory, 'Rent+Salary': x.rent, Other: x.other, Parts: x.parts, Profit: x.pft }))],
  }[what];
  if (!S) return null;
  if (!me.can(S[0])) throw Object.assign(new Error('🔒 यह जानकारी आपकी भूमिका में नहीं है।'), { http: 403 });
  return S[1]();
}
module.exports = { home, sheet, meOf, period, okRange, clear, base, SEC };
