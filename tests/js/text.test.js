import assert from 'node:assert/strict';
import test from 'node:test';

import { companyName, spelled } from '../../extension/content/text.js';

test('how a posting writes the name in its address', () => {
  assert.equal(spelled('statestreet', 'At State Street, we help investors. State Street\'s people…'), 'State Street');
  assert.equal(spelled('bostondynamics', 'Join (Boston Dynamics)!'), 'Boston Dynamics');
  assert.equal(spelled('acme', 'the acme of craft'), null, 'a word, not a name');
  assert.equal(spelled('boseallaboutme', 'Bose is all about sound'), null);
  assert.equal(spelled('', 'Anything'), null);
});

test('the company behind a legal entity', () => {
  assert.equal(companyName('statestreet', 'SSB&T', 'At State Street, we help investors.'), 'State Street');
  assert.equal(companyName('acme', '0042 Acme Robotics, Inc.', 'Acme is hiring.'), 'Acme Robotics');
  assert.equal(companyName('boseallaboutme', 'Bose Corporation', 'Bose makes sound.'), 'Bose Corporation');
  assert.equal(companyName('acme', undefined, ''), '');
});
