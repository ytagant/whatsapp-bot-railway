'use strict';
/*
 * Clickable options POLL se (owner order 2026-12-25 shaam).
 * listMessage ghair-rasmi (Baileys) client se WhatsApp chup chaap
 * hata deta hai — 18:27 screenshot mein sirf "آپشن چنیں:" gaya,
 * button/list bilkul nahi dikha. Poll WhatsApp par dikhta hai aur
 * option par tap karne se vote khud bot ko aa jata hai, numbering
 * bilkul nahi.
 *
 * Baileys 6.7.18 mein poll vote ki decryption khudkaar NAHI hai
 * (process-message mein woh hissa commented out hai): vote
 * messages.upsert mein pollUpdateMessage ban kar aata hai, hum
 * khud decryptPollVote se kholte hain. Us ke liye poll banane
 * walay message ka messageSecret chahiye, is liye bheja gaya poll
 * message yahan in-memory store mein rakha jata hai (restart par
 * purane poll ke vote nahi khulenge — banda salaam/menu likh kar
 * naya poll le le ga; ye had qabool hai).
 *
 * Poll ki hadein: zyada se zyada 12 options, kam se kam 2. Bari
 * list (13 division) barabar hisson mein bantti hai (7 + 6),
 * har poll par "حصہ 1/2" likha aata hai, kisi par bhi vote chalega.
 */
const POLL_MAX = 12;
const STORE_TTL_MS = 2 * 60 * 60 * 1000;
const store = new Map(); // pollMsgId -> { jid, chatKey, rows, message, key, at, processed:Set }

const PART_WORD = {
  ur: (i, n) => `حصہ ${i}/${n}`,
  pa: (i, n) => `حصہ ${i}/${n}`,
  roman: (i, n) => `Hissa ${i}/${n}`,
  en: (i, n) => `Part ${i}/${n}`,
  ar: (i, n) => `الجزء ${i}/${n}`,
};

function pruneStore() {
  const now = Date.now();
  for (const [k, v] of store) if (now - v.at > STORE_TTL_MS) store.delete(k);
  while (store.size > 500) store.delete(store.keys().next().value);
}

// Rows ko poll hisson mein baanto: har hissa 2..12 options.
function chunkRows(rows) {
  if (rows.length <= POLL_MAX) return [rows];
  const chunks = Math.ceil(rows.length / POLL_MAX);
  const per = Math.ceil(rows.length / chunks);
  const out = [];
  for (let i = 0; i < rows.length; i += per) out.push(rows.slice(i, i + per));
  return out;
}

/*
 * Poll bhejo. opts: { text (poll ka naam/sawal), rows:[{id,title}],
 * chatKey, lang, fallbackText, fallbackInstruction }
 * Wapas 'poll' ya 'text-fallback'. Poll bhejna fail ho to saada
 * message baghair numbering (option ke naam + tap/naam hidayat).
 */
async function sendPollList(sock, jid, msg, opts) {
  const rows = (opts.rows || []).filter((r) => r && r.id && r.title);
  const fallback = opts.fallbackText
    || [opts.text, '', ...rows.map((r) => r.title), '', opts.fallbackInstruction || '']
      .filter(Boolean).join('\n');
  const sendOpts = msg ? { quoted: msg } : {};
  if (rows.length < 2) {
    await sock.sendMessage(jid, { text: fallback }, sendOpts);
    return 'text-fallback';
  }
  const chunks = chunkRows(rows);
  const partWord = PART_WORD[opts.lang] || PART_WORD.ur;
  try {
    for (let i = 0; i < chunks.length; i++) {
      const name = chunks.length > 1
        ? `${opts.text} (${partWord(i + 1, chunks.length)})`
        : String(opts.text);
      const sent = await sock.sendMessage(jid, {
        poll: {
          name: name.slice(0, 255),
          values: chunks[i].map((r) => String(r.title).slice(0, 100)),
          selectableCount: 1,
        },
      }, sendOpts);
      if (sent && sent.key && sent.key.id) {
        pruneStore();
        store.set(String(sent.key.id), {
          jid,
          chatKey: opts.chatKey || jid,
          rows: chunks[i],
          message: sent.message || null,
          key: sent.key,
          at: Date.now(),
          processed: new Set(),
        });
        console.log(`Poll gaya: id=${sent.key.id} options=${chunks[i].map((r) => r.id).join(',')}`);
      }
    }
    return 'poll';
  } catch (e) {
    console.error('Poll bhejna fail, saada message:', e.message);
    await sock.sendMessage(jid, { text: fallback }, sendOpts);
    return 'text-fallback';
  }
}

