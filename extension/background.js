// Connects the three parts: pages (content scripts), the side panel and settings, and the helper program.
//
// A page can only use the few helper methods below, only while the user has a run going in that tab, and it only ever gets
// the password of the site it is on.

import { askOnce, call } from './helper.js';
import { busy, reload, restore } from './update.js';

const FOR_PAGES = new Set(['profile.get', 'answers.find', 'answers.save', 'claude.answer', 'letter.write', 'file.read', 'application.record', 'application.before']);
const FOR_PAGES_OWN_SITE = new Set(['account.find', 'account.known', 'account.guess', 'account.refuse', 'account.refused', 'account.create', 'account.sent', 'account.confirm', 'account.delete']);
const OWN = chrome.runtime.getURL('');

// --- One run per tab, kept in memory-only storage so it survives page loads and worker restarts -------------------------------------------

const name = tabId => `run:${tabId}`;
const restored = restore().then(runs => { for (const { tabId, phase, active } of runs) { badge(tabId, phase); if (active) inject(tabId); } }).catch(() => {});
const read = async tabId => { await restored; return (await chrome.storage.session.get(name(tabId)))[name(tabId)] ?? null; };
let queue = Promise.resolve();

/** Changes run one after the other, so two quick reports can't overwrite each other. */
function change(tabId, update) {
  const result = queue.then(async () => {
    const run = await read(tabId);
    const changed = update(run);
    if (changed === null) await chrome.storage.session.remove(name(tabId));
    else if (changed) await chrome.storage.session.set({ [name(tabId)]: changed });
    if (changed !== undefined) badge(tabId, changed?.phase);
    return changed;
  });
  queue = result.catch(() => {});
  return result;
}

/** The toolbar button shows which tabs wait for the user. */
const BADGES = { needs_you: ['!', '#b45309'], ready: ['✓', '#15803d'], done: ['', '#64748b'] };
function badge(tabId, phase) {
  const [text, color] = BADGES[phase] ?? [phase ? '…' : '', '#64748b'];
  Promise.all([chrome.action.setBadgeText({ tabId, text }), chrome.action.setBadgeBackgroundColor({ tabId, color })]).catch(() => { /* the tab is gone */ });
}

/** Put our script into a page that was open before it could get it by itself. */
const inject = tabId => chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['content/loader.js'] }).catch(() => {});

const frames = new Map();   // tabId -> frame ids that have our content script. Rebuilt by the pages after a restart.
const ask = (tabId, frameId, command, params) => chrome.tabs.sendMessage(tabId, { command, params }, { frameId }).then(reply => {
  if (reply?.error) throw Object.assign(new Error(reply.error.message), { code: reply.error.code });
  return reply?.result;
});

/** The frame that holds the form. Company sites often show the hiring system inside a frame. */
async function bestFrame(tabId) {
  const ids = [...new Set([0, ...(frames.get(tabId) ?? [])])];
  const found = (await Promise.all(ids.map(async frameId => ({ frameId, ...await ask(tabId, frameId, 'probe').catch(error => { if (error.code) throw error; }) })))).filter(frame => frame.kind);
  const score = frame => (frame.kind === 'other' ? 0 : 100) + (frame.kind === 'job' ? 0 : 50) + frame.fields;
  return found.sort((a, b) => score(b) - score(a))[0] ?? null;
}

async function resume(tabId) {
  const run = await read(tabId);
  if (!run?.active) return;
  const best = await bestFrame(tabId);
  if (!best || best.running) return;
  // Some pages reload themselves when they don't like an answer. Filling them in again and again helps nobody.
  const url = `${best.url} ${best.step ?? ''}`, now = Date.now();   // on Taleo every step has the same address
  const loads = [...(run.loads ?? []).filter(load => load.url === url && now - load.at < 30_000), { url, at: now }];
  const stuck = loads.length > 4;
  await change(tabId, run => run && { ...run, frameId: best.frameId, loads, moved: undefined, ...(stuck && { active: false, phase: 'needs_you', message: 'This page keeps reloading itself, so I stopped. Fill it in yourself, or start again later.' }) });
  if (stuck) return;
  await ask(tabId, best.frameId, 'start', { resuming: true, saved: { job: run.job, items: run.items, phase: run.phase, tries: run.tries, moved: run.moved } });
}

const timers = new Map();
/** Frames of a page load one by one; decide a moment after the last of them. */
function resumeSoon(tabId) {
  clearTimeout(timers.get(tabId));
  timers.set(tabId, setTimeout(() => { timers.delete(tabId); resume(tabId).catch(() => {}); }, 350));
}

// --- New code on the disk ----------------------------------------------------------------------------------------------------------------

/** What Chrome loaded. A reload empties the session storage, so what is in there was written right after the last one. */
async function loadedCode() {
  const { code } = await chrome.storage.session.get('code');
  if (code) return code;
  const now = await askOnce('code');
  await chrome.storage.session.set({ code: now });
  return now;
}

let looking = null;
/** Chrome runs the old code until someone reloads the extension, so Preflight does that itself while nobody is looking at it. */
function renew() {
  looking ??= (async () => {
    const [loaded, now] = await Promise.all([loadedCode(), askOnce('code')]);
    if (loaded !== now && !await busy() && !(await chrome.runtime.getContexts({ contextTypes: ['SIDE_PANEL', 'TAB'] })).length) await reload();
  })().catch(() => { /* no helper, nothing to compare */ }).finally(() => { looking = null; });
}

