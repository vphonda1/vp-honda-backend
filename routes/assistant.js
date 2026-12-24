// ════════════════════════════════════════════════════════════════════════════
// routes/assistant.js — 🆕 "कुछ भी मदद" सहायक के सारे endpoints
// server.js:  app.use('/api/assistant', require('./routes/assistant'));
// ════════════════════════════════════════════════════════════════════════════
//   POST /session     staff PIN / मालिक password सर्वर पर जाँचकर token
//   GET  /access      इस व्यक्ति की tier और दिखने वाली रिपोर्टें
//   GET  /lookup      ?q=नाम/अंक/गाड़ी नंबर &intents=vehicle,due…  या ?pick=kind:id
//   GET  /media/:id   ?kind=photo|signature|doc — सिर्फ़ वही एक फ़ाइल (VpDocument id)
//   GET  /report      ?type=&range=&status=&model=&color=&q=&no=
//   GET  /status      बाहरी AI चालू है?
//   POST /understand  (वैकल्पिक AI) सवाल → JSON {action,type,range,name,intents}
//   POST /ask         (वैकल्पिक AI) सवाल → कौन सी गाइड {guide}
//
// नियम:
//   • सब कुछ token के पीछे (सिर्फ़ /session और /status नहीं). कौन क्या देखे —
//     यहीं ALLOWED से तय, मना हो तो 403 + हिंदी संदेश.
//   • हर query .lean() + सिर्फ़ ज़रूरी fields; फ़ोटो/base64 कभी सूची में नहीं.
//   • कोई नई collection, cron या सवालों का history नहीं. logs में सवाल/नाम/नंबर नहीं.
//   • आधार, PAN, बैंक खाता कभी नहीं भेजे जाते — सिर्फ़ "है / नहीं है".
// ════════════════════════════════════════════════════════════════════════════
const router   = require('express').Router();
const mongoose = require('mongoose');
const C        = require('../utils/assistantCore');
const ACC      = require('../utils/accounts');     // 🆕 login के खाते

const Customer       = require('../models/Customer');
const PaymentTracker = require('../models/PaymentTracker');
const PaymentReceipt = require('../models/PaymentReceipt');
const Invoice        = require('../models/Invoice');
const PnlMonth       = require('../models/PnlMonth');
const { withPurchases } = require('../utils/stockEntry');     // 🆕 फ़ॉर्म से डाली ख़रीद
const StockEntry = require('../models/StockEntry');
const Reminder       = require('../models/Reminder');
const Attendance     = require('../models/Attendance');
const StaffIncentive = require('../models/StaffIncentive');
const StaffPenalty   = require('../models/StaffPenalty');
const SalaryPayment  = require('../models/SalaryPayment');
const VpDocument     = require('../models/VpDocument');
const Visitor        = require('../models/Visitor');
const Part           = require('../models/Part');
const PartConsumption = require('../models/PartConsumption');
const K              = require('../utils/billKey');            // bill की पहचान (गाड़ी / पार्ट्स)
const Expense        = require('../models/Expense');           // 🆕 बिजली, मेंटेनेंस…
const Leave          = require('../models/Leave');             // 🆕 छुट्टी
const { books }      = require('../utils/salaryBooks');        // 🆕 सैलरी पेज वाला ही हिसाब
const SL             = require('../utils/salaryCalc');
const { partKey, stockOf, isWork } = require('../utils/partStock');
const Rem            = require('../utils/reminderSender');     // 🆕 रिमाइंडर पेज वाली ही गिनती
const { syncStockWithSales, modelStock, modelOf } = require('./vehicleStock');

// ये तीन models दूसरे route files में बनते हैं — ज़रूरत पड़ने पर ही उठाओ
const ServiceData = () => mongoose.models.ServiceData || null;
const Staff       = () => mongoose.models.Staff || null;
const OldBike     = () => mongoose.models.OldBike || null;

const { DAY, rs, fmtD, parseD, daysFrom, dueText, maskPhone, phone10, last, escRe } = C;
const LIST_MAX = 300;                               // सूची में सर्वर से अधिकतम
const PUBLIC_REPORT_MS = 30 * 1000;                 // साधारण रिपोर्ट cache
const PRIVATE_REPORT_MS = 5 * 60 * 1000;            // मुनाफ़ा / P&L (महीने में एक बार बदलता है)
const INSURANCE_KEYS = ['vp_tax_invoice', 'aadhar', 'pan', 'chassis_trace'];  // DocumentVault वाले

// ════════════════════════════════════════════════════════════════════════════
// पहचान
// ════════════════════════════════════════════════════════════════════════════
const sendErr = (res, code, error) => res.status(code).json({ error });

function authenticate(req, res, next) {
  const h = req.headers.authorization || '';
  const tok = h.startsWith('Bearer ') ? h.slice(7) : '';
  const user = C.verifyToken(tok);
  if (!user) return sendErr(res, 401, 'पहचान पुरानी हो गई — सहायक में दोबारा PIN डालें।');
  req.user = user;
  req.tier = C.tierOf(user);
  req.allowed = C.ALLOWED[req.tier] || [];
  next();
}

/** staff अब भी सूची में है? (5 मिनट cache — हर सवाल पर DB नहीं) */
async function stillActive(req, res, next) {
  if (req.user.role !== 'staff') return next();
  const key = `active:${req.user.uid}`;
  let ok = C.cacheGet(key);
  if (ok === undefined) {
    const S = Staff();
    ok = true;
    if (S) {
      const q = staffIdQuery(req.user.staffId);
      const s = q ? await S.findOne(q).select('active position').lean().catch(() => null) : null;
      ok = !!(s && s.active !== false);
      if (s && s.position) req.user.position = s.position;
    }
    C.cacheSet(key, ok, 5 * 60 * 1000);
  }
  if (!ok) return sendErr(res, 401, 'आपका login अब मान्य नहीं — मालिक से बात करें।');
  next();
}

function staffIdQuery(id) {
  if (id === undefined || id === null || id === '') return null;
  const or = [{ staffId: Number(id) }];
  if (mongoose.isValidObjectId(String(id))) or.push({ _id: String(id) });
  return Number.isFinite(Number(id)) ? { $or: or } : (or.length > 1 ? { _id: String(id) } : null);
}

/** प्रति व्यक्ति rate-limit */
const limit = (name, max, ms) => (req, res, next) => {
  if (C.rateOk(`${name}:${req.user?.uid || req.ip}`, max, ms)) return next();
  return sendErr(res, 429, 'बहुत जल्दी-जल्दी सवाल — एक मिनट रुककर पूछें।');
};

const wrap = (fn) => (req, res) => fn(req, res).catch((err) => {
  if (err && err.code === 403) return sendErr(res, 403, '🔒 यह जानकारी आपकी भूमिका में नहीं है।');
  // ⚠️ log में सवाल/नाम/नंबर नहीं — सिर्फ़ type, tier, समय
  console.error('[assistant]', req.path, req.query?.type || '', req.tier || '', new Date().toISOString(), err.message);
  sendErr(res, 500, 'जवाब बनाते समय गड़बड़ी हुई — थोड़ी देर बाद फिर पूछें।');
});

// ════════════════════════════════════════════════════════════════════════════
// POST /session — PIN / password सर्वर पर जाँचो, token दो
// ════════════════════════════════════════════════════════════════════════════
router.post('/session', wrap(async (req, res) => {
  const b = req.body || {};
  const who = b.mode === 'admin' ? 'admin' : `s${String(b.staffId || '').slice(0, 30)}`;
  if (!C.rateOk(`session:${req.ip}:${who}`, 10, 15 * 60 * 1000)) {
    return sendErr(res, 429, 'बहुत बार कोशिश हुई — 15 मिनट बाद फिर करें।');
  }
  // 🆕 login वाले ही खाते और ताले (utils/accounts.js) — password / पुराना PIN एक ही जगह जाँचा जाता है
  try {
    if (b.mode !== 'admin' && !b.staffId) return sendErr(res, 400, 'अपना नाम चुनें।');
    const w = b.mode === 'admin' ? await ACC.byUid(ACC.OWNER_UID) : await ACC.byStaffId(b.staffId);
    if (!w) return sendErr(res, 403, 'आपका नाम स्टाफ़ सूची में नहीं मिला।');
    await ACC.verify(w, b.mode === 'admin' ? b.password : b.pin, { dev: b.dev });
    await ACC.needKnownPhone(w, String(b.dev || ''));             // 🆕 OTP वाला login छूटे नहीं
    res.json(ACC.sessionOf(w));
  } catch (e) {
    if (e.http) return sendErr(res, e.http, e.message.replace('username या ', ''));
    throw e;
  }
}));

// ════════════════════════════════════════════════════════════════════════════
// GET /status — AI चालू है? (token नहीं चाहिए, कुछ गुप्त नहीं)
// ════════════════════════════════════════════════════════════════════════════
router.get('/status', (req, res) => res.json({ ai: !!process.env.ANTHROPIC_API_KEY }));

// ── इसके नीचे सब token के पीछे ───────────────────────────────────────────────
router.use(authenticate, stillActive);

router.get('/access', (req, res) => {
  res.json({
    tier: req.tier, tierLabel: C.TIER_LABEL[req.tier], name: req.user.name,
    allowed: req.allowed, cardParts: C.CARD_PARTS[req.tier] || [], ai: !!process.env.ANTHROPIC_API_KEY,
  });
});

// ════════════════════════════════════════════════════════════════════════════
// एक ग्राहक — उम्मीदवार ढूँढना
// ════════════════════════════════════════════════════════════════════════════
const CUST_FIELDS = 'customerName name fatherName phone mobileNo vehicleModel variant vehicleColor color chassisNo engineNo registrationNo invoiceDate financeCompany financerName pendingAmount aadhar pan';
const SD_FIELDS = 'regNo customerName phone vehicle purchaseDate firstServiceDate secondServiceDate thirdServiceDate fourthServiceDate fifthServiceDate sixthServiceDate seventhServiceDate pendingAmount paymentDueDate paymentReceivedDate insuranceDate insuranceStartDate insuranceRenewed rtoDoneDate reminderState';
const PT_FIELDS = 'customerName customerPhone vehicleModel regNo chassisNo type status emiAmount totalEmis pendingAmount startDate entries.amount entries.date financer';

/** bill का दिन (IST, ms) — जिस दिन सर्विस हुई / invoice कटा; चढ़ाने का दिन नहीं (utils/billDates.js) */
const billDay = (i) => parseD(i.svcDate) ?? parseD(i.invoiceDate) ?? C.istDay(new Date(i.createdAt || Date.now()).getTime());
const custName = (c) => c.customerName || c.name || '';
const custPhone = (c) => c.phone || c.mobileNo || '';
const regKey = (r) => String(r || '').toUpperCase().replace(/[\s-]/g, '');

/** गाड़ी नंबर से regex — "MP04AB1234" ↔ "MP 04 AB 1234" दोनों मिलें */
const regRegex = (reg) => new RegExp('^' + regKey(reg).split('').map(escRe).join('[\\s-]*') + '$', 'i');

async function findCandidates({ q, digits, regNo, intents }) {
  const SD = ServiceData();
  const wantDue = intents.some(i => i === 'due' || i === 'payment');
  const out = [];

  if (regNo) {
    const rx = regRegex(regNo);
    const [cs, ss] = await Promise.all([
      Customer.find({ registrationNo: rx }).select(CUST_FIELDS).limit(20).lean(),
      SD ? SD.find({ regNo: rx }).select(SD_FIELDS).limit(20).lean() : [],
    ]);
    cs.forEach(c => out.push({ kind: 'cust', doc: c, score: 1 }));
    ss.forEach(s => out.push({ kind: 'sd', doc: s, score: 1 }));
  } else if (digits && digits.length >= 4) {
    const d = digits.slice(-10);
    const tail = new RegExp(escRe(d) + '$');
    const exact = d.length === 10;
    const custQ = exact
      ? { $or: [{ phone: { $in: [d, '+91' + d, '91' + d] } }, { mobileNo: d }, { phone: tail }] }
      : { $or: [{ phone: tail }, { mobileNo: tail }, { registrationNo: tail }, { chassisNo: tail }, { engineNo: tail }] };
    const [cs, ss, ps] = await Promise.all([
      Customer.find(custQ).select(CUST_FIELDS).limit(40).lean(),
      SD ? SD.find({ $or: [{ phone: tail }, { regNo: tail }] }).select(SD_FIELDS).limit(40).lean() : [],
      wantDue ? PaymentTracker.find({ $or: [{ customerPhone: tail }, { regNo: tail }, { chassisNo: tail }] }).select(PT_FIELDS).limit(20).lean() : [],
    ]);
    cs.forEach(c => out.push({ kind: 'cust', doc: c, score: 1 }));
    ss.forEach(s => out.push({ kind: 'sd', doc: s, score: 1 }));
    ps.forEach(p => out.push({ kind: 'pt', doc: p, score: 1 }));
  }

  if (q && q.trim()) {
    const rx = C.firstLetterRegex(q);
    if (rx) {
      const [cs, ss, ps] = await Promise.all([
        Customer.find({ $or: [{ customerName: rx }, { name: rx }] }).select(CUST_FIELDS).limit(400).lean(),
        SD ? SD.find({ customerName: rx }).select(SD_FIELDS).limit(400).lean() : [],
        wantDue ? PaymentTracker.find({ customerName: rx }).select(PT_FIELDS).limit(200).lean() : [],
      ]);
      const add = (kind, doc, nm) => {
        const sc = C.nameScore(q, nm);
        if (sc > 0) out.push({ kind, doc, score: sc });
      };
      cs.forEach(c => add('cust', c, custName(c)));
      ss.forEach(s => add('sd', s, s.customerName));
      ps.forEach(p => add('pt', p, p.customerName));
    }
    // अंक भी दिए थे तो नाम से छाँटो
  }

  // एक ही गाड़ी/ग्राहक के कई record → एक (Customer > ServiceData > Tracker)
  const rank = { cust: 0, sd: 1, pt: 2 };
  out.sort((a, b) => (b.score - a.score) || (rank[a.kind] - rank[b.kind]));
  const seen = new Map();
  for (const c of out) {
    const d = c.doc;
    const reg = regKey(d.registrationNo || d.regNo);
    const ph = phone10(custPhone(d) || d.customerPhone);
    const veh = String(d.vehicleModel || d.vehicle || '').toLowerCase().replace(/\s+/g, '');
    const key = reg && reg.length >= 6 ? `R:${reg}` : `P:${ph}|${veh}|${C.skel(custName(d)).join('')}`;
    if (!seen.has(key)) seen.set(key, c);
  }
  let list = [...seen.values()];
  // उसी मोबाइल का बिक्री-ग्राहक मिल चुका हो तो उसका सर्विस/भुगतान record अलग न दिखाओ
  // (कार्ड में वे अपने-आप जुड़ते हैं). एक ही मोबाइल की दो गाड़ियाँ — दोनों रहें.
  const custPhones = new Set(list.filter(c => c.kind === 'cust').map(c => phone10(custPhone(c.doc))).filter(Boolean));
  const sdPhones = new Set(list.filter(c => c.kind === 'sd').map(c => phone10(c.doc.phone)).filter(Boolean));
  list = list.filter(c => {
    if (c.kind === 'sd') return !custPhones.has(phone10(c.doc.phone));
    if (c.kind === 'pt') { const ph = phone10(c.doc.customerPhone); return !custPhones.has(ph) && !sdPhones.has(ph); }
    return true;
  });
  // अंक + नाम दोनों दिए हों तो दोनों मिलें
  if (q && digits) list = list.filter(c => C.nameScore(q, custName(c.doc)) > 0);
  // सबसे अच्छे score से बहुत नीचे वाले हटाओ
  const top = list[0]?.score || 0;
  list = list.filter(c => c.score >= top * 0.75);
  return list.slice(0, 15);
}

function optionOf(c) {
  const d = c.doc;
  const veh = [d.vehicleModel || d.vehicle, d.vehicleColor || d.color].filter(Boolean).join(' · ');
  const reg = d.registrationNo || d.regNo || '';
  return {
    pick: `${c.kind}:${d._id}`,
    name: custName(d) || '—',
    sub: [d.fatherName ? `पिता: ${d.fatherName}` : '', veh, reg].filter(Boolean).join(' · '),
    phoneMasked: maskPhone(custPhone(d) || d.customerPhone),
  };
}

