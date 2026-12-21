// ════════════════════════════════════════════════════════════════════════════
// routes/assistant.js — 🆕 "कुछ भी मदद" सहायक के सारे endpoints
// server.js:  app.use('/api/assistant', require('./routes/assistant'));
// ════════════════════════════════════════════════════════════════════════════
//   POST /session     staff PIN / मालिक password सर्वर पर जाँचकर token
//   GET  /access      इस व्यक्ति की tier और दिखने वाली रिपोर्टें
//   GET  /lookup      ?q=नाम/अंक/गाड़ी नंबर &intents=vehicle,due…  या ?pick=kind:id
//   GET  /media/:id   ?kind=photo|signature|doc — सिर्फ़ वही एक फ़ाइल (VpDocument id)
//   GET  /report      ?type=&range=&status=&model=&color=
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

const Customer       = require('../models/Customer');
const PaymentTracker = require('../models/PaymentTracker');
const PaymentReceipt = require('../models/PaymentReceipt');
const Invoice        = require('../models/Invoice');
const PnlMonth       = require('../models/PnlMonth');
const Reminder       = require('../models/Reminder');
const Attendance     = require('../models/Attendance');
const StaffIncentive = require('../models/StaffIncentive');
const StaffPenalty   = require('../models/StaffPenalty');
const SalaryPayment  = require('../models/SalaryPayment');
const VpDocument     = require('../models/VpDocument');
const Visitor        = require('../models/Visitor');
const Part           = require('../models/Part');
const { syncStockWithSales, modelStock, modelOf } = require('./vehicleStock');

// ये तीन models दूसरे route files में बनते हैं — ज़रूरत पड़ने पर ही उठाओ
const ServiceData = () => mongoose.models.ServiceData || null;
const Staff       = () => mongoose.models.Staff || null;
const OldBike     = () => mongoose.models.OldBike || null;

