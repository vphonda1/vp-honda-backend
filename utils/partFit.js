// ════════════════════════════════════════════════════════════════════════════
// utils/partFit.js — 🏍️ कौन सा part किस गाड़ी में: हिस्से-वार, chassis से पक्का मॉडल 🆕
// ════════════════════════════════════════════════════════════════════════════
// जानकारी कहाँ से: आपके अपने सर्विस bill (किस गाड़ी में कौन सा Part No कितनी बार लगा) और बिकी गाड़ियों के chassis नंबर.
//
// 1) मॉडल   — नाम हर जगह अलग लिखा है ("ACT 110", "ACTIVA DLX-OBD2B"), family() सबको एक करता है.
// 2) पुरानी / नई — chassis के ME4 के बाद के 4 अक्षर (JK15 = पहले वाली Activa, JK36 = OBD2B वाली). यही सबसे पक्की पहचान है.
// 3) हिस्सा  — Honda के Part No के पहले 5 अंक बताते हैं कि चीज़ क्या है (15412 = Oil filter, 17210 = Air filter…).
// 4) भरोसा  — sure: आपने पक्का किया · ok: इसी गाड़ी में लगा · old: इस मॉडल की पुरानी (या नई) गाड़ी में लगा, इस chassis में नहीं · one: एक ही बार
//            code: कभी नहीं लगा, code से लगता है · no: ज़्यादातर दूसरी गाड़ी का
//            (bill में गाड़ी ग़लत चुनी हो तो ऐसा होता है: Activa का Air filter SP 125 के 5 bill में है)
//    बीच के 3 अक्षर (K0P) = यह part पहली बार किस मॉडल के लिए बना. वही part दूसरे मॉडल में भी लग सकता है, इसलिए यह सिर्फ़ इशारा है.
// ════════════════════════════════════════════════════════════════════════════
const mongoose = require('mongoose');
const K = require('./billKey'), V = require('./inventory'), RD = require('./reminderData'), { isWork, stockOf } = require('./partStock');
const { Fit } = require('../models/PartDemand');
const M = n => mongoose.models[n];

/** चाबी → [नाम, s = scooter / b = motorcycle] */
const FAM = {
  act110: ['Activa 110', 's'], act125: ['Activa 125', 's'], dio110: ['Dio 110', 's'], dio125: ['Dio 125', 's'], aviator: ['Aviator', 's'], sp125: ['SP 125', 'b'], shine125: ['Shine 125', 'b'], shine100: ['Shine 100', 'b'],
  livo: ['Livo', 'b'], sp160: ['SP 160', 'b'], unicorn: ['Unicorn', 'b'], hornet: ['Hornet', 'b'], cd110: ['CD 110', 'b'], dream: ['Dream', 'b'],
};
function family(v) {
  const t = String(v || '').toUpperCase().replace(/HONDA/g, '').replace(/[^A-Z0-9]/g, '').replace(/^CB(?=SHINE|HORNET|UNI)/, '');
  if (!t) return ''; if (/^CD/.test(t)) return 'cd110'; if (/^DREAM/.test(t)) return 'dream'; if (/^UNI/.test(t)) return 'unicorn'; if (/^LIVO/.test(t)) return 'livo'; if (/HORNET/.test(t)) return 'hornet';
  if (/^SP160/.test(t)) return 'sp160'; if (/^SP(125|DLX|STD|$)/.test(t)) return 'sp125'; if (/^(SHINE|SH)/.test(t)) return /^(SHINE|SH)SP/.test(t) ? 'shine125' : /^(SHINE|SH)100/.test(t) ? 'shine100' : 'shine125';
  if (/^ACT/.test(t)) return /^ACT(IVA)?E(V|$)/.test(t) ? '' : /^ACT(IVA)?125/.test(t) ? 'act125' : 'act110'; if (/^DIO/.test(t)) return /125/.test(t) ? 'dio125' : 'dio110'; if (/^AV/.test(t)) return 'aviator';
  return '';
}
/** ME4JK36… → JK36 */
const typeOf = ch => (/^ME?4?([A-Z]{2}\d{2})/.exec(String(ch || '').toUpperCase().replace(/[^A-Z0-9]/g, '')) || [])[1] || '';

