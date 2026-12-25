'use strict';
/*
 * Saamne wale ka naam: pehchan aur izzat se mukhatib karna.
 * - Naam maloom ho (pushName / khandan address / pehle bataya gaya
 *   naam) to izzat se bulao: bhai Kashif / sir Kashif, har jumle
 *   mein nahi, salaam aur kabhi kabhar jawab mein.
 * - Naya number, naam maloom na ho: taaruf ke baad aik hi baar
 *   narmi se naam poocho. Dobara kabhi nahi.
 * - Bataya gaya naam number ke saath file mein mehfooz rehta hai
 *   (AUTH_DIR ke saath volume par), restart/deploy ke baad bhi.
 * - Khandan aur malik se naam kabhi nahi poocha jata (features/ai
 *   wahan ye flow chalate hi nahi).
 */
const fs = require('fs');
const path = require('path');
const { normalizeNumber } = require('./utils');

const NAMES_FILE = process.env.AI_NAMES_FILE ||
  path.join(path.dirname(process.env.AUTH_DIR || path.join(__dirname, '..', 'auth_info')), 'ai-names.json');
const MAX_NAMES = Number(process.env.AI_MAX_NAMES) || 1000;

// number -> { name, source, askedAt, at }
const names = new Map();
try {
  const saved = JSON.parse(fs.readFileSync(NAMES_FILE, 'utf8'));
  for (const [k, v] of Object.entries(saved || {})) {
    const num = normalizeNumber(k);
    if (!num || !v || typeof v !== 'object') continue;
    names.set(num, {
      name: typeof v.name === 'string' && !/^(test|testing|tester|demo|sample|ٹیسٹ|ٹیسٹنگ|آزمائش|ڈیمو)$/i.test(v.name.trim()) ? v.name.slice(0, 60) : '',
      source: typeof v.source === 'string' ? v.source.slice(0, 20) : '',
      askedAt: Number(v.askedAt) || 0,
      at: Number(v.at) || 0,
    });
  }
} catch {}
function saveNames() {
  try {
    while (names.size > MAX_NAMES) names.delete(names.keys().next().value);
    fs.mkdirSync(path.dirname(NAMES_FILE), { recursive: true });
    const tmp = NAMES_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(names)));
    fs.renameSync(tmp, NAMES_FILE); // atomic
  } catch (e) { console.error('Naam save fail:', e.message); }
}

