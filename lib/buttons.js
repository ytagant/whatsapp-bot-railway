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

/* Saada likhe options (malik ka aakhri faisla 2026-12-25
 * 18:49: "سادہ آپشن لکھو"). Poll/button/list sab aazmaye:
 * listMessage 18:27 aur buttonsMessage 18:41 WhatsApp ne hata
 * diye, Baileys 7 replyButtons 18:47 pahuncha hi nahi, poll
 * 18:32 chala magar malik ko voting wali shakal pasand nahi.
 * Ab options saada text message mein saada numberon ke saath
 * (malik 2026-12-25 18:50: naam ya number, dono chalein),
 * har option apni line par; banda naam ya number likh kar
 * bhejta hai. Division/zila/image
 * sub-options bhi yehi saada shakal (lib/menu-flow.js
 * fallbackText).
 *
 * BUTTON RETRY (malik hukm 2026-12-26: "aik dafa phir button
 * laga ke dekhein"): sirf salaam/greeting ke 4 options par
 * native-flow quick_reply dobara, magar is dafa haath se
 * generateWAMessageFromContent + relayMessage, saath woh
 * binary nodes jo pehli replyButtons koshish mein nahi thay:
 * biz > interactive(type=native_flow,v=1) > native_flow(v=9,
 * name=mixed), aur private chat mein bot(biz_bot=1).
 * Body mein saada numbered options bhi likhe hain: button
 * WhatsApp hata de to banda naam/number likh kar chun sakta
 * hai, khaali kabhi nahi. BUTTONS=0 se band, warna on
 * (BUTTONS=1 / khaali = on). Button tap par
 * interactiveResponseMessage/templateButtonReplyMessage aata
 * hai, id menu:weather|headlines|prayer|image —
 * lib/utils.js buttonReply + features.js wohi purana flow. */
function buttonsEnabled() {
  return !/^(0|false|off|no)$/i.test(String(process.env.BUTTONS || '1').trim());
}
async function sendNativeFlowButtons(sock, jid, rows, bodyText) {
  const { generateWAMessageFromContent } = require('@whiskeysockets/baileys');
  const userJid = sock && sock.user && sock.user.id;
  const waMsg = generateWAMessageFromContent(jid, {
    interactiveMessage: {
      body: { text: bodyText },
      nativeFlowMessage: {
        buttons: rows.map((r) => ({
          name: 'quick_reply',
          buttonParamsJson: JSON.stringify({
            display_text: String(r.title).slice(0, 60),
            id: String(r.id),
          }),
        })),
        messageVersion: 1,
      },
    },
  }, { userJid });
  const additionalNodes = [{
    tag: 'biz',
    attrs: {},
    content: [{
      tag: 'interactive',
      attrs: { type: 'native_flow', v: '1' },
      content: [{ tag: 'native_flow', attrs: { v: '9', name: 'mixed' } }],
    }],
  }];
  if (!String(jid).endsWith('@g.us')) {
    additionalNodes.push({ tag: 'bot', attrs: { biz_bot: '1' } });
  }
  await sock.relayMessage(jid, waMsg.message, {
    messageId: waMsg.key.id,
    additionalAttributes: {},
    additionalNodes,
  });
  console.log(`Native-flow button gaya: id=${waMsg.key.id} options=${rows.map((r) => r.id).join(',')}`);
  return 'buttons';
}
async function sendInteractiveList(sock, jid, msg, opts) {
  const rows = (opts.rows || []).filter((r) => r && r.title);
  const text = [String(opts.text || ''),
    ...rows.map((r, i) => `${i + 1} ${r.title}`)].filter(Boolean).join('\n');
  if (opts.greetingButtons && buttonsEnabled() && rows.length
      && sock && typeof sock.relayMessage === 'function') {
    // 2026-12-26 screenshot: salaam ka jawab aaya, options bilkul
    // nahi. Wajah: WhatsApp interactive/button message poora hata
    // deta hai, us ke andar likhe saada options bhi saath gayab —
    // relay local tor par kamyab, is liye fallback chala hi nahi.
    // Ab pehle saada numbered options alag text message mein
    // LAZMI bhejo (ye hamesha pahuncha hai), phir button ki
    // koshish alag message mein. Button render ho to tap chalega,
    // hata diya jaye to bhi options saamne mojood hain.
    const plain = await sock.sendMessage(jid, { text }, msg ? { quoted: msg } : {});
    console.log(`Saada options gaya: id=${plain && plain.key && plain.key.id} options=${rows.map((r) => r.id).join(',')}`);
    try {
      await sendNativeFlowButtons(sock, jid, rows, opts.text || text);
      return 'text+buttons';
    } catch (e) {
      console.error('Native-flow button fail (saada options ja chuke):', e && e.message || e);
      return 'text';
    }
  }
  const sent = await sock.sendMessage(jid, { text }, msg ? { quoted: msg } : {});
  console.log(`Saada options gaya: id=${sent && sent.key && sent.key.id} options=${rows.map((r) => r.id).join(',')}`);
  return 'text';
}
const LIST_BUTTON = {
  ur: 'آپشن چنیں', roman: 'Option chunein', en: 'Choose an option',
  ar: 'اختر خيارا', pa: 'آپشن چنو',
};
const CHOOSE_TEXT = {
  ur: 'آپشن چنیں، نام یا نمبر لکھ کر بھیجیں:', roman: 'Option chunein, naam ya number likh kar bhejein:',
  en: 'Choose an option, write its name or number and send it:',
  ar: 'اختر خيارا، اكتب اسمه أو رقمه وأرسله:', pa: 'آپشن چنو، ناں یا نمبر لکھ کے بھیجو:',
};
const TAP_OR_WRITE = {
  ur: 'آپشن کا نام یا نمبر لکھ کر بھیج دیں۔',
  roman: 'Option ka naam ya number likh kar bhej dein.',
  en: 'Write the option name or number and send it.',
  ar: 'اكتب اسم الخيار أو رقمه وأرسله.',
  pa: 'آپشن دا ناں یا نمبر لکھ کے بھیج دیو۔',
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
  await sock.sendMessage(jid, { text }, msg ? { quoted: msg } : {});
  const how = await sendInteractiveList(sock, jid, msg, {
    text: CHOOSE_TEXT[lang] || CHOOSE_TEXT.ur,
    chatKey,
    lang,
    rows: list.map((b) => ({ id: `menu:${b.id}`, title: b.label })),
    fallbackInstruction: TAP_OR_WRITE[lang] || TAP_OR_WRITE.ur,
  });
  markOptionsShown(keys);
  console.log(`Jawab + saada ikhtiyar gaya (${how}): option=${list.map((b) => b.id).join(',')}`);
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
    chatKey,
    lang,
    rows: list.map((b) => ({ id: `menu:${b.id}`, title: b.label })),
    fallbackInstruction: TAP_OR_WRITE[lang] || TAP_OR_WRITE.ur,
    greetingButtons: !!opts.greetingButtons,
  });
  markOptionsShown(keys);
  console.log(`Options gaya (${how}): option=${list.map((b) => b.id).join(',')}`);
  return how;
}

module.exports = { buttonsFor, fixedReply, sendWithButtons, sendOptionsList, sendInteractiveList, sendNativeFlowButtons, buttonsEnabled, listButtonText, detectLang, resolveNumberChoice, optionsShownToday };
