# Apna WhatsApp Bot

Ye apna private WhatsApp bot hai, ANISU BOT jaisa, lekin kisi ajnabee ki machine par nahi — apni machine par chalega. Dot commands hain: `.menu` likho, list aa jaye gi.

**Private mode:** sirf malik ke number ki command chalti hai. Baqi sab ke message ignore. Bot walay number ki apni chat (khud ko message) se bhi command chalti hai.

## Commands

| Command | Kaam | Halat |
|---|---|---|
| `.menu` / `.help` | Command list | Tayyar |
| `.ping` | Bot zinda hai, kitni dair se chal raha hai | Tayyar |
| `.sticker` | Tasveer ke caption mein ya tasveer ko reply karke bhejo, sticker ban jaye ga | Tayyar |
| `.weather <shehar>` | Mausam (Open-Meteo, muft, bina key), masalan `.weather Lahore` | Tayyar, test shuda |
| `.news` | Taza khabrein (BBC Urdu) | Tayyar, test shuda |
| `.cricket` | Cricket ki khabrein. Live score ke liye muft API key chahiye (neeche) | Khabrein tayyar, live score key ke baghair nahi |
| `.remind 10m <kaam>` | Yaad dahani (m minute, h ghanta), `.remind list` | Tayyar |
| `.calc <hisaab>` | Hisaab kitab, masalan `.calc 250*4+100` | Tayyar, test shuda |
| `.tr <text>` | Urdu/English tarjuma | Tayyar |
| Tasveer + caption | Private chat mein tasveer ke saath edit ki hidayat (background badlo, saaf karo waghera) likho to bot nayi tasveer bana kar wapas bhejta hai; chahra bilkul nahi badalta. Caption na ho to kuch nahi hota. Gemini image free tier limit:0 (429) hai, is liye fallback: HF spaces, phir local sharp edit (background dhundla + darmiyan asal tasveer, chahra bilkul nahi badalta). Aik chat mein aik waqt mein aik edit, 8 MB had | Tayyar |
| Char ikhtiyar | Din mein aik baar 4 ikhtiyar: 1 موسم جاننے کے لیے 2 ہیڈ لائنز 3 نماز کے اوقات 4 AI سے تصویر بنوائیں، یہاں دبائیں (phir 1 لکھ کر بنوانی ہے / 2 تصویر بھیج کر اسی کو بدلنا ہے). Mausam/namaz par division ki numbered list, phir zilon ki list, number chunne par Open-Meteo mausam / Aladhan (Karachi method) auqaat. Headlines foran Express Urdu RSS (fallback Dawn) se top 8 |
| `.send 03001234567` / `میسج بھیجو 03001234567` / `Message sand kro 03001234567` | Sirf malik ki bot se private chat se (PIN tala khula ho): us number ko pehle likha salaam, phir awaaz wala message (Javaid ka AI assistant, farigh hon to baat karni hai). Do-message wali shakal bhi: pehle sirf number ya rabta card (contact card) bhejo (bot number nikaal kar naam samait tasdeeq de ga; mobile number ghalat PIN nahi gina jata), phir 5 minute ke andar `Message sand kro` / `Massage sand kro` / `میسج بھیجو` likho. Rabta quote kar ke hukm likhna bhi chalta hai. Hukm bot walay number ki apni chat (Personal notes) mein likho; woh chat @lid shakal mein aaye tab bhi pehchani jati hai aur malik ka pehchana gaya hukm khamoshi walay pehray se mustasna hai. Tala band ho to bot khamosh nahi rehta, khufia number mangta hai. Awaaz ek dafa sunne wali (viewOnce) jati hai; woh fail ho jaye to aam awaaz bhej kar malik ko sach bataya jata hai. Awaaz na bane to likha mutabadil + malik ko ittela. Ghalat/WhatsApp par na honay walay number par kuch nahi jata | Tayyar |
| `.auto on/off` | Khudkaar jawab (default band): private chat mein har sawal ka AI jawab (Javaid ka assistant), salaam par pehle taaruf. `GEMINI_API_KEY` Railway variables mein rakho; key na ho to tayyar jawab jata hai. Har chat 20 jawab/ghanta, kul 100/ghanta | Tayyar |
| `.group on/off` | Group khush aamdeed + bure lafz/link rok (bot admin ho) | Tayyar |
| `.pin set <number>` | Khufia number wala tala: phir har nayi baat cheet par bot pehle number mangta hai, sahi number par tayyar, ghalat par inkaar. Number wala message bot foran delete karta hai, number hash (scrypt) mein save hota hai, saaf nahi. 30 minute khula rehta hai; `.pin lock` foran band, `.pin change <purana> <naya>`, `.pin off <number>`, `.pin status`. 5 ghalat koshishon par 5 minute rok. PIN sirf private chat mein bhejo, group mein nahi | Tayyar, test shuda |
| `.voice status/enroll` | Voice note likhai mein badal kar command (muft GROQ_API_KEY chahiye); awaaz milan sirf jaanch hai, pakka saboot nahi, asal hifazat malik number hai | Tayyar |
| `.yt <link>` | YouTube maloomat + download (480p, 15 MB tak) | yt-dlp lagana hoga (neeche) |
| `.tiktok <link>` | TikTok download (15 MB tak) | yt-dlp lagana hoga |
| `.song <naam>` | Gaana dhoondh kar audio (15 MB tak) | yt-dlp lagana hoga |

