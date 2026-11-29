// Offline mutation queue with client-generated op_id and client_at (Task 8).
// Portable ES module: runs in browser (localStorage) and Node 24+ (injected storage).

export const QUEUE_KEY = 'tt-offline-queue-v1';

function makeOpId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return 'op-' + crypto.randomUUID();
  }
  return 'op-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

function defaultStorage() {
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  const mem = new Map();
  return {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  };
}

export function createQueue(storage = defaultStorage()) {
  let flushing = false;

  function readList() {
    try {
      const raw = storage.getItem(QUEUE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function writeList(items) {
    storage.setItem(QUEUE_KEY, JSON.stringify(items));
  }

  function enqueue(action, payload = {}) {
    const op_id = payload.op_id || makeOpId();
    const client_at = payload.client_at || new Date().toISOString();
    const list = readList();
    list.push({
      op_id,
      action,
      payload: { ...payload, op_id, client_at },
      client_at,
    });
    writeList(list);
    return op_id;
  }

  async function flush(send) {
    if (flushing) return [];
    flushing = true;
    const processed = [];
    try {
      while (true) {
        const current = readList();
        if (current.length === 0) break;
        const head = current[0];
        let response;
        try {
          response = await send(head);
        } catch {
          // Network/transport failure: keep head and remaining items in queue for next retry
          break;
        }
        // status 0 = api.js could not reach the server (same as a thrown network error)
        if (response && response.status === 0) break;
        // Any server answer (200 ok OR 4xx business error) removes the item from the queue
        const after = readList().filter((item) => item.op_id !== head.op_id);
        writeList(after);
        processed.push({
          op_id: head.op_id,
          action: head.action,
          ok: Boolean(response && response.ok),
          status: response?.status ?? 200,
          body: response?.body ?? response,
        });
      }
      return processed;
    } finally {
      flushing = false;
    }
  }

  return {
    enqueue,
    flush,
    list: readList,
    clear: () => writeList([]),
  };
}

const sharedQueue = createQueue();
export const enqueue = (action, payload) => sharedQueue.enqueue(action, payload);
export const flush = (send) => sharedQueue.flush(send);
export const listQueued = () => sharedQueue.list();
