// ════════════════════════════════════════════════════════════════════════════
// utils/custApp.js — 📱 ग्राहक ऐप: क्या दिखे, किसे सूचना जाए, सेटिंग 🆕
// ════════════════════════════════════════════════════════════════════════════
// नियम: ग्राहक को यहाँ से चुन-चुनकर भेजे खाने ही मिलते हैं (carOut). पूरा record कभी नहीं भेजते: दाम-मुनाफ़ा, आधार, PAN, हमारे नोट,
// किसने काम किया, stock, दूसरे ग्राहक: इनमें से कुछ भी इस file से बाहर नहीं जाता.
// 💳 बाक़ी पैसा हो तो गाड़ी नंबर और बीमा नंबर की जगह "छिपा है" (मालिक की सेटिंग hold). यह सर्वर पर ही हटता है, ग्राहक के फ़ोन तक जाता ही नहीं.
// ════════════════════════════════════════════════════════════════════════════
const mongoose = require('mongoose');
const H = require('./homeData'), PD = require('./pageData'), RD = require('./reminderData'), C = require('./assistantCore'), CT = require('./contacts'), N = require('./notify'), R = require('./custRoute'), Shop = require('../models/ShopSettings'), { Acc, Thread, News } = require('../models/CustApp');
const M = n => mongoose.models[n], APP = 'https://vp-honda-frontend.vercel.app/my/', n0 = v => Number(v) || 0, r0 = v => Math.round(n0(v));

/** ग्राहक क्या-क्या कर सकता है: चाबी → [निशान, नाम, दुकान में किस नाम से] */
const KINDS = {
  service:   ['🔧', 'सर्विस बुक करें', 'सर्विस बुकिंग'],
  issue:     ['🛠️', 'गाड़ी में दिक्कत', 'गाड़ी में दिक्कत'],
  part:      ['🔩', 'Part मँगवाएँ', 'Part की माँग'],                       // 🆕 सीधे Parts की डिमांड में लिखा जाता है (utils/demand.js)
  complaint: ['📣', 'शिकायत', 'शिकायत'],
  feedback:  ['⭐', 'राय दें', 'राय'],
  video:     ['📹', 'वीडियो कॉल', 'वीडियो कॉल माँगी'],
  ride:      ['🛵', 'Test ride', 'Test ride'],
  paper:     ['📄', 'काग़ज़ माँगें', 'काग़ज़ माँगा'],
  chat:      ['💬', 'बातचीत', 'चैट'],
};
const OLD_ABOUT = 'V P HONDA भोपाल में नरसिंहगढ़ रोड, परवलिया सड़क पर Honda two-wheeler की अधिकृत dealership है। सितंबर 2024 से हम नई गाड़ी, सर्विस, असली parts, बीमा और RTO का काम एक ही जगह करते हैं।';
const STD = {
  // 🆕 सारे शब्द मालिक ऐप से बदल सकते हैं: Reports → सेटिंग्स → ग्राहक ऐप
  title: 'आपका अपना Honda showroom, घर के पास',
  about: 'नरसिंहगढ़ रोड, परवलिया सड़क, भोपाल पर Honda two-wheeler की अधिकृत dealership। सितंबर 2024 से नई गाड़ी, सर्विस, असली parts, बीमा और RTO, सब एक ही छत के नीचे।',
  letter: 'नमस्ते जी 🙏\n\nदोपहिया सिर्फ़ गाड़ी नहीं होती। बच्चों का स्कूल, खेत, दुकान, नौकरी, सब उसी पर चलता है। इसलिए उसे ऐसी जगह से लीजिए जहाँ लोग आपको नाम से जानें और बाद में भी पहचानें।\n\nमैंने फ़ौज में सीखा कि ज़बान दी है तो निभानी है। यहाँ भी यही नियम है: पूरा हिसाब पहले बताएँगे, और कोई कमी रह जाए तो आप सीधे मुझसे कहिए।\n\nएक बार आइए, चाय पर बात करते हैं। गाड़ी लेना ज़रूरी नहीं।',
  sign: 'विष्णु प्रसाद डांगी\nपूर्व सैनिक, V P HONDA',
  cards: [
    { i: '🏡', t: 'घर के पास', d: 'शहर के चक्कर नहीं। समय भी बचेगा, पेट्रोल भी।' },
    { i: '💰', t: 'जेब पर हल्का', d: 'पूरा on-road हिसाब पहले। किस्त, exchange और चालू ऑफ़र भी यहीं।' },
    { i: '⏱️', t: 'एक जगह, सारा काम', d: 'गाड़ी, बीमा, RTO और सर्विस के लिए अलग-अलग नहीं भागना।' },
    { i: '🔩', t: 'असली Honda parts', d: 'सही part लगेगा तो गाड़ी लंबी चलेगी, बार-बार ख़र्च नहीं होगा।' },
    { i: '🔔', t: 'याद हम रखेंगे', d: 'सर्विस और बीमा की तारीख़ आने से पहले आपको बता देंगे।' },
    { i: '🤝', t: 'बाद में भी साथ', d: 'दिक्कत हो तो ऐप में लिखें, बात सीधे सही आदमी तक पहुँचती है।' },
  ],
  photos: [], review: '', route: {},
  why: ['Honda की अधिकृत dealership: असली गाड़ी, असली parts', 'नई गाड़ी, सर्विस, बीमा और RTO एक ही जगह', 'अगली सर्विस और बीमा की तारीख़ हम याद दिलाते हैं', 'आपकी गाड़ी का पूरा हिसाब इसी ऐप में', 'कोई भी शिकायत सीधे मालिक तक पहुँचती है'],
  hours: '', address: 'नरसिंहगढ़ रोड, परवलिया सड़क, भोपाल', map: '', phones: [{ n: 'Showroom', p: '9713394738' }], group: '', price: false, off: [], hold: { on: true, reg: true, ins: true }, welcome: '',
};
const conf = () => RD.keep('custconf', async () => { const c = { ...((await Shop.findOne({ key: 'cust' }).select('cust').lean().catch(() => null))?.cust || {}) }; if (c.about === OLD_ABOUT) delete c.about;      // मालिक ने अपना नहीं लिखा था, तैयार वाला ही सेव हो गया था → नया तैयार वाला दिखे
  return { ...STD, ...c, cards: Array.isArray(c.cards) && c.cards.length ? c.cards : STD.cards, photos: Array.isArray(c.photos) ? c.photos : [], route: c.route && typeof c.route === 'object' ? c.route : {}, hold: { ...STD.hold, ...(c.hold || {}) }, phones: Array.isArray(c.phones) && c.phones.length ? c.phones : STD.phones, why: Array.isArray(c.why) ? c.why : STD.why, off: Array.isArray(c.off) ? c.off : [] }; });
