"""Open public tenders from French-speaking African countries (Morocco has its own radar).

Only notices with a published deadline that has not passed are kept. Only consultancy and engineering scopes are kept:
works and supply contracts are dropped, and so are awards, plans, notices without a date and staff recruitment.
"""
from __future__ import annotations
import hashlib, html, json, re, time, unicodedata, urllib.error, urllib.parse, urllib.request
from datetime import datetime, timezone

from rfp_radar import ListingParser, USER_AGENT, clean, procurement_status

REGION = 'africa-fr'
TIMEOUT = 45

# Display name -> (World Bank country name, ISO3 code used by TED, pattern on accent-free lowercase text)
COUNTRIES = {
    'Algeria': ('Algeria', 'DZA', r'alger(?:ia|ie)\w*'),
    'Benin': ('Benin', 'BEN', r'benin(?! city)\w*'),
    'Burkina Faso': ('Burkina Faso', 'BFA', r'burkina\w*'),
    'Burundi': ('Burundi', 'BDI', r'burundi\w*'),
    'Cameroon': ('Cameroon', 'CMR', r'camero(?:on|un)\w*'),
    'Central African Republic': ('Central African Republic', 'CAF', r'central african republic|republique centrafricaine|centrafrique'),
    'Chad': ('Chad', 'TCD', r'chad|tchad\w*'),
    'Comoros': ('Comoros', 'COM', r'comor(?:os|es)'),
    'DR Congo': ('Congo, Democratic Republic of', 'COD', r'democratic republic of (?:the )?congo|republique democratique du congo|rdc|drc|dr congo|kinshasa'),
    'Congo': ('Congo, Republic of', 'COG', r'(?<!democratic )republic of (?:the )?congo|republique du congo|congo[- ]brazzaville|brazzaville'),
    "Côte d'Ivoire": ("Cote d'Ivoire", 'CIV', r"cote d'ivoire|ivory coast"),
    'Djibouti': ('Djibouti', 'DJI', r'djibouti\w*'),
    'Gabon': ('Gabon', 'GAB', r'gabon\w*'),
    'Guinea': ('Guinea', 'GIN', r'(?<!equatorial )(?:guinea|guinee)(?![- ](?:bissau|equatoriale))'),
    'Madagascar': ('Madagascar', 'MDG', r'madagascar'),
    'Mali': ('Mali', 'MLI', r'mali'),
    'Mauritania': ('Mauritania', 'MRT', r'mauritan(?:ia|ie)\w*'),
    'Niger': ('Niger', 'NER', r'niger'),
    'Rwanda': ('Rwanda', 'RWA', r'rwanda\w*'),
    'Senegal': ('Senegal', 'SEN', r'senegal\w*'),
    'Togo': ('Togo', 'TGO', r'togo\w*'),
    'Tunisia': ('Tunisia', 'TUN', r'tunis(?:ia|ie)\w*'),
}
OTHER_COUNTRY = re.compile(r'\b(?:gambia|gambie|ghana|nigeria|liberia|sierra leone|guinea[- ]bissau|guinee[- ]bissau|cabo verde|cape verde|cap[- ]vert|ethiopia|kenya|uganda|tanzania|mozambique|malawi|zambia|zimbabwe|south sudan|somalia|angola|botswana|lesotho|namibia|eswatini|comesa|sudan)\b')
WORLD_BANK_REGIONS = ('Western and Central Africa', 'Eastern and Southern Africa')

