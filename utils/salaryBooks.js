// ════════════════════════════════════════════════════════════════════════════
// utils/salaryBooks.js — हर व्यक्ति का सैलरी/किराया खाता, server पर 🆕
//   सैलरी पेज (SalaryKhataPage) वाला ही हिसाब. Dashboard / Reports / Admin को
//   सारी हाज़िरी और सारे भुगतान नहीं मँगाने पड़ते — बस छोटा-सा सार (/dues) मिलता है.
// ════════════════════════════════════════════════════════════════════════════
const mongoose = require('mongoose');
const SalaryEntity = require('../models/SalaryEntity');
const SalaryPayment = require('../models/SalaryPayment');
const Attendance = require('../models/Attendance');
const ShopSettings = require('../models/ShopSettings');
const Leave = require('../models/Leave');                // 🆕 छुट्टी के आवेदन
const Expense = require('../models/Expense');            // 🆕 बिजली, मेंटेनेंस…
const { ledger, istToday } = require('./salaryCalc');

const lc = (s) => String(s || '').trim().toLowerCase();
let cache = { at: 0, v: null, p: null };
const KEEP = 20 * 1000;                                  // 20 सेकंड — कई पेज साथ खुलें तो एक ही बार गिनो

async function compute() {
  const S = mongoose.models.Staff;
  const [ents, pays, att, shop, staff, leaves] = await Promise.all([
    SalaryEntity.find().lean(),
    SalaryPayment.find({ cancelled: { $ne: true } }).select('staffId staffName type amount paymentDate paymentMode forMonth forYear cancelled createdAt').lean(),
    Attendance.find().select('staffId staffName date status checkInTime checkOutTime isLate').lean(),
    ShopSettings.findOne({ key: 'main' }).lean(),
    S ? S.find({ active: { $ne: false } }).select('staffId name position phone monthlySalary joinDate').lean() : [],
    Leave.find({ status: { $ne: 'cancelled' } }).select('no staffId staffName from to half status pay penalty kind category reason').lean(),
  ]);
  const today = istToday();
  const list = ents.map(e => ({ ...e }));
  // खाता न हो तो भी स्टाफ़ छूटे नहीं — सैलरी पेज वाला ही नियम
  for (const s of staff) {
    const id = String(s.staffId || s._id);
    if (list.some(e => e.type === 'staff' && (lc(e.name) === lc(s.name) || (e.staffRef && String(e.staffRef) === id)))) continue;
    list.push({ _id: `staff:${id}`, virtual: true, name: s.name, type: 'staff', monthlyAmount: Number(s.monthlySalary) || 0,
      startDate: /^\d{4}-\d{2}-\d{2}/.test(s.joinDate || '') ? String(s.joinDate).slice(0, 10) : today, staffRef: id, phone: s.phone || '' });
  }
  return list.map(e => {
    const L = ledger(e, pays, att, today, shop || {}, leaves);
    L.staff = staff.find(s => (e.staffRef && String(s.staffId || s._id) === String(e.staffRef)) || lc(s.name) === lc(e.name)) || null;
    L.active = !e.hidden && !e.endDate;
    return L;
  });
}

async function books() {
  if (cache.v && Date.now() - cache.at < KEEP) return cache.v;
  if (!cache.p) cache.p = compute().then(v => { cache = { at: Date.now(), v, p: null }; return v; }, e => { cache.p = null; throw e; });
  return cache.p;
}

/** छुट्टी मंज़ूर हुई / नियम बदला → अगली बार ताज़ा गिनो */
const clear = () => { cache = { at: 0, v: null, p: null }; };

/** छोटा सार — पेजों के लिए */
async function dues() {
  const all = await books();
  const exp = await Expense.find({ month: istToday().slice(0, 7), cancelled: { $ne: true } }).select('category amount').lean();
  const pos = (a) => a.reduce((t, L) => t + Math.max(0, L.totals.netToday), 0);
  const act = all.filter(L => L.active), st = act.filter(L => L.e.type !== 'rent'), rent = act.filter(L => L.e.type === 'rent');
  const mk = istToday().slice(0, 7);
  return {
    today: istToday(),
    monthEnd: act.find(L => L.run && !L.run.notStarted)?.run.monthEnd || istToday(),
    staff: { count: st.length, monthly: st.reduce((t, L) => t + L.rateNow, 0), dueToday: pos(st), extra: st.reduce((t, L) => t + Math.max(0, -L.totals.netToday), 0) },
    rent:  { count: rent.length, monthly: rent.reduce((t, L) => t + L.rateNow, 0), dueToday: pos(rent), deposit: rent.reduce((t, L) => t + L.totals.depositHeld, 0) },
    // 🆕 इस महीने के ख़र्च (किराया छोड़कर — वह ऊपर rent में है)
    expenses: { month: mk, total: exp.reduce((t, x) => t + (x.amount || 0), 0), by: exp.reduce((o, x) => { o[x.category] = (o[x.category] || 0) + (x.amount || 0); return o; }, {}) },
    dueMonthEnd: act.reduce((t, L) => t + Math.max(0, L.totals.netMonthEnd), 0),
    paidThisMonth: act.reduce((t, L) => t + (L.months.find(m => m.mk === mk)?.paid || 0), 0),
    list: act.map(L => ({ name: L.e.name, type: L.e.type || 'staff', rate: L.rateNow, dueToday: L.totals.netToday, dueMonthEnd: L.totals.netMonthEnd, todayTo: L.totals.todayTo, monthTo: L.totals.monthTo })),
  };
}

module.exports = { books, dues, clear };
