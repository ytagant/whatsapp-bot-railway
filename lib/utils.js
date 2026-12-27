'use strict';
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Number ko hamesha mulk code wali shakal mein rakho: 923001234567
// Pairing code isi number par banta hai; agar 03001234567 reh jaye to
// WhatsApp code ko ghalat number ka samajh kar "Couldn't link device" deta hai.
// Is liye har aam shakal theek karo: +92..., 0092..., 0300..., 300...
// Urdu/Arabic hindse Latin mein badlo: ۰۳۰۰ -> 0300, ٠٣٠٠ -> 0300
function toLatinDigits(value) {
  return String(value || '')
    .replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660));
}

function normalizeNumber(value) {
  let d = toLatinDigits(value).replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = '92' + d.slice(1); // Pakistan local: 03001234567
  else if (d.length === 10 && d.startsWith('3')) d = '92' + d; // bina 0 ke: 3001234567
  return d;
}

/*
 * Malik ke .send / "میسج بھیجو" ke liye Pakistani mobile number.
 * Qabool shaklein: 03001234567, +92 300 1234567, 923001234567,
 * 00923001234567, 3001234567, Urdu hindson mein bhi. Darmiyan mein
 * space/dash chalega. Sahi ho to 923001234567, warna '' (kuch na bhejo).
 * Sirf mobile (923 se shuru, kul 12 hindse): landline/ghalat number
 * par salaam bhej kar malik ko dhoka nahi dena.
 */
function normalizePkMobile(value) {
  const text = toLatinDigits(value);
  const m = text.match(/\+?\d[\d\s-]{8,}\d/);
  if (!m) return '';
  const d = normalizeNumber(m[0]);
  return /^923\d{9}$/.test(d) ? d : '';
}

/*
 * Malik ka hukm, us ke apne andaz mein (2026-12-27 screenshot:
 * pehle akela number, phir "Message sand kro"). Shaklein:
 * - Urdu: "میسج بھیجو 03001234567" / "پیغام بھیج دو ..." /
 *   "اس نمبر کو میسج بھیجو ..." / "میسج سینڈ کرو ..."
 * - Roman: "Message sand kro 03001234567" / "message send karo ..." /
 *   "msg bhejo ..." / "send message ..."
 * - Number pehle: "03001234567 ko message bhejo" / "03001234567 کو میسج بھیجو"
 * Mile to number wala hissa wapas, warna null. Ye sirf pehchan hai;
 * chalana sirf malik ki private chat mein hota hai (index.js).
 * Sirf number akela hukm NAHI hai (parseBarePkMobile alag hai):
 * woh yaad rakha jata hai, bheja tabhi jata hai jab baad mein
 * bhejne ka hukm aaye; PIN wala purana rawaiya lib/lock.js mein hai.
 */
const SEND_VERB_UR = '(?:بھیجو|بھیجیں|بھیج دو|بھیج|سینڈ کرو|سینڈ|کرو|کر دو)';
const SEND_VERB_ROMAN = '(?:sand|send|bhejo|bhej do|bhej|kro|karo|kar do|kr do)';
function parseOwnerSend(text) {
  const t = String(text || '').trim();
  if (!t || !/[\d۰-۹٠-٩]/.test(t)) return null;
  const m = t.match(new RegExp(`^(?:اس نمبر (?:کو|پر)\\s+)?(?:میسج|پیغام)\\s+${SEND_VERB_UR}\\s+(.+)$`))
    || t.match(new RegExp(`^(?:message|massage|mesage|msg|mesg|sms)\\s+${SEND_VERB_ROMAN}(?:\\s+(?:kro|karo|kar do|kr do))?\\s+(.+)$`, 'i'))
    || t.match(new RegExp(`^(?:send|sand|bhejo)\\s+(?:message|massage|msg)\\s+(.+)$`, 'i'))
    || t.match(/^(?:بھیجو|بھیج دو)\s+(.+)$/)
    // Number pehle, hukm baad mein: "03001234567 ko message sand kro"
    || t.match(new RegExp(`^(\\+?[\\d۰-۹٠-٩][\\d۰-۹٠-٩\\s-]{8,}[\\d۰-۹٠-٩])\\s*(?:کو|پر|ko|par|pe)?\\s*(?:میسج|پیغام|message|massage|msg)\\s+(?:${SEND_VERB_UR}|${SEND_VERB_ROMAN})(?:\\s+(?:kro|karo))?$`, 'i'));
  if (!m) return null;
  const rest = m[1].trim();
  return /[\d۰-۹٠-٩]/.test(rest) ? rest : null;
}

