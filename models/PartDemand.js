// models/PartDemand.js — 📝 Parts की डिमांड, 📷 गाड़ी की फ़ोटो पर part के निशान, ✔ किस गाड़ी में कौन सा part 🆕   (utils/demand.js, utils/partFit.js)
const mongoose = require('mongoose');
const make = (n, s) => mongoose.models[n] || mongoose.model(n, s);

/** एक part की एक माँग. ग्राहक ने तीन parts माँगे = तीन record, एक ही group */
const Demand = new mongoose.Schema({
  group:  { type: String, index: true },                  // एक बार का फ़ॉर्म (दो बार "सेव" दबे तो दोहरी न बने)
  who:    { type: String, default: 'cust' },              // cust = ग्राहक के लिए · shop = दुकान के stock के लिए
  name:   { type: String, default: '' }, p: { type: String, default: '', index: true }, cid: { type: String, default: '' },
  model:  { type: String, default: '' }, reg: { type: String, default: '' }, ch: { type: String, default: '' },
  partId: { type: String, default: '' }, code: { type: String, default: '' }, part: { type: String, default: '' }, qty: { type: Number, default: 1 },
  need:   { type: String, default: '' },                  // कब तक चाहिए  YYYY-MM-DD
  note:   { type: String, default: '' }, sup: { type: String, default: '' },
  st:     { type: String, default: 'new', index: true },  // new लिखी · asked मँगा ली · came आ गया · given दे दिया · off बंद
  at:     { type: mongoose.Schema.Types.Mixed, default: undefined },       // { asked, came, given, off } → तारीख़
  got:    [{ _id: false, e: String, q: Number }],         // stock की किस entry से आया (एक ही माल दो लोगों में न गिने)
  bill:   { type: String, default: '' },                  // किस bill में लगा
  told:   { type: String, default: '' },                  // ग्राहक को कब बताया
  why:    { type: String, default: '' },                  // बंद क्यों हुई
  src:    { type: String, default: 'desk' }, thread: { type: String, default: '' },      // app = ग्राहक ने अपने ऐप से माँगा
  by:     { type: String, default: '' }, last: { type: String, default: '' },            // किसने लिखा, आख़िरी बार किसने बदला
}, { timestamps: true });

/** गाड़ी की अपनी फ़ोटो. फ़ोटो Cloudinary पर, यहाँ सिर्फ़ पता और निशान (x, y = 0 से 1) */
const Photo = new mongoose.Schema({
  f: { type: String, index: true }, title: { type: String, default: '' }, url: String, w: Number, h: Number, by: String,
  pins: [{ _id: false, x: Number, y: Number, partId: String, code: String, name: String }],
}, { timestamps: true });

/** हाथ से पक्का किया: यह part इस गाड़ी में लगता है (ok) या नहीं लगता */
const Fit = new mongoose.Schema({
  key: { type: String, unique: true },                    // मॉडल | part की पहचान
  f: String, z: { type: String, default: '' }, partId: { type: String, default: '' }, code: { type: String, default: '' }, name: { type: String, default: '' }, ok: { type: Boolean, default: true }, note: { type: String, default: '' }, by: { type: String, default: '' },
}, { timestamps: true });

module.exports = { Demand: make('PartDemand', Demand), Photo: make('PartPhoto', Photo), Fit: make('PartFit', Fit) };
