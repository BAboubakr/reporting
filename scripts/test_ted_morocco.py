import json, sys, unittest
from datetime import datetime, timezone
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import rfp_radar as radar
import ted_morocco as ted

NOW = datetime(2026, 12, 29, 12, tzinfo=timezone.utc)
TAXONOMY = json.loads((Path(__file__).resolve().parents[1] / 'data' / 'rfp-capabilities.json').read_text(encoding='utf-8'))
# Real notice, description shortened.
GIZ = {
    'publication-number': '903257-2026', 'procedure-identifier': '60c67652-ee11-404b-ae63-aba72714f74b', 'form-type': 'competition',
    'title-proc': {'eng': '10034226-Decarbonization Helpdesk in Morocco'},
    'description-proc': {'eng': 'The Decarbonization Helpdesk supports Energy Efficiency in Morocco II and carbon markets, with intermediary organizations delivering advisory services.'},
    'buyer-name': {'eng': ['Deutsche Gesellschaft für Internationale Zusammenarbeit (GIZ) GmbH']}, 'contract-nature': ['services', 'services'],
    'publication-date': '2026-12-24+01:00', 'place-of-performance-country-lot': ['MAR'],
    'deadline-receipt-request-date-lot': ['2027-01-25+01:00'], 'deadline-receipt-request-time-lot': ['12:00:00+01:00'],
}
def read(*items, now=NOW): return ted.parse(json.dumps({'notices': list(items)}), now)
def titled(title, description='Voir les documents de la consultation.', **extra):
    return {**GIZ, 'procedure-identifier': title, 'title-proc': {'fra': title}, 'description-proc': {'fra': description}, **extra}


class TedMoroccoTests(unittest.TestCase):
    def test_giz_notice_is_read_with_its_deadline_and_link(self):
        row, = read(GIZ)
        self.assertEqual(row['title'], 'Decarbonization Helpdesk in Morocco')
        self.assertEqual(row['deadlineAt'], '2027-01-25T12:00:00+01:00')
        self.assertEqual(row['deadlineTime'], '12:00 UTC+1')
        self.assertEqual(row['reference'], 'TED 903257-2026 · buyer ref. 10034226')
        self.assertIn('request to participate', row['procurementType'])
        self.assertEqual(row['officialUrl'], 'https://ted.europa.eu/en/notice/-/detail/903257-2026')

    def test_giz_is_not_excluded_for_being_a_gmbh(self):
        row, = radar.merge_history([], read(GIZ), TAXONOMY, NOW)
        self.assertEqual(row['status'], 'open'); self.assertNotIn('excluded', row['fit']); self.assertGreater(row['fitScore'], 0)

    def test_correction_updates_the_same_tender(self):
        first = radar.merge_history([], read(GIZ), TAXONOMY, NOW)
        corrected = {**GIZ, 'publication-number': '1000-2027', 'publication-date': '2027-01-10+01:00', 'deadline-receipt-request-date-lot': ['2027-02-05+01:00']}
        row, = radar.merge_history(first, read(corrected, GIZ), TAXONOMY, NOW)
        self.assertTrue(row['deadlineAt'].startswith('2027-02-05')); self.assertEqual(row['publishedAt'], '2026-12-24')

    def test_other_subjects_countries_and_contracts_are_left_out(self):
        self.assertEqual(read(
            titled("Appui à l'élaboration du schéma directeur des systèmes d'information de l'AMMPS"),
            titled("Réalisation d'une étude de préfaisabilité du parc énergétique de Zongo (RDC)"),
            titled('Property maintenance of the solar plant in Rabat'),
            titled('Étude solaire', **{'contract-nature': ['works']}),
            titled('Étude solaire', **{'place-of-performance-country-lot': ['TUN']}),
            titled('Solar advisory programme', 'Many partner countries.', **{'place-of-performance-country-lot': ['MAR', 'EGY', 'KEN', 'GHA']}),
            titled('Étude solaire', **{'form-type': 'result'}),
        ), [])

    def test_energy_study_is_kept_and_past_deadline_is_not(self):
        study = titled("Étude de faisabilité d'une centrale solaire à Midelt")
        self.assertEqual(len(read(study)), 1)
        self.assertEqual(read(study, now=datetime(2027, 2, 1, tzinfo=timezone.utc)), [])

    def test_deadline_without_a_time_stays_a_date(self):
        row, = read({**GIZ, 'deadline-receipt-request-time-lot': []})
        self.assertEqual((row['deadlineAt'], row['deadlineTime']), ('2027-01-25', ''))

    def test_an_error_answer_is_not_read_as_no_tender(self):
        with self.assertRaises(ValueError): ted.parse('{"message": "bad query"}', NOW)


if __name__ == '__main__': unittest.main()
