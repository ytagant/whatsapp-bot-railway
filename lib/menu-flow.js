'use strict';
/*
 * Teen ikhtiyar (malik ka hukm 2026-12-25):
 * 1) موسم جاننے کے لیے  2) ہیڈ لائنز  3) نماز کے اوقات
 * - Mausam: shehar poochho -> zila poochho -> Open-Meteo se mausam.
 * - Headlines: foran taza Pakistan headlines (Express Urdu RSS,
 *   na mile to Dawn RSS), top 5-8, source ke saath.
 * - Namaz: division/shehar poochho -> zila poochho -> Aladhan
 *   (method 1 = University of Islamic Sciences, Karachi) auqaat.
 * Har chat ki halat alag, 15 minute baad purani halat khatam.
 * Koi bhi shehar chalega: Open-Meteo geocoding se jagah dhoondho.
 */
const { fetchJson, fetchText, parseRss, isArabicText } = require('./utils');
const { generateImage, TEXTS: IMG_TEXTS } = require('./image-edit');

const TTL_MS = 15 * 60 * 1000;
const pending = new Map(); // chatKey -> { kind, step, city, lang, at }
let deps = null; // test ke liye { fetchJson, fetchText }

function langOf(text, hint) {
  if (['ur', 'roman', 'en', 'ar'].includes(hint)) return hint;
  const t = String(text || '');
  if (/[\u0600-\u06FF]/.test(t)) return isArabicText(t) ? 'ar' : 'ur';
  if (/\b(mujhe|aap|hai|chahiye|ka|ki|ke|mein|batao|bataein)\b/i.test(t)) return 'roman';
  return 'en';
}
const T = {
  askCityWeather: {
    ur: 'موسم جاننے کے لیے اپنا شہر بتائیں۔',
    roman: 'Mausam jaanne ke liye apna shehar batayein.',
    en: 'Please tell me your city for the weather.',
    ar: 'أخبرني بمدينتك لمعرفة الطقس.',
  },
  askDistrict: {
    ur: 'اب اپنا ضلع بتائیں۔',
    roman: 'Ab apna zila batayein.',
    en: 'Now please tell me your district.',
    ar: 'الآن أخبرني بمنطقتك.',
  },
  askCityPrayer: {
    ur: 'نماز کے اوقات کے لیے اپنا ڈویژن یا شہر بتائیں، جیسے ملتان۔',
    roman: 'Namaz ke auqaat ke liye apna division ya shehar batayein, jaise Multan.',
    en: 'For prayer times, please tell me your division or city, for example Multan.',
    ar: 'لأوقات الصلاة، أخبرني بمدينتك.',
  },
  notFound: {
    ur: 'معذرت، یہ جگہ نہیں ملی۔ شہر اور ضلع کا نام دوبارہ صاف لکھ کر بھیجیں۔',
    roman: 'Mazrat, ye jagah nahi mili. Shehar aur zila ka naam dobara saaf likh kar bhejein.',
    en: 'Sorry, I could not find that place. Please write the city and district name again clearly.',
    ar: 'عذرا، لم أجد هذا المكان. اكتب اسم المدينة والمنطقة مرة أخرى بوضوح.',
  },
  askImageKind: {
    ur: 'تصویر کیسے بنوانی ہے؟ نام یا نمبر لکھ کر بھیجیں:',
    roman: 'Tasveer kaise banwani hai? Naam ya number likh kar bhejein:',
    en: 'How do you want the image? Write the option name or number:',
    ar: 'كيف تريد الصورة؟ اكتب اسم الخيار أو رقمه:',
  },
  askPrompt: {
    ur: 'ٹھیک ہے، لکھ کر بتائیں کیسی تصویر بناؤں۔',
    roman: 'Theek hai, likh kar batayein kaisi tasveer banaun.',
    en: 'Okay, please describe the image you want.',
    ar: 'حسنا، اكتب وصف الصورة التي تريدها.',
  },
  askImage: {
    ur: 'ٹھیک ہے، تصویر بھیجیں اور ساتھ لکھیں کیا بدلنا ہے۔ چہرہ بالکل نہیں بدلے گا۔',
    roman: 'Theek hai, tasveer bhejein aur saath likhein kya badalna hai. Chahra bilkul nahi badle ga.',
    en: 'Okay, send the image and write what to change. The face will not change at all.',
    ar: 'حسنا، أرسل الصورة واكتب ما تريد تغييره. لن يتغير الوجه أبدا.',
  },
  fail: {
    ur: 'معذرت، اس وقت معلومات نہیں مل سکیں۔ تھوڑی دیر بعد دوبارہ کوشش کریں۔',
    roman: 'Mazrat, is waqt maloomat nahi mil sakin. Thodi dair baad dobara koshish karein.',
    en: 'Sorry, I could not get the information right now. Please try again in a little while.',
    ar: 'عذرا، لم أتمكن من الحصول على المعلومات الآن. حاول مرة أخرى بعد قليل.',
  },
};

