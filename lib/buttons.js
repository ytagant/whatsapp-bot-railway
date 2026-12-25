'use strict';
/* Ikhtiyar (options) — owner order 2026-12-23, tabdeeli
 * 2026-12-24: sawal ke mutabiq 2 ikhtiyar + hamesha aik
 * "madad chahiye" wala, magar sirf AIK baar din mein, AIK hi
 * message mein numberon ke saath. Banda 1/2/3 likh kar chun
 * le to aage seedha jawab, ikhtiyar dobara nahi. */
const fs = require('fs');
const path = require('path');
const { isArabicText } = require('./utils');

/* Char ikhtiyar hamesha yehi (malik ka hukm 2026-12-25):
 * 1) موسم 2) ہیڈ لائنز 3) نماز کے اوقات 4) AI سے تصویر بنوائیں، یہاں دبائیں */
const OPTIONS = {
  ur: [['weather', 'موسم جاننے کے لیے'], ['headlines', 'ہیڈ لائنز'], ['prayer', 'نماز کے اوقات'], ['image', 'AI سے تصویر بنوائیں، یہاں دبائیں']],
  roman: [['weather', 'Mausam jaanne ke liye'], ['headlines', 'Headlines'], ['prayer', 'Namaz ke auqaat'], ['image', 'AI se tasveer banwayein, yahan dabayein']],
  en: [['weather', 'To know the weather'], ['headlines', 'Headlines'], ['prayer', 'Prayer times'], ['image', 'Make an AI image, tap here']],
  ar: [['weather', 'لمعرفة الطقس'], ['headlines', 'العناوين'], ['prayer', 'أوقات الصلاة'], ['image', 'اصنع صورة بالذكاء الاصطناعي، اضغط هنا']],
  pa: [['weather', 'موسم جانن لئی'], ['headlines', 'ہیڈ لائنز'], ['prayer', 'نماز دے اوقات'], ['image', 'AI توں تصویر بنواؤ، ایتھے دباؤ']],
};

