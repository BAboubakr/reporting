// One story, one entry: groups reports of the same news across publishers and languages, then combines their facts.
// data-cleaner.js already removes near-identical wording. This step compares facts instead of words (amounts,
// capacities, line lengths, date ranges, project and place names), so a French and an English report can meet.
import { eventMilestone } from './data/event-deduplicator.js?v=20261024-4';

const DAY = 864e5;
export const STORY_WINDOW_DAYS = 14;  // two reports are compared only when published this close together
const MAX_SPAN_DAYS = 30;             // a story never stretches further than this, however long the chain of reports

const plain = v => String(v ?? '').normalize('NFKC').replace(/[\u200b-\u200d\ufeff]/g, '').replace(/[’‘ʼ]/g, "'");
const fold = v => plain(v).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const escRe = v => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Headline without the publisher suffix added by news feeds, emoji, "flash news" labels or a leading date. */
export function cleanHeadline(value, publisher = '') {
  let t = plain(value).replace(/[\p{Extended_Pictographic}\p{Regional_Indicator}\ufe0f]/gu, ' ').replace(/\s+/g, ' ').trim();
  for (const name of [publisher, 'LinkedIn'].filter(Boolean)) t = t.replace(new RegExp(`\\s*(?:[-–—|]\\s*)?${escRe(plain(name))}\\s*$`, 'i'), '');
  t = t.replace(/^[\s|:–—-]+/, '').replace(/^(?:(?:flash|breaking) news|news flash|in the news)\s*[:|–—-]*\s*/i, '');
  t = t.replace(/^\d{1,2}(?:er)? \p{L}+ \d{4}\s+(?=\p{Lu})/u, '');
  return t.trim();
}

const reportTexts = s => [
  cleanHeadline(s.title || s.headline, s.source), cleanHeadline(s.summary, s.source), cleanHeadline(s.evidenceSnippet, s.source),
  ...(Array.isArray(s.sources) ? s.sources : []).flatMap(r => [cleanHeadline(r.headline || r.title, r.source || r.publisher), cleanHeadline(r.summary || r.evidenceSnippet, r.source || r.publisher)]),
].filter(Boolean);

/* ------------------------------------------------------------------ facts */
const NUM = String.raw`(\d{1,3}(?:[ ,.]\d{3})+(?![\d])|\d+(?:[.,]\d+)?)`;
const number = raw => /^\d{1,3}(?:[ ,.]\d{3})+$/.test(raw) ? +raw.replace(/[ ,.]/g, '') : +raw.replace(',', '.');
const SCALE = { m: 1, mn: 1, million: 1, millions: 1, b: 1e3, bn: 1e3, billion: 1e3, billions: 1e3, milliard: 1e3, milliards: 1e3 };
const CURRENCY = { mad: 'MAD', dh: 'MAD', dhs: 'MAD', dirham: 'MAD', dirhams: 'MAD', $: 'USD', us$: 'USD', usd: 'USD', dollars: 'USD', '€': 'EUR', eur: 'EUR', euro: 'EUR', euros: 'EUR' };
const SCALE_RE = '(millions?|milliards?|billions?|mn|bn|m|b)';
const UNIT = { mw: ['power', 1], gw: ['power', 1000], mwh: ['energy', 1], gwh: ['energy', 1000], km: ['length', 1], kilometres: ['length', 1], kilometers: ['length', 1], kv: ['voltage', 1] };
const MONTH = { january: 1, janvier: 1, february: 2, fevrier: 2, march: 3, mars: 3, april: 4, avril: 4, may: 5, mai: 5, june: 6, juin: 6, july: 7, juillet: 7, august: 8, aout: 8, september: 9, septembre: 9, october: 10, octobre: 10, november: 11, novembre: 11, december: 12, decembre: 12 };
const MONTH_RE = `(${Object.keys(MONTH).join('|')})`;

