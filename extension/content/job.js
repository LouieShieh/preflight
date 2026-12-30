// Which job is this? Company, title, place and the text of the posting, for the answers and the cover letter.

import { oneLine, textOf, until, visible } from './dom.js';
import { payIn } from './pay.js';
import { tenant } from './steps.js';
import { companyName, spelled } from './text.js';

const LIMIT = 20_000;
const NOT_THE_POSTING = 'form, fieldset, label, button, nav, header, footer, aside, iframe, [role="form"], [role="navigation"]';   // Claude gets this text, so no questions about visas etc.
const strip = html => {
  const page = new DOMParser().parseFromString(html ?? '', 'text/html');
  for (const item of page.querySelectorAll('br, p, li, div, h1, h2, h3, h4')) item.append('\n');
  return page.body.textContent.replace(/[ \t\u00a0]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
};
const titleCase = text => text.replace(/[-_]+/g, ' ').replace(/\b[a-z]/g, letter => letter.toUpperCase());
const first = (root, ...selectors) => { for (const selector of selectors) { const found = [...root.querySelectorAll(selector)].find(item => root !== document || item.nodeName === 'META' || visible(item)); const text = found && oneLine(found.content ?? textOf(found)); if (text) return text; } return ''; };

const day = text => /^\d{4}-\d\d-\d\d/.exec(text ?? '')?.[0] ?? '';

/** Greenhouse shows no date, but has it in the data its page is built from. */
function published() {
  for (const script of document.scripts) {
    const found = /\\?"published_at\\?":\s*\\?"(\d{4}-\d\d-\d\d)/.exec(script.src ? '' : script.textContent);
    if (found) return found[1];
  }
  return '';
}

/** schema.org's salary as text, for payIn(). */
function salary(base) {
  const { value = base?.value ?? {}, currency = 'USD' } = base ?? {};
  const from = Number(value.minValue ?? value.value ?? value), to = Number(value.maxValue);
  return currency === 'USD' && from > 0 ? `$${from}${to > from ? `-${to}` : ''} per ${value.unitText ?? ''}` : '';
}

/** schema.org JobPosting, which most job pages carry for search engines. */
export function fromLinkedData(root) {
  for (const script of root.querySelectorAll('script[type="application/ld+json"]')) {
    let data;
    try { data = JSON.parse(script.textContent); } catch { continue; }
    const posting = [data, data?.['@graph']].flat(2).find(item => item?.['@type'] === 'JobPosting');
    if (!posting) continue;
    const places = [posting.jobLocation].flat().filter(Boolean).map(({ address = {} }) => [address.addressLocality, address.addressRegion, address.addressCountry?.name ?? address.addressCountry].filter(Boolean).join(', '));
    return { company: oneLine(posting.hiringOrganization?.name), title: oneLine(posting.title), location: [...new Set(places)].join('; '), text: strip(posting.description), released: day(posting.datePosted), pay: payIn(salary(posting.baseSalary)) };
  }
  return null;
}

/** The same, written into the page itself: the job pages of companies that use SuccessFactors. */
export function fromMicrodata(root) {
  const job = root.querySelector('[itemtype$="schema.org/JobPosting"]'), of = name => job?.querySelector(`[itemprop="${name}"]`), text = name => oneLine(of(name)?.getAttribute('content') ?? of(name)?.textContent);
  if (!text('title')) return null;
  const posted = new Date(text('datePosted'));
  return { company: text('hiringOrganization').replace(/,?\s+(inc|llc|ltd|corp|gmbh|plc)\.?$/i, ''), title: text('title'), location: ['addressLocality', 'addressRegion'].map(text).filter(Boolean).join(', '), text: strip(of('description')?.innerHTML), released: Number.isNaN(+posted) ? '' : posted.toISOString().slice(0, 10) };
}

async function page(url) {
  const reply = await fetch(url, { credentials: 'same-origin' });
  if (!reply.ok) throw new Error(`${reply.status} for ${url}`);
  return new DOMParser().parseFromString(await reply.text(), 'text/html');
}

const SITES = [
  { ats: 'Workday', host: /myworkday(jobs|site)\.com$/, async read() {
    // tenant.wd5.myworkdayjobs.com/en-US/Site/job/Place/Title_R123/apply/applyManually
    const match = /^(?:\/recruiting\/([^/]+))?(?:\/[a-z]{2}-[A-Z]{2})?\/([^/]+)\/(?:job|details)\/(.+?)(?:\/apply.*)?$/.exec(location.pathname);
    if (!match) return null;
    const tenant = match[1] ?? location.hostname.split('.')[0];
    const reply = await fetch(`/wday/cxs/${tenant}/${match[2]}/job/${match[3]}`, { headers: { accept: 'application/json' } });
    const { jobPostingInfo: job, hiringOrganization } = await reply.json();
    const text = strip(job.jobDescription);
    return { company: companyName(tenant, oneLine(hiringOrganization?.name), `${job.title}\n${text}`) || titleCase(tenant), title: job.title, location: [job.location, job.country?.descriptor].filter(Boolean).join(', '),
      places: [job.location, job.additionalLocations].flat().filter(Boolean), text, released: day(job.startDate) };
  } },
  { ats: 'Greenhouse', host: /greenhouse\.io$/, async read() {
    const about = /^Job Application for (.+) at (.+)$/.exec(oneLine(document.title));
    // A form inside a company's own site shows only the questions. The posting itself is public.
    const query = new URLSearchParams(location.search), board = query.get('for') ?? '', id = query.get('token') ?? '';
    if (/^\w+$/.test(board) && /^\d+$/.test(id) && !document.querySelector('.job__description')) {
      try {
        const job = await (await fetch(`https://boards-api.greenhouse.io/v1/boards/${board}/jobs/${id}`, { credentials: 'omit' })).json();
        if (job.title) return { company: oneLine(job.company_name), title: oneLine(job.title), location: oneLine(job.location?.name), text: strip(strip(job.content)), released: day(job.first_published) };
      } catch { /* not public any more */ }
    }
    return { company: about?.[2] ?? titleCase(board || location.pathname.split('/')[1]), title: about?.[1] ?? first(document, 'h1'), location: first(document, '.job__location', '.location'), text: first(document, '.job__description', '#content'), released: published() };
  } },
  { ats: 'Lever', host: /lever\.co$/, async read() {
    const posting = /\/apply\/?$/.test(location.pathname) ? await page(location.pathname.replace(/\/apply\/?$/, '')) : document;
    return fromLinkedData(posting) ?? { title: first(document, '.posting-headline h2', '.posting-header h2'), location: first(document, '.posting-categories .location') };
  } },
  { ats: 'Ashby', host: /ashbyhq\.com$/, async read() { return fromLinkedData(document) ?? fromLinkedData(await page(location.pathname.replace(/\/application\/?$/, ''))); } },
  { ats: 'iCIMS', host: /icims\.com$/, async read() {
    // The page shows everything inside a frame. The data for search engines is on the page around it
    const [, id, slug = 'job'] = /^\/jobs\/(\d+)(?:\/([^/]+))?/.exec(location.pathname) ?? [];
    if (!id) return null;
    const where = `/jobs/${id}/${/^(job|login|candidate)$/.test(slug) ? 'job' : `${slug}/job`}`, found = fromLinkedData(document) ?? await page(where).then(fromLinkedData).catch(() => null);
    return { ...(found ?? { title: first(document, 'h1') }), url: location.origin + where };
  } }, { ats: 'SmartRecruiters', host: /smartrecruiters\.com$/ }, { ats: 'Workable', host: /workable\.com$/, async read() {
    const [, company, id] = /^\/([^/]+)\/j\/([^/]+)/.exec(location.pathname) ?? [];
    if (!id) return null;
    const job = await (await fetch(`/api/v2/accounts/${company}/jobs/${id}`)).json();
    return { title: job.title, location: [job.location?.city, job.location?.region, job.location?.country].filter(Boolean).join(', '), text: strip([job.description, job.requirements].filter(Boolean).join('\n')) };
  } }, { ats: 'Oracle', host: /oraclecloud\.com$/, async read() {
    // .../sites/CX_1/job/9043/apply/section/1. The form shows only the title, but the posting is public
    const [, site, id] = /\/sites\/([\w-]+)\/(?:jobs\/preview|requisitions\/preview|job)\/(\w+)/.exec(location.pathname) ?? [];
    if (!id) return null;
    const reply = await fetch(`/hcmRestApi/resources/latest/recruitingCEJobRequisitionDetails?expand=all&onlyData=true&finder=ById;Id=%22${id}%22,siteNumber=${site}`, { headers: { accept: 'application/json' } });
    const { items: [job] } = await reply.json();
    return { title: oneLine(job.Title), location: oneLine(job.PrimaryLocation), places: [job.PrimaryLocation, ...(job.secondaryLocations ?? []).map(place => place.Name)].filter(Boolean), released: day(job.ExternalPostedStartDate),
      text: strip([job.ExternalDescriptionStr, job.ExternalResponsibilitiesStr, job.ExternalQualificationsStr, job.CorporateDescriptionStr].filter(Boolean).join('<br>')) };
  } },
  { ats: 'SuccessFactors', host: /((successfactors|sapsf)\.(com|eu)|ns2cloud\.com|jobs\.hr\.cloud\.sap|jobs2web\.com)$/, async read() {
    // career4.successfactors.com belongs to many companies. Their own pages say more, so this is for runs that begin here
    const [, title = ''] = /^Career Opportunities: (.+?)(?: \(\d+\))?$/.exec(oneLine(document.title)) ?? [], text = first(document, '.jobDisplay', '#jobAppPageTitle');
    return fromMicrodata(document) ?? { company: spelled(tenant(), text) || titleCase(tenant()), title, text };
  } }, { ats: 'Taleo', host: /taleo\.net$/, async read() {
    // The page comes with empty lines, and a script fills them in
    const panels = () => [...document.querySelectorAll('.requisitionDescription .contentlinepanel')].filter(visible), filled = () => panels().some(line => textOf(line).length > 200);
    if (!panels().length || !(filled() || await until(filled, 4000))) return null;
    const lines = panels().map(line => oneLine(textOf(line))), of = name => lines.map(line => new RegExp(`^(?:${name})\\s*:\\s*([\\p{L}\\d].*)$`, 'iu').exec(line)?.[1]).find(Boolean) ?? '';
    const zone = location.hostname.split('.')[0], text = strip(panels().map(line => `<div>${line.innerHTML}</div>`).join('')), posted = new Date(of('Job Posting|Posting Date'));
    return { company: spelled(zone, `${document.title} ${text}`) ?? (of('Company|Agency|Employer') || titleCase(zone)), title: /^Job Description - (.+?)(?: \([\w-]+\))?$/.exec(oneLine(document.title))?.[1] ?? first(document, 'meta[property="og:title"]'),
      location: of('Primary Location|Location').split('-').slice(1, 3).reverse().join(', '), text, released: Number.isNaN(+posted) ? '' : `${posted.getFullYear()}-${String(posted.getMonth() + 1).padStart(2, '0')}-${String(posted.getDate()).padStart(2, '0')}` };
  } }, { ats: 'Eightfold', host: /eightfold\.ai$/ }, { ats: 'BambooHR', host: /bamboohr\.com$/ }, { ats: 'Rippling', host: /rippling\.com$/ },
  { ats: 'Jobvite', host: /jobvite\.com$/ }, { ats: 'JazzHR', host: /applytojob\.com$/ }, { ats: 'Recruitee', host: /recruitee\.com$/ }, { ats: 'Teamtailor', host: /teamtailor\.com$/ }, { ats: 'Breezy', host: /breezy\.hr$/, async read() {
    const posting = await page(location.pathname.replace(/\/apply\/?$/, '')), about = /^(.+) at (.+)$/.exec(oneLine(posting.title));
    return { company: about?.[2], title: about?.[1], location: first(posting, '.location span'), text: strip(posting.querySelector('.description')?.innerHTML) };
  } },
];

/** Everything the page knows about the job. Never fails: what is missing stays empty for the user to fill in. */
export async function readJob(known = {}) {
  const site = SITES.find(({ host }) => host.test(location.hostname));
  let found = null;
  try { found = await site?.read?.(); } catch { /* the site changed; use what is on the page */ }
  found ??= fromLinkedData(document) ?? fromMicrodata(document);
  // An application page of its own usually sits below the page with the posting
  const above = location.pathname.replace(/\/(apply|application|apply-now|new)(\/.*)?$/, '');
  if (!found && above !== location.pathname) { try { found = fromLinkedData(await page(above)); } catch { /* no such page */ } }
  found ??= {};
  // Hosted job boards put the company first: company.example.com or example.com/company
  const labels = location.hostname.split('.');
  const guess = site ? (labels.length > 2 && !/^(www|jobs|careers|apply|app|boards?|job-boards|hire)$/.test(labels[0]) ? labels[0] : location.pathname.split('/')[1] ?? '') : labels.at(-2) ?? '';
  const job = {
    url: found.url ?? location.href, ats: site?.ats ?? location.hostname.replace(/^www\./, ''),
    company: found.company || first(document, 'meta[property="og:site_name"]') || titleCase(guess),
    title: found.title || first(document, 'h1', 'meta[property="og:title"]') || oneLine(document.title), location: found.location ?? '', places: found.places,
    text: (found.text || textOf(document.querySelector('main, [role="main"], #content') ?? document.body, { skip: node => node.matches(NOT_THE_POSTING) })).slice(0, LIMIT), released: found.released ?? '', pay: found.pay ?? '',
  };
  job.pay ||= payIn(job.text);
  // Later steps know less than the first page did, so earlier findings win unless they were empty
  return { ...job, ...Object.fromEntries(Object.entries(known).filter(([, value]) => value)), text: (known.text?.length ?? 0) > 400 ? known.text : job.text };
}