const saveConf = async set => { await Shop.updateOne({ key: 'cust' }, { $set: Object.fromEntries(Object.entries(set).map(([k, v]) => [`cust.${k}`, v])) }, { upsert: true }); RD.clear(); };

/** 🏪 बिना login वाला हिस्सा: showroom का परिचय */
async function shopOut(inside = false) {
  const c = await conf(), main = await Shop.findOne({ key: 'main' }).select('shopLat shopLng workStartTime workEndTime').lean().catch(() => null) || {};
  const map = c.map || (main.shopLat && main.shopLng ? `https://maps.google.com/?q=${main.shopLat},${main.shopLng}` : `https://maps.google.com/?q=${encodeURIComponent('V P HONDA Narsinghgarh Road Parwaliya Sadak Bhopal')}`);
  const hm = t => { const [h, m] = String(t || '').split(':').map(Number); return Number.isFinite(h) ? `${h < 12 ? 'सुबह' : h < 16 ? 'दोपहर' : 'शाम'} ${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''}` : ''; };
  // ⭐ ग्राहकों की असली राय: सिर्फ़ वही जिनके ग्राहक ने "दिखा सकते हैं" कहा और मालिक ने चुनी. औसत सबकी राय का, चुनी हुई का नहीं
  const fb = await RD.keep('custstars', async () => { const l = (await Thread.find({ kind: 'feedback' }).select('name data createdAt').sort({ createdAt: -1 }).limit(500).lean().catch(() => [])).filter(t => t.data?.stars); return { n: l.length, avg: l.length ? Math.round(l.reduce((s, t) => s + t.data.stars, 0) / l.length * 10) / 10 : 0, list: l.filter(t => t.data.ok && t.data.show && t.data.say).slice(0, 8).map(t => ({ n: CT.nice(t.name).split(' ')[0].slice(0, 20), s: t.data.stars, t: String(t.data.say).slice(0, 220), at: t.createdAt })) }; });
  return { title: c.title, letter: c.letter, sign: c.sign, cards: c.cards, photos: c.photos, review: c.review, stars: fb.n >= 5 ? { n: fb.n, avg: fb.avg } : null, says: fb.list, at: main.shopLat && main.shopLng ? [Number(main.shopLat), Number(main.shopLng)] : null, about: c.about, why: c.why, address: c.address, hours: c.hours || (main.workStartTime ? `${hm(main.workStartTime)} से ${hm(main.workEndTime || '19:00')} बजे तक` : ''), map, phones: c.phones, group: inside ? c.group : '', kinds: Object.entries(KINDS).filter(([k]) => !c.off.includes(k)).map(([k, [i, t]]) => ({ k, i, t })), price: c.price };
}
/** 🏷️ सिर्फ़ मॉडल और on-road दाम (मालिक ने चालू किया हो तो) */
async function prices() { const l = M('PriceList') ? await M('PriceList').findOne().sort({ createdAt: -1 }).lean() : null; return (l?.rows || []).filter(r => r.type === 'model' && r.model).map(r => ({ m: String(r.model), ex: r0(r.exShowroom), on: r0(r.offerPrice) || r0(r.grandTotal) })).filter(r => r.ex || r.on); }

