'use strict';
/* Ikhtiyar (options) — owner order 2026-12-23, tabdeeli
 * 2026-12-24: sawal ke mutabiq 2 ikhtiyar + hamesha aik
 * "madad chahiye" wala, magar sirf AIK baar din mein, AIK hi
 * message mein numberon ke saath. Banda 1/2/3 likh kar chun
 * le to aage seedha jawab, ikhtiyar dobara nahi. */
const fs = require('fs');
const path = require('path');
const { isArabicText } = require('./utils');

const HELP = {
  ur: 'مجھ سے مدد چاہیے تو یہاں دبائیں',
  pa: 'میری مدد چاہیدی اے تے ایتھے دباؤ',
  roman: 'Madad chahiye to yahan dabayein',
  en: 'Tap here if you need my help',
  ar: 'اضغط هنا إذا احتجت مساعدتي',
};
const SETS = {
  javaid: {
    ur: [['talk_now', 'ابھی بات کرنی ہے'], ['leave_msg', 'پیغام چھوڑنا ہے']],
    roman: [['talk_now', 'Abhi baat karni hai'], ['leave_msg', 'Paigham chorna hai']],
    en: [['talk_now', 'Talk now'], ['leave_msg', 'Leave a message']],
    ar: [['talk_now', 'أريد التحدث الآن'], ['leave_msg', 'ترك رسالة']],
    pa: [['talk_now', 'ہنے گل کرنی اے'], ['leave_msg', 'سنیہا چھڈنا اے']],
  },
  price: {
    ur: [['price', 'قیمت بتائیں'], ['work_detail', 'کام کی تفصیل بتانی ہے']],
    roman: [['price', 'Qeemat batayein'], ['work_detail', 'Kaam ki tafseel batani hai']],
    en: [['price', 'Tell me the price'], ['work_detail', 'Share work details']],
    ar: [['price', 'ما السعر؟'], ['work_detail', 'تفاصيل العمل']],
    pa: [['price', 'قیمت دسو'], ['work_detail', 'کم دی تفصیل دسنی اے']],
  },
  video: {
    ur: [['make_video', 'ویڈیو بنوانی ہے'], ['channel_link', 'چینل کا لنک چاہیے']],
    roman: [['make_video', 'Video banwani hai'], ['channel_link', 'Channel ka link chahiye']],
    en: [['make_video', 'Make a video'], ['channel_link', 'Channel link']],
    ar: [['make_video', 'صنع فيديو'], ['channel_link', 'رابط القناة']],
    pa: [['make_video', 'ویڈیو بنوانی اے'], ['channel_link', 'چینل دا لنک چاہیدا اے']],
  },
  web: {
    ur: [['make_web', 'ویب سائٹ بنوانی ہے'], ['design', 'ڈیزائن بنوانا ہے']],
    roman: [['make_web', 'Website banwani hai'], ['design', 'Design banwana hai']],
    en: [['make_web', 'Make a website'], ['design', 'Make a design']],
    ar: [['make_web', 'صنع موقع'], ['design', 'تصميم']],
    pa: [['make_web', 'ویب سائٹ بنوانی اے'], ['design', 'ڈیزائن بنوانا اے']],
  },
  general: {
    ur: [['javaid_work', 'جاوید سے کام ہے'], ['work_detail', 'کام کی تفصیل بتانی ہے']],
    roman: [['javaid_work', 'Javaid se kaam hai'], ['work_detail', 'Kaam ki tafseel batani hai']],
    en: [['javaid_work', 'Work with Javaid'], ['work_detail', 'Share work details']],
    ar: [['javaid_work', 'عمل مع جاويد'], ['work_detail', 'تفاصيل العمل']],
    pa: [['javaid_work', 'جاوید نال کم اے'], ['work_detail', 'کم دی تفصیل دسنی اے']],
  },
};