/** बीच के 3 अक्षर → पहली बार किसके लिए बना */
const MID = { KPL: 'पुरानी Activa', KWP: 'Activa 110', K32: 'Activa i', K0P: 'Activa 6G', K24: 'Activa 125', K0L: 'Activa 125 BS6', KRP: 'पुरानी Dio', KZK: 'Dio', KVT: 'Aviator', K74: 'Navi', KTE: 'CB Shine', K67: 'Shine SP', K0V: 'Shine 125 BS6', K0N: 'SP 125 BS6', K3C: 'Shine 100', K55: 'Livo', K14: 'Dream Yuga', K63: 'CD 110', KWS: 'CB Twister', KWF: 'Stunner' };
const midOf = code => { const m = /^\w{5}-?-?([A-Z0-9]{3})-/.exec(String(code || '').toUpperCase().replace(/^(\d{5}-)KO(?=[A-Z]-)/, '$1K0')); return m ? m[1] : ''; };

/** हिस्से (तस्वीर के नंबर इसी क्रम में, frontend components/PartFinder.jsx) */
const ZONES = { light: 'आगे की लाइट और मीटर', handle: 'हैंडल, शीशा, केबल', front: 'आगे की body', fork: 'आगे का शॉकर', fwheel: 'आगे का पहिया और ब्रेक', engine: 'इंजन के अंदर', oil: 'इंजन ऑयल और फ़िल्टर', air: 'Air filter', spark: 'Plug, पेट्रोल और ECU', drive: 'क्लच, बेल्ट / चेन', exhaust: 'Silencer', rwheel: 'पीछे का पहिया और ब्रेक', wire: 'बैटरी, wiring, चाबी', seat: 'सीट, tank, side cover', step: 'Stand और footrest', tail: 'पीछे की लाइट और mudguard', other: 'Accessories और बाक़ी' };
const ZRULE = [
  ['step', /^(8345|8352A)/],
  ['oil', /^(08232|08233|08234|08270|1541[02]|91307|94109)/], ['air', /^(17[12]\d\d|83551|01721)/], ['spark', /^(16|304|305|319|980)/], ['handle', /^(179|228|53|882|35[1-3])/],
  ['drive', /^(022|023|22|231|40|412)/], ['engine', /^(01[0-4]|1[1-5]|2[3-8]|311|312|357|900|901|910|911)/], ['exhaust', /^18/], ['fork', /^51/], ['fwheel', /^(0645|0648|0910[67]|44|45)/], ['rwheel', /^(0641|0643|09105|42|43|52)/],
  ['light', /^(33[1-5]|3490[1-4]|37|6131)/], ['tail', /^(336|337|3490[5-9]|801|802|841|872)/], ['wire', /^(315|316|32|350|38|982)/], ['front', /^(61|64|67|81|06303)/], ['seat', /^(77|175|83|842|866|871)/], ['step', /^50/],
];
const ZWORD = [['drive', /CHAIN ?CLEAN/], ['oil', /ENGINE ?OIL|GEAR ?OIL|MOTUL|GEARBOX OIL|OIL FILTER/], ['light', /HEAD ?LIGHT/], ['handle', /MIR+OR|HANDLE|LEVER|GRIP/], ['fwheel', /TYRE|TUBE/], ['rwheel', /BRAKE? ?SHOE/], ['seat', /SEAT|TANK|SIDE COVER/], ['tail', /NO\.? ?PLATE|TAIL/], ['engine', /PISTON|TIMING|GASKET|OIL SEAL/], ['drive', /CHAIN|BELT|CLUTCH/], ['step', /FOOT ?REST|STAND/], ['air', /AIR FILTER/], ['spark', /SPARK|PLUG|INJECTOR/]];
const zoneOf = (code, name) => { const c = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, ''), n = String(name || '').toUpperCase(); if (/CHAIN ?CLEAN/.test(n)) return 'drive'; if (/^\d{4}[0-9A]/.test(c)) { const z = ZRULE.find(([, re]) => re.test(c)); if (z) return z[0]; } return (ZWORD.find(([, re]) => re.test(n)) || ['other'])[0]; };
/** दूसरे हिस्से में भी दिखे (ब्रेक शू आगे भी, पीछे भी) */
const ALSO = [[/^06430/, 'fwheel'], [/^4483/, 'light'], [/^43450/, 'handle'], [/^(33400|33450)/, 'front']];

