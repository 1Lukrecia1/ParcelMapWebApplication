<?php

declare(strict_types=1);

namespace App\Support;

/**
 * Minimal structured logger. Writes one line per event to stderr, which the PHP
 * built-in server forwards to `docker compose logs app`. Context is appended as
 * compact JSON so lines stay greppable, e.g.
 *
 *   [2026-07-01 21:30:00] INFO tile {"z":15,"x":17781,"y":11051,"bytes":68388,"ms":131.4}
 */
final class Logger
{
    public static function info(string $message, array $context = []): void
    {
        self::write('INFO', $message, $context);
    }

    public static function warning(string $message, array $context = []): void
    {
        self::write('WARNING', $message, $context);
    }

    public static function error(string $message, array $context = []): void
    {
        self::write('ERROR', $message, $context);
    }

    private static function write(string $level, string $message, array $context): void
    {
        $line = sprintf('[%s] %s %s', date('Y-m-d H:i:s'), $level, $message);

        if ($context !== []) {
            $line .= ' ' . json_encode($context, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        }

        error_log($line);
    }
}
