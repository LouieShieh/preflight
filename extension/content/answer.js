// Turns a rule key into an answer from the profile. Pure functions, no DOM.
//
// Results: {value} text to type, {choice} or {choices} options to select, {file} a document, {skip} leave it empty,
// {ask} only the user can answer this, or null: nobody here knows, treat it as an open question.

import { classify, isSensitive, onlyTerms } from './match.js';
import * as pickers from './options.js';
import { formatDate, overlap, parseDate, plain } from './text.js';

export function lookup(profile, path) {
  return path.split('.').reduce((node, part) => node?.[part], profile);
}

const CHOICE = ['select', 'combobox', 'radio', 'checkboxes', 'buttons'];
const known = value => value !== undefined && value !== null && value !== '' && !(Array.isArray(value) && !value.length);

// --- Which country a question is about ------------------------------------------------------------------------------------

const PLACES = [
  ['United States', /\b(US|USA|U\.S\.A?|[Uu]nited [Ss]tates|UNITED STATES|America)(?![A-Za-z])|\bin the us\b/],
  ['United Kingdom', /\b(u\.?k\.?|united kingdom|great britain|england|scotland|london|edinburgh)\b/i],
  ['Canada', /\b(canada|canadian|toronto|montreal|vancouver|ontario|quebec|british columbia)\b/i],
  ['China', /\b(china|beijing|shanghai|shenzhen|hangzhou)\b/i], ['Singapore', /\bsingapore\b/i], ['Hong Kong', /\bhong kong\b/i],
  ['India', /\b(india|bangalore|bengaluru|hyderabad|mumbai)\b/i], ['Ireland', /\b(ireland|dublin)\b/i], ['Germany', /\b(germany|berlin|munich)\b/i],
  ['France', /\b(france|paris)\b/i], ['Netherlands', /\b(netherlands|amsterdam)\b/i], ['Switzerland', /\b(switzerland|zurich|geneva)\b/i],
  ['Australia', /\b(australia|sydney|melbourne)\b/i], ['Japan', /\b(japan|tokyo)\b/i], ['Israel', /\b(israel|tel aviv)\b/i],
  ['Poland', /\b(poland|warsaw|krakow)\b/i], ['Spain', /\b(spain|madrid|barcelona)\b/i], ['United Arab Emirates', /\b(uae|united arab emirates|dubai)\b/i],
];
const US_STATE = new RegExp(`,\\s*(${Object.keys(pickers.STATES).join('|')})\\b|\\b(${Object.values(pickers.STATES).filter(s => s !== 'Georgia').join('|')})\\b`);

/** Country names in a text. State names and ", MD" count as the United States. */
export function countriesIn(text) {
  const found = PLACES.filter(([, pattern]) => pattern.test(text)).map(([name]) => name);
  if (US_STATE.test(text) && !found.includes('United States')) found.push('United States');
  return found;
}

/** The one country a work authorization question is about, or null if that is unclear. */
function countryOf(field, job, allowed) {
  // "e.g., H-1B, TN" examples and "U.S. citizen" asides would confuse this, so they are left out
  const named = countriesIn(field.label.replace(/\(.*?\)/g, ' '));
  // "in the United States or Canada": one of them is enough
  if (named.length > 1 && /\bor\b/.test(plain(field.label))) return named.find(name => allowed.some(mine => plain(mine) === plain(name))) ?? null;
  if (named.length) return named.length === 1 ? named[0] : null;
  const place = countriesIn(job.location ?? '');
  return place.length === 1 ? place[0] : null;
}

// --- One answer per key ---------------------------------------------------------------------------------------------------

const text = value => (known(value) ? { value: String(value) } : null);
const choose = option => (option ? { choice: option } : null);

function yesNo(value, field, why) {
  if (!known(value)) return { ask: why ?? 'Not in your profile yet.' };
  if (CHOICE.includes(field.kind)) return choose(pickers.yesNo(field.options, value));
  return field.kind === 'checkbox' ? null : { value: value ? 'Yes' : 'No' };
}

