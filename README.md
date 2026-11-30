<p align="center"><img src="./assets/readme-banner.svg" alt="SaveBite (FoodRescue AI): food inventory and donation demo app with optional Gemini features" width="100%"></p>

<p align="center">
  <a href="https://savebite-alpha.vercel.app"><img src="https://img.shields.io/badge/Live_demo-savebite--alpha.vercel.app-22D3EE?labelColor=0B1220" alt="Live demo"></a>
  <img src="https://img.shields.io/badge/React-19-8B5CF6?labelColor=0B1220" alt="React 19">
  <img src="https://img.shields.io/badge/Vite-6-8B5CF6?labelColor=0B1220" alt="Vite 6">
  <img src="https://img.shields.io/badge/TypeScript-5.8-8B5CF6?labelColor=0B1220" alt="TypeScript 5.8">
</p>

# SaveBite (FoodRescue AI)

SaveBite is a lightweight food-inventory and donation demo app that helps you track items, reduce waste, find NGOs, and (optionally) use Gemini-powered features like food scanning and recipe generation. The repository is named `foodrescue-ai`; the app and npm package are called SaveBite (`save-bite`).

> **Status:** demo project, not a production donation service. The built-in NGO list is hard-coded sample data, and NGOs found through Gemini are AI search results that you must verify before contacting them. Live demo: <https://savebite-alpha.vercel.app>.

## Contents

