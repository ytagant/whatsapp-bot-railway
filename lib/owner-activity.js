'use strict';
/* Malik khud kisi chat mein baat kar raha ho to bot dakhal na de.
 * Bot ke apne bheje message bhi fromMe aate hain, is liye un ki ID
 * yaad rakho; jo fromMe ID bot ki nahi, woh malik ne khud phone se
 * bheja hai. Us chat mein kuch dair bot khamosh rahe ga. Malik har
 * naya message bheje to khamoshi ki muddat aage barh jaye gi. Muddat
 * khatam honay ke baad aanay walay naye message ka jawab bot de ga. */
const botSent = new Map(); // messageId -> time
const ownerActiveUntil = new Map(); // jid -> time
const pending = new Map(); // jid -> { msg, onReady, timer }
// Malik chat band kar de to bot ko jald wapas jawab dena hai, is liye
// khamoshi sirf 3 minute (zyada se zyada 5). Pehle 20 minute thi, jis
// se chat band karne ke baad bhi bot dair tak jawab nahi deta tha.
const QUIET_MS = () => Math.min(Math.max(Number(process.env.OWNER_ACTIVE_QUIET_MINUTES) || 3, 0.01), 5) * 60 * 1000;

function prune(now) {
  for (const [id, at] of botSent) if (now - at > 60 * 60 * 1000) botSent.delete(id);
  for (const [jid, until] of ownerActiveUntil) if (until <= now) ownerActiveUntil.delete(jid);
}
function markBotSent(id) { if (id) { prune(Date.now()); botSent.set(String(id), Date.now()); } }
function wasBotSent(id) { return !!id && botSent.has(String(id)); }
function clearPending(jid) {
  const p = pending.get(jid);
  if (p) { clearTimeout(p.timer); pending.delete(jid); }
}
function noteOwnerManual(jid) {
  if (!jid) return;
  prune(Date.now());
  // Malik ne khud jawab de diya: roka hua message ab bot nahi uthaye ga.
  clearPending(jid);
  ownerActiveUntil.set(jid, Date.now() + QUIET_MS());
  console.log('Malik khud is chat mein baat kar raha hai, bot khamosh rahe ga');
}
function isOwnerActive(jid) {
  const until = ownerActiveUntil.get(jid) || 0;
  if (until <= Date.now()) { ownerActiveUntil.delete(jid); return false; }
  return true;
}
/* Khamoshi ke doran aaya message phenko mat: yaad rakho. Malik khud
 * jawab de de to ruk jao; warna khamoshi khatam hote hi wohi chhoota
 * hua message bot ko wapas do taake us ka jawab chala jaye. Sirf
 * aakhri message rakha jata hai taake aik saath kai jawab na jayein. */
function queuePending(jid, msg, onReady) {
  if (!jid || !msg) return;
  clearPending(jid);
  const wait = Math.max((ownerActiveUntil.get(jid) || 0) - Date.now(), 0) + 250;
  const timer = setTimeout(() => {
    const p = pending.get(jid);
    if (!p || p.msg !== msg) return;
    if (isOwnerActive(jid)) { queuePending(jid, msg, onReady); return; }
    pending.delete(jid);
    console.log('Khamoshi khatam, chhoota hua message ka jawab bhej raha hoon');
    try { onReady(msg); } catch (e) { console.error('Pending jawab fail:', e && e.message); }
  }, wait);
  if (timer.unref) timer.unref();
  pending.set(jid, { msg, onReady, timer });
  console.log('Malik baat kar raha hai, message roka hai; khamoshi khatam ho to jawab jaye ga');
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
module.exports = { markBotSent, wasBotSent, noteOwnerManual, isOwnerActive, queuePending, clearPending, trackBotSends,
  _clearForTest() { botSent.clear(); ownerActiveUntil.clear(); for (const jid of [...pending.keys()]) clearPending(jid); } };
