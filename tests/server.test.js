import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server.js';

test('server starts with zero env vars and serves health, config, audio-logs, and BoRo HTML', async () => {
  const server = createApp().listen(0);
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const health = await (await fetch(`${base}/api/health`)).json();
    assert.equal(health.status, 'ok');
    assert.equal(health.zeroKey, true);

    const config = await (await fetch(`${base}/api/config`)).json();
    assert.equal(typeof config.geminiConfigured, 'boolean');

    const logsRes = await fetch(`${base}/api/audio-logs`);
    assert.equal(logsRes.status, 200);
    const logs = await logsRes.json();
    assert.ok(Array.isArray(logs.logs));

    const sttRes = await fetch(`${base}/api/process-voice`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ audioBase64: 'AAAA' })
    });
    assert.equal(sttRes.status, 503);

    const rootRes = await fetch(`${base}/`);
    assert.equal(rootRes.status, 200);
    assert.match(await rootRes.text(), /Hold to Speak/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
