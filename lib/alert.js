'use strict';
/*
 * Malik ko ittela (owner alert): khandan/personal rabta (FAMILY_CONTACTS)
 * message bheje to ALERT_NUMBER par foran ghanti jaisa likha message aur
 * Urdu awaaz wala note jata hai, taake Javaid woh chat check kar le.
 * Aam logon par koi ittela nahi jati. Aik rabtay par 1 minute mein
 * sirf aik ittela (throttle), warna har message par shor mach jaye ga.
 * Number sirf env ALERT_NUMBER se aata hai, code/GitHub mein kabhi nahi.
 *
 * Awaaz wali Gemini key badle (429 par rotation) ya sab keys ki had
 * khatam ho jaye to bhi yehi ittela jati hai, sirf likhi hui (awaaz
 * banane mein wohi key lage gi jis ki had khatam hai). Malik chhe
 * ghante online na ho tab bhi bot khud agli key par chala jata hai
 * aur khabar apni chat (self-chat) mein pari milti hai.
 */
const { normalizeNumber } = require('./utils');
const { speakReply, setTtsKeyEventHandler } = require('./tts');

const THROTTLE_MS = () => Number(process.env.ALERT_THROTTLE_MS) || 60 * 1000;
const lastAlertAt = new Map(); // contact number -> waqt (ms)
let deps = null; // test ke liye { speakReply, now }

/*
 * ALERT_NUMBER bot ka apna number bhi ho sakta hai (apni chat/self-chat
 * mein ittela). Woh message fromMe ban kar wapas aata hai: likha hua to
 * auto-reply se pehle hi ruk jata hai, magar awaaz wala note malik ki
 * voice command samjha ja sakta hai. Is liye bheji gayi ittelaon ki
 * message id yaad rakho; index.js inhein dekh kar foran chor deta hai,
 * taake ittela khud koi jawab/command/ittela dobara na chalaye (loop).
 */
const sentAlertIds = new Set();
function rememberAlertMessage(result) {
  const id = result && result.key && result.key.id;
  if (!id) return;
  sentAlertIds.add(String(id));
  if (sentAlertIds.size > 100) { // sab se purani hatao, had mein rakho
    sentAlertIds.delete(sentAlertIds.values().next().value);
  }
}
function wasAlertMessage(id) {
  return !!id && sentAlertIds.has(String(id));
}
// Id yaad na rahe (restart) to likhi ittela apni shakal se pehchani
// jaye: sirf apne bheje hue (fromMe) message par ye jaanch lagti hai.
function looksLikeAlertText(text) {
  return /^🔔 جاوید، (?:.+ کے نمبر سے پیغام آیا ہے، آپ نے وہ چیک کرنا ہے۔|آواز والی (?:چابی نمبر \d+|تمام چابیوں) کی حد ختم ہو گئی ہے۔)/
    .test(String(text || '').trim());
}

function alertNumber() {
  const n = normalizeNumber(process.env.ALERT_NUMBER);
  return n && n.length >= 10 && n.length <= 15 ? n : '';
}

// Rishtay ka Urdu naam, jab address na diya gaya ho.
const RELATION_URDU = {
  father: 'ابو جی', abu: 'ابو جی', abbu: 'ابو جی',
  mother: 'امی جی', ami: 'امی جی', ammi: 'امی جی',
  brother: 'بھائی', bhai: 'بھائی',
  sister: 'بہن', behan: 'بہن', baji: 'باجی', bhabhi: 'بھابھی',
  wife: 'گھر والی', son: 'بیٹے', daughter: 'بیٹی',
};

function contactLabel(contact) {
  if (contact && contact.address) return contact.address;
  const r = String((contact && contact.relation) || '').trim().toLowerCase();
  return RELATION_URDU[r] || (contact && contact.relation) || 'خاندان کے ایک فرد';
}

