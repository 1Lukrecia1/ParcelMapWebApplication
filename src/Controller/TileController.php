<?php

declare(strict_types=1);

namespace App\Controller;

use App\Repository\ParcelRepository;
use App\Support\Logger;

final class TileController
{
    /** Tiles slower than this (ms) are logged as a warning – a hint to tune the query. */
    private const SLOW_TILE_MS = 500.0;

    public function __construct(private ParcelRepository $parcels)
    {
    }

    /** @param array{z: string, x: string, y: string} $params */
    public function show(array $params): void
    {
        $z = (int) $params['z'];
        $x = (int) $params['x'];
        $y = (int) $params['y'];

        if ($z < 0 || $z > 22 || $x < 0 || $y < 0) {
            Logger::warning('tile rejected: out of range', ['z' => $z, 'x' => $x, 'y' => $y]);
            http_response_code(400);
            return;
        }

        $start = microtime(true);
        $mvt = $this->parcels->tile($z, $x, $y);
        $ms = round((microtime(true) - $start) * 1000, 1);

        $context = ['z' => $z, 'x' => $x, 'y' => $y, 'bytes' => strlen($mvt), 'ms' => $ms];
        if ($ms >= self::SLOW_TILE_MS) {
            Logger::warning('slow tile', $context);
        } else {
            Logger::info('tile', $context);
        }

        header('Content-Type: application/vnd.mapbox-vector-tile');
        header('Cache-Control: public, max-age=3600');

        if ($mvt === '') {
            http_response_code(204); // no parcels in this tile
            return;
        }

        echo $mvt;
    }
}
