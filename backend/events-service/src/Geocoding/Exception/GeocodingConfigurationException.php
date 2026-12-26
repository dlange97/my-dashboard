<?php

declare(strict_types=1);

namespace App\Geocoding\Exception;

/** Invalid geocoder configuration (GEOCODING_* env). The message names the rule, never a user value. */
final class GeocodingConfigurationException extends \RuntimeException
{
}
