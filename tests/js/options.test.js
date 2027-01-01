import assert from 'node:assert/strict';
import test from 'node:test';

import * as o from '../../extension/content/options.js';

test('the way to be contacted', () => {
  const options = ['Select One', 'Email only', 'Email & SMS (*I agree to receive text messages from Acme about my application)'];
  assert.equal(o.pickChannel(options, false), options[1]);
  assert.equal(o.pickChannel(options, true), options[2]);
  assert.equal(o.pickChannel(['SMS', 'E-mail', 'Phone'], false), 'E-mail');
  assert.equal(o.pickChannel(['SMS', 'Phone'], false), null);
});

const YES_NO = ['Select...', 'Yes', 'No'];

test('plain and qualified yes and no', () => {
  assert.equal(o.yesNo(YES_NO, true), 'Yes');
  assert.equal(o.yesNo(['No', 'Yes', 'Not sure'], false), 'No');
  assert.equal(o.yesNo(['Yes, I confirm', 'No'], true), 'Yes, I confirm');
  assert.equal(o.yesNo(['Yes, I already live nearby', 'Yes, I will move', 'No'], true), null, 'two kinds of yes');
  assert.equal(o.yesNo(['None of the above', 'N/A'], false), null);
});

test('a name with a remark in brackets', () => {
  assert.equal(o.pick(['SQL Server', 'SQL (Programming Language)', 'MySQL'], 'SQL'), 'SQL (Programming Language)');
  assert.equal(o.pick(['C (Programming Language)', 'C++ (Programming Language)'], 'C++'), 'C++ (Programming Language)');
  assert.equal(o.pick(['Bash (Unix Shell)', 'Bash (Video Game)'], 'Bash'), null, 'two of them');
});

test('declining', () => {
  for (const text of ['Decline To Self Identify', "I don't wish to answer", 'Prefer not to say', 'I do not want to answer', 'Choose not to disclose']) {
    assert.equal(o.decline(['Male', 'Female', text]), text);
  }
  assert.equal(o.decline(['Yes', 'No']), null);
});

test('sponsorship statements', () => {
  const three = ['No – I am authorized to work and will not require sponsorship now or in the future', 'Yes – I am authorized to work now, but will require sponsorship in the future', 'Yes – I am not currently authorized to work in the U.S. and require sponsorship'];
  assert.equal(o.sponsorship(YES_NO, true, null), 'Yes');
  assert.equal(o.sponsorship(three, false, null), three[0]);
  assert.equal(o.sponsorship(three, true, null), null, 'which yes depends on something the profile does not say');
  assert.equal(o.sponsorship(three, true, false), three[1]);
  assert.equal(o.sponsorship(['Now or at any point in the future, I will require visa sponsorship to work', 'I am eligible to work in the United States without sponsorship'], true, null),
    'Now or at any point in the future, I will require visa sponsorship to work');
});

test('export control categories', () => {
  const list = ['A United States citizen or national', 'A person lawfully admitted for permanent residence', 'A person admitted as a refugee', 'None of the above'];
  assert.equal(o.usPerson(list, false), 'None of the above');
  assert.equal(o.usPerson(list, true), null, 'the category is for the user to pick');
  assert.equal(o.usPerson(YES_NO, false), 'No');
});

test('immigration status', () => {
  assert.equal(o.status(['U.S. Citizen', 'H-1B Visa', 'F-1 Student Visa (OPT/CPT)', 'TN Visa'], 'F-1 student'), 'F-1 Student Visa (OPT/CPT)');
  assert.equal(o.status(['US Citizen', 'F-1 with OPT', 'F-1 With STEM OPT Extension', 'H-1B'], 'F-1 student'), null, 'being on OPT is a different status');
  assert.equal(o.status(['H1B', 'TN', 'F1', 'F1-OPT'], 'F-1 student'), 'F1');
  assert.equal(o.status(['H1B', 'F1 - OPT'], 'F-1 student'), null);
});

