# KURAL (குரல்) – Disaster SOS for Tamil Nadu

**Hackathon problem ID:** NECPS26331

KURAL means "voice" in Tamil. It is a simple phone app that lets a person in a flood,
cyclone or other disaster ask for help quickly, in Tamil.

This is **Part 1**: the victim SOS screen.

## What it does

On the main screen (`/`) a person can:

1. **Press the big red SOS button.** The app gets their GPS location and shows it.
2. **Speak in Tamil.** The microphone button turns Tamil speech into text (browser Web Speech API, language `ta-IN`).
   If the browser cannot do voice, there is a text box to type in.
   Words appear live; it stops by itself after about 2 seconds of silence, and Stop works at once.
   Offline it says "Voice needs internet. Please type your message."
3. **Tap quick buttons:** Water rising, Injury, Elderly, Child, Need food (more than one is allowed).
4. **Set how many people** need help with the − and + buttons.
5. **Press "Send SOS".** The SOS is sent to **Firebase Firestore** (collection `sos`) so the control room
   can see it. A backup copy is also kept on the phone (`localStorage`, key `kural_sos_list`).
   - Green box "Sent to control room ✓" = it reached Firebase.
   - Yellow box "Saved – will send when network returns" = no internet; it is queued on the phone and
     sent automatically when the internet comes back.

## AI priority (`/api/triage`)

Every SOS gets a priority: **critical, high, medium or low**, plus people count, vulnerable people,
main danger, and a short summary in English and Tamil. The AI understands Tamil, Tanglish and English.

It is a Vercel serverless function (`api/triage.js`) with backups, so it never fails:

1. **Gemini** (native REST API, model `gemini-3.1-flash-lite`, JSON output), 5-second limit
2. **Groq** (model `openai/gpt-oss-20b`), 5-second limit, if Gemini fails or is slow
3. **Keyword rules** in Tamil + Tanglish + English (`shared/triageRules.js`) if both fail

On the phone: after "Send SOS", the app calls `/api/triage` and saves the result on the SOS document
(`priority`, `people`, `vulnerable`, `danger`, `summary_en`, `summary_ta`, `prioritySource`).
**With no internet**, the keyword rules run on the phone straight away, and the AI runs later by itself
when the internet comes back.

**Keys:** set `GEMINI_API_KEY` and `GROQ_API_KEY` in Vercel → Project → Settings → Environment Variables.
They are only used on the server, never in the app code. Optional: `GEMINI_MODEL`, `GROQ_MODEL` to change models.
For local testing, put them in a `.env.local` file (it is not committed) and run `npm run dev`.

**All emergency types:** flood, fire / smoke, building collapse, medical (heart attack, cannot breathe,
unconscious, heavy bleeding, labour), injury / accident, landslide, cyclone / fallen tree, electric shock,
snake bite, missing person, elderly or child alone, and food / water / medicine – in Tamil, Tanglish and English
(e.g. "தீ", "theeppidichu", "மூச்சு விட முடியல", "heart attack", "கரண்ட் ஷாக்", "பாம்பு கடி").

**Priority rules** (the same text is in the AI prompt and in the keyword rules, so they agree):

| Priority | When |
|---|---|
| 🔴 Critical | life in danger now: cannot breathe, unconscious, heavy bleeding, heart attack, trapped with water rising, people inside a fire, trapped under a collapse, electric shock, labour |
| 🟠 High | injured but conscious, trapped but safe for now, water entering the house, fire with no one inside, snake bite, missing person, elderly / child / disabled person alone, accident |
| 🟡 Medium | need food, water or medicine; minor injury; stuck at home but safe; fallen tree with no one hurt; **unclear message** ("Help is being arranged") |
| 🟢 Low | only asking for information, or already safe |

5 or more people, a child, an elderly person, a pregnant woman or a disabled person → **one level up** (never above Critical).
If the AI says "low" but the keyword rules see a real emergency, the rules' priority is used.
The dashboard sorts Critical → High → Medium → Low, newest first.

**Empty SOS:** if there is no message and no quick button, the priority is set to **medium** and the
dashboard card shows **"📞 No details – call back"**. Unclear messages are never marked low.

## Follow-up questions + live status (victim's phone)

After "Send SOS":

- The phone calls **`/api/followup`** (Gemini → Groq → fixed questions, same keys as `/api/triage`).
  It returns **at most 2** short questions in Tamil (with English below), only about missing information:
  chosen for the kind of emergency – fire: "is everyone out?"; collapse / landslide: "can you get out?";
  medical, shock, snake bite: "is the person breathing and awake?"; flood: water level; missing person: "where
  last seen?"; food / medicine: "what do you need most?"; plus people count, injuries, age, and a nearby landmark
  (asked first when there is no GPS).
- Questions are **read aloud in Tamil** (browser `speechSynthesis`, `ta-IN`) when the phone has a Tamil voice;
  otherwise they are only shown.
