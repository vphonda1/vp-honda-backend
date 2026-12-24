// ════════════════════════════════════════════════════════════════════════════
// utils/birthday.js — 🎂 ग्राहक और नॉमिनी के जन्मदिन 🆕
// ════════════════════════════════════════════════════════════════════════════
// तारीख़ कहाँ से:  ग्राहक — customers.dob (बिक्री फ़ॉर्म / Excel की DOB)
//                  नॉमिनी — customers.nomineeName के अंदर लिखी: "SUNITA BAI (WIFE) 05-07-1990"
//
// ⚠️ 1 जनवरी: आधार में सिर्फ़ साल हो तो तारीख़ 01-01 छपती है. दुकान के लगभग आधे ग्राहक ऐसे ही हैं. इन्हें
//    "आज जन्मदिन है" नहीं कहते (jan1). असली जन्मदिन पता चले तो wishDob / wishNomDob में भरते हैं.
//    customers.dob वही रहता है, क्योंकि bill, बीमा और RTO में आधार वाली तारीख़ ही चाहिए.
//
// इस्तेमाल: routes/birthdays.js (पन्ना), pageData.js (Calendar, ग्राहक का पन्ना), homeData.js (Dashboard),
//           popup.js (स्टाफ़ का popup), assistant.js, reminderPush.js (सुबह की सूचना)
// ════════════════════════════════════════════════════════════════════════════
const mongoose = require('mongoose');
const RD = require('./reminderData');
const C = require('./assistantCore');
const Wish = require('../models/BirthdayWish');
const Shop = require('../models/ShopSettings');

const M = n => mongoose.models[n], p2 = n => String(n).padStart(2, '0'), today = RD.istToday;
const DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
/** कोई भी लिखावट → { md:'07-05', y:1990 } ; समझ न आए तो null */
function dateOf(v) {
  const s = String(v ?? '').trim(); let d, m, y, x;
  if ((x = /(?<!\d)(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)/.exec(s))) [, y, m, d] = x;                                    // 1990-07-05
  else if ((x = /(?<!\d)(\d{1,2})\s*[-/.]\s*(\d{1,2})\s*[-/.]\s*(?:\d{1,2}[-/.])?(\d{2,5})(?!\d)/.exec(s))) [, d, m, y] = x;      // 05-07-1990, 5/7/90, 10-10-20002
  else if ((x = /(?<!\d)(\d{2})(\d{2})((?:19|20)\d{2})(?!\d)/.exec(s))) [, d, m, y] = x;                             // 05071990
  else return null;
  d = +d; m = +m; y = String(y).length === 5 ? +String(y).replace(/0(?=0)/, '') : +y; if (y < 100) y += y > (+today().slice(2, 4)) ? 1900 : 2000;
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= DAYS[m - 1])) return null;
  const now = +today().slice(0, 4); return { md: `${p2(m)}-${p2(d)}`, y: y > 1900 && y <= now ? y : 0 };
}
// रिश्ता: अंग्रेज़ी / ग़लत spelling → [हिंदी नाम, संदेश में]
const REL = [
  [/in\s*-?\s*law|साल|जीजा|ससुर|सास/i, 'रिश्तेदार', 'आपके रिश्तेदार'], [/wife|पत्नी|biwi/i, 'पत्नी', 'आपकी पत्नी'], [/hus|पति/i, 'पति', 'आपके पति'], [/^s\/?o\b|^s$|s[o0]n|^sun|beta|बेटा|पुत्र(?!ी)/i, 'बेटा', 'आपके बेटे'], [/dau|dou|dotter|beti|बेटी|पुत्री/i, 'बेटी', 'आपकी बेटी'],
  [/mo[th]*er|maa|माँ|माता/i, 'माँ', 'आपकी माताजी'], [/f[a]?ther|papa|पिता/i, 'पिता', 'आपके पिताजी'], [/bro|bhai|भाई/i, 'भाई', 'आपके भाई'], [/sis|bahan|बहन/i, 'बहन', 'आपकी बहन'],
];
const relOf = r => { const x = REL.find(z => z[0].test(r)); return x ? [x[1], x[2]] : [String(r || '').trim(), 'आपके परिवार से']; };
/** "SUNITA BAI (WIFE) 05-07-1990" → { name, rel:'पत्नी', say:'आपकी पत्नी', dob } */
function nominee(v) {
  const s = String(v || '').replace(/\s+/g, ' ').trim(); if (!s) return null;
  const br = /\(+\s*([^()\d]*[^()\d\s])[^()]*\)?/.exec(s), cut = [s.indexOf('('), s.search(/\d/)].filter(i => i >= 0), name = (cut.length ? s.slice(0, Math.min(...cut)) : s).replace(/[\s,.\-:]+$/, '').trim();
  if (!name) return null;
  const [rel, say] = relOf(br ? br[1] : ''); return { name, rel, say, dob: dateOf(s) };
}
const nice = s => String(s || '').trim().toLowerCase().replace(/(^|[\s.])([a-z])/g, (_, a, b) => a + b.toUpperCase());

