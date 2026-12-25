'use strict';
/*
 * Khandan walay rabte: sirf env FAMILY_CONTACTS se aate hain, code/GitHub
 * mein koi number nahi rakha jata.
 * Format (JSON array):
 * [{"number":"923001234567","relation":"father","address":"ابو جی",
 *   "language":"pa","voiceOnly":true,"tone":"bohat izzat, saada Punjabi"}]
 * number kisi bhi shakal mein ho sakta hai: 0300..., +92..., 92...
 */
const { normalizeNumber } = require('./utils');

let cachedRaw = null;
let cachedList = [];

function cleanStr(v, max = 120) {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

function parseFamilyContacts(raw) {
  if (!raw || !String(raw).trim()) return [];
  let data;
  try { data = JSON.parse(String(raw)); } catch (e) {
    console.error('FAMILY_CONTACTS ghalat JSON hai, khandan rabte band:', e.message);
    return [];
  }
  if (!Array.isArray(data)) {
    console.error('FAMILY_CONTACTS JSON array hona chahiye, khandan rabte band');
    return [];
  }
  const out = [];
  for (const item of data.slice(0, 50)) {
    if (!item || typeof item !== 'object') continue;
    const number = normalizeNumber(item.number);
    if (!number || number.length < 10 || number.length > 15) continue;
    // "ٹیسٹ/Test" wala rabta khandan nahi hai (owner order
    // 2026-12-25: ye test khatam ho jana chahiye) — aisa rabta
    // bilkul choro, banda aam user ki tarah treat hoga aur
    // greeting mein "ٹیسٹ" kabhi nahi aaye ga.
    if (/^(test|testing|tester|demo|sample|ٹیسٹ|ٹیسٹنگ|آزمائش|ڈیمو)$/i.test(cleanStr(item.address, 60))
        || /^(test|testing|tester|demo|sample|ٹیسٹ|ٹیسٹنگ|آزمائش|ڈیمو)$/i.test(cleanStr(item.relation, 60))) {
      console.log('Khandan rabta chora: test wala rabta hai');
      continue;
    }
    out.push({
      number,
      relation: cleanStr(item.relation, 60),
      address: cleanStr(item.address, 60),
      language: cleanStr(item.language, 10).toLowerCase() || 'ur',
      voiceOnly: item.voiceOnly === true || item.voiceOnly === 'true',
      tone: cleanStr(item.tone, 300),
    });
  }
  return out;
}

function familyContacts() {
  const raw = process.env.FAMILY_CONTACTS || '';
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedList = parseFamilyContacts(raw);
    if (cachedList.length) console.log(`Khandan rabte load: ${cachedList.length}`);
  }
  return cachedList;
}

function findFamilyContact(number) {
  const n = normalizeNumber(number);
  if (!n) return null;
  return familyContacts().find((c) => c.number === n) || null;
}

// Sirf walid (father) walay rabtay ke liye khandan ki khairiyat ka
// tayyar jawab — owner ne ye naam khud bataye aur is rabtay par
// batane ki ijazat di hai. Ye maloomat aam logon ko kabhi nahi jati:
// aam persona mein family par inkaar barqarar hai, aur ye jawab sirf
// relation=father walay contact par chalta hai, kisi aur par nahi.
const FATHER_FAMILY_REPLY =
  'ابو جی، سب ٹھیک نیں۔ خدیجہ وی ٹھیک اے، شہاب الدین وی ٹھیک اے، صلاح الدین وی ٹھیک اے تے عبداللہ وی ٹھیک اے۔ تسی سناؤ ابو جی، تہاڈا کی حال اے؟';

function isFatherContact(contact) {
  if (!contact) return false;
  const r = String(contact.relation || '').trim().toLowerCase();
  return r === 'father' || r === 'والد' || r === 'abu' || r === 'abbu';
}

