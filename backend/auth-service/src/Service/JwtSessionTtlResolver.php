<?php

declare(strict_types=1);

namespace App\Service;

use App\Repository\JwtSessionSettingRepository;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Throwable;

/**
 * Session lifetime = refresh token TTL (contract K1): the newest JwtSessionSetting,
 * otherwise JWT_SESSION_TTL (default 30 days). The access JWT uses JWT_TOKEN_TTL instead.
 */
final class JwtSessionTtlResolver
{
    private const MIN_TTL_SECONDS = 300;
    private const MAX_TTL_SECONDS = 31536000;

    public function __construct(
        private readonly JwtSessionSettingRepository $settingRepository,
        private readonly LoggerInterface $logger,
        #[Autowire('%env(int:JWT_SESSION_TTL)%')] private readonly int $fallbackTtlSeconds,
    ) {
    }

    public function resolve(): int
    {
        try {
            $fromSetting = $this->settingRepository->findLatest()?->getTtlSeconds();
            if (is_int($fromSetting)) {
                return $this->normalize($fromSetting);
            }
        } catch (Throwable $e) {
            $this->logger->warning('Failed to resolve JWT session TTL from persisted settings. Falling back to configured TTL.', [
                'exception' => $e,
            ]);
        }

        return $this->normalize($this->fallbackTtlSeconds);
    }

    private function normalize(int $ttlSeconds): int
    {
        if ($ttlSeconds < self::MIN_TTL_SECONDS) {
            return self::MIN_TTL_SECONDS;
        }

        if ($ttlSeconds > self::MAX_TTL_SECONDS) {
            return self::MAX_TTL_SECONDS;
        }

        return $ttlSeconds;
    }
}