const MONTHS_LONG = { six: 6, douze: 12, twelve: 12, quinze: 15, 'dix-huit': 18, eighteen: 18, 'vingt-quatre': 24, 'trente-six': 36 };

/** Numbers that identify a story: [{ kind, value, unit, text }]. Money in millions, power in MW, energy in MWh, length in km. */
export function extractFacts(text) {
  const t = fold(text), out = [];
  const add = (kind, value, unit, raw) => { if (Number.isFinite(value) && value > 0 && !out.some(f => f.kind === kind && f.unit === unit && f.value === value)) out.push({ kind, value, unit, text: raw.trim() }); };
  const money = (n, scale, cur, raw) => { const v = number(n) * (scale ? SCALE[scale] : 1e-6); if (v >= 1) add('money', v, CURRENCY[cur], raw); };
  for (const m of t.matchAll(new RegExp(`${NUM} ?(mdhs?|mmad|mrd ?dhs?)\\b`, 'g'))) add('money', number(m[1]) * (/^mrd/.test(m[2]) ? 1e3 : 1), 'MAD', m[0]);
  for (const m of t.matchAll(new RegExp(`${NUM} ?${SCALE_RE}? ?(?:de |d')?(mad|dhs?|dirhams?|usd|dollars|eur|euros?|€|\\$)(?![a-z])`, 'g'))) money(m[1], m[2], m[3], m[0]);
  for (const m of t.matchAll(new RegExp(`(us\\$|\\$|€|\\bmad|\\busd|\\beur) ?${NUM}(?: ?${SCALE_RE}\\b)?`, 'g'))) money(m[2], m[3], m[1], m[0]);
  for (const m of t.matchAll(new RegExp(`${NUM} ?-?(mwh|gwh|mw|gw|km|kilometres|kilometers|kv)(?![a-z])`, 'g'))) { const [kind, k] = UNIT[m[2]]; add(kind, +(number(m[1]) * k).toFixed(3), '', m[0]); }
  for (const m of t.matchAll(new RegExp(`\\b(\\d{1,2})(?: ${MONTH_RE})? ?(?:-|–|—|to|au|and|et) ?(\\d{1,2}) ${MONTH_RE}\\b`, 'g'))) if (+m[1] < 32 && +m[3] < 32) add('dates', MONTH[m[4]] * 1e4 + +m[1] * 100 + +m[3], '', m[0]);
  for (const m of t.matchAll(new RegExp(`(?<![\\w-])(\\d{1,2}|${Object.keys(MONTHS_LONG).join('|')}) (?:mois|months)\\b`, 'g'))) add('duration', MONTHS_LONG[m[1]] || +m[1], '', m[0]);
  return out;
}
const sameFact = (a, b) => a.kind === b.kind && a.unit === b.unit && (a.kind === 'dates' ? a.value === b.value : Math.abs(a.value - b.value) <= 0.005 * Math.max(a.value, b.value));
// "MAD 130 billion programme" is quoted in many unrelated articles, so very large totals prove little alone.
const programmeTotal = f => f.kind === 'money' && f.value >= (f.unit === 'MAD' ? 2e4 : 2e3);

