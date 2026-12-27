// ════════════════════════════════════════════════════════════════════════════
// utils/dbSpace.js — 💾 database में कितनी जगह भरी है, किसने भरी, और रोज़ कितनी बढ़ रही है 🆕
// ════════════════════════════════════════════════════════════════════════════
// Atlas का मुफ़्त plan 512 MB की सीमा "data + index" से गिनता है (बिना दबाए), और पूरे cluster को जोड़कर.
// पहले यहाँ दबा हुआ आकार (storageSize) दिखता था, जो असली गिनती से बहुत कम होता है.
//   used()   कुल MB — Dashboard, Reports (30 मिनट याद; दिन में एक बार आँकड़ा लिख भी लेता है)
//   list()   किस चीज़ ने कितनी जगह ली — Reports → औज़ार → 💾 जगह (सिर्फ़ बटन दबाने पर)
//            rows = VP Honda ऐप की सूचियाँ · finRows = फ़ाइनेंस ऐप की (दोनों ऐप के Render में एक ही MONGODB_URI है, इसलिए एक ही database में हैं)
// कुछ मिटाता नहीं. पुराने दस्तावेज़ Cloudinary पर भेजना: utils/docsCloud.js
// ════════════════════════════════════════════════════════════════════════════
const mongoose = require('mongoose');

const LIMIT = 512, MB = 1048576, KEEP = 120, n0 = v => Number(v) || 0;
const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);

// एक ही cluster में दो ऐप चलते हैं
const LABEL = {
  invoices: '🧾 सारे bill', invoicetrashes: '🧹 सफ़ाई में हटे bill (60 दिन बाद अपने-आप मिटते हैं)', partconsumptions: '🔩 लगे हुए parts', parts: '🔩 Parts की सूची', stockentries: '📥 parts की ख़रीद',
  customers: '👥 ग्राहक', customer_backups: '🗂️ ग्राहक सूची की पुरानी copy (सिर्फ़ आख़िरी 8)', servicecustomers: '👥 सर्विस ग्राहक', servicedatas: '🔧 सर्विस का हिसाब', servicerecords: '🔧 सर्विस Record sheet', workshopjobs: '🎫 जॉब कार्ड',
  ewpolicies: '🛡️ EW की policies', suranabooks: '🤝 सुराना पोर्टल (Statement आख़िरी 8, Ledger आख़िरी 2)', vpdocuments: '📁 ग्राहकों के दस्तावेज़', documents: '📁 पुराने दस्तावेज़', messages: '💬 Team Chat (90 दिन बाद अपने-आप मिटते हैं)', messagefiles: '💬 Team Chat की फ़ोटो और आवाज़ (90 दिन)', meetings: '🎥 मीटिंग', birthdaywishes: '🎂 भेजी हुई बधाई', attendances: '🕘 हाज़िरी', sopentries: '📋 SOP रिपोर्ट', leaves: '🌴 छुट्टी', expenses: '🧾 ख़र्च',
  salarypayments: '💰 दिया हुआ वेतन', salaryentities: '💰 वेतन / किराया खाते', staffs: '👔 स्टाफ़', staffincentives: '🎁 इंसेंटिव', staffpenalties: '💸 जुर्माना', rtorecords: '🚗 RTO', reminders: '🔔 काम / रिमाइंडर', followups: '📞 फ़ोन की टिप्पणियाँ',
  reminderpushes: '🔔 भेजे गए रिमाइंडर (120 दिन)', reminderruns: '⏰ रिमाइंडर कब चले (15 दिन)', paymenttrackers: '💵 बाक़ी पैसा', paymentreceipts: '🧾 रसीदें', vehiclestocks: '🏍️ गाड़ी स्टॉक', stockchallans: '🏍️ चलान', oldbikes: '🏍️ पुरानी गाड़ियाँ',
  pnlmonths: '📊 P&L', pricelists: '🏷️ Price List (आख़िरी 12)', visitors: '🚶 Visitor', pickupdrops: '🚚 Pickup-Drop', appointments: '📅 बुकिंग', quotations: '📝 Quotation', vpdocsentlogs: '📤 भेजे गए दस्तावेज़', pushsubscriptions: '📲 जुड़े फ़ोन',
  partdemands: '📝 Parts की डिमांड', partphotos: '📷 गाड़ी की फ़ोटो पर part के निशान', partfits: '✔ किस गाड़ी में कौन सा part', custaccounts: '📱 ग्राहक ऐप: खाते', custthreads: '📱 ग्राहक ऐप: बातें (2 साल)', custcodes: '📱 ग्राहक ऐप: code (अपने-आप मिटते हैं)', custnews: '📱 ग्राहक ऐप: भेजी सूचनाएँ (6 महीने)', contactinfos: '📇 नंबर किसका, ईमेल', msglogs: '📨 भेजे संदेश', msgcamps: '📨 एक साथ भेजे संदेश',
  ownerbooks: '💼 मालिक का हिसाब: खाते, लोन', ownerfiles: '📂 मालिक के काग़ज़ (स्टेटमेंट, GST, लोन)', gstfilings: '🧾 GST और बैंक का पढ़ा हुआ हिसाब', purchasebills: '📸 ख़रीद के पक्के बिल',
  authaccounts: '🔐 login', shopsettings: '⚙️ सेटिंग्स', errorlogs: '🩺 गड़बड़ियाँ (14 दिन)', notificationlogs: '🔔 पुराने notification', appnotifications: '🔔 पुराने notification', smslogs: '📱 SMS',
};
const FIN_LABEL = { auditlogs: '📜 किसने क्या बदला (audit log)', backups: '🗂️ backup', loans: '💳 loan', emischedules: '📅 EMI', applications: '📝 आवेदन', completeapplications: '📝 पूरे आवेदन', drafts: '📝 अधूरे आवेदन' };
const OLD = ['sales', 'vehicles', 'sessions', 'jobcards', 'users', 'counters', 'paymenttxns', 'newcustomers', 'genericdatas', 'parttransactions', 'penalties', 'penaltytrackers', 'otpverifications'];
const VP_HONDA = new Set([...Object.keys(LABEL), ...OLD]);
const FINANCE_ERP = new Set(['applications', 'emischedules', 'loans', 'cibillogs', 'cibilreports', 'repossessions', 'branches', 'payments', 'emicollections', 'customerotps', 'verificationtokens',
  'backups', 'bankstatements', 'collectiontrackers', 'completeapplications', 'drafts', 'financecompanies', 'auditlogs', 'investigations']);
