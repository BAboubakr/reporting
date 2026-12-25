import test from 'node:test';
import assert from 'node:assert/strict';
import { groupStories, combineStory, extractFacts, pickLead, cleanHeadline } from '../story-groups.js';
import { assessFichtnerRelevance } from '../fichtner-relevance.js';

const report = (id, source, published, title, extra = {}) => ({ id, source, published, title, summary: title, url: `https://news.google.com/rss/${id}`, entities: [], ...extra });
const onee = { entities: ['ONEE'] };
// Real headlines from the Atlas feed of December 2026.
const birAnzarane = [
  report('hebdo', 'Maroc Hebdo', '2026-12-21', 'Électricité : l’ONEE investit 763 MDH pour raccorder le parc éolien de Bir Anzarane - Maroc Hebdo', onee),
  report('info', 'Infomédiaire', '2026-12-21', 'Énergie éolienne : l’ONEE renforce son réseau électrique avec un investissement de 763 MDH - Infomédiaire', onee),
  report('onee', 'ONEE tenders', '2026-12-22', '21 décembre 2026 L’ONEE poursuit le développement du réseau national de transport d’électricité à travers la mise en service des infrastructures de raccordement du parc éolien de Bir Anzarane pour un investissement de 763 millions MAD', { ...onee, sourceType: 'official', url: 'https://www.one.org.ma/a' }),
  report('li-1', 'LinkedIn', '2026-12-18', '🚨FLASH NEWS | ONEE commissions 270 Km of transmission lines for the 360 MW Bir Anzarane Wind Farm 🌬️ On 18 December 2026, the office - LinkedIn', onee),
  report('li-2', 'LinkedIn', '2026-12-19', 'Africa’s largest desalination plant will supply the Casablanca region using wind power from the Sahara. Morocco has just commissioned 270 kilometres of transmission lines to connect the wind farm - LinkedIn', onee),
];
const others = [
  report('mid-1', 'LinkedIn', '2026-11-28', 'Construction of the first phase of Morocco’s Noor Midelt solar project is scheduled to start on January 15, 2027 after years of delay and a redesign of the original plan. - LinkedIn'),
  report('mid-2', 'Renewables Now', '2026-11-26', 'Construction of Morocco\'s Noor Midelt I solar-storage project to begin in Jan - Renewables Now'),
  report('bess-1', 'LinkedIn', '2026-12-15', 'Morocco is moving forward with an 800 MW and 1.6 GWh battery energy storage system (BESS) rollout after securing financing approval for the $276 million investment, led by ONEE - LinkedIn', onee),
  report('bess-2', 'Renewables Now', '2026-12-08', 'Morocco prepares to launch 1.6 GWh battery storage project - Renewables Now'),
  report('line', 'Medias24', '2026-12-11', 'L’ONEE prévoit 820 MDH pour une ligne haute tension entre Tensift et Agadir - Medias24', onee),
];
const ids = groups => groups.map(g => g.members.map(m => m.id).sort().join('+')).sort();

test('one event reported in French and English by five sources becomes one story', () => {
  assert.deepEqual(ids(groupStories([...birAnzarane, ...others])), ['bess-1+bess-2', 'hebdo+info+li-1+li-2+onee', 'line', 'mid-1+mid-2']);
});

test('the combined story keeps every source and adds the details only some of them give', () => {
  const story = combineStory(birAnzarane);
  assert.equal(story.reports.length, 5); assert.equal(story.publishers, 3); assert.equal(story.socialOnly, false);
  assert.deepEqual(story.facts.map(f => f.display), ['MAD 763 million', '360 MW', '270 km']);
  assert.deepEqual(story.facts[1].by.map(r => r.publisher), ['LinkedIn']);
  assert.equal(pickLead(birAnzarane).id, 'hebdo');
});

test('a wind farm post cut to "win" is not read as a contract award', () => {
  const cut = report('cut', 'LinkedIn', '2026-12-19', 'Morocco has just commissioned 270 kilometres of transmission lines to connect the win - LinkedIn', onee);
  assert.equal(assessFichtnerRelevance(cut).triggers.some(t => t.key === 'award'), false);
  assert.equal(assessFichtnerRelevance({ ...cut, title: 'Engie wins Morocco wind contract', summary: '' }).triggers.some(t => t.key === 'award'), true);
});

