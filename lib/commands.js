'use strict';
const fs = require('fs');
const {
  fetchJson, fetchText, parseRss, ytDlp, tmpFile, fileSizeMb, formatUptime,
  normalizeNumber, normalizePkMobile,
} = require('./utils');
const { speakReply } = require('./tts');

const F=require('./features');
const V=require('./voice');
const Lock=require('./lock');
const STARTED_AT = Date.now();
const MAX_SEND_MB = 15; // WhatsApp par is se bari file aam tor par nahi jati

const MENU = `🤖 *Apna WhatsApp Bot*
Sirf malik ke number ki command chalti hai.

*.menu* — ye list
*.ping* — bot zinda hai ya nahi, speed aur uptime
*.sticker* — tasveer ke saath ya tasveer ko reply karke bhejo, sticker ban jaye ga
*.weather <shehar>* — mausam, masalan .weather Lahore
*.news* — taza khabrein (BBC Urdu)
*.cricket* — cricket ki taza khabrein; live score ke liye API key chahiye (README dekho)
*.remind 10m <kaam>* — yaad dahani, masalan .remind 30m chai
*.calc <hisaab>* — masalan .calc 250*4+100
*.tr <text>* — Urdu/English tarjuma, masalan .tr mujhe kal jana hai
*.send 03001234567* — is number ko salaam + awaaz wala message bhejo. Urdu/Roman mein bhi: میسج بھیجو 03001234567 ya Message sand kro 03001234567. Ya pehle sirf number bhejo, phir likho: Message sand kro
*.auto on/off* — khudkaar jawab (salam waghera)
*.pin set <number>* — khufia number wala tala; phir pehle number, sahi ho to bot tayyar. .pin lock / .pin status
*.voice status/enroll* — awaaz wala kaam, voice note se command
*.group on/off* — group mein khush aamdeed, bure lafz/link rok (bot admin ho)
*.yt <link>* — YouTube video ki maloomat aur download (chhoti video)
*.tiktok <link>* — TikTok video download
*.song <naam>* — gaana dhoondh kar audio bhejo, masalan .song dil diyan gallan`;

async function reply(sock, jid, text, quoted) {
  return sock.sendMessage(jid, { text }, quoted ? { quoted } : {});
}

// Quoted ya apni tasveer ka media message nikalo (.sticker ke liye)
function findImageMessage(msg) {
  const m = msg.message || {};
  if (m.imageMessage) return msg;
  const quoted = m.extendedTextMessage && m.extendedTextMessage.contextInfo && m.extendedTextMessage.contextInfo.quotedMessage;
  if (quoted && quoted.imageMessage) {
    return { key: msg.key, message: quoted };
  }
  return null;
}

async function cmdSticker(sock, jid, msg) {
  const imageMsg = findImageMessage(msg);
  if (!imageMsg) {
    return reply(sock, jid, 'Tasveer bhejo aur caption mein .sticker likho, ya kisi tasveer ko reply karke .sticker likho.', msg);
  }
  const declared = Number((imageMsg.message.imageMessage || {}).fileLength || 0);
  if (declared > 10 * 1024 * 1024) return reply(sock, jid, 'Tasveer bohat bari hai (had 10 MB), chhoti bhejo.', msg);
  const { downloadMediaMessage } = require('@whiskeysockets/baileys');
  const buffer = await downloadMediaMessage(imageMsg, 'buffer', {});
  if (!buffer || buffer.length > 10 * 1024 * 1024) return reply(sock, jid, 'Tasveer bohat bari hai (had 10 MB), chhoti bhejo.', msg);
  const sharp = require('sharp');
  const webp = await sharp(buffer, { limitInputPixels: 25000000 })
    .resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .webp()
    .toBuffer();
  return sock.sendMessage(jid, { sticker: webp }, { quoted: msg });
}

