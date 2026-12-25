// Small text helpers shared by the matching code. Pure functions, no DOM.

/** Lowercase, straight quotes, single spaces, no required marks. Keeps punctuation that carries meaning. */
export function plain(text) {
  return String(text ?? '')
    .replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014]/g, '-').replace(/\u00a0/g, ' ')
    .replace(/\((required|optional|if applicable)\)/gi, ' ').replace(/[*✱]/g, ' ')
    .replace(/\s+/g, ' ').trim().toLowerCase();
}

/** Letters and digits only: "U.S. Citizen" -> "us citizen". For comparing options. */
export function bare(text) {
  return plain(text).replace(/\b([a-z])\.(?=[a-z]\b|\s|$)/g, '$1').replace(/&/g, ' and ').replace(/'/g, '')
    .replace(/[^\p{L}\p{N}+#]+/gu, ' ').trim();
}

export function words(text) {
  return new Set(bare(text).split(' ').filter(Boolean));
}

/** Shared words divided by all words, 0 to 1. */
export function overlap(a, b) {
  const left = words(a), right = words(b);
  const shared = [...left].filter(word => right.has(word)).length;
  return shared / Math.max(1, left.size + right.size - shared);
}

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October',
  'November', 'December'];

/** "2028-12" or "2028-12-20" -> {year: 2028, month: 12, day: 20 or null} */
export function parseDate(value) {
  const match = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(value ?? '');
  return match && { year: +match[1], month: +match[2], day: match[3] ? +match[3] : null };
}

/** Write a date the way a field asks for it, judged from its placeholder or label. */
export function formatDate(value, pattern = '') {
  const date = parseDate(value);
  if (!date) return '';
  const day = date.day ?? 1, two = n => String(n).padStart(2, '0');
  const p = pattern.toLowerCase();
  if (/yyyy-mm-dd/.test(p)) return `${date.year}-${two(date.month)}-${two(day)}`;
  if (/yyyy-mm\b/.test(p)) return `${date.year}-${two(date.month)}`;
  if (/dd\s*[/.]\s*mm\s*[/.]\s*yyyy/.test(p)) return `${two(day)}/${two(date.month)}/${date.year}`;
  if (/mm\s*[/.-]\s*dd\s*[/.-]\s*yy/.test(p)) return `${two(date.month)}/${two(day)}/${date.year}`;
  if (/mm\s*[/.-]\s*yyyy/.test(p)) return `${two(date.month)}/${date.year}`;
  if (/^\s*yyyy\s*$/.test(p)) return String(date.year);
  if (/\bdd?[\s-]+mmm?m?\w*[\s,-]+yyyy|\bdd?[\s-]+mon[\s,-]+yyyy/.test(p)) return `${day} ${MONTHS[date.month - 1].slice(0, 3)} ${date.year}`;
  if (/\b(mon|mmm+)[\s-]+dd?[\s,-]+yyyy/.test(p)) return `${MONTHS[date.month - 1].slice(0, 3)} ${day}, ${date.year}`;
  if (date.day) return `${two(date.month)}/${two(date.day)}/${date.year}`;
  return `${MONTHS[date.month - 1]} ${date.year}`;
}

/** How a text writes the name that an address runs together: "statestreet" is "State Street". Null if it never does. */
export function spelled(slug, text) {
  const words = text.split(/\s+/), wanted = slug.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!wanted) return null;
  for (let from = 0; from < words.length; from++) {
    for (let joined = '', to = from; to < from + 5 && to < words.length; to++) {
      joined += words[to].toLowerCase().replace(/[^a-z0-9]/g, '');
      if (joined === wanted && /^\W*[A-Z0-9]/.test(words[from])) return words.slice(from, to + 1).join(' ').replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '');
      if (!wanted.startsWith(joined)) break;
    }
  }
  return null;
}

/** Workday names the legal entity ("SSB&T", "0042 Acme, Inc."). If that is not the name in the address, see what the posting calls it. */
export function companyName(tenant, entity, text) {
  const name = (entity ?? '').replace(/^\d+\s+/, '').replace(/,?\s+(inc|llc|l\.l\.c|ltd|corp|gmbh|plc|l\.?p)\.?$/i, '').trim();
  return name.toLowerCase().replace(/[^a-z0-9]/g, '').includes(tenant.toLowerCase()) ? name : spelled(tenant, text) ?? name;
}
