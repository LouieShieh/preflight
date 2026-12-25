// The connection to the helper program. Chrome starts it on the first request and ends it when the port closes.

const HOST = 'com.preflight.helper';
const SLOW = /^(claude|letter)\./;

let port = null, next = 1;
const waiting = new Map();

function connect() {
  port = chrome.runtime.connectNative(HOST);
  port.onMessage.addListener(({ id, result, error }) => {
    const entry = waiting.get(id);
    if (!entry) return;
    waiting.delete(id);
    clearTimeout(entry.timer);
    error ? entry.reject(Object.assign(new Error(error.message), { code: error.code })) : entry.resolve(result);
  });
  port.onDisconnect.addListener(() => {
    const reason = chrome.runtime.lastError?.message ?? '';
    const missing = /not found|forbidden/i.test(reason);
    port = null;
    for (const { reject, timer } of waiting.values()) {
      clearTimeout(timer);
      reject(Object.assign(new Error(missing ? 'The Preflight helper is not installed for this browser.' : `The Preflight helper stopped. ${reason}`.trim()), { code: missing ? 'no_helper' : 'helper_stopped' }));
    }
    waiting.clear();
  });
}

export function call(method, params = {}) {
  if (!port) connect();
  return new Promise((resolve, reject) => {
    const id = next++;
    const timer = setTimeout(() => {
      waiting.delete(id);
      reject(Object.assign(new Error('The Preflight helper did not answer in time.'), { code: 'timeout' }));
    }, SLOW.test(method) ? 600_000 : 30_000);
    waiting.set(id, { resolve, reject, timer });
    port.postMessage({ id, method, params });
  });
}

/** One question without leaving the helper running afterwards. */
export async function askOnce(method, params = {}) {
  if (port) return call(method, params);
  const { result, error } = await chrome.runtime.sendNativeMessage(HOST, { id: 0, method, params });
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
  return result;
}