const WEATHER_CODES = {
  0: 'Saaf aasman ☀️', 1: 'Zyada tar saaf 🌤️', 2: 'Kuch badal ⛅', 3: 'Badal chhaye hue ☁️',
  45: 'Dhund 🌫️', 48: 'Dhund 🌫️', 51: 'Halki boonda baandi 🌦️', 53: 'Boonda baandi 🌦️',
  55: 'Boonda baandi 🌦️', 61: 'Halki barish 🌧️', 63: 'Barish 🌧️', 65: 'Tez barish 🌧️',
  71: 'Halki barf ❄️', 73: 'Barf ❄️', 75: 'Tez barf ❄️', 80: 'Barish ke chheentay 🌦️',
  81: 'Barish 🌧️', 82: 'Tez barish 🌧️', 95: 'Garaj chamak ke saath barish ⛈️',
  96: 'Garaj chamak, olon ke saath ⛈️', 99: 'Garaj chamak, olon ke saath ⛈️',
};

async function cmdWeather(sock, jid, msg, args) {
  const city = args || 'Lahore';
  const geo = await fetchJson(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=en&format=json`);
  if (!geo.results || !geo.results.length) {
    return reply(sock, jid, `Shehar nahi mila: ${city}. Naam English mein likh kar dekho, masalan .weather Mian Channu`, msg);
  }
  const place = geo.results[0];
  const data = await fetchJson(
    `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}` +
    '&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m' +
    '&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=1'
  );
  const c = data.current, d = data.daily;
  const text =
    `🌦️ *${place.name}${place.country ? ', ' + place.country : ''} ka mausam*\n` +
    `${WEATHER_CODES[c.weather_code] || 'Mausam code ' + c.weather_code}\n` +
    `🌡️ Abhi: ${Math.round(c.temperature_2m)}°C (aaj ${Math.round(d.temperature_2m_min[0])}°C se ${Math.round(d.temperature_2m_max[0])}°C)\n` +
    `💧 Nami: ${c.relative_humidity_2m}%\n` +
    `💨 Hawa: ${Math.round(c.wind_speed_10m)} km/h\n` +
    `🌧️ Barish ka imkan: ${d.precipitation_probability_max[0] ?? 0}%`;
  return reply(sock, jid, text, msg);
}

async function cmdNews(sock, jid, msg) {
  const xml = await fetchText('https://feeds.bbci.co.uk/urdu/rss.xml');
  const items = parseRss(xml, 6);
  if (!items.length) return reply(sock, jid, 'Khabrein abhi nahi mil sakin, thodi dair baad phir koshish karo.', msg);
  const lines = items.map((it, i) => `${i + 1}. ${it.title}${it.link ? `\n${it.link}` : ''}`);
  return reply(sock, jid, `📰 *Taza khabrein (BBC Urdu)*\n\n${lines.join('\n\n')}`, msg);
}

async function cmdCricket(sock, jid, msg) {
  const key = process.env.CRICKET_API_KEY;
  if (key) {
    // cricapi.com ki muft key se live score. Key .env mein CRICKET_API_KEY rakho.
    const data = await fetchJson(`https://api.cricapi.com/v1/currentMatches?apikey=${encodeURIComponent(key)}&offset=0`);
    const matches = (data.data || []).slice(0, 5);
    if (!matches.length) return reply(sock, jid, '🏏 Abhi koi live match nahi chal raha.', msg);
    const lines = matches.map((m) => {
      const scores = (m.score || []).map((s) => `${s.inning}: ${s.r}/${s.w} (${s.o} over)`).join('\n');
      return `*${m.name}*\n${m.status || ''}${scores ? '\n' + scores : ''}`;
    });
    return reply(sock, jid, `🏏 *Live cricket*\n\n${lines.join('\n\n')}`, msg);
  }
  // Bina key ke live score ka koi bharosay wala muft zariya nahi.
  // Is liye cricket ki taza khabrein di jati hain, live score nahi.
  const xml = await fetchText('https://www.espncricinfo.com/rss/content/story/feeds/0.xml');
  const items = parseRss(xml, 6);
  if (!items.length) return reply(sock, jid, 'Cricket ki khabrein abhi nahi mil sakin.', msg);
  const lines = items.map((it, i) => `${i + 1}. ${it.title}${it.link ? `\n${it.link}` : ''}`);
  return reply(sock, jid,
    `🏏 *Cricket ki taza khabrein*\n(Live score ke liye muft API key chahiye, README mein tareeqa likha hai.)\n\n${lines.join('\n\n')}`, msg);
}