/** Excel में नाम टूटे-फूटे हैं ("ELEMENTAI R/C"), इसलिए पहले 5 अंक से साफ़ नाम */
const HI = {
  '08233': 'Engine Oil', '08270': 'Brake fluid', 15412: 'Oil filter', 91307: 'O-ring (oil filter का)', 94109: 'Drain washer', 17210: 'Air filter', 17220: 'Air filter', 31906: 'Spark plug', 31917: 'Spark plug', 16707: 'Fuel filter', 30400: 'ECU', '06430': 'ब्रेक शू', '06455': 'Disc brake pad', '06410': 'पहिये का damper रबर',
  '02380': 'Chain sprocket kit', '02212': 'क्लच किट (पूरी)', '02220': 'क्लच प्लेट किट', 22100: 'क्लच का बाहरी drum', 22120: 'क्लच center', 22123: 'Roller set', 22201: 'क्लच प्लेट (friction)', 22321: 'क्लच प्लेट (steel)', 22355: 'क्लच pressure plate', 22535: 'क्लच शू', 22870: 'क्लच केबल', 23100: 'Drive belt', 23411: 'Gear shaft (drive)', 23421: 'Gear shaft (counter)', 23422: 'Counter gear', 23430: 'Final gear',
  45450: 'आगे की ब्रेक केबल (दाईं)', 45440: 'आगे की ब्रेक केबल (बाईं)', '01721': 'Air filter और seal kit', '06303': 'Number plate का bracket', 14401: 'Cam chain', 17211: 'Air filter', 21395: 'Transmission gasket', 22202: 'क्लच प्लेट (friction B)', 30700: 'Spark plug cap', 33703: 'पीछे की लाइट', 33705: 'लाइट का socket', 34909: 'छोटा बल्ब', 34930: 'पीछे के indicator का बल्ब', 35170: 'Dimmer / passing switch', 35340: 'आगे की ब्रेक का switch', 38220: 'Fuse', 98200: 'Fuse', 53146: 'Accelerator grip', 53172: 'बाएँ brake lever का bracket', 64380: 'आगे की garnish (दाईं)', 64390: 'आगे की garnish (बाईं)', 81252: 'Frame नंबर का ढक्कन', 83540: 'साड़ी step', 88113: 'शीशे की nut का ढक्कन', 90108: 'Side stand का bolt', 91009: 'Bearing', 91052: 'Bearing', 91202: 'Oil seal', 91203: 'Oil seal', 50530: 'Side stand', 18355: 'Silencer का cover', 77156: 'सीट lock की केबल', 53140: 'Accelerator grip', 35180: 'Horn switch', 81137: 'Smart key का ढक्कन', 61100: 'आगे का mudguard', 61310: 'आगे की garnish', 61311: 'Headlight का cover', '06480': 'ब्रेक शू', 91003: 'Bearing', 91006: 'Bearing', 91007: 'Bearing', 91104: 'Bearing', 91210: 'Oil seal', 33704: 'पीछे की लाइट का socket', 42711: 'पीछे का tyre', 44711: 'आगे का tyre', 31500: 'Battery', '08301': 'Floor mat', '08308': 'Tank cover',
  17910: 'Accelerator केबल', 17920: 'Accelerator केबल (वापसी)', 43450: 'पीछे की ब्रेक केबल', 44820: 'मीटर का gear', 44830: 'मीटर की केबल', 33100: 'Headlight', 33400: 'Indicator आगे दायाँ', 33450: 'Indicator आगे बायाँ', 33600: 'Indicator पीछे दायाँ', 33650: 'Indicator पीछे बायाँ', 34901: 'Headlight का बल्ब', 34904: 'Indicator का बल्ब', 34906: 'पीछे की लाइट का बल्ब', 35010: 'चाबी-ताला सेट', 35130: 'Start / kill switch', 35330: 'Lever का switch', 35750: 'Neutral switch',
  38110: 'Horn', 38221: 'Fuse', 32100: 'Wiring harness', 45251: 'आगे की brake disc', 50281: 'Shroud का grommet', 50560: 'Side stand', 50610: 'Footrest की rod', 50661: 'Footrest रबर', 51490: 'आगे के शॉकर की oil seal', 53105: 'हैंडल का end', 53175: 'दायाँ lever', 53178: 'बायाँ lever', 53250: 'हैंडल का पिछला cover', 88210: 'दायाँ शीशा', 88220: 'बायाँ शीशा', 12391: 'Head cover gasket', 11394: 'Crankcase gasket', '09105': 'पीछे के पहिये की bearing', '09106': 'आगे के पहिये की bearing', 61200: 'आगे का cowl', 61220: 'Windscreen', 61300: 'Visor', 64200: 'आगे का cover', 67111: 'Screen garnish', 80101: 'पीछे का mudguard', 80105: 'पीछे का mudguard', 83551: 'Air cleaner का grommet', '01210': 'Block kit', '01471': 'Valve kit',
};
// ⚠️ दायाँ-बायाँ: Honda में 88210 = दायाँ शीशा, 88220 = बायाँ. पर Excel में 88210-K0P का नाम "MIRROR COMP. L." लिखा है. जहाँ नाम और code
// अलग बोलें वहाँ एक तरफ़ पक्की न बोलो, मिला लेने को कहो (ग़लत शीशा आने से अच्छा है)
const SIDE = { 88210: 'R', 88220: 'L', 33400: 'R', 33450: 'L', 33600: 'R', 33650: 'L', 53175: 'R', 53178: 'L' };
function hiOf(code, name = '') {
  const k = String(code || '').slice(0, 5), h = HI[k] || '', n = String(name || '').toUpperCase(); if (!h) return ''; if (k === '33600' && /COMB|TAIL/.test(n)) return 'पीछे की लाइट (पूरी)';
  const s = k.startsWith('882') ? (/COMP\.? ?([LR])\b/.exec(n) || [])[1] : ''; return s && s !== SIDE[k] ? 'शीशा ⚠️ दायाँ या बायाँ, मिला लें' : h;
}
// जो चीज़ उस तरह की गाड़ी में होती ही नहीं: scooter में क्लच केबल, क्लच प्लेट, चेन नहीं; motorcycle में बेल्ट, roller नहीं
const ONLY = { b: /^(02380|0221|0222|22870|2220|2231|2232|2235|405|412|35750)/, s: /^(23100|22123|22535|2211|43450)/ };

