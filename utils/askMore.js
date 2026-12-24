// ════════════════════════════════════════════════════════════════════════════
// utils/askMore.js — ✨ "कुछ भी मदद" के और जवाब 🆕   (routes/assistant.js → REPORTS में जुड़ते हैं)
//   price    "Shine का दाम", "सबसे सस्ती गाड़ी"        quote  "आज कितने quotation बने"
//   pickup   "आज की pickup"                          oldbike "पुरानी गाड़ियाँ कितनी"
//   area     "परवलिया के ग्राहक", "किस गाँव में ज़्यादा"   msgs   "संदेश कितने गए"      space "database में जगह कितनी"
// हर जवाब उसी जगह से जहाँ से उसका अपना पेज लेता है; कोई नया हिसाब नहीं.
// ════════════════════════════════════════════════════════════════════════════
const mongoose = require('mongoose');
const C = require('./assistantCore'), F = require('./finder');
const { rs, fmtD, parseD, phone10, maskPhone, daysFrom, dueText } = C, M = n => mongoose.models[n] || null, n0 = v => Number(v) || 0;
const out = (rows, link) => ({ rows: rows.slice(0, 300), total: rows.length, link });
const R = {};

/** Price List में मॉडल ढूँढो: "shine 125", "sp125", "activa" */
const flat = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
R.price = async (req, p) => {
  const PL = require('../models/PriceList'), doc = await PL.findOne({}).sort({ createdAt: -1 }).lean(), all = (doc?.rows || []).filter(r => r.type !== 'section' && (n0(r.grandTotal) || n0(r.offerPrice) || n0(r.exShowroom)));
  if (!all.length) return { type: 'price', title: '🏷️ गाड़ी का दाम', say: 'Price List अभी नहीं डाली गई। Price List पेज से Excel डालें।', tiles: [], ...out([], '/price-list') };
  const top = r => n0(r.grandTotal) || n0(r.offerPrice) || n0(r.exShowroom), ws = `${p.model} ${p.q}`.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean).filter(w => !['PRICE', 'ON', 'ROAD', 'HONDA'].includes(w));
  let l = all.filter(r => { const m = flat(r.model); return ws.every(w => m.includes(w)); }); const miss = ws.length > 0 && !l.length; if (miss) l = all.filter(r => ws.some(w => w.length > 2 && flat(r.model).includes(w)));
  if (!l.length) l = all; else if (l === all && ws.length) l = [...all]; if (['cheap', 'dear'].includes(p.status)) l = [...l].sort((a, b) => (p.status === 'cheap' ? top(a) - top(b) : top(b) - top(a)));
  const st = req.allowed.includes('stock') ? await require('../routes/vehicleStock').modelStock().catch(() => null) : null, mo = require('../routes/vehicleStock').modelOf, have = r => { if (!st?.hasChallan) return null; const k = mo(r.model).key; return st.models.filter(m => m.modelKey === k).reduce((t, m) => t + m.inStock, 0); };
  const one = l.length === 1 || p.status ? l[0] : null, h = one ? have(one) : null;
  return { type: 'price', title: `🏷️ ${ws.length && l === all ? 'Price List में जो गाड़ियाँ हैं' : p.status === 'cheap' ? 'सबसे सस्ती गाड़ी' : p.status === 'dear' ? 'सबसे महँगी गाड़ी' : ws.length && !miss && l !== all ? `${ws.join(' ')} का दाम` : 'गाड़ियों के दाम'}`,
    say: ws.length && l === all ? `"${ws.join(' ')}" Price List में नहीं मिली। जो हैं, नीचे हैं।` : one ? `${one.model}: कुल ${rs(top(one))}${n0(one.exShowroom) ? `, इसमें ex-showroom ${rs(one.exShowroom)}` : ''}।${h === null ? '' : h ? ` स्टॉक में ${h} हैं।` : ' अभी स्टॉक में नहीं है।'}` : `${l.length} तरह की गाड़ियाँ, ${rs(Math.min(...l.map(top)))} से ${rs(Math.max(...l.map(top)))} तक।`,
    tiles: one ? [['Ex-Showroom', one.exShowroom], ['RTO', one.rto], ['बीमा', one.insurance], ['On-Road', one.offerPrice], ['कुल', one.grandTotal]].filter(x => n0(x[1])).map(([label, v]) => ({ label, value: rs(v), link: '/price-list' })) : [],
    note: `Price List: ${doc.title || ''}${doc.createdAt ? ` (${fmtD(C.istDay(+new Date(doc.createdAt)))} को डाली)` : ''}`,
    ...out(l.map(r => { const s = have(r); return { name: `🏍️ ${r.model}`, sub: [n0(r.exShowroom) && `Ex-showroom ${rs(r.exShowroom)}`, n0(r.offerPrice) && n0(r.grandTotal) && `On-road ${rs(r.offerPrice)}`, s === null ? '' : s ? `स्टॉक में ${s}` : 'स्टॉक में नहीं'].filter(Boolean).join(' · '), right: rs(top(r)), link: '/price-list' }; }), '/price-list') };
};

