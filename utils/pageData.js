// ════════════════════════════════════════════════════════════════════════════
// utils/pageData.js — 📊 चार पेजों का तैयार हिसाब 🆕   (routes/home.js से)
//   vehicles   Vehicle Sales: बिक्री, किसने कितनी बार सर्विस कराई, किसने एक भी नहीं, ज़्यादा लगे parts, सर्विस का मुनाफ़ा
//   customer   ग्राहक का पन्ना: गाड़ी, बीमा, RTO, हर सर्विस, bill, बाक़ी पैसा, काग़ज़ — एक जगह
//   calendar   महीने का कैलेंडर: सर्विस, बीमा, RTO, पैसे, call, बुकिंग, छुट्टी (आने वाले) और बिक्री, सर्विस, पैसा मिला (हो चुके)
//   payments   किससे कितना लेना, कितने दिन से, और हर महीने कितना आया
// कच्चा data utils/homeData.js वाला ही (याद रखा हुआ), इसलिए Dashboard और ये पेज एक ही आँकड़ा दिखाते हैं.
// ════════════════════════════════════════════════════════════════════════════
const mongoose = require('mongoose');
const C  = require('./assistantCore');
const K  = require('./billKey');
const RD = require('./reminderData');
const H  = require('./homeData');
const DF = require('./docFolders');
const { partKey, isWork } = require('./partStock');
const { DAY, parseD, phone10 } = C;

const M = n => mongoose.models[n] || null, n0 = v => Number(v) || 0, r0 = v => Math.round(n0(v)), r2 = v => Math.round(n0(v) * 100) / 100;
const iso = ms => (ms === null || ms === undefined ? '' : C.isoDay(ms)), isDay = s => /^\d{4}-\d{2}-\d{2}/.test(String(s || ''));
/** 'YYYY-MM-DD' — सादी तारीख़ वैसी ही; Date या समय वाली हो तो भारत का दिन */
const d10 = s => (!s ? '' : typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : Number.isNaN(+new Date(s)) ? '' : new Date(+new Date(s) + 330 * 60000).toISOString().slice(0, 10));
const sum = (l, f) => l.reduce((t, x) => t + n0(f(x)), 0), keyOf = (code, name) => partKey(code) || partKey(name), today = () => RD.istToday();
const regOf = s => { const r = String(s || '').toUpperCase().replace(/[\s-]/g, ''); return /^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{3,4}$/.test(r) ? r : ''; };
const deny = () => { throw Object.assign(new Error('🔒 यह जानकारी आपकी भूमिका में नहीं है।'), { http: 403 }); };

// ── 💰 सर्विस का मुनाफ़ा ───────────────────────────────────────────────────────
/**
 * हर सर्विस bill: GST हटाकर रक़म − लगे parts की ख़रीद लागत.
 *   • लागत = bill की तारीख़ से पहले की आख़िरी ख़रीद का दाम (छूट के बाद, बिना GST); पहले की न हो तो सबसे पहली ख़रीद
 *   • एक डिब्बा कई गाड़ियों में लगे (जैसे Chain Cleaner: ₹438 का डिब्बा, हर bill में ₹100) → कुल ख़रीद ÷ कुल बार
 *   • जिसकी ख़रीद दर्ज नहीं, उसकी लागत बाक़ी parts के औसत से (est)
 *   • लेबर, धुलाई, consumable → इनकी कोई ख़रीद नहीं
 * मैकेनिक का वेतन, किराया, बिजली इसमें नहीं घटते — वह P&L में है.
 */
