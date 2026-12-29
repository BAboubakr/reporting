"""Public-source Morocco procurement radar. Conservative, explainable screening."""
from __future__ import annotations
import hashlib, html, json, re, urllib.error, urllib.parse, urllib.request
from datetime import datetime, timedelta, timezone
from html.parser import HTMLParser
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / 'data'
OPPORTUNITIES_FILE = DATA / 'rfp-opportunities.json'
HISTORY_FILE = DATA / 'rfp-history.json'
STATUS_FILE = DATA / 'rfp-source-status.json'
CAPABILITIES_FILE = DATA / 'rfp-capabilities.json'
TIMEOUT = 25
USER_AGENT = 'AtlasMoroccoPublicRfpRadar/1.0 (public procurement notice monitoring; contact via repository)'
SOURCES = [
    {'id':'pmmp','name':'Portail Marocain des Marchés Publics','url':'https://www.marchespublics.gov.ma/index.php5?AllCons=&EnCours=&page=entreprise.EntrepriseAdvancedSearch','kind':'official public procurement portal','enabled':True},
    {'id':'masen','name':'MASEN e-Tendering current tenders','url':'https://etendering.masen.ma/index.php?page=entreprise.EntrepriseAdvancedSearch&panierEntreprise=','kind':'official public energy-sector procurement platform','enabled':True},
    {'id':'unido','name':'UNIDO Procurement Opportunities','url':'https://www.unido.org/get-involved/procurement/procurement-opportunities','kind':'official intergovernmental procurement listing','enabled':True},
    {'id':'worldbank','name':'World Bank-financed procurement notices · Morocco','url':'https://search.worldbank.org/api/v2/procnotices?format=json&rows=100&os=0&project_ctry_name=Morocco','kind':'official international-financier procurement API, country-filtered','enabled':True},
    {'id':'ebrd','name':'EBRD Client e-Procurement Portal · Morocco','url':'https://ecepp.ebrd.com/delta/noticeSearchResults.html?eCeP+=&locale=en','kind':'official international-financier project procurement listing','enabled':True},
    {'id':'ted','name':'TED EU procurement register · Morocco','url':'https://ted.europa.eu/en/','kind':'official EU procurement register (GIZ, Expertise France and other EU public buyers)','enabled':True},
    {'id':'masen-awards','name':'MASEN e-Tendering award notices','url':'https://etendering.masen.ma/index.php?AvisAttribution=&page=entreprise.EntrepriseAdvancedSearch','kind':'official procurement milestone notices','enabled':True},
    {'id':'masen-cancellations','name':'MASEN e-Tendering cancellations','url':'https://etendering.masen.ma/index.php?AllCons=&consAnnulee=1&page=entreprise.EntrepriseAdvancedSearch','kind':'official procurement milestone notices','enabled':True}
]
DATE_RE = re.compile(r'\b(\d{1,2}/\d{1,2}/\d{4})(?:\s+(\d{1,2}:\d{2}))?\b')
REF_RE = re.compile(r'\b(?=[A-Z0-9/-]*\d)(?:[A-Z0-9]+(?:[-/][A-Z0-9]+){1,5}|[A-Z][A-Z0-9]{4,})\b', re.I)
ENERGY_TERMS = ('solar','photovolta','pv ','wind','éolien','eolien','bess','battery','batterie','storage','stockage','hydrogen','hydrogène','hydrogene','power-to-x','ptx','énergie','energie','energy','electric','électricité','electricité','grid','réseau','reseau','transmission','substation','electrical','électrique','electrique','renewable','renouvelable')
SERVICE_TERMS = ('study','étude','etude','engineering','ingénierie','ingenierie','consult','assistance technique','technical assistance','feasibility','faisabilité','faisabilite','advisory','conseil','supervision','maîtrise d’ouvrage','maitrise d ouvrage','project management','gestion de projet','audit','due diligence','commissioning','mise en service','testing','essais','procurement','appel d’offres','appel d offres','tender preparation','bid evaluation','évaluation des offres','evaluation des offres','spécification','specification','design','conception','contrôle','controle')
PRIVATE_TERMS = ('sarl','s.a.r.l','private limited','ltd','limited company','spa','sasu','sas','plc','incorporated','gmbh')
PRIVATE_BUYERS = ('masen','onee','office national','ministère','ministere','commune','région','region','agence nationale','établissement public','etablissement public','société régionale multiservices','societe regionale multiservices','tgr','université','universite','afdb','african development bank','world bank','banque mondiale','eib','afd','kfw','ebrd','isdb','giz','unido','united nations industrial development organization')
CANCEL_TERMS = ('cancelled','canceled','annulé','annule','résilié','resilie','termination decision','décision de résiliation')
AWARD_TERMS = ('awarded','award notice','attribution','résultat définitif','resultat definitif','adjudication','lauréat','laureat')
AMENDMENT_TERMS = ('corrigendum','amendment','addendum','avis rectificatif','rectificatif','prolongation','extension de délai','extension de delai','deadline extension')
UNIDO_CURRENT_URL='https://www.unido.org/get-involved/procurement/procurement-opportunities'
UNIDO_NOTICE_URL='https://www.ungm.org/Public/Notice/319682'
UNIDO_BATTERY_NOTICE={
    'sourceId':'unido','sourceName':'UNIDO Procurement Opportunities','sourceUrl':UNIDO_CURRENT_URL,'officialUrl':UNIDO_CURRENT_URL,
    'sourceReferences':[{'sourceId':'unido','sourceName':'UNIDO Procurement Opportunities','url':UNIDO_CURRENT_URL},{'sourceId':'ungm','sourceName':'UNGM original notice','url':UNIDO_NOTICE_URL},{'sourceId':'unido-portal','sourceName':'UNIDO e-Procurement Portal','url':'https://procurement.unido.org'}],
    'title':'Provision of advisory services related to the development of a policy framework for promoting battery circularity in Morocco — UNIDO Green Forward Industry',
    'scope':'Develop a policy framework for battery circularity in Morocco, including battery-material flows, recovery technologies, regulatory and market conditions, and a pre-feasibility study for a battery collection and processing facility. Review the complete UNIDO dossier for exact deliverables.',
    'authority':'UNIDO','reference':'7000008930','procurementType':'RFP · advisory services',
    'publishedAt':'2026-10-26','deadlineAt':'2026-11-26T17:00:00+01:00','deadlineTime':'17:00 CET',
    'geographicScope':'Morocco','contractValue':None,
    'eligibilityCriteria':'The public LinkedIn call states at least 7 years of relevant experience, a French-speaking team with English- and Arabic-speaking members, and at least one Morocco-based team member. Confirm every condition in the current official dossier; eligibility is not assumed.',
    'rawListing':'UNIDO current opportunities list: event 7000008930, Morocco, deadline 26.11.2026 17:00 CET. The Green Forward Industry LinkedIn share and original UNGM notice state 13 November 2026; use the current UNIDO e-Procurement dossier to confirm the applicable closing date and any amendment.',
    'evidence':'Official UNIDO current opportunities listing shows event 7000008930 in Morocco with a 26 November 2026, 17:00 CET deadline. The original UNGM notice and LinkedIn share show 13 November, so the date discrepancy requires immediate dossier verification.',
    'noticeType':'formal tender','publicationStatus':'request for proposal current opportunities morocco battery circularity advisory services',
    'updates':[{'observedAt':'2026-11-22T00:00:00+01:00','change':'Deadline discrepancy — original UNGM/LinkedIn share versus current UNIDO listing','previous':'13 November 2026, 17:00','current':'26 November 2026, 17:00 CET per current UNIDO opportunities list','type':'current deadline verification'}]
}

