// ════════════════════════════════════════════════════════════════════════════
// utils/ownerBook.js — 💼 मालिक का पूरा हिसाब, महीने-वार: VP Honda + MD Automobile + फ़ाइनेंस − लोन, OD का ब्याज 🆕
// ════════════════════════════════════════════════════════════════════════════
//   build(fy)    अप्रैल fy से मार्च fy+1 का हर महीना, लोन, पेंशन, और क्या भरना बाक़ी है → pages/OwnerBookPage.jsx
//   forYear(fy)  वही, साल के जोड़ में → साल की ITR (routes/caReport.js)
//   plan(loan)   किस्त में कितना ब्याज, कितना मूलधन. ब्याज ख़र्च है; मूलधन अपना ही उधार चुकाना है, ख़र्च नहीं
//   pull(app)    MD Automobile / फ़ाइनेंस ऐप से महीने के जोड़ (वहाँ utils/ownerLink.js जवाब देता है)
//   morning()    एक दिन पहले किस्त की याद, और महीने की शुरुआत में पिछले महीने का हिसाब: सिर्फ़ मालिक के फ़ोन पर
// VP Honda का मुनाफ़ा utils/trueProfit.js वाला ही ("रोज़ की दुकान"); घर का ख़र्च और एक बार का सामान अलग पंक्ति में.
// OD का ब्याज: "साल की ITR" में डाला स्टेटमेंट उस महीने का हो तो उसी से, नहीं तो अंदाज़ा (src 'est').
// ════════════════════════════════════════════════════════════════════════════
const Book = require('../models/OwnerBook');
const APPS = { md: 'MD Automobile', fin: 'फ़ाइनेंस' }, USE = { biz: 'धंधे का', home: 'घर का', me: 'पर्सनल' };
const n0 = v => Number(v) || 0, r2 = v => Math.round(n0(v) * 100) / 100, r0 = v => Math.round(n0(v)), p2 = v => String(v).padStart(2, '0'), sum = (l, f) => r2(l.reduce((t, x) => t + n0(f(x)), 0));
const isM = v => /^20\d\d-(0[1-9]|1[0-2])$/.test(String(v || '')), isD = v => /^20\d\d-\d\d-\d\d$/.test(String(v || '')) && !Number.isNaN(Date.parse(v)), ix = m => +m.slice(0, 4) * 12 + +m.slice(5, 7) - 1, mon = i => `${Math.floor(i / 12)}-${p2(i % 12 + 1)}`;
const fail = (http, m) => Object.assign(new Error(m), { http }), ist = (now = Date.now()) => new Date(now + 330 * 60000).toISOString(), fyOf = d => (+d.slice(5, 7) >= 4 ? +d.slice(0, 4) : +d.slice(0, 4) - 1);
const inr = v => `₹${Math.abs(r0(v)).toLocaleString('en-IN')}`, ML = ['जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर'], monL = m => `${ML[+m.slice(5, 7) - 1]} ${m.slice(0, 4)}`;
/** महीने में वह तारीख़ न हो (31 जून) तो आख़िरी दिन */
const dayIn = (m, d) => `${m}-${p2(Math.min(n0(d) || 1, new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).getUTCDate()))}`;

// ── 🏦 लोन ───────────────────────────────────────────────────────────────────
/** from से to तक हर महीने की किस्त: { emi, int, prin, left }. बाक़ी मूलधन जिस दिन का लिखा है वहाँ से आगे भी, पीछे भी */
function plan(l, from, to) {
  const out = new Map(), r = n0(l.rate) / 1200, e = n0(l.emi), a = ix(from), z = ix(to), s = isM(l.from) ? ix(l.from) : -Infinity, stop = isM(l.end) ? ix(l.end) : Infinity; if (!(e > 0)) return out;
  const put = (i, v) => { if (i >= a && i <= z && i >= s && i <= stop) out.set(mon(i), v); }; let b = null, x = 0;
  if (n0(l.left) > 0 && isD(l.at)) { b = ix(l.at) - (+l.at.slice(8, 10) >= (n0(l.day) || 1) ? 0 : 1); x = n0(l.left); } else if (n0(l.amt) > 0 && isM(l.from)) { b = ix(l.from) - 1; x = n0(l.amt); }
  if (b === null) { for (let i = a; i <= z; i++) put(i, { emi: e, int: 0, prin: e, left: null }); return out; }
  for (let i = b, y = x; i >= a; i--) { const was = (y + e) / (1 + r), int = was * r; put(i, { emi: e, int, prin: e - int, left: y }); y = was; }
  for (let i = b + 1, y = x; i <= z && y > 0.5; i++) { const int = y * r, prin = Math.min(y, e - int); if (prin <= 0) { put(i, { emi: e, int: e, prin: 0, left: y, bad: 1 }); continue; } y -= prin; put(i, { emi: int + prin, int, prin, left: y }); }
  return out;
}
/** कितनी किस्त और बाक़ी */
const restOf = (x, e, r) => (!(x > 0.5) ? 0 : !(e > 0) || e <= x * r ? null : r === 0 ? Math.ceil(x / e - 1e-6) : Math.ceil(-Math.log(1 - x * r / e) / Math.log(1 + r) - 1e-6));
/** आज की हालत: कितना बाक़ी, अगली किस्त कब, कब पूरा होगा */
function nowOf(l, today) {
  const cur = today.slice(0, 7), off = isM(l.end) && l.end < cur; if (l.k === 'od') return { left: n0(l.left), next: null, off };
  const P = plan(l, mon(ix(cur) - 1), cur), paid = today >= dayIn(cur, l.day), x = P.get(paid ? cur : mon(ix(cur) - 1))?.left, left = off ? 0 : x === undefined || x === null ? (n0(l.left) || null) : r2(x), r = n0(l.rate) / 1200, rest = left === null ? null : restOf(left, n0(l.emi), r), nm = paid ? mon(ix(cur) + 1) : cur;
  return { left, rest, over: rest ? mon(ix(nm) + rest - 1) : null, next: off || rest === 0 ? null : dayIn(nm, l.day), off, bad: left !== null && n0(l.emi) > 0 && r > 0 && n0(l.emi) <= left * r };
}