SOURCES = [
    {'id': 'af-worldbank', 'name': 'World Bank · French-speaking Africa', 'url': 'https://projects.worldbank.org/en/projects-operations/procurement'},
    {'id': 'af-ebrd', 'name': 'EBRD e-Procurement · French-speaking Africa', 'url': 'https://ecepp.ebrd.com/delta/noticeSearchResults.html?eCeP+=&locale=en'},
    {'id': 'af-ted', 'name': 'EU tenders (TED) · French-speaking Africa', 'url': 'https://ted.europa.eu/en/'},
    {'id': 'af-boad', 'name': 'BOAD · West African Development Bank', 'url': 'https://boad.org/fr/opportunites-contact/appels-doffres/'},
    {'id': 'af-wapp', 'name': 'WAPP / EEEOA · West African Power Pool', 'url': 'https://www.ecowapp.org/fr/tenders'},
    {'id': 'af-senelec', 'name': 'Senelec · Senegal', 'url': 'https://www.senelec.sn/marches/passation/?tab=appels'},
    {'id': 'af-sbee', 'name': 'SBEE · Benin', 'url': 'https://marches-publics.sbee.bj/'},
    {'id': 'af-ci', 'name': "Marchés publics · Côte d'Ivoire", 'url': 'https://www.marchespublics.ci/appel_offre'},
]
# Useful portals that are not read automatically. Shown in Atlas as links to open by hand.
MANUAL_SOURCES = [
    {'name': 'consult.africa · consultancy tenders in French', 'url': 'https://consult.africa/offres/', 'reason': 'Site terms forbid automated reading without written permission'},
    {'name': 'African Development Bank · project procurement', 'url': 'https://www.afdb.org/en/projects-and-operations/procurement', 'reason': 'Blocks automated reading'},
    {'name': 'AFD · dgMarket', 'url': 'https://afd.dgmarket.com', 'reason': 'Needs a browser session'},
    {'name': 'GTAI · KfW and German-financed tenders', 'url': 'https://www.gtai.de/en/trade/tenders', 'reason': 'List is built in the browser'},
    {'name': 'UNDP procurement notices', 'url': 'https://procurement-notices.undp.org/', 'reason': 'Site rules forbid automated reading'},
    {'name': 'Islamic Development Bank · tenders', 'url': 'https://www.isdb.org/project-procurement/tenders', 'reason': 'Public list showed only closed notices when checked'},
    {'name': 'Senegal · AchatsPublics', 'url': 'https://www.achatspublics.sn/consultations/tenders', 'reason': 'Not automated yet'},
    {'name': 'Cameroon · ARMP', 'url': 'https://www.armp.cm', 'reason': 'Not automated yet'},
    {'name': 'Benin · national portal', 'url': 'https://www.marches-publics.bj/appels-doffres', 'reason': 'List is built in the browser'},
    {'name': 'DR Congo · ARMP', 'url': 'https://marche.armp-rdc.cd/categorie-poste/avis-a-manifestations-dinterets/', 'reason': 'Not automated yet'},
    {'name': 'Mauritania · ARMP', 'url': 'https://www.armp.mr/avis', 'reason': 'Not automated yet'},
    {'name': 'Tunisia · marchés publics', 'url': 'https://www.marchespublics.gov.tn/fr/appels-doffres', 'reason': 'Not automated yet'},
]

# All patterns below run on accent-free lowercase text.
ENERGY = re.compile(r"\b(electri\w*|energ\w+|solaires?|solar|photovolt\w*|pv|eolien\w*|wind (?:farm|power|energy)|hydro-?electri\w*|hydropower|hydrogene?|\d+ ?kv|\d+ ?mwc?|substations?|postes? sources?|bess|battery energy storage|stockage d'energie|mini-?(?:reseaux?|grids?)|transmission lines?|lignes? (?:ht|hta|htb|mt|haute tension)|power (?:system|plant|sector|grid|pool)\w*|centrales? (?:thermiques?|a gaz)|pylones|dessalement|desalination)\b")
SERVICE = re.compile(r"\b(etudes?|study|studies|consult\w*|assistance technique|technical assistance|assistance a (?:la )?maitrise|supervision|controle et (?:la )?surveillance|surveillance|ingenieurs?[- ]conseils?|ingenieur du maitre d'ouvrage|owner'?s engineer|maitrise d'oeuvre|faisabilite|feasibility|advisory|schema directeur|master ?plan|bureau d'etudes|cabinet|firme|eies|esia|impact assessment|resettlement|reinstallation|audit|evaluation)\b")
FLAGSHIP = re.compile(r"\b(owner'?s engineer|ingenieur du maitre d'ouvrage|ingenieurs?[- ]conseils?|supervision|controle|surveillance|piu support|faisabilite|feasibility|avant-projet|schema directeur|master ?plan|stabilite|protections?|assistance technique|technical assistance|transaction advis\w+|lender'?s)\b")
# Design-and-build wording: a contractor's job even when the title also mentions studies.
TURNKEY = re.compile(r"\b(epc|turnkey|cles? en mains?|(?:fourniture|supply|construction|realisation)\b.{0,40}\b(?:et|and|,) ?(?:la |l')?(?:installation|pose|montage|mise en service|commissioning))\b")
OVERSIGHT = re.compile(r"\b(supervision|surveillance|controle|owner'?s engineer|ingenieurs?[- ]conseils?|ingenieur du maitre d'ouvrage|maitrise d'oeuvre|assistance|consult\w*)\b")
STAFF = re.compile(r"\b(comptables?|accountant|coordonnat(?:eur|rice)|coordinat(?:or|rice)|specialists?|specialistes?|stagiaires?|interns?|assistante?s? (?:de|du|administrati\w+|comptable)|secretaires?|chauffeurs?|consultante?s? individuel\w*|individual consultants?|expert non-resident|responsables?|charge\(?e?\)? (?:de|d')(?: la)? (?:passation|suivi|communication|projet)|passation des marches \d|project officer|gestionnaires?|chef(?:fe)? de projet)\b")
IRRELEVANT = re.compile(r"\b(mobiliers?|vehicules?|roulants?|informatiques?|impression|imprimantes?|gardiennage|nettoyage|outillages?|assurances?|carburants?|pneus|sensibilisation|datacenter|telecoms?|licences?|herbier|routes?|pistes?|identification|gbv|vbg|audit (?:financier|comptable)|financial audit|plan (?:de passation|d'approvisionnement)|repertoire des fournisseurs|uniformes?|bureautique|fournitures de bureau|hydrometri\w*|hydrometeorolog\w*|meteorolog\w*)\b")
NOT_A_CALL = re.compile(r"\b(attribution|resultats?|award\w*|annulation|annule\w*|cancel\w*|infructueux|avis general|general procurement notice|plan de passation|plan d'approvisionnement|pv d'ouverture)\b")
MONTHS = {m: i for i, m in enumerate(('jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'), 1)}


