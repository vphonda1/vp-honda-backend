// ════════════════════════════════════════════════════════════════════════════
// utils/health.js — 🩺 Reports पेज: ऐप में क्या ख़राबी है, क्यों है, और कैसे ठीक होगी 🆕
// ════════════════════════════════════════════════════════════════════════════
// हर दिक़्क़त = { k, a: विभाग, lv: 1 ज़रूरी / 2 ध्यान दें / 3 सुझाव, ic, t: क्या, why: क्यों / असर, fix: [कदम], to + btn: वहीं ले जाने वाला बटन, act: एक बटन से ठीक, who: [नाम] }
// हिसाब utils/homeData.js से (Dashboard वाला ही). कोई data यहाँ से नहीं बदलता; बदलना सिर्फ़ मालिक के "ठीक करें" दबाने पर (routes/home.js POST /fix).
// ════════════════════════════════════════════════════════════════════════════
const mongoose = require('mongoose');
const H = require('./homeData');
const C = require('./assistantCore');
const K = require('./billKey');
const V = require('./inventory');
const A = require('./accounts');
const SL = require('./salaryCalc');
const { stockOf, isWork } = require('./partStock');
const { ErrorLog, explain, isOver } = require('./errorLog');
const HM = ['जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर'];
const hiMon = k => `${HM[+k.slice(5, 7) - 1]} ${k.slice(0, 4)}`, iso = ms => (ms === null || ms === undefined ? '' : C.isoDay(ms));
const names = (l, f, n = 5) => l.slice(0, n).map(f).filter(Boolean), some = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const AREA = { app: '📱 ऐप और सर्वर', data: '📥 Excel और data', bill: '🧾 bill', cust: '👥 ग्राहक', veh: '🏍️ गाड़ी और RTO', parts: '🔩 Parts', money: '💰 पैसा', book: '🧾 GST, ITR, बैंक', staff: '👔 स्टाफ़', set: '⚙️ सेटिंग्स' };

