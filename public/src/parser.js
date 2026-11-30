const WAKE_RE = /^(?:boro|b\s+oro|borrow|boron|bhalo)\b[\s,.:!?-]*/i;

const ITEM_ALIASES = {
  cheeni: 'chini', chini: 'chini', sugar: 'chini', aata: 'atta', atta: 'atta', flour: 'atta',
  chawal: 'chawal', rice: 'chawal', daal: 'dal', dal: 'dal', lentils: 'dal',
  tail: 'tel', tel: 'tel', oil: 'tel', namak: 'namak', salt: 'namak', chai: 'chai', tea: 'chai'
};

const FRACTIONS = {
  pao: 0.25, paav: 0.25, aadha: 0.5, adha: 0.5, half: 0.5, pauna: 0.75,
  ek: 1, one: 1, sawa: 1.25, dedh: 1.5, do: 2, two: 2, dhai: 2.5,
  teen: 3, three: 3, paanch: 5, five: 5,
  bees: 20, tees: 30, chalis: 40, pachas: 50, saath: 60, sattar: 70, assi: 80, nabbe: 90, sau: 100, hazar: 1000
};

const STOP_WORDS = new Set([
  'ke', 'ka', 'ki', 'naam', 'pe', 'par', 'me', 'mein', 'ko', 'se', 'for', 'to', 'of', 'the',
  'likh', 'likho', 'do', 'dena', 'karo', 'kilo', 'kg', 'gram', 'liter', 'litre', 'l',
  'packet', 'hai', 'hua', 'kitna', 'total', 'rupees', 'rs', 'transaction', 'undo', 'last',
  'rate', 'price', 'keemat', 'set', 'change', 'update', 'stock', 'add', 'need', 'buy', 'list'
]);

const round2 = (n) => Math.round(n * 100) / 100;
const titleCase = (s) => s.replace(/\b\w/g, (c) => c.toUpperCase());

function extractQuantity(text) {
  const lower = text.toLowerCase().replace(/\b(?:likh|kar|de)\s+do\b/g, ' ');
  const compound = lower.match(/\b(sawa|pauna)\s+(do|teen|paanch|two|three|five)\b/);
  if (compound) {
    const base = FRACTIONS[compound[2]];
    const delta = compound[1] === 'sawa' ? 0.25 : -0.25;
    return { qty: round2(base + delta), explicit: true };
  }
  const num = lower.match(/\b(\d+(?:\.\d+)?)\b/);
  for (const [word, val] of Object.entries(FRACTIONS)) {
    const m = lower.match(new RegExp(`\\b${word}\\b`));
    if (m && (word !== 'do' || !num)) return { qty: val, explicit: true };
  }
  return num ? { qty: Number(num[1]), explicit: true } : { qty: 1, explicit: false };
}

function extractItem(text, priceList = {}) {
  const tokens = text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
  for (const tok of tokens) {
    if (ITEM_ALIASES[tok]) return ITEM_ALIASES[tok];
    if (Object.hasOwn(priceList, tok)) return tok;
  }
  const unitIdx = tokens.findIndex((t) => /^(?:kilo|kg|liter|litre|l|packet)$/.test(t));
  if (unitIdx >= 0 && tokens[unitIdx + 1] && !STOP_WORDS.has(tokens[unitIdx + 1])) return tokens[unitIdx + 1];
  const stockMatch = text.match(/\b(?:stock|buy)\s+(?:this\s+)?([a-z]+)/i);
  if (stockMatch && !STOP_WORDS.has(stockMatch[1].toLowerCase())) return stockMatch[1].toLowerCase();
  const priceMatch = text.match(/\b(?:set|change|update)?\s*([a-z]+)\s+(?:ka\s+)?(?:rate|price|keemat)\b/i);
  if (priceMatch && !STOP_WORDS.has(priceMatch[1].toLowerCase())) return priceMatch[1].toLowerCase();
  return null;
}

function findCustomerMatches(query, creditList = []) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const exact = creditList.filter((c) => c.name.toLowerCase() === q);
  if (exact.length === 1) return exact;
  return creditList.filter((c) => c.name.toLowerCase().includes(q) || q.split(/\s+/).every((w) => c.name.toLowerCase().includes(w)));
}

