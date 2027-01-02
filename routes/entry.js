// ════════════════════════════════════════════════════════════════════════════
// routes/entry.js — 🆕 ✍️ फ़ॉर्म से entry: 🏍️ नई बिक्री और 🔧 गाड़ी सर्विस
// server.js में:  app.use('/api/entry', require('./routes/entry'));
// ════════════════════════════════════════════════════════════════════════════
//  बिक्री (Excel की cost_detl sheet वाले ही खाने)
//   GET  /sale/options      स्टॉक की गाड़ियाँ (इंजन, रंग, दाम तैयार), Rate List, अगला S No, सुझाव
//   GET  /sale/find?q=      पुरानी बिक्री ढूँढो (ख़ाली q = हाल की)
//   GET  /sale/excel        ऐप से भरी, Excel में अभी नहीं — Excel में चिपकाने के लिए
//   GET  /xl                🆕 📤 ऐप की हर वह बात जो Excel में जानी है (मालिक) → इंपोर्ट केंद्र उसी .xlsm में भरता है
//   GET  /sale/:id          पूरा ब्योरा (सुधारने के लिए)
//   POST /sale              नई बिक्री, या _id हो तो सुधार → ग्राहक, Vehicle Sales, RTO, स्टॉक, याद, बाक़ी
//  सर्विस
//   GET  /service/find?q=   गाड़ी / ग्राहक ढूँढो + अब तक की सर्विस
//   GET  /service/recent    हाल की entries
//   POST /service           सर्विस दर्ज → सर्विस data, अगली याद, bill (पार्ट्स का stock), बाक़ी
//   POST /service/undo      { key, id } ग़लत entry वापस
// नियम: utils/saleSync.js
// ════════════════════════════════════════════════════════════════════════════
const router         = require('express').Router();
const mongoose       = require('mongoose');
const Customer       = require('../models/Customer');
const VehicleStock   = require('../models/VehicleStock');
const PriceList      = require('../models/PriceList');
const Invoice        = require('../models/Invoice');
const { cool }       = require('../utils/billImport');        // 🆕 bill बदला → import की याद रखी सूची ताज़ा हो
router.use((req, res, next) => { if (req.method !== 'GET') cool(); next(); });
const ServiceCustomer = require('../models/ServiceCustomer');
const PaymentTracker = require('../models/PaymentTracker');
const K              = require('../utils/billKey');
const S              = require('../utils/saleSync');
const CT             = require('../utils/contacts');         // 🆕 📇 ईमेल और मोबाइल की जाँच
const { serial, applyBill, revertBills } = require('../utils/partStock');
const stockRoute     = require('./vehicleStock');

const fail = (http, message, extra) => Object.assign(new Error(message), { http, extra });
const wrap = fn => async (req, res) => {
  try { await fn(req, res, req.body || {}); }
  catch (e) {
    if (!e.http) console.error('[entry]', req.path, e.message);
    res.status(e.http || 500).json({ error: e.http ? e.message : 'सर्वर पर गड़बड़ी — थोड़ी देर बाद फिर करें।', ...(e.extra || {}) });
  }
};
const isOwner = req => !req.auth || req.auth.role === 'admin';
const by = req => (isOwner(req) ? 'मालिक' : req.auth.name || 'स्टाफ़');
const txt = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const num = v => { const n = Number(String(v ?? '').replace(/[₹,\s]/g, '')); return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0; };
const esc = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const SD = () => mongoose.models.ServiceData;

// ════════════════════════════════════════════════════════════════════════════
// 🏍️ बिक्री — गाड़ी चुनते ही मॉडल, इंजन, रंग, दाम
// ════════════════════════════════════════════════════════════════════════════
// स्टॉक में नाम छोटे हैं ("ACT 110 · STD 2B · BLACK · G-1370689"), बिक्री में पूरे
// ("ACTIVA STD-OBD2B · P BLACK · JK36EG1370689"). पूरा रूप पिछली बिकी गाड़ियों से सीखते हैं.
const stockName = v => `${v.model || ''} ${v.variant || ''}`.toUpperCase().replace(/\bACT\b/g, 'ACTIVA').replace(/\bSH\b/g, 'SHINE').replace(/\b2B\b|OBD\S*/g, ' ')
  .replace(/([A-Z])(\d)/g, '$1 $2').replace(/[^A-Z0-9]+/g, ' ').trim();
const colorKey = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
const up = s => String(s || '').trim().toUpperCase();
const vote = (m, k, v) => { if (!k || !v) return; const o = m.get(k) || new Map(); o.set(v, (o.get(v) || 0) + 1); m.set(k, o); };
const top = (m, k, n = 1) => { const l = [...(m.get(k) || new Map()).entries()].sort((a, b) => b[1] - a[1]).map(x => x[0]); return n === 1 ? l[0] || '' : l.slice(0, n); };

/** Rate List में नाम ढूँढो — पहले कभी न बिका मॉडल हो तब */
function guessModel(name, models) {
  const w = new Set(name.split(' ')), fam = name.split(' ')[0];
  const want = [...w].filter(x => /^\d{3}$/.test(x));
  const alias = { STD: ['STD', 'DRUM'], DLX: ['DLX', 'DX', 'DISK', 'DISC', 'DELUXE'], DX: ['DX', 'DLX'], AE: ['AE'] };
  let best = null, bs = 0;
  for (const m of models) {
    const t = new Set(up(m.model).replace(/OBD\S*(\s*2B)?/g, ' ').replace(/([A-Z])(\d)/g, '$1 $2').split(/[^A-Z0-9]+/));
    if (!t.has(fam)) continue;
    const nums = [...t].filter(x => /^\d{3}$/.test(x));
    if (want.length && nums.length && !want.some(x => nums.includes(x)) && !(fam === 'ACTIVA' && want[0] === '110')) continue;
    if (fam === 'ACTIVA' && want[0] === '110' && nums.includes('125')) continue;
    let s = 1;
    for (const [k, l] of Object.entries(alias)) if (w.has(k)) s += l.some(x => t.has(x)) ? 2 : -1;
    if (t.has('AE') !== w.has('AE')) s -= 2;
    if (s > bs) { bs = s; best = m; }
  }
  return best ? best.model : '';
}

