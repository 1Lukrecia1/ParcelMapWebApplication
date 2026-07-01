# Parcely okresu Jičín

Webová aplikace, která zobrazí katastrální parcely v okrese Jičín na mapě.
Po kliknutí na parcelu se v bočním panelu zobrazí informace o ní. Aplikace
zůstává plynulá i při zobrazení celého zvoleného rozsahu, protože parcely se
nerenderují jako velký GeoJSON, ale servírují se z databáze jako **vektorové
dlaždice (MVT)** – prohlížeč stahuje jen to, co je právě v záběru.

## Architektura

```
ČÚZK INSPIRE (ATOM, po k.ú.)
        │  scripts/import.sh  (curl + ogr2ogr, jednorázově / dávkově)
        ▼
   PostGIS  (tabulka parcels, geometrie v EPSG:3857, GiST index)
        │  ST_AsMVT  /  detail parcely
        ▼
   PHP 8.3  (tenký router + PDO)
        │  /api/tiles/{z}/{x}/{y}.mvt   ·   /api/parcels/{id}
        ▼
   MapLibre GL JS  (vektorové dlaždice + OpenStreetMap podklad)
```

**Proč takhle:** hlavní kritérium zadání je plynulost nad celým okresem.
Klíčové rozhodnutí je proto „předstáhnout data + servírovat dlaždice z PostGIS“
místo „tahat WFS živě“. `ST_AsMVT`/`ST_AsMVTGeom` ořežou a zakódují geometrie
přímo v databázi, takže PHP jen předá hotový binární tile a klient renderuje
tisíce parcel plynule. Backend tím dělá skutečnou práci (generování dlaždic,
detail parcely), což odpovídá požadavku na PHP backend.

## Struktura projektu

```
config/katastr.csv      seznam k.ú. k importu (kód;název)
scripts/import.sh       ETL: ČÚZK ATOM → GML → ogr2ogr → PostGIS
sql/schema.sql          tabulka parcels + GiST index (init DB)
sql/transform.sql       staging → parcels (mapování polí, projekce, výměra)
src/
  Http/Router.php               regex router
  Database/Connection.php       PDO připojení k PostGIS
  Repository/ParcelRepository.php  SQL (dlaždice, detail, hledání)
  Controller/TileController.php    /api/tiles – MVT
  Controller/ParcelController.php  /api/parcels – detail + search
  Support/Logger.php            strukturované logy do stderr
public/
  index.php               front controller (routing + router pro php -S)
  index.html, assets/     MapLibre frontend
```

## Předpoklady

- Docker + Docker Compose (jediná závislost pro „spustit lokálně“).

Bez Dockeru: PHP ≥ 8.2 s `pdo_pgsql`, PostgreSQL ≥ 14 s PostGIS ≥ 3.1 a GDAL
(`ogr2ogr`) pro import.

## Spuštění

```bash
# 1) Postavit a nastartovat PHP + PostGIS
docker compose up -d --build

# 2) Stáhnout a naimportovat parcely (k.ú. ze souboru config/katastr.csv)
docker compose exec app ./scripts/import.sh

# 3) Otevřít aplikaci
open http://localhost:8080
```

Import je idempotentní (`ON CONFLICT (inspire_id)`), takže ho lze spustit
opakovaně pro aktualizaci dat. Schéma databáze (`sql/schema.sql`) se vytvoří
automaticky při prvním startu kontejneru.

### Volba lokalit

Seznam katastrálních území je v [`config/katastr.csv`](config/katastr.csv)
ve formátu `kód;název`. Předvyplněno je povinné minimum:

| kód | k.ú. |
|--------|----------------|
| 659541 | Jičín (okresní město) |
| 776530 | Valdice |
| 752096 | Sobotka |
| 705128 | Nová Paka |

Pro širší pokrytí stačí přidat další řádky (kódy k.ú. lze najít v RÚIAN /
Nahlížení do KN). Import i dlaždice škálují stejně – přidání k.ú. nevyžaduje
žádnou změnu kódu.

## API

| Endpoint | Popis |
|---------------------------------|------------------------------------------|
| `GET /api/tiles/{z}/{x}/{y}.mvt` | Vektorová dlaždice s parcelami (vrstva `parcely`) |
| `GET /api/parcels/{id}`          | JSON s detailem parcely |
| `GET /api/parcels/search?q=&limit=` | Vyhledání parcel podle čísla (vč. WGS84 těžiště pro fly-to) |
| `GET /api/health`                | Health check |

## Funkce v UI

- Klik na parcelu → detail v panelu; hover → zvýraznění + tooltip s číslem.
- **Vyhledávání parcely podle čísla** s podletem kamery (`flyTo`).
- **Režim značení** – klikáním se plní seznam zajímavých parcel v panelu;
  seznam přežije reload (localStorage), položky jsou proklikávací (fly-to).