// Aam naam jo naam nahi hain / pushName mein aksar aate hain.
const NOT_NAMES = new Set([
  'whatsapp', 'unknown', 'user', 'customer', 'sir', 'madam', 'bhai', 'janab',
  'javaid', 'javed', 'assistant', 'bot', 'admin', 'owner', 'online', 'offline',
  'available', 'busy', 'alhamdulillah', 'mashallah', 'inshallah', 'allah',
  'pakistan', 'punjab', 'karachi', 'lahore', 'islamabad', 'shop', 'store',
  'online shop', 'mobile', 'phone', 'number', 'contact', 'friend', 'brother',
  'sister', 'mr', 'mrs', 'miss', 'dr', 'mian', 'ch', 'chaudhry', 'malik',
  'haji', 'hafiz', 'qari', 'mufti', 'molana', 'maulana', 'syed', 'shah',
  'khan', 'jutt', 'jatt', 'gujjar', 'rajput', 'sheikh', 'ansari', 'qureshi',
  'bhatti', 'cheema', 'warraich', 'arain', 'mughal', 'pathan', 'baloch',
  'sindhi', 'punjabi', 'urdu', 'hindi', 'english', 'official', 'channel',
  'tv', 'news', 'media', 'studio', 'design', 'designer', 'editor', 'video',
  'youtube', 'facebook', 'instagram', 'tiktok', 'free', 'sale', 'offer',
  'جاوید', 'بھائی', 'جناب', 'سر', 'نام', 'اللہ', 'پاکستان', 'نامعلوم',
  'test', 'testing', 'tester', 'demo', 'sample', 'ٹیسٹ', 'ٹیسٹنگ', 'آزمائش', 'ڈیمو',
]);
// Mashhoor naam Urdu hijjay mein: Urdu jawab mein Latin naam ajeeb
// lagta hai, is liye jana-pehchana naam Urdu mein likho.
const URDU_SPELLING = {
  kashif: 'کاشف', kashi: 'کاشی', ahmed: 'احمد', ahmad: 'احمد', shabbir: 'شبیر',
  nadeem: 'ندیم', ali: 'علی', hassan: 'حسن', husain: 'حسین', hussain: 'حسین',
  usman: 'عثمان', umar: 'عمر', bilal: 'بلال', hamza: 'حمزہ', talha: 'طلحہ',
  zubair: 'زبیر', tariq: 'طارق', khalid: 'خالد', rashid: 'راشد', sajid: 'ساجد',
  majid: 'ماجد', zahid: 'زاہد', shahid: 'شاہد', wahid: 'وحید', saeed: 'سعید',
  naveed: 'نوید', javed: 'جاوید', javaid: 'جاوید', imran: 'عمران', irfan: 'عرفان',
  rizwan: 'رضوان', adnan: 'عدنان', faisal: 'فیصل', kamran: 'کامران',
  salman: 'سلمان', arslan: 'ارسلان', arsalan: 'ارسلان', farhan: 'فرحان',
  zeeshan: 'ذیشان', shoaib: 'شعیب', sohaib: 'صہیب', waqas: 'وقاص',
  asif: 'آصف', atif: 'عاطف', arif: 'عارف', hanif: 'حنیف', latif: 'لطیف',
  sharif: 'شریف', rafiq: 'رفیق', sadiq: 'صادق', farooq: 'فاروق',
  siddique: 'صدیق', iqbal: 'اقبال', akhtar: 'اختر', anwar: 'انور',
  asghar: 'اصغر', akbar: 'اکبر', azam: 'اعظم', afzal: 'افضل', ajmal: 'اجمل',
  amjad: 'امجد', arshad: 'ارشد', aslam: 'اسلم', ayaz: 'ایاز', babar: 'بابر',
  bashir: 'بشیر', dilawar: 'دلاور', ejaz: 'اعجاز', fiaz: 'فیاض',
  ghulam: 'غلام', gulzar: 'گلزار', habib: 'حبیب', hafeez: 'حفیظ',
  haider: 'حیدر', hameed: 'حمید', haroon: 'ہارون', hasan: 'حسن',
  idrees: 'ادریس', ilyas: 'الیاس', imtiaz: 'امتیاز', inayat: 'عنایت',
  ishaq: 'اسحاق', ismail: 'اسماعیل', jameel: 'جمیل', karim: 'کریم',
  kareem: 'کریم', liaqat: 'لیاقت', maqbool: 'مقبول', maqsood: 'مقصود',
  mehmood: 'محمود', mahmood: 'محمود', mohammad: 'محمد', muhammad: 'محمد',
  mohammed: 'محمد', mudassar: 'مدثر', muneer: 'منیر', munir: 'منیر',
  mushtaq: 'مشتاق', naseer: 'نصیر', nasir: 'ناصر', nazir: 'نذیر',
  noor: 'نور', qasim: 'قاسم', raheem: 'رحیم', rahim: 'رحیم', rameez: 'رمیز', rauf: 'رؤف', rehan: 'ریحان', riaz: 'ریاض', sabir: 'صابر',
  safdar: 'صفدر', sagheer: 'صغیر', saleem: 'سلیم', sarfraz: 'سرفراز',
  sarwar: 'سرور', shafiq: 'شفیق', shahbaz: 'شہباز', shakeel: 'شکیل',
  shakil: 'شکیل', shams: 'شمس', sharjeel: 'شرجیل', shokat: 'شوکت',
  shaukat: 'شوکت', sohail: 'سہیل', suleman: 'سلیمان', sultan: 'سلطان',
  tanveer: 'تنویر', tasleem: 'تسلیم', tayyab: 'طیب', umair: 'عمیر',
  waheed: 'وحید', wajid: 'واجد', waleed: 'ولید', yaseen: 'یاسین',
  yasin: 'یاسین', yasir: 'یاسر', younas: 'یونس', younis: 'یونس',
  yousaf: 'یوسف', yousuf: 'یوسف', zaheer: 'ظہیر', zain: 'زین',
  zakir: 'ذاکر', zaman: 'زمان', zameer: 'ضمير', zia: 'ضیا', zubairi: 'زبیر',
  aamir: 'عامر', aaqib: 'عاقب', aasif: 'آصف', abbas: 'عباس', abdul: 'عبد',
  abdullah: 'عبداللہ', abid: 'عابد', adeel: 'عدیل', afaq: 'آفاق',
  aftab: 'آفتاب', agha: 'آغا', ahsan: 'احسن', aijaz: 'اعجاز', ajaz: 'اعجاز',
  akram: 'اکرم', alam: 'عالم', aleem: 'علیم', altaf: 'الطاف', aman: 'امان',
  ameen: 'امین', amin: 'امین', amir: 'عامر', anas: 'انس', anees: 'انیس',
  anis: 'انیس', anjum: 'انجم', aqib: 'عاقب', aqeel: 'عقیل', aqil: 'عقیل',
  arbaz: 'ارباذ', arham: 'ارحم', arman: 'ارمان', asad: 'اسد', ashar: 'اشعر',
  ashfaq: 'اشفاق', ashraf: 'اشرف', asim: 'عاصم',
  atiq: 'عتیق', atta: 'عطا', awais: 'اویس', ayan: 'ایان', ayub: 'ایوب', azeem: 'عظیم', azhar: 'اظہر', aziz: 'عزیز', azmat: 'عظمت',
  badar: 'بدر', badr: 'بدر', bakht: 'بخت', balal: 'بلال', barkat: 'برکت',
  basharat: 'بشارت', basheer: 'بشیر', basir: 'بصیر', baz: 'باز',
  // Larkiyon ke aam naam (behen keh kar mukhatib karne ke liye)
  fatima: 'فاطمہ', ayesha: 'عائشہ', aisha: 'عائشہ', maryam: 'مریم',
  zainab: 'زینب', khadija: 'خدیجہ', amina: 'آمنہ', hira: 'حرا',
  iqra: 'اقرا', mahnoor: 'ماہ نور', sana: 'ثنا',
  saba: 'صبا', huma: 'ہما', nadia: 'نادیہ', rabiya: 'رابعہ',
  sadia: 'سعدیہ', saima: 'صائمہ', salma: 'سلمیٰ', samina: 'ثمینہ',
  shazia: 'شازیہ', shumaila: 'شمائلہ', sobia: 'ثوبیہ', sumaira: 'سمیرا',
  tahira: 'طاہرہ', tehmina: 'تہمینہ', uzma: 'عظمیٰ', zahra: 'زہرا',
  zara: 'زارا', zoha: 'زوہا', alina: 'علینہ', alisha: 'علیشہ',
  anam: 'انعم', anaya: 'عنایہ', aneela: 'انیلہ', anila: 'انیلہ',
  arooj: 'عروج', asma: 'اسما', ateeqa: 'عتیقہ', bushra: 'بشریٰ',
  dua: 'دعا', eman: 'ایمان', iman: 'ایمان', fariha: 'فریحہ',
  farzana: 'فرزانہ', fiza: 'فضا', gulnaz: 'گلناز', hafsa: 'حفصہ',
  halima: 'حلیمہ', hamna: 'حمنہ', haniya: 'ہانیہ', hareem: 'حریم',
  hasina: 'حسینہ', hina: 'حنا', hoor: 'حور', iffat: 'عفت',
  ismat: 'عصمت', javeria: 'جویریہ', javaria: 'جویریہ', kainat: 'کائنات',
  kanwal: 'کنول', kiran: 'کرن', komal: 'کومل', laiba: 'لائبہ',
  maham: 'مہم', mahira: 'ماہرہ', maha: 'مہا', mahwish: 'مہوش',
  maira: 'مائرہ', malika: 'ملیکہ', manahil: 'مناہل', mansha: 'منشا',
  maria: 'ماریہ', marwa: 'مروہ', mehreen: 'مہرین',
  mehrosh: 'مہروش', mehru: 'مہرو', mehwish: 'مہوش', mishal: 'مشعل',
  misbah: 'مصباح', momina: 'مومنہ', mubeen: 'مبین', mubashra: 'مبشرہ',
  mudassra: 'مدثرہ', muqadas: 'مقدس', muqaddas: 'مقدس', muskan: 'مسکان',
  musrat: 'مسرت', mussarat: 'مسرت', naaz: 'ناز', nabia: 'نبیہ',
  nabila: 'نبیلہ', nadra: 'نادرہ', naeema: 'نعیمہ', nafisa: 'نفیسہ',
  naghma: 'نغمہ', naheed: 'ناہید', naila: 'نائلہ', naima: 'نعیمہ',
  najma: 'نجمہ', namra: 'نمرہ', nargis: 'نرگس', narmeen: 'نرمین',
  nasreen: 'نسرین', nasrin: 'نسرین', nawab: 'نواب', nayab: 'نایاب',
  nazia: 'نازیہ', nazish: 'نازش', nazma: 'نظمہ', nazneen: 'نازنین',
  neelam: 'نیلم', neelum: 'نیلم', neha: 'نیہا', nida: 'ندا',
  nighat: 'نگہت', niha: 'نیہا', nimra: 'نمرہ', nisha: 'نشا',
  nishan: 'نشان', noreen: 'نورین', nosheen: 'نوشین', nousheen: 'نوشین',
  nusrat: 'نصرت', nuzhat: 'نزہت', palwasha: 'پلوشہ', parveen: 'پروین',
  parvin: 'پروین', parwasha: 'پروشہ', perveen: 'پروین', qandeel: 'قندیل', qurat: 'قرت', qurrat: 'قرت', rabia: 'رابعہ',
  rabita: 'رابطہ', raeesa: 'رئیسہ', rafia: 'رافیہ', rafiqa: 'رفیقہ',
  raghda: 'رغدہ', rahana: 'ریحانہ', rahila: 'راحیلہ', rahma: 'رحمہ',
  rahmah: 'رحمہ', raina: 'رائنہ', raisa: 'رئیسہ',
  rajia: 'راجیہ', rajiya: 'راجیہ', rakshanda: 'رخشندہ', ramesha: 'رمیشہ',
  rameesha: 'رمیشہ', ramila: 'رمیلہ', ramla: 'رملہ', ramlah: 'رملہ',
  ramna: 'رمنا', ramsha: 'رمشا',
  // Urdu script wali shaklein bhi pehchano (behen/bhai faislay ke liye)
  'فاطمہ': 'فاطمہ', 'عائشہ': 'عائشہ', 'مریم': 'مریم', 'زینب': 'زینب',
  'خدیجہ': 'خدیجہ', 'آمنہ': 'آمنہ', 'حرا': 'حرا', 'اقرا': 'اقرا',
  'ثنا': 'ثنا', 'صبا': 'صبا', 'ہما': 'ہما', 'نادیہ': 'نادیہ',
  'رابعہ': 'رابعہ', 'سعدیہ': 'سعدیہ', 'صائمہ': 'صائمہ', 'ثمینہ': 'ثمینہ',
  'شازیہ': 'شازیہ', 'ثوبیہ': 'ثوبیہ', 'سمیرا': 'سمیرا', 'طاہرہ': 'طاہرہ',
  'عظمیٰ': 'عظمیٰ', 'زہرا': 'زہرا', 'زارا': 'زارا', 'علینہ': 'علینہ',
  'انعم': 'انعم', 'بشریٰ': 'بشریٰ', 'دعا': 'دعا', 'ایمان': 'ایمان',
  'حفصہ': 'حفصہ', 'حنا': 'حنا', 'جویریہ': 'جویریہ', 'کائنات': 'کائنات',
  'کنول': 'کنول', 'کرن': 'کرن', 'کومل': 'کومل', 'لائبہ': 'لائبہ',
  'ماہرہ': 'ماہرہ', 'مسکان': 'مسکان', 'ناز': 'ناز', 'نائلہ': 'نائلہ',
  'نجمہ': 'نجمہ', 'نمرہ': 'نمرہ', 'نرگس': 'نرگس', 'نسرین': 'نسرین',
  'نایاب': 'نایاب', 'نازیہ': 'نازیہ', 'نیلم': 'نیلم', 'ندا': 'ندا',
  'نوشین': 'نوشین', 'نصرت': 'نصرت', 'پروین': 'پروین', 'قندیل': 'قندیل',
  'رانی': 'رانی', 'رمشا': 'رمشا',
};
const FEMALE_NAMES = new Set([
  'fatima', 'ayesha', 'aisha', 'maryam', 'zainab', 'khadija', 'amina', 'hira',
  'iqra', 'mahnoor', 'sana', 'saba', 'huma', 'nadia', 'rabiya', 'sadia',
  'saima', 'salma', 'samina', 'shazia', 'shumaila', 'sobia', 'sumaira',
  'tahira', 'tehmina', 'uzma', 'zahra', 'zara', 'zoha', 'alina', 'alisha',
  'anam', 'anaya', 'aneela', 'anila', 'arooj', 'asma', 'bushra', 'dua',
  'eman', 'iman', 'fariha', 'farzana', 'fiza', 'gulnaz', 'hafsa', 'halima',
  'hamna', 'haniya', 'hareem', 'hina', 'hoor', 'iffat', 'ismat', 'javeria',
  'javaria', 'kainat', 'kanwal', 'kiran', 'komal', 'laiba', 'maham', 'mahira',
  'maha', 'maira', 'malika', 'manahil', 'maria', 'marwa', 'mehreen', 'mehwish',
  'mishal', 'misbah', 'momina', 'muskan', 'naaz', 'nabila', 'nadra', 'naeema',
  'nafisa', 'naghma', 'naheed', 'naila', 'najma', 'namra', 'nargis', 'nasreen',
  'nayab', 'nazia', 'nazish', 'neelam', 'neha', 'nida', 'nighat', 'nimra',
  'noreen', 'nosheen', 'nusrat', 'parveen', 'qandeel', 'rabia', 'raeesa',
  'rahila', 'rahma', 'rania', 'rani', 'ramsha', 'ramesha',
  'فاطمہ', 'عائشہ', 'مریم', 'زینب', 'خدیجہ', 'آمنہ', 'حرا', 'اقرا', 'ثنا',
  'صبا', 'ہما', 'نادیہ', 'رابعہ', 'سعدیہ', 'صائمہ', 'ثمینہ', 'شازیہ', 'ثوبیہ',
  'سمیرا', 'طاہرہ', 'عظمیٰ', 'زہرا', 'زارا', 'علینہ', 'انعم', 'بشریٰ', 'دعا',
  'ایمان', 'حفصہ', 'حنا', 'جویریہ', 'کائنات', 'کنول', 'کرن', 'کومل', 'لائبہ',
  'ماہرہ', 'مسکان', 'ناز', 'نائلہ', 'نجمہ', 'نمرہ', 'نرگس', 'نسرین', 'نایاب',
  'نازیہ', 'نیلم', 'ندا', 'نوشین', 'نصرت', 'پروین', 'قندیل', 'رانی', 'رمشا',
]);

