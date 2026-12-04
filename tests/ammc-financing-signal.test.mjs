import test from 'node:test';
import assert from 'node:assert/strict';
import { signals } from '../data/signals.js';
import { cleanSignals } from '../data-cleaner.js';
import { monitoring } from '../data/monitoring.js';

const signalId = 'sig-ammc-ft-green-power-storage-vi-ti-002-2026';

test('tracks the official AMMC financing notice without inventing a consultancy opportunity', () => {
  const signal = cleanSignals(signals).find(item => item.id === signalId);
  assert.ok(signal, 'AMMC notice should survive the Morocco relevance and noise filters');
  assert.equal(signal.sourceType, 'official');
  assert.equal(signal.fichtnerRelevance, 'MEDIUM');
  assert.equal(signal.actionabilityScore, 38, 'financing disclosure stays below the pipeline opportunity threshold');
  assert.equal(signal.mandateType, 'unknown');
  assert.equal(signal.owner, 'Unknown');
  assert.equal(signal.nextAction, 'Unknown');
  assert.match(signal.summary, /1,725,020,000/);
  assert.match(signal.summary, /4–6 January 2027/);
  assert.match(signal.url, /^https:\/\/www\.ammc\.ma\//);
});

test('AMMC is included in scheduled search coverage', () => {
  assert.ok(monitoring.dfiQueries.some(query => /AMMC.*ONEE.*financing.*storage/i.test(query)));
  assert.ok(monitoring.officialPages.some(page => page.name.includes('AMMC') && page.url === 'https://www.ammc.ma/fr/feeds/actualites'));
});

