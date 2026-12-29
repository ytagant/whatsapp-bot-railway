'use strict';
/* Extra features: reminder, calc, translate, auto-reply, group welcome/moderation.
 * State (auto-reply on/off, group guard on/off, pending reminders) is saved
 * next to AUTH_DIR so it survives restarts on the Railway volume (/data). */
const fs = require('fs');
const path = require('path');
const { fetchJson, senderNumber, isArabicText, buttonReply, quotedText, normalizeNumber } = require('./utils');
const { buttonsFor, fixedReply, sendWithButtons, sendOptionsList, sendInteractiveList, listButtonText, resolveNumberChoice } = require('./buttons');
const { aiReply, aiVoiceReply, aiVideoReply, hasHistory, remember, wasIntroducedToday, markIntroduced } = require('./ai');
const { speakReply, warmVoiceCache, voiceLimitBreakText } = require('./tts');
const { findFamilyContact } = require('./family');
const { maybeAlertOwner } = require('./alert');
const { cleanName, extractToldName, respectfulAddress, askNameText, knownName, wasAsked, rememberName, markAsked } = require('./names');
const { isImageEditRequest, handleImageEdit, langOf: imageLangOf } = require('./image-edit');
const { startMenuFlow, continueMenuFlow, pendingImageEdit, clearPending, hasPending, resetStep } = require('./menu-flow');
const { decodePollVote, decodePollUpdates } = require('./polls');

const STATE_FILE = process.env.STATE_FILE ||
  path.join(path.dirname(process.env.AUTH_DIR || path.join(__dirname, '..', 'auth_info')), 'bot-state.json');

let state = { autoReply: false, guardedGroups: {}, reminders: [] };
try {
  const saved = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  state = { ...state, ...saved };
  if (!Array.isArray(state.reminders)) state.reminders = [];
  if (!state.guardedGroups || typeof state.guardedGroups !== 'object') state.guardedGroups = {};
  // Purani/guzri hui aur hadd se zyada reminders saaf
  state.reminders = state.reminders
    .filter((r) => r && r.id && r.jid && Number(r.at) > Date.now() - 86400000)
    .slice(-100);
} catch {}
function saveState() {
  try {
    fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
    const tmp = STATE_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(state));
    fs.renameSync(tmp, STATE_FILE); // atomic: crash par aadhi file nahi
  } catch (e) { console.error('State save fail:', e.message); }
}

let sockRef = null;
const timers = new Map();
function armReminder(r) {
  const delay = r.at - Date.now();
  if (delay <= 0) return fireReminder(r);
  if (timers.has(r.id)) clearTimeout(timers.get(r.id)); // dobara jurne par yaad dahani do baar na jaye
  timers.set(r.id, setTimeout(() => fireReminder(r), Math.min(delay, 2147483647)));
}
async function fireReminder(r) {
  timers.delete(r.id);
  state.reminders = state.reminders.filter((x) => x.id !== r.id); saveState();
  if (sockRef) { try { await sockRef.sendMessage(r.jid, { text: `⏰ *Yaad dahani:* ${r.text}` }); } catch {} }
}
function initFeatures(sock) {
  sockRef = sock;
  for (const r of [...state.reminders]) armReminder(r);
  // Salaam/taaruf ki awaazein pehle se cache mein: pehla salaam bhi
  // baghair TTS intezaar ke jaye (fire-and-forget, bot nahi rukta).
  warmVoiceCache([
    { text: 'وعلیکم السلام', lang: 'ur' },
    { text: 'وعلیکم السلام ابو جی', lang: 'pa' },
    { text: 'وعليكم السلام ورحمة الله وبركاته', lang: 'ar' },
    { text: INTRO.ur, lang: 'ur' },
    { text: familyIntro({ voiceOnly: true, address: 'ابو جی' }), lang: 'pa' },
    { text: familyIntro({ voiceOnly: true }), lang: 'pa' },
  ]);
}

// .remind 10m chai peeni hai | .remind 2h ... | .remind list
async function cmdRemind(sock, jid, msg, args, reply) {
  if (!args || args === 'list') {
    const mine = state.reminders.filter((r) => r.jid === jid);
    return reply(sock, jid, mine.length
      ? '⏰ *Baqi yaad dahaniyan:*\n' + mine.map((r) => `- ${new Date(r.at).toLocaleString('en-GB', { timeZone: 'Asia/Karachi' })} — ${r.text}`).join('\n')
      : 'Koi yaad dahani nahi lagi. Tareeqa: .remind 10m chai peeni hai', msg);
  }
  const m = args.match(/^(\d+)\s*(m|min|h|ghanta|ghante)\s+(.+)$/i);
  if (!m) return reply(sock, jid, 'Tareeqa: .remind 10m chai peeni hai  (m = minute, h = ghanta)', msg);
  const mins = /h|ghant/i.test(m[2]) ? Number(m[1]) * 60 : Number(m[1]);
  if (mins < 1 || mins > 60 * 24 * 7) return reply(sock, jid, 'Waqt 1 minute se 7 din ke andar rakho.', msg);
  if (state.reminders.length >= 100) return reply(sock, jid, 'Bohat zyada yaad dahaniyan lagi hain (had 100), pehle kuch khatam honay do.', msg);
  const r = { id: Date.now() + '' + Math.random().toString(36).slice(2, 6), jid, text: m[3].slice(0, 500), at: Date.now() + mins * 60000 };
  state.reminders.push(r); saveState(); armReminder(r);
  return reply(sock, jid, `⏰ Theek hai, ${mins} minute baad yaad dila doon ga: ${r.text}`, msg);
}

// Safe calculator: numbers, + - * / % ( ) . only. No eval of arbitrary code.
function calcExpr(expr) {
  const tokens = String(expr).replace(/,/g, '').match(/(\d+\.?\d*|\.\d+|[+\-*/%()])/g);
  if (!tokens || tokens.join('').replace(/\s/g, '') !== String(expr).replace(/[\s,]/g, '')) throw new Error('Sirf number aur + - * / % ( ) likho, masalan .calc (250*4)+100');
  let pos = 0;
  const peek = () => tokens[pos];
  function parseExpr() { let v = parseTerm(); while (peek() === '+' || peek() === '-') { const op = tokens[pos++]; const r = parseTerm(); v = op === '+' ? v + r : v - r; } return v; }
  function parseTerm() { let v = parseFactor(); while (['*', '/', '%'].includes(peek())) { const op = tokens[pos++]; const r = parseFactor(); v = op === '*' ? v * r : op === '/' ? v / r : v % r; } return v; }
  function parseFactor() {
    const t = tokens[pos++];
    if (t === '(') { const v = parseExpr(); if (tokens[pos++] !== ')') throw new Error('Bracket band nahi hua'); return v; }
    if (t === '-') return -parseFactor();
    if (t === '+') return parseFactor();
    const n = Number(t); if (Number.isNaN(n)) throw new Error('Ghalat likha hai');
    return n;
  }
  const v = parseExpr();
  if (pos !== tokens.length || !Number.isFinite(v)) throw new Error('Hisaab samajh nahi aaya');
  return Math.round(v * 1e10) / 1e10;
}
async function cmdCalc(sock, jid, msg, args, reply) {
  if (!args) return reply(sock, jid, 'Masalan: .calc 250*4+100', msg);
  return reply(sock, jid, `🧮 ${args} = *${calcExpr(args)}*`, msg);
}