const HEAT = { Hot: '🔴 पक्का लगता है', Warm: '🟡 सोच रहे हैं', Cold: '🔵 अभी नहीं' };      // Quotation पेज जैसे ही शब्द
R.quote = async (req, p) => {
  const Q = M('Quotation'), b = C.rangeBounds(p.range || 'all', 'quote'), T = C.isoDay(Date.now()), l = (Q ? await Q.find({}).select('customerName mobile phone model vehicleModel status date createdAt followupDate followUpDate').lean() : []).map(q => ({ ...q, _d: parseD(q.date || (q.createdAt ? new Date(q.createdAt) : null)), f: String(q.followupDate || q.followUpDate || '').slice(0, 10) }));
  const live = q => !/convert|lost|sold|नहीं|ले ली/i.test(q.status || ''), call = l.filter(q => q.f && q.f <= T && live(q)), rows = (p.status === 'followup' ? call : l.filter(q => b.from === null || (q._d !== null && C.inRange(q._d, b)))).sort((x, y) => (y._d || 0) - (x._d || 0));
  return { type: 'quote', title: p.status === 'followup' ? '📋 Quotation वाले, जिन्हें call करनी है' : `📋 ${b.label} Quotation`, say: p.status === 'followup' ? `${rows.length} Quotation वालों को आज तक call करनी है।` : `${b.label} ${rows.length} Quotation बने।${call.length ? ` ${call.length} को call करनी बाक़ी है।` : ''}`,
    tiles: [{ label: 'Quotation', value: rows.length, link: '/quotation' }, { label: 'call बाक़ी', value: call.length, link: '/reminders?type=call&f=quote' }, { label: 'कुल अब तक', value: l.length, link: '/quotation' }],
    ...out(rows.map(q => ({ name: q.customerName || '—', sub: [q.model || q.vehicleModel, HEAT[q.status] || q.status, q._d !== null && fmtD(q._d)].filter(Boolean).join(' · '), right: q.f && live(q) ? `call ${fmtD(parseD(q.f))}` : '', phone: phone10(q.mobile || q.phone), phoneMasked: maskPhone(q.mobile || q.phone), link: '/quotation' })), '/quotation') };
};

