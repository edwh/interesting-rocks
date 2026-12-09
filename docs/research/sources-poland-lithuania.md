# Openly licensed sources of interesting places: Częstochowa, Kraków, Vilnius and Kaunas

Research of 9 December 2026. The request named "czestochowa, krakow, Vilnius, kalnas". "Kalnas" came through
dictation. I have read it as **Kaunas**, Lithuania's second city. (Kalnas is not a city; the word means "hill" in
Lithuanian.)

"Around each city" means a circle 30 km across from the centre, which is about as far as a day out reaches.
Counts are for that circle unless a line says otherwise. Every licence below was read on the source's own page
today, except where the text says the page could not be read.

How the counts were made. They come from one or two small queries per source, sent as
`places-research/0.1 (data source survey)`. The Wikidata Query Service was limiting each client to one request a
minute, and the main Overpass server returned errors. So Wikidata and OpenStreetMap were counted through the QLever
endpoints run by the University of Freiburg (`qlever.dev/api/wikidata` and `qlever.dev/api/osm-planet`). These are
read-only copies: Wikidata from the dump of 23 November 2026 with live updates, and OpenStreetMap from the planet
file of 30 November 2026. The licences of the data do not change. Nothing was bulk-downloaded and nothing was kept.

## Summary

All four cities can have a good map today from the two sources the map already uses, **Wikidata (CC0)** and
**OpenStreetMap (ODbL)**. Both are rich here. They hold kinds of place that Britain's layers lack: more than 1,000
wayside shrines around Kraków, hundreds of wayside crosses, Lithuanian hill forts, Jewish heritage and the Kraków
Jura's rocks and caves.

Poland also has three national registers under open terms, each with stable identifiers and positions:

- the **heritage register** (NID);
- the **natural monuments** register (GDOŚ CRFOP);
- the **geosites** register (PIG-PIB).

Lithuania's national registers are not usable yet. The heritage register (KVR) carries conflicting licence
statements, one of them "non-commercial use only". The Lithuanian government portals also refused connections from
here (see below). For Vilnius and Kaunas, use Wikidata and OpenStreetMap, which already carry many Lithuanian
register numbers.

**Best first step.** Run the existing OSM and Wikidata layers over a Poland and Lithuania extract with the bounds
widened. Add one new layer, "Wayside shrines and crosses". Then add the GDOŚ natural monuments to "Notable trees"
and the PIG-PIB geosites to "Interesting rocks".

| Source | Kinds of place | Licence | Kraków | Częstochowa | Vilnius | Kaunas |
|---|---|---|---|---|---|---|
| Wikidata | Heritage buildings, art, rocks, caves, hill forts, synagogues, wooden churches, trees, museums | CC0 | 8,755 items with positions; 2,993 with a Polish register number | 2,038; 388 with a register number | 3,337; 149 with a Lithuanian register code, 95 with a nature code | 2,326; 95 register, 60 nature |
| OpenStreetMap | Artwork, memorials and plaques, wayside shrines and crosses, natural monuments, rocks, caves, hill forts, museums | ODbL 1.0 | 394 artworks, 705 memorials, 1,090 shrines, 346 crosses, 1,006 natural monuments | 82, 159, 240, 242, 40 | 386, 219, 49, 102, 11 | 267, 206, 20, 109, 6 |
| NID heritage register (dane.gov.pl table, and shapefiles from the NID map portal) | Registered historic buildings, parks, cemeteries, archaeological sites | CC BY 4.0 (dane.gov.pl); "free of charge and for any use" (NID) | about 1,700 to 1,900 entries inside the city (by proxy, see below) | about 180 to 210 inside the city | n/a | n/a |
| GDOŚ CRFOP natural monuments | Protected trees, avenues, boulders, rocks, springs, caves | CC0 1.0 (dane.gov.pl); GDOŚ allows commercial and non-commercial reuse | 1,669 (box about 60 km across) | 871 (same size box) | n/a | n/a |
| PIG-PIB geosites (CRGP) | Outcrops, rocks, erratics, caves, quarries, karst | CC BY 4.0 (dane.gov.pl) | 152 (box) | 96 (box) | n/a | n/a |
| NID Monuments of History and UNESCO sites (WFS, shapefile) | The top national designations | CC BY 4.0 | a handful of large areas (not counted) | Jasna Góra (not counted) | n/a | n/a |
| Wikimedia Commons | Photos, and positions for subjects with no dataset (murals, shrines) | Per photo | over 500 geotagged files within 2 km of each centre (the limit of one request) | | | |
| Open Plaques | Plaques | PDDL 1.0 | 35 | 0 | 3 | 0 |

The Lithuanian natural heritage cadastre (STVK) says "for commercial and non-commercial use". It may become
usable, but only its view service could be confirmed from here.

## The sources in detail

### Wikidata

