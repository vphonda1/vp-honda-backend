// ════════════════════════════════════════════════════════════════════════════
// utils/saleSync.js — 🆕 🏍️ एक बिक्री = एक record, चाहे Excel से आए या ऐप के फ़ॉर्म से
// ════════════════════════════════════════════════════════════════════════════
// पहले हर Excel import पूरी ग्राहक सूची मिटाकर नई डालता था — ऐप से भरी बिक्री मिट जाती
// और हर ग्राहक की id बदल जाती. अब दोनों मिलते हैं (mergeExcel):
//   • Excel में जो लिखा है वही चलेगा — ऐप वाला मान बदल जाएगा
//   • Excel में ख़ाली है और ऐप से भरा था (appFields) → ऐप वाला बना रहेगा
//   • ऐप से भरी बिक्री Excel में अभी नहीं → रखी जाएगी (source:'app', inExcel:false)
//   • Excel से आई थी और अब Excel में नहीं → हटेगी (पहले जैसा; backup रहता है)
// वही गाड़ी पहचानने का क्रम: चेसिस → इंजन → S No + नाम → मोबाइल + नाम  (findMatch)
//
// linkSale() — फ़ॉर्म सेव होते ही बाक़ी जगह: 🚗 RTO · 🚚 स्टॉक · 🔧 सर्विस/बीमा की याद · 💰 बाक़ी पैसा
// ════════════════════════════════════════════════════════════════════════════
const mongoose       = require('mongoose');
const Customer       = require('../models/Customer');
const Rto            = require('../models/RtoRecord');
const PaymentTracker = require('../models/PaymentTracker');