function authorization(key, field, { profile, job }) {
  const auth = profile.auth ?? {};
  let country = countryOf(field, job, auth.authorized_in ?? []);
  // Someone who needs sponsorship where they may already work needs it elsewhere too. Only a job that names no place at all
  // gets this far, and only for that one question; a "no" would still depend on the country.
  if (!country && key === 'auth.sponsorship' && auth.needs_sponsorship === true && !countriesIn(`${field.label} ${job.location ?? ''}`).length) [country] = auth.authorized_in ?? [];
  if (!country) return { ask: 'I could not tell which country this is about.' };
  const allowed = (auth.authorized_in ?? []).some(name => plain(name) === plain(country));
  if (!(auth.authorized_in ?? []).length) return { ask: 'Your profile does not say where you may work.' };
  if (!allowed) return { ask: `This is about ${country}, which is not in your list of countries.` };
  const choice = CHOICE.includes(field.kind);

  if (key === 'auth.authorized') {
    // "Yes, for any employer" says more than "authorized to work", so an option like that is not picked silently
    const option = choice && pickers.yesNo(field.options, true);
    if (choice && (!option || /any employer|all employers|without|permanent|citizen/.test(plain(option)))) return { ask: 'The choices say more than yes or no.' };
    return choice ? { choice: option } : { value: 'Yes' };
  }
  if (!known(auth.needs_sponsorship)) return { ask: 'Your profile does not say whether you need sponsorship.' };
  const label = plain(field.label);
  if (key === 'auth.no_sponsorship') {
    if (!choice) return { ask: 'This needs your own words.' };
    if (/\bor\b.*\b(would|will|do) you\b/.test(label)) {
      return choose(pickers.sponsorship(field.options, auth.needs_sponsorship, auth.needs_sponsorship_now)) ?? { ask: 'The choices are ambiguous.' };
    }
    if (/duration of (this|the) internship/.test(label) && !/future/.test(label)) return yesNo(known(auth.needs_sponsorship_now) ? !auth.needs_sponsorship_now : null, field, 'Do you need sponsorship for the internship itself?');
    return yesNo(!auth.needs_sponsorship, field);
  }
  // "Do you currently require..." is a different question from "now or in the future"
  const present = /\b(now|currently|current|immediately|at this time|to begin|begin working|to start|onboard)\b|\b(for|during) (this|the) (internship|summer)\b/.test(label);
  const future = /\bfuture\b|\bat any (time|point)\b|\bever\b|\blater\b/.test(label) || (!present && /continue|maintain/.test(label));
  const needs = auth.needs_sponsorship && present && !future ? auth.needs_sponsorship_now : auth.needs_sponsorship;
  if (!known(needs)) return { ask: 'This asks about sponsorship right now. Your profile only says you will need it at some point.' };
  if (!choice) return { value: needs ? 'Yes' : 'No' };
  return choose(pickers.sponsorship(field.options, needs, auth.needs_sponsorship_now)) ?? { ask: 'The choices are ambiguous.' };
}

function eeo(key, field, { profile }) {
  const mine = lookup(profile, key);
  if (key === 'eeo.accommodation' && !known(mine) && !(CHOICE.includes(field.kind) && pickers.decline(field.options))) return field.required ? { ask: 'This one is about your health. Answered once, it is remembered.' } : { skip: 'Voluntary' };
  // One box alone, such as "White": without the others it is not clear what an empty box would say
  if (field.kind === 'checkbox') return field.required ? { ask: 'Tick this one yourself if it is true for you.' } : { skip: 'Voluntary' };
  if (!CHOICE.includes(field.kind)) return known(mine) ? text(mine) : { skip: 'Voluntary' };
  const option = known(mine) ? pickers.yesNo(field.options, plain(mine) === 'yes' ? true : plain(mine) === 'no' ? false : undefined)
    ?? (/race|gender$/.test(key) ? pickers.pickGroup(field.options, mine) : pickers.pick(field.options, mine)) : pickers.decline(field.options);
  if (option) return { choice: option };
  if (known(mine)) return { ask: `Your profile says "${mine}", which is not one of the choices here.` };
  return field.required ? { ask: 'There is no "decline to answer" option.' } : { skip: 'Voluntary' };
}

