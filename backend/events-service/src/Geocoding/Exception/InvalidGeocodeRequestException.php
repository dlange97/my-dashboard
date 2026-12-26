<?php

declare(strict_types=1);

namespace App\Geocoding\Exception;

/**
 * 400 with a stable `code`: invalid_query, query_too_short, query_too_long, invalid_coordinates,
 * unknown_parameter, invalid_language. The message never echoes the rejected value.
 */
final class InvalidGeocodeRequestException extends \RuntimeException
{
    public function __construct(public readonly string $problemCode, string $message)
    {
        parent::__construct($message);
    }
}
