'use strict';
/*
 * Apna private WhatsApp bot (Baileys).
 * - Sirf malik ke number ki dot command chalti hai, baqi sab ignore.
 * - Jorna: pairing code (PHONE_NUMBER de kar) ya QR scan.
 * - Koi number pehle se nahi jura hota; jorna malik khud kare ga.
 */
const fs = require('fs');
const path = require('path');
const { isOwner, isOwnChat, isRecognizedOwnerCommand, messageText, parseCommand, parseOwnerSend, parseOwnerSendBare, parseBarePkMobile, parseContactCard, normalizePkMobile, normalizeNumber, ytDlpAvailable } = require('./lib/utils');
const { COMMANDS, handleCommand } = require('./lib/commands');
const { initFeatures, handleNonCommand, handleVoiceAuto, handleVideoAuto, handleParticipants, handlePollVote, handlePollUpdates, isAutoReplyOn } = require('./lib/features');
const { getStoredMessage } = require('./lib/polls');
const { isVoiceMessage, handleVoice } = require('./lib/voice');
const { wasAlertMessage, looksLikeAlertText, maybeAlertOwner, setAlertSock } = require('./lib/alert');
const { findFamilyContact, } = require('./lib/family');
const { senderNumber } = require('./lib/utils');
const Lock = require('./lib/lock');
const { wasBotSent, wasRecentBotSend, noteOwnerManual, isOwnerActive, queuePending, trackBotSends } = require('./lib/owner-activity');

// .env parho (bina kisi extra package ke)
function loadEnv() {
  const file = path.join(__dirname, '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
loadEnv();

const OWNER_NUMBER = normalizeNumber(process.env.OWNER_NUMBER);
const PHONE_NUMBER = normalizeNumber(process.env.PHONE_NUMBER); // bot wala number, pairing code ke liye
const AUTH_DIR = process.env.AUTH_DIR || path.join(__dirname, 'auth_info');
const PAIR_CODE_TTL_MS = 90 * 1000; // is ke baad code purana samjho, page par mat dikhao
let sockRef = null;          // maujooda socket
let sockReady = false;       // socket WhatsApp se jur kar pairing ke liye tayyar hai (QR/ready mila)
let sockGen = 0;             // purane socket ke handler nayi session mein dakhal na dein
let connState = 'starting';
let pairCode = '', pairCodeAt = 0, pairCodeSock = null, pairError = '';
let pairRequest = null;      // aik waqt mein aik hi code ki darkhwast
let reconnectTimer = null, reconnectWipe = false;
let cachedVersion;
let reconnectAttempts = 0;   // backoff ke liye; jurte hi zero
let lastStateAt = Date.now(); // connection state kab badli (watchdog)
let starting = false;         // aik waqt mein aik hi start()
let shuttingDown = false;
let msgQueue = Promise.resolve();
let msgQueued = 0;
let lastInboundAt = 0, lastHandledAt = Date.now(), handledCount = 0, queueSince = 0;
// Malik pehle akela number bhejta hai, phir "Message sand kro" kehta
// hai (2026-12-27 screenshot). Number yahan 5 minute yaad rehta hai;
// bheja tabhi jata hai jab baad mein bhejne ka hukm aaye.
const PENDING_SEND_TTL_MS = 5 * 60 * 1000;
const pendingSendNumber = new Map(); // chat pehchan -> { number, at }
let lastCloseCode = 0, lastCloseAt = 0;

function esc(s) {
  return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function clearPairCode() { pairCode = ''; pairCodeAt = 0; pairCodeSock = null; }
// Code sirf tab dikhao jab wohi socket abhi zinda ho jis par code bana tha,
// aur code taza ho. Band/purani session ka code lagane par WhatsApp
// "Couldn't link device" deta hai — yehi ghalat code ki sab se bari wajah thi.
function freshPairCode() {
  if (!pairCode || pairCodeSock !== sockRef || !sockReady) return '';
  if (Date.now() - pairCodeAt > PAIR_CODE_TTL_MS) { clearPairCode(); return ''; }
  return pairCode;
}
function isRegistered() {
  const creds = sockRef && sockRef.authState && sockRef.authState.creds;
  return !!(creds && (creds.registered || (creds.me && creds.me.id)));
}

async function waitReady(ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (sockRef && sockReady) return true;
    if (!sockRef && reconnectTimer) kickStart(); // intezaar wala timer hai to foran shuru karo
    await new Promise((r) => setTimeout(r, 250));
  }
  return !!(sockRef && sockReady);
}

// Pairing code hamesha zinda, tayyar socket par banao. Tayyar hone se pehle
// ya band socket par code maangne se code screen par to aa jata hai magar
// WhatsApp ke paas woh hota hi nahi, is liye phone par ghalat lagta hai.
function getPairCode() {
  const fresh = freshPairCode();
  if (fresh) return Promise.resolve(fresh); // taza code hai to wohi rakho, naya bana kar purana kharab mat karo
  if (pairRequest) return pairRequest;
  pairRequest = (async () => {
    if (!/^\d{10,15}$/.test(PHONE_NUMBER) || PHONE_NUMBER.startsWith('0')) {
      throw new Error('PHONE_NUMBER ghalat hai: mulk code ke saath likho, masalan 923001234567');
    }
    if (isRegistered()) throw new Error('Bot pehle se jura hua hai, code ki zaroorat nahi');
    if (!(await waitReady(25000))) {
      throw new Error('Session abhi tayyar nahi hui, chand second baad button dobara dabao');
    }
    const sock = sockRef;
    const code = await sock.requestPairingCode(PHONE_NUMBER);
    if (sock !== sockRef || !sockReady) { // code bantay bantay session band ho gayi
      throw new Error('Session band ho gayi thi, naya code banane ke liye button dobara dabao');
    }
    pairCode = code; pairCodeAt = Date.now(); pairCodeSock = sock; pairError = '';
    console.log('Pairing code bana number +' + PHONE_NUMBER + ' ke liye (code yahan nahi likha jata)');
    return code;
  })().finally(() => { pairRequest = null; });
  return pairRequest;
}

// Railway par pairing code logs mein dhoondhna mushkil hai, is liye chhota web page:
// /pair?token=PAIR_TOKEN kholo, button dabao, code wahin mile ga. Token ke baghair band.
// Ye page bot ki session se alag chalta hai: session band ho jaye tab bhi page zinda rehta hai.
const http = require('http');
const server = http.createServer(async (req, res) => {
  let u;
  try { u = new URL(req.url, 'http://x'); } catch { res.statusCode = 400; res.end('bad request'); return; }
  if (u.pathname === '/health') {
    res.setHeader('cache-control', 'no-store');
    if (u.searchParams.get('detail') === '1') {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ state: connState, autoReply: isAutoReplyOn(), queue: msgQueued,
        registered: isRegistered(), needsPairing: !isRegistered(), ready: sockReady,
        reconnectAttempts, lastCloseCode, lastCloseAgoSec: lastCloseAt ? Math.round((Date.now()-lastCloseAt)/1000) : null,
        uptimeSec: Math.round(process.uptime()), handled: handledCount,
        lastInboundAgoSec: lastInboundAt ? Math.round((Date.now()-lastInboundAt)/1000) : null,
        lastHandledAgoSec: lastHandledAt ? Math.round((Date.now()-lastHandledAt)/1000) : null }));
      return;
    }
    res.end(connState); return;
  }
  if (u.pathname !== '/pair' || !process.env.PAIR_TOKEN || u.searchParams.get('token') !== process.env.PAIR_TOKEN) {
    res.statusCode = 404; res.end('not found'); return;
  }
  if (req.method === 'POST') {
    try { await getPairCode(); } catch (e) { pairError = e.message; clearPairCode(); }
  }
  const code = freshPairCode();
  const left = code ? Math.max(0, Math.round((PAIR_CODE_TTL_MS - (Date.now() - pairCodeAt)) / 1000)) : 0;
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end('<meta name=viewport content="width=device-width,initial-scale=1"><meta http-equiv=refresh content=15>'
    + '<body style="font-family:sans-serif;text-align:center;padding:40px"><h2>WhatsApp Bot Pairing</h2>'
    + '<p>State: ' + esc(connState) + (isRegistered() ? ' (jura hua hai)' : '') + '</p>'
    + '<p>Code is number ke liye bane ga: <b>+' + esc(PHONE_NUMBER) + '</b><br>Phone par wohi khata khula ho jis ka ye number hai.</p>'
    + (code
      ? '<h1 style="letter-spacing:4px">' + esc(code) + '</h1><p>Ye code takreeban ' + left + ' second aur chalega. Foran lagao:<br>WhatsApp &gt; Settings &gt; Linked Devices &gt; Link a Device &gt; Link with phone number instead</p>'
      : '')
    + (pairError ? '<p style="color:#b00">' + esc(pairError) + '</p>' : '')
    + '<form method=POST><button style="font-size:20px;padding:14px 28px">Naya code banao</button></form>'
    + '<p>Button aik baar dabao aur code ka intezaar karo. Bar bar dabane se purana code kharab ho jata hai.</p></body>');
});
server.on('error', (e) => console.error('Web server error (bot chalta rahe ga):', e.message));
server.headersTimeout = 10000;
server.requestTimeout = 30000;
server.listen(process.env.PORT || 3000, () => console.log('Web server sun raha hai port ' + (process.env.PORT || 3000) + ' par'));