const { DAY, rs, fmtD, parseD, daysFrom, dueText, maskPhone, phone10, last, escRe } = C;
const LIST_MAX = 300;                               // सूची में सर्वर से अधिकतम
const PUBLIC_REPORT_MS = 30 * 1000;                 // साधारण रिपोर्ट cache
const PRIVATE_REPORT_MS = 5 * 60 * 1000;            // मुनाफ़ा / P&L / वेतन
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

  if (b.mode === 'admin') {
    const pw = process.env.ASSISTANT_OWNER_PASSWORD;
    if (!pw) return sendErr(res, 503, 'मालिक वाली पहचान अभी चालू नहीं — Render में ASSISTANT_OWNER_PASSWORD डालें।');
    if (!C.safeEqual(b.password || '', pw)) return sendErr(res, 403, '❌ password ग़लत है।');
    const user = { uid: 'admin-1', name: 'मालिक', role: 'admin', position: 'Owner', staffId: null };
    return res.json({ token: C.signToken(user), tier: 'owner', name: user.name, allowed: C.ALLOWED.owner });
  }

  const S = Staff();
  if (!S) return sendErr(res, 503, 'स्टाफ़ सूची अभी नहीं खुली — थोड़ी देर बाद।');
  const q = staffIdQuery(b.staffId);
  if (!q) return sendErr(res, 400, 'अपना नाम चुनें।');
  const s = await S.findOne(q).select('staffId name position pin active').lean();
  if (!s || s.active === false) return sendErr(res, 403, 'आपका नाम स्टाफ़ सूची में नहीं मिला।');
  if (!C.safeEqual(String(b.pin || ''), String(s.pin || '1234'))) return sendErr(res, 403, '❌ PIN ग़लत है।');
  const user = { uid: `staff-${s.staffId ?? s._id}`, name: s.name, role: 'staff', position: s.position || '', staffId: s.staffId ?? String(s._id) };
  const tier = C.tierOf(user);
  res.json({ token: C.signToken(user), tier, name: s.name, allowed: C.ALLOWED[tier] });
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
      ['तरीका', (c.financerName || c.financeCompany) ? `फ़ाइनेंस (${c.financerName || c.financeCompany})` : (cust ? 'कैश' : '—')],
    ];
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
    const ns = C.nextService(sd);
    if (ns) lines.push(['अगली सर्विस', `${ns.label} · ${fmtD(ns.due)} (${dueText(ns.dr)})`]);
    const ls = C.lastServiceDate(sd);
    if (ls !== null) lines.push(['पिछली सर्विस', fmtD(ls)]);
    const invQ = regKey(reg).length >= 6 ? { regNo: regRegex(reg) } : (ph10 ? { customerPhone: new RegExp(ph10 + '$') } : null);
    if (invQ) {
      const inv = await Invoice.findOne(invQ).sort({ createdAt: -1 })
        .select('invoiceNumber invoiceDate serviceType serviceKm totals.totalAmount createdAt').lean();
      if (inv) lines.push(['आख़िरी जॉब कार्ड', `${inv.invoiceNumber || '—'} · ${fmtD(parseD(inv.invoiceDate) ?? C.istDay(new Date(inv.createdAt).getTime()))} · ${rs(inv.totals?.totalAmount)}${inv.serviceType ? ` · ${inv.serviceType}` : ''}`]);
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
    const dl = C.rtoPending(sd);
    const lines = sd?.rtoDoneDate ? [['RTO', `हो गया ✅ (${fmtD(parseD(sd.rtoDoneDate))})`]]
      : dl !== null ? [['RTO बाक़ी', `deadline ${fmtD(dl)} (${dueText(daysFrom(dl))})`]]
      : [['RTO', 'जानकारी दर्ज नहीं']];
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
  const custIntents = intents.filter(i => i !== 'salary');
  if (custIntents.length && !custIntents.some(i => parts.includes(i))) return sendErr(res, 403, '🔒 यह जानकारी आपकी भूमिका में नहीं है।');

  // वेतन — ग्राहक नहीं, स्टाफ़
  if (intents.includes('salary')) return res.json(await salaryLookup(req, String(req.query.q || '')));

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
  if (!list.length) return res.json({ status: 'none', say: 'नहीं मिला — मोबाइल या गाड़ी नंबर के आख़िरी 4 अंक बोलकर देखें।' });
  if (list.length > 1) {
    return res.json({ status: 'many', say: `${list.length} मिले — कौन से?`, options: list.map(optionOf) });
  }
  const card = await buildCard(list[0].kind, String(list[0].doc._id), intents, req.tier);
  if (!card) return res.json({ status: 'none', say: 'नहीं मिला।' });
  if (card.locked) return sendErr(res, 403, '🔒 यह जानकारी आपकी भूमिका में नहीं है।');
  res.json({ status: 'one', card, say: card.say });
}));