// yt-dlp se video/audio download karke bhejo. Bari file ho to sirf maloomat.
async function downloadAndSend(sock, jid, msg, target, kind) {
  if (process.env.DISABLE_DOWNLOADS === '1') return reply(sock, jid, 'Download wali command is machine par band hai (muft credit bachane ke liye).', msg);
  await reply(sock, jid, '⏳ Download ho raha hai, thoda intezaar karo...', msg);
  const out = tmpFile(kind === 'audio' ? 'mp3' : 'mp4');
  const args = kind === 'audio'
    ? ['-x', '--audio-format', 'mp3', '--audio-quality', '5', '--no-playlist', '-o', out, target]
    : ['-f', 'best[ext=mp4][height<=480]/best[height<=480]/best', '--no-playlist', '-o', out, target];
  try {
    await ytDlp(args, 240000);
  } catch (err) {
    try { fs.unlinkSync(out); } catch {}
    const why = err.code === 'ENOENT'
      ? 'is machine par yt-dlp nahi laga. README mein lagane ka tareeqa hai.'
      : 'link khula nahi ya video band hai. Link dobara check karo.';
    return reply(sock, jid, `❌ Download nahi hua: ${why}`, msg);
  }
  const mb = fileSizeMb(out);
  if (!mb) return reply(sock, jid, '❌ File bani nahi. Link dobara check karo.', msg);
  if (mb > MAX_SEND_MB) {
    try { fs.unlinkSync(out); } catch {}
    return reply(sock, jid, `⚠️ File ${mb.toFixed(1)} MB hai, WhatsApp par itni bari nahi jati (had ${MAX_SEND_MB} MB). Chhoti video ka link bhejo.`, msg);
  }
  try {
    if (kind === 'audio') {
      await sock.sendMessage(jid, { audio: fs.readFileSync(out), mimetype: 'audio/mpeg' }, { quoted: msg });
    } else {
      await sock.sendMessage(jid, { video: fs.readFileSync(out), mimetype: 'video/mp4' }, { quoted: msg });
    }
  } finally {
    try { fs.unlinkSync(out); } catch {}
  }
}