def clean(value):
    return re.sub(r'\s+', ' ', html.unescape(re.sub(r'<[^>]+>', ' ', value or ''))).strip()

def normalized(value):
    value = clean(value).lower().replace('’', "'")
    return re.sub(r'[^a-z0-9àâçéèêëîïôûùüÿñæœ]+', ' ', value).strip()

def authority_key(value):
    name=normalized(value)
    if 'masen' in name or 'moroccan agency for sustainable energy' in name:return 'masen'
    if 'onee' in name or 'office national de l electricite' in name:return 'onee'
    if 'anre' in name or 'autorite nationale de regulation de l electricite' in name:return 'anre'
    return name

def parse_date(raw, now=None):
    if not raw: return None
    match = DATE_RE.search(raw)
    if not match: return None
    day, month, year = map(int, match.group(1).split('/'))
    if not match.group(2):return f'{year:04d}-{month:02d}-{day:02d}'
    hour, minute = map(int, match.group(2).split(':'))
    try: return datetime(year, month, day, hour, minute, tzinfo=ZoneInfo('Africa/Casablanca')).astimezone(timezone.utc).isoformat()
    except ValueError: return None

class ListingParser(HTMLParser):
    """Extract explicit procurement rows and detail links; no generic news/article fallback."""
    def __init__(self):
        super().__init__(convert_charrefs=True); self.rows=[]; self.row=None; self.anchor=None; self.cell=None
    def handle_starttag(self, tag, attrs):
        attrs=dict(attrs)
        if tag.lower()=='tr': self.row={'text':'','links':[]}
        elif self.row is not None and tag.lower() in ('td','th'):self.cell=[]
        elif self.row is not None and tag.lower()=='a': self.anchor={'href':attrs.get('href',''),'text':''}
    def handle_data(self, data):
        if self.row is not None:
            self.row['text']+=' '+data
            if self.cell is not None:self.cell.append(data)
            if self.anchor is not None:self.anchor['text']+=' '+data
    def handle_endtag(self, tag):
        if tag.lower()=='a' and self.anchor is not None:
            self.row['links'].append(self.anchor); self.anchor=None
        elif tag.lower() in ('td','th') and self.row is not None and self.cell is not None:
            self.row.setdefault('cells',[]).append(clean(' '.join(self.cell)));self.cell=None
        elif tag.lower()=='tr' and self.row is not None:
            self.row['text']=clean(self.row['text']); self.rows.append(self.row); self.row=None