- The person answers by **tapping a quick answer**, **speaking** (Tamil mic) or **typing**, or taps **Skip**.
- Answers are saved on the SOS document (`followUps` list) and the priority is checked again with them.
  With no internet, fixed questions are used and everything is sent when the network returns.
- A big **live status card** follows the SOS in real time:
  new → "கட்டுப்பாட்டு அறைக்கு கிடைத்தது / Received by control room",
  assigned → "🚤 படகு குழு வருகிறது / Boat team is on the way",
  rescued → "✅ மீட்கப்பட்டது / Rescued".
- The last SOS id is remembered on the phone (`kural_last_sos`), so reopening the app shows its status.
  "New SOS" starts a fresh one.

## Security + login (Part 6)

- **Victims** are signed in silently with **Firebase Anonymous Auth** (no screen). Each SOS stores `ownerUid`.
- **Officers** log in at **`/login`** with email + password. `/dashboard` sends everyone else to `/login`.
  The officer side uses its **own Firebase connection** (`src/officerFirebase.js`): a separate login and a
  memory-only cache. So officer login/logout never affects victim tabs, no officer data (phone numbers) is kept on
  disk, and the live list starts only after the officer session is confirmed and retries by itself after errors.
  Officer emails are listed in **two places** that must match: `firestore.rules` (`officerEmails()`) and
  `src/officers.js`.
- **`firestore.rules`**:
  - a signed-in victim can create an SOS with `ownerUid` = their uid;
  - a victim can read only their own SOS, and update only `followUps`, the AI result fields and `phone`;
  - only officers can read all SOS, assign teams, mark rescued and delete;
  - everything else is closed.
- **APIs** (`/api/triage`, `/api/followup`): message max 1000 characters, about **10 requests per minute per IP**
  (friendly 429 error; the phone then uses the keyword rules / fixed questions). Keys are never returned or logged.
  The limit is per server instance (best effort).
- **Phone number** (optional, 10 digits, India) on the SOS screen. Officers see it with a tap-to-call link.
- **"Delete TEST records"** (officers): deletes SOS whose message has the word `TEST` (capitals), after a confirm step.

Firebase console setup: turn on **Anonymous** and **Email/Password** sign-in, create the officer account
(Authentication → Users → Add user), then paste `firestore.rules` into Firestore → Rules and **Publish**.

Rules tests (local emulators, needs Java + `npm i -g firebase-tools`):

```bash
npm run test:rules
```

## Control room (`/dashboard`)

- **Live list** of every SOS from Firestore. New SOS appear by themselves, no refresh needed.
- **Map** (Leaflet + OpenStreetMap, centred on Tamil Nadu). One pin per SOS with a location.
  Pin colour = priority: red = critical, orange = high, yellow = medium, blue = low, grey = not checked yet,
  green = rescued.
  Click a pin to highlight its card. Click a card to zoom to its pin.
- **Cards** are sorted by priority first, then the person waiting longest. Each card shows priority, people,
  needs, AI summary (English + Tamil), message and how long they have been waiting.
  A tag shows who set the priority: "AI: Gemini", "AI: Groq" or "Rules". "Re-check with AI" runs it again.
  The victim's follow-up answers are shown on the card.
- **Assign team** (Boat team / Ambulance / Rescue team) saves `status: "assigned"` and `team`.
  **Rescued** saves `status: "rescued"`; rescued cards turn green and move to the bottom.
- **Top bar:** New / Assigned / Rescued counts, a filter, and a "Hide TEST records" switch.
- Laptop: map left, list right. Phone: map on top, list below.

Officers must log in (see "Security + login" above).

**Addresses:** each card and map pin popup shows a readable address (e.g. "Gandhi Nagar, Erode, Tamil Nadu")
from free OpenStreetMap Nominatim reverse geocoding – max 1 request per second, cached in the browser,
"Finding address…" while loading, coordinates if it fails. Shown on the dashboard only, never saved to Firestore.

All labels are in Tamil, with small English text under them.

## SMS mode (Part 7 – phone signal but no internet)

Free: it uses the phone's own SMS app (normal SMS charges from the carrier). No paid SMS service.

**Victim's phone**
- If the SOS cannot reach Firebase (no internet, send failed, or not confirmed after 8 seconds),
  a big **"SMS மூலம் அனுப்பு / Send by SMS"** button appears.
- It opens the SMS app (`sms:` link, Android + iPhone) with a ready message to the control-room number:
  `KURAL SOS <short id> | <lat>,<lng> | <people>p | <needs> | <phone> | <message>`
  e.g. `KURAL SOS mxof2o6f-rdtw3 | 13.08270,80.27070 | 3p | WC | 9876543210 | thanni varudhu`
  Needs codes: W water, I injury, E elderly, C child, F food. `-` = empty. Kept under 160 characters
  (the message is shortened with "…"). Tamil text is sent as a longer multi-part SMS.
