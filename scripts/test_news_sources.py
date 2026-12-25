"""Run with: python -m unittest scripts/test_news_sources.py (from the repository root, scripts/ on the path)."""
import unittest
import monitor, smart_filter

GIZ_TITLE = 'Décarbonation: la GIZ prépare cinq projets de crédits carbone au Maroc'
GIZ_BODY = ('La coopération allemande accompagne la transition énergétique de l’industrie marocaine. Le 24 décembre, la GIZ a lancé un '
            'appel d’offres portant sur dix-huit mois d’assistance technique, avec la préparation de cinq projets. ' + 'Suite de l’article. ' * 40)

def feed(*items):
    rows = ''.join(f'<item><title>{t}</title><link>{l}</link><pubDate>Fri, 25 Dec 2026 10:43:49 +0000</pubDate>'
                   f'<description><![CDATA[<p>Résumé coupé [...]</p>]]></description>'
                   f'<content:encoded><![CDATA[<p>{b}</p>]]></content:encoded></item>' for t, l, b in items)
    return ('<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">'
            f'<channel><title>x</title>{rows}</channel></rss>').encode()

class NewsSources(unittest.TestCase):
    def read(self, *items):
        original = monitor.fetch; monitor.fetch = lambda url: feed(*items)
        try: return monitor.news_rss('Green Times', 'https://example.org/feed/')
        finally: monitor.fetch = original

    def test_feed_keeps_the_scope_that_its_own_summary_cuts_off(self):
        rows = self.read((GIZ_TITLE, 'https://example.org/giz', GIZ_BODY))
        self.assertEqual(len(rows), 1)
        self.assertIn('assistance technique', rows[0][2])
        self.assertLessEqual(len(rows[0][2]), 361)

    def test_general_environment_articles_are_left_out(self):
        self.assertEqual(self.read(
            ('Nutrition scolaire: des ateliers pour les mères au Maroc', 'https://example.org/a', 'Un programme de sport et de nutrition au Maroc.'),
            ('Casablanca: la gestion des déchets au programme du Conseil communal', 'https://example.org/b', 'Onze points sont inscrits.')), [])

    def test_curly_and_straight_apostrophes_are_both_read_as_a_tender(self):
        for mark in "'’":
            text = f'La GIZ lance un appel d{mark}offres au Maroc'
            self.assertEqual(monitor.signal_type(text, ''), 'tender')
            self.assertEqual(monitor.extract_stage(text), 'tender')

    def test_giz_decarbonisation_tender_passes_the_filter(self):
        r = smart_filter.heuristic({'title': GIZ_TITLE, 'summary': GIZ_BODY[:300], 'url': 'https://example.org', 'published': '2026-12-25', 'source': 'Green Times'})
        self.assertEqual(r['decision'], 'KEEP')

    def test_broad_searches_keep_energy_news_only(self):
        self.assertTrue(monitor.on_topic('L’Allemagne prépare la décarbonation industrielle du Maroc'))
        self.assertTrue(monitor.on_topic('Novec assure l’assistance technique d’un programme au Maroc'))
        self.assertFalse(monitor.on_topic('Maroc: la BERD mobilise 40 M€ pour les entrepreneurs'))
        self.assertFalse(monitor.on_topic('Guinée : la BAD soutient l’énergie'))

if __name__ == '__main__':
    unittest.main()