// Aam Urdu shehar naamon ko English shakal mein badlo taake
// geocoding pakar le; baqi naam jaisa likha hai waisa hi jata hai.
const CITY_ALIASES = {
  'ملتان': 'Multan', 'خانیوال': 'Khanewal', 'لاہور': 'Lahore', 'کراچی': 'Karachi',
  'اسلام آباد': 'Islamabad', 'راولپنڈی': 'Rawalpindi', 'فیصل آباد': 'Faisalabad',
  'پشاور': 'Peshawar', 'کوئٹہ': 'Quetta', 'حیدرآباد': 'Hyderabad', 'گوجرانوالہ': 'Gujranwala',
  'سیالکوٹ': 'Sialkot', 'بہاولپور': 'Bahawalpur', 'سرگودھا': 'Sargodha', 'ساہیوال': 'Sahiwal',
  'میاں چنوں': 'Mian Channu', 'وہاڑی': 'Vehari', 'لودھراں': 'Lodhran', 'مظفر گڑھ': 'Muzaffargarh',
  'ڈیرہ غازی خان': 'Dera Ghazi Khan', 'رحیم یار خان': 'Rahim Yar Khan', 'جھنگ': 'Jhang',
  'قصور': 'Kasur', 'شیخوپورہ': 'Sheikhupura', 'اوکاڑہ': 'Okara', 'پاکپتن': 'Pakpattan',
  'بہاولنگر': 'Bahawalnagar', 'لیہ': 'Layyah', 'بھکر': 'Bhakkar', 'میانوالی': 'Mianwali',
  'اٹک': 'Attock', 'چکوال': 'Chakwal', 'جہلم': 'Jhelum', 'گجرات': 'Gujrat',
  'منڈی بہاؤالدین': 'Mandi Bahauddin', 'نارووال': 'Narowal', 'حافظ آباد': 'Hafizabad',
  'ٹوبہ ٹیک سنگھ': 'Toba Tek Singh', 'چنیوٹ': 'Chiniot', 'خوشاب': 'Khushab',
  'راجن پور': 'Rajanpur', 'مردان': 'Mardan', 'ایبٹ آباد': 'Abbottabad', 'سوات': 'Swat',
  'سکھر': 'Sukkur', 'لاڑکانہ': 'Larkana', 'میرپور خاص': 'Mirpur Khas', 'نواب شاہ': 'Nawabshah',
  'گلگت': 'Gilgit', 'مظفر آباد': 'Muzaffarabad', 'میرپور': 'Mirpur',
};
function alias(name) {
  const t = String(name || '').trim();
  return CITY_ALIASES[t] || t;
}
// English jagah naam ka Urdu naam (message mein sirf Urdu naam jaye,
// English line Urdu jumlay ko ulta kar deti hai).
function urduName(en) {
  const t = String(en || '').trim();
  for (const [ur, e] of Object.entries(CITY_ALIASES)) if (e === t) return ur;
  try {
    for (const d of DIVISIONS) {
      if (d[0] === t) return d[1];
      for (const dist of d[2]) if (dist[0] === t) return dist[1];
    }
  } catch (e) {}
  return t;
}