- The SOS stays saved on the phone and still sends by itself when the internet returns.

**Control-room number:** set the Vercel environment variable `VITE_KURAL_SMS_NUMBER`
(e.g. `9876543210`), then **redeploy** (VITE_ values are built into the app).
If it is not set, the SMS app opens with no number and the screen asks the person to type it.

**Dashboard: 📩 Import SMS**
- Paste the SMS text → preview of what was read → **Import**. It becomes a normal card marked
  "📩 via SMS" and gets AI priority (Gemini → Groq → rules).
- Bad or partial text: clear errors (✗) block import; warnings (⚠) still allow it and keep what was read.
- No duplicates: the same SMS twice → "already imported". If the same SOS id arrives over the
  internet (before or after), the two are merged into one card ("🌐 + 📩 SMS"), keeping the team and status.
- SMS cards are saved as `sos/SMS-<SOS id>` (only officers can create them – see `firestore.rules`).

## Works offline

KURAL is a **PWA** (Progressive Web App). After you open it once, it can be
"installed" on the home screen and it opens even with no internet.
Note: GPS works offline. Voice-to-text in Chrome needs internet, so offline users can type instead.

## Firebase

`src/firebase.js` holds the Firebase web config (this is public by design) and turns on
Firestore **offline persistence**, so SOS messages are queued with no internet.

Each SOS document in the `sos` collection has:
`id`, `createdAt` (server time), `location {lat, lng}` or `null`, `peopleCount`, `needs` (list),
`message`, `status: "new"`, `priority: "unknown"` (AI fills this in Part 4).

**Security rules:** copy `firestore.rules` into Firebase Console → Firestore Database → Rules → Publish.
They let anyone *create* a correctly shaped SOS, but only logged-in staff can *read* (control room, Part 3).

## Tech (all free)

- React + Vite
- React Router
- vite-plugin-pwa (service worker + manifest)
- Firebase Firestore (free Spark plan)
- Leaflet + OpenStreetMap (free map)
- Hosting: Vercel (free plan)

## Run it on your computer

You need Node.js 18 or newer.

```bash
npm install
npm run dev
```

Open the link it prints (usually http://localhost:5173).

Run the unit tests (voice text merge logic, API chain, rate limit):

```bash
npm test
```

To test the real offline/PWA version:

```bash
npm run build
npm run preview
```

## Deploy to Vercel

1. Go to https://vercel.com and log in with GitHub.
2. Click **Add New → Project** and pick this repository.
3. Vercel finds Vite by itself (build: `npm run build`, output: `dist`). Click **Deploy**.

`vercel.json` makes sure links like `/dashboard` work after refresh.

## Project files

```
index.html            page shell
vite.config.js        Vite + PWA settings
vercel.json           Vercel routing
public/               app icons
src/main.jsx          app start + routes
src/firebase.js       Firebase setup + saveSOS()
firestore.rules       Firestore security rules
src/pages/SOS.jsx     victim SOS screen
src/pages/Dashboard.jsx  control room (map + live list)
src/pages/dashboard.css  control room design
src/needs.js          the 5 quick needs (shared)
src/triage.js         calls /api/triage, offline rules + retry
api/triage.js         Vercel function: Gemini → Groq → rules
api/followup.js       Vercel function: follow-up questions (Gemini → Groq → fixed)
api/_ai.js            shared Gemini/Groq code (not an endpoint)
shared/followupFixed.js  question topics, quick answers, fixed questions
shared/sosInput.js    input cleaning + empty-SOS check
src/components/AfterSend.jsx  live status card + follow-up questions
src/useTamilVoice.js  Tamil voice-to-text hook (one sentence per mic tap)
src/voiceMerge.js     cleans voice results (Android repeats, 200-char cap)
tests/                unit tests (npm test)
src/speak.js          speak Tamil aloud
src/localSOS.js       phone backup + last SOS id
src/teams.js          rescue team names
src/officers.js       officer emails (match firestore.rules)
src/officerFirebase.js  officer Firebase connection: login, live list with auto-retry, actions, delete
src/pages/Login.jsx   officer login
src/phone.js          Indian phone number check
firebase.json         emulator config (for rules tests)
shared/triageRules.js Tamil/Tanglish/English keyword rules
shared/sms.js         SMS text build/parse, sms: link, short SOS id
src/geocode.js        dashboard addresses (Nominatim, 1 request/s queue + cache)
src/styles.css        design (red #F0461E, navy #0F1A2A)
```

## Next parts

- Part 4: ✅ AI priority with Gemini → Groq → rules backup
- Part 5: ✅ AI follow-up questions + live status for the victim
- Part 6: ✅ security rules, officer login, phone number
- Part 7: ✅ SMS mode (no internet) + Import SMS on the dashboard

- Part 2: ✅ send SOS to Firebase (offline queue)
- Part 3: ✅ control room dashboard with a map