loadedCode().catch(() => {});

/** An account belongs to the address the page really has. On SuccessFactors, where employers share one, the page adds which of them it is. */
const accountSite = (url, tenant) => new URL(url).host + (/^[\w.-]{1,60}$/.test(tenant ?? '') ? `/${tenant}` : '');

// --- Requests ----------------------------------------------------------------------------------------------------------------------------------

async function fromPage(message, sender) {
  if (message.type === 'sleep') return new Promise(resolve => setTimeout(resolve, Math.min(message.ms, 5000), null));
  const tabId = sender.tab.id;
  if (message.type === 'ready') {
    frames.set(tabId, (frames.get(tabId) ?? new Set()).add(sender.frameId));
    resumeSoon(tabId);
    renew();
    return null;
  }
  const run = await read(tabId);
  if (!run?.active || (run.frameId !== undefined && run.frameId !== sender.frameId)) throw Object.assign(new Error('No run in this tab.'), { code: 'refused' });
  if (message.type === 'report') {
    await change(tabId, run => run && { ...run, ...message.patch, active: message.patch.phase !== 'done', updated: Date.now() });
    return null;
  }
  if (message.type === 'call' && FOR_PAGES.has(message.method)) return call(message.method, message.params);
  if (message.type === 'call' && FOR_PAGES_OWN_SITE.has(message.method)) return call(message.method, { site: accountSite(sender.url, message.tenant) });
  throw Object.assign(new Error(`Pages can't use ${message.method}.`), { code: 'refused' });
}

const actions = {
  call: ({ method, params }) => call(method, params),

  /** Begin in a tab. The panel has already asked for permission if the site is not on the built-in list. */
  async start({ tabId }) {
    const { missing } = await call('hello');
    if (missing.length) throw Object.assign(new Error('Your profile is not complete yet.'), { code: 'profile', missing });
    await change(tabId, () => ({ tabId, active: true, phase: 'working', message: 'Reading the page', items: [], started: Date.now() }));
    await inject(tabId);
    for (let tries = 0; tries < 15; tries++) {
      const best = await bestFrame(tabId);
      // The frame with the form may still be loading
      if (best && (best.kind !== 'other' || tries > 8)) {
        await change(tabId, run => run && { ...run, frameId: best.frameId });
        await ask(tabId, best.frameId, 'start', { saved: {} });
        return null;
      }
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    await change(tabId, () => null);
    throw Object.assign(new Error('Preflight can\'t read this page. Reload it and try again.'), { code: 'no_page' });
  },

  /** Open the next job of the list in a new tab and begin there. */
  async open({ url }) {
    if (!/^https?:/.test(url)) throw new Error('That is not a web address.');
    const { id } = await chrome.tabs.create({ url });
    for (let tries = 0; tries < 100 && (await chrome.tabs.get(id)).status !== 'complete'; tries++) await new Promise(resolve => setTimeout(resolve, 200));
    await actions.start({ tabId: id });
    return id;
  },

  async stop({ tabId }) {
    const run = await read(tabId);
    if (run?.frameId !== undefined) await ask(tabId, run.frameId, 'stop').catch(() => {});
    await change(tabId, () => null);
  },

  /** Pass a button press of the side panel on to the page. */
  async page({ tabId, command, params }) {
    if (!['continue', 'put', 'rewrite', 'revise', 'show'].includes(command)) throw new Error(`unknown command ${command}`);
    const run = await read(tabId);
    if (!run) throw new Error('No run in this tab.');
    return ask(tabId, run.frameId ?? 0, command, params);
  },
};

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return false;
  const own = sender.url?.startsWith(OWN);
  const work = own ? (Object.hasOwn(actions, message.type) ? actions[message.type](message) : null) : sender.tab ? fromPage(message, sender) : null;
  if (!work) return false;
  Promise.resolve(work).then(result => reply({ result }), error => reply({ error: { code: error.code ?? 'error', message: error.message, missing: error.missing } }));
  return true;
});

// --- Tabs ------------------------------------------------------------------------------------------------------------------------------------------

chrome.action.onClicked.addListener(tab => chrome.sidePanel.open({ windowId: tab.windowId }));
chrome.runtime.onInstalled.addListener(({ reason }) => { if (reason === 'install') chrome.runtime.openOptionsPage(); });

chrome.tabs.onRemoved.addListener(tabId => { frames.delete(tabId); change(tabId, () => null); });

// An Apply button may open the form in a new tab. The run moves along.
chrome.tabs.onCreated.addListener(async tab => {
  if (tab.openerTabId === undefined) return;
  const run = await read(tab.openerTabId);
  if (!run?.active || !run.opening) return;
  await ask(tab.openerTabId, run.frameId ?? 0, 'stop').catch(() => {});
  await change(tab.openerTabId, () => null);
  await change(tab.id, () => ({ ...run, tabId: tab.id, frameId: undefined, phase: 'working', message: 'Reading the page', opening: false }));
  resumeSoon(tab.id);
});
