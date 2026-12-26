import hashlib, html, json, re, urllib.parse, urllib.request, unicodedata, xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from pathlib import Path
from smart_filter import classify, heuristic

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / 'data'
LOOKBACK_DAYS = 30
MAX_ITEMS = 120
TIMEOUT = 20

COMPETITORS = ['AFRY','Artelia','Tractebel','Mott MacDonald','WSP','Worley','Egis','ILF Consulting Engineers','DNV','NOVEC','INGEMA','JESA','RINA','setec',"Compagnie d'Aménagement Agricole et de Développement Industriel",'Conseil Ingénierie et Développement','COBA Consultores','Dornier Group','Suntrace','GOPA','OCA Global','Ayesa','Offshore Wind Consultants','Phénixa','RTE International','Nippon Koei']
MARKET_QUERIES = ['Morocco renewable energy solar PV BESS battery wind hydrogen grid tender','Morocco MASEN renewable tender project','Morocco ONEE grid transmission renewable tender','Morocco ANRE electricity regulation renewable','Morocco green hydrogen ammonia PtX investment','Morocco renewable energy manufacturing investment']
DFI_QUERIES = [
    'AfDB Morocco energy renewable consultant procurement project',
    'KfW Morocco renewable energy consultant tender climate',
    'AFD Maroc énergie renouvelable appel offres consultant',
    'EIB Morocco energy technical assistance consultant procurement',
    'World Bank Morocco energy consultant procurement renewable',
    'IsDB Morocco energy consultant procurement ONEE renewable',
    'EBRD Morocco energy consultant procurement renewable',
    'EU Global Gateway Morocco energy technical assistance consultant',
    'GIZ Morocco energy transition technical assistance consultant'
]
COMPETITOR_QUERIES = [f'{c} Morocco renewable energy' for c in COMPETITORS]
TARGETED_QUERIES = [
    'Morocco UNIDO battery circularity tender advisory services Green Forward Industry',
    'site:linkedin.com/posts Green Forward Industry Morocco battery circular economy tender',
    'site:unido.org "7000008930" Morocco battery circularity',
    'site:lematin.ma economie MASEN solaire photovoltaïque appel offres',
    'site:lematin.ma MASEN campagne mesure solaire sites',
    'site:medias24.com MASEN solaire photovoltaïque appel offres',
    'site:telquel.ma MASEN énergie solaire appel offres',
    'site:ledesk.ma MASEN solaire appel offres',
    'site:africaintelligence.com Morocco MASEN solar tender',
    'site:onee.ma solaire appel offres renouvelable',
    'site:etendering.masen.ma solaire appel offres',
    'site:ammc.ma/fr/actualites "FT GREEN POWER STORAGE I"',
    'site:ammc.ma/fr/actualites ONEE financement fonds titrisation énergie stockage',
    'site:ammc.ma ONEE financing fund storage Morocco energy',
]
# ONEE grid, transmission and thermal/storage plant news is mostly published in French by
# Moroccan outlets. These run against the French/Morocco Google News edition (see google_rss).
GRID_QUERIES_FR = [
    'site:medias24.com ONEE ligne haute tension',
    'site:medias24.com ONEE réseau électrique transport électricité',
    "site:medias24.com ONEE appel d'offres électricité",
    'site:medias24.com ONEE station de transfert pompage OR cycle combiné',
    'site:lematin.ma ONEE ligne haute tension réseau',
    'site:leseco.ma ONEE réseau électrique',
    'site:le360.ma ONEE électricité ligne réseau',
    'site:lavieeco.com ONEE réseau transport électricité',
    'site:ledesk.ma ONEE électricité réseau',
    'site:telquel.ma ONEE électricité réseau',
    'ONEE ligne très haute tension Maroc',
    'ONEE 765 kV OR 400 kV OR 225 kV Maroc',
    'ONEE interconnexion électrique Maroc',
    'ONEE poste électrique travaux Maroc',
    "ONEE station de transfert d'énergie par pompage",
    'ONEE centrale cycle combiné gaz Maroc',
    'Maroc réseau électrique investissement MDH ONEE',
    # Competitors that are also potential partners. ADI is searched by its full name: the bare acronym is ambiguous.
    'setec Maroc énergie OR électricité OR ONEE OR MASEN',
    'setec Maroc étude OR marché OR attribué',
    "\"Compagnie d'Aménagement Agricole et de Développement Industriel\"",
    'ADI "aménagement agricole" Maroc ingénierie OR AMO OR marché',
]
# Donor, decarbonisation and competitor news in French. Kept to two or three words on purpose:
# the French/Morocco Google News edition returns nothing for longer phrases.
# These are broad, so only results that pass on_topic() are kept.
BROAD_QUERIES_FR = [
    'GIZ Maroc',
    'KfW Maroc',
    'AFD Maroc',
    'BERD Maroc',
    'BEI Maroc',
    'Banque africaine de développement Maroc énergie',
    'Union européenne Maroc énergie',
    'Maroc crédits carbone',
    'Maroc MACF',
    'Maroc efficacité énergétique',
    'Maroc énergies renouvelables MW projet',
    'Novec Maroc',
]
SOURCE_QUERY_BLOCK = [
    'Le Matin Morocco energy renewable solar MASEN',
    'Médias24 Morocco energy renewable solar MASEN',
    'TelQuel Morocco energy renewable solar MASEN',
    'Le Desk Morocco energy renewable solar MASEN',
    'Africa Intelligence Morocco renewable energy MASEN',
    'AMMC Morocco ONEE energy financing storage fund',
]
DISCOVERY_QUERIES = [
    'Morocco renewable energy engineering consultancy new office subsidiary',
    'Morocco energy consulting firm opens office Casablanca',
    'Morocco engineering company establishes subsidiary renewable energy',
    'Morocco engineering consultancy expands Africa office energy transition',
    'Morocco renewable energy consultant market entry international firm',
    'Morocco green hydrogen engineering consultancy new presence',
    'Morocco infrastructure engineering firm Casablanca office expansion'
]
OFFICIAL_PAGES = [
    ('ONEE tenders','https://www.one.org.ma/FR/pages/aoselect.asp?action=1&domaine=&esp=2&id1=7&id2=64&id3=54&nao=&nature=&objet=&page=1&t1=&t2=&t3=1&type='),
    ('ONEE results','https://www.one.org.ma/fr/pages/result.asp?esp=2&id1=7&id2=64&id3=56&page=1&t2=1&t3=1'),
    ('MASEN e-Tendering','https://etendering.masen.ma/'),
    ('AfDB procurement','https://www.afdb.org/en/projects-and-operations/procurement'),
    ('KfW procurement','https://www.kfw-entwicklungsbank.de/International-financing/KfW-Development-Bank/Procurement/'),
    ('AFD procurement','https://www.afd.fr/en/procurement'),
    ('EIB technical assistance procurement','https://www.eib.org/en/about/procurement/technical-assistance'),
    ('World Bank procurement opportunities','https://projects.worldbank.org/en/projects-operations/opportunities'),
    ('IsDB project procurement','https://www.isdb.org/project-procurement'),
    ('EBRD procurement','https://www.ebrd.com/work-with-us/procurement.html')
]
OFFICIAL_RSS = [
    ('AMMC official news feed','https://www.ammc.ma/fr/feeds/actualites')
]
# Specialist news sites read directly. Their feeds hold only the latest few articles, so items already
# collected are carried over from the archive for LOOKBACK_DAYS (see carried_items).
NEWS_RSS = [
    ('Green Times','https://greentimes.ma/feed/'),
    ('Green Times','https://greentimes.ma/feed/?paged=2')
]
# Topic check for broad sources, on accent-free lower-case text.
TOPIC=re.compile(r"\b(?:energie|energies|energy|energetiques?|electricite|electriques?|electricity|solaires?|solar|photovoltaiques?|eolien(?:ne)?s?|wind|renouvelables?|renewables?|hydrogene|hydrogen|ammoniac|batteries|bess|stockage d'energie|dessalement|desalination|interconnexion|haute tension|\d+(?:[.,]\d+)? ?(?:kv|mw|mwh|gw|gwh)|decarbonation|decarbonization|decarbonisation|credits? carbone|carbon credits?|marches? (?:internationaux )?du carbone|macf|cbam|ajustement carbone|onee|masen|anre|amee|iresen|novec|jesa|ingema|setec|artelia|tractebel|egis)\b")
MOROCCO=re.compile(r"\b(?:maroc|marocaine?s?|morocco|moroccan|onee|masen|royaume|rabat|casablanca|tanger|agadir|marrakech|dakhla|laayoune|nador)\b")
KEYWORDS={'Solar PV':['solar','photovoltaic','pv','masen'],'Decarbonisation':['décarbonation','decarboni','crédits carbone','crédit carbone','carbon credit','efficacité énergétique','energy efficiency','macf','cbam'],'BESS':['bess','battery','storage'],'Wind':['wind','eolien','éolien'],'Grid':['grid','transmission','substation','225 kv','onee'],'Regulation':['anre','regulation','tariff','law','decree','regulatory'],'Hydrogen / PtX':['hydrogen','ammonia','ptx','power-to-x','electrolysis'],'Investment':['investment','financing','funding','loan','mmdh','million','billion'],'Tender / Procurement':['tender','procurement',"appel d'offres",'appel d offres','consultation','prequalification'],'Manufacturing':['factory','manufacturing','module','cell','industrial']}
SIGNAL_RULES=[('market entry',['opens office','opening office','new office','establishes office','establishes subsidiary','launches morocco','morocco subsidiary','morocco sarl','registered in casablanca','expands presence','market entry','local entity','local office']),('award',['awarded','won the contract','wins contract','selected','appointed','attributed','adjudicated','lauréat','retenu','attribué']),('tender',['tender',"appel d'offres",'appel d offres','procurement','consultation','prequalification','rfp']),('project milestone',['construction','commissioned','inaugurated','groundbreaking','financial close','commercial operation','mise en service','construction starts']),('project announcement',['project','plant','farm','facility','development','announces','launches','to develop','will build']),('investment',['investment','financing','funding','loan','invests','million','billion','mmdh']),('regulatory',['regulation','tariff','law','decree','decision','anre','regulatory']),('partnership',['partnership','agreement','memorandum','mou','joint venture','consortium','collaboration']),('manufacturing',['factory','manufacturing','module','cell','industrial plant'])]
NOISE=['nouvel utilisateur','créer un compte','se connecter','connexion','menu','accueil','contact','recherche','newsletter','mentions légales','politique de confidentialité','cookies','subscribe','sign in','log in','home','search','0 entités publiques inscrites','tester la configuration de mon poste','soumettre une réclamation','liste des marchés attribués','liste des bons de commande attribués','annonce de programme prévisionnel','annonce de programme previsionnel','toutes les décisions de résiliation','tous les résultats définitifs','consultations et annonces','matériel accepté réseau onee','textes réglementaires et techniques','contrôle du maintien de la qualité','spécifications techniques','entreprises agréées en réseau','entreprises agres en reseau','travaux et prestations soumis agrément','travaux et prestations soumis agrement','agrément des entreprises de travaux et services','agrement des entreprises de travaux et services','constitution des dossiers de qualifications des microentreprises','qualification des microentreprises','liste des activités pouvant être confiées à des microentreprises','liste des activites pouvant etre confiees a des microentreprises']