// ── 🏦 बैंक स्टेटमेंट से ब्याज, charge और पेंशन (utils/bankMatch.js का छोटा रूप: दिन.रक़म.किस्म) ──
const D0 = Date.UTC(2024, 0, 1), idOf = (acc, name) => { if (acc) return String(acc); let h = 7; for (const c of String(name)) h = (h * 31 + c.charCodeAt(0)) % 9973; return String(h).padStart(4, '0'); };
function banksOf(docs) {
  const man = docs.find(d => d.kind === 'itr')?.data?.acType || {}, by = new Map();
  for (const d of docs) { const x = d.data || {}; if (d.kind !== 'bank' || !x.tx) continue; const id = idOf(x.acc, d.name), b = by.get(id) || { id, type: man[id] || '', bank: '', span: [], m: new Map() }; b.type ||= x.type || ''; b.bank ||= x.bank || ''; b.span.push([String(x.from).slice(0, 7), String(x.to).slice(0, 7)]);
    for (const t of String(x.tx).split(';')) { const [n, a, k] = t.split('.'); if (!a || !/^[igp]/.test(k || '')) continue; const m = new Date(D0 + parseInt(n, 36) * 864e5).toISOString().slice(0, 7), v = parseInt(a, 36) / 100, g = b.m.get(m) || { int: 0, chg: 0, pen: 0 }; if (k[0] === 'p') g.pen += Math.max(0, v); else g[k[0] === 'i' ? 'int' : 'chg'] += Math.max(0, -v); b.m.set(m, g); }
    by.set(id, b); }
  return [...by.values()];
}
const covers = (b, m) => b.span.some(([a, z]) => m >= a && m <= z), at = (b, m) => b.m.get(m) || { int: 0, chg: 0, pen: 0 };
const INT = /interest|ब्याज|byaj|\bod\s*(a\/?c|acc|int|charge|limit)|bank\s*charge|bajaj\s*fin/i, EMI = /\bemi\b|\bloan\b|किस्त|लोन/i;
/** कौन सा स्टेटमेंट किस लोन का: आख़िरी 4 अंक, फिर बैंक का नाम, फिर जो बचे उसी क्रम में (दो बार न गिने) */
function pair(loans, banks) {
  const M = new Map(), free = new Set(banks.filter(b => ['od', 'loan'].includes(b.type))), take = (l, b) => { if (b) { M.set(l.id, b); free.delete(b); } };
  for (const l of loans) if (l.l4) take(l, [...free].find(b => b.id === l.l4));
  const od = loans.filter(l => l.k === 'od' && !M.has(l.id)); for (const l of od) take(l, [...free].find(b => b.type === 'od' && b.bank && l.n.toLowerCase().includes(b.bank.toLowerCase())));
  for (const l of od) if (!M.has(l.id)) take(l, [...free].find(b => b.type === 'od'));
  return { M, extra: [...free].filter(b => b.type === 'od') };
}