function detectLang(text, hint) {
  if (['ur', 'pa', 'roman', 'en', 'ar'].includes(hint)) return hint;
  const t = String(text || '');
  if (isArabicText(t)) return 'ar';
  if (/[\u0600-\u06FF]/.test(t)) return 'ur';
  if (/\b(main|mujhe|aap|hai|chahiye|kaam|baat|kya|nahi)\b/i.test(t)) return 'roman';
  return 'en';
}
function topicOf(text) {
  const t = String(text || '').toLowerCase();
  if (/(جاوید|javaid|بات کرنی|baat karni|talk|call|کال|رابطہ|contact|التحدث|جاويد)/.test(t)) return 'javaid';
  if (/(قیمت|price|qeemat|rate|ریٹ|کتنے|kitne|السعر|الثمن)/.test(t)) return 'price';
  if (/(ویڈیو|video|youtube|یوٹیوب|چینل|channel|فيديو|قناة)/.test(t)) return 'video';
  if (/(ویب|website|web|ڈیزائن|design|لوگو|logo|موقع|تصميم)/.test(t)) return 'web';
  return 'general';
}
// Sawal ke mutabiq 2 button + hamesha madad wala button (kul 3).
function buttonsFor(text, hint) {
  const lang = detectLang(text, hint);
  const set = SETS[topicOf(text)][lang] || SETS[topicOf(text)].ur;
  return [...set.map(([id, label]) => ({ id, label })),
    { id: 'help', label: HELP[lang] || HELP.ur }];
}

// Button dabane par tayyar jawab; baqi button ka text AI ko jata hai.
const FIXED = {
  help: {
    ur: 'جی، میں حاضر ہوں۔ آپ بولیں، میں آپ کی کیا مدد کر سکتا ہوں؟ اپنا سوال یہاں بھیج دیں، میں جواب دوں گا۔',
    roman: 'Ji, main hazir hoon. Aap bolein, main aap ki kya madad kar sakta hoon? Apna sawal yahan bhej dein, main jawab doon ga.',
    en: 'Yes, I am here. Please tell me, how can I help you? Send your question here and I will answer.',
    ar: 'نعم، أنا حاضر. تفضل، كيف يمكنني مساعدتك؟ أرسل سؤالك هنا وسأجيب.',
    pa: 'جی، میں حاضر واں۔ تسی دسو، میں تہاڈی کی مدد کر سکدا واں؟ اپنا سوال ایتھے بھیجو، میں جواب دیاں گا۔',
  },
  leave_msg: {
    ur: 'ٹھیک ہے، اپنا پیغام یہاں بھیج دیں۔ جاوید آئیں گے تو دیکھ لیں گے اور آپ سے بات کریں گے۔',
    roman: 'Theek hai, apna paigham yahan bhej dein. Javaid aayenge to dekh lein ge aur aap se baat karein ge.',
    en: 'Okay, please send your message here. Javaid will see it when he comes and will talk to you.',
    ar: 'حسنا، أرسل رسالتك هنا. سيراها جاويد عندما يأتي وسيتحدث معك.',
    pa: 'ٹھیک اے، اپنا سنیہا ایتھے بھیج دیو۔ جاوید آوے گا تے ویکھ لوے گا تے تہاڈے نال گل کرے گا۔',
  },
  talk_now: {
    ur: 'جاوید اس وقت موجود نہیں ہیں۔ آپ اپنا پیغام یہاں چھوڑ دیں، وہ آتے ہی آپ سے بات کریں گے۔ اگر مجھ سے کام ہے تو میں حاضر ہوں۔',
    roman: 'Javaid is waqt maujood nahi hain. Aap apna paigham yahan chor dein, woh aate hi aap se baat karein ge. Agar mujh se kaam hai to main hazir hoon.',
    en: 'Javaid is not available right now. Please leave your message here and he will talk to you when he comes. If you need me, I am here.',
    ar: 'جاويد غير متاح الآن. اترك رسالتك هنا وسيتحدث معك عندما يأتي. وإذا احتجتني فأنا حاضر.',
    pa: 'جاوید اس ویلے موجود نہیں۔ تسی اپنا سنیہا ایتھے چھڈ دیو، اوہ آندے ہی تہاڈے نال گل کرے گا۔ جے میرے نال کم اے تے میں حاضر واں۔',
  },
};
function fixedReply(id, hint, text) {
  const lang = detectLang(text, hint);
  return FIXED[id] ? (FIXED[id][lang] || FIXED[id].ur) : null;
}

/* Aakhri button har chat ke liye yaad rakho taake banda sirf
 * 1 / 2 / 3 likh kar bhi wohi ikhtiyar chun sake. */
const lastButtons = new Map(); // chatKey/jid -> { list, at }
function rememberButtons(keys, list) {
  const at = Date.now();
  for (const k of [].concat(keys || [])) if (k) lastButtons.set(String(k), { list, at });
  for (const [k, v] of lastButtons) if (at - v.at > 3600000) lastButtons.delete(k);
}
function resolveNumberChoice(keys, text) {
  const t = String(text || '').trim()
    .replace(/[١-٩]/g, (d) => '١٢٣٤٥٦٧٨٩'.indexOf(d) + 1)
    .replace(/[۱-۹]/g, (d) => '۱۲۳۴۵۶۷۸۹'.indexOf(d) + 1);
  if (!/^[123]$/.test(t)) return null;
  for (const k of [].concat(keys || [])) {
    const v = k && lastButtons.get(String(k));
    if (v && Date.now() - v.at < 30 * 60 * 1000) {
      const picked = v.list[Number(t) - 1] || null;
      // Ikhtiyar aik baar: chun liya to yaad saaf, dobara 1/2/3
      // likhne par wohi purana ikhtiyar phir nahi chalega.
      for (const kk of [].concat(keys || [])) if (kk) lastButtons.delete(String(kk));
      return picked;
    }
  }
  return null;
}

