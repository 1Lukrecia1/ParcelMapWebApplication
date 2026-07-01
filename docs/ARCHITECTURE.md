# Architektura

Dva pohledy: **jak se data dostanou do systému** (import) a **jak se obslouží
jeden požadavek z prohlížeče** (runtime). Diagramy jsou v Mermaidu (renderuje se
na GitHubu/GitLabu), pod každým je i textová verze.

---

## 1. Tok dat (import, offline)

Spouští se ručně: `docker compose exec app ./scripts/import.sh`.

```mermaid
flowchart TD
    A["config/katastr.csv<br/>(kódy k.ú.)"] --> B["import.sh<br/>cyklus přes k.ú."]
    B --> C["ATOM feed k.ú.<br/>atom.cuzk.cz/CP/datasetFeeds/…"]
    C --> D["GML.zip<br/>(INSPIRE CP, EPSG:5514)"]
    D -->|"ogr2ogr"| E["parcels_staging<br/>(EPSG:5514, 'jak přišlo')"]
    E -->|"transform.sql"| F[("parcels<br/>EPSG:3857 + GiST index")]
    F --> G["ANALYZE parcels"]
```

Textově:

```
config/katastr.csv ──▶ import.sh (pro každé k.ú.):
   1. ATOM feed  ─▶  URL na GML.zip
   2. curl + unzip  ─▶  GML (INSPIRE CP, EPSG:5514)
   3. ogr2ogr  ─▶  parcels_staging   (syrová data, 5514)
   4. transform.sql  ─▶  parcels      (čistá schéma, 3857)
   5. ANALYZE parcels
```

**Proč dva kroky (staging → parcels):** `ogr2ogr` nasype data tak, jak jsou v GML
(názvy polí dle GFS, projekce 5514). Až `transform.sql` je přemapuje na naši
schému – přejmenuje pole, dopočítá výměru v 5514 (v metrech) a geometrii převede
do 3857 pro dlaždice. Špína importu tak nikdy neteče do čisté tabulky.

**Proč tyhle projekce:**
- **EPSG:5514** (S-JTSK/Krovak, metry) – zdroj z ČÚZK; v ní se **měří výměra**.
- **EPSG:3857** (Web Mercator) – v ní se **ukládá geometrie**, aby generování
  dlaždic nic nepřepočítávalo. Měřit plochu v 3857 nejde (Mercator plochu nafoukne).

---

## 2. Tok požadavku (runtime, online)

Příklad: prohlížeč chce dlaždici `/api/tiles/15/17781/11051.mvt`.

```mermaid
flowchart LR
    Browser["MapLibre GL JS"] -->|"HTTP"| PHP["php -S"]
    PHP --> Idx["public/index.php<br/>(front controller)"]
    Idx -->|"statický soubor?"| Static["return false<br/>(server pošle soubor)"]
    Idx --> Router["Router<br/>(regex match)"]
    Router --> TC["TileController"]
    Router --> PC["ParcelController"]
    TC --> Repo["ParcelRepository"]
    PC --> Repo
    Repo -->|"ST_AsMVT / SELECT"| DB[("PostGIS")]
    DB --> Repo --> TC -->|"MVT bytes"| Browser
```

Textově:

```
Browser ─▶ php -S ─▶ index.php
   ├─ je to reálný soubor (app.js)?  ─▶ return false (server ho pošle sám)
   └─ jinak: Router.dispatch(method, path)
         ├─ /api/tiles/{z}/{x}/{y}.mvt ─▶ TileController ─▶ ParcelRepository.tile()
         ├─ /api/parcels/search        ─▶ ParcelController ─▶ ParcelRepository.search()
         ├─ /api/parcels/{id}          ─▶ ParcelController ─▶ ParcelRepository.find()
         └─ /                          ─▶ index.html
                                             │
                                   PostGIS (ST_AsMVT / SELECT)
```

**Klíč k plynulosti:** těžká práce (ořez, zjednodušení, kódování geometrie) běží
v PostGIS přes `ST_AsMVTGeom` + `ST_AsMVT`. PHP jen předá hotový binární tile.
Prohlížeč stahuje jen dlaždice ve výřezu (viz [ROZSAH ZOOMŮ](#3-plynulost)).

---

## 3. Vrstvy (kdo s kým mluví)

```mermaid
flowchart TD
    subgraph Frontend
        ML["MapLibre GL JS"]
    end
    subgraph "Backend (PHP)"
        FC["index.php"] --> R["Router"]
        R --> C["Controllers"]
        C --> Rp["ParcelRepository"]
        C --> L["Logger"]
        Rp --> Cn["Connection (PDO)"]
    end
    subgraph Data
        PG[("PostGIS")]
    end
    ML -->|"HTTP / MVT + JSON"| FC
    Cn --> PG
```

Pravidlo: každá vrstva zná jen sousední. `Controller` neví, jaké SQL se pouští
(to je v `Repository`); `Router` neví nic o databázi. Chceš změnit formát detailu
parcely → sáhneš jen do `ParcelController` + `ParcelRepository`.

---

## 4. Datový model

Tabulka `parcels` (viz [sql/schema.sql](../sql/schema.sql)):

| sloupec | typ | zdroj | poznámka |
|---|---|---|---|
| `id` | bigserial | – | PK, jde i do MVT jako feature id |
| `inspire_id` | text UNIQUE | `localId` | stabilní klíč pro `ON CONFLICT` (idempotentní import) |
| `parcel_label` | text | `label` | parcelní číslo (`1854/36`, `st. 4678`) |
| `national_ref` | text | `nationalCadastralReference` | |
| `ku_code`, `ku_name` | int, text | `config/katastr.csv` | **ne z GML** – z konfigurace importu |
| `area_m2` | double | dopočítané | `ST_Area` nad geometrií v 5514 |
| `geom` | geometry(MultiPolygon, 3857) | `geometry` | + GiST index (`parcels_geom_gix`) |

GiST index nad `geom` pohání bbox filtr `geom && ST_TileEnvelope(...)` v dotazu
na dlaždici – bez něj by každá dlaždice skenovala celou tabulku.

---

## Plynulost (shrnutí mechanismů)

| Mechanismus | Kde | Efekt |
|---|---|---|
| MVT z PostGIS (`ST_AsMVT`) | `ParcelRepository::tile` | jen viditelné parcely, kódování v DB |
| Zjednodušení dle zoomu | `ParcelRepository::tile` | méně vrcholů na vzdálených dlaždicích |
| `minzoom 13 / maxzoom 16` | `app.js` (zdroj) | pod z13 se nekreslí, nad z16 overzoom |
| GiST index | `schema.sql` | rychlý bbox filtr |
| `Cache-Control: max-age=3600` | `TileController` | opakované dlaždice z cache |
