'use strict';
/*
 * Tasveer edit: private chat mein tasveer + caption mein edit ki
 * hidayat (background badlo, saaf karo, kuch hatao/lagao, style
 * badlo waghera, Urdu/Roman/English) aaye to Gemini image model se
 * nayi tasveer bana kar usi chat mein wapas bhejo.
 * - Caption na ho ya edit ki baat na ho: kuch nahi (purana raasta).
 * - Aik chat mein aik waqt mein sirf aik edit; size had 8 MB.
 * - Kul waqt had ~90 second; quota/fail par aik chhota saaf message.
 * - CHAHRA BILKUL NAHI BADALNA (malik ka sakht hukm 2026-12-25):
 *   prompt ki sab se sakht shart yehi hai.
 * Keys sirf env se (GEMINI_API_KEY, _2.._23, GEMINI_KEYS list);
 * log mein sirf model/status, key kabhi nahi.
 */
const { isArabicText } = require('./utils');

const MAX_BYTES = () => Number(process.env.IMAGE_EDIT_MAX_BYTES) || 8 * 1024 * 1024;
const TOTAL_TIMEOUT_MS = () => Number(process.env.IMAGE_EDIT_TIMEOUT_MS) || 90000;
const busyChats = new Set();
let globalBusy = 0;
let deps = null; // test ke liye { download, fetchImpl }