15 MB se bari file WhatsApp par nahi jati, bot saaf bata dega.

## Chalane ka tareeqa

Shart: Node.js 18 ya naya.

```bash
cd whatsapp-bot
cp .env.example .env     # phir .env mein apne number likho
npm install
npm start
```

`.env` mein number mulk code ke saath, bina `+` aur bina space ke (masalan `923001234567`):

- `OWNER_NUMBER` — malik ka number, sirf is ki command chalegi.
- `PHONE_NUMBER` — bot wala number, jis par bot chalega.

## Number jorna (pairing code)

1. `.env` mein `PHONE_NUMBER` likho, `npm start` chalao. Number kisi bhi aam shakal mein chalega (`03001234567`, `+92 300 1234567`, `923001234567`) — bot khud mulk code wali shakal bana leta hai.
2. Screen par PAIRING CODE aaye ga. Railway par pairing page kholo, button **aik baar** dabao aur intezaar karo; page par woh number bhi likha aata hai jis ke liye code bana hai.
3. Phone par **wohi khata** khula ho jis ka woh number hai, phir: WhatsApp > Settings > Linked Devices > Link a Device > **Link with phone number instead** > code likho.
4. Code thodi dair mein khatam ho jata hai, foran lagao. Button bar bar mat dabao, naya code purane ko kharab kar deta hai. Code ghalat lage to aksar wajah ye hoti hai: phone par dusra khata khula tha, ya code purani band session ka tha. Ab bot band session ka code page se khud hata deta hai aur taza session khud bana leta hai — program band nahi hota, pairing page chalta rehta hai, dobara button dabane se taza code mile ga.
5. Jur jane par "Bot jur gaya" aaye ga. `.menu` likh kar test karo.

### QR wala tareeqa

```bash
npm run qr
```

Screen par QR aaye ga, phone se Linked Devices mein ja kar scan karo.

Jurne ki maloomat `auth_info/` folder mein rehti hai. Ye folder kisi ko mat do — jis ke paas ho wo tumhare WhatsApp mein ghus sakta hai. Logout ho jaye ya bina jure session khatam ho jaye to bot purani session khud saaf karke taza bana leta hai aur pairing page chalta rehta hai; haath se kuch hatane ki zaroorat nahi.

## Band hone ka khatra aur ehtiyaat

Ye bot WhatsApp ka ghair-sarkari tareeqa hai (Baileys). WhatsApp isay pasand nahi karta.

- **Asal number par bot mat lagao.** Alag / extra number rakho. Number band ho sakta hai, aur dusra number pehle aik dafa band ho chuka hai.
- Bot se ajnabee logon ko message, broadcast ya spam bilkul nahi. Private mode isi liye hai.
- Bohat zyada command aik saath mat chalao, khaas kar download wali.
- Pairing code aur `auth_info/` kisi ko mat do, kisi website par mat likho. Ajnabee ki website par code lagana matlab apna WhatsApp us ke hawalay karna.
- Bot band karna ho to phone par Settings > Linked Devices se device logout kar do.

## Cricket live score ki key (muft)

1. https://cricapi.com par muft account banao, API key mile gi.
2. `.env` mein likho: `CRICKET_API_KEY=tumhari-key`
3. Bot dobara chalao, ab `.cricket` live score dega. Key na ho to sirf khabrein.

## yt-dlp lagana (.yt / .tiktok / .song ke liye)

```bash
pip install yt-dlp
yt-dlp --version
```

Download sirf apni ya ijazat wali video ke liye karo.

## Machine par musalsal chalana (Codespace / RDP)

Bot tabhi jawab dega jab machine aur bot ka program chal raha ho.

Codespace mein:

```bash
cd whatsapp-bot
npm install
nohup npm start > bot.log 2>&1 &
tail -f bot.log
```

- Codespace band / so jaye ya core-hours khatam hon to bot band. Ye 24 ghante wala hal nahi.
- Pairing code pehli dafa samne dekhna hoga: pehle `npm start` samne chala kar joro, phir nohup wala tareeqa.
- Machine dobara chale to bot dobara chalana hoga. `auth_info/` mehfooz rakho warna dobara jorna parega.

RDP machine mein bhi wohi qadam: terminal mein `npm install`, `.env`, `npm start` se joro, phir `nohup npm start > bot.log 2>&1 &`. RDP band to bot band.

Khud dobara chalne ke liye pm2:

```bash
npm install -g pm2
pm2 start index.js --name whatsapp-bot
pm2 logs whatsapp-bot
```

## Files

