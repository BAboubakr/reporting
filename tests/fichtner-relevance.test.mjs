import test from 'node:test';
import assert from 'node:assert/strict';
import { assessFichtnerRelevance } from '../fichtner-relevance.js';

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
