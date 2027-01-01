// Picks the option that means a given answer. Pure functions: options are strings in, one of those strings (or null) out.
// Null means "no option clearly says this", and the question goes to someone who can read it properly.

import { MONTHS, bare, overlap, parseDate, plain } from './text.js';

const PLACEHOLDER = /^(-+|loading|make a selection|no selection|(please )?(select|choose|pick)( (one|an?|from|your|the|all)\b.*)?|none selected|-+ ?.{0,20} ?-+|)$/;

export function real(options) {
  return options.filter(option => !PLACEHOLDER.test(plain(option).replace(/[.…]+$/, '')));
}

const only = found => (found.length === 1 ? found[0] : null);

/** The option that says one of the wanted texts, best first: equal, then starting with it, then containing it. */
export function pick(options, ...wanted) {
  const list = real(options).map(option => [option, bare(option)]);
  for (const text of wanted.flat().filter(Boolean).map(bare)) {
    const equal = list.find(([, have]) => have === text);
    if (equal) return equal[0];
    // "SQL (Programming Language)" is SQL, even next to "SQL Server"
    const named = list.filter(([option]) => bare(option.replace(/\s*\([^()]*\)\s*$/, '')) === text);
    if (named.length === 1) return named[0][0];
    // and so is "Structured Query Language (SQL)", but "SQL MP" is not
    const short = list.filter(([option]) => bare(/\(([^()]*)\)\s*$/.exec(option)?.[1]) === text);
    if (short.length === 1) return short[0][0];
    const starts = list.filter(([, have]) => have.startsWith(text + ' '));
    if (starts.length === 1) return starts[0][0];
    const inside = list.filter(([, have]) => ` ${have} `.includes(` ${text} `));
    if (inside.length === 1) return inside[0][0];
  }
  return null;
}

/** pick, then the most similar option if it is clearly the best one. For schools, majors and job titles. */
export function pickSimilar(options, text, least = 0.6) {
  const exact = pick(options, text);
  if (exact || !text) return exact;
  const ranked = real(options).map(option => [overlap(option, text), option]).sort((a, b) => b[0] - a[0]);
  if (!ranked.length || ranked[0][0] < least || ranked[1]?.[0] === ranked[0][0]) return null;
  return ranked[0][1];
}

const SAME = { male: 'man', man: 'male', female: 'woman', woman: 'female' };

/**
 * The option for a race, ethnicity or gender the user wrote in their own words. "East Asian / Asian" is "Asian (Not Hispanic
 * or Latino)" and "Asian or Asian American", but never "White and Asian": only the whole name of a group counts.
 */
export function pickGroup(options, text) {
  const parts = name => [name, ...name.split(/\s*[/,;]\s*|\s+or\s+/i)].map(bare).filter(Boolean);
  const list = real(options).map(option => [option, parts(option.replace(/^\s*\d+[.)]\s*/, '').replace(/\s*\([^]*$/, ''))]);
  const mine = parts(String(text ?? ''));
  const wider = mine.filter(name => /^(north|south|east|west|central)\w* (east\w* )?asian$/.test(name)).map(() => 'asian');
  for (const name of [...mine, ...mine.map(name => SAME[name]), ...wider].filter(Boolean)) {
    const found = list.filter(([, names]) => names.includes(name));
    if (found.length === 1) return found[0][0];
  }
  return null;
}

// --- Yes and no -------------------------------------------------------------------------------------------------------

/** true, false or null: which way an option such as "No, I do not require sponsorship" points. */
export function polarity(option) {
  const text = plain(option);
  if (/^(n\/?a|not applicable|none)\b/.test(text)) return null;
  if (/^(yes|y|true)\b/.test(text)) return true;
  if (/^(no|n|false)\b(?! (one|longer|preference))/.test(text)) return false;
  return null;
}

export function yesNo(options, yes) {
  const list = real(options);
  return pick(list.filter(option => plain(option).length < 5), yes ? 'Yes' : 'No')
    ?? only(list.filter(option => polarity(option) === yes))
    ?? (yes ? null : only(list.filter(option => /^(neither|none( of the above)?|never|i (have|am|was) (not|never)\b.*|not applicable|n\/?a)$/.test(plain(option)))));
}