// ── "राजू की सैलरी स्लिप" ─────────────────────────────────────────────────────
async function salaryLookup(req, q) {
  const S = Staff();
  const own = req.user.role === 'staff' ? req.user.staffId : null;
  if (req.tier !== 'owner') {
    // अपनी स्लिप ख़ुद देख सकता है; दूसरे की नहीं
    if (q && C.nameScore(q, req.user.name) === 0) return { status: 'locked', say: '🔒 दूसरों का वेतन आपकी भूमिका में नहीं है।' };
    return { status: 'report', report: await salaryReport(req, { range: 'month' }, own) };
  }
  if (!S) return { status: 'none', say: 'स्टाफ़ सूची नहीं खुली।' };
  const staff = (await S.find({ active: { $ne: false } }).select('staffId name position').lean()).filter(s => C.nameScore(q, s.name) > 0);
  if (!staff.length) return { status: 'none', say: 'इस नाम का स्टाफ़ नहीं मिला।' };
  if (staff.length > 1) return { status: 'none', say: `${staff.map(s => s.name).join(', ')} — पूरा नाम बोलें।` };
  return { status: 'report', report: await salaryReport(req, { range: 'month' }, staff[0].staffId ?? String(staff[0]._id), staff[0].name) };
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
const PRIVATE_TYPES = new Set(['profit', 'salary', 'reminders', 'summary']);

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
  };
  const isPrivate = PRIVATE_TYPES.has(type) || (type === 'salary' && req.tier !== 'owner');
  const key = `r:${req.tier}:${isPrivate ? req.user.uid : '-'}:${type}:${p.range}:${p.status}:${p.model}:${p.color}`;
  let out = C.cacheGet(key);
  if (out === undefined) {
    out = await REPORTS[type](req, p);
    C.cacheSet(key, out, type === 'profit' || type === 'salary' ? PRIVATE_REPORT_MS : PUBLIC_REPORT_MS);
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
    const isFin = !!(c.financerName || c.financeCompany);
    isFin ? fin++ : cash++;
    rows.push(row({ name: custName(c), sub: `${m}${c.vehicleColor || c.color ? ' · ' + (c.vehicleColor || c.color) : ''} · ${fmtD(d)} · ${isFin ? 'फ़ाइनेंस' : 'कैश'}`,
      phone: phone10(c.phone), phoneMasked: maskPhone(c.phone), pick: pickOf('cust', c), _d: d }));
  }
  rows.sort((a, z) => z._d - a._d); rows.forEach(r => delete r._d);
  const n = rows.length;
  const models = Object.entries(byModel).sort((a, z) => z[1] - a[1]).slice(0, 6);
  return {
    type: 'sales', title: `🏍️ ${b.label} गाड़ी बिक्री${p.model ? ` — ${p.model}` : ''}`,
    say: `${b.label} ${n} गाड़ियाँ बिकीं${n ? ` — ${cash} कैश, ${fin} फ़ाइनेंस` : ''}।`,
    tiles: [{ label: 'कुल', value: n, link: '/veh-dashboard' }, { label: 'कैश', value: cash }, { label: 'फ़ाइनेंस', value: fin },
      ...models.map(([m, k]) => ({ label: m, value: k }))],
    ...listOut(rows), link: '/customers',
  };
};

