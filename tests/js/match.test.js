import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { SENSITIVE, classify, forbidsAi, isSensitive, onlyTerms, plainStatement } from '../../extension/content/match.js';

// Questions from real application forms, with the company names changed.
const CASES = {
  'name.first': ['First Name*', 'Legal First Name', 'Given Name(s)'],
  'name.last': ['Last Name *', 'Family name', 'Surname'],
  'name.full': ['Name', 'Full name', 'What is your full legal name?', 'Your Name:', 'First and last name'],
  'name.preferred': ['Preferred First Name', "Preferred First Name: Enter the name you go by—even if it's your legal name."],
  'contact.email': ['Email', 'E-mail address', 'Please provide your university email address.'],
  'contact.phone': ['Phone', 'Mobile Phone Number', 'Cell'],
  'contact.phone_type': ['Phone Device Type'],
  'contact.phone_country': ['Country Phone Code', 'Phone country'],
  'contact.phone_extension': ['Phone Extension'],
  'links.linkedin': ['LinkedIn Profile', 'What is your LinkedIn profile URL? If applicable, please share the link.'],
  'links.github': ['Github Link', 'Website (e.g., Github)'],
  'links.website': ['Website', 'Website/Portfolio', 'What is your personal website or online portfolio? If applicable, please share the link.'],
  'address.line1': ['Address Line 1', 'Street Address', 'Address'],
  'address.line2': ['Address Line 2', 'Apt / Suite'],
  'address.city': ['City', 'City/Town'],
  'address.state': ['State', 'State/Province/Region'],
  'address.postal': ['Postal/ZIP Code', 'Zip Code'],
  'address.city_state': ['Where are you currently located?', 'Please provide your city and state of residence.'],
  'education.gpa': ['GPA:', 'What is your GPA on a 4-point scale?', 'GPA (Undergraduate)'],
  'education.end': ['Graduation Date (MM/YYYY)', 'What year did you graduate or are expected to graduate?', 'If you are currently enrolled in a university or program, when do you expect to graduate or complete your program? (Select the closest date.)', 'When do you expect to finish your academic studies?'],
  'education.school': ['What is the name of your university?', 'What university are you currently studying at or have most recently graduated from?', 'School'],
  'education.major': ['Major/Field of study', 'What is your major?', 'Discipline'],
  'history.source': ['How did you hear about Acme?', 'How did you first learn about Acme as an employer?'],
  'availability.start': ['Desired Start Date', 'When are you able to join Acme as an intern? (12 week minimum)'],
  'availability.end': ['When do you plan on ending your internship?'],
  'availability.dates': ['What is your desired start date and end date?'],
  'availability.salary': ['Desired Compensation', 'What are your salary expectations?'],
  follow_up: ['If other, please specify', 'If you answered "Yes" above, please specify relevant details (company name, job title, deadline date).', 'Legal Name (if different than above)'],
};
const CHOICES = {
  'auth.authorized': ['Are you legally authorized to work in the United States?', 'U.S. WORK AUTHORIZATION', 'Do you have the right to work in the UK?'],
  'auth.no_sponsorship': ['Are you authorized to work in the United States without sponsorship?', 'Are you currently authorized to work in the United States, on a full time basis without restriction?', 'Are you legally authorized to work in the United States for any US employer now and in the future?'],
  'auth.sponsorship': ['Will you now or in the future require sponsorship for employment visa status (e.g., H-1B visa status)?', 'Would you require visa sponsorship at any time in the future?', 'Will you now or in the future require Acme to sponsor you in the UK?'],
  'auth.any_employer': ['Are you currently authorized to work for all employers in the country where this job is based?'],
  'auth.us_person': ['Are you a US citizen, US national, legal permanent resident, asylee, or refugee?', 'EXPORT CONTROLS: This position may require access to information and technology subject to U.S. export controls. Are you a U.S. person?'],
  'auth.us_citizen': ['Are you a US Citizen?'],
  'auth.status': ['What is your current work authorization status in the United States?', 'Citizenship Status'],
  'auth.cpt': ['Will you require CPT Authorization from your school to work as an intern?'],
  'consent.agree': ['Privacy Policy', 'I certify that the information I have provided is correct to the best of my knowledge.', 'By clicking the “I Accept” button, you confirm that you have read our notice'],
  'consent.sms': ['By selecting YES, I consent to receive recruiting SMS messages from Acme at the phone number provided on my job application.'],
  'eeo.pronouns': ['What are your preferred pronouns?'],
  'eeo.race': ['Race', 'What is your ethnicity?'],
  'eeo.veteran': ['Veteran Status'],
  'eeo.disability': ['Disability Status'],
  'history.worked_here': ['Have you ever worked for Acme before, as an employee or a contractor/consultant?', 'Are you a current or former Acme employee?'],
  'history.relatives': ['Do you have any relatives employed by Acme?'],
  'history.knows': ['Do you know anyone at Acme?', 'Do you know any current or former employee of Acme?', 'Do you know anyone that currently works for Acme? Note: The purpose of this question is to evaluate if there will be any conflicts of interest.'],
  'history.referred': ['Were you referred to Acme by a current employee?'],
  'history.noncompete': ['Are you subject to any restrictive covenants (e.g., non-compete or non-solicitation agreements)?'],
  'availability.relocate': ['Are you willing to relocate to Austin, Texas for this job?'],
  'availability.onsite': ['Are you willing to work in the office 5-days a week?', 'Are you able to commute to Seattle, WA for an in-person internship?'],
  'availability.over_18': ['Are you at least 18 years of age?', 'Do you meet the minimum age requirement for unrestricted employment in the country for which you are applying?'],
  'education.enrolled': ['Are you currently a student?', 'Are you currently enrolled in a university or program and will return to the program upon completion of internship?'],
  'education.level': ['Which level of degree are you currently pursuing?', 'What is your current level of study?'],
  'education.completed': ['Highest Level of Education Obtained'],
};

