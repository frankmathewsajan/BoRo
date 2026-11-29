import { createStore } from './store.js';
import { parseCommand } from './parser.js';
import { createVoiceLoop } from './voiceLoop.js';
import { executeToolCall } from './tools.js';

const $ = (id) => document.getElementById(id);
const store = createStore();
let pendingAction = null;
let pulseName = null;
let toastTarget = 'credit';
let toastTimer = null;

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

const voice = createVoiceLoop({
  getContext: () => store.getState(),
  onInterim: (live) => { $('transcript-text').textContent = live; $('intent-badge').textContent = 'LIVE'; },
  onTranscript: (text, conf) => handleTranscript(text, conf, true, true),
  onToolCalls: (toolCalls, reply) => {
    if (!toolCalls.length && !reply) return;
    $('transcript-text').textContent = reply || toolCalls.map((t) => `${t.name}(${JSON.stringify(t.args)})`).join(', ');
    $('intent-badge').textContent = toolCalls[0]?.name?.toUpperCase() || 'GEMINI';
    let lastTts = reply;
    for (const tc of toolCalls) {
      const out = executeToolCall(tc.name, tc.args, store);
      if (out.pending) { pendingAction = out.pending; $('clarify-banner').hidden = false; $('clarify-text').textContent = out.tts; }
      else { pendingAction = null; $('clarify-banner').hidden = true; }
      if (out.pulseCustomer) pulseName = out.pulseCustomer;
      if (out.toast) showToast(out.toast.msg, out.toast.tab);
      if (out.tts) lastTts = out.tts;
    }
    if (lastTts) voice.speak(lastTts);
    render();
  },
  onStateChange: (mode) => {
    const labels = { idle: 'Ready', live: '24/7 Live', recording: 'Listening...', processing: 'Processing...', speaking: 'Speaking...', offline: 'Offline' };
    $('mic-pill').textContent = labels[mode] || 'Ready';
    $('mic-pill').className = `pill ${mode === 'offline' ? 'pill-danger' : mode !== 'idle' ? 'pill-accent' : ''}`;
    $('mic-btn').classList.toggle('recording', mode === 'recording');
    $('mic-label').textContent = mode === 'recording' ? 'Release to Send' : voice.isLive() ? 'Live 24/7 ON' : 'Hold to Speak';
  },
  onError: (err) => {
    $('mic-pill').textContent = 'Offline';
    $('mic-pill').className = 'pill pill-danger';
    $('transcript-text').textContent = `Voice error (${err}) — type command below.`;
    $('intent-badge').textContent = 'OFFLINE';
  }
});

fetch('/api/config').then((r) => r.json()).then((cfg) => voice.setMode(cfg.geminiConfigured)).catch(() => {});

function handleTranscript(raw, confidence = 1, bypassNoise = false, bypassWakeWord = false) {
  const result = parseCommand(raw, { ...store.getState(), pendingAction, confidence, bypassNoise, bypassWakeWord });
  $('transcript-text').textContent = `"${raw}"`;
  $('intent-badge').textContent = result.intent;
  if (result.intent === 'IGNORED' || result.intent === 'UNKNOWN') return;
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
  if (result.intent === 'ADD_CREDIT') { store.addCredit(result); pulseName = result.customer; showToast(`Added ₹${result.amount} for ${result.customer}`, 'credit'); }
  else if (result.intent === 'ADD_STOCK') { store.addStock(result.item, result.qty, result.unit); showToast(`Added ${result.item} to To-Buy list`, 'stock'); }
  else if (result.intent === 'SET_PRICE') { store.setItemPrice(result.item, result.price); showToast(`Set ${result.item} rate to ₹${result.price}/kg`, 'stock'); }
  else if (result.intent === 'UNDO_CUSTOMER') { const u = store.undoCustomer(result.customer); showToast(u ? `Undid ₹${u.amount} for ${u.customer}` : `No entry for ${result.customer}`, 'credit'); }
  else if (result.intent === 'UNDO') { store.undoLast(); showToast('Undid last action', 'credit'); }
  if (result.tts) voice.speak(result.tts);
  render();
}

function render() {
  const { creditList, stockList, priceList } = store.getState();
  $('credit-list').innerHTML = creditList.length ? creditList.map((c) => {
    const initials = c.name.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();
    const last = c.history[0];
    const recent = last ? `${last.qty} ${last.unit} ${last.item} · ${last.time}` : 'No entries';
    return `<div class="row${pulseName === c.name ? ' row-pulse' : ''}"><div class="avatar">${initials}</div><div class="row-main"><div class="row-title">${c.name}</div><div class="row-sub">${recent}</div></div><div class="amount mono">₹${c.balance}</div></div>`;
  }).join('') : '<div class="empty-hint">No udhaar entries yet — hold mic to add</div>';
  pulseName = null;

  $('stock-list').innerHTML = stockList.length ? stockList.map((s) => (
    `<div class="row"><div class="row-main"><div class="row-title">${s.item}${s.qty ? ` (${s.qty} ${s.unit})` : ''}</div><div class="row-sub">${s.status} · ${s.addedAt}</div></div><span class="pill">To Buy</span></div>`
  )).join('') : '<div class="empty-hint">No to-buy items yet</div>';

  $('price-list').innerHTML = Object.entries(priceList).map(([k, v]) => (
    `<button type="button" class="pill pill-btn mono" data-item="${k}" data-price="${v}">${k} ₹${v}/kg</button>`
  )).join('');
  $('undo-btn').disabled = !store.canUndo();
}

$('tab-credit').onclick = () => switchTab('credit');
$('tab-stock').onclick = () => switchTab('stock');
$('toast-check').onclick = () => { switchTab(toastTarget); $('toast').hidden = true; };
$('live-toggle').onclick = async () => {
  const next = !voice.isLive();
  await voice.setLiveMode(next);
  $('live-toggle').textContent = voice.isLive() ? 'Live: ON 24/7' : 'Live: OFF';
  $('live-toggle').classList.toggle('pill-accent', voice.isLive());
};
$('mic-btn').onpointerdown = (e) => { e.preventDefault(); voice.startHold(); };
$('mic-btn').onpointerup = () => voice.endHold();
$('mic-btn').onpointercancel = () => voice.endHold();
$('mic-btn').onpointerleave = () => voice.endHold();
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
$('undo-btn').onclick = () => { store.undoLast(); pendingAction = null; $('clarify-banner').hidden = true; showToast('Undid last action', 'credit'); render(); };
$('reset-btn').onclick = () => { store.clearAllData(); pendingAction = null; $('clarify-banner').hidden = true; $('transcript-text').textContent = 'Hold mic to speak, or turn on 24/7 Live mode...'; $('intent-badge').textContent = 'READY'; render(); };
$('offline-form').onsubmit = (e) => {
  e.preventDefault();
  const val = $('offline-input').value.trim();
  if (!val) return;
  $('offline-input').value = '';
  handleTranscript(val, 1, true, true);
};

render();