# Deterministic strategic seeds keep high-value Morocco opportunities visible
# when indexing, deduplication, or automated filters miss them.
STRATEGIC_SEEDS = [
    {
        'id':'sig-unido-gfi-battery-circularity-rfp-20261026',
        'title':'UNIDO seeks advisory services for a Morocco battery-circularity policy framework — Green Forward Industry',
        'url':'https://www.unido.org/get-involved/procurement/procurement-opportunities',
        'source':'UNIDO Procurement Opportunities',
        'sourceType':'official',
        'published':'2026-10-26T00:00:00+01:00',
        'summary':'UNIDO RFP 7000008930 seeks advisory services to develop a policy framework for battery circularity in Morocco under Green Forward Industry. The work covers battery material flows, recovery technologies, policy options and a pre-feasibility study for collection and processing. UNIDO’s current procurement listing shows a 26 November 2026, 17:00 CET deadline; the Green Forward Industry LinkedIn share states 13 November, so confirm the current deadline and all eligibility terms in the official dossier immediately.',
        'categories':['Battery','Circular economy','Tender / Procurement','Consulting'],
        'signalType':'tender',
        'projectStage':'tender',
        'entities':['UNIDO','Green Forward Industry','Morocco'],
        'rfpTimeline':'2026-11-26',
        'mandateType':'technical advisor',
        'financingSource':'unknown',
        'relationshipStatus':'unknown',
        'owner':'Unknown',
        'nextAction':'Review the UNIDO dossier, confirm the current deadline and eligibility, then decide whether to pursue or form a consortium.',
        'nextActionDue':'2026-11-23',
        'sources':[
            {'url':'https://www.unido.org/get-involved/procurement/procurement-opportunities','source':'UNIDO Procurement Opportunities','publisher':'UNIDO','publication':'United Nations Industrial Development Organization','headline':'Provision of advisory services related to battery circularity policy framework in Morocco · event 7000008930','snippet':'Current opportunity row lists Morocco and deadline 26.11.2026 17:00 CET. Verify dossier and eligibility in UNIDO e-Procurement.'},
            {'url':'https://www.linkedin.com/posts/greenforwardindustry-circulareconomy-batteries-share-7521569121080070144-I_JF/','source':'LinkedIn','publisher':'Green Forward Industry','publication':'LinkedIn','headline':'Call for proposals — circular battery business models in Morocco','snippet':'The shared post describes the UNIDO Green Forward Industry battery circularity advisory RFP and states a 13 November 2026 deadline.'}
        ],
        'whyItMatters':'Potential Fichtner technical-advisory opportunity. Deadline evidence conflicts: UNIDO’s current listing says 26 November; the LinkedIn post says 13 November. Confirm the official dossier and preserve the rule that eligibility is never assumed.',
        'filterReason':'Official UNIDO procurement listing cross-checked against the supplied Green Forward Industry LinkedIn post.'
    },
    {
        'id':'sig-masen-solar-measurement-12-sites-20260918',
        'title':'MASEN relance sa campagne de mesure solaire pour le développement de 12 centrales photovoltaïques',
        'url':'https://lematin.ma/economie/masen-relance-sa-campagne-de-mesure-solaire-sur-douze-sites/365724',
        'source':'Le Matin',
        'published':'2026-09-18T10:42:00+01:00',
        'summary':'MASEN is relaunching a solar-resource measurement campaign covering twelve sites in Morocco for future photovoltaic plants. An expert will be recruited through a tender; the campaign is planned in two phases of six sites, with six solar meteorological stations and 24 months of measurement per site. MASEN tender reference 14/Masen/2026 has a submission deadline of 1 October 2026 at 16:00.',
        'categories':['Solar PV','Procurement','Project development'],
        'signalType':'tender',
        'projectStage':'tender',
        'entities':['MASEN','Morocco'],
        'competitor':None
    },
    {
        'id':'sig-rina-morocco-market-entry-20260901',
        'title':'RINA strengthens its presence in Africa with the launch of RINA Morocco',
        'url':'https://www.rina.org/en/media/news/2026/09/02/rina-morocco',
        'source':'RINA',
        'published':'2026-09-01T00:00:00+00:00',
        'summary':'RINA officially established RINA Morocco SARL to strengthen its local presence in Morocco. The company says the new entity will support energy transition, green hydrogen, infrastructure, mobility, ports, logistics, industry, sustainability and consulting services.',
        'categories':['Investment','Hydrogen / PtX','Market intelligence'],
        'signalType':'market entry',
        'projectStage':'announcement',
        'entities':['RINA','Morocco'],
        'competitor':'RINA'
    },
    {
        'id':'sig-ammc-ft-green-power-storage-vi-ti-002-2026',
        'title':'AMMC visa for FT GREEN POWER STORAGE I financing fund for ONEE',
        'url':'https://www.ammc.ma/fr/actualites/visa-du-document-dinformation-du-fonds-de-placements-collectifs-en-titrisation-ft-green',
        'source':'AMMC',
        'sourceType':'official',
        'published':'2026-12-03T00:00:00+01:00',
        'summary':'On 3 December 2026, the AMMC approved information document VI/TI/002/2026 for the FT GREEN POWER STORAGE I securitisation fund. Its exclusive purpose is to finance ONEE investments secured by collateral. Total issuance is capped at MAD 1,725,020,000; subscription is reserved for qualified investors under Moroccan law and scheduled for 4–6 January 2027. The notice does not identify the underlying investments, procurement, technical scope or any consultant mandate.',
        'whyItMatters':'Material official financing signal connected to ONEE and power storage. It may precede relevant infrastructure activity, but the notice does not confirm a specific project, procurement or Fichtner role.',
        'filterReason':'Official AMMC notice; fund purpose, financing cap and subscription dates are stated in the source. No underlying project or consultancy assignment is claimed.',
        'categories':['Investment','Storage','Grid'],
        'signalType':'financing',
        'projectStage':'fund financing approval',
        'entities':['AMMC','ONEE','Morocco','FT GREEN POWER STORAGE I'],
        'competitor':None,
        'sources':[{'source':'AMMC','publisher':'Autorité Marocaine du Marché des Capitaux','publisherDomain':'ammc.ma','url':'https://www.ammc.ma/fr/actualites/visa-du-document-dinformation-du-fonds-de-placements-collectifs-en-titrisation-ft-green','headline':'Visa du document d’information du Fonds de Placements Collectifs en Titrisation « FT GREEN POWER STORAGE I »','published':'2026-12-03'}],
        'evidenceLevel':'official source',
        'relevanceScore':74,
        'actionabilityScore':38,
        'fichtnerRelevance':'MEDIUM',
        'researchPriority':65,
        'researchLevel':'L2',
        'researchLevelName':'Targeted',
        'consultingPotential':False
    }
]

