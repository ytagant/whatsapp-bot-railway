'use strict';
/*
 * Awaaz wala jawab (TTS): SIRF manzoor-shuda Deepgram Ambreen
 * awaaz (flux-ambreen-ur, user order 2026-12-23, bari muft had).
 * Gemini Kore wala code neechay dormant para hai, chalta nahi.
 * Edge/Google ya koi doosri awaaz fallback ke tor par bilkul
 * nahi chalti. Had khatam ho ya zuban Ambreen par na ho to
 * speakReply voiceLimitExhausted wala nishan deta hai: saamne
 * walay ko usi zuban mein waqfe wala likha message jata hai
 * aur malik ko ittela milti hai.
 *
 * Ahem sabak (2026-12-22): tl=pa Shahmukhi (Urdu script wali Punjabi)
 * par khaamosh ~1 second ki awaaz deta hai — pa awaaz Gurmukhi ke liye
 * hai. Shahmukhi Punjabi ko Urdu awaaz (tl=ur) saaf parhti hai, is liye
 * Arabic script par pa ko ur par bheja jata hai. Phir bhi har awaaz
 * bhejne se pehle jaanchi jati hai: duration > 1s, matan ke hisaab se
 * kam az kam mutawaqqa duration, aur mean volume > -50 dB. Khaamosh/
 * kati hui awaaz chhote tukdon mein dobara banti hai, khaali voice
 * note kabhi nahi jata.
 */

const { spawn } = require('child_process');
const tls = require('tls');
const crypto = require('crypto');
const TTS_LANGS = { pa: 'pa', ur: 'ur', hi: 'hi', en: 'en', roman: 'ur', ar: 'ar' };
const MAX_CHARS = () => Number(process.env.TTS_MAX_CHARS) || 600;
let fetchImpl = (...args) => fetch(...args); // test ke liye badla ja sakta hai

// Salaam/taaruf jaisi dohraai jane wali chhoti awaazein cache mein:
// dobara wohi matan aaye to TTS ka intezaar nahi, foran jawab.
const voiceCache = new Map();
const CACHE_MAX_ENTRIES = 64;
const CACHE_MAX_CHARS = 600;

// WhatsApp ki nishaniyan (*, _, ~) aur emoji awaaz mein nahi parhne.
function cleanForSpeech(text) {
  return String(text || '')
    .replace(/[*_~`#>]/g, '')
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_CHARS());
}

// Lambay jumlay awaaz ko robotic bana dete hain: bolne ke liye
// chhote jumlon mein tor do taake saans/waqfa qudrati aaye.
// Sirf awaaz wala matan badalta hai, likha jawab waisa hi rehta hai.
function shapeForSpeech(text) {
  let t = String(text || '')
    .replace(/\s*[;:؛]\s*/g, '۔ ')
    .replace(/\s+—\s+/g, '، ')
    .replace(/\.\.\./g, '۔');
  const ender = /[۔.!؟?]/.test(t) ? '۔' : '.';
  t = t.split(/(?<=[۔.!؟?])\s+/).map((sentence) => {
    let s2 = sentence.trim();
    if (s2.length <= 95) return s2;
    // Lambay jumlay ko comma / "aur" / "te" par toro, har hissa
    // apna chhota jumla ban jaye.
    const parts = s2.split(/\s*[،,]\s+|\s+(?=(?:اور|تے|لیکن|مگر|پھر|and|but|so)\s)/)
      .map((x) => x.trim()).filter(Boolean);
    if (parts.length < 2) return s2;
    return parts.map((x, i) => {
      const bare = x.replace(/[۔.!؟?]+$/, '');
      return bare + (i === parts.length - 1 && /[؟?]$/.test(s2) ? '؟' : ender);
    }).join(' ');
  }).join(' ');
  return t.replace(/\s+/g, ' ').trim();
}

// Jumlon par todo, har tukda limit harf se chhota (service ki had ~200).
function splitChunks(text, limit = 180) {
  const chunks = [];
  let rest = text;
  while (rest.length > limit) {
    let cut = -1;
    for (const sep of ['۔ ', '. ', '! ', '? ', '؟ ', '، ', ', ', ' ']) {
      const i = rest.lastIndexOf(sep, limit);
      if (i > limit * 0.4) { cut = i + sep.length; break; }
    }
    if (cut <= 0) cut = limit;
    chunks.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) chunks.push(rest);
  return chunks.filter(Boolean);
}

// Asal TTS zuban: Shahmukhi Punjabi -> Urdu awaaz (oopar wala sabak).
function speechLang(text, lang) {
  const tl = TTS_LANGS[lang] || 'ur';
  if (tl === 'pa' && /[\u0600-\u06FF]/.test(text)) return 'ur';
  return tl;
}

async function ttsChunk(text, lang, variant = 'tw-ob', idx = 0, total = 1) {
  // Do Google raaste: tw-ob (translate.google.com) aur gtx
  // (translate.googleapis.com) — aik band/khaamosh ho to doosra.
  const base = variant === 'gtx'
    ? 'https://translate.googleapis.com/translate_tts?ie=UTF-8&client=gtx'
    : 'https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob';
  const url = `${base}&tl=${encodeURIComponent(lang)}&total=${total}&idx=${idx}`
    + `&textlen=${text.length}&q=${encodeURIComponent(text)}`;
  const res = await fetchImpl(url, {
    headers: { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120 Safari/537.36' },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error(`TTS HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (!buf.length || buf.length > 1024 * 1024) throw new Error('TTS awaaz ghalat size ki hai');
  return buf;
}

// Saare tukde aik saath (parallel) mangwao, tartib wohi rakho —
// lambay jawab mein yehi sab se bari speed bachat hai.
async function ttsMp3(text, lang, limit, variant = 'tw-ob') {
  const chunks = splitChunks(text, limit);
  const parts = await Promise.all(chunks.map((c, i) => ttsChunk(c, lang, variant, i, chunks.length)));
  const total = parts.reduce((n, p) => n + p.length, 0);
  if (total > 3 * 1024 * 1024) throw new Error('TTS bohat bari');
  return Buffer.concat(parts);
}

function parseClock(s) {
  const m = String(s || '').match(/(\d+):(\d\d):(\d\d(?:\.\d+)?)/);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0;
}

// MP3 -> OGG/Opus (WhatsApp voice note) aik hi ffmpeg pass mein,
// saath volumedetect se duration + mean/max volume bhi naap lo taake
// khaamosh/kati awaaz bhejne se pehle pakri jaye. Wapas:
// { buffer, duration, meanVolume, maxVolume } ya { missing:true }
// (ffmpeg nahi mila) ya null (convert fail).
function convertOgg(mp3, tempo = 1) {
  return new Promise((resolve) => {
    let ff;
    try {
      // Quality: pehle 32k voip tha (band awaaz, robotic lagti thi).
      // Ab 64k audio application, highpass se neechay ka shor saaf,
      // loudnorm se awaaz barabar aur saaf, phir volumedetect jaanch.
      // Gemini awaaz user ko tez lagi (2026-12-23): sirf usi par
      // atempo=0.95, yani 5% dheemi, pitch wohi qudrati rehti hai.
      const tempoFilter = tempo && tempo !== 1 ? `atempo=${tempo},` : '';
      ff = spawn('ffmpeg', ['-hide_banner', '-i', 'pipe:0', '-vn',
        '-af', `${tempoFilter}highpass=f=70,loudnorm=I=-16:TP=-1.5:LRA=11,volumedetect`,
        '-ac', '1', '-ar', '48000',
        '-c:a', 'libopus', '-b:a', '64k', '-vbr', 'on',
        '-compression_level', '10', '-application', 'audio',
        '-frame_duration', '20', '-f', 'ogg', 'pipe:1']);
    } catch { return resolve({ missing: true }); }
    const chunks = []; let size = 0; let stderr = '';
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; clearTimeout(timer); resolve(v); } };
    const timer = setTimeout(() => { try { ff.kill('SIGKILL'); } catch {} done(null); }, 20000);
    ff.stdout.on('data', (c) => {
      size += c.length;
      if (size > 3 * 1024 * 1024) { try { ff.kill('SIGKILL'); } catch {} done(null); }
      else chunks.push(c);
    });
    ff.stderr.on('data', (c) => { if (stderr.length < 65536) stderr += c.toString(); });
    ff.on('error', (e) => done(e && e.code === 'ENOENT' ? { missing: true } : null));
    ff.on('close', (code) => {
      const buf = Buffer.concat(chunks);
      if (code !== 0 || buf.length <= 1000 || buf.slice(0, 4).toString() !== 'OggS') return done(null);
      const outTimes = [...stderr.matchAll(/time=(\d+:\d\d:\d\d(?:\.\d+)?)/g)];
      const duration = outTimes.length
        ? parseClock(outTimes[outTimes.length - 1][1])
        : parseClock((stderr.match(/Duration: (\d+:\d\d:\d\d(?:\.\d+)?)/) || [])[1]);
      const mean = stderr.match(/mean_volume:\s*(-?[\d.]+) dB/);
      const max = stderr.match(/max_volume:\s*(-?[\d.]+) dB/);
      done({
        buffer: buf,
        duration,
        meanVolume: mean ? Number(mean[1]) : null,
        maxVolume: max ? Number(max[1]) : null,
      });
    });
    ff.stdin.on('error', () => {});
    ff.stdin.end(mp3);
  });
}