// ════════════════════════════════════════════════════════════════════════════
// एक ग्राहक का कार्ड — सिर्फ़ पूछा हुआ हिस्सा
// ════════════════════════════════════════════════════════════════════════════
async function buildCard(kind, id, intents, tier) {
  if (!mongoose.isValidObjectId(id)) return null;
  const SD = ServiceData();
  let cust = null, sd = null, pt = null;
  if (kind === 'cust') cust = await Customer.findById(id).select(CUST_FIELDS).lean();
  else if (kind === 'sd' && SD) sd = await SD.findById(id).select(SD_FIELDS).lean();
  else if (kind === 'pt') pt = await PaymentTracker.findById(id).select(PT_FIELDS).lean();
  const base = cust || sd || pt;
  if (!base) return null;

  const name = custName(base) || '—';
  const phone = custPhone(base) || base.customerPhone || '';
  const ph10 = phone10(phone);
  const reg = base.registrationNo || base.regNo || '';
  const vehicle = base.vehicleModel || base.vehicle || '';

  // साथ वाले records (एक ही गाड़ी/ग्राहक)
  if (!sd && SD && (reg || ph10)) {
    const or = [];
    if (regKey(reg).length >= 6) or.push({ regNo: regRegex(reg) });
    else if (ph10) or.push({ phone: new RegExp(ph10 + '$') });
    if (or.length) sd = await SD.findOne({ $or: or }).select(SD_FIELDS).lean();
  }
  if (!cust && (regKey(reg).length >= 6 || ph10)) {
    const or = regKey(reg).length >= 6 ? [{ registrationNo: regRegex(reg) }] : [{ phone: new RegExp(ph10 + '$') }];
    cust = await Customer.findOne({ $or: or }).select(CUST_FIELDS).lean();
  }

  // 📒 bill, Excel की Record sheet और बिक्री से बना इसी गाड़ी का पन्ना
  const car = await RD.carOf({ customerId: cust?._id, regNo: reg, chassis: cust?.chassisNo, phone: ph10 });
  if (car) sd = { ...(sd || {}), ...car };

  const parts = C.CARD_PARTS[tier] || [];
  let want = intents.filter(i => parts.includes(i));
  const asked = intents.length > 0;
  if (asked && !want.length) return { locked: true, name };
  if (!asked) want = ['vehicle', 'due', 'service', 'insurance'].filter(i => parts.includes(i));  // छोटा सार

  const sections = [];
  const buttons = [];
  if (cust) buttons.push({ label: '👤 ग्राहक का पन्ना', link: `/customer-profile/${cust._id}` });

  // 🏍️ गाड़ी
  if (want.includes('vehicle')) {
    const c = cust || {};
    const lines = [
      ['मॉडल', [c.vehicleModel || vehicle, c.variant].filter(Boolean).join(' ') || '—'],
      ['रंग', c.vehicleColor || c.color || '—'],
      ['गाड़ी नंबर', reg || 'अभी नहीं'],
      ['चेसिस', last(c.chassisNo) || '—'],
      ['इंजन', last(c.engineNo) || '—'],
      ['ख़रीद', fmtD(parseD(c.invoiceDate || sd?.purchaseDate))],
      ['तरीका', C.isFin(c || {}) ? `फ़ाइनेंस (${c.financerName || c.financeCompany})` : (cust ? 'कैश' : '—')],
    ];
    // 🧾 गाड़ी का Tax Invoice (पार्ट्स वाले bill नहीं)
    const fr = String(c.chassisNo || '').trim();
    const bill = fr.length >= 6 ? await Invoice.findOne({ invoiceType: 'vehicle', frameNo: new RegExp(escRe(fr.slice(-6)) + '$', 'i') }).select('invoiceNumber invoiceDate').lean() : null;
    if (bill?.invoiceNumber) { lines.push(['गाड़ी का bill', bill.invoiceNumber]); buttons.push({ label: '🧾 गाड़ी का bill', link: `/invoice/${bill._id}` }); }
    sections.push({ key: 'vehicle', icon: '🏍️', title: 'गाड़ी', lines });
  }

  // 📞 मोबाइल
  if (want.includes('phone')) {
    sections.push({ key: 'phone', icon: '📞', title: 'मोबाइल', lines: [['मोबाइल', maskPhone(phone) || '—']] });
  }

  // ⏳ बाक़ी / 💰 भुगतान
  if (want.includes('due') || want.includes('payment')) {
    let trackers = pt ? [pt] : [];
    if (!pt && (ph10 || name)) {
      const or = [];
      if (ph10) or.push({ customerPhone: new RegExp(ph10 + '$') });
      if (regKey(reg).length >= 6) or.push({ regNo: regRegex(reg) });
      if (or.length) trackers = await PaymentTracker.find({ $or: or }).select(PT_FIELDS).limit(5).lean();
    }
    const lines = [];
    let total = 0;
    trackers.forEach(t => {
      const d = C.trackerDue(t);
      total += d.remaining;
      lines.push([t.type === 'emi' ? `EMI (${t.financer || 'हिसाब'})` : 'बाक़ी', `${rs(d.remaining)} बाक़ी · ${rs(d.paid)} मिला`]);
      if (t.type === 'emi' && d.nextDue !== null && d.remaining > 0) lines.push(['अगली किस्त', `${rs(t.emiAmount)} · ${fmtD(d.nextDue)} (${dueText(d.nextDr)})`]);
      if (d.lastPay) lines.push(['आख़िरी भुगतान', fmtD(C.istDay(d.lastPay))]);
    });
    const sdPend = Number(sd?.pendingAmount || 0);
    if (sdPend > 0 && !sd.paymentReceivedDate && !trackers.length) {
      total += sdPend;
      lines.push(['बाक़ी (सर्विस डेटा)', `${rs(sdPend)}${sd.paymentDueDate ? ` · देय ${fmtD(parseD(sd.paymentDueDate))}` : ''}`]);
    }
    const cPend = Number(cust?.pendingAmount || 0);
    if (cPend > 0 && !trackers.length && !(sdPend > 0)) { total += cPend; lines.push(['बाक़ी (बिक्री)', rs(cPend)]); }
    if (!lines.length) lines.push(['बाक़ी', 'कुछ बाक़ी नहीं ✅']);
    sections.push({ key: 'due', icon: '⏳', title: total > 0 ? `बाक़ी ${rs(total)}` : 'भुगतान', lines });
    buttons.push({ label: '💰 Payments', link: '/payments' }, { label: '🧾 रसीद', link: '/received-payments' });
  }

  // 🔧 सर्विस
  if (want.includes('service')) {
    const lines = [];
    const nx = car?.next, kmT = v => `${Number(v).toLocaleString('en-IN')} KM`, nthT = n => (n ? `${n}${['st', 'nd', 'rd'][n - 1] || 'th'} ` : '');
    if (nx) {
      lines.push(['अगली सर्विस', `${nthT(nx.n)}· ${fmtD(parseD(nx.date))}${nx.km ? ` या ${kmT(nx.km)}` : ''} (${dueText(daysFrom(parseD(nx.date)))})`]);
      if (nx.last) lines.push(['पिछली सर्विस', `${nthT(nx.last.n)}· ${fmtD(parseD(nx.last.date))}${nx.last.km ? ` · ${kmT(nx.last.km)}` : ''}`]);
      const past = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh'].map((w, i) => (car[`${w}ServiceDate`] ? `${nthT(i + 1)}${fmtD(parseD(car[`${w}ServiceDate`]))}${car[`${w}ServiceKm`] ? ` (${kmT(car[`${w}ServiceKm`])})` : ''}` : '')).filter(Boolean);
      if (past.length > 1) lines.push(['अब तक की सर्विस', past.join(' · ')]);
      if (nx.kmNow > (nx.last?.km || 0)) lines.push(['अभी अंदाज़न', kmT(nx.kmNow)]);
      if (nx.kit?.length) lines.push(['लगेंगे', nx.kit.slice(0, 5).map(x => x.name).join(', ')]);
    } else {
      const ns = C.nextService(sd);
      if (ns) lines.push(['अगली सर्विस', `${ns.label} · ${fmtD(ns.due)} (${dueText(ns.dr)})`]);
      const ls = C.lastServiceDate(sd);
      if (ls !== null) lines.push(['पिछली सर्विस', fmtD(ls)]);
    }
    const invQ = regKey(reg).length >= 6 ? { regNo: regRegex(reg) } : (ph10 ? { customerPhone: new RegExp(ph10 + '$') } : null);
    if (invQ) {
      // सिर्फ़ पार्ट्स / सर्विस bill — पहले यहाँ गाड़ी का bill भी आ जाता था
      const list = (await Invoice.find({ ...invQ, invoiceType: { $nin: ['sales', 'vehicle'] } })
        .select('invoiceNumber invoiceType invoiceDate svcDate serviceType serviceKm importedFrom totals.totalAmount createdAt').limit(40).lean())
        .filter(i => K.typeOf(i) === 'service' && !K.isJunkNo(i))
        .map(i => ({ i, d: billDay(i) })).sort((a, z) => z.d - a.d);
      if (list.length) {
        const { i, d } = list[0];
        lines.push(['आख़िरी जॉब कार्ड', `${i.invoiceNumber || '—'} · ${fmtD(d)} · ${rs(i.totals?.totalAmount)}${i.serviceType ? ` · ${i.serviceType}` : ''}`]);
        if (list.length > 1) lines.push(['कुल सर्विस bill', list.length]);
        buttons.push({ label: `🧾 bill ${i.invoiceNumber || ''}`, link: `/invoice/${i._id}` });
      }
    }
    if (!lines.length) lines.push(['सर्विस', 'कोई रिकॉर्ड नहीं']);
    sections.push({ key: 'service', icon: '🔧', title: 'सर्विस', lines });
    buttons.push({ label: '🎫 जॉब कार्ड', link: '/job-cards' });
  }

  // 🛡️ बीमा
  if (want.includes('insurance')) {
    const exp = C.insuranceExpiry(sd);
    const lines = exp !== null
      ? [['बीमा ख़त्म', `${fmtD(exp)} (${dueText(daysFrom(exp))})`]]
      : [['बीमा', sd?.insuranceRenewed ? 'renew हो चुका ✅' : 'तारीख़ दर्ज नहीं']];
    sections.push({ key: 'insurance', icon: '🛡️', title: 'बीमा', lines });
  }

  // 🪪 RTO
  if (want.includes('rto')) {
    // 🚗 RTO पेज वाला रिकॉर्ड पहले; न हो तो सर्विस डेटा का पुराना नियम
    const rr = await require('./rto').stateFor({ chassis: cust?.chassisNo, regNo: reg, phone: ph10 }).catch(() => null);
    const dl = C.rtoPending(sd);
    const lines = rr ? (rr.done
        ? [['RTO', `हो गया ✅${rr.rtoDate || rr.doneAt ? ` (${fmtD(parseD(rr.rtoDate || rr.doneAt))})` : ''}`], ...(rr.regNo ? [['गाड़ी नंबर', rr.regNo]] : [])]
        : [['RTO बाक़ी', rr.deadline ? `आख़िरी दिन ${fmtD(parseD(rr.deadline))} — ${rr.msg}` : 'बीमा अभी नहीं हुआ, इसलिए RTO शुरू नहीं हुआ']])
      : sd?.rtoDoneDate ? [['RTO', `हो गया ✅ (${fmtD(parseD(sd.rtoDoneDate))})`]]
      : dl !== null ? [['RTO बाक़ी', `deadline ${fmtD(dl)} (${dueText(daysFrom(dl))})`]]
      : [['RTO', 'जानकारी दर्ज नहीं']];
    buttons.push({ label: '🚗 RTO सूची', link: '/rto' });
    sections.push({ key: 'rto', icon: '🪪', title: 'RTO / RC', lines });
  }

  // 📂 दस्तावेज़ / 📸 फ़ोटो / ✍️ साइन — सिर्फ़ सूची और id, फ़ाइल नहीं
  const needDocs = want.includes('docs') || want.includes('photo') || want.includes('signature');
  if (needDocs) {
    const or = [];
    if (ph10) or.push({ customerPhone: new RegExp(ph10 + '$') });
    if (name && name !== '—') or.push({ customerName: new RegExp('^\\s*' + escRe(name.trim()) + '\\s*$', 'i') });
    const docs = or.length ? await VpDocument.find({ $or: or }).select('docType docTypeLabel docIcon expiryDate').limit(60).lean() : [];
    if (want.includes('docs')) {
      const lines = docs.length ? docs.slice(0, 20).map(d => [`${d.docIcon || '📄'} ${d.docTypeLabel || d.docType}`, d.expiryDate ? `ख़त्म ${fmtD(parseD(d.expiryDate))}` : 'है ✅'])
        : [['दस्तावेज़', 'कोई नहीं मिला']];
      const missing = INSURANCE_KEYS.filter(k => !docs.some(d => d.docType === k));
      const DL = { vp_tax_invoice: 'VP बिल', aadhar: 'आधार', pan: 'PAN', chassis_trace: 'Chassis Trace' };
      if (docs.length && missing.length) lines.push(['बीमा के लिए बाक़ी', missing.map(k => DL[k]).join(', ')]);
      // आधार/PAN नंबर कभी नहीं — सिर्फ़ है/नहीं
      if (cust) lines.push(['आधार / PAN (बिक्री में)', `${cust.aadhar ? 'आधार है' : 'आधार नहीं'} · ${cust.pan ? 'PAN है' : 'PAN नहीं'}`]);
      sections.push({ key: 'docs', icon: '📂', title: `दस्तावेज़ (${docs.length})`, lines,
        files: docs.slice(0, 20).map(d => ({ id: String(d._id), label: d.docTypeLabel || d.docType })) });
      buttons.push({ label: '📂 DocumentVault', link: '/documents' });
    }
    for (const k of ['photo', 'signature']) {
      if (!want.includes(k)) continue;
      const t = k === 'photo' ? 'customer_photo' : 'signature';
      const d = docs.find(x => x.docType === t) || (k === 'photo' ? docs.find(x => x.docType === 'delivery_photo') : null);
      sections.push({
        key: k, icon: k === 'photo' ? '📸' : '✍️', title: k === 'photo' ? 'फ़ोटो' : 'साइन',
        lines: d ? [] : [[k === 'photo' ? 'फ़ोटो' : 'साइन', 'DocumentVault में नहीं मिली']],
        media: d ? { id: String(d._id), kind: k } : null,
      });
    }
  }

  const say = sayForCard(name, sections);
  return {
    title: name,
    sub: [vehicle, reg].filter(Boolean).join(' · '),
    father: cust?.fatherName || '',
    phone: ph10,                         // सिर्फ़ 📞 tel: link के लिए
    phoneMasked: maskPhone(phone),
    sections, buttons: dedupeButtons(buttons), say,
  };
}
const dedupeButtons = (b) => b.filter((x, i) => b.findIndex(y => y.link === x.link) === i).slice(0, 5);

function sayForCard(name, sections) {
  const s = sections[0];
  if (!s) return name;
  if (s.key === 'vehicle') return `${name} की गाड़ी ${s.lines[0][1]}, नंबर ${s.lines[2][1]}।`;
  if (s.key === 'due') return `${name} — ${s.title}।`;
  if (s.key === 'service') return `${name} — ${s.lines[0][0]}: ${s.lines[0][1]}।`;
  if (s.lines[0]) return `${name} — ${s.lines[0][0]}: ${s.lines[0][1]}।`;
  return name;
}

// ════════════════════════════════════════════════════════════════════════════
// GET /lookup
// ════════════════════════════════════════════════════════════════════════════
router.get('/lookup', limit('lookup', 30, 60 * 1000), wrap(async (req, res) => {
  const parts = C.CARD_PARTS[req.tier] || [];
  if (!parts.length) return sendErr(res, 403, '🔒 यह जानकारी आपकी भूमिका में नहीं है।');
  const intents = String(req.query.intents || '').split(',').filter(i => C.AI_INTENTS.includes(i));
  // पूछा हुआ एक भी हिस्सा भूमिका में नहीं → नाम की सूची भी नहीं
  const custIntents = intents.filter(i => i !== 'salary' && i !== 'attendance');
  if (custIntents.length && !custIntents.some(i => parts.includes(i))) return sendErr(res, 403, '🔒 यह जानकारी आपकी भूमिका में नहीं है।');

  // वेतन — ग्राहक नहीं, स्टाफ़
  if (intents.includes('salary')) return res.json(await salaryLookup(req, String(req.query.q || ''), String(req.query.range || '')));
  if (intents.includes('attendance')) return res.json(await salaryLookup(req, String(req.query.q || ''), String(req.query.range || ''), true));

  if (req.query.pick) {
    const [kind, id] = String(req.query.pick).split(':');
    if (!['cust', 'sd', 'pt'].includes(kind)) return sendErr(res, 400, 'ग़लत चुनाव');
    const card = await buildCard(kind, id, intents, req.tier);
    if (!card) return res.json({ status: 'none', say: 'यह रिकॉर्ड अब नहीं मिला।' });
    if (card.locked) return sendErr(res, 403, '🔒 यह जानकारी आपकी भूमिका में नहीं है।');
    return res.json({ status: 'one', card, say: card.say });
  }

  const q = String(req.query.q || '').slice(0, 60);
  const digits = String(req.query.digits || '').replace(/\D/g, '').slice(-10);
  const regNo = String(req.query.reg || '').slice(0, 15);
  if (!q.trim() && digits.length < 4 && !regNo) return res.json({ status: 'none', say: 'नाम या मोबाइल के आख़िरी 4 अंक बोलें।' });

  const list = await findCandidates({ q, digits, regNo, intents });
  // "गजेंद्र को कितना देना है" — ग्राहक नहीं, स्टाफ़ / मकान-मालिक का नाम हो सकता है
  if (!list.length && req.tier === 'owner' && q.trim() && intents.every(i => i === 'due' || i === 'payment')) {
    const r = await salaryLookup(req, q, '');
    if (r.status === 'report' && !r.fallback) return res.json(r);
  }
  if (!list.length) return res.json({ status: 'none', say: 'नहीं मिला — मोबाइल या गाड़ी नंबर के आख़िरी 4 अंक बोलकर देखें।' });
  if (list.length > 1) {
    return res.json({ status: 'many', say: `${list.length} मिले — कौन से?`, options: list.map(optionOf) });
  }
  const card = await buildCard(list[0].kind, String(list[0].doc._id), intents, req.tier);
  if (!card) return res.json({ status: 'none', say: 'नहीं मिला।' });
  if (card.locked) return sendErr(res, 403, '🔒 यह जानकारी आपकी भूमिका में नहीं है।');
  res.json({ status: 'one', card, say: card.say });
}));

// ── "राजू की सैलरी", "गजेंद्र का किराया", "राजू की हाज़िरी" ────────────────────────
async function salaryLookup(req, q, range, att = false) {
  const p = { range: range === 'lastmonth' ? 'lastmonth' : 'month' };
  const full = att ? attendanceReport : salaryReport;
  if (req.tier !== 'owner') {
    // अपना हिसाब ख़ुद देख सकता है; दूसरे का नहीं
    if (q && C.nameScore(q, req.user.name) === 0) return { status: 'locked', say: `🔒 दूसरों ${att ? 'की हाज़िरी' : 'का वेतन'} आपकी भूमिका में नहीं है।` };
    return { status: 'report', report: await full(req, p) };
  }
  const all = (await books()).filter(L => !L.e.hidden && (!att || L.e.type !== 'rent'));
  let hit = all.map(L => ({ L, s: C.nameScore(q, L.e.name) })).filter(x => x.s > 0).sort((a, z) => z.s - a.s || (z.L.active - a.L.active));
  if (hit.length > 1 && hit[0].s > hit[1].s * 1.2) hit = hit.slice(0, 1);
  if (hit.length > 1 && hit.filter(x => x.L.active).length === 1) hit = hit.filter(x => x.L.active);
  if (hit.length > 1) return { status: 'none', say: `${hit.slice(0, 6).map(x => x.L.e.name).join(', ')} — पूरा नाम बोलें।` };
  if (!hit.length) {
    const report = await full(req, p);
    if (q) report.note = `"${q}" नाम का खाता नहीं मिला — सबका दिखा रहे हैं। ${report.note || ''}`;
    return { status: 'report', report, fallback: true };
  }
  return { status: 'report', report: att ? personAttendance(hit[0].L, p) : personSalary(hit[0].L, p, true) };
}