def fetch(url):
    req=urllib.request.Request(url,headers={'User-Agent':'Atlas-Morocco-Intelligence/2.2'})
    with urllib.request.urlopen(req,timeout=TIMEOUT) as r:return r.read()

def clean(text):return re.sub(r'\s+',' ',html.unescape(re.sub(r'<[^>]+>',' ',text or ''))).strip()
def normalize(text):return re.sub(r'\s+',' ',re.sub(r'[^a-z0-9àâçéèêëîïôûùüÿñæœ\s-]',' ',(text or '').lower())).strip()

def lower(text):return (text or '').lower().replace('’',"'")
def fold(text):return ''.join(c for c in unicodedata.normalize('NFD',lower(text)) if not unicodedata.combining(c))
def on_topic(text):
    t=fold(text)
    return bool(TOPIC.search(t) and MOROCCO.search(t))

def excerpt(text,limit=360):
    """Opening of an article, cut at the end of a sentence when there is one."""
    if len(text)<=limit:return text
    cut=text[:limit];end=max(cut.rfind('. '),cut.rfind(' ! '),cut.rfind(' ? '))
    return cut[:end+1] if end>=120 else cut.rsplit(' ',1)[0]+'…'

def is_noise(text):
    t=normalize(text)
    if len(t)<18 or len(t)>350:return True
    if any(t==n or t.startswith(n+' ') for n in NOISE):return True
    return False

