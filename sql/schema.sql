-- Runs automatically the first time the Postgres container starts
-- (mounted into /docker-entrypoint-initdb.d).

CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TABLE IF NOT EXISTS parcels (
    id           bigserial PRIMARY KEY,
    inspire_id   text UNIQUE,                       -- INSPIRE localId, stable across imports
    parcel_label text,                              -- parcelní číslo (e.g. "123/4")
    national_ref text,                              -- nationalCadastralReference
    ku_code      integer,                           -- kód katastrálního území
    ku_name      text,                              -- název katastrálního území
    area_m2      double precision,                  -- evidovaná výměra z ČÚZK
    geom         geometry(MultiPolygon, 3857) NOT NULL  -- stored in Web Mercator for cheap tiling
);

-- Spatial index drives the bbox lookup in the MVT query.
CREATE INDEX IF NOT EXISTS parcels_geom_gix ON parcels USING gist (geom);
CREATE INDEX IF NOT EXISTS parcels_ku_idx   ON parcels (ku_code);