function detectLang(text, hint) {
  if (['ur', 'pa', 'roman', 'en', 'ar'].includes(hint)) return hint;
  const t = String(text || '');
  if (isArabicText(t)) return 'ar';
  if (/[\u0600-\u06FF]/.test(t)) return 'ur';
  if (/\b(main|mujhe|aap|hai|chahiye|kaam|baat|kya|nahi)\b/i.test(t)) return 'roman';
  return 'en';
}
function buttonsFor(text, hint) {
  const lang = detectLang(text, hint);
  return (OPTIONS[lang] || OPTIONS.ur).map(([id, label]) => ({ id, label }));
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
  if (!/^[1234]$/.test(t)) return null;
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

/* Clickable list (owner order 2026-12-25): option par tap ho to
 * wohi message khud bot ko chala jaye, numbering bilkul nahi.
 * Baileys listMessage: sections mein rows, har section mein
 * zyada se zyada 10 rows (WhatsApp ki had), is liye bari list
 * kai sections mein bant jati hai. Tap par listResponseMessage
 * aata hai jis ki selectedRowId hamari row id hoti hai
 * (lib/utils.js buttonReply). Interactive na chale (ghair-rasmi
 * client par kabhi ruk jata hai) to saada message, baghair
 * numbering, sirf option ke naam; likha number/naam bhi chalta
 * rahe ga. */
function listSections(rows, sectionTitle) {
  const sections = [];
  for (let i = 0; i < rows.length; i += 10) {
    sections.push({
      title: sectionTitle || ' ',
      rows: rows.slice(i, i + 10).map((r) => {
        const full = String(r.title);
        // Row title ki had 24 harf: lamba naam kata nahi jaye ga,
        // chhota title + poora naam description mein.
        const short = full.length <= 24 ? full
          : full.slice(0, 24).replace(/\s+\S*$/, '') || full.slice(0, 24);
        return {
          title: short,
          rowId: String(r.id),
          description: (r.description || (full.length > 24 ? full : ''))
            ? String(r.description || full).slice(0, 72) : undefined,
        };
      }),
    });
  }
  return sections;
}
async function sendInteractiveList(sock, jid, msg, opts) {
  const rows = (opts.rows || []).filter((r) => r && r.id && r.title);
  const fallback = opts.fallbackText
    || [opts.text, '', ...rows.map((r) => r.title), '', opts.fallbackInstruction || ''].filter(Boolean).join('\n');
  if (!rows.length) {
    await sock.sendMessage(jid, { text: opts.text }, { quoted: msg });
    return 'text';
  }
  try {
    const sent = await sock.sendMessage(jid, {
      text: opts.text,
      footer: opts.footer || undefined,
      title: opts.title || undefined,
      buttonText: opts.buttonText || 'Chunein',
      sections: listSections(rows, opts.sectionTitle),
    }, { quoted: msg });
    console.log(`Clickable list gayi: id=${sent && sent.key && sent.key.id} rows=${rows.map((r) => r.id).join(',')}`);
    return 'list';
  } catch (e) {
    console.error('Clickable list fail, saada message:', e.message);
    await sock.sendMessage(jid, { text: fallback }, { quoted: msg });
    return 'text-fallback';
  }
}
const LIST_BUTTON = {
  ur: 'آپشن چنیں', roman: 'Option chunein', en: 'Choose an option',
  ar: 'اختر خيارا', pa: 'آپشن چنو',
};
const CHOOSE_TEXT = {
  ur: 'آپشن چنیں:', roman: 'Option chunein:', en: 'Choose an option:',
  ar: 'اختر خيارا:', pa: 'آپشن چنو:',
};
const TAP_OR_WRITE = {
  ur: 'کسی آپشن پر دبائیں، یا اس کا نام لکھ کر بھیج دیں۔',
  roman: 'Kisi option par dabayein, ya us ka naam likh kar bhej dein.',
  en: 'Tap an option, or write its name and send it.',
  ar: 'اضغط على خيار، أو اكتب اسمه وأرسله.',
  pa: 'کسے آپشن تے دباؤ، یا اوہدا ناں لکھ کے بھیج دیو۔',
};
function listButtonText(lang) { return LIST_BUTTON[lang] || LIST_BUTTON.ur; }

async function sendWithButtons(sock, jid, msg, text, buttons, chatKey, opts = {}) {
  const list = (buttons || []).slice(0, 4);
  const keys = [chatKey, jid];
  if (!list.length || opts.noOptions || (!opts.forceOptions && optionsShownToday(keys))) {
    const sent = await sock.sendMessage(jid, { text }, { quoted: msg });
    console.log(`Seedha jawab gaya (baghair ikhtiyar): id=${sent && sent.key && sent.key.id}`);
    return 'text';
  }
  rememberButtons(keys, list);
  const lang = detectLang(text, opts.lang);
  const how = await sendInteractiveList(sock, jid, msg, {
    text,
    buttonText: listButtonText(lang),
    rows: list.map((b) => ({ id: `menu:${b.id}`, title: b.label })),
    fallbackInstruction: TAP_OR_WRITE[lang] || TAP_OR_WRITE.ur,
  });
  markOptionsShown(keys);
  console.log(`Aik message mein jawab + clickable ikhtiyar gaya (${how}): button=${list.map((b) => b.id).join(',')}`);
  return 'text+options-once';
}

/* Sirf options wali clickable list bhejo (salaam/menu par hamesha,
 * din mein aik baar wali rok yahan nahi — owner order 2026-12-25
 * shaam: salaam aaye to greeting ke saath options lazmi dikhne
 * chahiyein, pehle dikh chuke hon tab bhi). Interactive list na
 * chale/dikhe to saada message: baghair numbering option ke naam
 * + tap ya naam likhne ki hidayat, khaali kabhi nahi. */
async function sendOptionsList(sock, jid, msg, buttons, chatKey, opts = {}) {
  const list = (buttons || []).slice(0, 4);
  const keys = [chatKey, jid];
  const lang = detectLang(opts.text || '', opts.lang);
  rememberButtons(keys, list);
  const how = await sendInteractiveList(sock, jid, msg, {
    text: opts.text || CHOOSE_TEXT[lang] || CHOOSE_TEXT.ur,
    buttonText: listButtonText(lang),
    rows: list.map((b) => ({ id: `menu:${b.id}`, title: b.label })),
    fallbackInstruction: TAP_OR_WRITE[lang] || TAP_OR_WRITE.ur,
  });
  markOptionsShown(keys);
  console.log(`Options list gayi (${how}): button=${list.map((b) => b.id).join(',')}`);
  return how;
}

module.exports = { buttonsFor, fixedReply, sendWithButtons, sendOptionsList, sendInteractiveList, listButtonText, detectLang, resolveNumberChoice, optionsShownToday };