const svcMoney = () => RD.keep('svcMoney', async () => {
  const B = await H.base(), at = new Map(B.bills.filter(b => b._t === 'service').map(b => [String(b._id), b]));
  const docs = await M('Invoice').find({ invoiceType: { $nin: ['vehicle', 'sales'] } }).select('items.partNo items.partNumber items.description items.partName items.quantity items.qty items.taxableAmount items.taxable items.total items.unitPrice items.discPct items.discount parts.partNo parts.partNumber parts.description parts.partName parts.quantity parts.qty parts.taxableAmount parts.taxable parts.total parts.unitPrice parts.discPct parts.discount totals.labourCharges').lean();
  const lines = [], used = new Map(), buy = new Map();
  for (const d of docs) {
    const b = at.get(String(d._id)); if (!b) continue;
    const lab = n0(d.totals?.labourCharges); if (lab > 0) lines.push({ b, key: '', code: '', name: 'SERVICE+LABOUR CHARGE', q: 1, tax: lab, work: true });      // ऐप के फ़ॉर्म वाले bill में लेबर अलग लिखी रहती है
    for (const i of K.itemsOf(d)) {
      const code = i.partNo || i.partNumber || '', name = i.description || i.partName || code, q = n0(i.quantity ?? i.qty) || 0, tax = n0(i.taxableAmount) || n0(i.taxable) || n0(i.total) || n0(i.unitPrice) * q * (1 - n0(i.discPct ?? i.discount) / 100);
      if (!(tax > 0) && !(q > 0)) continue;
      const work = isWork(code, name), key = work ? '' : keyOf(code, name), x = { b, key, code, name, q: q || 1, tax, work };
      lines.push(x); if (!work) { const u = used.get(key) || { q: 0, v: 0 }; u.q += x.q; u.v += tax; used.set(key, u); }
    }
  }
  for (const x of B.flow.ins) {
    const q = n0(x.qty); if (!(q > 0)) continue;
    const g = 1 + n0(x.gstRate || 18) / 100, cost = n0(x.taxable) || n0(x.total) / g || n0(x.unitPrice) * q * (1 - n0(x.discPct) / 100); if (!(cost > 0)) continue;
    const k = keyOf(x.code, x.name), e = buy.get(k) || { q: 0, v: 0, l: [] }; e.q += q; e.v += cost; e.l.push([String(x.date || ''), cost / q]); buy.set(k, e);
  }
  for (const [k, e] of buy) { e.l.sort((a, b) => a[0].localeCompare(b[0])); const u = used.get(k); if (u && u.q > 2 * e.q && u.v / u.q < Math.max(...e.l.map(l => l[1]))) e.each = e.v / u.q; }
  let known = 0, knownCost = 0;
  for (const x of lines) {
    if (x.work) { x.cost = 0; continue; }
    const e = buy.get(x.key); if (!e) { x.cost = null; continue; }
    let u = e.each; if (!u) { const d = iso(x.b._d), i = e.l.findIndex(l => l[0] > d); u = (i < 0 ? e.l[e.l.length - 1] : e.l[Math.max(0, i - 1)])[1]; }
    x.cost = u * x.q; known += x.tax; knownCost += x.cost;
  }
  const avg = known ? knownCost / known : 0.88;
  for (const x of lines) if (x.cost === null) { x.cost = x.tax * avg; x.est = true; }
  return { lines, bills: at, blank: [...at.values()].filter(b => !b._a).length };
});
const add = (o, x) => { o.tax += x.tax; o.cost += x.cost; if (x.work) o.work += x.tax; if (x.est) o.est += x.tax; };
const zero = () => ({ n: 0, amt: 0, tax: 0, cost: 0, work: 0, est: 0 });
const tidy = o => ({ n: o.n, amt: r0(o.amt), tax: r0(o.tax), cost: r0(o.cost), work: r0(o.work), goods: r0(o.tax - o.work), est: r0(o.est), pft: r0(o.tax - o.cost) });

// ── 1) 🏍️ Vehicle Sales ──────────────────────────────────────────────────────
async function vehicles(auth, range) {
  const B = await H.base(), me = await H.meOf(auth), P = H.period(range = H.okRange(String(range || 'all'))), inP = x => x._d !== null && (P.from === null || C.inRange(x._d, P));
  if (!me.can('sales')) deny();
  const cars = B.remind ? Object.values(B.remind.map) : [], byCust = new Map(cars.filter(r => r.customerId).map(r => [String(r.customerId), r])), T = today(), t0 = parseD(T);
  const bill = new Map(); for (const b of B.bills) if (b._t === 'vehicle') { const k = K.frameKey(b.frameNo); if (k) bill.set(k, b); }
  const rows = B.cust.filter(c => (c.customerName || c.name) && (c.vehicleModel || c._d !== null)).map(c => {
    const r = byCust.get(String(c._id)), b = bill.get(K.frameKey(c.chassisNo));
    return { id: String(c._id), name: c.customerName || c.name, ph: phone10(c.phone || c.mobileNo), m: c.vehicleModel || '', v: c.vehicleColor || c.color || '', d: iso(c._d), age: c._d === null ? null : Math.round((t0 - c._d) / DAY), reg: regOf(c.registrationNo) || regOf(r?.regNo), fin: c.financerName || c.financeCompany || '',
      n: r ? n0(r.visitCount) : null, last: r?.lastVisit?.date || '', km: n0(r?.lastVisit?.km), next: r?.next?.date || '', ...(b ? { bill: String(b._id), billNo: b.invoiceNumber } : {}), ...(me.owner && n0(c.price) ? { price: n0(c.price) } : {}) };
  }).sort((a, b) => b.d.localeCompare(a.d));
  const sold = rows.filter(r => r.d), got = sold.filter(r => r.n !== null), hist = [0, 1, 2, 3, 4].map(k => ({ k, n: got.filter(r => (k === 4 ? r.n >= 4 : r.n === k)).length }));
  const others = cars.filter(r => !r.ours && n0(r.visitCount));
  const out = { today: T, range: range || 'all', label: P.label, sales: H.SEC.sales(B, P, me), rows,
    svc: { known: got.length, came: got.filter(r => r.n > 0).length, hist, early: got.filter(r => !r.n && r.age <= 30).length, never: got.filter(r => !r.n && r.age > 30).length, visits: sum(got, r => r.n), others: { cars: others.length, visits: sum(others, r => r.visitCount) } } };
  if (me.can('parts') || me.can('jobcard')) {
    const S = await svcMoney().catch(e => { console.error('[pageData] मुनाफ़ा', e.message); return null; });
    if (S) {
      const pm = new Map(), tot = zero(), mon = new Map(), kinds = { goods: 0, work: 0 };
      for (const b of S.bills.values()) { const k = iso(b._d).slice(0, 7); if (k) { const o = mon.get(k) || zero(); o.n++; o.amt += b._a; mon.set(k, o); } if (inP(b)) { tot.n++; tot.amt += b._a; } }
      for (const x of S.lines) {
        const k = iso(x.b._d).slice(0, 7); if (mon.has(k)) add(mon.get(k), x);
        if (!inP(x.b)) continue; add(tot, x); kinds[x.work ? 'work' : 'goods'] += x.tax - x.cost;
        const pk = x.work ? `w:${x.name}` : x.key, e = pm.get(pk) || { name: x.name, code: x.work ? '' : x.code, q: 0, v: 0, c: 0, work: x.work, est: false }; e.q += x.q; e.v += x.tax; e.c += x.cost; e.est = e.est || !!x.est; pm.set(pk, e);
      }
      const P2 = [...pm.values()].map(e => ({ name: e.name, code: e.code, q: r2(e.q), v: r0(e.v), work: e.work, ...(me.owner ? { p: r0(e.v - e.c), est: e.est } : {}) }));
      out.parts = { total: P2.filter(x => !x.work).length, byQ: P2.filter(x => !x.work).sort((a, b) => b.q - a.q).slice(0, 15), byV: P2.filter(x => !x.work).sort((a, b) => b.v - a.v).slice(0, 15), ...(me.owner ? { byP: P2.sort((a, b) => b.p - a.p).slice(0, 15) } : {}) };
      if (me.owner) out.profit = { ...tidy(tot), fromGoods: r0(kinds.goods), fromWork: r0(kinds.work), blank: S.blank, months: [...mon].sort().slice(-12).map(([k, o]) => ({ k, ...tidy(o) })) };
    }
  }
  return out;
}

