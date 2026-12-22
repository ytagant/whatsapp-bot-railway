'use strict';
/*
 * Muft awaaz wala jawab (TTS): Google Translate ki muft awaaz service.
 * Koi key nahi, koi paid service nahi. Fail ho jaye to null wapas —
 * likha hua jawab phir bhi chala jata hai, bot rukta nahi.
 * Lamba jawab chhote tukdon mein bant kar MP3 jod diye jate hain.
 */

const TTS_LANGS = { pa: 'pa', ur: 'ur', hi: 'hi', en: 'en' };
const MAX_CHARS = () => Number(process.env.TTS_MAX_CHARS) || 600;
let fetchImpl = (...args) => fetch(...args); // test ke liye badla ja sakta hai

// WhatsApp ki nishaniyan (*, _, ~) aur emoji awaaz mein nahi parhne.
function cleanForSpeech(text) {
  return String(text || '')
    .replace(/[*_~`#>]/g, '')
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_CHARS());
}

// Jumlon par todo, har tukda 180 harf se chhota (service ki had).
function splitChunks(text, limit = 180) {
  const chunks = [];
  let rest = text;
  while (rest.length > limit) {
    let cut = -1;
    for (const sep of ['۔ ', '. ', '! ', '? ', '؟ ', '، ', ', ', ' ']) {
      const i = rest.lastIndexOf(sep, limit);
      if (i > limit * 0.4) { cut = i + sep.length; break; }
    }
    if (cut <= 0) cut = limit;
    chunks.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) chunks.push(rest);
  return chunks.filter(Boolean);
}

async function ttsChunk(text, lang) {
  const url = 'https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob'
    + `&tl=${encodeURIComponent(lang)}&q=${encodeURIComponent(text)}`;
  const res = await fetchImpl(url, {
    headers: { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120 Safari/537.36' },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`TTS HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (!buf.length || buf.length > 1024 * 1024) throw new Error('TTS awaaz ghalat size ki hai');
  return buf;
}

// Jawab ka MP3 buffer, ya null (awaaz nahi bani — sirf likha jawab jaye ga).
async function speakReply(text, lang) {
  const clean = cleanForSpeech(text);
  if (!clean) return null;
  const tl = TTS_LANGS[lang] || 'ur';
  try {
    const parts = [];
    let total = 0;
    for (const chunk of splitChunks(clean)) { const p = await ttsChunk(chunk, tl); total += p.length; if (total > 3 * 1024 * 1024) throw new Error('TTS bohat bari'); parts.push(p); }
    return Buffer.concat(parts);
  } catch (e) {
    // Punjabi awaaz na mile to Urdu awaaz se koshish karo (script aik hai).
    if (tl === 'pa') {
      try {
        const parts = [];
        for (const chunk of splitChunks(clean)) parts.push(await ttsChunk(chunk, 'ur'));
        return Buffer.concat(parts);
      } catch {}
    }
    console.error('TTS fail:', e.message);
    return null;
  }
}

module.exports = {
  speakReply, cleanForSpeech, splitChunks,
  _setFetchForTest(fn) { fetchImpl = fn; },
};