// Purana naam barqarar (test/compat): sirf buffer ya null.
async function toOggOpus(mp3) {
  const r = await convertOgg(mp3);
  return r && r.buffer ? r.buffer : null;
}

// Matan ke hisaab se kam az kam mutawaqqa duration (second).
// Urdu/Punjabi TTS takreeban 9-12 harf/second parhta hai; /24 wali
// had jaan boojh kar dheeli hai taake sirf kati hui awaaz ruke.
function expectedSeconds(clean) {
  return Math.max(1, clean.length / 24);
}
// Zyada se zyada mutawaqqa duration: is se lambi awaaz ka matlab hai
// model ne hidayat (style instruction) bhi bol di hai — 2026-12-22 ko
// Gemini 3.8 ne "Read the following text aloud..." bol kar sunaya tha.
// Aisi awaaz rad ho kar agla raasta chalta hai.
function maxSeconds(clean) {
  return Math.max(6, clean.length / 4.5 + 3);
}
function isAudible(duration, meanVolume, clean) {
  return duration > 1
    && duration >= expectedSeconds(clean)
    && duration <= maxSeconds(clean)
    && meanVolume !== null && meanVolume > -50;
}

/*
 * MP3 ko bhejne ke qabil voice package banao:
 * { buffer, mimetype, ptt, seconds, duration, meanVolume } ya null
 * (khaamosh/kati — caller chhote tukdon mein dobara koshish kare).
 * ffmpeg na mile to MP3 aam audio (ptt:false) — lekin sirf tab jab
 * size se duration mutawaqqa se kam na ho (64 kbps = 8000 byte/s).
 */
async function packageVoice(mp3, clean = '', { tempo = 1 } = {}) {
  if (!mp3 || mp3.length < 1000) {
    console.error(`TTS khaali/chhota: bytes=${mp3 ? mp3.length : 0}`);
    return null;
  }
  const conv = await convertOgg(mp3, tempo);
  if (conv && conv.buffer) {
    const ok = isAudible(conv.duration, conv.meanVolume, clean);
    console.log(`TTS jaanch: bytes=${conv.buffer.length} duration=${conv.duration.toFixed(2)}s `
      + `mean=${conv.meanVolume === null ? '?' : conv.meanVolume.toFixed(1)}dB `
      + `max=${conv.maxVolume === null ? '?' : conv.maxVolume.toFixed(1)}dB `
      + `expected=${expectedSeconds(clean).toFixed(1)}-${maxSeconds(clean).toFixed(1)}s valid=${ok}`);
    if (!ok) return null;
    return {
      buffer: conv.buffer,
      mimetype: 'audio/ogg; codecs=opus',
      ptt: true,
      seconds: Math.max(1, Math.round(conv.duration)),
      duration: conv.duration,
      meanVolume: conv.meanVolume,
    };
  }
  if (conv && conv.missing) {
    const estDuration = mp3.length / 8000;
    if (estDuration <= 1 || estDuration < expectedSeconds(clean)) {
      console.error(`TTS kati hui lagti hai (ffmpeg nahi): bytes=${mp3.length} est=${estDuration.toFixed(2)}s`);
      return null;
    }
    console.log(`TTS tayyar: format=audio/mpeg bytes=${mp3.length} ptt=false (ffmpeg nahi mila)`);
    return {
      buffer: mp3, mimetype: 'audio/mpeg', ptt: false,
      seconds: Math.max(1, Math.round(estDuration)), duration: estDuration, meanVolume: null,
    };
  }
  console.error('TTS convert fail');
  return null;
}

function cacheGet(key) {
  const hit = voiceCache.get(key);
  if (!hit) return null;
  voiceCache.delete(key); voiceCache.set(key, hit); // LRU
  return { ...hit, buffer: Buffer.from(hit.buffer) };
}
function cachePut(key, clean, pkg) {
  if (clean.length > CACHE_MAX_CHARS) return;
  voiceCache.set(key, { ...pkg, buffer: Buffer.from(pkg.buffer) });
  while (voiceCache.size > CACHE_MAX_ENTRIES) {
    voiceCache.delete(voiceCache.keys().next().value);
  }
}

/*
 * Edge TTS doosra (fallback) raasta hai: wohi Aria larki wali awaaz jo drama
 * review mein chalti hai (en-US-AriaNeural). Koi key nahi, seedha
 * websocket client Node ke andar (koi extra package nahi).
 * Urdu/Punjabi Shahmukhi par Aria angrezi awaaz hai, Urdu saaf nahi
 * parhti — wahan ur-PK-UzmaNeural (Urdu larki ki qudrati awaaz)
 * chalti hai. Arabic par ar-SA-ZariyahNeural. Env TTS_VOICE laga do
 * to har zuban par wohi awaaz chalegi (masalan en-US-AriaNeural).
 * Gemini fail ho to ye, phir Google — awaaz lazmi hai, rukti nahi.
 * Note: assistant VM se ye raasta band hai (egress proxy websocket
 * upgrade tor deta hai), Railway par chalne ki umeed hai; na chale
 * to cooldown ke baad khud fallback par chala jata hai.
 */

/*
 * Urdu/Shahmukhi -> Roman Urdu transliteration, taake review wali
 * Aria awaaz (en-US-AriaNeural) Urdu jawab bhi parh sake. Aria Urdu
 * script khaali deti hai, Roman Urdu saaf parhti hai — drama review
 * bhi isi tarah banta hai. Aam alfaaz ki dictionary pehle, baqi
 * harf-ba-harf. Agar bohat se alfaaz na pehchane jayein to null
 * wapas: phir Uzma awaaz chalti hai, ghalat talafuz nahi jata.
 */
