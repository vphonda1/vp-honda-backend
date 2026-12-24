// ════════════════════════════════════════════════════════════════════════════
// utils/ewBook.js — 🛡️ EW की किताब: कौन सी policy किस ग्राहक की 🆕
// ════════════════════════════════════════════════════════════════════════════
// तीन जगह का हिसाब एक करता है:  Excel की "EW 25" sheet  ·  सुराना का Statement  ·  ग्राहक जिनसे EW का पैसा लिया (cost_detl का "1 EW")
//   st 'hand' आपने तय किया · 'name' नाम से पक्का मिला · 'sug' सुझाव (तारीख़ के क्रम से, या नाम थोड़ा अलग) · 'twin' एक ग्राहक पर दूसरी policy · 'none' कोई नहीं मिला
// सुझाव कैसे: policy गाड़ी बिकने के कुछ दिन बाद एक साथ कई आती हैं. जिनसे EW लिया और policy नहीं मिली, उन्हें बिक्री के क्रम से उसी समय की ख़ाली policy पर रखते हैं.
//   एक ही दिन की कई policy में कौन सा नंबर किसका है यह काग़ज़ देखकर ही पक्का होता है, इसलिए सुझाव को ऐप ख़ुद पक्का नहीं करता.
// ════════════════════════════════════════════════════════════════════════════
const mongoose = require('mongoose');
const dn = s => Date.parse(`${s}T00:00:00Z`) / 864e5, isDay = s => /^\d{4}-\d\d-\d\d$/.test(s || ''), r2 = v => Math.round(v * 100) / 100, ab = Math.abs;
/** voucher की पहचान: आख़िरी 10 अक्षर */
const keyOf = no => String(no || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(-10);
/** "SALES  SPARE PARTS & RAJENDRA SINGH 5642" → "RAJENDRA SINGH 5642" */
const cleanName = s => String(s || '').toUpperCase().replace(/SALES\s+SPARE\s+PARTS/g, ' ').replace(/\bMP\d+[A-Z]\d+\b/g, ' ').replace(/\b(CH|FR|FRAME|CHASSIS|MR)\s*\.?\s*(NO)?\s*[-:.]*\s*[A-Z]?\d{4,}\b/g, ' ').replace(/\s+/g, ' ').replace(/^[\s,&-]+|[\s,&-]+$/g, '');
const words = s => cleanName(s).replace(/\b(S|D|W)\s*\/?\s*O\b.*$/, ' ').replace(/(FRAME|CHASSIS)\s*(NO)?.*$/, ' ').replace(/\b(MR|MRS|SMT|SHRI|KU|MOHD|MOHAMMAD|MOHAMMED|MO)\b\.?(?=\s+[A-Z])/g, ' ').replace(/[^A-Z ]/g, ' ').split(/\s+/).filter(w => w.length > 1);
const father = s => (/\b(?:S|D|W)\s*\/?\s*O\b\s*(.+)$/.exec(cleanName(s)) || [])[1] || '';
function lev(a, b) { if (ab(a.length - b.length) > 2) return 9; let p = Array.from({ length: b.length + 1 }, (_, i) => i); for (let i = 1; i <= a.length; i++) { const q = [i]; for (let j = 1; j <= b.length; j++) q.push(Math.min(p[j] + 1, q[j - 1] + 1, p[j - 1] + (a[i - 1] !== b[j - 1] ? 1 : 0))); p = q; } return p[b.length]; }
/* आवाज़ से: RANJEET = RANJIT, RAGHUVER = RAGHUVEER */
const sound = w => w.replace(/EE|II|Y$|I$/g, 'I').replace(/OO|U/g, 'U').replace(/PH/g, 'F').replace(/SH/g, 'S').replace(/W/g, 'V').replace(/([A-Z])\1/g, '$1').replace(/A(?=[A-Z])/g, '').replace(/E/g, 'I');
const same = (x, y) => (x === y ? 1 : sound(x) === sound(y) && x.length > 3 ? .9 : x.length > 3 && y.length > 3 && lev(x, y) <= 1 ? .8 : x.length > 4 && y.length > 4 && (lev(x, y) <= 2 || (x.slice(0, 6) === y.slice(0, 6) && x.length > 6)) ? .6 : 0);
/** 0 = अलग नाम … 2 = पूरा वही */
function score(a, b) {
  if (!a.length || !b.length) return 0; const x = a.join(''), y = b.join(''); if (x === y) return 2; const f = same(a[0], b[0]);
  if (!f) return (x.length > 6 && lev(x, y) <= 2) || (ab(x.length - y.length) > 2 && (x.length > 6 && y.startsWith(x) || y.length > 6 && x.startsWith(y))) ? 1.6 : 0;
  if (a.length > 1 && b.length > 1) { let s = 0; for (const p of a.slice(1)) for (const q of b.slice(1)) s = Math.max(s, same(p, q)); return s ? f + s : .3; }
  return f + .3;
}

/** pols: EwPolicy, cust: [{ id, n, f, d, m, ch, ph, ew }], to = Statement कब तक का */
function build(pols, cust, { to = '' } = {}) {
  const P = pols.filter(p => p.v !== '_meta').map(p => ({ id: String(p._id), v: p.v, no: p.no, d: p.sD || p.xD || p.d, amt: p.inS ? p.sAmt : p.xAmt || p.amt, xName: cleanName(p.xName).replace(/\s*\?+\s*$/, ''), raw: p.xName || '', q: /\?\s*$/.test(p.xName || ''), sName: cleanName(p.sName), sRaw: p.sName, inX: !!p.inX, inS: !!p.inS, row: p.xRow || 0, xD: p.xD, sD: p.sD, xAmt: p.xAmt, sAmt: p.sAmt, custId: p.custId || '', how: p.how || '', by: p.by || '', at: p.at || '', st: '', c: null, err: [] }));
  // sheet में एक ही voucher दो बार: जिसकी तारीख़ Statement से मिले वह सही, दूसरी असल में Statement वाली कौन सी है
  for (const p of P.filter(x => /#/.test(x.v) || P.some(y => y !== x && y.v.startsWith(`${x.v}#`)))) { const base = p.v.replace(/#.*/, ''), grp = P.filter(x => x.v.replace(/#.*/, '') === base && x.inX); if (grp.length < 2 || grp[0] !== p) continue; const main = grp.find(x => x.inS) || grp[0], right = main.inS ? grp.find(x => ab(dn(x.xD) - dn(main.sD)) < 1) || main : main; if (right !== main) { [['xName', 0], ['raw', 0], ['q', 0], ['row', 0], ['xD', 0], ['xAmt', 0]].forEach(([k]) => { const t = main[k]; main[k] = right[k]; right[k] = t; }); }
    for (const x of grp) { if (x === main) continue; const o = P.find(y => y.inS && !y.inX && ab(dn(y.sD) - dn(x.xD)) <= 1 && ab(y.sAmt - x.xAmt) < 1); if (o) { Object.assign(o, { inX: true, row: x.row, xD: x.xD, xAmt: x.xAmt, xName: '', raw: '' }); o.err.push(`sheet की पंक्ति ${x.row} में ऊपर-नीचे वाली entry का ही नंबर और नाम (${x.no}, ${x.xName || 'ख़ाली'}) लिख गया है. सही नंबर ${o.no}${o.sName ? `, नाम ${o.sName}` : ''}`); x.gone = true; } else x.err.push(`sheet में यह voucher ${base} दो बार लिखा है (पंक्ति ${main.row} और ${x.row})`); } }
  const list = P.filter(p => !p.gone).sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : a.v < b.v ? -1 : 1)), real = list.filter(p => p.amt > 10), byId = new Map(cust.map(c => [c.id, c])), used = new Map();
  list.filter(p => p.amt <= 10).forEach(p => { p.st = 'zero'; });
  const med = d => { const l = real.filter(x => ab(dn(x.d) - dn(d)) <= 150).map(x => x.amt).sort((a, b) => a - b); return l[l.length >> 1] || 0; }; real.forEach(p => { p.plan = p.amt > med(p.d) * 1.2 ? 3 : 1; });      // 3+3 साल वाली महँगी होती है (₹897 / ₹694)
  const both = new Set(real.filter(p => p.how === 'both').map(p => p.custId)), cap = c => (c.ew >= 1250 || both.has(c.id) ? 2 : 1), full = c => (used.get(c.id)?.length || 0) >= cap(c), first = c => used.get(c.id)?.[0], put = (p, c, st, why) => { p.c = c; p.st = st; p.why = why || ''; used.set(c.id, [...(used.get(c.id) || []), p]); };      // ₹1,388.94 = एक ग्राहक की दो EW
  for (const p of real) if (p.custId && byId.has(p.custId)) { const c = byId.get(p.custId); if (full(c) && p.how !== 'both') { p.c = c; p.st = 'twin'; p.of = first(c); p.mine = true; } else put(p, c, 'hand'); }
  const W = new Map(cust.map(c => [c.id, words(c.n)])), Wf = new Map(cust.map(c => [c.id, words(c.f)])), pairs = [];
  for (const p of real) { if (p.st) continue; const names = [p.xName, p.sName].filter(Boolean); if (!names.length) continue; p.pw = names.map(words); const fr = [...String(p.sRaw || '').matchAll(/\d{5,7}/g)].map(m => m[0].slice(-6)), dg = names.map(n => (/(\d{4,6})\s*$/.exec(n) || [])[1]).find(Boolean), fa = names.map(father).find(Boolean), fw = fa ? words(fa) : [];
    for (const c of cust) { if (!isDay(c.d)) continue; const g = dn(p.d) - dn(c.d); if (g < -20 || g > 120) continue; const ck = String(c.ch).replace(/\D/g, ''), hit = fr.length && fr.some(k => ck.endsWith(k)); let s = Math.max(...p.pw.map(w => score(w, W.get(c.id)))); if (hit) s += 2; if (!s) continue; if (dg && (ck.endsWith(dg) || String(c.ph).endsWith(dg))) s += 1; if (fw.length && Wf.get(c.id).length && score(fw.slice(0, 1), Wf.get(c.id).slice(0, 1)) >= .6) s += .5; pairs.push({ p, c, s: s + (c.ew > 0 ? .25 : 0), raw: s, g: ab(g) + (g < 0 ? 5 : 0) }); } }
  pairs.sort((a, b) => b.s - a.s || a.g - b.g);
  for (const x of pairs) if (!x.p.st && !full(x.c) && x.raw >= 1.55) put(x.p, x.c, 'name');
  for (const x of pairs) if (!x.p.st && !full(x.c) && x.raw >= 1.05 && x.c.ew > 0) put(x.p, x.c, x.g <= 45 && pairs.filter(y => y.p === x.p && y !== x && !full(y.c) && y.raw >= 1.05).length === 0 ? 'name' : 'sug', 'नाम थोड़ा अलग लिखा है');
  for (const p of real) { if (p.st || !p.pw) continue; const t = pairs.filter(x => x.p === p && first(x.c) && (x.raw >= 1.05 || (x.g <= 25 && p.pw.some(w => w[0]?.length >= 5 && w[0] === W.get(x.c.id)[0]) && ab(dn(first(x.c).d) - dn(p.d)) <= 25))).sort((a, b) => b.raw - a.raw || a.g - b.g)[0]; if (t && ab(dn(first(t.c).d) - dn(p.d)) <= 60) { p.st = 'twin'; p.c = t.c; p.of = first(t.c); } }
  for (const p of real) { if (p.st || !p.pw) continue; const c = cust.filter(x => x.ew > 0 && !full(x) && isDay(x.d) && ab(dn(p.d) - dn(x.d)) <= 75 && p.pw.some(w => w.length > 1 && score(w, W.get(x.id)) >= 1.8)).sort((a, b) => ab(dn(a.d) - dn(p.d)) - ab(dn(b.d) - dn(p.d)))[0]; if (c) put(p, c, 'sug', 'नाम वही है, पर बिक्री की तारीख़ policy से मेल नहीं खाती'); }
  real.forEach(p => { if (p.q && p.st === 'name' && !p.sName) { p.st = 'sug'; p.why = 'sheet में नाम के आगे ? लगा है'; } });      // ऐप से sheet में ले जाया गया सुझाव, पक्का नहीं हुआ था
  // ख़ाली policy: बिक्री के क्रम से
  const free = cust.filter(c => c.ew > 0 && !full(c) && !used.has(c.id) && isDay(c.d)).sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : (a.sn || 0) - (b.sn || 0))), blank = real.filter(p => !p.st && !(p.pw && p.pw.some(w => w.length)));
  for (const p of blank) { const i = free.findIndex(c => dn(c.d) <= dn(p.d) + 3 && dn(p.d) - dn(c.d) <= 60); if (i >= 0) { const c = free.splice(i, 1)[0]; put(p, c, 'sug', 'बिक्री के क्रम से'); } }
  real.forEach(p => { if (!p.st) p.st = 'none'; });
  const twins = real.filter(p => p.st === 'twin').map(p => { const o = p.of, x = p.c, cheap = !(x.ew >= 850); return p.plan !== o.plan ? (cheap === (p.plan === 1) ? [p, o] : [o, p]) : p.d <= o.d ? [p, o] : [o, p]; });      // [सही, दोहरी]: जितने का पैसा लिया वही सही; दोनों एक जैसी हों तो बाद वाली दोहरी
  const wait = cust.filter(c => c.ew > 0 && !used.has(c.id)).sort((a, b) => (a.d < b.d ? -1 : 1)), noEw = real.filter(p => ['name', 'hand'].includes(p.st) && !(p.c.ew > 0));

  // ── सुराना के Statement से: एक-एक voucher ──
  for (const p of list) { p.cmp = p.inX && p.inS ? (ab(p.xAmt - p.sAmt) > 1 ? 'amt' : p.xD && p.xD !== p.sD ? 'date' : 'ok') : p.inX ? (!to ? '' : p.xD > to ? 'later' : 'noS') : 'noX'; if (p.inX && p.inS && p.xName && p.sName) { const a = words(p.xName), b = words(p.sName); if (a.some(w => w.length > 3) && b.some(w => w.length > 3) && score(a, b) < 1 && !(p.c && score(a, W.get(p.c.id)) >= 1 && score(b, W.get(p.c.id)) >= 1)) p.nameOff = true; } }
  // ── महीने-वार ──
  const mm = {}, at = m => (mm[m] ||= { m, x: 0, s: 0, amt: 0, c: 0, blank: 0, wait: 0 });
  real.forEach(p => { const m = at(p.d.slice(0, 7)); m.amt += p.amt; if (p.inX) m.x++; if (p.inS) m.s++; if (p.st === 'sug' || p.st === 'none') m.blank++; }); cust.forEach(c => { if (c.ew > 0 && isDay(c.d)) at(c.d.slice(0, 7)).c++; }); wait.forEach(c => isDay(c.d) && at(c.d.slice(0, 7)).wait++);
  return { list, real, twins, wait, noEw, months: Object.values(mm).sort((a, b) => (a.m < b.m ? -1 : 1)).map(x => ({ ...x, amt: r2(x.amt) })) };
}
/** policy कब तक: 3 साल कंपनी की + 1 या 3 साल EW */
const until = (c, plan) => { if (!isDay(c?.d)) return ''; return `${+c.d.slice(0, 4) + 3 + (plan === 3 ? 3 : 1)}${c.d.slice(4)}`; };