// Jura hua naam todo: "Javaidiqbal" / "JavaidIqbal" -> "Javaid Iqbal".
// Sirf tab jab dono hisse jane-pehchane naam hon, warna asal lafz.
function splitCompoundName(word) {
  const camel = String(word || '').replace(/([a-z])([A-Z])/g, '$1 $2').split(' ').filter(Boolean);
  if (camel.length === 2 && URDU_SPELLING[camel[0].toLowerCase()] && URDU_SPELLING[camel[1].toLowerCase()]) {
    return camel.map(w => w[0].toUpperCase() + w.slice(1).toLowerCase()).join(' ');
  }
  const lower = String(word || '').toLowerCase();
  for (let i = 3; i < lower.length - 2; i++) {
    const a = lower.slice(0, i), b = lower.slice(i);
    if (URDU_SPELLING[a] && URDU_SPELLING[b]) {
      return [a, b].map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
    }
  }
  return '';
}

// Naam saaf karo: emoji/nishan/number hatao, pehla lafz lo.
// "Kashif Jutt 🌹" -> "Kashif", "کاشف جٹ" -> "کاشف".
// Naam na lage to khaali string.
function cleanName(raw) {
  let t = String(raw || '')
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, ' ')
    .replace(/[0-9٠-٩۰-۹]/g, ' ')
    .replace(/[^\p{L}\p{M}\s.'-]/gu, ' ')
    .replace(/\s+/g, ' ').trim();
  if (!t) return '';
  // Izzat walay lafz shuru mein hon to hata do: "Bhai Kashif", "Mr Kashif"
  t = t.replace(/^(bhai|behen|baji|apa|aapi|sir|madam|mr|mrs|miss|dr|janab|بھائی|بہن|باجی|آپا|سر|جناب)\s+/i, '');
  const words = t.split(' ').filter(Boolean);
  let first = words[0] || '';
  // "Muhammad Kashif" / "محمد کاشف" mein asal naam doosra hai.
  if (/^(muhammad|mohammad|mohammed|muhamad|mohamad|محمد)$/i.test(first) && words[1]) first = words[1];
  first = first.replace(/^[.'-]+|[.'-]+$/g, '');
  const compound = splitCompoundName(first);
  if (compound) return compound;
  if (first.length < 2 || first.length > 25) return '';
  if (NOT_NAMES.has(first.toLowerCase())) return '';
  // Sirf aik hi harf bar bar (aaa) naam nahi.
  if (/^(.)\1+$/.test(first)) return '';
  return first;
}

function isFemaleName(name) {
  const first = String(name || '').split(' ')[0]; return FEMALE_NAMES.has(first.toLowerCase()) || FEMALE_NAMES.has(first);
}

// Naam ko zuban ke hisab se likho: Urdu jawab mein mashhoor naam
// Urdu hijjay mein, Roman/English mein asal shakal mein.
function nameInLang(name, lang) {
  const n = String(name || '');
  if ((lang === 'ur' || lang === 'pa') && /^[A-Za-z.'\s-]+$/.test(n)) {
    return n.split(' ').map(w => URDU_SPELLING[w.toLowerCase()] || w).join(' ');
  }
  return n;
}

// Izzat se mukhatib: bhai Kashif / behen Fatima / sir Kashif.
function respectfulAddress(name, lang = 'ur') {
  const clean = cleanName(name);
  if (!clean) return '';
  const female = isFemaleName(clean);
  const shown = nameInLang(clean, lang);
  if (lang === 'en') return female ? `Ms. ${shown}` : `Sir ${shown}`;
  if (lang === 'roman') return female ? `Behen ${shown}` : `Bhai ${shown}`;
  if (lang === 'ar') return female ? `أختي ${shown}` : `أخي ${shown}`;
  return female ? `بہن ${shown}` : `بھائی ${shown}`; // ur / pa
}

// Message mein bataya gaya naam pehchano:
// "mera naam Kashif hai", "my name is Kashif", "میرا نام کاشف ہے",
// "main Kashif hoon", "اسمي كاشف". Na mile to ''.
const NAME_STOP = new Set([
  'hai', 'hain', 'hoon', 'hun', 'tha', 'thi', 'aur', 'or', 'ka', 'ki', 'ke',
  'ko', 'se', 'mein', 'main', 'aap', 'tum', 'yeh', 'ye', 'woh', 'wo', 'kya',
  'kyun', 'kaise', 'kab', 'kahan', 'nahi', 'nahin', 'bhi', 'to', 'hi', 'na',
  'the', 'a', 'an', 'and', 'is', 'am', 'are', 'from', 'not', 'no', 'yes',
  'theek', 'thik', 'acha', 'achha', 'busy', 'masroof', 'pareshan', 'khush',
  'naraz', 'thaka', 'bimar', 'beemar', 'akela', 'ready', 'online', 'offline',
  'student', 'teacher', 'editor', 'designer', 'youtuber', 'subscriber',
  'ٹھیک', 'اچھا', 'مصروف', 'پریشان', 'خوش', 'ناراض', 'بیمار', 'اکیلا',
  'ہے', 'ہیں', 'ہوں', 'تھا', 'تھی', 'اور', 'کا', 'کی', 'کے', 'کو', 'سے',
  'میں', 'آپ', 'تم', 'یہ', 'وہ', 'کیا', 'نہیں', 'بھی', 'تو', 'جی', 'بھائی',
]);
function extractToldName(text) {
  const raw = String(text || '').trim();
  if (!raw || raw.length > 300) return '';
  const patterns = [
    /(?:mera|meri|my)\s+(?:naam|name)\s+(?:hai\s+|is\s+)?([A-Za-z\u0600-\u06FF.'-]{2,25})/i,
    /(?:naam|name)\s+(?:mera|meri|my)\s+([A-Za-z\u0600-\u06FF.'-]{2,25})/i,
    /میرا\s+نام\s+([\u0600-\u06FF]{2,25})/,
    /نام\s+میرا\s+([\u0600-\u06FF]{2,25})/,
    /اسمي\s+([\u0600-\u06FF]{2,25})/,
    /(?:main|mein)\s+([A-Za-z]{2,25})\s+(?:hoon|hun|hu)\b/i,
    /میں\s+([\u0600-\u06FF]{2,25})\s+ہوں/,
    /(?:i\s+am|i'm|this\s+is)\s+([A-Za-z]{2,25})\b/i,
  ];
  for (const re of patterns) {
    const m = raw.match(re);
    if (!m) continue;
    const cand = m[1].replace(/^[.'-]+|[.'-]+$/g, '');
    if (NAME_STOP.has(cand.toLowerCase()) || NAME_STOP.has(cand)) continue;
    const clean = cleanName(cand);
    if (clean) return clean;
  }
  return '';
}

function getRecord(number) {
  const num = normalizeNumber(number);
  return num ? names.get(num) || null : null;
}
function knownName(number) {
  const rec = getRecord(number);
  return rec && rec.name ? cleanName(rec.name) : '';
}
function wasAsked(number) {
  const rec = getRecord(number);
  return !!(rec && rec.askedAt);
}
function rememberName(number, name, source = 'told') {
  const num = normalizeNumber(number);
  const clean = cleanName(name);
  if (!num || !clean) return '';
  const rec = names.get(num) || { name: '', source: '', askedAt: 0, at: 0 };
  // Bataya gaya naam pushName se zyada pakka hai; pushName purane
  // bataye gaye naam ko kabhi na badle.
  if (rec.name && rec.source === 'told' && source !== 'told') return rec.name;
  rec.name = clean;
  rec.source = source;
  rec.at = Date.now();
  names.set(num, rec);
  saveNames();
  return clean;
}
function markAsked(number) {
  const num = normalizeNumber(number);
  if (!num) return;
  const rec = names.get(num) || { name: '', source: '', askedAt: 0, at: 0 };
  if (!rec.askedAt) { rec.askedAt = Date.now(); names.set(num, rec); saveNames(); }
}

// Naam poochhne wala jumla, zuban ke hisab se (taaruf ke baad aik baar).
function askNameText(lang = 'ur') {
  return {
    ur: 'آپ کا نام کیا ہے؟',
    pa: 'تہاڈا ناں کی اے؟',
    roman: 'Aap ka naam kya hai?',
    en: 'May I know your name, please?',
    ar: 'ما اسمك من فضلك؟',
  }[lang] || 'آپ کا نام کیا ہے؟';
}

module.exports = {
  cleanName, extractToldName, respectfulAddress, nameInLang, isFemaleName,
  knownName, wasAsked, rememberName, markAsked, askNameText,
  _resetForTest() { names.clear(); saveNames(); },
  _recordForTest(number) { return getRecord(number); },
};