function cleanSummary(text, max = 120) {
  const t = String(text || '').replace(/\s+/g, ' ').replace(/[*_~`]/g, '').trim();
  return t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t;
}

// Ittela ka matan. kind: 'text' | 'voice'. Voice note ho to us ka
// zikr aur muddat (seconds) bhi aata hai.
function buildAlert(contact, opts = {}) {
  const label = contactLabel(contact);
  const head = `جاوید، ${label} کے نمبر سے پیغام آیا ہے، آپ نے وہ چیک کرنا ہے۔`;
  let detail = '';
  if (opts.kind === 'voice') {
    const secs = Number(opts.seconds) || 0;
    detail = secs > 0 ? `آواز والا پیغام ہے، ${secs} سیکنڈ کا۔` : 'آواز والا پیغام ہے۔';
  } else if (opts.text) {
    const s = cleanSummary(opts.text);
    if (s) detail = `پیغام یہ ہے: ${s}`;
  }
  const voiceText = detail ? `${head} ${detail}` : head;
  return { text: `🔔 ${voiceText}`, voiceText };
}

/*
 * Awaaz wali key ki ittela. Socket index.js deta hai (setAlertSock);
 * reconnect par naya socket aa jata hai, band honay par null.
 * Aik hi waqiay ki ittela aik ghante mein aik baar (TTS taraf bhi
 * yehi rok hai, ye doosri hifazat hai). Bhejna fail ho to waqt
 * hata do taake agla waqia dobara koshish kare.
 */
let alertSock = null;
const lastSystemAlertAt = new Map(); // signature -> waqt (ms)
const SYSTEM_ALERT_THROTTLE_MS = () => Number(process.env.TTS_KEY_ALERT_THROTTLE_MS) || 60 * 60 * 1000;
function setAlertSock(sock) { alertSock = sock || null; }
function buildTtsKeyAlert(event) {
  const total = Number(event && event.totalKeys) || 0;
  if (event && event.type === 'switch') {
    return `🔔 جاوید، آواز والی چابی نمبر ${Number(event.fromIndex) + 1} کی حد ختم ہو گئی ہے۔ `
      + `بوٹ خود چابی نمبر ${Number(event.toIndex) + 1} پر چلا گیا ہے۔ کل چابیاں: ${total}۔ `
      + 'آپ کو کچھ کرنے کی ضرورت نہیں، آواز وہی رہے گی۔';
  }
  if (event && event.provider === 'deepgram') {
    return '🔔 جاوید، عنبرین والی آواز کی حد ختم ہو گئی ہے یا چابی نہیں لگی۔ '
      + 'بوٹ اب آواز کے بجائے وقفے والا لکھا پیغام بھیجے گا، دوسری آواز نہیں چلے گی۔ '
      + 'نئی چابی لگائیں یا حد دوبارہ شروع ہونے کا انتظار کریں۔';
  }
  return '🔔 جاوید، آواز والی تمام چابیوں کی حد ختم ہو گئی ہے۔ '
    + `کل چابیاں: ${total}۔ بوٹ اب آواز کے بجائے وقفے والا لکھا پیغام بھیجے گا، دوسری آواز نہیں چلے گی۔ `
    + 'نئی چابی لگائیں یا حد دوبارہ شروع ہونے کا انتظار کریں۔';
}
async function notifyTtsKeyEvent(event) {
  try {
    const target = alertNumber();
    if (!target || !alertSock) {
      console.error('Key ittela nahi gayi: ALERT_NUMBER ya socket nahi hai');
      return false;
    }
    const signature = event && event.type === 'switch'
      ? `switch:${event.fromIndex}->${event.toIndex}` : 'exhausted';
    const now = deps && deps.now ? deps.now() : Date.now();
    if (now - (lastSystemAlertAt.get(signature) || 0) < SYSTEM_ALERT_THROTTLE_MS()) return true;
    lastSystemAlertAt.set(signature, now);
    try {
      rememberAlertMessage(await alertSock.sendMessage(
        `${target}@s.whatsapp.net`, { text: buildTtsKeyAlert(event) }));
    } catch (e) {
      lastSystemAlertAt.delete(signature);
      console.error('Key ittela bhejna fail:', e.message);
      return false;
    }
    console.log(`Key ittela bhej di: type=${event && event.type} totalKeys=${event && event.totalKeys}`);
    return true;
  } catch (e) {
    console.error('Key ittela fail:', e.message);
    return false;
  }
}
// TTS key badle ya sab had khatam ho to khabar yahin aaye gi.
setTtsKeyEventHandler(notifyTtsKeyEvent);

/*
 * Ittela bhejo agar: ALERT_NUMBER laga ho, banda khandan rabta ho,
 * aur is rabtay ki pichhli ittela ko 1 minute guzar gaya ho.
 * Wapas true = ittela gayi, false = nahi gayi (wajah log mein).
 * Likha message pehle (ghanti ki tarah foran nazar aaye), phir awaaz.
 * Awaaz na bane to likha message hi kaafi hai, khamoshi nahi.
 */
async function maybeAlertOwner(sock, contact, opts = {}) {
  try {
    if (!sock || !contact || !contact.number) return false;
    const target = alertNumber();
    if (!target) {
      console.error('Ittela nahi gayi: ALERT_NUMBER nahi laga');
      return false;
    }
    // ALERT_NUMBER bot ka apna number (self-chat) hai aur bhejne wala
    // malik/test number ho tab bhi ittela jati hai. Loop ki hifazat
    // wasAlertMessage/looksLikeAlertText se hai, yahan rok nahi.
    const now = deps && deps.now ? deps.now() : Date.now();
    const last = lastAlertAt.get(contact.number) || 0;
    if (now - last < THROTTLE_MS()) {
      console.log(`Ittela roki (throttle): relation=${contact.relation || 'family'}`);
      return false;
    }
    // Pehle se waqt likh do: aik saath kai message aayen to bhi
    // ittela aik hi jaye. Bhejna fail ho to waqt wapas hata do,
    // taake agla message dobara koshish kar sake.
    lastAlertAt.set(contact.number, now);
    if (lastAlertAt.size > 100) { // purani entries saaf, memory had mein
      for (const [k, v] of lastAlertAt) if (now - v >= THROTTLE_MS()) lastAlertAt.delete(k);
    }
    const jid = `${target}@s.whatsapp.net`;
    const alert = buildAlert(contact, opts);
    try {
      rememberAlertMessage(await sock.sendMessage(jid, { text: alert.text }));
    } catch (e) {
      lastAlertAt.delete(contact.number);
      console.error('Ittela bhejna fail:', e.message);
      return false;
    }
    console.log(`Ittela bhej di: relation=${contact.relation || 'family'} kind=${opts.kind || 'text'}`);
    try {
      const voice = deps && deps.speakReply
        ? await deps.speakReply(alert.voiceText, 'ur')
        : await speakReply(alert.voiceText, 'ur');
      const buf = Buffer.isBuffer(voice) ? voice : voice && voice.buffer;
      if (buf && buf.length > 1000) {
        const content = {
          audio: buf,
          mimetype: (!Buffer.isBuffer(voice) && voice.mimetype) || 'audio/mpeg',
          ptt: !Buffer.isBuffer(voice) ? !!voice.ptt : false,
        };
        if (!Buffer.isBuffer(voice) && voice.seconds) content.seconds = voice.seconds;
        rememberAlertMessage(await sock.sendMessage(jid, content));
      } else {
        console.error('Ittela ki awaaz khaali thi, sirf likha message gaya');
      }
    } catch (e) { console.error('Ittela ki awaaz fail:', e.message); }
    return true;
  } catch (e) {
    console.error('Ittela fail:', e.message);
    return false;
  }
}

module.exports = {
  maybeAlertOwner, buildAlert, contactLabel, alertNumber, wasAlertMessage, looksLikeAlertText,
  setAlertSock, notifyTtsKeyEvent, buildTtsKeyAlert,
  _setDepsForTest(d) { deps = d; },
  _resetForTest() {
    lastAlertAt.clear(); sentAlertIds.clear(); deps = null;
    alertSock = null; lastSystemAlertAt.clear();
    setTtsKeyEventHandler(notifyTtsKeyEvent);
  },
};
