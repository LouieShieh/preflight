// What a posting says about who can't get the job: citizenship, clearance, sponsorship, graduation date, class year.
// Pure functions. They only point out sentences; whether to apply is up to the user.

import { span } from './options.js';
import { parseDate, plain } from './text.js';

const CITIZEN = /\b(must|need to|required to|only|requires?|restricted to|limited to)\b.{0,60}\b(u\.?s\.?|united states|american) ?(citizens?|citizenship|persons?|nationals?)\b|\b(u\.?s\.?|united states) (citizenship|person status)\b.{0,30}\b(is |are )?(required|mandatory|necessary)|\b(u\.?s\.?|united states) (citizens?|persons?) only\b/;
const CLEARANCE = /\b(must|required?|requires|ability to|able to|eligib\w+|need)\b.{0,60}\bsecurity clearance\b|\b(active|current)\b.{0,30}\bclearance\b.{0,30}\brequired\b/;
const NO_SPONSOR = /(\b(not|unable|cannot|won'?t|don'?t|doesn'?t|no|without|ineligible|neither|nor)\b|n't\b).{0,70}\b(sponsor\w*|h-?1-?b)|sponsorship (is|will be) (not|un)\w*/;
const NOT_REALLY = /\b(preferred|a plus|nice to have|not required|equal opportunity|regardless|without regard|discriminat|except|unless|export licen[cs]e|may be (available|offered|considered|required|contingent)|if (you|applicable))\b/;
const STUDENT_VISA = /\b(opt|cpt|student visa|f-?1)\b/;
const GRADUATION = /\bgraduat(e|es|ing|ion)\b/;
const YEARS = { Freshman: /\b(freshm[ae]n|first[- ]year|1st[- ]year|underclass\w*|sophomores?|all (class )?years)\b/, Sophomore: /\b(sophomores?|second[- ]year|2nd[- ]year|underclass\w*|juniors?)\b/, Junior: /\b(juniors?|third[- ]year|3rd[- ]year|seniors?|penultimate)\b/, Senior: /\b(seniors?|fourth[- ]year|4th[- ]year|final[- ]year)\b/ };
const CLASSES = /\b(rising|current|currently|standing|must be|completed|entering|least)\b.{0,40}\b(sophomores?|juniors?|seniors?)\b|\b(sophomore|junior|senior)s? (standing|year|status|or|and)\b|\bpenultimate\b/;

const sentences = text => String(text ?? '').replace(/\b(U)\.(S)\.(A\.)?/g, '$1$2').replace(/\b(e\.g|i\.e|Ph\.D|B\.S|M\.S|Inc|etc)\./gi, match => match.replace(/\./g, '')).split(/\n+|(?<=[.!?;])\s+/).map(part => part.trim()).filter(part => part.length > 8);
/** At most 260 letters, around the words that matter. */
const short = (text, pattern) => {
  if (text.length <= 260) return text;
  const start = Math.max(0, Math.min(text.length - 250, plain(text).search(pattern) - 90));
  const cut = text.slice(start, start + 250);
  return `${start ? `…${cut.replace(/^\S*\s/, '')}` : cut}${start + 250 < text.length ? '…' : ''}`;
};

/** [{about, text}]: the sentences that may rule this user out. A blank profile entry rules nobody out. */
export function notices(posting, profile) {
  const auth = profile.auth ?? {}, school = profile.education?.[0] ?? {}, found = new Map();
  const add = (about, text, pattern) => { if (!found.has(about)) found.set(about, { about, text: short(text, pattern) }); };
  const graduation = parseDate(school.end);
  const at = graduation && graduation.year * 12 + graduation.month - 1;
  let fits = false;
  const windows = [];
  for (const sentence of sentences(posting)) {
    const text = plain(sentence);
    if (auth.us_person === false && !NOT_REALLY.test(text) && CITIZEN.test(text)) add('citizenship', sentence, CITIZEN);
    if (auth.us_person === false && !NOT_REALLY.test(text) && CLEARANCE.test(text)) add('clearance', sentence, CLEARANCE);
    if (auth.needs_sponsorship && !NOT_REALLY.test(text) && NO_SPONSOR.test(text)) add(STUDENT_VISA.test(text) ? 'student visas' : 'sponsorship', sentence, NO_SPONSOR);
    if (at && GRADUATION.test(text) && !/\b(post|under)?graduate (school|degree|program|student)s?\b.{0,20}\bonly\b|after graduat|recent/.test(text)) {
      const range = span(sentence);
      if (range) { if (range[0] <= at && at <= range[1]) fits = true; else if (range[1] - range[0] < 60) windows.push(sentence); }
    }
    if (YEARS[school.year] && text.length < 400 && CLASSES.test(text) && /\b(student|enrolled|pursuing|degree|standing|undergrad\w*|university|college|must|rising|year)\b/.test(text)
      && !/senior (engineer|leader|manage|level|staff|executive|team|member|developer|director|scientist|stakeholder)|junior (engineer|developer|staff)/.test(text)
      && !YEARS[school.year].test(text) && !/preferred|ideally|a plus/.test(text)) add('class year', sentence, CLASSES);
  }
  if (!fits && windows.length) add('graduation date', windows[0], GRADUATION);
  return [...found.values()];
}