// makeWASocket ke getMessage callback ke liye: poll creation
// message wapas do (retry/decryption ke kaam aata hai).
function getStoredMessage(key) {
  if (!key || !key.id) return undefined;
  const entry = store.get(String(key.id));
  return entry ? entry.message || undefined : undefined;
}

function normalizeJid(jid) {
  // Device wala hissa hatao: 92300:12@s.whatsapp.net -> 92300@s.whatsapp.net
  return String(jid || '').replace(/:\d+@/, '@');
}

/*
 * Aaye hue poll vote ko kholo aur chuna gaya option nikalo.
 * msg = messages.upsert wala message jis mein pollUpdateMessage ho.
 * Wapas { entry, row, voterJid } ya null (purana/ajnabee poll,
 * vote hataya gaya, ya wohi vote dobara — double process nahi).
 */
function decodePollVote(sock, msg) {
  const content = (msg && msg.message) || {};
  const update = content.pollUpdateMessage;
  if (!update || !update.pollCreationMessageKey || !update.vote) return null;
  const pollId = String(update.pollCreationMessageKey.id || '');
  const entry = store.get(pollId);
  if (!entry || !entry.message) {
    console.log(`Poll vote aaya magar poll store mein nahi (restart ke baad ka purana poll?): id=${pollId}`);
    return null;
  }
  const jid = (msg.key && msg.key.remoteJid) || '';
  if (jid !== entry.jid) return null; // doosri chat ka vote nahi chalega
  const meId = normalizeJid(sock && sock.user && sock.user.id);
  const voterJid = normalizeJid((msg.key && (msg.key.participant || msg.key.remoteJid)) || '');
  const pollEncKey = entry.message.messageContextInfo
    && entry.message.messageContextInfo.messageSecret;
  if (!pollEncKey || !meId || !voterJid) return null;
  let voteMsg;
  try {
    const { decryptPollVote, getAggregateVotesInPollMessage } = require('@whiskeysockets/baileys');
    voteMsg = decryptPollVote(update.vote, {
      pollCreatorJid: meId,
      pollMsgId: pollId,
      pollEncKey,
      voterJid,
    });
    // Aggregate se chuna gaya option pakka karo (hash -> naam).
    const agg = getAggregateVotesInPollMessage({
      message: entry.message,
      pollUpdates: [{
        pollUpdateMessageKey: msg.key,
        vote: voteMsg,
        senderTimestampMs: Number(update.senderTimestampMs) || Date.now(),
      }],
    }, meId);
    const picked = agg.find((a) => a.voters && a.voters.length);
    if (!picked) return null; // vote hataya gaya / khaali selection
    const row = entry.rows.find((r) => String(r.title).slice(0, 100) === picked.name)
      || entry.rows.find((r) => r.title === picked.name);
    if (!row) return null;
    const dedupeKey = `${voterJid}|${pollId}|${row.id}`;
    if (entry.processed.has(dedupeKey)) return null; // wohi vote dobara nahi
    entry.processed.add(dedupeKey);
    return { entry, row, voterJid };
  } catch (e) {
    console.error('Poll vote kholna fail:', e.message);
    return null;
  }
}

/*
 * messages.update mein pollUpdates aayein (aayenda Baileys khud
 * decrypt kar ke bheje) to woh bhi sambhalo. Har update ke liye
 * decode jaisa natija: { entry, row, voterJid } ki list.
 */
function decodePollUpdates(updates) {
  const out = [];
  for (const u of updates || []) {
    const pollUpdates = u && u.update && u.update.pollUpdates;
    if (!pollUpdates || !pollUpdates.length) continue;
    const entry = store.get(String((u.key && u.key.id) || ''));
    if (!entry || !entry.message) continue;
    try {
      const { getAggregateVotesInPollMessage } = require('@whiskeysockets/baileys');
      const agg = getAggregateVotesInPollMessage(
        { message: entry.message, pollUpdates });
      for (const a of agg) {
        if (!a.voters || !a.voters.length) continue;
        const row = entry.rows.find((r) => String(r.title).slice(0, 100) === a.name)
          || entry.rows.find((r) => r.title === a.name);
        if (!row) continue;
        for (const voter of a.voters) {
          const voterJid = normalizeJid(voter);
          const dedupeKey = `${voterJid}|${u.key.id}|${row.id}`;
          if (entry.processed.has(dedupeKey)) continue;
          entry.processed.add(dedupeKey);
          out.push({ entry, row, voterJid });
        }
      }
    } catch (e) { console.error('Poll updates kholna fail:', e.message); }
  }
  return out;
}

module.exports = {
  sendPollList, decodePollVote, decodePollUpdates, getStoredMessage,
  chunkRows, _store: store,
  _clearForTest() { store.clear(); },
};
