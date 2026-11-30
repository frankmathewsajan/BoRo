/** Canonical Gemini functionDeclarations and shared client-side tool executor with FIFO queue. */
export const TOOL_DEFINITIONS = [
  {
    name: 'add_credit',
    description: 'Add a grocery item credit entry for a customer. NEVER guess pricePerUnit if not spoken or in priceList.',
    parameters: {
      type: 'OBJECT',
      properties: {
        customer: { type: 'STRING', description: 'Customer name' },
        item: { type: 'STRING', description: 'Grocery item name in lowercase (never "cash")' },
        qty: { type: 'NUMBER', description: 'Quantity (e.g. 0.5, 1.25, 500)' },
        unit: { type: 'STRING', description: 'Unit such as kg, L, or packet' },
        pricePerUnit: { type: 'NUMBER', description: 'Unit price ONLY if explicitly spoken by user' }
      },
      required: ['customer', 'item', 'qty']
    }
  },
  {
    name: 'add_cash_credit',
    description: 'Add a direct cash/rupee credit (udhaar) without any grocery item or weight.',
    parameters: {
      type: 'OBJECT',
      properties: {
        customer: { type: 'STRING', description: 'Customer name' },
        amount: { type: 'NUMBER', description: 'Cash amount in INR' }
      },
      required: ['customer', 'amount']
    }
  },
  {
    name: 'add_stock',
    description: 'Add a low-stock or to-buy item to tomorrow restock list.',
    parameters: {
      type: 'OBJECT',
      properties: {
        item: { type: 'STRING', description: 'Item name to restock' },
        qty: { type: 'NUMBER', description: 'Optional quantity to buy' },
        unit: { type: 'STRING', description: 'Optional unit (kg, L, packet)' }
      },
      required: ['item']
    }
  },
  {
    name: 'set_item_price',
    description: 'Set unit price (INR/kg) of a grocery item, or answer a pending price question.',
    parameters: {
      type: 'OBJECT',
      properties: {
        item: { type: 'STRING', description: 'Item name in lowercase' },
        price: { type: 'NUMBER', description: 'Price in INR' }
      },
      required: ['item', 'price']
    }
  },
  {
    name: 'resolve_clarification',
    description: 'Provide the missing price, customer, or quantity for the currently pending question.',
    parameters: {
      type: 'OBJECT',
      properties: {
        price: { type: 'NUMBER', description: 'Unit price in INR if clarifying price' },
        customer: { type: 'STRING', description: 'Customer name if clarifying customer' },
        qty: { type: 'NUMBER', description: 'Quantity if clarifying quantity' }
      }
    }
  },
  {
    name: 'query_balance',
    description: 'Check total credit balance owed by a customer.',
    parameters: {
      type: 'OBJECT',
      properties: { customer: { type: 'STRING', description: 'Customer name' } },
      required: ['customer']
    }
  },
  {
    name: 'undo_customer',
    description: 'Undo the most recent credit transaction for a specific named customer.',
    parameters: {
      type: 'OBJECT',
      properties: { customer: { type: 'STRING', description: 'Customer name' } },
      required: ['customer']
    }
  },
  {
    name: 'undo_last',
    description: 'Undo the very last action when no specific customer is named.',
    parameters: { type: 'OBJECT', properties: {} }
  }
];

const NON_ITEMS = new Set(['cash', 'money', 'rupees', 'rupee', 'rs', 'udhaar', 'udhar', 'amount']);
const round2 = (n) => Math.round(n * 100) / 100;

function findMatches(query, creditList) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [];
  const exact = creditList.filter((c) => c.name.toLowerCase() === q);
  if (exact.length === 1) return exact;
  return creditList.filter((c) => c.name.toLowerCase().includes(q) || q.split(/\s+/).every((w) => c.name.toLowerCase().includes(w)));
}

function drainPendingPrice(item, price, store, pendingQueue) {
  const idx = pendingQueue.findIndex((p) => p.type === 'ASK_PRICE' && p.entry.item === item);
  if (idx < 0) return null;
  const [pending] = pendingQueue.splice(idx, 1);
  const { qty, unit } = pending.entry;
  const amount = round2(qty * price);
  store.addCredit({ customer: pending.customer, item, qty, unit, amount });
  return {
    pulseCustomer: pending.customer,
    summary: `${pending.customer} · +₹${amount} (${qty} ${unit} ${item})`,
    toast: { msg: `Saved ${item} ₹${price} & added ₹${amount} to ${pending.customer}`, tab: 'credit' },
    tts: `Saved ${item} at ${price} rupees and added ${amount} rupees for ${qty} ${unit} ${item} to ${pending.customer}.`
  };
}

