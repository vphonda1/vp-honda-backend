// models/ShopSettings.js — Stores shop GPS location and attendance rules
const mongoose = require('mongoose');

const shopSettingsSchema = new mongoose.Schema({
  key:            { type: String, default: 'main', unique: true },   // singleton
  shopName:       { type: String, default: 'VP Honda' },
  address:        { type: String, default: 'Parwaliya Sadak, Bhopal' },

  // ⭐ GPS coordinates of shop (owner sets this)
  shopLat:        { type: Number, default: null },
  shopLng:        { type: Number, default: null },
  allowedRadius:  { type: Number, default: 100 },            // meters — route में कम से कम 100

  // Work hours
  workStartTime:  { type: String, default: '09:00' },        // HH:MM
  lateAfter:      { type: String, default: '09:30' },
  workEndTime:    { type: String, default: '19:00' },

  // Penalty rules
  latePenalty:    { type: Number, default: 50 },             // per late day
  absentPenaltyDays:{ type: Number, default: 1 },            // days deducted per absent
  // 🆕 🌴 छुट्टी के नियम (छुट्टी पेज → ⚙️)
  leavePenalty:   { type: Number, default: 50 },             // बिना मंज़ूरी छुट्टी — वेतन के अलावा, हर दिन
  leaveRulesStartDate: { type: String, default: '' },        // ख़ाली = 2027-01-01 (utils/salaryCalc.js)
  stamp:          { type: String, default: undefined },      // 🔏 सिर्फ़ key:'stamp' वाले record में — गाड़ी bill की मुहर (routes/invoices.js)
  salesTarget:    { type: Number, default: 0 },              // 🎯 महीने में कितनी गाड़ियाँ (Dashboard)
  salesTargetAmt: { type: Number, default: 0 },              // 🎯 और कितनी रक़म की बिक्री
  service:        { type: mongoose.Schema.Types.Mixed, default: undefined },   // 🔧 { firstDays, firstKm, gapDays, gapKm } — ख़ाली = utils/serviceBook.js वाले
  popup:          { type: mongoose.Schema.Types.Mixed, default: undefined },   // 👋 { roles: { sales: ['month', …] }, notice, noticeTill } — utils/popup.js
  remind:         { type: mongoose.Schema.Types.Mixed, default: undefined },   // 🔔 { single: ['3'] } — एक-एक रिमाइंडर किसके फ़ोन पर; ख़ाली = प्रिया / रिसेप्शन (utils/reminderSender.js singleIds)
  perms:          { type: mongoose.Schema.Types.Mixed, default: undefined },   // 🔐 { roles: { sales: ['customers', …] }, staff: { '3': […] } } — किसको क्या दिखे; ख़ाली = utils/perms.js वाले
  web:            { type: mongoose.Schema.Types.Mixed, default: undefined },   // 🌐 सिर्फ़ key:'web' वाले record में — website की सेटिंग: utils/webSite.js 🆕
  cust:           { type: mongoose.Schema.Types.Mixed, default: undefined },   // 📱 सिर्फ़ key:'cust' वाले record में — ग्राहक ऐप की सेटिंग (utils/custApp.js)
  birthday:       { type: mongoose.Schema.Types.Mixed, default: undefined },   // 🎂 { cust, nom, jan1, offer } — जन्मदिन के संदेश, ख़ाली = utils/birthday.js वाले
  birthdaySent:   { type: String, default: undefined },      // 🎂 सुबह की सूचना आख़िरी बार किस दिन गई
  msg:            { type: mongoose.Schema.Types.Mixed, default: undefined },      // 📨 सिर्फ़ key:'msg' वाले record में — ग्राहक संदेश: { on, autos, tpl, own, fest, festOwn, cap, entity, stop } — utils/msgEngine.js
  ca:             { type: mongoose.Schema.Types.Mixed, default: undefined },      // 🧾 सिर्फ़ key:'ca' वाले record में — CA का नाम, ईमेल, मोबाइल और भेजी हुई रिपोर्ट (routes/caReport.js)
  gateMail:       { type: [String], default: undefined },    // 🚪 गेट पास का ईमेल किन कर्मचारियों को; ख़ाली = सागर, प्रिया (routes/gatePass.js)
  meetLink:       { type: String, default: undefined },      // 🎥 दुकान का पक्का Google Meet link
  chatGroups:     { type: mongoose.Schema.Types.Mixed, default: undefined },   // 💬 { accounts: ['2','5'] } — किस ग्रुप में कौन; ख़ाली = सब
  leaveManagerId: { type: String, default: '' },             // पहली मंज़ूरी कौन दे; ख़ाली = सागर तोमर

  // ⭐ Attendance rules activation date — grace period for old months
  // ⚠️ FIX: यह field दो बार declare थी (एक default:'' और एक default:null).
  // Mongoose सिर्फ आखिरी वाली लेता था — अब सिर्फ एक ही है.
  // Format: YYYY-MM-DD (महीने का पहला दिन, जैसे "2026-05-01"). खाली = कोई rule नहीं.
  attendanceRulesStartDate: { type: String, default: '' }
}, { timestamps: true });

module.exports = mongoose.models.ShopSettings || mongoose.model('ShopSettings', shopSettingsSchema);