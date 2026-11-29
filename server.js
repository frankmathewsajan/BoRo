import express from 'express';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');

/** Creates the Express application with static assets, health/config, and optional Gemini STT. */
export function createApp() {
  const app = express();
  app.use(express.json({ limit: '8mb' }));
  app.use(express.static(PUBLIC_DIR));

  const getApiKey = () => process.env.GEMINI_API_KEY || process.env.OPTIONAL_CLOUD_STT_KEY || '';

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'boro', zeroKey: true });
  });

  app.get('/api/config', (_req, res) => {
    res.json({
      port: Number(process.env.PORT) || 3000,
      geminiConfigured: Boolean(getApiKey())
    });
  });

  app.post('/api/transcribe', async (req, res) => {
    const apiKey = getApiKey();
    if (!apiKey) return res.status(503).json({ error: 'GEMINI_API_KEY not configured', fallback: 'offline' });
    const { audioBase64, mimeType = 'audio/webm', context = {} } = req.body || {};
    if (!audioBase64) return res.status(400).json({ error: 'audioBase64 is required' });
    const ctxHint = context.customers?.length
      ? ` Known customers: ${context.customers.join(', ')}. Known items: ${(context.items || []).join(', ')}.`
      : '';
    const models = [process.env.GEMINI_MODEL || 'gemini-3.5-transcribe', 'gemini-3.8-flash'];
    try {
      let lastStatus = 502;
      for (const model of models) {
        const t0 = Date.now();
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
        const body = {
          contents: [{
            parts: [
              { text: `Transcribe this Indian kirana shop voice command in Latin-script Hinglish/English only. Return only the spoken text.${ctxHint}` },
              { inline_data: { mime_type: mimeType, data: audioBase64 } }
            ]
          }],
          generationConfig: model.includes('transcribe')
            ? { temperature: 0 }
            : { temperature: 0, thinkingConfig: { thinkingBudget: 0 } }
        };
        const r = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(12000)
        });
        console.log(`[transcribe] model=${model} status=${r.status} time=${Date.now() - t0}ms bytes=${audioBase64.length}`);
        if (r.ok) {
          const data = await r.json();
          const transcript = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '';
          return res.json({ transcript, model });
        }
        lastStatus = r.status;
      }
      res.status(502).json({ error: `Gemini HTTP ${lastStatus}`, fallback: 'offline' });
    } catch (err) {
      res.status(502).json({ error: err.message, fallback: 'offline' });
    }
  });

  return app;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const port = Number(process.env.PORT) || 3000;
  createApp().listen(port, () => console.log(`BoRo server listening on http://localhost:${port}`));
}
