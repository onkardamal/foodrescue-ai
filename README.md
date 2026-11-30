
# SaveBite (FoodRescue AI)

SaveBite is a lightweight food-inventory and donation demo app that helps you track items, reduce waste, find NGOs, and (optionally) use Gemini-powered features like food scanning and recipe generation.

> **Status:** demo project, not a production donation service. The built-in NGO list is hard-coded sample data, and NGOs found through Gemini are AI search results that you must verify before contacting them.

## Known security issues

- **Gemini calls now go through a server-side endpoint, but that endpoint is unauthenticated.** Earlier versions of `vite.config.ts` copied `GEMINI_API_KEY` (or `VITE_GEMINI_API_KEY`) into the client bundle, so anyone could read the key from a deployed build. Now the browser calls `POST /api/gemini` (`api/gemini.ts`, a Vercel Function), and `server/gemini.ts` calls Gemini with `GEMINI_API_KEY` read from the server environment. The key is no longer sent to browsers. The endpoint only runs three fixed actions (food scan, recipes, NGO search) with fixed prompts and models, and it checks input types and sizes. It has no login or rate limiting, so anyone who finds the URL can still use up the project's Gemini quota. NGO search uses Gemini's Google Maps grounding, which is billed per request. Set quota and budget limits on the key in Google Cloud, consider a Vercel Firewall rate-limit rule for `/api/gemini`, and consider requiring a Firebase ID token. **If a key was ever used in a deployed client build, treat it as exposed and rotate it** (create a new key, set it in Vercel, then delete the old one).
- **Unused legacy auth code stores plaintext passwords.** `components/App.tsx` and `services/auth.ts` contain an older local sign-up flow that saves email and password in plain text in `localStorage` (`services/auth.ts` lines 87 and 126). The running app does not use it: `index.tsx` mounts the root `App.tsx`, which uses Firebase Authentication (`services/firebaseAuth.ts`). Do not wire the legacy module back in; it should be removed.

## Features

