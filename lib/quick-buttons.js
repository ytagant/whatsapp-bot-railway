'use strict';
/*
 * DORMANT — istemal nahi hota. Live test 2026-12-25 18:47
 * mein replyButtons message phone par pahuncha hi nahi
 * (sirf greeting aaya), is liye menu wapas POLL par hai
 * (lib/buttons.js sendInteractiveList -> lib/polls.js).
 * Ye file sirf record ke liye hai; dobara lagana ho to
 * pehle live saboot lao.
 *
 * Clickable options NATIVE-FLOW QUICK-REPLY BUTTONS se
 * (Baileys 7.2.4, owner order 2026-12-25 shaam).
 *
 * Purani shaklein live test mein fail huin: listMessage
 * (18:27 screenshot) aur buttonsMessage (18:41 screenshot)
 * WhatsApp ne ghair-rasmi client se chup chaap hata diye,
 * sirf "آپشن چنیں:" likha aaya. Poll dikha magar malik ko
 * voting wali shakal pasand nahi aayi.
 *
 * Baileys 7 ka replyButtons shorthand interactiveMessage
 * bhejta hai native_flow "mixed" ke saath — yehi woh shakal
 * hai jo WhatsApp ke maujooda business message istemal
 * karte hain aur har client (Android/iPhone/Web) par dikhti
 * hai. Button dabane par templateButtonReplyMessage aata
 * hai jis mein selectedId hamara row id hota hai
 * (menu:/div:/dist:/imgkind:) — lib/utils.js buttonReply
 * use parhta hai, features.js wohi purana menu flow chalata
 * hai.
 *
 * Had: aik message mein zyada se zyada 10 quick-reply
 * button. 4 options = aik hi message, 13 division = 7+6 do
 * message, zila aur image sub-option = aik message.
 * Numbering bilkul nahi. Bhejna fail ho (error aaye) to poll
 * fallback (lib/polls.js), woh bhi na chale to saada
 * message baghair numbering. Likha number/naam bhi chalta
 * rahe ga.
 */
const { sendPollList } = require('./polls');

const BUTTONS_MAX = 10;

const PART_WORD = {
  ur: (i, n) => `حصہ ${i}/${n}`,
  pa: (i, n) => `حصہ ${i}/${n}`,
  roman: (i, n) => `Hissa ${i}/${n}`,
  en: (i, n) => `Part ${i}/${n}`,
  ar: (i, n) => `الجزء ${i}/${n}`,
};

// Rows ko button hisson mein baanto: har hissa zyada se
// zyada 10, hisse barabar ke qareeb (13 = 7+6).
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
 * Native-flow quick-reply button bhejo.
 * opts: { text (message ka sar), rows:[{id,title}], chatKey,
 * lang, fallbackText, fallbackInstruction }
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
      const body = chunks.length > 1
        ? `${opts.text} (${partWord(i + 1, chunks.length)})`
        : String(opts.text);
      const sent = await sock.sendMessage(jid, {
        replyButtons: {
          body,
          buttons: chunks[i].map((r) => ({
            id: String(r.id),
            text: String(r.title).slice(0, 60),
          })),
        },
      }, sendOpts);
      sentCount += 1;
      console.log(`Button gaya: id=${sent && sent.key && sent.key.id} options=${chunks[i].map((r) => r.id).join(',')}`);
    }
    return 'buttons';
  } catch (e) {
    console.error('Button bhejna fail:', e.message);
    if (sentCount === 0) {
      // Aik bhi button nahi gaya: poll fallback (woh bhi na
      // chale to saada message baghair numbering, polls.js).
      return sendPollList(sock, jid, msg, opts);
    }
    // Kuch hisse chale gaye, baqi saada likh kar bhej do
    // taake banda atak na jaye; naam likh kar bhi chun
    // sakta hai.
    const rest = chunks.slice(sentCount).flat();
    const fallback = [opts.text, '', ...rest.map((r) => r.title), '',
      opts.fallbackInstruction || ''].filter(Boolean).join('\n');
    await sock.sendMessage(jid, { text: fallback }, sendOpts);
    return 'text-fallback';
  }
}

module.exports = { sendButtonList, chunkButtonRows };
