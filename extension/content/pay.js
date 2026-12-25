// The pay a posting names, short enough for one cell of a table: "$45–55/hr". Pure function.

const NUMBER = String.raw`(\d[\d,]*(?:\.\d+)?)\s?(k)?\b`;
const PER = String.raw`(?:\s*(?:usd|\/ ?(?:hr|hour|wk|week|mo|month|yr|year)\b|per hour|an hour|per year))?`;
const RANGE = new RegExp(String.raw`\$\s?${NUMBER}${PER}(?:\s*(?:-|–|—|to|and)\s*(?:usd )?\$?\s?${NUMBER})?`, 'gi');
const UNITS = [
  ['hr', /\b(hour(ly)?|hrs?)\b/i], ['wk', /\bweek(ly)?\b/i], ['mo', /\b(month(ly)?|mo)\b/i],
  ['yr', /\b(year(ly)?|annual(ly|ized)?|yr|per annum|base salary|salary)\b/i],
];
const LIKELY = { hr: [10, 400], wk: [400, 12_000], mo: [1500, 40_000], yr: [25_000, 900_000] };
const WAGE = /\b(pay|salary|compensation|wages?|base|rate|earn|internship|ranging)\b/i;
const NOT_PAY = /\b(million|billion|trillion|mm|bn|[mbt]\b|bonus|relocation|housing|allowance|reimburse|valuation|raised|funding|assets|revenue|401|donat|match|insurance|deductible|discount|tuition|gift|credit)/i;

/** "$45–55/hr", "$120,000–150,000/yr" or '' if the text names no pay, or none that is clearly pay. */
export function payIn(text) {
  const all = String(text ?? '').replace(/\u00a0/g, ' ');
  for (const match of all.matchAll(RANGE)) {
    const [whole, low, lowK, high, highK] = match, end = match.index + whole.length;
    const before = all.slice(Math.max(0, match.index - 70), match.index), after = all.slice(end, end + 45);
    // "$16,500 plus a signing bonus" is pay, "$5,000 signing bonus" is not
    if (NOT_PAY.test(after.slice(0, 22).replace(/\b(plus|and|\+)\b.*|[.,;(].*/i, '')) || NOT_PAY.test(before.slice(-28).replace(/.*[.;)]/, ''))) continue;
    const number = (digits, k) => Number(digits.replace(/,/g, '')) * (k ? 1000 : 1);
    const from = number(low, lowK || highK), to = high ? number(high, highK || lowK) : 0;
    const fits = unit => from >= LIKELY[unit][0] && Math.max(from, to) <= LIKELY[unit][1];
    // The unit closest to the number: inside it, after it, then before it. Then what the size alone says.
    if (/\bcanadian dollars|\bcad\b/i.test(after.slice(0, 20))) continue;
    const near = [whole, after, before].map(part => UNITS.find(([name, pattern]) => pattern.test(part) && fits(name))?.[0]).find(Boolean);
    if (!near && /stipend/i.test(before.slice(-28))) continue;   // for the whole summer, as far as we know
    const unit = near ?? (fits('yr') ? 'yr' : fits('hr') && WAGE.test(before) ? 'hr' : null);
    if (!unit || (to && to < from)) continue;
    const show = amount => amount.toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: amount % 1 ? 2 : 0 });
    return `$${show(from)}${to > from ? `–${show(to)}` : ''}/${unit}`;
  }
  return '';
}
