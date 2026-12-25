// ════════════════════════════════════════════════════════════════════════════
// utils/perms.js — 🔐 स्टाफ़ में किसको क्या दिखे 🆕
// ════════════════════════════════════════════════════════════════════════════
// हर हिस्से की एक चाबी. कर्मचारी को वही हिस्से दिखते हैं जो:
//   1. मालिक ने उसी के नाम पर चुने (ShopSettings.perms.staff[id]), नहीं तो
//   2. मालिक ने उसके पद के लिए चुने (perms.roles[role]), नहीं तो
//   3. नीचे DEFAULT में पद के हिसाब से पहले से लगे हैं.
// ताला सर्वर पर है (utils/apiLock.js हर request पर block() पूछता है). पन्ने और मेनू (frontend utils/perms.js) इसी सूची से छिपते हैं.
// 👑 मुनाफ़ा, दूसरों का वेतन, ख़र्च, सुराना, हटाना और पुराना बदलना: हमेशा सिर्फ़ मालिक (apiLock का OWNER). वे इस सूची में हैं ही नहीं.
// ग्राहक का login इससे बिल्कुल अलग है (utils/custAuth.js): उसकी पहचान यहाँ के किसी पते पर नहीं चलती.
// ════════════════════════════════════════════════════════════════════════════
const mongoose = require('mongoose');
const C = require('./assistantCore');

/** चाबी → [निशान, नाम, क्या दिखेगा] */
const KEYS = {
  customers: ['👥', 'ग्राहक', 'नाम, मोबाइल, गाड़ी, ग्राहक का पूरा पन्ना, जन्मदिन'],
  sale:      ['🏍️', 'गाड़ी की बिक्री और स्टॉक', 'बिक्री का फ़ॉर्म, कौन सी गाड़ी खड़ी है'],
  service:   ['🔧', 'सर्विस और जॉब कार्ड', 'सर्विस का फ़ॉर्म, जॉब कार्ड, Pickup-Drop'],
  parts:     ['🔩', 'Parts और Accessories', 'stock, डिमांड, क्या मँगाना है, गाड़ी की तस्वीर से part code, entry का फ़ॉर्म'],
  money:     ['💳', 'बाक़ी पैसा और रसीदें', 'किससे कितना लेना है, पैसा जमा करना, रसीद'],
  legal:     ['🚗', 'RTO, बीमा और EW', 'किसका RTO या बीमा बाक़ी है'],
  enquiry:   ['👁️', 'इंक्वायरी और Quotation', 'showroom में कौन आया, किसे दाम दिए'],
  docs:      ['📂', 'ग्राहकों के काग़ज़', 'आधार, PAN, बिल की फ़ोटो (Document Wallet)'],
  msg:       ['📨', 'नंबर सूची और संदेश', 'सारे मोबाइल नंबर, एक-एक को संदेश भेजना'],
  capp:      ['📱', 'ग्राहक ऐप के संदेश', 'शिकायत, चैट, बुकिंग का जवाब देना, ऐप का link भेजना'],
  bills:     ['📄', 'bill डालना', 'Tax Invoice की PDF import करना और bill देखना'],
  team:      ['🗓️', 'साथियों की हाज़िरी का हिसाब', 'सबकी छुट्टी, देर और इंसेंटिव की सूची'],
};
const ALL = Object.keys(KEYS);
const ROLES = { manager: 'मैनेजर', sales: 'सेल्स', reception: 'रिसेप्शन / कॉलिंग', service: 'सर्विस मैनेजर', parts: 'पार्ट्स', mechanic: 'मैकेनिक / हेल्पर', accounts: 'हिसाब (Accountant)', other: 'बाक़ी स्टाफ़' };
const DEFAULT = {
  manager:   ALL,
  sales:     ['customers', 'sale', 'money', 'legal', 'enquiry', 'docs', 'msg', 'capp', 'parts'],
  reception: ['customers', 'sale', 'service', 'money', 'legal', 'enquiry', 'docs', 'msg', 'capp', 'parts'],
  service:   ['customers', 'service', 'parts', 'money', 'legal', 'msg', 'capp', 'bills'],
  parts:     ['customers', 'service', 'parts', 'sale', 'bills'],
  mechanic:  ['service', 'parts'],
  accounts:  ['customers', 'sale', 'money', 'legal', 'bills'],
  other:     ['customers', 'service', 'parts', 'enquiry'],
};
/** हिस्सा → सहायक और Dashboard की कौन सी रिपोर्ट (utils/assistantCore.js ALL_TYPES) */
const TYPES = {
  customers: ['customers', 'area', 'birthday'], sale: ['sales', 'stock'], service: ['jobcard', 'servicedue', 'pickup', 'stock'], parts: ['parts'], money: ['pending', 'payments'], legal: ['insurance', 'rto', 'ew'],
  enquiry: ['enquiry', 'quote', 'oldbike'], docs: ['docs'], msg: ['msgs'], capp: [], bills: ['bills'], team: ['staff'],
};
const BASE = ['summary', 'salary', 'reminders', 'sop', 'leave', 'price'];                  // हर कर्मचारी: अपना वेतन, अपने काम, छुट्टी, Price List
const typesOf = keys => [...new Set([...BASE, ...[...keys].flatMap(k => TYPES[k] || [])])];
/** ग्राहक के कार्ड में कौन से हिस्से */
const cardOf = K => [['vehicle', K.has('customers') || K.has('service')], ['info', K.has('customers')], ['phone', K.has('customers') || K.has('service')], ['due', K.has('money')], ['payment', K.has('money')], ['service', K.has('service') || K.has('customers')],
  ['insurance', K.has('legal')], ['rto', K.has('legal')], ['docs', K.has('docs')], ['photo', K.has('docs')], ['signature', K.has('docs')]].filter(x => x[1]).map(x => x[0]);

