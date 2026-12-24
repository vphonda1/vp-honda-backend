// ════════════════════════════════════════════════════════════════════════════
// utils/msgTemplates.js — 📝 ग्राहक को जाने वाले सारे तैयार संदेश 🆕
// ════════════════════════════════════════════════════════════════════════════
// text = ईमेल और WhatsApp (हिंदी, *मोटा*)     sms = SMS (रोमन, ताकि 160 अक्षर = 1 SMS का ही पैसा लगे; हिंदी में 70 अक्षर = 1 SMS)
// { } वाली जगह अपने-आप भरती है. जिस पंक्ति की जानकारी न मिले वह पंक्ति हट जाती है (text में).
// ⚠️ SMS वही जाता है जो DLT पर मंज़ूर है, हूबहू. इसलिए sms का एक भी अक्षर बदलें तो DLT पर नया template मंज़ूर कराना होगा.
// मालिक ऐप से बदल सकते हैं: रिमाइंडर → 📝 Template. बदला हुआ shopsettings (key:'msg') में रहता है, यहाँ नहीं.
// ════════════════════════════════════════════════════════════════════════════
const NAME = 'V P HONDA Bhopal 9713394738', HI = 'नमस्ते {नाम} जी 🙏\n\n';
// kind: svc = उसी ग्राहक के काम की सूचना · promo = बधाई, ऑफ़र (इनमें "अब न भेजें" का रास्ता साथ जाता है)
const T = [
  { id: 'thanks', i: '🏍️', name: 'गाड़ी लेने पर धन्यवाद', kind: 'svc', who: 'sale', subj: 'नई {गाड़ी} की बधाई, {नाम} जी', text: `${HI}नई *{गाड़ी}* की हार्दिक बधाई! 🎉 V P HONDA परिवार में आपका स्वागत है।\n\n🔧 पहली मुफ़्त सर्विस: {तारीख़} तक\n📄 RC और नंबर प्लेट का काम चल रहा है, आते ही बताएँगे।\n\nगाड़ी के बारे में कुछ भी पूछना हो तो इसी नंबर पर बताएँ।`, sms: `Badhai ho {नाम} ji! Nayi {गाड़ी} ke liye dhanyavad. Pehli service {तारीख़} tak karayein. ${NAME}` },
  { id: 'svcdue', i: '🔧', name: 'सर्विस का समय आ रहा है', kind: 'svc', who: 'svc', subj: '{गाड़ी} की सर्विस {तारीख़} तक करा लें', text: `${HI}आपकी *{गाड़ी}* की *{सर्विस} सर्विस* का समय आ रहा है।\n\n📅 तारीख़: {तारीख़}\n🏍️ गाड़ी नंबर: {नंबर}\n\nकिस दिन लाएँगे, बता दें। आपकी जगह पहले से रख देंगे।`, sms: `{नाम} ji, aapki {गाड़ी} ki service {तारीख़} tak karani hai. Samay lene ke liye call karein. ${NAME}` },
  { id: 'svclate', i: '⏰', name: 'सर्विस का समय निकल गया', kind: 'svc', who: 'svc', subj: '{गाड़ी} की सर्विस बाक़ी है', text: `${HI}आपकी *{गाड़ी}* की *{सर्विस} सर्विस* {तारीख़} तक होनी थी, अभी बाक़ी है।\n\nसमय पर सर्विस से माइलेज और इंजन दोनों ठीक रहते हैं, और warranty भी बनी रहती है।\n\nइस हफ़्ते किस दिन लाएँगे?`, sms: `{नाम} ji, aapki {गाड़ी} ki service {तारीख़} ko honi thi, abhi baki hai. Is hafte zaroor karayein. ${NAME}` },
  { id: 'after', i: '⭐', name: 'सर्विस के बाद हाल-चाल', kind: 'svc', who: 'svc', subj: 'सर्विस कैसी रही, {नाम} जी?', text: `${HI}{तारीख़} को आपकी *{गाड़ी}* की सर्विस हुई थी। गाड़ी ठीक चल रही है?\n\nकोई भी आवाज़, कंपन या कमी लगे तो बताएँ, हम देख लेंगे।\n\nसब अच्छा रहा हो तो एक "👍" भेज दें।`, sms: `{नाम} ji, aapki {गाड़ी} ki service kaisi rahi? Koi bhi dikkat ho to call karein. Dhanyavad. ${NAME}` },
  { id: 'ready', i: '✅', name: 'गाड़ी तैयार है, ले जाएँ', kind: 'svc', who: 'svc', subj: '{गाड़ी} तैयार है', text: `${HI}आपकी *{गाड़ी}* ({नंबर}) की सर्विस पूरी हो गई। गाड़ी तैयार है।\n\n💰 कुल: {रक़म}\n📞 आने से पहले एक बार फ़ोन कर लें।`, sms: `{नाम} ji, aapki {गाड़ी} service ke baad taiyar hai. Aane se pehle call kar lein. ${NAME}` },
  { id: 'ins', i: '🛡️', name: 'बीमा ख़त्म होने वाला है', kind: 'svc', who: 'sale', subj: '{गाड़ी} का बीमा {तारीख़} को ख़त्म हो रहा है', text: `${HI}आपकी *{गाड़ी}* ({नंबर}) का *बीमा {तारीख़} को ख़त्म* हो रहा है।\n\nबिना बीमा गाड़ी चलाने पर चालान कटता है और दुर्घटना का ख़र्च अपनी जेब से देना पड़ता है।\n\nRC और पुरानी policy की फ़ोटो भेज दें, नया बीमा हम बना देंगे।`, sms: `{नाम} ji, aapki {गाड़ी} ka bima {तारीख़} ko khatam ho raha hai. Renew ke liye call karein. ${NAME}` },
  { id: 'reg', i: '🚗', name: 'गाड़ी नंबर आ गया', kind: 'svc', who: 'sale', subj: 'आपका गाड़ी नंबर आ गया: {नंबर}', text: `${HI}आपकी *{गाड़ी}* का नंबर आ गया है: *{नंबर}* 🎉\n\nनंबर प्लेट लगवाने शोरूम आ जाएँ। साथ में गाड़ी ज़रूर लाएँ।`, sms: `{नाम} ji, aapki {गाड़ी} ka number {नंबर} aa gaya hai. Number plate lagwane showroom aayein. ${NAME}` },
  { id: 'docs', i: '📄', name: 'काग़ज़ बाक़ी हैं', kind: 'svc', who: 'sale', subj: 'आपके काग़ज़ बाक़ी हैं', text: `${HI}आपकी *{गाड़ी}* के बीमा और RTO के लिए ये काग़ज़ बाक़ी हैं:\n\n📄 {बात}\n\nआज ही फ़ोटो भेज दें, ताकि RC समय पर बने और पेनल्टी न लगे।`, sms: `{नाम} ji, aapki {गाड़ी} ke RTO/bima ke kagaz baki hain. Kripya jaldi jama karein. ${NAME}` },
  { id: 'due', i: '💳', name: 'उधारी की याद (तारीख़ आई)', kind: 'svc', who: 'due', subj: '{रक़म} का भुगतान {तारीख़} को है', text: `${HI}आपका *{रक़म}* का भुगतान बाक़ी है।\n\n📅 तय तारीख़: {तारीख़}\n💳 UPI: 43679689022@sbi (V P HONDA)\n\nभुगतान के बाद उसका स्क्रीनशॉट भेज दें। अगर कर चुके हैं तो इसे छोड़ दें। धन्यवाद।`, sms: `{नाम} ji, aapka {रक़म} ka bhugtan {तारीख़} ko dena tay hai. Kripya samay par jama karein. ${NAME}` },
  { id: 'duelate', i: '⚠️', name: 'उधारी की याद (तारीख़ निकली)', kind: 'svc', who: 'due', subj: '{रक़म} अभी बाक़ी है', text: `${HI}आपका *{रक़म}* का भुगतान {तारीख़} को होना था, अभी बाक़ी है।\n\n💳 UPI: 43679689022@sbi (V P HONDA)\n\nकोई दिक़्क़त हो तो बता दें, मिलकर नई तारीख़ तय कर लेंगे। अगर कर चुके हैं तो स्क्रीनशॉट भेज दें।`, sms: `{नाम} ji, aapka {रक़म} ka bhugtan {तारीख़} se baki hai. Kripya jama karein ya call karein. ${NAME}` },
  { id: 'paid', i: '🙏', name: 'पैसा मिला, धन्यवाद', kind: 'svc', who: 'due', subj: '{रक़म} मिल गए, धन्यवाद', text: `${HI}आपके *{रक़म}* {तारीख़} को मिल गए। धन्यवाद! 🙏\n\n🧾 रसीद नंबर: {बात}`, sms: `{नाम} ji, aapke {रक़म} {तारीख़} ko prapt hue. Dhanyavad. ${NAME}` },
  { id: 'book', i: '📅', name: 'कल की बुकिंग की याद', kind: 'svc', who: 'etc', subj: 'कल की बुकिंग की याद', text: `${HI}{तारीख़} को आपकी बुकिंग तय है।\n\n🕘 समय: {समय}\n\nआने में देर हो या दिन बदलना हो तो बता दें।`, sms: `{नाम} ji, {तारीख़} ko aapki booking tay hai. Badlav ho to call karein. ${NAME}` },
  { id: 'quote', i: '📋', name: 'Quotation के बाद (2 दिन)', kind: 'svc', who: 'quote', subj: '{गाड़ी} के बारे में कुछ पूछना है?', text: `${HI}आपने हमसे *{गाड़ी}* की Quotation ली थी। दाम, रंग या फ़ाइनेंस के बारे में कुछ और जानना हो तो बताएँ।\n\n🏍️ गाड़ी शोरूम में देख और चलाकर भी देख सकते हैं।\n🏦 फ़ाइनेंस के लिए आधार, PAN और बैंक पासबुक साथ लाएँ।`, sms: `{नाम} ji, aapne {गाड़ी} ki quotation li thi. Daam ya finance ki jankari ke liye call karein. ${NAME}` },
  { id: 'quote2', i: '📞', name: 'Quotation के बाद (7 दिन)', kind: 'svc', who: 'quote', subj: '{गाड़ी} अभी भी चाहिए?', text: `${HI}क्या आप अभी भी *{गाड़ी}* लेने का सोच रहे हैं? आपके लिए क्या बेहतर हो सकता है, एक बार बात कर लेते हैं।\n\nपुरानी गाड़ी बदलनी हो तो उसका भी सही दाम मिलेगा।`, sms: `{नाम} ji, {गाड़ी} lene ka vichar ho to showroom aayein, purani gaadi ka bhi sahi daam milega. ${NAME}` },
  { id: 'visit', i: '👤', name: 'शोरूम आने पर धन्यवाद', kind: 'svc', who: 'visit', subj: 'शोरूम आने का धन्यवाद', text: `${HI}V P HONDA आने का धन्यवाद। *{गाड़ी}* के बारे में कुछ और पूछना हो तो बेझिझक बताएँ।\n\nदाम की पूरी Quotation चाहिए तो हम अभी भेज देते हैं।`, sms: `{नाम} ji, V P HONDA aane ka dhanyavad. {गाड़ी} ki jankari ke liye call karein. ${NAME}` },
  { id: 'bday', i: '🎂', name: 'ग्राहक का जन्मदिन', kind: 'promo', who: 'sale', bd: 'cust', subj: 'जन्मदिन की शुभकामनाएँ, {नाम} जी 🎂', text: '', sms: `Priya {नाम} ji, janamdin ki hardik shubhkamnayein! Aapka har safar surakshit rahe. ${NAME}` },
  { id: 'nom', i: '🎈', name: 'नॉमिनी का जन्मदिन', kind: 'promo', who: 'nom', bd: 'nom', subj: '{नाम} जी को जन्मदिन की शुभकामनाएँ 🎂', text: '', sms: `{नाम} ji ko janamdin ki hardik shubhkamnayein! Aapka parivar swasth aur khush rahe. ${NAME}` },
  { id: 'fest', i: '🪔', name: 'त्योहार की बधाई', kind: 'promo', who: 'all', subj: '{त्योहार} की हार्दिक शुभकामनाएँ 🎉', text: `${HI}आपको और आपके परिवार को *{त्योहार}* की हार्दिक शुभकामनाएँ! 🎉\n\nआपके घर सुख, शांति और ख़ुशहाली रहे। हर सफ़र सुरक्षित रहे।\n\n🎁 {ऑफ़र}`, sms: `{नाम} ji, aapko aur aapke parivar ko {त्योहार} ki hardik shubhkamnayein! ${NAME}` },
  { id: 'offer', i: '🎁', name: 'त्योहार का ऑफ़र (नई गाड़ी)', kind: 'promo', who: 'all', subj: '{त्योहार} पर नई Honda का ऑफ़र', text: `${HI}*{त्योहार}* पर नई Honda लेने का अच्छा मौक़ा! 🏍️\n\n🎁 {ऑफ़र}\n🔄 पुरानी गाड़ी के बदले नई गाड़ी\n🏦 आसान फ़ाइनेंस\n\n📅 {तारीख़} तक`, sms: `{नाम} ji, {त्योहार} par nayi Honda par offer: {ऑफ़र}. {तारीख़} tak. ${NAME}` },
  { id: 'camp', i: '🛠️', name: 'सर्विस कैंप / मुफ़्त जाँच', kind: 'promo', who: 'svc', subj: 'मुफ़्त जाँच कैंप: {तारीख़}', text: `${HI}*{तारीख़}* को V P HONDA पर मुफ़्त जाँच कैंप है। 🛠️\n\n✅ ब्रेक, चेन, बैटरी और टायर की मुफ़्त जाँच\n🎁 {ऑफ़र}\n\nअपनी *{गाड़ी}* ज़रूर लाएँ।`, sms: `{नाम} ji, {तारीख़} ko V P HONDA par muft gaadi janch camp hai. Apni gaadi zaroor layein. ${NAME}` },
  { id: 'recall', i: '😴', name: 'बहुत दिन से नहीं आए', kind: 'promo', who: 'svc', subj: 'आपकी {गाड़ी} को सर्विस की ज़रूरत है', text: `${HI}आपकी *{गाड़ी}* को हमारे यहाँ आए काफ़ी समय हो गया।\n\nएक बार जाँच करा लें: इंजन ऑयल, ब्रेक, चेन और बैटरी। छोटी कमी अभी ठीक हो जाए तो बड़ा ख़र्च बचता है।\n\n🎁 {ऑफ़र}`, sms: `{नाम} ji, aapki {गाड़ी} ki service kafi samay se nahi hui. Is hafte janch karayein. ${NAME}` },
  { id: 'acc', i: '🧢', name: 'Accessories का ऑफ़र', kind: 'promo', who: 'sale', subj: '{गाड़ी} के लिए Accessories', text: `${HI}आपकी *{गाड़ी}* के लिए असली Accessories: सीट कवर, गार्ड, हेलमेट, मैटिंग।\n\n🎁 {ऑफ़र}`, sms: `{नाम} ji, aapki {गाड़ी} ke liye accessories par offer: {ऑफ़र}. ${NAME}` },
  { id: 'notice', i: '📢', name: 'ज़रूरी सूचना', kind: 'svc', who: 'all', subj: 'V P HONDA की सूचना', text: `${HI}📢 {बात}\n\nअसुविधा के लिए खेद है।`, sms: `{नाम} ji, soochna: {बात}. ${NAME}` },
];
const byId = new Map(T.map(t => [t.id, t]));

