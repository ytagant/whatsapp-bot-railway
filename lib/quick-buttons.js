'use strict';
/*
 * Clickable options QUICK-REPLY BUTTONS se (owner order
 * 2026-12-25 shaam, screenshot wali shakal: gol kinaron walay
 * button, saath bhejne wala teer). Malik ko poll/voting wali
 * shakal pasand nahi aayi, is liye buttonsMessage pehla raasta
 * hai. Button dabane par WhatsApp khud buttonsResponseMessage
 * bhejta hai jis mein selectedButtonId hamara row id hota hai
 * (menu:/div:/dist:/imgkind:) — lib/utils.js buttonReply use
 * parhta hai aur features.js wohi purana menu flow chalata hai.
 *
 * WhatsApp ki had: aik message mein zyada se zyada 3 button.
 * Bari list hisson mein bantti hai (4 options = 2+2, 13 division
 * = 3+3+3+2+2, 6 zila = 3+3, 2 sub-option = aik hi message),
 * har hisse par "حصہ 1/2" jaisa nishan lagta hai. Aakhri hisse
 * mein akela 1 button kabhi nahi rakha jata.
 *
 * Khatra saaf hai: WhatsApp ghair-rasmi (Baileys) client se
 * button bhi chup chaap hata sakta hai, jaise listMessage hataya
 * tha (18:27 screenshot). Bhejna fail ho (error aaye) to poll
 * fallback chalta hai (lib/polls.js), woh bhi na chale to saada
 * message baghair numbering. Button chup chaap hatein to live
 * test mein pata chalega, phir malik ke faisle par poll/saada
 * par wapas jayenge.
 */
const { sendPollList } = require('./polls');

const BUTTONS_MAX = 3;

const PART_WORD = {
  ur: (i, n) => `حصہ ${i}/${n}`,
  pa: (i, n) => `حصہ ${i}/${n}`,
  roman: (i, n) => `Hissa ${i}/${n}`,
  en: (i, n) => `Part ${i}/${n}`,
  ar: (i, n) => `الجزء ${i}/${n}`,
};

// Rows ko button hisson mein baanto: har hissa 2..3 button
// (sirf kul 1 row ho to 1), aakhri hissa akela 1 kabhi nahi.
function chunkButtonRows(rows) {
  if (rows.length <= BUTTONS_MAX) return [rows];
  const chunks = Math.ceil(rows.length / BUTTONS_MAX);
  const base = Math.floor(rows.length / chunks);
  const extra = rows.length % chunks;
  const out = [];
  let i = 0;
  for (let c = 0; c < chunks; c++) {
    const size = base + (c < extra ? 1 : 0);
    out.push(rows.slice(i, i + size));
    i += size;
  }
  return out;
}

/*
 * Quick-reply button bhejo. opts: { text (message ka sar),
 * rows:[{id,title}], chatKey, lang, fallbackText,
 * fallbackInstruction }
 * Wapas 'buttons', ya fail par poll/plain ka natija
 * ('poll' / 'text-fallback').
 */
async function sendButtonList(sock, jid, msg, opts) {
  const rows = (opts.rows || []).filter((r) => r && r.id && r.title);
  const sendOpts = msg ? { quoted: msg } : {};
  if (!rows.length) return 'text-fallback';
  const chunks = chunkButtonRows(rows);
  const partWord = PART_WORD[opts.lang] || PART_WORD.ur;
  let sentCount = 0;
  try {
    for (let i = 0; i < chunks.length; i++) {
      const text = chunks.length > 1
        ? `${opts.text} (${partWord(i + 1, chunks.length)})`
        : String(opts.text);
      const sent = await sock.sendMessage(jid, {
        text,
        buttons: chunks[i].map((r) => ({
          buttonId: String(r.id),
          buttonText: { displayText: String(r.title).slice(0, 60) },
          type: 1,
        })),
        headerType: 1,
      }, sendOpts);
      sentCount += 1;
      console.log(`Button gaya: id=${sent && sent.key && sent.key.id} options=${chunks[i].map((r) => r.id).join(',')}`);
    }
    return 'buttons';
  } catch (e) {
    console.error('Button bhejna fail:', e.message);
    if (sentCount === 0) {
      // Aik bhi button nahi gaya: poll fallback (woh bhi na chale
      // to saada message baghair numbering, polls.js ke andar).
      return sendPollList(sock, jid, msg, opts);
    }
    // Kuch hisse chale gaye, baqi saada likh kar bhej do taake
    // banda atak na jaye; naam likh kar bhi chun sakta hai.
    const rest = chunks.slice(sentCount).flat();
    const fallback = [opts.text, '', ...rest.map((r) => r.title), '',
      opts.fallbackInstruction || ''].filter(Boolean).join('\n');
    await sock.sendMessage(jid, { text: fallback }, sendOpts);
    return 'text-fallback';
  }
}

module.exports = { sendButtonList, chunkButtonRows };
