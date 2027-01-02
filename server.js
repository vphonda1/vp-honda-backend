// VP Honda Backend — server.js
const express   = require('express');
const mongoose  = require('mongoose');
const cors      = require('cors');
const path      = require('path');
const webpush   = require('web-push');
const paymentTracker  = require('./routes/paymentTracker');
const paymentReceipts = require('./routes/paymentReceipts');
require('dotenv').config();

const app = express();
app.use(cors({ origin:'*', methods:['GET','POST','PUT','PATCH','DELETE','OPTIONS'], allowedHeaders:['Content-Type','Authorization'], maxAge: 86400 }));   // 🆕 maxAge: browser हर बार पहले "पूछने" न आए — ऐप तेज़
// 🆕 🔒 बिना login कोई data नहीं — नियम utils/apiLock.js में
const lock = require('./utils/apiLock');
app.use('/api', require('./utils/dbReady').gate);             // 🆕 ⏳ सर्वर अभी जागा है तो database खुलने तक रुको
app.use('/api', lock.gate);
// 🆕 📱 ग्राहक ऐप: अपना अलग ताला और छोटी सीमा, इसलिए बाक़ी सबसे पहले
app.use('/api/my', require('./routes/my'));
app.use(express.json({ limit:'50mb' }));
app.use(express.urlencoded({ limit:'50mb', extended:true }));
app.use('/api', lock.rules);
app.use('/api', require('./utils/errorLog').watch);          // 🆕 🩺 सर्वर पर कुछ टूटे तो Reports पेज पर दिखे
app.use('/api', require('./utils/reminderData').watch);      // 🆕 कुछ बदला → रिमाइंडर का हिसाब ताज़ा
// बिना login चलने वाले दो cron पते — कोई बार-बार दबाकर सर्वर न थकाए
const runOk = () => require('./utils/assistantCore').rateOk('cron', 12, 10 * 60000);
app.use(express.static(path.join(__dirname, 'public')));

// MongoDB
const mongoUri = process.env.MONGODB_URI || process.env.MONGO_URI;
if (!mongoUri) { console.error('MongoDB URI not defined'); process.exit(1); }
require('./utils/dbReady').connect(mongoUri, { serverSelectionTimeoutMS:5000, socketTimeoutMS:45000 });      // 🆕 न खुले तो फिर कोशिश

// VAPID
const VAPID_PUBLIC  = process.env.VAPID_PUBLIC_KEY  || 'BKwecIw_aOdebFYVONRm-ZF3au68bNWU1uHPSXkwr1LvV7dIS-b-v614SMT6UgjHbcqigskmSAhFBWHxV9a__TM';
const VAPID_PRIVATE = process.env.VAPID_PRIVATE_KEY || 'BphjFle5WwJGYAMWYMIF2bFT1BypFyCmT35JFXsGYYI';
webpush.setVapidDetails('mailto:admin@vphonda.com', VAPID_PUBLIC, VAPID_PRIVATE);

// PushSubscription Model — deviceId-based dedupe (1 device = 1 subscription)
const PushSubSchema = new mongoose.Schema({
  endpoint:  { type: String, required: true, unique: true },
  keys:      { p256dh: String, auth: String },
  deviceId:  { type: String, index: true },
  // ⭐ किस user का device है — इसी से "एक user के सारे phone/laptop पर
  //    notification" काम करता है. एक user के 3 device = 3 subscription,
  //    तीनों का userId एक.
  userId:    { type: String, index: true, default: '' },
  userName:  { type: String, default: '' },
  userAgent: { type: String },
  savedAt:   { type: Date, default: Date.now },
  old:       { type: Boolean },            // 🆕 पुराने deployment link पर खुला ऐप (हमेशा उसी दिन का रूप दिखाता है)
});
const PushSub = mongoose.models.PushSubscription || mongoose.model('PushSubscription', PushSubSchema);