/*
 * Bina number ke bhejne ka hukm: "Message sand kro" / "میسج بھیجو" /
 * "msg bhejo" / "send karo". Ye tab kaam karta hai jab malik ne
 * thodi dair pehle akela number bheja ho (index.js yaad rakhta hai).
 */
function parseOwnerSendBare(text) {
  const t = String(text || '').trim();
  if (!t || /[\d۰-۹٠-٩]/.test(t)) return false;
  return new RegExp(`^(?:میسج|پیغام)\\s+${SEND_VERB_UR}$`).test(t)
    || new RegExp(`^(?:message|massage|mesage|msg|mesg|sms)\\s+${SEND_VERB_ROMAN}(?:\\s+(?:kro|karo|kar do|kr do))?$`, 'i').test(t)
    || /^(?:بھیجو|بھیج دو|send karo|sand kro|bhejo|bhej do)$/i.test(t);
}

/*
 * Poora message sirf aik Pakistani mobile number hai?
 * "03176956146" / "+92 317 6956146" / Urdu hindse. Sahi ho to
 * 923176956146 wapas, warna ''. Aadha number ya saath alfaaz hon
 * to '' — ghalat number par kuch nahi jana chahiye.
 */
function parseBarePkMobile(text) {
  const t = toLatinDigits(text).trim().replace(/[\s-]/g, '');
  if (!/^(?:\+92|0092|92|0)?3\d{9}$/.test(t)) return '';
  return normalizeNumber(t);
}

/*
 * Malik ka andaz (2026-12-27 screenshot): pehle rabta card (contact
 * card) bhejo, phir "Message sand kro" likho. Card mein se number
 * nikalo: vCard ki TEL wali satar, waid= ho to wohi asal WhatsApp
 * number hai. Aik se zyada rabte hon to pehla sahi Pakistani mobile
 * number lo. Rabta mile magar sahi number na ho to { name, number: '' }
 * wapas karo taake malik ko saaf bataya jaye; rabta hi na ho to null.
 * Quote kiya hua rabta bhi pehchano (malik ne rabta quote kar ke
 * "Message sand kro" likha tha).
 */
function vcardNumber(vcard) {
  const lines = String(vcard || '').split(/\r?\n/);
  const tels = lines.filter((l) => /^TEL[;:]/i.test(l));
  for (const line of tels) {
    const waid = line.match(/waid=(\d{7,15})/i);
    if (waid) {
      const n = normalizePkMobile(waid[1]);
      if (n) return n;
    }
  }
  for (const line of tels) {
    const value = line.slice(line.indexOf(':') + 1);
    const n = normalizePkMobile(value);
    if (n) return n;
  }
  return '';
}
function vcardName(vcard) {
  const m = String(vcard || '').match(/^FN[^:]*:(.+)$/im);
  return m ? m[1].trim() : '';
}
function contactFromHolder(holder) {
  if (!holder) return null;
  const cards = [];
  if (holder.contactMessage) cards.push(holder.contactMessage);
  const arr = holder.contactsArrayMessage && holder.contactsArrayMessage.contacts;
  if (Array.isArray(arr)) cards.push(...arr);
  if (!cards.length) return null;
  let firstName = '';
  for (const card of cards) {
    const name = String((card && card.displayName) || '').trim() || vcardName(card && card.vcard);
    if (!firstName) firstName = name;
    const number = vcardNumber(card && card.vcard);
    if (number) return { name: name || firstName, number };
  }
  return { name: firstName, number: '' };
}
function parseContactCard(msg) {
  const m = (msg && msg.message) || {};
  const direct = contactFromHolder(m);
  if (direct) return direct;
  // Quote kiya hua rabta: "Message sand kro" ke saath purana card quote ho.
  const holders = [m.extendedTextMessage, m.imageMessage, m.videoMessage,
    m.buttonsResponseMessage, m.templateButtonReplyMessage, m.listResponseMessage];
  for (const h of holders) {
    const q = h && h.contextInfo && h.contextInfo.quotedMessage;
    const found = contactFromHolder(q);
    if (found) return found;
  }
  return null;
}