const EwPolicy = () => require('../models/EwPolicy');
async function load() {
  const { keep } = require('./reminderData');
  return keep('ew:book', async () => {
    const Customer = require('../models/Customer'), [pols, cust] = await Promise.all([EwPolicy().find({}).lean(), Customer.find({}).select('customerName name fatherName invoiceDate vehicleModel chassisNo registrationNo phone mobileNo ew sNo').lean()]);
    const meta = pols.find(p => p.v === '_meta')?.meta || {}, day = v => String(v || '').slice(0, 10);
    const cs = cust.map(c => ({ id: String(c._id), n: String(c.customerName || c.name || '').trim(), f: c.fatherName || '', d: isDay(day(c.invoiceDate)) ? day(c.invoiceDate) : '', m: c.vehicleModel || '', ch: String(c.chassisNo || ''), reg: c.registrationNo || '', ph: (String(c.phone || c.mobileNo || '').match(/[6-9]\d{9}/) || [''])[0], ew: Number(c.ew) || 0, sn: Number(c.sNo) || 0 }));
    return { ...build(pols, cs, { to: meta.to || '' }), cust: cs, meta, has: pols.some(p => p.v !== '_meta') };
  });
}
/** एक ग्राहक की EW (ग्राहक का पन्ना) */
async function ofCustomer(id) {
  const B = await load(), c = B.cust.find(x => x.id === String(id)); if (!c || !B.has) return null;
  const l = B.real.filter(p => p.c?.id === c.id).map(p => ({ no: p.no, d: p.d, plan: p.plan, st: p.st, till: until(c, p.plan) }));
  return l.length || c.ew > 0 ? { paid: c.ew > 0, amt: c.ew, list: l, days: c.d ? Math.round(Date.now() / 864e5 - dn(c.d)) : 0 } : null;
}
module.exports = { build, load, ofCustomer, until, keyOf, cleanName, score, words };