def _absolute(base, href):
    return urllib.parse.urljoin(base, html.unescape(href or ''))

def parse_listing(source, body, fetched_at=None):
    fetched_at=fetched_at or datetime.now(timezone.utc).isoformat()
    parser=ListingParser(); parser.feed(body or '')
    notices=[]
    for row in parser.rows:
        text=clean(row['text']); low=normalized(text)
        milestone='cancellation' if any(term in low for term in map(normalized,CANCEL_TERMS)) else ('award' if any(term in low for term in map(normalized,AWARD_TERMS)) else None)
        formal=any(term in low for term in ('appel d offres','consultation','request for proposal','tender notice','demande de propositions'))
        if not text or (not formal and not milestone): continue
        if any(term in low for term in ('consultation de test','test consultation','test tender','training tender')):continue
        if any(term in low for term in ('annonce de programme previsionnel','prior information notice')): continue
        detail=next((link for link in row['links'] if not link['href'].strip().lower().startswith('javascript:') and re.search(r'(EntrepriseDetails?Consultation|details?[/_-]?tender)',link['href'],re.I)),None)
        if not detail: continue
        url=_absolute(source['url'],detail['href'])
        if urllib.parse.urlsplit(url).hostname!=urllib.parse.urlsplit(source['url']).hostname:continue
        reference_text=row.get('cells',[None,None,None])[2] or text
        refmatches=[m for m in REF_RE.finditer(reference_text) if not DATE_RE.fullmatch(m.group(0))]
        ref=refmatches[0].group(0).strip(' .:-') if refmatches else ''
        cells=row.get('cells',[])
        subject_cell=next((c for c in cells if re.search(r'(?:Objet\s*:|Subject\s*:?)',c,re.I)),text)
        obj=re.search(r'(?:Objet\s*:|Subject\s*:?)\s*(.+?)(?=Acheteur public\s*:|Procuring entity\s*:|$)',subject_cell,re.I)
        title=clean(obj.group(1).split(' ... ')[0]) if obj else clean(detail.get('text') or '')
        if len(title)<16: continue
        buyer_source=next((c for c in cells if re.search(r'(?:Acheteur public|Procuring entity)\s*:',c,re.I)),text)
        buyer_match=re.search(r'(?:Acheteur public|Procuring entity)\s*:\s*(.+?)(?=Lieu d.?exécution|Place of performance|\s+\d{1,2}/\d{1,2}/\d{4}|$)',buyer_source,re.I)
        buyer=clean(buyer_match.group(1)) if buyer_match else ''
        location_match=re.search(r'(?:Lieu d.?exécution|Place of performance)\s*:?\s*(.+?)(?=Date limite|Submission deadline|$)',text,re.I)
        location=clean(location_match.group(1)) if location_match else (clean(cells[3]).lstrip('- ') if len(cells)>3 else '')
        dates=DATE_RE.findall(text)
        publication_dates=DATE_RE.findall(cells[1]) if len(cells)>1 else []
        deadline_dates=DATE_RE.findall(cells[4]) if len(cells)>4 else []
        published=parse_date(' '.join(publication_dates[0])) if publication_dates else (parse_date(' '.join(dates[0])) if dates else None)
        deadline=parse_date(' '.join(deadline_dates[-1])) if deadline_dates else (parse_date(' '.join(dates[-1])) if len(dates)>1 else None)
        deadline_time=(deadline_dates[-1][1] if deadline_dates else dates[-1][1] if len(dates)>1 else '')
        procurement_type_match=re.search(r'\b(Travaux|Services|Fournitures|Works|Services|Supplies)\b',cells[1] if len(cells)>1 else text,re.I)
        procurement_type=procurement_type_match.group(1) if procurement_type_match else ''
        # A title explicitly says the notice is an open call. Do not promote information,
        # award, cancellation or generic project/news rows into live procurement.
        notice_type=milestone or ('formal tender' if any(x in low for x in ('appel d offres','consultation','request for proposal','tender notice','demande de propositions')) else 'unclear')
        if notice_type=='unclear':continue
        amount=re.search(r'(?:estimation|budget|montant|amount|contract value)\s*[:=]?\s*([\d\s.,]+\s*(?:MAD|DH|EUR|USD|M\s*DH|MDH|EUR|USD))',text,re.I)
        notices.append({'sourceId':source['id'],'sourceName':source['name'],'sourceUrl':_absolute(source['url'],url),'officialUrl':_absolute(source['url'],url),'secondarySources':[], 'title':title,'scope':title,'authority':buyer,'reference':ref,'procurementType':procurement_type,'publishedAt':published,'deadlineAt':deadline,'deadlineTime':deadline_time,'geographicScope':location or 'Not stated in listing; verify tender dossier','contractValue':amount.group(1).strip() if amount else None,'eligibilityCriteria':'Not exposed in listing; review the official tender dossier','rawListing':text,'evidence':text[:1400],'noticeType':notice_type,'publicationStatus':normalized(text)})
    return notices

