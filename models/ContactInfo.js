// models/ContactInfo.js — 📇 🆕 किसी मोबाइल नंबर का ईमेल, जो सूची से या किसी फ़ॉर्म से भरा गया (utils/contacts.js)
// एक नंबर = एक पंक्ति. बिक्री वाले ग्राहक के record में भी वही ईमेल जाता है; यहाँ इसलिए कि Quotation, सर्विस और showroom वालों का भी एक ही जगह रहे.
const mongoose = require('mongoose');
const s = new mongoose.Schema({
  p:     { type: String, unique: true },          // 10 अंक
  email: { type: String, default: '' },
  by:    { type: String, default: '' },
  // 🆕 दूसरा नंबर किसका है: self ख़ुद का · nom नॉमिनी · fam परिवार · other कोई और · bad ग़लत नंबर
  who:   { type: String, default: '' },
  whoN:  { type: String, default: '' },           // उस आदमी का नाम
  rel:   { type: String, default: '' },           // पत्नी, बेटा, भाई…
  whoBy: { type: String, default: '' },           // किसने बताया (ग्राहक ने / प्रिया / मालिक)
  ok:    { type: Boolean, default: false },       // code या ऐप के link से नंबर पक्का
}, { timestamps: true });
module.exports = mongoose.models.ContactInfo || mongoose.model('ContactInfo', s);