/** इस नंबर की गाड़ियाँ: पहला (मुख्य) नंबर यही हो, या दूसरा नंबर हो और दर्ज हो कि "ख़ुद का" है */
async function carsOf(p) {
  const B = await H.base(), self = await require('../models/ContactInfo').findOne({ p }).select('who').lean().catch(() => null), l = [];
  for (const c of B.cust) { const ps = CT.mobs([c.phone, c.mobileNo].filter(Boolean).join('/ ')); if (ps[0] === p || (self?.who === 'self' && ps.includes(p))) l.push({ id: String(c._id), name: c.customerName || c.name || '', d: c._d || 0 }); }
  const mine = new Set(l.map(x => x.id)); for (const r of Object.values(B.remind?.map || {})) if (!r.ours && !mine.has(String(r.customerId || '')) && CT.mobs(r.phone)[0] === p && /^[A-Z]{2}\d/.test(r.regNo || '')) l.push({ id: `car-${r.regNo}`, name: r.customerName || '', d: 0 });
  return l.sort((a, b) => b.d - a.d).slice(0, 6);
}
/** 💳 इस ग्राहक का बाक़ी (EMI अलग: वह बैंक की किस्त है, उससे नंबर नहीं रुकता) */
async function dueOf(id, p) {
  const PT = M('PaymentTracker'), l = PT ? await PT.find({ $or: [{ customerId: id }, { customerPhone: new RegExp(p) }] }).lean() : [], own = l.filter(t => (t.customerId ? String(t.customerId) === id : CT.mobs(t.customerPhone).includes(p)) && t.status !== 'completed');
  const rows = own.map(t => { const d = C.trackerDue(t); return { emi: t.type === 'emi', left: r0(d.remaining), due: t.type === 'emi' ? (d.nextDue ? C.isoDay(d.nextDue) : '') : String(t.dueDate || '').slice(0, 10) }; }).filter(x => x.left > 0);
  if (!rows.some(x => !x.emi)) { const s = (await RD.rows().catch(() => [])).find(r => String(r.customerId || '') === id || (id.startsWith('car-') && r.regNo === id.slice(4))); if (s && n0(s.pendingAmount) > 0 && !s.paymentReceivedDate && !own.length) rows.push({ emi: false, left: r0(s.pendingAmount), due: String(s.paymentDueDate || '').slice(0, 10) }); }
  return rows;
}
const HID = 'छिपा है';
/** ग्राहक को उसकी गाड़ी: सिर्फ़ ये खाने */
async function carOut(x, p, cf) {
  const [d, dues] = await Promise.all([PD.customer({ role: 'admin', staffId: '', name: '' }, x.id), dueOf(x.id, p)]); if (!d) return null;
  const left = dues.filter(t => !t.emi).reduce((s, t) => s + t.left, 0), hold = !!cf.hold.on && left > 0 && !x.id.startsWith('car-'), hr = hold && cf.hold.reg, hi = hold && cf.hold.ins, isDay = s => (/^\d{4}-\d\d-\d\d/.test(String(s || '')) ? String(s).slice(0, 10) : '');
  const own = M('Customer') && mongoose.isValidObjectId(x.id) ? await M('Customer').findById(x.id).select('insNo insCo').lean().catch(() => null) : null;
  const paid = M('PaymentReceipt') ? (await M('PaymentReceipt').find({ customerPhone: new RegExp(p) }).sort({ receiptDate: -1 }).limit(20).select('amount receiptDate receiptNumber paymentMethod').lean()).map(r => ({ d: CT.day(r.receiptDate), a: r0(r.amount), no: r.receiptNumber || '', m: String(r.paymentMethod || '') })) : [];
  return {
    name: d.name, father: d.father, nominee: require('./birthday').nominee(d.nominee)?.name || '',
    model: d.car.model, variant: d.car.variant, color: d.car.color, chassis: d.car.chassis, engine: d.car.engine, key: d.car.key, battery: d.car.battery, sold: isDay(d.car.sold), fin: d.car.fin && !/^cash$/i.test(d.car.fin) ? d.car.fin : '',
    reg: hr ? '' : d.car.reg, regHid: !!(hr && d.car.reg), ins: { end: isDay(d.ins?.end), left: d.ins?.left ?? null, co: own?.insCo || '', no: hi ? '' : own?.insNo || '', hid: !!(hi && own?.insNo) },
    rto: d.rto && !hold ? { done: !!d.rto.done, date: isDay(d.rto.date) } : null, ew: d.ew?.list?.[0] ? { no: String(d.ew.list[0].no || ''), end: isDay(d.ew.list[0].till) } : null,
    next: d.svc?.next ? { d: isDay(d.svc.next.d), n: d.svc.next.n || 0, km: n0(d.svc.next.km), free: /free/i.test(d.svc.next.kind || '') } : null,
    svc: (d.svc?.list || []).slice(0, 30).map(s => ({ d: isDay(s.d), n: s.n || 0, t: String(s.t || '').slice(0, 40), km: n0(s.km), no: s.no || '', amt: n0(s.amt), items: (s.items || []).slice(0, 25).map(i => ({ t: String(i.t).slice(0, 60), q: i.q })) })),
    due: dues.map(t => ({ ...t })), left, hold, paid,
  };
}
/** 📱 ग्राहक ऐप का पहला पन्ना */
async function home(me) {
  const cf = await conf(), cars = await RD.keep(`mycars:${me.p}`, async () => (await Promise.all((await carsOf(me.p)).map(x => carOut(x, me.p, cf).catch(e => { console.error('[my] गाड़ी', e.message); return null; })))).filter(Boolean));
  const [threads, news, info] = await Promise.all([Thread.find({ p: me.p }).select('newC').lean(), newsFor(me.p, cars.length > 0), require('../models/ContactInfo').findOne({ p: me.p }).lean().catch(() => null)]);
  return { name: cars[0]?.name || me.name || '', p: me.p, kind: cars.length ? 'customer' : 'visitor', cars, unread: threads.reduce((s, t) => s + n0(t.newC), 0), news, email: info?.email || '', stop: CT.stopSet(await CT.conf()).has(me.p), shop: await shopOut(true), alt: cars.length ? await altOf(me.p) : [] };
}
const newsFor = async (p, cust) => (await News.find({}).sort({ createdAt: -1 }).limit(40).lean()).filter(n => n.to === 'all' || (n.to === 'sale' ? cust : n.to === 'visit' ? !cust : false)).slice(0, 15).map(n => ({ id: String(n._id), t: n.title, b: n.body, at: n.createdAt }));
/** इसी ग्राहक के बिल पर लिखे दूसरे नंबर (आख़िरी 4 अंक), ताकि वह ख़ुद बता दे कि किसका है */
async function altOf(p) { const l = (await CT.all()).list; return l.filter(x => x.two === p && !x.whoBy).slice(0, 2).map(x => ({ k: x.p.slice(-4) })); }