// 📦 स्टॉक — नई गाड़ियाँ मॉडल-वार (Challan − बिक्री) + रंग (STOCK sheet) + पुरानी गाड़ियाँ + पार्ट्स
REPORTS.stock = async (req, p) => {
  const OB = OldBike();
  await syncStockWithSales().catch(() => {});
  const [ms, old, parts] = await Promise.all([
    modelStock(),
    OB ? OB.find({ $or: [{ status: 'Available' }, { status: { $exists: false } }, { status: '' }] }).select('veh mdl regNo color year exchangeDate').limit(500).lean() : [],
    p.model ? [] : Part.find({}).select('partName partNumber stock quantity minStock').lean(),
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
  const qty = (x) => Number(x.stock ?? x.quantity ?? 0);
  const low = parts.filter(x => qty(x) <= Number(x.minStock || 0));
  rows = [...rows, ...oldRows, ...low.slice(0, 100).map(x => row({ name: `📦 ${x.partName || x.partNumber}`, sub: x.partNumber || '', right: `${qty(x)} बचे`, link: '/parts' }))];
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

// 🎫 जॉब कार्ड / सर्विस बिल — Invoice
REPORTS.jobcard = async (req, p) => {
  const b = C.rangeBounds(p.range || 'today', 'jobcard');
  const q = { invoiceType: { $nin: ['sales', 'vehicle'] } };
  if (b.from !== null) q.createdAt = { $gte: new Date(b.from - 3 * DAY), $lt: new Date(b.to + 3 * DAY) };  // पहली छँटाई
  const docs = await Invoice.find(q).select('invoiceNumber customerName customerPhone vehicle regNo invoiceDate serviceType totals.totalAmount createdAt').sort({ createdAt: -1 }).limit(3000).lean();
  const rows = [];
  let sum = 0;
  for (const d of docs) {
    const dt = parseD(d.invoiceDate) ?? C.istDay(new Date(d.createdAt).getTime());
    if (!C.inRange(dt, b)) continue;
    sum += Number(d.totals?.totalAmount || 0);
    rows.push(row({ name: d.customerName || '—', sub: [d.vehicle, d.regNo, d.serviceType, fmtD(dt)].filter(Boolean).join(' · '),
      right: rs(d.totals?.totalAmount), phone: phone10(d.customerPhone), phoneMasked: maskPhone(d.customerPhone), link: '/job-cards' }));
  }
  const out = {
    type: 'jobcard', title: `🎫 ${b.label} जॉब कार्ड / सर्विस बिल`,
    say: `${b.label} ${rows.length} सर्विस बिल बने, कुल ${rs(sum)}।`,
    tiles: [{ label: 'बिल', value: rows.length, link: '/job-cards' }, { label: 'कुल रक़म', value: rs(sum) }],
    ...listOut(rows), link: '/job-cards',
  };
  if (p.status === 'open') out.note = 'ऐप में जॉब कार्ड "खुला/बंद" या मैकेनिक दर्ज नहीं होता — सिर्फ़ बने हुए बिल दिखते हैं।';
  return out;
};

// 🔧 सर्विस ड्यू — ServiceData (Reminders पन्ने वाले नियम)
async function allServiceData() {
  const SD = ServiceData();
  if (!SD) return [];
  return SD.find({}).select(SD_FIELDS).lean();
}
REPORTS.servicedue = async (req, p) => {
  const b = C.rangeBounds(p.range || 'week', 'servicedue');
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

// 🪪 RTO / RC बाक़ी — ServiceData
REPORTS.rto = async (req, p) => {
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
REPORTS.pending = async (req, p) => {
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
  rows.sort((a, z) => z._v - a._v); rows.forEach(r => delete r._v);
  const lbl = p.status === 'defaulted' ? 'डिफ़ॉल्टर' : ranged ? `${b.label} देय` : 'बाक़ी पैसा';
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
  const docs = await VpDocument.find({}).select('folder customerName customerPhone docType').lean();
  const folders = new Map();
  for (const d of docs) {
    const k = d.folder || `${d.customerName}|${phone10(d.customerPhone)}`;
    const f = folders.get(k) || { name: d.customerName || '—', phone: d.customerPhone || '', types: new Set() };
    f.types.add(d.docType); folders.set(k, f);
  }
  const all = [...folders.values()];
  const incomplete = all.map(f => ({ ...f, miss: INSURANCE_KEYS.filter(k => !f.types.has(k)) })).filter(f => f.miss.length);
  const label = { vp_tax_invoice: 'VP बिल', aadhar: 'आधार', pan: 'PAN', chassis_trace: 'Chassis Trace' };
  const rows = incomplete.map(f => row({ name: f.name, sub: `बाक़ी: ${f.miss.map(k => label[k]).join(', ')}`, right: `${f.types.size} काग़ज़`,
    phone: phone10(f.phone), phoneMasked: maskPhone(f.phone), link: '/documents' }));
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
  // हाज़िरी
  const day = C.isoDay(p.range === 'yesterday' ? Date.now() - DAY : Date.now());
  const S = Staff();
  const [att, staff] = await Promise.all([
    Attendance.find({ date: day }).select('staffId staffName checkInTime checkOutTime status isLate').lean(),
    S ? S.find({ active: { $ne: false } }).select('staffId name position').lean() : [],
  ]);
  const present = att.filter(a => a.status !== 'Absent' && a.status !== 'Leave');
  const ids = new Set(present.map(a => String(a.staffId)));
  const absent = staff.filter(s => !ids.has(String(s.staffId ?? s._id)));
  const rows = [
    ...present.map(a => row({ name: `✅ ${a.staffName || a.staffId}`, sub: `आए ${a.checkInTime || '—'}${a.checkOutTime ? ` · गए ${a.checkOutTime}` : ''}`, right: a.isLate ? 'देर ⚠️' : a.status || '' })),
    ...absent.map(s => row({ name: `❌ ${s.name}`, sub: s.position || '', right: 'हाज़िरी नहीं' })),
  ];
  return {
    type: 'staff', title: `🕘 हाज़िरी — ${fmtD(parseD(day))}`,
    say: `${present.length} स्टाफ़ आए, ${absent.length} की हाज़िरी नहीं लगी${present.filter(a => a.isLate).length ? `, ${present.filter(a => a.isLate).length} देर से` : ''}।`,
    tiles: [{ label: 'आए', value: present.length, link: '/staff-management' }, { label: 'हाज़िरी नहीं', value: absent.length }, { label: 'देर से', value: present.filter(a => a.isLate).length }],
    rows, total: rows.length, link: '/staff-management',
  };
};

// 💵 वेतन — मालिक: सबका; बाक़ी: सिर्फ़ अपना
async function salaryReport(req, p, onlyStaffId = null, onlyName = '') {
  const { y, m } = C.istParts();
  const mm = p.range === 'lastmonth' ? (m === 1 ? 12 : m - 1) : m;
  const yy = p.range === 'lastmonth' && m === 1 ? y - 1 : y;
  const own = req.tier !== 'owner' ? req.user.staffId : onlyStaffId;
  const q = { forMonth: mm, forYear: yy, cancelled: { $ne: true } };
  if (own !== null && own !== undefined) q.staffId = String(own);
  const pays = await SalaryPayment.find(q).select('staffId staffName type amount paymentDate paymentMode').lean();
  const by = {};
  pays.forEach(x => {
    const k = x.staffName || x.staffId;
    const e = by[k] || (by[k] = { name: k, salary: 0, advance: 0, other: 0 });
    if (x.type === 'salary') e.salary += x.amount; else if (x.type === 'advance') e.advance += x.amount; else e.other += x.amount;
  });
  const total = pays.reduce((s, x) => s + (x.type === 'deduction' ? -x.amount : x.amount), 0);
  const rows = Object.values(by).map(e => row({ name: e.name, sub: `वेतन ${rs(e.salary)} · एडवांस ${rs(e.advance)}${e.other ? ` · अन्य ${rs(e.other)}` : ''}`,
    right: rs(e.salary + e.advance + e.other), link: req.tier === 'owner' ? '/salary-management' : '/staff-management' }));
  const who = req.tier !== 'owner' ? 'आपका' : onlyName ? `${onlyName} का` : 'कुल';
  return {
    type: 'salary', title: `💵 ${who} वेतन — ${mm}/${yy}`,
    say: `${mm}/${yy} में ${who} ${rs(total)} वेतन/एडवांस दिया गया।`,
    tiles: [{ label: 'दिया गया', value: rs(total) }, { label: 'भुगतान', value: pays.length }],
    note: req.tier === 'owner' ? 'सैलरी स्लिप PDF — Salary पन्ने पर उस भुगतान का बटन दबाएँ।' : 'अपनी सैलरी स्लिप Staff पन्ने में अपने login से देखें।',
    rows, total: rows.length, link: req.tier === 'owner' ? '/salary-management' : '/staff-management',
  };
}
REPORTS.salary = (req, p) => salaryReport(req, p);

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
  const rows = await PnlMonth.find({ key: { $ne: '_meta' } }).select('m y veh fin cash access rto ins service ew gift accesory rent other parts pft').lean();
  const ord = (r) => r.y * 12 + MON.indexOf(r.m);
  rows.sort((a, z) => ord(a) - ord(z));
  const { y, m } = C.istParts();
  const want = p.range === 'lastmonth' ? (y * 12 + m - 2) : (y * 12 + m - 1);
  let cur = rows.find(r => ord(r) === want);
  let note = 'अनुमानित — पक्का हिसाब CA से मिलाएँ। (P&L में Access = गाड़ी बिक्री का मुनाफ़ा, कमाई में जोड़ा है)';
  if (!cur && rows.length) { cur = rows[rows.length - 1]; note = `इस महीने का P&L अभी import नहीं हुआ — आख़िरी (${cur.m} ${cur.y}) दिखा रहे हैं। ` + note; }
  if (!cur) return { type: 'profit', title: '💹 मुनाफ़ा', say: 'P&L का कोई महीना अभी दर्ज नहीं — Dashboard के Profit टैब में Excel import करें।', tiles: [], rows: [], total: 0, link: '/dashboard?tab=profit' };
  const prev = rows.find(r => ord(r) === ord(cur) - 1);
  const a = pnlNums(cur), b = pnlNums(prev);
  const diff = b ? a.pft - b.pft : null;
  const ytd = p.range === 'all' ? rows.reduce((s, r) => s + pnlNums(r).pft, 0) : null;
  return {
    type: 'profit', title: `💹 मुनाफ़ा — ${a.label}`,
    say: `${a.label} में शुद्ध मुनाफ़ा ${rs(a.pft)}${diff !== null ? `, पिछले महीने से ${diff >= 0 ? rs(diff) + ' ज़्यादा' : rs(-diff) + ' कम'}` : ''}।`,
    tiles: [
      { label: 'कुल कमाई', value: rs(a.inc), link: '/dashboard?tab=profit' }, { label: 'ख़र्च', value: rs(a.exp) },
      { label: 'शुद्ध मुनाफ़ा', value: rs(a.pft) }, { label: 'गाड़ियाँ', value: a.veh },
      ...(b ? [{ label: `पिछला (${b.label})`, value: rs(b.pft) }] : []),
      ...(ytd !== null ? [{ label: 'अब तक कुल', value: rs(ytd) }] : []),
    ],
    note, rows: [], total: 0, link: '/dashboard?tab=profit',
  };
};

// 🔔 रिमाइंडर — हर व्यक्ति अपने (मालिक को सब)
REPORTS.reminders = async (req, p) => {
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
    tiles: [{ label: 'रिमाइंडर', value: rows.length, link: '/reminders' }, { label: 'बीते', value: overdue }],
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
    tiles: [{ label: 'बिक्री ग्राहक', value: c, link: '/customers' }, { label: 'सर्विस रिकॉर्ड', value: s, link: '/service-customers' }, { label: 'इंक्वायरी (कुल)', value: v, link: '/visitors' }],
    rows: [], total: 0, link: '/customers',
  };
};

// 📊 आज का हाल — सिर्फ़ भूमिका वाली गिनतियाँ
REPORTS.summary = async (req) => {
  const plan = [
    ['sales', { range: 'today' }, (r) => ({ label: 'आज बिक्री', value: r.tiles[0].value, link: '/veh-dashboard' })],
    ['payments', { range: 'today' }, (r) => ({ label: 'आज रसीदें', value: r.tiles[0].value, link: '/received-payments' })],
    ['jobcard', { range: 'today' }, (r) => ({ label: 'आज सर्विस बिल', value: r.tiles[0].value, link: '/job-cards' })],
    ['servicedue', { range: 'week' }, (r) => ({ label: '7 दिन में सर्विस', value: r.tiles[0].value, link: '/reminders' })],
    ['pending', { range: 'all' }, (r) => ({ label: 'कुल बाक़ी', value: r.tiles[1].value, link: '/payments' })],
    ['enquiry', { range: 'today' }, (r) => ({ label: 'आज इंक्वायरी', value: r.tiles[0].value, link: '/visitors' })],
    ['reminders', { range: 'today' }, (r) => ({ label: 'आज रिमाइंडर', value: r.tiles[0].value, link: '/reminders' })],
  ].filter(([t]) => req.allowed.includes(t));
  const tiles = [];
  for (const [t, p, pick] of plan) {
    const key = `r:${req.tier}:${t === 'reminders' ? req.user.uid : '-'}:${t}:${p.range}:::`;
    let r = C.cacheGet(key);
    if (r === undefined) { r = await REPORTS[t](req, { type: t, ...p, status: '', model: '', color: '' }); C.cacheSet(key, r, PUBLIC_REPORT_MS); }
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
const utcDay = () => new Date().toISOString().slice(0, 10);              // attendance route इसी से तारीख़ लिखता है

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
  const days = [today, utcDay()];
  const u = req.user;

  if (req.tier !== 'owner') {
    // ── स्टाफ़ ───────────────────────────────────────────────────────────────
    const ids = myIds(u);
    const [att, tasks, upcoming, mine] = await Promise.all([
      Attendance.findOne({ staffId: String(u.staffId), date: { $in: days } }).select('checkInTime checkOutTime isLate status date').lean(),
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
    // 🆕 🚗 RTO की याद — सेल्स / रिसेप्शन / मैनेजर को (मैकेनिक को नहीं)
    const rto = (['sales', 'reception'].includes(sopRole) || req.tier === 'manager')
      ? await require('./rto').dueList(15).catch(() => []) : [];
    return res.json({
      role: 'staff', tier: req.tier, name: u.name, staffId: u.staffId, today,
      attendance: att ? { in: att.checkInTime, out: att.checkOutTime, late: !!att.isLate, status: att.status } : null,
      tasks: list, upcoming, reportSent: mine > 0,
      sop: sopRep ? { status: sopRep.status, formKey: sopRep.formKey, checks: Object.values(sopRep.data?.checks || {}).filter(Boolean).length } : null,
      sopRole, rto,
    });
  }

  // ── मालिक ─────────────────────────────────────────────────────────────────
  const S = Staff();
  const [summary, staff, att, reports, updates, staffTasks, stock] = await Promise.all([
    (async () => { const k = `r:owner:${u.uid}:summary:today:::`; let r = C.cacheGet(k); if (r === undefined) { r = await REPORTS.summary(req, { type: 'summary', range: 'today' }); C.cacheSet(k, r, PUBLIC_REPORT_MS); } return r; })(),
    S ? S.find({ active: { $ne: false } }).select('staffId name position').lean() : [],
    Attendance.find({ date: { $in: days } }).select('staffId staffName checkInTime checkOutTime isLate status').lean(),
    Reminder.find({ type: 'feedback', status: 'pending' }).select('title notes createdBy dueDate createdAt').sort({ createdAt: -1 }).limit(20).lean(),
    Reminder.find({ 'followUps.date': { $gte: new Date(C.istDay(Date.now())).toISOString() } }).select('title assignedToName followUps status').limit(60).lean(),
    Reminder.find({ status: 'pending', type: { $ne: 'feedback' }, assignedTo: { $nin: [...NOBODY, 'admin-1'], $exists: true }, dueDate: { $lte: today } })
      .select('title assignedTo assignedToName dueDate priority').sort({ dueDate: 1 }).limit(60).lean(),
    modelStock().catch(() => null),
  ]);
  const seen = new Set(att.filter(a => a.checkInTime).map(a => String(a.staffId)));
  const present = att.filter(a => a.checkInTime).map(a => ({ name: a.staffName || a.staffId, in: a.checkInTime, out: a.checkOutTime, late: !!a.isLate }));
  const absent = staff.filter(s => !seen.has(String(s.staffId ?? s._id))).map(s => ({ name: s.name, position: s.position || '' }));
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
    // 🆕 🚗 RTO की याद (insurance + 3 दिन से रोज़; 7वें दिन के बाद पेनल्टी)
    rto: await require('./rto').dueList(20).catch(() => []),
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
const GUIDE_KEYS = ['new-sale', 'vehicle-stock', 'customers', 'jobcard', 'payment-tracker', 'receipt', 'documents', 'reminders', 'enquiry', 'quotation',
  'price-list', 'attendance', 'incentive-penalty', 'salary', 'pnl', 'chat', 'parts', 'pickup', 'login-pin', 'offline'];

async function callClaude(system, user) {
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
        max_tokens: 200, temperature: 0, system,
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
