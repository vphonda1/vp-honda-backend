// ════════════════════════════════════════════════════════════════════════════
// utils/contacts.js — 📇 पूरे ऐप में जहाँ-जहाँ मोबाइल या ईमेल है, सबकी एक सूची 🆕
// ════════════════════════════════════════════════════════════════════════════
// कहाँ से: गाड़ी बिक्री (customers), सर्विस (Excel की Record sheet, bill, सर्विस फ़ॉर्म), Quotation, Showroom (visitors), Parts की डिमांड,
//          नॉमिनी (customers.nomineePhone), उधारी, बुकिंग, Pickup/Drop, पुरानी गाड़ी.
// एक नंबर = एक आदमी; वह जिस-जिस जगह है उसकी तारीख़ g में. दुकान और स्टाफ़ के अपने नंबर इसमें नहीं आते.
// इस्तेमाल: routes/msg.js (📇 सूची, 📣 सबको भेजना), utils/msgEngine.js
// ════════════════════════════════════════════════════════════════════════════
const mongoose = require('mongoose');
const H = require('./homeData'), S = require('./saleSync'), { keep, clear } = require('./reminderData'), Info = require('../models/ContactInfo'), Shop = require('../models/ShopSettings');

require('../models/CustApp');
const M = n => mongoose.models[n], OWN = ['9713394738'];
const iso = ms => (ms === null || ms === undefined || Number.isNaN(+ms) ? '' : new Date(+ms + 330 * 60000).toISOString().slice(0, 10));
const day = v => { if (!v) return ''; const s = String(v); if (/^\d{4}-\d\d-\d\d/.test(s) && s.length === 10) return s; const d = /^\d{12,14}$/.test(s) ? new Date(+s) : new Date(s); return Number.isNaN(+d) ? '' : iso(+d); };
/** "98931 11111/ 9425222222" → ['9893111111','9425222222'] ; जो मोबाइल हो ही नहीं सकता वह नहीं */
const mobs = v => [...new Set(S.phones(String(v ?? '').replace(/(\d{5})[\s-]+(\d{5})(?!\d)/g, '$1$2')))].filter(p => /^[6-9]\d{9}$/.test(p) && !/^(\d)\1{9}$/.test(p));
const mailOf = v => (/^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z]{2,}$/i.test(String(v || '').trim()) ? String(v).trim().toLowerCase() : '');
const nice = s => String(s || '').replace(/^\d+\s*/, '').replace(/\s+/g, ' ').trim();

/** ⚙️ संदेश की सेटिंग (मालिक की चुनी हुई बातें, रोके गए नंबर) */
const conf = async () => (await Shop.findOne({ key: 'msg' }).select('msg').lean().catch(() => null))?.msg || {};
const stopSet = c => new Set((Array.isArray(c.stop) ? c.stop : []).map(String));

