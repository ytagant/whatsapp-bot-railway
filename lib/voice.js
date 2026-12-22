'use strict';
/*
 * Voice notes -> text -> command.
 * Transcription uses a Whisper API key from env (GROQ_API_KEY preferred,
 * free tier; or OPENAI_API_KEY). Without a key the bot says so plainly
 * instead of pretending. Local Whisper is too heavy for the free
 * 384 MB Railway container.
 *
 * Voice matching here is a SIMPLE similarity check only (enrolled sample
 * vs new note: duration, size rate and a coarse byte-energy profile).
 * It is NOT proof of identity: a similar voice, or a recording, can pass.
 * Real protection stays the owner-number check in index.js — voice
 * commands only run for messages from the owner number / own chat.
 */
const fs = require('fs');
const path = require('path');

const STATE_FILE = process.env.STATE_FILE ||
  path.join(path.dirname(process.env.AUTH_DIR || path.join(__dirname, '..', 'auth_info')), 'bot-state.json');

function readState() { try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch { return {}; } }
function writeState(patch) {
  const s = { ...readState(), ...patch };
  try { fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true }); fs.writeFileSync(STATE_FILE, JSON.stringify(s)); } catch {}
  return s;
}

function isVoiceMessage(msg) {
  const m = msg.message || {};
  return !!(m.audioMessage && (m.audioMessage.ptt || m.audioMessage.mimetype || '').toString().includes('ogg') || m.audioMessage);
}
function voiceSeconds(msg) {
  const a = (msg.message || {}).audioMessage || {};
  return Number(a.seconds || 0);
}

// Coarse profile: 16 buckets of average byte energy. Crude on purpose.
function profile(buffer, seconds) {
  const buckets = new Array(16).fill(0);
  const counts = new Array(16).fill(0);
  const step = Math.max(1, Math.floor(buffer.length / 20000));
  for (let i = 0; i < buffer.length; i += step) {
    const b = Math.min(15, Math.floor((i / buffer.length) * 16));
    buckets[b] += Math.abs(buffer[i] - 128); counts[b]++;
  }
  return {
    seconds,
    bytesPerSecond: seconds > 0 ? Math.round(buffer.length / seconds) : buffer.length,
    energy: buckets.map((v, i) => Math.round((counts[i] ? v / counts[i] : 0) * 10) / 10),
  };
}
function similarity(a, b) {
  if (!a || !b) return null;
  let diff = 0;
  for (let i = 0; i < 16; i++) diff += Math.abs((a.energy[i] || 0) - (b.energy[i] || 0));
  const energyScore = Math.max(0, 100 - diff * 2);
  const rateRatio = Math.min(a.bytesPerSecond, b.bytesPerSecond) / Math.max(a.bytesPerSecond, b.bytesPerSecond || 1);
  return Math.round(energyScore * 0.7 + rateRatio * 100 * 0.3);
}

