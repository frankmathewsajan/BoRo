const WAKE_RE = /^(?:boro|b\s+oro|borrow|boron|bhalo)\b[\s,.:!?-]*/i;

const ITEM_ALIASES = {
  cheeni: 'chini', chini: 'chini', sugar: 'chini', aata: 'atta', atta: 'atta', flour: 'atta',
  chawal: 'chawal', rice: 'chawal', daal: 'dal', dal: 'dal', lentils: 'dal',
  tail: 'tel', tel: 'tel', oil: 'tel', namak: 'namak', salt: 'namak', chai: 'chai', tea: 'chai'
};

const FRACTIONS = {
  pao: 0.25, paav: 0.25, aadha: 0.5, adha: 0.5, half: 0.5, pauna: 0.75,
  ek: 1, one: 1, sawa: 1.25, dedh: 1.5, do: 2, two: 2, dhai: 2.5,
  teen: 3, three: 3, paanch: 5, five: 5
};

const STOP_WORDS = new Set([
  'ke', 'ka', 'ki', 'naam', 'pe', 'par', 'me', 'mein', 'ko', 'se',
  'likh', 'likho', 'do', 'dena', 'karo', 'kilo', 'kg', 'gram', 'liter',
  'litre', 'l', 'packet', 'hai', 'hua', 'kitna', 'total', 'rupees', 'rs'
]);

const round2 = (n) => Math.round(n * 100) / 100;
const titleCase = (s) => s.replace(/\b\w/g, (c) => c.toUpperCase());

function extractQuantity(text) {
  const lower = text.toLowerCase().replace(/\b(?:likh|kar|de)\s+do\b/g, ' ');
  const compound = lower.match(/\b(sawa|pauna)\s+(do|teen|paanch|two|three|five)\b/);
  if (compound) {
    const base = FRACTIONS[compound[2]];
    const delta = compound[1] === 'sawa' ? 0.25 : -0.25;
    return { qty: round2(base + delta), token: compound[0] };
  }
  const num = lower.match(/\b(\d+(?:\.\d+)?)\b/);
  for (const [word, val] of Object.entries(FRACTIONS)) {
    const m = lower.match(new RegExp(`\\b${word}\\b`));
    if (m && (word !== 'do' || !num)) return { qty: val, token: word };
  }
  return num ? { qty: Number(num[1]), token: num[1] } : { qty: 1, token: '' };
}

function extractItem(text, priceList = {}) {
  const tokens = text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
  for (const tok of tokens) {
    if (ITEM_ALIASES[tok]) return ITEM_ALIASES[tok];
    if (Object.hasOwn(priceList, tok)) return tok;
  }
  const unitIdx = tokens.findIndex((t) => /^(?:kilo|kg|liter|litre|l|packet)$/.test(t));
  if (unitIdx >= 0 && tokens[unitIdx + 1] && !STOP_WORDS.has(tokens[unitIdx + 1])) {
    return tokens[unitIdx + 1];
  }
  return null;
}

function findCustomerMatches(query, creditList = []) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const exact = creditList.filter((c) => c.name.toLowerCase() === q);
  if (exact.length === 1) return exact;
  return creditList.filter((c) => {
    const name = c.name.toLowerCase();
    return name.includes(q) || q.split(/\s+/).every((w) => name.includes(w));
  });
}

function extractCustomerQuery(text, item) {
  const keNaam = text.match(/^(.+?)\s+ke\s+naam\b/i);
  if (keNaam) return keNaam[1].trim();
  const kaTotal = text.match(/^(.+?)\s+ka\s+(?:total|hisab|balance)\b/i);
  if (kaTotal) return kaTotal[1].trim();
  const cleaned = text
    .toLowerCase()
    .replace(new RegExp(`\\b${item || ''}\\b`, 'g'), ' ')
    .split(/\s+/)
    .filter((w) => w && !STOP_WORDS.has(w) && !FRACTIONS[w] && !/^\d/.test(w));
  return cleaned.slice(0, 2).join(' ').trim();
}

