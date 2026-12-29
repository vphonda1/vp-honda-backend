// ════════════════════════════════════════════════════════════════════════════
// utils/webauthn.js — 🆕 👆 फिंगरप्रिंट / चेहरे की चाबी (WebAuthn) की जाँच
// ════════════════════════════════════════════════════════════════════════════
// फिंगरप्रिंट फ़ोन से बाहर कभी नहीं आता. सर्वर के पास सिर्फ़ "public key" रहती है — ताले का नक़्शा, जिससे
// कोई अंदर नहीं आ सकता. कोई नया package नहीं: Node का अपना crypto (ES256 = -7, RS256 = -257, EdDSA = -8).
// यहाँ सिर्फ़ जाँच है, database नहीं. कौन, कब, किस फ़ोन पर: routes/auth.js और utils/accounts.js
//
// Render → Environment (मर्ज़ी): ALLOWED_ORIGINS — ऐप का कोई और पता भी हो तो यहाँ लिखें (comma से अलग).
//   चाबी पते से बँधी होती है: ऐप का पता बदला तो सबको फिर से चालू करना होगा.
// ════════════════════════════════════════════════════════════════════════════
const crypto = require('crypto');

const HOME = 'https://vp-honda-frontend.vercel.app';
const LIFE = 3 * 60000;                                       // challenge 3 मिनट, एक बार
const ALGS = [-7, -257, -8];
const MSG  = 'फिंगरप्रिंट से नहीं खुला — दोबारा दबाएँ';

const oops  = (why, code = 'PASSKEY_INVALID', http = 400, message = MSG) => Object.assign(new Error(message), { http, extra: { code }, why });
const sha   = b => crypto.createHash('sha256').update(b).digest();
const buf   = (s, max = 6000) => { const x = String(s ?? ''); if (!x || x.length > max || !/^[A-Za-z0-9_-]+=*$/.test(x)) throw oops('base64url'); return Buffer.from(x, 'base64url'); };
const same  = (a, b) => a.length === b.length && crypto.timingSafeEqual(a, b);

/** ऐप के असली पते */
const origins = () => [...new Set([HOME, ...String(process.env.ALLOWED_ORIGINS || '').split(/[\s,]+/).map(o => o.trim().replace(/\/+$/, '')).filter(Boolean)])];
function place(origin) {
  const o = String(origin || '').replace(/\/+$/, '');
  if (!origins().includes(o)) throw oops('origin', 'BAD_ORIGIN', 403, 'फिंगरप्रिंट सिर्फ़ असली ऐप के पते पर चलता है। vp-honda-frontend.vercel.app खोलें।');
  return { origin: o, rpId: new URL(o).hostname };
}

/** नई पहेली: challenge फ़ोन को, rec (सिर्फ़ उसका sha256) database को. kind: 'reg' | 'auth' | 'login' */
function challenge(kind, at) {
  const text = crypto.randomBytes(32).toString('base64url');
  return { text, rec: { h: sha(text).toString('hex'), kind, exp: Date.now() + LIFE, rpId: at.rpId, origin: at.origin } };
}
/** फ़ोन के जवाब में कौन सी पहेली लिखी है (database में ढूँढने के लिए) */
const chalOf = cred => { try { return sha(String(JSON.parse(buf(cred?.response?.clientDataJSON).toString('utf8')).challenge || '').replace(/=+$/, '')).toString('hex'); } catch { throw oops('clientDataJSON'); } };

