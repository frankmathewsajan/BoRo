const STORAGE_KEY = 'boro_ledger_state_v1';

const INITIAL_STATE = {
  creditList: [
    { name: 'Chhote Ramesh', balance: 365, history: [{ item: 'chini', qty: 1, unit: 'kg', amount: 44, time: '10:15 AM' }] },
    { name: 'Ramesh Sharma', balance: 180, history: [{ item: 'chawal', qty: 3, unit: 'kg', amount: 180, time: 'Yesterday' }] },
    { name: 'Suresh Verma', balance: 520, history: [{ item: 'tel', qty: 2, unit: 'L', amount: 280, time: 'Yesterday' }] }
  ],
  priceList: { chini: 44, atta: 40, chawal: 60, dal: 130, tel: 140, namak: 25, chai: 260 },
  stockList: [{ item: 'Dal', status: 'Low Stock', addedAt: '09:30 AM' }]
};

const clone = (obj) => JSON.parse(JSON.stringify(obj));
const formatNow = () => new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });

function createMemoryStorage() {
  const map = new Map();
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)) };
}

/** Creates a BoRo ledger store backed by localStorage or an in-memory fallback. */
export function createStore(storageBackend) {
  const storage = storageBackend || globalThis.localStorage || createMemoryStorage();
  let state = loadState();
  let undoSnapshot = null;

  function loadState() {
    try {
      const raw = storage.getItem(STORAGE_KEY);
      if (raw) return JSON.parse(raw);
    } catch {
      // Fallback to seeded demo state on corrupt or restricted storage.
    }
    const seeded = clone(INITIAL_STATE);
    persist(seeded);
    return seeded;
  }

  function persist(nextState) {
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(nextState));
    } catch {
      // Ignore storage quota errors in restricted environments.
    }
  }

  function commit(mutator) {
    undoSnapshot = clone(state);
    mutator(state);
    persist(state);
    return clone(state);
  }

  return {
    getState: () => clone(state),
    canUndo: () => Boolean(undoSnapshot),

    addCredit({ customer, item, qty, unit = 'kg', amount }) {
      const cleanName = customer.trim();
      return commit((draft) => {
        let entry = draft.creditList.find(
          (c) => c.name.toLowerCase() === cleanName.toLowerCase()
        );
        if (!entry) {
          entry = { name: cleanName, balance: 0, history: [] };
          draft.creditList.unshift(entry);
        }
        entry.balance = Math.round((entry.balance + amount) * 100) / 100;
        entry.history.unshift({ item, qty, unit, amount, time: formatNow() });
      });
    },

    addStock(item) {
      const label = item.charAt(0).toUpperCase() + item.slice(1).toLowerCase();
      return commit((draft) => {
        const exists = draft.stockList.some(
          (s) => s.item.toLowerCase() === label.toLowerCase()
        );
        if (!exists) {
          draft.stockList.unshift({ item: label, status: 'Low Stock', addedAt: formatNow() });
        }
      });
    },

    setItemPrice(item, price) {
      const key = item.trim().toLowerCase();
      return commit((draft) => {
        draft.priceList[key] = Number(price);
      });
    },

    getBalance(customer) {
      const q = customer.trim().toLowerCase();
      return state.creditList.find((c) => c.name.toLowerCase() === q) || null;
    },

    undoLast() {
      if (!undoSnapshot) return false;
      state = clone(undoSnapshot);
      undoSnapshot = null;
      persist(state);
      return true;
    },

    resetDemoData() {
      undoSnapshot = null;
      state = clone(INITIAL_STATE);
      persist(state);
      return clone(state);
    }
  };
}