const ROMAN_DICT = {
  'وعلیکم':'Walaikum','السلام':'Assalam','علیکم':'Alaikum','سلام':'Salaam',
  'میں':'main','آپ':'aap','تم':'tum','ہم':'hum','وہ':'woh','یہ':'yeh','اس':'is','ان':'un','اُس':'us',
  'جاوید':'Javaid','کا':'ka','کی':'ki','کے':'ke','کو':'ko','سے':'se','پر':'par','میں':'main','نے':'ne',
  'ہے':'hai','ہیں':'hain','ہوں':'hoon','ہو':'ho','ہوگا':'hoga','ہوگی':'hogi','ہوں گے':'hon ge',
  'نہیں':'nahi','نہ':'na','بھی':'bhi','اور':'aur','یا':'ya','لیکن':'lekin','مگر':'magar','تو':'to','اگر':'agar',
  'کیا':'kya','کس':'kis','ڈرامے':'dramay','چاہتے ہیں':'chahte hain','جاننا چاہتے':'janna chahte','کیوں':'kyun','کیسے':'kaise','کب':'kab','کہاں':'kahan','کون':'kaun','کتنا':'kitna','کتنی':'kitni',
  'اے آئی':'AI','اے':'ae','آئی':'aayi','اسسٹنٹ':'assistant','موجود':'maujood','وقت':'waqt','اس وقت':'is waqt',
  'بولیں':'bolein','بتائیں':'batayein','بتاؤ':'batao','دسو':'daso','مدد':'madad','خدمت':'khidmat',
  'سکتا':'sakta','سکتی':'sakti','سکتے':'sakte','چاہیے':'chahiye','چاہتا':'chahta','چاہتے':'chahte',
  'کریں':'karein','کرنا':'karna','کر':'kar','کرے':'kare','کریں گے':'karein ge','کرے گا':'kare ga',
  'آئیں':'aayein','آئیں گے':'aayein ge','آئے':'aaye','آئے گا':'aaye ga','جائے':'jaye','جائیں':'jayein',
  'رہے':'rahe','رہا':'raha','رہی':'rahi','گیا':'gaya','گئی':'gayi','گئے':'gaye','ہوا':'hua','ہوئی':'hui',
  'ابھی':'abhi','اب':'ab','پھر':'phir','جلد':'jald','خود':'khud','جواب':'jawab','پیغام':'paigham',
  'آواز':'awaaz','والا':'wala','والی':'wali','والے':'wale','مل':'mil','ملا':'mila','مل گیا':'mil gaya',
  'مصروف':'masroof','شکریہ':'shukriya','بہت':'bohat','ٹھیک':'theek','اچھا':'acha','جی':'ji','ہاں':'haan',
  'معذرت':'maazrat','زیادہ':'zyada','آ':'aa','رہے ہیں':'rahe hain','دیں':'dein','دیں گے':'dein ge','دے':'de',
  'میرے':'mere','میری':'meri','میرا':'mera','آپ کا':'aap ka','آپ کی':'aap ki','آپ کے':'aap ke','آپ کو':'aap ko',
  'لائق':'laiq','کوئی':'koi','کام':'kaam','ہووے':'hove','ہوئے':'hue','بات':'baat','سوال':'sawal',
  'چینل':'channel','ویڈیو':'video','ڈرامہ':'drama','قسط':'qist','ریویو':'review','لنک':'link','یوٹیوب':'YouTube',
  'ایڈیٹنگ':'editing','تفصیل':'tafseel','بتا':'bata','دیتا':'deta','دیتی':'deti','ہوتا':'hota','ہوتی':'hoti',
  'سب':'sab','خاندان':'khandan','بچے':'bachay','حال':'haal','خیر':'khair','خیریت':'khairiyat',
  'ابو':'Abu','ابو جی':'Abu Ji','والد':'walid','بھائی':'bhai','بہن':'behen',
  'خدیجہ':'Khadija','شہاب الدین':'Shahabuddin','صلاح الدین':'Salahuddin','شہاب':'Shahab','صلاح':'Salah','الدین':'uddin','عبداللہ':'Abdullah',
  'تسی':'tusi','تہاڈا':'tuhada','تہاڈی':'tuhadi','تہاڈے':'tuhade','تہانوں':'tuhanu','مینوں':'mainu','سانوں':'sanu',
  'وی':'vi','اے':'ae','نیں':'nain','تے':'te','دا':'da','دی':'di','نال':'naal','گل':'gal','کرے گا':'kare ga',
  'سناؤ':'sunao','سنائیں':'sunayein','کی':'ki','کے':'ke','ویلے':'vele','اس ویلے':'is vele','سکدا':'sakda','واں':'waan',
  'رابطہ':'rabta','فوری':'fori','چیک':'check','نمبر':'number','آیا':'aaya','آئی ہے':'aayi hai',
  'کل':'kal','آج':'aaj','صبح':'subah','شام':'shaam','رات':'raat','دن':'din',
  'قیمت':'qeemat','روپے':'rupay','مہینہ':'mahina','سال':'saal',
  'معلومات':'maloomat','نہیں دے سکتا':'nahi de sakta','دے سکتا':'de sakta',
  'براہ':'barah','مہربانی':'meharbani','انتظار':'intezar','کریں':'karein','تھوڑا':'thora',
  'سمجھ':'samajh','آئی':'aayi','لکھنا':'likhna','پڑھنا':'parhna','بھیج':'bhej','بھیجیں':'bhejein','بھیج دیں':'bhej dein',
  'سن':'sun','کر':'kar','دو':'do','دوں':'doon','گا':'ga','گی':'gi','گے':'ge',
  'پہلے':'pehle','بعد':'baad','ساتھ':'saath','لیے':'liye','بارے':'baare','میں':'main',
  'چاہیں':'chahein','چاہیے':'chahiye','ضرور':'zaroor','ممکن':'mumkin','مشکل':'mushkil','آسان':'asaan',
  'نئی':'nayi','نیا':'naya','پرانی':'purani','پرانا':'purana','بڑا':'bara','بڑی':'bari','چھوٹا':'chhota','چھوٹی':'chhoti',
  'اچھی':'achi','برا':'bura','صحیح':'sahi','غلط':'ghalat','پورا':'poora','پوری':'poori',
  'ایک':'aik','دو':'do','تین':'teen','چار':'chaar','پانچ':'paanch','چھ':'chhe','سات':'saat','آٹھ':'aath','نو':'nau','دس':'das',
  'اللہ':'Allah','حافظ':'Hafiz','خدا':'Khuda','رحمت':'rehmat','برکت':'barkat',
  'جاننا':'janna','جان':'jaan','پتہ':'pata','معلوم':'maloom','خبر':'khabar',
  'شروع':'shuru','ختم':'khatam','بند':'band','کھلا':'khula','چل':'chal','رہا ہے':'raha hai','رہی ہے':'rahi hai',
  'دیکھ':'dekh','دیکھیں':'dekhein','سنو':'suno','سنیں':'sunein','کہو':'kaho','کہیں':'kahein',
  'مانگ':'maang','مانگتے':'maangte','دیتے':'dete','لیتے':'lete','لے':'le','لیں':'lein',
  'ہونا':'hona','ہونے':'hone','ہوتی':'hoti','ہوتے':'hote','رہنا':'rehna','رہے':'rahe',
  'والد صاحب':'Walid Sahab','صاحب':'sahab','جناب':'janab','سر':'sir',
  'مسئلہ':'masla','حل':'hal','وجہ':'wajah','طریقہ':'tareeqa','طریقے':'tareeqay',
  'فون':'phone','موبائل':'mobile','کال':'call','میسج':'message','واٹس ایپ':'WhatsApp',
  'تصویر':'tasveer','فائل':'file','نام':'naam','پتہ':'pata','شہر':'shehar','گاؤں':'gaon','گھر':'ghar',
  'لوگ':'log','بندہ':'banda','آدمی':'aadmi','عورت':'aurat','لڑکی':'larki','لڑکا':'larka',
  'پیسے':'paise','پیسہ':'paisa','خرچ':'kharch','کمائی':'kamai','نوکری':'naukri','کاروبار':'karobar',
  'وقت':'waqt','گھنٹہ':'ghanta','منٹ':'minute','سیکنڈ':'second',
};
const LETTER_MAP = {
  'ا':'a','آ':'aa','ب':'b','پ':'p','ت':'t','ٹ':'t','ث':'s','ج':'j','چ':'ch','ح':'h','خ':'kh',
  'د':'d','ڈ':'d','ذ':'z','ر':'r','ڑ':'r','ز':'z','ژ':'zh','س':'s','ش':'sh','ص':'s','ض':'z',
  'ط':'t','ظ':'z','ع':'','غ':'gh','ف':'f','ق':'q','ک':'k','گ':'g','ل':'l','م':'m','ن':'n','ں':'n',
  'و':'o','ہ':'h','ھ':'h','ء':'','ی':'i','ے':'e','ؤ':'o','ئ':'i',
};
function transliterateWord(word) {
  if (ROMAN_DICT[word]) return { roman: ROMAN_DICT[word], known: true };
  let out = '';
  const chars = [...word];
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    const next = chars[i + 1];
    // do-chashmi he: bh, ph, th, dh, rh, kh, gh, chh, jh, sh
    if (next === 'ھ' && 'بپتٹدڈرڑکگچج'.includes(c)) {
      out += (LETTER_MAP[c] || '') + 'h'; i++; continue;
    }
    if (c === 'ا' && i > 0) { out += 'a'; continue; }
    if (c === 'و' && i === 0) { out += 'w'; continue; }
    if (c === 'ی' && i === 0) { out += 'y'; continue; }
    if (c === 'ہ' && i === chars.length - 1) { out += 'a'; continue; }
    if (c === 'ع' && i === 0) { out += 'a'; continue; }
    out += LETTER_MAP[c] !== undefined ? LETTER_MAP[c] : '';
  }
  // band harf ke baad vowel ghayb ho to halka 'a' joro (madad style)
  out = out.replace(/([bcdfghjklmnpqrstvwxyz]{3,})/g, (m) => m.split('').join('a').replace(/aa/g, 'a'));
  return { roman: out, known: false };
}
function transliterateUrduToRoman(text) {
  const clean = String(text || '')
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/ة/g, 'ہ')
    .replace(/۔/g, '.').replace(/،/g, ',').replace(/؟/g, '?');
  if (!/[\u0600-\u06FF]/.test(clean)) return clean;
  // multi-word dictionary pehle (lambay jumlay)
  let work = clean;
  const phrases = Object.keys(ROMAN_DICT).filter((k) => k.includes(' '))
    .sort((a, b) => b.length - a.length);
  const placeholders = [];
  for (const ph of phrases) {
    if (work.includes(ph)) {
      const token = `\u0001${placeholders.length}\u0002`;
      placeholders.push(ROMAN_DICT[ph]);
      work = work.split(ph).join(` ${token} `);
    }
  }
  let total = 0; let unknown = 0;
  const out = work.split(/(\s+)/).map((tok) => {
    if (!tok.trim()) return tok;
    const ph = tok.match(/^\u0001(\d+)\u0002([.,!?]?)$/);
    if (ph) { total++; return placeholders[Number(ph[1])] + ph[2]; }
    const m = tok.match(/^([\u0600-\u06FF]+)([.,!?]?)$/);
    if (!m) return tok; // number/angrezi/link waisa hi
    total++;
    const r = transliterateWord(m[1]);
    if (!r.known) unknown++;
    return r.roman + m[2];
  }).join('').replace(/\s+([.,!?])/g, '$1').replace(/\s+/g, ' ').trim();
  if (!out || total === 0) return null;
  // bohat se na-pehchane alfaaz hon to Aria ghalat parhe gi — Uzma behtar
  if (unknown / total > 0.45) return null;
  return out;
}