// .tr <text> auto Urdu<->English; .tr en <text>; .tr ur <text>  (MyMemory free API, no key)
async function cmdTranslate(sock, jid, msg, args, reply) {
  let target = null; let text = args || '';
  const m = text.match(/^(en|ur|english|urdu)\s+(.+)$/is);
  if (m) { target = /en|english/i.test(m[1]) ? 'en' : 'ur'; text = m[2]; }
  if (!text) return reply(sock, jid, 'Masalan: .tr mujhe kal jana hai   ya   .tr ur I will go tomorrow', msg);
  const isUrduScript = /[\u0600-\u06FF]/.test(text);
  if (!target) target = isUrduScript ? 'en' : 'ur';
  const source = target === 'en' ? (isUrduScript ? 'ur' : 'en') : 'en';
  if (source === target) return reply(sock, jid, 'Ye pehle se usi zuban mein hai. Doosri zuban ke liye .tr en ya .tr ur likho.', msg);
  let out = '';
  try {
    const data = await fetchJson(`https://translate.googleapis.com/translate_a/single?client=gtx&sl=${source}&tl=${target}&dt=t&q=${encodeURIComponent(text.slice(0, 450))}`);
    out = Array.isArray(data) && Array.isArray(data[0]) ? data[0].map((s) => s && s[0]).filter(Boolean).join('') : '';
  } catch {}
  if (!out) {
    try {
      const data = await fetchJson(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(text.slice(0, 450))}&langpair=${source}|${target}`);
      out = (data && data.responseData && data.responseData.translatedText) || '';
    } catch {}
  }
  if (!out) return reply(sock, jid, 'Tarjuma abhi nahi ho saka, thodi dair baad koshish karo.', msg);
  return reply(sock, jid, `🌐 ${out}`, msg);
}

// .auto on/off — auto-reply to greetings in private chats (default OFF).
async function cmdAuto(sock, jid, msg, args, reply) {
  if (/^(on|chalao|1)$/i.test(args || '')) state.autoReply = true;
  else if (/^(off|band|0)$/i.test(args || '')) state.autoReply = false;
  else return reply(sock, jid, `Khudkaar jawab abhi *${state.autoReply ? 'ON' : 'OFF'}* hai. .auto on ya .auto off likho.`, msg);
  saveState();
  return reply(sock, jid, `🤖 Khudkaar jawab *${state.autoReply ? 'ON' : 'OFF'}* kar diya.`, msg);
}

// .group on/off — welcome + bad-word/link guard for THIS group (owner command).
async function cmdGroup(sock, jid, msg, args, reply) {
  if (!jid.endsWith('@g.us')) return reply(sock, jid, 'Ye command group ke andar chalegi.', msg);
  if (/^(on|chalao|1)$/i.test(args || '')) state.guardedGroups[jid] = true;
  else if (/^(off|band|0)$/i.test(args || '')) delete state.guardedGroups[jid];
  else return reply(sock, jid, `Is group ki hifazat abhi *${state.guardedGroups[jid] ? 'ON' : 'OFF'}* hai. .group on ya .group off likho. Bot ko group admin banana zaroori hai, warna message delete nahi hoga.`, msg);
  saveState();
  return reply(sock, jid, `🛡️ Group hifazat *${state.guardedGroups[jid] ? 'ON' : 'OFF'}* kar di. Khush aamdeed, bure lafz aur link roke jayen ge.`, msg);
}

const BAD_WORDS = ['bc', 'mc', 'bhenchod', 'madarchod', 'chutiya', 'gandu', 'harami', 'kutta', 'kutti', 'randi', 'lanat'];
const LINK_RE = /(https?:\/\/|www\.|chat\.whatsapp\.com|t\.me\/)/i;

/*
 * Salaam ka jawab AIK hi message mein (owner ka order 2026-12-23):
 * "وعلیکم السلام" + professional taaruf + madad ki peshkash, sab
 * aik hi message/voice note mein — alag alag message nahi.
 * Zuban saamne wale ki: Urdu script -> Urdu, Roman salaam ->
 * Roman Urdu, hi/hello -> English.
 * Sirf khaalis salaam/greeting par ye flow chalta hai; salaam ke
 * saath asal sawal ho to AI seedha usi sawal ka jawab deta hai.
 */
const GREETING_DELAY_MS = () => Number(process.env.GREETING_DELAY_MS) || 3000;
let delayFn = (ms) => new Promise((r) => setTimeout(r, ms)); // test ke liye

const INTRO = {
  ur: 'میں جاوید کا اے آئی اسسٹنٹ ہوں۔ جاوید اس وقت موجود نہیں ہیں۔ آپ بولیں، میں آپ کی کیا مدد کر سکتا ہوں؟',
  pa: 'میں جاوید دا اے آئی اسسٹنٹ واں۔ جاوید اس ویلے موجود نہیں۔ تسی دسو، میں تہاڈی کی مدد کر سکدا واں؟',
  roman: 'Main Javaid ka AI assistant hoon. Javaid is waqt maujood nahi hain. Aap bolein, main aap ki kya madad kar sakta hoon?',
  en: "I am Javaid's AI assistant. Javaid is not available right now. Please tell me, how can I help you?",
  ar: 'أنا المساعد الذكي لجاويد. جاويد غير متاح الآن. تفضل، كيف يمكنني مساعدتك؟',
};
// Taaruf aaj pehle ho chuka ho to doosra message baghair taaruf ke:
// taaruf aik banday ko din/guiftagu mein sirf aik baar.
const NO_INTRO = {
  ur: 'جاوید اس وقت موجود نہیں ہیں۔ آپ بولیں، میں آپ کی کیا مدد کر سکتا ہوں؟',
  pa: 'جاوید اس ویلے موجود نہیں۔ تسی دسو، میں تہاڈی کی مدد کر سکدا واں؟',
  roman: 'Javaid is waqt maujood nahi hain. Aap bolein, main aap ki kya madad kar sakta hoon?',
  en: 'Javaid is not available right now. Please tell me, how can I help you?',
  ar: 'جاويد غير متاح الآن. تفضل، كيف يمكنني مساعدتك؟',
};

// Khaalis salaam/greeting pehchano. Wapas { first, second, lang } ya null.
function familyIntro(contact, withIntro = true) {
  const addr = contact && contact.address ? contact.address + '، ' : '';
  if (contact && contact.voiceOnly) {
    return withIntro
      ? `${addr}میں جاوید دا اے آئی اسسٹنٹ واں۔ جاوید اس ویلے موجود نہیں۔ تسی دسو، میں تہاڈی کی مدد کر سکدا واں؟`
      : `${addr}جاوید اس ویلے موجود نہیں۔ تسی دسو، میں تہاڈی کی مدد کر سکدا واں؟`;
  }
  return withIntro
    ? `${addr}میں جاوید کا اے آئی اسسٹنٹ ہوں۔ جاوید اس وقت موجود نہیں ہیں۔ آپ بولیں، میں آپ کی کیا مدد کر سکتا ہوں؟`
    : `${addr}جاوید اس وقت موجود نہیں ہیں۔ آپ بولیں، میں آپ کی کیا مدد کر سکتا ہوں؟`;
}
function greetingReply(text, contact = null, introducedBefore = false, opts = {}) {
  // Salaam mein naam bilkul nahi lagta (owner order 2026-12-25:
  // "وعلیکم السلام ٹیسٹ" khatam karo) — sirf وعلیکم السلام, phir
  // taaruf. Naya number aur naam maloom na ho to taaruf ke baad
  // aik baar naam poochho. Khandan ka apna address (ابو جی) rehta hai.
  const addrFor = () => '';
  const withAsk = (second, lang) => (!contact && opts.askName
    ? `${second} ${askNameText(lang)}` : second);
  const t = String(text || '').toLowerCase().trim()
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/ة/g, 'ہ').replace(/ي/g, 'ی').replace(/ك/g, 'ک')
    .replace(/[!؟?.,،۔:;'"()\-–—_~*]+/g, ' ')
    .replace(/\s+/g, ' ').trim();
  if (!t) return null;
  // Arabic salaam/greeting: Arabic hijjay wala salaam, marhaba waghera.
  // Urdu wala "السلام علیکم" (ی ک) yahan nahi aata, woh Urdu hai.
  if (!contact && isArabicText(text)) {
    const arRest = String(text)
      .replace(/[\u064B-\u0652\u0640]/g, '')
      .replace(/(السلام عليكم ورحمة الله وبركاته|السلام عليكم|وعليكم السلام|ورحمة الله|وبركاته|مرحبا بك|مرحبا|أهلا وسهلا بك|أهلا وسهلا|أهلا بك|أهلا|صباح الخير|مساء الخير|كيف حالك|كيف الحال)/g, ' ')
      .replace(/[!؟?.,،۔:;'"()\-–—_~*]+/g, ' ')
      .replace(/\s+/g, ' ').trim();
    if (!arRest) {
      const first = /مرحبا|أهلا|صباح الخير|مساء الخير/.test(text) && !/السلام عليكم/.test(text)
        ? 'أهلا وسهلا بك' : 'وعليكم السلام ورحمة الله وبركاته';
      return { first: addrFor('ar') ? `${first} ${addrFor('ar')}` : first, second: withAsk(introducedBefore ? NO_INTRO.ar : INTRO.ar, 'ar'), lang: 'ar' };
    }
  }
  // Salaam ke saath aane walay izaafi alfaaz hata kar dekho ke
  // peeche koi asal sawal to nahi reh gaya.
  // "اسلام علیکم" wali aam ghalat hijjay bhi khaalis salaam hai
  // (2026-12-23 screenshot: ye pehchana nahi gaya tha, is liye AI
  // ne baghair وعلیکم السلام ke jawab diya tha).
  const urduRest = t
    .replace(/(السلام علیکم|اسلام علیکم|اسسلام علیکم|سلام علیکم|السلام و علیکم|اسلام و علیکم|وعلیکم السلام|وعلیکم|السلام|اسلام|سلام|علیکم)/g, ' ')
    .replace(/(ورحمتہ اللہ وبرکاتہ|ورحمتہ|وبرکاتہ|بھائی|جناب|سر|جی)/g, ' ')
    .replace(/\s+/g, ' ').trim();
  if (/(السلام علیکم|اسلام علیکم|اسسلام علیکم|سلام علیکم|وعلیکم|السلام|اسلام|سلام)/.test(t) && !urduRest) {
    return { first: contact && contact.address ? `وعلیکم السلام ${contact.address}` : (addrFor('ur') ? `وعلیکم السلام ${addrFor('ur')}` : 'وعلیکم السلام'), second: contact ? familyIntro(contact, !introducedBefore) : withAsk(introducedBefore ? NO_INTRO.ur : INTRO.ur, 'ur'), lang: contact && contact.voiceOnly ? 'pa' : 'ur' };
  }
  const romanRest = t
    .replace(/\b(assalamualaikum|assalamu alaikum|assalam|asalam|salaam|salam|walaikum assalam|walikum assalam|walaikum|walikum)\b/g, ' ')
    .replace(/\b(warahmatullahi|wabarakatuh|bhai|janab|sir|ji)\b/g, ' ')
    .replace(/\s+/g, ' ').trim();
  if (/\b(assalamualaikum|assalamu alaikum|assalam|asalam|salaam|salam|walaikum|walikum)\b/.test(t) && !romanRest) {
    return contact ? { first: contact.address ? `وعلیکم السلام ${contact.address}` : 'وعلیکم السلام', second: familyIntro(contact, !introducedBefore), lang: contact.voiceOnly ? 'pa' : 'ur' } : { first: addrFor('roman') ? `Walaikum Assalam ${addrFor('roman')}` : 'Walaikum Assalam', second: withAsk(introducedBefore ? NO_INTRO.roman : INTRO.roman, 'roman'), lang: 'roman' };
  }
  if (/^(hello|hi|hey)( there| sir| bhai)?$/.test(t)) {
    return contact ? { first: contact.address ? `وعلیکم السلام ${contact.address}` : 'وعلیکم السلام', second: familyIntro(contact, !introducedBefore), lang: contact.voiceOnly ? 'pa' : 'ur' } : { first: addrFor('en') ? `Hello ${addrFor('en')}` : 'Hello', second: withAsk(introducedBefore ? NO_INTRO.en : INTRO.en, 'en'), lang: 'en' };
  }
  return null;
}

// Voice jawab agar salaam se shuru ho to usay bhi do hisson mein
// toro: pehle sirf salaam, phir taaruf/baqi jawab.
function splitSalamReply(text, contact = null, answerLang = null, introducedBefore = false, opts = {}) {
  const m = String(text || '').trim().match(
    /^(وعليكم السلام ورحمة الله وبركاته|وعلیکم السلام|وعليكم السلام|أهلا وسهلا بك|Walaikum Assalam|Wa alaikum assalam|Hello)[!۔.،,\s]*(.*)$/is);
  if (!m) return null;
  let first = m[1];
  let rest = (m[2] || '').trim();
  // Boli gayi zuban AI ne LANG line mein batayi hoti hai: Punjabi
  // awaaz ka jawab Punjabi, Urdu ka Urdu, English ka English.
  // Script se andaza sirf tab jab LANG na mili ho. Punjabi default
  // nahi hai — sirf voiceOnly khandan (Abu Ji) par lazmi hai.
  const lang = ['pa', 'ur', 'en', 'ar'].includes(answerLang) ? answerLang
    : isArabicText(first + ' ' + rest) ? 'ar'
    : /[\u0600-\u06FF]/.test(first) ? 'ur' : (first === 'Hello' ? 'en' : 'roman');
  if (contact) {
    const addr = contact.address || '';
    if (addr && !first.includes(addr)) first = `${first} ${addr}`;
    if (!rest) rest = familyIntro(contact, !introducedBefore);
    else if (!introducedBefore && !/(اسسٹنٹ|assistant)/i.test(rest)) rest = `${familyIntro(contact)} ${rest}`;
    return { first, second: rest, lang: contact.voiceOnly ? 'pa' : lang };
  }
  if (!rest) rest = introducedBefore ? NO_INTRO[lang] : INTRO[lang];
  else if (!introducedBefore && !/(اسسٹنٹ|assistant|المساعد الذكي)/i.test(rest)) rest = `${INTRO[lang]} ${rest}`;
  // Salaam mein naam nahi lagta (owner order 2026-12-25); AI ne
  // naam/Test laga bhi diya ho to hata do. Naya number ho aur
  // naam maloom na ho to taaruf ke baad aik baar naam poochho.
  first = first.replace(/\s+(ٹیسٹ|ٹیسٹنگ|Test|Testing)\b/gi, '').trim();
  rest = rest.replace(/^(ٹیسٹ|ٹیسٹنگ|Test|Testing)[،,.۔\s]+/i, '');
  if (opts.askName && !/(آپ کا نام|تہاڈا ناں|aap ka naam|your name|ما اسمك)/i.test(rest)) {
    rest = `${rest} ${askNameText(lang)}`;
  }
  return { first, second: rest, lang };
}

// Awaaz pehle se tayyar karo (bhejna alag marhala hai, taake salaam
// flow mein doosri awaaz pehli ke saath-saath ban jaye, delay na ho).
async function prepareVoiceText(text, lang) {
  try {
    const voice = voiceDeps && voiceDeps.speakReply
      ? await voiceDeps.speakReply(text, lang)
      : await speakReply(text, lang);
    // Sab keys ki had khatam: doosri awaaz bilkul nahi, waqfe
    // wala likha message usi zuban mein jaye ga.
    if (voice && voice.voiceLimitExhausted) {
      return { voiceLimitExhausted: true,
        breakText: voice.breakText || voiceLimitBreakText(lang) };
    }
    const vbuf = Buffer.isBuffer(voice) ? voice : voice && voice.buffer;
    if (!vbuf || vbuf.length <= 1000) {
      console.error('Voice jawab khaali/chhota tha, awaaz nahi gayi');
      return null;
    }
    return {
      audio: vbuf,
      mimetype: (!Buffer.isBuffer(voice) && voice.mimetype) || 'audio/mpeg',
      ptt: !Buffer.isBuffer(voice) ? !!voice.ptt : false,
      // Baileys audioMessage mein seconds bhejta hai: WhatsApp ko
      // sahi duration pehle se mil jata hai, khaali/0:00 nahi dikhta.
      seconds: !Buffer.isBuffer(voice) && voice.seconds ? voice.seconds : undefined,
      duration: !Buffer.isBuffer(voice) ? voice.duration : undefined,
      meanVolume: !Buffer.isBuffer(voice) ? voice.meanVolume : undefined,
    };
  } catch (e) { console.error('Voice jawab banana fail:', e.message); return null; }
}

async function sendPreparedVoice(sock, jid, msg, prepared) {
  if (!prepared) return false;
  if (prepared.voiceLimitExhausted) {
    try {
      await sock.sendMessage(jid, { text: prepared.breakText }, { quoted: msg });
      console.log('Awaaz ki had khatam: waqfe wala likha message bhej diya');
      return true; // asal jawab dobara likha nahi jaye ga
    } catch (e) { console.error('Waqfe wala message bhejna fail:', e.message); return false; }
  }
  const content = { audio: prepared.audio, mimetype: prepared.mimetype, ptt: prepared.ptt };
  try {
    if (prepared.seconds) content.seconds = prepared.seconds;
    console.log(`Voice jawab bhej raha: bytes=${prepared.audio.length} format=${prepared.mimetype} `
      + `ptt=${prepared.ptt} seconds=${prepared.seconds || '?'} `
      + `duration=${prepared.duration ? prepared.duration.toFixed(2) + 's' : '?'} `
      + `mean=${prepared.meanVolume != null ? prepared.meanVolume.toFixed(1) + 'dB' : '?'}`);
    await sock.sendMessage(jid, content, { quoted: msg });
    return true;
  } catch (e) {
    // Connection Closed: bot dobara jur raha hota hai. Likha jawab
    // foran nahi bhejo; naye sock (sockRef) par 3 baar dobara koshish
    // karo, har baar thoda intezaar. Sirf sab fail hon to false,
    // tab caller likha fallback bhejta hai.
    if (!/connection closed|connection terminated|stream errored/i.test(String(e && e.message || e))) {
      console.error('Voice jawab bhejna fail:', e.message); return false;
    }
    for (let attempt = 1; attempt <= 3; attempt++) {
      console.error(`Voice jawab Connection Closed, dobara koshish ${attempt}/3`);
      await delayFn(attempt * 2000);
      try {
        await (sockRef || sock).sendMessage(jid, content, { quoted: msg });
        console.log(`Voice jawab dobara koshish ${attempt} par gaya`);
        return true;
      } catch (e2) {
        if (!/connection closed|connection terminated|stream errored/i.test(String(e2 && e2.message || e2))) {
          console.error('Voice jawab bhejna fail:', e2.message); return false;
        }
      }
    }
    console.error('Voice jawab 3 dobara koshishon ke baad bhi nahi gaya');
    return false;
  }
}

// Awaaz wala jawab bhejo. true = gaya, false = awaaz nahi bani.
async function sendVoiceText(sock, jid, msg, text, lang) {
  return sendPreparedVoice(sock, jid, msg, await prepareVoiceText(text, lang));
}

// Salaam ka poora jawab AIK hi message mein bhejo (owner ka order
// 2026-12-23: pehla message aaye to single message mein jawab do).
// Awaaz walay message ka jawab sirf aik voice note mein; likha hua
// message aaye to aik hi likha message. voiceOnly khandan walay ko
// likhe message par bhi awaaz hi jati hai. Sab keys ki had khatam
// ho to waqfe wala likha message jata hai, doosri awaaz nahi.
function singleGreetingText(greeting, contact = null) {
  const first = String(greeting.first || '').trim();
  let second = String(greeting.second || '').trim();
  // Khandan ka address dono hisson mein hota hai; aik baar rakho.
  const addr = contact && contact.address ? contact.address : '';
  if (addr && first.includes(addr) && second.startsWith(addr)) {
    second = second.slice(addr.length).replace(/^[،,.۔\s]+/, '');
  }
  if (!second) return first;
  if (!first) return second;
  return /[!۔.؟?]$/.test(first) ? `${first} ${second}` : `${first}۔ ${second}`;
}
async function sendGreetingFlow(sock, jid, msg, greeting, contact = null, opts = {}) {
  const voiceMode = !!(opts.voice || (contact && contact.voiceOnly));
  const text = singleGreetingText(greeting, contact);
  if (voiceMode) {
    const lang = contact && contact.voiceOnly ? 'pa' : (greeting.lang || 'ur');
    const sent = await sendVoiceText(sock, jid, msg, text, lang);
    if (!sent) {
      try { await sock.sendMessage(jid, { text }, { quoted: msg }); } catch {}
    }
    return;
  }
  // Likha salaam: greeting alag message, phir saada numbered
  // options HAMESHA (din mein aik baar wali rok salaam par nahi).
  // Pehle khandan walay rabte par options ruk jate thay — test
  // rabta khandan mein honay se 2026-12-25 18:52 options aaye hi
  // nahi. Ab sirf voiceOnly (parhna nahi aata) par options nahi.
  await sock.sendMessage(jid, { text }, { quoted: msg });
  if (!(contact && contact.voiceOnly)) {
    try {
      await sendOptionsList(sock, jid, msg, buttonsFor(text, greeting.lang), opts.chatKey, { lang: greeting.lang });
    } catch (e) {
      console.error('Salaam ke baad options bhejna fail:', e && e.message || e);
      try {
        await sendOptionsList(sock, jid, null, buttonsFor(text, greeting.lang), opts.chatKey, { lang: greeting.lang });
        console.log('Salaam options dobara koshish par gaya');
      } catch (e2) { console.error('Salaam options dobara bhi fail:', e2 && e2.message || e2); }
    }
  }
}


// Menu ka jawab bhejo: saada text, tasveer, ya clickable list
// (tap par wohi ikhtiyar khud bot ko chala jata hai, numbering
// nahi). List na chale to baghair numbering saada text fallback.
async function sendMenuAnswer(sock, jid, msg, answer, langHint, chatKey) {
  if (answer && typeof answer === 'object' && answer.image) {
    await sock.sendMessage(jid, { image: answer.image, caption: answer.caption || '' }, msg ? { quoted: msg } : {});
    return;
  }
  if (answer && typeof answer === 'object' && answer.list) {
    await sendInteractiveList(sock, jid, msg, {
      text: answer.text,
      fallbackText: answer.fallbackText,
      chatKey: chatKey || jid,
      lang: answer.lang || langHint || 'ur',
      rows: answer.list.rows,
    });
    return;
  }
  await sock.sendMessage(jid, { text: String(answer) }, msg ? { quoted: msg } : {});
}
function menuAnswerLog(answer) {
  if (answer && typeof answer === 'object') {
    if (answer.image) return '[AI tasveer bana kar bheji]';
    if (answer.list) return answer.fallbackText || answer.text || '';
  }
  return String(answer || '');
}

// Auto-reply matcher: price questions (roman + Urdu). Salaam ka
// jawab greetingReply/sendGreetingFlow se jata hai, yahan nahi.
function autoReplyAnswer(text) {
  const t = String(text || '').toLowerCase().trim()
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/ة/g, 'ہ').replace(/ي/g, 'ی').replace(/ك/g, 'ک');
  if (isArabicText(text) && /(كم السعر|ما السعر|السعر|الثمن)/.test(text)) {
    return 'سأرسل لك معلومات السعر قريبا، انتظر قليلا من فضلك.';
  }
  if (/\b(price|qeemat|keemat|rate|kitne|kitna)\b/.test(t) || /(قیمت|ریٹ|کتنے|کتنا)/.test(t)) {
    return 'قیمت کی معلومات جلد بھیج دوں گا، تھوڑا انتظار کریں۔';
  }
  return null;
}

/*
 * Bhejne wale ka naam maloom karo: pehle bataya gaya naam (file
 * mein mehfooz), phir message mein bataya gaya naam, phir pushName
 * (save shuda rabte ka naam aksar yahin aata hai). Khandan walay ka
 * apna address hai, un se naam kabhi nahi poocha jata.
 * Wapas { key, name, askName }: askName sirf naye number par, naam
 * maloom na ho aur pehle kabhi na poochha gaya ho tab true.
 */
function resolveSenderName(msg, sender, chatKey, contact, text = '') {
  const key = sender || chatKey;
  if (contact) return { key, name: '', askName: false };
  let name = knownName(key);
  const told = text ? extractToldName(text) : '';
  if (told) name = rememberName(key, told, 'told') || told;
  if (!name && msg && msg.pushName) {
    const fromPush = cleanName(msg.pushName);
    if (fromPush) name = rememberName(key, fromPush, 'push') || fromPush;
  }
  const isNew = !hasHistory(chatKey) && !wasIntroducedToday(chatKey);
  const askName = !name && isNew && !wasAsked(key);
  return { key, name, askName };
}
function noteAskedIfPresent(info, answerText) {
  if (info && info.askName
      && /(آپ کا نام|تہاڈا ناں|aap ka naam|your name|ما اسمك)/i.test(String(answerText || ''))) {
    markAsked(info.key);
  }
}


// Bhejne walay ka asal number: @lid chat mein key mein aksar nahi
// hota (log senderKnown=false), LID mapping se lo warna khandan/
// test rabta aur malik pehchane nahi jate.
async function resolveSender(sock, msg) {
  let sender = senderNumber(msg);
  const jid = (msg.key && msg.key.remoteJid) || '';
  if (!sender && jid.endsWith('@lid')) {
    try {
      const pn = sock.signalRepository && sock.signalRepository.lidMapping
        && await sock.signalRepository.lidMapping.getPNForLID(jid);
      if (pn) sender = normalizeNumber(String(pn).split('@')[0].split(':')[0]);
    } catch {}
  }
  return sender;
}

// Non-command messages: group moderation + optional auto-reply. Owner is exempt.
async function handleNonCommand(sock, msg, text, ownerNumber) {
  const jid = msg.key.remoteJid || '';
  if (msg.key.fromMe || !text) return;
  const sender = await resolveSender(sock, msg);
  if (jid.endsWith('@g.us') && state.guardedGroups[jid] && sender !== ownerNumber) {
    const lower = ' ' + text.toLowerCase().replace(/[^a-z0-9 ]/g, ' ') + ' ';
    const bad = BAD_WORDS.some((w) => lower.includes(' ' + w + ' '));
    if (bad || LINK_RE.test(text)) {
      try { await sock.sendMessage(jid, { delete: msg.key }); } catch {}
      try { await sock.sendMessage(jid, { text: `⚠️ @${sender} ${bad ? 'bure lafz' : 'link'} is group mein mana hai, message hata diya gaya.`, mentions: [msg.key.participant].filter(Boolean) }); } catch {}
      return;
    }
  }
  // Private chats can arrive as @s.whatsapp.net OR @lid (hidden-number LID);
  // groups (@g.us) never get auto-replies. Commands aur malik ke message
  // yahan aate hi nahi (index.js rokta hai), phir bhi dot wali hifazat rakhi hai.
  const isPrivate = jid.endsWith('@s.whatsapp.net') || jid.endsWith('@lid');
  console.log(`Auto-reply jaanch: auto=${state.autoReply} private=${isPrivate} jidType=${jid.split('@')[1] || 'unknown'} senderOwner=${sender === ownerNumber} senderKnown=${!!sender}`);
  // Khandan/personal rabta message bheje to malik ko foran ittela
  // (ALERT_NUMBER par likha + awaaz), auto-reply on ho ya off.
  // Aam logon par ittela nahi jati. Jawab mein der na ho, is liye
  // ittela peeche chalti hai, intezaar nahi hota.
  // Ittela malik walay number se aaye tab bhi jati hai (test number
  // aksar malik ka hi hota hai) — pehle yahan senderOwner par ittela
  // ruk jati thi, yehi bug tha. Auto-reply malik ko phir bhi nahi.
  if (isPrivate) {
    const alertContact = findFamilyContact(sender);
    if (alertContact) maybeAlertOwner(sock, alertContact, { kind: 'text', text }).catch(() => {});
  }
  if (state.autoReply && isPrivate && sender !== ownerNumber && !text.startsWith('.')) {
    // Chat ki pehchan hamesha asal number se: kabhi @lid kabhi phone JID
    // aaye to bhi aik hi chat samjhi jaye, warna har baar "pehla" lagta hai.
    const chatKey = sender ? `${sender}@s.whatsapp.net` : jid;
    // Khaalis salaam: pehle sirf وعلیکم السلام, 3 second baad
    // professional jawab. Taaruf din mein sirf aik baar: aaj pehle
    // ho chuka ho to doosra message baghair taaruf ke jata hai.
    const contact = findFamilyContact(sender);
    if (contact) console.log(`Auto-reply khandan rabta: relation=${contact.relation || 'family'} voiceOnly=${contact.voiceOnly}`);
    const nameInfo = resolveSenderName(msg, sender, chatKey, contact, text);
    // Tasveer + caption mein edit ki hidayat: nayi tasveer bana kar
    // wapas bhejo (chahra bilkul nahi badalna, lib/image-edit.js).
    // Caption na ho / edit ki baat na ho to purana raasta chalta hai.
    if (pendingImageEdit(chatKey) && msg.message && msg.message.imageMessage && !isImageEditRequest(msg, text)) {
      const ask = 'تصویر مل گئی۔ اب ساتھ لکھ کر بتائیں کیا بدلنا ہے، جیسے پس منظر بدل دو۔';
      try { await sock.sendMessage(jid, { text: ask }, { quoted: msg }); } catch {}
      remember(chatKey, text, ask);
      return;
    }
    if (isImageEditRequest(msg, text)) {
      clearPending(chatKey);
      const introPrefix = wasIntroducedToday(chatKey) ? ''
        : (contact ? familyIntro(contact) : INTRO[imageLangOf(text)] || INTRO.ur);
      const handled = await handleImageEdit(sock, msg, text, { chatKey, introPrefix });
      if (handled) {
        markIntroduced(chatKey);
        remember(chatKey, text, '[tasveer edit kar ke bheji]');
        return;
      }
    }
    // Quote-reply kis list ka jawab hai, pehle ye dekho
    // (2026-12-25 18:55 bug: namaz mukammal honay ke baad banda
    // ne main options quote kar ke "1" bheja, mausam ki jagah
    // namaz dobara aa gayi). Main options quote hon to purani
    // halat saaf, number main menu ka hai. Division/zila list
    // quote ho to halat usi step par wapas.
    const quoted = quotedText(msg);
    const quotedMain = !!quoted && !(contact && contact.voiceOnly)
      && /(موسم جاننے کے لیے|موسم جانن لئی|Mausam jaanne ke liye|To know the weather|لمعرفة الطقس)/.test(quoted)
      && /(ہیڈ لائنز|Headlines|العناوين)/.test(quoted)
      && /(نماز کے اوقات|نماز دے اوقات|Namaz ke auqaat|Prayer times|أوقات الصلاة)/.test(quoted);
    if (quotedMain) clearPending(chatKey);
    else if (quoted && /(ڈویژن یا شہر چنیں|division\/shehar chunein|Choose your division|اختر مدينتك)/i.test(quoted)) resetStep(chatKey, 'division');
    else if (quoted && /(ضلع چنیں|zila chunein|Choose your district|اختر منطقتك)/i.test(quoted)) resetStep(chatKey, 'district');
    // Mausam/namaz ka silsila chal raha ho to ye message shehar/
    // zila hai; pehle wohi sambhalo, AI ko na bhejo. Natija milte
    // hi menu-flow halat saaf kar deta hai, is liye us ke baad
    // khaalis number main menu ka ikhtiyar hai (neeche).
    const tap = buttonReply(msg);
    const tapId = tap && /^(div|dist|imgkind):/.test(tap.id || '') ? tap.id : null;
    const menuAnswer = quotedMain ? null : await continueMenuFlow(chatKey, tapId || text);
    if (menuAnswer) {
      try { await sendMenuAnswer(sock, jid, msg, menuAnswer, null, chatKey); } catch {}
      remember(chatKey, text, menuAnswerLog(menuAnswer));
      return;
    }
    // Menu/option maange to clickable options foran dobara bhejo,
    // chahe aaj pehle dikh chuke hon.
    if (!(contact && contact.voiceOnly) && /^(menu|options?|ikhtiyar|آپشن|مینو|اختیار)$/i.test(text.trim())) {
      try { await sendOptionsList(sock, jid, msg, buttonsFor(text), chatKey, {}); } catch (e) { console.error('Menu options bhejna fail:', e && e.message || e); }
      remember(chatKey, text, '[options list bheji]');
      return;
    }
    const greeting = greetingReply(text, contact, wasIntroducedToday(chatKey), nameInfo);
    if (greeting) {
      console.log(`Auto-reply salaam flow: lang=${greeting.lang}`);
      try { await sendGreetingFlow(sock, jid, msg, greeting, contact, { chatKey }); } catch (e) { console.error('Salaam flow fail:', e && e.message || e); }
      noteAskedIfPresent(nameInfo, greeting.second);
      markIntroduced(chatKey);
      remember(chatKey, text, `${greeting.first}\n${greeting.second}`);
      return;
    }
    // Ikhtiyar chun liya (button daba ya 1/2/3 likha) aur us ka
    // tayyar jawab ho (madad / paigham chorna / abhi baat) to
    // seedha wohi jawab — ikhtiyar dobara bilkul nahi
    // (owner order 2026-12-24).
    const btn = buttonReply(msg);
    // Banda 1/2/3 likhe to wohi aakhri ikhtiyar hai, sirf aik baar.
    const choice = !btn && !(contact && contact.voiceOnly) ? resolveNumberChoice([chatKey, jid], text) : null;
    const btnId = btn ? String(btn.id || '').replace(/^menu:/, '') : (choice && choice.id);
    // Teen ikhtiyar: mausam / headlines / namaz (2026-12-25).
    // Number ya label chunne par silsila shuru; headlines foran.
    // Koi silsila na chal raha ho to khaalis 1/2/3/4 hamesha main
    // menu ka ikhtiyar hai, chahe yaad rakhe button saaf ho chuke
    // hon (pehle yahan AI ko ja kar purani baat dohra deta tha).
    const bareNum = text.trim()
      .replace(/[١-٩]/g, (d) => '١٢٣٤٥٦٧٨٩'.indexOf(d) + 1)
      .replace(/[۱-۹]/g, (d) => '۱۲۳۴۵۶۷۸۹'.indexOf(d) + 1);
    const bareKind = !hasPending(chatKey) && /^[1234]$/.test(bareNum)
      ? ['weather', 'headlines', 'prayer', 'image'][Number(bareNum) - 1] : null;
    const menuKind = ['weather', 'headlines', 'prayer', 'image'].includes(btnId) ? btnId
      : bareKind ? bareKind
      : /^(موسم جاننے کے لیے|موسم جانن لئی|لمعرفة الطقس|موسم|mausam jaanne ke liye|mausam|to know the weather|weather)$/i.test(text.trim()) ? 'weather'
      : /^(ہیڈ لائنز|العناوين|headlines|khabrein|خبریں)$/i.test(text.trim()) ? 'headlines'
      : /^(نماز کے اوقات|نماز دے اوقات|أوقات الصلاة|نماز|namaz ke auqaat|namaz|prayer times)$/i.test(text.trim()) ? 'prayer'
      : /^(AI سے تصویر بنوائیں، یہاں دبائیں|AI سے تصویر بنوائیں|تصویر بنوائیں|AI توں تصویر بنواؤ، ایتھے دباؤ|اصنع صورة بالذكاء الاصطناعي، اضغط هنا|AI se tasveer banwayein, yahan dabayein|tasveer banwayein|image banwayein|make an ai image, tap here)$/i.test(text.trim()) ? 'image' : null;
    if (menuKind && !(contact && contact.voiceOnly)) {
      // Khaalis number par zuban quoted options se, warna Urdu
      // (sirf "1" se zuban English pakri jati thi).
      const bareLabel = bareKind
        ? (buttonsFor(quoted || 'اسلام').find((b) => b.id === menuKind) || {}).label : null;
      const menuText = await startMenuFlow(chatKey, menuKind,
        choice ? choice.label : (bareLabel || text),
        greeting ? greeting.lang : null);
      try { await sendMenuAnswer(sock, jid, msg, menuText, null, chatKey); } catch {}
      remember(chatKey, text, menuAnswerLog(menuText));
      return;
    }
    const fixed = btnId && !(contact && contact.voiceOnly) ? fixedReply(btnId, null, choice ? choice.label : text) : null;
    if (fixed) {
      try { await sendWithButtons(sock, jid, msg, fixed, [], chatKey, { noOptions: true }); } catch {}
      remember(chatKey, text, fixed);
      return;
    }
    const effectiveText = choice ? choice.label : text;
    // Qeemat ka tayyar jawab pehli baar; baqi har sawal ka jawab AI
    // deta hai (key na ho to tayyar jawab, lib/ai.js).
    const answer = await aiReply(chatKey, effectiveText, autoReplyAnswer(effectiveText), contact, nameInfo);
    noteAskedIfPresent(nameInfo, answer);
    if (answer && contact && contact.voiceOnly) {
      // Parhna nahi aata: likhe message ka jawab bhi sirf awaaz mein.
      // Awaaz na bane to likha jawab fallback hai, khamoshi nahi.
      const voiceSent = await sendVoiceText(sock, jid, msg, answer, 'pa');
      if (!voiceSent) { try { await sock.sendMessage(jid, { text: answer }, { quoted: msg }); } catch {} }
    } else if (answer && contact) {
      try { await sock.sendMessage(jid, { text: answer }, { quoted: msg }); } catch {}
    } else if (answer) {
      // Ikhtiyar din mein sirf aik baar, aik hi message mein
      // (sendWithButtons khud rokta hai); ikhtiyar chunne ke
      // baad wala jawab hamesha seedha, baghair ikhtiyar.
      try {
        await sendWithButtons(sock, jid, msg, answer, buttonsFor(effectiveText), chatKey,
          { noOptions: !!(btn || choice) });
      } catch {}
    }
  }
}

/*
 * Poll vote aaya: option par tap = wohi ikhtiyar chuna gaya.
 * menu:* par silsila shuru, div:/dist:/imgkind: par silsila aage.
 * Sirf private chat, malik/khandan nahi, auto-reply on ho tab.
 * Wohi vote dobara process nahi hota (lib/polls.js dedupe).
 */
async function dispatchPollChoice(sock, jid, chatKey, row) {
  const id = String(row.id || '');
  if (id.startsWith('menu:')) {
    const kind = id.slice(5);
    if (!['weather', 'headlines', 'prayer', 'image'].includes(kind)) return false;
    const answer = await startMenuFlow(chatKey, kind, row.title, null);
    await sendMenuAnswer(sock, jid, null, answer, null, chatKey);
    remember(chatKey, row.title, menuAnswerLog(answer));
    return true;
  }
  if (/^(div|dist|imgkind):/.test(id)) {
    const answer = await continueMenuFlow(chatKey, id);
    if (!answer) return false;
    await sendMenuAnswer(sock, jid, null, answer, null, chatKey);
    remember(chatKey, row.title, menuAnswerLog(answer));
    return true;
  }
  return false;
}
async function handlePollVote(sock, msg, ownerNumber) {
  const jid = (msg.key && msg.key.remoteJid) || '';
  const isPrivate = jid.endsWith('@s.whatsapp.net') || jid.endsWith('@lid');
  if (!isPrivate || msg.key.fromMe || !state.autoReply) return false;
  const decoded = decodePollVote(sock, msg);
  if (!decoded) return false;
  const sender = await resolveSender(sock, msg);
  if (sender === ownerNumber || findFamilyContact(sender)) return false;
  console.log(`Poll vote: ${decoded.row.id} chat=${jid.split('@')[1] || ''}`);
  try {
    return await dispatchPollChoice(sock, jid, decoded.entry.chatKey, decoded.row);
  } catch (e) { console.error('Poll vote dispatch fail:', e.message); return false; }
}
async function handlePollUpdates(sock, updates, ownerNumber) {
  if (!state.autoReply) return false;
  let done = false;
  for (const decoded of decodePollUpdates(updates)) {
    const jid = decoded.entry.jid;
    const isPrivate = jid.endsWith('@s.whatsapp.net') || jid.endsWith('@lid');
    if (!isPrivate) continue;
    const sender = normalizeNumber(String(decoded.voterJid).split('@')[0].split(':')[0]);
    if (sender === ownerNumber || findFamilyContact(sender)) continue;
    try {
      done = await dispatchPollChoice(sock, jid, decoded.entry.chatKey, decoded.row) || done;
    } catch (e) { console.error('Poll update dispatch fail:', e.message); }
  }
  return done;
}

/*
 * Awaaz wale message ka khudkaar jawab: .auto on ho, private chat ho,
 * malik/group/fromMe na ho. Audio Baileys se utaaro, Gemini sun kar
 * Punjabi/Urdu/English mein jawab deta hai. Jawab SIRF voice note mein
 * jata hai — pehle ya baad mein likha message bilkul nahi. Sirf awaaz
 * na ban sake (TTS fail) to likha jawab fallback ke tor par jata hai.
 */
const VOICE_MAX_SECONDS = () => Number(process.env.VOICE_MAX_SECONDS) || 120;
const VOICE_MAX_BYTES = () => Number(process.env.VOICE_MAX_BYTES) || 8 * 1024 * 1024;
let voiceDeps = null; // test ke liye
let voiceBusy = 0; // aik waqt mein had se zyada audio memory mein na aaye
async function handleVoiceAuto(sock, msg, ownerNumber) {
  if (voiceBusy >= 2) { console.log('Voice auto: busy hai, ye note chora'); return false; }
  voiceBusy += 1;
  try { return await handleVoiceAutoInner(sock, msg, ownerNumber); }
  catch (e) { console.error('Voice auto fail:', e.message); return false; }
  finally { voiceBusy -= 1; }
}
async function handleVoiceAutoInner(sock, msg, ownerNumber) {
  const jid = msg.key.remoteJid || '';
  if (msg.key.fromMe) return false;
  const isPrivate = jid.endsWith('@s.whatsapp.net') || jid.endsWith('@lid');
  if (!isPrivate) return false;
  const voiceSender = await resolveSender(sock, msg);
  const contact = findFamilyContact(voiceSender);
  // Khandan rabta awaaz bheje to malik ko foran ittela, auto-reply
  // on ho ya off, aur bhejne wala malik ka number ho tab bhi.
  // Aam logon par ittela nahi.
  if (contact) {
    const secs = Number(((msg.message || {}).audioMessage || {}).seconds || 0);
    maybeAlertOwner(sock, contact, { kind: 'voice', seconds: secs }).catch(() => {});
  }
  if (voiceSender === ownerNumber) return false; // auto-reply malik ko nahi
  if (!state.autoReply) return false;
  if (contact) console.log(`Voice khandan rabta: relation=${contact.relation || 'family'} voiceOnly=${contact.voiceOnly}`);
  const chatKey = voiceSender ? `${voiceSender}@s.whatsapp.net` : jid;
  const nameInfo = resolveSenderName(msg, voiceSender, chatKey, contact);
  const audio = (msg.message || {}).audioMessage || {};
  const seconds = Number(audio.seconds || 0);
  const declared = Number(audio.fileLength || 0);
  if (seconds > VOICE_MAX_SECONDS() || declared > VOICE_MAX_BYTES()) {
    // Salaam sirf pehle jawab mein; baad mein dobara nahi.
    const longNote = contact && contact.voiceOnly
      ? `${contact.address ? contact.address + '، ' : ''}تہاڈا آواز والا پیغام بہت لمبا اے، مہربانی کر کے چھوٹا پیغام بھیجو۔ جاوید جلد خود تہاڈے نال رابطہ کرے گا۔`
      : (hasHistory(chatKey) || wasIntroducedToday(chatKey))
      ? 'آپ کا آواز والا پیغام بہت لمبا ہے، براہ کرم چھوٹا پیغام بھیجیں۔ آپ بولیں، میں آپ کے لیے کیا خدمت کر سکتا ہوں؟ کس طرح آپ کی مدد کر سکتا ہوں؟ آپ کو کیا چاہیے؟ جاوید جلد خود بھی جواب دیں گے۔'
      : 'وعلیکم السلام! میں جاوید کا اے آئی اسسٹنٹ ہوں۔ آپ کا آواز والا پیغام بہت لمبا ہے، براہ کرم چھوٹا پیغام بھیجیں۔ آپ بولیں، میں آپ کے لیے کیا خدمت کر سکتا ہوں؟ کس طرح آپ کی مدد کر سکتا ہوں؟ آپ کو کیا چاہیے؟ جاوید جلد خود بھی جواب دیں گے۔';
    const longWithAsk = nameInfo.askName ? `${longNote} ${askNameText('ur')}` : longNote;
    noteAskedIfPresent(nameInfo, longWithAsk);
    markIntroduced(chatKey);
    remember(chatKey, '[voice note]', longWithAsk);
    // Awaaz walay message ka jawab sirf awaaz mein; TTS fail ho to likha.
    const longVoiceSent = await sendVoiceText(sock, jid, msg, longWithAsk,
      contact && contact.voiceOnly ? 'pa' : 'ur');
    if (!longVoiceSent) { try { await sock.sendMessage(jid, { text: longWithAsk }, { quoted: msg }); } catch {} }
    return true;
  }
  let buffer;
  try {
    buffer = voiceDeps && voiceDeps.download
      ? await voiceDeps.download(msg)
      : await require('@whiskeysockets/baileys').downloadMediaMessage(msg, 'buffer', {});
  } catch (e) { console.error('Voice download fail:', e.message); return false; }
  if (!buffer || !buffer.length || buffer.length > VOICE_MAX_BYTES()) return false;
  const mime = String(audio.mimetype || 'audio/ogg').split(';')[0].trim() || 'audio/ogg';
  const answer = await (voiceDeps && voiceDeps.aiVoiceReply
    ? voiceDeps.aiVoiceReply(chatKey, buffer, mime, contact, nameInfo)
    : aiVoiceReply(chatKey, buffer, mime, contact, nameInfo));
  if (answer) noteAskedIfPresent(nameInfo, answer.text);
  buffer = null; // audio buffer foran choro, memory wapas mile
  if (!answer || !answer.text) return true; // rate limit: khamoshi
  // Voice salaam par bhi wohi do-marahla flow: pehle sirf salaam,
  // 3 second waqfa, phir taaruf/baqi jawab. Awaaz wala jawab
  // doosre hisse ka banta hai.
  const voiceGreeting = splitSalamReply(answer.text, contact, answer.lang, !!answer.introducedBefore, nameInfo);
  console.log(`Voice jawab zuban: lang=${contact && contact.voiceOnly ? 'pa' : answer.lang}`);
  if (voiceGreeting) {
    // Salaam wali awaaz: pehle sirf salaam voice note, 3 second waqfa,
    // phir taaruf/baqi jawab voice note. Likha message bilkul nahi,
    // siwaye is ke ke kisi hisse ki awaaz hi na ban sake (fallback).
    console.log(`Voice salaam flow: lang=${voiceGreeting.lang}`);
    await sendGreetingFlow(sock, jid, msg, voiceGreeting, contact, { voice: true });
    return true;
  }
  // Aam awaaz wala sawal: jawab sirf aik voice note. TTS fail ho jaye
  // to likha jawab fallback hai taake banda khamoshi mein na rahe.
  const voiceSent = await sendVoiceText(sock, jid, msg, answer.text,
    contact && contact.voiceOnly ? 'pa' : answer.lang);
  if (!voiceSent) {
    try { await sock.sendMessage(jid, { text: answer.text }, { quoted: msg }); } catch {}
  }
  return true;
}

/*
 * Video ka khudkaar jawab (2026-12-29): koi banda video bheje to
 * bot dekh/sun kar poori detail deta hai aur istemal bhi batata
 * hai; caption mein sawal ho to pehle usi ka jawab. Sirf private
 * chat, malik/group/fromMe nahi, auto-reply on ho tab. Bari video
 * memory/quota kha jati hai, is liye had: 3 minute / 12 MB tak;
 * is se bari par chhoti bhejne ko kaha jata hai. Aik waqt mein
 * sirf aik video process hoti hai. View-once video nahi khulti.
 * Jawab likha jata hai; voiceOnly khandan ko awaaz mein jata hai.
 */
const VIDEO_MAX_SECONDS = () => Number(process.env.VIDEO_MAX_SECONDS) || 180;
const VIDEO_MAX_BYTES = () => Number(process.env.VIDEO_MAX_BYTES) || 12 * 1024 * 1024;
const VIDEO_MIMES = ['video/mp4', 'video/3gpp', 'video/quicktime', 'video/webm', 'video/mpeg'];
let videoDeps = null; // test ke liye
let videoBusy = 0;
async function handleVideoAuto(sock, msg, ownerNumber) {
  if (videoBusy >= 1) {
    try {
      await sock.sendMessage(msg.key.remoteJid,
        { text: 'آپ کی ویڈیو مل گئی ہے۔ ابھی ایک ویڈیو دیکھی جا رہی ہے، براہ کرم تھوڑی دیر بعد یہی ویڈیو دوبارہ بھیج دیں۔' },
        { quoted: msg });
    } catch {}
    return true;
  }
  videoBusy += 1;
  try { return await handleVideoAutoInner(sock, msg, ownerNumber); }
  catch (e) { console.error('Video auto fail:', e.message); return false; }
  finally { videoBusy -= 1; }
}
async function handleVideoAutoInner(sock, msg, ownerNumber) {
  const jid = msg.key.remoteJid || '';
  if (msg.key.fromMe) return false;
  const isPrivate = jid.endsWith('@s.whatsapp.net') || jid.endsWith('@lid');
  if (!isPrivate) return false;
  const sender = await resolveSender(sock, msg);
  if (sender === ownerNumber) return false; // auto-reply malik ko nahi
  if (!state.autoReply) return false;
  const contact = findFamilyContact(sender);
  const chatKey = sender ? `${sender}@s.whatsapp.net` : jid;
  const video = (msg.message || {}).videoMessage || {};
  const caption = String(video.caption || '').trim();
  const nameInfo = resolveSenderName(msg, sender, chatKey, contact, caption);
  const sendAnswer = async (text) => {
    if (contact && contact.voiceOnly) {
      const voiceSent = await sendVoiceText(sock, jid, msg, text, 'pa');
      if (!voiceSent) { try { await sock.sendMessage(jid, { text }, { quoted: msg }); } catch {} }
    } else {
      try { await sock.sendMessage(jid, { text }, { quoted: msg }); } catch {}
    }
  };
  if (video.viewOnce) {
    await sendAnswer(contact && contact.voiceOnly
      ? 'تہاڈی ویڈیو مل گئی اے، مگر اک واری ویکھن والی ویڈیو میں نہیں کھول سکدا۔ عام ویڈیو بھیجو تے میں ویکھ کے دس دیاں گا۔'
      : 'آپ کی ویڈیو مل گئی ہے، مگر ایک بار دیکھنے والی ویڈیو میں نہیں کھول سکتا۔ عام ویڈیو بھیجیں تو میں دیکھ کر پوری تفصیل دے دوں گا۔');
    return true;
  }
  const seconds = Number(video.seconds || 0);
  const declared = Number(video.fileLength || 0);
  if (seconds > VIDEO_MAX_SECONDS() || declared > VIDEO_MAX_BYTES()) {
    const note = contact && contact.voiceOnly
      ? 'تہاڈی ویڈیو بہت وڈی اے، میں اینی وڈی ویڈیو نہیں ویکھ سکدا۔ چھوٹی جئی ویڈیو بھیجو۔'
      : 'آپ کی ویڈیو بہت بڑی ہے، میں اتنی بڑی ویڈیو نہیں دیکھ سکتا۔ براہ کرم 3 منٹ سے چھوٹی ویڈیو بھیجیں، یا بڑی ویڈیو کو حصوں میں بھیج دیں، میں ہر حصے کی تفصیل دے دوں گا۔';
    await sendAnswer(note);
    remember(chatKey, '[video]', note);
    return true;
  }
  let buffer;
  try {
    buffer = videoDeps && videoDeps.download
      ? await videoDeps.download(msg)
      : await require('@whiskeysockets/baileys').downloadMediaMessage(msg, 'buffer', {});
  } catch (e) { console.error('Video download fail:', e.message); return false; }
  if (!buffer || !buffer.length) return false;
  if (buffer.length > VIDEO_MAX_BYTES()) {
    const note = 'آپ کی ویڈیو بہت بڑی ہے، میں اتنی بڑی ویڈیو نہیں دیکھ سکتا۔ براہ کرم 3 منٹ سے چھوٹی ویڈیو بھیجیں۔';
    await sendAnswer(note);
    remember(chatKey, '[video]', note);
    return true;
  }
  let mime = String(video.mimetype || 'video/mp4').split(';')[0].trim().toLowerCase() || 'video/mp4';
  if (!VIDEO_MIMES.includes(mime)) mime = 'video/mp4';
  console.log(`Video auto: seconds=${seconds} bytes=${buffer.length} mime=${mime} caption=${caption ? 'yes' : 'no'}`);
  const answer = await (videoDeps && videoDeps.aiVideoReply
    ? videoDeps.aiVideoReply(chatKey, buffer, mime, caption, contact, nameInfo)
    : aiVideoReply(chatKey, buffer, mime, caption, contact, nameInfo));
  buffer = null; // video buffer foran choro, memory wapas mile
  if (!answer) return true; // rate limit: khamoshi
  noteAskedIfPresent(nameInfo, answer);
  await sendAnswer(answer);
  return true;
}

// Group welcome for guarded groups.
async function handleParticipants(sock, update) {
  const { id, participants, action } = update || {};
  if (action !== 'add' || !state.guardedGroups[id]) return;
  for (const p of participants || []) {
    const num = String(p).split('@')[0].split(':')[0];
    try {
      await sock.sendMessage(id, {
        text: `🌹 Khush aamdeed @${num}! Group ke usool: tameez se baat karein, bure lafz aur link mana hain.`,
        mentions: [p],
      });
    } catch {}
  }
}

module.exports = {
  initFeatures, cmdRemind, cmdCalc, cmdTranslate, cmdAuto, cmdGroup,
  handleNonCommand, handleVoiceAuto, handleVideoAuto, handleParticipants, handlePollVote, handlePollUpdates, calcExpr, autoReplyAnswer,
  greetingReply, splitSalamReply, familyIntro, sendVoiceText, singleGreetingText, sendGreetingFlow,
  _setVoiceDepsForTest(deps) { voiceDeps = deps; },
  _setVideoDepsForTest(deps) { videoDeps = deps; },
  _setDelayForTest(fn) { delayFn = fn || ((ms) => new Promise((r) => setTimeout(r, ms))); },
  isAutoReplyOn() { return !!state.autoReply; },
  _setAutoForTest(on) { state.autoReply = !!on; },
};