def current_unido_notice(body):
    """Refresh the tracked UNIDO event's deadline from its official public listing row."""
    notice=dict(UNIDO_BATTERY_NOTICE)
    text=clean(body or '')
    at=text.find('7000008930')
    if at<0:return notice
    context=text[max(0,at-700):at+900]
    match=re.search(r'\b(\d{1,2})[./](\d{1,2})[./](\d{4})\s+(\d{1,2}):(\d{2})(?::\d{2})?\s*(CET|CEST)?\b',context,re.I)
    if match:
        day,month,year,hour,minute=map(int,match.groups()[:5]);tz=ZoneInfo('Europe/Paris')
        try:
            due=datetime(year,month,day,hour,minute,tzinfo=tz)
            notice['deadlineAt']=due.astimezone(timezone.utc).isoformat()
            notice['deadlineTime']=f'{hour:02d}:{minute:02d} {match.group(6) or "CET"}'
            notice['rawListing']=context
            notice['evidence']=f'UNIDO current opportunities row: {context.strip()}'
        except ValueError:pass
    return notice

def parse_world_bank_listing(body, fetched_at=None, now=None):
    """Parse the World Bank's official procurement API, requiring explicit Morocco evidence."""
    fetched_at=fetched_at or datetime.now(timezone.utc).isoformat(); now=now or datetime.now(timezone.utc)
    try:data=json.loads(body or '{}')
    except (TypeError,ValueError):return []
    rows=data.get('procnotices',[])
    if isinstance(rows,dict):rows=list(rows.values())
    notices=[]
    for item in (rows if isinstance(rows,list) else []):
        if not isinstance(item,dict):continue
        notice_type=clean(item.get('notice_type','')); status=clean(item.get('notice_status',''))
        if status and normalized(status) not in ('published','active'):continue
        if not re.search(r'(?:request for (?:expression of interest|proposals?|bids?|quotations?)|invitation for (?:bids?|tenders?)|prequalification)',notice_type,re.I):continue
        if re.search(r'(?:contract award|general procurement notice|procurement plan|award)',notice_type,re.I):continue
        description=clean(item.get('bid_description','')); project=clean(item.get('project_name',''))
        raw_detail=clean(item.get('notice_text',''))
        evidence_text=' '.join((description,project,raw_detail))
        country=clean(item.get('project_ctry_name',''))
        # The query is country-scoped, but verify the returned row as well. Regional records
        # count only when Morocco is explicitly named in their own notice content.
        if normalized(country)!='morocco' and not re.search(r'\b(?:morocco|maroc|royaume du maroc)\b',normalized(evidence_text)):
            continue
        title=description or project
        if len(title)<12:continue
        deadline_raw=clean(item.get('submission_deadline_date') or item.get('submission_date') or '')
        deadline=None
        for fmt in ('%m/%d/%Y %H:%M:%S','%m/%d/%Y','%d-%b-%Y','%Y-%m-%dT%H:%M:%SZ','%Y-%m-%d'):
            try:
                parsed=datetime.strptime(deadline_raw,fmt)
                deadline=parsed.date().isoformat();break
            except ValueError:pass
        if deadline and datetime.strptime(deadline,'%Y-%m-%d').date()<now.date():continue
        published_raw=clean(item.get('noticedate','')); published=None
        for fmt in ('%d-%b-%Y','%m/%d/%Y','%Y-%m-%d'):
            try:published=datetime.strptime(published_raw,fmt).date().isoformat();break
            except ValueError:pass
        notice_id=clean(item.get('id','')); project_id=clean(item.get('project_id',''))
        reference=clean(item.get('bid_reference_no','')) or notice_id
        agency=clean(item.get('contact_organization','')) or 'World Bank-financed borrower procurement; contracting entity to verify'
        url=f"https://projects.worldbank.org/en/projects-operations/procurement-detail/{urllib.parse.quote(notice_id)}" if notice_id else 'https://projects.worldbank.org/en/projects-operations/procurement'
        deadline_time=clean(item.get('submission_deadline_time',''))
        notices.append({'sourceId':'worldbank','sourceName':'World Bank-financed procurement notices · Morocco','sourceUrl':url,'officialUrl':url,'secondarySources':[],
            'title':title,'scope':project or title,'authority':agency,'reference':reference,'projectId':project_id,'procurementType':notice_type,
            'publishedAt':published,'deadlineAt':deadline,'deadlineTime':deadline_time,'geographicScope':'Morocco (official World Bank country field)' if normalized(country)=='morocco' else 'Morocco explicitly named in notice text',
            'contractValue':None,'eligibilityCriteria':'Not established by the listing; confirm the procurement method, country eligibility and all qualification criteria in the official notice and dossier.',
            'rawListing':clean(raw_detail)[:12000] or f"{description}. Project: {project}. Country: {country}.",'evidence':f"World Bank notice {notice_id}; country: {country}; project: {project}; type: {notice_type}. {description}",
            'noticeType':'formal tender','publicationStatus':status or 'Published','competitionScope':'Unknown — review the official notice and procurement dossier.'})
    return notices