// ── 2) 👤 एक ग्राहक ────────────────────────────────────────────────────────────
/** 🆕 बाहर की गाड़ियाँ: जो हमारे यहाँ से नहीं बिकीं पर सर्विस पर आती हैं (तीन पुराने पेजों की जगह) */
async function outside(auth) {
  const B = await H.base(), me = await H.meOf(auth); if (!me.can('customers') && !me.can('jobcard')) deny();
  const SC = M('ServiceCustomer'), sc = SC ? await SC.find({}).select('customerName name phone regNo registrationNo chassisNo vehicleModel vehicleName createdAt').lean() : [], used = new Set(), cars = B.remind ? Object.values(B.remind.map).filter(r => !r.ours) : [];
  const same = r => { const p = phone10(r.phone), n = K.nameOf({ customerName: r.customerName }); return sc.find(s => (regOf(r.regNo) && regOf(s.registrationNo || s.regNo) === regOf(r.regNo)) || (!regOf(s.registrationNo || s.regNo) && p && phone10(s.phone) === p && K.nameOf({ customerName: s.customerName || s.name }) === n)); };
  const rows = cars.filter(r => r.customerName).map(r => { const s = same(r); if (s) used.add(String(s._id)); return { id: s ? String(s._id) : `car-${r.regNo}`, name: r.customerName, ph: phone10(r.phone), m: r.vehicle || '', reg: regOf(r.regNo), n: n0(r.visitCount), last: r.lastVisit?.date || '', km: n0(r.lastVisit?.km), next: r.next?.date || '' }; });
  for (const s of sc) if (!used.has(String(s._id)) && (s.customerName || s.name)) rows.push({ id: String(s._id), name: s.customerName || s.name, ph: phone10(s.phone), m: s.vehicleModel || s.vehicleName || '', reg: regOf(s.registrationNo || s.regNo), n: 0, last: '', km: 0, next: '' });
  const T = today(), ago = addMon(T, -6);
  return { today: T, rows: rows.sort((a, b) => b.last.localeCompare(a.last)), visits: sum(rows, r => r.n), six: rows.filter(r => r.last >= ago).length };
}
const addMon = (d, n) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCMonth(x.getUTCMonth() + n); return x.toISOString().slice(0, 10); };