def fold(value):
    text = clean(str(value or '')).replace('’', "'").replace('‘', "'").replace('œ', 'oe').replace('Œ', 'OE')
    text = unicodedata.normalize('NFD', text)
    return re.sub(r'\s+', ' ', ''.join(c for c in text if not unicodedata.combining(c))).lower()


def iso_day(value):
    """First date in a string as YYYY-MM-DD: ISO, 31/12/2026, 31-12-2026 or 31-Dec-2026."""
    text = str(value or '')
    match = re.search(r'\b(\d{4})-(\d{2})-(\d{2})', text)
    if match:
        parts = tuple(map(int, match.groups()))
    else:
        match = re.search(r'\b(\d{1,2})[/-](\d{1,2}|[A-Za-z]{3})[/-](\d{4})\b', text)
        if not match: return None
        month = match.group(2)
        month = int(month) if month.isdigit() else MONTHS.get(month.lower(), 0)
        parts = (int(match.group(3)), month, int(match.group(1)))
    try: return datetime(*parts).strftime('%Y-%m-%d')
    except ValueError: return None


def countries_in(text):
    folded = fold(text)
    return [name for name, (_, _, pattern) in COUNTRIES.items() if re.search(r'\b(?:' + pattern + r')\b', folded)]


def assess(title, context='', official_type=''):
    """Return the Fichtner screening result, or None when the notice is not worth showing."""
    heading, kind, around = fold(title), fold(official_type), fold(context)
    if NOT_A_CALL.search(heading) or NOT_A_CALL.search(kind) or STAFF.search(heading) or IRRELEVANT.search(heading): return None
    in_title = list(dict.fromkeys(m.group(0) for m in ENERGY.finditer(heading)))
    service = SERVICE.search(heading)
    # "Request for proposals" is also used for design-and-build contracts, so it proves nothing by itself.
    advisory_type = re.search(r"expressions? of interest|manifestations? d'interet|consultancy|prestations? intellectuelles?", kind)
    works_type = re.search(r'invitation for bids|\bworks\b|travaux|fournitures?|supplies|\bgoods\b', kind)
    turnkey = TURNKEY.search(heading); oversight = OVERSIGHT.search(heading)
    if turnkey and not (oversight and oversight.start() < turnkey.start()): return None
    consultancy = bool(advisory_type or (service and not works_type and not re.match(r'(?:travaux|fourniture|acquisition|construction|supply)\b', heading)))
    if not consultancy: return None
    if not in_title and not ENERGY.search(around): return None
    flagship = FLAGSHIP.search(heading)
    score = min(95, 50 + (15 if in_title else 0) + (20 if flagship else 0) + (10 if len(in_title) > 1 else 0))
    if re.search(r"\b(?:formation|mentorat|training|capacity building)\b", heading): score = min(score, 65)
    evidence = ', '.join(filter(None, [flagship.group(0) if flagship else (service.group(0) if service else ''), *in_title[:3]]))
    reason = 'Consultancy or engineering scope on an energy project' + (f' (notice mentions: {evidence}).' if evidence else '.')
    return {'fitScore': score, 'fit': 'Strong potential fit' if score >= 80 else 'Possible fit — review required', 'audience': 'consultant',
            'fitReasons': [reason], 'risks': ['Check the official dossier for eligibility, references and the exact closing time.']}


