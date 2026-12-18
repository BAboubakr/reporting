# Open tenders in French-speaking Africa

`scripts/africa_tenders.py` is called once a day by `scripts/rfp_radar.py` and fills the `africa` section of `data/rfp-opportunities.json`, shown on the Tenders page next to the Moroccan notices. A failure there keeps the previous section and never blocks the Moroccan radar.

## What is kept

Only published calls with a stated deadline that has not passed, and only two kinds:

- consultancy or engineering scopes on energy projects (studies, supervision, owner's engineer, technical assistance);
- major energy works (lines, substations, power plants, storage, large electrification), scored 35 and labelled as indirect.

Awards, procurement plans, general notices, cancelled notices, individual staff posts, office purchases and notices without a deadline are dropped. A notice leaves the page when its deadline passes. If a source cannot be read, its earlier open notices stay until their deadline.

## Sources read automatically

World Bank, EBRD, EU tenders (TED), BOAD, WAPP/EEEOA, Senelec (Senegal), SBEE (Benin) and the Côte d'Ivoire public procurement portal.

Côte d'Ivoire has no public page per notice: the link opens the official list and the reference finds the notice there.

## Sources to check by hand

Listed in `MANUAL_SOURCES` with the reason, and linked under "Portal coverage" on the Tenders page. The main gaps are the African Development Bank, AFD, KfW (through GTAI), UNDP and most national portals.

## Tests

`python scripts/test_africa_tenders.py`.