// ⭐ एक ही user के सारे devices पर भेजो (assigned reminder के लिए)
async function sendToUser(userId, title, body, url, extra = {}) {
  const q = userId ? { userId } : {};
  let subs = await PushSub.find(q).lean();
  // उस user का कोई device registered नहीं? 🆕 सबको नहीं, सिर्फ़ मालिक और जिनके फ़ोन पर एक-एक रिमाइंडर जाते हैं (प्रिया)
  if (!subs.length && userId) {
    const St = mongoose.models.Staff, one = require('./utils/reminderSender').singleIds(St ? await St.find({ active: { $ne: false } }).select('staffId name position active').lean() : [], await ShopSettingsModel.findOne({ key: 'main' }).select('remind').lean());
    subs = await PushSub.find({ userId: { $in: ['admin-1', ...one] } }).lean();
  }
  const payload = JSON.stringify({
    title, body, url: url || '/reminders',
    icon:'/icons/icon-192x192.png', badge:'/icons/icon-96x96.png', ...extra,
  });
  let sent = 0;
  await Promise.allSettled(subs.map(async sub => {
    try { await webpush.sendNotification(sub, payload, { TTL: 12 * 3600, urgency: 'high', timeout: 10000 }); sent++; }
    catch (err) {
      if (err.statusCode === 410 || err.statusCode === 404) {
        await PushSub.deleteOne({ endpoint: sub.endpoint }).catch(() => {});
      }
    }
  }));
  return { sent, devices: subs.length };
}

// sendToAll helper
async function sendToAll(title, body, url) {
  const subs = await PushSub.find().lean();
  console.log('[Push] Sending to', subs.length, 'devices:', title);
  const payload = JSON.stringify({ title, body, url: url || '/', icon:'/icons/icon-192x192.png', badge:'/icons/icon-96x96.png' });
  // 🆕 साथ-साथ और "urgent" — फ़ोन सोया हो तब भी तुरंत; एक ख़राब फ़ोन बाक़ी को न रोके
  let sent = 0;
  await Promise.allSettled(subs.map(async sub => {
    try { await webpush.sendNotification(sub, payload, { TTL: 12 * 3600, urgency: 'high', timeout: 10000 }); sent++; }
    catch (err) { if (err.statusCode === 410 || err.statusCode === 404) await PushSub.deleteOne({ endpoint: sub.endpoint }).catch(()=>{}); }
  }));
  return sent;
}

// ── PUSH ROUTES ────────────────────────────────────────────────────────────────
app.get('/api/push/vapid-public-key', (req, res) => res.json({ publicKey: VAPID_PUBLIC }));

