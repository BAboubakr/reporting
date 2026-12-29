// Atlas v4 — Morocco renewable-energy intelligence workspace.
// Reads the data files produced by the hourly GitHub Actions monitors; never writes to them.
// Analyst decisions (triage, pipeline, notes, own events) are stored in this browser and can be exported.
import { signals as rawSignals } from './data/signals.js';
import { enrichments } from './data/enrichments.js';
import { cleanSignals, getLastSignalUpdate } from './data-cleaner.js';
import { eventData } from './data/events.js';
import { pipeline as suggestedPipeline } from './data/pipeline.js';
import { stakeholders as baseStakeholders } from './data/stakeholders.js';
import { competitors } from './data/competitors.js';
import { competitorNews } from './data/competitor-news.js';
import { openDfiOpportunities, dfiInstitutions } from './data/dfi-opportunities.js';
import { assessFichtnerRelevance, tenderAudience } from './fichtner-relevance.js';
import { groupStories, combineStory, pickLead, cleanHeadline, publisherKey } from './story-groups.js';
import { officialNoticeFor } from './tender-links.js';

/* ------------------------------------------------------------------ helpers */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (v = '') => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const DAY = 864e5;
const parseDate = v => { if (!v) return null; const d = new Date(v); return Number.isNaN(d.getTime()) ? null : d; };
const startOfDay = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const daysUntil = v => { const d = parseDate(v); return d ? Math.round((startOfDay(d) - startOfDay(new Date())) / DAY) : null; };
const fmtDate = (v, o = { day: 'numeric', month: 'short', year: 'numeric' }) => { const d = parseDate(v); return d ? d.toLocaleDateString('en-GB', o) : '—'; };
const ago = v => {
  const d = parseDate(v); if (!d) return '—';
  const m = Math.round((Date.now() - d) / 60000);
  if (m < 1) return 'just now'; if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60); if (h < 24) return `${h} h ago`;
  const days = Math.round(h / 24); if (days === 1) return 'yesterday'; if (days < 7) return `${days} days ago`;
  return fmtDate(d, { day: 'numeric', month: 'short' });
};
const safeUrl = raw => { try { const u = new URL(String(raw || ''), location.href); return /^https?:$/.test(u.protocol) ? u.href : ''; } catch { return ''; } };
const host = raw => { try { return new URL(raw).hostname.replace(/^www\./, ''); } catch { return ''; } };
const norm = v => String(v || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
const plural = (n, w, p = w + 's') => `${n} ${n === 1 ? w : p}`;
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const icon = {
  check: '<svg viewBox="0 0 24 24"><path d="M5 12l5 5 9-10"/></svg>',
  eye: '<svg viewBox="0 0 24 24"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  ext: '<svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5"/></svg>',
  copy: '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a1 1 0 011-1h10"/></svg>',
  up: '<svg viewBox="0 0 24 24"><path d="M6 15l6-6 6 6"/></svg>',
  down: '<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  dl: '<svg viewBox="0 0 24 24"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>',
  ul: '<svg viewBox="0 0 24 24"><path d="M12 15V4M7 9l5-5 5 5M5 20h14"/></svg>',
};

/* ------------------------------------------------------------------ local workspace store */
const STORE_KEY = 'atlas.workspace.v4';
const store = (() => {
  let data;
  try { data = JSON.parse(localStorage.getItem(STORE_KEY) || 'null'); } catch { data = null; }
  if (!data) {
    data = { items: {}, events: [], stakeholders: [], lastVisit: null, prevVisit: null };
    try { // one-time import of items added in the previous Atlas version
      const legacy = JSON.parse(localStorage.getItem('atlas-user-items-v1') || '{}');
      if (Array.isArray(legacy.events)) data.events = legacy.events.map(e => ({ id: 'local-' + Math.random().toString(36).slice(2, 9), name: e.name, date: parseDate(e.date)?.toISOString().slice(0, 10) || '', detail: e.detail || '' }));
      if (Array.isArray(legacy.stakeholders)) data.stakeholders = legacy.stakeholders.map(s => ({ name: s.name, type: s.type || 'Other', detail: s.detail || '' }));
    } catch { /* ignore */ }
  }
  data.items ||= {}; data.events ||= []; data.stakeholders ||= [];
  const now = Date.now(), last = Date.parse(data.lastVisit || '');
  if (!Number.isFinite(last) || now - last > 30 * 60000) { data.prevVisit = data.lastVisit; data.lastVisit = new Date(now).toISOString(); }
  const save = () => localStorage.setItem(STORE_KEY, JSON.stringify(data));
  save();
  return { data, save };
})();
const itemState = id => store.data.items[id] || {};

/* ------------------------------------------------------------------ data model */
const SECTORS = [
  { key: 'solar', label: 'Solar & storage', color: 'var(--s-solar)', re: /solar|\bpv\b|photovolta|bess|batter|storage|noor/i },
  { key: 'h2', label: 'Hydrogen & PtX', color: 'var(--s-h2)', re: /hydrogen|hydrog[eè]ne|ammonia|ammoniac|ptx|power-to-x|electroly/i },
  { key: 'wind', label: 'Wind', color: 'var(--s-wind)', re: /\bwind|[eé]olien/i },
  { key: 'hydro', label: 'Hydro & pumped storage', color: 'var(--s-hydro)', re: /hydro(?!gen)|pumped|\bstep\b|barrage|\bdam\b/i },
  { key: 'grid', label: 'Grid & policy', color: 'var(--s-grid)', re: /grid|transmission|substation|interconnect|\bonee\b|\banre\b|regulat|policy|tariff|\blaw\b|r[eé]seau/i },
  { key: 'carbon', label: 'Decarbonisation', color: 'var(--s-carbon)', re: /d[eé]carbon|carbon credit|cr[eé]dits? carbone|efficacit[eé] [eé]nerg|energy efficiency|\bmacf\b|\bcbam\b/i },
];
const OTHER_SECTOR = { key: 'other', label: 'Market & investment', color: 'var(--s-other)' };
const sectorOf = text => SECTORS.find(s => s.re.test(text)) || OTHER_SECTOR;
const sectorByKey = k => SECTORS.find(s => s.key === k) || OTHER_SECTOR;

function cleanTitle(v) {
  let t = String(v || '').normalize('NFKC');
  t = t.replace(/\s*[-–]\s*LinkedIn\s*$/i, '');
  t = t.replace(/^[\p{Extended_Pictographic}️‍\s|:–—-]+/u, '');
  t = t.replace(/[\p{Extended_Pictographic}️‍]/gu, '');
  t = t.replace(/^(?:(?:flash|breaking)\s+news|news\s+flash|in the news)\s*[:|–—-]*\s*/i, '');
  t = t.replace(/#([\p{L}\p{N}_]+)/gu, '$1').replace(/\s+/g, ' ').trim();
  if (t.length > 150) t = t.slice(0, 150).replace(/\s+\S*$/, '') + '…';
  return t || 'Untitled development';
}
// Social posts repeat news rather than confirm it, so only real publishers count as sources here.
function evidenceOf({ publishers, socialOnly }) {
  if (socialOnly) return { label: 'Unverified lead', cls: 'warn', verified: false };
  if (publishers < 2) return { label: 'Single source', cls: '', verified: false };
  return { label: `Verified · ${publishers} sources`, cls: 'ok', verified: true };
}
const listOf = a => a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`;
// Triage and notes are stored under the id a story had when they were made, so a story that gains reports keeps that id.
const STATUS_RANK = { pursue: 3, watch: 2, dismissed: 1 };
function storyId(keys, members) {
  const known = [...new Set([...keys, ...members.map(m => m.id)])].filter(k => store.data.items[k]);
  return known.sort((a, b) => (STATUS_RANK[itemState(b).status] || 0) - (STATUS_RANK[itemState(a).status] || 0))[0] || keys[0];
}
function combinedSummary(story) {
  const names = [...new Map(story.reports.map(r => [publisherKey(r), publisherKey(r) === 'linkedin' ? 'LinkedIn' : r.publisher])).values()];
  const days = [...new Set(story.reports.map(r => String(r.date).slice(0, 10)).filter(Boolean))].sort(), short = d => fmtDate(d, { day: 'numeric', month: 'short' });
  const when = days.length > 1 ? `, ${short(days[0])} to ${short(days.at(-1))}` : days.length ? `, ${short(days[0])}` : '';
  return `${plural(story.reports.length, 'report')} from ${listOf(names)}${when}.${story.facts.length ? ` Key figures: ${story.facts.map(f => f.display).join(', ')}.` : ''}`;
}

const mergedSignals = rawSignals.map(s => enrichments[s.id] && !s.enrichment
  ? { ...s, enrichment: enrichments[s.id], evidenceLevel: enrichments[s.id].status === 'public-evidence' ? 'multi-source enriched' : s.evidenceLevel }
  : s);
const signals = cleanSignals(mergedSignals);
const lastSignalUpdate = getLastSignalUpdate(mergedSignals);

const signalFamilyOf = new Map();
const families = (() => {
  return groupStories(signals, { feed: rawSignals }).map(({ keys, members }) => {
    members.sort((a, b) => (+b.actionabilityScore || 0) - (+a.actionabilityScore || 0));
    const key = storyId(keys, members), lead = pickLead(members), story = combineStory(members), many = story.reports.length > 1;
    members.forEach(m => signalFamilyOf.set(m.id, key));
    const latest = members.map(m => m.published || m.detected).filter(Boolean).sort().pop() || '';
    const detected = members.map(m => m.detected || m.published).filter(Boolean).sort().pop() || '';
    const sources = story.reports.filter(r => safeUrl(r.url));
    const first = (...fields) => fields.flatMap(k => members.map(m => m[k])).find(Boolean) || '';
    const own = lead.displaySummary && lead.displaySummary !== lead.title && !/^No independent summary|early-warning signal|signal relevant to morocco/i.test(lead.displaySummary) ? lead.displaySummary : '';
    const monitorScore = Math.max(...members.map(m => +m.actionabilityScore || 0));
    // Assess the whole event family: the best-qualified report decides.
    const rel = members.map(m => assessFichtnerRelevance({ ...m, sources })).sort((a, b) => b.fit - a.fit)[0];
    const score = rel.fit;
    const level = rel.tier === 'act' ? 'high' : rel.tier === 'track' ? 'med' : 'low';
    const headText = `${lead.title || ''} ${(lead.categories || []).filter(c => !/linkedin|market intelligence/i.test(c)).join(' ')}`;
    const sector = sectorOf(headText) !== OTHER_SECTOR ? sectorOf(headText) : sectorOf(`${headText} ${lead.displaySummary || lead.summary || ''}`);
    return {
      kind: 'signal', id: key, lead, members,
      title: cleanTitle(cleanHeadline(lead.title || lead.headline, lead.source)), story,
      summary: many ? [own, combinedSummary(story)].filter(Boolean).join(' ') : lead.displaySummary && lead.displaySummary !== lead.title ? lead.displaySummary : '',
      why: rel.angle,
      relevant: rel.relevant, tier: rel.tier, filterReason: rel.reason, triggers: rel.triggers, client: rel.client, monitorScore,
      date: latest, detected, score, level,
      sector,
      type: String(lead.signalType || 'signal').replace(/^\w/, c => c.toUpperCase()),
      evidence: evidenceOf(story),
      sources, url: safeUrl(lead.url),
      origin: lead.sourceAccount || lead.source || host(lead.url) || 'Source',
      project: first('project', 'projectName'), location: first('location'), capacity: first('capacity'),
      entities: [...new Set(members.flatMap(m => m.entities || []))],
      competitor: first('competitor'), stage: members.map(m => m.projectStage).find(v => v && v !== 'monitoring') || lead.projectStage || '',
      searchText: norm([...members.flatMap(m => [m.title, m.displaySummary, m.summary, m.whyItMatters, m.project, m.location, m.sourceAccount, m.source, ...(m.entities || []), ...(m.categories || [])]), ...sources.map(r => `${r.publisher} ${r.text}`)].join(' ')),
    };
  });
})();
const familyById = new Map(families.map(f => [f.id, f]));
const relevant = families.filter(f => f.relevant);
const filteredOut = families.filter(f => !f.relevant);

const instShort = Object.fromEntries(dfiInstitutions.map(i => [i.id, i.short]));
let africaData = { opportunities: [], sources: [], manualSources: [] };
let rfpData = { opportunities: [], definition: '' }, rfpStatus = { sources: [], coverage: '' }, monitorStatus = null;

const officialOf = new Map(); // story id -> its official tender notice
function buildTenders() {
  const rows = [];
  for (const o of rfpData.opportunities || []) rows.push({
    aud: tenderAudience({ type: o.procurementType || o.noticeType, title: o.title, scope: o.scope }),
    kind: 'tender', id: o.id, title: o.title, authority: o.authority || '', ref: o.reference || '', scope: o.scope || '',
    deadline: o.deadlineAt || null, deadlineTime: o.deadlineTime || '', published: o.publishedAt, status: o.status || 'unclear',
    fit: +o.fitScore || 0, fitLabel: o.fit || '', url: safeUrl(o.officialUrl || o.sourceUrl), origin: o.sourceName || 'Official notice',
    type: o.procurementType || o.noticeType || 'Notice', isNew: !!o.newToAtlas, reasons: o.fitReasons || [], risks: o.risks || [],
  });
  // French-speaking Africa: published open tenders only, so anything past its deadline is left out entirely.
  // Consultant tenders only (the collector marks them); works contracts are kept for Morocco alone.
  for (const o of africaData.opportunities || []) {
    const aud = tenderAudience({ type: o.procurementType, title: o.title, scope: o.scope });
    if (!o.deadlineAt || daysUntil(o.deadlineAt) < 0 || (o.audience || aud.audience) !== 'consultant') continue;
    rows.push({
      aud: aud.audience === 'consultant' ? aud : { audience: 'consultant', cue: 'notice screening' },
      kind: 'tender', id: o.id, title: o.title, authority: o.authority || '', ref: o.reference || '', scope: o.scope || '', country: o.country, region: 'africa',
      deadline: o.deadlineAt, deadlineTime: o.deadlineTime || '', published: o.publishedAt, status: o.status || 'open',
      fit: +o.fitScore || 0, fitLabel: o.fit || '', url: safeUrl(o.officialUrl), origin: o.sourceName || 'Official notice',
      type: o.procurementType || 'Notice', isNew: !!o.newToAtlas, reasons: o.fitReasons || [], risks: o.risks || [],
    });
  }
  for (const o of openDfiOpportunities || []) rows.push({
    aud: tenderAudience({ type: o.opportunityType, title: o.title, scope: o.scope }),
    kind: 'tender', id: o.id, title: o.title, authority: o.client || '', ref: o.reference || '', scope: o.scope || o.rationale || '',
    deadline: o.deadline || null, published: '', status: o.status || 'open', fit: +o.relevance || 0, fitLabel: `${o.fit || ''} fit`,
    url: safeUrl(o.source), origin: instShort[o.institution] || String(o.institution || 'DFI').toUpperCase(), type: o.opportunityType || 'DFI opportunity', isNew: false,
    reasons: o.rationale ? [o.rationale] : [], risks: [],
  });
  // A story about a tender whose official notice is listed is attached to that notice instead of getting its own undated line.
  const notices = rows.filter(r => !r.region);
  officialOf.clear();
  for (const f of relevant.filter(f => f.members.some(m => /tender|procure/i.test([m.signalType, ...(m.categories || [])].join(' '))))) {
    const notice = officialNoticeFor({ title: f.title, text: f.searchText, date: f.date }, notices);
    if (notice) { (notice.press ||= []).push({ id: f.id, name: f.origin, title: f.title }); officialOf.set(f.id, notice); continue; }
    rows.push({
      kind: 'tender', id: f.id, title: f.title, authority: f.origin, ref: '', scope: f.summary, deadline: null, published: f.date, status: 'lead',
      fit: f.score, fitLabel: 'Fichtner fit', url: f.url, origin: 'Market signal', type: 'Lead from signals', isNew: false, reasons: [], risks: [], familyId: f.id,
      aud: tenderAudience({ title: f.title, summary: f.summary }),
    });
  }
  return rows.map(r => {
    r.country ||= 'Morocco'; r.region ||= 'morocco';
    const d = daysUntil(r.deadline);
    r.days = d;
    r.open = r.status !== 'closed' && (d === null || d >= 0);
    r.searchText = norm(`${r.title} ${r.country} ${r.authority} ${r.ref} ${r.scope} ${r.origin} ${(r.press || []).map(p => `${p.name} ${p.title}`).join(' ')}`);
    return r;
  });
}
let tenders = [];

const allEvents = () => [
  ...eventData.filter(e => e.verified !== false).map(e => ({ id: e.id, name: e.name, date: e.date, endDate: e.endDate, detail: e.detail || '', priority: e.priority || '', url: safeUrl(e.source), local: false })),
  ...store.data.events.map(e => ({ ...e, local: true })),
].map(e => ({ ...e, days: daysUntil(e.date) })).sort((a, b) => (parseDate(a.date) || 0) - (parseDate(b.date) || 0));

const allStakeholders = () => [
  ...baseStakeholders.map(([name, type, detail]) => ({ name, type, detail, local: false })),
  ...store.data.stakeholders.map(s => ({ ...s, local: true })),
];
const mentionCount = name => { const n = norm(name).split(/\s+/)[0]; return n.length < 3 ? 0 : families.filter(f => f.searchText.includes(norm(name))).length; };

/* ------------------------------------------------------------------ triage + pipeline */
const STAGES = ['Qualify', 'Pursue', 'Proposal', 'Submitted', 'Closed'];
const inbox = () => relevant.filter(f => !itemState(f.id).status);
const byStatus = st => families.filter(f => itemState(f.id).status === st);
const pipelineItems = () => Object.entries(store.data.items).filter(([, v]) => v.stage).map(([id, v]) => ({ id, ...v }));

function snapshot(ref) {
  return { title: ref.title, kind: ref.kind, url: ref.url || '', origin: ref.origin || '' };
}
function setStatus(ref, status, { silent = false } = {}) {
  const prev = store.data.items[ref.id] ? { ...store.data.items[ref.id] } : null;
  const it = store.data.items[ref.id] = { ...(store.data.items[ref.id] || {}), ...snapshot(ref), status, updated: new Date().toISOString() };
  if (status === 'pursue') { it.stage ||= 'Qualify'; }
  else delete it.stage;
  if (status === null) delete store.data.items[ref.id];
  store.save();
  refreshCounts();
  if (!silent) {
    const msg = status === 'pursue' ? 'Added to pipeline · Qualify' : status === 'watch' ? 'Added to watchlist' : status === 'dismissed' ? 'Dismissed' : 'Moved back to inbox';
    toast(msg, () => { if (prev) store.data.items[ref.id] = prev; else delete store.data.items[ref.id]; store.save(); refreshCounts(); render(); });
  }
}
const triageButtons = (ref, compact = false) => {
  const st = itemState(ref.id).status;
  return `<div class="triage" data-ref="${esc(ref.id)}">
    <button type="button" class="pursue ${st === 'pursue' ? 'on' : ''}" data-act="pursue" title="Pursue — add to pipeline (P)">${icon.check}${compact ? '' : ' Pursue'}</button>
    <button type="button" class="watch ${st === 'watch' ? 'on' : ''}" data-act="watch" title="Watch (W)">${icon.eye}${compact ? '' : ' Watch'}</button>
    <button type="button" class="dismiss ${st === 'dismissed' ? 'on' : ''}" data-act="dismissed" title="Dismiss (D)">${icon.x}</button>
  </div>`;
};
const refById = id => familyById.get(id) || tenders.find(t => t.id === id) || null;

/* ------------------------------------------------------------------ UI state + routing */
const ui = { route: 'today', scope: 'relevant', status: 'inbox', sector: 'all', verifiedOnly: false, sort: 'priority', q: '', selected: null, tenderScope: 'open', tenderAud: 'all', tenderCountry: 'all', eco: 'competitors', ecoPartners: false };
const ROUTES = { today: 'Today', signals: 'Signals', tenders: 'Tenders', pipeline: 'Pipeline', ecosystem: 'Ecosystem' };
const view = $('#view');

function go(route, patch = {}) { if (patch.status || patch.sector) ui.scope = 'relevant'; Object.assign(ui, patch); if (location.hash !== '#' + route) location.hash = route; else render(); }
window.addEventListener('hashchange', () => { closeDrawer(); render(); window.scrollTo(0, 0); });

function render() {
  const r = location.hash.replace('#', '').split('?')[0];
  ui.route = ROUTES[r] ? r : 'today';
  $$('.rail-nav a').forEach(a => a.classList.toggle('active', a.dataset.route === ui.route));
  $('#pageTitle').textContent = ROUTES[ui.route];
  document.title = `${ROUTES[ui.route]} · Atlas`;
  ({ today: renderToday, signals: renderSignals, tenders: renderTenders, pipeline: renderPipeline, ecosystem: renderEcosystem })[ui.route]();
}
function refreshCounts() {
  const n = inbox().length;
  $('#navInbox').textContent = n || '';
  const openT = tenders.filter(t => t.open && t.kind === 'tender' && t.status !== 'lead').length;
  $('#navTenders').textContent = openT || '';
  $('#navPipeline').textContent = pipelineItems().filter(p => p.stage !== 'Closed').length || '';
}

/* ------------------------------------------------------------------ Today */
function renderToday() {
  const now = new Date();
  const hour = now.getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const since = Date.parse(store.data.prevVisit || '') || (Date.now() - 2 * DAY);
  const fresh = relevant.filter(f => Date.parse(f.detected) > since).length;
  const ib = inbox().sort((a, b) => b.score - a.score);
  const highInbox = ib.filter(f => f.level === 'high').length;
  const openTenders = tenders.filter(t => t.open && t.status !== 'lead');
  const pipe = pipelineItems().filter(p => p.stage !== 'Closed');
  const overdue = pipe.filter(p => p.due && daysUntil(p.due) < 0).length;

  const agenda = [
    ...openTenders.filter(t => t.days !== null).map(t => ({ date: t.deadline, days: t.days, title: t.title, sub: `Deadline · ${t.aud.label} · ${t.origin}`, url: t.url, kind: 'tender' })),
    ...pipe.filter(p => p.due).map(p => ({ date: p.due, days: daysUntil(p.due), title: p.next || p.title, sub: `Next action · ${p.title}`, kind: 'pipe' })),
    ...allEvents().filter(e => e.days !== null && e.days >= 0).map(e => ({ date: e.date, days: e.days, title: e.name, sub: e.detail.split('·')[0].trim() || 'Event', url: e.url, kind: 'event' })),
  ].sort((a, b) => a.days - b.days).slice(0, 7);
  const in30 = agenda.filter(a => a.days >= 0 && a.days <= 30).length;

  const sectorCounts = [...SECTORS, OTHER_SECTOR].map(s => ({ s, n: relevant.filter(f => f.sector.key === s.key).length })).filter(x => x.n).sort((a, b) => b.n - a.n);
  const maxN = Math.max(1, ...sectorCounts.map(x => x.n));

  const compMoves = [
    ...competitorNews.map(n => ({ who: n.competitor, title: n.signal, date: n.date, url: safeUrl(n.url), morocco: n.morocco, src: n.source })),
    ...relevant.filter(f => f.competitor || f.triggers.some(t => t.key === 'competitor')).map(f => ({ who: f.competitor, title: f.title, date: f.date, url: f.url, morocco: true, src: f.origin, fid: f.id })),
  ].sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0)).slice(0, 4);

  view.innerHTML = `
  <section class="today-hero">
    <div>
      <div class="eyebrow">${esc(now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }))}</div>
      <h1>${greet}.</h1>
      <p class="lede"><b>${plural(fresh, 'new signal')}</b> since your last visit · <b>${ib.length}</b> awaiting a decision · <b>${plural(in30, 'deadline')}</b> in the next 30 days.</p>
    </div>
    <button class="btn" type="button" data-go="signals" data-status="inbox">Open inbox →</button>
  </section>

  <section class="kpis">
    <button class="kpi" data-go="signals" data-status="inbox"><span>Awaiting decision</span><b>${ib.length}</b><small>of ${relevant.length} relevant · ${filteredOut.length} filtered as noise</small></button>
    <button class="kpi ${highInbox ? 'alert' : ''}" data-go="signals" data-status="inbox"><span>Act now, untriaged</span><b>${highInbox}</b><small>tenders, DFI money, project milestones</small></button>
    <button class="kpi" data-go="tenders"><span>Open tenders</span><b>${openTenders.length}</b><small>${openTenders.filter(t => t.aud.audience === 'consultant').length} for consultants · ${openTenders.filter(t => t.region === 'africa').length} in French-speaking Africa</small></button>
    <button class="kpi ${overdue ? 'alert' : ''}" data-go="pipeline"><span>In pipeline</span><b>${pipe.length}</b><small>${overdue ? `${plural(overdue, 'overdue action')}` : 'no overdue actions'}</small></button>
  </section>

  <div class="grid-today">
    <div class="stack">
      <section class="card">
        <header class="card-head"><h2>Decide now</h2><a class="link" href="#signals" data-status-link="inbox">All ${ib.length} →</a></header>
        ${ib.length ? `<ul class="decide">${ib.slice(0, 6).map(f => `
          <li data-id="${esc(f.id)}">
            <span class="prio ${f.level}" title="Fichtner fit score">${f.score}</span>
            <div>
              <div class="t" data-open="${esc(f.id)}">${esc(f.title)}</div>
              ${f.why ? `<p class="why">${esc(f.why)}</p>` : ''}
              <div class="meta"><span class="tag"><i class="sw" style="background:${f.sector.color}"></i>${esc(f.sector.label)}</span><span class="tag ${f.evidence.cls}">${esc(f.evidence.label)}</span><span>${esc(f.origin)} · ${esc(ago(f.date))}</span></div>
            </div>
            ${triageButtons(f, true)}
          </li>`).join('')}</ul>`
        : `<div class="empty"><b>Inbox clear.</b>The monitors run hourly; new signals will appear here.</div>`}
      </section>

      <section class="card">
        <header class="card-head"><h2>Competitor moves</h2><a class="link" href="#ecosystem">All competitors →</a></header>
        ${compMoves.length ? `<ul class="agenda">${compMoves.map(m => `
          <li><span class="tag ${m.morocco ? 'brand' : ''}">${esc(m.who)}</span>
            <div class="what"><b>${m.url ? `<a href="${esc(m.url)}" target="_blank" rel="noopener">${esc(m.title)}</a>` : esc(m.title)}</b><small>${esc(m.src || '')} · ${esc(fmtDate(m.date))}${m.morocco ? '' : ' · outside Morocco'}</small></div></li>`).join('')}</ul>`
        : '<div class="empty">No competitor activity recorded.</div>'}
      </section>
    </div>

    <div class="stack">
      <section class="card">
        <header class="card-head"><h2>Coming up</h2></header>
        ${agenda.length ? `<ul class="agenda">${agenda.map(a => `
          <li>${daysBadge(a.days)}<div class="what"><b>${a.url ? `<a href="${esc(a.url)}" target="_blank" rel="noopener">${esc(a.title)}</a>` : esc(a.title)}</b><small>${esc(a.sub)} · ${esc(fmtDate(a.date, { day: 'numeric', month: 'short' }))}</small></div></li>`).join('')}</ul>`
        : `<div class="empty"><b>Nothing scheduled.</b>No open tender deadlines, pipeline actions or upcoming events.<br><a href="#ecosystem" data-eco="events">Add an event</a></div>`}
      </section>

      <section class="card">
        <header class="card-head"><h2>Where the activity is</h2></header>
        <div class="card-body bars">${sectorCounts.map(({ s, n }) => `
          <button class="bar" type="button" data-sector="${s.key}"><span>${esc(s.label)}</span><span class="track"><span class="fill" style="width:${Math.round(n / maxN * 100)}%;background:${s.color}"></span></span><b>${n}</b></button>`).join('')}
        </div>
      </section>

      <section class="card health">
        <header class="card-head"><h2>Monitoring</h2>${healthTag()}</header>
        <div class="card-body">${healthBody()}</div>
      </section>
    </div>
  </div>`;
}
function daysBadge(d) {
  if (d === null || d === undefined) return '<span class="days"><b>—</b><small>no date</small></span>';
  const cls = d < 0 ? 'past' : d <= 7 ? 'urgent' : d <= 21 ? 'soon' : '';
  const label = d < 0 ? 'ago' : d === 0 ? 'today' : d === 1 ? 'day' : 'days';
  return `<span class="days ${cls}"><b>${d === 0 ? '!' : Math.abs(d)}</b><small>${label}</small></span>`;
}
function healthState() {
  if (!monitorStatus) return { cls: '', text: 'Status unavailable' };
  const age = (Date.now() - Date.parse(monitorStatus.lastRun || monitorStatus.completedAt)) / 36e5;
  if ((monitorStatus.errors || []).length || monitorStatus.status !== 'success') return { cls: 'err', text: 'Last run reported errors' };
  if (!(age < 3)) return { cls: 'warn', text: `Last run ${ago(monitorStatus.lastRun)}` };
  return { cls: 'ok', text: `Updated ${ago(monitorStatus.lastRun)}` };
}
function healthTag() { const h = healthState(); return `<span class="tag ${h.cls === 'ok' ? 'ok' : h.cls === 'err' ? 'bad' : 'warn'}">${h.cls === 'ok' ? 'Healthy' : h.cls === 'err' ? 'Errors' : 'Check'}</span>`; }
function healthBody() {
  const m = monitorStatus || {};
  const srcs = rfpStatus.sources || [];
  const okSrc = srcs.filter(s => s.ok).length;
  const failed = srcs.filter(s => !s.ok);
  return `<dl>
    <dt>Signal monitor</dt><dd>${esc(m.lastRun ? ago(m.lastRun) : (lastSignalUpdate ? ago(lastSignalUpdate) : '—'))}</dd>
    <dt>Sources &amp; queries checked</dt><dd>${m.sourcesChecked ?? '—'} · ${m.queriesChecked ?? '—'}</dd>
    <dt>LinkedIn accounts</dt><dd>${m.linkedinAccountsChecked ?? '—'}</dd>
    <dt>Procurement portals reachable</dt><dd>${srcs.length ? `${okSrc} / ${srcs.length}` : '—'}</dd>
  </dl>${failed.length ? `<p class="muted" style="margin-top:10px;font-size:12px">Not reachable: ${failed.map(s => esc(s.name)).join(', ')}. <a href="#tenders">Details</a></p>` : ''}`;
}

/* ------------------------------------------------------------------ Signals */
function filteredSignals() {
  const q = norm(ui.q).trim();
  let list = (ui.scope === 'filtered' ? filteredOut : ui.status === 'inbox' || ui.status === 'all' ? relevant : families).filter(f => {
    const st = itemState(f.id).status;
    if (ui.scope === 'filtered') { /* show every filtered-out item regardless of decision */ }
    else if (ui.status === 'inbox' && st) return false;
    if (ui.status === 'watch' && st !== 'watch') return false;
    if (ui.status === 'pursue' && st !== 'pursue') return false;
    if (ui.status === 'dismissed' && st !== 'dismissed') return false;
    if (ui.status === 'all' && st === 'dismissed') return false;
    if (ui.sector !== 'all' && f.sector.key !== ui.sector) return false;
    if (ui.verifiedOnly && !f.evidence.verified) return false;
    if (q && !q.split(/\s+/).every(w => f.searchText.includes(w))) return false;
    return true;
  });
  list.sort(ui.sort === 'newest' ? (a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0) : (a, b) => b.score - a.score || (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0));
  return list;
}
function renderSignals() {
  const counts = { inbox: inbox().length, watch: byStatus('watch').length, pursue: byStatus('pursue').length, dismissed: byStatus('dismissed').length, all: relevant.filter(f => itemState(f.id).status !== 'dismissed').length, filtered: filteredOut.length };
  const list = filteredSignals();
  const since = Date.parse(store.data.prevVisit || '') || (Date.now() - 2 * DAY);
  const sectorOpts = [...SECTORS, OTHER_SECTOR].map(s => ({ s, n: relevant.filter(f => f.sector.key === s.key).length })).filter(x => x.n);
  view.innerHTML = `
  <div class="page-head">
    <div><h1>Signals</h1><p>Only developments that could change what Fichtner does in Morocco: tenders, DFI financing, project milestones, competitor moves and policy shifts. ${filteredOut.length} of ${families.length} items were filtered out as noise (events, awards, commentary, foreign projects).</p></div>
    <button class="btn" type="button" id="exportCsv">${icon.dl} Export CSV</button>
  </div>
  <div class="toolbar">
    <div class="seg" role="tablist">${[['inbox', 'Inbox'], ['watch', 'Watching'], ['pursue', 'Pursuing'], ['dismissed', 'Dismissed'], ['all', 'All']].map(([k, l]) => `<button type="button" class="${ui.scope !== 'filtered' && ui.status === k ? 'on' : ''}" data-status="${k}">${l}<i>${counts[k]}</i></button>`).join('')}</div>
    <button type="button" class="btn ghost sm ${ui.scope === 'filtered' ? 'on-filter' : ''}" id="scopeToggle" title="Items the Fichtner relevance check removed, with the reason">${ui.scope === 'filtered' ? '← Back to relevant' : `Filtered out (${counts.filtered})`}</button>
    <span class="spacer"></span>
    <label class="toggle"><input type="checkbox" id="verifiedOnly" ${ui.verifiedOnly ? 'checked' : ''}> Verified only</label>
    <select class="select" id="sortSel" aria-label="Sort"><option value="priority" ${ui.sort === 'priority' ? 'selected' : ''}>Highest priority</option><option value="newest" ${ui.sort === 'newest' ? 'selected' : ''}>Newest first</option></select>
  </div>
  <div class="chips" style="margin-bottom:14px">
    <button type="button" class="chip ${ui.sector === 'all' ? 'on' : ''}" data-sector-chip="all">All sectors</button>
    ${sectorOpts.map(({ s, n }) => `<button type="button" class="chip ${ui.sector === s.key ? 'on' : ''}" data-sector-chip="${s.key}"><i class="sw" style="background:${s.color}"></i>${esc(s.label)} <span class="muted">${n}</span></button>`).join('')}
    ${ui.q ? `<button type="button" class="chip on" id="clearQ">“${esc(ui.q)}” ✕</button>` : ''}
  </div>
  <div class="list" id="sigList">
    ${list.length ? list.map(f => {
      const st = itemState(f.id).status;
      return `<div class="row ${Date.parse(f.detected) > since && !st ? 'unread' : ''} ${st === 'dismissed' ? 'dim' : ''} ${ui.selected === f.id ? 'sel' : ''}" data-open="${esc(f.id)}" tabindex="0">
        <span class="prio ${f.level}" title="Fichtner fit score">${f.score}</span>
        <div><div class="rt">${esc(f.title)}</div>
          ${f.relevant ? `<div class="rw">${esc(f.why)}</div>` : `<div class="rw muted">Filtered out: ${esc(f.filterReason)}</div>`}
          <div class="rm">${f.triggers.slice(0, 3).map(t => `<span class="tag brand">${esc(t.label)}</span>`).join('')}<span class="tag"><i class="sw" style="background:${f.sector.color}"></i>${esc(f.sector.label)}</span><span>${esc(f.origin)}</span><span class="sep">·</span><span>${esc(ago(f.date))}</span><span class="tag ${f.evidence.cls}">${esc(f.evidence.label)}</span>${f.story.reports.length > 1 ? `<span class="tag" title="Reports of the same news, combined">${f.story.reports.length} reports</span>` : ''}${f.story.facts.length ? `<span class="muted">${esc(f.story.facts.slice(0, 4).map(x => x.display).join(' · '))}</span>` : ''}</div></div>
        <div class="rs">${st && ui.status === 'all' ? `<span class="state-pill ${st}">${st === 'pursue' ? 'Pursuing' : st === 'watch' ? 'Watching' : 'Dismissed'}</span>` : triageButtons(f, true)}</div>
      </div>`;
    }).join('') : `<div class="empty"><b>${ui.status === 'inbox' && !ui.q && ui.sector === 'all' ? 'Inbox clear.' : 'No signals match.'}</b>${ui.status === 'inbox' ? 'Everything has been triaged. Check Watching or Pursuing.' : 'Try another filter or clear the search.'}</div>`}
    <div class="list-foot"><span>${plural(list.length, 'signal')}</span><span class="kbd-hints"><span><kbd>J</kbd> <kbd>K</kbd> move</span><span><kbd>P</kbd> pursue</span><span><kbd>W</kbd> watch</span><span><kbd>D</kbd> dismiss</span><span><kbd>Esc</kbd> close</span></span></div>
  </div>`;
  $('#scopeToggle').onclick = () => { ui.scope = ui.scope === 'filtered' ? 'relevant' : 'filtered'; ui.selected = null; renderSignals(); };
  $('#verifiedOnly').onchange = e => { ui.verifiedOnly = e.target.checked; renderSignals(); };
  $('#sortSel').onchange = e => { ui.sort = e.target.value; renderSignals(); };
  $('#exportCsv').onclick = () => exportCsv(list);
  $('#clearQ')?.addEventListener('click', () => { ui.q = ''; $('#globalSearch').value = ''; renderSignals(); });
}
function exportCsv(list) {
  const cols = ['Title', 'Sector', 'Type', 'Score', 'Evidence', 'Date', 'Source', 'Status', 'Summary', 'Why it matters', 'URL', 'All sources'];
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = list.map(f => [f.title, f.sector.label, f.type, f.score, f.evidence.label, fmtDate(f.date), f.origin, itemState(f.id).status || 'inbox', f.summary, f.why, f.url, f.sources.map(r => `${r.publisher}: ${safeUrl(r.url)}`).join(' | ')].map(q).join(','));
  download(`atlas-signals-${new Date().toISOString().slice(0, 10)}.csv`, '﻿' + [cols.join(','), ...rows].join('\r\n'), 'text/csv');
}
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* ------------------------------------------------------------------ Drawer */
const drawer = $('#drawer'), scrim = $('#scrim');
function openDrawer(id) {
  const f = familyById.get(id); if (!f) return;
  ui.selected = id;
  $$('.row').forEach(r => r.classList.toggle('sel', r.dataset.open === id));
  const st = itemState(id);
  const list = ui.route === 'signals' ? filteredSignals() : [];
  const idx = list.findIndex(x => x.id === id);
  $('#drawerBody').innerHTML = `
    <div class="d-top">
      <div class="d-nav">${idx >= 0 ? `<button class="icon-btn" data-step="-1" title="Previous (K)" ${idx <= 0 ? 'disabled' : ''}>${icon.up}</button><button class="icon-btn" data-step="1" title="Next (J)" ${idx >= list.length - 1 ? 'disabled' : ''}>${icon.down}</button><span class="muted" style="font-size:12px;align-self:center;margin-left:4px">${idx + 1} of ${list.length}</span>` : ''}</div>
      <button class="icon-btn" data-close title="Close (Esc)">${icon.x}</button>
    </div>
    <h2>${esc(f.title)}</h2>
    <div class="d-tags"><span class="prio ${f.level}">${f.score}</span><span class="tag"><i class="sw" style="background:${f.sector.color}"></i>${esc(f.sector.label)}</span><span class="tag">${esc(f.type)}</span><span class="tag ${f.evidence.cls}">${esc(f.evidence.label)}</span><span class="tag">${esc(fmtDate(f.date))}</span></div>
    <div class="d-actions">${triageButtons(f)}<span style="flex:1"></span>${f.url ? `<a class="btn sm" href="${esc(f.url)}" target="_blank" rel="noopener">${icon.ext} Source</a>` : ''}<button class="btn sm" type="button" data-copy="${esc(f.id)}">${icon.copy} Copy brief</button></div>
    ${officialOf.has(id) ? `<div class="d-sec"><h3>Official tender notice</h3><p><a href="${esc(officialOf.get(id).url)}" target="_blank" rel="noopener">${esc(officialOf.get(id).title)}</a><br><small class="muted">${[officialOf.get(id).authority, officialOf.get(id).ref, officialOf.get(id).deadline ? `Deadline ${fmtDate(officialOf.get(id).deadline)} ${officialOf.get(id).deadlineTime}` : ''].filter(Boolean).map(esc).join(' · ')}</small></p></div>` : ''}
    ${f.why ? `<div class="d-sec"><h3>Fichtner angle</h3><p class="callout">${esc(f.why)}</p></div>` : ''}
    ${f.summary ? `<div class="d-sec"><h3>Summary</h3><p>${esc(f.summary)}</p></div>` : ''}
    <div class="d-sec"><h3>Fichtner fit</h3><div class="score"><span>${f.tier === 'act' ? 'Act — could lead to work for Fichtner' : f.tier === 'track' ? 'Track — relevant context, no direct opportunity yet' : 'Filtered out — ' + esc(f.filterReason)}</span><b>${f.score} / 100</b><div class="track"><div class="fill" style="width:${f.score}%"></div></div></div>${f.triggers.length ? `<div class="chips" style="margin-top:10px">${f.triggers.map(t => `<span class="tag brand">${esc(t.label)}</span>`).join('')}${f.client ? `<span class="tag">Client: ${esc(f.client)}</span>` : ''}</div>` : ''}</div>
    ${(f.project || f.location || f.capacity || f.entities.length || f.story.facts.length) ? `<div class="d-sec"><h3>Facts</h3><dl class="facts">
      ${f.project ? `<dt>Project</dt><dd>${esc(f.project)}</dd>` : ''}${f.location ? `<dt>Location</dt><dd>${esc(f.location)}</dd>` : ''}${f.capacity ? `<dt>Capacity</dt><dd>${esc(f.capacity)}</dd>` : ''}
      ${f.story.facts.map(x => `<dt>${esc(x.label)}</dt><dd>${esc(x.display)} <small class="muted">${esc(listOf([...new Set(x.by.map(b => b.publisher))]))}</small></dd>`).join('')}
      ${f.entities.length ? `<dt>Entities</dt><dd>${esc(f.entities.join(', '))}</dd>` : ''}
      <dt>Stage</dt><dd>${esc(f.stage || '—')}</dd></dl></div>` : ''}
    <div class="d-sec"><h3>${f.sources.length > 1 ? `What each source reports (${f.sources.length})` : 'Source'}</h3>${f.sources.length ? `<ul class="sources">${f.sources.map(r => `<li><a href="${esc(safeUrl(r.url))}" target="_blank" rel="noopener">${esc(r.publisher || host(r.url))}</a>${r.date ? ` <span class="muted">${esc(fmtDate(r.date, { day: 'numeric', month: 'short' }))}</span>` : ''}<small>${esc(r.text)}</small></li>`).join('')}</ul>` : '<p class="muted">No source links recorded.</p>'}</div>
    <div class="d-sec"><h3>Your note</h3><textarea class="note" id="noteBox" placeholder="Context, contacts, next steps… (saved in this browser)">${esc(st.note || '')}</textarea></div>`;
  $('#noteBox').addEventListener('input', debounce(e => { const it = store.data.items[id] ||= { ...snapshot(f) }; it.note = e.target.value; store.save(); }, 300));
  drawer.classList.add('open'); drawer.setAttribute('aria-hidden', 'false'); scrim.classList.add('open');
}
function closeDrawer() { drawer.classList.remove('open'); drawer.setAttribute('aria-hidden', 'true'); scrim.classList.remove('open'); }
function stepSelection(delta) {
  const list = filteredSignals(); if (!list.length) return;
  let idx = list.findIndex(x => x.id === ui.selected);
  idx = Math.min(list.length - 1, Math.max(0, idx + delta));
  ui.selected = list[idx].id;
  $$('.row').forEach(r => r.classList.toggle('sel', r.dataset.open === ui.selected));
  $(`.row[data-open="${CSS.escape(ui.selected)}"]`)?.scrollIntoView({ block: 'nearest' });
  if (drawer.classList.contains('open')) openDrawer(ui.selected);
}
function copyBrief(id) {
  const f = familyById.get(id); if (!f) return;
  const text = [f.title, `${fmtDate(f.date)} · ${f.origin} · ${f.evidence.label} · Fichtner fit ${f.score}/100`, '', f.summary, f.why ? `\nWhy it matters: ${f.why}` : '', '', 'Sources:', ...f.sources.map(r => `- ${r.publisher}: ${r.text} ${safeUrl(r.url)}`)].join('\n');
  navigator.clipboard?.writeText(text).then(() => toast('Brief copied to clipboard'), () => toast('Copy failed'));
}

/* ------------------------------------------------------------------ Tenders */
function renderTenders() {
  const q = norm(ui.q).trim();
  const africaCountries = [...new Set(tenders.filter(t => t.region === 'africa').map(t => t.country))].sort((a, b) => a.localeCompare(b));
  if (ui.tenderCountry !== 'all' && !['morocco', 'africa', ...africaCountries].includes(ui.tenderCountry)) ui.tenderCountry = 'all';
  const inCountry = t => ui.tenderCountry === 'all' || t.region === ui.tenderCountry || t.country === ui.tenderCountry;
  const shown = tenders.filter(inCountry);
  const inScope = shown.filter(t => (ui.tenderScope === 'all' || t.open) && (!q || q.split(/\s+/).every(w => t.searchText.includes(w))));
  const audCount = a => inScope.filter(t => t.aud.audience === a).length;
  const rows = inScope.filter(t => ui.tenderAud === 'all' || t.aud.audience === ui.tenderAud)
    .sort((a, b) => (a.days ?? 9999) - (b.days ?? 9999) || b.fit - a.fit);
  const openCount = shown.filter(t => t.open).length;
  const openIn = key => tenders.filter(t => t.open && (t.region === key || t.country === key)).length;
  const countryOptions = [['all', `All countries (${tenders.filter(t => t.open).length})`], ['morocco', `Morocco (${openIn('morocco')})`], ['africa', `French-speaking Africa (${openIn('africa')})`], ...africaCountries.map(c => [c, `  ${c} (${openIn(c)})`])];
  const audTag = a => a.audience === 'consultant' ? `<span class="tag brand" title="Detected from “${esc(a.cue)}”">For consultants</span>`
    : a.audience === 'contractor' ? `<span class="tag" title="Detected from “${esc(a.cue)}”">For contractors</span>`
    : '<span class="tag warn" title="No consultant or contractor wording found — check the dossier">Bidder type to confirm</span>';
  const srcs = [...(rfpStatus.sources || []), ...(africaData.sources || [])];
  const manual = africaData.manualSources || [];
  view.innerHTML = `
  <div class="page-head">
    <div><h1>Tenders</h1><p>Official Moroccan procurement notices, DFI-financed opportunities and tender leads, plus open consultant tenders on energy projects in French-speaking Africa — sorted by deadline. <b>For consultants</b> = studies, advisory, owner's/lender's engineer, supervision: Fichtner can bid. <b>For contractors</b> = works, supply, EPC: Fichtner can't bid as prime, but the project will need an engineer. Eligibility is never assumed: always confirm in the official dossier.</p></div>
  </div>
  <div class="toolbar">
    <div class="seg"><button type="button" class="${ui.tenderScope === 'open' ? 'on' : ''}" data-tscope="open">Open<i>${openCount}</i></button><button type="button" class="${ui.tenderScope === 'all' ? 'on' : ''}" data-tscope="all">All<i>${shown.length}</i></button></div>
    <select class="select" id="tenderCountry" aria-label="Country">${countryOptions.map(([k, l]) => `<option value="${esc(k)}" ${ui.tenderCountry === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
    <div class="seg" aria-label="Who can bid">${[['all', 'Everyone', inScope.length], ['consultant', 'For consultants', audCount('consultant')], ['contractor', 'For contractors', audCount('contractor')], ['unclear', 'To confirm', audCount('unclear')]].map(([k, l, n]) => `<button type="button" class="${ui.tenderAud === k ? 'on' : ''}" data-taud="${k}">${l}<i>${n}</i></button>`).join('')}</div>
    <span class="spacer"></span>
    ${rfpStatus.coverage === 'partial' ? `<span class="tag warn">Partial portal coverage · ${srcs.filter(s => s.ok).length}/${srcs.length} reachable</span>` : ''}
  </div>
  ${rows.length ? `<div class="table-wrap"><table class="table">
    <thead><tr><th>Deadline</th><th>Opportunity</th><th>Source</th><th>Fit</th><th></th></tr></thead>
    <tbody>${rows.map(t => `<tr>
      <td>${daysBadge(t.status === 'closed' ? (t.days ?? -1) : t.days)}<div class="sub">${t.deadline ? esc(fmtDate(t.deadline, { day: 'numeric', month: 'short' })) + (t.deadlineTime ? ' ' + esc(t.deadlineTime) : '') : ''}</div></td>
      <td><div class="ttl">${t.url ? `<a href="${esc(t.url)}" target="_blank" rel="noopener">${esc(t.title)}</a>` : esc(t.title)}</div>
        <div class="sub">${[t.authority, t.ref, t.type].filter(Boolean).map(esc).join(' · ')}</div>
        ${t.press ? `<div class="sub" style="margin-top:6px">In the press: ${t.press.map(p => `<button class="linkish" type="button" data-open="${esc(p.id)}">${esc(p.name)}</button>`).join(', ')}</div>` : ''}
        ${t.reasons[0] ? `<div class="sub" style="margin-top:6px">${esc(t.reasons[0])}</div>` : ''}
        ${t.aud.audience === 'contractor' ? `<div class="sub" style="margin-top:6px">Not a Fichtner bid as prime — look for the owner's engineer, supervision or lender's engineer mandate on this project, or support a bidding EPC.</div>` : ''}
        <div class="rm"><span class="tag">${esc(t.country)}</span>${audTag(t.aud)}${t.status === 'closed' ? '<span class="tag">Closed</span>' : t.status === 'lead' ? '<span class="tag warn">Lead — no official notice yet</span>' : '<span class="tag ok">Open</span>'}${t.isNew ? '<span class="tag brand">New</span>' : ''}${itemState(t.id).status === 'pursue' ? `<span class="state-pill pursue">In pipeline · ${esc(itemState(t.id).stage || '')}</span>` : ''}</div></td>
      <td style="white-space:nowrap">${esc(t.origin)}</td>
      <td><div class="fit"><span class="track"><span class="fill" style="width:${Math.min(100, t.fit)}%${t.aud.audience === 'contractor' ? ';background:var(--muted, #8a94a6)' : ''}"></span></span>${t.fit}</div><div class="sub">${t.aud.audience === 'contractor' ? 'Topic fit only — indirect for Fichtner' : esc(t.fitLabel)}</div></td>
      <td>${t.familyId ? `<button class="btn sm" type="button" data-open="${esc(t.familyId)}">Details</button>` : t.open ? triageButtons(t, true) : ''}</td>
    </tr>`).join('')}</tbody></table></div>`
  : ui.tenderAud !== 'all' && inScope.length ? `<div class="card empty"><b>No ${ui.tenderAud === 'unclear' ? 'tenders left to confirm' : 'tenders ' + (ui.tenderAud === 'consultant' ? 'for consultants' : 'for contractors')} here.</b>${inScope.length} other ${inScope.length === 1 ? 'tender is' : 'tenders are'} listed under “Everyone”.</div>`
  : `<div class="card empty"><b>No open tenders ${ui.tenderCountry === 'all' ? 'right now' : 'for this country right now'}.</b>Closed Moroccan notices remain under “All”. Portals are re-checked every day.</div>`}
  ${rfpData.definition ? `<p class="muted" style="font-size:12px;margin-top:10px">${esc(typeof rfpData.definition === 'string' ? rfpData.definition : '')}</p>` : ''}
  <details class="coverage"><summary>Portal coverage (${srcs.filter(s => s.ok).length} of ${srcs.length} reachable at last check${rfpStatus.generatedAt ? ', ' + esc(ago(rfpStatus.generatedAt)) : ''})</summary>
    <div class="cov-list">${srcs.map(s => `<div class="cov"><i class="dot ${s.ok ? 'ok' : 'err'}"></i><div><b>${safeUrl(s.url) ? `<a href="${esc(safeUrl(s.url))}" target="_blank" rel="noopener">${esc(s.name)}</a>` : esc(s.name)}</b><small>${s.ok ? (s.region ? `${plural(s.noticesParsed || 0, 'open consultant tender')}` : `${plural(s.noticesParsed || 0, 'notice')} parsed`) : esc(s.message || 'Unavailable')}</small></div></div>`).join('')}</div>
    ${manual.length ? `<p class="muted" style="font-size:12px;margin:12px 0 0">Not read automatically, check by hand: ${manual.map(s => `<a href="${esc(safeUrl(s.url))}" target="_blank" rel="noopener" title="${esc(s.reason || '')}">${esc(s.name)}</a> (${esc(String(s.reason || '').toLowerCase())})`).join(' · ')}</p>` : ''}
  </details>`;
  $('#tenderCountry').onchange = e => { ui.tenderCountry = e.target.value; renderTenders(); };
}

/* ------------------------------------------------------------------ Pipeline */
function renderPipeline() {
  const items = pipelineItems();
  const taken = new Set(Object.keys(store.data.items));
  const suggestions = Object.entries(suggestedPipeline).flatMap(([stage, list]) => list.map(i => {
    const id = (i.signalId && signalFamilyOf.get(i.signalId)) || i.dfiId || i.eventId || ('sug-' + norm(i.name).slice(0, 40));
    return { id, title: cleanTitle(i.name), url: safeUrl(i.source), kind: i.dfiId ? 'dfi' : i.eventId ? 'event' : 'signal', why: i.note, suggestedStage: stage, due: i.due };
  })).filter((s, i, arr) => !taken.has(s.id) && arr.findIndex(x => x.id === s.id) === i && !(s.kind === 'signal' && familyById.get(s.id)?.relevant === false));

  view.innerHTML = `
  <div class="page-head">
    <div><h1>Pipeline</h1><p>Opportunities you chose to pursue. Drag cards between stages; click a card to set owner, next action and due date.</p></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <button class="btn" type="button" id="exportWs" title="Download your pipeline, notes and decisions as a file">${icon.dl} Export</button>
      <button class="btn" type="button" id="importWs" title="Load a workspace file exported from Atlas">${icon.ul} Import</button>
      <button class="btn primary" type="button" id="addOpp">${icon.plus} Add opportunity</button>
    </div>
  </div>
  <div class="board">${STAGES.map(stage => {
    const col = items.filter(i => i.stage === stage).sort((a, b) => (Date.parse(a.due) || 9e15) - (Date.parse(b.due) || 9e15));
    return `<section class="col" data-stage="${stage}"><div class="col-head">${stage}<i>${col.length}</i></div>
      ${col.map(i => { const d = daysUntil(i.due); return `<article class="pcard" draggable="true" data-pid="${esc(i.id)}">
        <b>${esc(i.title || 'Untitled')}</b>
        <div class="pm">
          ${i.next ? `<span class="next">→ ${esc(i.next)}</span>` : '<span>No next action set</span>'}
          ${i.due ? `<span class="${d < 0 ? 'late' : ''}">Due ${esc(fmtDate(i.due, { day: 'numeric', month: 'short' }))}${d < 0 ? ' · overdue' : d <= 7 ? ` · in ${plural(d, 'day')}` : ''}</span>` : ''}
        </div>
        <div class="pf"><span class="tag">${esc(i.owner || 'Unassigned')}</span>${i.url ? `<a href="${esc(i.url)}" target="_blank" rel="noopener" title="Open source" data-stop>${icon.ext}</a>` : ''}</div>
      </article>`; }).join('') || `<p class="muted" style="font-size:12px;padding:4px">${stage === 'Qualify' ? 'Press “Pursue” on a signal or tender to add it here.' : 'Drop cards here.'}</p>`}
    </section>`;
  }).join('')}</div>
  ${suggestions.length ? `<section class="suggest"><div class="page-head" style="margin:0 0 12px"><div><h2 style="font-size:16px">Suggested by Atlas</h2><p>Evidence-backed signals, DFI opportunities and events the monitors flagged. Add the ones worth working on.</p></div></div>
    <div class="suggest-list">${suggestions.map(s => `<div class="sug"><div><b>${s.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title)}</a>` : esc(s.title)}</b><small>${esc(s.kind === 'dfi' ? 'DFI opportunity' : s.kind === 'event' ? 'Event' : 'Signal')}${s.due && parseDate(s.due) ? ' · ' + esc(fmtDate(s.due)) : ''}</small></div>
      <div style="display:flex;gap:4px"><button class="btn sm" type="button" data-suggest="${esc(s.id)}">${icon.plus} Add</button><button class="icon-btn" type="button" data-suggest-x="${esc(s.id)}" title="Hide suggestion">${icon.x}</button></div></div>`).join('')}</div></section>` : ''}`;

  // drag & drop
  $$('.pcard').forEach(c => {
    c.addEventListener('dragstart', e => { c.classList.add('dragging'); e.dataTransfer.setData('text/plain', c.dataset.pid); });
    c.addEventListener('dragend', () => c.classList.remove('dragging'));
  });
  $$('.col').forEach(col => {
    col.addEventListener('dragover', e => { e.preventDefault(); col.classList.add('drop'); });
    col.addEventListener('dragleave', () => col.classList.remove('drop'));
    col.addEventListener('drop', e => {
      e.preventDefault(); col.classList.remove('drop');
      const id = e.dataTransfer.getData('text/plain'); const it = store.data.items[id];
      if (it && it.stage !== col.dataset.stage) { it.stage = col.dataset.stage; it.updated = new Date().toISOString(); store.save(); refreshCounts(); renderPipeline(); }
    });
  });
  const sugMap = new Map(suggestions.map(s => [s.id, s]));
  $$('[data-suggest]').forEach(b => b.onclick = () => { const s = sugMap.get(b.dataset.suggest); setStatus({ ...s, origin: '' }, 'pursue'); renderPipeline(); });
  $$('[data-suggest-x]').forEach(b => b.onclick = () => { const s = sugMap.get(b.dataset.suggestX); setStatus(s, 'dismissed', { silent: true }); renderPipeline(); });
  $('#addOpp').onclick = () => openEditor({
    title: 'Add opportunity', submit: 'Add to pipeline',
    fields: [{ name: 'title', label: 'Opportunity', required: true }, { name: 'url', label: 'Link (optional)', type: 'url' }, { name: 'stage', label: 'Stage', type: 'select', options: STAGES, value: 'Qualify' }, { name: 'owner', label: 'Owner' }, { name: 'next', label: 'Next action' }, { name: 'due', label: 'Due', type: 'date' }],
    onSubmit: v => { const id = 'manual-' + Date.now().toString(36); store.data.items[id] = { title: v.title, url: safeUrl(v.url), kind: 'manual', status: 'pursue', stage: v.stage, owner: v.owner, next: v.next, due: v.due, updated: new Date().toISOString() }; store.save(); refreshCounts(); renderPipeline(); },
  });
  $('#exportWs').onclick = () => download(`atlas-workspace-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ atlasWorkspace: 4, exportedAt: new Date().toISOString(), ...store.data }, null, 2), 'application/json');
  $('#importWs').onclick = () => {
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'application/json,.json';
    inp.onchange = async () => {
      try {
        const d = JSON.parse(await inp.files[0].text());
        if (d.atlasWorkspace !== 4 || typeof d.items !== 'object') throw new Error('Not an Atlas workspace file');
        Object.assign(store.data.items, d.items);
        const evIds = new Set(store.data.events.map(e => e.id));
        store.data.events.push(...(d.events || []).filter(e => !evIds.has(e.id)));
        const stNames = new Set(store.data.stakeholders.map(s => s.name));
        store.data.stakeholders.push(...(d.stakeholders || []).filter(s => !stNames.has(s.name)));
        store.save(); refreshCounts(); render(); toast(`Imported ${plural(Object.keys(d.items).length, 'decision')}`);
      } catch (err) { toast(`Import failed: ${err.message}`); }
    };
    inp.click();
  };
}
function editPipelineItem(id) {
  const it = store.data.items[id]; if (!it) return;
  openEditor({
    title: it.title, submit: 'Save',
    fields: [{ name: 'stage', label: 'Stage', type: 'select', options: STAGES, value: it.stage }, { name: 'owner', label: 'Owner', value: it.owner }, { name: 'next', label: 'Next action', value: it.next }, { name: 'due', label: 'Due', type: 'date', value: it.due }, { name: 'note', label: 'Note', type: 'textarea', value: it.note }],
    onSubmit: v => { Object.assign(it, v, { updated: new Date().toISOString() }); store.save(); refreshCounts(); renderPipeline(); },
    onDelete: { label: 'Remove from pipeline', fn: () => { it.status = 'watch'; delete it.stage; store.save(); refreshCounts(); renderPipeline(); toast('Removed from pipeline · kept in Watching'); } },
  });
}