async function transcribe(buffer) {
  const groq = process.env.GROQ_API_KEY;
  const openai = process.env.OPENAI_API_KEY;
  if (!groq && !openai) return null;
  const url = groq
    ? 'https://api.groq.com/openai/v1/audio/transcriptions'
    : 'https://api.openai.com/v1/audio/transcriptions';
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: 'audio/ogg' }), 'voice.ogg');
  form.append('model', groq ? 'whisper-large-v3-turbo' : 'whisper-1');
  form.append('language', process.env.VOICE_LANGUAGE || 'ur');
  const res = await fetch(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${groq || openai}` },
    body: form,
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) throw new Error(`Transcription HTTP ${res.status}`);
  const data = await res.json();
  return (data.text || '').trim();
}

// Spoken words -> dot command. ".menu", "menu", "mausam Lahore" etc.
const SPOKEN = [
  [/^(menu|list|fehrist)\b/i, 'menu'],
  [/^(ping|zinda)\b/i, 'ping'],
  [/^(weather|mausam|mosam)\s*(.*)$/i, 'weather'],
  [/^(news|khabrein|khabren)\b/i, 'news'],
  [/^(cricket)\b/i, 'cricket'],
  [/^(calc|hisaab|hisab)\s+(.+)$/i, 'calc'],
  [/^(remind|yaad)\s+(.+)$/i, 'remind'],
];
function spokenToCommand(text) {
  const t = String(text || '').trim().replace(/^[.\s]+/, '');
  for (const [re, name] of SPOKEN) {
    const m = t.match(re);
    if (m) return { name, args: (m[2] || '').trim() };
  }
  return null;
}

async function downloadVoice(msg) {
  const { downloadMediaMessage } = require('@whiskeysockets/baileys');
  return downloadMediaMessage(msg, 'buffer', {});
}

// .voice enroll (reply to own voice note) | .voice status
async function cmdVoice(sock, jid, msg, args, reply) {
  const state = readState();
  if (/^status$/i.test(args || '')) {
    const hasKey = !!(process.env.GROQ_API_KEY || process.env.OPENAI_API_KEY);
    return reply(sock, jid,
      `🎙️ Awaaz wala kaam: ${hasKey ? 'key lagi hai, voice note likhai mein badle ga' : 'abhi band hai, muft GROQ_API_KEY lagani hogi'}\n` +
      `Awaaz milan sample: ${state.voiceProfile ? 'laga hua hai' : 'nahi laga (.voice enroll)'}\n` +
      'Note: awaaz milan pakka saboot nahi, milti julti awaaz bhi chal sakti hai. Asal hifazat malik number wali hai.', msg);
  }
  if (/^enroll$/i.test(args || '')) {
    const quoted = msg.message && msg.message.extendedTextMessage &&
      msg.message.extendedTextMessage.contextInfo &&
      msg.message.extendedTextMessage.contextInfo.quotedMessage;
    if (!quoted || !quoted.audioMessage) {
      return reply(sock, jid, 'Apne voice note ko reply karke .voice enroll likho, wo sample ban jaye ga.', msg);
    }
    const buffer = await downloadVoice({ key: msg.key, message: quoted });
    const secs = Number(quoted.audioMessage.seconds || 0);
    writeState({ voiceProfile: profile(buffer, secs) });
    return reply(sock, jid, '🎙️ Awaaz ka sample lag gaya. Ye sirf milan ki jaanch hai, pakka saboot nahi.', msg);
  }
  return reply(sock, jid, '.voice status ya voice note ko reply karke .voice enroll likho.', msg);
}

// Owner voice note: transcribe, show text + similarity, run command if spoken.
async function handleVoice(sock, msg, handleCommand) {
  const jid = msg.key.remoteJid;
  const declared = Number(((msg.message || {}).audioMessage || {}).fileLength || 0);
  if (voiceSeconds(msg) > 300 || declared > 16 * 1024 * 1024) {
    await sock.sendMessage(jid, { text: '🎙️ Voice note bohat lamba/bara hai, chhota bhejo.' }, { quoted: msg });
    return true;
  }
  const buffer = await downloadVoice(msg);
  if (!buffer || buffer.length > 16 * 1024 * 1024) {
    await sock.sendMessage(jid, { text: '🎙️ Voice note bohat bara hai, chhota bhejo.' }, { quoted: msg });
    return true;
  }
  const state = readState();
  const sim = state.voiceProfile ? similarity(state.voiceProfile, profile(buffer, voiceSeconds(msg))) : null;
  let text = null;
  try { text = await transcribe(buffer); } catch (e) {
    await sock.sendMessage(jid, { text: `🎙️ Awaaz likhai mein nahi badli: ${e.message}` }, { quoted: msg });
    return true;
  }
  if (text === null) {
    await sock.sendMessage(jid, {
      text: '🎙️ Voice note mila, lekin awaaz ko likhai mein badalne ki muft key abhi nahi lagi (GROQ_API_KEY). Key lagte hi voice se command chalegi.',
    }, { quoted: msg });
    return true;
  }
  const simLine = sim === null ? '' : `\nAwaaz milan: ${sim}% (pakka saboot nahi)`;
  await sock.sendMessage(jid, { text: `🎙️ Aap ne kaha: "${text}"${simLine}` }, { quoted: msg });
  const parsed = spokenToCommand(text);
  if (parsed) await handleCommand(sock, msg, parsed);
  return true;
}

module.exports = { isVoiceMessage, cmdVoice, handleVoice, spokenToCommand, similarity, profile };
