// ════════════════════════════════════════════════════════════════════════════
// routes/reminderPush.js — 🔔 रिमाइंडर का सहारा और जाँच 🆕
// server.js:  app.use('/api/reminder-push', reminderPush.router);  +  reminderPush.start();
//
//   POST /run?slot=N       — Vercel कहे तो भेजो (दोहराव database रोकता है)
//   GET  /list             — 🆕 Reminders पेज की पूरी सूची (वही हिसाब जिससे notification जाती है)
//   GET  /status?deviceId= — आज कौन-सा रिमाइंडर कब गया, कितने फ़ोन जुड़े
//   POST /test {deviceId}  — सिर्फ़ उसी फ़ोन पर एक जाँच notification
//
// start(): server जागा हो तो हर 10 मिनट देखता है कि कोई समय छूटा तो नहीं.
//          server को जगाता नहीं — मुफ़्त घंटे नहीं कटते.
// ════════════════════════════════════════════════════════════════════════════
const router   = require('express').Router();
const mongoose = require('mongoose');
const webpush  = require('web-push');              // VAPID server.js में set है
const S        = require('../utils/reminderSender');
const RD       = require('../utils/reminderData');
const sopDay   = require('../utils/sopDay');                // 🆕 📋 6:45 स्टाफ़ को याद, 7 बजे मालिक को पूरा पन्ना

const { ready } = require('../utils/dbReady');               // 🆕 ⏳
const db = () => { const d = mongoose.connection.db; if (!d || mongoose.connection.readyState !== 1) throw new Error('database अभी नहीं खुला'); return d; };
let busy = null;
function run(opts) {                                // एक साथ दो बार नहीं
  if (!busy) busy = S.runReminders(db(), webpush, { source: 'render', ...opts }).finally(() => { busy = null; });
  return busy;
}
const leaves = () => require('./leaves').nudge();       // 🆕 🌴 छुट्टी पर फ़ैसला बाक़ी → जिसके पास रुकी है उसे याद
const more = () => { require('../utils/birthday').morning(); require('./meetings').nudge(); require('../utils/msgEngine').tick(); sopDay.tick(); require('../utils/ownerBook').morning(); require('../utils/custLink').tick(); };      // 🆕 🎂 सुबह: आज किसका जन्मदिन · 🎥 मीटिंग से 15 मिनट पहले याद · 💼 मालिक: कल कटने वाली किस्त
const wrap = fn => async (req, res) => { try { await fn(req, res); } catch (e) { console.error('[reminder-push]', e.message); res.status(503).json({ ok: false, error: 'सर्वर अभी तैयार नहीं — 1 मिनट बाद देखें' }); } };

router.post('/run', wrap(async (req, res) => {
  await ready(25000);                                       // 🆕 Vercel ने अभी-अभी जगाया है: database खुलने तक रुको
  leaves(); more();
  res.json(await run({ slot: Number(req.query.slot) || null, note: req.query.note === 'vercel-db' ? 'vercel-db' : '' }));
}));
router.get('/list', wrap(async (_req, res) => {
  const { reminders, log, need } = await RD.full();
  const names = {}, list = reminders.map(r => {
    const { kit, status, mergedFrom, altKey, notifiedRungs, ...o } = r;
    if (kit?.length && !r.lapsed) { o.kit = kit.map(p => { names[p.code] = { name: p.name, stock: p.stock }; return [p.code, p.qty]; }); }
    if (r.source === 'auto' && ['service', 'insurance-renewal'].includes(r.type)) delete o.description;           // पेज इन्हें ख़ुद साफ़ शब्दों में लिखता है
    for (const k of Object.keys(o)) if (o[k] === undefined || o[k] === null || o[k] === '' || o[k] === false) delete o[k];
    return { ...o, daysRemaining: r.daysRemaining, dueDate: r.dueDate ? new Date(+r.dueDate + 330 * 60000).toISOString().slice(0, 10) : '' };
  });
  const ids = new Set(list.map(r => r.id)), logs = Object.fromEntries(Object.entries(log).filter(([k]) => ids.has(k)));
  const records = await db().collection('servicerecords').estimatedDocumentCount().catch(() => 0);
  res.json({ ok: true, today: RD.istToday(), reminders: list, log: logs, need, names, records });
}));
router.get('/brief', wrap(async (_req, res) => res.json(await RD.brief())));       // 🆕 Dashboard: सिर्फ़ गिनती
/** 👑 🆕 मालिक: आज के काम की PDF वाली सूचना अभी सबको */
router.post('/day', wrap(async (req, res) => { if (req.auth && req.auth.role !== 'admin') return res.status(403).json({ error: '🔒 यह सिर्फ़ मालिक भेज सकते हैं।' }); res.json({ ok: true, ...(await S.sendDay(db(), webpush, RD.istToday())) }); }));
router.get('/status', wrap(async (req, res) => res.json(await S.statusOf(db(), String(req.query.deviceId || '')))));
router.post('/test', wrap(async (req, res) => {
  const deviceId = String(req.body?.deviceId || '');
  if (!deviceId) return res.status(400).json({ error: 'deviceId ज़रूरी है' });
  const subs = (await S.activeSubs(db())).filter(s => s.deviceId === deviceId);
  if (!subs.length) return res.status(404).json({ error: 'यह फ़ोन जुड़ा नहीं है — पहले "चालू करें" दबाएँ' });
  const out = await S.pushTo(db(), webpush, subs, { title: '✅ रिमाइंडर इस फ़ोन पर चालू हैं', body: 'यह server से आई है — app बंद हो तब भी ऐसे ही आएगी।', url: '/reminders', tag: `vph-test-${Date.now()}` });
  res.json({ ok: out.sent > 0, ...out });
}));

function start() {
  const tick = async () => {
    if (!(await ready(60000))) return;                      // 🆕 जागते समय देर से खुले तो भी यह बारी न छूटे
    leaves(); more();
    try { const r = await run({}); if (r.mode === 'sent') console.log('[reminders] छूटे हुए भेजे:', r.slots, r.sent); }
    catch (e) { console.error('[reminders]', e.message); }
  };
  sopDay.start();
  setTimeout(tick, 20000).unref?.();
  setInterval(tick, 10 * 60000).unref?.();
}
module.exports = { router, start, run };