// ════════════════════════════════════════════════════════════════════════════
// GET /media/:id — सिर्फ़ एक फ़ाइल, छोटा रूप
// ════════════════════════════════════════════════════════════════════════════
router.get('/media/:id', limit('media', 30, 60 * 1000), wrap(async (req, res) => {
  const parts = C.CARD_PARTS[req.tier] || [];
  const kind = ['photo', 'signature', 'doc'].includes(req.query.kind) ? req.query.kind : 'doc';
  if (!parts.includes(kind === 'doc' ? 'docs' : kind)) return sendErr(res, 403, '🔒 यह जानकारी आपकी भूमिका में नहीं है।');
  if (!mongoose.isValidObjectId(req.params.id)) return sendErr(res, 400, 'ग़लत id');
  const d = await VpDocument.findById(req.params.id).select('fileUrl fileType fileName docTypeLabel').lean();
  if (!d) return sendErr(res, 404, 'फ़ाइल नहीं मिली।');
  if (d.fileUrl) {
    // Cloudinary हो तो छोटा रूप (फ़ोटो के लिए)
    let url = d.fileUrl;
    const isImg = kind !== 'doc' || /image/i.test(d.fileType || '') || /\.(jpe?g|png|webp)$/i.test(url);
    if (isImg && /res\.cloudinary\.com\/.+\/image\/upload\//.test(url)) url = url.replace('/image/upload/', '/image/upload/w_240,q_auto,f_auto/');
    return res.json({ url, label: d.docTypeLabel || '', type: isImg ? 'image' : 'file' });
  }
  // पुरानी base64 फ़ाइल — बड़ी हो तो न भेजो
  const full = await VpDocument.findById(req.params.id).select('fileData').lean();
  const data = full?.fileData || '';
  if (!data) return sendErr(res, 404, 'फ़ाइल ख़ाली है।');
  if (data.length > 400 * 1024) return res.json({ url: null, label: d.docTypeLabel || '', note: 'पुरानी बड़ी फ़ाइल — DocumentVault में खोलें।' });
  res.json({ url: data, label: d.docTypeLabel || '', type: /^data:image/.test(data) ? 'image' : 'file' });
}));

// ════════════════════════════════════════════════════════════════════════════
// GET /report
// ════════════════════════════════════════════════════════════════════════════
const PRIVATE_TYPES = new Set(['profit', 'salary', 'reminders', 'summary', 'sop', 'staff']);

router.get('/report', limit('report', 30, 60 * 1000), wrap(async (req, res) => {
  const type = String(req.query.type || '');
  if (!C.ALL_TYPES.includes(type)) return sendErr(res, 400, 'यह रिपोर्ट नहीं पहचानी।');
  if (!req.allowed.includes(type)) return sendErr(res, 403, '🔒 यह जानकारी आपकी भूमिका में नहीं है।');
  const p = {
    type,
    range: String(req.query.range || ''),
    status: String(req.query.status || ''),
    model: String(req.query.model || '').slice(0, 20),
    color: String(req.query.color || '').slice(0, 12),
    q: String(req.query.q || '').trim().slice(0, 40),          // पार्ट का नाम
    no: String(req.query.no || '').trim().slice(0, 25),        // पार्ट नंबर / bill नंबर
    from: String(req.query.from || '').trim().toUpperCase().slice(0, 20).replace(/^HONDA$/, 'SURANA'),   // 🆕 किससे आया: RAJ, AKASH, SAHU, SURANA
  };
  const isPrivate = PRIVATE_TYPES.has(type);
  const key = `r:${req.tier}:${isPrivate ? req.user.uid : '-'}:${type}:${p.range}:${p.status}:${p.model}:${p.color}:${p.q}:${p.no}:${p.from || ''}`;
  let out = C.cacheGet(key);
  if (out === undefined) {
    out = await REPORTS[type](req, p);
    C.cacheSet(key, out, type === 'profit' ? PRIVATE_REPORT_MS : PUBLIC_REPORT_MS);
  }
  res.json(out);
}));

// ── मदद करने वाले ────────────────────────────────────────────────────────────
const row = (o) => o;                                  // { name, sub, right, phone, phoneMasked, pick, link }
const listOut = (rows) => ({ rows: rows.slice(0, LIST_MAX), total: rows.length });
const pickOf = (kind, d) => (d && d._id ? `${kind}:${d._id}` : null);
const modelMatch = (v, model) => !model || String(v || '').toLowerCase().replace(/\s+/g, '').includes(model.toLowerCase().replace(/\s+/g, ''));
const colorMatch = (v, color) => {
  if (!color) return true;
  const s = String(v || '').toLowerCase();
  const map = { red: ['red', 'लाल'], black: ['black', 'काला', 'काली'], white: ['white', 'सफ़ेद', 'सफेद', 'pearl'], blue: ['blue', 'नीला'], grey: ['grey', 'gray', 'ग्रे'], silver: ['silver', 'सिल्वर'], green: ['green', 'हरा'], yellow: ['yellow', 'पीला'], matte: ['matte', 'मैट'] };
  return (map[color] || [color]).some(w => s.includes(w));
};

// ════════════════════════════════════════════════════════════════════════════
// हर रिपोर्ट
// ════════════════════════════════════════════════════════════════════════════
const REPORTS = {};

// 🏍️ गाड़ी बिक्री — Customer.invoiceDate
REPORTS.sales = async (req, p) => {
  const b = C.rangeBounds(p.range || 'month', 'sales');
  const docs = await Customer.find({}).select('customerName name phone vehicleModel variant vehicleColor color invoiceDate financerName financeCompany createdAt').lean();
  const rows = [];
  const byModel = {};
  let fin = 0, cash = 0;
  for (const c of docs) {
    const d = parseD(c.invoiceDate);
    if (d === null || !C.inRange(d, b)) continue;
    if (!modelMatch(c.vehicleModel, p.model) || !colorMatch(c.vehicleColor || c.color, p.color)) continue;
    const m = (c.vehicleModel || 'अन्य').trim();
    byModel[m] = (byModel[m] || 0) + 1;
    const isFin = C.isFin(c);
    isFin ? fin++ : cash++;
    rows.push(row({ name: custName(c), sub: `${m}${c.vehicleColor || c.color ? ' · ' + (c.vehicleColor || c.color) : ''} · ${fmtD(d)} · ${isFin ? 'फ़ाइनेंस' : 'कैश'}`,
      phone: phone10(c.phone), phoneMasked: maskPhone(c.phone), pick: pickOf('cust', c), _d: d }));
  }
  rows.sort((a, z) => z._d - a._d); rows.forEach(r => delete r._d);
  const n = rows.length;
  const models = Object.entries(byModel).sort((a, z) => z[1] - a[1]).slice(0, 6);
  // 🆕 "Activa -DLX" और "ACTIVA DLX-OBD2B" एक ही गाड़ी है: सबसे ज़्यादा कौन सी, नाम मिलाकर
  const { fam } = require('../utils/onePage'), fams = {}; for (const [m, k] of Object.entries(byModel)) { const f = fam(m)[0]; fams[f] = (fams[f] || 0) + k; }
  const best = Object.entries(fams).sort((a, z) => z[1] - a[1])[0], topFam = best && n > 4 && !p.model ? ` सबसे ज़्यादा ${best[0]} (${best[1]})।` : '';
  return {
    type: 'sales', title: `🏍️ ${b.label} गाड़ी बिक्री${p.model ? ` — ${p.model}` : ''}`,
    say: `${b.label} ${n} गाड़ियाँ बिकीं${n ? ` — ${cash} कैश, ${fin} फ़ाइनेंस` : ''}।${topFam}`,
    tiles: [{ label: 'कुल', value: n, link: '/veh-dashboard' }, { label: 'कैश', value: cash }, { label: 'फ़ाइनेंस', value: fin },
      ...models.map(([m, k]) => ({ label: m, value: k }))],
    ...listOut(rows), link: '/customers',
  };
};

// 🔩 पार्ट का नाम / नंबर — Parts पेज 'description/partNo' में रखता है, पुराने record 'partName/partNumber' में
const PART_FIELDS = 'partNo partNumber description partName stock quantity minStock salePrice unitPrice mrp location';
const pName = (x) => x.description || x.partName || x.partNo || x.partNumber || '—';
const pNo   = (x) => x.partNo || x.partNumber || '';
const INV = require('../utils/inventory'), { states: partStates } = INV;      // 🆕 ख़त्म / कम का नियम वही जो Parts पेज पर

// 📦 स्टॉक — नई गाड़ियाँ मॉडल-वार (Challan − बिक्री) + रंग (STOCK sheet) + पुरानी गाड़ियाँ + पार्ट्स
REPORTS.stock = async (req, p) => {
  const OB = OldBike();
  await syncStockWithSales().catch(() => {});
  const [ms, old, parts] = await Promise.all([
    modelStock(),
    OB ? OB.find({ $or: [{ status: 'Available' }, { status: { $exists: false } }, { status: '' }] }).select('veh mdl regNo color year exchangeDate').limit(500).lean() : [],
    p.model ? [] : Part.find({}).select(PART_FIELDS).lean(),
  ]);
  const colorName = { red: 'लाल', black: 'काला', white: 'सफ़ेद', blue: 'नीला', grey: 'ग्रे', silver: 'सिल्वर', green: 'हरा', yellow: 'पीला', matte: 'मैट' }[p.color] || p.color;
  // मॉडल filter — "Shine" पूछा, चालान में "SHINE 100" भी मिले
  const wantKey = p.model ? modelOf(p.model).key : '';
  const models = ms.models.filter(m => !wantKey || m.modelKey === wantKey || m.modelKey.replace(/[0-9].*$/, '') === wantKey.replace(/[0-9].*$/, ''));
  let rows = [];
  let count = 0;
  for (const m of models) {
    if (p.color) {
      const c = m.colors.filter(x => colorMatch(x.color, p.color)).reduce((t, x) => t + x.n, 0);
      count += c;
      if (c) rows.push(row({ name: `🏍️ ${m.model}`, sub: m.colors.filter(x => colorMatch(x.color, p.color)).map(x => `${x.color} ${x.n}`).join(', '), right: `${c} ${colorName}`, link: '/vehicle-stock' }));
    } else {
      count += m.inStock;
      if (m.inStock || p.model) rows.push(row({ name: `🏍️ ${m.model}`, sub: `आईं ${m.received} · बिकीं ${m.sold}${m.colors.length ? ' · ' + m.colors.map(x => `${x.color} ${x.n}`).join(', ') : ''}`,
        right: `${m.inStock} स्टॉक${m.ageDays > 60 && m.inStock ? ' ⚠️' : ''}`, link: '/vehicle-stock' }));
    }
  }
  const oldRows = old.filter(o => modelMatch(`${o.veh} ${o.mdl}`, p.model) && colorMatch(o.color, p.color)).map(o =>
    row({ name: `♻️ ${[o.veh, o.mdl].filter(Boolean).join(' ') || 'पुरानी गाड़ी'} (पुरानी)`, sub: [o.regNo, o.color, o.year].filter(Boolean).join(' · '), link: '/customers' }));
  const ST = await partStates(parts), low = parts.filter(x => ['out', 'low'].includes(ST.get(String(x._id))));
  rows = [...rows, ...oldRows, ...low.slice(0, 100).map(x => row({ name: `🔩 ${pName(x)}`, sub: pNo(x), right: `${stockOf(x)} बचे`, link: '/parts' }))];
  const what = [p.model, colorName].filter(Boolean).join(' ');
  const noColorData = p.color && !models.some(m => m.colors.length);
  let say;
  if (!ms.hasChallan) say = 'नई गाड़ियों का स्टॉक अभी import नहीं हुआ — 🚚 गाड़ी स्टॉक पन्ने पर Excel import करें।';
  else if (noColorData) {
    const n = models.reduce((t, m) => t + m.inStock, 0);
    say = `${p.model || 'नई'} की ${n} गाड़ियाँ स्टॉक में हैं — रंग-वार जानकारी चालान में नहीं होती (STOCK sheet import करें)।`;
  } else if (what) say = count ? `हाँ, ${what} की ${count} नई गाड़ियाँ स्टॉक में हैं।` : `${what} की कोई नई गाड़ी स्टॉक में नहीं है।`;
  else say = `स्टॉक में ${ms.totals.inStock} नई गाड़ियाँ हैं (आईं ${ms.totals.received}, बिकीं ${ms.totals.sold})। पुरानी गाड़ियाँ ${oldRows.length}, कम स्टॉक वाले पार्ट ${low.length}।`;
  if (oldRows.length && what) say += ` पुरानी ${oldRows.length}।`;
  return {
    type: 'stock', title: `📦 स्टॉक${what ? ` — ${what}` : ''}`, say,
    tiles: [{ label: 'नई गाड़ियाँ', value: noColorData || !p.color ? models.reduce((t, m) => t + m.inStock, 0) : count, link: '/vehicle-stock' },
      ...models.filter(m => m.inStock).slice(0, 6).map(m => ({ label: m.model, value: m.inStock, link: '/vehicle-stock' })),
      { label: 'पुरानी गाड़ियाँ', value: oldRows.length }, ...(p.model ? [] : [{ label: 'कम स्टॉक पार्ट', value: low.length, link: '/parts' }])],
    note: 'स्टॉक = चालान में आईं − Vehicle Sales में बिकीं (मॉडल-वार)।',
    ...listOut(rows), link: '/vehicle-stock',
  };
};

/** पहली छँटाई — bill की तारीख़ या बनने का समय इस अवधि के पास हो (पूरी सूची नहीं मँगानी पड़ती) */
const nearDates = (b) => [
  { createdAt: { $gte: new Date(b.from - 3 * DAY), $lt: new Date(b.to + 3 * DAY) } },
  { invoiceDate: { $gte: C.isoDay(b.from - 2 * DAY), $lt: C.isoDay(b.to + 2 * DAY) } },
  { svcDate: { $gte: C.isoDay(b.from - 2 * DAY), $lt: C.isoDay(b.to + 2 * DAY) } },
  { invoiceDate: /^\d{1,2}[/.-]/ },                                      // बहुत पुराने bill: 21/12/2026
];

// 🎫 जॉब कार्ड / सर्विस बिल — Invoice
REPORTS.jobcard = async (req, p) => {
  // 🆕 "वर्कशॉप में कौन सी गाड़ी खड़ी है / खुले जॉब कार्ड" → routes/jobs.js वाला board
  if (p.status === 'open') {
    const d = await require('./jobs').board(), ST = { open: 'आई है', working: 'काम चल रहा', ready: 'तैयार' };
    return { type: 'jobcard', title: '🎫 वर्कशॉप में खड़ी गाड़ियाँ', say: d.open.length ? `अभी ${d.open.length} गाड़ियाँ वर्कशॉप में हैं: ${d.counts.open} नई, ${d.counts.working} पर काम चल रहा, ${d.counts.ready} तैयार।${d.counts.late ? ` ${d.counts.late} का बताया समय निकल गया।` : ''}` : 'अभी कोई गाड़ी वर्कशॉप में नहीं है।',
      tiles: [{ label: 'नई आईं', value: d.counts.open, link: '/job-cards' }, { label: 'काम चल रहा', value: d.counts.working }, { label: 'तैयार', value: d.counts.ready }, { label: 'आज पूरी', value: d.counts.today }],
      ...listOut(d.open.map(j => row({ name: j.name, sub: [`JC-${j.no}`, j.model, j.regNo, j.work.join(', '), j.mechanic && `👨‍🔧 ${j.mechanic}`].filter(Boolean).join(' · '), right: ST[j.status] || '', phone: phone10(j.phone), phoneMasked: maskPhone(j.phone), link: '/job-cards' }))), link: '/job-cards' };
  }
  const b = C.rangeBounds(p.range || 'today', 'jobcard');
  const q = { invoiceType: { $nin: ['sales', 'vehicle'] } };
  // bill की अपनी तारीख़ से — import आज हुआ हो तो भी पुराना bill अपने महीने में गिने
  if (b.from !== null) q.$or = nearDates(b);
  const docs = await Invoice.find(q).select('invoiceNumber invoiceType importedFrom customerName customerPhone vehicle regNo invoiceDate svcDate serviceType totals.totalAmount createdAt').sort({ createdAt: -1 }).limit(5000).lean();
  const rows = [];
  let sum = 0;
  for (const d of docs) {
    if (K.typeOf(d) !== 'service') continue;
    const dt = billDay(d);
    if (!C.inRange(dt, b)) continue;
    sum += Number(d.totals?.totalAmount || 0);
    rows.push(row({ name: d.customerName || '—', sub: [`#${d.invoiceNumber || '—'}`, d.vehicle, d.regNo, d.serviceType, fmtD(dt)].filter(Boolean).join(' · '),
      right: rs(d.totals?.totalAmount), phone: phone10(d.customerPhone), phoneMasked: maskPhone(d.customerPhone), link: `/invoice/${d._id}`, _d: dt }));
  }
  rows.sort((a, z) => z._d - a._d); rows.forEach(r => delete r._d);
  return {
    type: 'jobcard', title: `🎫 ${b.label} जॉब कार्ड / सर्विस बिल`,
    say: `${b.label} ${rows.length} सर्विस बिल बने, कुल ${rs(sum)}।`,
    tiles: [{ label: 'बिल', value: rows.length, link: '/job-cards' }, { label: 'कुल रक़म', value: rs(sum) }],
    ...listOut(rows), link: '/job-cards',
  };
};

// 🔧 सर्विस ड्यू — ServiceData (Reminders पन्ने वाले नियम)
const RD = require('../utils/reminderData');                                        // 🆕 📒 Reminders पेज वाला ही हिसाब
async function allServiceData() {
  try { return await RD.rows(); } catch { /* server अभी जागा है — नीचे सीधे database से */ }
  const SD = ServiceData();
  if (!SD) return [];
  return SD.find({}).select(SD_FIELDS).lean();
}
REPORTS.servicedue = async (req, p) => {
  // 🆕 "किसने एक भी सर्विस नहीं कराई" / "किसने सबसे ज़्यादा" — Vehicle Sales पेज वाला ही हिसाब
  if (['never', 'most'].includes(p.status)) {
    const V = await require('../utils/pageData').vehicles({ role: 'admin' }, 'all'), never = p.status === 'never', l = never ? V.rows.filter(r => r.n === 0 && r.age > 30) : V.rows.filter(r => r.n > 0).sort((a, z) => z.n - a.n), top = l[0];
    return { type: 'servicedue', title: never ? '🔧 एक भी सर्विस नहीं कराई' : '🔧 किसने कितनी बार सर्विस कराई',
      say: never ? `${V.svc.known} बिकी गाड़ियों में से ${l.length} ने 30 दिन बीतने पर भी एक बार सर्विस नहीं कराई।` : top ? `सबसे ज़्यादा ${top.name} ने, ${top.n} बार। कुल ${V.svc.came} ग्राहकों ने ${V.svc.visits} सर्विस कराई।` : 'अभी किसी की सर्विस दर्ज नहीं।',
      tiles: [{ label: 'एक भी नहीं', value: V.svc.never, link: '/veh-dashboard?svc=0' }, ...V.svc.hist.slice(1).map(h => ({ label: h.k === 4 ? '4 या ज़्यादा' : `${h.k} बार`, value: h.n, link: `/veh-dashboard?svc=${h.k}` }))],
      ...listOut(l.map(r => row({ name: r.name, sub: [r.m, r.reg, r.d && `बिकी ${fmtD(parseD(r.d))}`].filter(Boolean).join(' · '), right: never ? `${r.age} दिन हुए` : `${r.n} बार`, phone: phone10(r.ph), phoneMasked: maskPhone(r.ph), pick: `cust:${r.id}` }))), link: `/veh-dashboard${never ? '?svc=0' : ''}` };
  }
  const b = C.rangeBounds(p.range || 'week', 'servicedue');
  // 🆕 Reminders पेज की सूची से ही — KM और असली पिछली सर्विस के हिसाब से, गिनती दोनों जगह एक
  const L = await RD.full().catch(() => null);
  if (L) {
    const list = L.reminders.filter(r => r.type === 'service' && r.source === 'auto' && !r.closed && !r.snoozed && !r.lapsed && (p.status === 'overdue' ? r.daysRemaining < 0 : C.inRange(+r.dueDate, b))).sort((a, z) => a.daysRemaining - z.daysRemaining);
    const rows = list.map(r => row({ name: r.customerName || '—', sub: [r.vehicle, /^[A-Z]{2}\d/.test(r.regNo) ? r.regNo : '', `${r.serviceType || 'अगली'} सर्विस`, r.dueKm ? `${Number(r.dueKm).toLocaleString('en-IN')} KM` : ''].filter(Boolean).join(' · '),
      right: `${fmtD(+r.dueDate)} · ${dueText(r.daysRemaining)}`, phone: phone10(r.customerPhone), phoneMasked: maskPhone(r.customerPhone), pick: mongoose.isValidObjectId(r.customerId) ? `cust:${r.customerId}` : null }));
    const need = L.need.parts.filter(x => x.short > 0), name = p.status === 'overdue' ? 'निकल चुकी' : b.label;
    return {
      type: 'servicedue', title: `🔧 सर्विस ड्यू — ${name}`,
      say: `${name} ${rows.length} गाड़ियों की सर्विस ड्यू है।${need.length ? ` आने वाली सर्विस में ये parts कम पड़ेंगे: ${need.slice(0, 4).map(x => `${x.name} (${x.short})`).join(', ')}।` : ''}`,
      tiles: [{ label: 'सर्विस ड्यू', value: rows.length, link: '/reminders?type=service' }, { label: 'मुफ़्त सर्विस', value: list.filter(r => r.kind === 'FREE').length }, { label: '🔩 कम पड़ेंगे', value: need.length, link: '/reminders?type=parts' }],
      note: 'पिछली सर्विस के 120 दिन बाद या 5,000 KM और चलने पर, जो पहले आए।', ...listOut(rows), link: '/reminders?type=service',
    };
  }
  const sds = await allServiceData();
  const rows = [];
  let overdue = 0;
  for (const sd of sds) {
    const ns = C.nextService(sd);
    if (!ns || C.closedState(sd, ns.rid)) continue;
    const isOver = ns.dr < 0 && ns.dr >= -60;
    if (p.status === 'overdue' ? !isOver : !C.inRange(ns.due, b)) continue;
    if (isOver) overdue++;
    rows.push(row({ name: sd.customerName || '—', sub: `${sd.vehicle || ''} ${sd.regNo || ''} · ${ns.label}`.trim(),
      right: `${fmtD(ns.due)} · ${dueText(ns.dr)}`, phone: phone10(sd.phone), phoneMasked: maskPhone(sd.phone), pick: pickOf('sd', sd), _d: ns.due }));
  }
  rows.sort((a, z) => a._d - z._d); rows.forEach(r => delete r._d);
  const free = rows.filter(r => /^(1st|2nd|3rd|4th) /.test(r.sub.split('· ').pop())).length;
  return {
    type: 'servicedue', title: `🔧 सर्विस ड्यू — ${p.status === 'overdue' ? 'निकल चुकी' : b.label}`,
    say: `${p.status === 'overdue' ? 'निकल चुकी' : b.label} ${rows.length} गाड़ियों की सर्विस ड्यू है।`,
    tiles: [{ label: 'सर्विस ड्यू', value: rows.length, link: '/reminders' }, { label: 'पहली 4 सर्विस', value: free }],
    ...listOut(rows), link: '/reminders',
  };
};

// 🛡️ बीमा ख़त्म — ServiceData
REPORTS.insurance = async (req, p) => {
  const b = C.rangeBounds(p.range || 'month', 'insurance');
  const L = await RD.full().catch(() => null);
  if (L) {
    const rows = L.reminders.filter(r => r.type === 'insurance-renewal' && !r.closed && !r.snoozed && (p.status === 'overdue' ? r.daysRemaining < 0 : C.inRange(+r.dueDate, b))).sort((a, z) => a.daysRemaining - z.daysRemaining)
      .map(r => row({ name: r.customerName || '—', sub: [r.vehicle, /^[A-Z]{2}\d/.test(r.regNo) ? r.regNo : ''].filter(Boolean).join(' · '), right: `${fmtD(+r.dueDate)} · ${dueText(r.daysRemaining)}`,
        phone: phone10(r.customerPhone), phoneMasked: maskPhone(r.customerPhone), pick: mongoose.isValidObjectId(r.customerId) ? `cust:${r.customerId}` : null }));
    const name = p.status === 'overdue' ? 'निकल चुका' : b.label;
    return { type: 'insurance', title: `🛡️ बीमा ख़त्म — ${name}`, say: p.status === 'overdue' ? `${rows.length} गाड़ियों का बीमा ख़त्म हो चुका है और renew दर्ज नहीं है।` : `${name} ${rows.length} गाड़ियों का बीमा ख़त्म हो रहा है।`,
      tiles: [{ label: 'बीमा ख़त्म', value: rows.length, link: '/reminders?type=insurance-renewal' }], note: 'बीमा की तारीख़ RTO sheet से; वह न हो तो बिक्री की तारीख़ से एक साल।', ...listOut(rows), link: '/reminders?type=insurance-renewal' };
  }
  const sds = await allServiceData();
  const rows = [];
  for (const sd of sds) {
    const exp = C.insuranceExpiry(sd);
    if (exp === null) continue;
    const dr = daysFrom(exp);
    if (p.status === 'overdue' ? !(dr < 0 && dr >= -60) : !C.inRange(exp, b)) continue;
    rows.push(row({ name: sd.customerName || '—', sub: `${sd.vehicle || ''} ${sd.regNo || ''}`.trim(),
      right: `${fmtD(exp)} · ${dueText(dr)}`, phone: phone10(sd.phone), phoneMasked: maskPhone(sd.phone), pick: pickOf('sd', sd), _d: exp }));
  }
  rows.sort((a, z) => a._d - z._d); rows.forEach(r => delete r._d);
  return {
    type: 'insurance', title: `🛡️ बीमा ख़त्म — ${p.status === 'overdue' ? 'निकल चुका' : b.label}`,
    say: `${b.label} ${rows.length} गाड़ियों का बीमा ख़त्म हो रहा है।`,
    tiles: [{ label: 'बीमा ख़त्म', value: rows.length, link: '/reminders' }],
    note: 'बीमा शुरू होने की तारीख़ + 365 दिन से गिना गया है।',
    ...listOut(rows), link: '/reminders',
  };
};

// 🚗 RTO बाक़ी — RTO पेज वाला ही हिसाब (बीमा + 7 दिन); RTO Excel न आई हो तो सर्विस डेटा से
REPORTS.rto = async (req, p) => {
  const R = await require('./rto').pending();
  if (R.has) {
    const n = (st) => R.rows.filter(r => st.includes(r.stage)).length;
    const pen = n(['penalty']), due = n(['due', 'last']), noi = n(['noins']);
    const list = p.status === 'overdue' ? R.rows.filter(r => r.stage === 'penalty') : R.rows;
    const rows = list.map(r => row({ name: r.name || '—', sub: [r.model, r.color, r.deadline ? `आख़िरी दिन ${fmtD(parseD(r.deadline))}` : 'बीमा अभी नहीं हुआ'].filter(Boolean).join(' · '),
      right: r.stage === 'penalty' ? `⚠️ ${-r.left} दिन ऊपर` : r.stage === 'last' ? 'आज आख़िरी' : r.stage === 'due' ? `${r.left} दिन बाक़ी` : r.stage === 'wait' ? 'अभी समय है' : r.stage === 'noins' ? 'बीमा बाक़ी' : '',
      phone: phone10(r.phone), phoneMasked: maskPhone(r.phone), link: '/rto' }));
    return {
      type: 'rto', title: '🚗 RTO बाक़ी',
      say: `${R.rows.length} गाड़ियों का RTO बाक़ी है — ${pen} पर पेनल्टी लग रही, ${due} के कुछ ही दिन बचे${noi ? `, ${noi} का बीमा ही नहीं हुआ` : ''}।`,
      tiles: [{ label: 'कुल बाक़ी', value: R.rows.length, link: '/rto' }, { label: '⚠️ पेनल्टी', value: pen, link: '/rto' }, { label: 'दिन बचे', value: due, link: '/rto' }],
      note: 'बीमा की तारीख़ + 7 दिन = आख़िरी दिन। RTO हो जाए तो RTO पेज पर "✅ RTO हो गया" दबाएँ।',
      ...listOut(rows), link: '/rto',
    };
  }
  const sds = await allServiceData();
  const rows = [];
  let late = 0;
  for (const sd of sds) {
    const dl = C.rtoPending(sd);
    if (dl === null) continue;
    const dr = daysFrom(dl);
    if (dr < -90) continue;                                    // बहुत पुराने — शायद दर्ज करना भूल गए
    if (dr < 0) late++;
    rows.push(row({ name: sd.customerName || '—', sub: `${sd.vehicle || ''} ${sd.regNo || ''}`.trim(),
      right: `deadline ${fmtD(dl)} · ${dueText(dr)}`, phone: phone10(sd.phone), phoneMasked: maskPhone(sd.phone), pick: pickOf('sd', sd), _d: dl }));
  }
  rows.sort((a, z) => a._d - z._d); rows.forEach(r => delete r._d);
  return {
    type: 'rto', title: '🪪 RTO / नंबर प्लेट / RC बाक़ी',
    say: `${rows.length} गाड़ियों का RTO बाक़ी है, जिनमें ${late} की deadline निकल चुकी।`,
    tiles: [{ label: 'RTO बाक़ी', value: rows.length, link: '/reminders' }, { label: 'deadline निकली', value: late }],
    ...listOut(rows), link: '/reminders',
  };
};

// ⏳ बाक़ी पैसा — PaymentTracker (+ ServiceData का बाक़ी, अगर tracker में नहीं)
/** किसका कितना बाक़ी — Payment Tracker + सर्विस data (एक ग्राहक दो बार नहीं). Dashboard भी यही लेता है */
async function pendingOf(p) {
  const ranged = p.range && p.range !== 'all';
  const b = C.rangeBounds(p.range || 'all', 'pending');
  const [trackers, sds] = await Promise.all([
    PaymentTracker.find({ status: { $ne: 'completed' } }).select(PT_FIELDS).lean(),
    allServiceData(),
  ]);
  const rows = [];
  let total = 0, defaulted = 0;
  const seenPhones = new Set();
  for (const t of trackers) {
    const d = C.trackerDue(t);
    if (d.remaining <= 0) continue;
    const isDef = t.status === 'defaulted' || (d.nextDr !== null && d.nextDr < -30);
    if (p.status === 'defaulted' && !isDef) continue;
    if (ranged && !(d.nextDue !== null && C.inRange(d.nextDue, b))) continue;
    if (isDef) defaulted++;
    total += d.remaining;
    seenPhones.add(phone10(t.customerPhone));
    rows.push(row({ name: t.customerName || '—',
      sub: `${t.vehicleModel || ''} ${t.regNo || ''}`.trim() + (t.type === 'emi' && d.nextDue !== null ? ` · किस्त ${fmtD(d.nextDue)} (${dueText(d.nextDr)})` : ''),
      right: rs(d.remaining) + (isDef ? ' ⚠️' : ''), phone: phone10(t.customerPhone), phoneMasked: maskPhone(t.customerPhone),
      pick: pickOf('pt', t), _v: d.remaining }));
  }
  if (p.status !== 'defaulted') {
    for (const sd of sds) {
      const amt = Number(sd.pendingAmount || 0);
      if (amt <= 0 || sd.paymentReceivedDate) continue;
      const ph = phone10(sd.phone);
      if (ph && seenPhones.has(ph)) continue;
      const due = parseD(sd.paymentDueDate);
      if (ranged && !(due !== null && C.inRange(due, b))) continue;
      total += amt;
      rows.push(row({ name: sd.customerName || '—', sub: `${sd.vehicle || ''} ${sd.regNo || ''}`.trim() + (due !== null ? ` · देय ${fmtD(due)}` : ''),
        right: rs(amt), phone: ph, phoneMasked: maskPhone(sd.phone), pick: pickOf('sd', sd), _v: amt }));
    }
  }
  rows.sort((a, z) => z._v - a._v);
  return { rows, total, defaulted, ranged, label: b.label };
}
REPORTS.pending = async (req, p) => {
  const { rows, total, defaulted, ranged, label } = await pendingOf(p);
  rows.forEach(r => delete r._v);
  const lbl = p.status === 'defaulted' ? 'डिफ़ॉल्टर' : ranged ? `${label} देय` : 'बाक़ी पैसा';
  return {
    type: 'pending', title: `⏳ ${lbl}`,
    say: `${rows.length} ग्राहकों का कुल ${rs(total)} बाक़ी है${defaulted ? `, ${defaulted} डिफ़ॉल्टर` : ''}।`,
    tiles: [{ label: 'ग्राहक', value: rows.length, link: '/payments' }, { label: 'कुल बाक़ी', value: rs(total) }, { label: 'डिफ़ॉल्टर', value: defaulted }],
    ...listOut(rows), link: '/payments',
  };
};

// 💰 आया पैसा — PaymentReceipt (रसीदें) + PaymentTracker की entries — अलग-अलग
REPORTS.payments = async (req, p) => {
  const b = C.rangeBounds(p.range || 'today', 'payments');
  const dq = b.from === null ? {} : { $gte: new Date(b.from), $lt: new Date(b.to) };
  const [rc, tr] = await Promise.all([
    PaymentReceipt.aggregate([
      ...(b.from === null ? [] : [{ $match: { receiptDate: dq } }]),
      { $group: { _id: { $toLower: { $ifNull: ['$paymentMethod', 'cash'] } }, sum: { $sum: '$amount' }, n: { $sum: 1 } } },
    ]),
    PaymentTracker.aggregate([
      { $unwind: '$entries' },
      ...(b.from === null ? [] : [{ $match: { 'entries.date': dq } }]),
      { $group: { _id: { $toLower: { $ifNull: ['$entries.mode', 'cash'] } }, sum: { $sum: '$entries.amount' }, n: { $sum: 1 } } },
    ]),
  ]);
  const rcSum = rc.reduce((s, x) => s + x.sum, 0), trSum = tr.reduce((s, x) => s + x.sum, 0);
  const byMode = {};
  [...rc, ...tr].forEach(x => { const k = /upi|gpay|phonepe|paytm/.test(x._id) ? 'UPI' : /cash/.test(x._id) ? 'कैश' : 'बैंक/चेक'; byMode[k] = (byMode[k] || 0) + x.sum; });
  const list = await PaymentReceipt.find(b.from === null ? {} : { receiptDate: dq }).sort({ receiptDate: -1 }).limit(LIST_MAX)
    .select('receiptNumber customerName customerPhone amount paymentMethod receiptDate').lean();
  const rows = list.map(r => row({ name: r.customerName || '—', sub: `रसीद ${r.receiptNumber || ''} · ${r.paymentMethod || ''} · ${fmtD(C.istDay(new Date(r.receiptDate).getTime()))}`,
    right: rs(r.amount), phone: phone10(r.customerPhone), phoneMasked: maskPhone(r.customerPhone), link: '/received-payments' }));
  return {
    type: 'payments', title: `💰 ${b.label} आया पैसा`,
    say: `${b.label} रसीदों से ${rs(rcSum)} और Payment Tracker में ${rs(trSum)} दर्ज हुआ।`,
    tiles: [{ label: 'रसीदें', value: rs(rcSum), link: '/received-payments' }, { label: 'Tracker में', value: rs(trSum), link: '/payments' },
      ...Object.entries(byMode).map(([k, v]) => ({ label: k, value: rs(v) }))],
    note: 'रसीद और Payment Tracker की entry एक ही पैसे की भी हो सकती है — इसलिए दोनों अलग दिखाए हैं, जोड़े नहीं।',
    rows, total: rows.length, link: '/received-payments',
  };
};

// 👁️ इंक्वायरी — Visitor
REPORTS.enquiry = async (req, p) => {
  const b = C.rangeBounds(p.range || 'today', 'enquiry');
  const todayIso = C.isoDay(Date.now());
  if (p.status === 'followup') {
    const due = await Visitor.find({ converted: { $ne: true }, stage: { $nin: ['won', 'lost'] }, nextFollowUp: { $ne: '', $lte: todayIso + '\uffff' } })
      .select('name phone interestedModel nextFollowUp stage').sort({ nextFollowUp: 1 }).limit(LIST_MAX).lean();
    const rows = due.map(v => row({ name: v.name || '—', sub: `${v.interestedModel || ''} · ${v.stage || 'new'}`, right: `फ़ॉलो-अप ${fmtD(parseD(String(v.nextFollowUp).slice(0, 10)))}`,
      phone: phone10(v.phone), phoneMasked: maskPhone(v.phone), link: '/visitors' }));
    return { type: 'enquiry', title: '📞 फ़ॉलो-अप बाक़ी', say: `${rows.length} लोगों का फ़ॉलो-अप बाक़ी है।`,
      tiles: [{ label: 'फ़ॉलो-अप बाक़ी', value: rows.length, link: '/visitors' }], rows, total: rows.length, link: '/visitors' };
  }
  const q = b.from === null ? {} : { visitTime: { $gte: new Date(b.from).toISOString(), $lt: new Date(b.to).toISOString() } };
  const vs = await Visitor.find(q).select('name phone purpose interestedModel stage converted visitTime nextFollowUp').sort({ visitTime: -1 }).limit(2000).lean();
  const won = vs.filter(v => v.converted || v.stage === 'won').length;
  const fu = vs.filter(v => !v.converted && !['won', 'lost'].includes(v.stage) && v.nextFollowUp && String(v.nextFollowUp).slice(0, 10) <= todayIso).length;
  const rows = vs.map(v => row({ name: v.name || '—', sub: `${v.purpose || ''}${v.interestedModel ? ' · ' + v.interestedModel : ''} · ${v.stage || 'new'}`,
    right: fmtD(C.istDay(Date.parse(v.visitTime) || Date.now())), phone: phone10(v.phone), phoneMasked: maskPhone(v.phone), link: '/visitors' }));
  const pct = vs.length ? Math.round(won * 100 / vs.length) : 0;
  return {
    type: 'enquiry', title: `👁️ ${b.label} इंक्वायरी`,
    say: `${b.label} ${vs.length} इंक्वायरी आईं, ${won} बिकीं (${pct}%)।`,
    tiles: [{ label: 'इंक्वायरी', value: vs.length, link: '/visitors' }, { label: 'बिकीं', value: won }, { label: 'बदलाव %', value: `${pct}%` }, { label: 'फ़ॉलो-अप बाक़ी', value: fu }],
    ...listOut(rows), link: '/visitors',
  };
};

// 📂 दस्तावेज़ — बीमा के ज़रूरी काग़ज़ किसके अधूरे
REPORTS.docs = async (req, p) => {
  const DF = require('../utils/docFolders'), docs = await DF.all(), all = DF.folders(docs);           // 🆕 Document Wallet वाले ही folder
  const incomplete = all.map(f => ({ ...f, miss: INSURANCE_KEYS.filter(k => !f.has.has(k)) })).filter(f => f.miss.length);
  const label = { vp_tax_invoice: 'VP बिल', aadhar: 'आधार', pan: 'PAN', chassis_trace: 'Chassis Trace' };
  const rows = incomplete.map(f => row({ name: f.name, sub: `बाक़ी: ${f.miss.map(k => label[k]).join(', ')}`, right: `${f.has.size} काग़ज़`,
    phone: phone10(f.phone), phoneMasked: maskPhone(f.phone), link: `/documents?q=${encodeURIComponent(f.name)}` }));
  return {
    type: 'docs', title: '📂 दस्तावेज़',
    say: `${all.length} ग्राहकों के folder हैं, ${incomplete.length} के बीमा वाले काग़ज़ अधूरे।`,
    tiles: [{ label: 'कुल folder', value: all.length, link: '/documents' }, { label: 'कुल काग़ज़', value: docs.length }, { label: 'अधूरे', value: incomplete.length }],
    ...listOut(rows), link: '/documents',
  };
};

// 👥 स्टाफ़ — हाज़िरी / leaderboard / इंसेंटिव-पेनल्टी
REPORTS.staff = async (req, p) => {
  const { y, m } = C.istParts();
  if (req.tier !== 'owner' && req.tier !== 'manager') return attendanceReport(req, p);     // बाक़ी स्टाफ़ — सिर्फ़ अपनी
  if (p.status === 'leaderboard' || p.status === 'incentive' || p.status === 'penalty') {
    const mm = p.range === 'lastmonth' ? (m === 1 ? 12 : m - 1) : m;
    const yy = p.range === 'lastmonth' && m === 1 ? y - 1 : y;
    const [inc, pen] = await Promise.all([
      StaffIncentive.aggregate([{ $match: { month: mm, year: yy } }, { $group: { _id: '$staffName', sum: { $sum: '$amount' }, n: { $sum: 1 }, units: { $sum: { $cond: [{ $eq: ['$category', 'retail'] }, '$units', 0] } } } }]),
      StaffPenalty.aggregate([{ $match: { month: mm, year: yy } }, { $group: { _id: '$staffName', sum: { $sum: '$amount' }, n: { $sum: 1 } } }]),
    ]);
    const map = {};
    inc.forEach(x => { map[x._id] = { name: x._id, inc: x.sum, units: x.units, pen: 0, pn: 0, inN: x.n }; });
    pen.forEach(x => { map[x._id] = { ...(map[x._id] || { name: x._id, inc: 0, units: 0, inN: 0 }), pen: x.sum, pn: x.n }; });
    const board = Object.values(map).sort((a, z) => (z.units - a.units) || ((z.inc - z.pen) - (a.inc - a.pen)));
    const rows = board.map((s, i) => row({ name: `${i + 1}. ${s.name}`, sub: `गाड़ी बिक्री ${s.units} · इंसेंटिव ${s.inN} · पेनल्टी ${s.pn}`,
      right: `${rs(s.inc)} / −${rs(s.pen)}`, link: '/staff-management' }));
    const topS = board[0];
    return {
      type: 'staff', title: `🏆 ${mm}/${yy} Leaderboard`,
      say: topS ? `सबसे आगे ${topS.name} — ${topS.units} गाड़ी बिक्री, ${rs(topS.inc)} इंसेंटिव।` : 'इस महीने अभी कोई इंसेंटिव दर्ज नहीं।',
      tiles: [{ label: 'इंसेंटिव', value: rs(inc.reduce((s, x) => s + x.sum, 0)) }, { label: 'पेनल्टी', value: rs(pen.reduce((s, x) => s + x.sum, 0)) }],
      note: 'बिक्री की गिनती इंसेंटिव (retail) में दर्ज units से है।',
      rows, total: rows.length, link: '/staff-management',
    };
  }
  // महीने का रजिस्टर (मालिक / मैनेजर)
  if (p.status === 'monthly' || p.range === 'month' || p.range === 'lastmonth' || /^\d{4}-\d\d$/.test(p.range)) return attendanceReport(req, p);
  // एक दिन की हाज़िरी
  const attLink = req.tier === 'owner' ? '/attendance-dashboard' : '/staff-management';
  const day = C.isoDay(p.range === 'yesterday' ? Date.now() - DAY : Date.now());
  const S = Staff();
  const [att, staff, off] = await Promise.all([
    Attendance.find({ date: day }).select('staffId staffName checkInTime checkOutTime status isLate').lean(),
    S ? S.find({ active: { $ne: false } }).select('staffId name position').lean() : [],
    Leave.find({ status: 'approved', from: { $lte: day }, to: { $gte: day } }).select('staffId category').lean(),      // 🆕 मंज़ूर छुट्टी
  ]);
  const onLeave = new Map(off.map(l => [String(l.staffId), l]));
  const present = att.filter(a => a.status !== 'Absent' && a.status !== 'Leave');
  const ids = new Set(present.map(a => String(a.staffId)));
  const absent = staff.filter(s => !ids.has(String(s.staffId ?? s._id)));
  const rows = [
    ...present.map(a => row({ name: `✅ ${a.staffName || a.staffId}`, sub: `आए ${a.checkInTime || '—'}${a.checkOutTime ? ` · गए ${a.checkOutTime}` : ''}`, right: a.isLate ? 'देर ⚠️' : a.status || '' })),
    ...absent.map(s => { const l = onLeave.get(String(s.staffId ?? s._id)); return row({ name: `${l ? '🌴' : '❌'} ${s.name}`, sub: l ? `छुट्टी मंज़ूर${l.category ? ` · ${l.category}` : ''}` : s.position || '', right: l ? 'छुट्टी' : 'हाज़िरी नहीं' }); }),
  ];
  return {
    type: 'staff', title: `🕘 हाज़िरी — ${fmtD(parseD(day))}`,
    say: `${present.length} स्टाफ़ आए, ${absent.length} की हाज़िरी नहीं लगी${present.filter(a => a.isLate).length ? `, ${present.filter(a => a.isLate).length} देर से` : ''}।`,
    tiles: [{ label: 'आए', value: present.length, link: attLink }, { label: 'हाज़िरी नहीं', value: absent.length }, { label: 'देर से', value: present.filter(a => a.isLate).length }, { label: 'कुल स्टाफ़', value: staff.length }],
    rows, total: rows.length, link: attLink,
  };
};

// 🗓️ महीने की हाज़िरी — हाज़िरी डैशबोर्ड वाला ही हिसाब
const monthOf = (p) => { const t = SL.istToday(); if (/^\d{4}-\d\d/.test(p.range || '')) return p.range.slice(0, 7); if (p.range !== 'lastmonth') return t.slice(0, 7); const [y, m] = t.split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`; };
const isMe = (req, L) => (L.e.staffRef && String(L.e.staffRef) === String(req.user.staffId)) || String(L.e.name || '').trim().toLowerCase() === String(req.user.name || '').trim().toLowerCase();
const LV_ST = { paid: '🌴 छुट्टी मंज़ूर — वेतन नहीं कटा', cut: '🌴 छुट्टी मंज़ूर — वेतन कटा', pending: '⏳ आवेदन मंज़ूर नहीं हुआ', manager_ok: '⏳ आवेदन मंज़ूर नहीं हुआ', rejected: '❌ छुट्टी नामंज़ूर' };
const attLine = (m) => !m.days.some(d => d.a) ? 'हाज़िरी दर्ज नहीं' : `आए ${m.present}${m.half ? ` (${m.half} आधे)` : ''} · छुट्टी ${m.autoAbsent}${m.penCount ? ` (${m.penCount} बिना मंज़ूरी)` : ''} · देर ${m.late}`;
function personAttendance(L, p) {
  const mk = monthOf(p), m = L.months.find(x => x.mk === mk && !x.notStarted);
  const title = `🗓️ ${L.e.name} की हाज़िरी — ${SL.fmtMonth(mk)}`;
  if (!m) return { type: 'staff', title, say: `${L.e.name} का ${SL.fmtMonth(mk)} में कोई रिकॉर्ड नहीं।`, tiles: [], rows: [], total: 0, link: '/attendance-dashboard' };
  const rows = [...m.days].reverse().filter(d => d.a || !d.sun).map(d => row({ name: `${d.a ? (d.a.v === 0.5 ? '🌗' : d.a.v ? (d.a.late ? '⏰' : '✅') : '🏖️') : '❌'} ${SL.fmtD(d.d)}`,
    sub: d.a?.in ? `आए ${d.a.in}${d.a.out ? ` · गए ${d.a.out}` : ''}` : d.st && LV_ST[d.st] ? `${LV_ST[d.st]}${d.lv?.category ? ` · ${d.lv.category}` : ''}` : '', right: d.a ? (d.a.late && d.a.v ? 'देर' : d.a.v ? '' : 'छुट्टी') : 'हाज़िरी नहीं' }));
  return { type: 'staff', title, say: `${L.e.name} ${SL.fmtMonth(mk)} में ${m.elapsed} काम के दिनों में से ${m.present} दिन आए, ${m.late} बार देर से।`,
    tiles: [{ label: 'आए', value: m.present }, { label: 'छुट्टी', value: m.autoAbsent }, { label: 'देर से', value: m.late }, { label: 'काम के दिन', value: m.elapsed }],
    note: 'रविवार छुट्टी में नहीं गिना।', rows, total: rows.length, link: '/attendance-dashboard' };
}
async function attendanceReport(req, p) {
  const mk = monthOf(p);
  let list = (await books()).filter(L => L.active && L.e.type !== 'rent');
  if (req.tier !== 'owner' && req.tier !== 'manager') {
    const me = list.find(L => isMe(req, L));
    if (!me) return { type: 'staff', title: '🗓️ मेरी हाज़िरी', say: 'आपका रिकॉर्ड नहीं मिला — मालिक से बात करें।', tiles: [], rows: [], total: 0, link: '/staff-management' };
    return { ...personAttendance(me, p), link: '/staff-management' };
  }
  list = list.map(L => ({ L, m: L.months.find(x => x.mk === mk && !x.notStarted) })).filter(x => x.m).sort((a, z) => z.m.autoAbsent - a.m.autoAbsent);
  const sum = (f) => list.reduce((t, x) => t + x.m[f], 0);
  const top = list[0], link = req.tier === 'owner' ? '/attendance-dashboard' : '/staff-management';
  return {
    type: 'staff', title: `🗓️ हाज़िरी — ${SL.fmtMonth(mk)}`,
    say: top ? `${SL.fmtMonth(mk)} में सबसे ज़्यादा छुट्टी ${top.L.e.name} की — ${top.m.autoAbsent} दिन; कुल ${sum('late')} बार देर हुई।` : 'इस महीने का कोई रिकॉर्ड नहीं।',
    tiles: [{ label: 'स्टाफ़', value: list.length, link }, { label: 'कुल छुट्टी', value: sum('autoAbsent') }, { label: 'कुल देर', value: sum('late') }],
    note: 'एक का पूरा महीना देखना हो तो पूछें — "राजू की हाज़िरी"। रविवार छुट्टी में नहीं गिना।',
    rows: list.map(({ L, m }) => row({ name: L.e.name, sub: attLine(m), right: `${m.present}/${m.elapsed}`, link })), total: list.length, link,
  };
}

// 💵 वेतन / किराया — सैलरी पेज वाला ही हिसाब (utils/salaryCalc). मालिक: सबका; बाक़ी: सिर्फ़ अपना
const PAY_LABEL = { salary: 'वेतन', advance: 'एडवांस', incentive: 'इंसेंटिव', bonus: 'बोनस', insurance: 'Insurance कटा', deduction: 'जुर्माना', tds: 'TDS',
  deposit: 'सिक्योरिटी जमा दी', deposit_back: 'जमा वापस', deposit_adjust: 'जमा से किराया काटा' };
const owe = (n) => (n >= 0 ? rs(n) : `${rs(-n)} ज़्यादा दिया`);
function personSalary(L, p, owner) {
  const t = L.totals, rent = L.e.type === 'rent', mk = monthOf(p);
  const m = L.months.find(x => x.mk === mk && !x.notStarted);
  const link = owner ? `/salary-management?staff=${encodeURIComponent(L.e.name)}` : '/staff-management';
  const till = SL.fmtFull(t.todayTo), end = SL.fmtFull(t.monthTo);
  const rows = [
    ...[...L.months].reverse().filter(x => !x.notStarted).slice(0, 6).map(x => row({ name: `📅 ${SL.fmtRange(x)}`,
      sub: rent ? `बना ${rs(x.earned)} · दिया ${rs(x.paid)}` : `बना ${rs(x.earned)} · दिया ${rs(x.paid)} · ${attLine(x)}`,
      right: x.running ? 'चालू' : owe(x.earned - x.paid), link })),
    ...[...L.pays].reverse().slice(0, 12).map(x => row({ name: `💸 ${SL.fmtFull(x.day)}`, sub: `${rent && x.type === 'salary' ? 'किराया' : PAY_LABEL[x.type] || x.type}${x.paymentMode ? ` · ${x.paymentMode}` : ''}`, right: rs(x.amount), link })),
  ];
  return {
    type: 'salary', title: `${rent ? '🏠' : '💵'} ${L.e.name} — ${rent ? 'किराया' : 'वेतन'} ${rs(L.rateNow)}/महीना`,
    say: t.netToday >= 0 ? `${owner ? `${L.e.name} को` : 'आपका'} ${till} तक ${rs(t.netToday)} ${owner ? 'देना है' : 'बाक़ी है'}; ${end} तक ${owe(t.netMonthEnd)} बनेगा।`
      : `${owner ? `${L.e.name} को` : 'आपको'} ${till} तक ${rs(-t.netToday)} ज़्यादा दिया जा चुका है${rent && t.depositHeld ? ' (जमा गिनकर)' : ''}।`,
    tiles: [
      { label: `${SL.fmtD(t.todayTo)} तक देना`, value: owe(t.netToday), link }, { label: `${SL.fmtD(t.monthTo)} तक देना`, value: owe(t.netMonthEnd) },
      ...(m ? [{ label: `${SL.fmtMonth(mk)} में दिया`, value: rs(m.paid) }] : []),
      ...(m && !rent && m.days.some(d => d.a) ? [{ label: 'आए / छुट्टी / देर', value: `${m.present} / ${m.autoAbsent} / ${m.late}` }] : []),
      ...(t.advance ? [{ label: 'कुल एडवांस', value: rs(t.advance) }] : []),
      ...(rent && t.depositHeld ? [{ label: '🔐 जमा रखी है', value: rs(t.depositHeld) }] : []),
    ],
    note: owner ? 'पर्ची और Form 130 — सैलरी पेज पर नाम खोलकर "🧾 पर्ची" / "📄 Form" टैब।' : 'पर्ची चाहिए तो Staff पेज में "मेरी पर्ची" दबाएँ।',
    rows, total: rows.length, link,
  };
}
async function salaryReport(req, p) {
  const all = await books();
  if (req.tier !== 'owner') {
    const me = all.find(L => L.active && L.e.type !== 'rent' && isMe(req, L));
    if (!me) return { type: 'salary', title: '💵 मेरा वेतन', say: 'आपका वेतन खाता नहीं मिला — मालिक से बात करें।', tiles: [], rows: [], total: 0, link: '/staff-management' };
    return personSalary(me, p, false);
  }
  const link = '/salary-management', mk = monthOf(p);
  const kind = p.status === 'rent' ? 'rent' : p.status === 'staff' ? 'staff' : '';
  const list = all.filter(L => L.active && (!kind || (kind === 'rent') === (L.e.type === 'rent')));
  const M = (L) => L.months.find(x => x.mk === mk && !x.notStarted);
  const S = (f) => list.reduce((t, L) => t + f(L), 0);
  const due = S(L => Math.max(0, L.totals.netToday)), end = S(L => Math.max(0, L.totals.netMonthEnd)), extra = S(L => Math.max(0, -L.totals.netToday));
  const paid = S(L => M(L)?.paid || 0), what = kind === 'rent' ? 'किराया' : kind === 'staff' ? 'वेतन' : 'वेतन / किराया';
  const T = list[0]?.totals, till = T ? SL.fmtD(T.todayTo) : '', mEnd = T ? SL.fmtD(T.monthTo) : '';
  const rows = [...list].sort((a, z) => z.totals.netToday - a.totals.netToday).map(L => { const m = M(L); return row({
    name: `${L.e.type === 'rent' ? '🏠' : '👤'} ${L.e.name}`,
    sub: `${rs(L.rateNow)}/महीना · ${SL.fmtMonth(mk)}: दिया ${rs(m?.paid || 0)}${m && L.e.type !== 'rent' ? ` · छुट्टी ${m.autoAbsent}` : ''}${L.totals.depositHeld ? ` · जमा ${rs(L.totals.depositHeld)}` : ''}`,
    right: owe(L.totals.netToday), link: `/salary-management?staff=${encodeURIComponent(L.e.name)}` }); });
  return {
    type: 'salary', title: `💵 ${what} — किसे कितना देना`,
    say: `${till} तक कुल ${rs(due)} ${what} देना है; ${mEnd} तक ${rs(end)} बनेगा। ${SL.fmtMonth(mk)} में ${rs(paid)} दिया।`,
    tiles: [{ label: `${till} तक देना`, value: rs(due), link }, { label: `${mEnd} तक देना`, value: rs(end), link }, { label: `${SL.fmtMonth(mk)} में दिया`, value: rs(paid) },
      ...(extra ? [{ label: 'ज़्यादा दिया', value: rs(extra) }] : []), { label: 'महीने का कुल', value: rs(S(L => L.rateNow)) }],
    note: 'यही आँकड़े सैलरी पेज और Dashboard पर भी हैं। एक का हिसाब — "राजू की सैलरी"।',
    rows, total: rows.length, link,
  };
}
REPORTS.salary = (req, p) => salaryReport(req, p);

// 🔩 पार्ट्स — stock, कम/ख़त्म, सबसे ज़्यादा लगे, और नाम या नंबर से एक part
REPORTS.parts = async (req, p) => {
  const link = '/parts';
  const every = await Part.find({}).select(PART_FIELDS).lean(), ST = await partStates(every), is = (x, s) => ST.get(String(x._id)) === s, isLow = (x) => is(x, 'low') || is(x, 'out');
  const all = every.filter(x => !is(x, 'work'));                  // धुलाई, मज़दूरी, consumable part नहीं
  const b = C.rangeBounds(p.from ? p.range || 'all' : p.range && p.range !== 'all' ? p.range : 'month', 'parts');
  const find = p.no || p.q;
  const used = new Map();                                       // part → इस अवधि में कितने लगे
  if (find || p.status === 'used') {
    const rows = await PartConsumption.find({ reverted: { $ne: true }, consumedAt: { $gte: new Date(b.from).toISOString(), $lt: new Date(b.to).toISOString() } })
      .select('partId partNumber partName quantity totalValue').lean();
    for (const r of rows) {
      if (isWork(r.partNumber, r.partName)) continue;
      const k = partKey(r.partNumber) || partKey(r.partName);
      const e = used.get(k) || { name: r.partName || r.partNumber, no: r.partNumber, n: 0, v: 0 };
      e.n += Number(r.quantity) || 0; e.v += Number(r.totalValue) || 0; used.set(k, e);
    }
  }
  const usedOf = (x) => used.get(partKey(pNo(x)))?.n || used.get(partKey(pName(x)))?.n || 0;
  const price = (x) => Number(x.salePrice || x.unitPrice || x.mrp || 0);
  const line = (x) => row({ name: `🔩 ${pName(x)}`, sub: [pNo(x), price(x) ? rs(price(x)) : '', x.location ? `📍 ${x.location}` : '', find ? `${b.label} ${usedOf(x)} लगे` : ''].filter(Boolean).join(' · '),
    right: `${stockOf(x)} बचे${isLow(x) ? ' ⚠️' : ''}`, link });
  if (find) {
    const nk = partKey(p.no), hit = C.partMatcher(p.q);
    const list = all.filter(x => (nk && nk.length >= 3 ? partKey(pNo(x)).includes(nk) : false) || (p.q && (hit(pName(x)) || (partKey(p.q).length >= 4 && partKey(pNo(x)).includes(partKey(p.q))))))
      .sort((a, z) => stockOf(z) - stockOf(a));
    const n = list.reduce((t, x) => t + stockOf(x), 0), what = p.no || p.q;
    return {
      type: 'parts', title: `🔩 ${what}`,
      say: !list.length ? `"${what}" नाम का कोई पार्ट list में नहीं मिला — पार्ट नंबर से पूछकर देखें।`
        : list.length === 1 ? `${pName(list[0])} — ${stockOf(list[0])} बचे हैं${price(list[0]) ? `, दाम ${rs(price(list[0]))}` : ''}।` : `"${what}" के ${list.length} पार्ट मिले, कुल ${n} नग बचे हैं।`,
      tiles: list.length ? [{ label: 'कुल नग', value: n, link }, { label: 'पार्ट', value: list.length }, { label: `${b.label} लगे`, value: list.reduce((t, x) => t + usedOf(x), 0) }] : [],
      ...listOut(list.map(line)), link,
    };
  }
  if (p.status === 'used') {
    const top = [...used.values()].sort((a, z) => z.n - a.n);
    return {
      type: 'parts', title: `🔩 ${b.label} सबसे ज़्यादा लगे पार्ट्स`,
      say: top.length ? `${b.label} सबसे ज़्यादा लगा — ${top[0].name}, ${top[0].n} नग।` : `${b.label} कोई पार्ट नहीं लगा।`,
      tiles: [{ label: 'कुल नग लगे', value: Math.round(top.reduce((t, x) => t + x.n, 0) * 100) / 100, link }, { label: 'अलग-अलग पार्ट', value: top.length }, { label: 'रक़म', value: rs(top.reduce((t, x) => t + x.v, 0)) }],
      ...listOut(top.map((x, i) => row({ name: `${i + 1}. ${x.name}`, sub: x.no || '', right: `${Math.round(x.n * 100) / 100} नग`, link }))), link,
    };
  }
  if (p.status === 'bought') {                                  // 🆕 फ़ॉर्म + Excel (Parts, AcS_SUR) से आई ख़रीद
    const got = await StockEntry.find({ dir: 'in', undone: { $ne: true }, ...(b.from === null ? {} : { date: { $gte: C.isoDay(b.from), $lt: C.isoDay(b.to) } }) }).select('kind name code qty total supplier source sheet date').lean(), own = req.tier === 'owner', by = new Map();
    const l = p.from ? got.filter(x => INV.supOf(x).startsWith(p.from)) : got;
    for (const e of l) { const k = partKey(e.code) || partKey(e.name), o = by.get(k) || { name: e.name || e.code, no: e.code, kind: e.kind, n: 0, v: 0 }; o.n += e.qty; o.v += e.total; by.set(k, o); }
    if (p.from) {                                              // 🆕 "RAJ से क्या-क्या आया"
      const at = `/parts?tab=${l[0]?.kind === 'acc' ? 'acc' : 'buy'}&from=${encodeURIComponent(p.from)}`, left = new Map(all.flatMap(x => [[partKey(pNo(x)), x], [partKey(pName(x)), x]].filter(y => y[0]))), items = [...by.values()].sort((a, z) => z.v - a.v), last = l.reduce((m, x) => (x.date > m ? x.date : m), '');
      const have = x => { const t = left.get(partKey(x.no) || partKey(x.name)); return t ? stockOf(t) : null; }, n = l.reduce((t, x) => t + x.qty, 0);
      return {
        type: 'parts', title: `🏪 ${p.from} से आया माल`,
        say: l.length ? `${b.label || 'अब तक'} ${p.from} से ${items.length} तरह के ${n} नग आए${own ? `, कुल ${rs(l.reduce((t, x) => t + x.total, 0))}` : ''}। आख़िरी बार ${fmtD(C.parseD(last))} को।` : `${b.label} ${p.from} से कोई ख़रीद दर्ज नहीं। Excel में हो तो इंपोर्ट केंद्र से लाएँ।`,
        tiles: l.length ? [{ label: 'कुल नग', value: n, link: at }, { label: 'तरह के', value: items.length, link: at }, ...(own ? [{ label: 'रक़म', value: rs(l.reduce((t, x) => t + x.total, 0)), link: at }] : [])] : [],
        ...listOut(items.map(x => row({ name: `${x.kind === 'acc' ? '🎁' : '🔩'} ${x.name}`, sub: [x.no, own ? rs(x.v) : '', have(x) === null ? '' : `अभी ${have(x)} बचे`].filter(Boolean).join(' · '), right: `+${x.n}`, link: at }))), link: at,
      };
    }
    const list = [...by.values()].sort((a, z) => z.v - a.v), sum = (k, f) => list.filter(x => !k || x.kind === k).reduce((t, x) => t + x[f], 0);
    return {
      type: 'parts', title: `🧾 ${b.label} आया सामान`,
      say: list.length ? `${b.label} ${sum('parts', 'n')} नग parts और ${sum('acc', 'n')} नग accessories आईं${own ? `, कुल ${rs(sum('', 'v'))}` : ''}।` : `${b.label} कोई ख़रीद दर्ज नहीं — दाईं तरफ़ "📝 फ़ॉर्म" से डालें।`,
      tiles: [{ label: 'Parts नग', value: sum('parts', 'n'), link }, { label: 'Accessories नग', value: sum('acc', 'n'), link }, ...(own ? [{ label: 'Parts रक़म', value: rs(sum('parts', 'v')) }, { label: 'Accessories रक़म', value: rs(sum('acc', 'v')) }] : [])],
      ...(l.length ? { note: `किससे: ${INV.bySupplier(l).map(x => `${x.name} ${x.q} नग${own ? ` (${rs(x.amt)})` : ''}`).join(', ')}।` } : {}),
      ...listOut(list.map(x => row({ name: `${x.kind === 'acc' ? '🎁' : '🔩'} ${x.name}`, sub: [x.no, own ? rs(x.v) : ''].filter(Boolean).join(' · '), right: `+${x.n}`, link }))), link,
    };
  }
  const out = all.filter(x => is(x, 'out')), low = all.filter(x => is(x, 'low'));
  const list = p.status === 'out' ? out : [...out, ...low];
  return {
    type: 'parts', title: p.status === 'out' ? '🔩 ख़त्म हो चुके पार्ट्स' : '🔩 पार्ट्स का स्टॉक',
    say: `list में ${all.length} पार्ट हैं — ${out.length} ख़त्म, ${low.length} कम बचे।`,
    tiles: [{ label: 'कुल पार्ट', value: all.length, link }, { label: 'ख़त्म', value: out.length, link }, { label: 'कम बचे', value: low.length, link },
      { label: 'स्टॉक की क़ीमत', value: rs(all.reduce((t, x) => t + stockOf(x) * Number(x.mrp || x.unitPrice || 0), 0)) }],
    note: 'एक पार्ट देखना हो तो पूछें — "ब्रेक शू कितने बचे", "पार्ट 06455-KWP"।',
    ...listOut(list.map(line)), link,
  };
};

// 🧾 बिल — गाड़ी और पार्ट्स अलग-अलग; नंबर से एक bill; दोहरे bill
REPORTS.bills = async (req, p) => {
  const link = '/invoice-management', imp = '/data-import';
  const F = 'invoiceNumber invoiceType invKey importedFrom isManualEntry customerName customerPhone vehicle regNo frameNo invoiceDate svcDate totals.totalAmount createdAt';
  const TY = { vehicle: '🏍️ गाड़ी', service: '🔩 पार्ट्स' };
  const line = (i) => row({ name: `${TY[K.typeOf(i)]} #${i.invoiceNumber || '—'} — ${i.customerName || '—'}`, sub: [i.vehicle, i.regNo, fmtD(billDay(i))].filter(Boolean).join(' · '),
    right: rs(i.totals?.totalAmount), phone: phone10(i.customerPhone), phoneMasked: maskPhone(i.customerPhone), link: `/invoice/${i._id}` });
  if (p.no) {
    const nk = K.noKey(p.no), num = nk.match(/(\d+)$/)?.[1] || '';
    // "257" पूछा तो पार्ट्स #257 और गाड़ी "SMH/25-26 257" दोनों
    const list = (await Invoice.find({ invoiceNumber: new RegExp(`(^|[^0-9])0*${escRe(num)}$`) }).select(F).limit(50).lean())
      .filter(i => { const k = K.noKey(i.invoiceNumber); return k === nk || (/^\d+$/.test(nk) && k.endsWith(` ${nk}`)); });
    return {
      type: 'bills', title: `🧾 bill #${p.no}`,
      say: list.length ? list.map(i => `${K.typeOf(i) === 'vehicle' ? 'गाड़ी' : 'पार्ट्स'} bill ${i.invoiceNumber} — ${i.customerName || '—'}, ${rs(i.totals?.totalAmount)}`).slice(0, 2).join('; ') + '।' : `#${p.no} नंबर का कोई bill नहीं मिला।`,
      tiles: [], ...listOut(list.map(line)), link,
    };
  }
  if (p.status === 'duplicate') {
    const { planDuplicates } = require('./invoices');
    const plan = planDuplicates(await Invoice.find().lean());
    return {
      type: 'bills', title: '🧹 दोहरे bill',
      say: plan.drop.length ? `${plan.drop.length} दोहरे bill मिले — इंपोर्ट केंद्र में "🧹 दोहरे bill" से एक बार में हटाएँ।` : 'कोई दोहरा bill नहीं है ✅',
      tiles: [{ label: 'दोहरे', value: plan.drop.length, link: imp }, { label: 'आप देखें', value: plan.clash.length, link: imp }, { label: 'नंबर नहीं पढ़ा गया', value: plan.noNumber.length, link: imp }],
      note: 'हटाए हुए bill 60 दिन तक वापस लाए जा सकते हैं।',
      ...listOut(plan.drop.map(d => row({ name: `#${d.number || '—'} — ${d.customer || '—'}`, sub: d.why, right: rs(d.total), link: imp }))), link: imp,
    };
  }
  const b = C.rangeBounds(p.range || 'month', 'bills');
  const docs = (await Invoice.find(b.from === null ? {} : { $or: nearDates(b) }).select(F).limit(8000).lean())
    .filter(i => C.inRange(billDay(i), b) && (!p.status || K.typeOf(i) === p.status)).sort((a, z) => billDay(z) - billDay(a));
  const v = docs.filter(i => K.typeOf(i) === 'vehicle'), s = docs.filter(i => K.typeOf(i) === 'service');
  const sum = (l) => l.reduce((t, i) => t + Number(i.totals?.totalAmount || 0), 0);
  return {
    type: 'bills', title: `🧾 ${b.label} — ${p.status === 'vehicle' ? 'गाड़ी के' : p.status === 'service' ? 'पार्ट्स / सर्विस के' : 'सारे'} bill`,
    say: `${b.label} ${p.status !== 'service' ? `गाड़ी के ${v.length} bill (${rs(sum(v))})` : ''}${!p.status ? ' और ' : ''}${p.status !== 'vehicle' ? `पार्ट्स के ${s.length} bill (${rs(sum(s))})` : ''} हैं।`,
    tiles: [...(p.status !== 'service' ? [{ label: '🏍️ गाड़ी bill', value: v.length, link }, { label: 'गाड़ी रक़म', value: rs(sum(v)) }] : []),
      ...(p.status !== 'vehicle' ? [{ label: '🔩 पार्ट्स bill', value: s.length, link }, { label: 'पार्ट्स रक़म', value: rs(sum(s)) }] : [])],
    note: `${docs.some(K.isJunkNo) ? `⚠️ इनमें ${docs.filter(K.isJunkNo).length} का असली नंबर नहीं पढ़ा गया था (दोहरे हो सकते हैं) — इंपोर्ट केंद्र में "🧹 दोहरे bill" देखें। ` : ''}bill की अपनी तारीख़ से गिना। नंबर से पूछें — "bill 876"।`,
    ...listOut(docs.map(line)), link,
  };
};