async function report(ver = '') {
  const auth = { role: 'admin', staffId: '', name: '' }, B = await H.base(), me = await H.meOf(auth), P = H.period('month'), T = B.today, out = [], good = [], miss = [];
  const add = (a, lv, k, ic, t, why, fix, more = {}) => out.push({ a, lv, k, ic, t, why, fix, ...more }), ok = (a, t) => good.push({ a, t });
  const t0 = Date.now(), jobs = [], part = (name, f) => jobs.push(async () => { try { await f(); } catch (e) { console.error('[health]', name, e.message); miss.push(name); } });      // 🆕 ⚡ तीन-तीन हिस्से साथ: रिपोर्ट जल्दी बने
  const age = d => (d ? Math.round((Date.parse(T) - Date.parse(d)) / 864e5) : null), app = H.SEC.app(B), last = l => app.last.find(x => x.l === l)?.d || '';

  part('ऐप और सर्वर', async () => {
    const errs = await ErrorLog.find({ last: { $gte: new Date(Date.now() - 3 * 864e5) } }).sort({ last: -1 }).limit(12).lean(), over = errs.filter(e => isOver(e, ver)), now = errs.filter(e => !over.includes(e));      // 🆕 पुराने version की गड़बड़ी आज की ख़राबी नहीं
    if (over.length) ok('app', `पुराने version की ${over.length} गड़बड़ी नए version में दोबारा नहीं आई`);
    for (const e of now) { const x = explain(e.msg); add('app', e.kind === 'page' || e.n >= 5 ? 1 : 2, `err:${e._id}`, e.kind === 'page' ? '💥' : '🖥️', e.kind === 'page' ? `"${e.where}" पेज ${some(e.n, 'बार टूटा', 'बार टूटा')}` : `सर्वर पर ${some(e.n, 'बार गड़बड़ी', 'बार गड़बड़ी')}: ${e.where}`, x.why, x.fix, { tech: e.msg, at: e.last, by: e.who }); }
    if (!now.length) ok('app', 'पिछले 3 दिन में न कोई पेज टूटा, न सर्वर पर गड़बड़ी हुई');
    if (B.bank?.mb > 300) add('app', B.bank.mb > 420 ? 1 : 2, 'space', '💾', `Database ${B.bank.mb} MB भर चुका है (मुफ़्त सीमा 512 MB)`, 'भर गया तो ऐप में कुछ भी सेव होना बंद हो जाएगा।', ['नीचे का बटन दबाएँ: किस चीज़ ने कितनी जगह ली है, सूची में दिखेगा।', 'दस्तावेज़ सबसे ऊपर हों तो वहीं "☁️ Cloudinary पर भेजें" दबाएँ।', 'फिर भी भरा रहे तो MongoDB Atlas में पुराने backup हटाएँ या plan बढ़ाएँ।'], { to: '/reports?tab=tools&open=space', btn: '💾 किसने जगह ली, देखें' });
    else if (B.bank) ok('app', `Database में जगह है: ${B.bank.mb} MB भरा, 512 MB में से`);
    if (B.push === 0) add('app', 1, 'phones', '📲', 'रिमाइंडर किसी फ़ोन पर नहीं जा रहे', 'किसी फ़ोन में notification चालू नहीं है, इसलिए सर्विस, पैसे, बीमा और RTO की याद नहीं पहुँचती।', ['अपने फ़ोन पर रिमाइंडर पेज खोलें।', 'ऊपर "🔔 इस फ़ोन पर चालू करें" दबाएँ और Allow करें।', 'स्टाफ़ से भी उनके फ़ोन पर यही करवाएँ।'], { to: '/reminders', btn: 'रिमाइंडर पेज खोलें' });
    else if (B.push) {
      const s = await require('./reminderSender').statusOf(mongoose.connection.db, '').catch(() => null), off = (s?.slots || []).filter(x => x.state === 'missed');
      // 🆕 frontend का api फ़ोल्डर / vercel.json पुराना: Vercel पुराने नियम से भेज रहा है (नया code अपनी भेजी पंक्ति पर v: 2 लिखता है)
      const oldApi = (s?.slots || []).some(x => x.n !== 8 && x.state === 'done' && x.source === 'vercel' && !(x.v >= 2));
      if (oldApi) add('app', 1, 'apiold', '📁', 'GitHub में 3 फ़ाइलें पुरानी रह गई हैं', 'इसीलिए एक-एक ग्राहक वाले रिमाइंडर अभी भी सबके फ़ोन पर जा रहे हैं, और सुबह 8:30 की PDF तभी जाती है जब कोई ऐप खोले।', ['Chrome में github.com/vphonda1/vp-honda-frontend/upload/main/api खोलें। ZIP के 1_frontend → api से दोनों फ़ाइलें (_reminderSender.js, send-reminders.js) डालें → "Commit changes"।', 'फिर github.com/vphonda1/vp-honda-frontend/upload/main खोलें। ZIP के 1_frontend से vercel.json डालें → "Commit changes"।', 'अगले दिन पहला रिमाइंडर जाने के बाद यह सूचना अपने-आप हट जाएगी।']);
      else if (off.length) add('app', 2, 'slots', '⏰', `आज ${some(off.length, 'बार', 'बार')} रिमाइंडर अपने समय पर नहीं गए`, `${off.map(x => x.at).join(', ')} वाले छूटे। सर्वर सोया हो या cron रुका हो तो ऐसा होता है। अगला समय इनका काम भी कर देता है।`, ['रिमाइंडर पेज → "जाँचें" → "🧪 इस फ़ोन पर जाँच भेजें" दबाकर देखें।', 'रोज़ छूटे तो Vercel → Project → Settings → Cron Jobs चालू है या नहीं देखें।'], { to: '/reminders', btn: 'जाँचें' });
      else ok('app', `रिमाइंडर ${some(B.push, 'फ़ोन', 'फ़ोनों')} पर जा रहे हैं`);
      // 🆕 🔑 Vercel के पास database का पुराना password: हर बार सोए हुए सर्वर को जगाकर भेजना पड़ता है
      if (s?.vercelDbError) add('app', 2, 'vercelkey', '🔑', 'Vercel में database का password पुराना है', 'रिमाइंडर भेजने वाला Vercel database नहीं खोल पाता। हर बार सर्वर को जगाकर उसी से भिजवाता है, इसलिए रिमाइंडर देर से जाते हैं और सर्वर के मुफ़्त घंटे कटते हैं।', ['Render → vp-honda-backend → Environment खोलें। MONGODB_URI के आगे 👁 दबाकर पूरा मान copy करें।', 'Vercel → vp-honda-frontend → Settings → Environment Variables → MONGODB_URI → Edit। पुराना मिटाकर यही चिपकाएँ और Save करें।', 'Vercel → Deployments → सबसे ऊपर वाले के ⋯ → Redeploy।', 'यह मान किसी को न भेजें, chat में भी नहीं। अगला रिमाइंडर जाने के बाद यह सूचना अपने-आप हट जाएगी।']);
      // 🆕 📲 एक-एक रिमाइंडर जिनके फ़ोन पर जाने हैं, सुबह की PDF जिन्हें मिलनी है, और पुराने link वाले फ़ोन
      const one = (s?.single || []).filter(x => !x.on), subs = await mongoose.connection.db.collection('pushsubscriptions').find({}).toArray().catch(() => []), has = new Set(subs.map(x => String(x.userId || ''))), no = B.staff.filter(x => !has.has(String(x.staffId ?? x._id))), old = subs.filter(x => x.old), step = ['नीचे का WhatsApp बटन दबाएँ: link और तरीक़ा लिखा हुआ संदेश उन्हें चला जाएगा।', 'वे अपने फ़ोन में link खोलें, अपने login से जाएँ और ऊपर की पीली पट्टी में "🔔 सूचना चालू करें" → Allow दबाएँ।'];
      const S0 = mongoose.models.Staff, ph = new Map((one.length || no.length) && S0 ? (await S0.find({}).select('staffId phone').lean()).map(x => [String(x.staffId ?? x._id), C.phone10(x.phone)]) : []), wa = l => l.map(([id, n]) => ({ n, p: ph.get(id) || '' })).filter(x => x.p.length === 10);      // 🆕 💬
      if (one.length && one.length === (s?.single || []).length) add('app', 1, 'single', '📲', `${one.map(x => x.name).join(', ')} के फ़ोन पर रिमाइंडर नहीं पहुँच रहे`, 'एक-एक ग्राहक वाले रिमाइंडर इन्हीं के फ़ोन पर जाते हैं, और इनके फ़ोन में सूचना चालू नहीं है। चालू होते ही रुके हुए भी जाने लगेंगे।', [...step, 'किसी और के फ़ोन पर चाहिए तो सेटिंग्स → "रिमाइंडर किसके फ़ोन पर" में बदलें।'], { to: '/reports?tab=set&open=remind', btn: 'सेटिंग खोलें', wa: wa(one.map(x => [x.id, x.name])) });
      const rest = no.filter(x => !one.some(o => o.id === String(x.staffId ?? x._id))); if (rest.length) add('app', 2, 'nophone', '📄', `${rest.map(x => String(x.name).split(' ')[0]).join(', ')} को सुबह के काम की PDF नहीं मिल रही`, 'इनके फ़ोन में सूचना चालू नहीं है।', step, { to: '/reports?tab=set&open=remind', btn: 'किसका फ़ोन जुड़ा है, देखें', wa: wa(rest.map(x => [String(x.staffId ?? x._id), x.name])) });
      if (old.length) add('app', 2, 'oldlink', '🏠', `${old.length} फ़ोन पुराने link पर चल रहे हैं${[...new Set(old.map(x => x.userName).filter(Boolean))].length ? `: ${[...new Set(old.map(x => x.userName).filter(Boolean))].join(', ')}` : ''}`, 'Vercel का हर upload अपना अलग link बनाता है। उस link पर हमेशा उसी दिन का पुराना ऐप दिखता है और सूचना दो-दो आती है।', ['उस फ़ोन में VP Honda का पुराना icon हटाएँ।', 'Chrome में vp-honda-frontend.vercel.app खोलें, login करें, ⋮ → "Add to Home screen"।', 'रिमाइंडर पेज पर 🔔 चालू करें।']);
    }
    const st = await A.mailState().catch(e => ({ ok: false, why: e.message }));
    if (!st.ok) { add('app', 2, 'mail', '📧', 'OTP ईमेल पर नहीं जा रही', st.why || 'Render में Brevo की key या भेजने वाला ईमेल नहीं मिला। तब तक OTP सिर्फ़ आपके फ़ोन पर आती है।', ['Render → vp-honda-backend → Environment खोलें।', 'BREVO_API_KEY (xkeysib- से शुरू) और EMAIL_FROM भरें, फिर Save करें।', 'यहाँ वापस आकर 🔄 दबाएँ।']); }
    else ok('app', 'OTP ईमेल पर जा सकती है');
    // 🆕 ⏳ मालिक के अपने login पर भी OTP: उनका ईमेल भरा हो तभी जा सकती है
    const own = await A.owner().catch(() => null); if (own && st.ok && !own.email && await A.otpMode({ acc: own }).catch(() => '') === 'always') add('app', 1, 'ownmail', '🔐', 'आपके अपने login पर OTP नहीं लग रही', '"मेरा login" में OTP का ईमेल नहीं भरा है। इसलिए सिर्फ़ password से login हो रहा है और फिंगरप्रिंट भी चालू नहीं हो सकता।', ['ऊपर अपने नाम पर दबाएँ (फ़ोन में मेनू ☰ के सबसे नीचे "login, password")।', '"OTP का ईमेल" भरें, नीचे मौजूदा password लिखकर "सेव करें"।', '"🧪 OTP की जाँच करें" दबाकर देख लें कि ईमेल आ रहा है।']);
    // 🆕 📨 ग्राहक संदेश: चालू है पर रास्ता बंद
    const E = require('./msgEngine'), mc = await require('./contacts').conf(); if (mc.on) {
      const L = E.LAST, day = 864e5, sm = E.smsState(mc), bad = [L.email && Date.now() - L.email.at < day && `ईमेल: ${L.email.why}`, L.sms && Date.now() - L.sms.at < day && `SMS: ${L.sms.why}`].filter(Boolean);
      if (!st.ok && !sm.ok) add('app', 2, 'msg', '📨', 'ग्राहकों को अपने-आप संदेश नहीं जा रहे', `ईमेल: ${st.why || 'चालू नहीं'}। SMS: ${sm.why}।`, ['रिमाइंडर → "⚡ अपने-आप" खोलें, ऊपर दोनों रास्तों का हाल और हल लिखा है।'], { to: '/reminders?v=auto', btn: 'खोलें' });
      else if (bad.length) add('app', 3, 'msg', '📨', 'ग्राहक का कोई संदेश रुका', bad.join('। '), ['रिमाइंडर → "📜 भेजे हुए" में देखें कौन सा नहीं गया।'], { to: '/reminders?v=log', btn: 'देखें' }); else ok('app', 'ग्राहकों को संदेश अपने-आप जा रहे हैं');
    }
  });

  part('Excel और data', async () => {
    const D = await require('./billDates').health(), imp = { to: '/data-import', btn: '📥 इंपोर्ट केंद्र खोलें' };
    if (!D.records) add('data', 1, 'records', '📗', 'सर्विस की असली तारीख़ें अभी नहीं आईं', 'Excel की Record sheet नहीं चढ़ी है। तब तक bill अपनी छपी तारीख़ में गिने जाते हैं, और 24-11 जैसे दिन पर 49 bill एक साथ दिखते हैं।', ['इंपोर्ट केंद्र में वही Excel चुनें।', '"📗 सर्विस का रिकॉर्ड" पर टिक रहने दें और import करें।'], imp);
    else {
      if (D.pending) add('data', 1, 'dates', '📅', `${some(D.pending, 'bill', 'bill')} की गिनती अभी पुरानी तारीख़ में है`, 'Record sheet में सर्विस की असली तारीख़ है, पर इन पर अभी लगी नहीं।', ['नीचे का बटन दबाएँ, कुछ सेकंड में ठीक हो जाएगा।'], { act: 'dates', btn: 'अभी ठीक करें' });
      if (D.heapBills) add('data', 2, 'heap', '📚', `${D.heapBills} bill एक ही दिन में चढ़े हुए हैं`, `${D.heap.map(h => `${C.fmtD(C.parseD(h.d))} को ${h.n}`).join(', ')}। इनकी Record sheet वाली पंक्ति नहीं मिली, इसलिए असली दिन पता नहीं।`, ['Excel की Record sheet में इन ग्राहकों की पंक्ति और Invoice No भरें।', 'फिर Excel दोबारा import करें।'], imp);
      if (!D.pending && !D.heapBills) ok('data', `${D.bills} सर्विस bill अपनी असली तारीख़ में गिने जा रहे हैं`);
    }
    for (const [l, w, max, form] of [['बिक्री', 'नई बिक्री', 10, 'नई बिक्री का फ़ॉर्म भरें'], ['सर्विस', 'सर्विस', 4, 'सर्विस का फ़ॉर्म भरें'], ['रसीद', 'पैसे की रसीद', 7, 'रसीदें पेज पर रसीद बनाएँ'], ['माल की ख़रीद', 'Parts की ख़रीद', 25, 'Parts का फ़ॉर्म भरें']]) {
      const d = last(l), n = age(d);
      if (n === null) add('data', 3, `none:${l}`, '📥', `${w} अभी तक एक भी दर्ज नहीं`, 'इसके बिना Dashboard में यह हिस्सा ख़ाली दिखेगा।', [`${form}, या Excel import करें।`], imp);
      else if (n > max) add('data', 2, `old:${l}`, '📥', `${n} दिन से कोई ${w} दर्ज नहीं`, `आख़िरी ${C.fmtD(C.parseD(d))} की है। सच में नहीं हुई तो ठीक है, नहीं तो Dashboard अधूरा है।`, [`${form}, या नई Excel import करें।`], imp);
      else ok('data', `${w}: आख़िरी ${n === 0 ? 'आज' : n === 1 ? 'कल' : `${n} दिन पहले`}`);
    }
    // 🆕 ख़रीद की पाँचों sheet (Parts, RAJ, Akash, AcS_SUR, AcS SAHU) में से कोई छूटी तो नहीं
    const xs = new Map(); for (const x of B.flow.ins) if (x.source === 'excel') { const k = V.sheetOf(x), e = xs.get(k) || { n: 0, amt: 0, last: '' }; e.n++; e.amt += Number(x.total) || 0; if (x.date > e.last) e.last = x.date; xs.set(k, e); }
    if (xs.size) {
      const no = [...V.SHEETS.parts, ...V.SHEETS.acc].map(s => s[0]).filter(s => !xs.has(s)), say = [...xs].map(([k, e]) => `${k} ${e.n}`).join(', ');
      if (no.length) add('data', no.includes('Parts') || no.includes('RAJ') ? 1 : 2, 'sheets', '🧾', `Excel की ${no.join(', ')} sheet का माल ऐप में नहीं आया`, `उसके parts stock और "आया" में नहीं जुड़े, इसलिए गिनती कम दिखेगी। अभी आई हुई: ${say}।`, ['इंपोर्ट केंद्र में नई Veh Details Excel चुनें।', '"🔩 Parts ख़रीद" और "🎁 Accessories ख़रीद" पर टिक रहने दें और import करें।', 'फिर भी यही दिखे तो देखें कि Excel में sheet का नाम ठीक यही है।'], imp);
      else ok('data', `ख़रीद की पाँचों sheet आ चुकी हैं: ${say} पंक्तियाँ`);
    }
    const [y, m] = T.split('-').map(Number), prevM = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`, xl = B.pnl.filter(r => r.source !== 'app').map(r => `${r.y}-${String(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].indexOf(r.m) + 1).padStart(2, '0')}`);
    if (!xl.length) add('data', 2, 'pnl', '💹', 'मुनाफ़े का हिसाब (P&L) अभी नहीं आया', 'यह Excel की Summary sheet से आता है।', ['इंपोर्ट केंद्र में Excel चुनकर "📊 Profit & Loss" import करें।'], imp);
    else if (!xl.includes(prevM) && +T.slice(8) >= 5) add('data', 2, 'pnl', '💹', `${hiMon(prevM)} का मुनाफ़ा अभी नहीं आया`, `आख़िरी महीना ${hiMon(xl.sort().at(-1))} है।`, ['Excel की Summary में नया महीना भरें।', 'इंपोर्ट केंद्र से वही Excel दोबारा import करें।'], imp);
    else ok('data', `P&L ${hiMon(xl.sort().at(-1))} तक आ चुका है`);
  });

  part('bill', async () => {
    const { planDuplicates } = require('../routes/invoices'), Inv = mongoose.models.Invoice, all = await Inv.find({}).lean(), plan = planDuplicates(all), dup = { to: '/data-import', btn: '🧹 दोहरे bill देखें' };
    if (plan.drop.length) add('bill', 1, 'dup', '🧹', `${some(plan.drop.length, 'दोहरा bill', 'दोहरे bill')}`, 'एक ही bill दो बार गिना जा रहा है, इसलिए बिक्री और parts ज़्यादा दिख सकते हैं।', ['इंपोर्ट केंद्र में "🧹 दोहरे bill" खोलें।', 'सूची देखकर एक बार में हटाएँ। 60 दिन तक वापस ला सकते हैं।'], { ...dup, who: names(plan.drop, d => `#${d.number || '—'} ${d.customer || ''}`) }); else ok('bill', 'कोई दोहरा bill नहीं');
    if (plan.clash?.length) add('bill', 2, 'clash', '🔀', `${some(plan.clash.length, 'नंबर पर', 'नंबरों पर')} दो अलग bill हैं`, 'एक ही नंबर दो ग्राहकों पर है। ऐप ने कोई bill छोड़ा नहीं है।', ['इंपोर्ट केंद्र → "🧹 दोहरे bill" में "आप देखें" वाली सूची खोलें।', 'जिसका नंबर ग़लत है उसे खोलकर Edit करें।'], dup);
    const left = all.filter(i => !plan.drop.some(d => d.id === String(i._id))), veh = l => { const v = l.filter(i => K.typeOf(i) === 'vehicle').length; return [v && `गाड़ी के ${v}`, l.length - v && `पार्ट्स / सर्विस के ${l.length - v}`].filter(Boolean).join(', '); };
    const able = l => l.filter(i => can?.has(String(i._id))).length, heal = l => (able(l) ? { act: 'bills', btn: `${able(l)} bill अपने-आप ठीक करें` } : { to: '/data-import', btn: '📥 इंपोर्ट केंद्र खोलें' }), first = l => { const n = able(l), v = l.filter(i => K.typeOf(i) === 'vehicle').length; return [n && `नीचे का बटन दबाएँ: ${n} bill की बिक्री Excel में मिल गई है, उनमें नंबर और रक़म भर जाएगी।`, v > n && `गाड़ी के ${v - n} bill की बिक्री Excel में नहीं मिली (चेसिस, फ़ोन, नाम तीनों से देखा)। इनकी PDF फिर से डालनी होगी।`].filter(Boolean); };      // 🆕
    // 🆕 बटन दबाने से असल में कितने ठीक होंगे, पहले ही गिन लो: जो नहीं हो सकते उनके लिए बटन दिखाकर घुमाओ मत
    const sickV = left.filter(i => K.typeOf(i) === 'vehicle' && K.isPdf(i) && !i.editedAt && (K.isJunkNo(i) || K.amountOf(i) <= 0)), can = sickV.length ? await require('./billImport').healable(sickV).catch(() => null) : null;
    const junk = left.filter(K.isJunkNo), junk0 = junk.filter(i => K.amountOf(i) <= 0).length; if (junk.length) add('bill', 2, 'junk', '🔢', `${some(junk.length, 'bill', 'bill')} का नंबर नहीं पढ़ा गया`, `${veh(junk)}। ये पुराने PDF import से हैं: तब नंबर साफ़ नहीं आया था, इसलिए ऐप ने अस्थायी नंबर दे दिया।${junk0 ? ` इनमें से ${junk0} की रक़म भी ₹0 है, वह भी साथ ही ठीक होगी।` : ''}`, [...first(junk), 'जो बच जाएँ उनकी PDF इंपोर्ट केंद्र में फिर से डालें। नया reader असली नंबर पढ़ लेता है और उसी bill को ठीक करता है, दोहरा नहीं बनाता।', 'एक-दो ही हों तो Invoice पेज पर bill खोलकर "✏️ Edit" से नंबर लिख दें।'], { ...heal(junk), who: names(junk, i => i.customerName) });
    const nil = left.filter(i => K.amountOf(i) <= 0), free = nil.filter(i => K.typeOf(i) !== 'vehicle' && /free/i.test(i.serviceType || '')), zero = nil.filter(i => !free.includes(i) && !K.isJunkNo(i));      // 🆕 जिनका नंबर भी नहीं पढ़ा गया वे ऊपर वाली पंक्ति में ही हैं, दो बार नहीं      // 🆕 free सर्विस ₹0 ही होती है — गड़बड़ नहीं
    if (free.length) ok('bill', `${free.length} free सर्विस ₹0 की हैं (यह ठीक है)`);
    if (zero.length) add('bill', 2, 'zero', '0️⃣', `${some(zero.length, 'bill', 'bill')} ₹0 के हैं`, `${veh(zero)}। इनकी रक़म कमाई में नहीं जुड़ रही।`, [...first(zero), 'जो बच जाएँ उनकी PDF इंपोर्ट केंद्र में फिर से डालें। नया reader रक़म भी पढ़ लेता है और पुराने को ही ठीक करता है।', 'PDF न हो तो bill खोलकर "✏️ Edit" से parts और दाम भरें।'], { ...heal(zero), who: names(zero, i => `#${i.invoiceNumber || '—'} ${i.customerName || ''}`) });
    const nodate = all.filter(i => !K.countDay(i)); if (nodate.length) add('bill', 2, 'nodate', '📆', `${some(nodate.length, 'bill', 'bill')} में तारीख़ नहीं`, 'ये किसी महीने में नहीं गिने जाते।', ['bill खोलकर तारीख़ भरें।'], { to: '/invoice-management', btn: 'Invoice पेज खोलें', who: names(nodate, i => `#${i.invoiceNumber || '—'} ${i.customerName || ''}`) });
    if (!junk.length && !zero.length && !nodate.length) ok('bill', 'हर bill में नंबर, तारीख़ और रक़म है');
  });

  part('ग्राहक', async () => {
    const nm = c => c.customerName || c.name || '—', full = await mongoose.models.Customer.find({}).select('customerName name phone mobileNo chassisNo registrationNo invoiceDate').lean(), go = { to: '/customers', btn: 'ग्राहक पेज खोलें' };
    const noPh = full.filter(c => C.phone10(c.phone || c.mobileNo).length !== 10); if (noPh.length) add('cust', 2, 'phone', '📵', `${some(noPh.length, 'ग्राहक', 'ग्राहकों')} का फ़ोन नंबर नहीं या ग़लत`, 'इन्हें सर्विस, बीमा या पैसे की याद नहीं दिलाई जा सकती।', ['ग्राहक खोलें → ✏️ → सही 10 अंक का नंबर भरें।'], { ...go, who: names(noPh, nm) }); else ok('cust', 'हर ग्राहक का फ़ोन नंबर है');
    const noDate = full.filter(c => C.parseD(c.invoiceDate) === null); if (noDate.length) add('cust', 2, 'saledate', '📆', `${some(noDate.length, 'ग्राहक', 'ग्राहकों')} की बिक्री की तारीख़ ख़ाली है`, 'ये बिक्री की गिनती में नहीं आते और इनकी पहली सर्विस की याद नहीं बनती।', ['Excel की Customer Detail (cost_detl) में तारीख़ भरकर दोबारा import करें, या ग्राहक खोलकर भरें।'], { ...go, who: names(noDate, nm) });
    const by = new Map(); for (const c of full) { const k = K.frameKey(c.chassisNo); if (k) by.set(k, [...(by.get(k) || []), c]); }
    const twice = [...by.values()].filter(l => l.length > 1); if (twice.length) add('cust', 2, 'twice', '👯', `${some(twice.length, 'गाड़ी', 'गाड़ियाँ')} दो ग्राहकों के नाम पर`, 'एक ही चेसिस नंबर दो जगह है, इसलिए बिक्री एक ज़्यादा गिनी जा रही है।', ['दोनों ग्राहक खोलकर देखें कि सही कौन है।', 'ग़लत वाले का चेसिस नंबर सुधारें या उसे हटाएँ।'], { ...go, who: names(twice, l => l.map(nm).join(' / ')) });
    const noCh = full.filter(c => C.parseD(c.invoiceDate) !== null && !K.frameKey(c.chassisNo)); if (noCh.length) add('cust', 3, 'chassis', '🔖', `${some(noCh.length, 'ग्राहक', 'ग्राहकों')} का चेसिस नंबर नहीं`, 'चेसिस से ही बिक्री, स्टॉक, RTO और सर्विस एक गाड़ी पर जुड़ते हैं।', ['ग्राहक खोलकर चेसिस नंबर भरें।'], { ...go, who: names(noCh, nm) });
    const bad = B.docs.length ? H.SEC.legal(B, P, me).docs.bad : 0; if (bad) add('cust', 3, 'docs', '📂', `${some(bad, 'ग्राहक', 'ग्राहकों')} के काग़ज़ अधूरे`, 'बीमा और claim के लिए VP बिल, आधार, PAN और Chassis Trace चाहिए।', ['काग़ज़ पेज पर ग्राहक खोलकर बाक़ी फ़ोटो डालें।'], { to: '/documents', btn: 'काग़ज़ खोलें' });
    // 🆕 📅 बीमे के काग़ज़ में साल ग़लत (2027 की जगह 2026)
    { const DF = require('./docFolders'), T0 = B.today, sold = new Map(B.cust.map(c => [`${String(c.customerName || c.name || '').toLowerCase().replace(/\s+/g, '')}|${C.phone10(c.phone || c.mobileNo)}`, String(c.invoiceDate || '').slice(0, 10)])), best = new Map(); for (const d of B.docs) if (d.docType === 'insurance' && d.expiryDate) { const k = `${String(d.customerName || '').toLowerCase().replace(/\s+/g, '')}|${C.phone10(d.customerPhone)}`, e = DF.expiryOf(d, T0, sold.get(k) || ''), v = e?.fix || d.expiryDate; if (!best.has(k) || v > best.get(k).v) best.set(k, { v, e, d }); }
      const typo = [...best.values()].filter(x => x.e?.st === 'typo'); if (typo.length) add('cust', 2, 'insyear', '📅', `${typo.length} काग़ज़ में बीमे का साल ग़लत लगता है`, 'policy गाड़ी बिकने से पहले या उसी समय ख़त्म दिख रही है।', ['Document Wallet में उस नाम पर "✅ … कर दें" दबाएँ।'], { to: '/documents?show=exp', btn: '📅 देखें', who: names(typo, x => x.d.customerName) }); }
  });

  part('गाड़ी और RTO', async () => {
    const st = B.stock, over = (st?.models || []).filter(m => m.over > 0), R = B.rto.rows;
    if (!st?.hasChallan) add('veh', 2, 'challan', '🚚', 'गाड़ियों का स्टॉक नहीं आया', 'चालान sheet import नहीं हुई, इसलिए कितनी गाड़ियाँ खड़ी हैं यह पता नहीं।', ['इंपोर्ट केंद्र से Excel की Challan sheet import करें।'], { to: '/data-import', btn: '📥 इंपोर्ट केंद्र खोलें' });
    else if (over.length) add('veh', 2, 'over', '🚚', `${some(over.length, 'मॉडल', 'मॉडल')} आए कम, बिके ज़्यादा दिखते हैं`, 'कोई चालान ऐप में नहीं चढ़ा, या बिक्री में मॉडल का नाम अलग लिखा है। स्टॉक की गिनती इनमें ग़लत होगी।', ['Excel की Challan sheet में छूटी गाड़ियाँ भरें और दोबारा import करें।', 'नाम अलग हो तो ग्राहक में मॉडल का नाम ठीक करें।'], { to: '/vehicle-stock', btn: 'गाड़ी स्टॉक खोलें', who: names(over, m => `${m.model}: ${m.over} ज़्यादा`) }); else ok('veh', 'गाड़ी स्टॉक और बिक्री आपस में मिलते हैं');
    const old = (st?.models || []).filter(m => m.inStock && m.ageDays > 60); if (old.length) add('veh', 3, 'aged', '🕰️', `${old.reduce((t, m) => t + m.inStock, 0)} नई गाड़ियाँ 60 दिन से ज़्यादा से खड़ी`, 'पुरानी गाड़ी में पैसा अटकता है और दाम घटता है।', ['ग्राहक को पहले यही गाड़ियाँ दिखाएँ।', 'इन पर छोटा ऑफ़र या accessories दें।'], { to: '/vehicle-stock', btn: 'गाड़ी स्टॉक खोलें', who: names(old, m => `${m.model} (${m.inStock})`) });
    const pen = R.filter(x => x.stage === 'penalty'), nod = R.filter(x => x.stage === 'noins');
    if (pen.length) add('veh', 1, 'rto', '🚗', `${pen.length} RTO पर पेनल्टी लग रही है`, 'बीमे के 7 दिन बाद RTO न कटे तो रोज़ का नुक़सान है।', ['RTO पेज पर सबसे ऊपर वालों का आज ही कटवाएँ।', 'कट चुका हो तो वहीं "✅ RTO हो गया" दबाएँ।'], { to: '/rto', btn: 'RTO पेज खोलें', who: names(pen, x => x.name) }); else if (B.rto.has) ok('veh', 'किसी RTO पर पेनल्टी नहीं');
    if (nod.length) add('veh', nod.some(x => x.sold > 3) ? 1 : 2, 'rtonod', '🛡️', `${nod.length} बिकी गाड़ी का बीमा नहीं हुआ`, 'Excel और ऐप, दोनों में बीमे की तारीख़ ख़ाली है। बीमे के बिना RTO नहीं हो सकता और गाड़ी सड़क पर नहीं चल सकती।', ['बीमा नहीं हुआ है तो आज कराएँ।', 'हो चुका है तो RTO पेज पर "🛡️ बीमा हो गया" दबाकर तारीख़ भरें। उसी दिन से RTO के 7 दिन गिने जाएँगे।'], { to: '/rto', btn: 'RTO पेज खोलें', who: names(nod, x => `${x.name}${x.sold !== null ? ` (बिके ${x.sold} दिन)` : ''}`) });
  });

  part('Parts', async () => {
    const S = H.SEC.parts(B, P, me), goods = B.parts.filter(p => !isWork(V.codeOf(p), V.nameOf(p))), est = goods.filter(p => p.est && !p.stockSetAt), noP = goods.filter(p => !Number(p.mrp) && !Number(p.unitPrice)), tw = V.twins(B.parts), go = (tab, btn) => ({ to: `/parts?tab=${tab}`, btn });
    if (S.need.length) add('parts', 1, 'need', '🔧', `${some(S.need.length, 'part', 'parts')} आने वाली सर्विस में कम पड़ेंगे`, 'ग्राहक आएगा और part नहीं होगा।', ['ऊपर लिखे parts मँगा लें।', 'आते ही "＋ Parts" फ़ॉर्म से stock जोड़ें।'], { to: '/reminders?type=parts', btn: 'पूरी सूची देखें', who: names(S.need, p => `${p.name}: ${p.short} कम`) });
    if (S.order.length) add('parts', 2, 'order', '📦', `${some(S.order.length, 'चलने वाला part', 'चलने वाले parts')} ख़त्म या कम`, 'ये पिछले 90 दिन में लगे हैं।', ['Parts पेज के "🛒 क्या मँगाना है" से सूची copy करके मँगाएँ।'], { ...go('board', 'Parts पेज खोलें'), who: names(S.order, p => p.name) }); else ok('parts', 'जो parts चलते हैं वे सब दुकान में हैं');
    if (est.length) add('parts', 3, 'count', '🔢', `${est.length} parts कभी गिने नहीं गए`, 'इनका stock ख़रीद में से bill घटाकर निकाला है, दुकान में असल गिनती अलग हो सकती है।', ['रोज़ 10–15 parts गिनकर Parts पेज पर "गिनकर भरें" करें।'], go('list&show=est', 'गिनना शुरू करें'));
    if (tw.length) add('parts', 3, 'twins', '👯', `${some(tw.length, 'part', 'parts')} दो नाम से हैं`, 'एक ही part दो पंक्तियों में है, इसलिए stock बँटा हुआ दिखता है।', ['Parts पेज → stock सूची में "जोड़ें" दबाकर एक करें।'], { ...go('list', 'stock सूची खोलें'), who: names(tw, l => V.nameOf(l[0])) });
    if (noP.length) add('parts', 3, 'price', '💲', `${some(noP.length, 'part', 'parts')} का दाम नहीं`, 'इनसे bill बनाते समय दाम हाथ से भरना पड़ेगा।', ['Parts पेज पर part खोलकर MRP भरें।'], { ...go('list', 'stock सूची खोलें'), who: names(noP, V.nameOf) });
  });

  part('पैसा', async () => {
    if (B.sura) { const S = B.sura, go = { to: '/surana?tab=bad', btn: '🤝 सुराना पोर्टल खोलें' }, old = age(S.z);      // 🆕 🤝
      if (S.open) add('money', 1, 'suraopen', '📊', 'सुराना के Statement में Opening Balance ग़लत है', `पिछले साल के Closing से ${C.rs(S.openDiff)} का फ़र्क़ है।`, ['"सुराना को भेजें" से संदेश भेजकर नया Statement मँगाएँ।'], go);
      if (S.n - S.open > 0) add('money', 2, 'sura', '🤝', `सुराना के Statement और आपके Ledger में ${some(S.n - S.open, 'entry', 'entries')} अलग`, `कुल फ़र्क़ ${C.rs(Math.abs(S.diff))}।`, ['हर entry दबाकर देखें कि ग़लती किसकी है।', 'सुराना वाली उन्हें भेजें, अपनी Excel में ठीक करें।'], { ...go, who: S.top.map(x => x.t).slice(0, 5) }); else if (!S.open) ok('money', 'सुराना का Statement और आपका Ledger बराबर हैं');
      if (old > 40) add('money', 3, 'suraold', '📅', `सुराना का Statement ${old} दिन पुराना है`, `${C.fmtD(C.parseD(S.z))} तक का ही है।`, ['सुराना से नया Statement मँगाकर "file डालें" से चढ़ाएँ।'], { to: '/surana', btn: '🤝 खोलें' }); }
    const p = B.brief?.payment, tr = await (mongoose.models.PaymentTracker.find({ status: 'active' }).select('customerName type dueDate startDate pendingAmount entries.amount emiAmount totalEmis').lean()), nod = tr.filter(t => t.type !== 'emi' && !t.dueDate && C.trackerDue(t).remaining > 0);
    if (p?.overdue) add('money', 1, 'overdue', '💳', `${some(p.overdue, 'ग्राहक', 'ग्राहकों')} के पैसे की तारीख़ निकल गई`, `कुल बाक़ी ${C.rs(B.due.total)} है।`, ['रिमाइंडर पेज से WhatsApp या फ़ोन करें।', 'नई तारीख़ दें तो वहीं बदलें, पैसा आए तो दर्ज करें।'], { to: '/reminders?type=payment', btn: 'सूची खोलें', who: names([...p.late, ...p.top.filter(x => x.left < 0)].filter((x, i, a) => a.findIndex(y => y.id === x.id) === i), x => x.name) }); else ok('money', 'किसी के पैसे की तारीख़ नहीं निकली');
    if (nod.length) add('money', 3, 'nodue', '📆', `${some(nod.length, 'बाक़ी पैसे में', 'बाक़ी पैसों में')} देने की तारीख़ नहीं`, 'तारीख़ के बिना ऐप याद नहीं दिला सकता।', ['Payments पेज पर नाम खोलकर तारीख़ भरें।'], { to: '/payments', btn: 'Payments खोलें', who: names(nod, t => t.customerName) });
  });

  // 🆕 🧾 पक्के बिल, GST, ITR, बैंक, लोन: आपस में कहाँ नहीं मिलता (utils/ownerCheck.js). पूरी सूची: मेरा पूरा हिसाब → मिलान
  part('GST, ITR, बैंक', async () => {
    const y = +T.slice(5, 7) >= 4 ? +T.slice(0, 4) : +T.slice(0, 4) - 1, L = (await require('./ownerCheck').run(y)).list.filter(x => x.g !== 'app' && x.k !== 'sur'), IC = { buy: '📸', gst: '🧾', itr: '📘', bank: '🏦', loan: '📉' }, bad = L.filter(x => x.lv === 'bad'), wait = L.filter(x => x.lv === 'wait');
    for (const x of bad.slice(0, 6)) add('book', 2, `book:${x.k}`, IC[x.g] || '🧾', x.t, x.n.map(v => v.join(': ')).join(' · ') || 'दो जगह की रक़म आपस में नहीं मिलती।', [x.x], { to: x.to || '/my-business?tab=match', btn: x.btn || '✅ मिलान खोलें' });
    if (bad.length > 6) add('book', 2, 'bookmore', '✅', `${bad.length - 6} और बातें नहीं मिलतीं`, 'पक्के बिल, Excel, GST, ITR, बैंक और लोन का आपसी मिलान।', ['"आपस में मिलान" में पूरी सूची है।'], { to: '/my-business?tab=match', btn: '✅ मिलान खोलें' });
    if (wait.length) add('book', 3, 'bookwait', '📥', `GST, ITR या बैंक के काग़ज़ डालने बाक़ी`, `${wait.slice(0, 3).map(x => x.t).join('। ')}${wait.length > 3 ? ` और ${wait.length - 3}` : ''}।`, ['"मेरा पूरा हिसाब" में table देखें: क्या डालना बाक़ी है, कहाँ से उतरेगा।'], { to: '/my-business?tab=home', btn: '💼 क्या बाक़ी है, देखें' });
    if (!bad.length) ok('book', wait.length ? 'जो काग़ज़ डाले हैं, वे आपस में मिलते हैं' : 'बिल, GST, ITR, बैंक और लोन सब आपस में मिलते हैं');
  });

  // 🆕 🛡️ EW: पैसा लिया पर policy नहीं, दोहरी policy, sheet में छूटी, नाम ख़ाली
  part('EW', async () => {
    const K = await require('./ewBook').load(), go = (tab, btn) => ({ to: `/ew?tab=${tab}`, btn }), inr = v => C.rs(v); if (!K.has) { add('data', 3, 'ew', '🛡️', 'EW की sheet अभी नहीं आई', 'Excel की "EW 25" sheet से पता चलता है कि किस ग्राहक की policy आई और किसकी नहीं।', ['इंपोर्ट केंद्र में Veh Details Excel चुनें।', '"🛡️ EW (EW 25)" पर टिक रखकर import करें।'], { to: '/data-import', btn: '📥 इंपोर्ट केंद्र खोलें' }); return; }
    const late = K.wait.filter(c => c.d && Date.parse(B.today) - Date.parse(c.d) > 10 * 864e5), noX = K.list.filter(p => p.cmp === 'noX'), noS = K.list.filter(p => p.cmp === 'noS'), dup = K.list.filter(p => p.err.length), blank = K.real.filter(p => p.st === 'sug' || p.st === 'none');
    if (late.length) add('money', 2, 'ewwait', '🛡️', `${some(late.length, 'ग्राहक', 'ग्राहकों')} से EW का पैसा लिया, policy नहीं आई`, 'गाड़ी बिके 10 दिन से ज़्यादा हो गए।', ['सुराना से इनकी EW बनवाएँ।', 'आ चुकी हो तो EW पेज पर उस policy के आगे ग्राहक चुनें।'], { ...go('wait', '🛡️ सूची खोलें'), who: names(late, c => c.n) });
    if (K.twins.length) add('money', 2, 'ewtwin', '👯', `${some(K.twins.length, 'ग्राहक', 'ग्राहकों')} पर दो-दो EW लगी हैं`, `सुराना ने दोनों के पैसे लिए, एक ज़्यादा है। क़रीब ${inr(K.twins.reduce((t, x) => t + x[1].amt, 0))}।`, ['EW पेज से सुराना को लिखें और एक का पैसा वापस लें।'], { ...go('twin', 'देखें'), who: names(K.twins, x => x[0].c?.n || '') });
    if (noX.length || dup.length || noS.length) add('data', 2, 'ewsheet', '🧾', 'EW sheet और सुराना के Statement में फ़र्क़', [noX.length && `${noX.length} policy sheet में नहीं चढ़ीं`, noS.length && `${noS.length} policy Statement में नहीं`, dup.length && `${dup.length} जगह नंबर दोहरा लिखा है`].filter(Boolean).join(', '), ['EW पेज पर "⚖️ सुराना से मिलान" में हर एक के साथ लिखा है कि क्या सुधारना है।'], go('cmp', 'मिलान खोलें'));
    if (blank.length) add('data', 3, 'ewname', '📝', `${blank.length} EW policy पर ग्राहक का नाम नहीं`, 'ऐप ने बिक्री की तारीख़ से सुझाव रखे हैं, देखकर पक्का करना है।', ['EW पेज पर "📝 नाम भरना है" खोलें।', 'दिन के हिसाब से देखकर "सब सही हैं" दबाएँ।'], go('fill', 'नाम भरें')); else ok('data', 'हर EW policy पर ग्राहक का नाम है');
  });

  part('स्टाफ़', async () => {
    const S = mongoose.models.Staff, list = S ? await S.find({ active: { $ne: false } }).select('staffId name position phone email monthlySalary joinDate').lean() : [], sid = s => String(s.staffId ?? s._id), go = { to: '/staff-management', btn: 'स्टाफ़ पेज खोलें' };
    const miss1 = (k, lv, ic, l, t, why, fix) => { if (l.length) add('staff', lv, k, ic, t, why, fix, { ...go, who: names(l, s => s.name) }); };
    miss1('pos', 2, '🏷️', list.filter(s => !s.position), `${list.filter(s => !s.position).length} स्टाफ़ का पद नहीं लिखा`, 'पद से ही तय होता है कि popup और Dashboard में उन्हें क्या दिखे।', ['स्टाफ़ पेज → नाम → ✏️ → पद भरें।']);
    miss1('mailS', 2, '📧', list.filter(s => !/@/.test(s.email || '')), `${list.filter(s => !/@/.test(s.email || '')).length} स्टाफ़ का ईमेल नहीं`, 'उनके login की OTP उन्हें नहीं, सिर्फ़ आपके फ़ोन पर आएगी।', ['स्टाफ़ पेज → नाम → ✏️ → ईमेल भरें।']);
    miss1('phS', 3, '📵', list.filter(s => C.phone10(s.phone).length !== 10), `${list.filter(s => C.phone10(s.phone).length !== 10).length} स्टाफ़ का फ़ोन नंबर नहीं`, 'छुट्टी और काम की सूचना में नंबर काम आता है।', ['स्टाफ़ पेज → नाम → ✏️ → फ़ोन भरें।']);
    const noSal = B.books.filter(L => L.active && L.e.type !== 'rent' && !(L.rateNow > 0)); if (noSal.length) add('staff', 2, 'sal', '💵', `${some(noSal.length, 'कर्मचारी', 'कर्मचारियों')} का वेतन नहीं भरा`, 'इनका हिसाब ₹0 दिख रहा है।', ['सैलरी पेज → नाम → वेतन भरें।'], { to: '/salary-management', btn: 'सैलरी पेज खोलें', who: names(noSal, L => L.e.name) });
    const days = []; for (let d = T; days.length < 4; d = SL.addDays(d, -1)) if (new Date(`${d}T00:00:00Z`).getUTCDay() && d !== T) days.push(d);
    const att = await mongoose.models.Attendance.find({ date: { $gte: days.at(-1) } }).select('staffId date checkInTime checkOutTime status').lean(), seen = new Set(att.filter(a => a.checkInTime || a.status === 'Leave').map(a => `${a.staffId}|${a.date}`));
    const gone = list.filter(s => (!s.joinDate || String(s.joinDate).slice(0, 10) <= days.at(-1)) && days.slice(0, 3).every(d => !seen.has(`${sid(s)}|${d}`)) && !B.leaves.some(l => String(l.staffId) === sid(s) && l.status === 'approved'));
    if (gone.length) add('staff', 1, 'gone', '🕘', `${some(gone.length, 'कर्मचारी', 'कर्मचारियों')} की 3 दिन से हाज़िरी नहीं`, 'हाज़िरी न लगे तो वेतन में छुट्टी गिनी जाती है।', ['उनसे पूछें कि फ़ोन से हाज़िरी क्यों नहीं लगी (GPS बंद, दूरी, login)।', 'आए थे तो हाज़िरी डैशबोर्ड से दिन ठीक करें।', 'काम छोड़ चुके हों तो स्टाफ़ पेज से "काम छोड़ा" करें।'], { to: '/attendance-dashboard', btn: 'हाज़िरी डैशबोर्ड खोलें', who: names(gone, s => s.name) });
    const y1 = days[0], noOut = att.filter(a => a.date === y1 && a.checkInTime && !a.checkOutTime); if (noOut.length) add('staff', 3, 'out', '🚪', `${some(noOut.length, 'कर्मचारी ने', 'कर्मचारियों ने')} ${C.fmtD(C.parseD(y1))} को जाने का समय नहीं लगाया`, 'पूरे दिन के घंटे नहीं गिने जा सके।', ['शाम को check-out दबाने की याद दिलाएँ।'], { to: '/attendance-dashboard', btn: 'हाज़िरी डैशबोर्ड खोलें', who: names(noOut, a => list.find(s => sid(s) === String(a.staffId))?.name) });
    const wait = B.leaves.filter(l => l.status === 'manager_ok' || l.status === 'pending'); if (wait.length) add('staff', 2, 'leave', '🌴', `छुट्टी के ${wait.length} आवेदन पर फ़ैसला बाक़ी`, 'फ़ैसला न हो तो दिन "बिना मंज़ूरी" गिना जाता है।', ['छुट्टी पेज पर मंज़ूर या नामंज़ूर करें।'], { to: '/leave', btn: 'छुट्टी पेज खोलें', who: names(wait, l => l.staffName) });
    if (!out.some(x => x.a === 'staff')) ok('staff', 'हर स्टाफ़ का पद, ईमेल, वेतन और हाज़िरी ठीक है');
  });

  // 🆕 😴 किन पेजों में बहुत दिन से कुछ नया नहीं — कौन सा पेज रखना है, यह इसी से तय हो
  part('पेज', async () => {
    const at = async (n, f = 'createdAt') => { const X = mongoose.models[n]; if (!X) return null; const d = (await X.find({}).sort({ [f]: -1 }).limit(1).select(f).lean())[0]; return d?.[f] ? Date.parse(d[f]) || 0 : 0; };
    const L = [['Visitors (इंक्वायरी)', 'Visitor', '/visitors'], ['Quotation', 'Quotation', '/quotation'], ['Pickup-Drop', 'PickupDrop', '/pickup-drop'], ['रसीदें', 'PaymentReceipt', '/received-payments'], ['Team Chat', 'Message', '/chat'], ['दैनिक रिपोर्ट (SOP)', 'SopEntry', '/sop'], ['Documents', 'VpDocument', '/documents']], out = [];
    for (const [l, n, to] of L) { const t = await at(n); if (t === null) continue; const days = t ? Math.floor((Date.now() - t) / 864e5) : null; if (days === null || days >= 60) out.push({ l, to, days }); }
    if (out.length) add('app', 3, 'idle', '😴', `${out.map(x => x.l).join(', ')}: 60 दिन से कुछ नया नहीं`, 'या तो यह काम होता नहीं, या कहीं और लिखा जा रहा है।', ['काम का है तो स्टाफ़ से भरवाएँ।', 'काम का नहीं है तो Claude को पेज का नाम बता दें, वह हटा देगा। data फिर भी सुरक्षित रहेगा।'], { who: out.map(x => `${x.l}: ${x.days === null ? 'कभी नहीं भरा' : `${x.days} दिन पहले`}`) });
    else ok('app', 'हर पेज पिछले 60 दिन में इस्तेमाल हुआ है');
  });

  part('सेटिंग्स', async () => {
    const s = B.shop || {}, stamp = await mongoose.models.ShopSettings.findOne({ key: 'stamp' }).select('stamp').lean(), go = sec => ({ to: `/reports?tab=set&open=${sec}`, btn: '⚙️ यहीं भरें' });
    if (!s.shopLat) add('set', 1, 'gps', '📍', 'शोरूम की GPS जगह नहीं भरी', 'बिना इसके फ़ोन से हाज़िरी की दूरी नहीं जाँची जा सकती।', ['शोरूम के दरवाज़े पर खड़े होकर सेटिंग्स → हाज़िरी में "📍 यही जगह लें" दबाएँ।'], go('att')); else ok('set', `हाज़िरी ${s.allowedRadius || 100} मीटर के अंदर लगती है`);
    if (!s.leaveManagerId) add('set', 2, 'mgr', '🌴', 'छुट्टी का मैनेजर नहीं चुना', 'ऐप पद देखकर अंदाज़ा लगा रहा है कि पहली मंज़ूरी कौन देगा।', ['सेटिंग्स → छुट्टी में मैनेजर चुनें।'], go('leave'));
    if (!s.attendanceRulesStartDate) add('set', 3, 'rules', '📋', 'वेतन कटने के नियम चालू नहीं', 'अभी ग़ैरहाज़िरी और देर पर अपने-आप कटौती नहीं हो रही।', ['सेटिंग्स → हाज़िरी में "नियम कब से" में 1 जनवरी 2027 भरें।'], go('att'));
    if (!s.salesTarget) add('set', 3, 'goal', '🎯', 'महीने की बिक्री का लक्ष्य नहीं लिखा', 'लक्ष्य हो तो Dashboard और सेल्स के popup में रफ़्तार दिखती है।', ['सेटिंग्स → लक्ष्य में गाड़ियों की संख्या भरें।'], go('goal')); else ok('set', `लक्ष्य: महीने में ${s.salesTarget} गाड़ियाँ`);
    if (!stamp?.stamp) add('set', 3, 'stamp', '🔏', 'bill की मुहर और हस्ताक्षर नहीं डाले', 'गाड़ी का Tax Invoice बिना मुहर के छपेगा।', ['सेटिंग्स → मुहर में फ़ोटो डालें।'], go('stamp')); else ok('set', 'गाड़ी के bill पर मुहर छपती है');
  });
  await Promise.all([1, 2, 3].map(async () => { for (let f; (f = jobs.shift());) await f(); }));
  const rank = Object.keys(AREA), spot = x => rank.indexOf(x.a); out.sort((x, y) => x.lv - y.lv || spot(x) - spot(y)); good.sort((x, y) => spot(x) - spot(y));
  return { at: Date.now(), took: Date.now() - t0, today: T, areas: AREA, bad: out, good, ...(miss.length || B.miss.length ? { miss: [...new Set([...miss, ...B.miss])] } : {}) };
}
module.exports = { report };
