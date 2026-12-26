<?php

declare(strict_types=1);

namespace App\Service;

use App\Repository\TranslationRepository;
use App\Service\Locale\LocaleStrategyInterface;

/**
 * Translations available before login (GET /translation/public/{locale}): login, request access,
 * set password, checkout. Only keys whose prefix is on the allow-list
 * (`app.translation.public_prefixes`) are exposed; everything else needs a JWT and an instance.
 *
 * Why prefixes and not a per-key flag: the pre-login screens already use their own key namespaces,
 * so no migration or admin UI is needed, and exposing a new namespace is a reviewed config change.
 */
final class PublicTranslationCatalogue
{
    /** @param list<string> $prefixes */
    public function __construct(
        private readonly TranslationRepository $repository,
        private readonly LocaleStrategyInterface $localeStrategy,
        private readonly array $prefixes,
    ) {
    }

    /** @return array<string, string>|null null when the locale is not supported */
    public function forLocale(string $locale): ?array
    {
        $locale = strtolower(trim($locale));
        if (!in_array($locale, $this->localeStrategy->supportedLocales(), true)) {
            return null;
        }

        return $this->repository->getFlatMapByLocaleAndPrefixes($locale, $this->prefixes);
    }

    /** @return list<string> */
    public function prefixes(): array
    {
        return $this->prefixes;
    }
}
