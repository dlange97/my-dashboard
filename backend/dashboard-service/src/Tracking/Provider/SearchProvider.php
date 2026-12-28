<?php

declare(strict_types=1);

namespace App\Tracking\Provider;

use App\Ai\AiProvider;
use Symfony\Component\DependencyInjection\Attribute\AutoconfigureTag;

#[AutoconfigureTag('app.tracking_provider')]
interface SearchProvider
{
    public function provider(): AiProvider;

    /**
     * One run, no retries (SR-T09). The key must not be kept, logged or put into an exception.
     *
     * @param float $deadline unix time after which nothing may be requested
     *
     * @throws ProviderException
     */
    public function search(#[\SensitiveParameter] string $apiKey, string $model, SearchRequest $request, float $deadline): SearchOutcome;
}