// JID se number nikalo: 923001234567@s.whatsapp.net -> 923001234567
// LID walay JID (@lid) par asal number remoteJidAlt / participantAlt mein hota hai.
function senderNumber(msg) {
  const key = msg.key || {};
  const candidates = [key.participantAlt, key.remoteJidAlt, key.participant, key.remoteJid];
  for (const jid of candidates) {
    if (jid && jid.endsWith('@s.whatsapp.net')) return normalizeNumber(jid.split('@')[0].split(':')[0]);
  }
  return '';
}

// Private mode: sirf malik ki command chale gi.
// - Bot walay number se khud bheja gaya message (fromMe, apni chat) chalega.
// - Malik ke number se aaya message chalega.
// - Baqi sab ignore.
function isOwner(msg, ownerNumber) {
  if (msg.key && msg.key.fromMe) return true;
  const owner = normalizeNumber(ownerNumber);
  if (!owner) return false;
  return senderNumber(msg) === owner;
}

// JID se device wala hissa hatao: 923001234567:12@s.whatsapp.net
// -> 923001234567@s.whatsapp.net. @lid wali shakal waisi hi rehti hai.
function bareJid(jid) {
  return String(jid || '').replace(/:\d+(?=@)/, '');
}

/*
 * Ye chat bot walay number ki apni chat (self chat / Personal notes)
 * hai? 2026-12-27 ka asal bug yehi tha: malik ne hukm apni chat mein
 * likha, magar chat @lid shakal mein aayi, number na mila, chat
 * "kisi aur ki chat" samjhi gayi aur malik-khamoshi walay pehray ne
 * hukm parhne se pehle hi jawab rok diya. Is liye pehchan sirf number
 * se nahi: socket ki apni pehchan (creds.me.id aur creds.me.lid) aur
 * remoteJidAlt bhi milao.
 */
function isOwnChat(msg, ownIds, numbers) {
  const key = (msg && msg.key) || {};
  const mine = new Set();
  for (const id of ownIds || []) if (id) mine.add(bareJid(id));
  for (const n of numbers || []) {
    const num = normalizeNumber(n);
    if (num) mine.add(num + '@s.whatsapp.net');
  }
  if (!mine.size) return false;
  return [key.remoteJid, key.remoteJidAlt].some((jid) => jid && mine.has(bareJid(jid)));
}

/*
 * Malik ka pehchana gaya hukm hai? Ye pehchan khamoshi walay pehray
 * se pehle hoti hai taake hukm kabhi khamoshi mein na phanse:
 * bhejne ka hukm (number ke saath ya bina), akela mobile number
 * (do-message wali shakal ka pehla hissa), menu/مینو, aur maujooda
 * dot hukm. Aam baat cheet hukm nahi gini jati.
 */
function isRecognizedOwnerCommand(text, commandNames) {
  const t = String(text || '').trim();
  if (!t) return false;
  if (parseOwnerSend(t) !== null || parseOwnerSendBare(t)) return true;
  if (parseBarePkMobile(t)) return true;
  if (/^(menu|مینو)$/i.test(t)) return true;
  const parsed = parseCommand(t);
  if (!parsed) return false;
  return !commandNames || commandNames.includes(parsed.name);
}

