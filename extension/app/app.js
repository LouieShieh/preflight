// The settings page. Its profile form is generated from the helper's schema, so a new field needs no change here.

import { button, call, copy, h } from '../ui/dom.js';

const view = document.getElementById('view'), saved = document.getElementById('saved');
const PLACEHOLDERS = { date: 'YYYY-MM-DD', month: 'YYYY-MM', list: 'One per line' };
const WIDE = new Set(['longtext', 'list', 'path']);

let timer;
function tell(text, bad = false) {
  saved.textContent = text;
  saved.className = `small ${bad ? 'bad' : 'soft'}`;
  clearTimeout(timer);
  if (!bad) timer = setTimeout(() => { saved.textContent = ''; }, 2500);
}

// --- Profile -----------------------------------------------------------------------------------------------------------------------------

function control(field, value, id, save) {
  const change = event => save(event.target.value, event.target);
  if (field.type === 'yesno') {
    return h('div.choice', { role: 'radiogroup', 'aria-labelledby': `${id}-label` }, [['Yes', true], ['No', false], ['Ask me', null]].map(([text, meaning]) =>
      h('label', h('input', { type: 'radio', name: id, checked: (value ?? null) === meaning, onchange: event => save(meaning, event.target) }), text)));
  }
  if (field.type === 'longtext' || field.type === 'list') return h('textarea', { id, value: Array.isArray(value) ? value.join('\n') : value ?? '', placeholder: PLACEHOLDERS[field.type] ?? '', onchange: change });
  const input = h('input', { id, value: value ?? '', placeholder: PLACEHOLDERS[field.type] ?? '', autocomplete: 'off', spellcheck: false, onchange: change });
  if (field.type !== 'path') return input;
  return h('div.row', h('div.grow', input), button('button', 'Choose…', async () => {
    const path = await call('file.choose', { folder: /folder/i.test(field.label) });
    if (path) { input.value = path; await save(path, input); }
  }));
}

function row(field, value, id, save, blank) {
  const element = h(`div.field${WIDE.has(field.type) ? '.wide' : ''}${blank ? '.blank' : ''}`,
    field.type === 'yesno' ? h('span.label', { id: `${id}-label` }, field.label) : h('label', { htmlFor: id }, field.label),
    control(field, value, id, async (next, target) => {
      element.querySelector('.problem')?.remove();
      target.removeAttribute('aria-invalid');
      try { await save(next); element.classList.remove('blank'); tell('Saved'); } catch (error) {
        target.setAttribute('aria-invalid', 'true');
        element.append(h('p.problem.small.bad', { role: 'alert' }, error.message));
        tell('Not saved', true);
      }
    }), field.help && h('p.small.soft', field.help));
  return element;
}

const at = (object, path) => path.split('.').reduce((node, part) => node?.[part], object);

function listSection(section, profile, missing) {
  const items = profile[section.list].map(item => ({ ...item }));
  const box = h('div.stack');
  const store = () => call('profile.set', { path: section.list, value: items });
  const draw = () => box.replaceChildren(...items.map((item, index) => h('div.entry',
    h('div.fields', section.fields.map(field => row(field, item[field.key], `${section.list}-${index}-${field.key}`, async value => { const before = item[field.key]; item[field.key] = value; try { await store(); } catch (error) { item[field.key] = before; throw error; } }, missing.includes(`${section.list}[${index}].${field.key}`)))),
    h('div.row', index > 0 && button('button.plain', 'Move up', async () => { items.splice(index - 1, 0, ...items.splice(index, 1)); await store(); draw(); tell('Saved'); }),
      button('button.plain', 'Remove', async () => { items.splice(index, 1); await store(); draw(); tell('Removed'); })))),
  h('div.row', button('button', `Add ${section.title.toLowerCase()}`, async () => { items.push({}); draw(); box.querySelector('.entry:last-of-type input')?.focus(); })));
  draw();
  return box;
}

async function profilePage() {
  const [{ sections }, profile, { missing }] = await Promise.all([call('schema.get'), call('profile.get'), call('hello')]);
  return h('div.profile', { style: 'display: grid' },
    h('nav.contents', { 'aria-label': 'Profile sections' }, sections.map(section => h('a', { href: `#profile/${section.id}`, onclick: event => { event.preventDefault(); document.getElementById(section.id).scrollIntoView(); } }, section.title))),
    h('div.sections', missing.length > 0 && h('p.notice', `Before the first application, fill in the ${missing.length === 1 ? 'field' : `${missing.length} fields`} marked "needed".`),
      sections.map(section => h('section.section', { id: section.id }, h('h2', section.title), section.note && h('p.soft', section.note),
        section.list ? listSection(section, profile, missing) : h('div.fields', section.fields.map(field => row(field, at(profile, field.key), field.key, value => call('profile.set', { path: field.key, value }), missing.includes(field.key))))))));
}

// --- Saved answers ----------------------------------------------------------------------------------------------------------------------------