// ── ⚡ अपने-आप के नियम ─────────────────────────────────────────────────────────
const RULES = [
  { id: 'thanks', l: 'गाड़ी लेने के अगले दिन धन्यवाद', t: ['thanks'] }, { id: 'svc', l: 'सर्विस: 3 दिन पहले, और 7 दिन निकलने पर', t: ['svcdue', 'svclate'] }, { id: 'after', l: 'सर्विस के 2 दिन बाद हाल-चाल', t: ['after'] },
  { id: 'ins', l: 'बीमा ख़त्म होने से 15 और 3 दिन पहले', t: ['ins'] }, { id: 'due', l: 'उधारी: तय तारीख़ पर, फिर हर 7 दिन (4 बार तक)', t: ['due', 'duelate'] }, { id: 'paid', l: 'पैसा मिलते ही धन्यवाद', t: ['paid'] },
  { id: 'reg', l: 'गाड़ी नंबर आने पर', t: ['reg'] }, { id: 'book', l: 'बुकिंग से एक दिन पहले', t: ['book'] }, { id: 'quote', l: 'Quotation के 2 और 7 दिन बाद', t: ['quote', 'quote2'] }, { id: 'visit', l: 'शोरूम आने के अगले दिन', t: ['visit'] },
  { id: 'bday', l: 'ग्राहक के जन्मदिन पर', t: ['bday'] }, { id: 'nom', l: 'नॉमिनी के जन्मदिन पर', t: ['nom'] },
];
// ── 🪔 त्योहार. 'MM-DD' = हर साल वही; { साल: 'MM-DD' } = पंचांग वाले. जिस साल की तारीख़ यहाँ नहीं, मालिक ऐप में भर सकते हैं.
const FEST = [
  ['newyear', '🎆', 'नया साल', '01-01'], ['sankranti', '🪁', 'मकर संक्रांति', { 2027: '01-15' }], ['republic', '🇮🇳', 'गणतंत्र दिवस', '01-26'], ['shivratri', '🔱', 'महाशिवरात्रि', { 2027: '03-06' }], ['holi', '🎨', 'होली', { 2027: '03-22' }], ['eid', '🌙', 'ईद', {}],
  ['gudi', '🚩', 'चैत्र नवरात्रि और नव वर्ष', { 2027: '04-07' }], ['ram', '🏹', 'राम नवमी', { 2027: '04-15' }], ['akshaya', '✨', 'अक्षय तृतीया', { 2027: '05-09' }], ['independence', '🇮🇳', 'स्वतंत्रता दिवस', '08-15'], ['rakhi', '🧵', 'रक्षाबंधन', { 2027: '08-17' }],
  ['janmashtami', '🦚', 'जन्माष्टमी', { 2027: '08-24' }], ['ganesh', '🐘', 'गणेश चतुर्थी', { 2027: '09-04' }], ['navratri', '🪔', 'शारदीय नवरात्रि', { 2027: '10-01' }], ['dussehra', '🏹', 'दशहरा', { 2027: '10-09' }], ['dhanteras', '🪙', 'धनतेरस', { 2027: '10-27' }],
  ['diwali', '🪔', 'दिवाली', { 2027: '10-29' }], ['bhaidooj', '👫', 'भाई दूज', { 2027: '10-31' }], ['gurunanak', '🙏', 'गुरु नानक जयंती', { 2027: '11-14' }], ['christmas', '🎄', 'क्रिसमस', '12-25'],
].map(([id, i, name, on]) => ({ id, i, name, on }));
// SMS रोमन में जाता है, इसलिए त्योहार का रोमन नाम
const ROMAN = { newyear: 'Naye Saal', sankranti: 'Makar Sankranti', republic: 'Gantantra Diwas', shivratri: 'Mahashivratri', holi: 'Holi', eid: 'Eid', gudi: 'Chaitra Navratri', ram: 'Ram Navami', akshaya: 'Akshaya Tritiya', independence: 'Swatantrata Diwas', rakhi: 'Raksha Bandhan', janmashtami: 'Janmashtami', ganesh: 'Ganesh Chaturthi', navratri: 'Navratri', dussehra: 'Dussehra', dhanteras: 'Dhanteras', diwali: 'Diwali', bhaidooj: 'Bhai Dooj', gurunanak: 'Guru Nanak Jayanti', christmas: 'Christmas' };

