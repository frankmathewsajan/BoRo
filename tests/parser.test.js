import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../public/src/store.js';
import { parseCommand } from '../public/src/parser.js';
import { executeToolCall } from '../public/src/tools.js';

function seedForTest() {
  const store = createStore();
  store.setItemPrice('chini', 44);
  store.setItemPrice('atta', 40);
  store.setItemPrice('chawal', 60);
  store.setItemPrice('dal', 130);
  store.addCredit({ customer: 'Chhote Ramesh', item: 'chini', qty: 1, unit: 'kg', amount: 44 });
  store.addCredit({ customer: 'Ramesh Sharma', item: 'chawal', qty: 3, unit: 'kg', amount: 180 });
  store.addCredit({ customer: 'Suresh Verma', item: 'dal', qty: 1, unit: 'kg', amount: 130 });
  return store;
}

test('starts completely empty with zero pre-seeded demo data', () => {
  const store = createStore();
  const s = store.getState();
  assert.equal(s.creditList.length, 0);
  assert.equal(s.stockList.length, 0);
  assert.equal(Object.keys(s.priceList).length, 0);
});

test('ignores speech without wake word when no pendingAction exists', () => {
  const store = seedForTest();
  assert.equal(parseCommand('Ramesh Sharma ke naam pe 1 kilo chini likh do', store.getState()).intent, 'IGNORED');
});

test('handles wake-word variants and fractional credit (sawa kilo chini)', () => {
  const store = seedForTest();
  const res = parseCommand('Borrow, Ramesh Sharma ke naam pe sawa kilo chini likh do', store.getState());
  assert.equal(res.intent, 'ADD_CREDIT');
  assert.equal(res.customer, 'Ramesh Sharma');
  assert.equal(res.qty, 1.25);
  assert.equal(res.amount, 55);
});

test('computes Indian fractions: pao, aadha, dedh, dhai, and compound sawa do', () => {
  const state = seedForTest().getState();
  assert.equal(parseCommand('BoRo, Ramesh Sharma ke naam pe pao kilo atta likh do', state).qty, 0.25);
  assert.equal(parseCommand('BoRo, Ramesh Sharma ke naam pe aadha kilo atta likh do', state).qty, 0.5);
  assert.equal(parseCommand('BoRo, Ramesh Sharma ke naam pe dedh kilo atta likh do', state).qty, 1.5);
  assert.equal(parseCommand('BoRo, Ramesh Sharma ke naam pe dhai kilo atta likh do', state).qty, 2.5);
  assert.equal(parseCommand('BoRo, Ramesh Sharma ke naam pe sawa do kilo atta likh do', state).qty, 2.25);
});

test('disambiguates duplicate Ramesh and resolves follow-up without wake word', () => {
  const store = seedForTest();
  const step1 = parseCommand('BoRo, Ramesh ke naam pe 2 kilo atta likh do', store.getState());
  assert.equal(step1.intent, 'ASK_DISAMBIGUATE');
  const step2 = parseCommand('Chhote', { ...store.getState(), pendingAction: step1 });
  assert.equal(step2.intent, 'ADD_CREDIT');
  assert.equal(step2.customer, 'Chhote Ramesh');
  assert.equal(step2.amount, 80);
});

test('prompts for unknown item price (badam) and commits on numeric reply', () => {
  const store = seedForTest();
  const step1 = parseCommand('BoRo, Suresh ke naam pe 1 kilo badam likh do', store.getState());
  assert.equal(step1.intent, 'ASK_PRICE');
  const step2 = parseCommand('800 rupees', { ...store.getState(), pendingAction: step1 });
  assert.equal(step2.intent, 'ADD_CREDIT');
  assert.equal(step2.amount, 800);
});

test('undoes specific customer transaction even 5 transactions later', () => {
  const store = seedForTest();
  store.addCredit({ customer: 'Babu', item: 'chini', qty: 1, unit: 'kg', amount: 44 });
  store.addCredit({ customer: 'Mohan', item: 'atta', qty: 1, unit: 'kg', amount: 40 });
  store.addCredit({ customer: 'Raju', item: 'dal', qty: 1, unit: 'kg', amount: 130 });
  const cmd = parseCommand('undo the transaction for Babu', { ...store.getState(), bypassWakeWord: true });
  assert.equal(cmd.intent, 'UNDO_CUSTOMER');
  const undone = store.undoCustomer(cmd.customer);
  assert.equal(undone.amount, 44);
  assert.equal(store.getBalance('Babu'), null);
});

test('executes unified Gemini tool calls consistently and drains FIFO queue', () => {
  const store = createStore();
  const queue = [];
  const ask = executeToolCall('add_credit', { customer: 'Kattappa', item: 'tomato', qty: 500, unit: 'kg' }, store, queue);
  assert.equal(ask.pending.type, 'ASK_PRICE');
  assert.equal(queue.length, 1);

  const drained = executeToolCall('set_item_price', { item: 'tomato', price: 20 }, store, queue);
  assert.equal(queue.length, 0);
  assert.equal(drained.toast.msg, 'Saved tomato ₹20 & added ₹10000 to Kattappa');
  assert.equal(store.getBalance('Kattappa').balance, 10000);

  executeToolCall('add_cash_credit', { customer: 'Frank', amount: 1000 }, store, queue);
  assert.equal(store.getBalance('Frank').balance, 1000);
  assert.equal(store.getBalance('Frank').history[0].unit, 'cash');
  assert.equal(store.getState().priceList.cash, undefined);

  store.setItemPrice('cash', 1000);
  assert.equal(store.getState().priceList.cash, undefined);
});

test('silences TTS on casual speech and ignores own TTS echo', () => {
  const state = seedForTest().getState();
  assert.equal(parseCommand('Added 650 rupees for 5 kilo dal to Neha', { ...state, bypassWakeWord: true }).intent, 'IGNORED');
  const unk = parseCommand('hello there', { ...state, bypassWakeWord: true });
  assert.equal(unk.intent, 'UNKNOWN');
  assert.equal(unk.tts, '');
});

test('handles gram/ml conversions, Hindi spoken prices, and Gemini disambiguation', () => {
  const store = seedForTest();
  const grams = parseCommand('BoRo, Ramesh Sharma ke naam pe 250 gram chini likh do', store.getState());
  assert.equal(grams.qty, 0.25);
  assert.equal(grams.amount, 11);

  const ask = parseCommand('BoRo, Suresh ke naam pe 2 kilo badam likh do', store.getState());
  const hindiReply = parseCommand('paanch sau', { ...store.getState(), pendingAction: ask });
  assert.equal(hindiReply.intent, 'ADD_CREDIT');
  assert.equal(hindiReply.learnPrice.price, 500);
  assert.equal(hindiReply.amount, 1000);

  const q = [];
  const amb = executeToolCall('add_credit', { customer: 'Ramesh', item: 'chini', qty: 1, unit: 'kg' }, store, q);
  assert.equal(amb.pending.type, 'ASK_DISAMBIGUATE');
  const res = executeToolCall('resolve_clarification', { customer: 'Chhote' }, store, q);
  assert.equal(res.toast.msg, 'Added ₹44 for Chhote Ramesh');
});
