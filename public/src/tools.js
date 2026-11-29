/** Canonical Gemini functionDeclarations and shared client-side tool executor. */
export const TOOL_DEFINITIONS = [
  {
    name: 'add_credit',
    description: 'Add a credit (udhaar) entry for a customer. Use known price from priceList or ask_price if unknown.',
    parameters: {
      type: 'OBJECT',
      properties: {
        customer: { type: 'STRING', description: 'Customer full name' },
        item: { type: 'STRING', description: 'Item name in lowercase (e.g. chini, atta, dal, rice)' },
        qty: { type: 'NUMBER', description: 'Quantity (supports fractions like 0.25, 0.5, 1.25)' },
        unit: { type: 'STRING', description: 'Unit such as kg, L, or packet' },
        pricePerUnit: { type: 'NUMBER', description: 'Unit price in INR if known or spoken' }
      },
      required: ['customer', 'item', 'qty']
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
    description: 'Set or update the unit price (INR/kg or unit) of an item.',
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
    description: 'Undo the most recent credit transaction for a specific named customer (even if several transactions ago).',
    parameters: {
      type: 'OBJECT',
      properties: { customer: { type: 'STRING', description: 'Customer name whose last transaction should be undone' } },
      required: ['customer']
    }
  },
  {
    name: 'undo_last',
    description: 'Undo the very last action when no specific customer is named.',
    parameters: { type: 'OBJECT', properties: {} }
  }
];

const round2 = (n) => Math.round(n * 100) / 100;

/** Executes a structured tool call against the BoRo store and returns UI/TTS outcome. */
export function executeToolCall(name, args = {}, store) {
  const state = store.getState();
  if (name === 'add_credit') {
    const item = String(args.item || '').trim().toLowerCase();
    const qty = Number(args.qty) || 1;
    const unit = args.unit || 'kg';
    const knownPrice = args.pricePerUnit ? Number(args.pricePerUnit) : state.priceList[item];
    if (!knownPrice) {
      return {
        pending: { type: 'ASK_PRICE', intent: 'ASK_PRICE', customer: args.customer, entry: { item, qty, unit } },
        tts: `What is the kilo price for ${item}?`
      };
    }
    if (args.pricePerUnit) store.setItemPrice(item, knownPrice);
    const amount = round2(qty * knownPrice);
    store.addCredit({ customer: args.customer, item, qty, unit, amount });
    return {
      pulseCustomer: args.customer,
      toast: { msg: `Added ₹${amount} for ${args.customer}`, tab: 'credit' },
      tts: `Added ${amount} rupees for ${qty} ${unit} ${item} to ${args.customer}.`
    };
  }
  if (name === 'add_stock') {
    store.addStock(args.item, args.qty || null, args.unit || '');
    return {
      toast: { msg: `Added ${args.item} to To-Buy list`, tab: 'stock' },
      tts: `Added ${args.item} to to-buy list.`
    };
  }
  if (name === 'set_item_price') {
    store.setItemPrice(args.item, args.price);
    return {
      toast: { msg: `Set ${args.item} rate to ₹${args.price}/kg`, tab: 'stock' },
      tts: `Updated ${args.item} price to ${args.price} rupees.`
    };
  }
  if (name === 'query_balance') {
    const c = store.getBalance(args.customer);
    const msg = c ? `${c.name} owes ${c.balance} rupees.` : `${args.customer} has no balance.`;
    return { toast: { msg, tab: 'credit' }, tts: msg };
  }
  if (name === 'undo_customer') {
    const u = store.undoCustomer(args.customer);
    const msg = u ? `Undid ₹${u.amount} for ${u.customer}` : `No entry found for ${args.customer}`;
    return { toast: { msg, tab: 'credit' }, tts: msg };
  }
  if (name === 'undo_last') {
    store.undoLast();
    return { toast: { msg: 'Undid last action', tab: 'credit' }, tts: 'Removed the last entry.' };
  }
  return { tts: '' };
}
