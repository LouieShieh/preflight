import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';

import { ROOT } from './chrome.js';
import { PROFILE, install } from './setup.js';

const HOST = 'careers-acme.icims.com', POSTING = '/jobs/7/tooling-intern/job';
const COUNTRIES = [...Array.from({ length: 40 }, (_, index) => `Aland ${index + 1}`), 'United Kingdom', 'United States'];
const inside = code => `(() => { const page = document.querySelector('iframe')?.contentDocument, $ = id => page.getElementById(id); return ${code}; })()`;

let sent;
const routes = {
  [POSTING]: () => readFile(path.join(ROOT, 'tests/e2e/pages/icims.html'), 'utf8'),
  '/options': async url => {
    if (!url.searchParams.get('q')) await new Promise(resolve => setTimeout(resolve, 900));   // slower than Preflight types
    const list = url.searchParams.get('list') === 'country' ? COUNTRIES : url.searchParams.get('country') === 'United States' ? ['Maine', 'Maryland', 'Massachusetts'] : [];
    return { headers: { 'content-type': 'application/json' }, body: JSON.stringify(list.filter(entry => entry.toLowerCase().includes(url.searchParams.get('q').toLowerCase())).slice(0, 25)) };
  },
  '/sent': async (url, request) => { let body = ''; for await (const chunk of request) body += chunk; sent = JSON.parse(body); return 'ok'; },
};

describe('iCIMS', () => {
  let world;
  before(async () => { world = await install({ routes, secure: true, profile: { history: { ...PROFILE.history, government: false } }, settings: { accept_terms: true, create_accounts: true, autopilot: true } }); });
  after(() => world?.close());

  /** The user presses a button of the frame. */
  const press = async (page, id) => {
    const at = await page.evaluate(inside(`(() => { const button = page.querySelector('${id}'); button.scrollIntoView({ block: 'center' }); const box = button.getBoundingClientRect(), frame = document.querySelector('iframe').getBoundingClientRect(); return { x: frame.x + box.x + box.width / 2, y: frame.y + box.y + box.height / 2 }; })()`));
    for (const type of ['mousePressed', 'mouseReleased']) await page.run('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
  };

  test('from the e-mail address to the confirmation', { timeout: 90_000 }, async () => {
    const page = await world.open(world.url(HOST, POSTING));
    await world.start(page);
    await page.waitFor(inside(`$('login') && window.frames[0].uploads === 1`), 20_000);
    const ready = await world.rest(page, ['ready', 'needs_you'], 40_000);
    assert.equal(ready.message, 'Everything is filled in. Read it once more, then press Submit Profile. One more step follows, and Preflight goes on there.', JSON.stringify(ready.items.filter(item => item.status !== 'filled')));
    assert.equal(await page.evaluate(inside(`window.frames[0].pressed + window.frames[0].blocks`)), 0, 'nothing was sent, and no second "current" job was added');
    assert.equal(await page.evaluate(inside(`window.frames[0].uploads`)), 1, 'the résumé goes up once');
    const password = await page.evaluate(inside(`$('pw').value`));
    assert.ok(password.length >= 12);
    assert.equal(await page.evaluate(inside(`$('pw2').value`)), password);
    assert.ok(!JSON.stringify(ready).includes(password), 'the password is in no report');
    assert.equal((await world.json('accounts.json'))[new URL(page.url).host].state, 'pending', 'there is no account before the form is sent');

    await press(page, '#submitProfile');
    await page.waitFor(inside(`$('a1')`), 10_000);
    assert.deepEqual({ ...sent, pw: '', pw2: '' }, { login: 'ada@example.edu', pw: '', pw2: '', first: 'Ada', last: 'Lovelace', ptype: 'Mobile', pnumber: '+1 240-555-0100', atype: 'Home', city: 'College Park',
      country: 'United States', state: 'Maryland', employer: 'Analytical Engines', jobcity: 'London', jobtitle: 'Programmer', gov: 'No', govid: 'N/A' });
    await page.waitFor(inside(`$('a1').checked`), 15_000);
    await world.rest(page, ['ready'], 15_000);
    assert.equal((await world.json('accounts.json'))[new URL(page.url).host].state, 'active', 'the next page is there, so the account is too');
    await press(page, '[type=submit]');
    const done = await world.rest(page, ['done'], 15_000);
    assert.match(done.message, /Submitted/);
    assert.deepEqual(page.errors, []);
  });
});

test('leaves the password to the user when it may not make accounts', { timeout: 60_000 }, async () => {
  const world = await install({ routes, secure: true, settings: { create_accounts: false } });
  try {
    const page = await world.open(world.url(HOST, `${POSTING}?start=candidate`), { hidden: true });
    await world.start(page);
    const run = await world.rest(page, ['needs_you'], 45_000);
    assert.deepEqual(run.items.filter(item => /^Password/.test(item.label)).map(item => [item.status, item.note]), Array(2).fill(['ask', 'This form makes an account for you. Choose a password for it.']));
    assert.equal(run.items.find(item => item.label === 'State/Province').value, 'Maryland', 'the lists also work in a tab nobody looks at');
    assert.deepEqual(await world.json('accounts.json').catch(() => ({})), {});
  } finally { await world.close(); }
});
