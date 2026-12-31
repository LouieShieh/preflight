// Decides what a form field is asking for, from its label. Pure functions, no DOM.
//
// RULES is an ordered list: the first rule that fits wins, so narrow rules come before broad ones. A rule names a key
// ("name.first", "auth.sponsorship") and answer.js knows how to answer each key. A field without a rule is an open
// question: it goes to the saved answers, then to Claude, then to the user. A wrong rule is worse than no rule, so
// anything that needs reading comprehension ("are you enrolled in one of the following programs...") has none.

import { plain } from './text.js';

const SHORT = 70;   // labels longer than this are questions, not names of fields
const CHOICE = ['select', 'combobox', 'radio', 'checkboxes', 'buttons', 'checkbox'];
const TEXT = ['text', 'textarea'];
const DATES = /\b(january|february|march|april|october|november|december|winter|spring|fall|autumn|co-?op|year-round|part[- ]time)\b/;

const rule = (key, yes, { not, short, kinds, noDates } = {}) => ({ key, yes, not, short, kinds, noDates });

export const RULES = [
  // --- Documents ----------------------------------------------------------------------------------------------------
  rule('docs.cover_letter', /cover ?letter|letter of (interest|motivation)|motivation(al)? letter/, { kinds: ['file'] }),
  rule('docs.graduate_transcript', /^(graduate|master'?s?|ph\.?d|doctoral) (school )?transcript/, { kinds: ['file'] }),
  rule('docs.transcript', /transcript/, { kinds: ['file'] }),
  rule('docs.resume', /resume|résumé|\bcv\b|curriculum/, { kinds: ['file'] }),
  rule('docs.cover_letter_text', /^(enter |paste |type )?(your )?cover ?letter|letter of (interest|motivation)/, { kinds: ['textarea'] }),
  rule('docs.resume_text', /^(paste |enter )?(your )?(resume|résumé|cv)( ?\/ ?cv)?( text)?$/, { kinds: ['textarea'] }),

  // --- Follow-ups to the question above, which only make sense together with it ---------------------------------------
  rule('auth.details', /\b(details?|explain|describe|elaborate)\b.*\b(work authori[sz]ation|authori[sz]ation to work|sponsorship|immigration status|visa status)\b/, { kinds: TEXT }),
  rule('follow_up', /^\(?(if|for) (yes|no|so|not|other|others|applicable|you (answered|selected|chose|responded|said|checked|heard|learned|attended|were referred|are a relative)|answered|selected|the above|any|referred|(your|the) \w+ is not listed|["'(])|^if .{0,40}\b(other|yes|no)\b.{0,20}(,|please|:|above|to )|^please (specify|explain|elaborate|provide (additional|more|any additional) (detail|context|information))|answer(ed)? above|previous question|^other,? please|^details?$|in more details?$|\(for source\)$|\(if different\b/, { kinds: TEXT }),

  // --- Where to work. Before the authorization rules: "you must have proper authorization to work from the locations selected" -------------
  rule('availability.place', /\b(location|office|site)s? (preferences?|of (interest|choice|preference))\b|\b(prefer(red)?|desired|top|ideal|favou?rite)\b[\w ,/()-]{0,30}\b(location|office|cit(y|ies)|site)\b|\b(which|what|select|choose|indicate|list|rank)\b.*\b(location|office|cit(y|ies)|site)(s|\(s\))?\b.*\b(appl(y|ying)|interested|prefer(red|ence)?|open to|like to|willing|be placed|work (from|in|at))\b/,
    { not: /^(\w\. )?(do|are|is|will|would|can|could|have|did|if|i|for each) |\bcurrent(ly)?\b|resid(e|ing|ence)|\b(you|live|living) (located|based|in)\b|legal|right to work|sponsor|authori[sz]ed|universit|school|campus|\bother [\w ]*locations|remote or|hybrid or|interview|relocat|\b(date|terms?\b|terms?\(s\)|hours)/ }),

  // --- Agreements and signatures ---------------------------------------------------------------------------------------
  rule('consent.sms', /\bsms\b|(text messag\w*|\btexts\b).*(consent|agree|receiv|opt|recruit|interview|update)|(consent|agree|receiv|opt)\w*.*text messag/, { not: /verification code/ }),
  rule('consent.pool', /talent (community|network|pool)|(future|other|similar) (opportunit|opening|role|position|job)\w*.*(consider|contact|notif|keep|email|interest)|(consider|contact|notif|keep)\w*.*(future|other|similar) (opportunit|opening|role|position|job)|job alerts?|marketing (email|communication)|hear more about .{0,20}(career|job) opportunit|new job posting/, { kinds: CHOICE, not: /salary|location|office/ }),
  rule('consent.visible', /\bmy profile visible\b|visib\w+ of my profile|profile visibility/, { kinds: CHOICE }),
  rule('consent.sign', /\b(e-?|electronic )?signature\b|\bsign (here|below)\b|(type|print|enter) your (full )?(legal )?name (to|as|below|if)|by typing my name/),
  rule('consent.agree', /^i (have )?(read|reviewed|understand|agree|certif|acknowledge|consent|attest|confirm|declare|hereby|authorize)|do you (agree|attest|consent|acknowledge)|by (checking|clicking|submitting|signing|ticking)|privacy\b|terms (and|&|of) (conditions|use|service)|acknowledg|applicant (statement|certification)|gdpr|data (processing|protection|retention)|personal data|certification statement|arbitration|non-?disclosure|code of conduct|\bi understand that\b|false statement|strict(est)? confiden/),

  rule('account.security', /\b(security|secret) (question|answer)|maiden name/, { not: /cyber|clearance/ }),
  rule('account.code', /\b(verification|one-?time|confirmation) (pass)?(code|pin)\b|^(enter |type )?(the |your )?(code|pin|otp|passcode)( digit)?( ?\d)?$/, { kinds: TEXT }),

  // --- Work authorization. The order matters: "authorized to work ... without sponsorship" is about sponsorship. --------
  rule('auth.us_person', /\bu\.?s\.? person\b|\bnon-u\.?s\.? person|export (control|administration|regulation|compliance|licen)|technology export|\bitar\b|protected individual|citizen\b.*(permanent resident|asylee|refugee)/, { not: /sponsor|authori[sz]ed to work|will you be able to/ }),
  rule('auth.sanctions', /\bcuba\b|north korea|\bsyria\b|sanctioned (countr|part)/),
  rule('auth.no_sponsorship', /(authori[sz]ed|eligible|ability|able|right|permitted|legally)\b.*\bwithout\b.*(sponsor|restriction|visa)|authori[sz]ed.*(on an? (unrestricted|ongoing|indefinite|permanent) basis|indefinitely|permanently|now and in the future)|unrestricted\b.*(work|authori[sz]ation|right)|will not (need|require).*sponsor/, { not: /unable to provide|relocation assistance/ }),
  rule('auth.any_employer', /(authori[sz]ed|eligible|right|permitted)\b.*\bwork\b.*\b(any|all)\b.*\bemployers?\b/),
  rule('auth.cpt', /\b(require|need)\b.*\b(cpt|opt)\b.*(school|arrangement)|(plan|plans|intend)\b.*\b(cpt|opt)\b|curricular practical|academic opt|\bopt\b.*(eligible|extension)|(eligible|period).*optional practical/),
  rule('auth.sponsorship', /(require|need)\w*\b.*\b(sponsor|visa|h-?1-?b|work permit|immigration (support|assistance))|sponsor\w*\b.*\b(require|need)|(future|visa|immigration) sponsorship/, { kinds: CHOICE, not: /unable to provide|context|without|accommodat/ }),
  rule('auth.sponsorship_text', /(require|need)\w*\b.*\b(sponsor|visa\b|h-?1-?b)/, { kinds: TEXT, not: /context|type of|expir/ }),
  rule('auth.clearance', /security clearance|(active|current|hold|have|obtain).*\bclearance\b|clearance (level|status)|^clearance/),
  rule('auth.us_citizen', /(are you|is) a ?n?\s?(u\.?s\.?|united states|american) citizen/, { not: /citizens?,? ?(or\b|and\b|\/)/ }),
  rule('auth.dual', /(dual|other|previous\w*|former\w*).*(nationalit|citizenship)/),
  rule('auth.status', /(visa|immigration|work authori[sz]ation|work permit|employment authori[sz]ation|authori[sz]ation|right to work|citizenship) (status|type|category)|(nature|basis) of your right|(type|kind) of (visa|work permit)|select one of the following.*work authori[sz]ation|which .*(describes?|applies).*(work authori|right to work|visa|immigration)/, { not: /type of visa sponsorship|expir/ }),
  rule('auth.status', /^(what is your )?(current )?(u\.?s\.? )?(work|employment) authori[sz]ation\??$/, { kinds: TEXT }),
  rule('auth.citizenship', /^(country of )?(citizenship|nationality)$|(what|which|country).*(citizenship|nationality|citizen of)/),
  rule('auth.authorized', /(legal(ly)?|lawful(ly)?|authori[sz]ed|authori[sz]ation|eligib(le|ility)|right|entitled|permitted)\b.*\b(work|employ)|^(u\.?s\.? |us |united states )?(work|employment) (authori[sz]ation|eligibility)\??$/, { not: /under 18|overtime|weekend|unable to provide|locations? (that )?you selected|office location|benefits|currently reside/ }),

  // --- Voluntary self-identification ------------------------------------------------------------------------------------
  rule('eeo.hispanic', /hispanic|latin[oax]/, { not: /race/ }),
  rule('eeo.race', /\brace\b|\bethnic/),
  rule('eeo.transgender', /transgender|\btrans\b/),
  rule('eeo.orientation', /sexual orientation|lgbt/),
  rule('eeo.pronouns', /\bpronouns?\b/),
  rule('eeo.gender', /\bgender\b|^sex$/),
  rule('eeo.veteran', /veteran|military (status|service)|armed forces|served in the/),
  rule('eeo.age', /^(what is )?your (current )?age\b|\bage (range|group|bracket)/),
  rule('eeo.other', /communit(y|ies) do you (belong|identify)|do you identify as (a |an )?(member|part) of|first[- ]generation|household earner|free school meals|parents? or guardians?|socio-?economic|school did you attend .*secondary/),
  rule('eeo.accommodation', /(adjustment|accommodation)s?\b.*(recruit|interview|application|hiring|process|assessment)|(require|need|request)\w*\b.*\b(reasonable|workplace) (adjustment|accommodation)|with(out)? (or without )?(a )?(reasonable )?(workplace )?(adjustment|accommodation)/, { not: /relocat|housing/ }),
  rule('eeo.disability', /\bdisabilit|\bdisabled\b/, { not: /accommodat/ }),

  // --- Yes/no questions employers repeat --------------------------------------------------------------------------------
  rule('availability.minor', /(under|younger than) (the age of )?(18|eighteen)\b.*(permit|proof|furnish|certificate)/, { kinds: CHOICE }),
  rule('availability.over_18', /(at least|over|minimum of|are you|above|currently) ?(the age of )?(18|eighteen)\b|\b18 (years|or older)|legal(ly)? (working )?age|age of majority|minimum (legal |working )?age\b/, { not: /^if|under 18|permit/ }),
  rule('history.convicted', /convict|felony|misdemeanor|criminal (record|history|offen)|plea?d(ed)? guilty/),
  rule('history.noncompete', /non-? ?compet|non-? ?solicit|restrictive covenant|garden leave|(agreement|contract\w*|obligation|restriction)s?\b.*(prevent|restrict|limit|prohibit|interfere|impact|hinder|on your employment)/, { not: /civilian|ethics/ }),
  rule('history.government', /government (employee|official)|public official|employed (by|with) (the |a |any )?((federal|state|local|u\.?s\.?) )?government|politically exposed/, { not: /family/ }),
  rule('history.relatives', /\brelatives?\b|\brelated to (any|an?|some)(one|body)?\b|family members?/, { kinds: CHOICE, not: /relative to|health care/ }),
  rule('history.knows', /\bknow ((any|some)(one|body)\b(.*\b(work|employ)| (at|from|in|within)\b)|any ((current|former|past|present|or) )*employees?\b)/, { kinds: CHOICE }),
  rule('history.applied_before', /\bfiled an application\b.*\bbefore\b|(previously|ever|before|already|last \d+|within the (last|past))\b.*\bappl(y|ied)\b|\bappl(y|ied)\b.*(before|previously|in the past|(past|last) \d+)/),
  rule('history.source', /how (did|have|do) you (first |originally |initially )?(hear|learn|find|come across|discover)|where did you (first |originally |initially )?(hear|find|learn|see)|(referral|application|candidate|recruit\w*) source|^source( type)?$|heard about us/, { not: /in more detail|please (explain|elaborate)|who (referred|told)|find (the|this) (interview|process)/ }),
  rule('history.references', /\b(professional |work |personal )?references?\b.*\b(name|contact|phone|e-?mail|list|provide)|(name|contact|phone|e-?mail|list|provide)\b.*\breferences?\b/, { kinds: TEXT, not: /reference (number|code|id)|job reference/ }),
  rule('history.referred', /\breferr(ed|al)\b/, { kinds: CHOICE }),
  rule('history.referrer', /\b(who|name|someone|anyone|employee|person)\b.*\brefer(red|ral|rer|ring)?\b|\brefer(red|ral|rer)\b.*\b(by|name|who)\b/, { kinds: TEXT }),
  rule('history.worked_here', /(have|did|were|are) you\b.*\b(ever|previously|previous|former|formerly|now|currently|before|past)\b.*\b(work(ed)?|employ(ed|ee)|intern(ed)?|contractor)\b|(have|did) you (ever )?work(ed)? (for|at)\b|^(previous|former|current) (?!or most)\w* ?employee$/, { kinds: CHOICE, not: /know |experience|years|skill|project|remote|shift|\bteam\b|authori|require|language|tools?|part[- ]time|enrolled|student|reside|leadership|phd|client|completed|program/ }),

  // --- Availability ------------------------------------------------------------------------------------------------------
  rule('availability.relocate', /relocat|willing to move/, { kinds: CHOICE, noDates: true, not: /need to relocate|legally|authori[sz]ed|(not|no) .*(offer|provide).*are you able to work|offered\. are you able|commuting distance|or are you currently|accommodat/ }),
  rule('availability.travel', /(willing|able|comfortable|available)\b.*\btravel|^travel (requirement|percentage)/, { kinds: CHOICE }),
  rule('availability.onsite', /(willing|able|comfortable|available|commit|open|can you|will you|confirm)\b.*(\bon-?site|on site|in[- ]person|in[- ](the )?office|hybrid|commut|from (the|our|one of our) [\w ]*office|(at|to) (one of )?our [\w ]*(office|headquarters|hq))/, { kinds: ['select', 'combobox', 'radio', 'buttons'], noDates: true, not: /legally|authori[sz]ed|located in|locations you|currently based|reside|reliable|living in|\bfeb\b|\bjan\b|accommodation|adjustment/ }),
  rule('availability.dates', /start ?\/ ?end|(ideal|preferred) internship dates|(start|begin)\w*\b.*\b(and|to|through|-)\b.*\b(end|finish|latest)\b|what dates (are|would|will) you|^(internship |target )?(dates|date range)( of availability)?$/, { kinds: TEXT }),
  rule('availability.end', /\bend(ing)? date\b|\b(when|what date)\b.*\b(end|ending|finish|conclude|leave)\b|(latest|last) (date|day)|available (until|through)\b/, { noDates: true, not: /graduat|degree|studies|employ(er|ment)|school|enroll|offer|deadline/ }),
  rule('availability.start', /\bstart date\b|(earliest|soonest|ideal|preferred|desired|available|availability)\b.*\b(start|begin|join|commence|date)|\b(when|what date|how soon)\b.*\b(start|begin|join|commence|available)|date\b.*\bavailab|^availab(le|ility)( date| to start| from)?$/, { not: /^are you|graduat|degree|education|school|university|\bclass\b|enroll|program (start|began)|full-time offer|full time offer|return|suit|cohort|target|licen[cs]e|expected to run|describe|project/ }),
  rule('availability.salary', /(salary|compensation|\bpay\b|wage|remuneration|hourly rate)\b.*(expect|desire|requir|range|target|request|minimum)|(expect|desire|requir|target|minimum|requested)\w*.*(salary|compensation|\bpay\b|wage|hourly rate)/, { not: /current (salary|compensation)|comfortable with|does this|align/ }),

  // --- Name ----------------------------------------------------------------------------------------------------------------
  rule('name.preferred_last', /preferred (last|family|sur)/, { short: true }),
  rule('name.preferred', /^(what is your |your )?prefer(red)? (first |given )?name|nick ?name|(name|what) .*(go by|prefer to be called|like to be called|should we call)|known as|chosen name|different preferred name/),
  rule('name.first', /\b(first|given|fore)[ -]?names?\b/, { short: true, not: /and last|\/ ?last|last name|referr|emergency|manager|reference|supervisor|parent/ }),
  rule('name.middle', /middle (name|initial)/, { short: true }),
  rule('name.last', /\b(last|family|sur)[ -]?names?\b/, { short: true, not: /first|referr|emergency|manager|reference|maiden|supervisor|parent/ }),
  rule('name.suffix', /^(name )?suffix$|^prefix$|^salutation$|^title \(mr/),
  rule('name.full', /^((what is )?your |candidate |applicant )?(legal |full |complete )*(first (and|&) last )?name( \(?(first|as it appears|as shown|full|legal).*)?[?:]?$/, { short: true }),

  // --- Contact -------------------------------------------------------------------------------------------------------------
  rule('contact.email', /(university|college|school|personal)[- ](issued )?e-?mail/),
  rule('contact.email', /^(login|user ?name|user ?id)$/, { kinds: ['text'] }),   // on forms that make an account along the way
  rule('contact.email', /\be-?mail\b/, { short: true, not: /manager|supervisor|reference|referr|emergency|recruiter|parent|alternat|secondary|manage|opt/ }),
  rule('contact.phone_type', /(phone|device|number) (device )?type|type of (phone|device|number)/, { short: true }),
  rule('contact.phone_extension', /^(phone )?ext(ension)?\.?$|phone extension/, { short: true }),
  rule('contact.phone_country', /country( ?\/ ?region)? (phone |calling |dialing )?code|(phone|dial\w*|calling) (country )?code|phone country/, { short: true, not: /number\b.*\(|digits/ }),
  rule('contact.phone', /\b(phone|mobile|cell(ular)?|telephone|contact number|téléphone)\b/, { short: true, not: /manager|supervisor|reference|emergency|recruiter|parent|alternat|secondary|\bios\b|android/ }),
  rule('links.all', /linked ?in.*(git ?hub|website|scholar|portfolio)|(git ?hub|website|scholar|portfolio).*linked ?in|^(relevant |other |any )*(links|urls)$/, { kinds: ['textarea'] }),
  rule('links.linkedin', /linked ?in/, { not: /how did you|hear|found/, kinds: TEXT }),
  rule('links.github', /git ?hub|git ?lab|bitbucket/, { kinds: ['text'], not: /proud|describe|example|share code/ }),
  rule('links.other', /twitter|^x$|\bx\.com|\bx (handle|profile|account)|facebook|instagram|stack ?overflow|kaggle|dribbble|behance|google scholar|leetcode|hugging ?face|tiktok|youtube/, { short: true, kinds: ['text'] }),
  rule('links.website', /^(what is your |personal |your |portfolio |professional |online )*(web ?site|portfolio|web ?page|blog|url|link)s?\b.{0,40}$|portfolio (url|link|website)|personal (site|url|page|website)/, { kinds: ['text'], not: /password|company|uid|hear/ }),

  // --- Education ---------------------------------------------------------------------------------------------------------------
  rule('education.school', /(college|university|school)\b.*\b(currently attend|studying at)/, { not: /^(are|do|will) you/ }),
  rule('education.gpa', /\bgpa\b|grade point average|cumulative (grade|average)/, { not: /(?<!under)graduate|doctora|master|high school|above|at least|minimum|grading scale/ }),
  rule('education.school', /^(what|which|enter|select|please (enter|select|re-?confirm|provide|indicate|list|specify)|from the dropdown|current|your|name of)\b.*\b(school|university|college|institution)\b|^(school|university|college|institution)( ?(\/|or) ?(school|university|college|institution))*( name| attended)?$/, { not: /location|scale|when|degree|major|expected|gpa|level|year|cluster|events?|society|campus|club|standing|availab|e-?mail|high ?school/ }),
  rule('education.end', /^year of graduation|graduat\w* (date|month|year|term|semester|timeline|class)|(expected|anticipated|estimated|projected)\b.*(graduat|completion|conferral)|\b(when|what|which)\b.*\b(date|month|year|semester|term|do you|are you|will you|did you|is|expect)\b.*\b(graduat|complete your (studies|degree|program|university|education)|finishing your)|^graduation|(degree|program) (completion|conferral) date|class of\b|completion year|finish\w* your (academic|university|college)? ?(studies|degree)/, { not: /high ?school|doctora|\bphd\b|master|graduate (school|program|degree|student)|before graduating|return|grade|requirement|plan(s|ning)? (to do )?after|months? after|how many|how do/ }),
  rule('education.year', /(class|academic|school|college|undergraduate|university) (year|standing|level|status)\b|\byear\b.*\b(in|of|at) (school|college|university|study|your)\b|(freshman|sophomore)\b.*(junior|senior)|(which|what) (best )?.{0,30}(applies|describes) .*(undergrad|student year)|^year in\b/, { not: /graduat|phd|^are you|experience|final year/ }),
  rule('education.level', /(current|which|what)\b.*\b(level of (study|degree|education|schooling)|degree level|education level)|(level of (study|schooling|education)|degree)\b.*\b(currently|in progress|pursuing|seeking)|^(current )?(academic )?degree( type| level| program| sought)?$|degree of study|degree are you/, { not: /field|major|discipline|completed|obtained|have completed|gis\b|^are you/ }),
  rule('education.completed', /highest\b.*\b(education|degree|schooling|qualification)|(education|degree)\b.*\b(completed|obtained|attained|received)/, { kinds: CHOICE, not: /pursuing|in progress|attending|^are you|^is your|^have you|\bby\b/ }),
  rule('education.major', /^(what is |what's |your |primary |current |intended |undergraduate |undergrad )*(major|field\(?s?\)? of study|discipline|area of study|concentration|course of study|degree (program|subject))\b.{0,40}$|^major\b/, { not: /why|interest|second|minor|post-?graduate|(?<!under)graduate degree|master|\bphd\b/ }),
  rule('education.second_major', /(second(ary)?|double) major/, { short: true }),
  rule('education.minor', /\bminors?\b/, { short: true, not: /major/ }),
  rule('education.enrolled', /^(are|will) you( [\w-]+){0,5} (student|enrolled)\b/, { kinds: CHOICE, not: /bachelor|master|\bphd\b|doctor|graduate|degree|major|discipline|engineering|science| at (?!the time|least)|final year|eligible|credit|university of|available|groups?\b/ }),

  // --- Current job ------------------------------------------------------------------------------------------------------------------
  rule('experience.current_company', /(current|most recent|latest|present) ?(\/|or)? ?((most )?recent )?(employer|company|organi[sz]ation)|^(employer|current company|org|organization)$|(employer|organization) of your most recent/, { kinds: TEXT }),
  rule('experience.current_title', /(current|most recent|latest|present) ?(\/|or)? ?((most )?recent )?(job |position |role )?(title|role|position)\b|title of your most recent/, { kinds: TEXT }),

  // --- Address ------------------------------------------------------------------------------------------------------------------------
  rule('address.line2', /address( line)? ?(2|two)\b|\b(apt|apartment|suite|unit)\b/, { short: true }),
  rule('address.type', /^address type$|^type of address$/, { kinds: CHOICE }),
  rule('address.since', /how long\b.*\baddress/),
  rule('address.line1', /address( line)? ?(1|one)\b|(street|mailing|home|current|permanent|postal|residential|physical) address|^(full )?address$|^street$/, { short: true, not: /e-?mail/ }),
  rule('address.full', /(permanent|mailing|home|current) address \(/, { kinds: TEXT }),
  rule('address.postal_extension', /\b(zip|postal|post) ?code (ext|suffix|plus)|\bzip ?\+ ?4/, { short: true }),
  rule('address.postal', /\b(zip|postal|post) ?code\b|^zip$|^postal$|^postcode$/, { short: true }),
  rule('address.county', /^county\b/, { short: true }),
  rule('address.city_state', /\bcity\b.*\b(state|country)\b|(current|your|home) location|where (are you|do you) (currently |presently )?(based|located|live|reside)|location \(city\)|^location$|city \(|(city|location) (of residence|you (live|reside))/, { kinds: TEXT, not: /office|prefer|interested|relocat|duration|during|willing|job/ }),
  rule('address.city_state', /^(location|current location|your location|location \(city\))$/, { kinds: ['combobox'] }),
  rule('address.city', /^(current |home |your )?(city|town)( ?(\/|or) ?town)?$/, { short: true }),
  rule('address.state', /^(current |home |your |u\.?s\.? |residing )*(state|province|region)( ?(\/|or|,|of) ?\w+)*( \(.*\))?$|\bstate\b.*\b(do you|you)\b.*\b(reside|live)|^state of residen/, { short: true, not: /statement|remote/ }),
  rule('address.country', /^(current |home |your )?(country)( ?(\/|or|of) ?\w+)*$|\bcountry\b.*(do you|are you)\b.*(reside|live|located|based)/, { short: true, not: /citizen|national|phone/ }),

  rule('skills', /^(your |key |technical |relevant )?skills?( ?(\/|and|&) ?\w+)*$|type to add skills/, { short: true }),
  rule('languages', /^languages?( spoken)?$/, { short: true }),
  rule('date.today', /^(today'?s? )?date$|^date signed$|^current date/, { short: true }),
];

// Inside a repeated block ("Work Experience 2") the labels are short and mean something else than on the main form.
const PLACES = [['city', /^(city|town)( ?(\/|or) ?town)?$/], ['state', /^(state|province|region)( ?(\/|or) ?\w+)*$/], ['country', /^country( ?(\/|or) ?\w+)*$/]];
const SECTIONS = {
  experience: [
    ['company', /company|employer|organi[sz]ation/], ['title', /title|position|role(?! desc)/], ...PLACES, ['location', /location|city/],
    ['current', /current(ly)? (work|employ|position|role|job)|i (currently|presently|still)|present$/], ['start', /start|from|begin/],
    ['end', /\bend|\bto\b|until|finish/], ['description', /description|responsibilit|duties|summary|details/],
  ],
  education: [
    ['school', /school|university|college|institution/], ['degree', /degree|qualification/], ['minor', /minor/],
    ['major', /field|major|discipline|subject|area of study|branch of study|course/], ...PLACES, ['location', /location|city/], ['gpa', /gpa|grade|result/],
    ['current', /current(ly)? (attend|enroll|stud)|i (currently|presently|still)/], ['start', /start|from|begin|first year/],
    ['end', /\bend|\bto\b|graduat|complet|last year|until/],
  ],
};
/** "Employer Country" asks where the employer is, not who it is. */
const WHERE = /^(the )?(employer|company|organi[sz]ation|work ?place|job|school|university|college|institution)('?s)?[ /:-]+(?=(city|town|state|province|region|country|location)\b)/;
/** What else forms want to know about an employer or a school. The name is no answer to any of it. */
const ABOUT = /\b(address|street|zip|postal|post ?code|county|(tele)?phone|fax|e-?mail|web ?site|url|industry|sector|size|type|status|supervisor|manager|references?|reason|leaving|contact(ed)?|permission)\b|^(is|are|was|were|did|do|does|may|can|has|have)\b/;
const NAMED = /^(the |current |previous )?(employer|company|organi[sz]ation|school|university|college|institution)('?s)? name\b|^name\b(?!.*\b(supervisor|manager|contact|reference))/;

/** The rule key for a field, or null for an open question. field: {label, kind, section?} */
export function classify(field) {
  const label = plain(field.label).replace(/\s*:$/, '');
  if (!label) return null;
  if (field.section) {
    const asked = label.replace(WHERE, ''), about = ABOUT.test(asked) && !NAMED.test(asked);
    const found = SECTIONS[field.section.kind]?.find(([part, pattern]) => pattern.test(asked) && !(about && /^(company|title|school)$/.test(part)));
    if (found && /^(school|degree|major)$/.test(found[0]) && /\b(2|second(ary)?|other|additional)$|^(second(ary)?|other|additional)\b/.test(label)) return null;   // "Major 2"
    if (found) return `${field.section.kind}[].${found[0]}`;
  }
  // One box to tick that starts with "I ..." is an agreement, whatever the question above it is about
  if (field.kind === 'checkboxes' && field.options?.length === 1 && /^(i\b|yes,? i\b|by (checking|clicking|ticking|selecting)|acknowledge|agree|accept|confirm)/.test(plain(field.options[0]))
    && !/\bsms\b|text messag|talent/.test(label)) return 'consent.agree';
  for (const { key, yes, not, short, kinds, noDates } of RULES) {
    if (kinds && !kinds.includes(field.kind)) continue;
    if (short && label.length > SHORT) continue;
    if (noDates && DATES.test(label)) continue;
    // The city or phone number in a block about a job is the employer's, not the user's
    if (yes.test(label) && !not?.test(label)) return field.section && /^(address|contact|name)\./.test(key) ? null : key;
  }
  return fromOptions(field.options);
}

/** A list of all universities or countries contains any word, so only short lists say what a question is about. */
const shortList = options => (options?.length <= 40 ? options : []);

/** "Please check one of the boxes below" says nothing. The boxes do. */
function fromOptions(options) {
  const text = shortList(options).map(plain).join('\n');
  if (/\bh-?1-?b\b/.test(text) && /\bf-?1\b|\bopt\b/.test(text)) return 'auth.status';
  if (/\bdisabilit/.test(text)) return 'eeo.disability';
  if (/\bveteran/.test(text)) return 'eeo.veteran';
  if (/hispanic|african american|pacific islander/.test(text)) return 'eeo.race';
  if (/^(fe)?male$/m.test(text)) return 'eeo.gender';
  return null;
}

const TERMS = /\bterms\b|privacy|data (protection|processing|retention)|personal (data|information)|\bgdpr\b/;
const MORE_THAN_TERMS = /certif|\btrue\b|truthful|accura|\bcorrect\b|signature|\bsign(ed|ing)?\b|arbitrat|background|credit|consumer report|\bdrug|investigat|references?\b|at[- ]will|disclosure agreement|non-?disclosure|\bnot (to )?(disclose|discuss|share|reveal)|confidential|non-?compete|authori[sz]e|\breleas|waive|\bsms\b|text messag|marketing|newsletter|talent|(future|other|similar) (opportunit|role|job|position|opening)|\bai\b|artificial intelligence/;

/**
 * A box that says no more than "I have read the terms" or the privacy notice. One that also certifies the answers, allows a
 * background check or gives up a right is a signature, and never counts as this.
 */
export function onlyTerms(field) {
  const text = plain([field.label, ...(field.options ?? []), field.help].filter(Boolean).join(' \n '));
  return TERMS.test(text) && !MORE_THAN_TERMS.test(text);
}

/** The same for a page with a long statement, where single words such as "background" mean little. */
export const plainStatement = text => /privacy|personal (data|information)/i.test(text)
  && !/\bcertif(y|ies)\b|\battest\b|true,? (and|or|complete|correct)|(accurate|correct) and|arbitrat|background (check|investigat|screen)|(credit|consumer) report|\bdrug|\bat[- ]will\b|liabilit|\bwaive|signature|non-?disclosure/i.test(text);

/** Questions Claude must never answer: a blank here goes to the user. Keep in step with SENSITIVE in writer.py. */
export const SENSITIVE = /\bssn\b|social security|date of birth|birth ?date|passport|driver'?s? licen[cs]e|bank account|routing number|sponsor|visa\b|\bh-?1-?b\b|\bf-?1\b|work authori[sz]ation|authori[sz]ed to work|right to work|permanent residen|green card|(work|residence) (permit|pass)|citizen|nationalit|immigration|\bu\.?s\.? person|export control|\bitar\b|clearance|\bcuba\b|sanctioned|convict|felony|misdemeanor|criminal|arrested|\brace\b|ethnic|hispanic|gender|\bsex\b|sexual orientation|transgender|\bpronouns?\b|veteran|disabilit|accommodation|non-?compete|certify|attest|electronic signature|\bsignature\b|acknowledge|consent|terms (and|&|of)/i;

export function isSensitive(field) {
  const key = classify(field);
  return SENSITIVE.test([field.label, ...shortList(field.options)].join('\n')) || /^(auth|eeo|consent|account)\.|^history\.(convicted|noncompete|government|relatives)$/.test(key ?? '');
}

/** Employers who ask for answers written without AI. Matching text turns drafting off for that page. */
const NO_AI = /(do not|don'?t|not to|refrain from|avoid|without)\b[^.]{0,40}\b(us(e|ing|age)|help|assistance|rely|submit)\b[^.]{0,40}\b(ai|a\.i\.|artificial intelligence|chat ?gpt|llms?|language models?|generative)\b|\b(ai|artificial intelligence|chat ?gpt|llm)\b[^.]{0,120}\b(not (permitted|allowed|acceptable)|prohibited|disqualif\w+|forbidden)/i;

export function forbidsAi(text) {
  return NO_AI.test(String(text ?? '').replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, ' '));
}