async function customer(auth, id) {
  const B = await H.base(), me = await H.meOf(auth);
  if (!me.can('customers') && !me.can('jobcard')) deny();
  // "car-MP04AB1234" = ऐसी गाड़ी जिसका ग्राहक-record नहीं, सिर्फ़ सर्विस दर्ज है
  const carKey = /^car-(.+)$/.exec(String(id))?.[1] || '', only = carKey ? Object.values(B.remind?.map || {}).find(r => r.regNo === carKey) : null;
  if (!carKey && !mongoose.isValidObjectId(String(id))) return null;
  let c = carKey ? only && { customerName: only.customerName, phone: only.phone, vehicleModel: only.vehicle, registrationNo: only.regNo, ...(await require('./custApp').paperOf(only).catch(() => ({}))) } : await M('Customer').findById(id).lean(), kind = carKey ? 'service' : 'sale';
  if (!c && !carKey) { c = M('ServiceCustomer') ? await M('ServiceCustomer').findById(id).lean() : null; kind = 'service'; }
  if (!c) return null;
  const v = c.linkedVehicle || {}, name = c.customerName || c.name || '', phones = [...new Set((String(c.phone || c.mobileNo || '').match(/[6-9]\d{9}/g) || []))], chassis = c.chassisNo || v.chassisNo || v.frameNo || '', reg0 = regOf(c.registrationNo || c.regNo || v.regNo);
  const car = only || await RD.carOf({ customerId: id, regNo: reg0, chassis, phone: kind === 'service' ? phones[0] : '' }), reg = reg0 || regOf(car?.regNo), frame = K.frameKey(chassis), T = today();
  const rto = kind === 'sale' ? await require('../routes/rto').stateFor({ chassis, regNo: reg, phone: phones[0] }).catch(() => null) : null;
  const nk = K.nameOf({ customerName: name }), mine = b => (frame && K.frameKey(b.frameNo) === frame) || (reg && regOf(b.regNo) === reg) || (!K.frameKey(b.frameNo) && !regOf(b.regNo) && phones.includes(phone10(b.customerPhone)) && K.nameOf(b) === nk);
  const bills = B.bills.filter(mine).sort((a, b) => n0(b._d) - n0(a._d)), svc = bills.filter(b => b._t === 'service').slice(0, 30), money = me.can('jobcard') || me.can('pending');
  const items = svc.length ? new Map((await M('Invoice').find({ _id: { $in: svc.map(b => b._id) } }).select('items.description items.partName items.partNo items.quantity items.qty parts.description parts.partName parts.partNo parts.quantity parts.qty').lean()).map(d => [String(d._id), K.itemsOf(d).map(i => ({ t: i.description || i.partName || i.partNo || '', q: n0(i.quantity ?? i.qty) || 1 })).filter(i => i.t)])) : new Map();
  const left = new Set(svc.map(b => String(b._id))), visits = (car?.vd || []).map(([d, n, t]) => {
    const b = svc.filter(x => left.has(String(x._id)) && x._d !== null).map(x => [Math.abs(x._d - parseD(d)) / DAY, x]).filter(x => x[0] <= 7).sort((p, q) => p[0] - q[0])[0]?.[1]; if (b) left.delete(String(b._id));
    const s = (car.services || []).find(x => x.date === d && !x.undone);
    return { d, n, t: t || b?.serviceType || '', km: 0, note: s?.note || '', by: s?.by || '', work: s?.work || [], ...(s?.id ? { id: s.id } : {}), ...(b ? { bill: String(b._id), no: b.invoiceNumber, items: items.get(String(b._id)) || [], ...(money ? { amt: r0(b._a) } : {}) } : {}) };
  });
  const NTH = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh'];
  for (const x of visits) { const w = NTH[x.n - 1], s = (car.services || []).find(z => z.date === x.d); x.km = n0(s?.km) || (w && car[`${w}ServiceDate`] === x.d ? n0(car[`${w}ServiceKm`]) : 0) || (car.lastVisit?.date === x.d ? n0(car.lastVisit.km) : 0); }
  const loose = svc.filter(b => left.has(String(b._id))).map(b => ({ d: iso(b._d), n: 0, t: b.serviceType || '', km: 0, note: '', by: '', work: [], bill: String(b._id), no: b.invoiceNumber, items: items.get(String(b._id)) || [], ...(money ? { amt: r0(b._a) } : {}) }));
  const vb = bills.find(b => b._t === 'vehicle') || null, dues = [];
  if (me.can('pending') && M('PaymentTracker')) for (const t of await M('PaymentTracker').find({ $or: [{ customerId: String(id) }, ...(phones.length ? [{ customerPhone: new RegExp(phones.join('|')) }] : [])] }).lean()) { const d = C.trackerDue(t); dues.push({ id: String(t._id), left: r0(d.remaining), paid: r0(d.paid ?? sum(t.entries || [], e => e.amount)), due: d10(t.dueDate), note: t.notes || '', type: t.type, last: (t.entries || []).slice(-3).map(e => ({ d: iso(parseD(new Date(e.date))), a: r0(e.amount), m: e.mode })) }); }
  const sdDue = me.can('pending') && car && n0(car.pendingAmount) > 0 && !car.paymentReceivedDate && !dues.some(d => d.left > 0) ? { left: r0(car.pendingAmount), due: d10(car.paymentDueDate) } : null;
  const exp = C.insuranceExpiry(car), f = DF.folders(B.docs).find(x => phones.some(p => String(x.phone || '').includes(p)) || (!phones.length && K.nameOf({ customerName: x.name }) === nk)), LB = [['vp_tax_invoice', 'VP बिल'], ['aadhar', 'आधार'], ['pan', 'PAN'], ['chassis_trace', 'Chassis Trace']];
  const todo = (B.remind?.reminders || []).filter(r => !r.closed && !r.snoozed && ((r.customerId && String(r.customerId) === String(id)) || (car && r.regNo === car.regNo))).map(r => ({ id: r.id, type: r.type, need: r.need || '', t: r.title, d: d10(r.dueDate), left: r.daysRemaining ?? null, amt: r0(r.amount) }));
  const FU = M('FollowUp'), talk = FU && phones.length ? await FU.find({ phone: new RegExp(phones.join('|')) }).sort({ date: -1 }).limit(8).lean() : [], hide = s => (me.owner ? String(s || '') : s ? `•••• ${String(s).slice(-4)}` : '');
  const PDm = M('PartDemand'), dem = PDm && (phones.length || kind === 'sale') ? (await PDm.find({ who: 'cust', $or: [{ cid: String(id) }, ...(phones.length ? [{ p: { $in: phones } }] : [])] }).sort({ createdAt: -1 }).limit(12).lean().catch(() => [])).map(x => ({ id: String(x._id), t: x.part || x.code, code: x.code, q: x.qty, st: x.st, d: iso(parseD(new Date(x.createdAt))), need: x.need })) : [];      // 🆕 📝 इनकी parts की माँग
  const book = phones.length ? await require('./contacts').all().then(l => l.list.find(x => x.p === phones[0])).catch(() => null) : null;      // 🆕 📇 ईमेल, और "अब न भेजें"
  return {
    today: T, kind, id: String(id), dem, name, father: c.fatherName || '', phones, address: [c.address, c.district, c.pinCode].filter(x => String(x || '').trim()).join(', '), dob: c.dob || '', sura: kind === 'sale' && me.owner ? await require('./suranaLinks').ofCustomer(id).catch(() => null) : null, ew: kind === 'sale' ? await require('./ewBook').ofCustomer(id).then(e => (e && !me.owner ? { ...e, amt: 0 } : e)).catch(() => null) : null, aadhar: hide(c.aadhar || c.aadharNo), pan: hide(c.pan || c.panNo), nominee: c.nomineeName || '', nomPhone: c.nomineePhone || '', email: book?.e || c.email || '', stop: book?.stop ? 1 : 0, app: book?.app ? 1 : 0, two: (await require('./contacts').all().catch(() => ({ list: [] }))).list.filter(x => phones.slice(1).includes(x.p)).map(x => ({ p: x.p, who: x.who || '', n: x.whoN || '', rel: x.rel || '' })), bday: bdOf(c), sNo: c.sNo || '',
    car: { model: c.vehicleModel || v.name || c.vehicleName || car?.vehicle || '', variant: c.variant || v.model || '', color: c.vehicleColor || c.color || v.color || '', reg, chassis, engine: c.engineNo || v.engineNo || '', key: c.keyNo || v.keyNo || '', battery: c.batteryNo || '', sold: d10(c.invoiceDate || v.purchaseDate) || d10(car?.purchaseDate), fin: c.financeCompany || c.financerName || '', ...(me.owner && n0(c.price) ? { price: n0(c.price) } : {}) },
    sdKey: car?.regNo || '', svc: { n: visits.length, list: [...visits, ...loose].sort((a, b) => b.d.localeCompare(a.d)), last: car?.lastVisit || null, next: car?.next ? { d: car.next.date, n: car.next.n, km: car.next.km, kind: car.next.kind || '', kmNow: car.next.kmNow || 0, kit: (car.next.kit || []).slice(0, 8).map(p => ({ t: p.name, q: p.qty, s: p.stock })) } : null, spent: money ? r0(sum(svc, b => b._a)) : null },
    ins: { start: d10(car?.insuranceStartDate) || d10(c.insDate), end: exp === null ? '' : iso(exp), left: exp === null ? null : Math.round((exp - parseD(T)) / DAY), done: isDay(c.insDate) || isDay(rto?.insDate) },
    rto: rto ? { id: rto.id, done: rto.done, stage: rto.stage, date: rto.rtoDate, deadline: rto.deadline || '', left: rto.left ?? null, msg: rto.msg, ins: rto.insDate } : null, seeDue: me.can('pending'),
    bill: vb ? { id: String(vb._id), no: vb.invoiceNumber, d: iso(vb._d), ...(money ? { amt: r0(vb._a) } : {}) } : null, dues, sdDue, todo,
    docs: me.can('docs') ? { n: f ? f.docs?.length ?? 0 : 0, miss: LB.filter(([k]) => !f?.has.has(k)).map(x => x[1]) } : null, talk: talk.map(t => ({ d: iso(parseD(new Date(t.date))), st: t.status, note: t.note === '—' ? '' : t.note || '', by: t.by || '' })),
  };
}