async function saleOptions() {
  await stockRoute.syncStockWithSales().catch(() => {});
  const [stock, sold, custs, pl] = await Promise.all([
    VehicleStock.find({ status: 'in_stock' }).select('chassisNo engineNo model variant color keyNo batteryNo price challanDate').sort({ challanDate: -1 }).limit(1000).lean(),
    VehicleStock.find({ status: 'sold' }).select('model variant color customerId').lean(),
    Customer.find({}).select('vehicleModel variant vehicleColor engineNo chassisNo invoiceDate financeCompany district ew helmet swAccsr price insurance rto insDepo insPay').lean(),
    PriceList.findOne().sort({ createdAt: -1 }).lean(),
  ]);
  const models = [], seen = new Set();
  for (const r of pl?.rows || []) {
    if (r.type !== 'model' || seen.has(up(r.model))) continue;             // एक नाम दो बार हो तो पहला (Excel का VLOOKUP भी वही लेता है)
    seen.add(up(r.model));
    models.push({ model: r.model, cc: r.cc || '', price: r.exShowroom || 0, insurance: r.insurance || 0, rto: r.rto || 0 });
  }
  // नई से पुरानी — हाल की 25 बिक्री से हर मॉडल की आदत (इंजन/चेसिस की शुरुआत, दुकान के ख़र्च)
  const recent = [...custs].filter(c => S.isDay(c.invoiceDate)).sort((a, b) => String(b.invoiceDate).localeCompare(String(a.invoiceDate)));
  const byId = new Map(custs.map(c => [String(c._id), c]));
  const mModel = new Map(), mColor = new Map(), ePre = new Map(), cPre = new Map(), nth = new Map(), last = {};
  for (const c of recent) {
    const k = up(c.vehicleModel); if (!k) continue;
    const n = (nth.get(k) || 0) + 1; nth.set(k, n);
    if (n > 25) continue;
    if (n === 1) last[k] = { ew: c.ew || 0, helmet: c.helmet || 0, swAccsr: c.swAccsr || 0, cc: c.variant || '', price: c.price || 0, insurance: c.insurance || 0, rto: c.rto || 0 };
    if (c.insDepo && !last[k].insDepo) last[k].insDepo = c.insDepo; if (c.insPay && !last[k].insPay) last[k].insPay = c.insPay;      // 🆕 🛡️ इसी मॉडल का पिछला बीमा
    const en = up(c.engineNo).replace(/[^A-Z0-9]/g, ''), ch = up(c.chassisNo).replace(/[^A-Z0-9]/g, '');
    if (/^[A-Z0-9]{5}[A-Z]\d{7}$/.test(en)) { vote(ePre, k, en.slice(0, 5)); if (ch.length === 17) vote(cPre, `${k}|${en[6]}`, ch.slice(0, 8)); }
  }
  for (const v of sold) {
    const c = byId.get(String(v.customerId)); if (!c?.vehicleModel) continue;
    if (seen.size && !seen.has(up(c.vehicleModel))) continue;               // पुराना नाम जो अब Rate List में नहीं
    vote(mModel, stockName(v), up(c.vehicleModel));
    vote(mColor, `${up(c.vehicleModel)}|${colorKey(v.color)}`, up(c.vehicleColor)); vote(mColor, `|${colorKey(v.color)}`, up(c.vehicleColor));
  }
  const title = new Map(models.map(m => [up(m.model), m.model]));
  const cars = stock.map(v => {
    const nm = stockName(v), mk = top(mModel, nm) || up(guessModel(nm, models));
    const e = up(v.engineNo).replace(/[^A-Z0-9]/g, ''), ok = /^[A-Z]\d{7}$/.test(e), pre = top(ePre, mk);
    return {
      id: String(v._id), name: `${v.model || ''} ${v.variant || ''}`.replace(/\s+/g, ' ').trim(), color: up(v.color), chassis: up(v.chassisNo), engine: up(v.engineNo), keyNo: v.keyNo || '', batteryNo: v.batteryNo || '', date: v.challanDate || '',
      model: title.get(mk) || mk || '', saleColor: top(mColor, `${mk}|${colorKey(v.color)}`) || top(mColor, `|${colorKey(v.color)}`) || up(v.color),
      fullEngine: ok && pre ? pre + e : e.length >= 13 ? e : '', prefixes: ok ? top(cPre, `${mk}|${e[1]}`, 3) : [],
    };
  });
  const often = (f, n) => { const m = new Map(); recent.slice(0, 250).forEach(c => vote(m, 'x', up(c[f]))); return top(m, 'x', n).filter(v => m.get('x').get(v) > 1 || m.get('x').size < 5); };      // एक बार वाला = अक्सर टाइपिंग की ग़लती
  return { cars, models, last, colors: often('vehicleColor', 25), financers: often('financeCompany', 12), districts: often('district', 12), priceDate: pl?.createdAt || '', nextNo: await nextSNo(), today: S.istToday() };
}
async function nextSNo() {
  const { next } = await require('./invoices').nextVehicleNo({});
  return String(next || '').replace(/ (\d+)$/, (_, n) => ` ${n.padStart(3, '0')}`);           // Excel की तरह 003
}

/** 🆕 🛡️ Excel की Insurence sheet (सिर्फ़ मालिक) */
router.post('/insurance', wrap(async (req, res, b) => { if (!isOwner(req)) throw fail(403, 'यह सिर्फ़ मालिक कर सकते हैं।'); res.json({ ok: true, ...(await require('../utils/insBook').save(b.rows)) }); }));

router.get('/sale/options', wrap(async (req, res) => {
  const o = await saleOptions();
  if (!isOwner(req)) for (const k of Object.keys(o.last)) { delete o.last[k].ew; delete o.last[k].helmet; delete o.last[k].swAccsr; delete o.last[k].insDepo; delete o.last[k].insPay; }
  res.json(o);
}));

const saleCard = c => ({ id: String(c._id), name: c.customerName || c.name || '—', father: c.fatherName || '', phone: S.phone1(c.phone), model: c.vehicleModel || '', color: c.vehicleColor || '', date: c.invoiceDate || '', sNo: c.sNo || '',
  regNo: c.registrationNo || '', chassis: String(c.chassisNo || '').slice(-7), fromApp: c.source === 'app', inExcel: c.inExcel !== false });
router.get('/sale/find', wrap(async (req, res) => {
  const q = txt(req.query.q, 40);
  let l;
  if (!q) l = await Customer.find({ source: 'app' }).sort({ createdAt: -1 }).limit(8).lean();
  else {
    const rx = new RegExp(esc(q), 'i'), t = new RegExp(`${esc(q.replace(/[\s-]/g, ''))}$`, 'i');
    l = await Customer.find({ $or: [{ customerName: rx }, { name: rx }, { phone: rx }, { registrationNo: rx }, { sNo: rx }, { chassisNo: t }, { engineNo: t }] }).limit(60).lean();
    l.sort((a, b) => String(b.invoiceDate || '').localeCompare(String(a.invoiceDate || '')));
  }
  res.json(l.slice(0, 15).map(saleCard));
}));