// These look like something a rule knows but need to be read. A rule here would give a wrong answer.
const OPEN = {
  text: ['Why did you want to become an engineer in your respective discipline?', 'What year did you graduate high school?', 'Tell us about a project on GitHub you are proud of and describe your part in it.'],
  select: ['Are you currently enrolled at Northwest State University?',
    'Are you able to be onsite in San Carlos, CA from Feb 1st - Feb 5th, 2027?', 'How would you describe your current level of experience using AI tools?', 'Would you need to relocate to work regularly from this office?',
    'If not 18 years old, can you furnish a state work permit?', 'Are you a member of any of these student groups?', 'What Acme sponsored conferences have you attended?'],
};

for (const [kind, cases] of [['text', CASES], ['select', CHOICES]]) {
  for (const [key, labels] of Object.entries(cases)) {
    test(`${kind}: ${key}`, () => {
      for (const label of labels) assert.equal(classify({ label, kind }), key, label);
    });
  }
}

test('questions that need reading have no rule', () => {
  for (const [kind, labels] of Object.entries(OPEN)) {
    for (const label of labels) assert.equal(classify({ label, kind }), null, label);
  }
});

test('labels inside a repeated block', () => {
  const at = (kind, label) => classify({ label, kind: 'text', section: { kind, index: 1 } });
  assert.equal(at('experience', 'Job Title*'), 'experience[].title');
  assert.equal(at('experience', 'I currently work here'), 'experience[].current');
  assert.equal(at('education', 'School or University'), 'education[].school');
  assert.equal(at('education', 'Overall Result (GPA)'), 'education[].gpa');
  assert.equal(at('experience', 'Favorite color'), null);
});