/* ------------------------------------------------------------------ subject */
const TOPICS = {
  solar: /\b(solar|solaires?|photovolt\w*|pv)\b/, wind: /\b(wind|eoliens?|eoliennes?)\b/, storage: /\b(batter\w+|bess|storage|stockage)\b/,
  hydrogen: /\b(hydrogene?|ammonia\w*|ammoniac|ptx|electroly\w+)\b/, hydro: /\b(pompage|pumped|hydro-?electri\w+|hydropower|barrages?|dams?)\b/,
  grid: /\b(lignes?|transmission|reseaux?|grid|raccord\w+|substations?|interconnexions?|interconnections?|haute tension)\b/,
  gas: /\b(ccgt|ocgt|gaz|gas|lng|gnl)\b/, desalination: /\b(dessalement|desalination)\b/, carbon: /\b(decarboni?[sz]?ation|credits? carbone|carbon credits?|macf|cbam)\b/,
};
const ORGS = { onee: /\bonee\b|office national de l'electricite|national office of electricity/, masen: /\bmasen\b/, anre: /\banre\b/, ammc: /\bammc\b/, amee: /\bamee\b/, iresen: /\biresen\b/, ocp: /\bocp\b/, novec: /\bnovec\b/, nareva: /\bnareva\b/, taqa: /\btaqa\b/, acwa: /\bacwa\b/, engie: /\bengie\b/, edf: /\bedf\b/ };
const COUNTRIES = { denmark: /\b(denmark|danemark|danish)\b/, france: /\b(france|french)\b/, germany: /\b(germany|allemagne|allemande?s?|german|giz)\b/, spain: /\b(spain|espagne|spanish)\b/, portugal: /\b(portugal|portuguese)\b/, italy: /\b(italy|italie|italian)\b/, uk: /\b(united kingdom|royaume-uni|british)\b/, netherlands: /\b(netherlands|pays-bas|dutch)\b/, belgium: /\b(belgium|belgique)\b/, china: /\b(china|chine|chinese)\b/, japan: /\b(japan|japon|japanese)\b/, korea: /\b(korea|coree|korean)\b/, usa: /\b(united states|etats-unis)\b/, uae: /\b(uae|emirates|emirats|dubai|abu dhabi)\b/, saudi: /\b(saudi|arabie saoudite)\b/, algeria: /\b(algeria|algerie)\b/, tunisia: /\b(tunisia|tunisie)\b/, egypt: /\b(egypt|egypte)\b/, mauritania: /\b(mauritania|mauritanie)\b/, senegal: /\b(senegal)\b/, nigeria: /\b(nigeria)\b/, angola: /\b(angola)\b/, namibia: /\b(namibia|namibie)\b/ };
const ACCORD = /\b(partnerships?|partenariat|cooperation|agreement|accord|memorandum|mou)\b/;
const keysIn = (table, t) => new Set(Object.keys(table).filter(k => table[k].test(t)));

// Capitalised words that say nothing about which story this is: titles, institutions, places too broad to identify a project.
const COMMON_NAMES = new Set(`morocco maroc moroccan marocain marocaine kingdom royaume africa afrique african north west atlantic europe european sahara mediterranean
  king roi majesty minister ministre ministry ministere secretary general director directeur president chairman ceo senior associate advisor doctor dr mr mrs ms he his her
  mohammed mohamed afailal charafat council conseil court accounts royal palace office national agency agence authority bank banque group groupe company fund
  energy energie renewable renewables renouvelables electricity electricite water eau drinking potable branche transition efficiency efficacite sustainable development mines green verte power solar solaire wind eolien eolienne battery storage hydrogen ammonia
  project projet projects projets programme program plant centrale centrales farm parc station construction mise tender phase first multisites linkedin news flash update summary read more with from the this that les des une pour avec dans
  chief executive officer vice professor head board forum university organization united nations innovation bid evaluation partner intelligent foreign direct government affairs commerce department programming investment corp sign best very last indeed why save connecting building financing construction
  january february march april may june july august september october november december janvier fevrier mars avril mai juin juillet aout septembre octobre novembre decembre
  monday tuesday wednesday thursday friday saturday sunday lundi mardi mercredi jeudi vendredi samedi dimanche`.split(/\s+/));
const words = t => plain(t).split(/[^\p{L}\p{N}]+/u).filter(w => w.length >= 3 && !/\d/.test(w));

/** Learns project, place and person names from the whole feed: words always written with a capital, never in lowercase. */
export function learnNames(feed) {
  const capital = new Set(), lower = new Set();
  for (const s of feed) for (const text of reportTexts(s)) {
    const list = words(text), long = list.filter(w => w.length >= 4);
    // In Title Case or all-capital headlines every word has a capital, so they teach nothing.
    const teaches = long.length > 3 && long.filter(w => /^\p{Lu}/u.test(w)).length / long.length < 0.75;
    for (const w of list) if (/^\p{Ll}+$/u.test(w)) lower.add(fold(w)); else if (teaches && /^\p{Lu}\p{Ll}+$/u.test(w)) capital.add(fold(w));
  }
  const orgs = new Set(Object.keys(ORGS));
  return new Set([...capital].filter(w => !lower.has(w) && !COMMON_NAMES.has(w) && !orgs.has(w) && !Object.values(COUNTRIES).some(re => re.test(w))));
}

// Names written side by side form one name ("Bir Anzarane", "Jauad El Kharraz"); a company and a town in one post do not.
const fullNames = (texts, names) => {
  const out = new Set();
  for (const text of texts) { let last = '', gap = 9; for (const raw of plain(text).split(/[^\p{L}\p{N}]+/u)) { const w = fold(raw); if (names.has(w)) { if (last && last !== w && gap <= 1) out.add(`${last} ${w}`); last = w; gap = 0; } else if (w && w.length > 2) gap = 9; else if (w) gap++; } }
  return out;
};

const officialHost = s => { if (String(s.sourceType || '').toLowerCase() !== 'official') return ''; try { return new URL(s.url).hostname.replace(/^www\./, ''); } catch { return ''; } };
export function describe(s, names) {
  const text = reportTexts(s).join(' \n '), t = fold(text);
  return {
    facts: extractFacts(text), topics: keysIn(TOPICS, t), countries: keysIn(COUNTRIES, t), accord: ACCORD.test(t),
    orgs: new Set([...keysIn(ORGS, t), ...keysIn(ORGS, fold((s.entities || []).map(e => typeof e === 'string' ? e : e?.name || '').join(' , ')))]),
    fullNames: fullNames(reportTexts(s), names),
    names: new Set(words(text).map(fold).filter(w => names.has(w))),
    milestone: eventMilestone({ title: s.title, summary: s.summary, evidenceSnippet: s.evidenceSnippet }),
    host: officialHost(s), title: fold(s.title), date: Date.parse(s.published || s.detected || '') || 0,
  };
}

const shared = (a, b) => [...a].filter(x => b.has(x));
const conflict = (a, b) => {
  // An official site lists each project once, so two titles there are two projects.
  if (a.host && a.host === b.host && a.title !== b.title) return true;
  const kv = d => d.facts.filter(f => f.kind === 'voltage');
  if (kv(a).length && kv(b).length && !kv(a).some(x => kv(b).some(y => sameFact(x, y)))) return true;
  if (a.countries.size && b.countries.size && !shared(a.countries, b.countries).length) return true;
  return false;
};

/** Why two reports tell the same story, or null. */
export function sameStory(a, b) {
  if (conflict(a, b)) return null;
  if (a.date && b.date && Math.abs(a.date - b.date) > STORY_WINDOW_DAYS * DAY) return null;
  const topics = shared(a.topics, b.topics), orgs = shared(a.orgs, b.orgs), names = shared(a.names, b.names), full = shared(a.fullNames, b.fullNames);
  const facts = a.facts.filter(f => f.kind !== 'voltage' && b.facts.some(g => sameFact(f, g)));
  // A contract length is common to many projects: it counts only with the same subject and the same client or country.
  const duration = facts.find(f => f.kind === 'duration');
  if (duration && topics.length && (orgs.length || shared(a.countries, b.countries).length)) return `same contract length: ${duration.text}`;
  const precise = facts.filter(f => ['money', 'length', 'dates'].includes(f.kind) && !programmeTotal(f));
  const linked = topics.length || orgs.length;
  if (precise.length && linked) return `same ${precise[0].kind}: ${precise[0].text}`;
  if (facts.filter(f => f.kind !== 'duration').length >= 2 && linked) return `same figures: ${facts.map(f => f.text).join(', ')}`;
  const otherProject = a.names.size && b.names.size && !names.length;
  const sameCountry = a.countries.size === b.countries.size;
  if (facts.some(f => f.kind !== 'duration' && !programmeTotal(f)) && topics.length && !otherProject && sameCountry) return `same capacity: ${facts[0].text}`;
  if (full.length && linked && !(a.milestone && b.milestone && a.milestone !== b.milestone)) return `same name: ${full[0]}`;
  if (a.accord && b.accord && shared(a.countries, b.countries).length === 1 && a.countries.size === 1 && b.countries.size === 1) return `same agreement: ${[...a.countries][0]}`;
  return null;
}

/**
 * @param {object[]} signals cleaned signals
 * @param {{feed?:object[], keyOf?:(s:object)=>string}} options `feed` teaches names; `keyOf` gives reports already known to belong together the same key
 * @returns {{members:object[], keys:string[], reasons:string[]}[]}
 */
export function groupStories(signals, { feed = signals, keyOf = s => s.eventFamilyId || s.id } = {}) {
  const names = learnNames(feed), byKey = new Map();
  for (const s of signals) { const k = keyOf(s); if (!byKey.has(k)) byKey.set(k, { keys: [k], reasons: [], members: [], info: [] }); const g = byKey.get(k); g.members.push(s); g.info.push(describe(s, names)); }
  const groups = [...byKey.values()], home = groups.map((_, i) => i), links = [];
  const root = i => home[i] === i ? i : root(home[i]);
  for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) for (const a of groups[i].info) for (const b of groups[j].info) {
    const reason = sameStory(a, b); if (reason) links.push([i, j, reason, Math.abs(a.date - b.date)]);
  }
  links.sort((x, y) => x[3] - y[3]);
  for (const [i, j, reason] of links) {
    const x = root(i), y = root(j); if (x === y) continue;
    const g = groups[x], h = groups[y], dates = [...g.info, ...h.info].map(d => d.date).filter(Boolean);
    if (g.info.some(a => h.info.some(b => conflict(a, b))) || Math.max(...dates) - Math.min(...dates) > MAX_SPAN_DAYS * DAY) continue;
    home[y] = x; for (const k of ['keys', 'reasons', 'members', 'info']) g[k].push(...h[k]); g.reasons.push(reason);
  }
  return groups.filter((_, i) => root(i) === i).map(({ members, keys, reasons }) => ({ members, keys, reasons }));
}

