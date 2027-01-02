// ════════════════════════════════════════════════════════════════════════════
// utils/dbReady.js — ⏳ सर्वर अभी-अभी जागा हो तो database खुलने तक रुको 🆕
// ════════════════════════════════════════════════════════════════════════════
// Render का सर्वर सोकर उठता है तो पहला काम database खुलने से 1-3 सेकंड पहले आ जाता है. पहले वह काम वहीं फेल हो जाता था
// ("database अभी नहीं खुला"). अब वह रुकता है और खुलते ही चलता है. database खुला हो तो यहाँ कोई समय नहीं लगता.
//   connect(uri)  server.js: न खुले तो फिर कोशिश (पहले एक बार न खुलने पर पूरा सर्वर बंद हो जाता था)
//   ready(ms)     true = खुल गया · false = इतनी देर में नहीं खुला
//   gate          server.js: app.use('/api', gate)
// ════════════════════════════════════════════════════════════════════════════
const mongoose = require('mongoose');
const con = () => mongoose.connection, open = () => con().readyState === 1 && !!con().db;
let wait = null, once = false;
function ready(ms = 25000) {
  if (open()) { once = true; return Promise.resolve(true); }
  wait ||= new Promise(go => con().once('connected', () => setImmediate(() => { wait = null; once = true; go(true); })));
  let t; const late = new Promise(go => { t = setTimeout(() => go(open()), ms); });
  return Promise.race([wait, late]).finally(() => clearTimeout(t));
}
/** पहली बार खुल रहा हो तो 25 सेकंड, चलते-चलते टूटा हो तो 6 सेकंड (पेज अटका न रहे) */
const gate = (req, res, next) => { if (open()) return next(); ready(once ? 6000 : 25000).then(() => next(), next); };
async function connect(uri, opts, tries = 6) {
  for (let i = 1; ; i++) {
    try { await mongoose.connect(uri, opts); once = true; return console.log('✅ MongoDB Connected'); }
    catch (e) {
      console.error('MongoDB Error:', e.message);
      if (i >= tries || /auth/i.test(e.message)) process.exit(1);            // password ग़लत हो तो दोहराने से कुछ नहीं होगा
      await new Promise(r => setTimeout(r, 3000));
    }
  }
}
module.exports = { ready, gate, connect };
