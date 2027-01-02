// ════════════════════════════════════════════════════════════════════════════
// utils/custLink.js — 🆕 🔗 ग्राहक का अपना भरा फ़ॉर्म ↔ दुकान का bill, और ग्राहक के फ़ोन पर अपने-आप याद
// ════════════════════════════════════════════════════════════════════════════
// नया सर्विस ग्राहक ऐप में अपनी और गाड़ी की जानकारी भरता है (Acc.form). जब उसका bill चढ़ता है तो bill की जानकारी अपने-आप उसके ऐप में आ जाती है.
// 🔒 जोड़ सिर्फ़ दो तरह से होता है: bill पर वही मोबाइल लिखा हो जिससे वह OTP डालकर आया है, या स्टाफ़ ख़ुद "यही ग्राहक है" दबाए (Acc.links).
//    ग्राहक ने सिर्फ़ गाड़ी नंबर लिख दिया, इतने से किसी दूसरे की जानकारी कभी नहीं खुलती.
//   formIn(b)          भरा हुआ जाँचकर साफ़ करो        rows()  स्टाफ़ की सूची: bill से जुड़ा / नंबर मिलता है / bill बाक़ी
//   phoneOfReg(reg)    इस गाड़ी पर दर्ज मोबाइल (login के लिए. बाहर वाले को कभी नहीं बताते)
//   afterBills(list)   अभी का सर्विस bill चढ़ा → उसी ग्राहक के फ़ोन पर "सर्विस दर्ज हो गई"
//   tick()             दिन में एक बार, 10 से 7 बजे: सर्विस और बीमा की तारीख़, सर्विस के बाद राय. SMS का पैसा नहीं लगता, ऐप की सूचना मुफ़्त है
// ════════════════════════════════════════════════════════════════════════════
const mongoose = require('mongoose');
const RD = require('./reminderData'), CT = require('./contacts'), K = require('./billKey'), { Acc } = require('../models/CustApp');
const M = n => mongoose.models[n], txt = (v, n) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n), code = (v, n) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, n);
const REG = /^[A-Z]{2}\d{1,2}[A-Z]{1,3}\d{1,4}$/, DAY = 864e5, bad = m => { throw Object.assign(new Error(m), { http: 400 }); };
const regOf = v => { const r = code(v, 12); return REG.test(r) ? r : ''; }, tail = v => { const d = String(v ?? '').replace(/\D/g, ''); return d.length >= 6 ? d.slice(-6) : ''; }, word = v => String(v || '').toUpperCase().replace(/^(HONDA|HERO|BAJAJ|TVS)\s+/, '').replace(/[^A-Z0-9 ]/g, ' ').trim().split(/\s+/)[0] || '';
const isDay = s => /^\d{4}-\d\d-\d\d$/.test(String(s || '')) && !Number.isNaN(Date.parse(s)), gap = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / DAY);