/* ------------------------------------------------------------------ combined entry */
const cleanPublisher = v => plain(v).replace(/^[\s|–—-]+|[\s|–—-]+$/g, '');
const isSocial = r => /linkedin/i.test(`${r.source || ''} ${r.publisher || ''}`) || /(^|\.)linkedin\.com/.test((() => { try { return new URL(r.url).hostname; } catch { return ''; } })());
/** One key per real publisher: Google News links hide the site, so the source name is used there. */
export function publisherKey(r) {
  if (isSocial(r)) return 'linkedin';
  let host = ''; try { host = new URL(r.url || r.originalUrl).hostname.replace(/^www\./, ''); } catch { /* keep empty */ }
  if (host && !/(^|\.)google\.com$/.test(host)) return host;
  const name = fold(r.source || r.publisher || r.publication).replace(/[^a-z0-9]/g, '');
  return /^map(news|business|express)?$/.test(name) ? 'map' : name || host;
}

const reportsOf = members => members.flatMap(m => (Array.isArray(m.sources) && m.sources.length ? m.sources : [{ url: m.url, source: m.source, headline: m.title, published: m.published }])
  .map(r => ({ ...r, url: r.url || r.originalUrl || '', publisher: cleanPublisher(r.publisher || r.publication || r.source || m.source), text: cleanHeadline(r.headline || r.title || m.title, r.source || r.publisher), date: r.published || m.published || m.detected || '' })));

