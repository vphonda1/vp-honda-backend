// ════════════════════════════════════════════════════════════════════════════
// utils/custRoute.js — 🧭 ग्राहक ने जो लिखा वह किसका काम है, और किसके फ़ोन पर जाए 🆕
// ════════════════════════════════════════════════════════════════════════════
// सर्विस, गाड़ी में दिक्कत → सर्विस मैनेजर · काग़ज़, बीमा, RC, नई गाड़ी, दाम → सेल्स · part → पार्ट्स · पैसा → हिसाब / मैनेजर · बाक़ी → रिसेप्शन
// और हर बात मालिक के पास भी. लिखी हुई बात (चैट, शिकायत, वीडियो कॉल) शब्दों से पहचानी जाती है.
// आदमी: मालिक ने सेटिंग में चुने (Reports → सेटिंग्स → ग्राहक ऐप) → नहीं तो उस पद वाले, उनमें "मैनेजर" पहले → कोई न हो तो मैनेजर.
// ⚠️ जिसके पास "ग्राहक ऐप के संदेश" का हक़ नहीं, उसे नहीं जाता: सूचना दबाने पर उसका पन्ना ही नहीं खुलेगा (utils/perms.js capp).
// ════════════════════════════════════════════════════════════════════════════
/** हिस्सा → [निशान, नाम, ग्राहक को किस नाम से, किस पद के लोग] */
const DEPT = {
  service: ['🔧', 'सर्विस', 'सर्विस टीम', ['service']],
  sales:   ['🏍️', 'बिक्री और काग़ज़', 'सेल्स टीम', ['sales']],
  parts:   ['🔩', 'Parts', 'Parts टीम', ['parts']],
  money:   ['💰', 'पैसा, हिसाब', 'हिसाब वाली टीम', ['accounts', 'manager']],
  front:   ['📞', 'बाक़ी बातें', 'showroom टीम', ['reception']],
};
const flat = s => String(s || '').normalize('NFD').replace(/\u093c/g, '').normalize('NFC').toLowerCase();
const W = Object.fromEntries(Object.entries({
  service: 'सर्विस|servic|repair|मरम्मत|खराब|kharab|दिक्कत|dikkat|problem|स्टार्ट|start|ब्रेक|brake|आवाज|awaz|aawaj|बैटरी|battery|इंजन|engine|oil|ऑयल|माइलेज|milage|mileage|average|एवरेज|पंचर|punct|क्लच|clutch|धुलाई|washing|लाइट|light|बंद हो|जॉब कार्ड|job card|pickup|पिकअप',
  sales: 'कागज|kagaz|kagaj|document|दस्तावेज|\\brc\\b|आरसी|\\brto\\b|आरटीओ|बीमा|bima|insur|policy|पॉलिसी|invoice|नंबर प्लेट|number plate|hsrp|गाड़ी नंबर|registration|रजिस्ट्रेशन|दाम|कीमत|price|on.?road|नई गाड़ी|new bike|new scoot|test ride|टेस्ट राइड|फाइनेंस|financ|\\bemi\\b|\\bloan\\b|लोन|exchange|एक्सचेंज|ऑफर|offer|model|मॉडल|कौन सा रंग|colou?r|खरीद|kharid|quotation|कोटेशन|warranty|वारंटी',
  parts: '\\bparts?\\b|पार्ट|शीशा|mirror|seat cover|सीट कवर|accessor|एक्सेसरी|हेलमेट|helmet|guard|गार्ड|floor mat|मैटिंग',
  money: 'पैसा|पैसे|paisa|paise|payment|पेमेंट|बाकी|\\bbaki\\b|रसीद|receipt|refund|वापस पैसे|जमा|किस्त|kist|ज्यादा लिए|\\bupi\\b|\\bbill\\b|बिल',
}).map(([k, v]) => [k, new RegExp(flat(v), 'g')]));      // बिना नुक़्ते के मिलाते हैं: ख़राब = खराब
/** लिखे हुए से: किसका काम? पता न चले → '' */
function guess(text) { const t = flat(text); let best = '', n = 0; for (const [k, re] of Object.entries(W)) { const c = (t.match(re) || []).length; if (c > n) { best = k; n = c; } } return best; }
/** बात → हिस्सा */
function deptOf(kind, text = '', topic = '') {
  if (['service', 'issue'].includes(kind)) return 'service'; if (kind === 'part') return 'parts'; if (['paper', 'ride'].includes(kind)) return 'sales';
  return guess(topic) || guess(text) || 'front';
}
/** इस हिस्से के लोग [{ id, name }].  all = perms.table() की सूची, route = मालिक के चुने */
function people(dept, all, route = {}, need = 'capp') {
  const can = all.filter(x => x.keys.has(need)), set = (route?.[dept] || []).map(String), own = can.filter(x => set.includes(x.id)); if (own.length) return own;
  for (const role of DEPT[dept]?.[3] || []) { const l = can.filter(x => x.role === role), head = l.filter(x => /manager|मैनेजर|प्रबंधक|incharge|in-charge|इंचार्ज|head/i.test(x.position)); if (l.length) return head.length ? head : l; }
  const m = can.filter(x => x.role === 'manager'); return m.length ? m : dept === 'front' ? [] : people('front', all, route, need);
}
module.exports = { DEPT, guess, deptOf, people };