test('graduation dates in all their shapes', () => {
  const december = [
    [["I've already graduated", 'January 2028 - July 2028', 'August 2028 - December 2028', 'January 2029 - July 2029'], 'August 2028 - December 2028'],
    [['December 2027 - August 2028', 'Before December 2027', 'September 2028 or later'], 'September 2028 or later'],
    [['Spring/Summer 2028', 'Fall/Winter 2028', 'Anything AFTER Spring/Summer 2029'], 'Fall/Winter 2028'],
    [['Fall 2028', 'Winter 2028', 'Spring 2029'], 'Fall 2028'], [['2028 - Spring', '2028 - Fall', '2029 - Spring'], '2028 - Fall'],
    [['11/2028', '12/2028', '01/2029'], '12/2028'], [['May/June 2028', 'December 2028', 'January 2029 or later'], 'December 2028'],
    [['2027', '2028', '2029'], '2028'], [['2025', '2026', '2027 & later'], '2027 & later'], [['January', 'November', 'December'], 'December'],
  ];
  for (const [options, wanted] of december) assert.equal(o.pickDate(options, '2028-12'), wanted);
  assert.equal(o.pickDate(['Spring 2028', 'Fall 2028', 'Spring 2029'], '2029-05'), 'Spring 2029');
  assert.equal(o.pickDate(['2026', '2027', 'Already graduated'], '2028-12'), null);
  assert.equal(o.pickDate(['Winter 2026/27 (on or before Jan 31, 2027)', 'Before 2026', 'After Jan 31, 2027'], '2028-12'), 'After Jan 31, 2027');
});

test('the first start date after you are free', () => {
  const weeks = ['Monday, May 10, 2027 - July 30, 2027', 'Monday, May 31, 2027 - August 20, 2027', 'Monday, June 14, 2027 - September 3, 2027'];
  assert.equal(o.pickStart(weeks, '2027-05-20'), weeks[1]);
  assert.equal(o.pickStart(weeks, '2027-07-01'), null);
});

test('grade ranges never round up', () => {
  for (const [options, wanted] of [
    [['Below 3.2', '3.61 - 3.7', '3.71 - 3.8'], '3.71 - 3.8'], [['3.7 or Higher', '3.5 - 3.6'], '3.7 or Higher'], [['3.8+', '3.41 - 3.79', 'Below 3.4'], '3.41 - 3.79'],
    [['Over 3.9', '3.8 - 3.89', '3.7 - 3.79'], '3.7 - 3.79'], [['4.0 out of 4.0', '3.8 out of 4.0', '3.7 out of 4.0'], null], [['3.80', '3.75', '3.70'], '3.75'], [['< 3.0', '3.0 - 3.4', '3.5 - 3.9'], '3.5 - 3.9'],
  ]) assert.equal(o.pickGpa(options, '3.75'), wanted);
  assert.equal(o.pickGpa(['3.5 - 4.0'], ''), null);
});

