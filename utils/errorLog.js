// ════════════════════════════════════════════════════════════════════════════
// utils/errorLog.js — 🩺 गड़बड़ी अपने-आप लिखी जाए, और उसका इलाज भी 🆕
// ════════════════════════════════════════════════════════════════════════════
//   server.js → app.use('/api', watch)        सर्वर का हर 5xx जवाब
//   ErrorBoundary.jsx → POST /api/home/crash  फ़ोन पर कोई पेज टूटा
// कोई नाम, नंबर या data नहीं लिखा जाता — सिर्फ़ पता, संदेश और गिनती.
// ════════════════════════════════════════════════════════════════════════════
const { AsyncLocalStorage } = require('async_hooks');
const ErrorLog = require('../models/ErrorLog');
const tidy = p => String(p || '').split('?')[0].replace(/[0-9a-f]{24}/gi, ':id').replace(/\/(?=[^/]*\d)[^/]{6,}(?=\/|$)/g, '/:id').slice(0, 90);
const msgOf = m => String(m || '').replace(/[0-9a-f]{24}/gi, ':id').replace(/\d{6,}/g, '#').replace(/"[^"]{1,60}"/g, '"…"').slice(0, 220);
const VER = () => String(process.env.RENDER_GIT_COMMIT || '').slice(0, 12);      // Render हर upload पर बदलता है
async function note(kind, where, msg, who = '', ver = kind === 'server' ? VER() : '') {
  try {
    const w = tidy(where), m = msgOf(msg), key = `${kind}|${w}|${m}`.slice(0, 300), now = new Date();
    await ErrorLog.updateOne({ key }, { $inc: { n: 1 }, $set: { last: now, who: String(who).slice(0, 40), kind, where: w, msg: m, ver: String(ver).slice(0, 20) }, $setOnInsert: { first: now } }, { upsert: true });
  } catch { /* गड़बड़ी लिखने में गड़बड़ी से ऐप न रुके */ }
}
// 🆕 ज़्यादातर routes फ़ोन को सिर्फ़ "सर्वर पर गड़बड़ी" कहते हैं और असली कारण console में लिखते हैं, जो यहाँ कभी नहीं पहुँचता था.
// अब उसी request का आख़िरी console.error याद रहता है: Reports पेज पर असली कारण दिखे, और मालिक को उसी समय बताया जाए.
const box = new AsyncLocalStorage(), shout = console.error.bind(console);
console.error = (...a) => { const s = box.getStore(); if (s) s.real = a.map(x => x?.message || (typeof x === 'string' ? x : '')).filter(Boolean).join(' ').slice(0, 400); shout(...a); };
const watch = (req, res, next) => box.run({ real: '' }, () => {
  const json = res.json.bind(res), store = box.getStore(); let said = '';
  res.json = b => {
    if (res.statusCode < 500) return json(b);
    said = b?.error || b?.message || '';
    const real = store.real && !store.real.includes(said) ? store.real : '';
    if (real && req.auth?.role === 'admin' && b && typeof b === 'object') { const x = explain(real); b = { ...b, why: x.known ? x.why : '', tech: msgOf(real) }; }
    return json(b);
  };
  res.on('finish', () => { if (res.statusCode >= 500) note('server', `${req.method} ${req.originalUrl || req.url}`, store.real || said, req.auth?.name); });
  next();
});
/** संदेश → आसान भाषा में क्या हुआ और क्या करें */
const RULES = [
  [/Cannot find module/i, 'GitHub पर फ़ाइलें एक-एक करके चढ़ रही थीं और सर्वर बीच में ही चालू हो गया, तब यह फ़ाइल वहाँ नहीं पहुँची थी।', ['सारी backend फ़ाइलें चढ़ने और Render का Deploy पूरा होने के बाद यह अपने-आप ठीक हो जाती है।', 'फिर भी दिखे तो ZIP के 2_backend वाले फ़ोल्डर दोबारा डालें।']],
  [/dynamically imported module|Importing a module script|ChunkLoad|Failed to fetch/i, 'ऐप का नया रूप आया है और फ़ोन में पुराना अटका है, या internet कमज़ोर है।', ['ऐप पूरा बंद करके दोबारा खोलें।', 'फिर भी हो तो औज़ार → "Cache साफ़ करें"।']],
  [/buffering timed out|ECONN|ETIMEDOUT|topology|MongoNetwork|not connected|server selection|database अभी नहीं/i, 'सर्वर का database से connection टूटा था।', ['5 मिनट बाद फिर कोशिश करें, ज़्यादातर अपने-आप ठीक हो जाता है।', 'बार-बार हो तो MongoDB Atlas खोलकर देखें कि cluster चालू है और Network Access में Render को अनुमति है।']],
  [/E11000|duplicate key/i, 'एक ही चीज़ दो बार सेव होने की कोशिश हुई, इसलिए सर्वर ने रोक दिया।', ['पेज 🔄 करके देखें, record पहले से सेव होगा।', 'न हो तो नंबर बदलकर दोबारा सेव करें।']],
  [/Quota|exceeded the quota/i, 'फ़ोन में ऐप की जगह भर गई है।', ['औज़ार → "Cache साफ़ करें" दबाएँ। सर्वर का data नहीं मिटता।']],
  [/over your space quota|space quota/i, 'Database की मुफ़्त जगह (512 MB) भर गई है।', ['MongoDB Atlas में पुराने backup हटाएँ या plan बढ़ाएँ।']],
  [/jwt|token|unauthori/i, 'login की पहचान पुरानी हो गई थी।', ['logout करके दोबारा login करें।']],
  [/timeout|timed out|504|502/i, 'सर्वर ने जवाब देने में देर की। सुबह पहली बार सर्वर जागने में आधा मिनट लगता है।', ['एक मिनट रुककर फिर करें।']],
  [/is not a function|undefined|null|Cannot read|not defined|Invalid hook/i, 'यह ऐप के code की गड़बड़ी है, आपकी तरफ़ से कुछ ग़लत नहीं।', ['ऊपर "📋 रिपोर्ट copy करें" दबाकर Claude को भेज दें, वहीं से ठीक होगी।']],
];
const explain = m => { const r = RULES.find(([re]) => re.test(m || '')); return r ? { known: true, why: r[1], fix: r[2] } : { why: 'इसका कारण अपने-आप नहीं पहचाना गया।', fix: ['एक बार वही काम दोबारा करके देखें।', 'फिर भी हो तो ऊपर "📋 रिपोर्ट copy करें" दबाकर Claude को भेज दें।'] }; };
/** यह गड़बड़ी अब भी है? पुराने version की, या जो फ़ाइल तब नहीं थी और अब है → नहीं */
const fs = require('fs'), path = require('path'), has = m => { const f = (/Cannot find module '([^']+)'/.exec(m || '') || [])[1]; return !!f && /^\.{1,2}\//.test(f) && ['utils', 'routes', 'models'].some(d => fs.existsSync(path.join(__dirname, '..', d, `${path.basename(f).replace(/\.js$/, '')}.js`))); };
const isOver = (e, appVer = '') => (e.kind === 'page' ? !!appVer && e.ver !== appVer : has(e.msg) || (!!VER() && e.ver !== VER()));
module.exports = { note, watch, explain, isOver, ErrorLog };
