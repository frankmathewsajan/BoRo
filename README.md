# BoRo — Hands-Free Voice Ledger for Kirana Shops

**BoRo** is a voice-first credit (*udhaar*) and stock ledger built for small grocery (*kirana*) shop owners in India.

> **Live Demo:** https://wispr-boro.cloud.run/  
> Built for **Build for Bharat** (Round 2) · Theme: **Livelihoods and small business**

---

## Why BoRo? (The Problem)

Small kirana shop owners lose money every day when they forget to write down credit sales (*udhaar*) and low-stock items during busy morning and evening rush hours.

At a crowded counter, a shop owner uses both hands to weigh goods, pack bags, and handle cash. Wet or dusty hands cannot safely unlock a phone and type into a notebook or ledger app. People speak **4x faster** than they type, so voice is the natural way to record entries without stopping work.

### Who Benefits & Impact

- **Who it is for:** More than **10 million** kirana shop owners and family helpers across ~12 million small neighborhood shops in India.
- **What changes:** Instead of writing in paper notebooks late at night or skipping small entries, shop owners log credit sales and low-stock items by voice in seconds while keeping their hands on the scale or cash box.
- **How we measure success:**
  - 70%+ of weekly active shop owners logging 15+ voice entries per day hands-free.
  - 80% reduction in forgotten credit entries and end-of-day bookkeeping time within 30 days.

---

## What BoRo Does

- **Understands Hinglish & Local Weight Words:** Speaks and understands mixed Hindi-English and local fractions:
  - `pao` / `paav` = `0.25 kg`
  - `aadha` = `0.5 kg`
  - `pauna` = `0.75 kg`
  - `sawa` = `1.25 kg`
  - `dedh` = `1.5 kg`
  - `dhai` = `2.5 kg`
  - Compound phrases like `sawa do` = `2.25 kg`
- **Two Voice Modes:**
  - **Click or Hold to Speak:** Tap once on a laptop (tap again to stop) or press-and-hold like WhatsApp on a phone.
  - **24/7 Live Mode (`Live: ON 24/7`):** Continuous hands-free mode with voice activity detection until you turn it off.
- **Duplicate Name Check:** If two customers share a name (for example, *Chhote Ramesh* and *Ramesh Sharma*), BoRo asks which one before saving.
- **Learns Missing Prices:** If an item has no saved rate yet, BoRo asks for the per-kilo price once and saves it for future sales. Owners can also edit rates manually or by voice (*"dal ka rate 145 kar do"*).
- **To-Buy Stock List:** Say *"atta khatam ho gaya"* or *"add 5 kilo atta to stock"* to add items to tomorrow's restock list.
- **Smart Customer Undo:** Say *"undo the transaction for Babu"* to undo Babu's last entry even if several other customers were added after.
- **Instant Toast & Audio Logs:** Shows a confirmation toast with a `Check →` button and saves processed audio logs under `data/audio-logs/` for review.
- **Zero-Key Offline Fallback:** Works out of the box with no API keys using browser speech recognition, a deterministic Hinglish parser, and an offline command box.

---

## Quick Start (No Secret Keys Needed)

BoRo starts and runs with **zero `.env` files or API keys**.

### Option 1: Docker (Recommended)

```bash
git clone https://github.com/frankmathewsajan/BoRo.git
cd BoRo
docker compose up --build
```

Open **http://localhost:3000** in your browser.

### Option 2: Run Locally with `pnpm`

```bash
pnpm install
pnpm start
```

Open **http://localhost:3000** in your browser.

### Optional Cloud AI Key

Copy `.env.example` to `.env` only if you want optional Gemini (`gemini-3.8-flash`) audio tool-calling via `/api/process-voice`:

```env
PORT=3000
GEMINI_API_KEY=
```

If `GEMINI_API_KEY` is not set—or if cloud APIs become costly or unreachable—BoRo automatically uses the browser Web Speech API and the offline Hinglish command bar so the shop counter never stops working.

---

## Project Structure

```text
BoRo/
├── server.js                  # Express server, /api/health, /api/config, /api/process-voice, /api/audio-logs
├── public/
│   ├── index.html             # Mobile-first single-viewport counter UI
│   ├── styles.css             # Warm-ivory light-mode theme
│   └── src/
│       ├── app.js             # UI controller, toast notifications, manual rate editor
│       ├── store.js           # Ledger state, localStorage persistence, targeted customer undo
│       ├── parser.js          # Deterministic Hinglish & Indian fraction parser
│       ├── tools.js           # Unified AI tool schema & store executor
│       ├── voiceLoop.js       # Click/Hold mic, 24/7 Live Mode (VAD), TTS echo guard
│       └── audioMonitor.js    # Ambient dB level monitor
├── tests/
│   ├── parser.test.js         # Parser, store, and tool unit tests
│   └── server.test.js         # Zero-key server & API integration tests
├── Dockerfile
├── docker-compose.yml
└── .env.example
```

---

## Running Tests

```bash
pnpm test
```

---

## Deploy to Google Cloud Run

1. Open **Cloud Run → Create service → Continuously deploy from a repository (GitHub)**.
2. Connect `frankmathewsajan/BoRo` (`main` branch) and choose **Dockerfile** as the build type.
3. Set **Authentication** to **Allow public access**, leave container port as `$PORT` (`8080` on Cloud Run), and optionally add `GEMINI_API_KEY` under **Variables & Secrets**.