function resolvePending(text, pending) {
  if (pending.type === 'ASK_DISAMBIGUATE') {
    const q = text.toLowerCase();
    const matches = pending.candidates.filter((c) => c.toLowerCase().includes(q));
    if (matches.length === 1) {
      const customer = matches[0];
      const { item, qty, unit, amount } = pending.entry;
      return { intent: 'ADD_CREDIT', customer, item, qty, unit, amount, tts: `Added ${amount} rupees for ${qty} kilo ${item} to ${customer}.` };
    }
    return { ...pending, intent: 'ASK_DISAMBIGUATE', tts: `Do you mean ${pending.candidates.join(' or ')}?` };
  }
  if (pending.type === 'ASK_PRICE') {
    const num = text.match(/\b(\d+(?:\.\d+)?)\b/);
    if (num && Number(num[1]) > 0) {
      const price = Number(num[1]);
      const { item, qty, unit } = pending.entry;
      const amount = round2(qty * price);
      return {
        intent: 'ADD_CREDIT', customer: pending.customer, item, qty, unit, amount,
        learnPrice: { item, price },
        tts: `Saved ${item} at ${price} rupees. Added ${amount} rupees for ${qty} kilo ${item} to ${pending.customer}.`
      };
    }
    return { ...pending, intent: 'ASK_PRICE', tts: `What is the kilo price for ${pending.entry.item}?` };
  }
  return null;
}

/** Parses Hinglish/Indian-English retail voice commands into structured ledger intents. */
export function parseCommand(rawTranscript, stateContext = {}) {
  const { creditList = [], priceList = {}, pendingAction = null, confidence = 1, noiseSimulated = false, bypassNoise = false, bypassWakeWord = false } = stateContext;
  if ((confidence < 0.6 || noiseSimulated) && !bypassNoise) {
    return { intent: 'LOW_CONFIDENCE', tts: 'Street noise was loud. Please say the name and item again.' };
  }
  const trimmed = String(rawTranscript || '').trim();
  const hasWakeWord = WAKE_RE.test(trimmed);
  const text = trimmed.replace(WAKE_RE, '').trim();
  if (!hasWakeWord && !pendingAction && !bypassWakeWord) return { intent: 'IGNORED', tts: '' };
  if (pendingAction) return resolvePending(text, pendingAction);

  if (/\b(undo|galat|wapas|cancel)\b/i.test(text)) {
    return { intent: 'UNDO', tts: 'Removed the last entry.' };
  }
  if (/\b(khatam|low\s*stock|order|stock|finished?)\b/i.test(text)) {
    const item = extractItem(text, priceList) || 'item';
    return { intent: 'ADD_STOCK', item: titleCase(item), tts: `Added ${item} to tomorrow stock list.` };
  }
  if (/\b(total|kitna|balance|hisab|owes?)\b/i.test(text)) {
    const q = extractCustomerQuery(text, null);
    const matches = findCustomerMatches(q, creditList);
    if (matches.length === 1) {
      return { intent: 'QUERY_BALANCE', customer: matches[0].name, balance: matches[0].balance, tts: `${matches[0].name} owes ${matches[0].balance} rupees in total.` };
    }
    if (matches.length > 1) {
      const candidates = matches.map((m) => m.name);
      return { intent: 'ASK_DISAMBIGUATE', type: 'ASK_DISAMBIGUATE', candidates, tts: `Do you mean ${candidates.join(' or ')}?` };
    }
    return { intent: 'UNKNOWN', tts: 'Customer not found in ledger.' };
  }

  const item = extractItem(text, priceList);
  const { qty } = extractQuantity(text);
  const unit = /\b(liter|litre|l)\b/i.test(text) ? 'L' : 'kg';
  const customerQuery = extractCustomerQuery(text, item);
  if (!item || !customerQuery) return { intent: 'UNKNOWN', tts: 'Please say the customer name and item again.' };

  const matches = findCustomerMatches(customerQuery, creditList);
  const customer = matches.length === 1 ? matches[0].name : titleCase(customerQuery);

  if (matches.length > 1) {
    const candidates = matches.map((m) => m.name);
    const unitPrice = priceList[item];
    const amount = unitPrice ? round2(qty * unitPrice) : null;
    return {
      intent: 'ASK_DISAMBIGUATE', type: 'ASK_DISAMBIGUATE', candidates,
      entry: { item, qty, unit, amount },
      tts: `Do you mean ${candidates.join(' or ')}?`
    };
  }
  if (!Object.hasOwn(priceList, item)) {
    return {
      intent: 'ASK_PRICE', type: 'ASK_PRICE', customer,
      entry: { item, qty, unit },
      tts: `What is the kilo price for ${item}?`
    };
  }
  const amount = round2(qty * priceList[item]);
  return {
    intent: 'ADD_CREDIT', customer, item, qty, unit, amount,
    tts: `Added ${amount} rupees for ${qty} kilo ${item} to ${customer}.`
  };
}
