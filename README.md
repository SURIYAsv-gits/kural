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
3. **Tap quick buttons:** Water rising, Injury, Elderly, Child, Need food (more than one is allowed).
4. **Set how many people** need help with the − and + buttons.
5. **Press "Send SOS".** For now the SOS is saved on the phone (in `localStorage`, key `kural_sos_list`)
   and a summary card is shown.

`/dashboard` is a placeholder for the control room (coming in Part 3).

All labels are in Tamil, with small English text under them.

## Works offline

KURAL is a **PWA** (Progressive Web App). After you open it once, it can be
"installed" on the home screen and it opens even with no internet.
Note: GPS works offline. Voice-to-text in Chrome needs internet, so offline users can type instead.

## Tech (all free)

- React + Vite
- React Router
- vite-plugin-pwa (service worker + manifest)
- Hosting: Vercel (free plan)

## Run it on your computer

You need Node.js 18 or newer.

```bash
npm install
npm run dev
```

Open the link it prints (usually http://localhost:5173).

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
src/pages/SOS.jsx     victim SOS screen
src/pages/Dashboard.jsx  control room placeholder
src/styles.css        design (red #F0461E, navy #0F1A2A)
```

## Next parts

- Part 2: send SOS to a server / SMS when offline
- Part 3: control room dashboard with a map
