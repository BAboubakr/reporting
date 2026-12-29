"""Consultancy tenders for Morocco on TED, the EU procurement register (GIZ, Expertise France, EU delegations...).

Donor agencies publish here rather than on the Moroccan portal, so without it the Atlas only learns
of their tenders from the press, without a deadline or an official link.
"""
from __future__ import annotations
import json, re
from datetime import datetime, timezone

from africa_tenders import ENERGY, SERVICE, countries_in, fold, iso_day
from rfp_radar import clean

API = 'https://api.ted.europa.eu/v3/notices/search'
FIELDS = ['publication-number', 'procedure-identifier', 'title-proc', 'description-proc', 'buyer-name', 'form-type', 'contract-nature', 'publication-date',
          'place-of-performance-country-lot', 'deadline-receipt-tender-date-lot', 'deadline-receipt-tender-time-lot',
          'deadline-receipt-request-date-lot', 'deadline-receipt-request-time-lot']
PAYLOAD = {'query': 'place-of-performance IN (MAR) AND form-type=competition SORT BY publication-date DESC', 'fields': FIELDS, 'limit': 250, 'scope': 'ACTIVE'}

CLIMATE = re.compile(r"\b(decarboni[sz]\w*|decarbonation|low[- ]carbon|bas[- ]carbone|carbon (?:markets?|credits?|border)|marches? (?:du )?carbone|credits? carbone|cbam|macf)\b")
ADVICE = re.compile(r"\b(helpdesk|advi[sc]\w+|expertise|appui (?:a|au|aux)|conseils?|beratung\w*)\b")
# Services that need no engineer, whatever the building or event is about.
ROUTINE = re.compile(r"\b(maintenance|entretien|nettoyage|cleaning|gardiennage|security guards?|catering|travel|voyages?|traduction|translation|interpret\w+|insurance|assurances?)\b")
MOROCCO = re.compile(r"\b(morocco|moroccan|maroc|marocaine?s?|marokko|marruecos|marocco)\b")


def text_of(value):
    if isinstance(value, dict): value = value.get('eng') or value.get('fra') or next(iter(value.values()), '')
    if isinstance(value, list): value = value[0] if value else ''
    return clean(value) if isinstance(value, str) else ''


def listed(value):
    return value if isinstance(value, list) else [value] if value else []


def deadlines(item, stage):
    """Closing moments of one stage, as (moment, has_time). A lot without a time stays a date."""
    days, times = listed(item.get(f'deadline-receipt-{stage}-date-lot')), listed(item.get(f'deadline-receipt-{stage}-time-lot'))
    out = []
    for i, raw in enumerate(days):
        day = iso_day(raw)
        if not day: continue
        match = re.match(r'(\d{2}:\d{2})(?::\d{2})?(?:\.\d+)?(Z|[+-]\d{2}:\d{2})', str(times[i])) if len(times) == len(days) else None
        if match: out.append((datetime.fromisoformat(f"{day}T{match.group(1)}:00{match.group(2).replace('Z', '+00:00')}"), True))
        else: out.append((datetime.fromisoformat(f'{day}T23:59:59+00:00'), False))
    return sorted(out)


def relevant(title, description):
    """An advisory mission on energy or decarbonisation. The title decides; a vague title needs a description that is plainly about it."""
    head, body = fold(title), fold(description)
    if ROUTINE.search(head): return False
    topics = lambda text: {m.group(0) for pattern in (ENERGY, CLIMATE) for m in pattern.finditer(text)}
    if not topics(head) and len(topics(body)) < 3: return False
    return bool(SERVICE.search(head) or ADVICE.search(head) or SERVICE.search(body) or ADVICE.search(body))


def in_morocco(item, title, description):
    codes = set(listed(item.get('place-of-performance-country-lot')))
    named = MOROCCO.search(fold(title))
    if 'MAR' not in codes: return False
    if countries_in(title) and not named: return False  # a study in another country, filed under Morocco by mistake
    return len(codes) <= 3 or bool(named or MOROCCO.search(fold(description)))


def parse(body, now=None):
    now = now or datetime.now(timezone.utc)
    data = json.loads(body or '{}')
    if not isinstance(data.get('notices'), list): raise ValueError('TED answered without a notice list')
    out, seen = [], set()
    for item in data['notices']:  # newest first: a corrected notice replaces the one it corrects
        number, title, description = clean(item.get('publication-number') or ''), text_of(item.get('title-proc')), text_of(item.get('description-proc'))
        procedure = clean(item.get('procedure-identifier') or '') or number
        if not number or not title or item.get('form-type') != 'competition' or procedure in seen: continue
        seen.add(procedure)
        if 'services' not in listed(item.get('contract-nature')) or not in_morocco(item, title, description) or not relevant(title, description): continue
        stage = 'request' if item.get('deadline-receipt-request-date-lot') else 'tender'
        ahead = [d for d in deadlines(item, stage) if d[0] > now]
        if not ahead: continue
        due, timed = ahead[0]
        buyer = text_of(item.get('buyer-name'))
        own = re.match(r'(\d{6,})\s*[-–:]\s*(?=\S)', title)  # GIZ puts its own file number in front of the title
        if own: title = title[own.end():]
        url = f'https://ted.europa.eu/en/notice/-/detail/{number}'
        out.append({
            'sourceId': 'ted', 'sourceName': 'TED · EU procurement register', 'sourceUrl': url, 'officialUrl': url, 'secondarySources': [],
            'title': title, 'scope': description[:1200] or title, 'authority': buyer, 'projectId': procedure,
            'reference': f'TED {number}' + (f' · buyer ref. {own.group(1)}' if own else ''),
            'procurementType': 'Consultancy services · ' + ('request to participate, then offer' if stage == 'request' else 'offer'),
            'publishedAt': iso_day(item.get('publication-date')), 'deadlineAt': due.isoformat() if timed else due.date().isoformat(),
            'deadlineTime': due.strftime('%H:%M ') + re.sub(r"([+-])0?(\d+):00$", r"\1\2", due.tzname()) if timed else '', 'geographicScope': 'Morocco (TED place of performance)', 'contractValue': None,
            'eligibilityCriteria': 'Not summarised here: read the selection criteria in the TED notice and the procurement documents.',
            'rawListing': f'{title}. {description}'[:12000], 'evidence': f'TED notice {number}: {title}. Buyer: {buyer}.', 'noticeType': 'formal tender', 'publicationStatus': 'Open',
            'competitionScope': 'Published EU-wide; confirm who may apply in the notice.',
        })
    return out
