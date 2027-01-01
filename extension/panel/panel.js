// The side panel: what is happening in this tab, what needs the user, and what Claude wrote.

import { button, call, copy, h, send } from '../ui/dom.js';
import { busy, reload } from '../update.js';

const view = document.getElementById('view');
document.getElementById('settings').onclick = () => chrome.runtime.openOptionsPage();

let tab = null, run = null, problem = null, jobs = [], fresh = false;
const drafts = new Map();   // what the user is typing survives a redraw

const page = (command, params) => send('page', { tabId: tab.id, command, params });
const LONG = ['textarea'];
const SOURCES = { profile: 'your profile', saved: 'an earlier answer', claude: 'Claude', you: 'you' };

const host = url => { try { return new URL(url).host.replace(/^www\./, ''); } catch { return ''; } };
const nameOf = ({ company, title, url }) => [company, title].filter(Boolean).join(', ') || host(url);

// --- Starting --------------------------------------------------------------------------------------------------------------------------

/** Company sites are not on the built-in list, so Chrome asks once per site. */
async function mayRead(url) {
  const { origin, protocol } = new URL(url);
  if (protocol !== 'https:' && protocol !== 'http:') throw new Error('Open a job page first.');
  return await chrome.permissions.contains({ origins: [`${origin}/*`] }) || chrome.permissions.request({ origins: [`${origin}/*`] });
}

async function start() {
  problem = null;
  if (!await mayRead(tab.url)) return;
  try { await send('start', { tabId: tab.id }); } catch (error) { problem = error; draw(); }
}

function setup(error) {
  if (error.code === 'no_helper' || error.code === 'helper_stopped') {
    return h('section.stack', h('h1', 'The helper is not running'), h('p', error.message),
      h('p', 'It is a small program on this computer that keeps your profile and passwords. In a terminal, in the Preflight folder, run'), h('p', h('code', './preflight install')), h('p', 'and then try again.'),
      h('div.row', button('button.main', 'Try again', start)));
  }
  if (error.code === 'profile') {
    return h('section.stack', h('h1', 'Finish your profile first'), h('p', 'Nearly every application asks for these, and they are still blank:'),
      h('ul', error.missing.map(path => h('li', path.replace(/\[\d+\]/g, '').replace(/[._]/g, ' ')))), h('div.row', button('button.main', 'Open your profile', () => chrome.runtime.openOptionsPage())));
  }
  return h('p.notice.bad', { role: 'alert' }, error.message);
}

// --- The list of jobs to do next --------------------------------------------------------------------------------------------------------

const loadJobs = async () => { jobs = await call('queue.list').catch(() => []); };

async function openNext({ url }) {
  problem = null;
  if (!await mayRead(url)) return;
  try { await send('open', { url }); } catch (error) { problem = error; }
  await call('queue.remove', { url });
  await loadJobs();
  draw();
}

async function addJobs(element) {
  const box = document.getElementById('links');
  const { found, added, applied } = await call('queue.add', { text: box.value });
  if (!found) throw new Error('I found no links in that text.');
  drafts.delete('links');
  box.value = '';
  await loadJobs();
  const known = found - added - applied.length;
  addJobs.note = [`${added} added.`, applied.length && `Left out because you already applied: ${applied.map(nameOf).join('; ')}.`, known > 0 && `${known} ${known === 1 ? 'was' : 'were'} on the list already.`].filter(Boolean).join(' ');
  element.blur();
  draw();
}

function nextUp() {
  const [next] = jobs;
  const box = h('textarea', { id: 'links', placeholder: 'Links, or a whole list with links in it', 'aria-label': 'Job links', value: drafts.get('links') ?? '', oninput: event => drafts.set('links', event.target.value) });
  return h('section.stack',
    next && [h('h2', `Next on your list (${jobs.length} left)`), h('p', nameOf(next)), h('p.small.soft', host(next.url)),
      h('div.row', button(`button${run ? '' : '.main'}`, 'Open and start', () => openNext(next)), button('button.plain', 'Take it off the list', async () => { await call('queue.remove', { url: next.url }); await loadJobs(); draw(); }))],
    h('details', { id: 'add-jobs' }, h('summary', 'Add jobs to your list'), h('div.stack', box, h('div.row', button('button', 'Add', addJobs)), addJobs.note && h('p.small', { role: 'status' }, addJobs.note))));
}

// --- New code on the disk ------------------------------------------------------------------------------------------------------------------

/** Chrome reads this page from the disk each time it opens, but not the worker. So the page compares the two itself. */
async function outdated() {
  const { code } = await chrome.storage.session.get('code');
  return !!code && !await busy() && await call('code').catch(() => code) !== code;
}

function update() {
  draw = () => {};   // nothing may replace this message any more
  view.replaceChildren(h('h1', 'Loading the new version'), h('p', 'This panel closes in a moment. Press the Preflight button in the toolbar to open it again.'));
  setTimeout(reload, 1800);
}