/* ------------------------------------------------------------------ Ecosystem */
function renderEcosystem() {
  const q = norm(ui.q).trim();
  const match = t => !q || q.split(/\s+/).every(w => norm(t).includes(w));
  let body = '';
  if (ui.eco === 'competitors') {
    const order = { HIGH: 0, MEDIUM: 1, LOW: 2 };
    const isPartner = c => c.relationship === 'competitor-partner';
    const list = competitors.filter(c => (!ui.ecoPartners || isPartner(c)) && match(`${c.name} ${c.fullName || ''} ${c.category} ${c.note} ${c.partnerAngle || ''} ${(c.technologies || []).join(' ')}`)).sort((a, b) => (order[a.threatLevel] ?? 3) - (order[b.threatLevel] ?? 3) || a.name.localeCompare(b.name));
    const partnerCount = competitors.filter(isPartner).length;
    body = `<div class="toolbar"><div class="seg"><button type="button" class="${ui.ecoPartners ? '' : 'on'}" data-eco-partners="0">All competitors<i>${competitors.length}</i></button><button type="button" class="${ui.ecoPartners ? 'on' : ''}" data-eco-partners="1">Also potential partners<i>${partnerCount}</i></button></div></div>
    <div class="cards">${list.map(c => {
      const news = competitorNews.filter(n => n.competitor === c.name).sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0));
      const mentions = mentionCount(c.name);
      return `<article class="co">
        <div class="co-head"><h3>${esc(c.name)}<small>${esc(c.fullName ? `${c.fullName} · ${c.category}` : c.category)}</small></h3><span class="tag ${c.threatLevel === 'HIGH' ? 'bad' : c.threatLevel === 'MEDIUM' ? 'warn' : ''}" title="Threat level">${esc((c.threatLevel || 'watch').toLowerCase())} threat</span></div>
        ${isPartner(c) ? '<div class="chips"><span class="tag ok">Competitor · potential partner</span></div>' : ''}
        <p>${esc(c.note)}</p>
        ${c.moroccoPresence && isPartner(c) ? `<p class="muted" style="font-size:12.5px">${esc(c.moroccoPresence)}${safeUrl(c.sourceUrl) ? ` <a href="${esc(safeUrl(c.sourceUrl))}" target="_blank" rel="noopener">Source</a>` : ''}</p>` : ''}
        ${c.partnerAngle ? `<p><b style="font-weight:600">Partner angle:</b> ${esc(c.partnerAngle)}</p>` : ''}
        <div class="chips">${(c.technologies || []).slice(0, 5).map(t => `<span class="tag">${esc(t)}</span>`).join('')}</div>
        ${news.length ? `<div class="news">${news.slice(0, 2).map(n => `<div style="margin-bottom:6px"><a href="${esc(safeUrl(n.url))}" target="_blank" rel="noopener">${esc(n.signal)}</a><small>${esc(n.type)} · ${esc(fmtDate(n.date))}${n.morocco ? ' · Morocco' : ''}</small></div>`).join('')}</div>` : ''}
        <div class="foot"><span>${news.length ? plural(news.length, 'recorded move') : 'No recorded moves'}</span>${mentions ? `<a href="#signals" data-search="${esc(c.name)}">${plural(mentions, 'signal mention')} →</a>` : ''}</div>
      </article>`;
    }).join('') || '<div class="empty">No competitor matches.</div>'}</div>`;
  } else if (ui.eco === 'stakeholders') {
    const list = allStakeholders().filter(s => match(`${s.name} ${s.type} ${s.detail}`));
    body = `<div class="cards">${list.map(s => { const n = mentionCount(s.name); return `<article class="co">
      <div class="co-head"><h3>${esc(s.name)}<small>${esc(s.type)}</small></h3>${s.local ? '<span class="tag">Added by you</span>' : ''}</div>
      <p>${esc(s.detail || '')}</p>
      <div class="foot"><span>${n ? '' : 'No current signal mentions'}</span>${n ? `<a href="#signals" data-search="${esc(s.name)}">${plural(n, 'linked signal')} →</a>` : ''}${s.local ? `<button class="btn sm ghost" type="button" data-del-stake="${esc(s.name)}">Remove</button>` : ''}</div>
    </article>`; }).join('')}</div>`;
  } else {
    const evs = allEvents().filter(e => match(`${e.name} ${e.detail}`));
    const up = evs.filter(e => e.days === null || e.days >= 0), past = evs.filter(e => e.days !== null && e.days < 0).reverse();
    const evRow = e => { const d = parseDate(e.date); return `<div class="ev"><div class="cal"><small>${d ? esc(d.toLocaleDateString('en-GB', { month: 'short' })) : 'TBD'}</small><b>${d ? d.getDate() : '—'}</b></div>
      <div><b style="font-weight:600">${e.url ? `<a href="${esc(e.url)}" target="_blank" rel="noopener">${esc(e.name)}</a>` : esc(e.name)}</b><div class="muted" style="font-size:12.5px">${esc(e.detail)}${e.priority ? ' · ' + esc(e.priority) : ''}</div></div>
      <div>${e.days !== null && e.days >= 0 ? daysBadge(e.days) : ''}${e.local ? ` <button class="btn sm ghost" type="button" data-del-event="${esc(e.id)}">Remove</button>` : ''}</div></div>`; };
    body = `<section class="card"><header class="card-head"><h2>Upcoming</h2></header>${up.length ? up.map(evRow).join('') : '<div class="empty"><b>No upcoming events.</b>Add conferences, client meetings or site visits you are targeting.</div>'}</section>
      ${past.length ? `<details class="coverage"><summary>Past events (${past.length})</summary><div class="card" style="margin-top:10px">${past.map(evRow).join('')}</div></details>` : ''}`;
  }
  const addLabel = ui.eco === 'events' ? 'Add event' : ui.eco === 'stakeholders' ? 'Add stakeholder' : '';
  view.innerHTML = `
  <div class="page-head"><div><h1>Ecosystem</h1><p>Who is competing, who decides, and where to meet them.</p></div>${addLabel ? `<button class="btn primary" type="button" id="ecoAdd">${icon.plus} ${addLabel}</button>` : ''}</div>
  <div class="toolbar"><div class="seg">${[['competitors', 'Competitors', competitors.length], ['stakeholders', 'Stakeholders', allStakeholders().length], ['events', 'Events', allEvents().filter(e => e.days === null || e.days >= 0).length]].map(([k, l, n]) => `<button type="button" class="${ui.eco === k ? 'on' : ''}" data-eco="${k}">${l}<i>${n}</i></button>`).join('')}</div></div>
  ${body}`;
  $('#ecoAdd')?.addEventListener('click', () => ui.eco === 'events'
    ? openEditor({ title: 'Add event', submit: 'Add event', fields: [{ name: 'name', label: 'Event', required: true }, { name: 'date', label: 'Date', type: 'date', required: true }, { name: 'detail', label: 'City · topic' }, { name: 'url', label: 'Link', type: 'url' }],
        onSubmit: v => { store.data.events.push({ id: 'local-' + Date.now().toString(36), name: v.name, date: v.date, detail: v.detail, url: safeUrl(v.url) }); store.save(); renderEcosystem(); } })
    : openEditor({ title: 'Add stakeholder', submit: 'Add stakeholder', fields: [{ name: 'name', label: 'Organisation', required: true }, { name: 'type', label: 'Type', type: 'select', options: ['Public developer', 'Utility / grid operator', 'Regulator', 'Ministry / agency', 'Developer / IPP', 'Industrial offtaker', 'Financier / DFI', 'Contractor / EPC', 'Other'] }, { name: 'detail', label: 'Why they matter' }],
        onSubmit: v => { store.data.stakeholders.push({ name: v.name, type: v.type, detail: v.detail }); store.save(); renderEcosystem(); } }));
}