def parse_ebrd_listing(body, fetched_at=None, now=None):
    """Read explicitly open Morocco notices from EBRD's public ECEPP search results."""
    fetched_at=fetched_at or datetime.now(timezone.utc).isoformat(); now=now or datetime.now(timezone.utc)
    parser=ListingParser();parser.feed(body or '');notices=[]
    for row in parser.rows:
        text=clean(row.get('text','')); low=normalized(text)
        # ECEPP lists countries inside a bracketed project metadata cell. Requiring this
        # field avoids mistaking the word Morocco in a project title for performance country.
        meta=re.search(r'\[([^\]]+)\]',text)
        if not meta:continue
        fields=[clean(x) for x in meta.group(1).split(',')]
        if not any(normalized(x)=='morocco' for x in fields):continue
        if not re.search(r'\bopen\b',low):continue
        if not re.search(r'(?:invitation for tenders?|request for tenders?|request for proposals?|invitation for prequalification)',low):continue
        if any(term in low for term in ('general procurement notice','contract award','contract notice addendum','shortlist','cancellation')):continue
        link=next((x for x in row.get('links',[]) if 'displaynoticeid=' in x.get('href','').lower()),None)
        if not link:continue
        url=_absolute('https://ecepp.ebrd.com/delta/noticeSearchResults.html',link['href'])
        if urllib.parse.urlsplit(url).hostname!='ecepp.ebrd.com':continue
        due_matches=list(re.finditer(r'\b(\d{1,2}/\d{1,2}/\d{4})\s+(\d{1,2}:\d{2})\s+UK Time\b',text,re.I))
        deadline=None;deadline_time=''
        if due_matches:
            due=due_matches[-1]
            try:deadline=datetime.strptime(due.group(1),'%d/%m/%Y').date().isoformat();deadline_time=due.group(2)+' UK Time'
            except ValueError:pass
        if deadline and datetime.strptime(deadline,'%Y-%m-%d').date()<now.date():continue
        dates=DATE_RE.findall(text)
        published=None
        if dates:
            try:published=datetime.strptime(dates[0][0],'%d/%m/%Y').date().isoformat()
            except ValueError:pass
        title=fields[3] if len(fields)>3 else (clean(text.split(' Invitation ')[0]) or 'EBRD project procurement opportunity')
        project=fields[0] if fields else ''
        reference=clean(urllib.parse.parse_qs(urllib.parse.urlsplit(url).query).get('displayNoticeId',[''])[0])
        buyer='EBRD-financed public-sector project; contracting entity to verify in the notice'
        notices.append({'sourceId':'ebrd','sourceName':'EBRD Client e-Procurement Portal · Morocco','sourceUrl':url,'officialUrl':url,'secondarySources':[],
            'title':f'{title} — {project}' if project else title,'scope':project or title,'authority':buyer,'reference':reference,'procurementType':'EBRD '+next((x for x in ('Invitation For Tenders','Request for Tenders','Request for Proposals','Invitation For Prequalification') if normalized(x) in low),'project procurement'),
            'publishedAt':published,'deadlineAt':deadline,'deadlineTime':deadline_time,'geographicScope':'Morocco (explicit ECEPP project country)','contractValue':None,
            'eligibilityCriteria':'Not established by the listing; review the ECEPP notice and dossier. Eligibility is not assumed.','rawListing':text,'evidence':text[:1400],
            'noticeType':'formal tender','publicationStatus':'Open','competitionScope':'Review the ECEPP dossier for the exact competition and eligibility rules.'})
    return notices

