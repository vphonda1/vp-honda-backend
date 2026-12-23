// models/Message.js — 💬 Team Chat का एक संदेश (90 दिन बाद अपने-आप मिटता है)
// 🆕 फ़ोटो / आवाज़ / फ़ाइल अब अलग collection (MessageFile) में, यहाँ सिर्फ़ छोटी झलक (thumb): सूची तुरंत खुलती है.
//    पुराने संदेशों की फ़ाइल fileData / photo में ही है, वे भी खुलते हैं.
const mongoose = require('mongoose');

const MessageSchema = new mongoose.Schema({
  room:       { type: String, required: true, index: true },       // group_general | dm_Admin_Raju Sharma
  sender:     { type: String, required: true },                    // मालिक = 'Admin'
  senderRole: { type: String, default: 'staff' },
  text:       { type: String, default: '' },
  fileType:   { type: String, default: 'text' },                   // text|image|audio|document|location (पुराने: video)
  fileData:   { type: String, default: null },                     // सिर्फ़ पुराने संदेशों में
  photo:      { type: String, default: null },                     // सिर्फ़ पुराने संदेशों में
  hasFile:    { type: Boolean, default: false },                   // 🆕 फ़ाइल MessageFile में है
  thumb:      { type: String, default: undefined },                // 🆕 फ़ोटो की छोटी झलक
  fileName:   { type: String, default: null },
  fileSize:   { type: Number, default: 0 },
  duration:   { type: Number, default: 0 },
  location:   { lat: Number, lng: Number, address: String },
  replyTo:    { id: String, sender: String, text: String, fileType: String },
  forwarded:  { type: Boolean, default: false },
  starredBy:  [{ type: String }],
  reactions:  { type: mongoose.Schema.Types.Mixed, default: undefined },         // 🆕 { '👍': ['Admin'] }
  edited:     { type: Boolean, default: false },
  readBy:     [{ type: String }],
  deleted:    { type: Boolean, default: false },
  cid:        { type: String, default: undefined },                // 🆕 फ़ोन वाला नंबर — दो बार न जाए
}, { timestamps: true });
MessageSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 90 });
MessageSchema.index({ room: 1, createdAt: -1 });

const FileSchema = new mongoose.Schema({ _id: String, data: String }, { timestamps: true });
FileSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 90 });

module.exports = mongoose.models.Message || mongoose.model('Message', MessageSchema);
module.exports.MessageFile = mongoose.models.MessageFile || mongoose.model('MessageFile', FileSchema);
