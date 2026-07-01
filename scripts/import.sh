#!/usr/bin/env bash
#
# Downloads INSPIRE Cadastral Parcels (CP) for every cadastral unit listed in
# config/katastr.csv and loads them into PostGIS.
#
# Per unit:
#   1. fetch the ATOM dataset feed   https://atom.cuzk.cz/CP/datasetFeeds/CZ-00025712-CUZK_CP_<code>.xml
#   2. pull the GML.zip it points to
#   3. ogr2ogr the CadastralParcel layer into a staging table (reprojected to 3857)
#   4. merge staging -> parcels via sql/transform.sql
#
# Run it from inside the app container:
#   docker compose exec app ./scripts/import.sh
#
set -euo pipefail

PGHOST="${DB_HOST:-localhost}"
PGPORT="${DB_PORT:-5432}"
PGDB="${DB_NAME:-parcels}"
PGUSER="${DB_USER:-parcels}"
export PGPASSWORD="${DB_PASSWORD:-parcels}"

PG_CONN="host=$PGHOST port=$PGPORT dbname=$PGDB user=$PGUSER"
ATOM_BASE="https://atom.cuzk.cz/CP/datasetFeeds"

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
WORKDIR="$(mktemp -d)"
trap 'rm -rf "$WORKDIR"' EXIT

while IFS=';' read -r KU_CODE KU_NAME; do
    KU_CODE="$(echo "$KU_CODE" | tr -d '[:space:]')"
    [ -z "$KU_CODE" ] && continue
    case "$KU_CODE" in \#*) continue ;; esac

    echo ">> Katastrální území $KU_CODE ($KU_NAME)"

    feed="$ATOM_BASE/CZ-00025712-CUZK_CP_${KU_CODE}.xml"
    zip_url="$(curl -fsSL "$feed" | grep -oE 'https://[^"<> ]+\.zip' | head -n1 || true)"
    if [ -z "$zip_url" ]; then
        echo "   !! no GML download link in $feed — skipping"
        continue
    fi

    curl -fsSL "$zip_url" -o "$WORKDIR/$KU_CODE.zip"
    unzip -o -q "$WORKDIR/$KU_CODE.zip" -d "$WORKDIR/$KU_CODE"
    gml="$(find "$WORKDIR/$KU_CODE" -type f \( -iname '*.gml' -o -iname '*.xml' \) | head -n1)"

    # Source CRS is S-JTSK / Krovak (EPSG:5514, metres). We keep it in staging so
    # area can be measured correctly; reprojection to 3857 happens in transform.sql.
    ogr2ogr -f PostgreSQL "PG:$PG_CONN" \
        "$gml" \
        -nln parcels_staging -overwrite \
        -nlt PROMOTE_TO_MULTI \
        -lco GEOMETRY_NAME=geom \
        CadastralParcel

    psql "$PG_CONN" -v ON_ERROR_STOP=1 \
        -v ku="$KU_CODE" -v ku_name="$KU_NAME" \
        -f "$ROOT_DIR/sql/transform.sql"
done < "$ROOT_DIR/config/katastr.csv"

echo ">> Updating planner statistics…"
psql "$PG_CONN" -c "ANALYZE parcels;"
echo ">> Done."