/** पुराने नियम पद (tier) से चलते हैं: "मैनेजर" = जिसे साथियों का हिसाब दिखता है */
const tierFor = (user, K) => { const t = C.tierOf(user); return K.has('team') ? 'manager' : t === 'manager' ? 'staff' : t; };
const known = l => (Array.isArray(l) ? [...new Set(l.map(String))].filter(k => KEYS[k]) : null);
/** किस पद का: छुट्टी मंज़ूर करने वाला और "Manager" = मैनेजर; बाक़ी SOP वाला पद */
function roleOf(s, sop, managerId) {
  const id = String(s?.staffId ?? s?._id ?? ''), p = String(s?.position || '').toLowerCase();
  if (managerId && id === String(managerId)) return 'manager';
  if (/manager|मैनेजर|प्रबंधक/.test(p) && !/part|पार्ट|service|सर्विस|sales|सेल्स|work/.test(p)) return 'manager';
  if (sop && DEFAULT[sop]) return sop;
  if (/account|cash|अकाउंट|कैश/.test(p)) return 'accounts';
  return C.tierOf({ role: 'staff', position: s?.position }) === 'service' ? 'mechanic' : 'other';
}
const listFor = (perms, id, role) => known(perms?.staff?.[id]) || known(perms?.roles?.[role]) || DEFAULT[role] || DEFAULT.other;

// ── किसके पास क्या है (1 मिनट याद) ─────────────────────────────────────────────
let mem = { at: 0, p: null };
const clear = () => { mem = { at: 0, p: null }; };
async function load() {
  const S = mongoose.models.Staff, Shop = require('../models/ShopSettings'), LV = require('../routes/leaves');
  const [staff, shop] = await Promise.all([S ? S.find({ active: { $ne: false } }).select('staffId name position department').lean() : [], Shop.findOne({ key: 'main' }).select('perms leaveManagerId').lean().catch(() => null)]);
  const mgr = LV.managerOf(shop || {}, staff), mid = mgr ? String(mgr.staffId ?? mgr._id) : '', out = new Map();
  for (const s of staff) { const id = String(s.staffId ?? s._id), role = roleOf(s, await require('../routes/sop').roleOfStaff(id).catch(() => ''), mid), keys = new Set(listFor(shop?.perms, id, role)), one = { id, name: s.name || '', position: s.position || '', role, keys, own: !!known(shop?.perms?.staff?.[id]) }; out.set(id, one); out.set(String(s._id), one); }
  return { by: out, perms: shop?.perms || {} };
}
function table() { if (!mem.p || Date.now() - mem.at > 60000) { const p = load(); mem = { at: Date.now(), p }; p.catch(() => { if (mem.p === p) clear(); }); } return mem.p; }
/** इस कर्मचारी के हिस्से. सूची से न मिले (अभी-अभी जुड़ा) तो एक बार ताज़ा देखो, फिर भी नहीं तो सबसे कम वाले */
async function of(staffId) {
  const id = String(staffId ?? ''); let T = await table(); if (!T.by.has(id) && Date.now() - mem.at > 5000) { clear(); T = await table(); }
  return T.by.get(id)?.keys || new Set(DEFAULT.other);
}

