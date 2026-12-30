// A complete installation in a temporary folder: the extension, the real helper, a fake Claude and a fake keychain.

import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { ROOT, launch } from './chrome.js';
import { serve } from './server.js';

export const PROFILE = {
  name: { first: 'Ada', last: 'Lovelace' }, contact: { email: 'ada@example.edu', phone: '240-555-0100', phone_country: 'United States', phone_type: 'Mobile' },
  links: { linkedin: 'https://www.linkedin.com/in/ada', github: 'https://github.com/ada' },
  address: { line1: '1 Analytical Way', city: 'College Park', state: 'Maryland', postal: '20742', country: 'United States' },
  auth: { authorized_in: ['United States'], needs_sponsorship: true, status: 'F-1 student', details: 'I am an F-1 student and may work under CPT.', us_person: false }, availability: { start: '2027-05-20', end: '2027-09-01', relocate: true, onsite: true, over_18: true },
  history: { source: ['Company website', 'Job board'], worked_here: false, sms: false },
  education: [{ school: 'State University', degree: 'Bachelor of Science', major: 'Mathematics', start: '2026-08', end: '2028-12', year: 'Freshman' }],
  experience: [{ company: 'Analytical Engines', title: 'Programmer', location: 'London', start: '2026-10', end: '', description: 'Wrote the first program.' }, { company: 'Punch Cards Inc.', title: 'Intern', location: 'Remote', start: '2025-06', end: '2025-08', description: 'Sorted cards.' }],
  skills: ['Python', 'TypeScript'],
};

const PDF = '%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n';

/** settings: overrides for the profile's settings. profile: sections that replace those of PROFILE. claude: '', 'signed_out' or 'slow'. routes, secure: see serve(). */
export async function install({ settings = {}, profile = {}, claude = '', routes = {}, secure = false } = {}) {
  const server = await serve(routes, { secure });
  const { port, protocol } = new URL(server.url);
  const chrome = await launch({ extension: true, hosts: ['http://*/*'] });
  const home = path.join(chrome.folder, 'home'), documents = path.join(chrome.folder, 'documents'), letters = path.join(documents, 'letters');
  await Promise.all([home, letters].map(folder => mkdir(folder, { recursive: true })));
  // Bigger than one message to the extension may be, so it has to arrive in pieces
  await writeFile(path.join(documents, 'Ada_Resume.pdf'), PDF + '%'.repeat(1_500_000));
  await writeFile(path.join(documents, 'facts.md'), '- Measured 40 engine logs and found the slow gear.\n- Wrote a program for Bernoulli numbers.\n');
  await writeFile(path.join(home, 'profile.json'), JSON.stringify({ ...PROFILE, ...profile, settings,
    documents: { resume: path.join(documents, 'Ada_Resume.pdf'), facts: path.join(documents, 'facts.md'), cover_letters: letters } }));
  const environment = { PREFLIGHT_HOME: home, PREFLIGHT_TEST_VAULT: path.join(home, 'vault.json'), PREFLIGHT_CLAUDE: path.join(ROOT, 'tests/py/fake_claude.py'), PREFLIGHT_EXTENSION: path.join(chrome.folder, 'extension'), FAKE_CLAUDE: claude, FAKE_CLAUDE_LOG: path.join(home, 'claude.log') };
  execFileSync(process.env.PYTHON ?? 'python3', ['-c', 'import json, sys; from preflight import install; install.install(user_data=sys.argv[1], environment=json.loads(sys.argv[2]))',
    path.join(chrome.folder, 'profile'), JSON.stringify(environment)], { env: { ...process.env, PYTHONPATH: path.join(ROOT, 'host'), PREFLIGHT_HOME: home, PYTHONDONTWRITEBYTECODE: '1' } });

  const app = await chrome.page(`chrome-extension://${chrome.extensionId}/app/app.html`);
  const send = message => app.evaluate(async message => {
    const { result, error } = await chrome.runtime.sendMessage(message) ?? {};
    if (error) throw new Error(`${error.code}: ${error.message}`);
    return result ?? null;
  }, message);
  return {
    chrome, server, app, send, home, letters,
    url: (host, where) => `${protocol}//${host}:${port}${where}`,
    json: async name => JSON.parse(await readFile(path.join(home, name), 'utf8')),
    claudeCalls: async () => (await readFile(environment.FAKE_CLAUDE_LOG, 'utf8').catch(() => '')).split('\n').filter(Boolean).map(line => JSON.parse(line)),
    /** The tab's id as extensions know it. */
    tabId: page => app.evaluate(async url => (await chrome.tabs.query({})).find(tab => tab.url === url)?.id, page.url),
    run: tabId => app.evaluate(async tabId => (await chrome.storage.session.get(`run:${tabId}`))[`run:${tabId}`] ?? null, tabId),
    /** hidden: leave the tab in the background, where Chrome slows pages down. */
    async open(url, { hidden = false } = {}) { const page = await chrome.page(url); page.url = url; await (hidden ? app : page).run('Page.bringToFront'); page.tab = await app.waitFor(async url => (await chrome.tabs.query({})).find(tab => tab.url === url)?.id, 5000, url); return page; },
    async start(page) { await send({ type: 'start', tabId: page.tab }); },
    /** Wait for the run to rest in one of these phases, and return it. */
    async rest(page, phases = ['needs_you', 'ready', 'done'], ms = 20_000) {
      try {
        return await app.waitFor(async (tabId, phases) => { const run = (await chrome.storage.session.get(`run:${tabId}`))[`run:${tabId}`]; return phases.includes(run?.phase) ? run : null; }, ms, page.tab, phases);
      } catch {
        const run = await this.run(page.tab), last = run?.items.slice(-3).map(({ label, status, note }) => `${label}: ${status} ${note ?? ''}`);
        throw new Error(`still "${run?.phase}" after ${ms / 1000} s: ${run?.message} (${run?.step?.name}; ${last?.join('; ')}) ${page.errors.join('\n')}`);
      }
    },
    close: () => Promise.all([chrome.close(), server.close()]),
  };
}