const PST = { scheduled: 'बाक़ी', 'in-transit': 'रास्ते में', completed: 'हो गई', cancelled: 'रद्द' };
R.pickup = async (req, p) => {
  const X = M('PickupDrop'), b = C.rangeBounds(p.range || 'all', 'pickup'), l = (X ? await X.find({}).select('customerName customerPhone vehicleRegNo vehicleModel type status scheduled handledBy pickupAddress').lean() : []).map(x => ({ ...x, _d: parseD(x.scheduled ? new Date(x.scheduled) : null) }));
  const todo = x => ['scheduled', 'in-transit'].includes(x.status), rows = l.filter(x => (p.range && p.range !== 'all' ? x._d !== null && C.inRange(x._d, b) : todo(x))).sort((x, y) => (x._d || 0) - (y._d || 0)), n = l.filter(todo).length;
  return { type: 'pickup', title: '🛵 Pickup / Drop', say: p.range && p.range !== 'all' ? `${b.label} ${rows.length} गाड़ियाँ लानी या छोड़नी हैं। कुल ${n} बाक़ी।` : n ? `${n} गाड़ियाँ लानी या छोड़नी बाक़ी हैं।` : 'अभी कोई गाड़ी लानी या छोड़नी नहीं है।', tiles: [{ label: 'बाक़ी', value: n, link: '/pickup-drop' }],
    ...out(rows.map(x => ({ name: x.customerName || '—', sub: [x.type === 'drop' ? 'छोड़नी है' : 'लानी है', x.vehicleModel, x.vehicleRegNo, x.pickupAddress, x._d !== null && fmtD(x._d)].filter(Boolean).join(' · '), right: PST[x.status] || '', phone: phone10(x.customerPhone), phoneMasked: maskPhone(x.customerPhone), link: '/pickup-drop' })), '/pickup-drop') };
};

R.oldbike = async (req) => {
  const X = M('OldBike'), l = X ? await X.find({}).select('veh mdl regNo color year status exchangeCustName exchangeDate buyerName sellDate psPrice slPrice').lean() : [], here = l.filter(x => !x.status || x.status === 'Available'), sold = l.length - here.length, own = req.tier === 'owner', at = '/customers?tab=oldBikes';
  return { type: 'oldbike', title: '♻️ पुरानी (exchange) गाड़ियाँ', say: here.length ? `${here.length} पुरानी गाड़ियाँ रखी हैं${own ? `, ${rs(here.reduce((t, x) => t + n0(x.psPrice), 0))} में ली थीं` : ''}। ${sold} बिक चुकीं।` : `अभी कोई पुरानी गाड़ी रखी नहीं है।${sold ? ` ${sold} बिक चुकीं।` : ''}`,
    tiles: [{ label: 'रखी हैं', value: here.length, link: at }, { label: 'बिक चुकीं', value: sold, link: at }], ...out(here.map(x => ({ name: `♻️ ${[x.veh, x.mdl].filter(Boolean).join(' ') || 'गाड़ी'}`, sub: [x.regNo, x.color, x.year, x.exchangeCustName && `${x.exchangeCustName} से`].filter(Boolean).join(' · '), right: own && n0(x.psPrice) ? rs(x.psPrice) : '', link: at })), at) };
};

