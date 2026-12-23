// ════════════════════════════════════════════════════════════════════════════
// utils/billDates.js — 📅 bill किस दिन गिना जाए 🆕
// ════════════════════════════════════════════════════════════════════════════
// मालिक का नियम: जिस दिन सर्विस हुई / invoice कटा, गिनती उसी दिन. जिस दिन bill Excel या ऐप में चढ़ाया गया, उस दिन नहीं.
// (Excel में एक ही दिन 40–50 bill चढ़ते हैं — उस तारीख़ से अक्टूबर 2026 में 0 और नवंबर में 89 bill दिखते थे, जबकि Record sheet में 50 और 20 हैं.)
//
//   Invoice.invoiceDate   = bill पर छपी तारीख़. यह कभी नहीं बदलती, दोबारा छापने पर भी वही छपेगी.
//   Invoice.svcDate       = गिनती की तारीख़, सिर्फ़ तब जब छपी तारीख़ से अलग हो (Excel की Record sheet से)
//   PartConsumption.consumedAt = उसी दिन (parts का महीना भी सही रहे)
//   पढ़ने वाले: utils/billKey.js countDay() → Dashboard, सहायक, Parts, Invoice पेज
// कब चलता है: Record या bill का import पूरा होते ही, और server चालू होने पर एक बार. बार-बार चलाना सुरक्षित है.
// ════════════════════════════════════════════════════════════════════════════
const mongoose = require('mongoose');
const Invoice = require('../models/Invoice');
const ServiceRecord = require('../models/ServiceRecord');
const PartConsumption = require('../models/PartConsumption');
const K = require('./billKey');
const { linkRecords } = require('./reminderSender');
const { serial } = require('./partStock');

/** ऐप में बना bill उसी दिन का है जिस दिन बना — उसे Excel से मत छेड़ो */
const inApp = b => ['app', 'service-form', 'sale-form'].includes(b.source) || (!!b.isManualEntry && !b.xl);
const FIELDS = 'invoiceNumber invoiceType invoiceDate svcDate customerName customerPhone source xl isManualEntry importedFrom totals.totalAmount';

async function plan() {
  const [recs, all] = await Promise.all([ServiceRecord.find({}).lean(), Invoice.find({ invoiceType: { $nin: ['vehicle', 'sales'] } }).select(FIELDS).lean()]);
  const bills = all.filter(b => K.typeOf(b) === 'service'), link = recs.length ? linkRecords(bills, recs) : new Map(), out = [];
  for (const b of bills) {
    const paper = K.ymd(b.invoiceDate), r = link.get(b), real = r && !inApp(b) ? K.ymd(r.date) : '';
    out.push({ b, paper, linked: !!r, want: real && real !== paper ? real : '' });
  }
  return { records: recs.length, rows: out };
}
async function settleDates() {
  const { records, rows } = await plan();
  if (!records) return { records: 0, changed: 0, moved: 0 };                 // Record sheet अभी आई ही नहीं — पुराना कुछ न छेड़ो
  const fix = rows.filter(x => (x.b.svcDate || '') !== x.want), moved = rows.filter(x => x.want).length;
  for (let i = 0; i < fix.length; i += 400) {
    const l = fix.slice(i, i + 400);
    await Invoice.bulkWrite(l.map(x => ({ updateOne: { filter: { _id: x.b._id }, update: { $set: { svcDate: x.want } } } })), { ordered: false });
    await PartConsumption.bulkWrite(l.filter(x => x.want || x.paper).map(x => ({ updateMany: { filter: { invoiceId: String(x.b._id) }, update: { $set: { consumedAt: `${x.want || x.paper}T06:30:00.000Z` } } } })), { ordered: false });
  }
  if (fix.length) {
    await require('./inventory').settle();                                   // parts का अंदाज़ा तारीख़ के क्रम से निकलता है
    require('./reminderData').clear();
    console.log(`📅 ${fix.length} bill की गिनती की तारीख़ ठीक (Record sheet से)`);
  }
  return { records, changed: fix.length, moved };
}
/** Reports पेज के लिए: कितने bill असली तारीख़ से, और किस दिन एक साथ बहुत bill चढ़े जिनकी असली तारीख़ पता नहीं */
async function health() {
  const { records, rows } = await plan(), day = new Map();
  for (const x of rows) if (!x.linked && x.paper && !inApp(x.b)) { const l = day.get(x.paper) || []; l.push(x.b); day.set(x.paper, l); }
  const heap = [...day.entries()].filter(([, l]) => l.length >= 8).sort((a, b) => b[1].length - a[1].length);
  return { records, bills: rows.length, linked: rows.filter(x => x.linked).length, moved: rows.filter(x => x.want).length, pending: rows.filter(x => (x.b.svcDate || '') !== x.want).length,
    heap: heap.slice(0, 5).map(([d, l]) => ({ d, n: l.length })), heapBills: heap.reduce((t, [, l]) => t + l.length, 0) };
}
let t = null;
const soon = (ms = 4000) => { clearTimeout(t); t = setTimeout(() => serial(settleDates).catch(e => console.error('bill की तारीख़:', e.message)), ms); t.unref?.(); };
if (mongoose.connection?.once) mongoose.connection.once('open', () => soon(15000));
module.exports = { settleDates, health, soon };