async function geocode(query) {
  const fj = (deps && deps.fetchJson) || fetchJson;
  const url = 'https://geocoding-api.open-meteo.com/v1/search?count=5&language=en&format=json&name='
    + encodeURIComponent(query);
  const data = await fj(url, 12000);
  const results = (data && data.results) || [];
  // Pakistan wali jagah pehle; na ho to pehli.
  return results.find((r) => r.country_code === 'PK') || results[0] || null;
}
// Zila pehle aazmao (asal jagah aksar zila hi hota hai), phir shehar.
async function findPlace(city, district) {
  for (const q of [district, city, `${district} ${city}`]) {
    if (!q) continue;
    try {
      const place = await geocode(alias(q));
      if (place) return place;
    } catch (e) { console.error('Geocode fail:', e.message); }
  }
  return null;
}

const WEATHER_WORDS = {
  ur: { 0: 'صاف آسمان', 1: 'زیادہ تر صاف', 2: 'جزوی ابر آلود', 3: 'ابر آلود', 45: 'دھند', 48: 'دھند', 51: 'ہلکی بوندا باندی', 53: 'بوندا باندی', 55: 'تیز بوندا باندی', 61: 'ہلکی بارش', 63: 'بارش', 65: 'تیز بارش', 71: 'برف', 73: 'برف', 75: 'تیز برف', 80: 'بارش کے چھینٹے', 81: 'بارش', 82: 'تیز بارش', 95: 'گرج چمک کے ساتھ بارش' },
  roman: { 0: 'saaf aasman', 1: 'zyada tar saaf', 2: 'kuch badal', 3: 'badal chhaye hue', 45: 'dhund', 48: 'dhund', 51: 'halki boonda baandi', 53: 'boonda baandi', 55: 'tez boonda baandi', 61: 'halki barish', 63: 'barish', 65: 'tez barish', 71: 'barf', 73: 'barf', 75: 'tez barf', 80: 'barish ke chheente', 81: 'barish', 82: 'tez barish', 95: 'garaj chamak ke saath barish' },
  en: { 0: 'clear sky', 1: 'mostly clear', 2: 'partly cloudy', 3: 'cloudy', 45: 'fog', 48: 'fog', 51: 'light drizzle', 53: 'drizzle', 55: 'heavy drizzle', 61: 'light rain', 63: 'rain', 65: 'heavy rain', 71: 'snow', 73: 'snow', 75: 'heavy snow', 80: 'rain showers', 81: 'rain', 82: 'heavy rain', 95: 'thunderstorm' },
  ar: { 0: 'سماء صافية', 1: 'صاف غالبا', 2: 'غائم جزئيا', 3: 'غائم', 45: 'ضباب', 48: 'ضباب', 51: 'رذاذ خفيف', 53: 'رذاذ', 55: 'رذاذ كثيف', 61: 'مطر خفيف', 63: 'مطر', 65: 'مطر غزير', 71: 'ثلج', 73: 'ثلج', 75: 'ثلج كثيف', 80: 'زخات مطر', 81: 'مطر', 82: 'مطر غزير', 95: 'عاصفة رعدية' },
};
async function weatherText(city, district, lang) {
  const place = await findPlace(city, district);
  if (!place) return null;
  const fj = (deps && deps.fetchJson) || fetchJson;
  const url = 'https://api.open-meteo.com/v1/forecast?latitude=' + place.latitude
    + '&longitude=' + place.longitude
    + '&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m'
    + '&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max'
    + '&timezone=Asia%2FKarachi&forecast_days=1';
  const d = await fj(url, 12000);
  const cur = d.current || {}; const daily = d.daily || {};
  const cond = (WEATHER_WORDS[lang] || WEATHER_WORDS.ur)[cur.weather_code] || '';
  const name = [place.name, place.admin2, place.admin1].filter(Boolean).join(', ');
  const temp = Math.round(cur.temperature_2m);
  const max = Math.round((daily.temperature_2m_max || [])[0]);
  const min = Math.round((daily.temperature_2m_min || [])[0]);
  const rain = (daily.precipitation_probability_max || [])[0];
  const hum = cur.relative_humidity_2m;
  const wind = Math.round(cur.wind_speed_10m);
  // Har baat alag satar, pehle naam phir qeemat; °C/% nishan
  // Urdu satar ko ulta kar dete hain, is liye lafz likho.
  if (lang === 'en') return [`Weather in ${district || place.name}`, `Condition: ${cond}`, `Temperature now: ${temp} degrees`, `Today high: ${max} degrees`, `Today low: ${min} degrees`, `Humidity: ${hum} percent`, `Wind: ${wind} km per hour`, `Rain chance: ${rain} percent`].join('\n');
  if (lang === 'roman') return [`${district || place.name} ka mausam`, `Halat: ${cond}`, `Abhi darja hararat: ${temp} degree`, `Aaj zyada se zyada: ${max} degree`, `Aaj kam se kam: ${min} degree`, `Nami: ${hum} feesad`, `Hawa: ${wind} kilometer fi ghanta`, `Barish ka imkan: ${rain} feesad`].join('\n');
  if (lang === 'ar') return [`طقس ${urduName(district || place.name)}`, `الحالة: ${cond}`, `الحرارة الآن: ${temp} درجة`, `العظمى اليوم: ${max} درجة`, `الصغرى اليوم: ${min} درجة`, `الرطوبة: ${hum} بالمئة`, `الرياح: ${wind} كم في الساعة`, `احتمال المطر: ${rain} بالمئة`].join('\n');
  return [`${urduName(district || place.name)} کا موسم`, `حالت: ${cond}`, `اس وقت درجہ حرارت: ${temp} ڈگری`, `آج زیادہ سے زیادہ: ${max} ڈگری`, `آج کم سے کم: ${min} ڈگری`, `نمی: ${hum} فیصد`, `ہوا: ${wind} کلومیٹر فی گھنٹہ`, `بارش کا امکان: ${rain} فیصد`].join('\n');
}

