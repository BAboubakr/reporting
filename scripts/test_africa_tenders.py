import json, sys, unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import africa_tenders as africa

NOW = datetime(2026, 12, 18, 12, tzinfo=timezone.utc)


def bank(**changes):
    return {'id': 'OP1', 'notice_type': 'Request for Expression of Interest', 'notice_status': 'Published', 'noticedate': '10-Dec-2026', 'submission_deadline_date': '2027-01-20T00:00:00Z',
            'project_ctry_name': 'Mali', 'project_name': 'Mali Electricity Sector Improvement Project', 'bid_reference_no': 'ML-1', 'bid_description': "Étude de stabilité du système électrique", **changes}


def bank_rows(*items): return africa.parse_world_bank(json.dumps({'procnotices': list(items)}))


class WorldBankTests(unittest.TestCase):
    def test_open_energy_study_is_kept_with_country_and_dates(self):
        row = bank_rows(bank())[0]
        self.assertEqual((row['country'], row['publishedAt'], row['deadlineAt']), ('Mali', '2026-12-10', '2027-01-20'))
        self.assertGreaterEqual(row['fitScore'], 80)

    def test_awards_plans_and_undated_notices_are_dropped(self):
        self.assertEqual(bank_rows(bank(notice_type='Contract Award'), bank(notice_type='General Procurement Notice'), bank(submission_deadline_date=None)), [])

    def test_staff_posts_and_non_energy_work_are_dropped(self):
        self.assertEqual(bank_rows(bank(bid_description='Recrutement du comptable du projet'), bank(bid_description='Etude sur les écoles', project_name='Education Project')), [])

    def test_regional_project_needs_a_french_speaking_country(self):
        regional = dict(project_ctry_name='Western and Central Africa', project_name='Regional Electricity Access and BEST Project')
        self.assertEqual(bank_rows(bank(**regional, bid_description='ESIA in Togo'))[0]['country'], 'Togo')
        self.assertEqual(bank_rows(bank(**regional, bid_description='ESIA in The Gambia', contact_ctry_name='Togo')), [])

    def test_the_two_congos_are_not_mixed_up(self):
        self.assertEqual(africa.countries_in('République démocratique du Congo'), ['DR Congo'])
        self.assertEqual(africa.countries_in('Republic of Congo'), ['Congo'])
        self.assertEqual(africa.countries_in('Nigeria and Guinea-Bissau'), [])


class ConsultantOnlyTests(unittest.TestCase):
    def test_works_supply_and_turnkey_contracts_are_dropped(self):
        for title, kind in [('Travaux de construction de la ligne 161 kV Legbassito - Notse', 'Invitation for Bids'), ("Acquisition d'un poste mobile de 225/15 kV", 'Invitation for Bids'),
                            ('50 MW solar PV plant with BESS', 'Works'), ('Etudes, fourniture et installation de centrales solaires', 'Request for Proposals'),
                            ('Centrale solaire 20 MW clé en main, études comprises', ''), ('Centrale solaire de 20 MW', 'Request for Proposals')]:
            self.assertIsNone(africa.assess(title, 'energy', kind), title)

    def test_consultant_scopes_about_works_are_kept(self):
        for title, kind in [('Contrôle et surveillance des travaux de construction du poste 90 kV', ''), ('PIU support and Works contract supervision engineer', 'Consultancy'),
                            ("Supervision de la fourniture et l'installation de centrales solaires", ''), ("Owner's engineer for the EPC contract of a solar plant", '')]:
            self.assertEqual((africa.assess(title, 'energy', kind) or {}).get('audience'), 'consultant', title)