def make(source_id, title, country, deadline, url, *, authority='', reference='', kind='', published=None, time_text='', scope='', context=''):
    title = clean(title)
    result = assess(title, ' '.join((context, scope)), kind)
    if not result or not country or not deadline or not str(url).startswith('http'): return None
    key = f'{source_id}|{fold(reference)}|{fold(title)}'
    return {'id': 'rfp-af-' + hashlib.sha256(key.encode()).hexdigest()[:16], 'region': REGION, 'country': country, 'sourceId': source_id,
            'sourceName': next(s['name'] for s in SOURCES if s['id'] == source_id), 'sourceUrl': url, 'officialUrl': url, 'title': title, 'scope': clean(scope)[:500],
            'authority': clean(authority), 'reference': clean(reference), 'procurementType': clean(kind), 'publishedAt': published, 'deadlineAt': deadline,
            'deadlineTime': clean(time_text), 'geographicScope': country, 'noticeType': 'formal tender', **result}


def only(items): return [item for item in items if item]


def parse_world_bank(body):
    rows = json.loads(body or '{}').get('procnotices') or []
    if isinstance(rows, dict): rows = list(rows.values())
    by_bank_name = {bank: name for name, (bank, _, _) in COUNTRIES.items()}
    out = []
    for item in rows:
        kind = clean(item.get('notice_type') or '')
        if not re.search(r'request for (?:expressions? of interest|proposals?|bids?)|invitation for (?:bids?|tenders?)|prequalification', kind, re.I): continue
        if fold(item.get('notice_status') or 'published') not in ('published', 'active'): continue
        if 'individual' in fold(item.get('procurement_method_name')): continue
        title = clean(item.get('bid_description') or ''); project = clean(item.get('project_name') or '')
        country = by_bank_name.get(clean(item.get('project_ctry_name') or ''))
        if not country:
            # Regional project: rely on the country named in the title, then on the buyer's country.
            found = countries_in(title)
            if not found and OTHER_COUNTRY.search(fold(title)): continue
            country = found[0] if found else by_bank_name.get(clean(item.get('contact_ctry_name') or ''))
            if not country: continue
        notice_id = clean(str(item.get('id') or ''))
        out.append(make('af-worldbank', title, country, iso_day(item.get('submission_deadline_date')),
                        f'https://projects.worldbank.org/en/projects-operations/procurement-detail/{urllib.parse.quote(notice_id)}',
                        authority=item.get('contact_organization') or 'World Bank-financed project', reference=item.get('bid_reference_no') or notice_id, kind=kind,
                        published=iso_day(item.get('noticedate')), time_text=item.get('submission_deadline_time') or '', scope=project))
    return only(out)


def parse_ebrd(body):
    parser = ListingParser(); parser.feed(body or ''); out = []
    for row in parser.rows:
        cells = row.get('cells', [])
        if len(cells) < 10 or fold(cells[5]) != 'open': continue
        fields = [clean(x) for x in html.unescape(cells[-1]).strip('[] ').split(',')]
        country = next((name for field in fields[:4] for name in COUNTRIES if fold(field) == fold(name)), None)
        link = next((x['href'] for x in row['links'] if 'displaynoticeid=' in x['href'].lower()), None)
        if not country or not link: continue
        category = next((x for x in fields if x in ('Consultancy', 'Works', 'Goods', 'Supply and Installation', 'Services')), '')
        due = re.search(r'\d{2}:\d{2}', cells[4])
        out.append(make('af-ebrd', html.unescape(cells[2] or cells[0]), country, iso_day(cells[4]), urllib.parse.urljoin('https://ecepp.ebrd.com/delta/', link),
                        authority=fields[-3] if len(fields) > 5 else '', reference=urllib.parse.parse_qs(urllib.parse.urlsplit(link).query).get('displayNoticeId', [''])[0],
                        kind=' · '.join(filter(None, [category, clean(cells[1])])), published=iso_day(cells[3]), time_text=f'{due.group(0)} UK time' if due else '',
                        scope=fields[0], context=' '.join(fields[-3:])))
    return only(out)


