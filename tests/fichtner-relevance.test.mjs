import test from 'node:test';
import assert from 'node:assert/strict';
import { assessFichtnerRelevance, tenderAudience } from '../fichtner-relevance.js';
import { isNoiseSignal } from '../data-cleaner.js';

const li = (title, extra = {}) => ({ title, summary: title, evidenceLevel: 'social lead (unverified)', entities: ['Morocco'], ...extra });

test('rejects foreign projects even when posted by a Moroccan account', () => {
  for (const title of [
    'TotalEnergies abandons $16bn green hydrogen project in Chile',
    'From renewable potential to industrial investment - how can Mauritania turn its green hydrogen ambitions into reality',
    'Another solar project is taking shape in Peru: 124 MW of trackers',
    'Acwa has completed a refinancing of US$2.7 billion for Noor Energy 1 in Dubai',
  ]) assert.equal(assessFichtnerRelevance(li(title)).relevant, false, title);
});

test('rejects events, awards and commentary about Morocco', () => {
  for (const title of [
    "Morocco's 40 under 40 Gala, Second Edition: your success",
    'A strong session at the Morocco Pavilion this morning! Hosted by the Ministry of Energy',
    'Minister inaugurated the Morocco Pavilion at COP31 with MASEN',
    "5 things you didn't know about Morocco's Noor 1 solar project",
  ]) assert.equal(assessFichtnerRelevance(li(title)).relevant, false, title);
});

test('keeps tenders, DFI financing and project milestones as act', () => {
  for (const title of [
    'MASEN relance sa campagne de mesure solaire pour le développement de 12 centrales photovoltaïques (appel d’offres)',
    "African Development Bank €434.4 million financing to strengthen Morocco's energy transition",
    "Construction of Morocco's Noor Midelt I solar-storage project to begin in January",
    'Taqa Morocco prepares 96 MW wind farm between Tangier and Tetouan',
  ]) {
    const r = assessFichtnerRelevance(li(title, { evidenceLevel: 'single source' }));
    assert.equal(r.tier, 'act', `${title} → ${r.fit} ${r.reason}`);
  }
});

test('keeps French ONEE grid news from Moroccan press, through both filters', async () => {
  const { cleanSignals } = await import('../data-cleaner.js');
  const title = 'L’ONEE prévoit 820 MDH pour une ligne haute tension entre Tensift et Agadir - Medias24';
  const signal = { id: 'medias24-tensift', title, headline: title, summary: title, source: 'Medias24', sourceType: 'news',
    url: 'https://medias24.com/2026/12/11/lonee-prevoit-820-mdh-pour-une-ligne-haute-tension-entre-tensift-et-agadir-1801562/',
    published: '2026-12-11T15:01:00Z' };
  assert.equal(cleanSignals([signal]).length, 1, 'data-cleaner must keep it');
  const r = assessFichtnerRelevance(signal);
  assert.equal(r.tier, 'act', `${r.fit} ${r.reason}`);
});

test('explains every decision', () => {
  const out = assessFichtnerRelevance(li('Morocco has built a green grid on paper, yet coal still dominates'));
  assert.equal(out.relevant, false);
  assert.match(out.reason, /trigger/);
  const kept = assessFichtnerRelevance(li('ONEE launches tender for 400 kV substation in Morocco'));
  assert.ok(kept.angle.length > 10);
});

test('tells consultancy tenders apart from contractor tenders', () => {
  const cases = [
    ['consultant', 'Supervision des travaux de la ligne 400 kV Tensift–Agadir (ONEE)'],
    ['consultant', 'Supervision of EPC works for Noor Midelt II'],
    ['consultant', 'Avis de manifestation d’intérêt : recrutement d’un bureau d’études pour l’étude de faisabilité d’une STEP'],
    ['consultant', 'ONEE: appel d’offres pour l’assistance technique à maîtrise d’ouvrage (AMO) du programme éolien'],
    ['consultant', 'Request for Expressions of Interest – Owner’s engineer for a Morocco power project'],
    ['contractor', 'EPC contract for 400 MW PV plant including design studies'],
    ['contractor', 'Appel d’offres pour la fourniture et pose de transformateurs 225/60 kV'],
    ['contractor', 'Request for Bids: Plant Design, Supply and Installation of 225 kV substations'],
    ['contractor', { type: 'Invitation for Bids', title: 'Acquisition du banc d’essai des BESS pour le compte de MASEN' }],
    ['consultant', { type: 'RFP · advisory services', title: 'Development of a policy framework for battery circularity' }],
    ['unclear', 'STEP El Menzel à 5,4 MMDH : l’ONEE passe à un appel d’offres en deux étapes'],
  ];
  for (const [expected, input] of cases) assert.equal(tenderAudience(input).audience, expected, JSON.stringify(input));
});