async function headlinesText(lang) {
  const ft = (deps && deps.fetchText) || fetchText;
  const sources = [
    { name: 'Express Urdu', url: 'https://www.express.pk/feed/' },
    { name: 'Dawn', url: 'https://www.dawn.com/feeds/home' },
  ];
  for (const src of sources) {
    try {
      const xml = await ft(src.url, 12000);
      const items = parseRss(xml, 8).filter((i) => i.title);
      if (items.length >= 3) {
        const head = lang === 'en' ? 'Latest headlines' : lang === 'roman' ? 'Taza headlines' : lang === 'ar' ? 'آخر العناوين' : 'تازہ ہیڈ لائنز';
        const srcPart = (lang === 'en' || lang === 'roman') ? ` (${src.name})` : '';
        return `${head}${srcPart}:\n` + items.map((i, n) => `${n + 1} ${i.title}`).join('\n');
      }
    } catch (e) { console.error(`Headlines fail ${src.name}:`, e.message); }
  }
  return null;
}

async function prayerText(city, district, lang) {
  const place = await findPlace(city, district);
  if (!place) return null;
  const fj = (deps && deps.fetchJson) || fetchJson;
  const url = 'https://api.aladhan.com/v1/timings?latitude=' + place.latitude
    + '&longitude=' + place.longitude + '&method=1';
  const d = await fj(url, 12000);
  const t = d && d.data && d.data.timings;
  if (!t) return null;
  const date = (d.data.date && d.data.date.readable) || '';
  const name = [place.name, place.admin2].filter(Boolean).join(', ');
  const labels = {
    ur: ['نماز کے اوقات', 'فجر', 'ظہر', 'عصر', 'مغرب', 'عشا'],
    roman: ['Namaz ke auqaat', 'Fajr', 'Zohar', 'Asar', 'Maghrib', 'Isha'],
    en: ['Prayer times', 'Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha'],
    ar: ['أوقات الصلاة', 'الفجر', 'الظهر', 'العصر', 'المغرب', 'العشاء'],
  }[lang] || [];
  const placeName = (lang === 'ur' || lang === 'ar') ? urduName(district || place.name) : (district || place.name);
  const lines = [`${labels[0]}`, placeName];
  if (date && (lang === 'en' || lang === 'roman')) lines.push(date);
  lines.push(`${labels[1]}: ${t.Fajr}`, `${labels[2]}: ${t.Dhuhr}`, `${labels[3]}: ${t.Asr}`, `${labels[4]}: ${t.Maghrib}`, `${labels[5]}: ${t.Isha}`);
  return lines.join('\n');
}