def parse_ted(body):
    def text(value):
        if isinstance(value, dict): value = value.get('fra') or value.get('eng') or next(iter(value.values()), '')
        return text(value[0]) if isinstance(value, list) and value else (value if isinstance(value, str) else '')
    by_code = {iso: name for name, (_, iso, _) in COUNTRIES.items()}; out = []
    for item in json.loads(body or '{}').get('notices') or []:
        if item.get('form-type') != 'competition': continue
        names = [by_code[c] for c in dict.fromkeys(item.get('place-of-performance-country-lot') or []) if c in by_code]
        days = sorted(filter(None, map(iso_day, (item.get('deadline-receipt-tender-date-lot') or []) + (item.get('deadline-receipt-request-date-lot') or []))))
        number = clean(item.get('publication-number') or '')
        if not names or not days or not number: continue
        nature = item.get('contract-nature') or []
        out.append(make('af-ted', text(item.get('title-proc')), names[0] if len(names) == 1 else 'Regional', days[-1], f'https://ted.europa.eu/en/notice/-/detail/{number}',
                        authority=text(item.get('buyer-name')), reference=number, kind=' · '.join(dict.fromkeys([nature] if isinstance(nature, str) else nature)),
                        published=iso_day(item.get('publication-date')), scope=', '.join(names)))
    return only(out)


def parse_boad(body):
    match = re.search(r'data-page="([^"]+)"', body or '')
    if not match: raise ValueError('BOAD page data not found')
    found = {}
    def walk(node):
        if isinstance(node, dict):
            if node.get('type') == 'tender' and isinstance(node.get('acf'), dict): found[node.get('slug')] = node
            for value in node.values(): walk(value)
        elif isinstance(node, list):
            for value in node: walk(value)
    walk(json.loads(html.unescape(match.group(1)))); out = []
    for node in found.values():
        acf = node['acf']; title = clean(html.unescape(node.get('title') or '')); deadline = iso_day(acf.get('end_at'))
        if acf.get('successful_bidder') or not deadline: continue
        ref = re.match(r'((?:AMI|AOOI|AOI|AAOI|DP)\s*N?°?\s*[\w./-]+)\s*-\s*(.+)', title)
        summary = clean(html.unescape(str((acf.get('presentation') or {}).get('text') or '')))
        named = countries_in(title) or countries_in(summary)
        out.append(make('af-boad', ref.group(2) if ref else title, named[0] if len(named) == 1 else 'Regional', deadline, urllib.parse.urljoin('https://boad.org/', node.get('link') or ''),
                        authority='BOAD-financed project', reference=ref.group(1) if ref else '', kind="Avis à manifestation d'intérêt" if title.upper().startswith('AMI') else "Avis d'appel d'offres",
                        published=iso_day(acf.get('start_at')), scope=summary[:400]))
    return only(out)


def parse_wapp(body):
    out = []
    for block in re.split(r'<div class="views-row ', body or '')[1:]:
        link = re.search(r'<h2 class="title">.*?<a href="([^"]+)"[^>]*>(.*?)</a>', block, re.S)
        start = re.search(r'content="(\d{4}-\d{2}-\d{2})[^"]*"[^>]*class="date-display-start"|class="date-display-start"[^>]*content="(\d{4}-\d{2}-\d{2})', block)
        end = re.search(r'content="(\d{4}-\d{2}-\d{2})[^"]*"[^>]*class="date-display-end"|class="date-display-end"[^>]*content="(\d{4}-\d{2}-\d{2})', block)
        if not link or not end: continue
        ref = re.search(r'<span>Ref\.</span>\s*<span>(.*?)</span>', block, re.S)
        # The pool's own mandates concern the regional power system even when the title does not say so.
        out.append(make('af-wapp', html.unescape(link.group(2)), 'Regional', end.group(1) or end.group(2), urllib.parse.urljoin('https://www.ecowapp.org/', link.group(1)),
                        authority='WAPP / EEEOA', reference=ref.group(1) if ref else '', published=(start.group(1) or start.group(2)) if start else None, context='power system'))
    return only(out)


