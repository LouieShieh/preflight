import assert from 'node:assert/strict';
import { test } from 'node:test';

import { notices } from '../../extension/content/eligibility.js';
import { payIn } from '../../extension/content/pay.js';

const freshman = { auth: { us_person: false, needs_sponsorship: true }, education: [{ end: '2028-12', year: 'Freshman' }] };
const about = (text, profile = freshman) => notices(text, profile).map(item => item.about);

test('points out what rules the user out', () => {
  assert.deepEqual(about('You must be a U.S. citizen or permanent resident.'), ['citizenship']);
  assert.deepEqual(about('U.S. citizenship is required.'), ['citizenship']);
  assert.deepEqual(about('Ability to obtain a Security Clearance.'), ['clearance']);
  assert.deepEqual(about('Must be able to obtain a security clearance.'), ['clearance']);
  assert.deepEqual(about('We are unable to sponsor or take over sponsorship of an employment visa at this time.'), ['sponsorship']);
  assert.deepEqual(about('This employer will not sponsor work visas (ex: H-1B, F-1/CPT/OPT).'), ['student visas']);
  assert.deepEqual(about('Rising seniors only, please apply with a student email.'), ['class year']);
  assert.deepEqual(about('You will graduate between December 2027 and June 2028.'), ['graduation date']);
});

test('stays quiet when the posting fits or says nothing', () => {
  for (const text of [
    'Graduating between December 2027 and June 2029.', 'Work with senior engineers and junior developers every year.',
    'We are an equal opportunity employer regardless of citizenship or visa status.', 'Visa sponsorship may be available for this role.',
    'Sophomores, juniors and seniors currently pursuing a degree in any year.', 'U.S. citizenship is preferred but not required.', '',
  ]) assert.deepEqual(about(text), [], text);
});

test('one window that fits is enough', () => {
  assert.deepEqual(about('Summer role: graduating between August 2027 and June 2028.\nWinter role: graduating between August 2028 and June 2029.'), []);
});

test('a blank profile or a citizen rules out nothing', () => {
  const text = 'Must be a U.S. citizen. We do not sponsor visas. Graduating by June 2028.';
  assert.deepEqual(about(text, {}), []);
  assert.deepEqual(about(text, { auth: { us_person: true, needs_sponsorship: false } }), []);
});

test('long sentences are cut around the words that matter', () => {
  const [notice] = notices(`${'We build many things and '.repeat(30)} applicants must be US citizens to work here ${'and so on '.repeat(40)}`, freshman);
  assert.ok(notice.text.length < 270 && /must be US citizens/.test(notice.text), notice.text);
});

test('finds the pay of a posting', () => {
  const cases = {
    'The range is $45.00 - $55.00 per hour.': '$45–55/hr', 'US Salary Range $40 — $55 USD': '$40–55/hr', 'Base salary: $120,000 to $150,000': '$120,000–150,000/yr',
    'Monthly Salary of $16,500 plus a signing bonus': '$16,500/mo', 'Compensation: $10000/Mo': '$10,000/mo', '$120k-$150k per year': '$120,000–150,000/yr', 'Pays $42.50 an hour': '$42.50/hr',
    'a stipend of $800 to $900 per week': '$800–900/wk', 'We manage $10 trillion in assets.': '', 'a $5,000 signing bonus': '', 'raised $400 million': '', 'a one-time stipend of $6,000': '',
    'Relocation: $3,000. Hourly rate: $38': '$38/hr', '': '',
  };
  for (const [text, pay] of Object.entries(cases)) assert.equal(payIn(text), pay, text);
});
