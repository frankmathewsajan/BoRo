import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { TOOL_DEFINITIONS } from './public/src/tools.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const LOG_DIR = process.env.K_SERVICE ? '/tmp/boro-audio-logs' : path.join(__dirname, 'data', 'audio-logs');

async function saveAudioLog(audioBase64, mimeType, entry) {
  try {
    await fs.mkdir(LOG_DIR, { recursive: true });
    const ext = mimeType.includes('wav') ? 'wav' : 'webm';
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const audioFile = `${id}.${ext}`;
    await fs.writeFile(path.join(LOG_DIR, audioFile), Buffer.from(audioBase64, 'base64'));
    const record = { id, timestamp: new Date().toISOString(), audioFile, ...entry };
    await fs.appendFile(path.join(LOG_DIR, 'index.jsonl'), `${JSON.stringify(record)}\n`);
    return record;
  } catch {
    return { id: `${Date.now()}` };
  }
}

/** Creates the Express application with static assets, audio logs, and Gemini tool-calling. */
export function createApp() {
  const app = express();
  app.use(express.json({ limit: '8mb' }));
  app.use(express.static(PUBLIC_DIR));

  const getApiKey = () => process.env.GEMINI_API_KEY || process.env.OPTIONAL_CLOUD_STT_KEY || '';

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'boro', zeroKey: true });
  });

  app.get('/api/config', (_req, res) => {
    res.json({ port: Number(process.env.PORT) || 3000, geminiConfigured: Boolean(getApiKey()) });
  });

  app.get('/api/audio-logs', async (_req, res) => {
    try {
      const raw = await fs.readFile(path.join(LOG_DIR, 'index.jsonl'), 'utf8');
      const logs = raw.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)).reverse().slice(0, 50);
      res.json({ logs });
    } catch {
      res.json({ logs: [] });
    }
  });

  app.post('/api/process-voice', async (req, res) => {
    const apiKey = getApiKey();
    if (!apiKey) return res.status(503).json({ error: 'GEMINI_API_KEY not configured', fallback: 'offline' });
    const { audioBase64, mimeType = 'audio/webm', mode = 'hold', context = {} } = req.body || {};
    if (!audioBase64) return res.status(400).json({ error: 'audioBase64 is required' });

    const models = [process.env.GEMINI_MODEL || 'gemini-3.8-flash', 'gemini-3.5-flash'];
    const t0 = Date.now();
    const prompt = [
      'You are BoRo, a fast kirana shop ledger assistant in India.',
      'Listen to the Hinglish/English audio and immediately call the matching tool(s).',
      'If it is casual background speech with no ledger intent, return no tool call and empty text.',
      `Current ledger state: ${JSON.stringify(context)}`
    ].join(' ');

    try {
      let lastStatus = 502;
      for (const m of models) {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${apiKey}`;
        const r = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: mimeType, data: audioBase64 } }] }],
            tools: [{ functionDeclarations: TOOL_DEFINITIONS }],
            generationConfig: { temperature: 0, thinkingConfig: { thinkingBudget: 0 } }
          }),
          signal: AbortSignal.timeout(25000)
        });
        console.log(`[process-voice] model=${m} status=${r.status} time=${Date.now() - t0}ms mode=${mode}`);
        if (r.ok) {
          const data = await r.json();
          const parts = data.candidates?.[0]?.content?.parts || [];
          const toolCalls = parts.filter((p) => p.functionCall).map((p) => p.functionCall);
          const reply = parts.filter((p) => p.text).map((p) => p.text).join(' ').trim();
          const log = await saveAudioLog(audioBase64, mimeType, { mode, toolCalls, reply });
          return res.json({ toolCalls, reply, logId: log.id, model: m });
        }
        lastStatus = r.status;
      }
      res.status(502).json({ error: `Gemini HTTP ${lastStatus}`, fallback: 'offline' });
    } catch (err) {
      const detail = err.cause?.message || err.message;
      console.error(`[process-voice] ERROR time=${Date.now() - t0}ms:`, detail);
      res.status(502).json({ error: detail, fallback: 'offline' });
    }
  });

  return app;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const port = Number(process.env.PORT) || 3000;
  createApp().listen(port, '0.0.0.0', () => console.log(`BoRo server listening on http://0.0.0.0:${port}`));
}
