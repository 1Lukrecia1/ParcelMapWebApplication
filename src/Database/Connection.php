<?php

declare(strict_types=1);

namespace App\Database;

use PDO;

/**
 * Lazily-created, process-wide PDO connection to PostGIS.
 */
final class Connection
{
    private static ?PDO $pdo = null;

    public static function get(): PDO
    {
        if (self::$pdo === null) {
            $dsn  = getenv('DB_DSN')      ?: 'pgsql:host=localhost;port=5432;dbname=parcels';
            $user = getenv('DB_USER')     ?: 'parcels';
            $pass = getenv('DB_PASSWORD') ?: 'parcels';

            self::$pdo = new PDO($dsn, $user, $pass, [
                PDO::ATTR_ERRMODE            => PDO::ERRMODE_EXCEPTION,
                PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
                PDO::ATTR_EMULATE_PREPARES   => false,
            ]);
        }

        return self::$pdo;
    }
}