test('posts on social media never count as confirmation', () => {
  assert.equal(combineStory([others[0]]).socialOnly, true);
  assert.equal(combineStory([others[0], others[1]]).publishers, 1);
});

test('different projects stay apart even when they share an owner, a place or a size', () => {
  const official = { ...onee, sourceType: 'official', url: 'https://www.one.org.ma/p' };
  const list = [
    others[4],
    report('uht', 'ONEE results', '2026-12-12', 'Mise en place d’un corridor de transport à ultra haute tension (765 kV) entre Boujdour et Tensift', official),
    report('hvdc', 'ONEE results', '2026-12-12', 'Mise en place d’une ligne de transport de 3 GW entre le Sud et le Centre', official),
    report('step', 'ONEE results', '2026-12-12', 'Station de transfert d’énergie par pompage (STEP) Ifahsa — 300 MW', official),
    report('alg', 'LinkedIn', '2026-12-12', 'Algeria launches a tender for 300 MW of battery storage'),
    report('mor', 'LinkedIn', '2026-12-12', 'Morocco studies 300 MW of battery storage'),
  ];
  assert.equal(groupStories(list).length, list.length);
});

test('two projects of one company in one town stay apart', () => {
  assert.equal(groupStories([
    report('g1', 'LinkedIn', '2026-10-13', 'The battery plant that the company Gotion is building in the town of Kenitra will soon start operations'),
    report('g2', 'LinkedIn', '2026-10-04', 'The carmaker Volkswagen and its partner Gotion plan battery cathode production in the area of Kenitra'),
  ]).length, 2);
});

test('a later development with the same figures is a new story', () => {
  assert.equal(groupStories([birAnzarane[0], { ...birAnzarane[1], published: '2027-02-10' }]).length, 2);
});

test('amounts are read in both languages', () => {
  const read = t => extractFacts(t).map(f => `${f.kind} ${f.value} ${f.unit}`.trim());
  assert.deepEqual(read('763 MDH'), ['money 763 MAD']);
  assert.deepEqual(read('763 millions MAD'), ['money 763 MAD']);
  assert.deepEqual(read('capped at MAD 1,725,020,000'), ['money 1725.02 MAD']);
  assert.deepEqual(read('1,2 milliard de dirhams'), ['money 1200 MAD']);
  assert.deepEqual(read('$276 million'), ['money 276 USD']);
  assert.deepEqual(read('1.6 GWh and 3 GW'), ['energy 1600', 'power 3000']);
  assert.deepEqual(read('subscribe from 4 to 6 January'), read('scheduled for 4–6 January 2027'));
  assert.equal(cleanHeadline('21 décembre 2026 L’ONEE poursuit - Le Desk', 'Le Desk'), "L'ONEE poursuit");
});

test('joins two reports of the same GIZ tender that share no amount', () => {
  const green = report('green', 'Green Times', '2026-12-25', 'Décarbonation: la GIZ prépare cinq projets de crédits carbone au Maroc', {
    url: 'https://greentimes.ma/x', summary: 'Le 24 décembre, la GIZ a lancé un appel d’offres portant sur dix-huit mois d’assistance technique.' });
  const barlamane = report('barl', 'Barlamane', '2026-12-25', 'L’Allemagne lance un marché de dix-huit mois pour préparer la décarbonation industrielle du Maroc et cinq projets de crédits carbone - Barlamane');
  assert.ok(assessFichtnerRelevance(barlamane).triggers.some(t => t.key === 'tender'));
  const groups = groupStories([green, barlamane]);
  assert.equal(groups.length, 1);
  const story = combineStory(groups[0].members);
  assert.equal(story.publishers, 2);
  assert.ok(story.facts.some(f => f.display === '18 months'));
});

test('does not join two contracts only because both last 18 months', () => {
  assert.equal(groupStories([
    report('a', 'Medias24', '2026-12-20', 'Un marché de 18 mois pour une ligne électrique au Maroc - Medias24'),
    report('b', 'Le Desk', '2026-12-21', 'Réseau : un autre contrat de 18 mois pour un poste électrique à Nador - Le Desk'),
  ]).length, 2);
});