const all = () => keep('contacts', async () => {
  const B = await H.base(), get = (n, sel, q = {}) => (M(n) ? M(n).find(q).select(sel).lean().catch(() => []) : Promise.resolve([]));
  const [more, people, vmail, quotes, sc, trk, appt, pick, old, info, cfg, inApp] = await Promise.all([
    get('Customer', 'email nomineeName nomineePhone'), get('Staff', 'phone', { active: { $ne: false } }), get('Visitor', 'phone email party purpose'),
    get('Quotation', 'customerName mobile phone email model vehicleModel date createdAt status followupDate followUpDate'), get('ServiceCustomer', 'customerName phone email vehicleModel registrationNo createdAt'),
    get('PaymentTracker', 'customerName customerPhone altPhone vehicleModel regNo customerId pendingAmount entries.amount createdAt', { status: 'active' }), get('Appointment', 'customerName customerPhone email date'),
    get('PickupDrop', 'customerName customerPhone vehicleModel scheduled'), get('OldBike', 'exchangeCustName exchangeCustMob exchangeDate buyerName buyerMob sellDate veh'), Info.find({}).lean().catch(() => []), conf(), get('CustAccount', 'p form', { on: { $ne: false } }),
  ]);
  const ours = new Set([...OWN, ...people.flatMap(s => mobs(s.phone))]), stop = stopSet(cfg), by = new Map(), bad = [], main = new Map();
  /** g: sale | svc | quote | visit | nom | due | etc ; d = उस जगह की ताज़ा तारीख़ */
  const put = (raw, name, g, d, o = {}) => {
    const l = mobs(raw); if (!l.length) { if (String(raw || '').trim() && name) bad.push({ n: nice(name), v: String(raw).trim().slice(0, 30), g, to: o.to || '' }); return null; }
    let first = null;
    if (g !== 'nom' && g !== 'with') main.set(l[0], (main.get(l[0]) || new Map()).set(S.nameKey(nice(name)), nice(name)));
    for (const [i, p] of l.entries()) {
      if (ours.has(p)) continue; let x = by.get(p); if (!x) by.set(p, x = { p, n: '', e: '', g: {}, veh: '', reg: '', to: '' }); first ||= x;
      const top = g === 'sale' || (!x.g.sale && (!x.n || (d || '') >= (x._d || ''))); if (nice(name) && (top || !x.n)) { x.n = nice(name); x._d = d || ''; if (o.veh) x.veh = o.veh; if (o.reg) x.reg = o.reg; }
      if (!x.veh && o.veh) x.veh = o.veh; if (!x.reg && o.reg) x.reg = o.reg; if (o.to && (!x.to || g === 'sale')) x.to = o.to; if (!x.e && mailOf(o.e)) x.e = mailOf(o.e); if (i && l[0] !== p && by.get(l[0])?.two !== p && !x.two) { x.two = l[0]; x.twoOf = nice(name); }      // उसी बिल पर लिखा दूसरा नंबर
      if (!(g in x.g) || (d || '') > x.g[g]) x.g[g] = d || '';
    }
    return first;
  };
  const noNom = [], xtra = new Map(more.map(c => [String(c._id), c])), vm = new Map(vmail.map(v => [String(v._id), v]));
  for (const c of B.cust) {
    const id = String(c._id), n = c.customerName || c.name, to = `/customer-profile/${id}`; put([c.phone, c.mobileNo].filter(Boolean).join('/ '), n, 'sale', iso(c._d), { veh: c.vehicleModel, reg: c.registrationNo, to, e: xtra.get(id)?.email });
    const z = xtra.get(id) || {}, nm = require('./birthday').nominee(z.nomineeName); if (nm) { const x = z.nomineePhone ? put(z.nomineePhone, nm.name, 'nom', iso(c._d), { to }) : null; if (x) { x.of = nice(n); x.nomN = nice(nm.name); x.ofRel = nm.rel || ''; } else noNom.push({ id, n: nice(nm.name), rel: nm.rel, of: nice(n), d: iso(c._d) }); }
  }
  for (const r of Object.values(B.remind?.map || {})) { const d = r.lastVisit?.date || (r.vd || []).map(v => v[0]).sort().at(-1); if (d) put(r.phone, r.customerName, 'svc', d, { veh: r.vehicle, reg: /^[A-Z]{2}\d/.test(r.regNo || '') ? r.regNo : '', to: r.customerId ? `/customer-profile/${r.customerId}` : `/customer-profile/car-${encodeURIComponent(r.regNo)}` }); }
  for (const b of B.bills) if (b._t === 'service') put(b.customerPhone, b.customerName, 'svc', iso(b._d), { veh: b.vehicle, reg: b.regNo });
  for (const x of sc) put(x.phone, x.customerName, 'svc', day(x.createdAt), { veh: x.vehicleModel, reg: x.registrationNo, e: x.email, to: `/customer-profile/${x._id}` });
  for (const q of quotes) { const x = put(q.mobile || q.phone, q.customerName, 'quote', day(q.date || q.createdAt), { veh: q.model || q.vehicleModel, e: q.email, to: '/quotation' }); if (x) x.heat = q.status || ''; }
  for (const v of B.visitors) {      // 🆕 किसलिए आए, और साथ वाले अलग (साथ वाले इंक्वायरी में नहीं गिने जाते)
    const z = vm.get(String(v._id)) || {}, x = put(v.phone, v.name, 'visit', iso(v._d), { veh: v.interestedModel, e: z.email, to: '/visitors' }); if (x) x.why = z.purpose || v.purpose || '';
    for (const w of z.party || []) if (w.phone) { const y = put(w.phone, w.name || `${nice(v.name)} के साथ`, 'with', iso(v._d), { to: '/visitors' }); if (y) y.withOf = nice(v.name); }
  }
  for (const t of trk) { const left = Math.max(0, (Number(t.pendingAmount) || 0) - (t.entries || []).reduce((s, e) => s + (Number(e.amount) || 0), 0)); if (left > 0) put(t.customerPhone || t.altPhone, t.customerName, 'due', day(t.createdAt), { veh: t.vehicleModel, reg: t.regNo, to: /^[0-9a-f]{24}$/i.test(t.customerId || '') ? `/customer-profile/${t.customerId}` : '/payments' }); }
  for (const a of appt) put(a.customerPhone, a.customerName, 'etc', day(a.date), { e: a.email, to: '/calendar' });
  for (const d of await get('PartDemand', 'name p model reg createdAt', { who: 'cust' })) put(d.p, d.name, 'etc', day(d.createdAt), { veh: d.model, reg: d.reg, to: '/parts?tab=demand' });      // 🆕 📝
  for (const a of pick) put(a.customerPhone, a.customerName, 'etc', day(a.scheduled), { veh: a.vehicleModel, to: '/pickup-drop' });
  for (const o of old) { put(o.exchangeCustMob, o.exchangeCustName, 'etc', day(o.exchangeDate), { veh: o.veh }); put(o.buyerMob, o.buyerName, 'etc', day(o.sellDate), { veh: o.veh }); }
  for (const a of inApp) if (a.form?.at) put(a.p, a.form.name, a.form.want === 'new' ? 'visit' : 'etc', day(a.form.at), { veh: a.form.cars?.[0]?.model, reg: a.form.cars?.[0]?.reg, to: '/cust-app?tab=new' });      // 🆕 📱 ऐप में ख़ुद फ़ॉर्म भरा
  for (const i of info) { const x = by.get(i.p); if (!x) continue; if (mailOf(i.email)) x.e = mailOf(i.email); if (i.ok) x.ok = 1; if (i.who) Object.assign(x, { who: i.who, whoN: i.whoN || '', rel: i.rel || '', whoBy: i.whoBy || '' }); }
  for (const a of inApp) { const x = by.get(a.p); if (x) x.app = 1; }      // 📱 ग्राहक ऐप जुड़ा है
  // 🆕 दूसरा नंबर. वही नंबर किसी और नाम के record पर पहला नंबर है → वह अपने आप में एक आदमी है (also). नॉमिनी के मोबाइल से मिला → नॉमिनी का
  for (const x of by.values()) if (x.two) {
    const own = [...(main.get(x.p) || [])].filter(([k]) => k && k !== S.nameKey(x.twoOf)); if (own.length) { x.also = x.twoOf; x.n = own[0][1]; delete x.two; }
    else if (!x.who && x.nomN) Object.assign(x, { who: 'nom', whoN: x.nomN, rel: x.ofRel || '', whoBy: 'नॉमिनी के नंबर से मिला' });
  }
  for (const x of by.values()) if (x.two) { const a = by.get(x.two); if (a && a.two !== x.p) { if (!x.e) x.e = a.e; else if (!a.e) a.e = x.e; } }      // ईमेल दोनों नंबरों पर एक
  // जिसने मना किया, उसका दूसरा नंबर और वही ईमेल भी रुके
  const no = x => stop.has(x.p) || (x.two && stop.has(x.two)) || (x.e && stop.has(x.e)), noMail = new Set([...by.values()].filter(no).map(x => x.e).filter(Boolean));
  const list = [...by.values()].map(({ _d, ...x }) => ({ ...x, ...(no(x) || (x.e && noMail.has(x.e)) ? { stop: 1 } : {}) })).sort((a, b) => a.n.localeCompare(b.n));
  const seen = new Set(), badList = bad.filter(x => { const k = `${x.n}|${x.v}`; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 200);
  return { list, bad: badList, noNom, ours: [...ours] };
});
/** 🆕 दूसरा नंबर किसका है. नॉमिनी का हो तो उस ग्राहक के नॉमिनी के मोबाइल में भी */
const WHO = ['self', 'nom', 'fam', 'other', 'bad'];
async function setWho(p, { who, name = '', rel = '', by = '' }) {
  const ph = mobs(p)[0]; if (!ph || (who && !WHO.includes(who))) throw Object.assign(new Error('किसका नंबर है, सूची में से चुनें।'), { http: 400 });
  const x = (await all()).list.find(z => z.p === ph), C = M('Customer'), c = x?.two && C ? (await C.find({ phone: new RegExp(x.two) }).select('phone mobileNo nomineeName nomineePhone').lean()).find(z => mobs([z.phone, z.mobileNo].filter(Boolean).join('/ ')).includes(ph)) : null, nm = c ? require('./birthday').nominee(c.nomineeName) : null;
  if (who === 'nom') { name = nice(nm?.name) || name; rel = nm?.rel || rel; if (c && !c.nomineePhone) await C.updateOne({ _id: c._id }, { $set: { nomineePhone: ph } }, { strict: false }); }
  await Info.updateOne({ p: ph }, { $set: { who, whoN: nice(name).slice(0, 40), rel: nice(rel).slice(0, 20), whoBy: who ? by : '' } }, { upsert: true }); clear(); return { who, whoN: nice(name), rel, whoBy: by };
}
/** 📇 ईमेल भरना या बदलना: यहाँ और बिक्री वाले ग्राहक के record में. ख़ाली भेजें तो हटे */
async function setMail(p, email, by = '') {
  const ph = mobs(p)[0], e = mailOf(email); if (!ph || (email && !e)) return false;
  await Info.updateOne({ p: ph }, { $set: { email: e, by } }, { upsert: true });
  const C = M('Customer'); if (C) for (const c of await C.find({ phone: new RegExp([...ph].join('[\\s-]*')) }).select('email').lean()) if ((c.email || '') !== e) await C.updateOne({ _id: c._id }, { $set: { email: e } }, { strict: false });
  clear(); return true;
}
module.exports = { setWho, all, conf, stopSet, setMail, mobs, mailOf, nice, day };