const DAY = 86400000;
const istToday = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const addDays = (s, n) => new Date(Date.parse(`${s}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const isDay = s => { const t = /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) ? new Date(`${s}T00:00:00Z`) : null; return !!t && !Number.isNaN(+t) && t.toISOString().slice(0, 10) === String(s); };
const realReg = s => /^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{3,4}$/.test(String(s || '').toUpperCase().replace(/[\s-]/g, ''));
const regKey = s => String(s || '').toUpperCase().replace(/[\s-]/g, '');

// cost_detl के कॉलम — दोनों तरफ़ यही नाम (frontend: utils/excelImporters.js costDetlToCustomer)
const TEXT = ['sNo', 'customerName', 'fatherName', 'phone', 'aadhar', 'pan', 'address', 'district', 'pinCode', 'state', 'dob', 'nomineeName',
  'vehicleModel', 'variant', 'vehicleColor', 'engineNo', 'chassisNo', 'registrationNo', 'keyNo', 'batteryNo', 'invoiceDate', 'financeCompany', 'mfgDate', 'gift'];
const NUM = ['price', 'insurance', 'rto', 'downPay', 'oldVehAmt', 'disburse', 'swAccsr', 'helmet', 'fincrPay', 'loseBaki', 'ew', 'insDepo', 'insPay'];      // 🆕 insDepo, insPay: Insurence sheet (utils/insBook.js)
const FIELDS = [...TEXT, ...NUM];
/** 🆕 cost_detl के नए कॉलम (Email, Insu Company… और Intimation के खाने intim में). Excel में भरा हो तभी बदलते हैं, ख़ाली से कुछ नहीं मिटता */
const MORE = ['email', 'nomineePhone', 'insCo', 'insNo', 'insDate'];
function moreOf(r, e = {}) {
  const set = {}; for (const f of MORE) { const v = String(r[f] ?? '').trim(); if (v && v !== String(e[f] ?? '')) set[f] = v; }
  if (r.intim && typeof r.intim === 'object') { const was = e.intim || {}, add = Object.fromEntries(Object.entries(r.intim).filter(([k, v]) => (Array.isArray(v) ? v.length : String(v ?? '').trim()) && JSON.stringify(was[k]) !== JSON.stringify(v))); if (Object.keys(add).length) set.intim = { ...was, ...add }; }
  return set;
}
/** दुकान का अपना ख़र्च/मुनाफ़ा वाला हिस्सा — स्टाफ़ को नहीं */
const OWNER_ONLY = ['swAccsr', 'helmet', 'fincrPay', 'loseBaki', 'ew', 'insDepo', 'insPay'];
/** ग्राहक सूची (GET /api/customers) में नहीं भेजते — सूची हल्की रहे; पूरा ब्योरा फ़ॉर्म में */
const LIST_HIDE = ['downPay', 'oldVehAmt', 'disburse', ...OWNER_ONLY, 'insNote', 'gift', 'mfgDate', 'dueAmount', 'dueDate', 'appFields', 'formId', 'stockId', 'filledBy', 'excelAt', 'acc', 'intim'];

const val = (f, v) => (NUM.includes(f) ? (Number(v) || 0) : String(v ?? '').trim());
const blank = (f, v) => (NUM.includes(f) ? !(Number(v) || 0) : !String(v ?? '').trim());

// ── वही गाड़ी? ─────────────────────────────────────────────────────────────────
const digits = s => String(s ?? '').replace(/\D/g, '');
const code = s => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/O/g, '0');     // चेसिस में O अक्षर होता ही नहीं
const tail = s => { const d = digits(s); return d.length >= 6 ? d.slice(-6) : ''; };
const phones = s => String(s ?? '').match(/\d{10}/g) || (digits(s).length >= 10 ? [digits(s).slice(-10)] : []);
const phone1 = s => phones(s)[0] || '';
const nameKey = s => String(s ?? '').toUpperCase().replace(/[^A-Z\u0900-\u097F]/g, '');
const modelKey = s => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

function indexOf(list) {
  const ix = { id: new Map(), ch: new Map(), ch6: new Map(), en6: new Map(), sno: new Map(), ph: new Map() };
  const put = (m, k, c) => { if (!k) return; const l = m.get(k); if (l) l.push(c); else m.set(k, [c]); };
  for (const c of list) {
    ix.id.set(String(c._id), c);
    if (code(c.chassisNo).length >= 14) put(ix.ch, code(c.chassisNo), c);
    put(ix.ch6, tail(c.chassisNo), c); put(ix.en6, tail(c.engineNo), c);
    put(ix.sno, String(c.sNo || '').trim().toUpperCase(), c);
    for (const p of phones(c.phone || c.mobileNo)) put(ix.ph, p, c);
  }
  return ix;
}
const nameOf = c => nameKey(c.customerName || c.name);
const samePerson = (a, b) => (!!nameOf(a) && nameOf(a) === nameOf(b)) || phones(a.phone || a.mobileNo).some(p => phones(b.phone || b.mobileNo).includes(p));

/** x (Excel की पंक्ति / फ़ॉर्म) किस मौजूदा record की है? used = जो पहले ही जुड़ चुके */
function findMatch(x, ix, used = new Set()) {
  const free = l => (l || []).filter(c => !used.has(String(c._id)));
  const full = code(x.chassisNo), t6 = tail(x.chassisNo), e6 = tail(x.engineNo);
  if (full.length >= 14) { const m = free(ix.ch.get(full)); if (m.length) return m[0]; }
  // स्टॉक से सिर्फ़ आख़िरी अंक भरे हों ("G713988") — पूरा नंबर आने पर भी वही गाड़ी
  if (t6) {
    const m = free(ix.ch6.get(t6)).filter(c => full.length < 14 || code(c.chassisNo).length < 14 || (e6 && tail(c.engineNo) === e6) || samePerson(c, x));
    if (m.length) return m.find(c => samePerson(c, x)) || m[0];
  }
  if (e6) { const m = free(ix.en6.get(e6)).filter(c => samePerson(c, x) || !tail(c.chassisNo)); if (m.length) return m[0]; }
  const sno = String(x.sNo || '').trim().toUpperCase();
  if (sno) { const m = free(ix.sno.get(sno)).filter(c => nameOf(c) && nameOf(c) === nameOf(x)); if (m.length === 1) return m[0]; }
  for (const p of phones(x.phone || x.mobileNo)) {
    const m = free(ix.ph.get(p)).filter(c => nameOf(c) === nameOf(x) && (
      !tail(c.chassisNo) || !t6                                                                       // एक तरफ़ चेसिस लिखा ही नहीं
      || (c.source === 'app' && !c.inExcel && modelKey(c.vehicleModel) === modelKey(x.vehicleModel)   // ऐप में चेसिस ग़लत टाइप हुआ था
          && isDay(c.invoiceDate) && isDay(x.invoiceDate) && Math.abs(Date.parse(c.invoiceDate) - Date.parse(x.invoiceDate)) <= 5 * DAY)));
    if (m.length === 1) return m[0];
  }
  return null;
}

// ── customerCode (UNIQUE index) ────────────────────────────────────────────────
const genCode = i => `VPC-${Date.now().toString(36).toUpperCase()}-${String(i + 1).padStart(4, '0')}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
function withCodes(list) {
  const seen = new Set();
  return list.map((c, i) => {
    const o = { ...c };
    let k = o.customerCode ? String(o.customerCode) : '';
    if (!k || seen.has(k)) k = genCode(i);
    seen.add(k); o.customerCode = k;
    return o;
  });
}

const write = async (ops) => { for (let i = 0; i < ops.length; i += 500) await Customer.bulkWrite(ops.slice(i, i + 500), { ordered: false }); };

/** 📥 Excel (cost_detl) की पूरी सूची मिलाओ. beforeWrite = लिखने से ठीक पहले (backup) */
async function mergeExcel(rows, { beforeWrite } = {}) {
  const old = await Customer.find({}).lean();
  const ix = indexOf(old), used = new Set(), ops = [], fresh = [], touched = [];
  let updated = 0, same = 0, filled = 0;
  const now = new Date().toISOString();
  for (const r of rows) {
    const x = {}; for (const f of FIELDS) if (r[f] !== undefined) x[f] = val(f, r[f]);
    const e = findMatch(x, ix, used);
    if (!e) { fresh.push({ ...r, ...x, source: 'excel', inExcel: true }); continue; }
    used.add(String(e._id));
    const mine = new Set(Array.isArray(e.appFields) ? e.appFields : []), set = {};
    for (const f of Object.keys(x)) {
      if (blank(f, x[f])) {
        if (blank(f, e[f])) continue;
        if (mine.has(f)) { filled++; continue; }                     // Excel में ख़ाली, ऐप से भरा — ऐप वाला रहे
        set[f] = x[f];
      } else {
        mine.delete(f);
        if (val(f, e[f]) !== x[f]) set[f] = x[f];
      }
    }
    Object.assign(set, moreOf(r, e));      // 🆕
    const changed = Object.keys(set).length > 0;
    if (changed) updated++; else same++;
    if (e.inExcel !== true) { set.inExcel = true; if (!e.source) set.source = 'excel'; if (e.source === 'app') set.excelAt = now; }
    if (mine.size !== (e.appFields || []).length) set.appFields = [...mine];
    if (Object.keys(set).length) ops.push({ updateOne: { filter: { _id: e._id }, update: { $set: set } } });
    if (changed && (e.source === 'app' || linkMoved(e, { ...e, ...set }))) touched.push({ ...e, ...set });      // 🆕 Excel वाला ग्राहक बदला तो भी बाक़ी पेज
  }
  const left = old.filter(c => !used.has(String(c._id)));
  const kept = left.filter(c => c.source === 'app' && !c.inExcel), gone = left.filter(c => !(c.source === 'app' && !c.inExcel));
  if (ops.length || fresh.length || gone.length) {
    if (beforeWrite) await beforeWrite();
    // पहले नए डालो, फिर बदलो, आख़िर में हटाओ — बीच में रुके तो भी सूची ख़ाली न हो
    if (fresh.length) await Customer.insertMany(withCodes(fresh), { ordered: false });
    await write(ops);
    if (gone.length) await Customer.deleteMany({ _id: { $in: gone.map(c => c._id) } });
  }
  await relinkAll(touched);
  return { added: fresh.length, updated, same, removed: gone.length, filled,
    kept: kept.map(c => ({ id: String(c._id), name: c.customerName || c.name || '', model: c.vehicleModel || '', date: c.invoiceDate || '' })) };
}

/** ऐप के पेज से आया बदलाव (Vehicle Sales / ग्राहक पेज) — सिर्फ़ जोड़ता/बदलता है, किसी को हटाता नहीं */
const relinkAll = async l => { for (let i = 0; i < Math.min(l.length, 400); i += 5) await Promise.all(l.slice(i, i + 5).map(c => relink(c).catch(err => console.warn('[sale] link:', err.message)))); };
async function upsertFromApp(rows, { fillOnly = false } = {}) {
  const moved = [];
  const old = await Customer.find({}).lean();
  const ix = indexOf(old), used = new Set(), ops = [], fresh = [];
  for (const r of rows) {
    const { _id, ...body } = r;
    const e = (_id && ix.id.get(String(_id))) || findMatch(body, ix, used);
    if (!e) { fresh.push({ ...body, source: 'app', inExcel: false, appFields: FIELDS.filter(f => body[f] !== undefined && !blank(f, body[f])) }); continue; }
    used.add(String(e._id));
    const mine = new Set(Array.isArray(e.appFields) ? e.appFields : []), set = {};
    for (const f of FIELDS) {
      if (body[f] === undefined || val(f, e[f]) === val(f, body[f])) continue;
      if (fillOnly && !blank(f, e[f])) continue;                                    // 🆕 स्टाफ़: भरा हुआ खाना नहीं बदलता
      set[f] = val(f, body[f]);
      if (blank(f, set[f])) mine.delete(f); else mine.add(f);
    }
    if (Object.keys(set).length) { ops.push({ updateOne: { filter: { _id: e._id }, update: { $set: { ...set, appFields: [...mine] } } } }); if (linkMoved(e, { ...e, ...set })) moved.push({ ...e, ...set }); }
  }
  if (fresh.length) await Customer.insertMany(withCodes(fresh), { ordered: false });
  await write(ops);
  await relinkAll(moved);                       // 🆕
  return { added: fresh.length, updated: ops.length };
}

// ════════════════════════════════════════════════════════════════════════════
// 🔗 एक बिक्री → बाक़ी सब जगह
// ════════════════════════════════════════════════════════════════════════════
const SD = () => mongoose.models.ServiceData || null;
/** सर्विस record की चाबी — गाड़ी नंबर; अभी न आया हो तो चेसिस से (TEMP-…), नंबर आते ही बदल जाती है */
const sdKeyOf = c => (realReg(c.registrationNo) ? regKey(c.registrationNo) : tail(c.chassisNo) ? `TEMP-${tail(c.chassisNo)}` : '');

/** TEMP वाली चाबी का सर्विस data असली गाड़ी नंबर पर ले जाओ */
async function moveServiceKey(from, to) {
  const M = SD();
  if (!M || !from || !to || from === to) return;
  const a = await M.findOne({ regNo: from }).lean();
  if (!a) return;
  const b = await M.findOne({ regNo: to }).lean(), set = {};
  for (const [k, v] of Object.entries(a)) {
    if (['_id', '__v', 'regNo', 'createdAt', 'updatedAt'].includes(k) || v === '' || v === null || v === undefined) continue;
    if (k === 'services') { set.services = [...(b?.services || []), ...v]; continue; }
    if (!b || b[k] === undefined || b[k] === null || b[k] === '' || b[k] === 0) set[k] = v;
  }
  await M.findOneAndUpdate({ regNo: to }, { $set: { ...set, regNo: to } }, { upsert: true, new: true });
  await M.deleteMany({ regNo: from });
  await PaymentTracker.updateMany({ sdKey: from }, { $set: { sdKey: to } });
}

const rtoFind = async (c) => {
  const byId = await Rto.findOne({ customerId: String(c._id) }).lean();
  if (byId) return byId;
  const t = tail(c.chassisNo);
  if (t) { const l = (await Rto.find({ chassisNo: new RegExp(`${t}$`) }).limit(5).lean()).filter(r => samePerson({ customerName: r.name, phone: r.phone }, c)); if (l.length) return l[0]; }
  const s = String(c.sNo || '').trim().toUpperCase();
  const r = s ? await Rto.findOne({ key: `S:${s}` }).lean() : null;
  return r && nameKey(r.name) === nameOf(c) ? r : null;
};

/**
 * RTO, सर्विस/बीमा की याद और बाक़ी पैसा — फ़ॉर्म सेव होने पर, और Excel से मान बदलने पर (quiet).
 * लौटाता है: किस-किस जगह पहुँचा (फ़ॉर्म की ✅ सूची)
 */
async function linkSale(c, { quiet = false } = {}) {
  const done = {}, id = String(c._id), today = istToday();
  const ph = phone1(c.phone), reg = realReg(c.registrationNo) ? regKey(c.registrationNo) : '';
  const sale = isDay(c.invoiceDate) ? c.invoiceDate : '', ins = isDay(c.insDate) ? c.insDate : '';

  // 🚗 RTO
  const r = await rtoFind(c), t = tail(c.chassisNo);
  const set = { name: c.customerName || '', father: c.fatherName || '', model: c.vehicleModel || '', color: c.vehicleColor || '', finance: c.financeCompany || '',
    rtoAmount: Number(c.rto) || 0, customerId: id };
  if (ph) set.phone = ph;
  if (c.chassisNo) set.chassisNo = String(c.chassisNo).toUpperCase();
  if (sale) set.saleDate = sale;
  if (ins) set.insDate = ins;
  if (reg) set.regNo = reg;
  if (quiet && r) for (const k of ['name', 'father', 'model', 'color', 'finance', 'rtoAmount']) if (!set[k]) delete set[k];      // 🆕 यहाँ ख़ाली हो तो RTO में भरा हुआ न मिटे
  if (r) { await Rto.findByIdAndUpdate(r._id, { $set: set }); done.rto = reg || r.rtoDate || r.doneInApp ? 'done' : 'pending'; }
  else if (!quiet && t && (reg || (sale && sale >= addDays(today, -60)))) {
    await Rto.create({ ...set, key: `C:${t}`, sNo: '', source: 'form', doneInApp: false });
    done.rto = reg ? 'done' : 'pending';
  }
  if (done.rto === 'pending') { if (ins) done.rtoBy = addDays(ins, 7); else done.noIns = true; }      // 🆕 बीमा हुए बिना RTO की गिनती शुरू नहीं होती

  // 🔧 पहली सर्विस और 🛡️ बीमा की याद
  const M = SD(), key = sdKeyOf(c);
  if (M && key) {
    if (reg && t) await moveServiceKey(`TEMP-${t}`, reg);
    const s = { regNo: key, customerId: id, customerName: c.customerName || '', vehicle: c.vehicleModel || '' };
    if (ph) s.phone = ph;
    if (sale) s.purchaseDate = sale;
    if (ins) s.insuranceStartDate = ins;
    const had = await M.findOne({ regNo: key }).lean();
    if (had || !quiet) { await M.findOneAndUpdate({ regNo: key }, { $set: s }, { upsert: true, new: true }); if (sale && !had?.firstServiceDate) done.service = addDays(sale, 30); }
  }

  // 💰 बाक़ी पैसा
  if (!quiet && c.dueAmount !== undefined) done.due = await linkDue({ source: 'sale-form', ref: id, sdKey: key, amount: Number(c.dueAmount) || 0, dueDate: c.dueDate,
    name: c.customerName, phone: ph, model: c.vehicleModel, reg, chassis: c.chassisNo, price: Number(c.price) || 0, down: Number(c.downPay) || 0, finance: Number(c.disburse) || 0, financer: c.financeCompany });
  return done;
}

/** 💰 Payments पेज का खाता + याद (सर्विस data का pendingAmount — रिमाइंडर इसी से बनता है) */
async function linkDue(d) {
  const old = await PaymentTracker.findOne({ source: d.source, customerId: d.ref }).lean();
  const paid = (old?.entries || []).reduce((s, e) => s + (Number(e.amount) || 0), 0);
  if (!(d.amount > 0) && !old) return 0;
  const left = Math.max(0, d.amount - paid);
  await addPending(d.sdKey ? { regNo: d.sdKey } : null, left - (old?.sdLeft || 0), d.dueDate);
  if (!(d.amount > 0) && !paid) await PaymentTracker.deleteMany({ _id: { $in: [old._id] } });
  else {
    const doc = { source: d.source, customerId: d.ref, sdKey: d.sdKey || '', customerName: d.name || '—', customerPhone: d.phone || '', vehicleModel: d.model || '', regNo: d.reg || '', chassisNo: d.chassis || '',
      type: 'balance', pendingAmount: Math.max(d.amount, 0), dueDate: isDay(d.dueDate) ? d.dueDate : '', sdLeft: left, status: paid >= d.amount ? 'completed' : 'active',
      ...(d.price ? { vehiclePrice: d.price, downPayment: d.down || 0, financeAmount: d.finance || 0, financer: d.financer || '' } : {}), notes: d.notes || (d.source === 'sale-form' ? 'गाड़ी बिक्री का बाक़ी' : 'सर्विस का बाक़ी') };
    if (old) await PaymentTracker.findByIdAndUpdate(old._id, { $set: doc }); else await PaymentTracker.create(doc);
  }
  return left;
}
/** सर्विस data का बाक़ी घटाओ-बढ़ाओ (उसमें पहले से कोई और बाक़ी हो तो वह बना रहे) */
async function addPending(q, diff, dueDate) {
  const M = SD();
  const d = M && q ? await M.findOne(q).lean() : null;
  if (!d || !diff) return;
  const now = Math.max(0, (d.paymentReceivedDate ? 0 : Number(d.pendingAmount) || 0) + diff);
  await M.findOneAndUpdate({ regNo: d.regNo }, { $set: { pendingAmount: now, paymentDueDate: now ? (isDay(dueDate) ? dueDate : d.paymentDueDate || '') : '', paymentReceivedDate: now ? '' : istToday() } }, { new: true });
}

/** Payments पेज पर पैसा मिला/हटाया → रिमाइंडर वाला बाक़ी भी उतना ही */
async function dueChanged(pt, gone = false) {
  if (!pt?.source || !pt.customerId || pt.type === 'emi') return;
  const paid = (pt.entries || []).reduce((s, e) => s + (Number(e.amount) || 0), 0), left = pt.status === 'completed' ? 0 : Math.max(0, (Number(pt.pendingAmount) || 0) - paid);
  await addPending(pt.sdKey ? { regNo: pt.sdKey } : { customerId: String(pt.customerId) }, (gone ? 0 : left) - (pt.sdLeft || 0), pt.dueDate);
  if (!gone) await PaymentTracker.findByIdAndUpdate(pt._id, { $set: { sdLeft: left } });
}

/** 🆕 🔗 ग्राहक का कोई भी ब्योरा बदला (किसी भी पेज से) → RTO, सर्विस/बीमा की याद, बाक़ी पैसा, रिमाइंडर, चालू जॉब कार्ड में भी वही.
 *  गेट पास और bill नहीं बदलते: वे उस दिन का काग़ज़ हैं */
const LINKED = ['customerName', 'fatherName', 'phone', 'vehicleModel', 'vehicleColor', 'chassisNo', 'registrationNo', 'invoiceDate', 'insDate', 'financeCompany', 'rto'];
const linkMoved = (a, b) => LINKED.some(f => val(f, a?.[f]) !== val(f, b?.[f]));
async function relink(c) {
  await linkSale(c, { quiet: true });
  const id = String(c._id), name = c.customerName || '', ph = phone1(c.phone), reg = realReg(c.registrationNo) ? regKey(c.registrationNo) : '', M = n => mongoose.models[n];
  const go = (m, q, set) => { for (const k of Object.keys(set)) if (!set[k]) delete set[k]; return m && Object.keys(set).length ? m.updateMany(q, { $set: set }) : null; };
  await Promise.all([
    go(PaymentTracker, { customerId: id }, { customerName: name, customerPhone: ph, regNo: reg }),
    go(M('Reminder'), { customerId: id }, { customerName: name, phone: ph, regNo: reg }),
    go(M('WorkshopJob'), { customerId: id, status: { $nin: ['done', 'cancel'] } }, { name, phone: ph, regNo: reg }),
  ]);
}

/** बिक्री हटी → फ़ॉर्म ने जो-जो बनाया था वह भी (जिसमें पैसा आ चुका या सर्विस हो चुकी, वह नहीं) */
async function unlinkSale(id) {
  const ref = String(id), M = SD();
  const pt = await PaymentTracker.find({ source: 'sale-form', customerId: ref }).lean();
  const none = pt.filter(p => !(p.entries || []).length), empty = none.map(p => p._id);
  for (const p of none) await dueChanged(p, true);
  if (empty.length) await PaymentTracker.deleteMany({ _id: { $in: empty } });
  await Rto.deleteMany({ customerId: ref, source: 'form' });
  const { serial, revertBills } = require('./partStock');
  await serial(() => revertBills([`SALE-${ref}`]));                       // 🎁 साथ दी एक्सेसरीज stock में वापस
  if (M) {
    const l = (await M.find({ customerId: ref }).lean()).filter(s => String(s.regNo).startsWith('TEMP-') && !s.firstServiceDate && !(s.services || []).length);
    if (l.length) await M.deleteMany({ _id: { $in: l.map(s => s._id) } });
  }
}

/** RTO पेज / सर्विस फ़ॉर्म पर गाड़ी नंबर आया → ग्राहक के record में भी (ख़ाली हो तभी) */
async function regArrived({ customerId, chassisNo, name, phone, regNo }) {
  if (!realReg(regNo)) return null;
  let c = customerId && mongoose.isValidObjectId(String(customerId)) ? await Customer.findById(customerId).lean() : null;
  if (!c && tail(chassisNo)) c = (await Customer.find({ chassisNo: new RegExp(`${tail(chassisNo)}$`) }).limit(5).lean()).find(x => samePerson(x, { customerName: name, phone })) || null;
  if (!c || realReg(c.registrationNo)) return c;
  const appFields = [...new Set([...(c.appFields || []), 'registrationNo'])];
  await Customer.findByIdAndUpdate(c._id, { $set: { registrationNo: regKey(regNo), appFields } });
  const t = tail(c.chassisNo);
  if (t) await moveServiceKey(`TEMP-${t}`, regKey(regNo));
  return { ...c, registrationNo: regKey(regNo), appFields };
}

/** 🆕 🛡️ RTO पेज / रिमाइंडर पर "बीमा हो गया" → ग्राहक और सर्विस record में भी वही तारीख़ */
async function insuredOn({ customerId, chassisNo, name, phone, date, force = false }) {
  if (!isDay(date)) return null;
  let c = customerId && mongoose.isValidObjectId(String(customerId)) ? await Customer.findById(customerId).lean() : null;
  if (!c && tail(chassisNo)) c = (await Customer.find({ chassisNo: new RegExp(`${tail(chassisNo)}$`) }).limit(5).lean()).find(x => samePerson(x, { customerName: name, phone })) || null;
  if (!c || (isDay(c.insDate) && !force)) return c;
  await Customer.findByIdAndUpdate(c._id, { $set: { insDate: date, appFields: [...new Set([...(c.appFields || []), 'insDate'])] } });
  const M = SD(), key = sdKeyOf(c);
  if (M && key && await M.findOne({ regNo: key }).lean()) await M.findOneAndUpdate({ regNo: key }, { $set: { insuranceStartDate: date } }, { new: true });
  return { ...c, insDate: date };
}

module.exports = {
  insuredOn, FIELDS, TEXT, NUM, OWNER_ONLY, LIST_HIDE, val, blank, istToday, addDays, isDay, realReg, regKey, digits, code, tail, phones, phone1, nameKey, modelKey,
  indexOf, findMatch, samePerson, withCodes, mergeExcel, upsertFromApp, linkSale, relink, linkMoved, linkDue, dueChanged, unlinkSale, regArrived, sdKeyOf, moveServiceKey,
};
