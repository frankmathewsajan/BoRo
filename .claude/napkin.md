# Napkin Runbook

## Curation Rules
- Re-prioritize on every read.
- Keep recurring, high-value notes only.
- Max 10 items per category.
- Each item includes date + "Do instead".

## Execution & Validation (Highest Priority)
1. **[2026-11-28] Verify Docker on Windows with Node `fetch()` instead of Unix `curl -f` / `grep -q`**
   Do instead: run `node -e "..."` with `fetch("http://localhost:3000/api/health")` and `fetch("http://localhost:3000")` before `docker compose down`.
2. **[2026-11-28] Docker Desktop WSL2 VM (`docker-desktop`) cannot be started from a non-interactive shell**
   Do instead: ensure Docker Desktop is already running in the interactive Windows session before invoking `docker compose up -d --build`.
3. **[2026-11-28] Enforce both per-file line caps and app-only line floor (450-650 lines)**
   Do instead: measure `server.js` + `public/**/*` separately from `tests/*.js` before finalizing.

## Shell & Command Reliability
1. **[2026-11-28] Windows PowerShell 5.1 does not support `&&` statement chaining**
   Do instead: use `; if ($LASTEXITCODE -eq 0) { ... }` or separate commands.

## Domain Behavior Guardrails
1. **[2026-11-28] Strip `likh do` / `kar do` / `de do` before extracting number `do` (2)**
   Do instead: remove Hindi verb phrases `(?:likh|kar|de)\s+do` and prefer explicit digits over `do` in `extractQuantity()`.
2. **[2026-11-28] Strip wake word before gating on `(hasWakeWord || Boolean(pendingAction))`**
   Do instead: detect and strip `boro`/`borrow`/`boron`/`bhalo` first so follow-up answers work with or without repeating "BoRo".
2. **[2026-11-28] Lock Web Speech API to `en-IN` for Hinglish Latin-script transcription**
   Do instead: set `recognition.lang = "en-IN"` in `voiceLoop.js` so `parser.js` receives Latin-script Hinglish tokens.

## User Directives
1. **[2026-11-29] Use `gemini-4-hydrogen` or `gemini-3.8-flash` for Gemini API calls (Gemini 2 models are deprecated)**
   Do instead: default `/api/transcribe` to `gemini-4-hydrogen` with automatic fallback to `gemini-3.8-flash`; never use `gemini-2.*`.
2. **[2026-11-29] Use Wispr Flow warm-ivory light mode (`#FCFBF2`), editorial serif + sans typography, generous whitespace, and mobile-first responsiveness**
   Do instead: pair `Instrument Serif` display headings with `Plus Jakarta Sans` UI text, `#EAD6FF` lilac CTAs with `1px solid #141413` borders, and `#0B4232` forest emerald accents.
3. **[2026-11-28] Zero-key Docker startup on port 3000**
   Do instead: never require `.env` or API keys for `docker compose up`; keep `.env.example` as optional placeholder only.
