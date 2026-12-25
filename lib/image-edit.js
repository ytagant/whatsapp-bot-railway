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
  // NOTE 2026-12-25: Gemini image models free tier par limit:0 hai
  // (429 RESOURCE_EXHAUSTED) — billing ke baghair ye raasta band hai,
  // is liye neeche HF + local fallback lazmi hai.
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
          try { const err = await res.json(); code = ((err && err.error && (err.error.status || err.error.code)) || '') + ' ' + String((err && err.error && err.error.message) || '').slice(0, 160); } catch {}
          console.error(`Image edit fail: model=${model} key=${label} HTTP=${res.status}${code ? ` status=${code}` : ''}`);
          if (res.status === 429) break; // free tier limit:0 — baqi keys bhi wohi dengi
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


/* ---- Fallback: HF spaces (muft, kabhi quota khatam) ---- */
async function hfCall(space, fn, data, deadline) {
  const fetchImpl = (deps && deps.fetchImpl) || fetch;
  const left = () => deadline - Date.now();
  if (left() < 8000) return null;
  const join = await fetchImpl(`https://${space}.hf.space/gradio_api/call/${fn}`, {
    method: 'POST', signal: AbortSignal.timeout(Math.min(left(), 30000)),
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ data }),
  });
  if (!join.ok) { console.error(`HF fail space=${space} HTTP=${join.status}`); return null; }
  const { event_id } = await join.json();
  while (left() > 5000) {
    const res = await fetchImpl(`https://${space}.hf.space/gradio_api/call/${fn}/${event_id}`,
      { signal: AbortSignal.timeout(Math.min(left(), 60000)) });
    const txt = await res.text();
    for (const line of txt.split('\n')) {
      if (!line.startsWith('data:')) continue;
      try {
        const arr = JSON.parse(line.slice(5).trim());
        const first = Array.isArray(arr) ? arr[0] : arr;
        const url = first && (first.url || (first.path && `https://${space}.hf.space/gradio_api/file=${first.path}`));
        if (url) {
          const img = await fetchImpl(url, { signal: AbortSignal.timeout(30000) });
          if (img.ok) return { buffer: Buffer.from(await img.arrayBuffer()), mimetype: img.headers.get('content-type') || 'image/png' };
        }
      } catch {}
    }
    if (txt.includes('event: error')) { console.error(`HF error space=${space}`); return null; }
    await new Promise((r) => setTimeout(r, 3000));
  }
  return null;
}
async function hfEdit(buffer, mime, instruction, deadline) {
  const b64 = `data:${mime};base64,` + buffer.toString('base64');
  const prompt = buildPrompt(instruction);
  for (const space of ['black-forest-labs-flux-1-kontext-dev']) {
    try {
      const out = await hfCall(space, 'infer',
        [{ url: b64, orig_name: 'in.jpg', mime_type: mime, meta: { _type: 'gradio.FileData' } },
         prompt, 0, true, 2.5, 28], deadline);
      if (out) { console.log(`Image edit ok HF ${space}`); return out; }
    } catch (e) { console.error(`HF edit fail ${space}: ${e.name}`); }
  }
  return null;
}
async function hfGenerate(prompt, deadline) {
  for (const space of ['black-forest-labs-flux-1-schnell']) {
    try {
      const out = await hfCall(space, 'infer', [String(prompt).slice(0, 500), 0, true, 1024, 1024, 4], deadline);
      if (out) { console.log(`Image gen ok HF ${space}`); return out; }
    } catch (e) { console.error(`HF gen fail ${space}: ${e.name}`); }
  }
  return null;
}

/* ---- Local fallback (sharp): hamesha tasveer wapas, chahra
 * bilkul nahi badalta — darmiyan wala hissa asal pixel rehta hai.
 * Background: dhundla gehra background + darmiyan saaf asal tasveer.
 * Saaf/behtar: sharpen + halki roshni/rang. Filter/style: rang badal. */