// Aik ghalti par pura program band na ho, warna pairing page bhi mar jata hai.
// 24/7 usool: ghalti log karo, process zinda rakho; socket mare to watchdog
// dobara jod de ga. Sirf SIGTERM/SIGINT (Railway deploy) par saaf band ho.
process.on('unhandledRejection', (e) => console.error('Unhandled rejection (bot zinda hai):', (e && e.stack) || e));
process.on('uncaughtException', (e) => {
  console.error('Uncaught exception (bot zinda hai, watchdog jaanch kare ga):', (e && e.stack) || e);
  lastStateAt = Math.min(lastStateAt, Date.now() - 60000); // watchdog ko jald jaanch par lagao
});
function gracefulShutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(signal + ' mila, saaf band ho raha hoon (session mehfooz rahe gi)...');
  if (reconnectTimer) clearTimeout(reconnectTimer);
  try { server.close(); } catch {}
  try { if (sockRef && sockRef.end) sockRef.end(undefined); } catch {}
  setTimeout(() => process.exit(0), 3000).unref();
  setTimeout(() => process.exit(0), 5000);
}
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
const usePairing = process.argv.includes('--pair') || (!process.argv.includes('--qr') && !!PHONE_NUMBER);

if (process.env.BOT_SELFTEST === '1') {
  // Bina number jore code ki jaanch: command list aur parser.
  const names = Object.keys(COMMANDS);
  console.log('Selftest OK. Commands:', names.map((n) => '.' + n).join(' '));
  console.log('Parser:', JSON.stringify(parseCommand('.weather Lahore')));
  console.log('Owner check (ajnabee):', isOwner({ key: { remoteJid: '923001112233@s.whatsapp.net' } }, '923009998877'));
  console.log('Owner check (malik):', isOwner({ key: { remoteJid: '923009998877@s.whatsapp.net' } }, '923009998877'));
  const numCases = ['03001234567', '+92 300 1234567', '00923001234567', '3001234567', '923001234567'];
  console.log('Number shakal:', numCases.map((n) => n + ' -> ' + normalizeNumber(n)).join(' | '));
  if (!numCases.every((n) => normalizeNumber(n) === '923001234567')) { console.error('Number test FAIL'); process.exit(1); }
  // .send / Urdu hukm ki jaanch: number ki shaklein aur hukm pehchan.
  const sendOk = ['03001234567', '+92 300 1234567', '92 300-1234567', '00923001234567', '3001234567', '۰۳۰۰۱۲۳۴۵۶۷'];
  const sendBad = ['12345', '04235712345', '0300123456', '030012345678', 'hello', ''];
  if (!sendOk.every((n) => normalizePkMobile(n) === '923001234567')
      || !sendBad.every((n) => normalizePkMobile(n) === '')) {
    console.error('Send number test FAIL'); process.exit(1);
  }
  const hukmCases = [
    ['میسج بھیجو 03001234567', '03001234567'],
    ['پیغام بھیج دو +92 300 1234567', '+92 300 1234567'],
    ['اس نمبر کو میسج بھیجو 03001234567', '03001234567'],
    ['میسج سینڈ کرو 03001234567', '03001234567'],
    ['message bhejo 03001234567', '03001234567'],
    ['Message sand kro 03176956146', '03176956146'],
    ['Massage sand kro 03176956146', '03176956146'], // malik ki ghalat hijjay bhi chale
    ['message send karo 03001234567', '03001234567'],
    ['msg bhejo 03001234567', '03001234567'],
    ['send message 03001234567', '03001234567'],
    ['03001234567 ko message bhejo', '03001234567'],
    ['03001234567 کو میسج بھیجو', '03001234567'],
    ['السلام علیکم', null],
    ['03001234567', null], // sirf number hukm nahi, yaad rakha jata hai
    ['میسج بھیجو', null],
    ['Message sand kro', null], // bina number: parseOwnerSendBare wala rasta
  ];
  if (!hukmCases.every(([t, want]) => parseOwnerSend(t) === want)) {
    console.error('Urdu/Roman hukm test FAIL'); process.exit(1);
  }
  const bareCases = [
    ['Message sand kro', true], ['Massage sand kro', true], ['message send karo', true],
    ['msg bhejo', true], ['میسج بھیجو', true], ['send karo', true],
    ['السلام علیکم', false], ['menu', false], ['Message sand kro 03001234567', false],
  ];
  if (!bareCases.every(([t, want]) => parseOwnerSendBare(t) === want)) {
    console.error('Bina-number hukm test FAIL'); process.exit(1);
  }
  const bareNumCases = [
    ['03176956146', '923176956146'], ['+92 317 6956146', '923176956146'],
    ['۰۳۱۷۶۹۵۶۱۴۶', '923176956146'], ['3176956146', '923176956146'],
    ['12345', ''], ['04235712345', ''], ['0317695614', ''],
    ['03176956146 ko', ''], ['hello', ''],
  ];
  if (!bareNumCases.every(([t, want]) => parseBarePkMobile(t) === want)) {
    console.error('Akela number test FAIL'); process.exit(1);
  }
  if (!parseCommand('.menu') || parseCommand('.menu').name !== 'menu'
      || !parseCommand('. menu') || parseCommand('. menu').name !== 'menu') {
    console.error('Menu parser test FAIL'); process.exit(1);
  }
  // Apni chat (self chat) ki pehchan: @lid shakal mein bhi, device
  // walay JID par bhi, remoteJidAlt se bhi. Kisi aur ki chat nahi.
  const ownIds = ['923046268739:12@s.whatsapp.net', '123456789012345@lid'];
  const ownCases = [
    [{ key: { remoteJid: '923046268739@s.whatsapp.net', fromMe: true } }, true],
    [{ key: { remoteJid: '123456789012345@lid', fromMe: true } }, true],
    [{ key: { remoteJid: '999888777666555@lid', remoteJidAlt: '923046268739@s.whatsapp.net', fromMe: true } }, true],
    [{ key: { remoteJid: '923176956146@s.whatsapp.net', fromMe: true } }, false],
    [{ key: { remoteJid: '999888777666555@lid', fromMe: true } }, false],
  ];
  if (!ownCases.every(([m, want]) => isOwnChat(m, ownIds, ['923046268739']) === want)) {
    console.error('Apni chat pehchan test FAIL'); process.exit(1);
  }
  // Hukm ki pehchan khamoshi se pehle: ye sab hukm hain, aam baat nahi.
  const cmdNames = Object.keys(COMMANDS);
  const recognized = ['میسج بھیجو 03001234567', 'Massage sand kro 03176956146',
    'Message sand kro', '03176956146', '.menu', 'menu', 'مینو', '.send 03001234567', '.ping'];
  const notRecognized = ['السلام علیکم', 'theek hai', '.unknowncmd', ''];
  if (!recognized.every((t) => isRecognizedOwnerCommand(t, cmdNames))
      || !notRecognized.every((t) => !isRecognizedOwnerCommand(t, cmdNames))) {
    console.error('Hukm pehchan test FAIL'); process.exit(1);
  }
  // Aam chat mein malik khamoshi barqarar: malik khud likhe to woh
  // chat khamosh hoti hai, doosri chat nahi.
  noteOwnerManual('923001112233@s.whatsapp.net');
  if (!isOwnerActive('923001112233@s.whatsapp.net') || isOwnerActive('923009998877@s.whatsapp.net')) {
    console.error('Malik khamoshi test FAIL'); process.exit(1);
  }
  // Rabta card: vCard se number (waid wala pehle), kai rabte hon to
  // pehla sahi number, ghalat/landline par khaali, quote wala card bhi.
  const cardCases = [
    [{ message: { contactMessage: { displayName: 'AyyuB',
      vcard: 'BEGIN:VCARD\nVERSION:3.0\nFN:AyyuB\nTEL;type=CELL;waid=923001234567:+92 300 1234567\nEND:VCARD' } } },
      { name: 'AyyuB', number: '923001234567' }],
    [{ message: { contactMessage: { displayName: '',
      vcard: 'BEGIN:VCARD\nVERSION:3.0\nFN:Kashif\nTEL;type=CELL:0300-1234567\nEND:VCARD' } } },
      { name: 'Kashif', number: '923001234567' }],
    [{ message: { contactsArrayMessage: { contacts: [
      { displayName: 'Ghar', vcard: 'BEGIN:VCARD\nFN:Ghar\nTEL;type=HOME:04235712345\nEND:VCARD' },
      { displayName: 'Dost', vcard: 'BEGIN:VCARD\nFN:Dost\nTEL;waid=923176956146:+92 317 6956146\nEND:VCARD' },
    ] } } }, { name: 'Dost', number: '923176956146' }],
    [{ message: { contactMessage: { displayName: 'Ghar',
      vcard: 'BEGIN:VCARD\nFN:Ghar\nTEL;type=HOME:04235712345\nEND:VCARD' } } },
      { name: 'Ghar', number: '' }],
    [{ message: { extendedTextMessage: { text: 'Message sand kro',
      contextInfo: { quotedMessage: { contactMessage: { displayName: 'AyyuB',
        vcard: 'BEGIN:VCARD\nFN:AyyuB\nTEL;waid=923001234567:+92 300 1234567\nEND:VCARD' } } } } } },
      { name: 'AyyuB', number: '923001234567' }],
    [{ message: { conversation: 'السلام علیکم' } }, null],
  ];
  if (!cardCases.every(([m, want]) => JSON.stringify(parseContactCard(m)) === JSON.stringify(want))) {
    console.error('Rabta card test FAIL'); process.exit(1);
  }
  console.log('Send hukm test OK (Urdu + Roman + Massage + do-message wali shakal, rabta card, apni chat @lid pehchan, khamoshi sirf aam chat mein)');
  ytDlpAvailable().then((ok) => console.log('yt-dlp is machine par:', ok ? 'hai' : 'nahi hai (.yt/.tiktok/.song ke liye lagana hoga)'));
  process.exit(0);
}