GOOGLE_NEWS_EDITIONS = {'en':{'hl':'en-US','gl':'US','ceid':'US:en'},'fr':{'hl':'fr','gl':'MA','ceid':'MA:fr'}}

def google_rss(query,edition='en'):
    url='https://news.google.com/rss/search?'+urllib.parse.urlencode({'q':query+' when:30d',**GOOGLE_NEWS_EDITIONS[edition]})
    try:root=ET.fromstring(fetch(url))
    except Exception as exc:print('RSS error',query,exc);return []
    out=[]
    for item in root.findall('./channel/item'):
        title=clean(item.findtext('title'));link=item.findtext('link') or '';desc=clean(item.findtext('description'));pub=item.findtext('pubDate') or '';se=item.find('source');source=clean(se.text if se is not None else '') or 'Google News'
        if title and link and not is_noise(title):out.append((title,link,desc,pub,source,'news'))
    return out

def official_rss(name,url):
    try:root=ET.fromstring(fetch(url))
    except Exception as exc:print('Official RSS error',name,exc);return []
    items=root.findall('./channel/item') or root.findall('.//{*}entry')
    out=[]
    for item in items:
        title=clean(item.findtext('title') or item.findtext('{*}title'))
        link=item.findtext('link') or item.findtext('{*}link') or ''
        if not link:
            link_node=item.find('{*}link')
            link=link_node.get('href','') if link_node is not None else ''
        desc=clean(item.findtext('description') or item.findtext('{*}description') or item.findtext('{*}summary') or item.findtext('{*}content'))
        published=item.findtext('pubDate') or item.findtext('{*}published') or item.findtext('{*}updated') or item.findtext('{*}date') or ''
        if title and link and not is_noise(title):out.append((title,urllib.parse.urljoin(url,link),desc,published,name,'official'))
    return out