// 🌴 छुट्टी के आवेदन — मालिक / मैनेजर: सबके; बाक़ी: सिर्फ़ अपने
const LV_LABEL = { pending: '⏳ मैनेजर के पास', manager_ok: '⏳ मालिक के पास', approved: '✅ मंज़ूर', rejected: '❌ नामंज़ूर' };
REPORTS.leave = async (req) => {
  const today = SL.istToday(), all = ['owner', 'manager'].includes(req.tier);
  const list = await Leave.find({ status: { $ne: 'cancelled' }, to: { $gte: SL.addDays(today, -45) }, ...(all ? {} : { staffId: String(req.user.staffId) }) }).sort({ from: -1 }).limit(60).lean();
  const open = list.filter(l => l.status === 'pending' || l.status === 'manager_ok'), now = list.filter(l => l.status === 'approved' && l.from <= today && l.to >= today);
  const rows = [...open, ...list.filter(l => !open.includes(l))].map(l => row({ name: `${all ? `${l.staffName} · ` : ''}${SL.fmtD(l.from)}${l.to !== l.from ? ` – ${SL.fmtD(l.to)}` : ''}`,
    sub: `${l.days} दिन · ${l.category || ''}${l.kind === 'emergency' ? ' 🚨' : ''} — ${String(l.reason || '').slice(0, 60)}`, right: l.status === 'pending' && l.mgrSeen ? '👀 मैनेजर ने देखी, फ़ैसला बाक़ी' : l.status === 'manager_ok' && l.manager?.fwd ? '⏳ मालिक के पास (आगे भेजी)' : LV_LABEL[l.status], link: '/leave' }));
  return {
    type: 'leave', title: all ? '🌴 छुट्टी के आवेदन' : '🌴 मेरी छुट्टियाँ',
    say: all ? `${open.length} आवेदन पर फ़ैसला बाक़ी है; आज ${now.length ? `${now.map(l => l.staffName).join(', ')} मंज़ूर छुट्टी पर हैं` : 'कोई मंज़ूर छुट्टी पर नहीं'}।`
      : list[0] ? `आपके आख़िरी आवेदन (${SL.fmtD(list[0].from)}) की स्थिति: ${LV_LABEL[list[0].status].replace(/^\S+ /, '')}।` : 'आपका कोई छुट्टी आवेदन नहीं है।',
    tiles: [{ label: 'फ़ैसला बाक़ी', value: open.length, link: '/leave' }, { label: 'आज छुट्टी पर', value: now.length, link: '/leave' }],
    rows, total: rows.length, link: '/leave',
  };
};