- `index.js` — bot shuru karna, jorna (pairing code / QR), private mode
- `lib/commands.js` — saari commands
- `lib/lock.js` — khufia number wala tala
- `lib/features.js` — reminder, calc, tarjuma, auto-reply, group hifazat
- `lib/family.js` — khandan walay rabte (env `FAMILY_CONTACTS`, number code mein nahi)
- `lib/alert.js` — malik ko ittela (env `ALERT_NUMBER`, number code mein nahi)
- `lib/voice.js` — voice note se command
- `lib/utils.js` — madadgar function
- `.env.example` — copy karke `.env` banao
- `auth_info/` — jurne ke baad banta hai, kisi ko mat do

## Khandan walay rabte (FAMILY_CONTACTS)

Railway variables mein `FAMILY_CONTACTS` JSON array lagao (asal number
sirf wahan, code/GitHub mein kabhi nahi):

```json
[{"number":"923001234567","relation":"father","address":"ابو جی","language":"pa","voiceOnly":true,"tone":"bohat izzat, saada Punjabi"}]
```

Number `0300...`, `+92...` ya `92...` kisi shakal mein ho sakta hai.
Match honay par bot usi `address` se izzat se mukhatib kare ga aur
`tone` wala lehja rakhe ga. `voiceOnly:true` walay ko har jawab sirf
awaaz (voice note) mein jaye ga — saada Punjabi, likha kuch nahi;
salaam par pehle awaaz mein وعلیکم السلام, 3 second baad awaaz mein taaruf.

## Saamne wale ka naam

Naam maloom ho (save shuda rabte ka pushName, ya banda khud bata
de) to bot izzat se mukhatib karta hai — bhai Kashif / sir Kashif —
salaam aur kabhi kabhar jawab mein, har jumle mein nahi. Naya
number ho aur naam maloom na ho to taaruf ke baad aik hi baar
narmi se naam poochha jata hai; bataya gaya naam number ke saath
volume par `ai-names.json` mein mehfooz rehta hai. Khandan aur
malik se naam kabhi nahi poochha jata.

## Malik ko ittela (ALERT_NUMBER)

Railway variables mein `ALERT_NUMBER` lagao (malik ka number, ya bot
ka apna number bhi ho sakta hai — ittela apni chat/self-chat mein
aaye gi; asal number sirf wahan, code/GitHub mein kabhi nahi), masalan
`ALERT_NUMBER=923001234567`. Khandan/personal rabta (`FAMILY_CONTACTS`
wala) likha ya awaaz wala message bheje to is number par foran ghanti
jaisa likha message aur Urdu awaaz wala note jata hai: "جاوید، ابو جی
کے نمبر سے پیغام آیا ہے، آپ نے وہ چیک کرنا ہے" — likhe message ka
mukhtasar khulasa ya awaaz ki muddat bhi saath hoti hai. Aam logon par
koi ittela nahi jati. Aik rabtay par 5 minute mein sirf aik ittela
(`ALERT_THROTTLE_MS` se badal sakte ho). `ALERT_NUMBER` na lagao to
ittela band rehti hai.

## Jaanch (bina number jore)

```bash
npm run check
npm run selftest
```

## Railway free tier par lagana

1. Railway par naya project banao, ye folder GitHub repo se ya Railway CLI se deploy karo. Card nahi chahiye, Free plan $5/month credit.
2. Service mein Volume lagao, mount path `/data` (0.5 GB free). Is ke baghair har restart par dobara pairing karni pare gi.
3. Variables mein `.env.example` wali values lagao. `PAIR_TOKEN` lambi random value rakho, kisi ko mat batao.
4. Networking mein public domain banao, phir browser mein kholo: `https://<domain>/pair?token=<PAIR_TOKEN>`
5. Button dabao, code mile ga. WhatsApp > Settings > Linked Devices > Link a Device > Link with phone number instead mein foran lagao.
6. Jur jaye to kisi chat mein `.menu` likh kar test karo. Sirf malik number ki command chalegi.
7. Download commands (.yt/.tiktok/.song) band rakhi hain taake $5 credit mahina chale. Chalani hon to `DISABLE_DOWNLOADS=0` karo, magar yt-dlp Railway par alag se lagana hoga aur credit tez khatam hoga.

## Awaaz: Deepgram Ambreen (flux-ambreen-ur)

Pasandeeda awaaz ab Deepgram Ambreen hai (number 1 wali, user order
2026-12-23): Pakistani Urdu larki ki awaaz, $200 muft credit, card
nahi chahiye. Railway variables mein `DEEPGRAM_API_KEY` lagao; asal
key sirf wahan, code/GitHub mein kabhi nahi. Urdu, Shahmukhi Punjabi
aur Roman Urdu jawab isi awaaz mein jate hain. English/Arabic par ye
awaaz nahi chalti aur doosri awaaz lagana mana hai: wahan saamne
walay ko usi zuban mein waqfe wala likha message jata hai. Had/credit
khatam ho ya key na lagi ho to bhi wohi waqfe wala message jata hai
aur `ALERT_NUMBER` wali chat (bot ka apna number ho to apni
chat/self-chat) mein malik ko likhi khabar milti hai.
Gemini Kore wala two-part code code mein dormant para hai, chalta
nahi; `GEMINI_API_KEY_*` ab sirf AI chat ke liye hain.