- [Problem](#problem)
- [Features](#features)
- [Architecture](#architecture)
- [Tech stack](#tech-stack)
- [Demo](#demo)
- [Getting started](#getting-started)
- [Testing](#testing)
- [Known limitations](#known-limitations)
- [Security](#security)
- [Contributing](#contributing)
- [License](#license)
- [Contributors](#contributors)

## Problem

Households throw away food that expires unnoticed, while local NGOs could use surplus food that is still safe. SaveBite is a demo of a simple flow for this: track what you have and when it expires, cook with items that are close to expiry, and hand safe, non-expired food over to an NGO with all the details the NGO needs.

## Features

- **Auth**: Firebase email/password and Google sign-in when Firebase is configured, plus a built-in [demo account](#demo-login) that works without Firebase.
- **Inventory**: add/edit/delete items, filter/search, see expiry status, swipe actions. Optional Gemini food scan from a photo (name, category, condition, estimated expiry).
- **Donations**: only safe, non-expired food can be donated; donors must confirm food is safe before handover (see [Secure food donation](#secure-food-donation)). When the donor confirms, the app prepares full handover details for the NGO and either sends them by email or lets the donor send them (see [NGO handover details](#ngo-handover-details)). There is no "upcoming delivery" message without data.
- **NGO Map**: browse the built-in sample NGOs on a Leaflet map; optionally search nearby NGOs with Gemini (Google Maps grounding). Verify any result before use.
- **Recipes**: optionally generate recipes from your inventory using Gemini.
- **Dashboard, analytics, badges and leaderboard** screens (`components/Dashboard.tsx`, `Analytics.tsx`, `Badges.tsx`, `Leaderboard.tsx`).
- **Languages**: English, Hindi and Marathi (see [Internationalization](#internationalization-i18n)).
- **Dark mode**: persistent theme toggle.

### Secure food donation

To protect recipients, the app enforces safe food delivery:

- **Eligibility**: Only items that are not expired and do not have an unsafe condition (e.g. spoiled, moldy, damaged) appear in the donation flow. Logic lives in `utils/donationSafety.ts` (`isEligibleForDonation`).
- **Donor pledge**: Before confirming handover, the donor must check a box confirming that the food is safe to consume, properly stored, and not damaged or contaminated.
- **No bypass**: Expired or unsafe items are never shown as selectable for donation.

### NGO handover details

When a donor completes the donation flow and clicks **Confirm Handover Info**, the app (`components/Donation.tsx`, `utils/donationHandover.ts`, `services/emailService.ts`):

1. Builds a **handover summary** containing: NGO name, donor name and phone, handover date and time, dropoff/pickup mode, **every item with name, quantity, unit, expiry date, and condition**, and the donor's notes.
2. If the NGO has an email on file: if [EmailJS is configured](#send-ngo-handover-emails-optional), the app sends the email to the NGO automatically. Otherwise it opens the donor's email client (mailto) so the donor can send it manually.
3. If the NGO has no email: the donor can use **Copy handover summary** and paste it into WhatsApp, SMS, or another channel.

So NGOs never receive only a generic "upcoming delivery" message; they get the full data they need to plan and coordinate.

### Internationalization (i18n)

- The app supports **English**, **Hindi**, and **Marathi** using `i18next` / `react-i18next`. When no language has been chosen yet, `i18n.ts` starts in Hindi; the choice is saved in `localStorage`.
- Language can be switched via the **sidebar** (desktop) or via **Profile → Preferences → Language** (mobile/tablet; Profile is in the bottom navigation).
- Translations live in `locales/en/common.json`, `locales/hi/common.json` and `locales/mr/common.json`.
- To add a new language:
  - Create `locales/<lang>/common.json` mirroring the keys in the existing files.
  - Register the language in `i18n.ts` by adding it to the `resources` object.
  - Add the new language option to the selectors in `App.tsx` (sidebar) and `components/Profile.tsx`.

## Architecture

```mermaid
flowchart LR
  Browser["Browser: React 19 SPA<br/>Inventory, Recipes, Donation, NGO Map, Auth"]
  Storage["Browser localStorage<br/>inventory, stats, demo data"]
  FirebaseAuth["Firebase Auth, optional"]
  ApiFn["POST /api/gemini<br/>Vercel function api/gemini.ts"]
  ServerLib["server/gemini.ts<br/>validation and fixed prompts"]
  Gemini["Gemini API<br/>key server-side only"]
  EmailJS["EmailJS, optional"]
  Browser --> Storage
  Browser --> FirebaseAuth
  Browser --> ApiFn
  ApiFn --> ServerLib
  ServerLib --> Gemini
  Browser --> EmailJS
```

- **Client**: `index.tsx` mounts the root `App.tsx` (React 19, `HashRouter`), which renders the screens in `components/`. Inventory and stats are saved per user in `localStorage` (`savebite_data_<userId>`), and the theme and language choices are saved there too; the demo user starts with mock data.
- **Auth**: `services/firebaseAuth.ts` uses `firebase.ts`, which only initialises Firebase when all four `VITE_FIREBASE_*` variables are set. The demo login is handled in the browser without Firebase.
- **AI**: `services/geminiService.ts` is a `fetch` client that sends `POST /api/gemini` with `action` set to `scan`, `recipes` or `ngos`. `api/gemini.ts` (Vercel Function) calls `handleGeminiRequest` in `server/gemini.ts`, which validates input, holds the prompts and model names, and reads `GEMINI_API_KEY` from `process.env` on the server.
- **Local dev**: a plugin in `vite.config.ts` serves the same `/api/gemini` handler from the Vite dev server, so `npm run dev` works without Vercel.
- **Other browser-side services**: `services/emailService.ts` (EmailJS, optional). The maps load OpenStreetMap tiles and Leaflet marker images from unpkg; `index.html` loads Tailwind from its CDN.

## Tech stack

| Layer | Technology |
| --- | --- |
| UI | React ^19.2.3, react-router-dom ^7.11.0, lucide-react, recharts ^3.6.0 |
| Maps | Leaflet 1.9.4, leaflet.markercluster 1.5.3, OpenStreetMap tiles |
| Styling | Tailwind via CDN script in `index.html`, plus `index.css` |
| Build | Vite ^6.2.0, TypeScript ~5.8.2 |
| Auth | Firebase ^12.10.0 (optional) |
| AI | `@google/genai` ^1.34.0, server-side only (Vercel Function) |
| Email | `@emailjs/browser` ^4.4.1 (optional) |
| i18n | i18next ^25.8.18, react-i18next ^16.5.8 |
| Tests | Vitest ^3.2.7; Playwright ^1.57.0 spec in `tests/` |

## Demo

- Live demo: <https://savebite-alpha.vercel.app> (the repository's homepage). The AI features (scan, recipes, NGO search) only work there if the owner has set `GEMINI_API_KEY` in the Vercel project; without it they show a setup message and the NGO screens use the built-in sample NGOs.
- Use the [demo login](#demo-login) to try the app without an account.
- No screenshots are included yet.

## Getting started

### Prerequisites

- Node.js (LTS recommended)

### Install

```bash
npm install
```

### Configure Gemini (optional AI features)

AI features are **optional**. The app runs without them.

Create a `.env.local` (or `.env`) in the project root. Both files are git-ignored; never commit a key.

```bash
# Required for NGO search (Donate + NGO Map) and AI features (scan, recipes). Get key: https://aistudio.google.com/apikey
# Server-only. Do NOT use a VITE_ prefix: Vite ships every VITE_* variable to the browser.
GEMINI_API_KEY=YOUR_KEY_HERE
```

`npm run dev` serves the `/api/gemini` endpoint from the Vite dev server and reads `GEMINI_API_KEY` there, so the key stays in the Node process. The dev server listens on all interfaces (`0.0.0.0`) so the app can be opened from other devices, but the dev `/api/gemini` endpoint only answers requests from the same machine with a `localhost` host name, so other devices on the network cannot spend your quota. AI features therefore work in local development only at `http://localhost:3000`. `npm run preview` serves only the static build and has no `/api` routes.

For **Vercel**: add `GEMINI_API_KEY` (no `VITE_` prefix) in the project's Environment Variables for Preview and Production, remove any old `VITE_GEMINI_API_KEY`, and redeploy. The key is read at request time by the `api/gemini.ts` function. Without it, the AI endpoint returns HTTP 503 and the app shows only the built-in sample NGOs. See [Known security issues](#known-security-issues) for the remaining quota-abuse risk.

### Firebase Auth (optional but recommended)

To enable Firebase email/password and Google sign-in, add these to the same `.env.local` (or `.env`) file:

```bash
VITE_FIREBASE_API_KEY=your_firebase_api_key
VITE_FIREBASE_AUTH_DOMAIN=your-project.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=your_project_id
VITE_FIREBASE_APP_ID=your_firebase_app_id
```

If these are not set, the app still renders but Firebase auth flows fail at runtime. For a quick demo, use the [demo login](#demo-login).

### Send NGO handover emails (optional)

To have the app **actually send** the handover email to the NGO (instead of only opening your mail client), use [EmailJS](https://www.emailjs.com/):

1. Sign up at emailjs.com, add an email service (e.g. Gmail), and create a template.
2. In the template, set **To** to `{{to_email}}`, **Subject** to `{{subject}}`, and the body to `{{message}}` (or use the plain content you want; the app sends `to_email`, `subject`, `message`, plus `ngo_name`, `donor_name`, `donor_phone`, `handover_date`, `handover_time`, `handover_mode`).
3. Add to `.env.local`:

```bash
VITE_EMAILJS_SERVICE_ID=your_service_id
VITE_EMAILJS_TEMPLATE_ID=your_template_id
VITE_EMAILJS_PUBLIC_KEY=your_public_key
```

If these are not set, the app falls back to opening the donor's email client (mailto) so they can send the message manually.

### Start the dev server

```bash
npm run dev
```

Vite is configured to run on:

- `http://localhost:3000/`

### Demo login

The login screen has a **demo shortcut** button that fills in a demo account. These credentials are published on purpose:

- **Email**: `demo@ecotable.dev`
- **Password**: `password123`

The demo account is not a Firebase account. `services/firebaseAuth.ts` (line 92) recognises these exact credentials in the browser and signs in a fixed local demo user, and `App.tsx` loads mock inventory for it (line 239). Its inventory and stats are kept in this browser's `localStorage`. Anyone can use the same credentials, so do not enter real personal data under the demo account.

### Build for production

```bash
npm run build
npm run preview
```

## Testing

Run the server-side unit tests (Gemini is mocked; no network or key needed):

```bash
npm test
```

- `npm test` runs Vitest on `server/**/*.test.ts` only (`vitest.config.ts`). Today that is `server/gemini.test.ts`, which covers the `/api/gemini` handler in `server/gemini.ts`.
- It does not cover the React UI, Firebase, EmailJS, or real Gemini calls.
- `tests/e2e.spec.ts` is a Playwright spec, run separately from `npm test`. There is no npm script for it, and `playwright.config.ts` starts the app with `npm start`, which `package.json` does not define.

## Known limitations

- The built-in NGO lists (`components/Donation.tsx`, `components/NGOMap.tsx`) are hard-coded sample data. NGOs found through Gemini are AI search results; verify them before contacting anyone.
- There is no backend database. Inventory, stats and settings live in the browser's `localStorage`, so they do not sync across devices or browsers.
- Without Firebase configuration, only the demo login works.
- `npm run preview` has no `/api` routes, so AI features do not work there.
- If `GEMINI_API_KEY` is not set, AI actions show a friendly message instead of crashing the app.
- Styling uses the Tailwind CDN script plus a small `index.css` for accessibility focus styling, not a compiled Tailwind build.
- `npm run build` warns that the main JavaScript chunk is larger than 500 kB; there is no code splitting yet.
- The Playwright setup is incomplete (see [Testing](#testing)).

## Security

### Security model

- The Gemini API key is server-side only: it is read from `process.env.GEMINI_API_KEY` in `server/gemini.ts` (Vercel Function) or in the Vite dev server process, and is never added to the client bundle. Do not give it a `VITE_` prefix.
- `VITE_FIREBASE_*` and `VITE_EMAILJS_*` values are shipped to the browser by design; they are client configuration, not server secrets.
- `.env` and `.env.local` are git-ignored. Never commit keys.

### Known security issues

- **Gemini calls now go through a server-side endpoint, but that endpoint is unauthenticated.** Earlier versions of `vite.config.ts` copied `GEMINI_API_KEY` (or `VITE_GEMINI_API_KEY`) into the client bundle, so anyone could read the key from a deployed build. Now the browser calls `POST /api/gemini` (`api/gemini.ts`, a Vercel Function), and `server/gemini.ts` calls Gemini with `GEMINI_API_KEY` read from the server environment. The key is no longer sent to browsers. The endpoint only runs three fixed actions (food scan, recipes, NGO search) with fixed prompts and models, and it checks input types and sizes. It has no login or rate limiting, so anyone who finds the URL can still use up the project's Gemini quota. NGO search uses Gemini's Google Maps grounding, which is billed per request. Set quota and budget limits on the key in Google Cloud, consider a Vercel Firewall rate-limit rule for `/api/gemini`, and consider requiring a Firebase ID token. **If a key was ever used in a deployed client build, treat it as exposed and rotate it** (create a new key, set it in Vercel, then delete the old one).
- **Unused legacy auth code stores plaintext passwords.** `components/App.tsx` and `services/auth.ts` contain an older local sign-up flow that saves email and password in plain text in `localStorage` (`services/auth.ts` lines 87 and 126). The running app does not use it: `index.tsx` mounts the root `App.tsx`, which uses Firebase Authentication (`services/firebaseAuth.ts`). Do not wire the legacy module back in; it should be removed.
- **The demo credentials are public on purpose** (see [Demo login](#demo-login)). Anyone can sign in as the demo user in their own browser, so do not store real personal data under it.

## Contributing

This is a portfolio demo project. Issues and pull requests are welcome; please keep `npm run build` and `npm test` passing and never commit API keys or `.env` files.

## License

No license has been chosen yet, so default copyright applies.

## Contributors

Built by [@onkardamal](https://github.com/onkardamal) with [@Shyamsundar-eng](https://github.com/Shyamsundar-eng) and [@Trupti-Varma](https://github.com/Trupti-Varma). See the repository's [contributors page](https://github.com/onkardamal/foodrescue-ai/graphs/contributors) for each person's commits.
