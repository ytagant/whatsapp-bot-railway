'use strict';
/*
 * Apna private WhatsApp bot (Baileys).
 * - Sirf malik ke number ki dot command chalti hai, baqi sab ignore.
 * - Jorna: pairing code (PHONE_NUMBER de kar) ya QR scan.
 * - Koi number pehle se nahi jura hota; jorna malik khud kare ga.
 */
const fs = require('fs');
const path = require('path');
const { isOwner, messageText, parseCommand, normalizeNumber, ytDlpAvailable } = require('./lib/utils');
const { COMMANDS, handleCommand } = require('./lib/commands');
const { initFeatures, handleNonCommand, handleParticipants } = require('./lib/features');
const { isVoiceMessage, handleVoice } = require('./lib/voice');
const Lock = require('./lib/lock');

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
let sockRef=null, pairCode='', connState='starting';
// Railway par pairing code logs mein dhoondhna mushkil hai, is liye chhota web page:
// /pair?token=PAIR_TOKEN kholo, button dabao, code wahin mile ga. Token ke baghair band.
const http=require('http');
http.createServer(async(req,res)=>{const u=new URL(req.url,'http://x');
 if(u.pathname==='/health'){res.end(connState);return;}
 if(u.pathname!=='/pair'||!process.env.PAIR_TOKEN||u.searchParams.get('token')!==process.env.PAIR_TOKEN){res.statusCode=404;res.end('not found');return;}
 if(req.method==='POST'&&sockRef&&!sockRef.authState.creds.registered){try{pairCode=await sockRef.requestPairingCode(PHONE_NUMBER);}catch(e){pairCode='ERROR: '+e.message;}}
 res.setHeader('content-type','text/html; charset=utf-8');
 res.end('<meta name=viewport content="width=device-width,initial-scale=1"><body style="font-family:sans-serif;text-align:center;padding:40px"><h2>WhatsApp Bot Pairing</h2><p>State: '+connState+'</p>'+(pairCode?'<h1 style="letter-spacing:4px">'+pairCode+'</h1><p>WhatsApp &gt; Settings &gt; Linked Devices &gt; Link a Device &gt; Link with phone number instead</p>':'')+'<form method=POST><button style="font-size:20px;padding:14px 28px">Naya code banao</button></form><p>Code foran lagao, dair ho to dobara button dabao. Bar bar mat dabao.</p></body>');
}).listen(process.env.PORT||3000);
const usePairing = process.argv.includes('--pair') || (!process.argv.includes('--qr') && !!PHONE_NUMBER);

if (process.env.BOT_SELFTEST === '1') {
  // Bina number jore code ki jaanch: command list aur parser.
  const names = Object.keys(COMMANDS);
  console.log('Selftest OK. Commands:', names.map((n) => '.' + n).join(' '));
  console.log('Parser:', JSON.stringify(parseCommand('.weather Lahore')));
  console.log('Owner check (ajnabee):', isOwner({ key: { remoteJid: '923001112233@s.whatsapp.net' } }, '923009998877'));
  console.log('Owner check (malik):', isOwner({ key: { remoteJid: '923009998877@s.whatsapp.net' } }, '923009998877'));
  ytDlpAvailable().then((ok) => console.log('yt-dlp is machine par:', ok ? 'hai' : 'nahi hai (.yt/.tiktok/.song ke liye lagana hoga)'));
  process.exit(0);
}

async function start() {
  const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
    fetchLatestBaileysVersion,
  } = require('@whiskeysockets/baileys');
  const pino = require('pino');

  if (!OWNER_NUMBER) {
    console.log('⚠️  OWNER_NUMBER .env mein nahi diya. Bot sirf apni chat (fromMe) ki command chalaye ga.');
    console.log('   .env.example ko .env bana kar malik ka number likho, masalan OWNER_NUMBER=923001234567');
  }

  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: undefined }));

  const sock = makeWASocket({
    version,
    auth: state,
    logger: pino({ level: 'silent' }),
    browser: ['Episode Kahani Bot', 'Chrome', '1.0.0'],
    markOnlineOnConnect: false,
  });

  sockRef = sock;
  initFeatures(sock);
  sock.ev.on('group-participants.update', (u)=>handleParticipants(sock,u).catch(()=>{}));
  sock.ev.on('creds.update', saveCreds);

  // Pairing code wala tareeqa: number pehle se registered na ho to code maango.
  if (usePairing && !sock.authState.creds.registered && !process.env.PAIR_TOKEN) {
    if (!PHONE_NUMBER) {
      console.log('❌ Pairing code ke liye .env mein PHONE_NUMBER do (bot wala number, mulk code ke saath).');
      console.log('   Ya QR ke liye chalao: npm run qr');
      process.exit(1);
    }
    setTimeout(async () => {
      try {
        const code = await sock.requestPairingCode(PHONE_NUMBER);
        console.log('\n========================================');
        console.log('  PAIRING CODE:', code);
        console.log('========================================');
        console.log('Phone par: WhatsApp > Settings > Linked Devices > Link a Device');
        console.log('> Link with phone number instead > ye code likho.');
        console.log('Code thodi dair mein khatam ho jata hai, foran lagao.\n');
      } catch (err) {
        console.error('Pairing code nahi mila:', err.message);
        console.error('Number sahi likha hai? Mulk code ke saath ho, masalan 923001234567. Phir dobara chalao.');
      }
    }, 3000);
  }

  sock.ev.on('connection.update', (update) => {
    const { connection, lastDisconnect, qr } = update;
    if (qr && !usePairing) {
      console.log('\nQR scan karo: WhatsApp > Settings > Linked Devices > Link a Device\n');
      console.log('QR mode Railway par band hai, pairing code istemal karo.');
    }
    if (connection) connState = connection;
    if (connection === 'open') { pairCode='';
      console.log('✅ Bot jur gaya. Kisi chat mein .menu likh kar test karo (sirf malik ka number chalega).');
    }
    if (connection === 'close') {
      const status = lastDisconnect && lastDisconnect.error && lastDisconnect.error.output
        ? lastDisconnect.error.output.statusCode : 0;
      if (status === DisconnectReason.loggedOut) {
        console.log('❌ WhatsApp se logout ho gaya. auth_info folder hata kar dobara joro.');
        process.exit(1);
      }
      console.log('Connection band hua, 5 second mein dobara koshish...');
      setTimeout(start, 5000);
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const msg of messages) {
      try {
        if (!msg.message) continue;
        const jid = msg.key.remoteJid || '';
        if (jid.endsWith('@broadcast') || jid === 'status@broadcast') continue;
        const owner = isOwner(msg, OWNER_NUMBER);
        // Khufia number wali chat: malik ki bot se private chat ya apni chat.
        const chatNum = normalizeNumber(jid.split('@')[0].split(':')[0]);
        const pinChat = jid.endsWith('@s.whatsapp.net') &&
          (chatNum === OWNER_NUMBER || chatNum === PHONE_NUMBER);
        if (isVoiceMessage(msg)) {
          if (!owner) continue; // awaaz bhi sirf malik number se
          if (!Lock.isUnlocked()) { await Lock.askPin(sock, jid); continue; }
          Lock.touchSession();
          await handleVoice(sock, msg, handleCommand);
          continue;
        }
        const text = messageText(msg);
        // Sirf number = khufia number ki koshish: delete + jaanch (lib/lock.js)
        if (owner && pinChat && await Lock.handlePinAttempt(sock, msg, text)) continue;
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
        console.error('Message handle fail:', err.message);
      }
    }
  });
}

start().catch((err) => {
  console.error('Bot start nahi hua:', err.message);
  process.exit(1);
});
