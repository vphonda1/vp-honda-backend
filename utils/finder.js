// ════════════════════════════════════════════════════════════════════════════
// utils/finder.js — 🔎 पूरे ऐप में किसी को भी ढूँढना 🆕   (routes/assistant.js से: /lookup, /suggest, /find)
// ════════════════════════════════════════════════════════════════════════════
// पहले खोज सिर्फ़ ग्राहक का नाम देखती थी और हर शब्द मिलना ज़रूरी था. इसलिए "दीपक अमित सिंह" (पिता का नाम साथ में)
// और "Dipak का down payment balance" ("down" किसी का नाम नहीं) पर "नहीं मिला" आता था. अब:
//   • नाम, पिता, गाँव/पता, नॉमिनी, सब शब्द देखे जाते हैं; जो शब्द किसी से न मिले वह खोज नहीं बिगाड़ता
//   • spelling: दीपक = Dipak = Deepak; mic ने "इमरत" को "अमित" सुना तो भी सबसे मिलता-जुलता ऊपर
//   • "सिंह", "कुमार" जैसे आम शब्द का वज़न कम, "दीपक" का ज़्यादा (कितने लोगों में है, उससे)
//   • साथ में: किसका कितना बाक़ी है (Payments पेज वाला ही हिसाब), ताकि पैसे वाले सवाल पर वही पहले आए
// एक बार पढ़कर 3 मिनट याद; ऐप में कुछ भी सेव होते ही ताज़ा (reminderData.keep).
// ════════════════════════════════════════════════════════════════════════════
const mongoose = require('mongoose');
const C = require('./assistantCore'), RD = require('./reminderData');
const M = n => mongoose.models[n] || null, { phone10 } = C;
const list = (m, sel, q = {}) => (M(m) ? M(m).find(q).select(sel).lean().catch(() => []) : Promise.resolve([]));
const regOf = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, ''), tidy = s => String(s || '').replace(/^\d+\s*/, '').replace(/\s+/g, ' ').trim();
const mobs = s => [...new Set(String(s || '').match(/[6-9]\d{9}/g) || [])];