/** सारे bill और बिकी गाड़ियाँ एक बार पढ़कर गिनती (3 मिनट याद, सेव होते ही ताज़ा) */
const base = () => RD.keep('fit', async () => {
  const [parts, bills, cust, hand] = await Promise.all([M('Part').find({}).select('partNo partNumber description partName category mrp unitPrice stock quantity aliases').lean(),
    M('Invoice').find({ invoiceType: 'service' }).select('vehicle frameNo regNo items.partNo items.description items.partName parts.partNo parts.description parts.partName').lean(), M('Customer').find({}).select('vehicleModel chassisNo registrationNo invoiceDate').lean(), Fit.find({}).lean().catch(() => [])]);
  const find = V.indexParts(parts), regK = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, ''), byReg = new Map(), types = new Map(), fams = {}, use = new Map();
  const fam = f => (fams[f] = fams[f] || { bills: 0, sold: 0 });
  for (const c of cust) {
    const f = family(c.vehicleModel), t = typeOf(c.chassisNo); if (!f) continue; fam(f).sold++; if (regK(c.registrationNo).length > 7) byReg.set(regK(c.registrationNo), t);
    if (t) { const k = `${f}|${t}`, e = types.get(k) || { f, t, n: 0, bills: 0, from: '', to: '', names: {} }, d = String(c.invoiceDate || '').slice(0, 10); e.n++; if (/^\d{4}-/.test(d)) { if (!e.from || d < e.from) e.from = d; if (d > e.to) e.to = d; } const o = /OBD\s*-?\s*2\s*B/i.test(c.vehicleModel) ? 'OBD2B' : /OBD\s*-?\s*2/i.test(c.vehicleModel) ? 'OBD2' : ''; if (o) e.names[o] = (e.names[o] || 0) + 1; types.set(k, e); }
  }
  for (const b of bills) {
    const f = family(b.vehicle); if (!f) continue; fam(f).bills++; const t = typeOf(b.frameNo) || byReg.get(regK(b.regNo)) || '', T = t && types.get(`${f}|${t}`); if (T) T.bills++;
    const seen = new Set(); for (const i of K.itemsOf(b)) { const code = i.partNo || '', name = i.description || i.partName || ''; if (isWork(code, name)) continue; const p = find('', code, name); if (!p) continue; const id = String(p._id); if (seen.has(id)) continue; seen.add(id); const u = use.get(id) || { f: {}, t: {} }; u.f[f] = (u.f[f] || 0) + 1; if (T) u.t[`${f}|${t}`] = (u.t[`${f}|${t}`] || 0) + 1; use.set(id, u); }
  }
  const top = o => Object.entries(o).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
  return { parts, use, fams, hand, types: [...types.values()].filter(x => x.n + x.bills > 1).map(x => ({ ...x, names: top(x.names) })) };
});