/** सब लोग, एक बार पढ़कर याद (कुछ सेव होते ही ताज़ा) */
const people = () => RD.keep('bday', async () => {
  const pick = 'customerName name phone mobileNo dob nomineeName nomineePhone wishDob wishNomDob vehicleModel registrationNo linkedVehicle.name linkedVehicle.regNo invoiceDate';
  const [cs, sv] = await Promise.all([M('Customer') ? M('Customer').find({}).select(pick).lean() : [], M('ServiceCustomer') ? M('ServiceCustomer').find({ $or: [{ dob: { $nin: ['', null] } }, { wishDob: { $nin: ['', null] } }] }).select(pick).lean() : []]);
  const list = [], miss = [], seen = new Set();
  const put = (o, raw, real) => {
    const d = dateOf(real) || dateOf(raw); if (!d) return false;
    const key = `${o.name.toUpperCase().replace(/[^A-Z\u0900-\u097F]/g, '')}|${o.ph}|${d.md}`; if (seen.has(key)) return true; seen.add(key);         // एक ग्राहक की दो गाड़ियाँ → एक ही बधाई
    list.push({ ...o, md: d.md, y: d.y, ...(dateOf(real) ? { fix: 1 } : d.md === '01-01' ? { jan1: 1 } : {}) }); return true;
  };
  for (const [l, sale] of [[cs, 1], [sv, 0]]) for (const c of l) {
    const id = String(c._id), name = String(c.customerName || c.name || '').trim(); if (!name) continue;
    const ph = C.phone10(c.phone || c.mobileNo), veh = c.vehicleModel || c.linkedVehicle?.name || '', nom = nominee(c.nomineeName), to = `/customer-profile/${id}`;
    const a = put({ k: `c:${id}`, name, ph, veh, to }, c.dob, c.wishDob);
    const b = nom ? put({ k: `n:${id}`, name: nom.name, of: name, rel: nom.rel, say: nom.say, ...(C.phone10(c.nomineePhone) ? { ph: C.phone10(c.nomineePhone), own: 1 } : { ph }), veh, to }, c.nomineeName, c.wishNomDob) : false;
    if (sale && (!a || (nom && !b))) miss.push({ id, name, ph, veh, c: a ? 0 : 1, n: nom && !b ? nom.name : '', rel: nom?.rel || '' });
  }
  return { list, miss };
});

/** इस साल का जन्मदिन (29 फ़रवरी → 28) और आज से कितने दिन दूर: −15 … +350 */
function when(md, T = today()) {
  const y = +T.slice(0, 4), t0 = Date.parse(T), on = yy => { const leap = new Date(Date.UTC(yy, 1, 29)).getUTCMonth() === 1; return `${yy}-${md === '02-29' && !leap ? '02-28' : md}`; };
  for (const yy of [y - 1, y, y + 1]) { const n = Math.round((Date.parse(on(yy)) - t0) / 864e5); if (n >= -15) return { d: on(yy), n, yy }; }
  return { d: on(y), n: 0, yy: y };
}
const wishes = async keys => new Map((await Wish.find(keys ? { key: { $in: keys } } : {}).select('key by createdAt').lean()).map(w => [w.key, { by: w.by, at: w.createdAt }]));