def news_rss(name,url):
    try:root=ET.fromstring(fetch(url))
    except Exception as exc:print('News RSS error',name,exc);return []
    out=[]
    for item in root.findall('./channel/item'):
        title=clean(item.findtext('title'));link=(item.findtext('link') or '').strip()
        # The feed's own summary stops mid-sentence, often before the scope; use the opening of the article.
        body=clean(item.findtext('{http://purl.org/rss/1.0/modules/content/}encoded')) or clean(item.findtext('description'))
        desc=excerpt(body)
        if title and link and not is_noise(title) and on_topic(title+' '+desc):out.append((title,link,desc,item.findtext('pubDate') or '',name,'news'))
    return out

def carried_items(names):
    """Articles from NEWS_RSS sites collected earlier; the date cut-off in main() retires them."""
    try:archive=json.loads((DATA/'archive'/'signals.json').read_text(encoding='utf-8')).get('signals',[])
    except Exception as exc:print('Archive not read',exc);return []
    return [(s['title'],s['url'],s.get('summary',''),s.get('published',''),s['source'],'news') for s in archive if s.get('source') in names and s.get('title') and s.get('url')]

def page_items(name,url):
    try:body=fetch(url).decode('utf-8','ignore')
    except Exception as exc:print('Page error',name,exc);return []
    chunks=[]
    for m in re.finditer(r'<(?:a|h1|h2|h3|h4)[^>]*>(.*?)</(?:a|h1|h2|h3|h4)>',body,re.I|re.S):
        t=clean(m.group(1))
        if not is_noise(t):chunks.append(t)
    return [(c,url,'',datetime.now(timezone.utc).isoformat(),name,'official') for c in chunks[:30]]

