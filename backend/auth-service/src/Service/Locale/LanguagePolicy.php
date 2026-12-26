<?php

declare(strict_types=1);

namespace App\Service\Locale;

use MyDashboard\Shared\Validation\Violation;

final class LanguagePolicy
{
    /** @var list<string> */
    private const SUPPORTED_LANGUAGES = ['en', 'pl'];

    public function normalizeOrFail(mixed $value): string
    {
        $lang = strtolower(trim((string) $value));
        if (!in_array($lang, self::SUPPORTED_LANGUAGES, true)) {
            throw Violation::exception('language', sprintf('Unsupported language. Use: %s.', implode(', ', self::SUPPORTED_LANGUAGES)), $value);
        }

        return $lang;
    }
}