const BD = require('./birthday');
const BOOK = { Service: 'सर्विस', Delivery: 'गाड़ी देनी है', 'Test Drive': 'Test Drive', 'Follow-up': 'बात करनी है', Other: '' };
/** ग्राहक के पन्ने पर 🎂: ग्राहक और नॉमिनी का जन्मदिन कब */
function bdOf(c) {
  const n = BD.nominee(c.nomineeName), one = (w, name, raw, real, rel) => { const d = BD.dateOf(real) || BD.dateOf(raw); return { w, name, rel, ...(d ? { md: d.md, ...BD.when(d.md), jan1: d.md === '01-01' && !real } : {}) }; };
  return [one('c', c.customerName || c.name || '', c.dob, c.wishDob, ''), ...(n ? [one('n', n.name, c.nomineeName, c.wishNomDob, n.rel)] : [])];
}
// ── 3) 📅 कैलेंडर ──────────────────────────────────────────────────────────────
async function calendar(auth, month) {
  const T = today(), key = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(month || '')) ? month : T.slice(0, 7), B = await H.base(), me = await H.meOf(auth), ev = [], inM = d => d.slice(0, 7) === key;
  const put = (k, v, o) => { const d = d10(v); if (inM(d)) ev.push({ k, d, ...o }); }, cars = B.remind ? Object.values(B.remind.map) : [], rem = B.remind?.reminders || [], shut = new Set(rem.filter(r => r.closed || r.snoozed || r.lapsed).map(r => `${r.type}|${r.regNo}`));
  const car = r => [r.vehicle, regOf(r.regNo)].filter(Boolean).join(' · '), ph = p => phone10(p);
  if (me.can('servicedue') || me.can('jobcard')) {
    for (const r of cars) {
      const x = r.next;
      if (x?.date >= T || (x?.date && Date.parse(T) - Date.parse(x.date) <= 60 * DAY)) if (!shut.has(`service|${r.regNo}`)) put('svc', x.date, { t: r.customerName, s: `${x.n ? `${x.n} नंबर सर्विस` : 'अगली सर्विस'} · ${car(r)}`, ph: ph(r.phone), to: r.customerId ? `/customer-profile/${r.customerId}` : '/reminders?type=service' });
      for (const [d, n, t] of r.vd || []) put('svcd', d, { t: r.customerName, s: [n ? `${n} नंबर सर्विस` : 'सर्विस', t, car(r)].filter(Boolean).join(' · '), ph: ph(r.phone), done: 1, to: r.customerId ? `/customer-profile/${r.customerId}` : '' });
    }
  }
  if (me.can('insurance')) for (const r of cars) {
    const s = parseD(r.insuranceStartDate); if (s === null || r.insuranceRenewed || shut.has(`insurance-renewal|${r.regNo}`)) continue;
    for (let k = 1; k < 12; k++) { const e = iso(s + (365 * k + Math.floor(k / 4) - 1) * DAY); if (e.slice(0, 7) > key) break; if (inM(e)) put('ins', e, { t: r.customerName, s: `बीमा ख़त्म · ${car(r)}`, ph: ph(r.phone), to: '/reminders?type=insurance-renewal' }); }
  }
  for (const r of rem) {
    if (r.closed) continue; const d = r.snoozed && r.stateInfo?.snoozeUntil ? r.stateInfo.snoozeUntil : d10(r.dueDate); if (!d) continue;
    if (r.type === 'insurance' && me.can('rto')) put('rto', r.need === 'ins' && d < T ? T : d, { t: r.customerName, s: `${r.need === 'ins' ? 'बीमा कराना है' : r.daysRemaining < 0 ? 'RTO: पेनल्टी लग रही' : 'RTO का आख़िरी दिन'} · ${r.vehicle || ''}`, ph: ph(r.customerPhone), to: '/rto', hot: 1 });
    else if (r.type === 'payment' && me.can('pending')) put('pay', d, { t: r.customerName, s: 'पैसा लेना है', amt: r0(r.amount), ph: ph(r.customerPhone), to: '/payments' });
    else if (r.source === 'lead' && me.can('enquiry')) put('call', d, { t: r.customerName, s: `call: ${r.vehicle || 'पूछताछ'}`, ph: ph(r.customerPhone), to: '/visitors' });
    else if (r.source === 'manual' && r.type !== 'feedback') { const mine = me.owner || me.tier === 'manager' || [me.id, me.uid, `staff-${me.id}`].includes(String(r.assignedTo)); if (mine) put('task', d, { t: String(r.title || '').replace(/^(📅|📞|👤|📌)\s*/u, ''), s: [r.customerName, r.assignedToName].filter(Boolean).join(' · '), ph: ph(r.customerPhone), to: '/reminders?type=call' }); }
  }
  // 🎂 जन्मदिन (ग्राहक फ़ॉर्म / Excel की DOB) — पुराने Customer Hub से यहाँ आया
  if (me.can('customers')) {
    let jan = 0;                                                                 // आधार में सिर्फ़ साल वाले (01-01) एक ही पंक्ति में, वरना 1 जनवरी पर सैकड़ों झूठे जन्मदिन दिखते
    for (const x of (await BD.people()).list) { if (x.jan1) { jan++; continue; } const w = BD.when(x.md, `${key}-15`), d = x.md.slice(0, 2) === key.slice(5) ? (x.md === '02-29' ? w.d : `${key.slice(0, 4)}-${x.md}`) : ''; if (d) put('bday', d, { t: x.name, s: x.of ? `${x.rel || 'नॉमिनी'} · ग्राहक ${x.of}` : 'जन्मदिन', ph: x.ph, to: `/birthdays?m=${key.slice(5)}` }); }
    if (jan && key.slice(5) === '01') put('bday', `${key}-01`, { t: 'नए साल की बधाई', s: `${jan} लोगों की तारीख़ आधार में 1 जनवरी है, असली जन्मदिन अलग हो सकता है`, to: '/birthdays?m=ny' });
  }
  // 🎥 मीटिंग
  for (const x of await require('../routes/meetings').forMe(me.owner ? 'admin-1' : me.id, me.owner)) put('meet', x.day, { t: x.title, s: `${x.t}${x.by ? ` · ${x.by} ने रखी` : ''} · ${x.n} लोग`, time: x.t, to: `/meeting?id=${x.id}`, hot: 1 });
  // 📋 Quotation दी थी, आगे call करनी है
  const QT = M('Quotation'); if (QT && me.can('enquiry')) for (const q of await QT.find({ followupDate: { $gte: `${key}-01`, $lte: `${key}-31` } }).select('customerName mobile model followupDate').lean()) put('call', q.followupDate, { t: q.customerName, s: `Quotation दी थी: ${q.model || ''}`, ph: ph(q.mobile), to: '/quotation' });
  const A = M('Appointment'), PD = M('PickupDrop'), LV = M('Leave');
  for (const a of A ? await A.find({ date: { $gte: `${key}-01`, $lte: `${key}-31` } }).lean() : []) put('book', a.date, { id: String(a.localId || a._id), t: a.customerName || a.title, s: [a.time, a.customerName ? a.title : '', BOOK[a.type] === a.title ? '' : BOOK[a.type] ?? a.type, a.notes].filter(Boolean).join(' · '), ph: ph(a.customerPhone), done: a.status === 'done' ? 1 : 0, off: a.status === 'cancelled' ? 1 : 0, time: a.time || '' });
  for (const p of PD ? await PD.find({ scheduled: { $gte: `${key}-01`, $lte: `${key}-31T99` } }).select('customerName customerPhone vehicleModel type status scheduled').lean() : []) { const d = parseD(new Date(p.scheduled)); if (d !== null) put('pick', iso(d), { t: p.customerName, s: `${p.type === 'drop' ? 'गाड़ी छोड़नी' : 'गाड़ी लानी'} · ${p.vehicleModel || ''}`, ph: ph(p.customerPhone), done: p.status === 'completed' ? 1 : 0, to: '/pickup-drop' }); }
  if (LV) for (const l of await LV.find({ status: { $in: ['approved', 'pending', 'manager_ok'] }, to: { $gte: `${key}-01` }, from: { $lte: `${key}-31` } }).select('staffId staffName from to status half').lean()) {
    if (!me.owner && me.tier !== 'manager' && String(l.staffId) !== me.id) continue;
    for (let d = parseD(l.from), e = parseD(l.to), i = 0; d !== null && d <= e && i < 62; d += DAY, i++) put('leave', iso(d), { t: l.staffName, s: l.status === 'approved' ? (l.half ? 'आधे दिन की छुट्टी' : 'छुट्टी') : 'छुट्टी माँगी, मंज़ूरी बाक़ी', to: '/leave' });
  }
  if (me.can('sales')) for (const c of B.cust) if (c._d !== null) put('sale', iso(c._d), { t: c.customerName || c.name, s: `बिकी: ${c.vehicleModel || ''}`, ph: ph(c.phone || c.mobileNo), done: 1, to: `/customer-profile/${c._id}` });
  if (me.can('payments')) { for (const r of B.receipts) if (r._d !== null) put('got', iso(r._d), { t: r.customerName || '—', s: 'पैसा मिला (रसीद)', amt: r0(r.amount), done: 1, to: '/received-payments' }); }
  const J = M('WorkshopJob'); if (J && (me.can('jobcard') || me.can('servicedue'))) for (const j of await J.find({ status: { $in: ['open', 'working', 'ready'] } }).lean()) put('job', d10(j.promise) || j.date, { t: j.name, s: `JC-${j.no} · ${j.model || ''} · ${j.status === 'ready' ? 'तैयार, देनी है' : 'वर्कशॉप में'}`, ph: ph(j.phone), to: '/job-cards' });
  const days = {}; for (const e of ev) (days[e.d] = days[e.d] || []).push(e);
  const count = {}; for (const e of ev) if (!e.off) count[e.k] = (count[e.k] || 0) + 1;
  return { today: T, month: key, days, count };
}