// Button dabane par aane wala jawab: id aur dikhai dene wala text.
function buttonReply(msg) {
  const m = (msg && msg.message) || {};
  if (m.buttonsResponseMessage) return {
    id: m.buttonsResponseMessage.selectedButtonId || '',
    text: m.buttonsResponseMessage.selectedDisplayText || '' };
  if (m.templateButtonReplyMessage) return {
    id: m.templateButtonReplyMessage.selectedId || '',
    text: m.templateButtonReplyMessage.selectedDisplayText || '' };
  const nf = m.interactiveResponseMessage && m.interactiveResponseMessage.nativeFlowResponseMessage;
  if (nf) {
    try {
      const p = JSON.parse(nf.paramsJson || '{}');
      return { id: p.id || '', text: p.display_text || p.displayText || '' };
    } catch { return { id: '', text: '' }; }
  }
  if (m.listResponseMessage) return {
    id: (m.listResponseMessage.singleSelectReply || {}).selectedRowId || '',
    text: m.listResponseMessage.title || '' };
  return null;
}

// Quote-reply mein asal (quoted) message ka text, agar ho.
// Banda purane options wale message ko quote kar ke number bheje
// to bot ko pata chale woh kis list ka jawab hai (2026-12-25 bug:
// main options quote kar ke "1" bheja, bot ne namaz dobara di).
function quotedText(msg) {
  const m = (msg && msg.message) || {};
  const holders = [m.extendedTextMessage, m.imageMessage, m.videoMessage,
    m.buttonsResponseMessage, m.templateButtonReplyMessage, m.listResponseMessage];
  for (const h of holders) {
    const q = h && h.contextInfo && h.contextInfo.quotedMessage;
    if (!q) continue;
    const t = q.conversation
      || (q.extendedTextMessage && q.extendedTextMessage.text)
      || (q.imageMessage && q.imageMessage.caption)
      || (q.buttonsMessage && (q.buttonsMessage.contentText || q.buttonsMessage.text))
      || (q.listMessage && (q.listMessage.description || q.listMessage.title))
      || (q.interactiveMessage && q.interactiveMessage.body && q.interactiveMessage.body.text)
      || '';
    if (t) return String(t).trim();
  }
  return '';
}

function messageText(msg) {
  const m = msg.message || {};
  const btn = buttonReply(msg);
  return (
    m.conversation ||
    (m.extendedTextMessage && m.extendedTextMessage.text) ||
    (m.imageMessage && m.imageMessage.caption) ||
    (m.videoMessage && m.videoMessage.caption) ||
    (btn && btn.text) ||
    ''
  ).trim();
}

// ".weather Lahore" -> { name: 'weather', args: 'Lahore' }
function parseCommand(text) {
  if (!text || !text.startsWith('.')) return null;
  const body = text.slice(1).trim();
  if (!body) return null;
  const space = body.indexOf(' ');
  const name = (space === -1 ? body : body.slice(0, space)).toLowerCase();
  const args = space === -1 ? '' : body.slice(space + 1).trim();
  return { name, args };
}

const MAX_RESPONSE_BYTES = 2 * 1024 * 1024; // bari response memory na bhare
async function fetchCapped(url, timeoutMs) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), headers: { 'user-agent': 'Mozilla/5.0 (WhatsAppBot)' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_RESPONSE_BYTES) throw new Error('Response bohat bari hai');
  return buf.toString('utf8');
}
async function fetchJson(url, timeoutMs = 15000) {
  return JSON.parse(await fetchCapped(url, timeoutMs));
}
async function fetchText(url, timeoutMs = 15000) {
  return fetchCapped(url, timeoutMs);
}

function decodeEntities(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/<[^>]+>/g, '').trim();
}