/** दोनों तरफ़ की साझा जाँच → { auth, client, count } */
function common(cred, rec, kind, type) {
  if (!rec || rec.kind !== kind || !(rec.exp > Date.now())) throw Object.assign(oops('challenge'), { stale: true });
  const client = buf(cred?.response?.clientDataJSON), auth = buf(cred?.response?.authenticatorData);
  let c; try { c = JSON.parse(client.toString('utf8')); } catch { throw oops('clientDataJSON'); }
  if (c.type !== type) throw oops('type');
  if (!same(sha(String(c.challenge || '').replace(/=+$/, '')), Buffer.from(rec.h, 'hex'))) throw oops('challenge');
  if (c.origin !== rec.origin || c.crossOrigin === true || !origins().includes(c.origin)) throw oops('origin', 'BAD_ORIGIN', 403);
  if (auth.length < 37 || !same(auth.subarray(0, 32), sha(rec.rpId))) throw oops('rpId');
  const flags = auth[32];
  if (!(flags & 1)) throw oops('UP');
  if (!(flags & 4)) throw oops('UV');                          // उँगली / चेहरा / फ़ोन का PIN — पक्का हुआ हो तभी
  if (!cred.id || cred.id !== cred.rawId || (cred.type && cred.type !== 'public-key')) throw oops('rawId');
  return { auth, client, flags, count: auth.readUInt32BE(33) };
}
const KIND = { '-7': k => k.asymmetricKeyType === 'ec' && k.asymmetricKeyDetails?.namedCurve === 'prime256v1', '-257': k => k.asymmetricKeyType === 'rsa' && k.asymmetricKeyDetails?.modulusLength >= 2048, '-8': k => k.asymmetricKeyType === 'ed25519' };
const keyOf = (pk, alg) => {
  if (!ALGS.includes(alg)) throw oops('alg');
  let k; try { k = crypto.createPublicKey({ key: buf(pk), format: 'der', type: 'spki' }); } catch (e) { throw e.http ? e : oops('key'); }
  if (!KIND[alg](k)) throw oops('key-type');
  return k;
};

/** चालू करते समय → { id, pk, alg, count } */
function made(cred, rec) {
  const { auth, flags, count } = common(cred, rec, 'reg', 'webauthn.create');
  const id = buf(cred.id, 1400), alg = Number(cred.response.publicKeyAlgorithm);
  if (!(flags & 0x40) || auth.length < 55 + id.length || auth.readUInt16BE(53) !== id.length || !same(auth.subarray(55, 55 + id.length), id)) throw oops('rawId');
  keyOf(cred.response.publicKey, alg);
  return { id: id.toString('base64url'), pk: buf(cred.response.publicKey).toString('base64url'), alg, count };
}
/** खोलते समय: keys = इसी आदमी की चाबियाँ → { id, count } */
function opened(cred, rec, keys, kind = 'auth') {
  const { auth, client, count } = common(cred, rec, kind, 'webauthn.get');
  const key = (keys || []).find(k => k.id === cred.id);
  if (!key) throw oops('not-mine');
  const sig = buf(cred.response.signature);
  let ok = false; try { ok = crypto.verify(key.alg === -8 ? null : 'sha256', Buffer.concat([auth, sha(client)]), keyOf(key.pk, key.alg), sig); } catch (e) { if (e.http) throw e; }
  if (!ok) throw oops('signature');
  if ((count || key.count) && count <= key.count) throw oops('signCount');      // किसी ने चाबी की नक़ल बनाई तो गिनती पीछे रह जाती है
  return { id: key.id, count };
}

/** फ़ोन को भेजने वाले options */
const mk = {
  reg: (chal, at, u, keys) => ({
    rp: { name: 'VP Honda', id: at.rpId }, user: { id: Buffer.from(String(u.id)).toString('base64url'), name: u.username, displayName: u.name }, challenge: chal,
    pubKeyCredParams: ALGS.map(alg => ({ type: 'public-key', alg })), timeout: 60000, attestation: 'none',
    authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged', requireResidentKey: false },
    excludeCredentials: keys.map(k => ({ type: 'public-key', id: k.id })),
  }),
  get: (chal, at, keys) => ({ challenge: chal, rpId: at.rpId, timeout: 60000, userVerification: 'required', allowCredentials: keys.map(k => ({ type: 'public-key', id: k.id, transports: ['internal'] })) }),
};

module.exports = { ALGS, LIFE, MSG, oops, origins, place, challenge, chalOf, made, opened, options: mk };
