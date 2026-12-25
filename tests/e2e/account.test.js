import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';

import { routes } from './pages.js';
import { install } from './setup.js';

const READY = 'Everything is filled in. Read it once more, then press Submit application.';

describe('accounts', () => {
  let world;
  before(async () => { world = await install({ routes, settings: { create_accounts: true } }); });
  after(() => world?.close());
  const stored = async host => (await world.json('accounts.json').catch(() => ({})))[host];
  const port = () => new URL(world.server.url).port;

  test('signs up, then signs in with the same password next time', async () => {
    const site = `new.example.com:${port()}`;
    const page = await world.open(world.url('new.example.com', '/account'));
    await world.start(page);
    assert.equal((await world.rest(page)).message, READY);
    assert.equal((await stored(site)).state, 'active');

    const again = await world.open(world.url('new.example.com', '/account?mode=in'));
    await world.start(again);
    assert.equal((await world.rest(again)).message, READY);
    assert.equal(await again.evaluate('Object.keys(JSON.parse(localStorage.users)).length'), 1);
    assert.equal(await again.evaluate('localStorage.attempts'), '1');
  });

  test('leaves the code from the email to the user, then signs in', async () => {
    const page = await world.open(world.url('mail.example.com', '/account?mode=in&verify'));
    await world.start(page);
    assert.match((await world.rest(page)).message, /sent you an email or a code/);
    assert.equal(await page.evaluate('document.getElementById("code").value'), '');
    await page.click('#ok');
    assert.equal((await world.rest(page, ['ready'])).message, READY);
    assert.equal((await stored(`mail.example.com:${port()}`)).state, 'active');
  });

  test('an account made earlier by hand: one try, no lock-out, no password kept that does not work', async () => {
    const page = await world.open(world.url('old.example.com', '/account?mode=form'));
    await page.evaluate('localStorage.users = JSON.stringify({ "ada@example.edu": "by hand" })');
    await page.goto(world.url('old.example.com', '/account?mode=in'));
    page.url = world.url('old.example.com', '/account?mode=in');
    await world.start(page);
    assert.match((await world.rest(page)).message, /already have an account here with ada@example.edu/);
    assert.equal(await stored(`old.example.com:${port()}`), undefined);

    // With the right password from the settings page it signs in. A wrong one is tried once.
    const save = password => world.send({ type: 'call', method: 'account.save', params: { site: `old.example.com:${port()}`, email: 'ada@example.edu', password } });
    await save('wrong');
    await world.send({ type: 'stop', tabId: page.tab });
    await page.goto(page.url);
    await world.start(page);
    assert.match((await world.rest(page)).message, /did not accept the saved password/);
    assert.equal(await page.evaluate('localStorage.attempts'), '1');
    await save('by hand');
    await world.send({ type: 'page', tabId: page.tab, command: 'continue' });
    assert.equal((await world.rest(page, ['ready'])).message, READY);
  });

  test('presses a link that does nothing once, not for ever', { timeout: 40_000 }, async () => {
    const page = await world.open(world.url('stuck.example.com', '/account?mode=stuck'));
    await world.send({ type: 'call', method: 'account.save', params: { site: `stuck.example.com:${port()}`, email: 'ada@example.edu', password: 'by hand' } });
    await world.start(page);
    assert.match((await world.rest(page)).message, /pressed Sign in, but the page stayed as it was/);
    await new Promise(resolve => setTimeout(resolve, 2500));
    assert.equal(await page.evaluate('window.pressed'), 1);
  });

  test('the password the user has everywhere', { timeout: 60_000 }, async () => {
    const OWN = 'My-0wn-Password', call = (method, params) => world.send({ type: 'call', method, params });
    const visit = async (host, users, mode) => {
      const page = await world.open(world.url(host, '/account?mode=form'));
      await page.evaluate(`localStorage.users = '${JSON.stringify(users)}'`);
      page.url = world.url(host, `/account?mode=${mode}`);
      await page.goto(page.url);
      await world.start(page);
      return { page, run: await world.rest(page), account: await stored(`${host}:${port()}`), attempts: await page.evaluate('localStorage.attempts ?? "0"') };
    };
    await call('account.set_own', { password: OWN });

    const fresh = await visit('own1.example.com', {}, 'up');
    assert.deepEqual([fresh.run.message, fresh.account.state], [READY, 'active']);
    assert.equal(await fresh.page.evaluate('JSON.parse(localStorage.users)["ada@example.edu"]'), OWN);

    // The site says there is an account already: one try to sign in with the same password
    const mine = await visit('own2.example.com', { 'ada@example.edu': OWN }, 'up');
    assert.deepEqual([mine.run.message, mine.account?.state, mine.attempts], [READY, 'active', '1']);
    const other = await visit('own3.example.com', { 'ada@example.edu': 'another one' }, 'up');
    assert.match(other.run.message, /Your own password does not open the account/);
    assert.deepEqual([other.account?.state, other.attempts], ['refused', '1']);

    // Applied there before Preflight: signs in without asking, once
    const table = path.join(world.home, 'mine.csv');
    await writeFile(table, `Company,Title,URL,Applied\n${['own4', 'own5'].map(name => `Acme,Tester,${world.url(`${name}.example.com`, '/jobs/1')},2026-12-01`).join('\n')}\n`);
    await call('profile.set', { path: 'documents.tracker', value: table });
    const before = await visit('own4.example.com', { 'ada@example.edu': OWN }, 'up');
    assert.deepEqual([before.run.message, before.account?.state, before.attempts], [READY, 'active', '1']);
    const changed = await visit('own5.example.com', { 'ada@example.edu': 'another one' }, 'in');
    assert.match(changed.run.message, /Your own password does not open the account/);
    assert.deepEqual([changed.account?.state, changed.attempts], ['refused', '1']);
    await world.send({ type: 'page', tabId: changed.page.tab, command: 'continue' });
    await world.app.waitFor(async tab => /does not open. Sign in/.test((await chrome.storage.session.get(`run:${tab}`))[`run:${tab}`]?.message), 10_000, changed.page.tab);
    assert.equal(await changed.page.evaluate('localStorage.attempts'), '1', 'and not again after Continue');
    await call('account.set_own', { password: '' });
  });

  test('creates nothing when the user has turned that off', async () => {
    await world.send({ type: 'call', method: 'profile.set', params: { path: 'settings.create_accounts', value: false } });
    const page = await world.open(world.url('off.example.com', '/account'));
    await world.start(page);
    assert.match((await world.rest(page)).message, /Sign in or create an account/);
    assert.equal(await stored(`off.example.com:${port()}`), undefined);
  });
});
