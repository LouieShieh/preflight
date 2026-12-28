import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

import { label, routes } from './pages.js';
import { install } from './setup.js';

describe('a whole form', () => {
  let world;
  before(async () => { world = await install({ routes }); });
  after(() => world?.close());

  test('fills a form in a background tab, writes the letter and stops at Submit', async () => {
    const page = await world.open(world.url('job-boards.greenhouse.io', '/greenhouse.html'), { hidden: true });
    await world.start(page);
    const run = await world.rest(page);
    assert.equal(run.message, 'Everything is filled in. Read it once more, then press Submit application.');
    assert.equal(label(run, 'What is your current visa status?').value, 'F-1 student', 'the question that appeared later is answered too');
    assert.equal(label(run, 'Cover Letter').source, 'claude');
    assert.match(run.letter.path, /letters\/Acme\/.*\.pdf$/);
    assert.equal(await page.evaluate('document.getElementById("cover_letter").files[0].name'), run.letter.name);
    assert.equal(await page.evaluate('document.getElementById("resume").files[0].size > 1500000'), true);
    assert.equal(await page.evaluate('window.submitted'), 0);

    // The visa question never reached Claude
    const asked = (await world.claudeCalls()).map(call => call.prompt).join('\n');
    assert.match(asked, /Why do you want to work at Acme/);
    assert.doesNotMatch(asked, /visa|sponsorship|Gender/);

    // Change an answer from the side panel; it is used again next time
    const { id } = label(run, 'Why do you want to work at Acme?');
    await world.send({ type: 'page', tabId: page.tab, command: 'put', params: { id, value: 'Because parcels fascinate me.', remember: true } });
    assert.equal(await page.evaluate('document.getElementById("question_6").value'), 'Because parcels fascinate me.');
    assert.equal((await world.json('answers.json'))[0].answer, 'Because parcels fascinate me.');
    const again = await world.open(world.url('job-boards.greenhouse.io', '/greenhouse.html?again'));
    await world.start(again);
    const second = await world.rest(again);
    assert.deepEqual([label(second, 'Why do you want to work at Acme?').source, label(second, 'Why do you want to work at Acme?').value], ['saved', 'Because parcels fascinate me.']);
  });

  test('reads questions and choices the way unusual forms write them', async () => {
    const page = await world.open(world.url('jobs.acme.com', '/odd.html'));
    await world.start(page);
    const run = await world.rest(page);
    const value = name => label(run, name)?.value;
    assert.deepEqual(['Full Name', 'Email Address', 'Date Available'].map(value), ['Ada Lovelace', 'ada@example.edu', '20 May 2027']);
    assert.equal(await page.evaluate('phone.value.replace(/\\D/g, "")'), '12405550100');
    assert.equal(value('Veteran status'), 'I DON’T WISH TO ANSWER');
    assert.equal(value('Will you now or in the future need visa sponsorship?'), 'YES');
    assert.deepEqual(await page.evaluate('[work_yes, work_no, referred_yes, referred_no].map(box => box.checked)'), [true, false, false, false]);
    assert.equal(await page.evaluate('transcript.files[0]?.name'), 'Ada_Resume.pdf', 'accept="pdf" without a dot');
    assert.deepEqual(await page.evaluate('[employer.value, from.value.slice(0, 7)]'), ['Analytical Engines', '2026-10'], 'the start of that job, not of the internship');
    assert.equal(await page.evaluate('boss.value'), '', 'nobody makes up a supervisor');
    // Two choices without any text: never guess
    assert.equal(await page.evaluate('document.querySelectorAll("[name=color]:checked").length'), 0);
    assert.match(label(run, 'Pick a color').note, /can't read the choices/);
    assert.match(label(run, 'Please provide the name and email address of a reference.').note, /no references/);
    assert.deepEqual([run.phase, await page.evaluate('window.submitted ?? 0')], ['needs_you', 0]);
  });

  test('finds the form inside a frame of a company site', async () => {
    const page = await world.open(world.url('careers.acme.com', '/embedded'));
    await world.start(page);
    const run = await world.rest(page);
    assert.equal(run.phase, 'ready', run.message + run.open);
    assert.equal(await page.evaluate('document.querySelector("iframe").contentDocument.getElementById("first_name").value'), 'Ada');
  });
});

describe('without Claude', () => {
  let world;
  before(async () => { world = await install({ routes, claude: 'signed_out' }); });
  after(() => world?.close());

  test('fills everything else and says how to sign in', async () => {
    const page = await world.open(world.url('job-boards.greenhouse.io', '/greenhouse.html'));
    await world.start(page);
    const run = await world.rest(page);
    assert.equal(run.claude, 'claude_signed_out');
    assert.equal(run.message, '"Why do you want to work at Acme?" needs your answer.');
    assert.equal(label(run, 'Why do you want to work at Acme?').note, 'Claude Code is not signed in.');
    assert.equal(label(run, 'Phone').value, '(240) 555-0100');
  });
});