const EDGE_TRUSTED_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const EDGE_VERSION = () => process.env.EDGE_TTS_VERSION || '1-159.0.4402.55';
let edgeCooldownUntil = 0;
let edgeEndpointForTest = null; // { host, port, tls:false }

function edgeVoiceFor(clean, lang) {
  const forced = String(process.env.TTS_VOICE || '').trim();
  if (forced) return forced;
  if (lang === 'ar') return 'ar-SA-ZariyahNeural';
  if (lang === 'en') return 'en-US-AriaNeural';
  // Roman Urdu par Aria (review wali awaaz) saaf parhti hai, jaanch
  // 2026-12-23: 80KB awaaz mili. Urdu script par Aria khaali jawab
  // deti hai, wahan Uzma lazmi hai.
  if (lang === 'roman' && !/[\u0600-\u06FF]/.test(clean)) return 'en-US-AriaNeural';
  return 'ur-PK-UzmaNeural';
}
function edgeLangFor(voice, lang) {
  const m = String(voice).match(/^([a-z]{2}-[A-Z]{2})/);
  if (m) return m[1];
  return lang === 'ar' ? 'ar-SA' : lang === 'en' ? 'en-US' : 'ur-PK';
}
function escapeXml(t) {
  return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}
function buildEdgeSsml(clean, lang, opts = {}) {
  const voice = opts.voice || edgeVoiceFor(clean, lang);
  // Aria par review style: rate -5% (halka sa dheema, qudrati),
  // pitch natural (+0Hz). Env TTS_RATE se badla ja sakta hai.
  const defaultRate = voice === 'en-US-AriaNeural' ? '-5%' : '+0%';
  const rate = String(opts.rate || process.env.TTS_RATE || defaultRate).trim() || defaultRate;
  const pitch = String(opts.pitch || process.env.TTS_PITCH || '+0Hz').trim() || '+0Hz';
  return `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' `
    + `xml:lang='${edgeLangFor(voice, lang)}'><voice name='${voice}'>`
    + `<prosody pitch='${escapeXml(pitch)}' rate='${escapeXml(rate)}' volume='+0%'>`
    + `${escapeXml(clean)}</prosody></voice></speak>`;
}
// Sec-MS-GEC: windows ticks (5 minute par round) + trusted token ka
// SHA256, bare harfon mein. Ye na ho to service 403 deti hai.
function secMsGec(nowMs = Date.now()) {
  const secs = BigInt(Math.floor(nowMs / 1000) + 11644473600);
  const rounded = secs - (secs % 300n);
  const ticks = (rounded * 10000000n).toString();
  return crypto.createHash('sha256').update(ticks + EDGE_TRUSTED_TOKEN)
    .digest('hex').toUpperCase();
}
// Binary frame: pehle 2 byte header ki lambai, phir header, phir mp3.
function parseEdgeAudioFrame(buf) {
  if (!buf || buf.length < 2) return null;
  const headerLen = buf.readUInt16BE(0);
  if (buf.length < 2 + headerLen) return null;
  const header = buf.slice(2, 2 + headerLen).toString('utf8');
  if (!/Path:\s*audio/i.test(header)) return null;
  return buf.slice(2 + headerLen);
}
function wsEncodeText(text) {
  const payload = Buffer.from(text, 'utf8');
  const mask = crypto.randomBytes(4);
  let header;
  if (payload.length < 126) {
    header = Buffer.from([0x81, 0x80 | payload.length]);
  } else if (payload.length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81; header[1] = 0x80 | 126;
    header.writeUInt16BE(payload.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81; header[1] = 0x80 | 127;
    header.writeBigUInt64BE(BigInt(payload.length), 2);
  }
  const masked = Buffer.from(payload);
  for (let i = 0; i < masked.length; i++) masked[i] ^= mask[i % 4];
  return Buffer.concat([header, mask, masked]);
}
function wsEncodePong(payload) {
  const mask = crypto.randomBytes(4);
  const body = Buffer.from(payload || []);
  const masked = Buffer.from(body);
  for (let i = 0; i < masked.length; i++) masked[i] ^= mask[i % 4];
  return Buffer.concat([Buffer.from([0x8a, 0x80 | body.length]), mask, masked]);
}

function edgeTts(clean, lang, opts = {}) {
  return new Promise((resolve, reject) => {
    if (Date.now() < edgeCooldownUntil) {
      return reject(new Error('Edge TTS cooldown mein hai'));
    }
    // Oct 2026 se purana host (speech.platform.bing.com) har request
    // 403 deta hai; Edge khud ab api.msedgeservices.com se jata hai,
    // wohi token Ocp-Apim-Subscription-Key ke naam se.
    const ep = edgeEndpointForTest
      || { host: process.env.EDGE_TTS_HOST || 'api.msedgeservices.com', port: 443, tls: true };
    const voice = opts.voice || edgeVoiceFor(clean, lang);
    const path = '/tts/cognitiveservices/websocket/v1'
      + `?Ocp-Apim-Subscription-Key=${EDGE_TRUSTED_TOKEN}`
      + `&ConnectionId=${crypto.randomUUID().replace(/-/g, '')}`
      + `&Sec-MS-GEC=${secMsGec()}&Sec-MS-GEC-Version=${EDGE_VERSION()}`;
    const net = require('net');
    const sock = ep.tls
      ? tls.connect({ host: ep.host, port: ep.port, servername: ep.host })
      : net.connect({ host: ep.host, port: ep.port });
    const audioParts = [];
    let buffer = Buffer.alloc(0);
    let upgraded = false;
    let fragOpcode = 0;
    let fragParts = [];
    let settled = false;
    let handshakeTimer = null;
    const finish = (err, buf) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(handshakeTimer);
      try { sock.destroy(); } catch {}
      if (err) {
        // Sirf rabta/handshake fail par cooldown; awaaz khaali aaye
        // to doosri Edge awaaz (Uzma) ko usi jawab mein mauqa mile.
        if (err.edgeCooldown !== false) edgeCooldownUntil = Date.now() + 60 * 1000;
        reject(err);
      } else resolve(buf);
    };
    // Handshake 6 second mein na ho to raasta band samjho, jawab
    // mein der na ho; poori awaaz ki had 15 second.
    const timer = setTimeout(
      () => finish(new Error('Edge TTS timeout')), 15000);
    handshakeTimer = setTimeout(() => {
      if (!upgraded) finish(new Error('Edge TTS handshake timeout'));
    }, 6000);
    sock.on('error', (e) => finish(new Error(`Edge TTS rabta fail: ${e.message}`)));
    sock.on('close', () => {
      if (!settled) {
        const buf = Buffer.concat(audioParts);
        if (buf.length > 1000) finish(null, buf);
        else finish(new Error('Edge TTS band ho gaya, awaaz nahi mili'));
      }
    });
    const sendRequests = () => {
      const stamp = new Date().toISOString();
      sock.write(wsEncodeText(
        `X-Timestamp:${stamp}\r\nContent-Type:application/json; charset=utf-8\r\n`
        + 'Path:speech.config\r\n\r\n'
        + JSON.stringify({ context: { synthesis: { audio: {
          metadataoptions: { sentenceBoundaryEnabled: 'false', wordBoundaryEnabled: 'false' },
          outputFormat: 'audio-24khz-96kbitrate-mono-mp3',
        } } } })));
      sock.write(wsEncodeText(
        `X-RequestId:${crypto.randomUUID().replace(/-/g, '')}\r\n`
        + 'Content-Type:application/ssml+xml\r\n'
        + `X-Timestamp:${stamp}Z\r\nPath:ssml\r\n\r\n`
        + buildEdgeSsml(clean, lang, opts)));
    };
    const handleMessage = (opcode, payload) => {
      if (opcode === 2) { // binary: audio
        const audio = parseEdgeAudioFrame(payload);
        if (audio && audio.length) audioParts.push(audio);
      } else if (opcode === 1) { // text
        const text = payload.toString('utf8');
        if (/Path:\s*turn\.end/i.test(text)) {
          const buf = Buffer.concat(audioParts);
          if (buf.length > 1000) {
            console.log(`Edge TTS awaaz mili: voice=${voice} bytes=${buf.length}`);
            finish(null, buf);
          } else {
            const e = new Error('Edge TTS khaali jawab');
            e.edgeCooldown = false;
            finish(e);
          }
        }
      }
    };
    const drainFrames = () => {
      for (;;) {
        if (buffer.length < 2) return;
        const fin = (buffer[0] & 0x80) !== 0;
        const opcode = buffer[0] & 0x0f;
        let len = buffer[1] & 0x7f;
        let offset = 2;
        if (len === 126) {
          if (buffer.length < 4) return;
          len = buffer.readUInt16BE(2); offset = 4;
        } else if (len === 127) {
          if (buffer.length < 10) return;
          len = Number(buffer.readBigUInt64BE(2)); offset = 10;
        }
        if (buffer.length < offset + len) return;
        const payload = buffer.slice(offset, offset + len);
        buffer = buffer.slice(offset + len);
        if (opcode === 9) { try { sock.write(wsEncodePong(payload)); } catch {} continue; }
        if (opcode === 8) { sock.end(); return; }
        if (opcode === 0) { // continuation
          fragParts.push(payload);
          if (fin) { handleMessage(fragOpcode, Buffer.concat(fragParts)); fragParts = []; }
        } else if (fin) handleMessage(opcode, payload);
        else { fragOpcode = opcode; fragParts = [payload]; }
      }
    };
    sock.on(ep.tls ? 'secureConnect' : 'connect', () => {
      const key = crypto.randomBytes(16).toString('base64');
      const muid = crypto.randomBytes(16).toString('hex').toUpperCase();
      sock.write(
        `GET ${path} HTTP/1.1\r\nHost: ${ep.host}\r\n`
        + 'Upgrade: websocket\r\nConnection: Upgrade\r\n'
        + `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n`
        + 'Pragma: no-cache\r\nCache-Control: no-cache\r\n'
        + 'Origin: chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold\r\n'
        + 'User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) '
        + 'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 '
        + 'Safari/537.36 Edg/159.0.0.0\r\n'
        + 'Accept-Encoding: gzip, deflate, br\r\n'
        + 'Accept-Language: en-US,en;q=0.9\r\n'
        + `Cookie: muid=${muid};\r\n\r\n`);
    });
    sock.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (!upgraded) {
        const idx = buffer.indexOf('\r\n\r\n');
        if (idx < 0) return;
        const head = buffer.slice(0, idx).toString('utf8');
        if (!/^HTTP\/1\.1 101/.test(head)) {
          const status = (head.match(/^HTTP\/1\.1 (\d+)/) || [])[1] || '?';
          return finish(new Error(`Edge TTS handshake fail HTTP ${status}`));
        }
        upgraded = true;
        buffer = buffer.slice(idx + 4);
        sendRequests();
      }
      drainFrames();
    });
  });
}