def capability_assessment(notice, taxonomy):
    text=normalized(' '.join(str(notice.get(k) or '') for k in ('title','scope','evidence','rawListing','authority')))
    public_text=normalized(notice.get('authority',''))
    # Everyone who publishes on the EU register is a public buyer, even with a company form (GIZ GmbH).
    private_cue=notice.get('sourceId')!='ted' and any(term in public_text for term in PRIVATE_TERMS)
    authority_public=(notice.get('sourceId') in {'pmmp','masen','worldbank','ebrd','ted'} or any(term in public_text for term in PRIVATE_BUYERS)) and not private_cue
    if private_cue:
        return {'fit':'Low fit / excluded','fitScore':0,'fitReasons':[],'eligibilityReview':['Private-sector contracting entity inferred from its legal form; excluded by default.'],'risks':['Confirm contracting entity is public before reconsidering.'],'serviceCategories':[],'technologies':[]}
    matches=[]; services=[]; technologies=[]; reasons=[]
    for capability in taxonomy.get('capabilities',[]):
        tech=[term for term in capability.get('technologies',[]) if normalized(term) and normalized(term) in text]
        svc=[term for term in capability.get('services',[]) if normalized(term) and normalized(term) in text]
        if tech and svc:
            matches.append(capability['category']); technologies.extend(tech); services.extend(svc)
            reasons.append(f"Scope mentions {', '.join(svc[:3])} and {', '.join(tech[:3])}; both service and technology evidence are present.")
    explicit_public_notice=notice.get('noticeType')=='formal tender'
    if not explicit_public_notice:
        fit='Low fit / excluded'; reasons=['No formal public tender notice type was verified.']
    elif not authority_public:
        fit='Low fit / excluded'; reasons=['The contracting authority could not be verified as public from the notice text.']
    elif not matches:
        fit='Low fit / excluded'; reasons=['No paired energy-technology and advisory-service evidence matched the configured capability taxonomy.']
    elif len(matches)>=2 and len(set(services))>=2:
        fit='Strong potential fit'
    else:
        fit='Possible fit — review required'
    required=[]
    if re.search(r'\b(registre de commerce|commercial register|local registration|immatriculation|registration)\b',text): required.append('Local or commercial registration is mentioned; verify the exact entity/consortium requirement.')
    if re.search(r'\b(consortium|joint venture|groupement|co-traitance|consortium)\b',text): required.append('Consortium or joint-venture language is present; verify partner and lead-member rules.')
    if re.search(r'\b(turnover|chiffre d.?affaires|revenue|financial capacity|capacité financière|capacite financiere)\b',text): required.append('Turnover/financial-capacity criteria are mentioned; thresholds require document review.')
    if re.search(r'\b(certification|certificat|qualification|agrément|agrement|qualification)\b',text): required.append('Certification or qualification criteria are mentioned; validate exact evidence required.')
    if not required: required=['Eligibility, registrations, certifications and turnover thresholds are unknown until the official tender dossier is reviewed.']
    if not authority_public: required.append('Public status of the contracting entity is not verified from the available listing row.')
    if matches: required.append('Capability match is a text-based screening aid; confirm the scope against Fichtner’s current approved service profile and references.')
    return {'fit':fit,'fitScore':min(100,20*len(set(services))+10*len(set(technologies))) if matches else 0,'fitReasons':reasons,'eligibilityReview':required,'risks':['Verify the complete official dossier, eligibility rules, required references and bid deadline/time zone before deciding.'],'serviceCategories':matches,'technologies':list(dict.fromkeys(technologies))}

def stable_id(notice):
    reference=normalized(notice.get('reference',''))
    authority=normalized(notice.get('authority',''))
    # A corrected TED notice gets a new number but keeps its procedure.
    if notice.get('sourceId')=='ted' and notice.get('projectId'):key=f"ref|ted|{normalized(notice['projectId'])}"
    elif reference and notice.get('sourceId')=='worldbank':key=f"ref|worldbank|{normalized(notice.get('projectId',''))}|{reference}"
    elif reference: key=f"ref|{authority_key(notice.get('authority',''))}|{reference}"
    else:
        title=normalized(notice.get('title',''))
        path=urllib.parse.urlsplit(notice.get('officialUrl') or notice.get('sourceUrl') or '').path
        key=f"url|{path}|{authority}|{title}"
    return 'rfp-'+hashlib.sha256(key.encode()).hexdigest()[:16]

def procurement_status(notice, now=None):
    now=now or datetime.now(timezone.utc)
    # Classify the notice itself, not every phrase in its full text. Active bid
    # documents often discuss how the later contract award will be made.
    notice_label=normalized(' '.join(str(notice.get(k) or '') for k in ('noticeType','title','procurementType')))
    if notice.get('noticeType')=='cancellation' or any(term in notice_label for term in map(normalized,CANCEL_TERMS)):return 'cancelled'
    if notice.get('noticeType')=='award' or any(term in notice_label for term in ('contract award','award notice','notice of award','attribution de marche','attribution du marche')):return 'awarded'
    deadline=notice.get('deadlineAt')
    if not deadline:return 'unclear'
    if re.fullmatch(r'\d{4}-\d{2}-\d{2}',deadline):
        try: return 'closed' if datetime.strptime(deadline,'%Y-%m-%d').date()<now.date() else ('closing soon' if datetime.strptime(deadline,'%Y-%m-%d').date()<=now.date()+timedelta(days=7) else 'open')
        except ValueError:return 'unclear'
    try: due=datetime.fromisoformat(deadline.replace('Z','+00:00'))
    except ValueError:return 'unclear'
    if due<=now:return 'closed'
    return 'closing soon' if due<=now+timedelta(days=7) else 'open'