def parse_senelec(body):
    parser = ListingParser(); parser.feed(body or ''); out = {}
    for row in parser.rows:
        cells = row.get('cells', [])
        if len(cells) < 5 or not iso_day(cells[3]) or not row['links']: continue
        item = make('af-senelec', cells[1], 'Senegal', iso_day(cells[3]), urllib.parse.urljoin('https://www.senelec.sn/', row['links'][0]['href']), authority='Senelec', reference=cells[0], kind=cells[2])
        # A postponed tender is listed again with its new date: keep the latest one.
        if item and (item['id'] not in out or item['deadlineAt'] > out[item['id']]['deadlineAt']): out[item['id']] = item
    return list(out.values())


def parse_sbee(body):
    out = []
    for block in re.split(r'<div class="blog-item-wrapper', re.sub(r'<!--.*?-->', '', body or '', flags=re.S))[1:]:
        title = re.search(r'<h3>(.*?)</h3>', block, re.S); text = clean(block)
        deadline = re.search(r'Date limite de dépôt\s+(\d{2}-\d{2}-\d{4})(?:\s+(\d{2}:\d{2}))?', text)
        link = re.search(r'href="(https://marches-publics\.sbee\.bj/uploads/[^"]+)"', block)
        if not title or not deadline: continue
        kind = re.search(r'Type de marché\s+(.+?)\s+Nombre de lots', text); ref = re.search(r'\b(?:DAOI?|AMI|DRP|DP|DC)\s*n°\s*[^\s]+', text)
        published = re.search(r'Date de publication\s+(\d{2}-\d{2}-\d{4})', text)
        out.append(make('af-sbee', html.unescape(title.group(1)), 'Benin', iso_day(deadline.group(1)),
                        urllib.parse.quote(html.unescape(link.group(1)), safe=':/%') if link else 'https://marches-publics.sbee.bj/',
                        authority='SBEE', reference=ref.group(0) if ref else '', kind=kind.group(1) if kind else '',
                        published=iso_day(published.group(1)) if published else None, time_text=deadline.group(2) or ''))
    return only(out)


def parse_ci(body):
    parser = ListingParser(); parser.feed(body or '')
    # The portal has no public page per notice, so each row links to the official list; the reference finds it there.
    return only(make('af-ci', c[2], "Côte d'Ivoire", iso_day(c[5]), 'https://www.marchespublics.ci/appel_offre', authority=c[3], reference=c[0], kind=c[1], published=iso_day(c[4]))
                for c in (row.get('cells', []) for row in parser.rows) if len(c) >= 6)


PARSERS = {'af-ebrd': parse_ebrd, 'af-boad': parse_boad, 'af-wapp': parse_wapp, 'af-senelec': parse_senelec, 'af-sbee': parse_sbee, 'af-ci': parse_ci}


def download(url, payload=None):
    headers = {'User-Agent': USER_AGENT, 'Accept': 'application/json,text/html,application/xhtml+xml'}
    if payload is not None: headers['Content-Type'] = 'application/json'
    request = urllib.request.Request(url, headers=headers, data=json.dumps(payload).encode() if payload is not None else None)
    with urllib.request.urlopen(request, timeout=TIMEOUT) as response:
        return response.read().decode(response.headers.get_content_charset() or 'utf-8', 'replace')


def boad_addresses(home):
    """Tender list addresses in the BOAD site menu, for when the list has moved."""
    text = html.unescape(home or '').replace('\\/', '/')
    found = re.findall(r'"((?:https://(?:www\.)?boad\.org)?/fr/[\w/-]*appels-doffres?/?)"', text)
    return list(dict.fromkeys(urllib.parse.urljoin('https://boad.org/', path) for path in found))


def fetch_boad(url, get):
    """The three latest list pages (about 48 notices). If the list has moved, follow the site menu to its new address."""
    try: first = get(url)
    except urllib.error.HTTPError as exc:
        if exc.code != 404: raise
        for address in boad_addresses(get('https://boad.org/fr')):
            if address.rstrip('/') == url.rstrip('/'): continue
            try: first, url = get(address), address; break
            except urllib.error.HTTPError: continue
        else: raise
    rows, failed = parse_boad(first), []
    for page in (2, 3):
        try: rows += parse_boad(get(f"{url.rstrip('/')}?page={page}"))
        except Exception: failed.append(str(page))
    return rows, f"List page {' and '.join(failed)} not read. Earlier notices kept." if failed else ''