- Legenda vlevo dole vysvětluje stavy parcely (běžná / kurzor / vybraná / označená).

## Logování

Backend loguje strukturované řádky do stderr (`docker compose logs app`), včetně
času generování dlaždic – užitečné pro sledování výkonu:

```
[2026-07-01 21:22:36] INFO tile {"z":15,"x":17781,"y":11051,"bytes":68388,"ms":136.4}
[2026-07-01 21:22:37] WARNING slow tile {"z":13,...,"ms":579}
```

```bash
docker compose logs -f app                 # živý tok
docker compose logs app | grep "slow tile" # jen pomalé dlaždice
```

## Zdroj dat

**ČÚZK INSPIRE – téma Cadastral Parcels (CP)**, stahovací služba ATOM
(`https://atom.cuzk.cz/CP/datasetFeeds/CZ-00025712-CUZK_CP_<kód>.xml`).
Data jsou veřejná, zdarma, předpřipravená po katastrálních územích v GML 3.2.1
a aktualizovaná denně. To je ideální pro „předem stáhnout“ přístup.

Z INSPIRE CP bereme geometrii parcely, parcelní číslo (`label`) a národní
referenci. Výměru INSPIRE CP **nenese**, proto ji dopočítáváme z geometrie.
Zdrojová projekce je S-JTSK / Krovak (EPSG:5514, v metrech) – výměru měříme v ní,
geometrii ukládáme převedenou do EPSG:3857, aby generování dlaždic nic
nepřepočítávalo.

## Zápisník – rozhodnutí, překvapení, co dál

**Rozhodnutí**

- **MVT vektorové dlaždice z PostGIS místo GeoJSON.** Jediný způsob, jak udržet
  plynulost nad celým okresem. GeoJSON s desetitisíci parcelami by prohlížeč
  položil.
- **Předstáhnout, ne živý WFS.** WFS ČÚZK je skvělý na ad-hoc dotaz, ale jako
  live zdroj pro každý pohyb mapy by byl pomalý a křehký. ATOM předpřipravené
  soubory po k.ú. jsou pro bulk import přesně to pravé.
- **Čisté PHP bez frameworku.** Rozsah je malý (pár endpointů), tak aby byla
  vidět struktura a kvalita kódu: tenký router, repository nad PDO, controllery.
  PostGIS odvádí těžkou práci.
- **Docker Compose** kvůli triviálnímu „spustit lokálně“ – PostGIS i GDAL jsou
  jinak otravná závislost.

**Co překvapilo**

- INSPIRE CP nenese vlastníky ani druh pozemku – to jsou data z KN, která nejsou
  volně/hromadně dostupná (vyžadují placený dálkový přístup). Detail parcely
  proto staví na tom, co je veřejné: parcelní číslo, k.ú., výměra, reference.
- Názvy sloupců po `ogr2ogr` importu z GML se liší podle GFS; proto je mapování
  oddělené v `sql/transform.sql` a snadno se upraví (viz poznámka v souboru).

**Plynulost – co je v kódu**

- **Zoom-dependentní zjednodušení geometrie** (`ST_SimplifyPreserveTopology` na
  ~1 px dané dlaždice) – na blízkých zoomech tolerance ≈ 0, tvar se nemění.
- **Omezení rozsahu zoomů zdroje** (`minzoom 13`, `maxzoom 16`). Pod z13 nemá
  smysl kreslit jednotlivé parcely, nad z16 klient „overzoomuje“ a server už nic
  nepočítá. To řeší hlavní úzké hrdlo – počet objektů na vzdálených dlaždicích.
- **Cache hlavičky** na dlaždicích (`Cache-Control: max-age=3600`).
- Vestavěný `php -S` je jednovláknový, takže paralelní požadavky na dlaždice se
  serializují. Pro lokální demo to s výše uvedeným stačí; pro zátěž by se backend
  postavil za php-fpm + nginx (kód se nemění).

**Co bych s víc časem řešil jinak / přidal**

- Pokrýt celý okres a změřit časy dlaždic pod zátěží.
- Odkaz z detailu parcely do Nahlížení do KN; index nad `parcel_label` pro rychlejší
  fulltext hledání nad celým okresem.
- Pre-generování / cache dlaždic (dnes on-the-fly; pomohl by tile cache nebo
  materializovaný `mvt` sloupec).
- Testy nad repository vrstvou a CI lint (`php -l`, PHPStan).

## Další dokumentace

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) – diagramy: tok dat a tok HTTP požadavku.
- [docs/CODE_GUIDE.md](docs/CODE_GUIDE.md) – průvodce kódem po vrstvách (čím co je a proč).