const newer = () => fresh && h('section.notice.stack', h('p', 'There is a new version of Preflight.'), h('div.row', button('button', 'Load it now', update)));

function idle() {
  const here = /^https?:/.test(tab?.url ?? '') && host(tab.url);
  // On a site that is not on its list, an extension can't even see the address before the user presses its button there
  if (tab && !tab.url) return [h('h1', 'Press the button once'), h('p', 'Preflight does not know this site yet, and Chrome hides the page from it. Press the Preflight button in the toolbar, the green check mark at the top right. Then you can start here.'), newer(), nextUp()];
  return [
    h('h1', 'Ready when you are'), h('p.soft', 'Open a job posting or its application form. Preflight fills it in and stops before Submit.'),
    newer(),
    problem && setup(problem), h('div.row', button(`button${jobs.length && !here ? '' : '.main'}`, here ? `Start on ${here}` : 'Start on this page', start)),
    nextUp(),
  ];
}

// --- A run ---------------------------------------------------------------------------------------------------------------------------------

function answerBox(item, value) {
  const text = drafts.get(item.id) ?? value ?? '';
  const keep = event => drafts.set(item.id, event.target.value);
  const options = (item.options ?? []).filter(option => option && !/^(select|choose|please select|-+)\b/i.test(option));
  if (item.kind === 'checkbox') return h('select', { onchange: keep, 'aria-label': item.label }, ['', 'Yes', 'No'].map(option => h('option', { value: option, selected: option === text }, option || 'Choose…')));
  if (options.length && options.length < 80 && item.kind !== 'checkboxes') {
    return h('select', { onchange: keep, 'aria-label': item.label }, h('option', { value: '' }, 'Choose…'), options.map(option => h('option', { value: option, selected: option === text }, option)));
  }
  const several = item.kind === 'checkboxes' ? `One per line. Choices: ${options.join('; ')}` : '';
  return LONG.includes(item.kind) || item.kind === 'checkboxes' || text.length > 60
    ? h('textarea', { oninput: keep, value: text, maxLength: item.maxLength ?? undefined, placeholder: several, 'aria-label': item.label }) : h('input', { oninput: keep, value: text, 'aria-label': item.label });
}

function question(item) {
  const box = answerBox(item, item.wanted ?? '');
  const remember = h('input', { type: 'checkbox', checked: true });
  const personal = item.kind === 'file' || item.kind === 'password';
  return h('div.item', { id: item.id },
    h('p.label', item.label), item.note && h('p.small.soft', item.note),
    !personal && box,
    h('div.row', !personal && button('button', 'Fill in', async () => { await page('put', { id: item.id, value: box.value, remember: remember.checked, everywhere: true }); drafts.delete(item.id); }),
      button('button.plain', 'Show on page', () => page('show', { id: item.id })),
      !personal && h('label.row.small.soft', remember, 'Use this answer next time')));
}

function draft(item) {
  const box = answerBox(item, item.value);
  const wish = h('input', { placeholder: 'What should change? e.g. shorter', 'aria-label': 'What should change' });
  return h('div.item', h('p.label', item.label), box,
    item.problems?.map(text => h('p.small.warn', `Please check: ${text}`)),
    h('div.row', button('button', 'Save my changes', async () => { await page('put', { id: item.id, value: box.value, remember: true }); drafts.delete(item.id); }), button('button.plain', 'Show on page', () => page('show', { id: item.id }))),
    h('div.row', h('div.grow', wish), button('button', 'Rewrite', async () => { drafts.delete(item.id); await page('rewrite', { id: item.id, instruction: wish.value }); })));
}