// 🏘️ पते में से गाँव: VILL, TEH, DIST जैसे शब्द और ज़िले के नाम हटाकर
const NOT_PLACE = new Set('VILL VILLAGE VILLAG GRAM GRAMM POST PO PS TEH TEHSIL TEHSEEL TAHSIL DIST DISTT DISTRICT WARD NO NEAR ROAD MP MADHYA PRADESH INDIA HOUSE COLONY NAGAR SADAK MAIN BUS STAND SCHOOL MANDIR KE PAAS PASS THE OF SO WO DO SINGH KALAN KHURD PIN CODE GP HNO H'.split(' '));
R.area = async (req, p) => {
  const money = req.allowed.includes('pending'), D = await F.all(), cust = D.P.filter(x => x.k === 'cust');
  if (p.q) { const l = await F.byPlace(p.q); return { type: 'area', title: `🏘️ ${p.q} के ग्राहक`, say: l.length ? `"${p.q}" के ${l.length} ग्राहक मिले।` : `"${p.q}" नाम का गाँव या इलाक़ा किसी ग्राहक के पते में नहीं मिला।`, tiles: l.length ? [{ label: 'ग्राहक', value: l.length }, ...(money ? [{ label: 'बाक़ी', value: rs(l.reduce((t, x) => t + x.due, 0)) }] : [])] : [], ...out(l.sort((a, b) => (b.d || 0) - (a.d || 0)).map(x => ({ ...F.show(x, money), sub: [x.m, x.ad].filter(Boolean).join(' · '), phone: x.ph[0] || '' })), '/customers') }; }
  const by = new Map(), has = cust.filter(x => x.ad.trim()); for (const x of has) for (const w of new Set(x.ad.toUpperCase().split(/[^A-Z\u0900-\u097F]+/).filter(w => w.length > 2 && !NOT_PLACE.has(w)))) by.set(w, (by.get(w) || 0) + 1);
  const l = [...by].filter(x => x[1] > 1).sort((a, b) => b[1] - a[1]).slice(0, 60);
  return { type: 'area', title: '🏘️ किस इलाक़े से कितने ग्राहक', say: l.length ? `सबसे ज़्यादा ${l[0][0]} से, ${l[0][1]} ग्राहक।${l[1] ? ` फिर ${l[1][0]} (${l[1][1]})।` : ''}` : 'ग्राहकों के पते अभी नहीं भरे हैं।', tiles: [{ label: 'पता भरा है', value: `${has.length}/${cust.length}` }], note: 'ग्राहक के पते में लिखे गाँव, तहसील और शहर से। एक ग्राहक गाँव और शहर दोनों में गिना जा सकता है।', ...out(l.map(([w, n]) => ({ name: w, right: `${n} ग्राहक`, ask: `${w} के ग्राहक` })), '/customers') };
};

R.msgs = async (req, p) => {
  const X = M('MsgLog'), b = C.rangeBounds(p.range || 'today', 'msgs'), q = b.from === null ? {} : { createdAt: { $gte: new Date(b.from), $lt: new Date(b.to) } }, l = X ? await X.find(q).sort({ createdAt: -1 }).limit(1500).select('ch kind p n ok why createdAt').lean() : [], sent = l.filter(x => x.ch !== 'no'), ok = sent.filter(x => x.ok === true), no = sent.filter(x => x.ok === false), CH = { email: 'ईमेल', sms: 'SMS', wa: 'WhatsApp' };
  return { type: 'msgs', title: `📨 ${b.label} भेजे संदेश`, say: sent.length ? `${b.label} ${ok.length} संदेश गए${no.length ? `, ${no.length} नहीं गए` : ''}।` : `${b.label} कोई संदेश नहीं भेजा गया।`, tiles: ['email', 'sms', 'wa'].map(k => ({ label: CH[k], value: ok.filter(x => x.ch === k).length, link: '/reminders?v=log' })), ...out(sent.map(x => ({ name: x.n || '—', sub: [CH[x.ch], fmtD(C.istDay(+new Date(x.createdAt))), x.ok === false ? x.why : ''].filter(Boolean).join(' · '), right: x.ok === false ? '❌' : x.ok ? '✅' : '⏳', phoneMasked: maskPhone(x.p), link: '/reminders?v=log' })), '/reminders?v=log') };
};

R.space = async () => {
  const s = await require('./dbSpace').used().catch(() => null), at = '/reports?tab=tools&open=space';
  return { type: 'space', title: '💾 database में जगह', say: s ? `${s.limit} MB में से ${s.mb} MB भरी है, ${Math.max(0, s.limit - s.mb)} MB ख़ाली।` : 'जगह अभी नापी नहीं जा सकी, थोड़ी देर बाद पूछें।', tiles: s ? [{ label: 'भरी', value: `${s.mb} MB`, link: at }, { label: 'ख़ाली', value: `${Math.max(0, s.limit - s.mb)} MB`, link: at }] : [], ...out([], at) };
};