/* Ikhtiyar (options) aik banday ko din mein sirf AIK baar
 * (owner order 2026-12-24: bar bar wohi teen ikhtiyar nahi
 * bhejne; aik baar chun le to aage seedha jawab). Kis chat ko
 * aaj ikhtiyar dikha diye, ye volume par file mein yaad rakho
 * taake restart/deploy ke baad bhi dobara na jayein. */
const OPTIONS_FILE = process.env.AI_OPTIONS_FILE ||
  path.join(path.dirname(process.env.AUTH_DIR || path.join(__dirname, '..', 'auth_info')), 'ai-options.json');
const optionsShown = new Map(); // chatKey -> 'YYYY-MM-DD' (PKT)
function pktDay(now = Date.now()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date(now));
}
try {
  const saved = JSON.parse(fs.readFileSync(OPTIONS_FILE, 'utf8'));
  const today = pktDay();
  for (const [k, v] of Object.entries(saved || {})) {
    if (v === today) optionsShown.set(String(k).slice(0, 80), v);
  }
} catch {}
function saveOptionsShown() {
  try {
    const today = pktDay();
    for (const [k, v] of optionsShown) if (v !== today) optionsShown.delete(k);
    while (optionsShown.size > 500) optionsShown.delete(optionsShown.keys().next().value);
    fs.mkdirSync(path.dirname(OPTIONS_FILE), { recursive: true });
    const tmp = OPTIONS_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(optionsShown)));
    fs.renameSync(tmp, OPTIONS_FILE);
  } catch (e) { console.error('AI options save fail:', e.message); }
}
function optionsShownToday(keys) {
  return [].concat(keys || []).some((k) => k && optionsShown.get(String(k)) === pktDay());
}
function markOptionsShown(keys) {
  let changed = false;
  for (const k of [].concat(keys || [])) {
    if (k && optionsShown.get(String(k)) !== pktDay()) { optionsShown.set(String(k), pktDay()); changed = true; }
  }
  if (changed) saveOptionsShown();
}
/* Jawab bhejo — hamesha AIK hi saada likha message.
 * Owner order 2026-12-24: ikhtiyar sirf aik baar, aik hi message
 * mein; banda chun le to aage seedha jawab, wohi teen ikhtiyar
 * bar bar nahi. Is liye:
 * - Alag button card bilkul nahi (woh doosra message ban jata tha
 *   aur @lid chat mein aksar dikhta bhi nahi tha).
 * - Ikhtiyar numberon ke saath usi aik message ke neeche, sirf
 *   aaj ki pehli baar; us ke baad har jawab saada seedha.
 * - opts.noOptions ho (ikhtiyar chunne ke baad wala jawab) to
 *   ikhtiyar kabhi nahi lagte.
 * Banda 1/2/3 likh kar chun sakta hai (resolveNumberChoice). */
async function sendWithButtons(sock, jid, msg, text, buttons, chatKey, opts = {}) {
  const list = (buttons || []).slice(0, 3);
  const keys = [chatKey, jid];
  if (!list.length || opts.noOptions || optionsShownToday(keys)) {
    const sent = await sock.sendMessage(jid, { text }, { quoted: msg });
    console.log(`Seedha jawab gaya (baghair ikhtiyar): id=${sent && sent.key && sent.key.id}`);
    return 'text';
  }
  rememberButtons(keys, list);
  const numbered = list.map((b, i) => `${i + 1}. ${b.label}`).join('\n');
  const sent = await sock.sendMessage(jid, { text: `${text}\n\n${numbered}` }, { quoted: msg });
  markOptionsShown(keys);
  console.log(`Aik message mein jawab + ikhtiyar gaya: id=${sent && sent.key && sent.key.id} button=${list.map((b) => b.id).join(',')}`);
  return 'text+options-once';
}

module.exports = { buttonsFor, fixedReply, sendWithButtons, detectLang, topicOf, resolveNumberChoice, optionsShownToday };
