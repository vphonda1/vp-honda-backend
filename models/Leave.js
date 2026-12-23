// models/Leave.js — 🆕 🌴 छुट्टी का आवेदन और उसका पूरा रिकॉर्ड
// स्थिति: pending (मैनेजर के पास) → manager_ok (मालिक के पास) → approved | rejected ; cancelled (ख़ुद वापस ली)
const mongoose = require('mongoose');

const step = Object;                                     // { ok, by, note, at } — किसने, कब, क्या लिखा
const leaveSchema = new mongoose.Schema({
  no:        { type: Number, index: true },              // आवेदन क्रमांक — LV-0001
  staffId:   { type: String, required: true, index: true },
  staffName: { type: String, default: '' },
  position:  { type: String, default: '' },
  phone:     { type: String, default: '' },
  from:      { type: String, required: true },           // YYYY-MM-DD
  to:        { type: String, required: true },
  half:      { type: Boolean, default: false },          // आधा दिन (एक ही तारीख़)
  days:      { type: Number, default: 0 },               // रविवार छोड़कर
  kind:      { type: String, default: 'normal', enum: ['normal', 'emergency'] },
  category:  { type: String, default: '' },              // बीमारी, शादी, घर का काम…
  reason:    { type: String, default: '' },
  handover:  { type: String, default: '' },              // मेरी जगह काम कौन देखेगा
  applied:   { type: String, default: '' },              // किस दिन आवेदन किया (IST)
  sudden:    { type: Boolean, default: false },          // सामान्य कारण, पर एक दिन पहले नहीं बताया
  filledBy:  { type: String, default: '' },              // मालिक ने भरा हो तो
  status:    { type: String, default: 'pending', enum: ['pending', 'manager_ok', 'approved', 'rejected', 'cancelled'], index: true },
  manager:   { type: step, default: null },               // ok: true मंज़ूर · false मना · fwd: true = बिना राय आगे भेजी
  owner:     { type: step, default: null },
  pay:       { type: String, default: '', enum: ['', 'paid', 'cut'] },   // मंज़ूर हुई तो उस दिन का वेतन: paid = नहीं कटेगा
  penalty:   { type: Boolean, default: false },          // मंज़ूर होने पर भी जुर्माना रखा (अचानक ली थी)
  // 🆕 कहाँ, कब पहुँचा — पन्ने पर समय-रेखा इसी से बनती है
  log:       { type: [Object], default: undefined },     // { k, by, at, note, via }  k: apply|told|seen|remind|ok|fwd|no|back|final_ok|final_no|cancel
  mgrAt:     { type: Date },                             // मैनेजर के पास कब पहुँचा
  mgrSeen:   { type: Date },                             // मैनेजर ने कब खोलकर देखा
  ownAt:     { type: Date },                             // मालिक के पास कब पहुँचा
  ownSeen:   { type: Date },
  remindN:   { type: Number, default: 0 },               // अभी जिसके पास है उसे कितनी बार याद दिलाई
  remindAt:  { type: Date },
  escalated: { type: Date },                             // मैनेजर ने जवाब नहीं दिया → मालिक को बताया
}, { timestamps: true });
leaveSchema.index({ staffId: 1, from: -1 });

module.exports = mongoose.models.Leave || mongoose.model('Leave', leaveSchema);