const KIND_LABEL = { money: 'Amount', power: 'Power', energy: 'Storage', length: 'Line length', voltage: 'Voltage', dates: 'Dates', duration: 'Contract length' };
const fmt = n => n.toLocaleString('en-GB', { maximumFractionDigits: 2 });
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const dayRange = v => `${Math.floor(v / 100) % 100}–${v % 100} ${MONTH_NAMES[Math.floor(v / 1e4) - 1]}`;
const factText = f => f.kind === 'money' ? (f.value >= 1000 ? `${f.unit} ${fmt(f.value / 1000)} billion` : `${f.unit} ${fmt(f.value)} million`)
  : f.kind === 'power' ? (f.value >= 1000 ? `${fmt(f.value / 1000)} GW` : `${fmt(f.value)} MW`) : f.kind === 'energy' ? (f.value >= 1000 ? `${fmt(f.value / 1000)} GWh` : `${fmt(f.value)} MWh`)
  : f.kind === 'length' ? `${fmt(f.value)} km` : f.kind === 'duration' ? `${fmt(f.value)} months` : f.kind === 'voltage' ? `${fmt(f.value)} kV` : dayRange(f.value);

/** Everything the reports say together: distinct sources, facts with who reported them, and what each report adds. */
export function combineStory(members) {
  const reports = [];
  // The same publisher often appears twice with one headline, cut at different lengths: keep the longer one.
  for (const r of reportsOf(members)) {
    const t = fold(r.text).replace(/\W+/g, ' ').slice(0, 80), i = reports.findIndex(x => publisherKey(x) === publisherKey(r) && fold(x.text).replace(/\W+/g, ' ').slice(0, 80) === t);
    if (i < 0) reports.push(r); else if (r.text.length > reports[i].text.length) reports[i] = r;
  }
  reports.sort((a, b) => isSocial(a) - isSocial(b) || String(b.date).localeCompare(String(a.date)));
  const facts = [];
  const addFacts = (text, r) => { for (const f of extractFacts(text)) {
    let hit = facts.find(x => sameFact(x, f)); if (!hit) facts.push(hit = { ...f, label: KIND_LABEL[f.kind], display: factText(f), by: [] });
    // Sources may round differently (820 or 821 million): show both rather than choose.
    else if (f.kind !== 'dates' && !hit.display.split(' or ').includes(factText(f))) hit.display += ` or ${factText(f)}`;
    if (!hit.by.some(b => publisherKey(b) === publisherKey(r))) hit.by.push(r);
  } };
  for (const r of reports) addFacts(r.text, r);
  // Longer summaries hold details that headlines leave out; they belong to the report's own source.
  for (const m of members) { const own = reports.find(r => r.url === m.url) || reports.find(r => r.publisher === m.source); if (own && m.summary) addFacts(cleanHeadline(m.summary, m.source), own); }
  const order = Object.keys(KIND_LABEL); facts.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || b.value - a.value);
  const publishers = new Set(reports.filter(r => !isSocial(r)).map(publisherKey));
  return { reports, facts, publishers: publishers.size, socialOnly: reports.length > 0 && publishers.size === 0 };
}

/** The clearest report leads: a publisher before social posts, a complete headline before a cut one, then the one sharing most words with the others. */
export function pickLead(members) {
  const bags = new Map(members.map(m => [m, new Set(words(cleanHeadline(m.title, m.source)).map(fold).filter(w => w.length > 3))]));
  const central = m => members.reduce((n, o) => n + (o === m ? 0 : shared(bags.get(m), bags.get(o)).length), 0);
  const score = m => { const t = cleanHeadline(m.title || m.headline, m.source); return (isSocial({ source: m.source, url: m.url }) ? 0 : 40) + (t.length >= 40 && t.length <= 130 ? 20 : t.length > 180 ? -10 : 0) + (extractFacts(t).length ? 5 : 0) + Math.min(12, central(m)) + (+m.actionabilityScore || 0) / 100; };
  return [...members].sort((a, b) => score(b) - score(a))[0];
}
