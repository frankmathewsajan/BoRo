import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server.js';

test('server starts with zero env vars and serves health, config, and BoRo HTML', async () => {
  const server = createApp().listen(0);
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const healthRes = await fetch(`${base}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.status, 'ok');
    assert.equal(health.zeroKey, true);

    const configRes = await fetch(`${base}/api/config`);
    assert.equal(configRes.status, 200);
    const config = await configRes.json();
    assert.equal(typeof config.geminiConfigured, 'boolean');

    const sttRes = await fetch(`${base}/api/transcribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ audioBase64: 'AAAA' })
    });
    assert.equal(sttRes.status, 503);

    const rootRes = await fetch(`${base}/`);
    assert.equal(rootRes.status, 200);
    const html = await rootRes.text();
    assert.match(html, /BoRo/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
