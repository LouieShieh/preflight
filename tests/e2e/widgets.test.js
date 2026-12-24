import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { launch } from './chrome.js';
import { serve } from './server.js';

let chrome, server;
before(async () => { [chrome, server] = await Promise.all([launch(), serve()]); });
after(() => Promise.all([chrome?.close(), server?.close()]));

const scanned = page => page.evaluate(async () => {
  const { scan, describe } = await import('/content/scan.js');
  return scan().map(describe);
});

/** Fill the fields of a page by label and return what they hold afterwards, or the error. */
const filled = (page, answers) => page.evaluate(async answers => {
  const { scan, current } = await import('/content/scan.js');
  const { fill, like } = await import('/content/widgets.js');
  const result = {};
  for (const [label, value] of Object.entries(answers)) {
    const field = scan().find(field => field.label === label);
    if (value.like) Object.assign(value, { choose: like(value.like), search: value.search ?? [value.like] });
    if (value.name) value.file = new File([value.body ?? 'x'], value.name, { type: 'application/pdf' });
    try { await fill(field, value); result[label] = current(scan().find(field => field.label === label)); } catch (error) { result[label] = `${error.name}: ${error.message}`; }
  }
  return result;
}, answers);

test('reads a Greenhouse form', async () => {
  const page = await chrome.page(`${server.url}/greenhouse.html`);
  const fields = await scanned(page);
  assert.deepEqual(fields.map(field => `${field.required ? '*' : ''}${field.label} (${field.kind})`), [
    '*First Name (text)', '*Last Name (text)', '*Email (text)', '*Country (combobox)', '*Phone (text)', '*Resume/CV (file)', 'Cover Letter (file)', 'LinkedIn Profile (text)',
    '*Are you legally authorized to work in the United States? (combobox)', '*Will you now or in the future require sponsorship for employment visa status? (combobox)', '*Expected Graduation (combobox)',
    'School (combobox)', '*Why do you want to work at Acme? (textarea)', 'Gender (combobox)', 'Do you agree to our privacy policy? (checkbox)'],
  'the two traps and the hidden follow-up are left out');
  assert.equal(fields.find(field => field.label.startsWith('Why')).maxLength, 800);
  assert.deepEqual(page.errors, []);
});

test('fills a Greenhouse form', async () => {
  const page = await chrome.page(`${server.url}/greenhouse.html`);
  assert.deepEqual(await filled(page, {
    'First Name': { text: 'Ada' }, Phone: { text: '240-555-0100' }, Country: { like: 'United States +1' }, School: { like: 'State University' },
    'Expected Graduation': { like: 'Fall 2028' }, 'Will you now or in the future require sponsorship for employment visa status?': { like: 'Yes' },
    'What is your current visa status?': { text: 'F-1' }, 'Resume/CV': { name: 'resume.pdf' }, 'Cover Letter': { name: 'letter.pages' },
    Gender: { like: 'Robot' }, 'Why do you want to work at Acme?': { text: 'x'.repeat(801) },
  }), {
    'First Name': 'Ada', Phone: '(240) 555-0100', Country: 'United States +1', School: 'State University',
    'Expected Graduation': 'Fall 2028', 'Will you now or in the future require sponsorship for employment visa status?': 'Yes',
    'What is your current visa status?': 'F-1', 'Resume/CV': 'resume.pdf', 'Cover Letter': 'Error: This field does not accept letter.pages (.pdf,.doc,.docx,.txt,.rtf).',
    Gender: 'Error: None of the options fits (Male, Female, Decline To Self Identify…).', 'Why do you want to work at Acme?': 'Error: The answer has 801 characters and the field allows 800.',
  });
  assert.equal(await page.evaluate('window.submitted'), 0);
});

test('reads and fills every kind of control', async () => {
  const page = await chrome.page(`${server.url}/controls.html`);
  const fields = await scanned(page);
  assert.deepEqual(fields.map(field => `${field.required ? '*' : ''}${field.label} (${field.kind})${field.options ? ` ${field.options.join('/')}` : ''}`), [
    '*Full name (text)', '*Are you authorized to work in the United States? (radio) Yes/No', '*Are you currently based in the United States? (buttons) Yes/No', 'Which languages do you use? (checkboxes) Python/Java/COBOL',
    'Where did you study before? (text)', 'State (select) Select.../Maine/Maryland', 'About you (textarea)', 'I agree to the terms (checkbox) I agree to the terms', 'Start date (date)', 'Preferred name (text)']);
  assert.deepEqual(await filled(page, {
    'Full name': { text: 'Ada Lovelace' }, 'Are you authorized to work in the United States?': { choices: ['Yes'] }, 'Are you currently based in the United States?': { choices: ['No'] },
    'Which languages do you use?': { choices: ['Python', 'Java'] }, 'Where did you study before?': { text: 'At home' }, State: { choices: ['Maryland'] }, 'About you': { text: 'First line' },
    'I agree to the terms': { checked: true }, 'Start date': { text: '2027-05-20' }, 'Preferred name': { text: 'Countess' },
  }), {
    'Full name': 'Ada Lovelace', 'Are you authorized to work in the United States?': 'Yes', 'Are you currently based in the United States?': 'No', 'Which languages do you use?': 'Python, Java',
    'Where did you study before?': 'At home', State: 'Maryland', 'About you': 'First line', 'I agree to the terms': 'checked', 'Start date': '2027-05-20', 'Preferred name': 'Countess',
  });
});
