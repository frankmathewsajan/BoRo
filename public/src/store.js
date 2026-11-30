const STORAGE_KEY = 'boro_ledger_state_v2';
const NON_PRODUCT_WORDS = new Set(['cash', 'money', 'rupees', 'rupee', 'rs', 'udhaar', 'udhar', 'amount', 'paisa']);

const INITIAL_STATE = {
  creditList: [],
  priceList: {},
  stockList: [],
  txLog: []
};

const clone = (obj) => JSON.parse(JSON.stringify(obj));
const formatNow = () => new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });

function createMemoryStorage() {
  const map = new Map();
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)) };
}

/** Creates a clean-slate BoRo ledger store backed by localStorage or an in-memory fallback. */
export function createStore(storageBackend) {
  const storage = storageBackend || globalThis.localStorage || createMemoryStorage();
  let state = loadState();
  let undoSnapshot = null;

  function loadState() {
    try {
      const raw = storage.getItem(STORAGE_KEY);
      if (raw) return { creditList: [], priceList: {}, stockList: [], txLog: [], ...JSON.parse(raw) };
    } catch {
      // Fallback to clean state on corrupt or restricted storage.
    }
    const seeded = clone(INITIAL_STATE);
    persist(seeded);
    return seeded;
  }

  function persist(nextState) {
    try { storage.setItem(STORAGE_KEY, JSON.stringify(nextState)); } catch { /* ignore */ }
  }

  function commit(mutator) {
    undoSnapshot = clone(state);
    mutator(state);
    persist(state);
    return clone(state);
  }

  function clearAllData() {
    undoSnapshot = null;
    state = clone(INITIAL_STATE);
    persist(state);
    return clone(state);
  }

  return {
    getState: () => clone(state),
    canUndo: () => Boolean(undoSnapshot),

    addCredit({ customer, item = 'cash', qty = null, unit = 'kg', amount, isCash = false }) {
      const cleanName = customer.trim();
      const cashEntry = Boolean(isCash || unit === 'cash' || NON_PRODUCT_WORDS.has(String(item).toLowerCase()));
      const finalUnit = cashEntry ? 'cash' : (unit || 'kg');
      const finalQty = cashEntry ? null : qty;
      const finalItem = cashEntry ? 'cash' : item;
      return commit((draft) => {
        let entry = draft.creditList.find((c) => c.name.toLowerCase() === cleanName.toLowerCase());
        if (!entry) {
          entry = { name: cleanName, balance: 0, history: [] };
          draft.creditList.unshift(entry);
        }
        const time = formatNow();
        entry.balance = Math.round((entry.balance + amount) * 100) / 100;
        entry.history.unshift({ item: finalItem, qty: finalQty, unit: finalUnit, amount, time });
        draft.txLog.unshift({ type: 'ADD_CREDIT', customer: entry.name, item: finalItem, qty: finalQty, unit: finalUnit, amount, time });
      });
    },

    addStock(item, qty = null, unit = '') {
      const label = item.charAt(0).toUpperCase() + item.slice(1).toLowerCase();
      return commit((draft) => {
        const existing = draft.stockList.find((s) => s.item.toLowerCase() === label.toLowerCase());
        if (existing) {
          if (qty) { existing.qty = qty; existing.unit = unit; }
          existing.addedAt = formatNow();
        } else {
          draft.stockList.unshift({ item: label, qty, unit, status: 'To Buy', addedAt: formatNow() });
        }
      });
    },

    setItemPrice(item, price) {
      const key = item.trim().toLowerCase();
      if (!key || NON_PRODUCT_WORDS.has(key) || !(Number(price) > 0)) return clone(state);
      return commit((draft) => { draft.priceList[key] = Number(price); });
    },

    getBalance(customer) {
      const q = customer.trim().toLowerCase();
      return state.creditList.find((c) => c.name.toLowerCase() === q) || null;
    },

    undoCustomer(customerQuery) {
      const q = customerQuery.trim().toLowerCase();
      const target = state.creditList.find((c) => c.name.toLowerCase().includes(q));
      if (!target || !target.history.length) return null;
      let result = null;
      commit((draft) => {
        const entry = draft.creditList.find((c) => c.name === target.name);
        const txIdx = draft.txLog.findIndex((t) => t.customer === entry.name);
        const removed = txIdx >= 0 ? draft.txLog.splice(txIdx, 1)[0] : entry.history[0];
        const hIdx = entry.history.findIndex((h) => h.item === removed.item && h.amount === removed.amount);
        if (hIdx >= 0) entry.history.splice(hIdx, 1);
        entry.balance = Math.max(0, Math.round((entry.balance - removed.amount) * 100) / 100);
        if (entry.balance === 0 && entry.history.length === 0) {
          draft.creditList = draft.creditList.filter((c) => c.name !== entry.name);
        }
        result = { customer: entry.name, amount: removed.amount, item: removed.item };
      });
      return result;
    },

    undoLast() {
      if (!undoSnapshot) return false;
      state = clone(undoSnapshot);
      undoSnapshot = null;
      persist(state);
      return true;
    },

    clearAllData,
    resetDemoData: clearAllData
  };
}
