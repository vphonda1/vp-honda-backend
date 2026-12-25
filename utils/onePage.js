// ════════════════════════════════════════════════════════════════════════════
// utils/onePage.js — 📄 पूरे ऐप का सार, एक ही पन्ने पर (Excel की "Summary" sheet का नया रूप) 🆕   GET /api/home/onepage?range=
// ════════════════════════════════════════════════════════════════════════════
// range: all · fy2025 (अप्रैल 2025 से मार्च 2026) · 2026 (साल) · 2026-11 (महीना)
// अपना कोई नया हिसाब नहीं: सब कुछ utils/homeData.js के base() से (जो Dashboard और हर पेज पर है), इसलिए database पर अलग बोझ नहीं.
//   ख़रीदी गाड़ियाँ → सुराना पोर्टल का मिलान (utils/suranaLinks.js); वह न हो तो Challan sheet वाला स्टॉक
//   मुनाफ़ा → Excel की Summary (PnlMonth)      EW → utils/ewBook.js
// पन्ना और PDF: frontend utils/onePageDoc.js, components/OnePage.jsx. सिर्फ़ मालिक.
// ════════════════════════════════════════════════════════════════════════════
const mongoose = require('mongoose');
const H = require('./homeData'), C = require('./assistantCore'), V = require('./inventory'), { keep } = require('./reminderData'), A = require('../routes/assistant');
const n0 = v => Number(v) || 0, r0 = v => Math.round(n0(v)), sum = (l, f) => l.reduce((t, x) => t + n0(f(x)), 0), iso = ms => (ms === null || ms === undefined ? '' : C.isoDay(ms)), MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], mk = (y, m) => `${y}-${String(m).padStart(2, '0')}`, prevM = k => (k.endsWith('-01') ? mk(+k.slice(0, 4) - 1, 12) : mk(+k.slice(0, 4), +k.slice(5) - 1)), nextM = k => (k.endsWith('-12') ? mk(+k.slice(0, 4) + 1, 1) : mk(+k.slice(0, 4), +k.slice(5) + 1));

