// ════════════════════════════════════════════════════════════════════════════
// utils/reminderData.js — 📒 रिमाइंडर और सर्विस की किताब, तैयार करके याद रखी हुई 🆕
// ════════════════════════════════════════════════════════════════════════════
// हिसाब utils/reminderSender.js करता है. यहाँ बस 3 मिनट तक वही जवाब दोबारा देते हैं, ताकि हर पेज पर database न पढ़ना पड़े.
// कोई भी bill, सर्विस, बिक्री, RTO, पैसा… सेव हो (GET के अलावा कोई भी request) → अगली बार ताज़ा हिसाब.
//   Reminders पेज  routes/reminderPush.js GET /list      सर्विस data  routes/servicedata.js GET /      सहायक  routes/assistant.js
// ════════════════════════════════════════════════════════════════════════════
const mongoose = require('mongoose');
const S = require('./reminderSender');

const HOLD = 3 * 60000;
const istToday = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
let memo = null;
const also = [];                                             // 🆕 Dashboard का हिसाब भी साथ में ताज़ा हो (utils/homeData.js)
const clear = () => { memo = null; also.forEach(f => f()); };
function full() {
  const db = mongoose.connection.db, today = istToday();
  if (!db || mongoose.connection.readyState !== 1) return Promise.reject(new Error('database अभी नहीं खुला'));
  if (memo && memo.today === today && Date.now() - memo.at < HOLD) return memo.p;
  const mine = { today, at: Date.now(), p: S.listAll(db, today) };
  memo = mine; mine.p.catch(() => { if (memo === mine) memo = null; });
  return mine.p;
}
// 🆕 ⚡ इनसे दुकान का कोई आँकड़ा नहीं बदलता (सहायक से सवाल, login, chat, notification) — पहले हर सवाल पर पूरा हिसाब दोबारा बनता था
const QUIET = /^\/(assistant|push|messages|meetings|storage|msg|my|cust)(\/|$)|^\/birthdays\/(wish|msg)|^\/auth\/(captcha|login|forgot|otp|me|account$|owner-check|staff-check|staff-list)|^\/home\/crash/;
/** server.js में सबसे ऊपर: कुछ भी बदला तो याद किया हुआ हिसाब हटाओ */
const watch = (req, res, next) => { if (!/^(GET|HEAD|OPTIONS)$/.test(req.method) && !QUIET.test(req.path)) res.on('finish', () => { clear(); if (/^\/(entry|invoices|jobs|inventory|parts)(\/|$)/.test(req.path)) require('./demand').soon(); }); next(); };      // 🆕 📝 माल चढ़ा या bill बना → किसी की डिमांड पूरी तो नहीं हुई

/** 🆕 ⚡ कोई भी भारी जवाब: 3 मिनट तक वही, और कुछ सेव होते ही ताज़ा (Parts पेज, गाड़ी-वार सर्विस, pulse) */
const kept = new Map();
also.push(() => kept.clear());
function keep(key, make) {
  const k = `${istToday()}|${key}`, was = kept.get(k);
  if (was && Date.now() - was.at < HOLD) return was.p;
  const mine = { at: Date.now(), p: Promise.resolve().then(make) };
  kept.set(k, mine); mine.p.catch(() => { if (kept.get(k) === mine) kept.delete(k); });
  return mine.p;
}

const HIDE = ['vd', 'next', 'rto', 'olds', 'reg', 'chassis', 'ours'];
/** हर गाड़ी की एक पंक्ति — servicedatas जैसी ही, पर bill / Excel / बिक्री से भरी हुई */
const rowOf = r => {
  const o = {}; for (const [k, v] of Object.entries(r)) if (!HIDE.includes(k) && v !== null) o[k] = v;
  if (r.next) { o.nextServiceDate = r.next.date; o.nextServiceNo = r.next.n; o.nextServiceKm = r.next.km; }
  return o;
};
const rows = async () => Object.values((await full()).map).map(rowOf);
/** एक गाड़ी/ग्राहक का पन्ना (सहायक के कार्ड के लिए). server तैयार न हो तो null */
async function carOf({ customerId = '', regNo = '', chassis = '', phone = '' }) {
  try {
    const l = Object.values((await full()).map), reg = String(regNo).toUpperCase().replace(/[\s-]/g, ''), d = String(chassis).replace(/\D/g, ''), t = d.length >= 6 ? d.slice(-6) : '', ph = String(phone).replace(/\D/g, '').slice(-10);
    return (customerId && l.find(r => String(r.customerId || '') === String(customerId))) || (reg.length >= 6 && l.find(r => r.reg === reg)) || (t && l.find(r => r.chassis === t)) || (ph.length === 10 && l.find(r => String(r.phone || '').includes(ph))) || null;
  } catch { return null; }
}
/** 🔔 login popup, Dashboard: आज किसे याद करना है — गिनती और पहले कुछ नाम */
const card = r => ({ id: r.id, name: r.customerName, vehicle: r.vehicle || '', what: r.serviceType ? `${r.serviceType} सर्विस` : '', left: r.daysRemaining, amount: r.amount || 0, phone: String(r.customerPhone || '').replace(/\D/g, '').slice(-10) });
async function brief(names = 4) {
  const { reminders, need } = await full(), live = reminders.filter(r => !r.closed && !r.snoozed && !r.lapsed), out = {};
  for (const [k, types] of [['service', ['service']], ['insurance', ['insurance-renewal']], ['rto', ['insurance']], ['payment', ['payment']], ['call', ['followup', 'booking']]]) {
    const l = live.filter(r => types.includes(r.type) && r.source !== 'manual'), d = r => r.daysRemaining ?? 999, now = l.filter(r => d(r) >= -7 && d(r) <= 1).sort((a, b) => Math.abs(d(a)) - Math.abs(d(b)));
    out[k] = { today: l.filter(r => d(r) === 0).length, tomorrow: l.filter(r => d(r) === 1).length, week: l.filter(r => d(r) > 1 && d(r) <= 7).length, month: l.filter(r => d(r) >= 0 && d(r) <= 30).length, overdue: l.filter(r => d(r) < 0).length, count: l.length, amount: l.reduce((s, r) => s + (Number(r.amount) || 0), 0),
      top: now.slice(0, names).map(card), late: l.filter(r => d(r) < 0).sort((a, b) => d(b) - d(a)).slice(0, 8).map(card) };
  }
  out.parts = need.parts.filter(p => p.short > 0).slice(0, 8).map(p => ({ name: p.name, need: p.need, stock: p.stock, short: p.short })); out.lapsed = reminders.filter(r => r.lapsed && !r.closed).length;
  return out;
}
module.exports = { also, keep, full, brief, rowOf, rows, carOf, clear, watch, istToday };