// 🎂 जन्मदिन — ग्राहक और नॉमिनी (utils/birthday.js, 🎂 पन्ने वाला ही हिसाब)
REPORTS.birthday = async (req, p) => {
  const BD = require('../utils/birthday'), T = SL.istToday(), { list } = await BD.people(), q = String(p.q || '').toLowerCase().trim(), all = list.map(x => ({ x, w: BD.when(x.md, T) }));
  const HI = ['जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर'], on = z => `${+z.x.md.slice(3)} ${HI[+z.x.md.slice(0, 2) - 1]}`, line = z => row({ name: z.x.name, sub: [z.x.of ? `${z.x.rel || 'नॉमिनी'} · ग्राहक ${z.x.of}` : 'ग्राहक', z.x.veh].filter(Boolean).join(' · '), right: z.w.n === 0 ? 'आज 🎂' : z.w.n === 1 ? 'कल' : on(z), phone: z.x.ph, link: '/birthdays' });
  if (q) { const sk = C.skel(q), like = n => { const w = C.skel(n); return sk.length > 0 && sk.every(k => w.some(x => x === k || x.startsWith(k))); }, hit = all.filter(z => `${z.x.name} ${z.x.of || ''}`.toLowerCase().includes(q) || like(z.x.name) || like(z.x.of)); return { type: 'birthday', title: '🎂 जन्मदिन', say: hit.length ? `${hit[0].x.name}: ${on(hit[0])}${hit[0].x.jan1 ? ' (आधार में सिर्फ़ साल हो तो 1 जनवरी छपता है, असली तारीख़ अलग हो सकती है)' : ''}।` : 'इस नाम का जन्मदिन दर्ज नहीं मिला।', tiles: [], rows: hit.slice(0, 40).map(line), total: hit.length, link: '/birthdays' }; }
  const real = all.filter(z => !z.x.jan1), R = { today: ['आज', z => z.w.n === 0], tomorrow: ['कल', z => z.w.n === 1], week: ['अगले 7 दिन में', z => z.w.n >= 0 && z.w.n <= 7], nextweek: ['अगले हफ़्ते', z => z.w.n > 7 && z.w.n <= 14], month: ['इस महीने', z => z.x.md.slice(0, 2) === T.slice(5, 7)] }, [l, f] = R[p.range] || ['अगले 30 दिन में', z => z.w.n >= 0 && z.w.n <= 30];
  const hit = real.filter(f).sort((a, b) => a.w.n - b.w.n), n = g => real.filter(g).length;
  return { type: 'birthday', title: `🎂 ${l} जन्मदिन`, say: hit.length ? `${l} ${hit.length} जन्मदिन ${hit.length === 1 ? 'है' : 'हैं'}: ${hit.slice(0, 3).map(z => z.x.name).join(', ')}${hit.length > 3 ? ' …' : ''}।` : `${l} किसी का जन्मदिन नहीं है।`,
    tiles: [{ label: 'आज', value: n(z => z.w.n === 0), link: '/birthdays' }, { label: '7 दिन में', value: n(z => z.w.n >= 0 && z.w.n <= 7), link: '/birthdays' }, { label: 'इस महीने', value: n(z => z.x.md.slice(0, 2) === T.slice(5, 7)), link: '/birthdays' }],
    note: 'जिनकी तारीख़ आधार में सिर्फ़ साल वाली (1 जनवरी) है, वे इसमें नहीं गिने।', rows: hit.slice(0, 60).map(line), total: hit.length, link: '/birthdays' };
};

