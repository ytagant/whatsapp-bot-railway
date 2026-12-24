'use strict';
/* Contextual quick-reply buttons (owner order 2026-12-23).
 * Har jawab ke saath sawal ke mutabiq 2 button + hamesha aik
 * "madad chahiye" wala button, taake banda seedha bot se baat
 * kar sake. Button dabane par wohi text wapas aata hai aur bot
 * usi par jawab deta hai. */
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
    if (v && Date.now() - v.at < 30 * 60 * 1000) return v.list[Number(t) - 1] || null;
  }
  return null;
}
const BUTTON_PROMPT = {
  ur: 'نیچے والے بٹن سے بھی چن سکتے ہیں 👇',
  pa: 'ہیٹھ والے بٹن توں وی چن سکدے او 👇',
  roman: 'Neeche walay button se bhi chun sakte hain 👇',
  en: 'You can also tap a button below 👇',
  ar: 'يمكنك أيضا اختيار زر بالأسفل 👇',
};

/* Jawab bhejo — PEHLE saada likha message number walay ikhtiyaron
 * ke saath, PHIR button wala card.
 * Wajah (2026-12-24, malik ki screenshot): sirf interactive/button
 * message relay karne par log mein "Button jawab gaya" aa jata tha
 * magar phone par KOI jawab nazar nahi aata tha — WhatsApp woh
 * card khamoshi se gira deta hai / render nahi karta, khaas taur
 * par @lid chat mein. Relay ka kamyab hona pohanchne ka saboot
 * nahi hai. Is liye asal jawab hamesha saada text mein jaye ga
 * (yeh har phone par dikhta hai), button sirf izafi sahulat hai:
 * dikh jaye to daba lo, na dikhe to 1/2/3 likh do. */
async function sendWithButtons(sock, jid, msg, text, buttons, chatKey) {
  const list = (buttons || []).slice(0, 3);
  if (!list.length) { await sock.sendMessage(jid, { text }, { quoted: msg }); return 'text'; }
  rememberButtons([chatKey, jid], list);
  const numbered = list.map((b, i) => `${i + 1}. ${b.label}`).join('\n');
  const sent = await sock.sendMessage(jid, { text: `${text}\n\n${numbered}` }, { quoted: msg });
  console.log(`Saada jawab gaya (dikhaai dene wala): id=${sent && sent.key && sent.key.id} button=${list.map((b) => b.id).join(',')}`);
  // Izafi button card: biz/native_flow node ke saath, warna
  // WhatsApp isay khamoshi se gira deta hai. Fail ho to koi
  // nuqsan nahi — asal jawab upar ja chuka hai.
  try {
    const { generateWAMessageFromContent, proto } = require('@whiskeysockets/baileys');
    const lang = detectLang(text);
    const content = proto.Message.fromObject({
      interactiveMessage: {
        body: { text: BUTTON_PROMPT[lang] || BUTTON_PROMPT.ur },
        footer: { text: '' },
        nativeFlowMessage: {
          buttons: list.map((b) => ({
            name: 'quick_reply',
            buttonParamsJson: JSON.stringify({ display_text: b.label, id: b.id }),
          })),
          messageParamsJson: '',
        },
      },
    });
    const waMsg = generateWAMessageFromContent(jid, content, { userJid: sock.user && sock.user.id });
    await sock.relayMessage(jid, waMsg.message, {
      messageId: waMsg.key.id,
      additionalNodes: [{
        tag: 'biz', attrs: {},
        content: [{
          tag: 'interactive', attrs: { type: 'native_flow', v: '1' },
          content: [{ tag: 'native_flow', attrs: { v: '9', name: 'mixed' } }],
        }],
      }],
    });
    console.log(`Button card bhi bheja: id=${waMsg.key.id}`);
  } catch (e) {
    console.error('Button card fail (saada jawab ja chuka hai):', e.message);
  }
  return 'text+buttons';
}

module.exports = { buttonsFor, fixedReply, sendWithButtons, detectLang, topicOf, resolveNumberChoice };