const KIND = f => FAM[f]?.[1] || 'b';
/** एक part इस गाड़ी में कितना पक्का है */
function trust(u, f, t, fams, code) {
  const kind = KIND(f), wrongKind = ONLY[kind === 's' ? 'b' : 's'].test(String(code || '')), n = u?.f[f] || 0, nt = t ? u?.t[`${f}|${t}`] || 0 : 0, rate = x => (u?.f[x] || 0) / Math.max(20, fams[x]?.bills || 0);
  const best = Object.keys(u?.f || {}).sort((a, b) => rate(b) - rate(a))[0] || '', weak = best && best !== f && u.f[best] >= 3 && rate(f) < rate(best) * 0.15 && (KIND(best) !== kind || n <= 1), name = FAM[best]?.[0] || '';
  if (wrongKind) return { lv: 'no', n, nt, why: kind === 's' ? 'यह motorcycle का part है, scooter में नहीं लगता' : 'यह scooter का part है, motorcycle में नहीं लगता' };
  if (weak) return { lv: 'no', n, nt, why: `ज़्यादातर ${name} में लगा है (${u.f[best]} बार)` };
  if (n === 1 && family(MID[midOf(code)]) !== f) return { lv: 'one', n, nt, why: `अब तक एक ही बार लगा है${best && best !== f ? `, ${name} में ${u.f[best]} बार` : ''}` };
  return { lv: t && !nt && n ? 'old' : 'ok', n, nt, why: '' };
}