// ── 🔔 सूचना ──────────────────────────────────────────────────────────────────
/** ग्राहकों के फ़ोन पर. यह सूची स्टाफ़ के फ़ोन वाली (PushSubscription) से अलग है: दुकान के रिमाइंडर ग्राहक को कभी नहीं जा सकते */
async function pushCust(ps, title, body, url = '/my/', tag = '', extra = {}) {
  try {
    const l = await Acc.find({ ...(ps ? { p: { $in: ps } } : {}), on: { $ne: false } }).select('p devices').lean(), web = require('web-push'), payload = JSON.stringify({ title, body: String(body || '').slice(0, 180), url, tag: tag || `vpc-${Date.now()}`, ...extra }); let sent = 0; const got = new Set();
    for (const a of l) { const dead = []; await Promise.all((a.devices || []).filter(d => d.push?.endpoint).map(async d => { try { await web.sendNotification(d.push, payload, { TTL: 86400, urgency: 'high', timeout: 10000 }); sent++; got.add(a.p); } catch (e) { if ([404, 410].includes(e.statusCode)) dead.push(d.k); } })); if (dead.length) await Acc.updateOne({ p: a.p }, { $set: { devices: a.devices.map(d => (dead.includes(d.k) ? { ...d, push: null } : d)) } }).catch(() => {}); }
    return { sent, people: got.size };
  } catch (e) { console.error('[my] सूचना', e.message); return { sent: 0, people: 0 }; }
}
/** 🆕 🧭 दुकान में किसे: जिसका काम है वही (utils/custRoute.js), और हर बात मालिक को भी. dept न दो तो kind से.  → { n, dept, names } */
const staffAll = async () => { const T = await require('./perms').table(); return [...new Map([...T.by.values()].map(x => [x.id, x])).values()]; };
async function pushShop(kind, title, body, url, dept) {
  try {
    const D = R.DEPT[dept] ? dept : kind === 'code' ? 'front' : R.deptOf(kind, body), cf = await conf(), who = R.people(D, await staffAll(), cf.route, kind === 'part' ? 'parts' : 'capp'), tag = `vph-cust-${Date.now()}`, extra = kind === 'video' ? { requireInteraction: true } : {}, names = who.map(x => x.name.split(' ')[0]);
    const list = kind === 'complaint' ? [...who, ...(await staffAll()).filter(x => x.role === 'manager' && x.keys.has('capp'))] : who;      // शिकायत मैनेजर को भी
    const [a, b] = await Promise.all([N.push([...new Set(list.map(x => x.id))], title, body, url, tag, extra), N.push(['admin-1'], title, `${body}${names.length ? `\n→ ${names.join(', ')} को भी गया` : ''}`, url, tag, extra)]);
    return { n: a + b, dept: D, names };
  } catch (e) { console.error('[my] दुकान को सूचना', e.message); return { n: 0, dept: '', names: [] }; }
}
/** 🆕 🔒 किसी ग्राहक पर ताला लगा → मालिक के फ़ोन पर, ताकि वह फ़ोन करे तो उसी समय हटा सकें */
async function lockNote(p) { const k = (await CT.all().catch(() => null))?.list.find(x => x.p === p); return N.push(['admin-1'], `🔒 ${k?.n || p} पर login का ताला लगा`, 'बहुत बार code माँगा। फ़ोन करके आएँ तो यहाँ से हटा दें।', '/cust-app?tab=code', `vph-lock-${p}`); }
/** Dashboard और popup: कितनों का जवाब बाक़ी */
const brief = () => RD.keep('custbrief', async () => { const l = await Thread.find({ newS: { $gt: 0 } }).select('kind name last').sort({ last: -1 }).limit(100).lean(), codes = await require('../models/CustApp').Code.countDocuments({ why: 'login', used: 0, sent: '', exp: { $gt: new Date() } }); return { n: l.length, bad: l.filter(x => ['complaint', 'issue', 'video'].includes(x.kind)).length, codes, top: l.slice(0, 5).map(x => ({ name: x.name || 'ग्राहक', what: (KINDS[x.kind] || KINDS.chat)[2] })) }; });

module.exports = { KINDS, STD, APP, HID, conf, saveConf, shopOut, prices, carsOf, dueOf, carOut, home, pushCust, pushShop, staffAll, lockNote, brief };
