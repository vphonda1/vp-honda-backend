// models/CustApp.js — 📱 ग्राहक ऐप के record 🆕   (utils/custAuth.js, utils/custApp.js, routes/my.js, routes/cust.js)
// स्टाफ़ वाले किसी record से मिला हुआ नहीं: ग्राहक का login, उसका फ़ोन और उसकी बातचीत अलग रहती है.
const mongoose = require('mongoose');
const make = (n, s) => mongoose.models[n] || mongoose.model(n, s);

/** एक मोबाइल नंबर = एक खाता */
const Acc = new mongoose.Schema({
  p:      { type: String, unique: true },                 // 10 अंक
  name:   { type: String, default: '' },                  // ग्राहक न हो (विज़िटर) तो उसका लिखा नाम
  on:     { type: Boolean, default: true },               // मालिक ने बंद किया → false
  minIat: { type: Number, default: 0 },                   // इससे पुराने login बेकार ("सब फ़ोन से बाहर")
  devices: [{ _id: false, k: String, ua: String, at: Date, push: mongoose.Schema.Types.Mixed }],      // push = { endpoint, keys } — सिर्फ़ ग्राहक की सूचना के लिए
  via:    { type: String, default: '' },                  // link | code
  seen:   { type: Date, default: null },
  keys:   { type: [{ _id: false, id: String, pk: String, alg: Number, count: Number, name: String, at: Number, last: Number }], select: false, default: undefined },      // 🆕 👆 फिंगरप्रिंट की सार्वजनिक चाबियाँ (उँगली का निशान नहीं)
  chal:   { type: mongoose.Schema.Types.Mixed, select: false },
  form:   { type: mongoose.Schema.Types.Mixed, default: undefined },      // 🆕 ग्राहक ने ख़ुद भरा: { name, addr, want, cars: [{ reg, model, color, km, ch, eng, buy, from }], at } (utils/custLink.js)
  links:  { type: [String], default: undefined },                         // 🆕 स्टाफ़ ने जोड़ी गाड़ियाँ (गाड़ी नंबर): bill पर दूसरा मोबाइल लिखा था
  linkBy: { type: String, default: undefined },
  told:   { type: [String], default: undefined },                         // 🆕 कौन-सी याद भेजी जा चुकी, ताकि दोबारा न जाए
}, { timestamps: true });

/** एक बात: चैट, बुकिंग, शिकायत, feedback, वीडियो कॉल… */
const Thread = new mongoose.Schema({
  p:     { type: String, index: true },
  name:  { type: String, default: '' },
  kind:  { type: String, default: 'chat' },               // utils/custApp.js KINDS
  title: { type: String, default: '' },
  st:    { type: String, default: 'new' },                // new | doing | done
  data:  { type: mongoose.Schema.Types.Mixed, default: undefined },      // { car, day, slot, pick, stars, topic, link, appt }
  msgs:  [{ _id: false, w: String, n: String, t: String, at: Date }],    // w: 'c' ग्राहक · 's' दुकान
  newS:  { type: Number, default: 0 },                    // दुकान ने नहीं पढ़े
  newC:  { type: Number, default: 0 },                    // ग्राहक ने नहीं पढ़े
  last:  { type: Date, default: Date.now, index: true },
}, { timestamps: true });
Thread.index({ last: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 730 });      // 2 साल पुरानी बात अपने-आप हटे

/** login का code, ऐप का link, showroom में नंबर पक्का करना. code यहाँ लिखा नहीं जाता: _id से बनता है (utils/custAuth.js) */
const Code = new mongoose.Schema({
  _id:   String,
  p:     { type: String, index: true },
  why:   { type: String, default: 'login' },              // login | link | visit
  name:  { type: String, default: '' },
  exp:   { type: Date },
  tries: { type: Number, default: 0 },
  used:  { type: Number, default: 0 },
  sent:  { type: String, default: '' },                   // sms | wa (दुकान ने भेजा) | '' = भेजना बाक़ी
  by:    { type: String, default: '' },
}, { timestamps: true });
Code.index({ exp: 1 }, { expireAfterSeconds: 3600 });

/** मालिक की भेजी सूचना: ग्राहक के ऐप में "ख़बरें" */
const News = new mongoose.Schema({
  title: String, body: { type: String, default: '' }, to: { type: String, default: 'all' }, by: { type: String, default: '' }, sent: { type: Number, default: 0 },
}, { timestamps: true });
News.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 180 });

module.exports = { Acc: make('CustAccount', Acc), Thread: make('CustThread', Thread), Code: make('CustCode', Code), News: make('CustNews', News) };