function extractCustomerQuery(text, item) {
  const keNaam = text.match(/^(.+?)\s+ke\s+naam\b/i);
  if (keNaam) return keNaam[1].trim();
  const kaTotal = text.match(/^(.+?)\s+ka\s+(?:total|hisab|balance)\b/i);
  if (kaTotal) return kaTotal[1].trim();
  const forCust = text.match(/\b(?:for|of)\s+([a-z][a-z\s]{1,30})$/i);
  if (forCust) return forCust[1].trim();
  const cleaned = text.toLowerCase().replace(new RegExp(`\\b${item || ''}\\b`, 'g'), ' ').split(/\s+/)
    .filter((w) => w && !STOP_WORDS.has(w) && !FRACTIONS[w] && !/^\d/.test(w));
  return cleaned.slice(0, 2).join(' ').trim();
}

function extractPriceNumber(text) {
  const num = text.match(/\b(\d+(?:\.\d+)?)\b/);
  if (num) return Number(num[1]);
  const lower = text.toLowerCase();
  const sauCombo = lower.match(/\b(ek|do|teen|paanch|dedh|dhai)\s+sau\b/);
  if (sauCombo) return FRACTIONS[sauCombo[1]] * 100;
  for (const [w, v] of Object.entries(FRACTIONS)) {
    if (v >= 20 && new RegExp(`\\b${w}\\b`).test(lower)) return v;
  }
  return 0;
}