test('degree, class year, state, country', () => {
  const degree = 'Bachelor of Science';
  assert.equal(o.pickDegree(['High School', 'Undergraduate', "Master's", 'PhD'], degree), 'Undergraduate');
  assert.equal(o.pickDegree(['BA currently pursuing', 'BA received', 'BS currently pursuing', 'BS received', 'MS currently pursuing'], degree), 'BS currently pursuing');
  assert.equal(o.pickDegree(["Associate's Degree", "Bachelor's Degree", "Master's Degree"], degree), "Bachelor's Degree");
  assert.equal(o.pick(['U-SQL', 'SQLCLR', 'SQL MP', 'Structured Query Language (SQL)', 'SQLite'], 'SQL'), 'Structured Query Language (SQL)');
  assert.equal(o.pickDegree(['Bachelors or Equivalent Experience', 'High School Diploma', "Diploma to a Bachelor's Degree", "Bachelor to Master's Degree", 'GED', 'Bachelors', 'Masters'], degree), 'Bachelors');
  assert.equal(o.pickCompleted(['High School Diploma or GED', 'Some College, No Degree', "Bachelor's Degree"], degree), 'Some College, No Degree');
  for (const [wanted, ...others] of [
    ['BS', 'BA', 'High School Diploma', 'MS', 'PhD'], ['Bachelor', 'Masters', 'Associates'], ['B.Sc.', 'B.Tech', 'B.E.', 'B.A.'], ['Baccalaureate', 'Master'], ['4 Year Degree', '2 Year Degree', 'Graduate Degree'],
    ['Bachelor of Science (B.S.)', 'Bachelor of Business Administration (B.B.A.)', 'Bachelor of Arts (B.A.)', 'Bachelor of Applied Science (B.A.S.)', 'Trade Program', 'Associate of Science (A.S.)'],
    ['BS - Bachelor of Science', 'BSN - Bachelor of Science in Nursing', 'BA - Bachelor of Arts'], ['Bachelors - Science', 'Bachelors - Arts', 'Masters - Science'], ["Bachelor's (BA/BS)", "Master's (MA/MS)"],
  ]) assert.equal(o.pickDegree([...others, wanted], degree), wanted);
  assert.equal(o.pickDegree(['Bachelor of Engineering', 'Bachelor of Commerce'], degree), null, 'another degree is not taken');
  assert.equal(o.pickYear(['Undergrad, first-year', 'Undergrad, second-year', 'PhD, first-year'], 'Freshman'), 'Undergrad, first-year');
  assert.equal(o.pickState(['CA', 'MD', 'ME'], 'Maryland'), 'MD');
  const home = { city: 'College Park', state: 'Maryland' };
  assert.equal(o.pickPlace(['College Park, GA, USA', 'College Park, MD, USA', 'College Park Woods, College Park, MD, USA'], home), 'College Park, MD, USA');
  assert.equal(o.pickPlace(['College Park, Maryland, United States', 'College Park, Georgia, United States'], home), 'College Park, Maryland, United States');
  assert.equal(o.pickPlace(['College Park, GA, USA'], home), null);
  assert.equal(o.pickState(['Maine, USA (No)', 'Maryland, USA (Yes)'], 'Maryland'), 'Maryland, USA (Yes)');
  assert.equal(o.pickCountry(['United Arab Emirates', 'United Kingdom', 'United States of America'], 'United States'), 'United States of America');
  assert.equal(o.pickCountry(['United States +1', 'Canada +1'], 'United States'), 'United States +1');
});

test('another campus is another school', () => {
  const mine = 'University of Maryland, College Park';
  const others = ['University of Maryland - Baltimore', 'University of Maryland Global Campus', 'University of Maryland - University College'];
  assert.equal(o.pickSchool(others, mine), null);
  for (const same of ['University of Maryland - College Park', 'University of Maryland-College Park', 'University of Maryland College Park (UMD)', 'UNIVERSITY OF MARYLAND COLLEGE PARK', 'University of Maryland, College Park, MD', 'University of Maryland']) assert.equal(o.pickSchool([...others, same], mine), same);
  assert.equal(o.pickSchool(['University of Maryland', 'University of Maryland - College Park'], mine), 'University of Maryland - College Park');
  assert.equal(o.pickSchool(['State University - West', 'State College'], 'State University'), null);
  assert.equal(o.pickSchool(['MIT', 'RIT'], 'RIT'), 'RIT');
  assert.equal(o.pickSchool(['Massachusetts Institute of Technology (MIT)'], 'Massachusetts Institute of Technology'), 'Massachusetts Institute of Technology (MIT)');
});

test('schools need a close match', () => {
  const list = ['University of Maryland, Baltimore County', 'University of Maryland - College Park', 'University of Michigan'];
  assert.equal(o.pickSimilar(list, 'University of Maryland, College Park'), list[1]);
  assert.equal(o.pickSimilar(['Harvard University', 'Stanford University'], 'University of Maryland, College Park'), null);
});

test('how did you hear about us', () => {
  const mine = ['Company website', 'Job board', 'Internet', 'Other'];
  assert.equal(o.pickSource(['LinkedIn', 'Acme Careers Page', 'Employee Referral'], mine, 'Acme'), 'Acme Careers Page');
  assert.equal(o.pickSource(['School job board (Handshake)', 'Society of Engineers Career Site', 'Search engine (Google, Yahoo, etc.)'], mine), 'Search engine (Google, Yahoo, etc.)');
  assert.equal(o.pickSource(['LinkedIn', 'Glassdoor'], mine), null);
  assert.equal(o.pickSource(['LinkedIn', 'Employee Referral', 'Other'], mine), 'Other');
});

