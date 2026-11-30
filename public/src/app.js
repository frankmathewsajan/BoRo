import { createStore } from './store.js';
import { parseCommand } from './parser.js';
import { createVoiceLoop } from './voiceLoop.js';
import { executeToolCall } from './tools.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = createStore();
const pendingQueue = [];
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

function syncClarifyBanner() {
  const head = pendingQueue[0];
  $('clarify-banner').hidden = !head;
  if (head) $('clarify-text').textContent = head.tts || `What is the price for ${head.entry?.item}?`;
}

const voice = createVoiceLoop({
  getContext: () => {
    const s = store.getState();
    return { customers: s.creditList.map((c) => c.name), prices: s.priceList, pendingAction: pendingQueue[0] || null };
  },
  onInterim: (live) => { $('transcript-text').textContent = live; $('intent-badge').textContent = 'LIVE'; },
  onFastPath: (text) => handleTranscript(text, 0.95, true, true, true),
  onTranscript: (text, conf) => handleTranscript(text, conf, true, true, false),
  onToolCalls: (toolCalls, reply) => {
    if (!toolCalls.length && !reply) return;
    $('intent-badge').textContent = toolCalls[0]?.name?.toUpperCase() || 'GEMINI';
    let lastTts = reply;
    const summaries = [];
    for (const tc of toolCalls) {
      const out = executeToolCall(tc.name, tc.args, store, pendingQueue);
      if (out.pulseCustomer) pulseName = out.pulseCustomer;
      if (out.toast) showToast(out.toast.msg, out.toast.tab);
      if (out.summary) summaries.push(out.summary);
      if (out.tts) lastTts = out.tts;
    }
    $('transcript-text').textContent = summaries.join(' · ') || reply || 'Done';
    syncClarifyBanner();
    if (lastTts) voice.speak(lastTts);
    render();
  },
  onStateChange: (mode) => {
    const labels = { idle: 'Ready', live: '24/7 Live', recording: 'Listening...', processing: 'Processing...', speaking: 'Speaking...', offline: 'Offline' };
    $('mic-pill').textContent = labels[mode] || 'Ready';
    $('mic-pill').className = `pill ${mode === 'offline' ? 'pill-danger' : mode !== 'idle' ? 'pill-accent' : ''}`;
    $('mic-btn').classList.toggle('recording', mode === 'recording');
    $('mic-label').textContent = mode === 'recording' ? 'Stop & Send' : voice.isLive() ? 'Live 24/7 ON' : 'Click / Hold';
  },
  onError: (err) => {
    $('mic-pill').textContent = 'Offline';
    $('mic-pill').className = 'pill pill-danger';
    $('transcript-text').textContent = `Voice error (${err}) — type command below.`;
    $('intent-badge').textContent = 'OFFLINE';
  }
});

fetch('/api/config').then((r) => r.json()).then((cfg) => voice.setMode(cfg.geminiConfigured)).catch(() => {});

function handleTranscript(raw, confidence = 1, bypassNoise = false, bypassWakeWord = false, fastOnly = false) {
  const result = parseCommand(raw, { ...store.getState(), pendingAction: pendingQueue[0] || null, confidence, bypassNoise, bypassWakeWord });
  if (fastOnly && (result.intent === 'IGNORED' || result.intent === 'UNKNOWN')) return false;
  $('transcript-text').textContent = `"${raw}"`;
  $('intent-badge').textContent = result.intent;
  if (result.intent === 'IGNORED' || result.intent === 'UNKNOWN') return false;

  if (result.intent === 'ASK_DISAMBIGUATE' || result.intent === 'ASK_PRICE') {
    pendingQueue.push(result);
    syncClarifyBanner();
    voice.speak(result.tts);
    render();
    return true;
  }

  let out = {};
  if (result.learnPrice) {
    out = executeToolCall('set_item_price', { item: result.learnPrice.item, price: result.learnPrice.price }, store, pendingQueue);
  } else if (result.intent === 'ADD_CASH_CREDIT') {
    out = executeToolCall('add_cash_credit', { customer: result.customer, amount: result.amount }, store, pendingQueue);
  } else if (result.intent === 'ADD_CREDIT') {
    if (pendingQueue[0]?.type === 'ASK_DISAMBIGUATE') pendingQueue.shift();
    store.addCredit(result);
    out = { pulseCustomer: result.customer, toast: { msg: `Added ₹${result.amount} for ${result.customer}`, tab: 'credit' }, tts: result.tts };
  } else if (result.intent === 'ADD_STOCK') {
    out = executeToolCall('add_stock', { item: result.item, qty: result.qty, unit: result.unit }, store, pendingQueue);
  } else if (result.intent === 'SET_PRICE') {
    out = executeToolCall('set_item_price', { item: result.item, price: result.price }, store, pendingQueue);
  } else if (result.intent === 'UNDO_CUSTOMER') {
    out = executeToolCall('undo_customer', { customer: result.customer }, store, pendingQueue);
  } else if (result.intent === 'UNDO') {
    out = executeToolCall('undo_last', {}, store, pendingQueue);
  }

  if (out.pulseCustomer) pulseName = out.pulseCustomer;
  if (out.toast) showToast(out.toast.msg, out.toast.tab);
  syncClarifyBanner();
  if (out.tts || result.tts) voice.speak(out.tts || result.tts);
  render();
  return true;
}