/* ------------------------------------------------------------------ editor dialog */
const editor = $('#editor');
function openEditor({ title, fields, submit = 'Save', onSubmit, onDelete }) {
  const form = $('#editorForm');
  form.innerHTML = `<header class="dialog-head"><h2>${esc(title)}</h2><button class="icon-btn" value="cancel" formnovalidate aria-label="Close">✕</button></header>
    ${fields.map(f => `<label class="field">${esc(f.label)}${f.type === 'select'
      ? `<select name="${f.name}">${f.options.map(o => `<option ${o === f.value ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`
      : f.type === 'textarea' ? `<textarea name="${f.name}" rows="3">${esc(f.value || '')}</textarea>`
      : `<input name="${f.name}" type="${f.type || 'text'}" value="${esc(f.value || '')}" ${f.required ? 'required' : ''}>`}</label>`).join('')}
    <div class="dialog-actions">${onDelete ? `<button class="btn ghost left" type="button" id="edDel">${esc(onDelete.label)}</button>` : ''}<button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" value="ok">${esc(submit)}</button></div>`;
  form.onsubmit = e => {
    if (e.submitter?.value !== 'ok') return;
    const v = Object.fromEntries(new FormData(form).entries());
    for (const k in v) v[k] = String(v[k]).trim();
    onSubmit(v);
  };
  $('#edDel')?.addEventListener('click', () => { editor.close(); onDelete.fn(); });
  editor.showModal();
  form.querySelector('input,select,textarea')?.focus();
}