function letter({ path, name, text, problems }) {
  const wish = h('input', { placeholder: 'What should change?', 'aria-label': 'What should change in the letter' });
  return h('details', { open: !!problems?.length }, h('summary', 'Cover letter'), h('div.stack',
    h('p.small.soft', name), h('p', { style: 'white-space: pre-wrap' }, text.replace(/^#.*\n+/, '')), problems?.map(text => h('p.small.warn', `Please check: ${text}`)),
    h('div.row', h('div.grow', wish), button('button', 'Revise', () => page('revise', { instruction: wish.value, path })))));
}

function list(title, items, value, open = false) {
  return items.length > 0 && h('details', { id: title, open }, h('summary', `${title} (${items.length})`), h('div.answers', items.map(item => h('button', { type: 'button', title: 'Show on page', onclick: () => page('show', { id: item.id }) },
    h('span.small.soft', item.label), h('span.value', value(item))))));
}

function status() {
  const working = ['working', 'writing', 'submitting'].includes(run.phase);
  return h(`section.status.${run.phase}`, { role: 'status' },
    h('p', { className: working ? 'busy' : '' }, run.message),
    run.step?.total > 1 && h('p.small.soft', `Step ${run.step.index} of ${run.step.total}${run.step.name ? `: ${run.step.name}` : ''}`),
    run.botCheck && !working && h('p.small', 'The page has a check that you are human. That one is yours.'),
    run.phase === 'done' ? h('div.row', run.row && button('button.main', 'Copy row for my tracker', element => copy(run.row, element)), button('button', 'Close', () => send('stop', { tabId: tab.id })))
      : h('div.row', run.phase === 'needs_you' && button('button.main', 'Continue', () => page('continue')), button('button', 'Stop', () => send('stop', { tabId: tab.id }))));
}

const CLAUDE = {
  claude_signed_out: ['Claude Code is not signed in, so open questions are left to you. In a terminal, run', 'claude auth login', 'Then press Continue.'],
  claude_missing: ['Claude Code is not installed, so open questions are left to you. The instructions are at', 'claude.com/claude-code', ''],
  claude_failed: ['Claude could not answer just now. Press Continue to try again.'],
};

function active() {
  const items = run.items ?? [], open = new Set(run.open ?? []);
  const needed = items.filter(item => open.has(item.id));
  const written = items.filter(item => item.source === 'claude' && item.kind !== 'file' && !open.has(item.id) && item.status === 'filled');
  const claude = CLAUDE[run.claude];
  return [
    run.job?.title && h('header', h('h1', run.job.title), h('p.soft', [run.job.company, run.job.location].filter(Boolean).join(', '))),
    status(),
    ['needs_you', 'ready', 'done'].includes(run.phase) && newer(),
    run.notices?.length > 0 && h('section.notice.stack', h('h2', 'The posting says'), run.notices.map(({ about, text }) => h('p.small', h('b', `${about[0].toUpperCase()}${about.slice(1)}: `), text))),
    run.before?.length > 0 && h('p.small.soft', `You have applied here before: ${run.before.map(({ title, applied }) => [title || 'a job', applied && `(${applied})`].filter(Boolean).join(' ')).join('; ')}.`),
    claude && h('p.notice', claude[0], claude[1] && [' ', h('code', claude[1])], claude[2] && `. ${claude[2]}`),
    needed.length > 0 && h('section', h('h2', 'Needs you'), needed.map(item => (item.source === 'claude' && item.status === 'filled' ? draft(item) : question(item)))),
    written.length > 0 && h('section', h('h2', 'Written by Claude, please read'), written.map(draft)),
    run.letter && letter(run.letter),
    list('Filled in', items.filter(item => ['filled', 'yours', 'kept'].includes(item.status) && item.source !== 'claude'), item => `${item.value ?? ''}${SOURCES[item.source] && item.source !== 'profile' ? ` (from ${SOURCES[item.source]})` : ''}`),
    list('Optional, up to you', items.filter(item => ['ask', 'failed'].includes(item.status) && !open.has(item.id)), item => item.note ?? '', true),
    list('Left blank', items.filter(item => item.status === 'skipped'), item => item.note ?? ''),
    ['ready', 'done'].includes(run.phase) && nextUp(),
  ];
}

// --- Drawing ------------------------------------------------------------------------------------------------------------------------------------

/** Redraw without losing what is open or where the cursor is. */
function draw() {
  const typing = view.contains(document.activeElement) && document.activeElement.matches('input, textarea, select') ? document.activeElement : null;
  if (typing && run && run.phase !== 'done' && draw.phase === run.phase && !draw.changed(run)) return;
  const unfolded = [...view.querySelectorAll('details[open]')].map(details => details.id);
  draw.phase = run?.phase;
  view.replaceChildren(...(run ? active() : idle()).flat().filter(Boolean));
  for (const id of unfolded) { const details = id && document.getElementById(id); if (details) details.open = true; }
}
draw.changed = next => { const key = JSON.stringify([next.open, next.items?.length]); const changed = key !== draw.key; draw.key = key; return changed; };

const fixed = Number(new URLSearchParams(location.search).get('tab'));   // panel.html?tab=12 shows that tab's run in a page of its own

async function refresh() {
  [tab] = fixed ? [await chrome.tabs.get(fixed)] : await chrome.tabs.query({ active: true, currentWindow: true });
  run = tab ? (await chrome.storage.session.get(`run:${tab.id}`))[`run:${tab.id}`] ?? null : null;
  [fresh] = await Promise.all([outdated(), loadJobs()]);
  draw();
}

chrome.storage.session.onChanged.addListener(changes => {
  const change = tab && changes[`run:${tab.id}`];
  if (change) { run = change.newValue ?? null; if (run) problem = null; if (run?.phase === 'done') loadJobs().then(draw); draw(); }
});
chrome.tabs.onActivated.addListener(() => { drafts.clear(); problem = null; refresh(); });
chrome.tabs.onUpdated.addListener((id, change) => { if (id === tab?.id && (change.url || change.status === 'complete')) refresh(); });
chrome.action.onClicked.addListener(refresh);   // from now on the address of this tab can be read
refresh().then(() => { if (fresh) update(); });