// ── 📊 पूरा हिसाब ──
function compute(fy, { P = { none: true }, doc = null, docs = [], costs = [], today }) {
  const cur = today.slice(0, 7), months = Array.from({ length: 12 }, (_, i) => mon(fy * 12 + 3 + i)).filter(m => m <= cur), z = `${fy + 1}-03`, loans = (doc?.loans || []).map(l => ({ ...l })), vp = new Map((P.months || []).map(x => [x.k, x])), feed = doc?.feed || {}, hand = doc?.hand || {};
  const got = (app, m) => (feed[app]?.m?.[m] ? { ...feed[app].m[m], src: 'link' } : hand[m]?.[app] !== undefined && hand[m][app] !== null ? { profit: n0(hand[m][app]), src: 'hand' } : null), any = app => !!Object.keys(feed[app]?.m || {}).length || Object.values(hand).some(h => h?.[app] !== undefined && h[app] !== null);
  const pick = doc?.pick || 'auto', finOn = any('fin'), mdFin = Object.values(feed.md?.m || {}).some(x => n0(x.finance)), way = pick !== 'auto' ? pick : finOn ? 'fin' : mdFin ? 'md' : 'fin';
  const finOf = m => { const a = got('fin', m), b = got('md', m)?.finance, A = way !== 'md' && a, B = way !== 'fin' && b !== undefined; return A || B ? { ...(A || {}), p: r2((A ? a.profit : 0) + (B ? b : 0)), src: A ? a.src : 'md' } : null; };
  const banks = banksOf(docs), { M: stmt, extra } = pair(loans, banks), biz = loans.filter(l => l.use === 'biz'), own = loans.filter(l => l.use !== 'biz'), plans = new Map(loans.filter(l => l.k !== 'od').map(l => [l.id, plan(l, `${fy}-04`, z)]));
  const live = (l, m) => !(isM(l.from) && m < l.from) && !(isM(l.end) && m > l.end);
  /** उस महीने का ब्याज: स्टेटमेंट → किस्त का हिसाब → अंदाज़ा */
  const intOf = (l, m) => { const b = stmt.get(l.id); if (b && covers(b, m)) { const x = at(b, m); return { v: r2(x.int + x.chg), src: 'bank' }; } if (l.k !== 'od') { const x = plans.get(l.id).get(m); return { v: r2(x?.int), src: 'plan' }; } return !live(l, m) ? { v: 0, src: 'est' } : n0(l.mi) ? { v: n0(l.mi), src: 'est' } : { v: r2(n0(l.left) * n0(l.rate) / 1200), src: 'est' }; };
  const rows = months.map(m => {
    const v = vp.get(m) || null, md = got('md', m), fin = finOf(m), ints = biz.map(l => ({ id: l.id, n: l.n, ...intOf(l, m) })).filter(x => x.v), chg = sum(banks.filter(b => b.type === 'cur' && covers(b, m)), b => at(b, m).int + at(b, m).chg);
    for (const b of extra) if (covers(b, m)) { const x = at(b, m); if (x.int + x.chg) ints.push({ id: b.id, n: `OD …${b.id}`, v: r2(x.int + x.chg), src: 'bank' }); } if (chg) ints.push({ id: 'chg', n: 'चालू खाते के बैंक charge', v: chg, src: 'bank' });
    // Excel के ख़र्च में ब्याज पहले से लिखा हो तो उतना दो बार मत घटाओ
    const all = sum(ints, x => x.v), noted = Math.min(all, sum(costs.filter(c => c.m === m && c.k === 'other' && INT.test(c.n || '')), c => c.a)), int = r2(all - noted), none = !v && !md && !fin, biz1 = none ? null : r2((v ? v.run : 0) + (md ? md.profit : 0) + (fin ? fin.p : 0) - int);
    const pb = sum(banks, b => (covers(b, m) ? at(b, m).pen : 0)), ps = doc?.pens, pen = pb || (ps && n0(ps.a) && !(isM(ps.from) && m < ps.from) ? n0(ps.a) : 0), emis = own.map(l => (l.k === 'od' ? { id: l.id, n: `${l.n} का ब्याज`, v: intOf(l, m).v } : { id: l.id, n: `${l.n} की किस्त`, v: r2(plans.get(l.id).get(m)?.emi) })).filter(x => x.v), prins = biz.filter(l => l.k !== 'od').map(l => ({ id: l.id, n: `${l.n} का मूलधन`, v: r2(plans.get(l.id).get(m)?.prin) })).filter(x => x.v);
    const home = v ? n0(v.home) : 0, once = v ? n0(v.once) : 0, out = r2(home + once + sum(emis, x => x.v) + sum(prins, x => x.v));
    return { m, live: m === cur, vp: v && { p: r2(v.run), veh: v.veh, inc: v.inc, car: v.car, pay: r2(v.pay - v.home), other: r2(v.other - v.once), gift: v.gift, used: v.used }, md: md && { p: r2(md.profit), sale: md.sale ?? null, n: md.n ?? null, got: md.got ?? null, src: md.src }, fin: fin && { p: fin.p, emi: fin.emi ?? null, int: fin.int ?? null, fees: fin.fees ?? null, given: fin.given ?? null, loss: fin.loss ?? null, src: fin.src }, ints, noted, int, biz: biz1, pen: r2(pen), penSrc: pb ? 'bank' : 'set', home, once, emis, prins, out, left: biz1 === null ? null : r2(biz1 + pen - out) };
  });
  const S = f => sum(rows, f), tot = { vp: S(x => x.vp?.p), md: S(x => x.md?.p), fin: S(x => x.fin?.p), int: S(x => x.int), biz: S(x => x.biz), pen: S(x => x.pen), home: S(x => x.home), once: S(x => x.once), emi: S(x => sum(x.emis, e => e.v)), prin: S(x => sum(x.prins, e => e.v)), left: S(x => x.left), good: rows.filter(x => !x.live && x.biz > 0).length, all: rows.filter(x => !x.live && x.biz !== null).length };
  const L = loans.map(l => { const pl = plans.get(l.id), use = months.map(m => intOf(l, m)), b = stmt.get(l.id), last = months.at(-1), close = !pl ? null : isM(l.end) && l.end < last ? 0 : pl.get(last)?.left ?? null; return { ...l, now: nowOf(l, today), stmt: b?.id || null, y: { int: sum(use, x => x.v), est: use.filter(x => x.src === 'est' && x.v).length, bank: use.filter(x => x.src === 'bank').length, prin: pl ? sum(months, m => pl.get(m)?.prin) : 0, emi: pl ? sum(months, m => pl.get(m)?.emi) : 0, close: close === null ? null : r2(close) } }; });
  const on = L.filter(l => !l.now.off), side = u => sum(on.filter(l => (l.use === 'biz') === u), l => l.now.left);
  return { fy, today, cur, months, rows, tot, loans: L, debt: { biz: side(true), own: side(false), emi: sum(on.filter(l => l.k !== 'od'), l => l.emi) }, pens: doc?.pens || null, hand, pick, way, mdFin, need: { loans: loans.length > 0, pens: !!n0(doc?.pens?.a) || rows.some(r => r.penSrc === 'bank' && r.pen), md: any('md'), fin: finOn || (way === 'md' && mdFin) }, apps: Object.fromEntries(Object.keys(APPS).map(k => [k, { at: feed[k]?.at || null, err: feed[k]?.err || '', name: feed[k]?.name || '', months: Object.keys(feed[k]?.m || {}).length }])), be: evenOf(P, rows, cur), why: whyOf(P, months, cur), ...stand(P, feed, on), note: notesOf({ P, rows, L, way, mdFin, finOn, costs }), noVp: !!P.none, miss: P.miss || [] };
}
/** महीने में कितनी गाड़ी बिकें तो पक्का ख़र्च निकले: पिछले 6 पूरे महीनों से */
function evenOf(P, rows, cur) {
  const l = (P.months || []).filter(x => x.k < cur).slice(-6), veh = l.reduce((s, x) => s + n0(x.veh), 0), car = sum(l, x => x.car); if (l.length < 3 || veh < 5 || car <= 0) return null;
  const n = l.length, per = car / veh, fixed = sum(l, x => x.pay - x.home + x.other - x.once + x.gift - (x.inc - x.car - x.used)) / n, li = rows.filter(r => !r.live), int = li.length ? sum(li, r => r.int) / li.length : 0, need = Math.ceil((fixed + int) / per); return need > 0 && need < 500 ? { n: need, per: r0(per), fixed: r0(fixed + int), avg: Math.round(veh / n * 10) / 10 } : null;
}
/** VP Honda में घाटा या फ़ायदा किस वजह से: बाक़ी महीनों के औसत से सबसे बड़ा फ़र्क़ */
function whyOf(P, months, cur) {
  const all = (P.months || []).filter(x => x.k < cur), out = {}; if (all.length < 4) return out;
  const K = [['गाड़ी, RTO, बीमा से कमाई', x => n0(x.car), 1], ['सर्विस, पुरानी गाड़ी से कमाई', x => x.inc - n0(x.car) - x.used, 1], ['वेतन, किराया', x => x.pay - x.home, -1], ['दुकान ख़र्च', x => x.other - x.once, -1], ['Gift', x => x.gift, -1]];
  for (const m of months) { const x = all.find(y => y.k === m); if (!x) continue; const rest = all.filter(y => y.k !== m).slice(-12), avg = f => sum(rest, f) / rest.length, bad = x.run < avg(y => y.run), veh = avg(y => y.veh);
    out[m] = K.map(([n, f, s]) => { const a = avg(f), d = f(x) - a; return { n, d, w: d * s * (bad ? -1 : 1), a }; }).filter(q => q.w >= 8000 && q.w >= Math.abs(q.a) * 0.2).sort((p, q) => q.w - p.w).slice(0, 2).map(q => `${q.n} औसत से ${inr(q.d)} ${q.d < 0 ? 'कम' : 'ज़्यादा'}${/^गाड़ी/.test(q.n) ? ` (${x.veh} गाड़ियाँ बिकीं, औसत ${r0(veh)})` : ''}`); }
  return out;
}
/** आज पास में क्या है, किसका देना है: तीनों धंधे और लोन मिलाकर */
function stand(P, feed, loans) {
  const a = feed.md?.now || {}, f = feed.fin?.now || {}, have = [...(P.have || []).map(x => ({ l: `VP Honda: ${x.l}`, v: x.v })), { l: 'MD Automobile: stock', v: n0(a.stock) }, { l: 'MD Automobile: ग्राहकों से लेना', v: n0(a.due) }, { l: 'फ़ाइनेंस: ग्राहकों पर मूलधन बाक़ी', v: n0(f.out) || n0(a.out) }], owe = [...(P.owe || []).map(x => ({ l: `VP Honda: ${x.l}`, v: x.v })), { l: 'MD Automobile: कंपनी को देना', v: n0(a.owe) }, ...loans.map(l => ({ l: l.n, v: n0(l.now.left), own: l.use !== 'biz' }))];
  return { have: have.filter(x => x.v), owe: owe.filter(x => x.v) };
}
function notesOf({ P, rows, L, way, mdFin, finOn, costs }) {
  const N = [], add = (lv, t, x, to = '') => N.push({ lv, t, x, to }), gone = rows.filter(r => !r.live && !r.vp).map(r => monL(r.m));
  if (P.none) add('red', 'VP Honda का हिसाब नहीं आया', 'इंपोर्ट केंद्र में Veh Details वाली Excel एक बार चुनें।', '/data-import'); else if (gone.length) add('red', `VP Honda: ${gone.length} महीने Excel में नहीं हैं`, `${gone.join(', ')}। नई Excel इंपोर्ट केंद्र में डालें।`, '/data-import');
  const est = L.filter(l => l.k === 'od' && l.use === 'biz' && l.y.est); if (est.length) add('amber', `${est.map(l => l.n).join(', ')}: ब्याज अंदाज़े से घटाया है`, 'OD में रोज़ रक़म बदलती है, इसलिए असली ब्याज बैंक ही बताता है। OD का स्टेटमेंट "साल की ITR" में डालेंगे तो यहाँ अपने-आप असली ब्याज आ जाएगा।', '/ca-report?tab=itr');
  for (const l of L) { if (l.now.bad) add('red', `${l.n}: किस्त ब्याज से भी कम है`, 'किस्त, ब्याज दर या बाक़ी मूलधन में से कुछ ग़लत भरा है। बैंक के ऐप से मिलाएँ।', 'loan'); else if (l.k !== 'od' && !l.now.off && !n0(l.rate)) add('amber', `${l.n}: ब्याज दर नहीं भरी`, 'इसलिए किस्त में से ब्याज अलग नहीं हो पाया।', 'loan'); else if (l.k !== 'od' && !l.now.off && l.now.left === null) add('amber', `${l.n}: कितना बाक़ी है, यह नहीं भरा`, 'बैंक के ऐप में लोन खाते में "Outstanding" देखकर भरें, तभी ब्याज और मूलधन अलग होंगे।', 'loan'); }
  if (mdFin && finOn && way === 'fin') add('info', 'EMI का ब्याज फ़ाइनेंस ऐप से गिना है', 'MD Automobile ऐप में भी EMI का ब्याज दर्ज है। दो बार न जुड़े, इसलिए उसे छोड़ा है। दोनों ऐप में अलग-अलग ग्राहक हों तो "MD, फ़ाइनेंस" हिस्से में "दोनों जोड़ें" चुनें।', 'link');
  const wrote = costs.filter(c => rows.some(r => r.m === c.m) && c.k === 'other' && EMI.test(c.n || '') && n0(c.a) >= 2000); if (wrote.length && L.length) add('amber', `Excel के ख़र्च में लोन की किस्त लिखी है: ${inr(sum(wrote, c => c.a))}`, `${wrote.slice(0, 3).map(c => c.n).join(', ')}। किस्त यहाँ लोन से अपने-आप घटती है, इसलिए Excel के Expense में न लिखें, वरना दो बार घटेगी।`, '/profit?tab=cost');
  return N;
}