function resolvePending(text, pending) {
  if (pending.type === 'ASK_DISAMBIGUATE') {
    const matches = pending.candidates.filter((c) => c.toLowerCase().includes(text.toLowerCase()));
    if (matches.length === 1) {
      const { item, qty, unit, amount, isCash } = pending.entry;
      return isCash
        ? { intent: 'ADD_CASH_CREDIT', customer: matches[0], amount, isCash: true, unit: 'cash', tts: `Added ${amount} rupees cash to ${matches[0]}.` }
        : { intent: 'ADD_CREDIT', customer: matches[0], item, qty, unit, amount, tts: `Added ${amount} rupees for ${qty} ${unit} ${item} to ${matches[0]}.` };
    }
    return { ...pending, intent: 'ASK_DISAMBIGUATE', tts: `Do you mean ${pending.candidates.join(' or ')}?` };
  }
  if (pending.type === 'ASK_PRICE') {
    const price = extractPriceNumber(text);
    if (price > 0) {
      const { item, qty, unit } = pending.entry;
      const amount = round2(qty * price);
      return {
        intent: 'ADD_CREDIT', customer: pending.customer, item, qty, unit, amount,
        learnPrice: { item, price },
        tts: `Saved ${item} at ${price} rupees. Added ${amount} rupees for ${qty} ${unit} ${item} to ${pending.customer}.`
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
  if (/^(?:added|do you mean|saved|updated|removed|undid)\b/i.test(trimmed)) return { intent: 'IGNORED', tts: '' };
  const hasWakeWord = WAKE_RE.test(trimmed);
  const text = trimmed.replace(WAKE_RE, '').trim();
  if (!hasWakeWord && !pendingAction && !bypassWakeWord) return { intent: 'IGNORED', tts: '' };
  if (pendingAction) return resolvePending(text, pendingAction);

  if (/\b(undo|galat|wapas|cancel)\b/i.test(text)) {
    const q = extractCustomerQuery(text, null);
    const matches = q ? findCustomerMatches(q, creditList) : [];
    if (matches.length === 1) return { intent: 'UNDO_CUSTOMER', customer: matches[0].name, tts: `Undid last transaction for ${matches[0].name}.` };
    if (matches.length > 1) {
      const candidates = matches.map((m) => m.name);
      return { intent: 'ASK_DISAMBIGUATE', type: 'ASK_DISAMBIGUATE', candidates, tts: `Do you mean ${candidates.join(' or ')}?` };
    }
    return { intent: 'UNDO', tts: 'Removed the last entry.' };
  }

  if (/\b(rate|price|keemat)\b/i.test(text) && !/\b(likh|naam|pe)\b/i.test(text)) {
    const item = extractItem(text, priceList);
    const num = text.match(/\b(\d+(?:\.\d+)?)\b/);
    if (item && num && Number(num[1]) > 0) {
      const price = Number(num[1]);
      return { intent: 'SET_PRICE', item, price, tts: `Updated ${item} price to ${price} rupees.` };
    }
  }

  if (/\b(khatam|low\s*stock|order|stock|to-?buy|need\s+to\s+stock|finished?)\b/i.test(text)) {
    const item = extractItem(text, priceList) || 'item';
    const { qty, explicit } = extractQuantity(text);
    const unit = /\b(liter|litre|l)\b/i.test(text) ? 'L' : 'kg';
    return {
      intent: 'ADD_STOCK', item: titleCase(item), qty: explicit ? qty : null, unit: explicit ? unit : '',
      tts: explicit ? `Added ${qty} ${unit} ${item} to to-buy list.` : `Added ${item} to to-buy list.`
    };
  }

  if (/\b(total|kitna|balance|hisab|owes?)\b/i.test(text)) {
    const matches = findCustomerMatches(extractCustomerQuery(text, null), creditList);
    if (matches.length === 1) return { intent: 'QUERY_BALANCE', customer: matches[0].name, balance: matches[0].balance, tts: `${matches[0].name} owes ${matches[0].balance} rupees in total.` };
    if (matches.length > 1) {
      const candidates = matches.map((m) => m.name);
      return { intent: 'ASK_DISAMBIGUATE', type: 'ASK_DISAMBIGUATE', candidates, tts: `Do you mean ${candidates.join(' or ')}?` };
    }
    return { intent: 'UNKNOWN', tts: 'Customer not found in ledger.' };
  }

  const cashMatch = text.match(/\b(\d+(?:\.\d+)?)\s*(?:rupees?|rs|cash|udhaar|udhar)\b/i);
  if (cashMatch && !/\b(kilo|kg|liter|litre|packet)\b/i.test(text)) {
    const amount = Number(cashMatch[1]);
    const cq = extractCustomerQuery(text.replace(cashMatch[0], ''), null);
    if (cq && amount > 0) {
      const matches = findCustomerMatches(cq, creditList);
      const customer = matches.length === 1 ? matches[0].name : titleCase(cq);
      return { intent: 'ADD_CASH_CREDIT', customer, amount, isCash: true, unit: 'cash', tts: `Added ${amount} rupees cash to ${customer}.` };
    }
  }

  const item = extractItem(text, priceList);
  let { qty } = extractQuantity(text);
  let unit = 'kg';
  if (/\b(?:gram|grams|gm|g)\b/i.test(text) || /\d+\s*g\b/i.test(text)) { qty = round2(qty / 1000); unit = 'kg'; }
  else if (/\b(?:ml|milliliter)\b/i.test(text) || /\d+\s*ml\b/i.test(text)) { qty = round2(qty / 1000); unit = 'L'; }
  else if (/\b(liter|litre|l)\b/i.test(text)) unit = 'L';
  const customerQuery = extractCustomerQuery(text, item);
  if (!item || !customerQuery) return { intent: 'UNKNOWN', tts: '' };

  const matches = findCustomerMatches(customerQuery, creditList);
  const customer = matches.length === 1 ? matches[0].name : titleCase(customerQuery);
  if (matches.length > 1) {
    const candidates = matches.map((m) => m.name);
    const amount = priceList[item] ? round2(qty * priceList[item]) : null;
    return { intent: 'ASK_DISAMBIGUATE', type: 'ASK_DISAMBIGUATE', candidates, entry: { item, qty, unit, amount }, tts: `Do you mean ${candidates.join(' or ')}?` };
  }
  if (!Object.hasOwn(priceList, item)) {
    return { intent: 'ASK_PRICE', type: 'ASK_PRICE', customer, entry: { item, qty, unit }, tts: `What is the kilo price for ${item}?` };
  }
  const amount = round2(qty * priceList[item]);
  return { intent: 'ADD_CREDIT', customer, item, qty, unit, amount, tts: `Added ${amount} rupees for ${qty} kilo ${item} to ${customer}.` };
}
