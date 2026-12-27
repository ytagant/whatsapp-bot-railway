'use strict';
/*
 * Khufia number (PIN) wala tala.
 * - Malik pehli dafa .pin set <number> se khufia number lagata hai.
 * - Number kabhi saaf nahi rakha jata: scrypt hash + namak (salt) state
 *   file mein jata hai, asal number kahin save nahi hota.
 * - Tala laga ho to command/voice nahi chalti; bot pehle khufia number
 *   mangta hai. Sirf number wala message (4-12 hindse) private chat mein
 *   bhejo: bot wo message foran delete karne ki koshish karta hai, sahi
 *   ho to SESSION_MINUTES ke liye khul jata hai aur "tayyar hoon" kehta
 *   hai, ghalat ho to inkaar. 5 ghalat koshishon par 5 minute ki rok.
 * - .pin lock = foran tala. .pin change <purana> <naya>. .pin off <number>
 *   tala khatam. Ye saari command sirf malik number se chalti hain
 *   (index.js ka owner check), aur in walay message bhi delete hote hain.
 * Note: delete-for-everyone tabhi pakka hota hai jab bot wala number hi
 * bhejne wala ho (apni chat) ya bot group admin ho. Malik alag number se
 * bot ko bheje to message malik ke phone par reh sakta hai; bot apni
 * taraf se delete ki poori koshish karta hai.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { parseBarePkMobile } = require('./utils');

const STATE_FILE = process.env.STATE_FILE ||
  path.join(path.dirname(process.env.AUTH_DIR || path.join(__dirname, '..', 'auth_info')), 'bot-state.json');
const SESSION_MINUTES = Number(process.env.PIN_SESSION_MINUTES || 30);
const MAX_TRIES = 5;
const LOCKOUT_MS = 5 * 60 * 1000;

function readState() { try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch { return {}; } }
function writeState(patch) {
  const s = { ...readState(), ...patch };
  try { fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true }); fs.writeFileSync(STATE_FILE, JSON.stringify(s)); } catch (e) { console.error('State save fail:', e.message); }
  return s;
}

// --- Hash: asal number kabhi save nahi hota ---
function hashPin(pin) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(pin), salt, 32, { N: 16384, r: 8, p: 1 });
  return { algo: 'scrypt', N: 16384, r: 8, p: 1, salt: salt.toString('base64'), hash: hash.toString('base64') };
}
function verifyPin(pin, rec) {
  if (!rec || rec.algo !== 'scrypt') return false;
  try {
    const salt = Buffer.from(rec.salt, 'base64');
    const want = Buffer.from(rec.hash, 'base64');
    const got = crypto.scryptSync(String(pin), salt, want.length, { N: rec.N, r: rec.r, p: rec.p });
    return got.length === want.length && crypto.timingSafeEqual(got, want);
  } catch { return false; }
}
function isPinText(text) { return /^\d{4,12}$/.test(String(text || '').trim()); }
function isWeakPin(pin) {
  const s = String(pin);
  if (/^(\d)\1+$/.test(s)) return true;
  let up = true, down = true;
  for (let i = 1; i < s.length; i++) {
    if (Number(s[i]) !== Number(s[i - 1]) + 1) up = false;
    if (Number(s[i]) !== Number(s[i - 1]) - 1) down = false;
  }
  return up || down;
}

// --- Session (memory mein; bot restart = dobara tala) ---
let unlockedUntil = 0;
let tries = 0;
let lockoutUntil = 0;

function pinRecord() { return readState().pinLock || null; }
function hasPin() { return !!pinRecord(); }
function isUnlocked(now = Date.now()) { return !hasPin() || now < unlockedUntil; }
function touchSession(now = Date.now()) { if (hasPin()) unlockedUntil = now + SESSION_MINUTES * 60000; }
function lockNow() { unlockedUntil = 0; }

async function deleteMessage(sock, msg) {
  try { await sock.sendMessage(msg.key.remoteJid, { delete: msg.key }); return true; }
  catch { return false; }
}

// Tala laga ho aur malik command/voice bheje to ye jawab, kaam nahi hoga.
async function askPin(sock, jid) {
  await sock.sendMessage(jid, {
    text: '🔒 Pehle apna khufia number bhejo (sirf number, private chat mein). Sahi hua to main tayyar ho jaon ga. Number wala message main foran delete kar doon ga.',
  });
}

// Sirf-number wala private message = khufia number ki koshish.
// Return true agar ye message PIN ki koshish tha (handle ho gaya).
async function handlePinAttempt(sock, msg, text) {
  if (!hasPin() || !isPinText(text)) return false;
  // Poora Pakistani mobile number PIN ki koshish nahi hai (2026-12-27:
  // malik pehle number bhejta hai, phir "Message sand kro" kehta hai).
  // Use ghalat PIN gin kar tala band karna ghalat hoga. Haan, agar PIN
  // khud wohi number rakha ho to PIN wala rasta hi chalega.
  if (parseBarePkMobile(text) && !verifyPin(text.trim(), pinRecord())) return false;
  const jid = msg.key.remoteJid || '';
  if (!jid.endsWith('@s.whatsapp.net') && !jid.endsWith('@lid')) return false; // group mein PIN nahi
  await deleteMessage(sock, msg); // number chat mein na rahe
  const now = Date.now();
  if (now < lockoutUntil) {
    await sock.sendMessage(jid, { text: `🔒 Bohat ghalat koshishein ho gayi hain. ${Math.ceil((lockoutUntil - now) / 60000)} minute baad dobara koshish karo.` });
    return true;
  }
  if (verifyPin(text.trim(), pinRecord())) {
    tries = 0;
    touchSession(now);
    await sock.sendMessage(jid, { text: `✅ Theek hai, main tayyar hoon. ${SESSION_MINUTES} minute tak tala khula rahe ga, phir dobara number mangoon ga. Foran band karna ho to .pin lock likho.` });
  } else {
    tries += 1;
    if (tries >= MAX_TRIES) { lockoutUntil = now + LOCKOUT_MS; tries = 0; }
    await sock.sendMessage(jid, { text: '❌ Khufia number ghalat hai, main kaam nahi kar sakta. Sahi number bhejo.' });
  }
  return true;
}

// .pin set <n> | .pin change <purana> <naya> | .pin off <n> | .pin lock | .pin status
async function cmdPin(sock, jid, msg, args, reply) {
  const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
  const sub = (parts[0] || 'status').toLowerCase();
  // Number wali command ka message bhi chat mein na rahe.
  if (['set', 'change', 'off'].includes(sub)) await deleteMessage(sock, msg);

  if (sub === 'status') {
    if (!hasPin()) return reply(sock, jid, '🔓 Khufia number abhi nahi laga. Lagane ke liye private chat mein likho: .pin set <apna number> (4-12 hindse).', msg);
    const left = Math.max(0, Math.ceil((unlockedUntil - Date.now()) / 60000));
    return reply(sock, jid, left > 0
      ? `🔓 Tala khula hai, ${left} minute baqi. Foran band karne ke liye .pin lock likho.`
      : '🔒 Tala laga hai. Sirf apna khufia number private chat mein bhejo, main tayyar ho jaon ga.', msg);
  }
  if (sub === 'lock') {
    if (!hasPin()) return reply(sock, jid, 'Khufia number laga hi nahi. Pehle .pin set <number> likho.', msg);
    lockNow();
    return reply(sock, jid, '🔒 Tala lag gaya. Ab pehle khufia number bhejna hoga, phir kaam hoga.', msg);
  }
  if (sub === 'set') {
    if (hasPin()) return reply(sock, jid, 'Khufia number pehle se laga hai. Badalna ho to .pin change <purana> <naya> likho.', msg);
    const pin = parts[1] || '';
    if (!isPinText(pin)) return reply(sock, jid, 'Number 4 se 12 hindson ka rakho, masalan .pin set 739215 (apna rakho, ye wala nahi).', msg);
    writeState({ pinLock: hashPin(pin) });
    touchSession();
    return reply(sock, jid,
      '🔐 Khufia number lag gaya. Ab har nayi baat cheet par pehle number mangoon ga, sahi number par tayyar ho jaon ga.' +
      (isWeakPin(pin) ? '\n⚠️ Ye number asaan hai, koi bhi andaza laga sakta hai. Lamba aur mushkil number rakho: .pin change <purana> <naya>' : ''), msg);
  }
  if (sub === 'change') {
    const [, oldPin, newPin] = parts;
    if (!hasPin()) return reply(sock, jid, 'Khufia number laga hi nahi. Pehle .pin set <number> likho.', msg);
    if (!verifyPin(oldPin || '', pinRecord())) return reply(sock, jid, '❌ Purana number ghalat hai, tabdeeli nahi hui.', msg);
    if (!isPinText(newPin)) return reply(sock, jid, 'Naya number 4 se 12 hindson ka rakho.', msg);
    writeState({ pinLock: hashPin(newPin) });
    touchSession();
    return reply(sock, jid, '🔐 Khufia number badal gaya.' + (isWeakPin(newPin) ? '\n⚠️ Ye number asaan hai, lamba aur mushkil rakho.' : ''), msg);
  }
  if (sub === 'off') {
    if (!hasPin()) return reply(sock, jid, 'Khufia number laga hi nahi.', msg);
    if (!verifyPin(parts[1] || '', pinRecord())) return reply(sock, jid, '❌ Number ghalat hai, tala khatam nahi hua.', msg);
    writeState({ pinLock: null });
    lockNow();
    return reply(sock, jid, '🔓 Khufia number wala tala khatam kar diya.', msg);
  }
  return reply(sock, jid, 'Tareeqa: .pin set <number> | .pin lock | .pin change <purana> <naya> | .pin off <number> | .pin status', msg);
}

module.exports = {
  hashPin, verifyPin, isPinText, isWeakPin,
  hasPin, isUnlocked, touchSession, lockNow,
  askPin, handlePinAttempt, cmdPin, SESSION_MINUTES,
};