function render() {
  const { creditList, stockList, priceList } = store.getState();
  $('credit-list').innerHTML = creditList.length ? creditList.map((c) => {
    const initials = esc(c.name.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase());
    const last = c.history[0];
    const recent = !last ? 'No entries' : last.unit === 'cash' ? `₹${last.amount} cash · ${last.time}` : `${last.qty} ${esc(last.unit)} ${esc(last.item)} · ${last.time}`;
    return `<div class="row${pulseName === c.name ? ' row-pulse' : ''}"><div class="avatar">${initials}</div><div class="row-main"><div class="row-title">${esc(c.name)}</div><div class="row-sub">${recent}</div></div><div class="amount mono">₹${c.balance}</div></div>`;
  }).join('') : '<div class="empty-hint">No udhaar entries yet — click or hold mic to add</div>';
  pulseName = null;

  $('stock-list').innerHTML = stockList.length ? stockList.map((s) => (
    `<div class="row"><div class="row-main"><div class="row-title">${esc(s.item)}${s.qty ? ` (${s.qty} ${esc(s.unit)})` : ''}</div><div class="row-sub">${esc(s.status)} · ${s.addedAt}</div></div><span class="pill">To Buy</span></div>`
  )).join('') : '<div class="empty-hint">No to-buy items yet</div>';

  $('price-list').innerHTML = Object.entries(priceList).map(([k, v]) => (
    `<button type="button" class="pill pill-btn mono" data-item="${esc(k)}" data-price="${v}">${esc(k)} ₹${v}/kg</button>`
  )).join('');
  $('undo-btn').disabled = !store.canUndo();
}

$('tab-credit').onclick = () => switchTab('credit');
$('tab-stock').onclick = () => switchTab('stock');
$('toast-check').onclick = () => { switchTab(toastTarget); $('toast').hidden = true; };
$('live-toggle').onclick = async () => {
  await voice.setLiveMode(!voice.isLive());
  $('live-toggle').textContent = voice.isLive() ? 'Live: ON 24/7' : 'Live: OFF';
  $('live-toggle').classList.toggle('pill-accent', voice.isLive());
};
$('mic-btn').onpointerdown = (e) => { e.preventDefault(); voice.startHold(); };
$('mic-btn').onpointerup = () => voice.endHold();
$('mic-btn').onpointercancel = () => voice.endHold();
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
  const out = executeToolCall('set_item_price', { item, price }, store, pendingQueue);
  $('price-form').reset();
  syncClarifyBanner();
  if (out.toast) showToast(out.toast.msg, out.toast.tab);
  render();
};
$('undo-btn').onclick = () => { store.undoLast(); pendingQueue.length = 0; syncClarifyBanner(); showToast('Undid last action', 'credit'); render(); };
$('reset-btn').onclick = () => { store.clearAllData(); pendingQueue.length = 0; syncClarifyBanner(); $('transcript-text').textContent = 'Click or hold mic to speak, or turn on 24/7 Live mode...'; $('intent-badge').textContent = 'READY'; render(); };
$('offline-form').onsubmit = (e) => {
  e.preventDefault();
  const val = $('offline-input').value.trim();
  if (!val) return;
  $('offline-input').value = '';
  handleTranscript(val, 1, true, true, false);
};

render();
