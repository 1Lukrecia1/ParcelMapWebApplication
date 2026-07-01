<?php

declare(strict_types=1);

namespace App\Repository;

use PDO;

final class ParcelRepository
{
    public function __construct(private PDO $db)
    {
    }

    /**
     * Render a single Mapbox Vector Tile (MVT) for the given XYZ tile, straight
     * from PostGIS. ST_AsMVTGeom + ST_AsMVT do the clipping and encoding inside
     * the database, so the browser only ever downloads the parcels that fall in
     * the current viewport — this is what keeps the whole district fluid.
     */
    public function tile(int $z, int $x, int $y): string
    {
        // Simplify to roughly one MVT pixel of ground resolution: invisible at the
        // given zoom, but drops most vertices on far-out tiles (the whole-district
        // view). At high zoom the tolerance tends to zero, so shapes stay intact.
        $tolerance = (40075016.6855785 / 2 ** $z) / 4096;

        $sql = <<<'SQL'
            WITH bounds AS (
                SELECT ST_TileEnvelope(:z, :x, :y) AS env
            ),
            mvt AS (
                SELECT
                    p.id,
                    p.parcel_label,
                    ST_AsMVTGeom(
                        ST_SimplifyPreserveTopology(p.geom, :tol),
                        bounds.env, 4096, 64, true
                    ) AS geom
                FROM parcels p, bounds
                WHERE p.geom && bounds.env
            )
            SELECT ST_AsMVT(mvt, 'parcely', 4096, 'geom') AS tile
            FROM mvt
            WHERE geom IS NOT NULL
            SQL;

        $stmt = $this->db->prepare($sql);
        $stmt->execute([':z' => $z, ':x' => $x, ':y' => $y, ':tol' => $tolerance]);
        $row = $stmt->fetch(PDO::FETCH_NUM);

        // pdo_pgsql hands bytea back as a stream resource.
        $tile = $row[0] ?? null;
        if (is_resource($tile)) {
            $tile = stream_get_contents($tile);
        }

        return is_string($tile) ? $tile : '';
    }

    /**
     * Full detail for one parcel, shown in the side panel on click.
     *
     * @return array<string, mixed>|null
     */
    public function find(int $id): ?array
    {
        $sql = <<<'SQL'
            SELECT
                id,
                parcel_label,
                national_ref,
                ku_code,
                ku_name,
                ROUND(area_m2::numeric, 0)                          AS area_m2,
                ROUND(ST_Area(ST_Transform(geom, 5514))::numeric, 0) AS computed_area_m2
            FROM parcels
            WHERE id = :id
            SQL;

        $stmt = $this->db->prepare($sql);
        $stmt->execute([':id' => $id]);

        return $stmt->fetch(PDO::FETCH_ASSOC) ?: null;
    }

    /**
     * Search parcels by number (label). Prefix matches rank first, then shorter
     * labels. Returns each hit with a WGS84 centroid so the map can fly to it.
     *
     * @return list<array<string, mixed>>
     */
    public function search(string $query, int $limit = 10): array
    {
        $query = trim($query);
        if ($query === '') {
            return [];
        }

        $limit = max(1, min(50, $limit));

        $sql = <<<SQL
            SELECT
                id,
                parcel_label,
                ku_code,
                ku_name,
                ST_X(ST_Transform(ST_Centroid(geom), 4326)) AS lon,
                ST_Y(ST_Transform(ST_Centroid(geom), 4326)) AS lat
            FROM parcels
            WHERE parcel_label ILIKE :contains
            ORDER BY
                (parcel_label ILIKE :prefix) DESC,
                length(parcel_label),
                parcel_label
            LIMIT $limit
            SQL;

        $stmt = $this->db->prepare($sql);
        $stmt->execute([
            ':contains' => '%' . $query . '%',
            ':prefix' => $query . '%',
        ]);

        return $stmt->fetchAll(PDO::FETCH_ASSOC);
    }
}