test('where an employer is and how to reach it is not its name', () => {
  const at = (label, kind = 'experience') => classify({ label, kind: 'text', section: { kind, index: 0 } })?.split('.')[1] ?? null;
  const parts = { company: ['Employer', 'Employer Name', 'Company*', 'Company / Organization', 'Name of Employer', 'Employer Name and Address', 'What company did you work for?', 'Current Employer'],
    country: ['Employer Country', 'Company Country/Region', 'Country', 'Country or Region'], state: ['Employer State or Province', "Employer's State", 'State/Province'],
    city: ['Employer City', 'Company City/Town', 'City'], location: ['Company Location', 'Job Location', 'Employer City, State'], title: ['Job Title', 'Position', 'Role'], current: ['Is this your current employer?'] };
  for (const [part, labels] of Object.entries(parts)) for (const label of labels) assert.equal(at(label), part, label);
  for (const label of ['Employer Address', 'Employer Phone Number', 'Employer Zip Code', 'Company Website', 'Type of Organization', 'Company Industry', 'May we contact this employer?', 'Employer Contact Name', 'Supervisor Title', 'Reason for leaving this position', 'Position Type']) assert.equal(at(label), null, label);
  const school = { school: ['School', 'School Name', 'College/University', 'Name of Institution'], country: ['School Country'], state: ['School State or Province'], city: ['University City'], location: ['School Location'] };
  for (const [part, labels] of Object.entries(school)) for (const label of labels) assert.equal(at(label, 'education'), part, label);
  for (const label of ['School Address', 'School Type']) assert.equal(at(label, 'education'), null, label);
});

test('documents', () => {
  assert.equal(classify({ label: 'Resume/CV', kind: 'file' }), 'docs.resume');
  assert.equal(classify({ label: 'Cover Letter', kind: 'file' }), 'docs.cover_letter');
  assert.equal(classify({ label: 'Please upload a copy of an unofficial undergraduate transcript.', kind: 'file' }), 'docs.transcript');
  assert.equal(classify({ label: 'Work sample', kind: 'file' }), null);
});

test('sensitive questions', () => {
  for (const label of ['Date of birth', 'Please provide visa status and expiration if applicable.', 'Gender', 'Have you ever been convicted of a crime?']) {
    assert.ok(isSensitive({ label, kind: 'text' }), label);
  }
  assert.ok(!isSensitive({ label: 'Why do you want to join us?', kind: 'textarea' }));
});

test('questions that only the user can know the answer to', () => {
  const text = label => classify({ label, kind: 'text' });
  assert.equal(text('Has someone at Acme referred you for this role? If so, please include their name here:'), 'history.referrer');
  assert.equal(text('Referred by'), 'history.referrer');
  assert.equal(text('X'), 'links.other');
  assert.equal(text('If you attended an on-campus or virtual event, which did you attend?'), 'follow_up');
  assert.notEqual(text('Please provide the names of three references'), 'history.referrer');
});

test('a harmless question with sensitive choices', () => {
  const options = ['Yes, I have a disability, or have had one in the past', 'No, I do not have a disability', 'I do not want to answer'];
  const field = { label: 'Please check one of the boxes below:', kind: 'checkboxes', options };
  assert.equal(classify(field), 'eeo.disability');
  assert.ok(isSensitive(field));
  assert.ok(isSensitive({ label: 'Which applies to you?', kind: 'select', options: ['I am a U.S. citizen', 'Other'] }));
  assert.ok(isSensitive({ label: 'Are you a Singapore permanent resident?', kind: 'radio', options: ['Yes', 'No'] }));
  const schools = [...Array(60).keys()].map(n => `University ${n}`).concat('Hispanic-American College', 'Veterans College');
  assert.ok(!isSensitive({ label: 'Which one did you attend?', kind: 'select', options: schools }));
});