def merge_history(existing, candidates, taxonomy, now=None):
    now=now or datetime.now(timezone.utc); now_iso=now.astimezone(timezone.utc).isoformat(); records={r['id']:r for r in existing if isinstance(r,dict) and r.get('id')}
    for raw in candidates:
        notice=dict(raw); notice['id']=stable_id(notice); old=records.get(notice['id'])
        if notice.get('noticeType') in ('award','cancellation'):
            if old:
                previous_status=old.get('status'); new_status='awarded' if notice['noticeType']=='award' else 'cancelled'
                old['terminalStatus']=new_status;old['status']=new_status;old['lastSeenAt']=now_iso
                if previous_status!=new_status:
                    old.setdefault('updates',[]).append({'observedAt':now_iso,'change':'status','previous':previous_status,'current':new_status,'type':notice['noticeType'],'evidence':notice.get('evidence'),'sourceUrl':notice.get('officialUrl')})
                try:old['updatedRecently']=(now-datetime.fromisoformat(old['updates'][-1]['observedAt'].replace('Z','+00:00'))).total_seconds()<30*86400
                except (IndexError,ValueError):old['updatedRecently']=False
                old.setdefault('sourceReferences',[])
                ref={'sourceId':notice.get('sourceId'),'sourceName':notice.get('sourceName'),'url':notice.get('officialUrl') or notice.get('sourceUrl')}
                if ref not in old['sourceReferences']:old['sourceReferences'].append(ref)
            continue
        assessment=capability_assessment(notice,taxonomy)
        if assessment['fit']=='Low fit / excluded': continue
        notice.update(assessment); notice['status']=old.get('terminalStatus') if old and old.get('terminalStatus') else procurement_status(notice,now)
        notice['firstDiscoveredAt']=old.get('firstDiscoveredAt',now_iso) if old else now_iso
        notice['lastSeenAt']=now_iso
        notice['updates']=list(old.get('updates',notice.get('updates',[]))) if old else list(notice.get('updates',[]))
        notice['sourceReferences']=list(old.get('sourceReferences',notice.get('sourceReferences',[]))) if old else list(notice.get('sourceReferences',[]))
        source_ref={'sourceId':notice.get('sourceId'),'sourceName':notice.get('sourceName'),'url':notice.get('officialUrl') or notice.get('sourceUrl')}
        if source_ref not in notice['sourceReferences']:notice['sourceReferences'].append(source_ref)
        if old:
            changed=[]
            for field in ('deadlineAt','title','evidence'):
                before=old.get(field); after=notice.get(field)
                if before and after and before!=after:changed.append(field)
            if changed:
                notice['updates'].extend({'observedAt':now_iso,'change':field,'previous':old.get(field),'current':notice.get(field),'type':'amendment' if 'corrigendum' in normalized(notice.get('rawListing','')) or 'rectificatif' in normalized(notice.get('rawListing','')) else 'notice update'} for field in changed)
            for ref in old.get('sourceReferences',[]):
                if ref not in notice['sourceReferences']:notice['sourceReferences'].append(ref)
            # Preserve the original publication/discovery identity and earlier evidence.
            notice['publishedAt']=old.get('publishedAt') or notice.get('publishedAt')
            if not notice.get('evidence'):notice['evidence']=old.get('evidence','')
        notice['newToAtlas']=not old and (now-datetime.fromisoformat(notice['firstDiscoveredAt'].replace('Z','+00:00'))).total_seconds()<7*86400
        notice['updatedRecently']=bool(notice['updates'] and (now-datetime.fromisoformat(notice['updates'][-1]['observedAt'].replace('Z','+00:00'))).total_seconds()<30*86400)
        records[notice['id']]=notice
    for notice in records.values():
        notice['status']=notice.get('terminalStatus') or procurement_status(notice,now)
        try: notice['newToAtlas']=(now-datetime.fromisoformat(notice['firstDiscoveredAt'].replace('Z','+00:00'))).total_seconds()<7*86400
        except (KeyError,ValueError):notice['newToAtlas']=False
    return sorted(records.values(),key=lambda n:(n.get('status') in ('open','closing soon'),n.get('firstDiscoveredAt','')),reverse=True)

def fetch_source(source, previous=None, timeout=TIMEOUT):
    headers={'User-Agent':USER_AGENT,'Accept':'application/json,text/html,application/xhtml+xml'}
    if previous and previous.get('etag'):headers['If-None-Match']=previous['etag']
    if previous and previous.get('lastModified'):headers['If-Modified-Since']=previous['lastModified']
    req=urllib.request.Request(source['url'],headers=headers)
    try:
        with urllib.request.urlopen(req,timeout=timeout) as response:
            raw=response.read()
            try:body=raw.decode(response.headers.get_content_charset() or 'utf-8')
            except UnicodeDecodeError:body=raw.decode('cp1252','replace')
            return body,response.geturl(),response.headers
    except urllib.error.HTTPError as exc:
        if exc.code==304:return None,source['url'],exc.headers
        raise

def atomic_json(path, value):
    path.parent.mkdir(parents=True,exist_ok=True); temp=path.with_suffix(path.suffix+'.tmp')
    temp.write_text(json.dumps(value,ensure_ascii=False,indent=2)+'\n',encoding='utf-8'); temp.replace(path)