// 🧾 महीने के ख़र्च — सैलरी पेज के "🧾 ख़र्च" टैब वाला ही हिसाब (किराया + मद-वार); सिर्फ़ मालिक
const EXP_LABEL = { electricity: '⚡ बिजली बिल', maintenance: '🔧 मेंटेनेंस', water: '💧 पानी', internet: '📶 इंटरनेट / फ़ोन', repair: '🛠️ मरम्मत', cleaning: '🧹 सफ़ाई', security: '🛡️ चौकीदार / सुरक्षा', tea: '☕ चाय-पानी', stationery: '🖨️ स्टेशनरी / प्रिंट', tax: '🏛️ टैक्स / लाइसेंस', other: '📦 अन्य' };
// 🆕 🤝 सुराना से हिसाब — /surana पेज का आख़िरी नतीजा
REPORTS.surana = async () => {
  const LK = await require('../utils/suranaLinks').load(), PF = LK?.pft;      // 🆕 💰 margin में क्या बचा
  const S = (await mongoose.models.SuranaBook?.findOne({ kind: 'state' }).select('sum').lean())?.sum, link = '/surana', owe = v => (v > 0 ? 'आपको देना है' : 'सुराना को देना है');
  if (!S) return { type: 'surana', title: '🤝 सुराना पोर्टल', say: 'अभी सुराना का Statement और Ledger नहीं डाला गया है। 🤝 सुराना पोर्टल पेज पर "file डालें" दबाएँ।', tiles: [], rows: [], total: 0, link };
  return {
    type: 'surana', title: '🤝 सुराना से हिसाब',
    say: `${C.fmtD(C.parseD(S.z))} तक सुराना के Statement से ${rs(Math.abs(S.stmt))} ${owe(S.stmt)}, आपके Ledger से ${rs(Math.abs(S.ledger))}। ${S.n ? `${S.n} गड़बड़ी हैं।` : 'कोई गड़बड़ी नहीं।'}${PF ? ` ${PF.n} गाड़ियों के margin में से EW और accessories घटाकर ${rs(Math.abs(PF.tot))} ${PF.tot < 0 ? 'का घाटा' : 'बचे'}।` : ''}`,
    tiles: [{ label: 'Statement से', value: rs(Math.abs(S.stmt)), link }, { label: 'Ledger से', value: rs(Math.abs(S.ledger)), link }, { label: 'पैसा नहीं चढ़ा', value: rs(S.notpaid), link: '/surana?tab=bad' }, { label: 'ज़्यादा लगाया', value: rs(S.over), link: '/surana?tab=bad' }, ...(PF ? [{ label: PF.tot < 0 ? 'margin में घाटा' : 'margin में बचा', value: rs(Math.abs(PF.tot)), link: '/surana?tab=pft' }] : [])],
    note: S.open ? `Statement में Opening ग़लत लिखा है, इसलिए उनके काग़ज़ पर ${rs(Math.abs(S.written))} ${S.written > 0 ? 'आपको देना' : 'सुराना को देना'} दिखता है।` : '',
    rows: (S.top || []).map(x => row({ name: x.t, sub: x.why, right: rs(x.v), link: '/surana?tab=bad' })), total: S.n, link: '/surana?tab=bad',
  };
};