test('ranks a consultancy tender above a contractor tender and says why', () => {
  const consultancy = assessFichtnerRelevance(li('ONEE appel d’offres : supervision des travaux de la ligne 400 kV Tensift–Agadir', { evidenceLevel: 'official' }));
  const works = assessFichtnerRelevance(li('ONEE appel d’offres : travaux de construction du poste 400 kV de Tensift', { evidenceLevel: 'official' }));
  assert.equal(consultancy.audience, 'consultant');
  assert.equal(works.audience, 'contractor');
  assert.ok(consultancy.fit > works.fit, `${consultancy.fit} vs ${works.fit}`);
  assert.ok(consultancy.triggers.some(t => t.label === 'Consultancy tender'));
  assert.ok(works.triggers.some(t => t.label === 'Contractor tender'));
  assert.match(consultancy.angle, /can bid directly/);
});

test('does not read a tender into a sentence that denies one', () => {
  const r = assessFichtnerRelevance(li('AMMC visa for a securitisation fund financing ONEE storage investments in Morocco', {
    evidenceLevel: 'official',
    summary: 'The notice does not identify the underlying investments, procurement, technical scope or any consultant mandate.',
  }));
  assert.equal(r.audience, null);
  assert.ok(!r.triggers.some(t => /tender/i.test(t.label)), JSON.stringify(r.triggers));
});

const GIZ = {
  title: 'Décarbonation: la GIZ prépare cinq projets de crédits carbone au Maroc', source: 'Green Times', sourceType: 'news', evidenceLevel: 'news source',
  url: 'https://greentimes.ma/x', summary: 'Le 24 décembre, la GIZ a lancé un appel d’offres portant sur dix-huit mois d’assistance technique auprès de l’industrie marocaine.',
};

test('shows an industrial decarbonisation tender as a consultancy tender', () => {
  assert.equal(isNoiseSignal(GIZ), false);
  const r = assessFichtnerRelevance(GIZ);
  assert.equal(r.relevant, true, r.reason);
  assert.equal(r.audience, 'consultant');
  assert.equal(r.tier, 'act');
  assert.equal(assessFichtnerRelevance({ ...GIZ, summary: '' }).relevant, true, 'headline only');
});

test('leaves out general climate commentary', () => {
  for (const title of [
    'MACF : la messagerie entre dans le dispositif au Maroc',
    'Efficacité énergétique: le Maroc bien placé pour les bâtiments, mais en retard sur les climatiseurs',
    'Casablanca Finance City: l’Office des changes élargit les facilités aux crédits carbone et investissements verts',
  ]) assert.equal(assessFichtnerRelevance({ title, summary: title }).relevant, false, title);
});

test('keeps a competitor taking on work outside energy, but not its hiring or foreign projects', () => {
  const s = title => ({ title, summary: title, url: 'https://example.org' });
  const work = s('Novec assure l’assistance technique d’un programme de 347 millions d’euros au Maroc');
  assert.equal(isNoiseSignal(work), false);
  assert.equal(assessFichtnerRelevance(work).relevant, true);
  assert.equal(assessFichtnerRelevance(s('Novec recrute 59 ingénieurs dans plusieurs villes du Maroc')).relevant, false);
  assert.equal(assessFichtnerRelevance(s('Novec et Sigma 3A se positionnent sur un marché hydraulique en Mauritanie')).relevant, false);
});