// ── 4) 💳 किससे कितना लेना ─────────────────────────────────────────────────────
async function payments(auth) {
  const B = await H.base(), me = await H.meOf(auth); if (!me.can('pending') && !me.can('payments')) deny();
  const T = today(), t0 = parseD(T), rows = [], seen = new Set(), names = new Map(), rcOf = new Map(B.receipts.filter(r => r.entryId).map(r => [String(r.entryId), r])), pts = await M('PaymentTracker').find({}).lean();
  for (const t of pts) {
    const paid = r0(sum(t.entries || [], e => e.amount)), total = r0(t.type === 'emi' ? n0(t.emiAmount) * n0(t.totalEmis) : t.pendingAmount), d = C.trackerDue(t), left = t.status === 'completed' ? 0 : r0(d.remaining), due = t.type === 'emi' ? iso(d.nextDue) : d10(t.dueDate);
    names.set(String(t._id), t.customerName);
    if (left > 0) seen.add(phone10(t.customerPhone));
    rows.push({ id: String(t._id), src: 'pt', st: t.status || 'active', name: t.customerName || '—', ph: phone10(t.customerPhone), veh: [t.vehicleModel, regOf(t.regNo)].filter(Boolean).join(' · '), type: t.type || 'balance', total, paid, left, due, late: due && left > 0 ? Math.round((t0 - parseD(due)) / DAY) : null, since: iso(parseD(t.createdAt ? new Date(t.createdAt) : null)), note: t.notes || '', cid: mongoose.isValidObjectId(String(t.customerId || '')) && t.source !== 'service-form' ? String(t.customerId) : '',
      emi: t.type === 'emi' ? { a: r0(t.emiAmount), n: n0(t.totalEmis), paid: n0(t.emiAmount) ? Math.min(n0(t.totalEmis), Math.floor(paid / n0(t.emiAmount))) : n0(t.paidEmis), bank: t.financer || '' } : null, entries: (t.entries || []).map(e => ({ id: String(e._id || ''), d: iso(parseD(new Date(e.date))), a: r0(e.amount), m: e.mode || 'cash', note: e.note || '', by: e.receivedBy || '', ...(rcOf.has(String(e._id)) ? { rc: String(rcOf.get(String(e._id))._id), no: rcOf.get(String(e._id)).receiptNumber } : {}) })).reverse() });
  }
  for (const r of await RD.rows().catch(() => [])) {                                                   // Excel / सर्विस data से आया बाक़ी, जो tracker में नहीं (सहायक और Dashboard वाला ही नियम)
    const a = r0(r.pendingAmount), p = phone10(r.phone); if (!(a > 0) || r.paymentReceivedDate || (p && seen.has(p))) continue;
    const due = d10(r.paymentDueDate); rows.push({ id: r.regNo, src: 'sd', name: r.customerName || '—', ph: p, veh: [r.vehicle, regOf(r.regNo)].filter(Boolean).join(' · '), type: 'balance', total: a, paid: 0, left: a, due, late: due ? Math.round((t0 - parseD(due)) / DAY) : null, since: '', note: 'सर्विस / बिक्री data से', cid: String(r.customerId || ''), emi: null, entries: [] });
  }
  rows.sort((a, b) => (b.left > 0) - (a.left > 0) || b.left - a.left);
  const live = rows.filter(r => r.left > 0), bucket = r => (r.late === null ? 'none' : r.late < 0 ? 'next' : r.late === 0 ? 'today' : r.late <= 30 ? 'm1' : r.late <= 90 ? 'm3' : 'old'), age = {};
  for (const r of live) { r.b = bucket(r); const e = age[r.b] = age[r.b] || { n: 0, v: 0 }; e.n++; e.v += r.left; }
  const months = []; let y = +T.slice(0, 4), m = +T.slice(5, 7); for (let i = 0; i < 12; i++) { months.unshift({ k: `${y}-${String(m).padStart(2, '0')}`, v: 0 }); if (--m === 0) { m = 12; y--; } }
  const at = new Map(months.map(x => [x.k, x])), modes = {}, mode = x => { const s = String(x || 'cash').toLowerCase(); return /upi|gpay|phonepe|paytm/.test(s) ? 'UPI' : /cash/.test(s) ? 'नक़द' : 'बैंक / चेक'; };
  // रसीद + खाते की वे entries जो किसी रसीद की नक़ल नहीं (utils/homeData.js: dup) → हर पैसा एक ही बार
  const got = [...B.receipts.map(r => ({ _d: r._d, a: n0(r.amount), m: r.paymentMethod, name: r.customerName, s: 'रसीद', rc: String(r._id) })), ...B.entries.filter(e => !e.dup).map(e => ({ _d: e._d, a: e.amount, m: e.mode, name: names.get(e.t), s: 'खाते में', t: e.t, e: e.id }))].filter(g => g._d !== null && g.a > 0).map(({ _d, ...g }) => ({ ...g, d: iso(_d), m: mode(g.m), a: r0(g.a) }));
  for (const g of got) { const x = at.get(g.d.slice(0, 7)); if (x) x.v += g.a; modes[g.m] = (modes[g.m] || 0) + g.a; }
  return { today: T, rows, left: sum(live, r => r.left), n: live.length, paid: sum(rows, r => r.paid), closed: rows.length - live.length, age, week: sum(live.filter(r => r.late !== null && r.late <= 0 && r.late >= -7), r => r.left), months, got: { month: at.get(T.slice(0, 7))?.v || 0, year: sum(months, x => x.v) }, modes: Object.entries(modes).map(([l, v]) => ({ l, v: r0(v) })).sort((a, b) => b.v - a.v), last: got.sort((a, b) => b.d.localeCompare(a.d)).slice(0, 8) };
}
module.exports = { vehicles, outside, customer, calendar, payments, svcMoney };