/** संदेश: मालिक ⚙️ से बदल सकते हैं. {नाम} {ग्राहक} {रिश्ता} अपने-आप भरते हैं */
const FOOT = '\n\n— VP Honda परिवार\n📍 नरसिंहगढ़ रोड, परवलिया सड़क, भोपाल\n📞 9713394738';
const MSG = {
  cust: '🎂 *जन्मदिन की हार्दिक शुभकामनाएँ, {नाम} जी!* 🎉\n\nआपका हर दिन ख़ुशियों से भरा हो और हर सफ़र सुरक्षित रहे। 🏍️',
  nom:  'नमस्ते {ग्राहक} जी 🙏\n\n🎂 {रिश्ता} *{नाम}* को जन्मदिन की हार्दिक शुभकामनाएँ! 🎉\n\nआपका पूरा परिवार ख़ुश और स्वस्थ रहे।',
  jan1: '🎉 नमस्ते {नाम} जी, *नए साल की हार्दिक शुभकामनाएँ!* 🙏\n\nआज आपका जन्मदिन भी हो तो जन्मदिन की ढेरों बधाई। 🎂\nनया साल आपके परिवार के लिए शुभ हो।',
};
async function messages() { const b = (await Shop.findOne({ key: 'main' }).select('birthday').lean())?.birthday || {}; return { cust: b.cust || MSG.cust, nom: b.nom || MSG.nom, jan1: b.jan1 || MSG.jan1, offer: b.offer || '', foot: FOOT, std: MSG }; }

/** आज के (jan1 छोड़कर) */
async function todays() {
  const T = today(), { list } = await people(), l = list.filter(x => !x.jan1).map(x => ({ x, w: when(x.md, T) })).filter(z => z.w.n === 0);
  const done = l.length ? await wishes(l.map(z => `${z.x.k}:${z.w.yy}`)).catch(() => new Map()) : new Map();
  return l.map(({ x, w }) => ({ ...x, done: done.has(`${x.k}:${w.yy}`) }));
}
async function page() {
  const T = today(), { list, miss } = await people(), [w, msg] = await Promise.all([wishes(), messages()]);
  const rows = list.map(x => { const z = when(x.md, T), s = w.get(`${x.k}:${z.yy}`); return { ...x, d: z.d, n: z.n, ...(x.y ? { age: z.yy - x.y } : {}), ...(s ? { by: s.by || 'मालिक', at: s.at } : {}) }; }).sort((a, b) => a.n - b.n || a.name.localeCompare(b.name));
  return { today: T, rows, miss, msg };
}

/** ☀️ सुबह 9 से शाम 7 के बीच दिन में एक बार: आज किसका जन्मदिन है (मालिक + जिन्हें ग्राहक संभालने हैं) */
async function morning(now = Date.now()) {
  try {
    if (mongoose.connection.readyState !== 1) return 0;
    const ist = new Date(now + 330 * 60000).toISOString(), T = ist.slice(0, 10), h = +ist.slice(11, 13); if (h < 9 || h >= 19) return 0;
    const l = (await todays()).filter(x => !x.done), ny = T.slice(5) === '01-01'; if (!l.length && !ny) return 0;
    const got = await Shop.findOneAndUpdate({ key: 'main', birthdaySent: { $ne: T } }, { $set: { birthdaySent: T } }); if (!got) return 0;             // दो बार नहीं
    const names = l.slice(0, 3).map(x => nice(x.name) + (x.of ? ` (${x.rel || 'नॉमिनी'}, ${nice(x.of)})` : '')).join(', ');
    const title = l.length ? `🎂 आज ${l.length} जन्मदिन` : '🎉 नए साल की बधाई भेजें', body = l.length ? `${names}${l.length > 3 ? ` और ${l.length - 3}` : ''}। दबाकर WhatsApp पर बधाई भेजें।` : 'ग्राहकों को नए साल का संदेश तैयार है।';
    return await require('./notify').push(await helpers(), title, body, '/birthdays', 'vph-bday');
  } catch (e) { console.error('[birthday]', e.message); return 0; }
}
/** जन्मदिन की सूचना किसे: 🆕 जिनके फ़ोन पर एक-एक रिमाइंडर जाते हैं (प्रिया). कोई तय न हो तो मालिक + वे पद जिनके popup में 🎂 चालू है */
async function helpers() {
  const PU = require('./popup'), sop = require('../routes/sop'), S = M('Staff'), shop = await Shop.findOne({ key: 'main' }).select('popup remind').lean(), out = ['admin-1'];
  const one = require('./reminderSender').singleIds(S ? await S.find({ active: { $ne: false } }).select('staffId name position active').lean() : [], shop); if (one.length) return one;
  for (const s of S ? await S.find({ active: { $ne: false } }).select('staffId').lean() : []) { const id = String(s.staffId ?? s._id), role = await sop.roleOfStaff(id).catch(() => ''); if (PU.listFor(shop?.popup, role, false).includes('bday')) out.push(id); }
  return out;
}
module.exports = { dateOf, nominee, people, when, todays, page, messages, morning, MSG, nice };