/** 🏍️ चुनी हुई गाड़ी के parts, हिस्से-वार. f ख़ाली = सिर्फ़ मॉडल की सूची */
async function fit(f, t = '') {
  const B = await base(), models = Object.entries(FAM).map(([k, [n, kind]]) => ({ f: k, n, kind, bills: B.fams[k]?.bills || 0, sold: B.fams[k]?.sold || 0, types: B.types.filter(x => x.f === k).sort((a, b) => (a.to < b.to ? 1 : -1)).map(x => ({ t: x.t, n: x.n, bills: x.bills, from: x.from, to: x.to, obd: x.names })) })).filter(x => x.bills + x.sold > 0).sort((a, b) => b.bills + b.sold - a.bills - a.sold);
  if (!FAM[f]) return { models, zones: ZONES };
  const T = models.find(x => x.f === f)?.types || [], tt = T.some(x => x.t === t) ? t : '', out = [], few = tt && (T.find(x => x.t === tt)?.bills || 0) < 8, hand = new Map(B.hand.filter(x => x.f === f).map(x => [x.partId || x.code, x])), used = new Set();
  for (const p of B.parts) {
    const code = V.codeOf(p), name = V.nameOf(p); if (isWork(code, name)) continue; const u = B.use.get(String(p._id)), n = u?.f[f] || 0, mid = midOf(code), born = MID[mid] || '', H = hand.get(String(p._id)) || hand.get(code); if (H) used.add(H.key);
    if (!n && !H) { if (!born || u || family(born) !== f) continue; }      // bill में कभी नहीं लगा, पर इसी मॉडल के लिए बना है → इशारा
    const x = n ? trust(u, f, tt, B.fams, code) : { lv: 'code', n: 0, nt: 0, why: `अभी किसी bill में नहीं लगा। code के ${mid} से लगता है ${born} का है` }, z = zoneOf(code, name), where = x.lv === 'old' ? T.filter(y => (u.t[`${f}|${y.t}`] || 0) > 0).map(y => y.t) : [];
    if (x.lv === 'old' && (few || !where.length)) x.lv = 'ok';         // इस chassis के bill ही कम हैं, या bill में chassis लिखा ही नहीं था: "इसमें नहीं लगा" कहना ठीक नहीं
    if (H) Object.assign(x, H.ok ? { lv: 'sure', why: H.note || `${H.by} ने पक्का किया` } : { lv: 'no', why: H.note || `${H.by} ने कहा, इस गाड़ी का नहीं` });
    out.push({ id: String(p._id), code, name, hi: hiOf(code, name), z: H?.z || z, ...(H ? { hand: H.ok ? 1 : -1 } : {}), ...(ALSO.find(([re]) => re.test(code)) ? { z2: ALSO.find(([re]) => re.test(code))[1] } : {}), mrp: V.r2(p.mrp), stock: stockOf(p), n: x.n, nt: x.nt, lv: x.lv, why: x.lv === 'old' ? `${where.join(', ')} वाली में लगा है, ${tt} वाली में अभी नहीं` : x.why, born: mid ? `${mid}${born ? `: ${born}` : ''}` : '' });
  }
  for (const H of hand.values()) if (H.ok && !used.has(H.key)) out.push({ id: '', code: H.code, name: H.name, hi: hiOf(H.code, H.name), z: H.z || zoneOf(H.code, H.name), mrp: 0, stock: null, n: 0, nt: 0, lv: 'sure', why: H.note || `${H.by} ने जोड़ा, अभी Parts की सूची में नहीं`, born: '', hand: 1 });      // code पता है, पर माल कभी आया नहीं
  const rank = { sure: -1, ok: 0, old: 1, one: 2, code: 3, no: 4 }; out.sort((a, b) => rank[a.lv] - rank[b.lv] || (tt ? b.nt - a.nt : 0) || b.n - a.n || a.name.localeCompare(b.name));
  return { models, zones: ZONES, f, t: tt, name: FAM[f][0], kind: FAM[f][1], bills: B.fams[f]?.bills || 0, parts: out };
}
/** ⚠️ डिमांड लिखते समय: यह part इस गाड़ी का है भी या नहीं. ठीक हो या पता न हो तो '' */
async function warn(partId, model, chassis) {
  const f = family(model); if (!f || !partId) return ''; const B = await base(), H = B.hand.find(x => x.f === f && x.partId === String(partId)); if (H) return H.ok ? '' : H.note || 'इस गाड़ी का नहीं है, ऐसा दर्ज है'; const p = B.parts.find(x => String(x._id) === String(partId)); if (!p) return ''; const u = B.use.get(String(partId)), code = V.codeOf(p), x = trust(u, f, typeOf(chassis), B.fams, code);
  if (x.lv === 'no') return x.why; if (!u || x.n) return ''; const best = Object.entries(u.f).sort((a, b) => b[1] - a[1])[0]; return best && best[1] >= 3 ? `${FAM[f][0]} में अब तक नहीं लगा, ${FAM[best[0]]?.[0]} में ${best[1]} बार लगा है` : '';
}
module.exports = { FAM, ZONES, MID, family, typeOf, midOf, zoneOf, hiOf, base, fit, warn, trust };