function date(value, field) {
  if (!parseDate(value)) return null;
  if (CHOICE.includes(field.kind) && field.part === 'day') return choose(field.options.find(option => /^\d{1,2}$/.test(option.trim()) && +option === (parseDate(value).day ?? 1)));
  if (CHOICE.includes(field.kind) && field.part === 'year') return choose(field.options.find(option => option.trim() === String(parseDate(value).year)));
  if (CHOICE.includes(field.kind)) return choose(pickers.pickDate(field.options, value));
  if (field.part === 'month') return { value: String(parseDate(value).month).padStart(2, '0') };
  if (field.part === 'day') return { value: String(parseDate(value).day ?? 1).padStart(2, '0') };
  if (field.part === 'year' || /\byear\b/.test(plain(field.label)) && !/month|date/.test(plain(field.label))) return { value: String(parseDate(value).year) };
  if (field.kind === 'date') return { value: formatDate(value, 'yyyy-mm-dd') };
  return { value: formatDate(value, `${field.hint ?? ''} ${field.label}`) };
}

/**
 * Which entry of the profile goes into which block of the page. A block that names one of the companies or schools keeps that
 * entry, wherever it stands: the user may have deleted a block, or the page read them from a résumé in another order. The
 * other entries fill the empty blocks in order, and blocks that name something else come last.
 */
export function assign(entries, blocks) {
  const free = new Set(entries.keys()), order = blocks.map(() => null);
  const same = (mine, theirs) => (mine && theirs ? overlap(mine, theirs) : 0);
  const give = (block, entry) => { if (entry !== undefined) { order[block] = entry; free.delete(entry); } };
  blocks.forEach((block, at) => {
    const near = [...free].filter(entry => same(entries[entry].company ?? entries[entry].school, block.name) >= 0.6);
    give(at, near.sort((a, b) => same(entries[b].title ?? entries[b].degree, block.title) - same(entries[a].title ?? entries[a].degree, block.title))[0]);
  });
  for (const named of [false, true]) blocks.forEach((block, at) => { if (order[at] === null && !!block.name === named) give(at, [...free][0]); });
  return order;
}