// Division -> zila list (Punjab divisions + baray shehar).
// Har entry: [English naam (geocode ke liye), Urdu naam, [[district EN, district UR], ...]]
const DIVISIONS = [
  ['Lahore', 'لاہور', [['Lahore','لاہور'],['Kasur','قصور'],['Sheikhupura','شیخوپورہ'],['Nankana Sahib','ننکانہ صاحب']]],
  ['Multan', 'ملتان', [['Multan','ملتان'],['Khanewal','خانیوال'],['Vehari','وہاڑی'],['Lodhran','لودھراں']]],
  ['Faisalabad', 'فیصل آباد', [['Faisalabad','فیصل آباد'],['Jhang','جھنگ'],['Toba Tek Singh','ٹوبہ ٹیک سنگھ'],['Chiniot','چنیوٹ']]],
  ['Gujranwala', 'گوجرانوالہ', [['Gujranwala','گوجرانوالہ'],['Gujrat','گجرات'],['Hafizabad','حافظ آباد'],['Mandi Bahauddin','منڈی بہاؤالدین'],['Narowal','نارووال'],['Sialkot','سیالکوٹ']]],
  ['Rawalpindi', 'راولپنڈی', [['Rawalpindi','راولپنڈی'],['Attock','اٹک'],['Chakwal','چکوال'],['Jhelum','جہلم'],['Murree','مری']]],
  ['Sargodha', 'سرگودھا', [['Sargodha','سرگودھا'],['Bhakkar','بھکر'],['Khushab','خوشاب'],['Mianwali','میانوالی']]],
  ['Bahawalpur', 'بہاولپور', [['Bahawalpur','بہاولپور'],['Bahawalnagar','بہاولنگر'],['Rahim Yar Khan','رحیم یار خان']]],
  ['Dera Ghazi Khan', 'ڈیرہ غازی خان', [['Dera Ghazi Khan','ڈیرہ غازی خان'],['Layyah','لیہ'],['Muzaffargarh','مظفر گڑھ'],['Rajanpur','راجن پور'],['Kot Addu','کوٹ ادو'],['Taunsa','تونسہ']]],
  ['Sahiwal', 'ساہیوال', [['Sahiwal','ساہیوال'],['Okara','اوکاڑہ'],['Pakpattan','پاکپتن']]],
  ['Karachi', 'کراچی', [['Karachi','کراچی']]],
  ['Islamabad', 'اسلام آباد', [['Islamabad','اسلام آباد']]],
  ['Peshawar', 'پشاور', [['Peshawar','پشاور'],['Mardan','مردان'],['Nowshera','نوشہرہ'],['Charsadda','چارسدہ']]],
  ['Quetta', 'کوئٹہ', [['Quetta','کوئٹہ'],['Pishin','پشین'],['Qilla Abdullah','قلعہ عبداللہ']]],
];
function divisionListText(lang) {
  const head = lang === 'en' ? 'Choose your division/city, write its name or number and send it:'
    : lang === 'roman' ? 'Apna division/shehar chunein, naam ya number likh kar bhejein:'
    : lang === 'ar' ? 'اختر مدينتك، اكتب اسمها أو رقمها وأرسله:' : 'اپنا ڈویژن یا شہر چنیں، نام یا نمبر لکھ کر بھیجیں:';
  const names = DIVISIONS.map((d, i) => `${i + 1} ${lang === 'en' || lang === 'roman' ? d[0] : d[1]}`);
  return head + '\n' + names.join('\n');
}
function districtListText(div, lang) {
  const head = lang === 'en' ? `Choose your district in ${div[0]}, write its name or number and send it:`
    : lang === 'roman' ? `${div[0]} mein apna zila chunein, naam ya number likh kar bhejein:`
    : lang === 'ar' ? 'اختر منطقتك، اكتب اسمها أو رقمها وأرسله:' : `${div[1]} ڈویژن میں اپنا ضلع چنیں، نام یا نمبر لکھ کر بھیجیں:`;
  const names = div[2].map((d, i) => `${i + 1} ${lang === 'en' || lang === 'roman' ? d[0] : d[1]}`);
  return head + '\n' + names.join('\n');
}
// Clickable list ke liye structured jawab: { text, list:{rows} }.
// features.js isay listMessage bhejta hai; na chale to text
// (baghair numbering) fallback hai. Row id: div:<index>,
// dist:<index>, imgkind:prompt|edit.
function divisionAnswer(lang) {
  return {
    lang,
    text: divisionListText(lang).split('\n')[0],
    fallbackText: divisionListText(lang),
    list: { rows: DIVISIONS.map((d, i) => ({
      id: `div:${i}`, title: (lang === 'en' || lang === 'roman' ? d[0] : d[1]) })) },
  };
}
function districtAnswer(div, lang) {
  return {
    lang,
    text: districtListText(div, lang).split('\n')[0],
    fallbackText: districtListText(div, lang),
    list: { rows: div[2].map((d, i) => ({
      id: `dist:${i}`, title: (lang === 'en' || lang === 'roman' ? d[0] : d[1]) })) },
  };
}
const IMAGE_KIND_ROWS = {
  ur: [['imgkind:prompt', 'لکھ کر بنوانی ہے'], ['imgkind:edit', 'تصویر بھیج کر اسی کو بدلنا ہے']],
  roman: [['imgkind:prompt', 'Likh kar banwani hai'], ['imgkind:edit', 'Tasveer bhej kar usi ko badalna hai']],
  en: [['imgkind:prompt', 'Write a description'], ['imgkind:edit', 'Send an image to change it']],
  ar: [['imgkind:prompt', 'أكتب وصفا'], ['imgkind:edit', 'أرسل صورة لتغييرها']],
};
function imageKindAnswer(lang) {
  const rows = (IMAGE_KIND_ROWS[lang] || IMAGE_KIND_ROWS.ur)
    .map(([id, title]) => ({ id, title }));
  return {
    lang,
    text: T.askImageKind[lang],
    fallbackText: T.askImageKind[lang] + '\n' + rows.map((r, i) => `${i + 1} ${r.title}`).join('\n'),
    list: { rows },
  };
}
function pickFromList(list, text) {
  const t = String(text || '').trim()
    .replace(/[١-٩]/g, (d) => '١٢٣٤٥٦٧٨٩'.indexOf(d) + 1)
    .replace(/[۱-۹]/g, (d) => '۱۲۳۴۵۶۷۸۹'.indexOf(d) + 1);
  if (/^\d{1,2}$/.test(t)) {
    const n = Number(t);
    return n >= 1 && n <= list.length ? list[n - 1] : null;
  }
  const low = t.toLowerCase();
  return list.find((item) => item[0].toLowerCase() === low || item[1] === t)
    || list.find((item) => low.includes(item[0].toLowerCase()) || t.includes(item[1]))
    || null;
}