async function cmdYt(sock, jid, msg, args) {
  if (!/^https?:\/\//.test(args)) return reply(sock, jid, 'YouTube ka link bhejo, masalan .yt https://youtu.be/xxxx', msg);
  // Pehle maloomat, phir download ki koshish
  try {
    const { stdout } = await ytDlp(['-j', '--no-playlist', args], 60000);
    const info = JSON.parse(stdout);
    const mins = info.duration ? `${Math.floor(info.duration / 60)}:${String(info.duration % 60).padStart(2, '0')}` : '?';
    await reply(sock, jid, `🎬 *${info.title || 'Video'}*\nChannel: ${info.uploader || '?'}\nWaqt: ${mins}`, msg);
  } catch (err) {
    if (err.code === 'ENOENT') return reply(sock, jid, '❌ Is machine par yt-dlp nahi laga. README mein lagane ka tareeqa hai.', msg);
    // maloomat na mile to bhi download ki koshish hogi
  }
  return downloadAndSend(sock, jid, msg, args, 'video');
}

async function cmdTiktok(sock, jid, msg, args) {
  if (!/^https?:\/\//.test(args)) return reply(sock, jid, 'TikTok ka link bhejo, masalan .tiktok https://www.tiktok.com/@user/video/xxxx', msg);
  return downloadAndSend(sock, jid, msg, args, 'video');
}

async function cmdSong(sock, jid, msg, args) {
  if (!args) return reply(sock, jid, 'Gaane ka naam likho, masalan .song dil diyan gallan', msg);
  return downloadAndSend(sock, jid, msg, `ytsearch1:${args}`, 'audio');
}

/*
 * Malik ka hukm (2026-12-27): ".send 03001234567" ya Urdu mein
 * "میسج بھیجو 03001234567" likho, bot us number ko khud message
 * bhej de. Pehle likha salaam, phir awaaz wala message. Awaaz na
 * bane to wohi baat likh kar bhej do aur malik ko sach batao.
 * Sirf malik chala sakta hai (index.js ka owner + PIN check);
 * aam banda ye likhe to hukm nahi chalta, aam jawab wala rasta
 * chalta hai. Ghalat number par kuch nahi jata.
 */
const SEND_SALAAM = 'السلام علیکم ورحمۃ اللہ وبرکاتہ';
const SEND_VOICE_TEXT = 'السلام علیکم ورحمۃ اللہ وبرکاتہ۔ میں جاوید کا اے آئی اسسٹنٹ ہوں۔ وہ آپ سے بات کرنا چاہ رہے ہیں۔ اگر آپ فارغ ہیں تو بتا دیں، میں ان کو پیغام بھیج دوں گا۔';
const SEND_FALLBACK_TEXT = 'السلام علیکم ورحمۃ اللہ وبرکاتہ۔ میں جاوید کا اے آئی اسسٹنٹ ہوں۔ وہ آپ سے بات کرنا چاہ رہے ہیں۔ اگر آپ فارغ ہیں تو بتا دیں، میں ان کو پیغام بھیج دوں گا۔';
const SEND_COOLDOWN_MS = 30000; // wohi number galti se dobara na jaye
const lastSendAt = new Map();

async function cmdSend(sock, jid, msg, args) {
  // Hukm sirf malik ki private chat se: group mein number likhna
  // sab ke saamne hai, wahan se kisi ko message nahi bhejna.
  if (!jid.endsWith('@s.whatsapp.net') && !jid.endsWith('@lid')) {
    return reply(sock, jid, 'Ye hukm group mein nahi chalta. Meri private chat mein likho: Message sand kro 03001234567 ya میسج بھیجو 03001234567', msg);
  }
  const target = normalizePkMobile(args);
  if (!target) {
    return reply(sock, jid,
      '❌ Number sahi nahi laga, kuch nahi bheja.\nPakistani mobile number is tarah likho:\nMessage sand kro 03001234567\nya\nمیسج بھیجو 03001234567', msg);
  }
  if (target === normalizeNumber(process.env.PHONE_NUMBER)) {
    return reply(sock, jid, '❌ Ye bot ka apna number hai, is par message nahi bheja. Doosra number likho.', msg);
  }
  const since = Date.now() - (lastSendAt.get(target) || 0);
  if (since < SEND_COOLDOWN_MS) {
    return reply(sock, jid, `⏳ Is number ko abhi message bheja tha. ${Math.ceil((SEND_COOLDOWN_MS - since) / 1000)} second baad dobara bhejna ho to phir likho.`, msg);
  }
  const targetJid = target + '@s.whatsapp.net';
  // Number WhatsApp par hai bhi ya nahi, pehle jaanch lo: na ho to
  // kuch na bhejo aur malik ko saaf batao. Jaanch khud fail ho jaye
  // (network) to bhejne ki koshish phir bhi karo.
  if (typeof sock.onWhatsApp === 'function') {
    try {
      const found = await sock.onWhatsApp(targetJid);
      if (Array.isArray(found) && (!found.length || !found[0].exists)) {
        return reply(sock, jid, `❌ +${target} WhatsApp par nahi mila, kuch nahi bheja. Number dobara check karo.`, msg);
      }
    } catch (e) { console.error('.send WhatsApp jaanch fail (bhejne ki koshish hogi):', e.message); }
  }
  // 1) Likha salaam
  try {
    await sock.sendMessage(targetJid, { text: SEND_SALAAM });
  } catch (err) {
    console.error('.send salaam fail:', err.message);
    return reply(sock, jid, `❌ +${target} ko message nahi gaya: ${err.message}`, msg);
  }
  lastSendAt.set(target, Date.now());
  // 2) Awaaz wala message (maujooda Ambreen wala rasta).
  // Javaid ka hukm 2026-12-27: ye awaaz "ek dafa sunne wali"
  // (viewOnce) ho, samne wala ek dafa sun le to dobara na chale.
  // Baileys voice note (ptt) par viewOnce deta hai; aam audio
  // file par nahi lagta. Pahunchna pehle hai: viewOnce wala
  // bhejna fail ho jaye to wohi awaaz aam tareeqe se bhej do
  // aur malik ko sach batao.
  let voiceGaya = false, voiceWajah = '', voiceEkDafa = false;
  try {
    const voice = await speakReply(SEND_VOICE_TEXT, 'ur');
    if (voice && voice.voiceLimitExhausted) {
      voiceWajah = 'awaaz ki had khatam hai';
    } else {
      const vbuf = Buffer.isBuffer(voice) ? voice : voice && voice.buffer;
      if (vbuf && vbuf.length > 1000) {
        const content = {
          audio: vbuf,
          mimetype: (!Buffer.isBuffer(voice) && voice.mimetype) || 'audio/mpeg',
          ptt: !Buffer.isBuffer(voice) ? !!voice.ptt : false,
        };
        if (!Buffer.isBuffer(voice) && voice.seconds) content.seconds = voice.seconds;
        if (content.ptt) {
          try {
            await sock.sendMessage(targetJid, { ...content, viewOnce: true });
            voiceGaya = true;
            voiceEkDafa = true;
          } catch (err) {
            console.error('.send ek-dafa awaaz fail, aam awaaz bheej raha:', err.message);
            await sock.sendMessage(targetJid, content);
            voiceGaya = true;
          }
        } else {
          await sock.sendMessage(targetJid, content);
          voiceGaya = true;
        }
      } else voiceWajah = 'awaaz bani nahi';
    }
  } catch (err) {
    voiceWajah = err.message;
    console.error('.send awaaz fail:', err.message);
  }
  if (voiceGaya) {
    return reply(sock, jid, `✅ Message bhej diya gaya: +${target}\nPehle salaam likha gaya, phir awaaz wala message gaya${voiceEkDafa ? ' (ek dafa sunne wala, dobara nahi chale ga)' : ' (aam awaaz gayi, ek-dafa wala is par nahi laga)'}.`, msg);
  }
  // Awaaz na bane to wohi baat likh kar bhej do, malik ko sach batao.
  try {
    await sock.sendMessage(targetJid, { text: SEND_FALLBACK_TEXT });
    return reply(sock, jid,
      `✅ Message bhej diya gaya: +${target}\nSalaam likha gaya. Awaaz nahi ban saki (${voiceWajah}), is liye wohi baat likh kar bhej di hai.`, msg);
  } catch (err) {
    console.error('.send likha mutabadil fail:', err.message);
    return reply(sock, jid,
      `⚠️ +${target} ko sirf salaam gaya. Awaaz bhi nahi bani (${voiceWajah}) aur likha message bhi nahi gaya: ${err.message}`, msg);
  }
}

const COMMANDS = {
  menu: (sock, jid, msg) => reply(sock, jid, MENU, msg),
  help: (sock, jid, msg) => reply(sock, jid, MENU, msg),
  ping: (sock, jid, msg) => reply(sock, jid,
    `🏓 Pong! Bot zinda hai.\nChal raha hai: ${formatUptime(Date.now() - STARTED_AT)} se.`, msg),
  sticker: cmdSticker,
  weather: cmdWeather,
  news: cmdNews,
  cricket: cmdCricket,
  remind:(s,j,m,a)=>F.cmdRemind(s,j,m,a,reply),
  calc:(s,j,m,a)=>F.cmdCalc(s,j,m,a,reply),
  tr:(s,j,m,a)=>F.cmdTranslate(s,j,m,a,reply),
  translate:(s,j,m,a)=>F.cmdTranslate(s,j,m,a,reply),
  send: cmdSend,
  auto:(s,j,m,a)=>F.cmdAuto(s,j,m,a,reply),
  group:(s,j,m,a)=>F.cmdGroup(s,j,m,a,reply),
  voice:(s,j,m,a)=>V.cmdVoice(s,j,m,a,reply),
  pin:(s,j,m,a)=>Lock.cmdPin(s,j,m,a,reply),
  lock:(s,j,m,a)=>Lock.cmdPin(s,j,m,'lock',reply),
  yt: cmdYt,
  tiktok: cmdTiktok,
  song: cmdSong,
};

async function handleCommand(sock, msg, parsed) {
  const jid = msg.key.remoteJid;
  const fn = COMMANDS[parsed.name];
  if (!fn) {
    return reply(sock, jid, `Ye command nahi hai: .${parsed.name}\nList ke liye .menu likho.`, msg);
  }
  try {
    await fn(sock, jid, msg, parsed.args);
  } catch (err) {
    console.error(`Command .${parsed.name} fail:`, err.message);
    try { await reply(sock, jid, `❌ .${parsed.name} nahi chala: ${err.message}`, msg); } catch {}
  }
}

module.exports = { COMMANDS, MENU, handleCommand, cmdSend, SEND_SALAAM, SEND_VOICE_TEXT, SEND_FALLBACK_TEXT };