// Purani/bekar session saaf karo taake taza session ban sake.
// Sirf AUTH_DIR ke andar ki cheezein jati hain; bot-state.json is ke bahar hai, mehfooz rehta hai.
function clearAuthDir() {
  const dir = path.resolve(AUTH_DIR);
  if (dir === '/' || dir === path.resolve(__dirname) || dir.length < 8) {
    throw new Error('AUTH_DIR khatarnaak hai, saaf nahi kiya: ' + dir);
  }
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
}

// Session dobara shuru karo. Program kabhi band nahi hota, pairing page chalta rehta hai.
function scheduleStart(delayMs, wipe) {
  if (shuttingDown) return;
  if (reconnectTimer) { reconnectWipe = reconnectWipe || wipe; return; }
  reconnectWipe = wipe;
  // Backoff: bar bar fail ho to waqfa barhta jaye (had 5 minute), taake
  // WhatsApp rate-limit/ban ka khatra na bane. Jitter bhi rakho.
  if (delayMs >= 5000) {
    reconnectAttempts += 1;
    delayMs = Math.min(delayMs * Math.pow(2, Math.min(reconnectAttempts - 1, 6)), 300000);
    delayMs += Math.floor(Math.random() * 2000);
    if (reconnectAttempts > 1) console.log('Dobara jurne ki koshish ' + reconnectAttempts + ', waqfa ' + Math.round(delayMs / 1000) + ' second');
  }
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    const doWipe = reconnectWipe; reconnectWipe = false;
    if (doWipe) {
      try { clearAuthDir(); console.log('Purani session saaf kar di, taza session banegi.'); }
      catch (e) { console.error('Session saaf nahi hui:', e.message); }
    }
    start().catch((e) => { console.error('Start fail:', e.message); scheduleStart(10000, false); });
  }, delayMs);
}
// Pair page par button dabe aur session intezaar mein ho to foran shuru karo.
function kickStart() {
  if (!reconnectTimer) return;
  clearTimeout(reconnectTimer); reconnectTimer = null;
  const doWipe = reconnectWipe; reconnectWipe = false;
  if (doWipe) { try { clearAuthDir(); } catch (e) { console.error('Session saaf nahi hui:', e.message); } }
  start().catch((e) => { console.error('Start fail:', e.message); scheduleStart(10000, false); });
}