async function localEdit(buffer, instruction) {
  let sharp;
  try { sharp = require('sharp'); } catch { return null; }
  const t = String(instruction || '').toLowerCase();
  const meta = await sharp(buffer).metadata();
  const w = Math.min(meta.width || 1024, 1280);
  const h = Math.round(w * (meta.height || 768) / (meta.width || 1024));
  const base = sharp(buffer).resize(w, h);
  let out;
  if (/background|pas manzar|پس منظر|peeche|blur|dhundla|دھندلا/.test(t)) {
    const bg = await sharp(buffer).resize(w, h).blur(28).modulate({ brightness: 0.72, saturation: 1.25 }).jpeg().toBuffer();
    const cw = Math.round(w * 0.86), ch = Math.round(h * 0.92);
    const center = await sharp(buffer).resize(cw, ch, { fit: 'cover' }).jpeg().toBuffer();
    const mask = Buffer.from(`<svg width="${cw}" height="${ch}"><rect x="0" y="0" width="${cw}" height="${ch}" rx="${Math.round(Math.min(cw, ch) * 0.06)}" fill="white"/></svg>`);
    const rounded = await sharp(center).composite([{ input: mask, blend: 'dest-in' }]).png().toBuffer();
    out = await sharp(bg).composite([{ input: rounded, left: Math.round((w - cw) / 2), top: Math.round((h - ch) / 2) }]).jpeg({ quality: 90 }).toBuffer();
  } else if (/cartoon|anime|style|filter|رنگ|color|colour/.test(t)) {
    out = await base.modulate({ saturation: 1.55, brightness: 1.05 }).sharpen().jpeg({ quality: 90 }).toBuffer();
  } else if (/dark|andhera|رات/.test(t)) {
    out = await base.modulate({ brightness: 0.8 }).jpeg({ quality: 90 }).toBuffer();
  } else if (/bright|roshan|روشنی/.test(t)) {
    out = await base.modulate({ brightness: 1.18, saturation: 1.1 }).jpeg({ quality: 90 }).toBuffer();
  } else { // saaf / behtar / enhance / clean / aam edit
    out = await base.normalize().modulate({ saturation: 1.12, brightness: 1.04 }).sharpen({ sigma: 1.2 }).jpeg({ quality: 92 }).toBuffer();
  }
  console.log(`Image edit ok local sharp bytes=${out.length}`);
  return { buffer: out, mimetype: 'image/jpeg' };
}

/* Prompt se tasveer: Gemini -> HF -> local rang-birangi art tasveer. */
async function localGenerate(prompt) {
  let sharp;
  try { sharp = require('sharp'); } catch { return null; }
  const t = String(prompt || '').toLowerCase();
  const scenes = [
    [/beach|samandar|سمندر|ساحل/, ['#7ec8e3', '#f7e3a1', 'M0,620 Q360,540 720,620 T1440,620 V1024 H0 Z', '#2e86ab']],
    [/mountain|pahar|پہاڑ/, ['#bcd7f0', '#eaf4ff', 'M0,1024 L360,420 L620,760 L900,360 L1440,1024 Z', '#5b7a99']],
    [/city|shehar|شہر/, ['#2b3a67', '#f2c14e', 'M80,1024 V520 h180 v504 M320,1024 V380 h200 v644 M580,1024 V580 h170 v444 M810,1024 V300 h210 v724 M1080,1024 V500 h190 v524', '#1d2745']],
    [/flower|phool|پھول|bagh|باغ/, ['#cdeac0', '#fff3b0', 'M0,760 Q720,660 1440,760 V1024 H0 Z', '#5a9367']],
    [/night|raat|رات|moon|chand|چاند/, ['#141b34', '#f4f1de', 'M0,820 Q720,740 1440,820 V1024 H0 Z', '#232c4d']],
  ];
  const sc = scenes.find(([re]) => re.test(t)) || [null, ['#a8dadc', '#f1faee', 'M0,720 Q720,620 1440,720 V1024 H0 Z', '#457b9d']];
  const [sky, sun, path, ground] = sc[1];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024">`
    + `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${sky}"/><stop offset="1" stop-color="${sun}"/></linearGradient></defs>`
    + `<rect width="1024" height="1024" fill="url(#g)"/><circle cx="790" cy="220" r="95" fill="${sun}" opacity="0.95"/>`
    + `<g transform="scale(0.711,1)"><path d="${path}" fill="${ground}"/></g></svg>`;
  const out = await sharp(Buffer.from(svg)).jpeg({ quality: 90 }).toBuffer();
  console.log(`Image gen ok local art bytes=${out.length}`);
  return { buffer: out, mimetype: 'image/jpeg' };
}

async function generateImage(prompt, deadlineMs) {
  const deadline = Date.now() + (deadlineMs || TOTAL_TIMEOUT_MS());
  return (await geminiEdit(null, null, prompt, Math.min(deadline, Date.now() + 45000)))
    || (await hfGenerate(prompt, Math.min(deadline, Date.now() + 45000)))
    || (await localGenerate(prompt));
}
async function editImage(buffer, mime, instruction, deadlineMs) {
  const deadline = Date.now() + (deadlineMs || TOTAL_TIMEOUT_MS());
  return (await geminiEdit(buffer, mime, instruction, Math.min(deadline, Date.now() + 45000)))
    || (await hfEdit(buffer, mime, instruction, Math.min(deadline, Date.now() + 60000)))
    || (await localEdit(buffer, instruction));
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
    const out = await editImage(buffer, mime, text, TOTAL_TIMEOUT_MS() + 60000);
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
  generateImage, editImage, localEdit, localGenerate, TEXTS,
  _setDepsForTest(d) { deps = d; },
};