/* ------------------------------------------------------------------ toast */
let toastTimer;
function toast(msg, undo) {
  const t = $('#toast');
  t.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button type="button">Undo</button>' : ''}`;
  if (undo) t.querySelector('button').onclick = () => { undo(); t.classList.remove('show'); };
  t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 4500);
}

/* ------------------------------------------------------------------ report */
let reportLoading = null;
function loadReportEngine() {
  return reportLoading ||= new Promise((resolve, reject) => {
    $('#reportStatus').textContent = 'Loading PowerPoint engine…';
    const s = document.createElement('script'); s.src = 'vendor/pptxgen.bundle.js'; s.onload = resolve; s.onerror = () => reject(new Error('PowerPoint engine failed to load'));
    document.head.appendChild(s);
  }).then(() => import('./report-generator-v3.js')).catch(err => { $('#reportStatus').textContent = err.message; reportLoading = null; });
}
$('#openReport').onclick = () => { $('#reportDialog').showModal(); loadReportEngine(); };
$('#printBrief').onclick = () => { $('#reportDialog').close(); go('today'); setTimeout(() => window.print(), 150); };

/* ------------------------------------------------------------------ global events */
document.addEventListener('click', e => {
  const t = e.target.closest('button, a, [data-open], .pcard');
  if (!t) { return; }
  if (t.closest('[data-stop]')) return;
  const tri = t.closest('.triage button');
  if (tri) {
    e.stopPropagation();
    const id = tri.parentElement.dataset.ref, ref = refById(id); if (!ref) return;
    const act = tri.dataset.act, cur = itemState(id).status;
    const li = tri.closest('.decide li');
    const apply = () => { setStatus(ref, cur === act ? null : act); render(); if (drawer.classList.contains('open') && ui.selected === id) openDrawer(id); };
    if (li) { li.classList.add('leaving'); setTimeout(apply, 220); } else apply();
    return;
  }
  if (t.matches('[data-copy]')) return copyBrief(t.dataset.copy);
  if (t.matches('[data-close]')) return closeDrawer();
  if (t.matches('[data-step]')) return stepSelection(+t.dataset.step);
  if (t.matches('.pcard')) return editPipelineItem(t.dataset.pid);
  if (t.dataset.go) { e.preventDefault(); return go(t.dataset.go, t.dataset.status ? { status: t.dataset.status, sector: 'all', q: '' } : {}); }
  if (t.dataset.statusLink) { ui.status = t.dataset.statusLink; ui.sector = 'all'; return; }
  if (t.dataset.status && ui.route === 'signals') { ui.status = t.dataset.status; ui.scope = 'relevant'; return renderSignals(); }
  if (t.dataset.sector) { return go('signals', { sector: t.dataset.sector, status: 'all', q: '' }); }
  if (t.dataset.sectorChip) { ui.sector = t.dataset.sectorChip; return renderSignals(); }
  if (t.dataset.tscope) { ui.tenderScope = t.dataset.tscope; return renderTenders(); }
  if (t.dataset.taud) { ui.tenderAud = t.dataset.taud; return renderTenders(); }
  if (t.dataset.ecoPartners) { ui.ecoPartners = t.dataset.ecoPartners === '1'; return renderEcosystem(); }
  if (t.dataset.eco) { ui.eco = t.dataset.eco; if (ui.route === 'ecosystem') { e.preventDefault(); renderEcosystem(); } return; }
  if (t.dataset.search) { ui.q = t.dataset.search; ui.status = 'all'; ui.sector = 'all'; $('#globalSearch').value = ui.q; return; }
  if (t.dataset.delEvent) { store.data.events = store.data.events.filter(x => x.id !== t.dataset.delEvent); store.save(); return renderEcosystem(); }
  if (t.dataset.delStake) { store.data.stakeholders = store.data.stakeholders.filter(x => x.name !== t.dataset.delStake); store.save(); return renderEcosystem(); }
  if (t.dataset.open && !t.closest('a')) { return openDrawer(t.dataset.open); }
});
scrim.onclick = closeDrawer;

