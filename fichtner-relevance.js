// Fichtner relevance gate.
// Decides whether a signal is a market development that could change what Fichtner does in Morocco,
// using only what the source itself says (title, summary, snippet) — never the monitored account's
// country or the generic "why it matters" boilerplate, which made foreign reposts look Moroccan.

const MOROCCO = /\b(morocco|moroccan|maroc|marocaine?s?|royaume|kingdom of morocco|masen|onee|anre|amee|iresen|ocp|nareva|taqa morocco|green energy park|rabat|casablanca|tanger|tangier|t[eé]touan|f[eè]s|fez|mekn[eè]s|marrakech|agadir|ouarzazate|midelt|la[aâ]youne|dakhla|tarfaya|boujdour|guelmim|kenitra|k[eé]nitra|nador|oujda|safi|el jadida|jorf lasfar|benguerir|khouribga|essaouira|tan-tan|noor (?:ouarzazate|midelt|pv|atlas)|xlinks)\b/i;
const FOREIGN = /\b(mauritania|mauritanie|senegal|s[eé]n[eé]gal|dakar|chile|chili|peru|p[eé]rou|spain|espagne|portugal|egypt|[eé]gypte|jordan|jordanie|dubai|abu dhabi|uae|saudi|arabie|oman|tunisia|tunisie|algeria|alg[eé]rie|nigeria|kenya|south africa|namibia|india|china(?! .*morocco)|australia|brazil|germany(?! .*morocco)|texas|california|ontario)\b/i;
const ENERGY = /\b(solar|photovolta\w*|pv|csp|wind|[eé]olien\w*|bess|batter\w*|storage|stockage|grid|r[eé]seau|transmission|substation|interconnect\w*|hydro\w*|pumped|hydrogen|hydrog[eè]ne|ammonia|ammoniac|ptx|power-to-x|e-?fuels?|aviation fuel|saf|electroly\w*|renewable\w*|renouvelable\w*|electricity|[eé]lectricit[eé]|electrique|haute tension|\d+\s?kv|uht|tht|lignes? (?:electriques?|haute|tres haute|ultra|uht|tht|\d)|postes? (?:source|electriques?|de transformation|\d)|transport d'electricite|interconnexion|pompage|stations? de transfert|\(step\)|step (?:el menzel|ifahsa|abdelmoumen|afourer|allal|de |d')|turbines? a gaz|cycle combine|ccgt|ocgt|power plant|centrale\w*|desalination|dessalement|energy|[eé]nergie|mw|mwh|gw|gwh)\b/i;