// 🆕 🛡️ EW — /ew पेज वाली ही किताब. स्टाफ़ को रक़म नहीं
REPORTS.ew = async (req, p) => {
  const EB = require('../utils/ewBook'), K = await EB.load(), own = req.tier === 'owner', link = '/ew', T = SL.istToday(), HI = ['जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर'], d = x => C.fmtD(C.parseD(x)), q = String(p.q || '').toLowerCase().trim();
  if (!K.has) return { type: 'ew', title: '🛡️ EW', say: 'EW की sheet अभी ऐप में नहीं आई। इंपोर्ट केंद्र में Excel चुनकर "EW (EW 25)" import करें।', tiles: [], rows: [], total: 0, link };
  const line = x => row({ name: x.c?.n || x.xName || 'नाम ख़ाली', sub: [d(x.d), x.no, x.plan === 3 ? '3+3 साल' : '3+1 साल', x.st === 'sug' ? 'नाम पक्का करना है' : ''].filter(Boolean).join(' · '), right: own ? rs(x.amt) : '', link: x.c ? `/customer-profile/${x.c.id}` : link });
  if (q) { const sk = C.skel(q), like = n => { const w = C.skel(n); return sk.length > 0 && sk.every(k => w.some(z => z === k || z.startsWith(k))); }, c = K.cust.filter(x => x.n.toLowerCase().includes(q) || like(x.n)), hit = K.real.filter(x => x.c && c.some(y => y.id === x.c.id)), w = K.wait.filter(x => c.some(y => y.id === x.id));
    return { type: 'ew', title: '🛡️ EW', say: hit.length ? `${hit[0].c.n} की EW ${d(hit[0].d)} को आई${EB.until(hit[0].c, hit[0].plan) ? `, ${d(EB.until(hit[0].c, hit[0].plan))} तक` : ''}${hit[0].st === 'sug' ? '। policy नंबर अभी पक्का करना है' : ''}।` : w.length ? `${w[0].n} से EW का पैसा लिया है, policy अभी नहीं आई।` : c.length ? `${c[0].n} ने EW नहीं ली।` : 'इस नाम का ग्राहक नहीं मिला।', tiles: [], rows: [...hit.map(line), ...w.map(x => row({ name: x.n, sub: `बिकी ${d(x.d)} · policy आनी बाक़ी`, link: `/customer-profile/${x.id}` }))].slice(0, 30), total: hit.length + w.length, link }; }
  const b = C.rangeBounds(p.range || 'month', 'sales'), l = K.real.filter(x => C.inRange(C.parseD(x.d), b)).sort((x, y) => (x.d < y.d ? 1 : -1)), lab = b.label || 'अब तक', last = K.months.filter(m => m.x || m.s).at(-1);
  return { type: 'ew', title: `🛡️ EW: ${lab}`, say: `${lab} ${l.length} EW policy आईं${own && l.length ? `, सुराना को ${rs(l.reduce((t, x) => t + x.amt, 0))}` : ''}।${!l.length && last ? ` आख़िरी बार ${HI[+last.m.slice(5) - 1]} ${last.m.slice(0, 4)} में ${Math.max(last.x, last.s)} आई थीं।` : ''}${K.wait.length ? ` ${K.wait.length} ग्राहकों की policy आनी बाक़ी है।` : ''}`,
    tiles: [{ label: 'policy आईं', value: l.length, link }, { label: 'आनी बाक़ी', value: K.wait.length, link: '/ew?tab=wait' }, { label: 'नाम भरना है', value: K.real.filter(x => x.st === 'sug' || x.st === 'none').length, link: '/ew?tab=fill' }, ...(own ? [{ label: 'दोहरी', value: K.twins.length, link: '/ew?tab=twin' }] : [])],
    rows: l.slice(0, 60).map(line), total: l.length, link };
};

REPORTS.expense = async (req, p) => {
  const all = p.range === 'all', mk = monthOf(p);
  const link = '/salary-management?tab=exp', label = all ? 'अब तक' : SL.fmtMonth(mk);
  const [list, L] = await Promise.all([Expense.find({ cancelled: { $ne: true }, ...(all ? {} : { month: mk }) }).lean(), books()]);
  const rent = L.filter(x => x.e.type === 'rent').reduce((t, x) => t + x.months.filter(m => !m.notStarted && (all || m.mk === mk)).reduce((a, m) => a + (m.earned || 0), 0), 0);
  const by = {}; for (const x of list) by[x.category] = (by[x.category] || 0) + (Number(x.amount) || 0);
  const exp = Object.values(by).reduce((a, b) => a + b, 0), cats = Object.keys(EXP_LABEL).filter(k => by[k]);
  return {
    type: 'expense', title: `🧾 ${label} के ख़र्च`,
    say: `${label}: किराया ${rs(rent)}${cats.map(k => `, ${EXP_LABEL[k].replace(/^\S+ /, '')} ${rs(by[k])}`).join('')}। कुल ${rs(rent + exp)}।`,
    tiles: [{ label: 'कुल', value: rs(rent + exp), link }, { label: '🏠 किराया', value: rs(rent), link }, { label: 'बाक़ी ख़र्च', value: rs(exp), link }],
    note: 'वेतन इसमें नहीं है।',
    rows: [['🏠 किराया', rent], ...cats.map(k => [EXP_LABEL[k], by[k]])].filter(x => x[1]).map(([n, v]) => row({ name: n, sub: '', right: rs(v), link })), total: cats.length + (rent ? 1 : 0), link,
  };
};

// 📘 SOP — आज किसने दैनिक रिपोर्ट भरी (स्टाफ़: सिर्फ़ अपनी)
REPORTS.sop = async (req, p) => {
  const S = Staff(), Sop = require('../models/SopEntry');
  const day = C.isoDay(p.range === 'yesterday' ? Date.now() - DAY : Date.now());
  const own = !['owner', 'manager'].includes(req.tier);
  const [staff, reps] = await Promise.all([
    S ? S.find({ active: { $ne: false } }).select('staffId name position').lean() : [],
    Sop.find({ kind: 'report', date: day, ...(own ? { staffId: String(req.user.staffId) } : {}) }).select('staffId status submittedAt').lean(),
  ]);
  const st = new Map(reps.map(r => [String(r.staffId), r.status]));
  const list = own ? staff.filter(s => String(s.staffId ?? s._id) === String(req.user.staffId)) : staff;
  const of = (s) => st.get(String(s.staffId ?? s._id));
  const done = list.filter(s => of(s) === 'submitted').length;
  const rows = [...list].sort((a, z) => (of(a) === 'submitted') - (of(z) === 'submitted'))
    .map(s => row({ name: `${of(s) === 'submitted' ? '✅' : of(s) ? '✍️' : '❌'} ${s.name}`, sub: s.position || '', right: of(s) === 'submitted' ? 'जमा' : of(s) ? 'अधूरी' : 'नहीं भरी', link: '/sop' }));
  return {
    type: 'sop', title: `📘 दैनिक रिपोर्ट — ${fmtD(parseD(day))}`,
    say: own ? (done ? 'आपकी आज की रिपोर्ट जमा है ✅' : 'आपकी आज की रिपोर्ट अभी बाक़ी है।') : `${list.length} में से ${done} ने दैनिक रिपोर्ट जमा की, ${list.length - done} बाक़ी।`,
    tiles: [{ label: 'जमा', value: done, link: '/sop' }, { label: 'बाक़ी', value: list.length - done, link: '/sop' }],
    rows, total: rows.length, link: '/sop',
  };
};

// 💹 मुनाफ़ा / P&L — सिर्फ़ मालिक. Access = गाड़ी बिक्री का मुनाफ़ा (कमाई)
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function pnlNums(r) {
  if (!r) return null;
  const inc = ['access', 'rto', 'ins', 'service', 'ew'].reduce((s, k) => s + (Number(r[k]) || 0), 0);
  const exp = ['gift', 'accesory', 'rent', 'other', 'parts'].reduce((s, k) => s + Math.abs(Number(r[k]) || 0), 0);
  const pft = Number(r.pft) || (inc - exp);
  return { inc, exp, pft, veh: Number(r.veh) || 0, label: `${r.m} ${r.y}` };
}
REPORTS.profit = async (req, p) => {
  if (req.tier !== 'owner') throw Object.assign(new Error('forbidden'), { code: 403 });
  // 🆕 "सर्विस में कितना मुनाफ़ा" — Vehicle Sales पेज वाला ही हिसाब
  if (p.status === 'service') {
    const t = C.istParts(), last = t.m === 1 ? `${t.y - 1}-12` : `${t.y}-${String(t.m - 1).padStart(2, '0')}`;
    const V = await require('../utils/pageData').vehicles({ role: 'admin' }, p.range === 'lastmonth' ? last : p.range), x = V.profit;
    if (!x) return { type: 'profit', title: '💰 सर्विस का मुनाफ़ा', say: 'सर्विस bill अभी दर्ज नहीं।', tiles: [], rows: [], total: 0, link: '/veh-dashboard' };
    return { type: 'profit', title: `💰 सर्विस का मुनाफ़ा — ${V.range === 'all' ? 'अब तक' : V.label}`, say: `${V.range === 'all' ? 'अब तक' : V.label} ${x.n} सर्विस bill से ${rs(x.pft)} का मुनाफ़ा: ${rs(x.fromGoods)} parts से और ${rs(x.fromWork)} लेबर, धुलाई और consumable से।`,
      tiles: [{ label: 'bill (GST समेत)', value: rs(x.amt), link: '/veh-dashboard' }, { label: 'GST हटाकर', value: rs(x.tax) }, { label: 'parts की लागत', value: rs(x.cost) }, { label: 'मुनाफ़ा', value: rs(x.pft) }],
      ...listOut([...x.months].reverse().map(m => row({ name: `${MON[+m.k.slice(5) - 1]} ${m.k.slice(0, 4)}`, sub: `${m.n} bill · ${rs(m.amt)}`, right: rs(m.pft) }))), note: 'मैकेनिक का वेतन, किराया और बिजली इसमें नहीं घटे हैं।', link: '/veh-dashboard' };
  }
  const rows = (await withPurchases(await PnlMonth.find({ key: { $ne: '_meta' } }).select('m y veh fin cash access rto ins service ew gift accesory rent other parts pft').lean())).filter(r => r.source !== 'app');      // जिस महीने का Excel नहीं आया, सिर्फ़ ऐप की ख़रीद है — उसे घाटा न कहो
      // Dashboard वाला ही हिसाब
  const ord = (r) => r.y * 12 + MON.indexOf(r.m);
  rows.sort((a, z) => ord(a) - ord(z));
  const { y, m } = C.istParts();
  const pm = /^(\d{4})-(\d\d)$/.exec(p.range || '');
  const want = pm ? +pm[1] * 12 + +pm[2] - 1 : p.range === 'lastmonth' ? (y * 12 + m - 2) : (y * 12 + m - 1);
  let cur = rows.find(r => ord(r) === want);
  let note = 'अनुमानित — पक्का हिसाब CA से मिलाएँ। (P&L में Access = गाड़ी बिक्री का मुनाफ़ा, कमाई में जोड़ा है)';
  if (!cur && rows.length) { cur = rows[rows.length - 1]; note = `इस अवधि का P&L अभी import नहीं हुआ — आख़िरी (${cur.m} ${cur.y}) दिखा रहे हैं। ` + note; }
  if (!cur) return { type: 'profit', title: '💹 मुनाफ़ा', say: 'P&L का कोई महीना अभी दर्ज नहीं — इंपोर्ट केंद्र से Excel import करें।', tiles: [], rows: [], total: 0, link: '/dashboard?open=profit' };
  const prev = rows.find(r => ord(r) === ord(cur) - 1);
  const a = pnlNums(cur), b = pnlNums(prev);
  const diff = b ? a.pft - b.pft : null;
  const ytd = p.range === 'all' ? rows.reduce((s, r) => s + pnlNums(r).pft, 0) : null;
  return {
    type: 'profit', title: `💹 मुनाफ़ा — ${a.label}`,
    say: `${a.label} में शुद्ध मुनाफ़ा ${rs(a.pft)}${diff !== null ? `, पिछले महीने से ${diff >= 0 ? rs(diff) + ' ज़्यादा' : rs(-diff) + ' कम'}` : ''}।`,
    tiles: [
      { label: 'कुल कमाई', value: rs(a.inc), link: '/dashboard?open=profit' }, { label: 'ख़र्च', value: rs(a.exp) },
      { label: 'शुद्ध मुनाफ़ा', value: rs(a.pft) }, { label: 'गाड़ियाँ', value: a.veh },
      ...(b ? [{ label: `पिछला (${b.label})`, value: rs(b.pft) }] : []),
      ...(ytd !== null ? [{ label: 'अब तक कुल', value: rs(ytd) }] : []),
    ],
    note, rows: [], total: 0, link: '/dashboard?open=profit',
  };
};

// 🔔 रिमाइंडर — रिमाइंडर पेज वाली ही सूची (अपने-आप बने + हाथ से जोड़े). 60 सेकंड याद.
async function liveReminders() {
  let v = C.cacheGet('live-rem');
  if (v === undefined) {
    v = await Rem.collect(mongoose.connection.db, C.isoDay(Date.now())).catch(() => null);
    C.cacheSet('live-rem', v, 60 * 1000);
  }
  return v;
}
const SRC = { service: '🔧', insurance: '🛡️', 'insurance-renewal': '🛡️', payment: '💳', rto: '🚗', followup: '👤', manual: '📌' };
REPORTS.reminders = async (req, p) => {
  // 📲 "notification आ रहे हैं?" — आज के सातों समय का हाल
  if (p.status === 'health') {
    const h = await Rem.statusOf(mongoose.connection.db, '').catch(() => null);
    if (!h) return { type: 'reminders', title: '📲 Notification', say: 'अभी जाँच नहीं हो पाई — रिमाइंडर पेज पर ऊपर "🔔 … जाँचें" दबाएँ।', tiles: [], rows: [], total: 0, link: '/reminders' };
    const n = (x) => h.slots.filter(y => y.state === x).length, IC = { done: '✅', pending: '⏳', missed: '⚠️', later: '🕘' };
    return {
      type: 'reminders', title: '📲 Notification का हाल',
      say: !h.devices ? 'कोई फ़ोन जुड़ा नहीं है — रिमाइंडर पेज पर "🔔 इस फ़ोन पर चालू करें" दबाएँ।' : `${h.devices} फ़ोन जुड़े हैं; आज ${n('done')} बार गए${n('missed') ? `, ${n('missed')} बार छूटे` : ''}।`,
      tiles: [{ label: 'जुड़े फ़ोन', value: h.devices, link: '/reminders' }, { label: 'आज गए', value: n('done') }, { label: 'छूटे', value: n('missed') }],
      note: 'अपने फ़ोन पर जाँच: रिमाइंडर पेज → सबसे ऊपर "जाँचें" → "🧪 इस फ़ोन पर जाँच भेजें"।',
      rows: h.slots.map(x => row({ name: `${IC[x.state]} ${x.at}`, sub: x.label, right: x.state === 'done' ? `${x.count || 0} रिमाइंडर` : x.state === 'missed' ? 'नहीं गया' : 'बाक़ी', link: '/reminders' })),
      total: h.slots.length, link: '/reminders',
    };
  }
  const live = req.tier === 'service' ? null : await liveReminders();
  if (live && req.tier === 'owner') {
    const c = Rem.countsOf(live), rg = p.range || 'today';
    const inR = (d) => (p.status === 'overdue' ? d < 0 : rg === 'today' ? d <= 0 : rg === 'tomorrow' ? d === 1 : rg === 'week' || rg === 'nextweek' ? d >= 0 && d <= 7 : rg === 'month' ? d >= 0 && d <= 31 : true);
    const list = live.filter(r => inR(r.daysRemaining)).sort((a, z) => (z.daysRemaining >= 0) - (a.daysRemaining >= 0) || Math.abs(a.daysRemaining) - Math.abs(z.daysRemaining));
    const lbl = p.status === 'overdue' ? 'निकल चुके' : C.rangeBounds(rg, 'reminders').label;
    return {
      type: 'reminders', title: `🔔 रिमाइंडर — ${lbl}`,
      say: `आज ${c.today} रिमाइंडर हैं, कल ${c.tomorrow}, और ${c.overdue} की तारीख़ निकल चुकी।`,
      tiles: [{ label: 'आज', value: c.today, link: '/reminders' }, { label: 'कल', value: c.tomorrow, link: '/reminders' }, { label: 'निकल चुके', value: c.overdue, link: '/reminders' }, { label: '7 दिन में', value: c.week, link: '/reminders' }],
      note: 'सर्विस, बीमा, RTO, बाक़ी पैसा, lead और हाथ से जोड़े काम — सब इसमें हैं। आज वाले पहले।',
      ...listOut(list.map(r => row({ name: r.customerName && r.source !== 'manual' ? r.customerName : r.title, sub: [r.source !== 'manual' || r.customerName !== r.title ? r.title : '', r.vehicle, r.assignedToName ? `👤 ${r.assignedToName}` : ''].filter(Boolean).join(' · ') || SRC[r.type] || '',
        right: dueText(r.daysRemaining), phone: phone10(r.customerPhone), phoneMasked: maskPhone(r.customerPhone), link: r.type === 'rto' ? '/rto' : '/reminders' }))), link: '/reminders',
    };
  }
  const b = C.rangeBounds(p.range || 'today', 'reminders');
  const q = { status: 'pending' };
  if (req.tier !== 'owner') {
    const me = [String(req.user.staffId), req.user.uid];
    q.$or = [{ assignedTo: { $in: me } }, { assignedTo: '' }, { assignedTo: { $exists: false } }];
  }
  const rs_ = await Reminder.find(q).select('title customerName phone dueDate priority assignedToName').limit(1000).lean();
  const rows = [];
  let overdue = 0;
  for (const r of rs_) {
    const d = parseD(r.dueDate);
    const dr = daysFrom(d);
    const isOver = d !== null && dr < 0;
    // आज/हफ़्ता पूछा तो बीते हुए भी साथ (वे भी आज करने हैं)
    if (b.from !== null && !(d !== null && (C.inRange(d, b) || (isOver && (p.range === 'today' || !p.range))))) continue;
    if (isOver) overdue++;
    rows.push(row({ name: r.title || '📌', sub: [r.customerName, r.assignedToName ? `👤 ${r.assignedToName}` : ''].filter(Boolean).join(' · '),
      right: d !== null ? dueText(dr) : 'तारीख़ नहीं', phone: phone10(r.phone), phoneMasked: maskPhone(r.phone), link: '/reminders', _d: d ?? 9e15 }));
  }
  rows.sort((a, z) => a._d - z._d); rows.forEach(r => delete r._d);
  return {
    type: 'reminders', title: `🔔 ${req.tier === 'owner' ? '' : 'मेरे '}रिमाइंडर — ${b.label}`,
    say: `${b.label} ${rows.length} रिमाइंडर हैं${overdue ? `, ${overdue} बीत चुके` : ''}।`,
    tiles: [{ label: 'रिमाइंडर', value: rows.length, link: '/reminders' }, { label: 'बीते', value: overdue },
      ...(live ? [{ label: 'ग्राहकों के आज', value: Rem.countsOf(live.filter(r => r.source !== 'manual')).today, link: '/reminders' }] : [])],
    note: 'सर्विस/बीमा/RTO वाले अपने-आप बने रिमाइंडर — "सर्विस ड्यू", "बीमा ख़त्म", "RTO बाक़ी" पूछें। TeamChat के ज़िक्र अभी इसमें नहीं जुड़ते।',
    ...listOut(rows), link: '/reminders',
  };
};