// ── एक-एक का छोटा कार्ड: Quotation वाला, showroom वाला, स्टाफ़ ───────────────────
async function smallCard(kind, id, req) {
  const D = await F.all(), P = D.byId.get(`${kind}:${id}`); if (!P) return null;
  const c = { pick: `${kind}:${id}`, title: P.n, sub: F.KIND[kind] || '', father: P.f, phone: P.ph[0] || '', phoneMasked: maskPhone(P.ph[0]), sections: [], buttons: [] }, line = (icon, title, lines) => c.sections.push({ key: title, icon, title, lines: lines.filter(x => x[1]) });
  if (kind === 'staff') {
    const boss = ['owner', 'manager'].includes(req.tier); c.sub = P.m; c.icon = '👨‍🔧';
    if (boss) { const A = M('Attendance'), T = C.isoDay(Date.now()), [a, lv] = await Promise.all([A ? A.findOne({ staffId: String(id), date: T }).select('checkInTime checkOutTime isLate status').lean() : null, M('Leave') ? M('Leave').findOne({ staffId: String(id), status: 'approved', from: { $lte: T }, to: { $gte: T } }).select('category').lean() : null]);
      line('🕘', 'आज', [['हाज़िरी', a?.checkInTime ? `आए ${a.checkInTime}${a.isLate ? ' (देर से)' : ''}${a.checkOutTime ? ` · गए ${a.checkOutTime}` : ' · अभी यहीं हैं'}` : lv ? `छुट्टी पर${lv.category ? ` (${lv.category})` : ''}` : 'अभी तक नहीं लगी']]); c.ask = [`${P.n} की हाज़िरी`, ...(req.tier === 'owner' ? [`${P.n} की सैलरी`] : [])]; }
    line('📞', 'मोबाइल', [['मोबाइल', maskPhone(P.ph[0]) || 'दर्ज नहीं']]); if (boss) c.buttons.push({ label: '📄 इनके आज के काम', link: `/reminders?v=day&for=${encodeURIComponent(id)}` }, { label: '➕ काम सौंपें', link: `/reminders?new=${encodeURIComponent(id)}` }); c.buttons.push(req.tier === 'owner' ? { label: '🕘 हाज़िरी डैशबोर्ड', link: '/attendance-dashboard' } : { label: '👥 Staff पेज', link: '/staff-management' }); if (req.tier === 'owner') c.buttons.push({ label: '💵 वेतन का खाता', link: `/salary-management?staff=${encodeURIComponent(id)}` });
  } else if (kind === 'quote') {
    const q = await M('Quotation').findById(id).lean(); if (!q) return null; const d = parseD(q.date || new Date(q.createdAt)), f = String(q.followupDate || q.followUpDate || '').slice(0, 10);
    line('📋', 'Quotation', [['गाड़ी', q.model || q.vehicleModel], ['कब दिया', d === null ? '' : fmtD(d)], ['हाल', HEAT[q.status] || q.status], ['call करनी है', f ? `${fmtD(parseD(f))} (${dueText(daysFrom(parseD(f)))})` : ''], ['नोट', q.notes]]); c.buttons.push({ label: '📋 Quotation पेज', link: '/quotation' }, { label: '📞 follow-up', link: '/reminders?type=call&f=quote' });
  } else if (kind === 'visit') {
    const v = await M('Visitor').findById(id).lean(); if (!v) return null; line('👁️', 'Showroom', [['कौन सी गाड़ी', v.interestedModel], ['कब आए', v.visitTime ? fmtD(C.istDay(+new Date(v.visitTime))) : ''], ['किसलिए', v.purpose], ['call करनी है', v.nextFollowUp ? fmtD(parseD(String(v.nextFollowUp).slice(0, 10))) : ''], ['नोट', v.notes]]); c.buttons.push({ label: '👁️ Showroom पेज', link: '/visitors' });
  } else if (kind === 'old') { line('♻️', 'पुरानी गाड़ी', [['गाड़ी', P.m], ['नंबर', P.reg]]); c.buttons.push({ label: '♻️ पुरानी गाड़ियाँ', link: '/customers?tab=oldBikes' }); }
  else return null;
  c.say = `${P.n}: ${c.sections[0]?.lines.map(x => x.join(' ')).slice(0, 2).join(', ') || c.sub}।`; return c;
}
module.exports = { R, smallCard };