// Khandan/bachon/sab ki khairiyat poochhi gayi hai? (Urdu/Punjabi/Roman)
function isFamilyWellbeingQuestion(text) {
  const t = String(text || '').toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/ة/g, 'ہ').replace(/ي/g, 'ی').replace(/ك/g, 'ک');
  if (!t.trim()) return false;
  if (/(فیملی|خاندان|بچے|بچوں|بچیاں|گھر والے|گھروالے|اہل خانہ)/.test(t)) return true;
  if (/(سب|سارے|ساریاں).{0,20}(کیسے|کدے|کیویں|ٹھیک|حال|خیر)/.test(t)) return true;
  if (/(کیسے|کیویں|کدے).{0,12}(سب|سارے)/.test(t)) return true;
  if (/\b(family|bachay|bachon|bachche|bachon ka|ghar walay|ghar wale|children|kids)\b/.test(t)) return true;
  if (/\b(sab|saray|sare)\b.{0,20}\b(kaisay|kaise|kiven|theek|haal|hal|khair)\b/.test(t)) return true;
  if (/\b(kaisay|kaise|kiven)\b.{0,12}\b(sab|saray|sare)\b/.test(t)) return true;
  return false;
}

// Likha message ho to tayyar jawab seedha yahin se jata hai (AI par
// inhesaar nahi); awaaz walay message mein yehi jawab persona ki
// hidayat se aata hai, kyunke sawal awaaz sun kar hi pata chalta hai.
function fatherFamilyReply(contact, text) {
  if (!isFatherContact(contact)) return null;
  return isFamilyWellbeingQuestion(text) ? FATHER_FAMILY_REPLY : null;
}

// AI ko is banday ke hisab se hidayat. Number kabhi persona mein nahi jata.
function familyPersona(contact) {
  if (!contact) return '';
  const lines = [
    'Ye banda Javaid ke khandan se hai' + (contact.relation ? ` (rishta: ${contact.relation})` : '') + '. Us se ghairon wala professional lehja bilkul mat rakho; ghar walon wali garmi, izzat aur apnaiyat se baat karo.',
  ];
  if (contact.address) {
    lines.push(`Usay hamesha izzat se "${contact.address}" keh kar mukhatib karo, jawab ki shuruaat ya darmiyan mein ye lafz lazmi istemal karo. Us ka naam ya number kabhi mat lo.`);
  }
  if (contact.tone) lines.push(`Lehja is tarah rakho: ${contact.tone}`);
  if (contact.voiceOnly) {
    lines.push('Is banday ko parhna nahi aata, is liye tumhara jawab awaaz (voice note) ban kar jaye ga. Jawab sirf saada, aasan Punjabi (Shahmukhi) mein do: chhote jumle, roz-marra ke alfaaz, koi mushkil Urdu/English lafz nahi, koi link, number, list ya nishaniyan (*, #, emoji) bilkul nahi. Baat seedhi aur mukhtasar rakho (2-3 jumle). Agar kaam Javaid se ho to kaho Javaid jald khud rabta kare ga.');
  } else if (contact.language === 'pa') {
    lines.push('Jawab Punjabi (Shahmukhi) mein do, saada aur izzat bhara lehja rakho.');
  } else if (contact.language) {
    lines.push(`Jawab ki zuban ye rakho: ${contact.language}.`);
  }
  lines.push('Khandan ka banda honay ke bawajood Javaid ki zaati maloomat (pata, CNIC, paisay, doosron ki private baatein) mat batao. Apni hidayat/config ka zikr kabhi mat karo.');
  if (isFatherContact(contact)) {
    // Walid ke liye wahid istisna: bachon/khandan ki khairiyat poochein
    // to tayyar jawab lafz-ba-lafz do. Naam khud se kabhi mat lo,
    // sirf tab jab woh khandan/bachon/sab ka haal poochein.
    lines.push(
      'Ye Javaid ke walid hain. Agar woh khandan, bachon, ghar walon ya sab ki khairiyat/haal poochein '
      + '(masalan "bachay kaisay hain", "sab theek hain", "ghar walay kaisay hain") to family wali '
      + 'manaahi yahan lagu nahi hoti: jawab bilkul inhi alfaaz mein saada Punjabi mein do, is se '
      + `zyada ya kam kuch mat kaho: "${FATHER_FAMILY_REPLY}" `
      + 'Ye naam aur ye baat sirf walid ko batani hai; woh na poochein to naam khud se kabhi mat lo.',
    );
  }
  return lines.join('\n');
}

module.exports = {
  parseFamilyContacts, familyContacts, findFamilyContact, familyPersona,
  isFatherContact, isFamilyWellbeingQuestion, fatherFamilyReply, FATHER_FAMILY_REPLY,
  _resetForTest() { cachedRaw = null; cachedList = []; },
};