const search = $('#globalSearch');
search.addEventListener('input', debounce(() => {
  ui.q = search.value;
  if (ui.route === 'tenders') return renderTenders();
  if (ui.route === 'ecosystem') return renderEcosystem();
  if (ui.route !== 'signals') { ui.status = 'all'; ui.sector = 'all'; return go('signals'); }
  renderSignals();
}, 160));

document.addEventListener('keydown', e => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
  if (e.key === 'Escape') { if (drawer.classList.contains('open')) closeDrawer(); else if (typing) document.activeElement.blur(); return; }
  if (typing || e.metaKey || e.ctrlKey || e.altKey || $('dialog[open]')) return;
  if (e.key === '/') { e.preventDefault(); search.focus(); search.select(); return; }
  if (ui.route !== 'signals') return;
  const k = e.key.toLowerCase();
  if (k === 'j' || e.key === 'ArrowDown') { e.preventDefault(); stepSelection(1); }
  else if (k === 'k' || e.key === 'ArrowUp') { e.preventDefault(); stepSelection(-1); }
  else if (e.key === 'Enter' && ui.selected) openDrawer(ui.selected);
  else if ((k === 'p' || k === 'w' || k === 'd') && ui.selected) {
    const f = familyById.get(ui.selected); if (!f) return;
    const act = { p: 'pursue', w: 'watch', d: 'dismissed' }[k];
    const list = filteredSignals(), idx = list.findIndex(x => x.id === f.id);
    setStatus(f, itemState(f.id).status === act ? null : act);
    const next = filteredSignals();
    ui.selected = next.find(x => x.id === f.id) ? f.id : (next[Math.min(idx, next.length - 1)]?.id || null);
    renderSignals();
    if (drawer.classList.contains('open')) ui.selected ? openDrawer(ui.selected) : closeDrawer();
  }
});
window.addEventListener('scroll', () => $('.topbar').classList.toggle('scrolled', window.scrollY > 4), { passive: true });

/* ------------------------------------------------------------------ boot */
function updateRailStatus() {
  const h = healthState();
  const m = monitorStatus;
  $('#railStatus').innerHTML = `<i class="dot ${h.cls}"></i><span>${esc(m ? h.text : `Data from ${ago(lastSignalUpdate)}`)}${m ? `<br>${m.sourcesChecked ?? '—'} sources · hourly` : ''}</span>`;
}
const fetchJson = url => fetch(url, { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null);
tenders = buildTenders();
refreshCounts(); updateRailStatus(); render();
Promise.all([fetchJson('data/rfp-opportunities.json'), fetchJson('data/rfp-source-status.json'), fetchJson('data/monitor-status.json')]).then(([rfp, st, mon]) => {
  if (rfp) rfpData = rfp; if (rfp?.africa?.opportunities) africaData = rfp.africa; if (st) rfpStatus = st; monitorStatus = mon;
  tenders = buildTenders();
  refreshCounts(); updateRailStatus(); render();
});