/** "SP125 DLX DISK OBD2B", "Shine- 125 STD", "ACT 110" → गाड़ी का नाम और STD / DLX */
function fam(v) {
  const s = String(v || '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim(), n = /H ?SMART/.test(s) ? 'H-Smart' : /ACT/.test(s) ? (/\b12[05]\b/.test(s.replace(/125 CC/, '')) ? 'Activa 125' : 'Activa 110') : /\bDIO\b/.test(s) ? 'Dio' : /SP ?160/.test(s) ? 'SP 160' : /^SP|\bSP ?125|ANV/.test(s) ? 'SP 125' : /(SHINE|SH) ?100/.test(s) ? 'Shine 100' : /SHINE|^SH\b/.test(s) ? 'Shine 125' : /LIVO/.test(s) ? 'Livo' : /\bCD ?110|\bCD\b/.test(s) ? 'CD 110' : /UNICORN/.test(s) ? 'Unicorn' : /HORNET/.test(s) ? 'Hornet' : s ? s.split(' ').slice(0, 2).join(' ') : 'लिखा नहीं';
  return [n, /DLX|SMART|DISK|DISC|\bDX\b|\bAE\b|ANV|\bLE\b/.test(s) ? 'd' : 's'];
}
function span(range, T) {
  const m = /^(fy)?(\d{4})(-\d\d)?$/.exec(String(range || 'all')), y = m && +m[2]; if (!m || y < 2020 || y > 2100) return { r: 'all', a: '', z: '9999', label: 'शुरू से अब तक' };
  if (m[1]) return { r: `fy${y}`, a: `${y}-04-01`, z: `${y + 1}-03-31`, label: `साल ${y}-${String(y + 1).slice(2)} (अप्रैल से मार्च)` };
  if (m[3]) { const k = `${y}${m[3]}`; return { r: k, a: `${k}-01`, z: `${k}-31`, month: k, live: k === T.slice(0, 7) }; }
  return { r: String(y), a: `${y}-01-01`, z: `${y}-12-31`, label: `साल ${y}` };
}
async function build(range) {
  const B = await H.base(), T = B.today, P = span(range, T), inR = d => !!d && (P.r === 'all' || (d >= P.a && d <= P.z)), L = await require('./suranaLinks').load().catch(() => null), EB = await require('./ewBook').load().catch(() => null);
  const cust = B.cust.filter(c => c._d !== null).map(c => ({ c, d: iso(c._d) })), vis = B.visits.map(v => ({ v, d: iso(v._d) })), ins = B.flow.ins.filter(x => x._d !== null).map(x => ({ x, d: iso(x._d) })), outs = B.flow.outs.filter(x => x._d !== null).map(x => ({ x, d: iso(x._d) })), bills = B.bills.filter(b => b._d !== null).map(b => ({ b, d: iso(b._d) }));
  const TP = await require('./trueProfit').build().catch(() => null), real = (TP?.months || []).filter(x => inR(`${x.k}-15`));      // 🆕 💹 असली मुनाफ़ा पेज वाला ही
  const pnl = B.pnl.filter(r => r.source !== 'app').map(r => ({ k: mk(r.y, MON.indexOf(r.m) + 1), r, ...A.pnlNums(r) })), rc = B.receipts.filter(r => r._d !== null).map(r => ({ r, d: iso(r._d) }));
  let buy = (L?.mod || []).map(([k, m, n]) => ({ d: `${k}-15`, m, n })), buyFrom = 'surana';
  if (!buy.length) { const VS = mongoose.models.VehicleStock; buy = VS ? (await VS.find({ status: { $ne: 'returned' } }).select('model variant challanDate').lean()).map(x => ({ d: String(x.challanDate || '').slice(0, 10), m: `${x.model || ''} ${x.variant || ''}`, n: 1 })).filter(x => /^\d{4}-\d\d-\d\d$/.test(x.d)) : []; buyFrom = buy.length ? 'stock' : ''; }
  const ewDays = B.ew?.days || [], C2 = cust.filter(x => inR(x.d)), Bu = buy.filter(x => inR(x.d)), Vi = vis.filter(x => inR(x.d)), In = ins.filter(x => inR(x.d)), Ou = outs.filter(x => inR(x.d)), Bi = bills.filter(x => inR(x.d)), Pn = pnl.filter(x => inR(`${x.k}-15`)), Rc = rc.filter(x => inR(x.d)), vs = B.visitors.filter(v => v._d !== null && inR(iso(v._d)));

  // 🏍️ किस तरह की गाड़ी: बिकी (STD / DLX), ख़रीदी, स्टॉक, औसत दाम
  const fm = new Map(), at = n => { let e = fm.get(n); if (!e) fm.set(n, e = { m: n, n: 0, s: 0, d: 0, buy: 0, stock: 0, v: 0, p: 0, lo: 0, hi: 0 }); return e; };
  for (const { c } of C2) { const [n, k] = fam(c.vehicleModel), e = at(n), v = n0(c.price); e.n++; e[k]++; if (v > 20000) { e.v += v; e.p++; e.lo = e.lo ? Math.min(e.lo, v) : v; e.hi = Math.max(e.hi, v); } }
  for (const x of Bu) at(fam(x.m)[0]).buy += x.n; for (const m of B.stock?.models || []) if (m.inStock) at(fam(m.model)[0]).stock += m.inStock;
  const models = [...fm.values()].map(({ v, p, ...e }) => ({ ...e, avg: p ? r0(v / p) : 0 })).sort((a, b) => b.n - a.n || b.buy - a.buy);
  const count = (l, f) => { const m = new Map(); for (const x of l) { const k = f(x); if (k) m.set(k, (m.get(k) || 0) + 1); } return [...m].map(([k, n]) => ({ k, n })).sort((a, b) => b.n - a.n); };
  const co = s => { const w = String(s || '').toUpperCase().replace(/[^A-Z ]/g, ' ').replace(/\s+/g, ' ').trim(); return /SHRI ?RAM/.test(w) ? 'SHRIRAM' : /^CREDIT/.test(w) ? 'CREDIT WISE' : /GRAMIN/.test(w) ? 'GRAMIN BANK' : w.split(' ')[0]; }, isFin = C.isFin, clr = s => String(s || '').toUpperCase().split(/[\/,(]/)[0].replace(/[^A-Z ]/g, ' ').replace(/\s+/g, ' ').trim();

  // 🔧 कौन सी सर्विस कितनी
  const no = v => (v.n >= 1 && v.n <= 3 ? `s${v.n}` : v.n > 3 || /paid/i.test(v.t) ? 's4' : /free/i.test(v.t) ? 's1' : 'so'), svc = { s1: 0, s2: 0, s3: 0, s4: 0, so: 0 }; for (const { v } of Vi) svc[no(v)]++;
  const used = new Map(), { partKey } = require('./partStock'); for (const { x } of Ou) { const k = partKey(x.partNumber) || partKey(x.partName), e = used.get(k) || { name: x.partName || x.partNumber, no: x.partNumber || '', q: 0, v: 0 }; e.q += n0(x.quantity); e.v += n0(x.totalValue); used.set(k, e); }
  const got = new Map(); for (const { x } of In) { const k = partKey(x.code) || partKey(x.name), e = got.get(k) || { name: x.name || x.code, q: 0, v: 0 }; e.q += n0(x.qty); e.v += n0(x.total); got.set(k, e); }
  const top = (m, k, n) => [...m.values()].sort((a, b) => b[k] - a[k]).slice(0, n).map(x => ({ ...x, name: String(x.name).slice(0, 40), q: Math.round(x.q * 100) / 100, v: r0(x.v) }));

  // 📅 महीने-वार. एक महीना चुना हो तो उस तक के 12 महीने, ताकि तुलना दिखे
  const nowM = T.slice(0, 7), firsts = [cust, buy, vis, ins].flatMap(l => l.map(x => x.d.slice(0, 7))).concat(pnl.map(x => x.k)).filter(k => k >= '2020-01' && k <= nowM).sort();
  // शोरूम खुलने से पहले की इक्का-दुक्का तारीख़ (Excel में ग़लत साल) से ख़ाली महीने न बनें: गिनती वहीं से जहाँ से काम सच में शुरू है
  { const per = new Map(); for (const k of firsts) per.set(k, (per.get(k) || 0) + 1); const s = [...per].find(([, n]) => n >= 2); if (s) while (firsts.length && firsts[0] < s[0]) firsts.shift(); }
  const early = C2.filter(x => firsts[0] && x.d.slice(0, 7) < firsts[0]).map(x => ({ n: x.c.customerName || x.c.name || '', d: x.d }));
  let z = P.month || (P.r === 'all' ? nowM : [P.z.slice(0, 7), nowM].sort()[0]), a = P.r === 'all' ? firsts[0] || nowM : P.a.slice(0, 7); if (P.month) { a = z; for (let i = 0; i < 11; i++) a = prevM(a); if (firsts[0] > a) a = firsts[0] < z ? firsts[0] : z; } else if (P.r !== 'all' && firsts[0] > a) a = firsts[0];
  const mm = new Map(); for (let k = a, i = 0; k <= z && i < 180; k = nextM(k), i++) mm.set(k, { k, sold: 0, buy: 0, ew: 0, svc: 0, parts: 0, acc: 0, amt: 0, inc: 0, exp: 0, pft: null }); const put = (l, f, g) => l.forEach(x => { const e = mm.get(x.d.slice(0, 7)); if (e) e[f] += g ? n0(g(x)) : 1; });
  put(cust, 'sold'); put(buy, 'buy', x => x.n); put(vis, 'svc'); put(ins.filter(x => x.x.kind !== 'acc'), 'parts', x => x.x.total); put(ins.filter(x => x.x.kind === 'acc'), 'acc', x => x.x.total); put(bills.filter(x => x.b._t === 'service'), 'amt', x => x.b._a); put(ewDays.map(d => ({ d })), 'ew'); for (const x of pnl) { const e = mm.get(x.k); if (e) { e.pft = r0(x.pft); e.inc = r0(x.inc); e.exp = r0(x.exp); } }
  const months = [...mm.values()].map(e => ({ ...e, parts: r0(e.parts), acc: r0(e.acc), amt: r0(e.amt) }));

  const S = f => r0(sum(Pn, x => x.r[f])), fin = C2.filter(x => isFin(x.c)).length, ewCust = EB?.has ? new Map(EB.cust.map(c => [c.id, c.ew > 0])) : null, sb = sum((L?.pft?.mon || []).filter(x => inR(`${x[0]}-15`)), x => x[2]);
  return {
    range: P.r, label: P.month ? '' : P.label, month: P.month || '', live: !!P.live, today: T, at: Date.now(), miss: B.miss.filter(m => ['ग्राहक', 'बिल', 'Parts', 'Parts का आना-जाना', 'रसीदें', 'मुनाफ़ा', 'गाड़ी स्टॉक', 'रिमाइंडर', 'RTO', 'सुराना मिलान', 'EW', 'बाक़ी पैसा'].includes(m)), first: firsts[0] || nowM, years: [...new Set(firsts.map(k => +k.slice(0, 4)))], fys: [...new Set(firsts.map(k => (+k.slice(5) >= 4 ? +k.slice(0, 4) : +k.slice(0, 4) - 1)))],
    sold: { n: C2.length, amt: r0(sum(C2, x => x.c.price)), fin, cash: C2.length - fin, co: count(C2.filter(x => isFin(x.c)), x => co(x.c.financerName || x.c.financeCompany)).slice(0, 5), color: count(C2, x => clr(x.c.vehicleColor || x.c.color)).slice(0, 5) }, buy: { n: sum(Bu, x => x.n), from: buyFrom }, stock: { n: B.stock?.hasChallan ? B.stock.totals.inStock : null, aged: B.stock?.hasChallan ? sum(B.stock.models.filter(m => m.inStock && m.ageDays > 60), m => m.inStock) : 0 }, models,
    ew: EB?.has ? { n: ewDays.filter(inR).length, cars: C2.filter(x => ewCust.get(String(x.c._id))).length, wait: B.ew?.wait.length || 0 } : null,
    svc: { n: Vi.length, ...svc, bill: Bi.filter(x => x.b._t === 'service').length, amt: r0(sum(Bi.filter(x => x.b._t === 'service'), x => x.b._a)), late: B.brief?.service?.overdue || 0 },
    parts: { buy: r0(sum(In.filter(x => x.x.kind !== 'acc'), x => x.x.total)), acc: r0(sum(In.filter(x => x.x.kind === 'acc'), x => x.x.total)), q: r0(sum(In, x => x.x.qty)), used: r0(sum(Ou, x => x.x.quantity)), from: V.bySupplier(In.map(x => x.x)).map(x => ({ name: x.name, v: r0(x.amt), k: x.kind })).sort((p, q) => q.v - p.v).slice(0, 5), top: top(used, 'q', 5), got: top(got, 'v', 5) },
    pnl: Pn.length ? { real: real.length ? r0(sum(real, x => x.real)) : null, n: Pn.length, last: Pn.map(x => x.k).sort().at(-1), pft: r0(sum(Pn, x => x.pft)), inc: r0(sum(Pn, x => x.inc)), exp: r0(sum(Pn, x => x.exp)), good: Pn.filter(x => x.pft > 0).length, in: [['गाड़ी (Access)', 'access'], ['RTO', 'rto'], ['बीमा', 'ins'], ['सर्विस', 'service'], ['EW', 'ew']].map(([l, k]) => ({ l, v: S(k) })).filter(x => x.v), out: [['किराया, वेतन', 'rent'], ['दूसरे ख़र्च', 'other'], ['Parts ख़रीद', 'parts'], ['Accessories', 'accesory'], ['Gift', 'gift']].map(([l, k]) => ({ l, v: Math.abs(S(k)) })).filter(x => x.v).sort((p, q) => q.v - p.v) } : null,
    money: { rc: r0(sum(Rc, x => x.r.amount)), rcN: Rc.length, due: r0(B.due.total), dueN: B.due.rows.length }, sura: B.sura ? { stmt: r0(B.sura.stmt), z: B.sura.z, n: B.sura.n, margin: L?.pft ? r0(sb) : null } : null,
    now: { rto: B.rto.has ? B.rto.rows.length : null, pen: B.rto.rows.filter(x => x.stage === 'penalty').length, ins: B.brief?.insurance?.month ?? null, insOver: B.brief?.insurance?.overdue || 0, staff: B.staff.length, cust: B.cust.length, enq: vs.length, won: vs.filter(v => v.converted || v.stage === 'won').length },
    months, early,
  };
}
const onePage = range => { const r = /^(all|(fy)?\d{4}|\d{4}-(0[1-9]|1[0-2]))$/.test(String(range || '')) ? String(range) : 'all'; return keep(`one:${r}`, () => build(r)); };
module.exports = { onePage, fam, span };