async function answersPage() {
  const items = await call('answers.list');
  const question = h('input', { id: 'question', placeholder: 'What is your favorite programming language?' }), answer = h('textarea', { id: 'answer' }), company = h('input', { id: 'company', placeholder: 'Blank: for every company' });
  return h('div.stack', h('h1', 'Saved answers'), h('p.soft', 'Used whenever a form asks the same thing. Your answers here win over your profile and over Claude.'),
    items.length === 0 ? h('p', 'Nothing saved yet. Answers you type in the side panel end up here.') : h('div.scroll', h('table', h('thead', h('tr', ['Question', 'Answer', 'For', ''].map(text => h('th', text)))), h('tbody', items.map(item => {
      const box = h('textarea', { value: item.answer, 'aria-label': `Answer to: ${item.question}`, async onchange() { await call('answers.save', { question: item.question, answer: box.value, company: item.company ?? '' }); tell('Saved'); } });
      return h('tr', h('td', { style: 'width: 38%' }, item.question), h('td', box), h('td', item.company || 'Everyone'), h('td.act', button('button.plain', 'Delete', async () => { await call('answers.delete', { id: item.id }); await show(); })));
    })))),
    h('section.entry', h('h2', 'Add an answer'), h('div.fields', h('div.field.wide', h('label', { htmlFor: 'question' }, 'Question, as the form words it'), question), h('div.field.wide', h('label', { htmlFor: 'answer' }, 'Answer'), answer), h('div.field', h('label', { htmlFor: 'company' }, 'Only for this company'), company)),
      h('div.row', button('button.main', 'Save', async () => {
        if (!question.value.trim() || !answer.value.trim()) throw new Error('Both the question and the answer are needed.');
        await call('answers.save', { question: question.value, answer: answer.value, company: company.value });
        await show();
      }))));
}

// --- Accounts ---------------------------------------------------------------------------------------------------------------------------------------

async function accountsPage() {
  const accounts = await call('account.list');
  return h('div.stack', h('h1', 'Accounts'), h('p.soft', 'Each job site gets its own random password, kept in the macOS keychain. You can also find them in Keychain Access by searching for "Preflight".'),
    accounts.length === 0 ? h('p', 'No accounts yet.') : h('div.scroll', h('table', h('thead', h('tr', ['Site', 'Email', 'Created', ''].map(text => h('th', text)))), h('tbody', accounts.map(account => h('tr',
      h('td', account.site, account.state === 'pending' && h('p.small.warn', 'Sign-up not confirmed')), h('td', account.email), h('td', account.created), h('td.act',
        button('button.plain', 'Copy password', async element => { const { password } = await call('account.find', { site: account.site }) ?? {}; if (!password) throw new Error('Not in the keychain any more.'); await copy(password, element); }),
        button('button.plain', 'Forget', async element => {
          if (element.textContent === 'Forget') { element.textContent = 'Really forget it?'; return; }
          await call('account.delete', { site: account.site });
          await show();
        }))))))));
}

// --- Applications ---------------------------------------------------------------------------------------------------------------------------------------

const STATES = { started: 'Started', ready: 'Waiting for your Submit', submitted: 'Submitted' };
async function applicationsPage() {
  const items = await call('application.list');
  const rows = items.filter(item => item.state === 'submitted').map(item => item.row);
  return h('div.stack', h('h1', 'Applications'), h('p.soft', 'What Preflight worked on. A copied row can be pasted straight into your tracker spreadsheet; its columns are set in the profile under Behavior.'),
    rows.length > 1 && h('div.row', button('button', `Copy all ${rows.length} submitted rows`, element => copy(rows.join('\n'), element))),
    items.length === 0 ? h('p', 'Nothing yet.') : h('div.scroll', h('table', h('thead', h('tr', ['Company', 'Job', 'State', 'Date', ''].map(text => h('th', text)))), h('tbody', items.map(item => h('tr',
      h('td', item.company ?? ''), h('td', /^https?:/.test(item.url) ? h('a', { href: item.url, target: '_blank', rel: 'noreferrer' }, item.title ?? item.url) : item.title), h('td', STATES[item.state] ?? item.state), h('td', item.submitted ?? item.updated),
      h('td.act', button('button.plain', 'Copy row', element => copy(item.row, element)))))))));
}

// --- Setup ----------------------------------------------------------------------------------------------------------------------------------------------------

async function setupPage() {
  const { version, folder } = await call('hello');
  const state = h('p', 'Asking Claude Code…');
  call('claude.status').then(({ installed, signed_in: signedIn, model }) => state.replaceChildren(...(!installed ? ['Claude Code is not installed. Open questions are left to you until it is.'] : signedIn ? [`Claude Code is signed in and will use ${model}.`]
    : ['Claude Code is not signed in. In a terminal, run ', h('code', 'claude auth login'), ' and reload this page.'])), error => { state.textContent = error.message; });
  return h('div.stack', h('h1', 'Setup'), h('h2', 'Helper'), h('p', `Version ${version} is running. Your data is in `, h('code', folder)), h('h2', 'Claude'), state,
    h('h2', 'What leaves this computer'), h('p', 'What Preflight types into a form goes to that site, as if you had typed it. For open questions and cover letters, the job posting, your facts file and a short summary of your education and experience go to Claude through your own Claude Code login. Passwords, visa answers and voluntary questions never do.'));
}

// --- Navigation -----------------------------------------------------------------------------------------------------------------------------------------------------

const PAGES = { profile: ['Profile', profilePage], answers: ['Saved answers', answersPage], accounts: ['Accounts', accountsPage], applications: ['Applications', applicationsPage], setup: ['Setup', setupPage] };

function helperProblem(error) {
  return h('div.stack', h('h1', 'The helper is not running'), h('p', error.message), h('p', 'It is a small program on this computer that keeps your profile and passwords. In a terminal, in the Preflight folder, run'), h('p', h('code', './preflight install')), h('div.row', button('button.main', 'Try again', show)));
}

async function show() {
  const name = Object.hasOwn(PAGES, location.hash.slice(1)) ? location.hash.slice(1) : 'profile';
  document.getElementById('tabs').replaceChildren(...Object.entries(PAGES).map(([key, [title]]) => h('a', { href: `#${key}`, 'aria-current': key === name ? 'page' : null }, title)));
  document.title = `${PAGES[name][0]} · Preflight`;
  let content;
  try { content = await PAGES[name][1](); } catch (error) { content = helperProblem(error); }
  view.replaceChildren(content);
}

addEventListener('hashchange', () => { show(); scrollTo(0, 0); });
show();