// ── database से ──
let memo = null; const clear = () => { memo = null; };
try { require('./reminderData').also.push(clear); } catch { /* */ }
async function load(fy) {
  const today = ist().slice(0, 10), Filing = require('../models/GstFiling'), Cost = require('../models/CostBook');
  const [P, doc, docs, cb] = await Promise.all([require('./trueProfit').build().catch(e => { console.error('[my-book]', e.message); return { none: true }; }), Book.findOne({ key: 'main' }).lean(), Filing.find({ q: `FY${fy}`, kind: { $in: ['bank', 'itr'] } }).select('kind name data.acc data.type data.bank data.from data.to data.tx data.acType').lean(), Cost.findOne({ key: 'main' }).select('rows').lean()]);
  const links = (await Book.findOne({ key: 'main' }).select('+link').lean())?.link || {}, o = compute(fy, { P, doc, docs, costs: cb?.rows || [], today });
  for (const k of Object.keys(APPS)) Object.assign(o.apps[k], { on: !!links[k]?.u, host: links[k]?.u ? links[k].u.replace(/^https?:\/\//, '') : '' });
  return o;
}
/** थोड़ी देर याद (पेज 1 मिनट, Dashboard की पंक्ति 10 मिनट, ताकि database बार-बार न पढ़ना पड़े); कुछ भी सेव होते ही ताज़ा */
function build(fy = fyOf(ist()), ttl = 60000) { if (memo?.fy === fy && Date.now() - memo.t < ttl) return memo.p; const mine = { fy, t: Date.now(), p: load(fy) }; memo = mine; mine.p.catch(() => { if (memo === mine) memo = null; }); return mine.p; }
/** साल की ITR के लिए: सिर्फ़ जोड़ */
async function forYear(fy) {
  const o = await build(fy), md = o.rows.filter(r => r.md), fin = o.rows.filter(r => r.fin);
  return { loans: o.loans.map(({ id, k, n, use, ac, l4, rate, emi, y, stmt, now }) => ({ id, k, n, use, ac: ac || '', l4: l4 || stmt || '', rate: n0(rate), emi: n0(emi), int: y.int, prin: y.prin, est: y.est, bank: y.bank, close: fy === fyOf(o.today) ? now.left : y.close })), pen: { v: o.tot.pen, n: o.rows.filter(r => r.pen).length, bank: o.rows.filter(r => r.pen && r.penSrc === 'bank').length }, md: md.length ? { n: md.length, sale: sum(md, r => r.md.sale), profit: sum(md, r => r.md.p) } : null, fin: fin.length ? { n: fin.length, v: sum(fin, r => r.fin.p), way: o.way } : null };
}

// ── ✍️ भरना ──
const txt = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const num = (v, what, max = 1e10) => { if (v === '' || v === null || v === undefined) return undefined; const n = Number(String(v).replace(/[₹,\s]/g, '')); if (!Number.isFinite(n) || n < 0 || n > max) throw fail(400, `${what} ठीक से भरें।`); return r2(n) || undefined; };
let seen = '';                    // आज की सुबह वाली सूचना देखी जा चुकी
const edit = async f => { const d = await Book.findOne({ key: 'main' }).lean(), set = await f(d || { loans: [], hand: {}, feed: {} }); await Book.updateOne({ key: 'main' }, { $set: set }, { upsert: true }); clear(); seen = ''; };
async function saveLoan(b) {
  await edit(d => {
    const loans = [...(d.loans || [])], i = loans.findIndex(x => x.id === b.id), old = loans[i], k = b.k === 'od' ? 'od' : 'emi', l = { id: old?.id || require('crypto').randomBytes(5).toString('hex'), k, n: txt(b.n, 40), use: USE[b.use] ? b.use : 'me', ac: txt(b.ac, 40), emi: num(b.emi, 'किस्त की रक़म'), day: num(b.day, 'किस्त की तारीख़', 31), rate: num(b.rate, 'ब्याज दर', 60), left: num(b.left, 'बाक़ी रक़म'), amt: num(b.amt, 'कुल लोन'), lim: num(b.lim, 'OD की limit'), mi: num(b.mi, 'महीने का ब्याज'), from: isM(b.from) ? b.from : undefined, end: isM(b.end) ? b.end : undefined, l4: /^\d{4}$/.test(b.l4 || '') ? b.l4 : undefined, sid: /^\w{1,8}$/.test(b.sid || '') ? b.sid : undefined };
    if (!l.n) throw fail(400, 'लोन का नाम लिखें।'); if (b.l4 && !l.l4) throw fail(400, 'खाते के सिर्फ़ आख़िरी 4 अंक लिखें।'); if (k === 'emi' && !l.emi) throw fail(400, 'महीने की किस्त भरें।'); if (l.day) l.day = Math.max(1, Math.round(l.day)); if (!old && loans.length >= 20) throw fail(400, '20 से ज़्यादा लोन नहीं।');
    if (l.left) l.at = old && old.left === l.left && isD(old.at) ? old.at : ist().slice(0, 10);          // बाक़ी रक़म जिस दिन लिखी, उसी दिन की
    const x = Object.fromEntries(Object.entries(l).filter(([, v]) => v !== undefined)); if (i < 0) loans.push(x); else loans[i] = x; return { loans };
  });
}
const dropLoan = id => edit(d => ({ loans: (d.loans || []).filter(l => l.id !== id) }));
const savePens = b => edit(() => { const a = num(b.a, 'पेंशन की रक़म', 1e7); return { pens: a ? { a, day: Math.max(1, Math.round(num(b.day, 'तारीख़', 31) || 1)), ...(isM(b.from) ? { from: b.from } : {}) } : null }; });
/** हाथ से: { m, md, fin } घाटा हो तो minus में, ख़ाली = हटाओ */
const saveHand = list => edit(d => { const h = { ...(d.hand || {}) }; for (const b of (Array.isArray(list) ? list : []).slice(0, 24)) { if (!isM(b?.m)) throw fail(400, 'महीना सही नहीं।'); const o = { ...(h[b.m] || {}) }; for (const k of Object.keys(APPS)) if (b[k] !== undefined) { if (b[k] === '' || b[k] === null) { delete o[k]; continue; } const v = Number(String(b[k]).replace(/[₹,\s]/g, '').replace(/^[−–]/, '-')); if (!Number.isFinite(v) || Math.abs(v) > 1e9) throw fail(400, `${monL(b.m)}: रक़म ठीक से भरें।`); o[k] = r2(v); } if (Object.keys(o).length) h[b.m] = o; else delete h[b.m]; } return { hand: h }; });
const savePick = p => edit(() => { if (!['auto', 'fin', 'md', 'both'].includes(p)) throw fail(400, 'यह चुनाव नहीं पहचाना।'); return { pick: p }; });

// ── 🔗 दूसरे ऐप से ──
const NUM = { md: ['sale', 'profit', 'finance', 'cost', 'n', 'got'], fin: ['profit', 'int', 'fees', 'emi', 'prin', 'given', 'loss', 'cost', 'n', 'got'] }, NOW = ['stock', 'due', 'owe', 'out', 'late'];
const nums = (x, keys) => Object.fromEntries(keys.map(k => [k, x?.[k]]).filter(([, v]) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) && Math.abs(Number(v)) < 1e10).map(([k, v]) => [k, r2(v)]));
function readCode(code) {
  const m = /^VPJ1\.([\w-]{20,900})$/.exec(String(code || '').replace(/\s+/g, '')); let o = null; try { o = m && JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8')); } catch { /* */ } if (!o) throw fail(400, 'कोड पूरा नहीं है। उस ऐप में "कॉपी करें" दबाकर पूरा कोड यहाँ चिपकाएँ।');
  let u = null; try { u = new URL(o.u); } catch { /* */ } const k = String(o.k || '');
  if (!APPS[o.a] || !u || u.protocol !== 'https:' || u.port || !/^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(u.hostname) || /\.(local|internal|localhost)$/i.test(u.hostname) || !/^[0-9a-f]{40,128}$/i.test(k)) throw fail(400, 'यह कोड MD Automobile या फ़ाइनेंस ऐप का नहीं है।');
  return { app: o.a, u: u.origin, k };
}
async function ask(L, fy) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), 75000);                                     // Render का सोया सर्वर जागने में ~50 सेकंड लेता है
  try {
    const r = await fetch(`${L.u}/owner-link/months?fy=${fy}`, { headers: { 'x-link-key': L.k, accept: 'application/json' }, signal: c.signal, redirect: 'error' });
    if (r.status === 401 || r.status === 403) throw fail(409, 'यह कोड अब नहीं चलता। उस ऐप में नया कोड बनाकर यहाँ डालें।'); if (r.status === 404) throw fail(409, 'उस ऐप के सर्वर में जोड़ने वाली file अभी चालू नहीं हुई।'); if (!r.ok) throw fail(502, `उस ऐप के सर्वर में गड़बड़ी है (${r.status})। वहाँ मुनाफ़ा पेज खुलता है या नहीं, देखें।`);
    const s = await r.text(); let j = null; if (s.length < 3e5) try { j = JSON.parse(s); } catch { /* */ } if (!Array.isArray(j?.months)) throw fail(502, 'उस ऐप का जवाब समझ नहीं आया।'); return j;
  } catch (e) { throw e.http ? e : fail(504, 'उस ऐप का सर्वर जवाब नहीं दे रहा। 1 मिनट बाद फिर दबाएँ।'); } finally { clearTimeout(t); }
}
async function fetchAll(app, L, fys) {
  const m = {}; let now = null, name = ''; for (const fy of fys) { const j = await ask(L, fy); for (const x of j.months.slice(0, 24)) { const v = nums(x, NUM[app]); if (isM(x?.m) && v.profit !== undefined) m[x.m] = v; } now = nums(j.now, NOW); name = txt(j.app, 40); } return { m, now, name };
}
const store = async (app, got, fys, extra = {}) => { const d = await Book.findOne({ key: 'main' }).select('feed').lean(), was = Object.fromEntries(Object.entries(d?.feed?.[app]?.m || {}).filter(([m]) => !fys.includes(fyOf(`${m}-01`)))); await Book.updateOne({ key: 'main' }, { $set: { [`feed.${app}`]: { at: new Date().toISOString(), err: '', name: got.name, now: got.now, m: { ...was, ...got.m } }, ...extra } }, { upsert: true }); clear(); };
const two = () => { const y = fyOf(ist()); return [y - 1, y]; };
async function join(code) { const L = readCode(code), got = await fetchAll(L.app, L, two()); if (!Object.keys(got.m).length) throw fail(409, `${APPS[L.app]} ऐप जुड़ गया, पर उसने किसी महीने का मुनाफ़ा नहीं भेजा।`); await store(L.app, got, two(), { [`link.${L.app}`]: { u: L.u, k: L.k } }); return L.app; }
const part = async app => { if (!APPS[app]) throw fail(400, 'यह ऐप नहीं पहचाना।'); await Book.updateOne({ key: 'main' }, { $unset: { [`link.${app}`]: 1, [`feed.${app}`]: 1 } }); clear(); };
const busy = {};
/** जुड़े हुए ऐप से ताज़ा आँकड़े. न मिलें तो पुराने बने रहते हैं और वजह लिख जाती है */
function pull(app, fys = [fyOf(ist())]) {
  return busy[app] ||= (async () => {
    const L = (await Book.findOne({ key: 'main' }).select('+link').lean())?.link?.[app]; if (!L?.u) return false;
    try { await store(app, await fetchAll(app, L, fys), fys); return true; } catch (e) { await Book.updateOne({ key: 'main' }, { $set: { [`feed.${app}.err`]: e.http ? e.message : 'अभी नहीं आया।' } }); clear(); if (!e.http) console.error('[my-book] pull', app, e.message); return false; }
  })().finally(() => { delete busy[app]; });
}

