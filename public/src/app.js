import { createStore } from './store.js';
import { parseCommand } from './parser.js';
import { createAudioMonitor } from './audioMonitor.js';
import { createVoiceLoop } from './voiceLoop.js';

const DEMO_COMMANDS = [
  { label: 'Sawa kilo chini', cmd: 'BoRo, Ramesh Sharma ke naam pe sawa kilo chini likh do' },
  { label: 'Duplicate Ramesh', cmd: 'BoRo, Ramesh ke naam pe 2 kilo atta likh do' },
  { label: 'Badam (new price)', cmd: 'BoRo, Suresh ke naam pe 1 kilo badam likh do' },
  { label: 'Tel low stock', cmd: 'BoRo, tel khatam ho gaya, kal order karna hai' },
  { label: 'Undo last', cmd: 'BoRo, galat hai, undo karo' }
];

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
  onTranscript: (text, conf) => handleTranscript(text, conf, false),
  onStateChange: (mode) => {
    const labels = {
      idle: 'Idle · Say "BoRo"',
      listening: 'Listening...',
      speaking: 'Speaking...',
      offline: 'Offline Fallback · Type Command'
    };
    $('mic-pill').textContent = labels[mode] || labels.idle;
    $('mic-pill').className = `pill ${mode === 'offline' ? 'pill-danger' : mode !== 'idle' ? 'pill-accent' : ''}`;
    $('mic-btn').textContent = voice.isActive() ? 'Stop Mic' : 'Start Mic';
  },
  onError: (err) => {
    audio.stop();
    $('mic-pill').textContent = 'Offline Fallback · Type Command';
    $('mic-pill').className = 'pill pill-danger';
    $('transcript-text').textContent = `Voice unavailable (${err}) — use Offline Fallback below or Demo Bar.`;
    $('intent-badge').textContent = 'OFFLINE';
    $('offline-input').focus();
  }
});

fetch('/api/config').then((r) => r.json()).then((cfg) => voice.setMode(cfg.geminiConfigured)).catch(() => {});

function handleTranscript(raw, confidence = 1, bypassNoise = false) {
  const result = parseCommand(raw, {
    ...store.getState(),
    pendingAction,
    confidence,
    noiseSimulated: audio.isNoisy(),
    bypassNoise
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
$('reset-btn').onclick = () => { store.resetDemoData(); pendingAction = null; $('clarify-banner').hidden = true; $('transcript-text').textContent = 'Ready for voice or demo command...'; $('intent-badge').textContent = 'READY'; render(); };
$('noise-toggle').onchange = (e) => audio.setSimulatedNoise(e.target.checked);
$('offline-form').onsubmit = (e) => {
  e.preventDefault();
  const val = $('offline-input').value.trim();
  if (!val) return;
  $('offline-input').value = '';
  handleTranscript(val, 1, true);
};

$('demo-bar').innerHTML = DEMO_COMMANDS.map((d, i) => `<button class="demo-pill" data-idx="${i}">${d.label}</button>`).join('');
$('demo-bar').onclick = (e) => {
  const btn = e.target.closest('.demo-pill');
  if (btn) handleTranscript(DEMO_COMMANDS[Number(btn.dataset.idx)].cmd, 1, false);
};

render();