- **What and who.** The Wikimedia community's database. It is already the map's main source.
- **Licence.** CC0 1.0 ("All structured data from the main, Property, Lexeme, and EntitySchema namespaces is
  available under the Creative Commons CC0 License", https://www.wikidata.org/wiki/Wikidata:Licensing). No
  attribution is required and nothing binds a derived database. The map already credits it.
- **Identifiers that matter here.**
  - P3424, Polish cultural heritage register number (the NID register).
  - P4115, INSPIRE ID. Polish items carry the NID `PL.1.9.ZIPOZ...` or CRFOP `PL.ZIPOP...` code, the same key as
    the national files.
  - P1435, heritage designation. Near the four cities: "immovable monument in Poland" 3,553; "municipal immovable
    monument in Poland" 222; "Historical monument of Poland" 7.
  - P10040, Lithuanian Heritage Registry code. Its formatter is `https://kvr.kpd.lt/heritage/Pages/KVRDetail.aspx?lang=lt&MC=$1`.
  - P11879, Lithuanian protected object ID, from the protected areas cadastre (STVK). Its formatter is
    `https://stvk.lt/map/S$1`.
- **Counts within 30 km.**

  | Kind | Kraków | Częstochowa | Vilnius | Kaunas |
  |---|---|---|---|---|
  | All items with a position | 8,755 | 2,038 | 3,337 | 2,326 |
  | With a photo (P18) | 4,918 | 1,046 | 1,678 | 1,219 |
  | Polish register number / Lithuanian register code | 2,993 | 388 | 149 | 95 |
  | Lithuanian nature object code | n/a | n/a | 95 | 60 |
  | Artwork, sculpture, statue or monument | 274 | 25 | 59 | 20 |
  | Rock or rock formation | 439 | 108 | 0 | 0 |
  | Cave or rock shelter | 318 | 48 | 0 | 0 |
  | Hill fort | 2 | 0 | 45 | 61 |
  | Mound | 11 | 0 | 11 | 3 |
  | Remarkable tree | 1 | 0 | 22 | 20 |
  | Glacial erratic or boulder | 0 | 1 | 8 | 9 |
  | Wayside shrine or cross | 21 | 2 | 0 | 0 |
  | Wooden church | 18 | 10 | 0 | 0 |
  | Synagogue | 40 | 3 | 7 | 9 |
  | Jewish cemetery | 8 | 9 | 5 | 7 |
  | Memorial | 69 | 6 | 18 | 10 |
  | Museum or gallery | 144 | 13 | 39 | 22 |
  | Holy well or spring | 30 | 0 | 2 | 2 |

- **Inside the city boundary** (items whose located-in chain, P131, reaches the city): Kraków 4,368, with 1,877
  register numbers; Częstochowa 525, with 208. Vilnius 534 and Kaunas 270 look low because many Lithuanian items
  stop at the district municipality rather than the city.
- **English.** Of the register items near Kraków, 1,250 of 2,993 have an English label, and only 91 have an English
  Wikipedia article. Near Częstochowa it is 185 of 388, with 5 articles. Lithuanian register items do better: 123 of
  149 have English labels near Vilnius, and 81 of 95 near Kaunas.
- **Quality.** Polish heritage items were bulk-created from the NID register, so positions are generally good. They
  are weak on monuments, plaques and wayside shrines (21 shrines near Kraków, against 1,090 in OpenStreetMap).
  Lithuanian heritage coverage is thin: about 150 register codes near Vilnius, against roughly 26,000 register
  entries nationally (2025 figure, Compendium of Cultural Policies). Hill forts are well covered.

### OpenStreetMap

- **Licence.** ODbL 1.0, "© OpenStreetMap contributors" (https://www.openstreetmap.org/copyright). The map already
  complies. A derived database must stay under ODbL, as it does now.
- **How to get it.** Geofabrik extracts (sizes read today): Małopolskie 204 MB, Śląskie 188 MB, Lithuania 225 MB,
  all of Poland 2.1 GB. Use `https://download.geofabrik.de/europe/poland/malopolskie-latest.osm.pbf` and
  `.../europe/lithuania/lithuania-latest.osm.pbf`. Częstochowa's 30 km also reaches Łódzkie, and Kraków's reaches
  Śląskie, so take Poland whole or merge regions. Vilnius's 30 km circle touches the Belarus border. Only Lithuania's
  extract is needed, but a circle filter would also include Belarusian ground.
- **Counts within 30 km** (planet of 30 November 2026):

  | Tag | Kraków | Częstochowa | Vilnius | Kaunas |
  |---|---|---|---|---|
  | `tourism=artwork` | 394 | 82 | 386 | 267 |
  | of which `artwork_type=statue` / `sculpture` | 129 / 115 | 29 / 14 | 40 / 207 | 22 / 135 |
  | of which `artwork_type=mural` / `graffiti` | 62 / 4 | 20 / 9 | 23 / 10 | 9 / 69 |
  | `historic=memorial` | 705 | 159 | 219 | 206 |
  | `memorial=plaque` | 209 | 40 | 54 | 12 |
  | `memorial=war_memorial` | 41 | 16 | 12 | 34 |
  | `memorial=stolperstein` | 0 | 2 | 19 | 11 |
  | `historic=monument` | 63 | 19 | 0 | 0 |
  | `historic=wayside_shrine` | 1,090 | 240 | 49 | 20 |
  | `historic=wayside_cross` | 346 | 242 | 102 | 109 |
  | `historic=archaeological_site` | 65 | 4 | 76 | 65 |
  | `archaeological_site=fortification` (hill forts) | 21 | 3 | 44 | 58 |
  | `archaeological_site=tumulus` | 12 | 0 | 24 | 0 |
  | `denotation=natural_monument` | 1,006 | 40 | 11 | 6 |
  | named `natural=tree` | 39 | 8 | 28 | 23 |
  | `natural=stone` | 144 | 11 | 110 | 18 |
  | `natural=rock` | 112 | 4 | 3 | 0 |
  | `natural=cave_entrance` | 129 | 102 | 0 | 0 |
  | named `natural=spring` | 94 | 23 | 38 | 17 |
  | `historic=boundary_stone` | 12 | 24 | 0 | 0 |
  | `religion=jewish` | 27 | 9 | 10 | 10 |
  | `tourism=museum` / `gallery` | 123 / 40 | 22 / 3 | 89 / 23 | 67 / 2 |
  | any `historic=*` | 3,479 | 868 | 567 | 468 |
  | `historic=*` with `wikidata=*` | 451 | 39 | 100 | 95 |
  | `historic=*` with `name:en` | 80 | 5 | 80 | 20 |
  | `ref:inspire` (NID or CRFOP code) | 1,043 | 53 | 0 | 0 |
  | `ref:lt:kpd` (Lithuanian register code) | 0 | 0 | 333 | 180 |

- **New to the map.** Wayside shrines (`historic=wayside_shrine`) and crosses are the standout, and Lithuanian
  cross-crafting (on UNESCO's intangible heritage list) is among the crosses. Also new: hill forts tagged
  `archaeological_site=fortification` (note: not `=hillfort`, which returned 0 here), Stolpersteine and the
  natural-monument trees. `ref:lt:kpd` and `ref:inspire` join OSM objects to the national registers without
  copying them.
- **Quality.** OSM is the densest source for small things (shrines, plaques, sculptures). Kraków's natural
  monuments in OSM look like an import from the national register and may be out of date; prefer GDOŚ for those
  and use OSM for names and photos. English names are rare (`name:en` on 80 historic objects near Kraków).

### Wikimedia Commons

- **What.** Photos, already used by the map. Polish heritage photos are plentiful because Poland has run Wiki Loves
  Monuments (as "Wiki Lubi Zabytki") since 2011.
- **Licence.** Per file. Keep the map's present rule: CC BY, CC BY-SA, CC0 or public domain, with a named author.
  Non-commercial and no-derivatives files are dropped.
- **How much.** Geosearch returned its maximum of 500 geotagged files within 2 km of each of the four centres, so
  there are more than that.
- **Monument lists.** The Wiki Loves Monuments heritage database (`heritage.toolforge.org/api`) has 77,133 Polish
  entries, 52,878 of them with positions. Kraków has 1,668 (1,204 positioned, 1,338 with a photo) and Częstochowa
  178 (157, 170). It has no Lithuanian entries. The lists are Polish Wikipedia pages (CC BY-SA 4.0) copied from the
  NID register. Use Wikidata P3424 rather than the lists, to avoid share-alike on the copied text.

### Open Plaques

- **Licence.** PDDL 1.0 (public domain), as already used.
- **How much.** Poland 80 plaques in all, Kraków 35. Lithuania 3, all in Vilnius. Częstochowa and Kaunas have none.
  It is a minor source here; OSM `memorial=plaque` is the main one.

### NID: the register of monuments (Narodowy Instytut Dziedzictwa)

- **What and who.** The National Heritage Board of Poland publishes the register kept by the voivodeship
  conservators. Book A holds immovable monuments (buildings, parks, cemeteries, wooden churches, manors,
  fortifications). Book C holds archaeological sites (hill forts, barrows). It maps to "Listed buildings" and
  "Prehistoric sites". The national record (krajowa ewidencja) and the municipal records are larger and include
  lesser buildings and roadside shrines.
- **Licence, table data.** dane.gov.pl lists "Rejestr zabytków nieruchomych" (https://dane.gov.pl/dataset/1130) and
  "Rejestr zabytków archeologicznych" (https://dane.gov.pl/dataset/210). Both have `license_name: CC BY 4.0` and
  the portal's default CC BY 4.0 condition set (read through `https://api.dane.gov.pl/1.4/datasets/1130` today).
  Attribution: credit "Narodowy Instytut Dziedzictwa", link the licence and say what was changed. Polish open-data
  law also expects reusers to state the source and when the data was made and obtained. There is no share-alike.
- **Licence, positions.** NID's download guide (https://nid.pl/wp-content/uploads/2025/12/instrukcja-pobierania-danych-na-portalu-mapowym-nid.pdf,
  read today) says: "Dane wektorowe dla zabytków nieruchomych i archeologicznych wpisanych do rejestru zabytków oraz
  ujętych w krajowej ewidencji zabytków można pobrać bezpłatnie i do dowolnego wykorzystania" ("can be downloaded
  free of charge and for any use"). This names no licence. Treat it as permission for any use with credit to NID.
  NID's own register page (https://nid.pl/en/zasoby/rejestr-zabytkow-zasoby/) states no licence and carries
  "© 2020 Narodowy Instytut Dziedzictwa All rights reserved" in its footer. That page is about the site, not the
  data, but it is a reason to ask NID for a line in writing (nid@nid.pl).
- **How to get it.**
  - CSV, all of Poland, quarterly: `https://api.dane.gov.pl/media/resources/20261002/V_OTWARTE_DANE_ZESTWIENIE_ZRN.csv`
    (29 MB, data of 30 September 2026). The text is Windows-1250, not UTF-8.
  - Columns: `INSPIRE_ID`, protection form, location accuracy, name, dating, function, material, style, documents,
    entry date, voivodeship, county, gmina, town, street, number, and a link to zabytek.pl. **No coordinates.**
  - JSON of the same rows: `https://api.zabytek.gov.pl/nidrestapi/api/data/geoportal/otwarteDaneZestawienieZrn?format=json`.
  - Positions come as shapefiles (EPSG:2180) per gmina from the map portal https://mapy.zabytek.gov.pl/nid/. Turn on
    the layer "Dane do pobrania", choose "Właściwości obiektu" and click the gmina. This is a manual download. The
    WMS behind it (`usluga.zabytek.gov.pl/DaneZabytki/...`) answered 401, and no register WFS was found.
  - Kraków and Częstochowa are one gmina each. The 30 km rings add about 15 to 20 gminas each.
- **Monuments of History and UNESCO.** WFS `https://usluga.zabytek.gov.pl/INSPIRE_WFS_MHD/service.svc/get` and
  `.../INSPIRE_WFS_WHD/...`, or shapefiles at `https://mapy.zabytek.gov.pl/dane/PomnikiHistorii/PomnikiHistorii.zip`
  and `.../UNESCO/UNESCO.zip`. The CSV is at https://dane.gov.pl/dataset/168 (CC BY 4.0). These are few and large
  areas (Kraków's historic centre, Wieliczka, Jasna Góra) and are useful for "Highlights".
- **How much.** I did not download the national file to count it. By proxy: 1,877 Wikidata items with a register
  number inside Kraków, and 1,668 entries on the Kraków Wiki Loves Monuments lists, which copy the register.
  Częstochowa: 208 and 178.
- **Quality.** Updated quarterly. NID calls its data indicative, "often an interpretation" of the conservators'
  registers. Addresses can be out of date. The stable id is the INSPIRE id, for example
  `PL.1.9.ZIPOZ.NID_N_12_BK.12345`. Names and descriptions are in Polish only.
- **Do not use zabytek.pl content.** Its terms (https://zabytek.pl/en/regulamin, read today) license NID's photos
  and descriptions as CC BY-NC-ND 3.0 (§ 6(1)(10)), allow use "only for non-commercial and non-profit-making
  purposes" (§ 9(1)), and forbid "computer code, scripts, or software automating the downloading of data" (§ 11(2)).
  Linking to a zabytek.pl page from a place card is fine. The CSV's `LINK` column gives the address.

### GDOŚ: Centralny Rejestr Form Ochrony Przyrody (natural monuments)

- **What and who.** The General Directorate for Environmental Protection keeps the reference register of protected
  nature. Natural monuments (pomniki przyrody) are mostly single old trees and avenues, with some boulders, rocks,
  springs and caves. They map to "Notable trees" and "Interesting rocks". Also held: documentation sites
  (stanowiska dokumentacyjne, mostly geological) and nature reserves.
- **Licence.**
  - dane.gov.pl dataset 471, "Centralny Rejestr Form Ochrony Przyrody", has `license_name: CC0 1.0`. So does the
    GDOŚ Geoserwis entry, dataset 485.
  - The GDOŚ reuse page (https://www.gov.pl/web/gdos/ponowne-wykorzytanie-informacji, read today) says that, unless
    stated otherwise, GDOŚ "zapewnia możliwość wykorzystywania utworu lub bazy danych, do celów komercyjnych i
    niekomercyjnych", including changes and derived works.
  - The WFS capabilities give Fees "brak" and AccessConstraints "brak" (none).
  - No attribution is required. Credit "GDOŚ, Centralny Rejestr Form Ochrony Przyrody" anyway.
- **How to get it.** WFS `https://sdi.gdos.gov.pl/wfs`, layer `GDOS:PomnikiPrzyrody` (GeoServer; GeoJSON or zipped
  shapefile; EPSG:2180). GDOŚ publishes per-voivodeship download links filtered on `kodinspire` (12 Małopolskie,
  24 Śląskie). Fields: `kodinspire` (stable id, for example `PL.ZIPOP.1393.PP.1261011.905`), type, object (`drzewo`
  and so on), name (often empty), species, date created, and a link to the CRFOP page. There are no photos.
- **How much.** 1,669 in a box about 60 km across around Kraków, and 871 around Częstochowa. Most are unnamed single
  trees. The highlights would be the named ones, and boulders and rocks.
- **Quality.** Points, sometimes approximate. GDOŚ ran a project to check positions. Some monuments have been
  felled but not yet struck off.

### PIG-PIB: Centralny Rejestr Geostanowisk Polski (geosites)

- **What and who.** The Polish Geological Institute's register of geosites: outcrops, rock tors, erratic boulders,
  caves, karst and quarries. It has more than 3,700 nationally. It maps to "Interesting rocks". The Kraków and
  Częstochowa Jura is one of Poland's richest areas.
- **Licence.** dane.gov.pl dataset 572 (https://dane.gov.pl/pl/dataset/572) has `license_name: CC BY 4.0` with the
  default CC BY 4.0 conditions. The WFS capabilities give no fees or constraints. Credit "Państwowy Instytut
  Geologiczny – PIB, Centralny Rejestr Geostanowisk Polski" and link the licence.
- **How to get it.** WFS 2.0 `https://cbdgmapa.pgi.gov.pl/arcgis/services/geosrodowisko/geostanowiska/MapServer/WFSServer`,
  type `geosrodowisko_geostanowiska:CRGP_-_geostanowiska`, EPSG:2180. Fields include `KDGID` (stable id), name,
  object type, gmina, protection state, condition, and modification date. Descriptions and photos are in the web
  application only (geostanowiska.pgi.gov.pl); their reuse terms were not checked.
- **How much.** 152 in a box about 60 km across around Kraków, and 96 around Częstochowa.
- **Quality.** Dataset metadata last changed in November 2023. Records are dated. Names are in Polish capitals
  (for example "CALICHE NA ZAKRZÓWKU") and need tidying.

### Lithuania: the Register of Cultural Property (KVR, Kultūros paveldo departamentas)

- **What.** The national register of cultural property: buildings, hill forts, burial grounds, sacred places,
  monuments, memorials and sites. It has about 26,000 immovable entries (2025, Compendium of Cultural Policies).
  It would map to "Listed buildings", "Prehistoric sites" and "War memorials".
- **Licence: conflicting. Not usable yet.**
  - The geoportal.lt metadata for the dataset "Kultūros vertybių registras" (record
    `{EE3C3CB6-3A50-F548-2326-30BFB5AA535F}`, dated 3 April 2026, read today through
    `https://www.geoportal.lt/metadata-catalog/rest/document?id=...`) says "Tik nekomercinis naudojimas /
    Non-commercial use only".
  - The INSPIRE "Protected sites" download that merges KVR with the protected areas cadastre
    (`{18916178-97CC-4D4E-88AB-1E6A7D10957E}`) says "Nenaudotina komercijai / Not for commercial use".
  - Search-engine copies of data.gov.lt dataset pages show CC BY 4.0 for two XLSX extracts (datasets 2192 and
    "kulturos-vertybiu-registras"). One copy of a newer entry (2945) shows a non-commercial note.
  - **I could not read data.gov.lt, get.data.gov.lt, kvr.kpd.lt or kpd.lrv.lt from here.** All of them returned a
    firewall block page or HTTP 403/500, so these claims are not verified.
  - Ask the Cultural Heritage Department (centras@kpd.lt) which terms apply to the spatial data.
- **Meanwhile.** OpenStreetMap carries `ref:lt:kpd` on 333 objects near Vilnius and 180 near Kaunas, and Wikidata
  carries P10040 on 149 and 95. Linking to `kvr.kpd.lt` by code needs no permission.

### Lithuania: protected areas cadastre, natural heritage objects (STVK, Valstybinė saugomų teritorijų tarnyba)

- **What.** The State Service for Protected Areas keeps the cadastre. Natural heritage objects include old trees,
  boulders (Lithuania has many large glacial erratics), springs, outcrops and geomorphological features. About 700
  are state-protected (2022). They map to "Notable trees" and "Interesting rocks".
- **Licence.** The geoportal.lt metadata for the cadastre (`{64904973-0B51-967D-D639-FFA6C51EA6F1}`, dated
  1 December 2026, read today) says "Komerciniam ir nekomerciniam naudojimui / For commercial and non-commercial
  use", with the use-constraint code "copyright". That reads as reuse allowed, but no named licence or attribution
  wording is given. A search-engine copy of data.gov.lt dataset 789 shows CC BY 4.0 (not readable from here).
  Ask VSTT to confirm. Default: credit "Valstybinė saugomų teritorijų tarnyba, STVK".
- **How to get it.** Only a WMS view service could be confirmed. The data.gov.lt "storage API" could not be reached.
  The INSPIRE Atom file `https://inspire-geoportal.lt/resources/atom/ps/data/AnnexI_PROTECTED_SITES.zip` carries
  the non-commercial note above, so do not use it.
- **Meanwhile.** Wikidata P11879 links 95 objects near Vilnius and 60 near Kaunas. OSM has 110 `natural=stone` near
  Vilnius.

### Lithuania: Geological Survey geotopes (Lietuvos geologijos tarnyba)

- **What.** Geotopes: geologically unique outcrops, boulders, springs and landforms. They map to "Interesting rocks".
- **Licence.** The geoportal.lt record "Geotopai (WMS peržiūros paslauga)" (`{2968F32B-0093-2AD9-7292-53BFB78D7D38}`)
  gives only "license / copyright". Search copies of data.gov.lt dataset 1326 ("Geotopų sąrašas (katalogas)") show
  CC BY 4.0. The LGT e-service for the geotope map has its own licence that bars passing data on without the same
  terms. Not verified, and contradictory. Ask LGT.
- **How to get it.** WMS only, `https://www.geoportal.lt/mapproxy/lgt_geotopai/GetMap.ashx`. A picture service
  cannot feed the map.

### Lithuania: other national open files on geoportal.lt

- **"Lietuvos religinis paveldas"** (Religious heritage of Lithuania). A 2013 shapefile of places of worship (churches,
  Orthodox churches, synagogues, kenesas) with building material, so wooden churches can be found. It was compiled
  by Vilnius University from the KVR database. Download:
  `https://www.geoportal.lt/download/opendata/religinis_paveldas/religinis_paveldas.zip`. It sits in geoportal.lt's
  open data section, whose general text says open data there is under CC BY 4.0. But the record itself says only
  "copyright", and it is 13 years old. Ask before use.
- **"TIC lankytinų vietų žemėlapio duomenys"** (tourist information centres' map of places to visit, refreshed
  6 December 2026). Monuments, hill forts, museums and viewpoints, with names and short descriptions. Download:
  `https://www.geoportal.lt/download/opendata/TIC/TIC_lankytinos_vietos.zip`. The record says only "copyright", and
  the data.gov.lt licence (dataset 3552) could not be read. Ask before use.
- geoportal.lt's open data page (https://www.geoportal.lt/geoportal/atviri-duomenys, read today) says open data
  there is "Creative Commons Attribution 4.0" and requires crediting the author, linking the licence and noting
  changes. It also says to check each dataset's metadata for use restrictions, which is why the two files above are
  held back.

### City sources

- **Kraków, MSIP (msip.krakow.pl).** "Zabytki miasta Krakowa" (dataset 1365) covers the conservation zones, small
  architecture and green heritage. It is an ArcGIS MapServer, not marked as open data. Its use is "zgodne z
  regulaminem MSIP". The regulamin (https://msip.krakow.pl/?dok_id=228972, read today) names no licence. It allows
  downloads only of data classed "OPEN DATA - Pobieralne" (clause 20). It requires credit as "Gmina Miejska Kraków,
  Portal MSIP Obserwatorium (https://msip.krakow.pl)" (clause 7). It forbids putting the map services on the market
  commercially (clause 8), and continuous organised reuse needs written consent (clause 9). **Not usable** without
  the city's agreement, and it adds little over the NID register.
- **Kraków, municipal record of monuments** (gminna ewidencja zabytków, published in the city's BIP). These are
  official documents, which Polish copyright law (art. 4) leaves outside copyright. They are address lists without
  coordinates, so they only help to check the NID file.
- **Częstochowa.** The municipal record of monuments is a set of address cards in the city BIP
  (https://bip.czestochowa.pl/artykuly/71570/gminna-ewidencja-zabytkow-miasta-czestochowy). The city's new
  geoportal (2024) has no monuments or memorials data for download. Nothing usable beyond the national sources.
- **Vilnius, "Vilniaus DNR" (ID Vilnius).** A city history portal with an unofficial but full register of
  sculptures and memorial plaques: 751 in early 2025, including removed ones. Its data is listed on the national
  portal as `get.data.gov.lt/datasets/gov/id_vilnius` (table "Skulptūros ir atminimo lentos"). The licence could not
  be read, because the portal blocks this client. If it is CC BY 4.0, as most data.gov.lt datasets are, this is the
  best source for Vilnius plaques and sculptures. Ask ID Vilnius. The city's GitHub (github.com/vilnius) has no
  heritage or art data.
- **Kaunas, "Atviras GIS"** (https://open-kplanas.opendata.arcgis.com/, Kauno planas). It holds 25 datasets: noise,
  schools, a green-space and tree inventory, and the UNESCO modernist area. It has nothing on monuments, plaques or
  art, and no licence is shown on the items. The tree inventory is street trees, not notable ones.

## Not usable, and why

| Source | Why not |
|---|---|
| zabytek.pl (NID portal) descriptions and photos | CC BY-NC-ND 3.0 for NID content; "only for non-commercial and non-profit-making purposes"; automated downloading forbidden (§ 11(2)). Links only. |
| Lithuanian KVR spatial data and the INSPIRE protected sites file | Metadata says "Non-commercial use only" / "Not for commercial use". Conflicts with CC BY 4.0 shown elsewhere. Hold until KPD answers. |
| Kraków MSIP heritage layers | Not classed as open data. Use per the MSIP regulamin only, which bars commercial redistribution and needs consent for organised reuse. |
| Virtual Shtetl (sztetl.org.pl, POLIN Museum) | Its terms page returned HTTP 403 here. Search copies of the regulamin say all intangible property rights are reserved, with no open licence. Ask POLIN if Jewish heritage descriptions are wanted; use Wikidata and OSM for positions. |
| ESJF, European Jewish Cemeteries Initiative (esjf-cemeteries.org) | Footer: "Copyright - All Rights Reserved - ESJF". The survey database is free to view, not to reuse. |
| Foundation for the Documentation of Jewish Cemeteries (cmentarze-zydowskie.pl), maceva.lt | Could not be reached from here; no licence seen. Do not use without asking. |
| piliakalniai.lt (Lithuanian hill forts) | "© 2026 Visos teisės saugomos" (all rights reserved). |
| Gervė's Kaunas art map (gerve.lt/kauno-meno-zemelapis) | "© Visos teisės saugomos". |
| Ąžuolynas Library e-directory of Kaunas commemorations (atminimas.azuolynobiblioteka.lt) | "© Kauno apskrities viešoji Ąžuolyno biblioteka"; no open licence. Worth asking: it is the best plaque list for Kaunas. |
| modernizmasateiciai.lt and kaunasarchitecture.lt (Kaunas modernism) | "Copyright ©"; no open licence (the second was unreachable). |
| Street Art Cities (streetartcities.com) | Terms grant "personal, non-commercial transitory viewing only" and forbid "public display". |
| Polska Niezwykła (polskaniezwykla.pl) | "Wszystkie prawa zastrzeżone. Żadna część ani całość serwisu nie może być reprodukowana". |
| Fotopolska.eu, polska-org.pl | "© Copyright Neo & Siloy" with no open licence on the front page; polska-org.pl returned 403. Photos have their own owners. |
| Szlak Architektury Drewnianej (drewniana.malopolska.pl, mapymalopolski.pl) | No licence found; photos credited to the regional authority's archive. The 253 wooden buildings are better taken from Wikidata (wooden church, P3424) and OSM. |
| In Your Pocket, city tourism sites, cityescapist and similar guides | Editorial content, all rights reserved. |
| Atlas Obscura | Owner's rule: never used. |
| Google Street View, Mapillary images, other street-level imagery | Owner's rule: no scraping of street-level imagery. |
| Lithuanian Geological Survey geotope map e-service (lgt.lt) | Its own licence bars passing data on without the same terms; WMS picture only. |

## What the pipeline would need

Britain is built into several places.

1. **Data bounds in the app.**
   - `core/src/geo/cell.ts` enforces latitude 49.8 to 61 and longitude -10.7 to 2 (`BOUNDS`).
   - `core/src/reports/validate.ts` (`BOX`) and `core/src/sync/merge.ts` (`bad_pos`) reject positions outside them.
   - The grid itself (origin 49° N, 11° W, 2,048 columns of 0.02°) reaches 29.96° E, so Vilnius (25.3° E) fits
     without renumbering cells. Only the bounds need to grow (or become a list of boxes).
   - The file says a change to its constants needs a new `schemaVersion` and `pointsFormat`. Check whether
     `BOUNDS` counts.
2. **Fetch filters.**
   - Wikidata queries filter on the UK: `wdt:P17 wd:Q145` and excluding Northern Ireland `Q26` in
     `scripts/layers/interests/queries/wikidata-theme.rq`, `scripts/layers/artwork/fetch.mjs`,
     `scripts/layers/warmemorials/fetch.mjs` and the rocks queries.
   - OSM fallbacks use `area["ISO3166-1"="GB"]`, and fixed UK boxes appear in `scripts/layers/plaques/build_plaques.py`,
     `scripts/layers/rocks/run.py` and `scripts/layers/writers/final.py`.
   - Make the area a parameter: a country (Q36 Poland, Q37 Lithuania) plus a circle, or a list of boxes, per
     region.
3. **The OSM extract.**
   - `scripts/osm/fetch-extract.sh` downloads only the Geofabrik United Kingdom file.
   - Let it take a list of extracts (Poland or Małopolskie with Śląskie and Łódzkie, and Lithuania) and either merge
     them with `osmium merge` or index each.
   - `scripts/osm/filters.txt` needs `nwr/historic` (already there, so shrines and crosses come free) plus
     `nwr/denotation=natural_monument` and `nwr/memorial`.
   - The existing Overpass QL files then answer from the new extract unchanged, apart from the GB area line.
4. **Labels and languages.**
   - Every Wikidata query asks for `wikibase:language "en"` only. More than half the Polish register items have no
     English label, and they would show a bare Q-number. Use `"en,pl,lt,mul"`, and keep the original-language name
     as well as any English one.
   - The place record and card would need a second name field, for example "Kościół św. Andrzeja" beside "St
     Andrew's Church".
   - The "Highlights" rule counts an English Wikipedia article. Only 91 of 2,993 register items near Kraków have one,
     so the rule should also count Polish and Lithuanian Wikipedia.
5. **Characters.** The app bundles Latin and Latin-extended subsets (`mobile/app/assets/fonts/fonts.css`, range
   `U+0100-02BA`...). These cover every Polish letter (ą ć ę ł ń ó ś ź ż) and every Lithuanian one (ą č ę ė į š ų ū
   ž). No font change is needed. Search folding (`core/src/text/fold.ts`) already maps ł to l, which has no Unicode
   decomposition. The Lithuanian letters decompose normally.
6. **Coordinates.** The Polish national services publish in EPSG:2180, and Lithuanian ones in EPSG:3346 (LKS-94).
   pyproj 3.7 and `cs2cs` are installed. Ask the WFS for EPSG:4326 where it allows (GeoServer and ArcGIS both do),
   or reproject. `scripts/osgb.mjs` is British-grid-only.
7. **Places near.** `core/src/ports/geocoder.ts` and `js/from.js` call postcodes.io, which knows only the UK.
   Poland and Lithuania need another geocoder. Nominatim has a usage policy that forbids heavy use, so use it only
   on an explicit tap. "Use my location" works anywhere.
8. **Offline basemap.** `scripts/app/basemap/gb-ni-z9-20261208.pmtiles` covers Great Britain and Northern Ireland
   only. A second extract (Poland and Lithuania, zoom 0 to 9) would add a few megabytes. Check
   `scripts/app/budgets.json`.
9. **Layer text and credits.**
   - "Listed buildings" describes English, Scottish and Welsh grades. Either add a "Registered monuments (Poland)"
     layer, or generalise the layer and keep the grade per country.
   - New attribution lines are needed: "Narodowy Instytut Dziedzictwa (CC BY 4.0)", "GDOŚ CRFOP (CC0)" and
     "PIG-PIB CRGP (CC BY 4.0)".
   - The README usage-rights table and `scripts/layers/SOURCES.md` would gain the new sources.
10. **Stable ids.** These fit the existing `src` pattern:
    - `nid PL.1.9.ZIPOZ.NID_N_12_BK.12345` (NID register);
    - `crfop PL.ZIPOP.1393.PP.1261011.905` (natural monuments);
    - `crgp 898` (geosites);
    - `kvr 16073` (Lithuanian register code, from OSM or Wikidata);
    - `stvk 123` (Lithuanian natural heritage).
11. **A new layer.** "Wayside shrines and crosses" (`historic=wayside_shrine`, `historic=wayside_cross`, Wikidata
    Q3395121, Q2309609, Q14552192 and Q16473426 "roofed pole"). It has about 2,200 places around the four cities.
    Highlights are those with a photo or a register number. Britain has a few hundred wayside crosses in OSM too, so
    the layer would not be Poland-only.

Fetching with the existing tools:

- `python3 scripts/layers/interests/run.py` and the other fetchers can run unchanged once the area is a parameter.
- The three Polish registers need small new fetchers in the style of `scripts/layers/listed-scotland/fetch.py`. Each
  would do one WFS GetFeature per voivodeship or box, write `scripts/work/layers/*.json` with `src` and the fetch
  date, and keep the raw response in `scripts/work/raw/`.
- The NID register's positions need the manual per-gmina shapefile download (about 35 files for both cities). The
  shapefiles would be joined to the CSV on `INSPIRE_ID`.

## Questions only the owner can settle

1. **Is the map's scope still Britain, with these four cities as an add-on, or is it becoming "interesting places
   anywhere"?** Default: add the four cities as regions with their own bounds and layers, and keep the British
   layers as they are.
2. **Is the app commercial?** It is free and AGPL, but Lithuania's KVR metadata says "non-commercial use only", and
   any future paid tier would matter. Default: treat the app as possibly commercial and do not use non-commercial
   data.
3. **Write to the Lithuanian bodies (KPD for the register, VSTT for natural heritage, LGT for geotopes, ID Vilnius
   for the sculptures and plaques) to ask for the licence in writing?** Default: yes, one short email each, sent by
   the owner. Until they answer, use Wikidata and OSM only for Vilnius and Kaunas.
4. **Ask NID to confirm that "do dowolnego wykorzystania" covers redistribution in an app, and how to credit it?**
   Default: use the data now under the dane.gov.pl CC BY 4.0 terms, credit "Narodowy Instytut Dziedzictwa", and send
   the question anyway.
5. **Should place names show in Polish or Lithuanian, in English, or both?** Default: the local name first, with
   English beneath where Wikidata or OSM has one. Do not machine-translate.
6. **Is "Wayside shrines and crosses" wanted as a new layer?** Default: yes, as it is the largest new kind of place,
   and include Britain's wayside crosses.
7. **Should Jewish heritage (synagogues, cemeteries, Stolpersteine) be its own layer or sit in existing ones?**
   Default: no new layer yet. Synagogues go with listed buildings, cemeteries and Stolpersteine with memorials, all
   from Wikidata and OSM.
8. **How far is "around" each city?** Default: 30 km, clipped to the country (Vilnius's circle touches Belarus).
9. **Which geocoder replaces postcodes.io outside the UK?** Default: Nominatim, on an explicit search only, with its
   attribution. Look at a self-hosted Photon index if use grows.