async function start() {
  if (starting || shuttingDown) return;
  starting = true;
  try { await startInner(); } finally { starting = false; }
}
async function startInner() {
  const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
    fetchLatestBaileysVersion,
    Browsers,
  } = require('@whiskeysockets/baileys');
  const pino = require('pino');
  const gen = ++sockGen;
  const alive = () => gen === sockGen;

  if (!OWNER_NUMBER) {
    console.log('⚠️  OWNER_NUMBER .env mein nahi diya. Bot sirf apni chat (fromMe) ki command chalaye ga.');
    console.log('   .env.example ko .env bana kar malik ka number likho, masalan OWNER_NUMBER=923001234567');
  }

  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  if (!cachedVersion) {
    // Version check latak jaye to bot na ruke: 10 second had.
    cachedVersion = await Promise.race([
      fetchLatestBaileysVersion().then((r) => r.version).catch(() => undefined),
      new Promise((r) => setTimeout(() => r(undefined), 10000)),
    ]);
  }
  if (!alive()) return;

  const sock = makeWASocket({
    version: cachedVersion,
    auth: state,
    logger: pino({ level: 'silent' }),
    // Pairing code ke liye pehchana hua browser naam zaroori hai; apna banaya
    // naam rakhne se WhatsApp code qabool nahi karta. Is liye tayyar shakal.
    browser: Browsers.ubuntu('Chrome'),
    markOnlineOnConnect: false,
    // Poll creation message store se wapas do (vote decryption/retry).
    getMessage: async (key) => getStoredMessage(key),
    syncFullHistory: false,
    generateHighQualityLinkPreview: false,
  });

  trackBotSends(sock); // bot ki bheji ID yaad rakho, malik ka khud bheja alag pehchano
  // Pohanchne ka saboot: bot ke bheje message ki halat (2=server,
  // 3=pohancha, 4=parha gaya) log karo. Sirf "bhej diya" kaafi
  // nahi — button card relay ho kar bhi phone par nahi dikhta tha.
  sock.ev.on('messages.update', (updates) => {
    // Poll vote agar messages.update se aaye to woh bhi chalao.
    if ((updates || []).some((u) => u.update && u.update.pollUpdates)) {
      handlePollUpdates(sock, updates, OWNER_NUMBER).catch(() => {});
    }
    for (const u of updates || []) {
      if (u.key && wasBotSent(u.key.id) && u.update && u.update.status) {
        console.log(`Jawab ki halat: id=${u.key.id} status=${u.update.status}`);
      }
    }
  });
  sockRef = sock;
  sockReady = false;
  connState = 'connecting';
  setAlertSock(sock); // key badle/sab had khatam ho to ittela is socket se jaye gi
  initFeatures(sock);
  sock.ev.on('group-participants.update', (u) => { if (alive()) handleParticipants(sock, u).catch(() => {}); });
  // Purana socket saaf ki hui session mein purani maloomat wapas na likh de.
  sock.ev.on('creds.update', () => { if (alive()) Promise.resolve(saveCreds()).catch((e) => console.error('Creds save fail:', e.message)); });

  sock.ev.on('connection.update', (update) => {
    if (!alive()) return;
    const { connection, lastDisconnect, qr } = update;
    if (qr) {
      lastStateAt = Date.now(); // pairing ka intezaar atka hua connecting nahi hai; watchdog ise na mare
      // QR aana matlab socket WhatsApp se jur gaya aur pairing ke liye tayyar hai.
      // Pairing code sirf is ke baad maango, pehle maanga code phone par ghalat lagta hai.
      sockReady = true;
      if (!usePairing) console.log('QR tayyar hai: WhatsApp > Settings > Linked Devices > Link a Device');
      else if (!process.env.PAIR_TOKEN && !sock.authState.creds.registered && !freshPairCode()) {
        getPairCode()
          .then((code) => console.log('\nPAIRING CODE: ' + code + '\nPhone par: WhatsApp > Settings > Linked Devices > Link a Device > Link with phone number instead > ye code foran likho.\n'))
          .catch((e) => console.error('Pairing code nahi mila:', e.message));
      }
    }
    if (connection) { connState = connection; lastStateAt = Date.now(); }
    if (connection === 'open') {
      sockReady = true;
      reconnectAttempts = 0;
      clearPairCode(); pairError = '';
      console.log('✅ Bot jur gaya. Kisi chat mein .menu likh kar test karo (sirf malik ka number chalega).');
    }
    if (connection === 'close') {
      const status = lastDisconnect && lastDisconnect.error && lastDisconnect.error.output
        ? lastDisconnect.error.output.statusCode : 0;
      const registered = !!(sock.authState.creds.registered
        || (sock.authState.creds.me && sock.authState.creds.me.id));
      // Is socket ka code ab bekar hai, page se foran hatao.
      sockReady = false;
      clearPairCode();
      if (sockRef === sock) { sockRef = null; setAlertSock(null); }
      sockGen++; // purane handler ab kuch na karein
      try { sock.ev.removeAllListeners(); } catch {}
      // Jurne ke foran baad WhatsApp restart maangta hai (515): session mehfooz rakho.
      if (status === DisconnectReason.restartRequired) {
        console.log('WhatsApp ne restart manga, wohi session dobara jod raha hoon...');
        scheduleStart(1000, false);
        return;
      }
      lastCloseCode = status; lastCloseAt = Date.now();
      // Session sirf asal logout (401) par saaf karo. 408 timedOut /
      // connectionLost, 428 connectionClosed, 440 connectionReplaced,
      // 500 badSession, 503 unavailableService par session mehfooz rakho:
      // pehle !registered par har bandish par wipe ho jata tha, is liye
      // pairing wali session har ~3 minute mein mit kar loop ban gaya tha
      // aur code lagana hi namumkin ho gaya tha. Bina juri session bhi
      // wohi creds rakh kar dobara pairing ke liye tayyar hogi.
      const wipe = status === DisconnectReason.loggedOut;
      console.log('Connection band hua (code ' + status + ', jura hua: ' + (registered ? 'haan' : 'nahi') + '). '
        + (wipe ? 'Logout hai, taza session banegi, dobara pairing lage gi.'
          : registered ? 'Wohi session mehfooz rakh kar dobara jodegi.'
          : 'Session mehfooz hai, pairing ka intezaar hai.'));
      // Bina juri / bar bar band honay par backoff wala waqfa (scheduleStart
      // >=5000 par waqfa barhata hai, had 5 minute); pair page se code
      // maangne par kickStart foran shuru kar deta hai.
      const delay = status === DisconnectReason.connectionReplaced ? 30000
        : !registered ? 10000 : 5000;
      scheduleStart(delay, wipe);
    }
  });

  sock.ev.on('messages.upsert', ({ messages, type }) => {
    if (type !== 'notify' || !alive()) return;
    // Aik ke baad aik: media/AI walay message ikatthe chal kar memory
    // na bhar dein. Queue bohat lambi ho jaye to naye chor do (spam).
    if (msgQueued > 100) { console.error('Message queue bhari hai, ye batch chora'); return; }
    lastInboundAt = Date.now(); if (!msgQueued) queueSince = Date.now();
    msgQueued += messages.length;
    msgQueue = msgQueue.then(async () => {
    for (const msg of messages) {
      try {
        if (!msg.message) continue;
        // Apni bheji hui ittela (ALERT_NUMBER bot ka apna number ho to
        // self-chat mein fromMe ban kar aati hai): foran chor do, warna
        // awaaz wali ittela malik ki voice command ban sakti hai (loop).
        if (wasAlertMessage(msg.key.id)) continue;
        const jid = msg.key.remoteJid || '';
        if (jid.endsWith('@broadcast') || jid === 'status@broadcast') continue;
        const owner = isOwner(msg, OWNER_NUMBER);
        // Chat ki pehchan asal number se rakho: wohi chat kabhi @lid
        // kabhi phone JID se aati hai; alag alag pehchan ho to khamoshi
        // aik shakal par lagti aur doosri par jawab rukta/badhata tha.
        const isPrivateJid = jid.endsWith('@lid') || jid.endsWith('@s.whatsapp.net');
        // Hukm wali chat: malik ki bot se private chat, ya bot walay
        // number ki apni chat (self chat / Personal notes). 2026-12-27
        // ka asal bug: apni chat @lid shakal mein aayi, number na mila,
        // chat "kisi aur ki" samjhi gayi aur malik-khamoshi walay
        // pehray ne hukm parhne se pehle hi jawab rok diya — malik ke
        // number, "Message sand kro" aur .menu, teeno par khamoshi.
        // Is liye pehchan socket ki apni pehchan (creds.me.id/lid) aur
        // remoteJidAlt se bhi hoti hai, sirf number se nahi.
        const chatNum = normalizeNumber(jid.split('@')[0].split(':')[0]);
        const altNum = isPrivateJid ? senderNumber(msg) : '';
        const me = (sock.authState && sock.authState.creds && sock.authState.creds.me) || {};
        const selfChat = isPrivateJid && isOwnChat(msg, [me.id, me.lid], [PHONE_NUMBER]);
        const pinChat = isPrivateJid &&
          (selfChat || chatNum === OWNER_NUMBER || chatNum === PHONE_NUMBER
            || altNum === OWNER_NUMBER || altNum === PHONE_NUMBER
            || (!msg.key.fromMe && owner));
        const otherNum = altNum;
        const activityJid = otherNum ? otherNum + '@s.whatsapp.net' : jid;
        // Hukm ki pehchan khamoshi walay pehray se PEHLE: malik ka
        // pehchana gaya hukm kabhi khamoshi mein nahi phanse ga.
        // Bot ke apne bheje message hukm nahi samjhe jate (ID wali
        // pehchan barqarar), aur aam baat cheet par khamoshi ka purana
        // usool waisa hi hai.
        const earlyText = messageText(msg);
        const botEcho = wasBotSent(msg.key.id)
          || wasRecentBotSend(jid) || wasRecentBotSend(activityJid);
        const ownerCommand = owner && isPrivateJid && !botEcho
          && isRecognizedOwnerCommand(earlyText, Object.keys(COMMANDS));
        // Apni/malik wali chat pehchani na bhi jaye (@lid, pehchan
        // adhoori) to pehchana gaya hukm phir bhi chale ga; sirf akela
        // number is istisna mein nahi — woh kisi ko number bhejna bhi
        // ho sakta hai, is liye woh yaad rakh kar khamoshi lagti hai
        // aur baad wala "Message sand kro" hukm ban kar chalta hai.
        const bareNumberEarly = parseBarePkMobile(earlyText);
        const commandChat = pinChat || (msg.key.fromMe && ownerCommand && !bareNumberEarly);
        // Malik khud kisi chat mein likh/bol raha hai (fromMe magar bot
        // ki bheji ID nahi, apni chat bhi nahi, hukm bhi nahi): bot
        // dakhal na de. Bot ke apne jawab ki goonj bhi fromMe aati hai
        // aur kabhi bhejna mukammal honay se pehle aa jati hai; woh
        // malik ka message NAHI hai — use malik samajhne se har chat
        // khamosh ho jati thi aur bot kisi ko jawab nahi deta tha.
        if (msg.key.fromMe && !commandChat && !botEcho) {
          if (bareNumberEarly && isPrivateJid) {
            pendingSendNumber.set(activityJid, { number: bareNumberEarly, at: Date.now() });
          }
          noteOwnerManual(activityJid);
          continue;
        }
        if (msg.key.fromMe && !commandChat) continue; // bot ki apni goonj, kuch na karo
        // Hukm kisi aur ki chat se aaya ho to hukm chale ga, magar us
        // chat mein khamoshi bhi lag jaye gi taake bot us bande ko
        // khudkaar jawab na dene lage.
        if (msg.key.fromMe && commandChat && !pinChat) noteOwnerManual(activityJid);
        // Malik is chat mein baat kar raha hai: bot dakhal na de, magar
        // message phenko bhi mat. Malik khud jawab na de aur chat band
        // kar de to khamoshi (30 second) khatam hote hi yehi chhoota
        // hua message dobara chala kar bot us ka jawab de de ga.
        if (!msg.key.fromMe && isOwnerActive(activityJid) && !(pinChat && ownerCommand)) {
          queuePending(activityJid, msg, (m) => {
          const emit = (tries) => {
            if (sockRef && connState === 'open') sockRef.ev.emit('messages.upsert', { messages: [m], type: 'notify' });
            else if (tries < 12) setTimeout(() => emit(tries + 1), 5000).unref();
            else console.error('Pending jawab: socket na mila, message reh gaya');
          };
          emit(0);
        });
          continue;
        }
        // Poll vote: option par tap hua hai, wohi ikhtiyar chalao.
        // Malik khamoshi wala queue upar lag chuka hai, is liye
        // malik baat kar raha ho to vote bhi intezaar kare ga.
        if (msg.message && msg.message.pollUpdateMessage) {
          await handlePollVote(sock, msg, OWNER_NUMBER);
          continue;
        }
        if (isVoiceMessage(msg)) {
          // Khandan/test rabta malik walay number se awaaz bheje to
          // ittela pehle, phir command wala raasta. fromMe (apni
          // bheji ittela) par nahi, warna loop ban jaye ga.
          if (!msg.key.fromMe) {
            const alertContact = findFamilyContact(senderNumber(msg));
            if (alertContact) {
              const secs = Number(((msg.message || {}).audioMessage || {}).seconds || 0);
              maybeAlertOwner(sock, alertContact, { kind: 'voice', seconds: secs }).catch(() => {});
            }
          }
          if (!owner) {
            // Doosre bande ka voice note: .auto on ho to AI sun kar jawab
            // deta hai (likha + awaaz wala). Command kabhi nahi chalti.
            await handleVoiceAuto(sock, msg, OWNER_NUMBER);
            continue;
          }
          if (!Lock.isUnlocked()) { await Lock.askPin(sock, jid); continue; }
          Lock.touchSession();
          await handleVoice(sock, msg, handleCommand);
          continue;
        }
        // Video aaye to bot dekh/sun kar detail deta hai (caption
        // sawal ho to pehle usi ka jawab). Malik ki apni video par
        // ye nahi chalta, woh aam raaste se jati hai.
        if (!owner && msg.message && msg.message.videoMessage) {
          await handleVideoAuto(sock, msg, OWNER_NUMBER);
          continue;
        }
        const text = messageText(msg);
        if (msg.key.fromMe && looksLikeAlertText(text)) continue; // apni ittela, loop nahi
        // Sirf number = khufia number ki koshish: delete + jaanch
        // (lib/lock.js). Poora mobile number PIN nahi gina jata.
        if (owner && pinChat && await Lock.handlePinAttempt(sock, msg, text)) continue;
        // Malik ka andaz: pehle akela number, phir "Message sand kro".
        // Akela sahi mobile number yaad rakho aur bata do; bheja tabhi
        // jaye ga jab baad mein bhejne ka hukm aaye ga.
        if (owner && pinChat) {
          const bareNumber = parseBarePkMobile(text);
          if (bareNumber) {
            pendingSendNumber.set(activityJid, { number: bareNumber, at: Date.now() });
            // Tala band ho to khamoshi nahi: khufia number mango,
            // number yaad rahe ga, tala khulne par hukm chalega.
            if (Lock.hasPin() && !Lock.isUnlocked()) { await Lock.askPin(sock, jid); continue; }
            await sock.sendMessage(jid, { text:
              `نمبر مل گیا: +${bareNumber}\nاب لکھو: Message sand kro\nتو میں اس نمبر کو سلام اور آواز والا پیغام بھیج دوں گا۔` });
            continue;
          }
        }
        // Malik ka andaz: pehle rabta card bhejo, phir "Message sand
        // kro" likho (2026-12-27 screenshot: rabta "AyyuB" bheja, bot
        // ne number na pehchana). Card se number nikaal kar wohi 5
        // minute yaad rakho jo akelay number par hota hai; bheja tabhi
        // jaye ga jab baad mein bhejne ka hukm aaye ga. Sirf malik ki
        // apni/private chat mein; aam banda rabta bheje to ye nahi
        // chalta, aam jawab wala rasta chalta hai.
        if (owner && pinChat) {
          const card = parseContactCard(msg);
          if (card && !text) {
            if (!card.number) {
              await sock.sendMessage(jid, { text:
                `رابطہ مل گیا${card.name ? `: ${card.name}` : ''}، مگر اس میں درست پاکستانی موبائل نمبر نہیں ملا، کچھ نہیں بھیجا۔\nنمبر لکھ کر بھیج دو، پھر لکھو: Message sand kro` });
              continue;
            }
            pendingSendNumber.set(activityJid, { number: card.number, at: Date.now() });
            if (Lock.hasPin() && !Lock.isUnlocked()) { await Lock.askPin(sock, jid); continue; }
            await sock.sendMessage(jid, { text:
              `رابطہ مل گیا${card.name ? `: ${card.name}` : ''}، +${card.number}\nاب لکھو: Message sand kro\nتو میں اس نمبر کو سلام اور آواز والا پیغام بھیج دوں گا۔` });
            continue;
          }
        }
        // Malik ka hukm: "میسج بھیجو 03001234567" / "Message sand kro
        // 03001234567" — sirf malik ki private chat se, PIN tala khula
        // ho tab. Aam banda ye likhe to hukm nahi chalta, aam jawab
        // wala rasta chalta hai.
        const sendArgs = (owner && commandChat) ? parseOwnerSend(text) : null;
        if (sendArgs !== null) {
          if (!Lock.isUnlocked()) { await Lock.askPin(sock, jid); continue; }
          Lock.touchSession();
          pendingSendNumber.delete(activityJid);
          console.log('Command .send (Urdu/Roman hukm)');
          await handleCommand(sock, msg, { name: 'send', args: sendArgs });
          continue;
        }
        // Bina number ke hukm: "Message sand kro" — pehle wala yaad
        // rakha number istemal karo, 5 minute se purana ho to nahi.
        if (owner && commandChat && parseOwnerSendBare(text)) {
          if (!Lock.isUnlocked()) { await Lock.askPin(sock, jid); continue; }
          let pending = pendingSendNumber.get(activityJid);
          if (!pending || Date.now() - pending.at > PENDING_SEND_TTL_MS) {
            pendingSendNumber.delete(activityJid);
            // Rabta quote kar ke hukm likha ho to card se number lo
            // (malik ne yehi kiya tha: rabta quote + "Message sand kro").
            const quotedCard = pinChat ? parseContactCard(msg) : null;
            if (quotedCard && quotedCard.number) {
              pending = { number: quotedCard.number, at: Date.now() };
            } else {
              await sock.sendMessage(jid, { text:
                'پہلے نمبر یا رابطہ بھیجو، پھر لکھو: Message sand kro\nیا ایک ساتھ لکھو: Message sand kro 03001234567' });
              continue;
            }
          }
          Lock.touchSession();
          pendingSendNumber.delete(activityJid);
          console.log('Command .send (pehle number, phir hukm)');
          await handleCommand(sock, msg, { name: 'send', args: pending.number });
          continue;
        }
        // Bina dot ke "menu" / "مینو" bhi malik ki chat mein chale.
        if (owner && commandChat && /^(menu|مینو)$/i.test(text.trim())) {
          if (!Lock.isUnlocked()) { await Lock.askPin(sock, jid); continue; }
          Lock.touchSession();
          console.log('Command .menu (bina dot)');
          await handleCommand(sock, msg, { name: 'menu', args: '' });
          continue;
        }
        const parsed = parseCommand(text);
        if (!parsed) {
          if (owner && pinChat && Lock.hasPin() && !Lock.isUnlocked()) { await Lock.askPin(sock, jid); continue; }
          await handleNonCommand(sock, msg, text, OWNER_NUMBER); continue;
        }
        if (!owner) continue; // private mode: ajnabee ignore
        if (!Lock.isUnlocked() && parsed.name !== 'pin' && parsed.name !== 'lock') {
          await Lock.askPin(sock, jid); continue;
        }
        Lock.touchSession();
        console.log(`Command .${parsed.name} ${parsed.args}`.trim());
        await handleCommand(sock, msg, parsed);
      } catch (err) {
        console.error('Message handle fail:', err && err.message);
      } finally { msgQueued = Math.max(0, msgQueued - 1); handledCount += 1; lastHandledAt = Date.now(); if (!msgQueued) queueSince = 0; }
    }
    }).catch((e) => console.error('Message queue fail:', e && e.message));
  });
}

