<?php

declare(strict_types=1);

namespace App\Shopping;

use Symfony\Component\HttpKernel\CacheWarmer\CacheWarmerInterface;

/**
 * W6-06: generates the classifier index at cache warmup (image build / deploy), so the first request
 * of a PHP process does not pay for building it. Optional warmer: a failure only means "build lazily".
 */
final class ShoppingCategoryIndexWarmer implements CacheWarmerInterface
{
    public function __construct(private readonly ShoppingCategoryClassifier $classifier)
    {
    }

    public function isOptional(): bool
    {
        return true;
    }

    public function warmUp(string $cacheDir, ?string $buildDir = null): array
    {
        $this->classifier->warmUp();

        return [];
    }
}