/** ग्राहक का भरा फ़ॉर्म → सेव करने लायक. ग़लत हो तो साफ़ वजह */
function formIn(b) {
  const name = txt(b.name, 40), today = RD.istToday(); if (name.replace(/[^\p{L}]/gu, '').length < 2) bad('अपना नाम लिखें।');
  const want = b.want === 'new' ? 'new' : 'svc', cars = (Array.isArray(b.cars) ? b.cars : []).slice(0, 3).map((c, i) => {
    const raw = code(c?.reg, 14), reg = regOf(raw), km = Math.round(Number(String(c?.km ?? '').replace(/,/g, '')) || 0), o = { reg, model: txt(c?.model, 40), color: txt(c?.color, 25), km: km > 0 && km <= 500000 ? km : 0, ch: code(c?.ch, 20), eng: code(c?.eng, 18), buy: isDay(c?.buy) && c.buy <= today ? c.buy : '', from: txt(c?.from, 50) };
    if (raw && !reg) bad(`गाड़ी नंबर${i ? ` (${i + 1})` : ''} ऐसे लिखें: MP04AB1234`); if (o.ch && !tail(o.ch)) bad('चेसिस नंबर पूरा लिखें, या कम से कम आख़िरी 6 अंक।'); return o;
  }).filter(c => c.reg || c.model || c.ch);
  if (want === 'svc' && !cars.length) bad('गाड़ी का नंबर या मॉडल लिखें।'); if (cars.some(c => !c.model)) bad('गाड़ी का मॉडल चुनें या लिखें।');
  const regs = cars.map(c => c.reg).filter(Boolean); if (new Set(regs).size !== regs.length) bad('एक ही गाड़ी नंबर दो बार लिखा है।');
  return { name, addr: txt(b.addr, 120), want, cars, at: new Date().toISOString() };
}
/** ग्राहक की लिखी गाड़ी और दुकान की दर्ज गाड़ी एक ही है? */
const sameCar = (mine, r) => (mine.reg && regOf(r.regNo || r.reg) ? mine.reg === regOf(r.regNo || r.reg) : tail(mine.ch) && tail(r.chassis) ? tail(mine.ch) === tail(r.chassis) : !!word(mine.model) && word(mine.model) === word(r.vehicle || r.model));
const mapOf = async () => Object.values((await RD.full()).map);
/** इस गाड़ी नंबर पर दर्ज पहला (मुख्य) मोबाइल, या '' */
async function phoneOfReg(v) {
  const reg = regOf(v); if (!reg) return ''; const r = (await mapOf().catch(() => [])).find(x => regOf(x.regNo) === reg), p = r && CT.mobs(r.phone)[0]; if (p) return p;
  const c = M('Customer') ? await M('Customer').findOne({ registrationNo: new RegExp(`^\\s*${reg.split('').join('[\\s-]*')}\\s*$`, 'i') }).select('phone mobileNo').lean().catch(() => null) : null; return (c && CT.mobs([c.phone, c.mobileNo].filter(Boolean).join('/ '))[0]) || '';
}
/** स्टाफ़ की सूची: किस-किस ने फ़ॉर्म भरा, और bill से जुड़ा या नहीं */
async function rows() {
  const [l, map] = await Promise.all([Acc.find({ form: { $ne: null } }).select('p name on seen form links devices createdAt').limit(400).lean(), mapOf().catch(() => [])]);
  return l.filter(a => a.form?.at).map(a => ({
    p: a.p, n: a.form.name || a.name || '', addr: a.form.addr || '', want: a.form.want || 'svc', at: a.form.at, on: a.on !== false, bell: !!(a.devices || []).some(d => d.push?.endpoint),
    cars: (a.form.cars || []).map(c => {
      const own = map.find(r => (CT.mobs(r.phone)[0] === a.p || (a.links || []).includes(regOf(r.regNo))) && sameCar(c, r)), r = own || map.find(x => (c.reg && regOf(x.regNo) === c.reg) || (tail(c.ch) && x.chassis === tail(c.ch) && word(c.model) === word(x.vehicle))) || null;
      return { ...c, st: own ? 'bill' : r ? 'match' : 'wait', linked: !!(own && (a.links || []).includes(regOf(own.regNo))), ...(r ? { to: r.customerId ? `/customer-profile/${r.customerId}` : `/customer-profile/car-${encodeURIComponent(r.regNo)}`, last: r.lastVisit?.date || '', next: r.next?.date || '', ...(own ? {} : { who: { n: CT.nice(r.customerName || ''), e: (CT.mobs(r.phone)[0] || '').slice(-4) }, can: !!c.reg && regOf(r.regNo) === c.reg }) } : {}) };
    }),
  })).sort((a, b) => (b.cars.some(c => c.st === 'match') - a.cars.some(c => c.st === 'match')) || String(b.at).localeCompare(String(a.at)));
}
/** स्टाफ़: "यही ग्राहक है". सिर्फ़ वही गाड़ी जो ग्राहक ने ख़ुद फ़ॉर्म में लिखी हो */
async function link(p, v, on, who) {
  const reg = regOf(v), a = await Acc.findOne({ p }).select('form links').lean(); if (!a || !reg) bad('यह ग्राहक या गाड़ी नहीं मिली।'); if (on && !(a.form?.cars || []).some(c => c.reg === reg)) bad('यह गाड़ी ग्राहक ने अपने फ़ॉर्म में नहीं लिखी है।');
  if (on && !(await mapOf()).some(r => regOf(r.regNo) === reg)) bad('यह गाड़ी हमारे यहाँ अभी दर्ज नहीं है। सर्विस bill चढ़ाने के बाद जोड़ें।');
  const links = [...new Set([...(a.links || []).filter(x => x !== reg), ...(on ? [reg] : [])])].slice(-10); await Acc.updateOne({ p }, { $set: { links, linkBy: txt(who, 40) } }); RD.clear();
  if (on) push(p, '✅ आपकी गाड़ी जुड़ गई', `${reg} की पूरी जानकारी अब ऐप में है`, '/my/?go=car', `link-${reg}`).catch(() => {}); return links;
}
/** एक बात एक ही बार: key याद रहती है (पिछली 60) */
async function push(p, title, body, url, key) {
  const a = await Acc.findOne({ p }).select('on told devices').lean(); if (!a || a.on === false || (key && (a.told || []).includes(key)) || !(a.devices || []).some(d => d.push?.endpoint)) return 0;
  if (key) await Acc.updateOne({ p }, { $set: { told: [...(a.told || []), key].slice(-60) } }); return (await require('./custApp').pushCust([p], title, body, url, `vpc-${key || Date.now()}`)).sent;
}
const nice = d => d.split('-').reverse().join('/'), carName = r => r.vehicle || 'आपकी गाड़ी';      // ⚠️ गाड़ी नंबर नहीं लिखते: जिनका पैसा बाक़ी है उनसे नंबर छिपा रहता है, सूचना से न खुल जाए
/** अभी का सर्विस bill चढ़ा या फ़ॉर्म से सर्विस लिखी गई. रक़म नहीं बताते. पुराने bill एक साथ चढ़ें तो किसी को नहीं जाता */
async function afterBills(bills) {
  try {
    const today = RD.istToday(), l = (bills || []).filter(b => b && K.typeOf(b) === 'service' && K.phoneOf(b) && isDay(K.ymd(b.invoiceDate)) && gap(today, K.ymd(b.invoiceDate)) <= 3 && gap(today, K.ymd(b.invoiceDate)) >= 0); if (!l.length) return 0; let n = 0;
    for (const b of l.slice(0, 20)) n += await push(K.phoneOf(b), '🔧 आपकी गाड़ी की सर्विस दर्ज हो गई', `${[b.vehicle, Number(b.serviceKm) > 0 && `${Number(b.serviceKm).toLocaleString('en-IN')} KM`].filter(Boolean).join(' · ')}\nक्या-क्या बदला और अगली सर्विस कब है, ऐप में देखें`, '/my/?go=car', `bill-${regOf(b.regNo) || K.phoneOf(b)}-${K.ymd(b.invoiceDate)}`) ? 1 : 0; return n;
  } catch (e) { console.error('[custLink] bill', e.message); return 0; }
}
/** आज इस गाड़ी के लिए क्या याद दिलाना है → [key, शीर्षक, बात, पता] */
function dueFor(r, today) {
  const out = [], nx = r.next?.date, k = regOf(r.regNo) || r.chassis || 'x', name = carName(r), L = r.lastVisit?.date;
  if (nx) { const d = gap(nx, today); if (d >= 1 && d <= 7) out.push([`svc7-${k}-${nx}`, `🔧 सर्विस ${d === 1 ? 'कल' : `${d} दिन में`} है`, `${name}: ${nice(nx)}${r.next.km ? ` या ${r.next.km.toLocaleString('en-IN')} KM` : ''}। ऐप से समय बुक करें।`, '/my/?go=ask/service']); else if (d <= 0 && d >= -7) out.push([`svc0-${k}-${nx}`, d ? '🔧 सर्विस की तारीख़ निकल गई' : '🔧 आज सर्विस की तारीख़ है', `${name}: समय पर सर्विस से गाड़ी लंबी चलती है। ऐप से बुक करें।`, '/my/?go=ask/service']); else if (d <= -20 && d >= -45) out.push([`svcL-${k}-${nx}`, '🔧 आपकी सर्विस बाक़ी है', `${name}: ${nice(nx)} को होनी थी। जब सुविधा हो, समय बुक करें।`, '/my/?go=ask/service']); }
  const end = require('./assistantCore').insuranceExpiry(r), e = end === null || end === undefined ? '' : new Date(end).toISOString().slice(0, 10);
  if (e && !r.insuranceRenewed) { const d = gap(e, today); if (d > 3 && d <= 15) out.push([`ins15-${k}-${e}`, `🛡️ बीमा ${d} दिन में ख़त्म`, `${name}: ${nice(e)} तक। नया कराने के लिए हमें लिखें।`, '/my/?go=talk']); else if (d >= -3 && d <= 3) out.push([`ins3-${k}-${e}`, d < 0 ? '🛡️ बीमा ख़त्म हो गया' : '🛡️ बीमा ख़त्म होने वाला है', `${name}: ${nice(e)}। बिना बीमा गाड़ी न चलाएँ, हमें लिखें।`, '/my/?go=talk']); }
  if (L) { const d = gap(today, L); if (d >= 2 && d <= 6) out.push([`fb-${k}-${L}`, '⭐ सर्विस कैसी लगी?', `${name}: एक तारा दबाकर बता दें, आधा मिनट लगेगा।`, '/my/?go=ask/feedback']); }
  return out;
}
let done = '';
async function tick(now = new Date(Date.now() + 330 * 60000)) {
  const today = now.toISOString().slice(0, 10), h = now.getUTCHours(); if (done === today || h < 10 || h >= 19 || mongoose.connection.readyState !== 1) return 0; done = today;
  try {
    const X = require('./custApp'); if ((await X.conf()).remind === false) return 0; const acc = (await Acc.find({ on: { $ne: false }, 'devices.push.endpoint': { $exists: true } }).select('p links').lean()); if (!acc.length) return 0;
    const by = new Map(), put = (k, r) => by.set(k, [...(by.get(k) || []), r]); for (const r of await mapOf()) { const p = CT.mobs(r.phone)[0]; if (p) put(p, r); if (regOf(r.regNo)) put(regOf(r.regNo), r); }
    let n = 0; for (const a of acc) { const cars = [...new Set([...(by.get(a.p) || []), ...(a.links || []).flatMap(x => by.get(x) || [])])].slice(0, 4), l = cars.flatMap(r => dueFor(r, today)); for (const [key, t, b, u] of l.slice(0, 2)) n += await push(a.p, t, b, u, key) ? 1 : 0; }
    if (n) console.log('[custLink] ग्राहकों को याद दिलाया:', n); return n;
  } catch (e) { done = ''; console.error('[custLink] याद', e.message); return 0; }
}
module.exports = { formIn, sameCar, phoneOfReg, rows, link, afterBills, dueFor, tick, regOf, tail, word, mapOf, _reset: () => { done = ''; } };