// ── भरना और गिनना ────────────────────────────────────────────────────────────
const nk = s => String(s || '').normalize('NFD').replace(/\u093c/g, '').normalize('NFC').trim();
const slot = /\{([^{}\n]{1,24})\}/g, slots = t => [...new Set([...String(t || '').matchAll(slot)].map(m => nk(m[1])))];
/** vars भरो. जिस पंक्ति की कोई जगह ख़ाली रह जाए वह पंक्ति हटे (पहली "नमस्ते" वाली में बस जगह हटे) */
function fill(text, vars = {}) {
  const v = new Map(Object.entries(vars).map(([k, x]) => [nk(k), String(x ?? '').trim()])), val = k => v.get(nk(k)) || '';
  return String(text || '').split('\n').filter((l, i) => !i || slots(l).every(k => val(k))).map(l => l.replace(slot, (_, k) => val(k)).replace(/\(\s*\)/g, '').replace(/ {2,}/g, ' ').replace(/ +([,.!।])/g, '$1').trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
/** SMS: पंक्ति नहीं हटा सकते (DLT से शब्द-शब्द मिलना है). कोई जगह ख़ाली हो तो null = यह SMS नहीं जा सकता. एक जगह में 30 अक्षर तक */
function fillSms(text, vars = {}) {
  const v = new Map(Object.entries(vars).map(([k, x]) => [nk(k), String(x ?? '').replace(/\s+/g, ' ').trim()])); let miss = false;
  const out = String(text || '').replace(slot, (_, k) => { const x = v.get(nk(k)) || ''; if (!x) miss = true; return x.slice(0, 30).trim(); }); return miss || !out ? null : out;
}
const GSM = /^[A-Za-z0-9 \r\n@£$¥èéùìòÇØøÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ!"#¤%&'()*+,\-./:;<=>?¡ÄÖÑÜ§¿äöñüà^{}\\[~\]|€]*$/;
/** कितने SMS का पैसा: रोमन 160 (फिर 153), हिंदी 70 (फिर 67) */
const smsParts = t => { const s = String(t || ''), g = GSM.test(s), n = g ? s.length + (s.match(/[\^{}\\[~\]|€]/g) || []).length : s.length; return !n ? 0 : g ? (n <= 160 ? 1 : Math.ceil(n / 153)) : n <= 70 ? 1 : Math.ceil(n / 67); };
/** DLT पोर्टल पर दर्ज कराने वाला रूप */
const dltText = t => String(t || '').replace(slot, '{#var#}');

// ── ✨ लिखवाना: AI key हो तो AI, नहीं तो यहाँ के तैयार मसौदे (ग्राहक का कोई data बाहर नहीं जाता) ───────────────
const AI_SYS = `You write short customer messages in simple, warm Hindi (Devanagari) for V P HONDA, a Honda two-wheeler showroom in Bhopal.
Reply with ONLY one JSON object: {"subj":"<email subject, max 60 chars>","text":"<message, max 500 chars, 3-6 short lines, *bold* for key words, 1-4 fitting emoji>","sms":"<same message in Roman Hindi, max 130 chars, plain ASCII, no emoji, no link>"}
Always start text with "नमस्ते {नाम} जी 🙏". You may use only these placeholders: {नाम} {गाड़ी} {तारीख़} {ऑफ़र} {त्योहार}. Never invent a price, discount, date, gift or promise that the request does not state; use {ऑफ़र} or {तारीख़} instead. Do not add an address or phone number.`;
const DRAFT = [
  [/उधार|बाक़ी|बाकी|पैस|भुगतान|payment|due/i, 'भुगतान की याद', ['आपका भुगतान अभी बाक़ी है। सुविधा हो तो आज ही कर दें।\n\n💳 UPI: 43679689022@sbi (V P HONDA)\n\nकोई दिक़्क़त हो तो बता दें, नई तारीख़ तय कर लेंगे।', 'बस एक छोटी सी याद: आपका भुगतान बाक़ी है। 🙏\n\nकब तक कर पाएँगे, बता दें।'], 'aapka bhugtan abhi baki hai. Kripya jama karein ya call karein.'],
  [/जन्म|birthday|bday/i, 'जन्मदिन की शुभकामनाएँ 🎂', ['🎂 *जन्मदिन की हार्दिक शुभकामनाएँ!* 🎉\n\nआने वाला साल आपके लिए ख़ुशियाँ, सेहत और तरक़्क़ी लाए।', '🎉 आज का दिन आपके नाम! जन्मदिन मुबारक हो।\n\nहमेशा मुस्कुराते रहें और सुरक्षित चलें। 🏍️'], 'janamdin ki hardik shubhkamnayein! Hamesha khush rahein.'],
  [/सर्विस|service|कैंप|camp|जाँच|जांच/i, 'गाड़ी की सर्विस', ['आपकी *{गाड़ी}* की सर्विस का यह सही समय है। 🔧\n\n✅ इंजन ऑयल, ब्रेक, चेन और बैटरी की पूरी जाँच\n🎁 {ऑफ़र}\n\n📅 {तारीख़} तक ले आएँ।', 'अपनी *{गाड़ी}* की एक बार जाँच करा लें। छोटी कमी अभी ठीक हो जाए तो बड़ा ख़र्च बचता है। 🛠️\n\n🎁 {ऑफ़र}'], 'aapki gaadi ki service ka samay hai. Janch ke liye showroom layein.'],
  [/ऑफ़र|ऑफर|offer|छूट|sale|नई गाड़ी/i, 'आपके लिए ख़ास ऑफ़र 🎁', ['*{त्योहार}* पर आपके लिए ख़ास ऑफ़र! 🎁\n\n🏍️ {ऑफ़र}\n🔄 पुरानी गाड़ी के बदले नई\n🏦 आसान फ़ाइनेंस\n\n📅 {तारीख़} तक', 'नई Honda लेने का सोच रहे हैं? यह सही मौक़ा है। 🏍️\n\n🎁 {ऑफ़र}\n\nएक बार आकर देख लें।'], 'nayi Honda par khaas offer hai. Jankari ke liye showroom aayein.'],
  [/बंद|सूचना|समय|छुट्टी|notice/i, 'V P HONDA की सूचना', ['📢 एक ज़रूरी सूचना है:\n\n{बात}\n\nअसुविधा के लिए खेद है।'], 'V P HONDA ki zaroori soochna.'],
  [/./, '{त्योहार} की शुभकामनाएँ 🎉', ['आपको और आपके पूरे परिवार को *{त्योहार}* की हार्दिक शुभकामनाएँ! 🎉\n\nघर में सुख-शांति रहे और हर सफ़र सुरक्षित रहे। 🏍️\n\n🎁 {ऑफ़र}', '*{त्योहार}* के इस शुभ मौक़े पर V P HONDA परिवार की ओर से ढेरों बधाई! ✨\n\nख़ुशियाँ बनी रहें, सफ़र चलता रहे।'], '{त्योहार} ki hardik shubhkamnayein!'],
];
function draft(what, turn = 0) { const d = DRAFT.find(x => x[0].test(String(what || ' '))) || DRAFT.at(-1); return { subj: d[1], text: HI + d[2][Math.abs(turn) % d[2].length], sms: `{नाम} ji, ${d[3]} ${NAME}`, ai: false }; }

module.exports = { T, byId, RULES, FEST, ROMAN, fill, fillSms, smsParts, dltText, slots, nk, AI_SYS, draft, HI };