// ── 1) एक शब्द: अंग्रेज़ी अक्षर, व्यंजन-ढाँचा, स्वर ───────────────────────────────
const NOISE = new Set('mr mrs ms shri sri shree smt kumari ku ji late so wo do co so/ s o'.split(' '));
// एक ही शब्द की आम अलग-अलग लिखावट
const ALIAS = Object.fromEntries([['singh', 'सिंह सिंघ सिंग सिह sinh sing sigh singhh shingh'], ['mohammad', 'mohd md mohammed muhammad mohamad मो मोहम्मद मुहम्मद'], ['kumar', 'kr kumaar'], ['choudhary', 'चौधरी chodhary chaudhari chaudhary choudhari chowdhary'], ['vishwakarma', 'vishvkarma vishkarma विश्वकर्मा'], ['devi', 'debi']].flatMap(([k, l]) => l.split(' ').map(w => [w, k])));
const words = new Map();
function word(w) {
  let x = words.get(w); if (x !== undefined) return x;
  const w1 = ALIAS[w] || String(w).replace(/ज्ञ/g, 'gy').replace(/(सिंह|सिंघ|सिंग)$/, 'singh').replace(/c(?![hk])/g, 'k'); let l = C.translit(w1).replace(/[^a-z]/g, ''); if (!l) x = null;
  else {
    l = l.replace(/ee|ii/g, 'i').replace(/oo|uu|ou/g, 'u').replace(/aa/g, 'a').replace(/w/g, 'v').replace(/ph/g, 'f').replace(/z/g, 'j').replace(/(.)\1+/g, '$1');
    let s = C.skelWord(w1); if (/^[aeiou]/.test(s)) s = `A${s.slice(1)}`;                       // अमित, इमरत, उमेश: पहला स्वर एक ही गिनो, फ़र्क़ v में दिखेगा
    x = s ? { l, s, v: l.replace(/[^aeiou]/g, '').replace(/a/g, '').replace(/e/g, 'i').replace(/o/g, 'u').replace(/(.)\1+/g, '$1') } : null;
  }
  if (words.size > 9000) words.clear(); words.set(w, x); return x;
}
const split = s => tidy(s).toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter(w => w && !/^\d+$/.test(w) && !NOISE.has(w) && !['श्री', 'श्रीमती', 'जी'].includes(w));
function lev(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let p = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { const n = [i]; for (let j = 1; j <= b.length; j++) n[j] = Math.min(p[j] + 1, n[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = n; }
  return p[b.length];
}
/** दो शब्द कितने मिलते हैं: 1 = वही, 0.85+ = spelling का फ़र्क़, 0.6 के पास = सुनने की ग़लती, 0 = अलग */
function sim(q, c, prefix) {
  if (q.l === c.l) return 1;
  if (prefix && q.l.length >= 2 && c.l.startsWith(q.l)) return 0.99;
  if (q.s === c.s) { if (q.s.length === 1) return q.l.startsWith(c.l) || c.l.startsWith(q.l) ? 0.7 : 0; return q.v === c.v ? (prefix && q.s.length === 2 ? 0.86 : 0.97) : q.s.length === 2 ? 0.6 : lev(q.v, c.v, 1) <= 1 ? 0.88 : 0.72; }
  if (q.s.length >= 2 && c.s.startsWith(q.s) && (c.v.startsWith(q.v) || !q.v)) return prefix ? 0.9 : q.l.length >= 4 || q.s.length >= 3 ? 0.76 : 0.6;
  const m = Math.min(q.s.length, c.s.length), n = Math.max(q.s.length, c.s.length);
  if (m >= 3 && lev(q.s, c.s, 1) <= 1) return q.s[0] === c.s[0] ? (q.v === c.v ? 0.68 : 0.6) : 0.5;
  if (n >= 5 && m >= 4 && lev(q.s, c.s, 2) <= 2 && q.s[0] === c.s[0]) return 0.5;
  return 0;
}

// ── 2) सारे लोग, एक बार ───────────────────────────────────────────────────────
const CUST = 'customerName name fatherName phone mobileNo address district vehicleModel variant vehicleColor color chassisNo engineNo registrationNo invoiceDate financerName financeCompany nomineeName sNo pendingAmount';
const TRK = 'customerId customerName customerPhone vehicleModel regNo type status emiAmount totalEmis pendingAmount startDate dueDate entries.amount entries.date financer notes source';
const all = () => RD.keep('finder', async () => {
  const [cust, map, sc, trk, quotes, visits, staff, old] = await Promise.all([
    list('Customer', CUST), RD.full().then(x => Object.values(x.map)).catch(() => list('ServiceData', 'regNo customerName phone vehicle pendingAmount paymentReceivedDate paymentDueDate customerId')),
    list('ServiceCustomer', 'customerName name phone vehicleModel registrationNo regNo fatherName address'), list('PaymentTracker', TRK), list('Quotation', 'customerName fatherName mobile phone address model vehicleModel status date createdAt'),
    list('Visitor', 'name phone interestedModel visitTime'), list('Staff', 'staffId name phone position', { active: { $ne: false } }), list('OldBike', 'exchangeCustName exchangeCustMob buyerName buyerMob veh regNo'),
  ]);
  const P = [], byPh = new Map(), byId = new Map(), byReg = new Map();
  const add = p => { p.n = tidy(p.n); if (!p.n) return null; p.due = 0; p.pays = []; P.push(p); for (const x of p.ph) byPh.set(x, [...(byPh.get(x) || []), p]); byId.set(`${p.k}:${p.id}`, p); if (p.reg) byReg.set(p.reg, p); return p; };
  // "सिंह", "कुमार" दोनों में हों तो वह एक ही आदमी नहीं हो जाता
  const weak = new Set(['singh', 'kumar', 'bai', 'lal', 'devi', 'mohammad', 'khan', 'meena', 'sharma', 'verma'].map(w => word(w).l)), main = s => { const l = split(s).map(word).filter(Boolean), m = l.filter(x => !weak.has(x.l)); return m.length ? m : l; };
  const alike = (a, b) => { const q = main(a), c = main(b); return !q.length || q.some(x => c.some(y => sim(x, y) >= 0.7)); };
  /** इसी मोबाइल पर इसी नाम का कोई पहले से है? */
  const same = (ph, n) => { for (const x of ph) for (const p of byPh.get(x) || []) if (alike(n, p.n)) return p; return null; };
  for (const c of cust) add({ k: 'cust', id: String(c._id), n: c.customerName || c.name, f: tidy(c.fatherName), ph: mobs(`${c.phone || ''} ${c.mobileNo || ''}`), m: c.vehicleModel || '', col: c.vehicleColor || c.color || '', reg: regOf(c.registrationNo), ch: regOf(c.chassisNo), en: regOf(c.engineNo), ad: [c.address, c.district].filter(Boolean).join(' '), nom: tidy(c.nomineeName), sNo: String(c.sNo || ''), d: C.parseD(c.invoiceDate), fin: c.financerName || c.financeCompany || '', cp: Number(c.pendingAmount) || 0 });
  for (const r of map) {
    const pend = Number(r.pendingAmount) || 0, own = (r.customerId && byId.get(`cust:${r.customerId}`)) || (r.regNo && byReg.get(regOf(r.regNo))) || null;
    const p = own || same(mobs(r.phone), r.customerName) || add({ k: 'car', id: String(r.regNo || r._id || ''), n: r.customerName, f: '', ph: mobs(r.phone), m: r.vehicle || '', col: '', reg: /^[A-Z]{2}\d/.test(regOf(r.regNo)) ? regOf(r.regNo) : '', ch: '', en: '', ad: '', nom: '', sNo: '', d: null, fin: '' });
    if (p && !p.reg && /^[A-Z]{2}\d/.test(regOf(r.regNo))) { p.reg = regOf(r.regNo); byReg.set(p.reg, p); }
    if (p && pend > 0 && !r.paymentReceivedDate) p.sd = { id: String(r.regNo), left: Math.round(pend), due: r.paymentDueDate || '' };
  }
  for (const s of sc) { const ph = mobs(s.phone); if (!same(ph, s.customerName || s.name)) add({ k: 'sc', id: String(s._id), n: s.customerName || s.name, f: tidy(s.fatherName), ph, m: s.vehicleModel || '', col: '', reg: regOf(s.registrationNo || s.regNo), ch: '', en: '', ad: s.address || '', nom: '', sNo: '', d: null, fin: '' }); }
  for (const t of trk) {
    const ph = mobs(t.customerPhone), d = C.trackerDue(t), left = t.status === 'completed' ? 0 : Math.round(d.remaining);
    const p = byId.get(`cust:${t.customerId}`) || same(ph, t.customerName) || (t.regNo && byReg.get(regOf(t.regNo))) || add({ k: 'pt', id: String(t._id), n: t.customerName, f: '', ph, m: t.vehicleModel || '', col: '', reg: regOf(t.regNo), ch: '', en: '', ad: '', nom: '', sNo: '', d: null, fin: '' });
    if (!p) continue; if (t.customerName && !alike(t.customerName, `${p.n} ${p.al || ''}`)) p.al = `${p.al ? `${p.al}, ` : ''}${tidy(t.customerName)}`;      // खाते में दूसरा नाम लिखा है (घर का कोई और): उस नाम से भी मिले
    if (left > 0) p.due += left; p.pays.push({ id: String(t._id), left, paid: Math.round(d.paid) });
  }
  for (const p of P) { if (p.sd && !p.pays.some(x => x.left > 0)) { p.due += p.sd.left; p.pays.push({ id: p.sd.id, left: p.sd.left, paid: 0, sd: 1 }); } else if (p.cp > 0 && !p.pays.length) p.due += p.cp; }
  for (const q of quotes) { const ph = mobs(q.mobile || q.phone), p = same(ph, q.customerName); if (p) p.quote = 1; else add({ k: 'quote', id: String(q._id), n: q.customerName, f: tidy(q.fatherName), ph, m: q.model || q.vehicleModel || '', col: '', reg: '', ch: '', en: '', ad: q.address || '', nom: '', sNo: '', d: null, fin: '', quote: 1 }); }
  for (const v of visits) { const ph = mobs(v.phone); if (!same(ph, v.name)) add({ k: 'visit', id: String(v._id), n: v.name, f: '', ph, m: v.interestedModel || '', col: '', reg: '', ch: '', en: '', ad: '', nom: '', sNo: '', d: null, fin: '' }); }
  for (const s of staff) add({ k: 'staff', id: String(s.staffId ?? s._id), n: s.name, f: '', ph: mobs(s.phone), m: s.position || 'स्टाफ़', col: '', reg: '', ch: '', en: '', ad: '', nom: '', sNo: '', d: null, fin: '' });
  for (const o of old) for (const [n, m] of [[o.exchangeCustName, o.exchangeCustMob], [o.buyerName, o.buyerMob]]) { const ph = mobs(m); if (n && !same(ph, n)) add({ k: 'old', id: String(o._id), n, f: '', ph, m: o.veh || 'पुरानी गाड़ी', col: '', reg: regOf(o.regNo), ch: '', en: '', ad: '', nom: '', sNo: '', d: null, fin: '' }); }
  // हर शब्द की एक id; किस-किस के नाम, पिता, पते में है
  const V = [], at = new Map(), id = w => { const x = word(w); if (!x) return -1; const k = `${x.l}`; let i = at.get(k); if (i === undefined) { i = V.length; at.set(k, i); V.push({ ...x, df: 0 }); } return i; };
  const ids = (s, join) => { const l = split(s).map(id).filter(i => i >= 0), raw = split(s); if (join) for (let i = 0; i + 1 < raw.length && i < 3; i++) l.push(id(raw[i] + raw[i + 1])); return l.filter(i => i >= 0); };
  for (const p of P) { p.N = [...ids(p.n, true), ...(p.al ? ids(p.al, true) : [])]; p.H = [p.N[0], ...(p.al ? ids(p.al).slice(0, 1) : [])].filter(i => i !== undefined); p.F = ids(p.f, true); p.A = ids(p.ad); p.O = ids(p.nom); for (const i of new Set([...p.N, ...p.F])) V[i].df++; }
  return { P, V, byId, n: P.length };
});

// ── 3) नाम से खोज ──────────────────────────────────────────────────────────────
const EDGE = 0.13;      // सबसे अच्छे से इतना ही कम हो तो भी साथ दिखाओ
/** → { hits:[{p, s, sure, how}], used:[शब्द], extra:[जो किसी से न मिले] } */
async function byName(text, { prefix = false } = {}) {
  const D = await all(), raw = split(text).slice(0, 8); if (!raw.length) return { hits: [], used: [], extra: [] };
  const run = (toks, must = -1) => {
    const Q = toks.map((w, i) => { const x = word(w); if (!x) return null; const m = new Map(); let best = 0, idf = 0; D.V.forEach((v, k) => { const s = sim(x, v, prefix && i === toks.length - 1); if (s > 0) { m.set(k, s); if (s > best) best = s; if (s >= 0.88) idf = Math.max(idf, v.df); } }); return { w, x, m, best, df: idf }; }).filter(Boolean);
    const known = Q.filter(q => q.best >= 0.7); if (!known.length || (must >= 0 && !(Q.find(q => q.w === toks[must])?.best >= 0.9))) return { hits: [], used: [], extra: toks };
    for (const q of Q) q.k = q.best < 0.7 ? 0.25 : q.df ? Math.max(0.35, Math.log((D.n + 1) / (q.df + 0.5))) : 1.6;
    const sum = Q.reduce((t, q) => t + q.k, 0), hits = [];
    for (const p of D.P) {
      let t = 0, own = 0, weak = 0; const took = new Set(), how = [];
      for (const q of Q) {
        let b = 0, bk = -1, f = '';
        for (const [set, w, n] of [[p.N, 1, 'n'], [p.F, 0.96, 'f'], [p.O, 0.6, 'o'], [p.A, 0.6, 'a']]) for (const k of set) { const s = (q.m.get(k) || 0) * w; if (s > b && !took.has(`${n}${k}`)) { b = s; bk = k; f = n; } }
        if (b < 0.3) { if (q.best >= 0.7) weak++; continue; }
        took.add(`${f}${bk}`); t += q.k * b; if (f === 'n') own++; if (b < 0.7 * (f === 'n' ? 1 : f === 'f' ? 0.96 : 0.6)) weak++; how.push({ w: q.w, f, s: q.m.get(bk) || 0 });
      }
      if (!t) continue; let s = t / sum; if (!own) s *= 0.72; else if (how[0]?.f === 'n' && p.H.some(i => (Q[0].m.get(i) || 0) >= 0.7)) s += 0.03;
      if (s >= 0.3) hits.push({ p, s, sure: !weak && own > 0, how });
    }
    hits.sort((a, b) => b.s - a.s || (b.p.k === 'staff') - (a.p.k === 'staff') || (b.p.due > 0) - (a.p.due > 0) || (b.p.d || 0) - (a.p.d || 0)); return { hits, used: known.map(q => q.w), extra: Q.filter(q => q.best < 0.7).map(q => q.w) };
  };
  let out = run(raw);
  for (let i = 0; i + 1 < raw.length && raw.length <= 5; i++) { const o = run([...raw.slice(0, i), raw[i] + raw[i + 1], ...raw.slice(i + 2)], i); if (o.hits[0] && o.hits[0].s > (out.hits[0]?.s || 0) + 0.05) out = o; }      // "कुल दीप" = KULDEEP
  return out;
}
/** अंकों से: मोबाइल, गाड़ी नंबर, चेसिस, इंजन का आख़िरी हिस्सा, या SMH नंबर */
async function byDigits(d, typing) {
  const D = await all(), x = String(d || '').replace(/\D/g, ''); if (x.length < 3) return [];
  const t = x.length > 10 ? x.slice(-10) : x, full = [], part = [];
  for (const p of D.P) { if (p.ph.some(z => z.endsWith(t)) || (t.length <= 6 && (p.reg.endsWith(t) || p.ch.endsWith(t) || p.en.endsWith(t)))) full.push({ p, s: 1, sure: true, how: [] }); else if (t.length >= (typing ? 4 : 5) && p.ph.some(z => (typing ? z.startsWith(t) || z.includes(t) : z.includes(t)))) part.push({ p, s: 0.8, sure: false, how: [] }); }
  return full.length ? full : part;
}
/** बिक्री नंबर: SMH/25-26 067 → 67 */
async function bySno(n) { const D = await all(), k = Number(n); return !(k > 0) ? [] : D.P.filter(p => Number((p.sNo.match(/(\d+)\s*$/) || [])[1]) === k).map(p => ({ p, s: 1, sure: true, how: [] })); }
async function byReg(r) { const D = await all(), k = regOf(r); return k.length < 4 ? [] : D.P.filter(p => p.reg && (p.reg === k || (k.length >= 5 && p.reg.includes(k)))).map(p => ({ p, s: 1, sure: true, how: [] })); }
/** गाँव / शहर का नाम → वहाँ के ग्राहक */
async function byPlace(text) {
  const D = await all(), q = split(text).map(word).filter(Boolean); if (!q.length) return [];
  const ok = q.map(x => new Set(D.V.map((v, i) => [sim(x, v), i]).filter(z => z[0] >= 0.76).map(z => z[1]))); return D.P.filter(p => p.k === 'cust' && ok.every(s => p.A.some(i => s.has(i))));
}
/** सबसे अच्छे कौन: एक ही साफ़ हो तो एक, वरना सब मिलते-जुलते. money: पैसे वाला सवाल हो और उनमें एक का ही बाक़ी हो तो वही */
function choose(hits, money) {
  if (!hits.length) return { one: null, list: [] };
  const top = hits[0].s, l = hits.filter(h => h.s >= Math.max(0.42, top - EDGE)); if (!l.length) return { one: null, list: [] };
  const owe = l.filter(h => h.p.due > 0); if (l.length > 1 && money && owe.length === 1 && l.length <= 12) return { one: owe[0], list: [owe[0], ...l.filter(h => h !== owe[0])] };
  if (money) l.sort((a, b) => (b.p.due > 0) - (a.p.due > 0) || b.s - a.s);
  // अगले नज़दीकी (नाम वही, पिता अलग) भी साथ रखो, ताकि ग़लत आदमी खुले तो एक दबाकर सही मिल जाए
  return { one: l.length === 1 ? l[0] : null, list: l.length === 1 ? [l[0], ...hits.filter(h => h !== l[0] && h.s >= 0.42 && h.how.some(x => x.f === 'n' && x.s >= 0.85)).slice(0, 6)] : l };
}
const KIND = { car: 'सर्विस वाले', sc: 'सर्विस वाले', pt: 'Payments में', quote: 'Quotation वाले', visit: 'Showroom आए थे', staff: 'स्टाफ़', old: 'पुरानी गाड़ी' };
/** सूची की एक पंक्ति. money=false → बाक़ी पैसा नहीं दिखता */
const TO = p => (p.k === 'cust' || p.k === 'sc' ? `/customer-profile/${p.id}` : p.k === 'car' ? `/customer-profile/car-${encodeURIComponent(p.id)}` : p.k === 'pt' ? `/payments?q=${encodeURIComponent(p.ph[0] || p.n)}` : { staff: '/staff-management', quote: '/quotation', visit: '/visitors', old: '/customers?tab=oldBikes' }[p.k] || '');
const show = (h, money) => { const p = h.p || h; return { to: TO(p), pick: `${p.k}:${p.id}`, name: p.n, sub: [KIND[p.k] || '', p.al && `खाते में: ${p.al}`, p.f && `पिता: ${p.f}`, [p.m, p.col].filter(Boolean).join(' '), p.reg || (p.ch && `चेसिस ${p.ch.slice(-5)}`)].filter(Boolean).join(' · '), phoneMasked: C.maskPhone(p.ph[0]), ...(money && p.due > 0 ? { right: `${C.rs(p.due)} बाक़ी` } : {}) }; };
/** पूछे नाम का हर शब्द इस नाम में है? (वेतन के खाते: "Sadaram" को "Sharma" न समझे) */
const like = (q, name) => { const a = split(q).map(word).filter(Boolean), b = split(name).map(word).filter(Boolean); return a.length > 0 && a.every(x => b.some(y => sim(x, y) >= 0.7)); };
module.exports = { like, all, byName, byDigits, bySno, byReg, byPlace, choose, show, split, word, sim, regOf, KIND };