def fetch_rows(source_id, url, now):
    """Return (rows, warning). Raises when the source gave nothing usable."""
    if source_id == 'af-worldbank':
        rows, failed = [], []
        names = [bank for bank, _, _ in COUNTRIES.values()] + list(WORLD_BANK_REGIONS)
        for name in names:
            query = urllib.parse.urlencode({'format': 'json', 'rows': 200, 'project_ctry_name': name, 'deadline_strdate': now.strftime('%Y-%m-%d')})
            try: rows += parse_world_bank(download('https://search.worldbank.org/api/v2/procnotices?' + query))
            except Exception: failed.append(name)
            time.sleep(0.5)
        if len(failed) == len(names): raise RuntimeError('World Bank API gave no answer')
        return rows, f"No answer for: {', '.join(failed)}. Earlier notices kept." if failed else ''
    if source_id == 'af-ted':
        codes = ' '.join(iso for _, iso, _ in COUNTRIES.values())
        fields = ['publication-number', 'title-proc', 'buyer-name', 'deadline-receipt-tender-date-lot', 'deadline-receipt-request-date-lot', 'place-of-performance-country-lot', 'form-type', 'publication-date', 'contract-nature']
        payload = {'query': f'place-of-performance IN ({codes}) AND form-type=competition SORT BY publication-date DESC', 'fields': fields, 'limit': 250, 'scope': 'ACTIVE'}
        return parse_ted(download('https://api.ted.europa.eu/v3/notices/search', payload)), ''
    if source_id == 'af-boad': return fetch_boad(url, download)
    return PARSERS[source_id](download(url)), ''


def merge(previous, fresh, incomplete, now):
    """Open notices only; keep the first-seen date, and keep old rows of a source that could not be read."""
    old = {item['id']: item for item in previous if item.get('region') == REGION}; kept = {}; seen = set()
    carried = [item for item in old.values() if item.get('sourceId') in incomplete and item.get('fitScore', 0) >= 50]  # below 50: works contracts listed before December 2026
    for item in [*fresh, *carried]:
        item = dict(item); item['status'] = procurement_status(item, now)
        twin = (item['country'], fold(item['title']), item['deadlineAt'])
        if item['status'] not in ('open', 'closing soon') or item['id'] in kept or twin in seen: continue
        item['firstDiscoveredAt'] = old.get(item['id'], {}).get('firstDiscoveredAt') or now.isoformat()
        item['newToAtlas'] = (now - datetime.fromisoformat(item['firstDiscoveredAt'])).total_seconds() < 7 * 86400
        seen.add(twin); kept[item['id']] = item
    return sorted(kept.values(), key=lambda n: (n['deadlineAt'], -n['fitScore']))


def collect(previous, now=None, fetcher=fetch_rows):
    now = now or datetime.now(timezone.utc); fresh, statuses, incomplete = [], [], set()
    for source in SOURCES:
        status = {**source, 'region': REGION, 'checkedAt': now.isoformat(), 'ok': False, 'noticesParsed': 0, 'message': ''}
        try:
            rows, warning = fetcher(source['id'], source['url'], now)
            fresh += rows
            if warning: incomplete.add(source['id'])
            status.update(ok=True, message=warning or 'Read successfully; only relevant notices with a future deadline are kept.')
        except Exception as exc:
            incomplete.add(source['id']); status['message'] = f'Fetch or parse failed: {type(exc).__name__}: {exc}. Earlier open notices kept.'
        statuses.append(status)
    rows = merge(previous, fresh, incomplete, now)
    for status in statuses: status['noticesParsed'] = sum(row['sourceId'] == status['id'] for row in rows)
    return rows, statuses


DEFINITION = ('Published tenders in French-speaking Africa whose stated deadline has not passed, limited to energy consultancy and engineering '
              'scopes. Works and supply contracts, awards, plans, cancelled notices, staff recruitment and notices without a deadline are left out.')


def refresh(previous=None, now=None, fetcher=fetch_rows):
    """Build the `africa` section of data/rfp-opportunities.json from the previous one."""
    now = now or datetime.now(timezone.utc)
    rows, statuses = collect((previous or {}).get('opportunities', []), now, fetcher)
    print(f"Africa tenders: read {sum(s['ok'] for s in statuses)}/{len(statuses)} sources; {len(rows)} open relevant notices.")
    for status in statuses:
        if not status['ok']: print(f"  {status['id']}: {status['message']}")
    return {'generatedAt': now.isoformat(), 'definition': DEFINITION, 'opportunities': rows, 'sources': statuses, 'manualSources': MANUAL_SOURCES}
