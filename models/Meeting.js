// models/Meeting.js — 🎥 🆕 मीटिंग: किसने बुलाई, कौन बुलाया गया, कौन कब जुड़ा, क्या तय हुआ (1 साल बाद अपने-आप हटती है)
const mongoose = require('mongoose');
const s = new mongoose.Schema({
  title:  { type: String, default: 'मीटिंग' },
  link:   { type: String, default: '' },                          // Google Meet (या Jitsi) का पता
  by:     { id: String, name: String },                           // बुलाने वाला: 'admin-1' या staffId
  who:    [{ _id: false, id: String, name: String, at: Date, seen: Date }],      // at = कब जुड़े
  at:     { type: Date, required: true },                         // कब होनी है
  status: { type: String, enum: ['set', 'live', 'done', 'off'], default: 'set' },
  remind: { type: Boolean, default: false },                      // शुरू होने से पहले वाली याद गई
  note:   { type: String, default: '' },                          // क्या तय हुआ
  endAt:  { type: Date },
}, { timestamps: true });
s.index({ at: 1 }, { expireAfterSeconds: 365 * 86400 });
module.exports = mongoose.models.Meeting || mongoose.model('Meeting', s);