// Things that are not market developments, however popular the post.
const NOISE = [
  [/\b(gala|40 under 40|award(?:s|ed)? (?:ceremony|night)|prize|troph(?:y|[eé]e)|honou?red to|proud to (?:receive|announce my)|privilege of|congratulat\w*|best (?:oral|paper|presentation))\b/i, 'Award / ceremony'],
  [/\b(pavilion|pavillon|cop\s?\d{2}|side[- ]event|panel(?:ist)?|webinar|workshop|atelier|round ?table|conference|congr[eè]s|summit|forum|session|keynote|will moderate|talk was|hydrogen talk|good to be back|delighted to (?:speak|attend|join))\b/i, 'Event or networking post'],
  [/\b(things you didn'?t know|largest companies|top \d+|did you know|here are|thread|opinion|my take|lessons learned|every kilogram|no single source powers)\b/i, 'Commentary / listicle'],
  [/\b(chief \w+ officer|ceo of|appointed as (?:our )?new|joins? (?:us|our team)|we'?re hiring|job opening|recrute)\b/i, 'People / HR news'],
];

const COMPETITOR = /\b(afry|artelia|tractebel|mott macdonald|wsp|worley|egis|ilf|dnv|novec|ingema|jesa|rina|setec|adi|amenagement agricole et de developpement industriel|conseil,? ingenierie et developpement|(?:cabinet|groupe|groupement|bureau d'etudes) cid|coba|dornier|suntrace|gopa|oca global|ayesa|owc|abl group|phenixa|rte international|nippon koei|tüv|tuv|black ?& ?veatch|lahmeyer)\b/i;
const COMPETITOR_WORK = /\b(assistance technique|technical assistance|assistance a (?:la )?maitrise d'ouvrage|amo|maitrise d'oeuvre|supervision|pilot(?:e|era)|marche|contrat|contract|remport\w*|attribu\w*|decroch\w*|awarded|wins|won)\b/i;

// "win" at the end of a cut social post is usually "wind", hence the exception in the award rule.
// Business triggers, strongest first. weight = contribution to the Fichtner fit score.
const TRIGGERS = [
  { key: 'tender', label: 'Tender / RFP', weight: 45, re: /\b(tender|rfp|rfq|eoi|expression of interest|request for (?:bids|proposals)|appel d'?offres?|lance\w* un marche (?:de|pour)|cherche un prestataire|consultation|prequalification|pr[eé]qualification|procurement|recrut\w* (?:un|d'un) (?:expert|consultant|bureau))\b/i },
  { key: 'advisory', label: 'Consultancy scope', weight: 30, re: /\b(advisory|owner'?s engineer|lender'?s engineer|independent engineer|technical advis\w*|feasibility|pre-?feasibility|[eé]tude\w*|study|studies|pre-?feed|feed|due diligence|supervision|measurement campaign|campagne de mesure|resource assessment|grid study|master ?plan|amo|assistance technique|assistance a (?:la )?maitrise d'ouvrage|maitrise d'oeuvre|expert)\b/i },
  { key: 'award', label: 'Contract award', weight: 30, re: /\b(award(?:ed)?|contract (?:signed|awarded|won)|selected|retenu|attribu[eé]|laur[eé]at|remport\w*|d[eé]croch\w*|adjug\w*|appointed to|wins|win(?!\s*(?:[-–|]\s*)?(?:linkedin\b|$))|won)\b/im },
  { key: 'dfi', label: 'DFI financing', weight: 40, re: /\b(world bank|banque mondiale|afdb|african development bank|kfw|eib|bei|afd|ebrd|berd|isdb|ifc|giz|green climate fund|ctf|esmap)\b/i },
  { key: 'financing', label: 'Financing', weight: 25, re: /\b(financing|financement|loan|pr[eê]t|bond|obligat\w*|fund|fonds|refinanc\w*|ammc|visa|securiti[sz]ation|titrisation|financial close|prevoit [^.]{0,40}\d+(?:[.,]\d+)?\s?(?:mdh|mmdh|millions? de dirhams|milliards?)|\d+(?:[.,]\d+)?\s?(?:mdh|mmdh|millions? de dirhams|milliards? de dirhams))\b/i },
  { key: 'execution', label: 'Project milestone', weight: 35, re: /\b(construction|commissioning|mise en service|mise en place|realisation|travaux|corridor|renforcement|raccordement|groundbreaking|first stone|epc|lignes? (?:a )?(?:haute|tres haute|ultra haute|thts?|uht|\d+\s?kv)|postes? (?:electriques?|\d+\s?kv)|launch(?:es|ed)? .*project|prepares? .*(?:farm|plant|project)|\d+(?:[.,]\d+)?\s?(?:mw|mwh|gw|gwh)\b)/i },
  { key: 'competitor', label: 'Competitor move', weight: 35, re: COMPETITOR },
  { key: 'policy', label: 'Policy / regulation', weight: 25, re: /\b(law|loi|decree|d[eé]cret|regulat\w*|r[eé]glement\w*|tariff|tarif|target|objectif|strategy|strat[eé]gie|anre|licen[cs]e|grid code|auction|ench[eè]res?)\b/i },
  { key: 'partnership', label: 'Partnership / investment', weight: 15, re: /\b(partnership|partenariat|agreement|accord|mou|memorandum|joint venture|consortium|investment|investissement|talks? with|deal)\b/i },
];
const CORE_SECTOR = /\b(solar|photovolta\w*|pv|csp|wind|[eé]olien\w*|bess|batter\w*|storage|stockage|grid|r[eé]seau|transmission|substation|hydro(?!gen)\w*|pumped|hydrogen|hydrog[eè]ne|ammonia|renewable\w*|renouvelable\w*|pompage|stations? de transfert|\(step\)|step (?:el menzel|ifahsa|abdelmoumen|afourer|allal|de |d')|haute tension|\d+\s?kv|uht|tht|transport d'electricite|interconnexion|lignes? (?:electriques?|haute|tres haute|ultra|uht|tht)|postes? (?:source|electriques?))\b/i;
const SCALE = /\b(\d+(?:[.,]\d+)?\s?(?:mdh|mmdh|mds?\s?dh|millions? de dirhams|milliards? de dirhams)|\d{3}\s?kv|\d{2,}(?:[.,]\d+)?\s?(?:mw|mwh)|\d+(?:[.,]\d+)?\s?(?:gw|gwh)|(?:€|\$|usd|eur|mad|dh)\s?\d{3,}|\d+(?:[.,]\d+)?\s?(?:billion|milliards?|million|millions?|bn|m)\s?(?:€|\$|usd|eur|euros?|dollars?|dirhams?|mad)?)\b/i;
const KEY_CLIENTS = /\b(noor|masen|onee|ocp|anre|amee|iresen|nareva|taqa|acwa|ministry of energy|minist[eè]re de la transition|onhym|green energy park|xlinks)\b/i;

const boilerplate = /linkedin early-warning signal|verify material claims|requiring monitoring and follow-up|relevant to morocco renewable-energy activity/i;

// Accent-folded so that French text matches: in JS, \b treats 'e-acute' as a non-word character.
const fold = v => String(v || '').normalize('NFKC').normalize('NFD').replace(/\p{M}/gu, '').replace(/[‘’ʼ]/gu, "'");
const OFFICIAL_MOROCCAN_OWNER = /\b(onee|one\.org\.ma|masen|masen\.ma|anre|amee|iresen)\b/i;
// Industrial decarbonisation: Fichtner work when someone is buying or funding it, general commentary otherwise.
const DECARBONISATION = /\b(decarboni[sz]ation|decarbonation|credits? carbone|carbon (?:credits?|markets?)|marches? (?:internationaux )?du carbone|macf|cbam|ajustement carbone|(?:efficacite|transition) energetique|energy efficiency)\b/i;
const CONCRETE = ['tender', 'tender-works', 'advisory', 'award', 'dfi', 'execution', 'competitor'];
const OWNER_PROJECT_TITLE = /\b(step|stations? de transfert|centrales?|lignes?|corridor|postes?|unites?|ccgt|ocgt|bess|parc|construction|mise en place|realisation|extension|\d+\s?(?:mw|mwh|gw|kv))\b/i;
const OFFICIAL_PROJECT = { key: 'official', label: 'Official owner project', weight: 40 };

// Who can bid on a tender: consultants (studies, advisory, supervision — Fichtner's business) or contractors
// (works, supply, EPC). Checked in priority order so that "supervision of EPC works" is a consultancy tender
// while "EPC contract including design studies" is a contractor tender.
const AUDIENCE_RULES = [
  ['consultant', /\b(consult(?:ant|ancy|ing)\w*|services? (?:de |des )?consultants?|advisory|ingenieurs?[- ]conseils?|bureaux? d'etudes|owner'?s engineer|lender'?s engineer|independent engineer|ingenieur independant|technical assistance|assistance technique|assistance a (?:la )?maitrise d'ouvrage|amo|maitrise d'oeuvre|supervision|surveillance des travaux|controle (?:et suivi )?des travaux|suivi des travaux|expressions? of interest|manifestations? d'interet|ami|eoi|terms of reference|termes de reference|tdr)\b/],
  ['contractor', /\b(invitation for bids|request for bids|rfb|ifb|epc|turnkey|cle en main|design,? supply|plant design|supply,? (?:and )?install\w*|fourniture,? (?:et )?(?:installation|pose|montage)|works contract|civil works|genie civil|travaux de (?:construction|realisation|genie|pose|renforcement|raccordement))\b/],
  ['consultant', /\b(feasibility|faisabilite|pre-?feasibility|etudes?|study|studies|design review|due diligence|esia|eies|etude d'impact|master ?plan|schema directeur|policy framework|campagnes? de mesure|measurement campaign|resource assessment|audit|rfp|request for proposals?|appel a propositions|recrut\w* (?:un|d'un) (?:expert|consultant|bureau))\b/],
  ['contractor', /\b(acquisition|fourniture|supply|travaux|works|construction|installation|montage|erection|equipements?|equipment|goods|maintenance|entretien|o&m|commissioning|mise en service|realisation de la centrale|extension de reseaux?)\b/],
];
const AUDIENCE_LABEL = { consultant: 'For consultants', contractor: 'For contractors', unclear: 'Bidder type to confirm' };

/**
 * @param {string|{title?:string,scope?:string,type?:string,summary?:string}} input
 * @returns {{audience:'consultant'|'contractor'|'unclear', label:string, cue:string}}
 */
export function tenderAudience(input = '') {
  const parts = typeof input === 'string' ? { text: input } : input;
  // An official procurement type ("Request for Expressions of Interest", "Invitation for Bids") outranks wording.
  const type = fold(parts.type || '').toLowerCase();
  const text = fold([parts.type, parts.title, parts.scope, parts.summary, parts.text].filter(Boolean).join(' ')).toLowerCase();
  for (const source of [type, text]) {
    if (!source) continue;
    for (const [audience, re] of AUDIENCE_RULES) {
      const m = source.match(re);
      if (m) return { audience, label: AUDIENCE_LABEL[audience], cue: m[0] };
    }
  }
  return { audience: 'unclear', label: AUDIENCE_LABEL.unclear, cue: '' };
}

// From a negation to the end of its clause: "does not identify the procurement", "no consultant mandate", "sans appel d'offres".
const NEGATED_CLAUSE = /\b(?:does not|do not|did not|doesn'?t|don'?t|is not|are not|was not|were not|not yet|without|no|ne\s+\S+\s+pas|n'\S+\s+pas|aucun\w*|sans)\b[^.;:!?]*/gi;

const TENDER_VARIANTS = {
  consultant: { key: 'tender', label: 'Consultancy tender', weight: 50 },
  contractor: { key: 'tender-works', label: 'Contractor tender', weight: 25 },
  unclear: { key: 'tender', label: 'Tender (bidder type to confirm)', weight: 40 },
};

function sourceText(s = {}) {
  return [s.title || s.headline, s.summary, s.displaySummary, s.evidenceSnippet,
    ...(Array.isArray(s.sources) ? s.sources.map(r => `${r.headline || r.title || ''} ${r.snippet || ''}`) : [])]
    .filter(Boolean).join(' ');
}

const ANGLES = {
  tender: 'Open procurement — check eligibility, scope and deadline in the official dossier.',
  'tender-consultant': 'Consultancy tender — Fichtner can bid directly: check eligibility, deadline and possible JV partners.',
  'tender-unclear': 'Tender — confirm in the dossier whether it is for consultants or for contractors.',
  'tender-works': 'Works/supply tender for contractors — not a Fichtner bid, but the project will need an owner\'s engineer, supervision or lender\'s engineer: position for those, or support a bidding EPC.',
  advisory: 'Consultancy-type scope (studies, advisory or engineering) — a possible Fichtner mandate.',
  award: 'Contract awarded — identify the winner and whether owner\'s/lender\'s engineer roles follow.',
  dfi: 'DFI-financed — these programmes usually procure technical advisory and supervision services.',
  financing: 'Financing secured or sought — the project is moving towards procurement.',
  execution: 'Project moving to execution — owner\'s engineer, supervision or lender\'s engineer roles may be procured.',
  competitor: 'Competitor activity in Morocco — expect them on upcoming bids; consider partnering or positioning.',
  official: 'Listed by the project owner on its own site — watch its procurement page for studies, owner\'s engineer and supervision tenders.',
  policy: 'Policy change that resizes the project pipeline — update the Morocco opportunity outlook.',
  partnership: 'Early-stage partnership or investment — potential feasibility or pre-FEED work later.',
};

/**
 * @returns {{relevant:boolean, reason:string, fit:number, tier:'act'|'track'|'background', triggers:{key,label}[], angle:string, client:string, audience:'consultant'|'contractor'|'unclear'|null}}
 */
export function assessFichtnerRelevance(signal = {}) {
  const text = fold(sourceText(signal));
  const title = fold(signal.title || signal.headline || '');
  const sourceName = fold(`${signal.source || ''} ${signal.url || ''}`);
  const official = String(signal.sourceType || '').toLowerCase() === 'official';
  const reject = reason => ({ relevant: false, reason, fit: 0, tier: 'background', triggers: [], angle: '', client: '', audience: null });

  const ownerSite = official && OFFICIAL_MOROCCAN_OWNER.test(sourceName);
  const inMorocco = MOROCCO.test(text) || ownerSite;
  const foreign = text.match(FOREIGN);
  if (!inMorocco) return reject(foreign ? `Outside Morocco (${foreign[0]})` : 'No Morocco link in the source text');
  // Foreign story that only mentions Morocco in passing: foreign place in the title, Morocco not in the title.
  if (foreign && FOREIGN.test(title) && !MOROCCO.test(title)) return reject(`Outside Morocco (${foreign[0]})`);
  const energy = ENERGY.test(text);
  const decarbonisation = !energy && DECARBONISATION.test(text);
  // A tracked competitor taking on work counts even outside energy: it shows who is winning which clients.
  const competitorWork = !energy && !decarbonisation && COMPETITOR.test(title) && COMPETITOR_WORK.test(text);
  if (!energy && !decarbonisation && !competitorWork) return reject('Not an energy-sector development');

  for (const [re, reason] of NOISE) if (re.test(title)) return reject(reason);

  // Business triggers only count what the source affirms: "the notice does not identify any procurement or
  // consultant mandate" must not turn into a consultancy tender.
  const affirmed = text.replace(NEGATED_CLAUSE, ' ');
  const triggers = TRIGGERS.filter(t => t.re.test(affirmed));
  // Split tenders by who can bid: a consultancy tender is a direct Fichtner opportunity, a works tender is not.
  let audience = null;
  const tenderAt = triggers.findIndex(t => t.key === 'tender');
  if (tenderAt >= 0) {
    audience = tenderAudience({ title, summary: affirmed });
    triggers[tenderAt] = TENDER_VARIANTS[audience.audience];
    if (audience.audience === 'contractor') triggers.push(triggers.splice(tenderAt, 1)[0]); // not the headline angle
  }
  // A project listed on the owner's own site (ONEE, MASEN) is a confirmed project, even if the page never says "tender".
  // It is labelled as such — not as an open tender — because these pages are project portfolios, not procurement notices.
  if (ownerSite && OWNER_PROJECT_TITLE.test(title) && !triggers.some(t => t.key === 'tender')) triggers.unshift(OFFICIAL_PROJECT);
  if (decarbonisation && !triggers.some(t => CONCRETE.includes(t.key))) return reject('Decarbonisation news without a tender, funder or project');
  if (!triggers.length) return reject('No business trigger (tender, award, financing, project or policy)');

  // Strongest trigger counts fully, each additional one half.
  const weights = triggers.map(t => t.weight).sort((a, b) => b - a);
  let fit = weights[0] + weights.slice(1).reduce((n, w) => n + w / 2, 0);
  const client = (text.match(KEY_CLIENTS) || [''])[0];
  if (client) fit += 10;
  if (CORE_SECTOR.test(text)) fit += 10;
  if (SCALE.test(text)) fit += 10;
  const level = String(signal.evidenceLevel || '').toLowerCase();
  if (/social|unverified/.test(level)) fit -= 10;
  else if (/corroborated|official|primary|multi/.test(level)) fit += 5;
  // Only "partnership/investment" or "policy" mentions = context unless something stronger is present.
  const strong = triggers.some(t => ['tender', 'tender-works', 'advisory', 'award', 'dfi', 'execution', 'competitor', 'financing', 'official'].includes(t.key));
  // Context news must at least be about energy in its headline, not mention it in passing.
  if (!strong && !ENERGY.test(title) && !DECARBONISATION.test(title)) return reject('Energy only mentioned in passing');
  if (!strong) fit = Math.min(fit, 40);
  fit = Math.round(Math.max(0, Math.min(100, fit)));
  const tier = fit >= 50 ? 'act' : fit >= 25 ? 'track' : 'background';
  const own = signal.whyItMatters && !boilerplate.test(signal.whyItMatters) ? signal.whyItMatters : '';
  return {
    relevant: tier !== 'background',
    reason: tier === 'background' ? 'Weak business signal (context only)' : '',
    fit, tier,
    triggers: triggers.map(({ key, label }) => ({ key, label })),
    angle: own || ANGLES[triggers[0].key === 'tender' ? `tender-${audience?.audience || 'unclear'}` : triggers[0].key],
    client,
    audience: audience ? audience.audience : null,
  };
}