// Excel (cost_detl) के कॉलम-क्रम में — A से V, और AB से AJ (बीच के W–AA में Excel के अपने formula हैं)
const WHO_EN = { self: 'Self', nom: 'Nominee', fam: 'Family', other: 'Other' }, EX = ['enq', 'src', 'zero', 'accAmt', 'ewAmt', 'amc', 'other', 'emi', 'emiN', 'loan', 'finPrice', 'fe', 'feMob', 'exModel', 'exReg', 'kms', 'svcNo', 'svcBook'];
router.get('/sale/excel', wrap(async (req, res) => {
  if (!isOwner(req)) throw fail(403, '🔒 यह सिर्फ़ मालिक देख सकते हैं।');
  const l = (await Customer.find({ source: 'app' }).lean()).filter(c => c.inExcel === false).sort((a, b) => String(a.invoiceDate).localeCompare(String(b.invoiceDate)));
  const z = v => (Number(v) || 0);
  res.json(l.map(c => ({
    ...saleCard(c),
    a: [c.customerName, c.fatherName, c.sNo, c.invoiceDate, c.vehicleModel, c.vehicleColor, c.variant, c.dob, c.aadhar, c.pan, c.phone, c.address, c.district, c.pinCode, c.mfgDate, c.nomineeName, c.engineNo, c.chassisNo, c.keyNo, z(c.downPay), z(c.oldVehAmt), z(c.disburse)].map(v => String(v ?? '')),
    b: [z(c.swAccsr), z(c.helmet), c.registrationNo, c.financeCompany, z(c.fincrPay), c.loseBaki || (z(c.dueAmount) ? -z(c.dueAmount) : ''), c.batteryNo, z(c.ew), c.gift].map(v => String(v ?? '')),
    c: [c.email, WHO_EN[c.intim?.p2who], c.intim?.p2name, c.intim?.p2rel, c.nomineePhone, c.insCo, c.insNo, c.insDate, ...EX.map(k => c.intim?.[k]), (c.intim?.fit || []).join(', '), ...['rc', 'noc', 'tool'].map(k => (c.intim?.[k] ? 'Yes' : '')), c.intim?.proof, c.intim?.note].map(v => String(v ?? '')),      // 🆕 CT कॉलम से (utils/excelImporters.js EXTRA के क्रम में)
  })));
}));

router.get('/sale/:id', wrap(async (req, res) => {
  const c = mongoose.isValidObjectId(req.params.id) ? await Customer.findById(req.params.id).lean() : null;
  if (!c) throw fail(404, 'यह बिक्री नहीं मिली — शायद Excel import के बाद हट गई।');
  const pt = await PaymentTracker.findOne({ source: 'sale-form', customerId: String(c._id) }).lean();
  const out = { ...c, customerName: c.customerName || c.name || '', dueAmount: pt ? pt.pendingAmount : c.dueAmount || 0, dueDate: pt?.dueDate || c.dueDate || '', duePaid: (pt?.entries || []).reduce((s, e) => s + (Number(e.amount) || 0), 0) };
  const p2 = CT.mobs(c.phone)[1], w = p2 ? await require('../models/ContactInfo').findOne({ p: p2 }).select('who whoN rel').lean().catch(() => null) : null;      // 🆕 दूसरा नंबर किसका है
  if (w?.who) Object.assign(out, { phone2Who: w.who, phone2Name: w.whoN || '', phone2Rel: w.rel || '' });
  else if (p2 && c.intim?.p2name) Object.assign(out, { phone2Who: c.intim.p2who || 'other', phone2Name: c.intim.p2name, phone2Rel: c.intim.p2rel || '' });      // 🆕 Excel से आया
  // 🆕 📝 Intimation के लिए: गाड़ी का Tax Invoice नंबर और पहली सर्विस की तारीख़
  const t = S.tail(c.chassisNo), vb = t ? (await Invoice.find({ frameNo: new RegExp(`${t}$`, 'i') }).limit(30).lean().catch(() => [])).find(b => K.typeOf(b) === 'vehicle') : null;
  if (vb) Object.assign(out, { billNo: vb.invoiceNumber || '', billDate: CT.day(vb.invoiceDate) });
  const shop = await require('../models/ShopSettings').findOne({ key: 'main' }).select('service').lean().catch(() => null);
  if (S.isDay(c.invoiceDate)) out.firstService = S.addDays(c.invoiceDate, Number(shop?.service?.firstDays) || 30);
  if (S.isDay(c.insDate)) out.insTill = S.addDays(c.insDate, 364);
  if (c.source === 'app' && c.createdAt && CT.day(c.createdAt) === c.invoiceDate) out.soldAt = new Date(+new Date(c.createdAt) + 330 * 60000).toISOString().slice(11, 16);
  if (!isOwner(req)) for (const f of [...S.OWNER_ONLY, 'insNote']) delete out[f];
  res.json(out);
}));