// RSS feed se pehli N khabrein: [{title, link}]
function parseRss(xml, limit = 5) {
  const items = [];
  const blocks = String(xml).match(/<item[\s>][\s\S]*?<\/item>/g) || [];
  for (const block of blocks.slice(0, limit)) {
    const title = decodeEntities((block.match(/<title>([\s\S]*?)<\/title>/) || [])[1]);
    const link = decodeEntities((block.match(/<link>([\s\S]*?)<\/link>/) || [])[1]);
    if (title) items.push({ title, link });
  }
  return items;
}

function run(cmd, args, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) { err.stdout = stdout; err.stderr = stderr; reject(err); }
      else resolve({ stdout, stderr });
    });
  });
}

// yt-dlp dhoondo: PATH wala, phir python module wala.
async function ytDlp(args, timeoutMs = 180000) {
  try {
    return await run('yt-dlp', args, timeoutMs);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  return run('python3', ['-m', 'yt_dlp', ...args], timeoutMs);
}

async function ytDlpAvailable() {
  try { await ytDlp(['--version'], 20000); return true; } catch { return false; }
}

function tmpFile(ext) {
  return path.join(os.tmpdir(), `wabot-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`);
}

function fileSizeMb(file) {
  try { return fs.statSync(file).size / (1024 * 1024); } catch { return 0; }
}

function formatUptime(ms) {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h > 0 ? `${h} ghante ${m} minute` : m > 0 ? `${m} minute ${sec} second` : `${sec} second`;
}

/*
 * Zuban pehchan (likha hua matan):
 * - Arabic: Arabic hijjay (ي ك ة ى أ إ) aur Arabic alfaaz; Urdu ke
 *   khaas harf (پ چ گ ڑ ے ھ ٹ ڈ) hon to Arabic nahi, Urdu hai.
 *   "السلام عليكم" Arabic hai, "السلام علیکم" Urdu hai.
 * - Punjabi sirf wazeh Punjabi alfaaz par; warna default Urdu.
 *   (2026-12-23: Urdu voice note galti se lang=pa pakra gaya tha.)
 */
function isArabicText(text) {
  const t = String(text || '');
  if (!/[\u0600-\u06FF]/.test(t)) return false;
  if (/[پچگڑےھٹڈ]/.test(t)) return false;
  if (/(السلام عليكم|وعليكم السلام|ورحمة الله|وبركاته|مرحبا|أهلا|اهلا وسهلا|كيف حالك|كيف الحال|شكرا لك|جزاك الله خيرا|صباح الخير|مساء الخير|ما اسمك|من أنت|من هو|كم السعر|أريد|أحتاج|هل يمكنك|من فضلك|مع السلامة|إلى اللقاء|الحمد لله|إن شاء الله|ما شاء الله)/.test(t)) return true;
  const arLetters = (t.match(/[يكةىؤئأإآ]/g) || []).length;
  const arFunc = /(^|\s)(في|من|إلى|على|أن|إن|ما|لا|هو|هي|هذا|هذه|مع|عن|بعد|قبل|عند|أنا|أنت|نحن)(\s|$|[؟?.,،])/.test(t);
  return arLetters >= 2 && arFunc;
}
function isClearPunjabiText(text) {
  return /(تسی|تہاڈا|تہاڈی|تہانوں|مینوں|سانوں|کی حال اے|کراں گا|کراں گی|دسو|ہووے|چاہیدا|ویکھو|گل کرو|نئیں|اے تے|وچ)/.test(String(text || ''));
}

module.exports = {
  normalizeNumber, normalizePkMobile, parseOwnerSend, parseOwnerSendBare, parseBarePkMobile, parseContactCard, toLatinDigits,
  senderNumber, isOwner, bareJid, isOwnChat, isRecognizedOwnerCommand,
  messageText, buttonReply, quotedText, parseCommand,
  isArabicText, isClearPunjabiText,
  fetchJson, fetchText, parseRss, run, ytDlp, ytDlpAvailable,
  tmpFile, fileSizeMb, formatUptime,
};