const ORDER = [/\b(first|1st|top|(preference|choice|option|priority|location) ?#?1)\b/, /\b(second|2nd|(preference|choice|option|priority|location) ?#?2)\b/, /\b(third|3rd|(preference|choice|option|priority|location) ?#?3)\b/];

/** Where to work: the places the posting names, in its order, without those in a country where the user may not work. */
function workplace(field, { profile, job }) {
  const allowed = (profile.auth?.authorized_in ?? []).map(plain);
  const places = (job.places?.length ? job.places : (job.location ?? '').split(/\s*(?:;|\||\/|\bor\b)\s*/)).filter(Boolean)
    .filter(place => { const [country, ...more] = countriesIn(place); return !country || more.length || !allowed.length || allowed.includes(plain(country)); });
  // "Up to 3 location preferences ... a. Location preference 1": the end of the label says which one this is
  const label = plain(field.label), at = ORDER.findIndex(pattern => pattern.test(label.slice(-60)));
  const none = why => (field.required ? { ask: why } : { skip: why });
  if (!places.length) return none('The posting does not say where the job is.');
  if (!CHOICE.includes(field.kind)) return at < 0 ? { value: places.join('; ') } : places[at] ? { value: places[at] } : none('The posting names no further place.');
  const mine = pickers.pickPlaces(field.options ?? [], places);
  if (field.kind === 'checkboxes' && mine.length) return { choices: mine };
  if (mine[Math.max(at, 0)]) return { choice: mine[Math.max(at, 0)] };
  if (mine.length) return none('The posting names no further place.');
  return none(`None of the choices is a place the posting names (${places.join('; ')}).`);
}

/** "College Park, MD" -> {city: 'College Park', state: 'Maryland', country: 'United States'}, and "Lyon, Rhône, France" the same way. A place without a comma is only a city. */
export function placeOf(location) {
  const [city, ...rest] = String(location ?? '').split(',').map(part => part.trim()).filter(Boolean);
  if (!city || /^(remote|hybrid|virtual|online)\b/i.test(city)) return {};
  const code = rest.map(part => Object.keys(pickers.STATES).find(key => key === part.toUpperCase() || plain(pickers.STATES[key]) === plain(part))).find(Boolean);
  const [country] = code ? ['United States'] : countriesIn(rest.at(-1) ?? city);
  return { city, state: code ? pickers.STATES[code] : country && rest.length > 1 ? rest[0] : undefined, country };
}

/** A list that has to be searched may know a state only as "MD". */
const inState = state => { const code = Object.keys(pickers.STATES).find(key => pickers.STATES[key] === state); return { value: state, ...(code && { search: [state, code] }) }; };

/** Works on one entry of the education or experience list. */
function entry(key, item, field, today = '') {
  const options = CHOICE.includes(field.kind) ? field.options : null;
  const value = item?.[key];
  switch (key) {
    case 'start': return date(value, field);
    case 'end':
      if (field.kind === 'checkbox') return { checked: known(value) && value < today.slice(0, 7) };   // "Graduated"
      return known(value) ? date(value, field) : { skip: 'Still there' };
    case 'current': {
      const now = !known(item?.end);
      return field.kind === 'checkbox' ? { checked: now } : yesNo(now, field);
    }
    case 'city': case 'state': case 'country': {
      const place = placeOf(item?.location)[key];
      const found = place && (options ? choose((key === 'country' ? pickers.pickCountry : key === 'state' ? pickers.pickState : pickers.pick)(options, place)) : key === 'state' ? inState(place) : text(place));
      const why = place ? `"${place}" is not in the list.` : field.required ? 'Your profile does not say this.' : 'Not in your profile';
      return found || (field.required ? { ask: why } : { skip: why });
    }
    case 'degree': return options ? choose(pickers.pickDegree(options, value)) : text(value);
    case 'gpa': return known(value) ? (options ? choose(pickers.pickGpa(options, value)) : text(value)) : field.required ? { ask: 'Your profile has no GPA yet.' } : { skip: 'No GPA in your profile' };
    default: return known(value) ? (options ? choose(pickers.pickSimilar(options, value)) : text(value)) : field.required ? null : { skip: 'Not in your profile' };
  }
}

const inList = (list, name) => (list ?? []).some(item => name && item.company && overlap(item.company, name) >= 0.6);

const OPEN = /\b(list|which|what|when|describe|explain|specify|provide|state your|name (of|the))\b/;

export const LEFT_OUT = 'Left out, because the form does not require it';

/** The answer for one field. context: {profile, job, today} */
export function answer(field, context) {
  if (['radio', 'checkboxes', 'buttons'].includes(field.kind) && field.options && (new Set(field.options).size < field.options.length || field.options.some(option => !option))) return { ask: 'I can\'t read the choices of this question.' };
  if (field.signature && /name|initial|sign/i.test(field.label)) return { ask: 'This is your signature. Read the text above it, then type your name yourself.' };
  const result = byKey(classify(field), field, context);
  // "List the countries of which you are a citizen" is about the same thing as "Are you a citizen?", but "No" is no answer to it
  const asked = plain(field.label).split(/\bif (yes|no|so|not)\b/)[0];
  if (/^(Yes|No)$/.test(result?.value) && OPEN.test(asked) && !/yes or no|yes\/no|y\/n/.test(asked)) return { ask: 'This needs more than yes or no.' };
  return result;
}

function byKey(key, field, context) {
  const { profile, job = {} } = context;
  const get = path => lookup(profile, path);
  const options = CHOICE.includes(field.kind) ? field.options ?? [] : null;
  const school = profile.education?.[0] ?? {};
  const now = (profile.experience ?? []).find(item => !item.end) ?? profile.experience?.[0] ?? {};
  if (!key) return null;

  if (field.section) {
    const { kind, index } = field.section, order = context.order?.[kind];
    if (key === 'education[].start' && !field.required && get('settings.school_start') === false) return { skip: LEFT_OUT };
    return entry(key.split('.')[1], profile[kind]?.[order ? order[index] : index], field, context.today);
  }
  if (key.startsWith('consent.')) {
    if (key === 'consent.agree' && get('settings.accept_terms') === true && onlyTerms(field)) {
      const agree = options ? pickers.pickAgree(options) ?? (options.length === 1 ? options[0] : null) : null;
      if (!options) return { checked: true };
      if (agree) return field.kind === 'checkboxes' ? { choices: [agree] } : { choice: agree };
    }
    // Being found by other recruiters is for those who want to hear of other jobs
    if (key === 'consent.visible') return choose((options ?? []).find(option => (get('history.talent_pool') === true ? /\b(any|all)\b/i : /\bonly\b.*\b(appl|jobs?)/i).test(option)));
    if (key === 'consent.pool' && field.kind === 'checkbox' && get('history.talent_pool') !== undefined) return { checked: get('history.talent_pool') === true };
    const saved = { 'consent.sms': 'history.sms', 'consent.pool': 'history.talent_pool' }[key];
    if (!saved || field.kind === 'checkbox') return { ask: 'Please read this and answer it yourself.' };
    return yesNo(get(saved), field) ?? (key === 'consent.sms' && options ? choose(pickers.pickChannel(options, get(saved))) : null);
  }
  if (key.startsWith('eeo.')) return eeo(key, field, context);
  if (key.startsWith('docs.')) {
    if (key === 'docs.graduate_transcript') return { skip: 'You have no graduate transcript' };
    if (key === 'docs.resume_text') return { skip: 'The file is enough' };
    if (key === 'docs.cover_letter_text') return field.required ? { letter: true } : { skip: 'The file is enough' };
    return { file: key.slice(5) };
  }

  switch (key) {
    case 'follow_up': return field.required ? null : { skip: 'Only if the answer above needs it' };
    case 'auth.authorized': case 'auth.no_sponsorship': case 'auth.sponsorship': case 'auth.sponsorship_text':
      return authorization(key, field, { profile, job });
    case 'auth.status': {
      if (!known(get('auth.status'))) return { ask: 'Your profile has no work authorization status.' };
      if (!options) return text(get('auth.status'));
      const statement = options.some(option => /sponsor/.test(plain(option)) && !/visa holder|student/.test(plain(option)));
      return choose(pickers.status(options, get('auth.status'), { citizen: false }) ?? (statement ? pickers.sponsorship(options, get('auth.needs_sponsorship'), get('auth.needs_sponsorship_now')) : null))
        ?? { ask: 'None of the choices is exactly your status.' };
    }
    case 'auth.us_person':
      if (!known(get('auth.us_person'))) return { ask: 'Your profile does not say whether you are a U.S. person.' };
      return options ? choose(pickers.usPerson(options, get('auth.us_person'))) ?? { ask: 'Please pick the category yourself.' } : { value: get('auth.us_person') ? 'Yes' : 'No' };
    case 'auth.us_citizen': {
      const country = get('auth.citizenship');
      if (/resid|living in/.test(plain(field.label)) && /^(united states|usa?)\b/.test(plain(country))) return { ask: 'This asks about citizenship and residence together.' };
      return yesNo(known(country) ? /^(united states|usa?)\b/.test(plain(country)) : null, field, 'Your profile has no citizenship.');
    }
    case 'auth.citizenship': return known(get(key)) ? (options ? choose(pickers.pickCountry(options, get(key))) ?? { ask: 'Your country is not in the list as written.' } : text(get(key))) : { ask: 'Your profile has no citizenship.' };
    case 'auth.clearance': return options && !pickers.yesNo(options, true)
      ? (get(key) === false ? choose(pickers.pick(options, 'None', 'No clearance', 'I do not have a clearance', 'N/A', 'Not applicable')) : null) ?? { ask: 'Please pick your clearance level.' }
      : yesNo(get(key), field);
    case 'auth.details': return text(get(key)) ?? (field.required ? { ask: 'Your profile has no text about your work authorization yet.' } : { skip: 'Only if the answer above needs it' });
    case 'auth.any_employer': return { ask: 'Authorization for any employer is broader than what your profile says.' };
    case 'auth.sanctions': {
      // Settled by where you live and which passport you hold, as long as the question is only about that
      const label = plain(field.label), mine = [get('auth.citizenship'), get('address.country')];
      const only = /\b(citizen|national|resident|reside|residence|located|living|live)\b/.test(label) && !/family|relative|business|travel|employ|spouse|on behalf/.test(label);
      return only && mine.every(known) && !mine.some(name => label.includes(plain(name))) ? yesNo(false, field) : { ask: 'Your profile does not cover this one.' };
    }
    case 'auth.cpt': case 'auth.dual': return { ask: 'Your profile does not cover this one.' };

    case 'history.worked_here': return yesNo(inList(profile.experience, job.company) || get(key), field);
    case 'history.convicted': case 'history.noncompete': case 'history.government': case 'history.relatives':
      return yesNo(get(key), field);
    // Someone without relatives there may still know people, so that alone does not settle it
    case 'history.knows': return get('history.relatives') === true ? yesNo(true, field) : known(get(key)) ? yesNo(get(key), field) : { ask: `Only you know whether you know someone at ${job.company || 'this company'}.` };
    case 'history.applied_before': {
      const { same, company = [], complete } = context.before ?? {};
      if (same || company.length) return yesNo(true, field);
      return complete ? yesNo(false, field) : { ask: 'Preflight has no record of an earlier application here.' };
    }
    case 'history.referred': return { ask: 'Did someone refer you?' };
    case 'history.references': return field.required ? { ask: 'Preflight has no references of yours.' } : { skip: 'No references in your profile' };
    case 'history.referrer': return field.required ? { ask: 'Did someone refer you?' } : { skip: 'Only if someone referred you' };
    case 'history.source': return options ? choose(pickers.pickSource(options, get(key) ?? [], job.company)) ?? { ask: 'None of the choices is in your list of sources.' }
      : field.kind === 'combobox' && get(key)?.length ? { value: get(key)[0], choose: list => pickers.pickSource(list, get(key), job.company), search: get(key) } : text(get(key)?.[0]);

    case 'availability.relocate': case 'availability.onsite': {
      const move = options && get('availability.relocate') === true ? pickers.pickMove(options) : null;
      return move ? { choice: move } : known(get(key)) ? yesNo(get(key), field) : null;
    }
    case 'availability.place': return workplace(field, { profile, job });
    case 'availability.over_18': case 'availability.travel': return known(get(key)) ? yesNo(get(key), field) : null;
    case 'availability.minor': return (get('availability.over_18') === true ? choose(pickers.pick(options, 'N/A', 'Not applicable')) : null) ?? { ask: 'This is about being under 18.' };
    case 'availability.start': case 'availability.end':
      if (!known(get(key))) return { ask: 'Your profile has no dates yet.' };
      return options && key.endsWith('start') ? choose(pickers.pickStart(options, get(key))) : date(get(key), field);
    case 'availability.dates': return known(get('availability.start')) && known(get('availability.end'))
      ? { value: `${formatDate(get('availability.start'), 'long')} to ${formatDate(get('availability.end'), 'long')}` } : { ask: 'Your profile has no dates yet.' };
    case 'availability.salary': return known(get(key)) ? (options ? choose(pickers.pick(options, get(key))) : text(get(key))) : { ask: 'Your profile has no pay expectation.' };

    case 'contact.phone': if (known(get(key)) && /country code/.test(plain(`${field.label} ${field.hint ?? ''}`)) && !/^\+/.test(get(key))) return { value: `${pickers.callingCode(get('contact.phone_country'))} ${get(key)}`.trim() };
    // falls through
    case 'name.first': case 'name.last': case 'contact.email': return text(get(key)) ?? { ask: 'Missing from your profile.' };
    case 'name.middle': return text(get(key)) ?? { skip: 'No middle name in your profile' };
    case 'name.preferred': return text(get(key) || get('name.first'));
    case 'name.preferred_last': return text(get('name.last'));
    case 'name.full': return text([get('name.first'), get('name.middle'), get('name.last')].filter(Boolean).join(' '));
    case 'name.suffix': if (field.required) return { ask: 'How do you want to be addressed?' };
    // falls through
    case 'contact.phone_extension': case 'links.other': case 'education.second_major': return { skip: 'Not in your profile' };
    case 'contact.phone_type': return options ? choose(pickers.pick(options, get(key), 'Mobile', 'Cell', 'Cell phone', 'Home Cellular', 'Personal Cell', 'Personal Mobile', 'Cellular')) : text(get(key));
    case 'contact.phone_country': return options ? choose(pickers.pickCountry(options, get(key))) : text(get(key));
    case 'links.all': return text(['linkedin', 'github', 'website'].map(name => get(`links.${name}`)).filter(Boolean).join('\n'));
    case 'links.linkedin': case 'links.github': return text(get(key)) ?? (field.required ? { ask: 'Missing from your profile.' } : { skip: 'Not in your profile' });
    case 'links.website': return text(get(key) || get('links.github')) ?? { skip: 'Not in your profile' };

    case 'address.full': return text([[get('address.line1'), get('address.line2')].filter(Boolean).join(', '), get('address.city'), `${get('address.state') ?? ''} ${get('address.postal') ?? ''}`.trim()].filter(Boolean).join(', '));
    case 'address.city_state': if (options?.length) return choose(pickers.pickPlace(options, profile.address ?? {}));
      return known(get('address.city')) ? { value: [get('address.city'), get('address.state'), field.kind === 'combobox' ? get('address.country') : ''].filter(Boolean).join(', '), search: get('address.city') } : null;
    case 'address.state': return options ? choose(pickers.pickState(options, get(key))) : known(get(key)) ? inState(get(key)) : null;
    case 'address.country': return options ? choose(pickers.pickCountry(options, get(key))) : text(get(key));
    case 'address.type': return choose(pickers.pick(options, 'Home', 'Current', 'Primary', 'Permanent', 'Residential', 'Mailing', 'Present'));
    case 'address.since': return field.required ? { ask: 'Your profile does not say since when you live there.' } : { skip: 'Not in your profile' };
    case 'address.postal_extension': return { skip: 'Not needed' };
    case 'account.security': return { ask: 'This protects the account. Choose it yourself, and remember it.' };
    case 'account.code': return { ask: 'The site has sent you this code. Type it in yourself.' };
    case 'address.line2': case 'address.county': return text(get(key)) ?? { skip: 'Not in your profile' };
    case 'address.line1':
      // The only address field of the form, so it has to hold all of it
      if (known(get(key)) && context.wholeAddress && !/line|street/.test(plain(field.label))) return byKey('address.full', field, context);
      if (options) return choose(pickers.pickAddress(options, profile.address ?? {}));
    // falls through
    case 'address.city': case 'address.postal': return text(get(key)) ?? (field.required ? { ask: 'Missing from your profile.' } : { skip: 'Not in your profile' });

    case 'education.school': return options ? choose(pickers.pickSchool(options, school.school)) : text(school.school);
    case 'education.gpa': return entry('gpa', school, field) ?? { ask: 'Your profile has no GPA yet.' };
    case 'education.minor': return entry(key.slice(10), school, field);
    case 'education.level': return entry('degree', school, field);
    case 'education.major': return entry('major', school, field);
    case 'education.completed': return choose(pickers.pickCompleted(options, school.degree));
    case 'education.end': return !options && /year of study|class standing|current year/.test(plain(field.label)) && known(school.year)
      ? { value: `${school.year}, graduating ${formatDate(school.end, 'long')}` } : date(school.end, field);
    case 'education.year': return options ? choose(pickers.pickYear(options, school.year)) : text(school.year);
    case 'education.enrolled': return school.end && context.today && school.end > context.today.slice(0, 7) ? yesNo(true, field) : null;

    case 'experience.current_company': return text(now.company);
    case 'experience.current_title': return text(now.title);
    case 'skills': return options && field.kind !== 'combobox' ? null : { choices: profile.skills ?? [], value: (profile.skills ?? []).join(', ') };
    case 'languages': {
      if (!options) return text((profile.languages ?? []).join(', '));
      const mine = (profile.languages ?? []).map(name => pickers.pick(options, name)).filter(Boolean);
      return mine.length ? { choices: field.kind === 'checkboxes' ? mine : mine.slice(0, 1) } : null;
    }
    case 'date.today': return context.today && field.part ? date(context.today, field) : context.today ? { value: formatDate(context.today, field.kind === 'date' ? 'yyyy-mm-dd' : field.hint ?? '') } : null;
    default: return null;
  }
}

/** May Claude see this question? A legal or personal one without a stored answer always goes to the user. */
export function mayAskClaude(field) {
  return !isSensitive(field) && !['file', 'date', 'password'].includes(field.kind);
}
