import importlib.util
import json
import monitor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MODULE_PATH = ROOT / 'scripts' / 'smart_filter.py'
spec = importlib.util.spec_from_file_location('smart_filter', MODULE_PATH)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

CASES = [
    ('REJECT', {'title': "Outils informatiques", 'summary': '', 'source': 'MASEN e-Tendering'}),
    ('REJECT', {'title': "Spécifications techniques", 'summary': '', 'source': 'MASEN e-Tendering'}),
    ('REJECT', {'title': "Consultations en cours", 'summary': '0 entités publiques inscrites', 'source': 'MASEN e-Tendering'}),
    ('REJECT', {'title': "Tester la configuration de mon poste", 'summary': '', 'source': 'MASEN e-Tendering'}),
    ('REJECT', {'title': "Market Movement signal relevant to Morocco renewable-energy activity", 'summary': '', 'source': 'e-tendering@masen.ma'}),
    ('REJECT', {'title': "Tender signal relevant to Morocco renewable-energy activity", 'summary': '', 'source': 'e-tendering@masen.ma'}),
    ('KEEP', {'title': "CHEC wins turnkey EPC contract for GPM4 PV plant in Fez, including BESS", 'summary': 'Turnkey EPC contract awarded for a solar project in Fez with battery storage.', 'source': 'Green Power Morocco', 'url': 'https://example.com', 'published': '2026-08-13'}),
    ('KEEP', {'title': "ORNX Green Hydrogen selects KBR for Laâyoune green-ammonia Pre-FEED", 'summary': 'Pre-FEED selected for a large-scale green ammonia development in Laâyoune.', 'source': 'Hespress', 'url': 'https://example.com', 'published': '2026-08-16'}),
    ('KEEP', {'title': 'AMMC visa for FT GREEN POWER STORAGE I financing fund for ONEE', 'summary': 'On 3 December 2026, AMMC approved the information document for the securitisation fund. Its exclusive purpose is to finance ONEE investments secured by collateral. Total issuance is capped at MAD 1,725,020,000, with subscription from 4 to 6 January 2027.', 'source': 'AMMC', 'url': 'https://www.ammc.ma/fr/actualites/visa-du-document-dinformation-du-fonds-de-placements-collectifs-en-titrisation-ft-green', 'published': '2026-12-03'}),
]

failures = []
print('ATLAS SMART FILTER TEST')
print('=' * 72)
for expected, signal in CASES:
    result = mod.classify_signal(signal)
    decision = result.get('decision')
    ok = decision == expected
    print(f"{'PASS' if ok else 'FAIL'} | expected={expected:<6} got={decision:<6} | score={result.get('quality_score')} | {signal['title']}")
    if not ok:
        failures.append({'expected': expected, 'actual': decision, 'signal': signal, 'result': result})

print('=' * 72)
print(f'{len(CASES)-len(failures)}/{len(CASES)} cases passed')
if failures:
    print(json.dumps(failures, ensure_ascii=False, indent=2))
    raise SystemExit(1)

feed = b'''<?xml version="1.0"?><rss version="2.0"><channel><item><title>AMMC financing notice</title><link>/fr/actualites/onee-storage</link><description>Official notice about ONEE financing.</description><pubDate>Thu, 03 Dec 2026 00:00:00 +0100</pubDate></item></channel></rss>'''
original_fetch = monitor.fetch
monitor.fetch = lambda _url: feed
try:
    rows = monitor.official_rss('AMMC official news feed', 'https://www.ammc.ma/fr/feeds/actualites')
finally:
    monitor.fetch = original_fetch

assert len(rows) == 1 and rows[0][0] == 'AMMC financing notice'
assert rows[0][1] == 'https://www.ammc.ma/fr/actualites/onee-storage'
assert rows[0][2] == 'Official notice about ONEE financing.'
assert rows[0][4:] == ('AMMC official news feed', 'official')
print('PASS | AMMC official RSS feed records parse with publisher, permalink, snippet and date')

