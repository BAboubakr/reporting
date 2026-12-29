import test from 'node:test';
import assert from 'node:assert/strict';
import { officialNoticeFor, buyerNames } from '../tender-links.js';

const giz = { title: 'Decarbonization Helpdesk in Morocco', authority: 'Deutsche Gesellschaft für Internationale Zusammenarbeit (GIZ) GmbH', published: '2026-12-24' };
const story = { title: 'Décarbonation: la GIZ prépare cinq projets de crédits carbone au Maroc', date: '2026-12-25' };

test('the press story of the GIZ tender is tied to its official notice', () => {
  assert.equal(officialNoticeFor(story, [giz]), giz);
});
test('another buyer, another subject or another period is not the same tender', () => {
  assert.equal(officialNoticeFor({ ...story, title: 'Décarbonation: la BERD prépare un appel d’offres au Maroc' }, [giz]), null);
  assert.equal(officialNoticeFor({ ...story, title: 'Solaire: la GIZ lance un appel d’offres au Maroc' }, [giz]), null);
  assert.equal(officialNoticeFor({ ...story, date: '2026-11-02' }, [giz]), null);
  assert.equal(officialNoticeFor({ ...story, date: '' }, [giz]), null);
});
test('two possible notices: no guess', () => {
  assert.equal(officialNoticeFor(story, [giz, { ...giz, title: 'Carbon market support' }]), null);
});
test('buyer names come from acronyms, never from a lender or an all-capitals name', () => {
  assert.deepEqual(buyerNames(giz.authority), ['GIZ']);
  assert.deepEqual(buyerNames('MASEN - Moroccan Agency for Sustainable Energy'), ['MASEN']);
  assert.deepEqual(buyerNames('ONEE'), ['ONEE']);
  assert.deepEqual(buyerNames('SOCIETE NATIONALE DES AUTOROUTES DU MAROC'), []);
  assert.deepEqual(buyerNames('EBRD-financed public-sector project; contracting entity to verify in the notice'), []);
});