/*
 * Edge fallback koshish: Urdu/Punjabi jawab ko Roman Urdu mein badal
 * kar Aria (review wali awaaz) se parhao, rate -5%. Transliteration
 * bharosay ke qabil na ho to seedha Uzma. TTS_VOICE env laga ho to
 * wohi awaaz asal matan par chalti hai (owner ki marzi).
 */
async function edgeVoiceAttempt(clean, lang) {
  const forced = String(process.env.TTS_VOICE || '').trim();
  if (!forced && (lang === 'ur' || lang === 'pa' || lang === 'roman')
      && /[\u0600-\u06FF]/.test(clean)) {
    const roman = transliterateUrduToRoman(clean);
    if (roman) {
      console.log(`Edge Aria Roman: ${roman.slice(0, 120)}`);
      return edgeTts(roman, 'roman', { voice: 'en-US-AriaNeural', rate: process.env.TTS_RATE || '-5%' });
    }
    console.log('Transliteration bharosa nahi, Uzma awaaz chalegi');
  }
  return edgeTts(clean, lang);
}

/*
 * Gemini TTS PEHLA raasta hai: wohi GEMINI_API_KEY jo AI chat ki
 * hai. User ko forwarded voice mein yehi Kore quality pasand aayi
 * (2026-12-23), is liye Kore (saaf, professional aurat ki awaaz)
 * hi chalti hai; Edge/Google fallback hata diye gaye hain.
 * 429 (quota) aaye to woh model 60 second cooldown
 * mein ja kar foran agla Gemini model aazmaya jata hai. Pehli key
 * par 429 (quota) aaye to agli key par wohi sab model aazmaye jate
 * hain. Keys GEMINI_API_KEY, GEMINI_API_KEY_2.._23 aur GEMINI_API_KEYS
 * (comma wali list) sab se aati hain, duplicate aik hi baar chalti
 * hai. Key badle ya sab keys ki had khatam ho to malik ko self-chat
 * ittela jati hai (handler lib/alert.js lagata hai). Sab had
 * khatam hon to doosri awaaz nahi chalti, waqfe wala likha
 * message jata hai.
 * Jo model chal jaye woh us key par agli baar pehle aata hai.
 * Dohraai jane wali
 * awaazein cache se aati hain, quota bhi bachta hai aur der bhi nahi.
 * Model list env GEMINI_TTS_MODELS, awaaz GEMINI_TTS_VOICE se badli
 * ja sakti hai.
 * Wapas audio buffer (wav/mp3/pcm-wrapped) ya throw.
 */
const GEMINI_TTS_MODELS = () => String(process.env.GEMINI_TTS_MODELS
  || 'gemini-3.8-flash-lite-tts,gemini-3.8-flash-tts,gemini-3.1-flash-tts-preview,gemini-2.5-flash-preview-tts')
  .split(',').map((s) => s.trim()).filter(Boolean);