// 👥 कुल ग्राहक
REPORTS.customers = async () => {
  const SD = ServiceData();
  const [c, s, v] = await Promise.all([Customer.estimatedDocumentCount(), SD ? SD.estimatedDocumentCount() : 0, Visitor.estimatedDocumentCount()]);
  return {
    type: 'customers', title: '👥 ग्राहक', say: `कुल ${c} बिक्री वाले ग्राहक और ${s} गाड़ियों का सर्विस रिकॉर्ड है।`,
    tiles: [{ label: 'बिक्री ग्राहक', value: c, link: '/customers' }, { label: 'सर्विस रिकॉर्ड', value: s, link: '/customers?tab=outside' }, { label: 'इंक्वायरी (कुल)', value: v, link: '/visitors' }],
    rows: [], total: 0, link: '/customers',
  };
};

// 📊 आज का हाल — सिर्फ़ भूमिका वाली गिनतियाँ
REPORTS.summary = async (req, p0 = {}) => {
  const plan = [
    ['sales', { range: 'today' }, (r) => ({ label: 'आज बिक्री', value: r.tiles[0].value, link: '/veh-dashboard' })],
    ['payments', { range: 'today' }, (r) => ({ label: 'आज रसीदें', value: r.tiles[0].value, link: '/received-payments' })],
    ['jobcard', { range: 'today' }, (r) => ({ label: 'आज सर्विस बिल', value: r.tiles[0].value, link: '/job-cards' })],
    ['servicedue', { range: 'week' }, (r) => ({ label: '7 दिन में सर्विस', value: r.tiles[0].value, link: '/reminders' })],
    ['pending', { range: 'all' }, (r) => ({ label: 'कुल बाक़ी', value: r.tiles[1].value, link: '/payments' })],
    ['enquiry', { range: 'today' }, (r) => ({ label: 'आज इंक्वायरी', value: r.tiles[0].value, link: '/visitors' })],
    ['reminders', { range: 'today' }, (r) => ({ label: 'आज रिमाइंडर', value: r.tiles[0].value, link: '/reminders' })],
    ['rto', { range: 'all' }, (r) => ({ label: 'RTO बाक़ी', value: r.tiles[0].value, link: '/rto' })],
    // नीचे वाले सिर्फ़ पूछने पर — login पॉप-अप (/brief) में नहीं, ताकि app तेज़ खुले
    ...(p0.brief ? [] : [
      ...(['owner', 'manager'].includes(req.tier) ? [['staff', { range: 'today' }, (r) => ({ label: 'आज हाज़िरी', value: `${r.tiles[0].value}/${r.tiles[3]?.value ?? '—'}`, link: r.link })]] : []),
      ...(req.tier === 'owner' ? [['salary', { range: 'month' }, (r) => ({ label: 'वेतन/किराया देना', value: r.tiles[0].value, link: '/salary-management' })]] : []),
      ['parts', { range: 'month' }, (r) => ({ label: 'ख़त्म पार्ट्स', value: r.tiles[1].value, link: '/parts' })],
    ]),
  ].filter(([t]) => req.allowed.includes(t));
  const tiles = [];
  for (const [t, p, pick] of plan) {
    const key = `r:${req.tier}:${PRIVATE_TYPES.has(t) ? req.user.uid : '-'}:${t}:${p.range}:::::`;
    let r = C.cacheGet(key);
    if (r === undefined) { r = await REPORTS[t](req, { type: t, ...p, status: '', model: '', color: '', q: '', no: '' }); C.cacheSet(key, r, PUBLIC_REPORT_MS); }
    tiles.push(pick(r));
  }
  return {
    type: 'summary', title: '📊 आज का हाल',
    say: tiles.slice(0, 3).map(t => `${t.label} ${t.value}`).join(', ') + '।',
    tiles, rows: [], total: 0, link: '/dashboard',
  };
};

// ════════════════════════════════════════════════════════════════════════════
// 📋 रोज़ का पॉप-अप (DailyBrief) — ऐप खुलते ही
//   स्टाफ़: हाज़िरी → आज का काम (मालिक ने जो दिया) → फ़ीडबैक
//   मालिक: आज का हाल · हाज़िरी · स्टाफ़ का फ़ीडबैक · स्टाफ़ के बाक़ी काम · स्टॉक
// कोई नई collection नहीं — काम/फ़ीडबैक Reminder में ही (followUps + type:'feedback').
// ════════════════════════════════════════════════════════════════════════════
const NOBODY = ['', 'undefined', 'null'];
const myIds = (u) => [String(u.staffId), u.uid, `staff-${u.staffId}`].filter(x => x && x !== 'undefined' && x !== 'null');

function taskOut(r, today) {
  const d = r.dueDate ? String(r.dueDate).slice(0, 10) : '';
  const last = (r.followUps || []).slice(-1)[0] || null;
  return {
    id: String(r._id), title: r.title || '📌 काम', notes: r.notes || '', customerName: r.customerName || '',
    phone: phone10(r.phone), vehicle: r.vehicle || '', priority: r.priority || 'normal',
    due: d, overdue: !!(d && d < today), from: r.createdBy || '', to: r.assignedToName || '',
    lastUpdate: last ? { at: last.date, text: last.notes, by: last.calledBy } : null,
  };
}

router.get('/brief', limit('brief', 20, 60 * 1000), wrap(async (req, res) => {
  const today = C.isoDay(Date.now());
  const u = req.user;

  if (req.tier !== 'owner') {
    // ── स्टाफ़ ───────────────────────────────────────────────────────────────
    const ids = myIds(u);
    const [att, tasks, upcoming, mine] = await Promise.all([
      Attendance.findOne({ staffId: String(u.staffId), date: today }).select('checkInTime checkOutTime isLate status date').lean(),
      Reminder.find({
        status: 'pending', type: { $ne: 'feedback' },
        $and: [
          { $or: [{ assignedTo: { $in: ids } }, { assignedTo: { $in: NOBODY } }, { assignedTo: { $exists: false } }] },
          { $or: [{ dueDate: { $lte: today } }, { dueDate: '' }, { dueDate: { $exists: false } }] },
        ],
      }).select('title notes customerName phone vehicle priority dueDate createdBy assignedToName followUps snoozeUntil').sort({ dueDate: 1 }).limit(40).lean(),
      Reminder.countDocuments({ status: 'pending', type: { $ne: 'feedback' }, assignedTo: { $in: ids }, dueDate: { $gt: today, $lte: C.isoDay(Date.now() + 3 * DAY) } }),
      Reminder.countDocuments({ type: 'feedback', createdBy: u.name, dueDate: today }),
    ]);
    const list = tasks.filter(t => !(t.snoozeUntil && String(t.snoozeUntil) > today)).map(t => taskOut(t, today));
    // अपना काम पहले, फिर "सबके लिए"
    const own = new Set(tasks.filter(t => ids.includes(String(t.assignedTo))).map(t => String(t._id)));
    list.sort((a, b) => (own.has(b.id) - own.has(a.id)) || (b.overdue - a.overdue));
    list.forEach(t => { t.mine = own.has(t.id); });
    // 🆕 SOP — आज की दैनिक रिपोर्ट भरी या नहीं (पॉप-अप में याद दिलाने के लिए)
    const sopRep = await mongoose.models.SopEntry?.findOne({ kind: 'report', date: today, staffId: String(u.staffId) })
      .select('status formKey data.checks').lean().catch(() => null);
    const sopRole = await require('./sop').roleOfStaff(u.staffId).catch(() => '');
    const leave = await require('./leaves').forBrief(u).catch(() => null);      // 🆕 🌴 मेरी छुट्टी; मैनेजर को मंज़ूरी बाक़ी
    // 🆕 👋 "आज आपके लिए" — पद के हिसाब से (utils/popup.js); मालिक ⚙️ सेटिंग्स से बदल सकते हैं
    const isMgr = req.tier === 'manager' || await require('./leaves').isManager(u.staffId).catch(() => false);
    const mine2 = await require('../utils/popup').cardsFor(u, sopRole, isMgr).catch(e => { console.error('[popup]', e.message); return { cards: [], notice: '' }; });
    return res.json({
      role: 'staff', tier: req.tier, name: u.name, staffId: u.staffId, today,
      attendance: att ? { in: att.checkInTime, out: att.checkOutTime, late: !!att.isLate, status: att.status } : null,
      tasks: list, upcoming, reportSent: mine > 0,
      sop: sopRep ? { status: sopRep.status, formKey: sopRep.formKey, checks: Object.values(sopRep.data?.checks || {}).filter(Boolean).length } : null,
      sopRole, cards: mine2.cards, notice: mine2.notice, leave,
    });
  }

  // ── मालिक ─────────────────────────────────────────────────────────────────
  const S = Staff();
  const [summary, staff, att, reports, updates, staffTasks, stock] = await Promise.all([
    (async () => { const k = `r:owner:${u.uid}:summary-brief`; let r = C.cacheGet(k); if (r === undefined) { r = await REPORTS.summary(req, { type: 'summary', range: 'today', brief: true }); C.cacheSet(k, r, PUBLIC_REPORT_MS); } return r; })(),
    S ? S.find({ active: { $ne: false } }).select('staffId name position').lean() : [],
    Attendance.find({ date: today }).select('staffId staffName checkInTime checkOutTime isLate status').lean(),
    Reminder.find({ type: 'feedback', status: 'pending' }).select('title notes createdBy dueDate createdAt').sort({ createdAt: -1 }).limit(20).lean(),
    Reminder.find({ 'followUps.date': { $gte: new Date(C.istDay(Date.now())).toISOString() } }).select('title assignedToName followUps status').limit(60).lean(),
    Reminder.find({ status: 'pending', type: { $ne: 'feedback' }, assignedTo: { $nin: [...NOBODY, 'admin-1'], $exists: true }, dueDate: { $lte: today } })
      .select('title assignedTo assignedToName dueDate priority').sort({ dueDate: 1 }).limit(60).lean(),
    modelStock().catch(() => null),
  ]);
  const leave = await require('./leaves').forBrief(u).catch(() => null);          // 🆕 🌴
  const offIds = new Set((leave?.offToday || []).map(l => String(l.staffId)));
  const seen = new Set(att.filter(a => a.checkInTime).map(a => String(a.staffId)));
  const present = att.filter(a => a.checkInTime).map(a => ({ name: a.staffName || a.staffId, in: a.checkInTime, out: a.checkOutTime, late: !!a.isLate }));
  const absent = staff.filter(s => !seen.has(String(s.staffId ?? s._id))).map(s => ({ name: s.name, position: s.position || '', leave: offIds.has(String(s.staffId ?? s._id)) }));
  const since = new Date(C.istDay(Date.now())).toISOString();
  const taskUpdates = [];
  for (const r of updates) for (const f of (r.followUps || [])) {
    if (String(f.date || '') >= since) taskUpdates.push({ id: String(r._id), title: r.title, by: f.calledBy || r.assignedToName || '', text: f.notes || '', at: f.date, done: r.status === 'completed' });
  }
  taskUpdates.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const byPerson = {};
  for (const t of staffTasks) {
    const k = t.assignedToName || t.assignedTo;
    (byPerson[k] = byPerson[k] || { name: k, count: 0, overdue: 0, items: [] }).count++;
    if (t.dueDate && t.dueDate < today) byPerson[k].overdue++;
    if (byPerson[k].items.length < 4) byPerson[k].items.push({ title: t.title, due: t.dueDate, overdue: !!(t.dueDate && t.dueDate < today) });
  }
  res.json({
    role: 'owner', tier: 'owner', name: u.name, today,
    tiles: summary.tiles || [],
    attendance: { present, absent },
    reports: reports.map(r => ({ id: String(r._id), by: r.createdBy || '', text: r.notes || '', at: r.createdAt })),
    taskUpdates: taskUpdates.slice(0, 30),
    staffTasks: Object.values(byPerson),
    staff: staff.map(s => ({ id: String(s.staffId ?? s._id), name: s.name, position: s.position || '' })),
    stock: stock ? { inStock: stock.totals.inStock, aged: stock.models.filter(m => m.inStock && m.ageDays > 60).reduce((t, m) => t + m.inStock, 0) } : null,
    // 🆕 SOP — आज कितनी दैनिक रिपोर्ट जमा हुईं
    sop: await require('./sop').todayCount().catch(() => null),
    remind: await RD.brief().catch(() => null),                                // 🆕 🔔 सर्विस, बीमा, पैसे, parts
    // 🆕 🚗 RTO की याद (insurance + 3 दिन से रोज़; 7वें दिन के बाद पेनल्टी)
    rto: await require('./rto').dueList(20).catch(() => []),
    leave,
  });
}));

// ── POST /feedback — काम पर जवाब, या दिन की रिपोर्ट ───────────────────────────
//   { taskId, status:'done'|'doing'|'problem', note }   → उस काम में दर्ज (done = पूरा)
//   { note }                                             → मालिक के लिए रिपोर्ट (Reminder type:'feedback')
const FB_LABEL = { done: '✅ हो गया', doing: '⏳ चल रहा है', problem: '⚠️ दिक़्क़त' };
router.post('/feedback', limit('feedback', 30, 60 * 1000), wrap(async (req, res) => {
  const b = req.body || {};
  const note = String(b.note || '').trim().slice(0, 500);
  const u = req.user;
  const now = new Date().toISOString();
  if (b.taskId) {
    if (!mongoose.isValidObjectId(String(b.taskId))) return sendErr(res, 400, 'ग़लत काम');
    const st = FB_LABEL[b.status] ? b.status : 'doing';
    const t = await Reminder.findById(b.taskId).select('assignedTo status').lean();
    if (!t) return sendErr(res, 404, 'यह काम अब नहीं मिला।');
    // स्टाफ़ सिर्फ़ अपना या "सबके लिए" वाला काम अपडेट कर सकता है
    if (req.tier !== 'owner' && !(myIds(u).includes(String(t.assignedTo)) || NOBODY.includes(String(t.assignedTo ?? '')))) {
      return sendErr(res, 403, '🔒 यह काम आपको नहीं दिया गया।');
    }
    const set = st === 'done' ? { status: 'completed', completedAt: now, completedBy: u.name } : {};
    await Reminder.updateOne({ _id: b.taskId }, { $push: { followUps: { date: now, notes: `${FB_LABEL[st]}${note ? ' — ' + note : ''}`, calledBy: u.name } }, ...(st === 'done' ? { $set: set } : {}) });
    return res.json({ ok: true, status: st });
  }
  if (!note) return sendErr(res, 400, 'कुछ लिखें।');
  const r = await Reminder.create({
    title: `📝 ${u.name} की रिपोर्ट`, notes: note, type: 'feedback', priority: 'normal',
    dueDate: C.isoDay(Date.now()), assignedTo: 'admin-1', assignedToName: 'मालिक', createdBy: u.name, status: 'pending',
  });
  res.json({ ok: true, id: String(r._id) });
}));

// ════════════════════════════════════════════════════════════════════════════
// वैकल्पिक AI (सिर्फ़ ANTHROPIC_API_KEY हो तो)
//   • सिर्फ़ सवाल का पाठ जाता है (नंबर/ईमेल/PAN हटाकर). कोई ग्राहक डेटा नहीं.
//   • AI से सिर्फ़ JSON के तय मान लिए जाते हैं — उसका लिखा पाठ कभी नहीं दिखता.
// ════════════════════════════════════════════════════════════════════════════
const GUIDE_KEYS = ['new-sale', 'service-entry', 'parts-entry', 'acc-entry', 'vehicle-stock', 'customers', 'jobcard', 'payment-tracker', 'receipt', 'documents', 'reminders', 'enquiry', 'quotation',
  'price-list', 'attendance', 'incentive-penalty', 'salary', 'pnl', 'chat', 'parts', 'pickup', 'login-pin', 'offline',
  'sop', 'import-center', 'invoices', 'attendance-dashboard', 'rto', 'salary-slip', 'salary-structure', 'rent', 'notifications', 'my-salary', 'leave', 'expenses', 'birthday', 'meeting', 'surana', 'ew', 'messages', 'followup'];

async function callClaude(system, user, max = 200) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return null;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 20000);
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', signal: ctrl.signal,
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: process.env.ASSISTANT_MODEL || 'claude-haiku-5-5',
        max_tokens: max, temperature: max > 200 ? 0.8 : 0, system,
        messages: [{ role: 'user', content: user }],
      }),
    });
    if (!r.ok) return null;
    const j = await r.json();
    const text = (j.content || []).map(c => c.text || '').join('');
    const m = text.match(/\{[\s\S]*\}/);
    return m ? JSON.parse(m[0]) : null;
  } catch { return null; } finally { clearTimeout(t); }
}

const UNDERSTAND_SYS = `You classify questions from staff of a Honda two-wheeler showroom app (Hindi, Hinglish or English).
Reply with ONLY one JSON object, no other text:
{"action":"report|lookup|guide|unknown","type":"<report type or empty>","range":"today|yesterday|tomorrow|week|nextweek|lastweek|month|lastmonth|all|","name":"<person name or empty>","intents":[...],"guide":"<guide key or empty>"}
report types: ${C.ALL_TYPES.join(', ')}.
intents (for lookup): ${C.AI_INTENTS.join(', ')}.
guide keys (for how-to questions): ${GUIDE_KEYS.join(', ')}.
For type "parts" put the spare part name in English in "name" (e.g. "brake shoe"). "bills" = invoices (vehicle / parts). "sop" = daily staff report. "salary" also covers rent.
"report" = whole-business list/count/total. "lookup" = one named customer. "guide" = how to use the app.`;

router.post('/understand', limit('ai', 40, 60 * 60 * 1000), wrap(async (req, res) => {
  if (!process.env.ANTHROPIC_API_KEY) return res.json({ ai: false });
  const q = C.scrub(req.body?.q);
  if (!q.trim()) return res.json({ ai: true, result: null });
  const raw = await callClaude(UNDERSTAND_SYS, q);
  const result = C.cleanAi(raw, GUIDE_KEYS);
  if (result && result.action === 'report' && result.type && !req.allowed.includes(result.type)) result.locked = true;
  res.json({ ai: true, result });
}));

router.post('/ask', limit('ai', 40, 60 * 60 * 1000), wrap(async (req, res) => {
  if (!process.env.ANTHROPIC_API_KEY) return res.json({ ai: false });
  const q = C.scrub(req.body?.q);
  const raw = await callClaude(UNDERSTAND_SYS + '\nThis is a how-to question: set action "guide" and the best guide key.', q);
  const result = C.cleanAi(raw, GUIDE_KEYS);
  res.json({ ai: true, guide: result?.guide || '' });
}));

module.exports = router;
router.callClaude = callClaude;      // 🆕 📨 संदेश लिखवाना (routes/msg.js) — सिर्फ़ विषय जाता है, ग्राहक का data नहीं
// 🆕 Dashboard (utils/homeData.js) इन्हीं से गिनता है — ताकि सहायक और Dashboard में कभी अलग आँकड़ा न आए
RD.also.push(() => { C.cacheDrop('r:'); C.cacheDrop('live-rem'); });      // कुछ भी सेव हुआ → सहायक भी उसी पल ताज़ा
Object.assign(module.exports, { REPORTS, pendingOf, billDay, pnlNums, attLine, isMe });