// ── सर्वर के पते → इनमें से कोई एक हिस्सा चाहिए ─────────────────────────────────────
// यहाँ वही पते हैं जिनसे ग्राहक या दुकान की जानकारी मिलती है. जो यहाँ नहीं (हाज़िरी, छुट्टी, SOP, चैट, Price List, अपने काम) वे सबके लिए.
const GUARD = [
  [/^\/customers(\/|$)/, ['customers', 'sale', 'money', 'legal', 'enquiry', 'docs', 'msg', 'service', 'bills', 'parts']],
  [/^\/(service-data|servicecustomers)(\/|$)/, ['service', 'customers', 'legal', 'money', 'msg']],
  [/^\/jobs(\/|$)/, ['service']],
  [/^\/entry\/service(\/|$)/, ['service']],
  [/^\/entry\/sale(\/|$)/, ['sale']],
  [/^\/gate-pass(\/|$)/, ['sale']],                                                         // 🆕 🚪
  [/^\/entry\/stock\/options$/, ['parts', 'bills', 'sale', 'service']],                      // बिक्री / सर्विस के फ़ॉर्म में सूची
  [/^\/entry\/stock(\/|$)/, ['parts', 'bills']],
  [/^\/demand(\/|$)/, ['parts', 'service', 'customers', 'sale', 'capp']],                       // 🆕 📝 ग्राहक से माँग कोई भी लिख ले
  [/^\/(parts|inventory)(\/|$)/, ['parts', 'service', 'sale', 'bills']],
  [/^\/vehicle-stock(\/|$)/, ['sale', 'enquiry', 'service']],
  [/^\/(payment-tracker|payment-receipts)(\/|$)/, ['money']],
  [/^\/(rto|ew)(\/|$)/, ['legal']],
  [/^\/(visitors|quotations|follow-ups)(\/|$)/, ['enquiry', 'capp', 'customers']],
  [/^\/oldbikes(\/|$)/, ['enquiry', 'sale', 'customers']],
  [/^\/pickup-drops(\/|$)/, ['service', 'customers']],
  [/^\/documents(\/|$)/, ['docs']],
  [/^\/birthdays(\/|$)/, ['customers', 'msg']],
  [/^\/msg(\/|$)/, ['msg', 'customers']],
  [/^\/cust\/(invite|visit)(\/|$)/, ['capp', 'customers', 'sale', 'enquiry', 'msg', 'service']],
  [/^\/cust(\/|$)/, ['capp']],
  [/^\/invoices(\/|$)/, ['bills', 'service', 'money', 'sale', 'parts']],
];
/** इस पते के लिए हक़ है? न हो तो जो चाहिए उसका नाम */
function block(path, keys) { const g = GUARD.find(([re]) => re.test(path)); return !g || g[1].some(k => keys.has(k)) ? '' : KEYS[g[1][0]][1]; }

/** दिन की योजना और popup के हिस्से → कौन सा हक़ (इनमें से कोई एक) */
const PART = { pay: ['money'], rto: ['legal'], ins: ['legal'], stock: ['sale', 'enquiry'], goal: ['sale'], lead: ['enquiry'], quote: ['enquiry'], aft: ['service', 'customers'], bday: ['customers', 'msg'], capp: ['capp'], svc: ['service', 'customers'], late: ['service', 'customers'], call: ['service', 'customers'], job: ['service'], book: ['service', 'customers'], pick: ['service', 'customers'], kit: ['parts', 'service'], order: ['parts'], dem: ['parts', 'service', 'customers', 'capp'], team: ['team'] };
const partOk = (k, K) => !PART[k] || PART[k].some(x => K.has(x));
module.exports = { partOk, KEYS, ALL, ROLES, DEFAULT, TYPES, BASE, typesOf, cardOf, tierFor, known, roleOf, listFor, table, of, clear, block, GUARD };
