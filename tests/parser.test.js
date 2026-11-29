import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../public/src/store.js';
import { parseCommand } from '../public/src/parser.js';

test('ignores speech without wake word when no pendingAction exists', () => {
  const store = createStore();
  const res = parseCommand('Ramesh Sharma ke naam pe 1 kilo chini likh do', store.getState());
  assert.equal(res.intent, 'IGNORED');
});

test('handles wake-word variants and fractional credit (sawa kilo chini)', () => {
  const store = createStore();
  const res = parseCommand('Borrow, Ramesh Sharma ke naam pe sawa kilo chini likh do', store.getState());
  assert.equal(res.intent, 'ADD_CREDIT');
  assert.equal(res.customer, 'Ramesh Sharma');
  assert.equal(res.item, 'chini');
  assert.equal(res.qty, 1.25);
  assert.equal(res.amount, 55);
});

test('computes Indian fractions: pao, aadha, dedh, dhai, and compound sawa do', () => {
  const store = createStore();
  const state = store.getState();
  assert.equal(parseCommand('BoRo, Ramesh Sharma ke naam pe pao kilo atta likh do', state).qty, 0.25);
  assert.equal(parseCommand('BoRo, Ramesh Sharma ke naam pe aadha kilo atta likh do', state).qty, 0.5);
  assert.equal(parseCommand('BoRo, Ramesh Sharma ke naam pe dedh kilo atta likh do', state).qty, 1.5);
  assert.equal(parseCommand('BoRo, Ramesh Sharma ke naam pe dhai kilo atta likh do', state).qty, 2.5);
  assert.equal(parseCommand('BoRo, Ramesh Sharma ke naam pe sawa do kilo atta likh do', state).qty, 2.25);
});

test('disambiguates duplicate Ramesh and resolves follow-up without wake word', () => {
  const store = createStore();
  const step1 = parseCommand('BoRo, Ramesh ke naam pe 2 kilo atta likh do', store.getState());
  assert.equal(step1.intent, 'ASK_DISAMBIGUATE');
  assert.deepEqual(step1.candidates, ['Chhote Ramesh', 'Ramesh Sharma']);

  const step2 = parseCommand('Chhote', { ...store.getState(), pendingAction: step1 });
  assert.equal(step2.intent, 'ADD_CREDIT');
  assert.equal(step2.customer, 'Chhote Ramesh');
  assert.equal(step2.amount, 80);
});

test('prompts for unknown item price (badam) and commits on numeric reply', () => {
  const store = createStore();
  const step1 = parseCommand('BoRo, Suresh ke naam pe 1 kilo badam likh do', store.getState());
  assert.equal(step1.intent, 'ASK_PRICE');
  assert.equal(step1.customer, 'Suresh Verma');
  assert.equal(step1.entry.item, 'badam');

  const step2 = parseCommand('800 rupees', { ...store.getState(), pendingAction: step1 });
  assert.equal(step2.intent, 'ADD_CREDIT');
  assert.equal(step2.learnPrice.price, 800);
  assert.equal(step2.amount, 800);
});

test('creates new customer when 0 matches found', () => {
  const store = createStore();
  const res = parseCommand('BoRo, Mohan Lal ke naam pe 2 kilo chini likh do', store.getState());
  assert.equal(res.intent, 'ADD_CREDIT');
  assert.equal(res.customer, 'Mohan Lal');
  store.addCredit(res);
  assert.equal(store.getBalance('Mohan Lal').balance, 88);
});

test('handles stock entry, balance query, undo, and noise guard', () => {
  const store = createStore();
  const stock = parseCommand('BoRo, atta khatam ho gaya, kal order karna hai', store.getState());
  assert.equal(stock.intent, 'ADD_STOCK');
  assert.equal(stock.item, 'Atta');

  const bal = parseCommand('BoRo, Ramesh Sharma ka total kitna hua?', store.getState());
  assert.equal(bal.intent, 'QUERY_BALANCE');
  assert.equal(bal.balance, 180);

  const undo = parseCommand('BoRo, galat hai, undo karo', store.getState());
  assert.equal(undo.intent, 'UNDO');

  const noisy = parseCommand('BoRo, Ramesh Sharma ke naam pe 1 kilo chini likh do', {
    ...store.getState(),
    noiseSimulated: true
  });
  assert.equal(noisy.intent, 'LOW_CONFIDENCE');
});

test('undoes specific customer transaction even 5 transactions later', () => {
  const store = createStore();
  store.addCredit({ customer: 'Babu', item: 'chini', qty: 1, unit: 'kg', amount: 44 });
  store.addCredit({ customer: 'Ramesh Sharma', item: 'atta', qty: 1, unit: 'kg', amount: 40 });
  store.addCredit({ customer: 'Suresh Verma', item: 'dal', qty: 1, unit: 'kg', amount: 130 });
  store.addCredit({ customer: 'Mohan', item: 'namak', qty: 1, unit: 'kg', amount: 25 });
  store.addCredit({ customer: 'Raju', item: 'chai', qty: 1, unit: 'kg', amount: 260 });

  const cmd = parseCommand('undo the transaction for Babu', { ...store.getState(), bypassWakeWord: true });
  assert.equal(cmd.intent, 'UNDO_CUSTOMER');
  assert.equal(cmd.customer, 'Babu');
  const undone = store.undoCustomer(cmd.customer);
  assert.equal(undone.amount, 44);
  assert.equal(store.getBalance('Babu'), null);
  assert.equal(store.getBalance('Raju').balance, 260);
});

test('supports voice price updates and stock with quantities', () => {
  const store = createStore();
  const p = parseCommand('dal ka rate 145 kar do', { ...store.getState(), bypassWakeWord: true });
  assert.equal(p.intent, 'SET_PRICE');
  assert.equal(p.item, 'dal');
  assert.equal(p.price, 145);

  const s = parseCommand('add 5 kilo atta to stock', { ...store.getState(), bypassWakeWord: true });
  assert.equal(s.intent, 'ADD_STOCK');
  assert.equal(s.item, 'Atta');
  assert.equal(s.qty, 5);
});

test('ignores own TTS echo phrases even when bypassWakeWord is true', () => {
  const store = createStore();
  assert.equal(parseCommand('Added 650 rupees for 5 kilo dal to Neha Mirchi', { ...store.getState(), bypassWakeWord: true }).intent, 'IGNORED');
  assert.equal(parseCommand('Do you mean Chhote Ramesh or Ramesh Sharma?', { ...store.getState(), bypassWakeWord: true }).intent, 'IGNORED');
  const unknown = parseCommand('hello there', { ...store.getState(), bypassWakeWord: true });
  assert.equal(unknown.intent, 'UNKNOWN');
  assert.equal(unknown.tts, '');
});
