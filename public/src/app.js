import { createStore } from './store.js';
import { parseCommand } from './parser.js';
import { createAudioMonitor } from './audioMonitor.js';
import { createVoiceLoop } from './voiceLoop.js';

const $ = (id) => document.getElementById(id);
const store = createStore();
let pendingAction = null;
let pulseName = null;
let toastTarget = 'credit';
let toastTimer = null;

const audio = createAudioMonitor({
  onLevel: ({ db, noisy }) => {
    $('noise-badge').textContent = `${db} dB · ${noisy ? 'Loud' : 'Clear'}`;
    $('noise-badge').className = `pill mono ${noisy ? 'pill-danger' : 'pill-success'}`;
  }
});

const voice = createVoiceLoop({
  getContext: () => {
    const s = store.getState();
    return { customers: s.creditList.map((c) => c.name), items: Object.keys(s.priceList) };
  },
  onInterim: (live) => {
    $('transcript-text').textContent = live;
    $('intent-badge').textContent = 'LIVE';
  },
  onTranscript: (text, conf) => handleTranscript(text, conf, false, true),
  onStateChange: (mode) => {
    const labels = { idle: 'Ready', listening: 'Recording...', processing: 'Processing...', speaking: 'Speaking...', offline: 'Offline' };
    $('mic-pill').textContent = labels[mode] || 'Ready';
    $('mic-pill').className = `pill ${mode === 'offline' ? 'pill-danger' : mode !== 'idle' ? 'pill-accent' : ''}`;
    $('mic-btn').classList.toggle('recording', voice.isActive());
    $('mic-label').textContent = voice.isActive() ? 'Stop & Send' : 'Speak';
  },
  onError: (err) => {
    audio.stop();
    $('mic-pill').textContent = 'Offline';
    $('mic-pill').className = 'pill pill-danger';
    $('transcript-text').textContent = `Voice error (${err}) — type command below.`;
    $('intent-badge').textContent = 'OFFLINE';
    $('offline-input').focus();
  }
});

fetch('/api/config').then((r) => r.json()).then((cfg) => voice.setMode(cfg.geminiConfigured)).catch(() => {});

function showToast(msg, targetTab = 'credit') {
  toastTarget = targetTab;
  $('toast-msg').textContent = msg;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 6000);
}

function switchTab(tab) {
  $('tab-credit').classList.toggle('active', tab === 'credit');
  $('tab-stock').classList.toggle('active', tab === 'stock');
  $('panel-credit').classList.toggle('active-panel', tab === 'credit');
  $('panel-stock').classList.toggle('active-panel', tab === 'stock');
}

function handleTranscript(raw, confidence = 1, bypassNoise = false, bypassWakeWord = false) {
  const result = parseCommand(raw, { ...store.getState(), pendingAction, confidence, noiseSimulated: audio.isNoisy(), bypassNoise, bypassWakeWord });
  $('transcript-text').textContent = `"${raw}"`;
  $('intent-badge').textContent = result.intent;

  if (result.intent === 'LOW_CONFIDENCE') {
    $('clarify-banner').hidden = false;
    $('clarify-text').textContent = result.tts;
    return voice.speak(result.tts);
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
  if (result.intent === 'ADD_CREDIT') {
    store.addCredit(result);
    pulseName = result.customer;
    showToast(`Added ₹${result.amount} for ${result.customer}`, 'credit');
  } else if (result.intent === 'ADD_STOCK') {
    store.addStock(result.item, result.qty, result.unit);
    showToast(`Added ${result.item} to To-Buy list`, 'stock');
  } else if (result.intent === 'SET_PRICE') {
    store.setItemPrice(result.item, result.price);
    showToast(`Set ${result.item} rate to ₹${result.price}/kg`, 'stock');
  } else if (result.intent === 'UNDO_CUSTOMER') {
    const u = store.undoCustomer(result.customer);
    showToast(u ? `Undid ₹${u.amount} for ${u.customer}` : `No entry for ${result.customer}`, 'credit');
  } else if (result.intent === 'UNDO') {
    store.undoLast();
    showToast('Undid last action', 'credit');
  }
  if (result.tts) voice.speak(result.tts);
  render();
}

function render() {
  const { creditList, stockList, priceList } = store.getState();
  $('credit-list').innerHTML = creditList.map((c) => {
    const initials = c.name.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();
    const last = c.history[0];
    const recent = last ? `${last.qty} ${last.unit} ${last.item} · ${last.time}` : 'No entries';
    return `<div class="row${pulseName === c.name ? ' row-pulse' : ''}"><div class="avatar">${initials}</div><div class="row-main"><div class="row-title">${c.name}</div><div class="row-sub">${recent}</div></div><div class="amount mono">₹${c.balance}</div></div>`;
  }).join('');
  pulseName = null;

  $('stock-list').innerHTML = stockList.map((s) => (
    `<div class="row"><div class="row-main"><div class="row-title">${s.item}${s.qty ? ` (${s.qty} ${s.unit})` : ''}</div><div class="row-sub">${s.status} · ${s.addedAt}</div></div><span class="pill">To Buy</span></div>`
  )).join('');

  $('price-list').innerHTML = Object.entries(priceList).map(([k, v]) => (
    `<button type="button" class="pill pill-btn mono" data-item="${k}" data-price="${v}">${k} ₹${v}/kg</button>`
  )).join('');
  $('undo-btn').disabled = !store.canUndo();
}

$('tab-credit').onclick = () => switchTab('credit');
$('tab-stock').onclick = () => switchTab('stock');
$('toast-check').onclick = () => { switchTab(toastTarget); $('toast').hidden = true; };
$('price-list').onclick = (e) => {
  const btn = e.target.closest('[data-item]');
  if (!btn) return;
  $('price-item').value = btn.dataset.item;
  $('price-val').value = btn.dataset.price;
  $('price-val').focus();
};
$('price-form').onsubmit = (e) => {
  e.preventDefault();
  const item = $('price-item').value.trim();
  const price = Number($('price-val').value);
  if (!item || !(price > 0)) return;
  store.setItemPrice(item, price);
  $('price-form').reset();
  showToast(`Saved ${item} at ₹${price}/kg`, 'stock');
  render();
};
$('mic-btn').onclick = () => (voice.isActive() ? (voice.stop(), audio.stop()) : (audio.start(), voice.start()));
$('undo-btn').onclick = () => { store.undoLast(); pendingAction = null; $('clarify-banner').hidden = true; showToast('Undid last action', 'credit'); render(); };
$('reset-btn').onclick = () => { store.resetDemoData(); pendingAction = null; $('clarify-banner').hidden = true; $('transcript-text').textContent = 'Tap the big mic, speak, then tap to process...'; $('intent-badge').textContent = 'READY'; render(); };
$('noise-toggle').onchange = (e) => audio.setSimulatedNoise(e.target.checked);
$('offline-form').onsubmit = (e) => {
  e.preventDefault();
  const val = $('offline-input').value.trim();
  if (!val) return;
  $('offline-input').value = '';
  handleTranscript(val, 1, true, true);
};

render();