class SiteTests(unittest.TestCase):
    def test_senelec_postponement_replaces_the_first_deadline(self):
        row = '<tr><td>DAO 42</td><td>SUPERVISION DES TRAVAUX DU POSTE 90/33 KV</td><td>{}</td><td>{}</td><td><a href="/media/a.pdf">PDF</a></td></tr>'
        rows = africa.parse_senelec(row.format('AVIS', '20/12/2026') + row.format('AVIS DE REPORT', '30/12/2026'))
        self.assertEqual([(r['deadlineAt'], r['officialUrl']) for r in rows], [('2026-12-30', 'https://www.senelec.sn/media/a.pdf')])

    def test_sbee_notice_with_later_date_to_be_announced_is_dropped(self):
        block = '<div class="blog-item-wrapper p-3"><h3>Etude de la ligne 63 kV</h3><p>DP n°1/26 Type de marché Services Nombre de lots 1 Date limite de dépôt {}</p></div>'
        self.assertEqual(africa.parse_sbee(block.format('Ultérieure')), [])
        self.assertEqual(africa.parse_sbee(block.format('04-02-2027 10:00:00'))[0]['deadlineTime'], '10:00')

    def test_boad_result_pages_are_dropped(self):
        import html
        page = lambda **acf: '<div data-page="' + html.escape(json.dumps({'x': [{'type': 'tender', 'slug': 's', 'link': '/fr/t/', 'title': "AMI N° 1/2026 - Etude de faisabilité d'une centrale solaire au Togo", 'acf': {'end_at': '29/12/2026', **acf}}]})) + '"></div>'
        row = africa.parse_boad(page())[0]
        self.assertEqual((row['country'], row['deadlineAt'], row['reference']), ('Togo', '2026-12-29', 'AMI N° 1/2026'))
        self.assertEqual(africa.parse_boad(page(successful_bidder='Cabinet X')), [])

    def test_boad_list_is_found_again_after_it_moves(self):
        import html, urllib.error
        page = lambda n: '<div data-page="' + html.escape(json.dumps({'x': [{'type': 'tender', 'slug': n, 'link': f'/fr/{n}/', 'title': f"AMI N° {n}/2026 - Etude de faisabilité d'une centrale solaire au Togo", 'acf': {'end_at': '29/01/2027'}}]})) + '">'
        old, new = 'https://boad.org/fr/opportunites/appels-doffre/', 'https://boad.org/fr/opportunites-contact/appels-doffres'
        site = {'https://boad.org/fr': '&quot;' + old.replace('/', '\\/') + '&quot; &quot;\\/fr\\/opportunites-contact\\/appels-doffres\\/&quot;', new + '/': page('1'), new + '?page=2': page('2')}
        def get(url):
            if url in site: return site[url]
            raise urllib.error.HTTPError(url, 404, 'Not Found', {}, None)
        rows, warning = africa.fetch_boad(old, get)
        self.assertEqual([r['reference'] for r in rows], ['AMI N° 1/2026', 'AMI N° 2/2026']); self.assertIn('page 3', warning)
        with self.assertRaises(urllib.error.HTTPError): africa.fetch_boad(old, lambda url: site[url] if url == 'https://boad.org/fr' else get('gone'))

    def test_ted_result_notices_are_dropped(self):
        item = {'form-type': 'competition', 'title-proc': {'fra': 'Assistance technique énergie solaire'}, 'place-of-performance-country-lot': ['COD'], 'deadline-receipt-tender-date-lot': ['2027-01-25+01:00'], 'publication-number': '1-2026', 'buyer-name': {'fra': ['Enabel']}}
        self.assertEqual(africa.parse_ted(json.dumps({'notices': [item]}))[0]['country'], 'DR Congo')
        self.assertEqual(africa.parse_ted(json.dumps({'notices': [{**item, 'form-type': 'result'}]})), [])


class CollectTests(unittest.TestCase):
    def only_bank(self, rows, warning=''):
        return lambda source, url, now: (rows, warning) if source == 'af-worldbank' else ([], '')

    def test_expired_notice_disappears_and_first_seen_date_is_kept(self):
        first, _ = africa.collect([], NOW, self.only_bank(bank_rows(bank())))
        later, _ = africa.collect(first, NOW + timedelta(days=9), self.only_bank(bank_rows(bank())))
        self.assertEqual(later[0]['firstDiscoveredAt'], first[0]['firstDiscoveredAt']); self.assertFalse(later[0]['newToAtlas'])
        self.assertEqual(africa.collect(later, NOW + timedelta(days=60), self.only_bank(bank_rows(bank())))[0], [])

    def test_unreachable_source_keeps_its_open_notices(self):
        first, _ = africa.collect([], NOW, self.only_bank(bank_rows(bank())))
        def broken(source, url, now): raise OSError('403')
        rows, statuses = africa.collect(first, NOW + timedelta(days=1), broken)
        self.assertEqual(len(rows), 1); self.assertFalse(any(s['ok'] for s in statuses))

    def test_notice_withdrawn_from_a_readable_source_disappears(self):
        first, _ = africa.collect([], NOW, self.only_bank(bank_rows(bank())))
        self.assertEqual(africa.collect(first, NOW + timedelta(days=1), self.only_bank([]))[0], [])


if __name__ == '__main__': unittest.main()
