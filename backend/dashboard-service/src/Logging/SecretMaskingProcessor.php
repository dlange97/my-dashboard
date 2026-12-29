<?php

declare(strict_types=1);

namespace App\Logging;

use Monolog\LogRecord;
use Monolog\Processor\ProcessorInterface;

/**
 * Last line of defence against secrets in logs (W9, SR-8). Masks, in message, context and extra:
 *  - the VALUE of any key named like a secret (apiKey, api_key, key, secret, token, password, authorization,
 *    ciphertext, encrypted...);
 *  - strings that look like vendor API keys (`sk-...`, `AIza...`) or like a stored ciphertext (`v1:<base64>`).
 * The primary protections are #[\SensitiveParameter], static validation messages and never logging request bodies;
 * this processor only catches what slips through.
 */
final class SecretMaskingProcessor implements ProcessorInterface
{
    private const MASK = '[redacted]';
    private const SECRET_KEY = '/(api[_-]?key|secret|token|passw|authorization|cipher|encrypted|credential)/i';
    private const SECRET_VALUE = '/\b(?:sk-[A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{20,}|v[1-9][0-9]{0,2}:[A-Za-z0-9+\/]{40,}={0,2})/';

    public function __invoke(LogRecord $record): LogRecord
    {
        return $record->with(
            message: $this->maskString($record->message),
            context: $this->maskArray($record->context),
            extra: $this->maskArray($record->extra),
        );
    }

    /**
     * @param array<array-key, mixed> $data
     *
     * @return array<array-key, mixed>
     */
    private function maskArray(array $data, int $depth = 0): array
    {
        foreach ($data as $key => $value) {
            if (is_string($key) && preg_match(self::SECRET_KEY, $key) === 1 && !is_bool($value) && $value !== null) {
                $data[$key] = self::MASK;
            } elseif (is_string($value)) {
                $data[$key] = $this->maskString($value);
            } elseif (is_array($value) && $depth < 6) {
                $data[$key] = $this->maskArray($value, $depth + 1);
            }
        }

        return $data;
    }

    private function maskString(string $value): string
    {
        return preg_replace(self::SECRET_VALUE, self::MASK, $value) ?? self::MASK;
    }
}