// Watchdog: har minute jaancho. Socket chup chaap mar jaye (close event
// bhi na aaye) to bhi bot khud dobara jur jaye — 24 ghante baad crash
// wali soorat yahin pakri jati hai.
let watchdogTicks = 0;
setInterval(() => {
  if (shuttingDown) return;
  watchdogTicks += 1;
  if (watchdogTicks % 60 === 0) {
    const mb = Math.round(process.memoryUsage().rss / 1048576);
    console.log('Watchdog: state=' + connState + ' memory=' + mb + 'MB uptime=' + Math.round(process.uptime() / 3600) + 'h');
  }
  const stuckMs = Date.now() - lastStateAt;
  // Aik message AI/TTS/send par latak jaye to serial queue sab ke
  // jawab rok deti thi aur health phir bhi open dikhta tha. 3 minute
  // se zyada atki queue par process dobara shuru (Railway restart,
  // session volume par mehfooz hai).
  if (msgQueued > 0 && queueSince && Date.now() - queueSince > 180000 && Date.now() - lastHandledAt > 180000) {
    console.error('Watchdog: message queue 3 minute se atki hai (queue=' + msgQueued + '), process dobara shuru kar raha hoon');
    process.exit(1);
  }
  const wsState = sockRef && sockRef.ws ? sockRef.ws.readyState : null; // 1=open, 3=closed
  if (connState === 'open' && sockRef && (wsState === 2 || wsState === 3) && stuckMs > 60000) { // Baileys ws.readyState aksar undefined hota hai; use band samajh kar sehatmand socket har minute marna hi asal bug tha
    console.error('Watchdog: socket band lagta hai (ws=' + wsState + '), dobara jod raha hoon');
    lastStateAt = Date.now(); connState = 'close'; sockReady = false;
    const dead = sockRef; sockRef = null; setAlertSock(null); sockGen++;
    try { dead.ev.removeAllListeners(); } catch {}
    try { if (dead.end) dead.end(undefined); } catch {}
    scheduleStart(3000, false);
  } else if (!sockRef && !reconnectTimer && !starting && connState !== 'open') {
    console.error('Watchdog: socket nahi aur reconnect bhi nahi laga, shuru kar raha hoon');
    scheduleStart(3000, false);
  } else if (connState === 'connecting' && !sockReady && stuckMs > 180000 && !reconnectTimer) {
    // sockReady (QR/pairing tayyar) ho to ye atka nahi, malik ke code
    // lagane ka intezaar hai. Pehle watchdog 3 minute par yehi socket
    // maar deta tha, phir 408 + wipe se disconnect loop banta tha.
    console.error('Watchdog: connecting mein 3 minute se atka hai, taza socket banata hoon');
    lastStateAt = Date.now();
    const dead = sockRef; sockRef = null; setAlertSock(null); sockGen++; sockReady = false;
    try { if (dead) dead.ev.removeAllListeners(); } catch {}
    try { if (dead && dead.end) dead.end(undefined); } catch {}
    scheduleStart(3000, false);
  }
}, 60000).unref();

if (usePairing && !PHONE_NUMBER) {
  console.log('❌ Pairing code ke liye PHONE_NUMBER do (bot wala number, mulk code ke saath, masalan 923001234567).');
}
start().catch((err) => {
  console.error('Bot start nahi hua:', err.message, '— 10 second mein dobara koshish, pairing page chalta rahega.');
  scheduleStart(10000, false);
});