const appOf = c => (VP_HONDA.has(c) ? 'vp' : FINANCE_ERP.has(c) ? 'fin' : '');

let memo = null;
async function used() {
  if (memo && Date.now() - memo.at < 30 * 60000) return memo.v;
  const db = mongoose.connection.db, s = await db.stats(), own = n0(s?.dataSize) + n0(s?.indexSize);
  let all = 0;
  try { all = n0((await db.command({ atlasSize: 1 }))?.atlasSize); } catch { /* यह command सिर्फ़ Atlas के मुफ़्त plan में है */ }
  const b = Math.max(own, all);
  if (!b) return null;
  const v = { mb: Math.round(b / MB), own: Math.round(own / MB), all: all >= own && all > 0, limit: LIMIT };
  memo = { at: Date.now(), v };
  trail(b / MB).catch(() => {});
  return v;
}

/** दिन में एक पंक्ति: कितने MB. इसी से दिखता है कि रोज़ कितना बढ़ रहा है (120 दिन, कुल 4 KB) */
const box = () => mongoose.connection.db.collection('shopsettings');
async function trail(mb) {
  const d = today(), log = (await box().findOne({ key: 'space' }))?.log || [];
  if (log.length && log[log.length - 1].d === d) return;
  await box().updateOne({ key: 'space' }, { $set: { log: [...log, { d, mb: Math.round(mb * 10) / 10 }].slice(-KEEP) } }, { upsert: true });
}

async function list() {
  const db = mongoose.connection.db, names = (await db.listCollections().toArray()).filter(c => c.type !== 'view' && !/^system\./.test(c.name)).map(c => c.name), rows = [];
  for (let i = 0; i < names.length; i += 8) rows.push(...await Promise.all(names.slice(i, i + 8).map(async c => {
    try { const s = await db.command({ collStats: c }); return { c, t: LABEL[c] || FIN_LABEL[c] || c, app: appOf(c), n: n0(s.count), b: n0(s.size) + n0(s.totalIndexSize), ix: n0(s.totalIndexSize) }; } catch { return null; }
  })));
  const l = rows.filter(Boolean).sort((a, b) => b.b - a.b), own = l.reduce((t, x) => t + x.b, 0);
  memo = null;
  const u = await used().catch(() => null), log = (await box().findOne({ key: 'space' }).catch(() => null))?.log || [];
  const docs = await require('./docsCloud').heavy().catch(() => ({ n: 0, b: 0 }));                    // ☁️ जो दस्तावेज़ पूरे database में हैं और Cloudinary पर जा सकते हैं
  const by = k => l.filter(x => x.app === k).reduce((t, x) => t + x.b, 0);
  const mine = l.filter(x => x.app !== 'fin'), fin = l.filter(x => x.app === 'fin');
  return { limit: LIMIT * MB, total: Math.max(own, u?.all ? u.mb * MB : 0), own, other: u?.all ? Math.max(0, u.mb * MB - own) : 0, vp: by('vp'), fin: by('fin'), rest: by(''), docs, log, rows: mine.slice(0, 14), more: { n: Math.max(0, mine.length - 14), b: mine.slice(14).reduce((t, x) => t + x.b, 0) }, finRows: fin.filter(x => x.n).slice(0, 12) };
}

module.exports = { used, list, LIMIT, VP_HONDA, FINANCE_ERP };
