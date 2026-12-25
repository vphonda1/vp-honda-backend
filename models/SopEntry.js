// ════════════════════════════════════════════════════════════════════════════
// models/SopEntry.js — VP Honda SOP v1.2 का सारा online रिकॉर्ड 🆕 (एक ही collection)
//
// kind:
//   'report'      — कर्मचारी की दैनिक रिपोर्ट (सेल्स / रिसेप्शन / सर्विस / पार्ट्स / मैकेनिक)
//                   + ओपनिंग/क्लोजिंग चेकलिस्ट     key = report:<date>:<staffId>:<formKey>
//   'owner_day'   — मालिक की एक-पेज दैनिक मॉनिटरिंग    key = owner_day:<date>
//   'meeting'     — साप्ताहिक बैठक (एजेंडा, मिनट्स, एक्शन आइटम)  key = meeting:<date>
//   'stock_audit' — मासिक फिजिकल स्टॉक मिलान          key = stock_audit:<YYYY-MM>
//   'config'      — किस कर्मचारी का कौन-सा SOP पद + दिन के लक्ष्य   key = config
//   'sent'        — 🆕 6:45 की याद / 7 बजे का पन्ना जा चुका (utils/sopDay.js)   key = sent:<remind|day>:<date>
//   'ack'         — "मैंने SOP पढ़/समझ लिया" (कर्मचारी घोषणा)     key = ack:<staffId>
// data — फॉर्म के खाने (Mixed), ताकि फॉर्म बदले तो schema न बदले.
// ════════════════════════════════════════════════════════════════════════════
const mongoose = require('mongoose');

const sopEntrySchema = new mongoose.Schema({
  key:       { type: String, required: true, unique: true },
  kind:      { type: String, required: true, index: true },
  date:      { type: String, default: '', index: true },     // YYYY-MM-DD (भारत का दिन) / स्टॉक मिलान में YYYY-MM
  staffId:   { type: String, default: '', index: true },
  staffName: { type: String, default: '' },
  formKey:   { type: String, default: '' },                   // sales | reception | service | parts | mechanic
  data:      { type: mongoose.Schema.Types.Mixed, default: {} },
  status:    { type: String, default: 'draft' },              // draft | submitted
  submittedAt: { type: String, default: '' },
  updatedBy:   { type: String, default: '' },
  review: {                                                   // मालिक की समीक्षा
    by: { type: String, default: '' }, note: { type: String, default: '' },
    rating: { type: Number, default: 0 }, at: { type: String, default: '' },
  },
  smCheck: {                                                  // मैकेनिक रिपोर्ट पर सर्विस मैनेजर की जाँच
    by: { type: String, default: '' }, note: { type: String, default: '' }, at: { type: String, default: '' },
  },
}, { timestamps: true, minimize: false });

sopEntrySchema.index({ kind: 1, date: -1 });
sopEntrySchema.index({ staffId: 1, kind: 1, date: -1 });

module.exports = mongoose.models.SopEntry || mongoose.model('SopEntry', sopEntrySchema);