app.post('/api/push/save-push-subscription', async (req, res) => {
  try {
    const sub = req.body;
    if (!sub || !sub.endpoint) return res.status(400).json({ error: 'Invalid' });
    // 🆕 🔒 अनजान फ़ोन न जुड़े — रिमाइंडर में ग्राहकों के नाम/नंबर होते हैं
    if (!(await lock.saveSubAllowed(req, PushSub))) return res.status(401).json({ error: '🔒 पहले login करें।', needLogin: true });

    // 🆕 browser ने पता (endpoint) ख़ुद बदला → पुराने वाले की पहचान नए में ले जाओ
    if (sub.oldEndpoint && sub.oldEndpoint !== sub.endpoint) {
      const old = await PushSub.findOne({ endpoint: sub.oldEndpoint }).lean();
      if (old) {
        for (const k of ['deviceId', 'userId', 'userName', 'userAgent']) if (!sub[k]) sub[k] = old[k];
        await PushSub.deleteOne({ endpoint: sub.oldEndpoint });
      }
    }
    // 🆕 काम छोड़ चुके स्टाफ़ का फ़ोन न जुड़े — ग्राहकों की जानकारी बाहर न जाए
    if (sub.userId && /^\d+$/.test(String(sub.userId))) {
      const St = mongoose.models.Staff;
      const st = St ? await St.find({ staffId: Number(sub.userId) }).select('active').lean() : [];
      if (st.length && st.every(x => x.active === false)) return res.status(403).json({ error: 'यह खाता बंद है' });
    }

    // ✅ FIX: अगर deviceId भेजा है, उसी device की पुरानी subscriptions delete करें
    // ताकि एक device = एक subscription हमेशा
    if (sub.deviceId) {
      await PushSub.deleteMany({
        deviceId: sub.deviceId,
        endpoint: { $ne: sub.endpoint }   // current endpoint को छोड़ कर
      }).catch(() => {});
    }

    await PushSub.findOneAndUpdate(
      { endpoint: sub.endpoint },
      {
        endpoint:  sub.endpoint,
        keys:      { p256dh: sub.keys?.p256dh, auth: sub.keys?.auth },
        // ⭐ किस user का device — assigned reminder इसी से सही आदमी को जाता है
        //    🆕 ख़ाली आए तो पुरानी पहचान मत मिटाओ
        ...(sub.deviceId  ? { deviceId:  sub.deviceId }  : {}),
        ...(sub.userId    ? { userId:    sub.userId }    : {}),
        ...(sub.userName  ? { userName:  sub.userName }  : {}),
        ...(sub.userAgent ? { userAgent: sub.userAgent } : {}),
        savedAt: new Date(), old: /^https:\/\/vp-honda-frontend-[a-z0-9-]+\.vercel\.app$/i.test(String(req.headers.origin || '')),
      },
      { upsert: true, new: true }
    );
    const total = await PushSub.countDocuments();
    console.log('[Push] Saved. Total:', total);
    res.status(201).json({ ok: true, total });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ✅ NEW: Cleanup stale subscriptions (test each, delete failures)
app.post('/api/push/cleanup', async (req, res) => {
  try {
    const subs = await PushSub.find().lean();
    let removed = 0;
    const payload = JSON.stringify({ title: '', body: '', silent: true });
    for (const sub of subs) {
      try { await webpush.sendNotification(sub, payload); }
      catch (err) {
        if (err.statusCode === 410 || err.statusCode === 404 || err.statusCode === 403) {
          await PushSub.deleteOne({ endpoint: sub.endpoint }).catch(()=>{});
          removed++;
        }
      }
    }
    const total = await PushSub.countDocuments();
    res.json({ ok: true, removed, total });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get('/api/push/push-subscriptions', async (req, res) => {
  try { const total = await PushSub.countDocuments(); res.json({ total }); }
  catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/push/test-push-notification', async (req, res) => {
  try {
    const total = await PushSub.countDocuments();
    if (total === 0) return res.status(400).json({ error: 'No devices. Chat में "चालू करें" दबाएं।' });
    const sent = await sendToAll('🔔 VP Honda Test', 'Notifications working! ✅', '/chat');
    res.json({ ok: true, message: sent + ' devices को notification भेजी', sent });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/push/send-push', async (req, res) => {
  try {
    const { title, body, url } = req.body;
    if (!title) return res.status(400).json({ error: 'title required' });
    const sent = await sendToAll(title, body || '', url || '/');
    res.json({ ok: true, sent });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// 🆕 पुराना सार वाला पता (GitHub Action) — अब नया इंजन ही चलाता है. पहले यहाँ अलग और ग़लत
//    नियम थे (हर बक़ाया = "30 दिन overdue"), और रिमाइंडर होते हुए भी "सब clear" चला जाता था.
app.post('/api/push/send-reminder-summary', async (req, res) => {
  if (!runOk()) return res.status(429).json({ error: 'थोड़ी देर बाद' });
  try { res.json(await require('./routes/reminderPush').run({})); }
  catch (err) { res.status(503).json({ error: err.message }); }
});

// ── SHOP SETTINGS alias ────────────────────────────────────────────────────────
// ⚠️ FIX: SalaryManagementPage `/api/shop-settings` call करता था जो कहीं था ही नहीं
// (हमेशा 404). असली route `/api/attendance/shop/settings` है. यह alias दोनों को
// काम करने देता है — पुराना कोई भी caller अब टूटेगा नहीं.
const ShopSettingsModel = require('./models/ShopSettings');
app.get('/api/shop-settings', async (req, res) => {
  try {
    const s = await ShopSettingsModel.findOne({ key: 'main' });
    res.json(s || {});
  } catch (err) { res.status(500).json({ error: err.message }); }
});
app.put('/api/shop-settings', async (req, res) => {
  try {
    const s = await ShopSettingsModel.findOneAndUpdate(
      { key: 'main' }, { ...req.body, key: 'main' }, { new: true, upsert: true }
    );
    res.json(s);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── STATUS ─────────────────────────────────────────────────────────────────────
app.get('/', (req, res) => res.json({ status:'ok', app:'VP Honda API v2', db: mongoose.connection.readyState===1?'connected':'disconnected' }));

// ⭐ POST /api/push/send-to-user — किसी एक user के सारे devices पर
// body: { userId, title, body, url }
app.post('/api/push/send-to-user', async (req, res) => {
  try {
    const { userId, title, body, url } = req.body || {};
    if (!title) return res.status(400).json({ error: 'title ज़रूरी है' });
    const out = await sendToUser(userId || '', title, body || '', url || '/reminders');
    res.json({ ok: true, ...out });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── PUSH HEALTH (diagnosis के लिए — browser में खोलकर देख सकते हैं) ──────────
app.get('/api/push/health', async (req, res) => {
  try {
    if (!req.auth && !lock.isOff()) return res.json({ ok: true, db: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected' });   // 🆕 फ़ोन/नाम सिर्फ़ login पर
    const total = await PushSub.countDocuments();
    const recent = await PushSub.find().sort({ savedAt: -1 }).limit(5)
      .select('deviceId userId userName userAgent savedAt').lean();
    const all = await PushSub.find().select('userId userName').lean();
    const byUser = {};
    all.forEach(x => {
      const k = x.userName || x.userId || '(अज्ञात)';
      byUser[k] = (byUser[k] || 0) + 1;
    });
    res.json({
      ok: true,
      devicesSubscribed: total,
      vapidPublicKeyTail: VAPID_PUBLIC.slice(-8),
      db: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
      devicesPerUser: byUser,
      recent,
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── ALL OTHER ROUTES ───────────────────────────────────────────────────────────
app.use('/api/web',              require('./routes/web'));            // 🆕 🌐 website
app.use('/api/auth',             require('./routes/auth'));           // 🆕 🔐 login: username, password, captcha, OTP
app.use('/api/customers',        require('./routes/customers'));
app.use('/api/parts',            require('./routes/parts'));
app.use('/api/invoices',         require('./routes/invoices'));
app.use('/api/reminders',        require('./routes/reminders'));
app.use('/api/serviceCustomers', require('./routes/serviceCustomers'));
app.use('/api/home',             require('./routes/home'));           // 🆕 🪞 एक ही Dashboard का सारा हिसाब
app.use('/api/dashboard',        require('./routes/dashboard'));
app.use('/api/staff',            require('./routes/staff'));
// ⭐ Visitors / Pickup-Drop / Appointments — पहले इनका डेटा सिर्फ़ phone के
//    localStorage में था और cache साफ़ होते ही खो जाता था. अब MongoDB में.
app.use('/api',                  require('./routes/tracking'));
// ⭐ MongoDB की जगह कहाँ भर रही है — browser में खोलकर देखने वाला tool
app.use('/api/storage',          require('./routes/storage'));
// ⭐ महीने-वार नफ़ा/नुक़सान — Excel की Summary sheet यहीं import होती है
app.use('/api/pnl',              require('./routes/pnl'));
// ⭐ हल्का "कुछ नया है?" endpoint — Dashboard की 11 request की जगह एक
app.use('/api/pulse',            require('./routes/pulse'));
app.use('/api/oldbikes',         require('./routes/oldbikes'));
app.use('/api/quotations',       require('./routes/quotations'));
app.use('/api',                  require('./routes/dataImport'));
app.use('/api/service-data',     require('./routes/servicedata'));
app.use('/api/follow-ups',       require('./routes/followups'));
app.use('/api/attendance',       require('./routes/attendance'));
app.use('/api/salaries',         require('./routes/salaries'));
app.use('/api/salary-entities',  require('./routes/salaryEntities'));
app.use('/api/inventory',        require('./routes/inventory'));      // 🆕 📦 पार्ट्स इन्वेंटरी: आया, लगा, बचा, गाड़ी-वार सर्विस
app.use('/api/demand',           require('./routes/demand'));         // 🆕 📝 Parts की डिमांड: ग्राहक को क्या चाहिए, क्या मँगाना है
app.use('/api/entry/stock',      require('./routes/stockEntry'));     // 🆕 🔩 Parts / 🎁 Accessories का फ़ॉर्म
app.use('/api/jobs',             require('./routes/jobs'));           // 🆕 🎫 जॉब कार्ड: गाड़ी जमा → काम → तैयार → bill
app.use('/api/entry',            require('./routes/entry'));          // 🆕 ✍️ नई बिक्री / सर्विस का फ़ॉर्म
app.use('/api/leaves',           require('./routes/leaves'));         // 🆕 🌴 छुट्टी के आवेदन
app.use('/api/expenses',         require('./routes/expenses'));       // 🆕 🧾 बिजली, मेंटेनेंस…
app.use('/api/messages',         require('./routes/messages'));
app.use('/api/meetings',         require('./routes/meetings'));       // 🆕 🎥 वीडियो मीटिंग
app.use('/api/birthdays',        require('./routes/birthdays'));      // 🆕 🎂 ग्राहक और नॉमिनी के जन्मदिन
app.use('/api/msg',              require('./routes/msg'));            // 🆕 📨 ग्राहक को ईमेल, SMS: अपने-आप, एक साथ, एक-एक; 📇 नंबर-ईमेल की सूची
app.use('/api/cust',             require('./routes/cust'));           // 🆕 📱 ग्राहक ऐप, दुकान की तरफ़: बातें, link, विज़िटर, सेटिंग
app.use('/api/ew',               require('./routes/ew'));             // 🆕 🛡️ EW: कौन सी policy किस ग्राहक की
app.use('/api/ca-report',        require('./routes/caReport'));       // 🆕 🧾 CA को तिमाही की GST रिपोर्ट, सिर्फ़ parts / सर्विस bill (सिर्फ़ मालिक)
app.use('/api/my-book',          require('./routes/myBook'));      // 🆕 💼 मालिक का पूरा हिसाब: तीनों धंधे, लोन, OD, पेंशन (सिर्फ़ मालिक)
app.use('/api/surana',           require('./routes/surana'));         // 🆕 🤝 सुराना का Statement ↔ अपना Ledger (सिर्फ़ मालिक)
app.use('/api/payment-tracker',  paymentTracker);
app.use('/api/payment-receipts', paymentReceipts);
app.use('/api/staff-modules',    require('./routes/staffModules'));
app.use('/api/documents',        require('./routes/documents'));    // ✅ DocumentVault
// ⭐ Honda Price List — Excel की "Rate List" sheet (A1:L31) यहीं import होती है
app.use('/api/price-list',       require('./routes/priceList'));
// 🆕 "कुछ भी मदद" सहायक — token, रिपोर्ट, ग्राहक कार्ड (staff/service/oldbike models ऊपर बन चुके)
app.use('/api/assistant',        require('./routes/assistant'));
// 🆕 🏍️ नई गाड़ियों का स्टॉक — Challan Excel से; बिकी गाड़ी अपने-आप हटती है
app.use('/api/vehicle-stock',    require('./routes/vehicleStock'));
app.use('/api/sop',              require('./routes/sop'));            // 🆕 SOP v1.2 — दैनिक रिपोर्ट, बैठक, स्टॉक मिलान
app.use('/api/gate-pass',        require('./routes/gatePass'));       // 🆕 🚪 गेट पास: गाड़ी किसने, कब, किसको दी
app.use('/api/rto',              require('./routes/rto'));            // 🆕 🚗 RTO बाक़ी — insurance + 3 दिन से रोज़ याद

// 🆕 🔔 रिमाइंडर का सहारा — Vercel चूके तो यहाँ से; हालत और जाँच भी
const reminderPush = require('./routes/reminderPush');
app.use('/api/reminder-push', (req, res, next) => (req.auth || req.path !== '/run' || runOk() ? next() : res.status(429).json({ error: 'थोड़ी देर बाद' })), reminderPush.router);
reminderPush.start();

// ── DB Cleanup (admin only) ───────────────────────────────────────────────
app.post('/api/admin/cleanup', async (req, res) => {
  try {
    const results = {};
    const db = mongoose.connection.db;
    // Delete old notification logs (older than 7 days)
    const cutoff = new Date(Date.now() - 7*24*60*60*1000);
    const notifCol = db.collection('notificationlogs');
    const r1 = await notifCol.deleteMany({ updatedAt: { $lt: cutoff } });
    results.notifLogs = r1.deletedCount;
    // Delete old SMS logs
    try { const r2 = await db.collection('smslogs').deleteMany({ createdAt: { $lt: cutoff } }); results.smsLogs = r2.deletedCount; } catch {}
    // Delete old appnotifications
    try { const r3 = await db.collection('appnotifications').deleteMany({ createdAt: { $lt: cutoff } }); results.appNotifs = r3.deletedCount; } catch {}
    // Stats
    const stats = await db.stats();
    const usedMB = Math.round(stats.dataSize / 1024 / 1024);
    res.json({ ok: true, deleted: results, dbSizeMB: usedMB });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// 404 handler
app.use((req, res) => res.status(404).json({ error:'Route not found', path: req.path }));
app.use((err, req, res, next) => { console.error(err); res.status(500).json({ error: err.message }); });

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log('VP Honda API running on port', PORT));
