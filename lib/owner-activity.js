'use strict';
/* Malik khud kisi chat mein baat kar raha ho to bot dakhal na de.
 * Bot ke apne bheje message bhi fromMe aate hain, is liye un ki ID
 * yaad rakho; jo fromMe ID bot ki nahi, woh malik ne khud phone se
 * bheja hai. Us chat mein kuch dair bot khamosh rahe ga. Malik har
 * naya message bheje to khamoshi ki muddat aage barh jaye gi. Muddat
 * khatam honay ke baad aanay walay naye message ka jawab bot de ga. */
const botSent = new Map(); // messageId -> time
const ownerActiveUntil = new Map(); // jid -> time
const QUIET_MS = () => (Number(process.env.OWNER_ACTIVE_QUIET_MINUTES) || 20) * 60 * 1000;

function prune(now) {
  for (const [id, at] of botSent) if (now - at > 60 * 60 * 1000) botSent.delete(id);
  for (const [jid, until] of ownerActiveUntil) if (until <= now) ownerActiveUntil.delete(jid);
}
function markBotSent(id) { if (id) { prune(Date.now()); botSent.set(String(id), Date.now()); } }
function wasBotSent(id) { return !!id && botSent.has(String(id)); }
function noteOwnerManual(jid) {
  if (!jid) return;
  prune(Date.now());
  ownerActiveUntil.set(jid, Date.now() + QUIET_MS());
  console.log('Malik khud is chat mein baat kar raha hai, bot khamosh rahe ga');
}
function isOwnerActive(jid) {
  const until = ownerActiveUntil.get(jid) || 0;
  if (until <= Date.now()) { ownerActiveUntil.delete(jid); return false; }
  return true;
}
/* Socket ke bhejne walay tareeqay lapeto taake bot ki har bheji ID
 * yaad rahe aur malik ke khud bheje message se alag pehchani jaye. */
function trackBotSends(sock) {
  if (!sock || sock.__ownerActivityTracked) return sock;
  sock.__ownerActivityTracked = true;
  const origSend = sock.sendMessage.bind(sock);
  sock.sendMessage = async (...args) => {
    const sent = await origSend(...args);
    if (sent && sent.key) markBotSent(sent.key.id);
    return sent;
  };
  if (typeof sock.relayMessage === 'function') {
    const origRelay = sock.relayMessage.bind(sock);
    sock.relayMessage = async (jid, message, options) => {
      if (options && options.messageId) markBotSent(options.messageId);
      return origRelay(jid, message, options);
    };
  }
  return sock;
}
module.exports = { markBotSent, wasBotSent, noteOwnerManual, isOwnerActive, trackBotSends,
  _clearForTest() { botSent.clear(); ownerActiveUntil.clear(); } };