- **Auth**: Firebase email/password and Google sign-in when Firebase is configured, plus a built-in demo account that works without Firebase.
- **Inventory**: add/edit/delete items, filter/search, see expiry status, swipe actions.
- **Donations**: only safe, non-expired food can be donated; donors must confirm food is safe before handover (see [Secure food donation](#secure-food-donation)). When the donor confirms, the app prepares **full handover details** for the NGO (donor name & phone, items with expiry, date/time, mode, notes) and opens the donor's email client so they can send it to the NGO—no “upcoming delivery” without data.
- **NGO Map**: browse the built-in sample NGOs; optionally search nearby NGOs with Gemini (Google Maps grounding). Verify any result before use.
- **Recipes**: optionally generate recipes from your inventory using Gemini.
- **Dark mode**: persistent theme toggle.

## Run Locally

### Prerequisites

- Node.js (LTS recommended)

### Install

```bash
npm install
```

### Configure (optional AI features)

AI features are **optional**. The app runs without them.

Create a `.env.local` (or `.env`) in the project root. Both files are git-ignored; never commit a key.

```bash
# Required for NGO search (Donate + NGO Map) and AI features (scan, recipes). Get key: https://aistudio.google.com/apikey
# Server-only. Do NOT use a VITE_ prefix: Vite ships every VITE_* variable to the browser.
GEMINI_API_KEY=YOUR_KEY_HERE
```

`npm run dev` serves the `/api/gemini` endpoint from the Vite dev server and reads `GEMINI_API_KEY` there, so the key stays in the Node process. The dev server listens on all interfaces (`0.0.0.0`) so the app can be opened from other devices, but the dev `/api/gemini` endpoint only answers requests from the same machine with a `localhost` host name, so other devices on the network cannot spend your quota. AI features therefore work in local development only at `http://localhost:3000`. `npm run preview` serves only the static build and has no `/api` routes.

For **Vercel**: add `GEMINI_API_KEY` (no `VITE_` prefix) in the project's Environment Variables for Preview and Production, remove any old `VITE_GEMINI_API_KEY`, and redeploy. The key is read at request time by the `api/gemini.ts` function. Without it, the AI endpoint returns HTTP 503 and the app shows only the built-in sample NGOs. See [Known security issues](#known-security-issues) for the remaining quota-abuse risk.

## Firebase Auth (optional but recommended)

To enable Firebase email/password and Google sign-in, add these to the same `.env.local` (or `.env`) file:

```bash
VITE_FIREBASE_API_KEY=your_firebase_api_key
VITE_FIREBASE_AUTH_DOMAIN=your-project.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=your_project_id
VITE_FIREBASE_APP_ID=your_firebase_app_id
```

**Send NGO handover emails (optional)**

To have the app **actually send** the handover email to the NGO (instead of only opening your mail client), use [EmailJS](https://www.emailjs.com/):

1. Sign up at emailjs.com, add an email service (e.g. Gmail), and create a template.
2. In the template, set **To** to `{{to_email}}`, **Subject** to `{{subject}}`, and the body to `{{message}}` (or use the plain content you want; the app sends `to_email`, `subject`, `message`, plus `ngo_name`, `donor_name`, `donor_phone`, `handover_date`, `handover_time`, `handover_mode`).
3. Add to `.env.local`:

```bash
VITE_EMAILJS_SERVICE_ID=your_service_id
VITE_EMAILJS_TEMPLATE_ID=your_template_id
VITE_EMAILJS_PUBLIC_KEY=your_public_key
```

If these are not set, the app falls back to opening the donor’s email client (mailto) so they can send the message manually.

### Start dev server

```bash
npm run dev
```

Vite is configured to run on:

- `http://localhost:3000/`

## Demo login

The login screen has a **demo shortcut** button that fills in a demo account. These credentials are published on purpose:

- **Email**: `demo@ecotable.dev`
- **Password**: `password123`

The demo account is not a Firebase account. `services/firebaseAuth.ts` (line 92) recognises these exact credentials in the browser and signs in a fixed local demo user, and `App.tsx` loads mock inventory for it (line 239). Its inventory and stats are kept in this browser's `localStorage`. Anyone can use the same credentials, so do not enter real personal data under the demo account.

## Build for production

```bash
npm run build
npm run preview
```

Run the server-side unit tests (Gemini is mocked; no network or key needed):

```bash
npm test
```

## Notes

- This repo uses a CDN Tailwind setup for styling plus a small `index.css` for accessibility focus styling.
- If `GEMINI_API_KEY` is not set, AI actions will show a friendly message instead of crashing the app.
- If Firebase env vars are not set, the app will still render but Firebase auth flows will fail at runtime; for a quick demo, you can continue using the built-in demo login (`demo@ecotable.dev` / `password123`).

## NGO notification (full handover details)

When a donor completes the donation flow and clicks **Confirm Handover Info**, the app:

1. Builds a **handover summary** containing: NGO name, donor name and phone, handover date and time, dropoff/pickup mode, **every item with name, quantity, unit, expiry date, and condition**, and the donor's notes.
2. If the NGO has an email on file: **If EmailJS is configured** (see env vars above), the app **sends the email** to the NGO automatically. Otherwise it opens the donor's email client (mailto) so the donor can send it manually.
3. If the NGO has no email: the donor can use **Copy handover summary** and paste it into WhatsApp, SMS, or another channel.

So NGOs never receive only a generic “upcoming delivery” message—they get the full data they need to plan and coordinate.

## Secure food donation

To protect recipients, the app enforces safe food delivery:

- **Eligibility**: Only items that are not expired and do not have an unsafe condition (e.g. spoiled, moldy, damaged) appear in the donation flow. Logic lives in `utils/donationSafety.ts` (`isEligibleForDonation`).
- **Donor pledge**: Before confirming handover, the donor must check a box confirming that the food is safe to consume, properly stored, and not damaged or contaminated.
- **No bypass**: Expired or unsafe items are never shown as selectable for donation.

## Internationalization (i18n)

- The app supports **English**, **Hindi**, and **Marathi** using `i18next` / `react-i18next`.
- Language can be switched via the **sidebar** (desktop) or via **Profile → Preferences → Language** (mobile/tablet; Profile is in the bottom navigation).
- Translations live in `locales/en/common.json`, `locales/hi/common.json` and `locales/mr/common.json`.
- To add a new language:
  - Create `locales/<lang>/common.json` mirroring the keys in the existing files.
  - Register the language in `i18n.ts` by adding it to the `resources` object.
  - Add the new language option to the selector in `App.tsx`.

## Contributors

Built by [@onkardamal](https://github.com/onkardamal) with [@Shyamsundar-eng](https://github.com/Shyamsundar-eng) and [@Trupti-Varma](https://github.com/Trupti-Varma). See the repository's [contributors page](https://github.com/onkardamal/foodrescue-ai/graphs/contributors) for each person's commits.