function imageModels() {
  const list = [];
  if (process.env.GEMINI_IMAGE_MODEL) list.push(process.env.GEMINI_IMAGE_MODEL);
  for (const m of ['gemini-2.5-flash-image', 'gemini-2.5-flash-image-preview', 'gemini-3-pro-image-preview']) {
    if (!list.includes(m)) list.push(m);
  }
  return list;
}
function geminiKeys() {
  const pairs = [[process.env.GEMINI_API_KEY, 'GEMINI_API_KEY']];
  for (let i = 0; i < 22; i++) {
    const name = `GEMINI_API_KEY_${i + 2}`;
    pairs.push([process.env[name], name]);
  }
  String(process.env.GEMINI_API_KEYS || '').split(/[,;\s]+/)
    .forEach((v, i) => pairs.push([v, `GEMINI_API_KEYS[${i + 1}]`]));
  const seen = new Set(); const out = [];
  for (const [raw, label] of pairs) {
    const key = String(raw || '').trim().replace(/^["']|["']$/g, '');
    if (!key || seen.has(key)) continue;
    seen.add(key); out.push({ key, label });
  }
  return out;
}

// Caption mein edit ki hidayat hai ya nahi (Urdu script/Roman/English/Arabic).
const EDIT_RE = new RegExp([
  // English
  '\\b(edit|change|replace|remove|delete|add|put|make|turn|convert|enhance|clean|clear|blur|sharpen|background|style|cartoon|anime|filter|brighten|darken|crop|resize|upscale|restore|colorize|colourize)\\b',
  // Roman Urdu
  '\\b(badal|badlo|badal do|hata|hatao|hata do|lagao|laga do|saaf karo|saaf kar|safai|behtar karo|bana do|bana kar|kar do|karo|dhundla|pas manzar|background)\\b',
  // Urdu script
  '(پس منظر|بدل|ہٹا|لگا|صاف|بہتر|بناؤ|بنا دو|بنا کر|ایڈٹ|دھندلا|رنگ|تصویر کو|اس کو|اسے)',
  // Arabic
  '(غيّر|غير|عدّل|عدل|احذف|أضف|اضف|خلفية|نظّف|نظف|حسّن|حسن)',
].join('|'), 'i');

function isImageEditRequest(msg, text) {
  const m = (msg && msg.message) || {};
  if (!m.imageMessage) return false;
  const caption = String((m.imageMessage && m.imageMessage.caption) || text || '').trim();
  if (!caption || caption.startsWith('.')) return false; // .sticker waghera command ka raasta
  return EDIT_RE.test(caption);
}

function langOf(text) {
  const t = String(text || '');
  if (/[\u0600-\u06FF]/.test(t)) return isArabicText(t) ? 'ar' : 'ur';
  // Roman Urdu ke aam alfaaz hon to roman, warna English.
  if (/\b(karo|kar|do|bana|badal|hata|lagao|saaf|meri|is|ko|mein|peeche|wala|wali)\b/i.test(t)) return 'roman';
  return 'en';
}
const TEXTS = {
  done: {
    ur: 'یہ رہی آپ کی نئی تصویر۔',
    roman: 'Ye rahi aap ki nayi tasveer.',
    en: 'Here is your edited image.',
    ar: 'هذه صورتك المعدلة.',
  },
  fail: {
    ur: 'معذرت، اس وقت تصویر نہیں بن سکی۔ تھوڑی دیر بعد دوبارہ کوشش کریں۔',
    roman: 'Mazrat, is waqt tasveer nahi ban saki. Thodi dair baad dobara koshish karein.',
    en: 'Sorry, the image could not be made right now. Please try again in a little while.',
    ar: 'عذرا، لم أتمكن من صنع الصورة الآن. حاول مرة أخرى بعد قليل.',
  },
  busy: {
    ur: 'آپ کی ایک تصویر ابھی بن رہی ہے، اس کے بعد نئی بھیجیں۔',
    roman: 'Aap ki aik tasveer abhi ban rahi hai, is ke baad nayi bhejein.',
    en: 'One of your images is still being made; please send the next one after it.',
    ar: 'صورة واحدة قيد الصنع الآن، أرسل التالية بعدها.',
  },
  tooBig: {
    ur: 'معذرت، یہ تصویر بہت بڑی ہے، چھوٹی تصویر بھیجیں۔',
    roman: 'Mazrat, ye tasveer bohat bari hai, chhoti tasveer bhejein.',
    en: 'Sorry, this image is too large; please send a smaller one.',
    ar: 'عذرا، هذه الصورة كبيرة جدا، أرسل صورة أصغر.',
  },
};

function buildPrompt(instruction) {
  return [
    'Edit the attached image exactly as the user asks below.',
    'STRICTEST RULE — THE FACE MUST NOT CHANGE AT ALL: keep every person\'s face exactly the same as in the original image: same identity, same facial features, same expression, same skin tone, same age. Do not beautify, retouch, slim, smooth, age, de-age or alter the face in any way. The face in the output must be identical to the face in the input.',
    'Only change what the user asked for (for example the background, objects, cleanliness, lighting or style around the person). Everything the user did not ask to change must stay as it is.',
    'If the requested edit would normally require changing the face, keep the face identical anyway and apply the rest of the edit around it.',
    'Return one edited image.',
    '',
    'User instruction: ' + String(instruction || '').slice(0, 1000),
  ].join('\n');
}

async function geminiEdit(buffer, mime, instruction, deadline) {
  const keys = geminiKeys();
  if (!keys.length) { console.error('Image edit skip: GEMINI_API_KEY env missing hai'); return null; }
  const fetchImpl = (deps && deps.fetchImpl) || fetch;
  const body = JSON.stringify({
    contents: [{
      role: 'user',
      parts: [
        { text: buildPrompt(instruction) },
        { inlineData: { mimeType: mime, data: buffer.toString('base64') } },
      ],
    }],
    generationConfig: { responseModalities: ['TEXT', 'IMAGE'] },
  });
  for (const model of imageModels()) {
    for (const { key, label } of keys) {
      const left = deadline - Date.now();
      if (left < 5000) { console.error('Image edit: waqt had khatam'); return null; }
      try {
        console.log(`Image edit call model=${model} key=${label}`);
        const res = await fetchImpl(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
          {
            method: 'POST',
            signal: AbortSignal.timeout(Math.min(left, 60000)),
            headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
            body,
          },
        );
        if (!res.ok) {
          let code = '';
          try { const err = await res.json(); code = (err && err.error && (err.error.status || err.error.code)) || ''; } catch {}
          console.error(`Image edit fail: model=${model} key=${label} HTTP=${res.status}${code ? ` status=${code}` : ''}`);
          continue;
        }
        const data = await res.json();
        const parts = (((data.candidates || [])[0] || {}).content || {}).parts || [];
        for (const p of parts) {
          const inline = p && (p.inlineData || p.inline_data);
          if (inline && inline.data) {
            console.log(`Image edit ok model=${model} key=${label}`);
            return {
              buffer: Buffer.from(inline.data, 'base64'),
              mimetype: inline.mimeType || inline.mime_type || 'image/png',
            };
          }
        }
        console.error(`Image edit khaali jawab: model=${model} key=${label}`);
      } catch (e) {
        console.error(`Image edit fail: model=${model} key=${label} error=${e.name || 'Error'}`);
      }
    }
  }
  return null;
}

/*
 * Image edit sambhalo. Wapas: true = message sambhal liya (tasveer ya
 * fail/busy message gaya), false = ye image-edit nahi tha.
 * opts: { chatKey, introPrefix } — pehle message par taaruf caption/
 * fail message ke shuru mein aik hi message mein jata hai.
 */
async function handleImageEdit(sock, msg, text, opts = {}) {
  if (!isImageEditRequest(msg, text)) return false;
  const jid = msg.key.remoteJid || '';
  const chatKey = opts.chatKey || jid;
  const lang = langOf(text);
  const prefix = opts.introPrefix ? String(opts.introPrefix).trim() + ' ' : '';
  const sendText = async (t) => { try { await sock.sendMessage(jid, { text: prefix + t }, { quoted: msg }); } catch {} };

  if (busyChats.has(chatKey) || globalBusy >= 2) { await sendText(TEXTS.busy[lang]); return true; }
  const img = msg.message.imageMessage || {};
  const declared = Number(img.fileLength || 0);
  if (declared > MAX_BYTES()) { await sendText(TEXTS.tooBig[lang]); return true; }

  busyChats.add(chatKey); globalBusy += 1;
  try {
    let buffer;
    try {
      buffer = deps && deps.download
        ? await deps.download(msg)
        : await require('@whiskeysockets/baileys').downloadMediaMessage(msg, 'buffer', {});
    } catch (e) { console.error('Image edit download fail:', e.message); await sendText(TEXTS.fail[lang]); return true; }
    if (!buffer || !buffer.length) { await sendText(TEXTS.fail[lang]); return true; }
    if (buffer.length > MAX_BYTES()) { await sendText(TEXTS.tooBig[lang]); return true; }
    const mime = String(img.mimetype || 'image/jpeg').split(';')[0].trim() || 'image/jpeg';
    const out = await geminiEdit(buffer, mime, text, Date.now() + TOTAL_TIMEOUT_MS());
    buffer = null;
    if (!out || !out.buffer || !out.buffer.length) { await sendText(TEXTS.fail[lang]); return true; }
    try {
      await sock.sendMessage(jid, { image: out.buffer, caption: prefix + TEXTS.done[lang] }, { quoted: msg });
      console.log(`Image edit bheja: bytes=${out.buffer.length} lang=${lang}`);
    } catch (e) {
      console.error('Image edit bhejna fail:', e.message);
      await sendText(TEXTS.fail[lang]);
    }
    return true;
  } finally {
    busyChats.delete(chatKey); globalBusy = Math.max(0, globalBusy - 1);
  }
}

module.exports = {
  isImageEditRequest, handleImageEdit, buildPrompt, langOf,
  _setDepsForTest(d) { deps = d; },
};