function freshState(chatKey) {
  const s = pending.get(chatKey);
  if (!s) return null;
  if (Date.now() - s.at > TTL_MS) { pending.delete(chatKey); return null; }
  return s;
}

/*
 * Ikhtiyar shuru karo (weather/headlines/prayer). Wapas jawab text.
 * Headlines foran aati hain; mausam/namaz par division ki numbered
 * list jati hai, banda number ya naam se chunta hai.
 */
async function startMenuFlow(chatKey, kind, text, hint) {
  const lang = langOf(text, hint);
  if (kind === 'image') {
    pending.set(chatKey, { kind, step: 'imagekind', lang, at: Date.now() });
    return imageKindAnswer(lang);
  }
  if (kind === 'headlines') {
    pending.delete(chatKey);
    return (await headlinesText(lang)) || T.fail[lang];
  }
  pending.set(chatKey, { kind, step: 'division', division: null, lang, at: Date.now() });
  return divisionAnswer(lang);
}

/*
 * Pending halat: pehle division chunna, phir us ke zilon ki list
 * mein se zila chunna, phir natija (mausam ya namaz auqaat).
 * Ghalat number/naam par wohi list dobara, saaf hidayat ke saath.
 * Wapas jawab text, ya null (koi pending halat nahi).
 */
async function continueMenuFlow(chatKey, text) {
  const s = freshState(chatKey);
  if (!s) return null;
  const value = String(text || '').trim().slice(0, 80);
  if (!value) return null;
  if (s.step === 'imagekind') {
    if (value === 'imgkind:prompt' || value === 'imgkind:edit') {
      s.step = value === 'imgkind:prompt' ? 'prompt' : 'image';
      s.at = Date.now(); pending.set(chatKey, s);
      return value === 'imgkind:prompt' ? T.askPrompt[s.lang] : T.askImage[s.lang];
    }
    const v = value.replace(/[١-٩]/g, (d) => '١٢٣٤٥٦٧٨٩'.indexOf(d) + 1)
      .replace(/[۱-۹]/g, (d) => '۱۲۳۴۵۶۷۸۹'.indexOf(d) + 1);
    if (v === '1' || /لکھ|likh|write|وصف/i.test(value)) {
      s.step = 'prompt'; s.at = Date.now(); pending.set(chatKey, s);
      return T.askPrompt[s.lang];
    }
    if (v === '2' || /تصویر|tasveer|image|صورة/i.test(value)) {
      s.step = 'image'; s.at = Date.now(); pending.set(chatKey, s);
      return T.askImage[s.lang];
    }
    s.at = Date.now(); pending.set(chatKey, s);
    return imageKindAnswer(s.lang);
  }
  if (s.step === 'prompt') {
    pending.delete(chatKey);
    try {
      const out = await generateImage(value, 150000);
      if (out && out.buffer && out.buffer.length) {
        return { image: out.buffer, caption: (IMG_TEXTS.done[s.lang] || IMG_TEXTS.done.ur) };
      }
    } catch (e) { console.error('Image gen fail:', e.message); }
    return (IMG_TEXTS.fail[s.lang] || IMG_TEXTS.fail.ur);
  }
  if (s.step === 'image') {
    // Tasveer ka intezar hai; likha message aaye to dobara batao.
    s.at = Date.now(); pending.set(chatKey, s);
    return T.askImage[s.lang];
  }
  if (s.step === 'division') {
    const tapDiv = /^div:(\d{1,2})$/.exec(value);
    const div = tapDiv ? (DIVISIONS[Number(tapDiv[1])] || null)
      : pickFromList(DIVISIONS, value);
    if (!div) {
      s.at = Date.now(); pending.set(chatKey, s);
      return divisionAnswer(s.lang);
    }
    s.division = div; s.step = 'district'; s.at = Date.now();
    pending.set(chatKey, s);
    return districtAnswer(div, s.lang);
  }
  const tapDist = /^dist:(\d{1,2})$/.exec(value);
  const district = tapDist ? (s.division[2][Number(tapDist[1])] || null)
    : pickFromList(s.division[2], value);
  if (!district) {
    s.at = Date.now(); pending.set(chatKey, s);
    return districtAnswer(s.division, s.lang);
  }
  pending.delete(chatKey);
  try {
    const out = s.kind === 'prayer'
      ? await prayerText(s.division[0], district[0], s.lang)
      : await weatherText(s.division[0], district[0], s.lang);
    return out || T.notFound[s.lang];
  } catch (e) {
    console.error('Menu flow fail:', e.message);
    return T.fail[s.lang];
  }
}

function pendingImageEdit(chatKey) {
  const s = freshState(chatKey);
  return !!(s && s.kind === 'image' && s.step === 'image');
}
function clearPending(chatKey) { pending.delete(chatKey); }
function hasPending(chatKey) { return !!freshState(chatKey); }
// Quote-reply purani list ki taraf ishara kare to halat usi step
// par wapas lao (division list quote = division step, zila list
// quote = district step, basharte division chuna hua ho).
function resetStep(chatKey, step) {
  const s = freshState(chatKey);
  if (!s) return false;
  if (step === 'district' && !s.division) return false;
  s.step = step; s.at = Date.now(); pending.set(chatKey, s);
  return true;
}
module.exports = {
  startMenuFlow, continueMenuFlow, pendingImageEdit, clearPending, hasPending, resetStep, weatherText, headlinesText, prayerText,
  DIVISIONS, divisionListText, districtListText, divisionAnswer, districtAnswer, imageKindAnswer,
  _setDepsForTest(d) { deps = d; },
  _clearForTest() { pending.clear(); },
};