/** 🆕 📧 ग्राहक को उसका Intimation या ग्राहक फ़ॉर्म ईमेल से (PDF फ़ोन पर बनती है). पता हमेशा record वाला, भेजने वाला नहीं चुन सकता */
router.post('/sale/:id/mail', wrap(async (req, res, b) => {
  const c = mongoose.isValidObjectId(req.params.id) ? await Customer.findById(req.params.id).select('customerName name phone email vehicleModel').lean() : null;
  if (!c) throw fail(404, 'यह बिक्री नहीं मिली।');
  if (!require('../utils/assistantCore').rateOk(`paper:${c._id}`, 5, 3600000)) throw fail(429, 'इस ग्राहक को अभी कई बार भेज चुके हैं, एक घंटे बाद भेजें।');
  const to = CT.mailOf(c.email), pdf = String(b.pdf || ''); if (!to) throw fail(400, 'इस ग्राहक का ईमेल नहीं भरा है।');
  if (!/^JVBERi0[A-Za-z0-9+/=]+$/.test(pdf) || pdf.length > 4e6) throw fail(400, 'PDF ठीक नहीं बनी, फिर कोशिश करें।');
  const what = b.kind === 'intim' ? 'Intimation' : 'ग्राहक फ़ॉर्म', name = c.customerName || c.name || '', e = s => String(s).replace(/[<>&"]/g, '');
  try { await require('../utils/accounts').sendCustom({ to, name, subject: `V P HONDA: आपकी गाड़ी का ${what}`, text: `नमस्ते ${name}, आपकी ${c.vehicleModel || 'गाड़ी'} का ${what} साथ में है। V P HONDA, 9713394738`, html: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6"><p>नमस्ते ${e(name)} जी,</p><p>आपकी <b>${e(c.vehicleModel || 'गाड़ी')}</b> का ${what} इस ईमेल के साथ PDF में है। इसे संभालकर रखें।</p><p>V P HONDA, नरसिंहगढ़ रोड, परवलिया सड़क, भोपाल<br>9713394738</p></div>`, attachment: [{ name: b.kind === 'intim' ? 'VP_Honda_Intimation.pdf' : 'VP_Honda_Grahak_Form.pdf', content: pdf }] }); }
  catch (x) { throw fail(502, `ईमेल नहीं गया: ${x.why || x.message}`); }
  res.json({ ok: true, to });
}));

const INTIM = ['enq', 'time', 'src', 'zero', 'other', 'accAmt', 'ewAmt', 'amc', 'emi', 'emiN', 'loan', 'finPrice', 'fe', 'feMob', 'exModel', 'exReg', 'kms', 'svcNo', 'svcBook', 'rc', 'noc', 'tool', 'proof', 'note', 'p2who', 'p2name', 'p2rel'];      // p2… = दूसरा नंबर किसका है (Excel से)
function cleanSale(b, old, owner) {
  const o = {};
  const T = { customerName: 80, fatherName: 80, address: 200, district: 40, state: 30, nomineeName: 120, vehicleModel: 60, variant: 40, vehicleColor: 40, keyNo: 20, batteryNo: 30, financeCompany: 60, gift: 80, sNo: 30, pinCode: 6, dob: 10, mfgDate: 10, invoiceDate: 10, insNo: 40, insCo: 50 };
  for (const [f, n] of Object.entries(T)) if (b[f] !== undefined) o[f] = txt(b[f], n);
  for (const f of ['chassisNo', 'engineNo', 'registrationNo']) if (b[f] !== undefined) o[f] = up(txt(b[f], 30)).replace(/[^A-Z0-9]/g, '');
  if (b.aadhar !== undefined) o.aadhar = S.digits(b.aadhar).slice(0, 12);
  if (b.pan !== undefined) o.pan = up(txt(b.pan, 20));
  if (b.phone !== undefined) { const p = [...new Set(S.phones(b.phone))].slice(0, 2); o.phone = p.join('/ '); }        // Excel में भी दो नंबर ऐसे ही लिखे हैं
  for (const f of ['price', 'insurance', 'rto', 'downPay', 'oldVehAmt', 'disburse', ...(owner ? S.OWNER_ONLY : [])]) if (b[f] !== undefined) o[f] = num(b[f]);
  if (b.email !== undefined) { o.email = CT.mailOf(b.email); if (String(b.email).trim() && !o.email) throw fail(400, 'ईमेल पता सही लिखें, जैसे ram@gmail.com', { field: 'email' }); }      // 🆕 📨
  if (b.nomineePhone !== undefined) { o.nomineePhone = CT.mobs(b.nomineePhone)[0] || ''; if (String(b.nomineePhone).trim() && !o.nomineePhone) throw fail(400, 'नॉमिनी का मोबाइल 10 अंकों का भरें।', { field: 'nomineePhone' }); }
  if (b.intim && typeof b.intim === 'object') {      // 🆕 📝 Intimation के अपने खाने (pages/SaleFormPage.jsx → components/IntimFields.jsx)
    o.intim = {}; for (const k of INTIM) { const v = txt(b.intim[k], k === 'note' ? 200 : 60); if (v) o.intim[k] = v; }
    if (Array.isArray(b.intim.fit)) o.intim.fit = [...new Set(b.intim.fit.map(x => txt(x, 30)).filter(Boolean))].slice(0, 30);
  }
  if (o.intim && b.phone2Who) Object.assign(o.intim, { p2who: txt(b.phone2Who, 8), p2name: txt(b.phone2Name, 40), p2rel: txt(b.phone2Rel, 20) });
  if (owner && b.insNote !== undefined) o.insNote = txt(b.insNote, 60);
  if (b.insDate !== undefined) o.insDate = S.isDay(b.insDate) ? b.insDate : '';
  if (b.dueAmount !== undefined) { o.dueAmount = Math.max(0, num(b.dueAmount)); o.dueDate = S.isDay(b.dueDate) ? b.dueDate : ''; }
  const x = { ...(old || {}), ...o }, today = S.istToday();
  if (S.nameKey(x.customerName).length < 2) throw fail(400, 'ग्राहक का नाम भरें।', { field: 'customerName' });
  if (!S.phone1(x.phone)) throw fail(400, 'मोबाइल नंबर 10 अंकों का भरें।', { field: 'phone' });
  if (!x.vehicleModel) throw fail(400, 'गाड़ी का मॉडल चुनें।', { field: 'vehicleModel' });
  if (!S.isDay(x.invoiceDate) || x.invoiceDate < '2024-09-01' || x.invoiceDate > S.addDays(today, 1)) throw fail(400, 'बिक्री की तारीख़ जाँचें।', { field: 'invoiceDate' });
  if (!S.tail(x.chassisNo) && !S.tail(x.engineNo)) throw fail(400, 'चेसिस या इंजन नंबर भरें — कम से कम आख़िरी 6 अंक।', { field: 'chassisNo' });
  if (o.aadhar && o.aadhar.length !== 12) throw fail(400, 'आधार नंबर 12 अंकों का होता है।', { field: 'aadhar' });
  if (o.registrationNo && !S.realReg(o.registrationNo)) throw fail(400, 'गाड़ी नंबर ऐसे लिखें: MP04AB1234', { field: 'registrationNo' });
  if (!old) {      // 🆕 नई बिक्री: ईमेल ज़रूरी; दूसरा मोबाइल हो तो किसका है, यह भी
    if (!o.email) throw fail(400, 'ईमेल भरना ज़रूरी है।', { field: 'email' });
    if (CT.mobs(o.phone)[1]) {
      if (!['self', 'nom', 'fam', 'other'].includes(b.phone2Who)) throw fail(400, 'दूसरा मोबाइल किसका है, यह चुनें।', { field: 'phone2Who' });
      if (b.phone2Who !== 'self' && !txt(b.phone2Name, 40)) throw fail(400, 'दूसरा मोबाइल जिनका है, उनका नाम भरें।', { field: 'phone2Name' });
    }
  }
  for (const f of ['dob', 'mfgDate']) if (o[f] && !S.isDay(o[f])) o[f] = '';
  return o;
}

let saleQueue = Promise.resolve();                      // एक समय में एक बिक्री — दो फ़ोन पर एक ही गाड़ी / एक ही नंबर न बने
const oneByOne = fn => { const r = saleQueue.then(fn, fn); saleQueue = r.catch(() => {}); return r; };

router.post('/sale', wrap(async (req, res, b) => {
  const out = await oneByOne(async () => {
    const owner = isOwner(req), id = b._id && mongoose.isValidObjectId(String(b._id)) ? String(b._id) : '';
    // "सेव" दो बार दबा / net अटककर दोबारा गया → वही record
    if (!id && b.formId) { const dup = await Customer.findOne({ formId: txt(b.formId, 40) }).lean(); if (dup) return { c: dup, again: true }; }
    const old = id ? await Customer.findById(id).lean() : null;
    if (id && !old) throw fail(404, 'यह बिक्री नहीं मिली — शायद Excel import के बाद हट गई।');
    const x = cleanSale(b, old, owner);
    if (!old || x.chassisNo !== undefined || x.engineNo !== undefined) {
      const t = S.tail(x.chassisNo), e = S.tail(x.engineNo);
      const near = await Customer.find({ $or: [...(t ? [{ chassisNo: new RegExp(`${t}$`) }] : []), ...(e ? [{ engineNo: new RegExp(`${e}$`) }] : [])] }).limit(10).lean();
      const hit = near.find(c => String(c._id) !== id && ((t && S.tail(c.chassisNo) === t && (S.modelKey(c.vehicleModel) === S.modelKey(x.vehicleModel || old?.vehicleModel) || S.samePerson(c, x))) || (e && S.tail(c.engineNo) === e && S.modelKey(c.vehicleModel) === S.modelKey(x.vehicleModel || old?.vehicleModel))));
      if (hit) throw fail(409, `यह गाड़ी पहले से ${hit.customerName || hit.name} के नाम पर बिकी हुई है (${hit.invoiceDate || 'तारीख़ नहीं'})।`, { existing: saleCard(hit) });
    }
    if (!old && (!x.sNo || b.sNoAuto)) x.sNo = await nextSNo();
    let c;
    if (old) {
      const mine = new Set(old.appFields || []);
      for (const f of S.FIELDS) if (x[f] !== undefined && S.val(f, old[f]) !== S.val(f, x[f])) { if (S.blank(f, x[f])) mine.delete(f); else mine.add(f); }
      await Customer.findByIdAndUpdate(id, { $set: { ...x, name: x.customerName || old.name || '', appFields: [...mine], editedBy: by(req) } });
      c = await Customer.findById(id).lean();
    } else {
      const doc = S.withCodes([{ state: 'M.P.', ...x, name: x.customerName, source: 'app', inExcel: false, formId: txt(b.formId, 40), stockId: txt(b.stockId, 30), filledBy: by(req), appFields: S.FIELDS.filter(f => x[f] !== undefined && !S.blank(f, x[f])) }])[0];
      const made = await Customer.create(doc);
      c = await Customer.findById(made._id).lean();
    }
    const p2 = CT.mobs(c.phone)[1]; if (p2 && b.phone2Who) await CT.setWho(p2, { who: txt(b.phone2Who, 8), name: txt(b.phone2Name, 40), rel: txt(b.phone2Rel, 20), by: by(req) }).catch(() => {});      // 🆕 दूसरा नंबर किसका है
    if (x.email) await CT.setMail(c.phone, x.email, by(req)).catch(() => {});      // 📇 नंबर-ईमेल की सूची में भी
    const done = await S.linkSale({ ...c, dueAmount: x.dueAmount, dueDate: x.dueDate });
    if (old && S.linkMoved(old, c)) await S.relink(c).catch(e => console.warn('[entry] link:', e.message));      // 🆕 नाम/फ़ोन सुधारा → रिमाइंडर, बाक़ी पैसा, जॉब कार्ड में भी
    // 🎁 साथ में दी एक्सेसरीज → stock से − (सुधारने पर सिर्फ़ फ़र्क़; हटाने पर वापस)
    if (Array.isArray(b.acc) && (b.acc.length || (old?.acc || []).length)) {
      const acc = b.acc.slice(0, 20).map(a => ({ partId: txt(a.partId, 30), code: txt(a.code, 40), name: txt(a.name, 90), qty: Math.max(1, Math.min(50, Math.round(num(a.qty)) || 1)) })).filter(a => a.partId || a.code);
      const r = await serial(() => applyBill({ invoiceId: `SALE-${c._id}`, invoiceNumber: c.sNo || 'बिक्री', customerId: String(c._id), customerName: c.customerName, regNo: c.registrationNo || '', invoiceDate: c.invoiceDate, consumedBy: by(req) },
        acc.map(a => ({ partId: a.partId, partNo: a.code, name: a.name, qty: a.qty, unitPrice: 0 })), { force: true }));
      await Customer.findByIdAndUpdate(c._id, { $set: { acc } });
      if (acc.length) done.acc = { qty: acc.reduce((s, a) => s + a.qty, 0), short: [...r.zeroStock, ...r.short] };
    }
    // 🚚 स्टॉक — चुनी हुई गाड़ी सीधे, बाक़ी मिलान से
    let car = b.stockId && mongoose.isValidObjectId(String(b.stockId)) ? await VehicleStock.findById(b.stockId).lean() : null;
    if (car && car.status === 'in_stock') { await VehicleStock.findByIdAndUpdate(car._id, { $set: { status: 'sold', soldAt: c.invoiceDate, soldTo: c.customerName, customerId: String(c._id), soldBy: 'auto' } }); done.stock = true; }
    const y = await stockRoute.syncStockWithSales({ force: true }).catch(() => null);
    if (y?.sold) done.stock = true;
    if (!done.stock) done.stock = !!(await VehicleStock.findOne({ customerId: String(c._id), status: 'sold' }).lean());
    return { c, done };
  });
  res.status(b._id ? 200 : 201).json({ ok: true, id: String(out.c._id), again: !!out.again, sNo: out.c.sNo || '', name: out.c.customerName, model: out.c.vehicleModel, phone: S.phone1(out.c.phone), fullChassis: String(out.c.chassisNo || '').length >= 17, done: out.done || {} });
}));

// ════════════════════════════════════════════════════════════════════════════
// 🔧 सर्विस
// ════════════════════════════════════════════════════════════════════════════
const NTH = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh'];
const doneList = sd => NTH.map((w, i) => ({ n: i + 1, date: sd?.[`${w}ServiceDate`] || '', km: sd?.[`${w}ServiceKm`] || '' })).filter(x => x.date);
// 🆕 car = वही गाड़ी रिमाइंडर की किताब में: Excel की Record sheet और bill से निकली सर्विस भी गिनो (फ़ॉर्म पर "पहली" और रिमाइंडर में "चौथी" न हो)
const svcRow = (o, sd, car) => {
  const d = doneList(sd); for (const [date, n] of car?.vd || []) if (n > 0 && n <= 7 && !d.some(x => x.n === n)) d.push({ n, date, km: car.lastVisit?.date === date ? car.lastVisit.km : '' });
  d.sort((a, b) => a.n - b.n); const lastN = d.length ? d[d.length - 1].n : 0;
  const all = [...d, ...(sd?.services || []).filter(s => !s.undone), ...(car?.lastVisit?.date ? [car.lastVisit] : [])].filter(x => S.isDay(String(x.date).slice(0, 10))).sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const l = all[all.length - 1];
  return { ...o, key: sd?.regNo || '', saleDate: o.saleDate || sd?.purchaseDate || '', done: d, next: Math.min(lastN + 1, 8), last: l ? { date: String(l.date).slice(0, 10), km: Number(l.km) || 0 } : null, due: Number(sd?.pendingAmount) > 0 && !sd?.paymentReceivedDate ? Number(sd.pendingAmount) : 0 };
};

router.get('/service/find', wrap(async (req, res) => {
  const q = txt(req.query.q, 40);
  if (q.replace(/\s/g, '').length < 3) return res.json([]);
  const c = q.replace(/[\s-]/g, ''), rx = new RegExp(esc(q), 'i'), loose = new RegExp([...c].map(esc).join('[\\s-]*'), 'i'), end = new RegExp(`${esc(c)}$`, 'i');
  const M = SD();
  const [cu, sc, sd, inv] = await Promise.all([
    Customer.find({ $or: [{ customerName: rx }, { name: rx }, { phone: rx }, { registrationNo: loose }, { chassisNo: end }, { engineNo: end }] }).select('customerName name phone vehicleModel vehicleColor registrationNo chassisNo engineNo invoiceDate').limit(40).lean(),
    ServiceCustomer.find({ $or: [{ customerName: rx }, { phone: rx }, { registrationNo: loose }, { regNo: loose }, { chassisNo: end }] }).limit(30).lean(),
    M ? M.find({ $or: [{ customerName: rx }, { phone: rx }, { regNo: loose }] }).limit(40).lean() : [],
    Invoice.find({ invoiceType: 'service', $or: [{ customerName: rx }, { customerPhone: rx }, { regNo: loose }, { frameNo: end }] }).select('customerName customerPhone vehicle regNo frameNo engineNo invoiceDate').sort({ createdAt: -1 }).limit(40).lean(),
  ]);
  const out = [], seen = new Set();
  const add = o => {
    const reg = S.realReg(o.regNo) ? S.regKey(o.regNo) : '', ks = [reg && `r${reg}`, S.tail(o.chassisNo) && `c${S.tail(o.chassisNo)}`].filter(Boolean);
    const weak = `p${S.phone1(o.phone)}|${S.nameKey(o.name)}`;
    if (ks.some(k => seen.has(k)) || (!ks.length && seen.has(weak))) return;
    ks.forEach(k => seen.add(k)); seen.add(weak);
    out.push({ ...o, regNo: reg, phone: S.phone1(o.phone) });
  };
  cu.forEach(x => add({ customerId: String(x._id), ours: true, name: x.customerName || x.name || '', phone: x.phone, model: x.vehicleModel || '', color: x.vehicleColor || '', regNo: x.registrationNo, chassisNo: x.chassisNo || '', engineNo: x.engineNo || '', saleDate: x.invoiceDate || '' }));
  sc.forEach(x => add({ serviceCustomerId: String(x._id), name: x.customerName || '', phone: x.phone, model: x.vehicleModel || x.vehicleName || '', color: x.vehicleColor || '', regNo: x.registrationNo || x.regNo, chassisNo: x.chassisNo || '', engineNo: x.engineNo || '', saleDate: x.purchaseDate || x.sellingDate || '' }));
  sd.forEach(x => add({ name: x.customerName || '', phone: x.phone, model: x.vehicle || '', regNo: x.regNo, chassisNo: '', saleDate: x.purchaseDate || '' }));
  inv.forEach(x => add({ name: x.customerName || '', phone: x.customerPhone, model: x.vehicle || '', regNo: x.regNo, chassisNo: x.frameNo || '', engineNo: x.engineNo || '', saleDate: '' }));
  // 🆕 📱 नया ग्राहक, जिसने ऐप में ख़ुद अपनी गाड़ी लिखी: स्टाफ़ को दोबारा न भरना पड़े
  const app = mongoose.models.CustAccount ? await mongoose.models.CustAccount.find({ on: { $ne: false }, $or: [{ p: rx }, { 'form.name': rx }, { 'form.cars.reg': loose }] }).select('p form').limit(20).lean().catch(() => []) : [];
  for (const a of app) for (const x of a.form?.cars || []) add({ name: a.form.name || '', phone: a.p, model: x.model || '', color: x.color || '', regNo: x.reg, chassisNo: x.ch || '', engineNo: x.eng || '', saleDate: x.buy || '', app: true });
  const list = out.filter(o => o.name).slice(0, 12);
  const keys = [...new Set(list.flatMap(o => [o.regNo, S.tail(o.chassisNo) && `TEMP-${S.tail(o.chassisNo)}`]).filter(Boolean))], ids = list.map(o => o.customerId).filter(Boolean);
  const state = M && (keys.length || ids.length) ? await M.find({ $or: [{ regNo: { $in: keys } }, { customerId: { $in: ids } }] }).lean() : [];
  const of = o => state.find(s => o.regNo && S.regKey(s.regNo) === o.regNo) || state.find(s => o.customerId && s.customerId === o.customerId) || state.find(s => S.tail(o.chassisNo) && s.regNo === `TEMP-${S.tail(o.chassisNo)}`);
  const { carOf } = require('../utils/reminderData'), cars = await Promise.all(list.map(o => carOf({ customerId: o.customerId, regNo: o.regNo, chassis: o.chassisNo, phone: o.customerId || o.regNo || o.chassisNo ? '' : o.phone })));
  const mails = new Map((await require('../models/ContactInfo').find({ p: { $in: list.map(o => o.phone).filter(Boolean) } }).select('p email').lean().catch(() => [])).map(x => [x.p, x.email]));      // 🆕 📨
  res.json(list.map((o, i) => ({ ...svcRow(o, of(o), cars[i]), ...(mails.get(o.phone) ? { email: mails.get(o.phone) } : {}) })));
}));

const svcOut = (r, x) => ({ key: r.regNo, id: x.id, name: r.customerName || '', model: r.vehicle || '', regNo: S.realReg(r.regNo) ? r.regNo : '', n: x.n, date: x.date, km: x.km, type: x.type, total: x.total || 0, billNo: x.billNo || '', by: x.by || '', at: x.at });
router.get('/service/recent', wrap(async (req, res) => {
  const M = SD(); if (!M) return res.json([]);
  const since = new Date(Date.now() - 45 * 864e5).toISOString();
  const l = await M.find({ 'services.at': { $gte: since } }).select('regNo customerName vehicle services').limit(300).lean();
  res.json(l.flatMap(r => (r.services || []).filter(x => !x.undone && x.at >= since).map(x => svcOut(r, x))).sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 25));
}));

/** पार्ट का हिसाब — जॉब कार्ड पेज वाला ही: दाम × मात्रा − छूट% + GST% */
const lineOf = p => {
  const quantity = Math.max(0, Math.min(100, num(p.quantity))), unitPrice = Math.max(0, num(p.unitPrice)), discount = Math.max(0, Math.min(100, num(p.discount))), gstRate = Math.max(0, Math.min(40, num(p.gstRate)));
  const taxable = unitPrice * quantity * (1 - discount / 100), tax = taxable * gstRate / 100;
  return { partId: txt(p.partId, 30), partNo: txt(p.partNo, 40), description: txt(p.description, 100), hsnCode: txt(p.hsnCode, 20), mrp: Math.max(0, num(p.mrp)), unitPrice, quantity, qty: quantity, discount, gstRate, taxableAmount: Math.round(taxable * 100) / 100, gstAmount: Math.round(tax * 100) / 100, total: Math.round((taxable + tax) * 100) / 100 };
};
const wordsOf = n => { const a = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'], t = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const f = x => (x < 20 ? a[x] : x < 100 ? `${t[Math.floor(x / 10)]} ${a[x % 10]}` : x < 1000 ? `${a[Math.floor(x / 100)]} Hundred ${f(x % 100)}` : x < 1e5 ? `${f(Math.floor(x / 1000))} Thousand ${f(x % 1000)}` : `${f(Math.floor(x / 1e5))} Lakh ${f(x % 1e5)}`);
  return `${f(Math.round(n)).replace(/\s+/g, ' ').trim() || 'Zero'} Only`; };

router.post('/service', wrap(async (req, res, b) => {
  const M = SD(), today = S.istToday();
  if (!M) throw fail(503, 'सर्विस data तैयार नहीं — थोड़ी देर बाद फिर करें।');
  const name = txt(b.name, 80), phone = S.phone1(b.phone), model = txt(b.model, 60), reg = S.realReg(b.regNo) ? S.regKey(b.regNo) : '', chassis = up(txt(b.chassisNo, 30)).replace(/[^A-Z0-9]/g, '');
  if (S.nameKey(name).length < 2) throw fail(400, 'ग्राहक का नाम भरें।', { field: 'name' });
  if (!phone) throw fail(400, 'मोबाइल नंबर 10 अंकों का भरें।', { field: 'phone' });
  if (txt(b.email, 100)) { if (!CT.mailOf(b.email)) throw fail(400, 'ईमेल पता सही लिखें, या ख़ाली छोड़ें।', { field: 'email' }); await CT.setMail(phone, b.email, by(req)).catch(() => {}); }      // 🆕 📨
  if (!model) throw fail(400, 'गाड़ी का मॉडल भरें।', { field: 'model' });
  if (txt(b.regNo, 20) && !reg) throw fail(400, 'गाड़ी नंबर ऐसे लिखें: MP04AB1234', { field: 'regNo' });
  if (!reg && !S.tail(chassis)) throw fail(400, 'गाड़ी नंबर भरें (नंबर न आया हो तो चेसिस के आख़िरी 6 अंक)।', { field: 'regNo' });
  const date = String(b.date || today);
  if (!S.isDay(date) || date > today || date < S.addDays(today, -400)) throw fail(400, 'सर्विस की तारीख़ जाँचें।', { field: 'date' });
  const km = Math.round(num(b.km)); if (!(km > 0) || km > 500000) throw fail(400, 'गाड़ी कितने KM चली है, भरें।', { field: 'km' });
  const n = Math.max(0, Math.min(8, Math.round(num(b.n)))), type = b.type === 'PAID' ? 'PAID' : 'FREE';
  const lines = (Array.isArray(b.parts) ? b.parts : []).slice(0, 60).map(lineOf).filter(l => l.quantity > 0 && (l.partNo || l.description));
  const labour = Math.max(0, num(b.labour)), total = Math.round((lines.reduce((s, l) => s + l.total, 0) + labour) * 100) / 100;
  const formId = txt(b.formId, 40) || `s${Date.now().toString(36)}`;

  const out = await serial(async () => {
    // गाड़ी नंबर नया आया? → ग्राहक, RTO और सर्विस record में भी
    const cust = await S.regArrived({ customerId: b.customerId, chassisNo: chassis, name, phone, regNo: reg }) || (b.customerId && mongoose.isValidObjectId(String(b.customerId)) ? await Customer.findById(b.customerId).lean() : null);
    if (cust && reg) await S.linkSale(cust, { quiet: true });
    const t = S.tail(chassis) || S.tail(cust?.chassisNo);
    const key = reg || `TEMP-${t}`;
    if (reg && t) await S.moveServiceKey(`TEMP-${t}`, reg);
    const had = await M.findOne({ regNo: key }).lean();
    const again = (had?.services || []).find(x => x.id === formId && !x.undone);
    if (again) return { again: true, r: had, x: again };

    // 🧾 bill — अपनी अलग गिनती (APP-1, APP-2…), ताकि Excel वाले Tax Invoice के नंबर से न टकराए
    let bill = null;
    if (total > 0) {
      const mine = await Invoice.find({ invKey: /^service:APP \d+$/ }).select('invKey').lean();
      const no = `APP-${mine.reduce((m, i) => Math.max(m, Number(i.invKey.split(' ')[1]) || 0), 0) + 1}`;
      const doc = {
        invoiceNumber: no, invoiceType: 'service', source: 'service-form', invoiceDate: date, customerId: String(cust?._id || ''), customerName: name, customerPhone: phone, vehicle: model, regNo: reg, frameNo: chassis || cust?.chassisNo || '', engineNo: cust?.engineNo || '',
        serviceKm: km, serviceType: type, serviceNumber: n >= 1 && n <= 7 ? n : null, paymentMode: ['CASH', 'UPI', 'BANK'].includes(b.mode) ? b.mode : 'CASH',
        vehicleDetails: { name: model, model, regNo: reg || 'N/A', chassisNo: chassis || cust?.chassisNo || 'N/A', engineNo: cust?.engineNo || 'N/A', color: cust?.vehicleColor || 'N/A', sellingDate: cust?.invoiceDate || null },
        serviceDetails: { service: n >= 1 && n <= 7 ? `${n}${['st', 'nd', 'rd'][n - 1] || 'th'} Service` : 'Service', serviceType: type === 'PAID' ? 'Paid Service' : 'Free Service', serviceKm: km, labourCharges: labour, paymentMode: b.mode || 'CASH' },
        parts: lines, totals: { taxableTotal: lines.reduce((s, l) => s + l.taxableAmount, 0), partsTotal: Math.round(lines.reduce((s, l) => s + l.total, 0) * 100) / 100, labourCharges: labour, taxAmount: Math.round(lines.reduce((s, l) => s + l.gstAmount, 0) * 100) / 100, totalAmount: total, amountInWords: wordsOf(total) },
      };
      doc.invKey = K.invKeyOf(doc);
      bill = await Invoice.create(doc);
      if (lines.length) await applyBill({ invoiceId: String(bill._id), invoiceNumber: no, customerId: doc.customerId, customerName: name, regNo: reg, invoiceDate: date, consumedBy: by(req) },
        lines.map(l => ({ partId: l.partId, partNo: l.partNo, name: l.description, qty: l.quantity, unitPrice: l.unitPrice })), { force: true });
    }

    const f = n >= 1 && n <= 7 ? NTH[n - 1] : '', set = { regNo: key, customerName: name, phone, vehicle: model };
    if (cust) set.customerId = String(cust._id);
    const sold = S.isDay(b.saleDate) ? b.saleDate : cust?.invoiceDate || '';
    if (sold && !had?.purchaseDate) set.purchaseDate = sold;
    if (f) { set[`${f}ServiceDate`] = date; set[`${f}ServiceKm`] = String(km); }
    const note = txt(b.note, 300), work = (Array.isArray(b.work) ? b.work : []).map(w => txt(w, 40)).filter(Boolean).slice(0, 20);
    if (note || work.length) set.lastRemarks = [work.join(', '), note].filter(Boolean).join(' — ');
    const x = { id: formId, n: f ? n : 0, date, km, type, work, note, mechanic: txt(b.mechanic, 60), labour, total, billNo: bill?.invoiceNumber || '', billId: bill ? String(bill._id) : '', by: by(req), at: new Date().toISOString(),
      was: f ? { date: had?.[`${f}ServiceDate`] || '', km: had?.[`${f}ServiceKm`] || '' } : null };
    set.services = [...(had?.services || []), x].slice(-60);
    const r = await M.findOneAndUpdate({ regNo: key }, { $set: set }, { upsert: true, new: true });

    // बाहर की गाड़ी → सर्विस ग्राहक सूची में भी
    if (!cust && !b.serviceCustomerId) {
      const ex = await ServiceCustomer.findOne(reg ? { $or: [{ registrationNo: reg }, { regNo: reg }] } : { phone, chassisNo: chassis }).lean();
      if (!ex) await ServiceCustomer.create({ customerName: name, phone, vehicleModel: model, vehicleName: model, registrationNo: reg, regNo: reg, chassisNo: chassis, purchaseDate: sold, address: txt(b.address, 200), notes: 'सर्विस फ़ॉर्म से' });
    }
    const due = Math.min(Math.max(0, num(b.due)), total || 1e7);
    if (due) await S.linkDue({ source: 'service-form', ref: formId, sdKey: key, amount: due, dueDate: b.dueDate, name, phone, model, reg, chassis, notes: `सर्विस ${date}${bill ? ` · bill ${bill.invoiceNumber}` : ''} का बाक़ी` });
    return { r: r?.toObject ? r.toObject() : r || { ...set }, x, bill, cust: !!cust };
  });
  // 🆕 अगली सर्विस — Reminders पेज वाले ही हिसाब से (120 दिन या KM)
  if (b.jobId) await require('./jobs').finish(b.jobId, { billId: out.x.billId, billNo: out.x.billNo, total: out.x.total, date, by: by(req) }).catch(e => console.warn('[entry] जॉब कार्ड:', e.message));      // 🆕 🎫 कार्ड पूरा
  if (!out.again) require('../utils/custLink').afterBills([{ invoiceType: 'service', customerPhone: phone, invoiceDate: date, vehicle: model, regNo: reg, serviceKm: km }]);      // 🆕 📱 ग्राहक के ऐप पर
  const RD = require('../utils/reminderData'); RD.clear();
  const car = await RD.carOf({ regNo: out.r.regNo || reg, chassis, phone }), last = car?.next?.last?.date === date ? car.next : null, nx = last?.date || S.addDays(date, 120);
  res.status(201).json({ ok: true, again: !!out.again, entry: svcOut({ regNo: out.r.regNo || reg, customerName: name, vehicle: model }, out.x), billId: out.x.billId || '', nextDue: nx, nextKm: last?.km || 0, nextN: n + 1 });
}));

router.post('/service/undo', wrap(async (req, res, b) => {
  const M = SD(), key = txt(b.key, 40), id = txt(b.id, 40);
  const ok = await serial(async () => {
    const r = M ? await M.findOne({ regNo: key }).lean() : null, x = (r?.services || []).find(s => s.id === id && !s.undone);
    if (!x) throw fail(404, 'यह entry नहीं मिली।');
    if (!isOwner(req) && (x.by !== by(req) || String(x.at).slice(0, 10) < new Date(Date.now() - 864e5).toISOString().slice(0, 10))) throw fail(403, '🔒 दूसरों की या पुरानी entry सिर्फ़ मालिक हटा सकते हैं।');
    if (x.billId) { await Invoice.deleteMany({ _id: { $in: [x.billId] }, source: 'service-form' }); await revertBills([x.billId]); await require('./jobs').reopen(x.billId); }      // पार्ट्स stock में वापस
    const set = { services: r.services.filter(s => s.id !== id) }, f = x.n ? NTH[x.n - 1] : '';
    if (f && r[`${f}ServiceDate`] === x.date) { set[`${f}ServiceDate`] = x.was?.date || ''; set[`${f}ServiceKm`] = x.was?.km || ''; }
    await M.findOneAndUpdate({ regNo: key }, { $set: set }, { new: true });
    const pt = await PaymentTracker.findOne({ source: 'service-form', customerId: id }).lean();
    if (pt && !(pt.entries || []).length) { await PaymentTracker.deleteMany({ _id: { $in: [pt._id] } }); await M.findOneAndUpdate({ regNo: key }, { $set: { pendingAmount: Math.max(0, (Number(r.pendingAmount) || 0) - (Number(pt.pendingAmount) || 0)) } }, { new: true }); }
    return true;
  });
  res.json({ ok });
}));

// ════════════════════════════════════════════════════════════════════════════
// 🆕 📤 Excel में वापस भरना: क्या-क्या जाना है. file मालिक के फ़ोन/कंप्यूटर पर ही भरती है (frontend utils/xlsmBack.js), सर्वर पर नहीं आती
// ════════════════════════════════════════════════════════════════════════════
const XL = 'source inExcel appFields sNo customerName fatherName phone aadhar pan address district pinCode dob nomineeName vehicleModel vehicleColor engineNo chassisNo registrationNo keyNo batteryNo invoiceDate financeCompany mfgDate gift price insurance rto downPay oldVehAmt disburse swAccsr helmet fincrPay loseBaki ew dueAmount insDate insDepo insPay insNote insCo insNo email nomineePhone intim';
const EXP = { electricity: 'ELECTRIC BILL', maintenance: 'MAINTENANCE', water: 'WATER', internet: 'INTERNET', repair: 'REPAIR', cleaning: 'CLEANING', security: 'SECURITY', tea: 'TEA', stationery: 'STATIONERY', tax: 'TAX' };
router.get('/xl', wrap(async (req, res) => {
  if (!isOwner(req)) throw fail(403, '🔒 यह सिर्फ़ मालिक कर सकते हैं।');
  const StockEntry = require('../models/StockEntry'), Expense = require('../models/Expense'), Rto = require('../models/RtoRecord'), { lineFor } = require('./stockEntry'), { sheetOf } = require('../utils/inventory');
  const [cust, rto, buy, exp] = await Promise.all([
    Customer.find({}).select(XL).sort({ invoiceDate: 1, createdAt: 1 }).lean(),
    Rto.find({ rtoDate: { $gt: '' } }).select('customerId sNo name rtoDate').lean(),
    StockEntry.find({ dir: 'in', source: 'app', inExcel: { $ne: true }, undone: { $ne: true } }).sort({ date: 1, createdAt: 1 }).limit(3000).lean(),
    Expense.find({ cancelled: { $ne: true } }).sort({ date: 1 }).lean(),
  ]);
  const no = {}, buys = buy.map(e => { const sheet = sheetOf(e), k = `${sheet}|${e.date}`; no[k] = (no[k] || 0) + 1; return { sheet, date: e.date, name: e.name || e.code || '', v: lineFor(e)(e, no[k] - 1) }; });
  res.json({ cust, rto, buys, exp: exp.map(e => ({ n: String(e.label || EXP[e.category] || e.category || 'OTHER').toUpperCase(), amount: Number(e.amount) || 0, date: e.date, month: e.month })),
    left: { sale: cust.filter(c => c.source === 'app' && !c.inExcel && S.isDay(c.invoiceDate)).length, buy: buys.length } });
}));

module.exports = router;
module.exports.saleOptions = saleOptions;