def africa_section(previous):
    # Open tenders from French-speaking Africa. A failure there must never hold back the Moroccan radar.
    try:
        from africa_tenders import refresh
        return refresh(previous)
    except Exception as exc:
        print(f'Africa tenders: not refreshed ({type(exc).__name__}: {exc}); previous section kept.')
        return previous

def main():
    taxonomy=json.loads(CAPABILITIES_FILE.read_text(encoding='utf-8')); history=json.loads(HISTORY_FILE.read_text(encoding='utf-8')) if HISTORY_FILE.exists() else []
    old_status=json.loads(STATUS_FILE.read_text(encoding='utf-8')) if STATUS_FILE.exists() else {}; previous={x.get('id'):x for x in old_status.get('sources',[]) if isinstance(x,dict)}
    fetched_at=datetime.now(timezone.utc).isoformat(); candidates=[]; statuses=[]
    for source in SOURCES:
        record={'id':source['id'],'name':source['name'],'url':source['url'],'checkedAt':fetched_at,'ok':False,'noticesParsed':0,'message':''}
        try:
            if source['id']=='ted':
                from africa_tenders import download
                import ted_morocco
                rows=ted_morocco.parse(download(ted_morocco.API,ted_morocco.PAYLOAD)); candidates.extend(rows)
                record.update(ok=True,noticesParsed=len(rows),message='Official EU register queried for Morocco; only open consultancy tenders on energy or decarbonisation are kept.'); statuses.append(record); continue
            body,final_url,response_headers=fetch_source(source,previous.get(source['id']))
            if body is None:
                prior=previous.get(source['id'],{});record.update(ok=True,noticesParsed=prior.get('noticesParsed',0),etag=prior.get('etag'),lastModified=prior.get('lastModified'),message='HTTP 304; official source listing unchanged, persistent notice history reused.')
            else:
                resolved={**source,'url':final_url}
                if source['id']=='worldbank':rows=parse_world_bank_listing(body,fetched_at)
                elif source['id']=='ebrd':rows=parse_ebrd_listing(body,fetched_at)
                else:rows=parse_listing(resolved,body,fetched_at)
                candidates.extend(rows); record.update(ok=True,noticesParsed=len(rows),etag=response_headers.get('ETag'),lastModified=response_headers.get('Last-Modified'),message='Public listing fetched; only explicit notice rows with a detail link are considered.')
                if source['id']=='unido':
                    candidates.append(current_unido_notice(body));record['noticesParsed']=max(1,record['noticesParsed']);record['message']='Official UNIDO current-opportunities listing checked; event 7000008930 is retained and its deadline is refreshed from the listing.'
                elif source['id']=='worldbank':record['message']='Official World Bank procurement API queried for Morocco; only published, live notice types with explicit Morocco evidence are considered.'
                elif source['id']=='ebrd':record['message']='Official EBRD ECEPP rows checked; only explicitly Open, active tender notices with Morocco as the project country are considered.'
        except Exception as exc:record['message']=f'Fetch or parse failed: {type(exc).__name__}: {exc}'
        statuses.append(record)
    if not any(row.get('reference')=='7000008930' for row in candidates):candidates.append(dict(UNIDO_BATTERY_NOTICE))
    merged=merge_history(history,candidates,taxonomy)
    # Expose only active, recently discovered or recently amended opportunities; retain the full history privately in the state file.
    now=datetime.now(timezone.utc); visible=[]
    for item in merged:
        try: recent=(now-datetime.fromisoformat(item.get('firstDiscoveredAt','').replace('Z','+00:00'))).days<30
        except ValueError: recent=False
        if item.get('status') in ('open','closing soon','unclear') or recent or item.get('updatedRecently'):visible.append(item)
    atomic_json(HISTORY_FILE,merged)
    previous_feed=json.loads(OPPORTUNITIES_FILE.read_text(encoding='utf-8')) if OPPORTUNITIES_FILE.exists() else {}
    atomic_json(OPPORTUNITIES_FILE,{'generatedAt':fetched_at,'definition':{'newToAtlasDays':7,'visibleDiscoveryDays':30,'text':'New to Atlas means first discovered in the last 7 days. Publication date is separate. Visible opportunities are active/unclear or discovered/updated in the last 30 days.'},'opportunities':visible,'africa':africa_section(previous_feed.get('africa') or {})})
    atomic_json(STATUS_FILE,{'generatedAt':fetched_at,'coverage':'partial','sources':statuses,'message':'Coverage includes the listed Moroccan public procurement sites and selected international financier/agency sources (UNIDO, World Bank, EBRD and the EU register TED). Monitoring is not exhaustive; check source portals and tender dossiers for the authoritative closing date and eligibility rules.'})
    print(f"RFP radar: fetched {sum(x['ok'] for x in statuses)}/{len(statuses)} sources; parsed {len(candidates)} notices; retained {len(visible)} visible opportunities.")

if __name__=='__main__':main()



