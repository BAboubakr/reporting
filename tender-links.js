// Ties a press story about a tender to the official notice of that same tender, so the Tenders page shows one line:
// the notice (deadline, official link), with the press coverage attached.
const fold = v => String(v || '').normalize('NFKD').replace(/\p{M}/gu, '').replace(/[‘’ʼ]/gu, "'");

const TOPICS = [
  /\b(?:decarbon\w*|low[- ]carbon|bas[- ]carbone|carbon|carbone|cbam|macf)\b/i,
  /\b(?:solar|solaires?|photovolt\w*|pv|csp)\b/i,
  /\b(?:wind|eolien\w*)\b/i,
  /\b(?:bess|batter(?:y|ies?)|stockage|storage|step|pumped)\b/i,
  /\b(?:hydrogene?|ammonia[ck]?|power-to-x)\b/i,
  /\b(?:desalination|dessalement)\b/i,
  /\b(?:transmission|grid|reseaux?|substations?|\d{2,3} ?kv)\b/i,
  /\b(?:energy efficiency|efficacite energetique)\b/i,
];
const topics = text => { const t = fold(text); return TOPICS.flatMap((re, i) => re.test(t) ? [i] : []); };

/** Short names of a buyer: "Deutsche Gesellschaft … (GIZ) GmbH" gives GIZ, "MASEN - Moroccan Agency…" gives MASEN. */
export function buyerNames(authority = '') {
  const text = fold(authority);
  if (/to verify/i.test(text)) return []; // the buyer is not known yet, only the lender
  const inBrackets = [...text.matchAll(/\(([A-Z][A-Z-]{2,9})\)/g)].map(m => m[1]);
  const capitals = /[a-z]{3}/.test(text) ? text.match(/\b[A-Z]{3,9}\b/g) || [] : /^[A-Z]{3,9}$/.test(text.trim()) ? [text.trim()] : [];
  return [...new Set([...inBrackets, ...capitals])];
}

const DAY = 864e5;
const day = v => { const t = Date.parse(String(v || '').slice(0, 10)); return Number.isNaN(t) ? null : t; };

/** The one official notice a story is about, or null. Same buyer, same subject, reported within a month of publication. */
export function officialNoticeFor(story, notices = []) {
  const said = day(story.date), text = fold(`${story.title} ${story.text || ''}`), subject = topics(story.title);
  if (said === null || !subject.length) return null;
  const matches = notices.filter(n => {
    const out = day(n.published);
    if (out === null || said < out - 3 * DAY || said > out + 31 * DAY) return false;
    return buyerNames(n.authority).some(name => new RegExp(`\\b${name}\\b`, 'i').test(text)) && topics(n.title).some(t => subject.includes(t));
  });
  return matches.length === 1 ? matches[0] : null; // two candidates: do not guess
}