def classify_categories(title,desc):
    t=lower(title+' '+desc); found=[]
    for cat,words in KEYWORDS.items():
        if any(w.lower() in t for w in words):found.append(cat)
    return found or ['Market intelligence']

def competitor_hit(text):
    low=text.lower()
    for c in COMPETITORS:
        if c.lower() in low:return c
    return None

def signal_type(title,desc):
    t=lower(title+' '+desc)
    for label,words in SIGNAL_RULES:
        if any(w in t for w in words):return label
    return 'market movement'

def extract_entities(title,desc):
    text=title+' '+desc;entities=[]
    for c in ['MASEN','ONEE','ANRE','OCP','IRESEN','AMEE','GIZ','KfW','Ministry of Energy Transition','CDG','Tanger Med']+COMPETITORS:
        if re.search(r'(?<!\w)'+re.escape(c)+r'(?!\w)',text,re.I):entities.append(c)
    return list(dict.fromkeys(entities))[:10]

def extract_stage(text):
    t=lower(text); stages=[('commissioned',['commissioned','inaugurated','mise en service','commercial operation']),('construction',['construction','groundbreaking','built']),('financial close',['financial close','financing closed']),('contract award',['awarded','won the contract','selected','appointed','attributed','adjudicated','lauréat','retenu']),('tender',['tender',"appel d'offres",'procurement','prequalification','rfp']),('development',['pre-feasibility','feasibility','pre-feed','feasibility study','development']),('announcement',['announced','agreement','mou','partnership','plans to'])]
    for stage,words in stages:
        if any(w in t for w in words):return stage
    return 'monitoring'

def score(title,desc,competitor,source_type):
    t=lower(title+' '+desc);s=28;weights={'tender':14,'contract':14,'awarded':18,'selected':18,'investment':12,'financing':14,'project':8,'masen':10,'onee':10,'hydrogen':8,'bess':10,'battery':8,'grid':8,'regulation':12,'anre':12,'factory':9,'manufacturing':9,'construction':10,'consultant':10,'technical assistance':12,'feasibility':8,'procurement':12,'office':16,'subsidiary':18,'morocco sarl':20,'market entry':20,'expands presence':16,
        # French equivalents, so French grid/plant news is not ranked below the MAX_ITEMS cut-off
        "appel d'offres":14,'marché':8,'attribué':18,'financement':14,'investissement':12,'haute tension':10,' kv':8,'réseau électrique':8,'transport d\'électricité':8,'interconnexion':8,'poste électrique':8,'travaux':10,'réalisation':8,'centrale':8,'pompage':8,' mw':10,' gw':10,'éolien':8,'solaire':8,'photovoltaïque':8,'renouvelable':8,'assistance technique':12,'décarbonation':10,'crédits carbone':8,'efficacité énergétique':8,'giz':10,'kfw':10,'cycle combiné':8,'mdh':8}
    for w,v in weights.items():
        if w in t:s+=v
    if source_type=='official':s+=15
    if competitor:s+=10
    return min(s,98)

