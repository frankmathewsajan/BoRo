import { createStore } from './store.js';
import { parseCommand } from './parser.js';
import { createAudioMonitor } from './audioMonitor.js';
import { createVoiceLoop } from './voiceLoop.js';

const $ = (id) => document.getElementById(id);
const store = createStore();
let pendingAction = null;
let pulseName = null;

const audio = createAudioMonitor({
  onLevel: ({ db, noisy }) => {
    $('noise-badge').textContent = `${db} dB · ${noisy ? 'Loud Street' : 'Clear'}`;
    $('noise-badge').className = `pill mono ${noisy ? 'pill-danger' : 'pill-success'}`;
  }
});

const voice = createVoiceLoop({
  onTranscript: (text, conf) => handleTranscript(text, conf, false, true),
  onStateChange: (mode) => {
    const labels = {
      idle: 'Mic Off',
      listening: 'Recording...',
      processing: 'Processing...',
      speaking: 'Speaking...',
      offline: 'Offline Mode'
    };
    $('mic-pill').textContent = labels[mode] || labels.idle;
    $('mic-pill').className = `pill ${mode === 'offline' ? 'pill-danger' : mode !== 'idle' ? 'pill-accent' : ''}`;
    $('mic-btn').textContent = voice.isActive() ? 'Stop Mic' : 'Start Mic';
  },
  onError: (err) => {
    audio.stop();
    $('mic-pill').textContent = 'Offline Mode';
    $('mic-pill').className = 'pill pill-danger';
    $('transcript-text').textContent = `Voice error (${err}) — type command below.`;
    $('intent-badge').textContent = 'OFFLINE';
    $('offline-input').focus();
  }
});

fetch('/api/config').then((r) => r.json()).then((cfg) => voice.setMode(cfg.geminiConfigured)).catch(() => {});

function handleTranscript(raw, confidence = 1, bypassNoise = false, bypassWakeWord = false) {
  const result = parseCommand(raw, {
    ...store.getState(),
    pendingAction,
    confidence,
    noiseSimulated: audio.isNoisy(),
    bypassNoise,
    bypassWakeWord
  });

  $('transcript-text').textContent = `"${raw}"`;
  $('intent-badge').textContent = result.intent;

  if (result.intent === 'LOW_CONFIDENCE') {
    $('clarify-banner').hidden = false;
    $('clarify-text').textContent = result.tts;
    voice.speak(result.tts);
    return;
  }
  if (result.intent === 'IGNORED') return;

  if (result.intent === 'ASK_DISAMBIGUATE' || result.intent === 'ASK_PRICE') {
    pendingAction = result;
    $('clarify-banner').hidden = false;
    $('clarify-text').textContent = result.tts;
    voice.speak(result.tts);
    return render();
  }

  pendingAction = null;
  $('clarify-banner').hidden = true;
  if (result.learnPrice) store.setItemPrice(result.learnPrice.item, result.learnPrice.price);
  if (result.intent === 'ADD_CREDIT') { store.addCredit(result); pulseName = result.customer; }
  else if (result.intent === 'ADD_STOCK') store.addStock(result.item);
  else if (result.intent === 'UNDO') store.undoLast();
  if (result.tts) voice.speak(result.tts);
  render();
}

function render() {
  const { creditList, stockList, priceList } = store.getState();
  $('credit-list').innerHTML = creditList.map((c) => {
    const initials = c.name.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();
    const last = c.history[0];
    const recent = last ? `${last.qty} ${last.unit} ${last.item} · ${last.time}` : 'No entries';
    const cls = pulseName === c.name ? 'row row-pulse' : 'row';
    return `<div class="${cls}"><div class="avatar">${initials}</div><div class="row-main"><div class="row-title">${c.name}</div><div class="row-sub">${recent}</div></div><div class="amount mono">₹${c.balance}</div></div>`;
  }).join('');
  pulseName = null;

  $('stock-list').innerHTML = stockList.map((s) => (
    `<div class="row"><div class="row-main"><div class="row-title">${s.item}</div><div class="row-sub">${s.status} · ${s.addedAt}</div></div><span class="pill">Order</span></div>`
  )).join('');

  $('price-list').innerHTML = Object.entries(priceList).map(([k, v]) => (
    `<span class="pill mono">${k} ₹${v}/kg</span>`
  )).join('');

  $('undo-btn').disabled = !store.canUndo();
}

$('mic-btn').onclick = () => (voice.isActive() ? (voice.stop(), audio.stop()) : (audio.start(), voice.start()));
$('undo-btn').onclick = () => { store.undoLast(); pendingAction = null; $('clarify-banner').hidden = true; render(); };
$('reset-btn').onclick = () => { store.resetDemoData(); pendingAction = null; $('clarify-banner').hidden = true; $('transcript-text').textContent = 'Tap Start Mic, speak, then tap Stop Mic...'; $('intent-badge').textContent = 'READY'; render(); };
$('noise-toggle').onchange = (e) => audio.setSimulatedNoise(e.target.checked);
$('offline-form').onsubmit = (e) => {
  e.preventDefault();
  const val = $('offline-input').value.trim();
  if (!val) return;
  $('offline-input').value = '';
  handleTranscript(val, 1, true, true);
};

render();