const preferredTtsModels = new Map(); // key index -> jo model chal gaya
let geminiCooldownUntil = 0; // sab key fail hon to mukhtasar rok
let geminiExhaustedUntil = 0; // sab keys ki had khatam: waqfe wala message
const geminiModelCooldown = new Map(); // "keyIndex:model" -> 429 cooldown
// Key badalne / sab had khatam honay ki ittela: asal bhejna
// lib/alert.js ka kaam hai (ALERT_NUMBER self-chat). Yahan sirf
// waqia bataya jata hai, key ki value kabhi nahi. Aik hi switch par
// baar baar ittela na jaye, is liye signature aik ghanta yaad rehta
// hai; pehli key dobara chal jaye to naya waqia phir bataya jaye ga.
let ttsKeyEventHandler = null;
const keyAlertSentAt = new Map(); // signature -> waqt (ms)
const KEY_ALERT_THROTTLE_MS = () => Number(process.env.TTS_KEY_ALERT_THROTTLE_MS) || 60 * 60 * 1000;
function setTtsKeyEventHandler(fn) { ttsKeyEventHandler = typeof fn === 'function' ? fn : null; }
function emitTtsKeyEvent(event) {
  if (!ttsKeyEventHandler) return;
  const signature = event.type === 'switch'
    ? `switch:${event.fromIndex}->${event.toIndex}` : 'exhausted';
  const now = Date.now();
  if (now - (keyAlertSentAt.get(signature) || 0) < KEY_ALERT_THROTTLE_MS()) return;
  keyAlertSentAt.set(signature, now);
  try {
    const r = ttsKeyEventHandler(event);
    if (r && typeof r.then === 'function') {
      // Ittela na gayi ho (socket band waghera) to yaad hata do,
      // taake aglay waqiay par dobara koshish ho sake.
      r.then((ok) => { if (ok === false) keyAlertSentAt.delete(signature); })
        .catch(() => keyAlertSentAt.delete(signature));
    }
  } catch { keyAlertSentAt.delete(signature); }
}
function cleanGeminiKey(value) {
  return String(value || '').trim().replace(/^["']|["']$/g, '');
}
function geminiKeys() {
  // Keys sab jagah se: GEMINI_API_KEY, GEMINI_API_KEY_2.._23 aur
  // GEMINI_API_KEYS (comma wali list, masalan key1,key2,key3).
  // Tartib yehi rehti hai; aik hi key do jagah lagi ho to sirf
  // pehli baar chalti hai, dobara wohi quota nahi jalta.
  // Wapas [{ value, label }]; value log/ittela mein kabhi nahi jati.
  const sources = [
    [process.env.GEMINI_API_KEY, 'GEMINI_API_KEY'],
    ...Array.from({ length: 22 }, (_, i) => {
      const name = `GEMINI_API_KEY_${i + 2}`;
      return [process.env[name], name];
    }),
    ...String(process.env.GEMINI_API_KEYS || '').split(/[,;\s]+/)
      .map((v, i) => [v, `GEMINI_API_KEYS[${i + 1}]`]),
  ];
  const seen = new Set();
  const keys = [];
  for (const [raw, label] of sources) {
    const value = cleanGeminiKey(raw);
    if (!value || seen.has(value)) continue;
    seen.add(value);
    keys.push({ value, label });
  }
  return keys;
}
// Raw PCM (audio/L16) par WAV header lagao taake ffmpeg parh sake.
function wrapPcm(pcm, rate = 24000) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0); header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVEfmt ', 8); header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write('data', 36); header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}
// Lehja: announcer/robotic bilkul nahi — aisi guftagu jaise koi
// dostana aurat WhatsApp par baat kar rahi ho: halki muskurahat
// awaaz mein, saans ke qudrati waqfay, jumlay ke matlab ke hisaab
// se utaar charhao, aakhir mein narmi. Urdu/Punjabi ki apni lay.
const TTS_STYLE_BASE = 'Speak like a warm, friendly young woman having a relaxed '
  + 'everyday WhatsApp conversation with someone she knows, with a gentle smile '
  + 'in her voice. Conversational and human, never a robotic announcer or newsreader. '
  + 'Natural breathing, soft short pauses between thoughts, varied intonation that '
  + 'follows the meaning, slight emphasis only on the important words, and a soft '
  + 'natural fall at the end of each sentence. A gently unhurried pace, about '
  + 'five percent slower than normal conversation, still natural and never '
  + 'slow or dramatic. Do not read punctuation aloud.';
const TTS_STYLE_LANG = {
  ur: ' Native Pakistani Urdu rhythm and pronunciation, soft and polite.',
  pa: ' Native Punjabi rhythm and pronunciation, warm and homely, '
    + 'the way Punjabi is spoken at home in Punjab, Pakistan.',
  ar: ' Natural Arabic rhythm and pronunciation.',
  en: ' Natural everyday English rhythm and pronunciation.',
};
function ttsStyleFor(lang) {
  return TTS_STYLE_BASE + (TTS_STYLE_LANG[lang] || TTS_STYLE_LANG.ur);
}
const TTS_STYLE = ttsStyleFor('ur');
/*
 * Gemini TTS matan ko lafz-ba-lafz (verbatim transcript) parh sakta
 * hai: hidayat matan mein likhi to woh bhi bol deta hai (2026-12-22
 * asal waqia, forwarded voice mein instruction boli gayi). Is liye
 * HAR model par matan sirf asal jawab hota hai, hidayat kabhi matan
 * mein nahi jati; lehja alag speechMetadata.style khane mein jata
 * hai. Metadata rad ho jaye (400) to baghair metadata sirf jawab
 * bola jata hai — instruction phir bhi nahi boli jati.
 */
function buildGeminiTtsBody(model, clean, { voiceName, languageCode, withLang, withMeta, lang }) {
  const part = { text: clean };
  if (withMeta) part.speechMetadata = { style: ttsStyleFor(lang) };
  const speechConfig = { voiceConfig: { prebuiltVoiceConfig: { voiceName } } };
  if (withLang) speechConfig.languageCode = languageCode;
  return {
    contents: [{ parts: [part] }],
    generationConfig: { responseModalities: ['AUDIO'], speechConfig },
  };
}
async function geminiTts(clean, lang, opts = {}) {
  const keys = geminiKeys();
  if (!keys.length) {
    emitTtsKeyEvent({ type: 'exhausted', totalKeys: 0 });
    const e = new Error('GEMINI_API_KEY nahi hai');
    e.voiceLimitExhausted = true;
    throw e;
  }
  if (Date.now() < geminiCooldownUntil) {
    const e = new Error('Gemini TTS cooldown mein hai');
    if (Date.now() < geminiExhaustedUntil) e.voiceLimitExhausted = true;
    throw e;
  }
  const languageCode = lang === 'en' ? 'en-US'
    : lang === 'ar' ? 'ar-SA'
    : (lang === 'pa' && /[\u0A00-\u0A7F]/.test(clean)) ? 'pa-IN' : 'ur-PK';
  const voiceName = 'Kore'; // sirf manzoor-shuda awaaz, env se bhi nahi badlegi
  let lastError = null;
  let triedAny = false;
  const models = GEMINI_TTS_MODELS();
  const keyResults = []; // har key: kitne model quota par ruke

  for (let keyIndex = 0; keyIndex < keys.length; keyIndex++) {
    const key = keys[keyIndex].value;
    const keyLabel = keys[keyIndex].label;
    const preferred = preferredTtsModels.get(keyIndex);
    const ordered = preferred && models.includes(preferred)
      ? [preferred, ...models.filter((m) => m !== preferred)]
      : models;
    let quotaBlockedModels = 0;
    let nonQuotaFailure = false;

    for (const model of ordered) {
      const cooldownKey = `${keyIndex}:${model}`;
      if (Date.now() < (geminiModelCooldown.get(cooldownKey) || 0)) {
        quotaBlockedModels++;
        continue;
      }
      // Pehle languageCode + style metadata, 400 aaye to ek ek kar ke
      // hatao. Hidayat aam mode mein kabhi matan mein nahi jati.
      // Two-part mode mein hidayat matan ke andar hi jati hai (user ko
      // wohi generation pasand aayi); metadata nahi, warna andaaz badal
      // jata hai. Aam mode mein metadata wala purana tareeqa.
      const variants = opts.twoPart
        ? [{ withLang: true, withMeta: false }, { withLang: false, withMeta: false }]
        : [{ withLang: true, withMeta: true },
          { withLang: false, withMeta: true },
          { withLang: false, withMeta: false }];
      let modelQuotaBlocked = false;
      for (let vi = 0; vi < variants.length; vi++) {
        const { withLang, withMeta } = variants[vi];
        triedAny = true;
        try {
          const res = await fetchImpl(
            `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
            {
              method: 'POST',
              signal: AbortSignal.timeout(25000),
              headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
              body: JSON.stringify(buildGeminiTtsBody(model, opts.promptText || clean,
                { voiceName, languageCode, withLang, withMeta, lang })),
            },
          );
          if (!res.ok) {
            let code = '';
            try {
              const err = await res.json();
              code = (err && err.error && (err.error.status || err.error.code)) || '';
            } catch {}
            console.error(`Gemini TTS fail: key=${keyLabel} model=${model} HTTP=${res.status}${code ? ` status=${code}` : ''}`);
            if (res.status === 429) {
              // Quota khatam: sirf is key ka ye model 60s choro,
              // foran agla model; sab 429 hon to doosri key.
              geminiModelCooldown.set(cooldownKey, Date.now() + 60 * 1000);
              if (preferredTtsModels.get(keyIndex) === model) {
                preferredTtsModels.delete(keyIndex);
              }
              modelQuotaBlocked = true;
              console.error(`Gemini TTS 429: key=${keyLabel} model=${model} cooldown, agla model aazma raha hoon`);
            } else {
              nonQuotaFailure = true;
            }
            lastError = new Error(`Gemini TTS HTTP ${res.status}`);
            if (res.status === 400 && vi < variants.length - 1) continue;
            break;
          }
          const data = await res.json();
          const parts = (((data || {}).candidates || [])[0] || {}).content?.parts || [];
          const audioPart = parts.find((p) => p && (p.inlineData || p.inline_data));
          const inline = audioPart && (audioPart.inlineData || audioPart.inline_data);
          if (!inline || !inline.data) {
            lastError = new Error('Gemini TTS khaali jawab');
            nonQuotaFailure = true;
            break;
          }
          let buf = Buffer.from(inline.data, 'base64');
          const mime = String(inline.mimeType || inline.mime_type || '');
          if (/l16|pcm/i.test(mime) && buf.slice(0, 4).toString() !== 'RIFF') {
            const rate = Number((mime.match(/rate=(\d+)/) || [])[1]) || 24000;
            buf = wrapPcm(buf, rate);
          }
          if (buf.length < 1000 || buf.length > 3 * 1024 * 1024) {
            lastError = new Error('Gemini TTS awaaz ghalat size ki hai');
            nonQuotaFailure = true;
            break;
          }
          console.log(`Gemini TTS awaaz mili: key=${keyLabel} model=${model} voice=${voiceName} bytes=${buf.length} mime=${mime || '?'}`);
          preferredTtsModels.set(keyIndex, model);
          geminiExhaustedUntil = 0;
          // Pehli key phir chal gayi: purani switch/exhausted ittela
          // bhool jao taake agli baar had khatam ho to phir khabar mile.
          if (keyIndex === 0) keyAlertSentAt.clear();
          else keyAlertSentAt.delete('exhausted');
          return buf;
        } catch (e) {
          lastError = e;
          nonQuotaFailure = true;
          console.error(`Gemini TTS fail: key=${keyLabel} model=${model}: ${e.message}`);
          break;
        }
      }
      if (modelQuotaBlocked) quotaBlockedModels++;
    }

    keyResults.push({ quotaBlockedModels, nonQuotaFailure });
    // Is key par quota (429) ruka hai to khud agli key par jao,
    // malik ko ittela bhi do. Yehi rotation hai: malik online ho
    // ya na ho, awaaz pasandeeda wali hi rehti hai jab tak koi
    // key zinda hai.
    if (quotaBlockedModels > 0 && keyIndex + 1 < keys.length) {
      const next = keys[keyIndex + 1];
      console.error(`Gemini TTS: key=${keyLabel} quota par ruki, agli key=${next.label} aazma raha hoon`);
      emitTtsKeyEvent({
        type: 'switch', fromIndex: keyIndex, toIndex: keyIndex + 1,
        fromLabel: keyLabel, toLabel: next.label, totalKeys: keys.length,
      });
      continue;
    }
    // Sirf 429 ke ilawa wali kharabi (masalan 404 model) par agli
    // key wohi nateeja degi; doosri awaaz par jana mana hai.
    break;
  }
  // Sab keys ke sab model quota par ruke hon to malik ko khabar do:
  // ab pasandeeda awaaz nahi mile gi, waqfe wala likha message jaye ga.
  if (models.length > 0 && keyResults.length === keys.length
      && keyResults.every((r) => r.quotaBlockedModels === models.length)) {
    console.error(`Gemini TTS: sab ${keys.length} keys ki had khatam (429/cooldown)`);
    geminiExhaustedUntil = Date.now() + 60 * 1000;
    emitTtsKeyEvent({ type: 'exhausted', totalKeys: keys.length });
    const e = new Error('Gemini TTS sab keys ki had khatam');
    e.voiceLimitExhausted = true;
    throw e;
  }
  // Sab model/key pehle se cooldown mein hon to global cooldown aur
  // na barhao: agli call par bhi waqfe wala message jaye ga, aur kisi
  // model ka cooldown khatam hote hi woh dobara aazmaya jaye ga.
  // Asal koshish fail hui ho to 15s ki mukhtasar rok.
  if (triedAny) geminiCooldownUntil = Date.now() + 15 * 1000;
  throw lastError || new Error('Gemini TTS sab model cooldown mein hain');
}


/*
 * Two-part Gemini generation (user order 2026-12-23): pehle wohi
 * English hidayat boli jati hai jis se pasandeeda awaaz bani thi,
 * phir asal jawab. Bhejne se pehle hidayat wala hissa kaat diya
 * jata hai — sirf jawab single voice note mein jata hai.
 * Kaatne ki jagah: dono hisson ke darmiyan ki lambi khaamoshi,
 * jo mutawaqqa split (hidayat/jawab lambai ka tanasub) ke sab se
 * qareeb ho. Sample upload-75f3c4cd.ogg (25.28s) mein boundary
 * 10.87-11.52s ki 0.65s khaamoshi par mili. Koi bharosay wali
 * khaamoshi na mile to throw — caller wohi two-part dobara aazmata hai,
 * hidayat wali awaaz kabhi nahi bheji jati.
 */
const TWO_PART_INSTRUCTION = 'Read the following text aloud exactly as written, '
  + 'in a warm, friendly, professional female voice, at a natural human pace, '
  + 'with natural pauses at punctuation. Do not add, omit, or repeat any words.';
function buildTwoPartPrompt(clean) {
  return `${TWO_PART_INSTRUCTION}\n\n${clean}`;
}
function parseSilences(stderr) {
  const starts = [...String(stderr).matchAll(/silence_start:\s*([\d.]+)/g)].map((m) => Number(m[1]));
  const ends = [...String(stderr).matchAll(/silence_end:\s*([\d.]+)\s*\|\s*silence_duration:\s*([\d.]+)/g)]
    .map((m) => ({ end: Number(m[1]), duration: Number(m[2]) }));
  return ends.map((e, i) => ({ start: starts[i] ?? (e.end - e.duration), ...e }));
}
function expectedSplitRatio(clean, lang) {
  // English hidayat ~15 harf/s, Urdu/Punjabi jawab ~11 harf/s.
  const instrSec = TWO_PART_INSTRUCTION.length / 15;
  const replySec = Math.max(1, clean.length / (lang === 'en' ? 15 : 11));
  return instrSec / (instrSec + replySec);
}
function chooseSplit(silences, totalDuration, clean, lang) {
  if (!totalDuration || totalDuration < 4) return null;
  const expected = totalDuration * expectedSplitRatio(clean, lang);
  const candidates = silences.filter((x) => x.duration >= 0.3
    && x.end > totalDuration * 0.15 && x.end < totalDuration * 0.9
    && totalDuration - x.end >= Math.max(1.5, expectedSeconds(clean) * 0.7));
  if (!candidates.length) return null;
  candidates.sort((a, b) => {
    const score = (x) => Math.abs(x.end - expected) - Math.min(x.duration, 1) * 0.5;
    return score(a) - score(b);
  });
  const best = candidates[0];
  // Mutawaqqa jagah se bohat door ho to bharosa nahi: ghalat kaat
  // se jawab ka hissa ur sakta hai, fallback behtar hai.
  if (Math.abs(best.end - expected) > Math.max(3, totalDuration * 0.22)) return null;
  return best.end;
}
function ffmpegPipe(args, input, maxOut = 3 * 1024 * 1024) {
  return new Promise((resolve) => {
    let ff;
    try { ff = spawn('ffmpeg', args); } catch { return resolve(null); }
    const chunks = []; let size = 0; let stderr = ''; let settled = false;
    const done = (v) => { if (!settled) { settled = true; clearTimeout(timer); resolve(v); } };
    const timer = setTimeout(() => { try { ff.kill('SIGKILL'); } catch {} done(null); }, 20000);
    ff.stdout.on('data', (c) => {
      size += c.length;
      if (size > maxOut) { try { ff.kill('SIGKILL'); } catch {} done(null); }
      else chunks.push(c);
    });
    ff.stderr.on('data', (c) => { if (stderr.length < 131072) stderr += c.toString(); });
    ff.on('error', () => done(null));
    ff.on('close', (code) => done({ code, stdout: Buffer.concat(chunks), stderr }));
    ff.stdin.on('error', () => {});
    ff.stdin.end(input);
  });
}
async function trimInstructionPart(audio, clean, lang) {
  const probe = await ffmpegPipe(
    ['-hide_banner', '-i', 'pipe:0', '-af', 'silencedetect=noise=-35dB:d=0.25', '-f', 'null', '-'],
    audio, 1024);
  if (!probe) throw new Error('Two-part trim: ffmpeg nahi chala');
  const durMatch = probe.stderr.match(/Duration: (\d+:\d\d:\d\d(?:\.\d+)?)/);
  // Pipe se aayi OGG/WAV par Duration aksar N/A hota hai: aakhri
  // time= line hi asal total hai.
  const timeLines = [...probe.stderr.matchAll(/time=(\d+:\d\d:\d\d(?:\.\d+)?)/g)];
  const total = timeLines.length
    ? parseClock(timeLines[timeLines.length - 1][1])
    : (durMatch ? parseClock(durMatch[1]) : 0);
  const silences = parseSilences(probe.stderr);
  const split = chooseSplit(silences, total, clean, lang);
  console.log(`Two-part trim: total=${total.toFixed(2)}s silences=${silences.length} `
    + `expected=${(total * expectedSplitRatio(clean, lang)).toFixed(2)}s split=${split === null ? 'none' : split.toFixed(2) + 's'}`);
  if (split === null) throw new Error('Two-part trim: boundary khaamoshi nahi mili');
  const cut = await ffmpegPipe(
    ['-hide_banner', '-i', 'pipe:0', '-vn',
      '-af', `atrim=start=${split.toFixed(3)},asetpts=PTS-STARTPTS`,
      '-ac', '1', '-ar', '48000', '-f', 'wav', 'pipe:1'],
    audio);
  if (!cut || cut.code !== 0 || cut.stdout.length < 1000) {
    throw new Error('Two-part trim: kaatna fail');
  }
  return cut.stdout;
}
async function geminiTwoPartTts(clean, lang) {
  const audio = await geminiTts(clean, lang, {
    twoPart: true, promptText: buildTwoPartPrompt(clean),
  });
  return trimInstructionPart(audio, clean, lang);
}


/*
 * Deepgram Ambreen (flux-ambreen-ur): ab yehi WAHID awaaz hai
 * (user order 2026-12-23, number 1 wali pasandeeda awaaz, $200
 * muft credit, card nahi). Batch REST: POST /v2/speak?model=
 * flux-ambreen-ur, Authorization: Token DEEPGRAM_API_KEY,
 * body { text }. Jawab mp3 aata hai, packageVoice usay WhatsApp
 * voice note (OGG/Opus) bana kar jaanchta hai.
 * Ambreen Urdu awaaz hai: Urdu aur Shahmukhi Punjabi dono saaf
 * parhti hai, Roman Urdu bhi usi par jata hai. English/Arabic/
 * Hindi par ye awaaz nahi chalti aur doosri awaaz lagana mana
 * hai — wahan waqfe wala likha message jata hai.
 * Key na ho ya had/credit khatam ho (401/402/403/429) to wohi
 * waqfe wala rasta + malik ko ittela. Gemini code dormant hai.
 */
const DEEPGRAM_MODEL = 'flux-ambreen-ur'; // sirf manzoor-shuda awaaz, env se nahi badlegi
const DEEPGRAM_LANGS = new Set(['ur', 'pa', 'roman']);
function deepgramKey() {
  return String(process.env.DEEPGRAM_API_KEY || '').trim().replace(/^["']|["']$/g, '');
}
async function deepgramTts(clean, lang) {
  if (!DEEPGRAM_LANGS.has(lang)) {
    const e = new Error(`Deepgram Ambreen par zuban ${lang} nahi chalti`);
    e.voiceLimitExhausted = true;
    e.unsupportedLang = true;
    throw e;
  }
  const key = deepgramKey();
  if (!key) {
    emitTtsKeyEvent({ type: 'exhausted', provider: 'deepgram', totalKeys: 0 });
    const e = new Error('DEEPGRAM_API_KEY nahi hai');
    e.voiceLimitExhausted = true;
    throw e;
  }
  const res = await fetchImpl(
    `https://api.deepgram.com/v2/speak?model=${DEEPGRAM_MODEL}`,
    {
      method: 'POST',
      signal: AbortSignal.timeout(25000),
      headers: {
        authorization: `Token ${key}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ text: clean }),
    },
  );
  if (!res.ok) {
    let detail = '';
    try { detail = String((await res.json() || {}).err_msg || ''); } catch {}
    console.error(`Deepgram TTS fail: model=${DEEPGRAM_MODEL} HTTP=${res.status}${detail ? ` ${detail.slice(0, 120)}` : ''}`);
    const e = new Error(`Deepgram TTS HTTP ${res.status}`);
    // Had/credit khatam ya key band: doosri awaaz nahi, waqfe wala
    // likha message + malik ko ittela.
    if ([401, 402, 403, 429].includes(res.status)) {
      e.voiceLimitExhausted = true;
      emitTtsKeyEvent({ type: 'exhausted', provider: 'deepgram', totalKeys: 1 });
    }
    throw e;
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 1000 || buf.length > 3 * 1024 * 1024) {
    throw new Error('Deepgram TTS awaaz ghalat size ki hai');
  }
  console.log(`Deepgram TTS awaaz mili: model=${DEEPGRAM_MODEL} bytes=${buf.length}`);
  keyAlertSentAt.delete('exhausted');
  return buf;
}

/*
 * Sab keys ki had khatam ho to saamne walay ko usi zuban mein
 * waqfe wala likha message: doosri awaaz bilkul nahi jati.
 */
const VOICE_LIMIT_BREAK = {
  ur: 'معذرت، اس وقت آواز کی حد ختم ہو گئی ہے۔ براہ کرم تھوڑی دیر بعد دوبارہ کوشش کریں۔ جاوید آئیں گے تو آپ سے بات کریں گے۔',
  pa: 'معذرت، اس ویلے آواز دی حد ختم ہو گئی اے۔ مہربانی کر کے تھوڑی دیر بعد دوبارہ کوشش کرو۔ جاوید آون گے تے تہاڈے نال گل کرن گے۔',
  roman: 'Maazrat, is waqt awaaz ki had khatam ho gayi hai. Barah-e-karam thodi dair baad dobara koshish karein. Javaid aayein ge to aap se baat karein ge.',
  en: 'Sorry, the voice limit has finished for now. Please try again after a little while. Javaid will talk to you when he comes.',
  ar: 'عذرا، لقد انتهى حد الصوت في الوقت الحالي. يرجى المحاولة مرة أخرى بعد قليل. سيتحدث جاويد معك عندما يأتي.',
};
function voiceLimitBreakText(lang) {
  return VOICE_LIMIT_BREAK[lang] || VOICE_LIMIT_BREAK.ur;
}

/*
 * Jawab ka voice package, ya { voiceLimitExhausted:true, breakText }
 * (sab keys ki had khatam — waqfe wala likha message jaye ga), ya
 * null (koi aur kharabi). Silsila SIRF aik hai: Deepgram
 * Ambreen. Gemini Kore code dormant hai, Edge/Google fallback
 * bilkul nahi (user order 2026-12-23): pasandeeda awaaz na bane
 * ya zuban us par na ho to koi doosri awaaz nahi jati, waqfe
 * wala likha message jata hai. Package kharab aaye to wohi
 * Ambreen aik baar aur aazmayi jati hai.
 */
async function speakReply(text, lang) {
  const clean = shapeForSpeech(cleanForSpeech(text));
  if (!clean) return null;
  const primary = speechLang(clean, lang);
  const key = `${primary}|deepgram-only:${DEEPGRAM_MODEL}|${clean}`;
  const cached = cacheGet(key);
  if (cached) {
    console.log(`TTS cache hit: bytes=${cached.buffer.length} seconds=${cached.seconds}`);
    return cached;
  }
  let lastError = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const audio = await deepgramTts(clean, lang);
      const pkg = await packageVoice(audio, clean);
      if (pkg) {
        console.log(`TTS tayyar: provider=deepgram-ambreen `
          + `bytes=${pkg.buffer.length} seconds=${pkg.seconds} ptt=${pkg.ptt}`);
        cachePut(key, clean, pkg);
        return pkg;
      }
      lastError = new Error('Ambreen awaaz khaamosh/kati');
      console.error(`TTS awaaz khaamosh/kati: provider=deepgram-ambreen koshish=${attempt}`);
    } catch (e) {
      lastError = e;
      console.error(`TTS koshish fail: provider=deepgram-ambreen koshish=${attempt}: ${e.message}`);
      if (e && e.voiceLimitExhausted) {
        return { voiceLimitExhausted: true, breakText: voiceLimitBreakText(lang), lang };
      }
      // Had ke ilawa kharabi par doosri koshish bhi wohi awaaz;
      // phir bhi na bane to null (likha jawab caller bhejta hai).
    }
  }
  if (lastError) console.error('TTS fail:', lastError.message);
  return null;
}

// Salaam/taaruf ki awaazein pehle se bana kar cache mein rakho taake
// pehla salaam bhi baghair intezaar ke jaye. Fire-and-forget.
let warmed = false;
function warmVoiceCache(items) {
  if (warmed) return;
  warmed = true;
  (async () => {
    for (const item of items || []) {
      try { await speakReply(item.text, item.lang); } catch {}
    }
    console.log(`TTS cache garam: entries=${voiceCache.size}`);
  })();
}

module.exports = {
  speakReply, voiceLimitBreakText, cleanForSpeech, shapeForSpeech, ttsStyleFor, splitChunks, packageVoice, toOggOpus,
  speechLang, expectedSeconds, maxSeconds, isAudible, warmVoiceCache,
  deepgramTts, DEEPGRAM_MODEL, geminiTts, geminiTwoPartTts, geminiKeyCount: () => geminiKeys().length,
  geminiKeyLabels: () => geminiKeys().map((k) => k.label), setTtsKeyEventHandler, buildTwoPartPrompt, parseSilences, chooseSplit, trimInstructionPart, buildGeminiTtsBody, edgeTts, edgeVoiceFor, buildEdgeSsml,
  transliterateUrduToRoman, edgeVoiceAttempt,
  secMsGec, parseEdgeAudioFrame,
  _setFetchForTest(fn) { fetchImpl = fn; },
  _clearCacheForTest() {
    voiceCache.clear(); warmed = false;
    preferredTtsModels.clear(); geminiCooldownUntil = 0; geminiExhaustedUntil = 0;
    edgeCooldownUntil = 0; geminiModelCooldown.clear(); keyAlertSentAt.clear();
  },
  _setEdgeEndpointForTest(ep) { edgeEndpointForTest = ep; },
};