def iso_date(raw):
    if not raw:return datetime.now(timezone.utc).isoformat()
    try:
        from email.utils import parsedate_to_datetime
        return parsedate_to_datetime(raw).astimezone(timezone.utc).isoformat()
    except Exception:return raw

def novelty(title,existing_titles):
    words=set(normalize(title).split())
    if len(words)<3 or not existing_titles:return 1.0
    best=0.0
    for old in existing_titles:
        ow=set(normalize(old).split())
        if ow:best=max(best,len(words&ow)/max(1,len(words|ow)))
    return round(1-best,2)

def dedupe_key(title,link):return hashlib.sha1((normalize(title)+'|'+link.split('?')[0]).encode()).hexdigest()[:12]

def seed_signal(seed,now):
    is_competitor=bool(seed.get('competitor'))
    is_market_entry=seed.get('signalType')=='market entry'
    reasons=[]
    if is_competitor: reasons.append('competitor detected')
    if is_market_entry: reasons.append('competitor market entry')
    if seed.get('signalType')=='financing': reasons.append('official financing instrument')
    reasons.extend(['Morocco context','consulting potential'] if seed.get('signalType') in ('market entry','tender') else ['Morocco context'])
    triggers={
        'fichtner':False,'moroccoContext':True,'competitor':is_competitor,
        'competitorMove':is_market_entry,'marketEntry':is_market_entry,
        'tender':seed.get('signalType')=='tender','award':False,'dfi':False,
        'financing':seed.get('signalType')=='financing',
        'dfiDecision':False,'majorProject':seed.get('signalType') in ('tender','project milestone'),
        'consultingPotential':seed.get('consultingPotential',True)
    }
    return {
        'id':seed['id'],'title':seed['title'],'headline':seed['title'],'summary':seed['summary'],
        'url':seed['url'],'source':seed['source'],'sourceType':seed.get('sourceType','news'),
        'published':seed['published'],'detected':now,'categories':seed['categories'],
        'signalType':seed['signalType'],'projectStage':seed['projectStage'],
        'entities':seed['entities'],'competitor':seed.get('competitor'),
        'sources':seed.get('sources',[]),
        'rfpTimeline':seed.get('rfpTimeline','unknown'),
        'mandateType':seed.get('mandateType','unknown'),
        'financingSource':seed.get('financingSource','unknown'),
        'relationshipStatus':seed.get('relationshipStatus','unknown'),
        'owner':seed.get('owner','Unknown'),
        'nextAction':seed.get('nextAction','Unknown'),
        'nextActionDue':seed.get('nextActionDue','Unknown'),
        'relevanceScore':seed.get('relevanceScore',98),'actionabilityScore':seed.get('actionabilityScore',98),'noveltyScore':1.0,'status':'new',
        'evidenceLevel':seed.get('evidenceLevel','public source'),'evidenceSnippet':seed['summary'][:280],
        'whyItMatters':seed.get('whyItMatters','High-value Morocco renewable-energy development signal requiring monitoring and follow-up.'),
        'fichtnerRelevance':seed.get('fichtnerRelevance','HIGH'),'qualityScore':seed.get('relevanceScore',98),
        'filterDecision':'KEEP','filterConfidence':0.99,
        'filterReason':seed.get('filterReason','Deterministic strategic seed: high-value Morocco renewable-energy signal'),
        'aiReviewed':False,'project':seed.get('project'),
        'researchPriority':seed.get('researchPriority',95),'researchLevel':seed.get('researchLevel','L3'),
        'researchLevelName':seed.get('researchLevelName','Strategic'),
        'researchPriorityReasons':reasons,'researchTriggers':triggers,
        'researchBudget':seed.get('researchBudget',{'maxQueries':11,'maxSources':14}),
        'researchEligibility':{'eligible':True,'willResearch':True,
            'reason':'strategic deterministic seed','engineVersion':'5.1-entity-aware-adaptive-market-entry'}
    }