/** Among "I'm based there" and "Open to relocating", the one about moving. Null if the choices don't make that difference. */
export function pickMove(options) {
  return only(real(options).filter(option => /relocat|willing to move/.test(plain(option)) && !/(\bnot|n't|\bun(able|willing)|cannot|without)\b/.test(plain(option))));
}

/** "How may we contact you?", with choices such as "Email only" and "Email & SMS". */
export function pickChannel(options, sms) {
  const texts = option => /\bsms\b|text messag|\btexts?\b/.test(plain(option)), mails = option => /\be-?mails?\b/.test(plain(option));
  const list = real(options);
  return sms ? only(list.filter(option => texts(option) && mails(option))) ?? only(list.filter(texts)) : only(list.filter(option => mails(option) && !texts(option)));
}

/** "I agree", "Accept", "I have read and understood": the choice that says so, if there is just one. */
export function pickAgree(options) {
  return yesNo(options, true) ?? only(real(options).filter(option => /^(i |i've |i have )?(agree|accept|acknowledge|consent|confirm|read|understand)/.test(plain(option))));
}

export function decline(options) {
  // "Other ethnic group (prefer not to say or self-describe)" is a group
  return real(options).find(option => !/^(other|another)\b(?!.{0,3}not )/.test(plain(option)) && /declin|prefer not|rather not|(do not|don'?t|not) (wish|want|care)|choose not|not (to )?(say|answer|disclose|state|specify|identify)|undisclosed|not (declared|disclosed|specified)|no answer/.test(plain(option))) ?? null;
}

/**
 * Options about sponsorship. needs: will need it now or later; now: needs it to start (null: not known).
 * Handles "Yes", "Yes, I will require...", and statements such as "I am authorized now but will require it later".
 */
export function sponsorship(options, needs, now) {
  const simple = real(options).filter(option => plain(option).length < 5);
  if (simple.length >= 2) return pick(simple, needs ? 'Yes' : 'No');
  const says = real(options).map(option => {
    const text = plain(option);
    if (/^(n\/?a|not applicable)\b|citizen|green card|not sure|unsure/.test(text)) return [option, null];
    const direct = polarity(option);
    if (direct !== null) return [option, direct];
    if (/(not|n't|never|without|no)\b.{0,25}\b(require|need|sponsor)/.test(text)) return [option, false];
    return [option, /(require|need)\w*\b.*sponsor|sponsor\w*\b.*(require|need)/.test(text) ? true : null];
  });
  const found = says.filter(([, polar]) => polar === needs).map(([option]) => option);
  if (found.length === 1) return found[0];
  if (needs && now === false) {
    return only(found.filter(option => /\bfuture\b|\blater\b/.test(plain(option)) && !/not (currently|yet|now)|\bnow or\b/.test(plain(option))));
  }
  return null;
}

/** Lists of protected categories ("citizen", "green card holder", ..., "none of the above"). */
export function usPerson(options, is) {
  const simple = yesNo(options, is);
  if (simple) return simple;
  if (is) return null;   // which category applies is not something to guess
  return only(real(options).filter(option => /^(\W?\w\W )?(none( of the (above|options|these).*)?|no,? .*|(i am )?not (a|an) (u\.?s\.? person|protected).*|(i am )?none of .*|foreign (national|person).*)\.?$/.test(plain(option))));
}

/** The user's status, such as "F-1 student", among a list of statuses. */
export function status(options, mine, { citizen = false } = {}) {
  const list = real(options);
  if (citizen) return only(list.filter(option => /citizen/.test(plain(option))));
  const visa = /\b([a-z]{1,2}-?\d[a-z]?)\b/.exec(plain(mine))?.[1].replace('-', '');
  if (!visa) return pickSimilar(list, mine);
  const same = list.filter(option => new RegExp(`\\b${visa[0]}-?${visa.slice(1)}\\b`).test(plain(option)));
  if (same.length < 2) {
    // "F-1 with OPT" is a different status from being an F-1 student who has not started OPT.
    return same[0] && /\bopt\b/.test(plain(same[0])) && !/\bopt\b/.test(plain(mine)) && !/student|\bcpt\b/.test(plain(same[0])) ? null : same[0] ?? null;
  }
  return only(same.filter(option => !/\bopt\b/.test(plain(option)) || /\bcpt\b/.test(plain(option))));
}

// --- Dates ----------------------------------------------------------------------------------------------------------------

const MONTH = MONTHS.map(month => `${month.slice(0, 3)}(?:${month.slice(3)}|t)?\\.?`).join('|').toLowerCase();
const SEASONS = { winter: [11, 13], spring: [0, 5], summer: [5, 7], fall: [7, 11], autumn: [7, 11] };
const PART = `(?:${MONTH}|winter|spring|summer|fall|autumn)`;
const POINT = new RegExp(`(${PART}(?:\\s*(?:\\/|or|-|&)\\s*${PART})*)\\s*(?:\\d{1,2}(?:st|nd|rd|th)?,\\s*)?(?:of\\s*)?'?(\\d{4})|(\\d{1,2})\\s*\\/\\s*(\\d{4})|(\\d{4})(?:\\s*[-/]\\s*(${PART}))?`, 'g');

const monthsOf = (name, year) => {
  const season = Object.keys(SEASONS).find(key => name.startsWith(key));
  if (season) return SEASONS[season].map(month => year * 12 + month);
  const month = MONTHS.findIndex(full => full.slice(0, 3).toLowerCase() === name.slice(0, 3));
  return [year * 12 + month, year * 12 + month];
};

/** The stretch of months an option covers, as [first, last] month numbers, or null if it names no date. */
export function span(option) {
  const text = plain(option);
  const points = [];
  for (const [, names, year, month, monthYear, bareYear, trailing] of text.matchAll(POINT)) {
    if (names || trailing) {
      const all = (names ?? trailing).match(new RegExp(PART, 'g')).map(name => monthsOf(name, +(year ?? bareYear)));
      points.push([Math.min(...all.map(p => p[0])), Math.max(...all.map(p => p[1]))]);
    } else if (month) {
      if (+month < 1 || +month > 12) return null;
      points.push([+monthYear * 12 + +month - 1, +monthYear * 12 + +month - 1]);
    } else points.push([+bareYear * 12, +bareYear * 12 + 11]);
  }
  if (!points.length || points.some(([first]) => first < 1980 * 12 || first > 2100 * 12)) return null;
  const first = points[0], last = points[points.length - 1];
  if (/\b(before|prior to|earlier than)\b/.test(text)) return [-Infinity, first[0] - 1];
  if (/\b(after|later than|beyond)\b/.test(text)) return [last[1] + 1, Infinity];
  if (/(\bor|\band|&) (later|after|beyond|above)|\+\s*$|onwards?/.test(text)) return [first[0], Infinity];
  if (/(\bor|\band|&) (earlier|sooner|before|prior)|^by\b/.test(text)) return [-Infinity, last[1]];
  return [first[0], last[1]];
}

/** The option whose dates include a "YYYY-MM" date; the narrowest one if several do. */
export function pickDate(options, value) {
  const date = parseDate(value);
  if (!date) return null;
  const at = date.year * 12 + date.month - 1;
  const list = real(options);
  const width = ([first, last], text) => last - first + (/winter/.test(text) && !/\/|or/.test(text) ? 6 : 0);
  const found = list.map(option => [option, span(option)]).filter(([, s]) => s && s[0] <= at && at <= s[1])
    .sort((a, b) => width(a[1], plain(a[0])) - width(b[1], plain(b[0])));
  if (found.length) return found[0][0];
  if (list.some(option => span(option))) return null;
  // Only months, for a form that asks for month and year separately
  return list.find(option => bare(option) === MONTHS[date.month - 1].toLowerCase() || bare(option) === MONTHS[date.month - 1].slice(0, 3).toLowerCase())
    ?? list.find(option => /^\d{1,2}$/.test(option.trim()) && +option === date.month && list.length <= 13) ?? null;
}

/** For ranges such as "May 17, 2027 - August 6, 2027": the first one that starts once you are available. */
export function pickStart(options, value) {
  const from = parseDate(value);
  if (!from) return null;
  const dated = real(options).map(option => {
    const [, month, day, year] = new RegExp(`(${MONTH})\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})`).exec(plain(option)) ?? [];
    return month && [option, monthsOf(month, +year)[0] * 31 + +day];
  }).filter(Boolean);
  if (!dated.length) return pickDate(options, value);
  const ready = (from.year * 12 + from.month - 1) * 31 + (from.day ?? 1);
  return dated.filter(([, start]) => start >= ready).sort((a, b) => a[1] - b[1])[0]?.[0] ?? null;
}

// --- Numbers ----------------------------------------------------------------------------------------------------------------

/** The range a GPA falls in: "3.5 - 3.99", "3.75+", "Below 3.4", "3.7 out of 4.0". Never rounds up. */
export function pickGpa(options, value) {
  const gpa = parseFloat(value);
  if (!Number.isFinite(gpa)) return null;
  const list = real(options).map(option => {
    const text = plain(option).replace(/(out of|on an?|\/)\s*\d(\.\d+)?( scale)?/g, ' ');
    const numbers = (text.match(/\d(\.\d+)?/g) ?? []).map(Number);
    if (!numbers.length) return null;
    const low = Math.min(...numbers), high = Math.max(...numbers);
    if (/<|\b(below|under|less than)\b/.test(text)) return { option, fits: gpa < low };
    if (/>|\b(over|above|more than|greater than)\b/.test(text) && !/or above|and above/.test(text)) return { option, fits: gpa > high };
    if (/\+|\b(or|and) (higher|above|more|greater|better)/.test(text)) return { option, fits: gpa >= low };
    if (/\b(or|and) (lower|below|less)/.test(text)) return { option, fits: gpa <= high };
    return { option, fits: low <= gpa && gpa <= high };
  }).filter(Boolean);
  return only(list.filter(entry => entry.fits).map(entry => entry.option));
}

// --- School -------------------------------------------------------------------------------------------------------------------

const FILLER = new Set(['the', 'of', 'at', 'in', 'and', 'main', 'campus', 'united', 'states', 'usa']);

/** The words that make a school's name, without "(MIT)", a trailing ", MD" and the like. */
function nameOf(school) {
  const text = school.replace(/\(.*?\)/g, ' ');
  const spelled = /[a-z]/.test(text) ? text.replace(/\b[A-Z]{2,5}\b/g, ' ') : text;
  return [...new Set(bare(spelled).split(' ').filter(word => word && !FILLER.has(word)))].sort().join(' ');
}

/**
 * The same school, however its name is punctuated. Campuses of one university differ in a single word, so nothing that is
 * merely similar is taken; the university without a campus is.
 */
export function pickSchool(options, school) {
  if (!school) return null;
  const list = real(options), same = name => name && list.find(option => nameOf(option) === name);
  return list.find(option => bare(option) === bare(school)) ?? (same(nameOf(school)) || same(nameOf(school.split(/,| [-–] /)[0])) || null);
}

const LEVELS = [
  ['doctorate', /ph\.?\s?d|doctor|dphil/], ['master', /master|\bm\.?(s|a|eng|sc|ba)\b|\bmba\b/],
  ['bachelor', /bachelor|baccalaureate|\bb\.?(s|a|eng|sc|ba|se|tech)\b|undergrad|\b(4|four)[- ]years?( college| university)? degree/], ['associate', /associate|\ba\.?(s|a)\b/], ['high school', /high school|\bged\b/],
];

export const levelOf = text => LEVELS.find(([, pattern]) => pattern.test(plain(text)))?.[0] ?? null;

/** The degree level being studied for. "Bachelor of Science" matches "BS currently pursuing", "Undergraduate"... */
export function pickDegree(options, degree) {
  const level = levelOf(degree);
  if (!level) return pickSimilar(options, degree);
  const named = LEVELS.find(([name]) => name === level)[1];
  let found = real(options).filter(option => named.test(plain(option)) && !LEVELS.some(([name, other]) => name !== level && other.test(plain(option).replace(named, ' '))));
  const narrow = test => { const less = found.filter(test); if (less.length) found = less; };
  narrow(option => !/received|completed|obtained|earned|degree holder/.test(plain(option)));
  narrow(option => /pursuing|in progress|current/.test(plain(option)));
  const letters = /of (science|arts|engineering)/.exec(plain(degree))?.[1];
  const short = { science: /\bb\.?\s?s\.?c?\b|of science|^bachelor\S*\W+science/, arts: /\bb\.?\s?a\b|of arts|^bachelor\S*\W+arts/, engineering: /\bb\.?\s?e(ng)?\b|of engineering|^bachelor\S*\W+engineering/ }[letters];
  if (short) narrow(option => short.test(plain(option)));
  narrow(option => !/\bof \w+ in\b/.test(plain(option)));   // "Bachelor of Science in Nursing" is a degree of its own
  // "Bachelors" next to "Bachelors or Equivalent Experience" and "Diploma to a Bachelor's Degree"
  narrow(option => /^(bachelor|master|associate|doctorate|doctoral|phd|doctoratephd|highschool)s?(degree|diploma)?$/.test(option.toLowerCase().replace(/[^a-z]/g, '')));
  return found.length === 1 ? found[0] : pick(found, degree, "Bachelor's Degree", 'Undergraduate');
}

/** Highest education finished, for someone still studying. */
export function pickCompleted(options, degree) {
  const list = real(options);
  if (levelOf(degree) !== 'bachelor') return null;
  return list.find(option => /some (college|university)/.test(plain(option))) ?? list.find(option => /high school|secondary|\bged\b/.test(plain(option)) && !/^(some|less|did not|no)\b/.test(plain(option))) ?? null;
}

const YEARS = [['freshman', 'freshmen', 'first', '1st'], ['sophomore', 'second', '2nd'], ['junior', 'third', '3rd'], ['senior', 'fourth', '4th', 'final']];

export function pickYear(options, year) {
  const names = YEARS.find(row => row[0] === plain(year));
  if (!names) return pick(options, year);
  // In winter a freshman is a "rising sophomore" for next summer
  const rising = real(options).filter(option => /\brising\b/.test(plain(option)));
  if (rising.length > 1) {
    const next = YEARS[YEARS.indexOf(names) + 1] ?? [];
    return only(rising.filter(option => next.some(name => plain(option).includes(name))));
  }
  const found = real(options).filter(option => new RegExp(`\\b(${names.join('|')})\\b`).test(plain(option)) && !/phd|master|grad(uate)? student|law/.test(plain(option)));
  return found.length === 1 ? found[0] : pick(options, year) ?? only(real(options).filter(option => /undergrad/.test(plain(option))));
}

// --- Places --------------------------------------------------------------------------------------------------------------------

export const STATES = { AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming' };

const STREETS = { st: 'street', dr: 'drive', ave: 'avenue', av: 'avenue', rd: 'road', blvd: 'boulevard', ln: 'lane', ct: 'court', pl: 'place', pkwy: 'parkway', hwy: 'highway', cir: 'circle', ter: 'terrace', n: 'north', s: 'south', e: 'east', w: 'west' };
const street = text => bare(text).split(' ').map(word => STREETS[word] ?? word).join(' ');

/** "7030 MAIN STREET, COLLEGE PARK, MARYLAND, 20742" among the addresses a page suggests for "7030 Main St". Never one in another town. */
export function pickAddress(options, { line1, city, postal } = {}) {
  const mine = street(line1);
  if (!mine) return null;
  const here = real(options).filter(option => `${street(option)} `.startsWith(`${mine} `));
  const has = (option, part) => !!part && ` ${bare(option)} `.includes(` ${bare(part)} `);
  return here.find(option => has(option, postal) && has(option, city)) ?? only(here.filter(option => has(option, postal))) ?? only(here.filter(option => has(option, city) && !/\b\d{5}\b/.test(option.slice(line1.length))))
    ?? here.find(option => street(option) === mine) ?? null;
}

export function pickState(options, state) {
  const short = Object.keys(STATES).find(key => STATES[key].toLowerCase() === plain(state) || key.toLowerCase() === plain(state));
  return real(options).find(option => plain(option) === short?.toLowerCase()) ?? pick(options, short && STATES[short], state);
}

/** "College Park, MD, USA" for {city: 'College Park', state: 'Maryland'}. Another state's city of that name doesn't count. */
export function pickPlace(options, { city, state }) {
  if (!city) return null;
  const mine = Object.keys(STATES).find(key => STATES[key].toLowerCase() === plain(state) || key.toLowerCase() === plain(state));
  const here = real(options).filter(option => bare(option) === bare(city) || bare(option).startsWith(`${bare(city)} `));
  const names = option => option.split(',').slice(1).map(part => part.replace(/\d+/g, '').trim());
  const right = here.filter(option => names(option).some(part => part === mine || plain(part) === plain(STATES[mine] ?? state)));
  if (right.length) return right.sort((a, b) => a.length - b.length)[0];
  return only(here.filter(option => !names(option).some(part => part in STATES || Object.values(STATES).includes(part))));
}

const SHORT_CITIES = { nyc: 'new york', sf: 'san francisco', dc: 'washington' };

/** "New York City, NY" -> {city: "new york", state: "NY"}. Text without a comma, such as "US-CA-Redwood City", is all city. */
function cityOf(place) {
  const [head, ...rest] = place.split(',').map(part => part.trim()).filter(part => !/^(usa?|u\.s\.a?\.?|united states( of america)?)$/i.test(part));
  const city = bare(head).replace(/^(nyc|sf|dc)$/, name => SHORT_CITIES[name]).replace(/(?<=^new york) city$|(?<=^washington) dc$/, '');
  const state = rest.map(part => Object.keys(STATES).find(key => key === part.replace(/[^A-Za-z ]/g, '').trim() || plain(STATES[key]) === plain(part))).find(Boolean);
  return { city, state };
}

/** The options that name one of the places, in the order of the places. Portland, OR is not Portland, ME. */
export function pickPlaces(options, places) {
  const list = real(options).map(option => ({ option, ...cityOf(option) })), has = (text, part) => part && ` ${text} `.includes(` ${part} `);
  const found = places.map(cityOf).map(place => list.filter(({ city, state }) => (has(city, place.city) || has(place.city, city)) && !(state && place.state && state !== place.state))
    .sort((a, b) => a.option.length - b.option.length)[0]?.option);
  return [...new Set(found.filter(Boolean))];
}

const COUNTRIES = [['United States', 'United States of America', 'USA', 'US'], ['United Kingdom', 'UK', 'Great Britain'],
  ['China', "People's Republic of China", 'Mainland China', 'China Mainland', 'Chinese'], ['South Korea', 'Korea, Republic of', 'Republic of Korea']];

const CALLING = { 'united states': '+1', canada: '+1', china: '+86', 'hong kong': '+852', taiwan: '+886', singapore: '+65', india: '+91', 'united kingdom': '+44', ireland: '+353', germany: '+49', france: '+33', japan: '+81', 'south korea': '+82', australia: '+61' };

export const callingCode = country => CALLING[plain(country)] ?? '';

/** Does "+1", all that a closed list of calling codes shows, stand for this country? */
export const isCallingCode = (text, country) => !!country && CALLING[plain(country)] === text.trim();

export function pickCountry(options, country) {
  const names = COUNTRIES.find(row => row.some(name => bare(name) === bare(country))) ?? [country];
  const list = real(options).map(option => [option, bare(option.replace(/\(?\+\d+\)?/g, ''))]);
  for (const name of names) {
    const found = list.find(([, have]) => have === bare(name));
    if (found) return found[0];
  }
  return pick(options, names);
}

// --- How did you hear about us --------------------------------------------------------------------------------------------------

// Channels that say something about you: a school, a group, a person. Only picked if the user's own list names them.
const PERSONAL = /campus|school|universit|college|student|society|nsbe|shpe|\bswe\b|women|black|latin|divers|alumni|agency|agent|employee|colleague|friend|referr|recruiter|fair|event|conference|other web/;
const NAMED = /built ?in|indeed|glassdoor|zip ?recruiter|monster|dice|wellfound|angel ?list|efinancial/;   // a site you did not say you used
const SOURCES = [
  [/website|careers? (page|site)|company site/, /website|web ?site|careers? (page|site)|company site/],
  [/job ?board/, /job ?(board|site|search)|online job/],
  [/internet|google|search/, /google|search engine|internet|online search|web search/],
];

export function pickSource(options, wanted, company = '') {
  for (const text of wanted) {
    const list = real(options).filter(option => bare(option) === bare(text) || PERSONAL.test(plain(text)) || !PERSONAL.test(plain(option)));
    const like = SOURCES.find(([name]) => name.test(plain(text)))?.[1];
    const found = like ? list.filter(option => like.test(plain(option)) && (!NAMED.test(plain(option)) || /job (board|site)/.test(plain(option)))) : [];
    const own = company ? found.find(option => plain(option).includes(plain(company))) : null;
    const option = pick(list.filter(item => bare(item) === bare(text)), text) ?? own ?? found[0] ?? pick(list, text);
    if (option) return option;
  }
  return pick(options, 'Other');   // true for any source that is not in the list
}