/** Executes a structured tool call against store + FIFO pendingQueue and returns UI/TTS outcome. */
export function executeToolCall(name, args = {}, store, pendingQueue = []) {
  const state = store.getState();

  if (name === 'add_cash_credit') {
    const amount = Number(args.amount);
    if (!args.customer || !(amount > 0)) return { tts: 'Please say the customer name and cash amount.' };
    const matches = findMatches(args.customer, state.creditList);
    if (matches.length > 1) {
      const candidates = matches.map((m) => m.name);
      const pending = { type: 'ASK_DISAMBIGUATE', intent: 'ASK_DISAMBIGUATE', candidates, entry: { item: 'cash', qty: null, unit: 'cash', amount, isCash: true }, tts: `Do you mean ${candidates.join(' or ')}?` };
      pendingQueue.push(pending);
      return { pending, summary: `Clarify: ${candidates.join(' or ')}?`, tts: pending.tts };
    }
    const customer = matches.length === 1 ? matches[0].name : args.customer;
    store.addCredit({ customer, amount, isCash: true });
    return {
      pulseCustomer: customer,
      summary: `${customer} · +₹${amount} cash`,
      toast: { msg: `Added ₹${amount} cash for ${customer}`, tab: 'credit' },
      tts: `Added ${amount} rupees cash to ${customer}.`
    };
  }

  if (name === 'add_credit') {
    const item = String(args.item || '').trim().toLowerCase();
    let qty = Number(args.qty) || 1;
    let unit = args.unit || 'kg';
    if (/^(?:g|gm|gram|grams)$/i.test(unit)) { qty = round2(qty / 1000); unit = 'kg'; }
    else if (/^(?:ml|milliliter)$/i.test(unit)) { qty = round2(qty / 1000); unit = 'L'; }
    if (NON_ITEMS.has(item)) {
      const cashAmt = Number(args.pricePerUnit) || qty;
      return executeToolCall('add_cash_credit', { customer: args.customer, amount: cashAmt }, store, pendingQueue);
    }
    const matches = findMatches(args.customer, state.creditList);
    const knownPrice = args.pricePerUnit ? Number(args.pricePerUnit) : state.priceList[item];
    if (matches.length > 1) {
      const candidates = matches.map((m) => m.name);
      const amount = knownPrice ? round2(qty * knownPrice) : null;
      const pending = { type: 'ASK_DISAMBIGUATE', intent: 'ASK_DISAMBIGUATE', candidates, entry: { item, qty, unit, amount }, tts: `Do you mean ${candidates.join(' or ')}?` };
      pendingQueue.push(pending);
      return { pending, summary: `Clarify: ${candidates.join(' or ')}?`, tts: pending.tts };
    }
    const customer = matches.length === 1 ? matches[0].name : args.customer;
    if (!knownPrice) {
      const pending = { type: 'ASK_PRICE', intent: 'ASK_PRICE', customer, entry: { item, qty, unit } };
      pendingQueue.push(pending);
      return {
        pending,
        summary: `Need price: ${qty} ${unit} ${item} for ${customer}`,
        tts: `What is the per ${unit} price for ${item}?`
      };
    }
    if (args.pricePerUnit) store.setItemPrice(item, knownPrice);
    const amount = round2(qty * knownPrice);
    store.addCredit({ customer, item, qty, unit, amount });
    return {
      pulseCustomer: customer,
      summary: `${customer} · +₹${amount} (${qty} ${unit} ${item})`,
      toast: { msg: `Added ₹${amount} for ${customer}`, tab: 'credit' },
      tts: `Added ${amount} rupees for ${qty} ${unit} ${item} to ${customer}.`
    };
  }

  if (name === 'set_item_price' || name === 'resolve_clarification') {
    const pending = pendingQueue[0];
    if (args.customer && pending?.type === 'ASK_DISAMBIGUATE') {
      const m = pending.candidates.filter((c) => c.toLowerCase().includes(args.customer.toLowerCase()));
      if (m.length === 1) {
        pendingQueue.shift();
        const e = pending.entry;
        return e.isCash
          ? executeToolCall('add_cash_credit', { customer: m[0], amount: e.amount }, store, pendingQueue)
          : executeToolCall('add_credit', { customer: m[0], item: e.item, qty: e.qty, unit: e.unit }, store, pendingQueue);
      }
    }
    const price = Number(args.price);
    const targetItem = String(args.item || pending?.entry?.item || '').trim().toLowerCase();
    if (targetItem && price > 0) {
      store.setItemPrice(targetItem, price);
      const drained = drainPendingPrice(targetItem, price, store, pendingQueue);
      if (drained) return drained;
      return {
        summary: `Rate: ${targetItem} ₹${price}/kg`,
        toast: { msg: `Set ${targetItem} rate to ₹${price}/kg`, tab: 'stock' },
        tts: `Updated ${targetItem} price to ${price} rupees.`
      };
    }
    return { tts: '' };
  }

  if (name === 'add_stock') {
    store.addStock(args.item, args.qty || null, args.unit || '');
    return { summary: `To-Buy: ${args.item}`, toast: { msg: `Added ${args.item} to To-Buy list`, tab: 'stock' }, tts: `Added ${args.item} to to-buy list.` };
  }
  if (name === 'query_balance') {
    const c = store.getBalance(args.customer);
    const msg = c ? `${c.name} owes ${c.balance} rupees.` : `${args.customer} has no balance.`;
    return { summary: msg, toast: { msg, tab: 'credit' }, tts: msg };
  }
  if (name === 'undo_customer') {
    const u = store.undoCustomer(args.customer);
    const msg = u ? `Undid ₹${u.amount} for ${u.customer}` : `No entry found for ${args.customer}`;
    return { summary: msg, toast: { msg, tab: 'credit' }, tts: msg };
  }
  if (name === 'undo_last') {
    store.undoLast();
    return { summary: 'Undid last action', toast: { msg: 'Undid last action', tab: 'credit' }, tts: 'Removed the last entry.' };
  }
  return { tts: '' };
}
