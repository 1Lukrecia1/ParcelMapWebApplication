<?php

declare(strict_types=1);

// When invoked as the PHP built-in server's router script, let real files
// (assets, html) be served straight from disk.
$uri = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
if (PHP_SAPI === 'cli-server' && $uri !== '/' && is_file(__DIR__ . $uri)) {
    return false;
}

$autoload = __DIR__ . '/../vendor/autoload.php';
require is_file($autoload) ? $autoload : __DIR__ . '/../src/autoload.php';

use App\Controller\ParcelController;
use App\Controller\TileController;
use App\Database\Connection;
use App\Http\Router;
use App\Repository\ParcelRepository;
use App\Support\Logger;

$parcels = new ParcelRepository(Connection::get());

$router = new Router();
$parcelController = new ParcelController($parcels);
$router->get('/api/tiles/(?<z>\d+)/(?<x>\d+)/(?<y>\d+)\.mvt', [new TileController($parcels), 'show']);
$router->get('/api/parcels/search', [$parcelController, 'search']);
$router->get('/api/parcels/(?<id>\d+)', [$parcelController, 'show']);
$router->get('/api/health', static function (): void {
    header('Content-Type: application/json');
    echo json_encode(['status' => 'ok']);
});
$router->get('/', static function (): void {
    header('Content-Type: text/html; charset=utf-8');
    readfile(__DIR__ . '/index.html');
});

try {
    $router->dispatch($_SERVER['REQUEST_METHOD'] ?? 'GET', $uri);
} catch (\Throwable $e) {
    Logger::error('unhandled exception', [
        'path' => $uri,
        'message' => $e->getMessage(),
        'at' => $e->getFile() . ':' . $e->getLine(),
    ]);

    http_response_code(500);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode(['error' => 'Server error', 'message' => $e->getMessage()], JSON_UNESCAPED_UNICODE);
}
