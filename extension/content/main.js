// Runs in every frame of a supported page. Does nothing until the user starts a run from the side panel.

import { noticeTyping } from './guard.js';
import { scan } from './scan.js';
import { pageKind } from './steps.js';
import { Engine } from './engine.js';

let engine = null;
const loaded = Date.now();

export class HelperError extends Error {
  constructor({ code, message }) { super(message); this.code = code; }
}

async function send(message) {
  const reply = await chrome.runtime.sendMessage(message);
  if (reply?.error) throw new HelperError(reply.error);
  return reply?.result;
}

/** Reports in quick succession are sent as one, except when the page may be gone in a moment. */
function reporter() {
  let waiting = null, timer;
  const flush = () => { clearTimeout(timer); const patch = waiting; waiting = null; return send({ type: 'report', patch }); };
  return patch => {
    const first = !waiting;
    waiting = { ...waiting, ...patch };
    if (patch.phase === 'submitting' || patch.leaving) flush().catch(() => {});
    else if (first) timer = setTimeout(() => flush().catch(() => engine?.stop()), 60);
  };
}

const commands = {
  probe() {
    const fields = scan();
    return { fields: fields.length, kind: pageKind(fields), url: location.href, running: !!engine && !engine.stopped };
  },
  start({ saved, resuming }) {
    // Start pressed while the page was still loading: the run it began and the one to be resumed are the same
    if (resuming && engine && !engine.stopped) return;
    engine?.stop();
    engine = new Engine({ saved, late: Date.now() - loaded < 1500, report: reporter(), call: (method, params = {}) => send({ type: 'call', method, params }) });
    engine.start().catch(error => send({ type: 'report', patch: { phase: 'needs_you', message: `Preflight stopped: ${error.message}`, problem: error.code ?? 'error' } }));
  },
  stop() { engine?.stop(); engine = null; },
  continue() { engine?.continue(); },
  put: params => engine?.put(params),
  rewrite: params => engine?.rewrite(params),
  revise: params => engine?.reviseLetter(params),
  show: params => engine?.show(params),
};

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  const command = Object.hasOwn(commands, message.command) ? commands[message.command] : null;
  if (!command || sender.id !== chrome.runtime.id) return false;
  Promise.resolve().then(() => command(message.params ?? {})).then(result => reply({ result }), error => reply({ error: { code: error.code ?? 'error', message: error.message } }));
  return true;
});

noticeTyping();
send({ type: 'ready' }).catch(() => {});