// ── 🔔 सुबह 9 से शाम 7 के बीच, दिन में एक बार ──
const once = async (k, v) => !!(await Book.findOneAndUpdate({ key: 'main', [`sent.${k}`]: { $ne: v } }, { $set: { [`sent.${k}`]: v } }));
async function morning(now = Date.now()) {
  try {
    const t = ist(now), T = t.slice(0, 10), h = +t.slice(11, 13); if (h < 9 || h >= 19 || seen === T || require('mongoose').connection.readyState !== 1) return 0;
    const d = await Book.findOne({ key: 'main' }).lean(); if (!d) { seen = T; return 0; } const { push } = require('./notify'), tm = ist(now + 864e5).slice(0, 10); let n = 0;
    if (await once('pull', T)) await Promise.all(Object.keys(APPS).map(a => pull(a)));
    const due = (d.loans || []).filter(l => l.k !== 'od' && n0(l.emi) && n0(l.day) && nowOf(l, T).next === tm);
    if (due.length && await once('emi', T)) n += await push(['admin-1'], `🏦 कल किस्त कटेगी: ${inr(sum(due, l => l.emi))}`, `${due.map(l => `${l.n} ${inr(l.emi)}${l.ac ? `, ${l.ac.replace(/खाता$/, 'खाते')} से` : ''}`).join(' · ')}। खाते में पैसा रखें, नहीं तो bounce charge लगेगा।`, '/my-business?tab=loan', 'vph-emi');
    const last = mon(ix(T.slice(0, 7)) - 1); if (+T.slice(8, 10) >= 2 && +T.slice(8, 10) <= 8 && await once('mon', last)) n += await push(['admin-1'], `💼 ${monL(last)} का पूरा हिसाब`, 'VP Honda, MD Automobile, फ़ाइनेंस, लोन, पेंशन: मुनाफ़ा हुआ या घाटा, दबाकर देखें।', `/my-business?m=${last}`, 'vph-mon');
    seen = T; return n;
  } catch (e) { console.error('[my-book] morning', e.message); return 0; }
}
module.exports = { APPS, build, forYear, compute, plan, nowOf, restOf, banksOf, saveLoan, dropLoan, savePens, saveHand, savePick, join, part, pull, readCode, morning, clear, fyOf };
