-- Move one cadastral unit from the ogr2ogr staging table into the canonical
-- parcels table. import.sh passes :ku (code) and :ku_name via `psql -v`.
--
-- Staging geometry is in EPSG:5514 (metres): area is measured there, geometry is
-- reprojected to 3857 for tiling. INSPIRE CP doesn't carry an evidenced area, so
-- we derive it from the polygon.

INSERT INTO parcels (inspire_id, parcel_label, national_ref, ku_code, ku_name, area_m2, geom)
SELECT
    s.localid,
    s.label,
    s.nationalcadastralreference,
    :ku::integer,
    :'ku_name',
    ROUND(ST_Area(s.geom)::numeric, 0),
    ST_Transform(ST_Multi(ST_CollectionExtract(ST_MakeValid(s.geom), 3)), 3857)
FROM parcels_staging s
WHERE s.geom IS NOT NULL
ON CONFLICT (inspire_id) DO UPDATE SET
    parcel_label = EXCLUDED.parcel_label,
    national_ref = EXCLUDED.national_ref,
    area_m2      = EXCLUDED.area_m2,
    geom         = EXCLUDED.geom;

DROP TABLE IF EXISTS parcels_staging;
