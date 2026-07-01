<?php

declare(strict_types=1);

namespace App\Controller;

use App\Repository\ParcelRepository;
use App\Support\Logger;

final class ParcelController
{
    public function __construct(private ParcelRepository $parcels)
    {
    }

    /** @param array{id: string} $params */
    public function show(array $params): void
    {
        header('Content-Type: application/json; charset=utf-8');

        $id = (int) $params['id'];
        $parcel = $this->parcels->find($id);

        if ($parcel === null) {
            Logger::warning('parcel not found', ['id' => $id]);
            http_response_code(404);
            echo json_encode(['error' => 'Parcel not found'], JSON_UNESCAPED_UNICODE);
            return;
        }

        Logger::info('parcel detail', ['id' => $id, 'ku' => $parcel['ku_code'] ?? null]);
        echo json_encode($parcel, JSON_UNESCAPED_UNICODE);
    }

    /** GET /api/parcels/search?q=<číslo>&limit=<n> */
    public function search(array $params): void
    {
        header('Content-Type: application/json; charset=utf-8');

        $query = trim((string) ($_GET['q'] ?? ''));
        $limit = (int) ($_GET['limit'] ?? 10);

        $results = $this->parcels->search($query, $limit);

        Logger::info('parcel search', ['q' => $query, 'results' => count($results)]);
        echo json_encode($results, JSON_UNESCAPED_UNICODE);
    }
}