test('the helper refuses the same questions', async () => {
  const python = await readFile(new URL('../../host/preflight/writer.py', import.meta.url), 'utf8');
  const parts = [.../SENSITIVE = re\.compile\(([\s\S]*?), re\.I\)/.exec(python)[1].matchAll(/r"(.*?)"/g)].map(match => match[1]).join('');
  assert.equal(parts, SENSITIVE.source);
});

test('employers who ask for answers without AI', () => {
  for (const text of ['We want to hear your answers in your own voice, so we kindly ask that you do not use AI to write your responses.',
    'I understand the use of artificial intelligence (AI) during any part of the recruiting process is not permitted and will result in the immediate disqualification.',
    'Please answer without the help of ChatGPT.']) assert.ok(forbidsAi(text), text);
  for (const text of ['How has AI changed the way you approach your work?', 'We do not build AI. We use Python.', 'You will use AI tools every day.']) assert.ok(!forbidsAi(text), text);
});

test('terms and privacy, and what is more than that', () => {
  const terms = (label, options) => onlyTerms({ label, options });
  for (const label of ['I agree with the terms and conditions', 'I have read and understood the Privacy Policy', 'I consent to the processing of my personal data for this application', 'Yes, I have read and consent to the terms and conditions']) assert.ok(terms(label), label);
  assert.ok(terms('Applicant Privacy Notice', ['I acknowledge']));
  for (const label of ['I certify that the information is true and agree to the terms', 'I agree to the terms and to a background check', 'By signing I accept the terms and conditions', 'I accept the terms of the arbitration agreement',
    'I agree to the privacy policy and to receive marketing emails', 'I agree to the terms and to SMS messages', 'Keep my personal data for future opportunities', 'I authorize Acme to release my personal information', 'I agree not to discuss the interview, and to the privacy policy', 'I am over 18']) assert.ok(!terms(label), label);
});

test('codes and what a postal code is not', () => {
  const text = label => classify({ label, kind: 'text' });
  for (const label of ['Verification code', 'Enter code', 'PIN', 'One-time passcode', 'Confirmation code']) assert.equal(text(label), 'account.code', label);
  assert.equal(text('Postal Code Extension'), 'address.postal_extension');
  assert.equal(text('Zip+4'), 'address.postal_extension');
  assert.equal(text('Postal Code'), 'address.postal');
  assert.equal(text('Country code'), 'contact.phone_country');
  assert.ok(isSensitive({ label: 'Verification code', kind: 'text' }), 'Claude is never asked for a code');
});

test('a colon at the end of a label changes nothing', () => {
  for (const [label, key] of [['Country/Region of Residence:', 'address.country'], ['City :', 'address.city'], ['First Name:', 'name.first'], ['Country/Region Code:', 'contact.phone_country']]) assert.equal(classify({ label, kind: 'text' }), key, label);
});

test('who may see the profile and who may write is not the same question as the terms', () => {
  assert.equal(classify({ label: 'Make My Profile Visible to:', kind: 'radio' }), 'consent.visible');
  assert.equal(classify({ label: 'Hear more about career opportunities', kind: 'checkbox' }), 'consent.pool');
  assert.equal(classify({ label: 'How did you hear about this career opportunity?', kind: 'select' }), 'history.source');
});

test('the source of an application', () => {
  for (const label of ['Source', 'Source Type', 'How did you hear about us?']) assert.equal(classify({ label, kind: 'select' }), 'history.source', label);
  assert.notEqual(classify({ label: 'Source control you have used', kind: 'text' }), 'history.source');
});

test('a page with nothing but a statement', () => {
  assert.ok(plainStatement('By registering you allow us to keep your personal information. We may contact you about positions that match your skills and background.'));
  assert.ok(!plainStatement('We keep your personal information. I certify that my answers are true and complete.'));
  assert.ok(!plainStatement('We keep your personal data and may run a background check.'));
  assert.ok(!plainStatement('Any dispute about your personal data goes to arbitration.'));
  assert.ok(!plainStatement('Employment is at will.'), 'says nothing about data');
});