test('options that only look right', () => {
  assert.equal(o.pickCompleted(['Some High School', 'High School Diploma/GED', "Bachelor's Degree"], 'Bachelor of Science'), 'High School Diploma/GED');
  assert.equal(o.pickYear(['Rising Freshman', 'Rising Sophomore', 'Rising Junior', 'Rising Senior'], 'Freshman'), 'Rising Sophomore');
  assert.equal(o.pickYear(['Freshman', 'Sophomore', 'Junior'], 'Freshman'), 'Freshman');
  assert.equal(o.decline(['Asian', 'Other ethnic group; (Prefer not to say or self-describe)']), null);
  assert.equal(o.decline(['Male', 'Female', 'Other/Not declared']), 'Other/Not declared');
  assert.equal(o.yesNo(['Current Employee', 'Current Contractor', 'Neither'], false), 'Neither');
  assert.equal(o.pickSource(['BuiltIn Job Search', 'Conference', 'Other'], ['Company website', 'Job board']), 'Other');
  assert.equal(o.pickSource(['Job Board (e.g., Indeed)', 'Conference', 'Other'], ['Company website', 'Job board']), 'Job Board (e.g., Indeed)');
});

test('a group written in your own words', () => {
  const mine = 'East Asian/ Asian';
  assert.equal(o.pickGroup(['White', 'Asian', 'Two or More Races'], mine), 'Asian');
  assert.equal(o.pickGroup(['White (Not Hispanic or Latino)', 'Asian (Not Hispanic or Latino)'], mine), 'Asian (Not Hispanic or Latino)');
  assert.equal(o.pickGroup(['White', 'Asian or Asian American', 'White and Asian'], 'East Asian'), 'Asian or Asian American');
  assert.equal(o.pickGroup(['1. Hispanic or Latino (United States of America)', '5. Asian (Not Hispanic or Latino) (United States of America)', '7. Two or More Races (Not Hispanic or Latino) (United States of America)'], mine), '5. Asian (Not Hispanic or Latino) (United States of America)');
  assert.equal(o.pickGroup(['East Asian', 'South Asian', 'White'], mine), 'East Asian');
  assert.equal(o.pickGroup(['South Asian', 'White and Asian', 'White'], mine), null);
  assert.equal(o.pickGroup(['White', 'Native Hawaiian or Other Pacific Islander'], 'Native Hawaiian'), 'Native Hawaiian or Other Pacific Islander');
  assert.equal(o.pickGroup(['Man', 'Woman', 'Non-binary'], 'Female'), 'Woman');
  assert.equal(o.pickGroup(['Cisgender man', 'Transgender man'], 'Male'), null);
});

test('an address from the suggestions, never one in another town', () => {
  const suggested = ['7 MAIN STREET, HYATTSVILLE, MARYLAND, 20782', '7 MAIN STREET, COLLEGE PARK, MARYLAND, 20742'], mine = { line1: '7 Main St', city: 'College Park', postal: '20742' };
  assert.equal(o.pickAddress(suggested, mine), suggested[1]);
  assert.equal(o.pickAddress(suggested.slice(0, 1), mine), null);
  assert.equal(o.pickAddress(['77 MAIN STREET, COLLEGE PARK, MARYLAND, 20742'], mine), null);
  assert.equal(o.pickAddress(['7 Main Street'], mine), '7 Main Street');
  assert.equal(o.pickAddress(suggested, {}), null);
});

test('a calling code and an agreement', () => {
  assert.ok(o.isCallingCode('+1', 'United States'));
  assert.ok(!o.isCallingCode('+86', 'United States') && !o.isCallingCode('+1', '') && !o.isCallingCode('+1', 'Atlantis'));
  assert.equal(o.pickAgree(['Yes', 'No']), 'Yes');
  assert.equal(o.pickAgree(['I agree', 'I do not agree']), 'I agree');
  assert.equal(o.pickAgree(['Maybe', 'Later']), null);
});

test('an entry that says "No Selection" is no answer', () => {
  assert.deepEqual(o.real(['No Selection', 'Female', 'Male']), ['Female', 'Male']);
});

test('declining with "Not Specified"', () => {
  assert.equal(o.decline(['Male', 'Female', 'Not Specified']), 'Not Specified');
});