def main():
    rows=[]
    for q in MARKET_QUERIES+DFI_QUERIES+COMPETITOR_QUERIES+DISCOVERY_QUERIES+TARGETED_QUERIES+SOURCE_QUERY_BLOCK:rows+=google_rss(q)
    for q in GRID_QUERIES_FR:rows+=google_rss(q,'fr')
    for q in BROAD_QUERIES_FR:rows+=[r for r in google_rss(q,'fr') if on_topic(r[0])]
    for name,url in NEWS_RSS:rows+=news_rss(name,url)
    rows+=carried_items({name for name,_ in NEWS_RSS})
    for name,url in OFFICIAL_PAGES:rows+=page_items(name,url)
    for name,url in OFFICIAL_RSS:rows+=official_rss(name,url)
    cutoff=datetime.now(timezone.utc)-timedelta(days=LOOKBACK_DAYS);seen=set();candidates=[]
    for title,link,desc,pub,source,source_type in rows:
        published=iso_date(pub)
        try:
            if datetime.fromisoformat(published.replace('Z','+00:00'))<cutoff:continue
        except Exception:pass
        key=dedupe_key(title,link)
        if key in seen:continue
        seen.add(key)
        # Portal menus and other items the filter always rejects must not use up the MAX_ITEMS places.
        if heuristic({'title':title,'summary':desc,'url':link,'published':published,'source':source})['decision']=='REJECT':continue
        competitor=competitor_hit(title+' '+desc);categories=classify_categories(title,desc);relevance=score(title,desc,competitor,source_type)
        candidates.append((title,link,desc,published,source,source_type,competitor,categories,relevance))
    unique=[]
    for row in sorted(candidates,key=lambda r:r[8],reverse=True):
        words=set(normalize(row[0]).split());duplicate=False
        for existing in unique:
            ew=set(normalize(existing[0]).split());similarity=len(words&ew)/max(1,len(words|ew))
            if similarity>=0.72:duplicate=True;break
        if duplicate:continue
        unique.append(row)
        if len(unique)>=MAX_ITEMS:break
    existing_titles=[r[0] for r in unique];signals=[];now=datetime.now(timezone.utc).isoformat()
    for title,link,desc,published,source,source_type,competitor,categories,relevance in unique:
        sig_type=signal_type(title,desc);stage=extract_stage(title+' '+desc);novelty_score=novelty(title,existing_titles);actionability=min(99,round(relevance*0.72+novelty_score*28));evidence_level='official source' if source_type=='official' else 'news source';why=f"{sig_type.title()} signal relevant to Morocco renewable-energy activity"+(f"; {competitor} detected" if competitor else '')
        signals.append({'id':'sig-'+dedupe_key(title,link),'title':title,'headline':title,'summary':desc[:500],'url':link,'source':source,'sourceType':source_type,'published':published,'detected':now,'categories':categories,'signalType':sig_type,'projectStage':stage,'entities':extract_entities(title,desc),'competitor':competitor,'relevanceScore':relevance,'actionabilityScore':actionability,'noveltyScore':novelty_score,'status':'new','evidenceLevel':evidence_level,'evidenceSnippet':desc[:280],'whyItMatters':why,'fichtnerRelevance':'HIGH' if relevance>=80 else ('MEDIUM' if relevance>=60 else 'WATCH')})
    filtered=classify(signals)
    # REVIEW is not a discard bucket. Plausible signals remain visible in Atlas
    # so imperfectly-worded tenders/procurement items are not lost.
    kept=[s for s in filtered if s.get('filterDecision')=='KEEP']
    review=[s for s in filtered if s.get('filterDecision')=='REVIEW']
    for s in review:
        s['status']='review'
        s['reviewQueueReason']=s.get('filterReason','Needs validation')
    signals=kept+review

    # Always retain strategic seeds. They are intentionally not dependent on
    # Google News ranking or the AI filter; this is the fail-safe layer for
    # market-entry events that Atlas must not miss.
    seed_ids={s['id'] for s in signals}
    for seed in STRATEGIC_SEEDS:
        if seed['id'] not in seed_ids:
            signals.append(seed_signal(seed,now))
    signals.sort(key=lambda x:(x['actionabilityScore'],x['relevanceScore']),reverse=True)
    (DATA/'signals.js').write_text('export const signals = '+json.dumps(signals,ensure_ascii=False,indent=2)+';\n',encoding='utf-8')
    (DATA/'signal-review.js').write_text('export const signalReview = '+json.dumps(review,ensure_ascii=False,indent=2)+';\n',encoding='utf-8')
    print(f'Collected {len(rows)} raw records; {len(candidates)} candidates; AI filter KEEP={len(kept)} REVIEW={len(review)} REJECT={len(filtered)-len(kept)-len(review)}; retained={len(signals)}; strategic seeds retained={len(STRATEGIC_SEEDS)}.')

if __name__=='__main__':main()

