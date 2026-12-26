<?php

declare(strict_types=1);

namespace App\Dto\Input;

use MyDashboard\Shared\Http\InputPayloadTrait;
use OpenApi\Attributes as OA;
use Symfony\Component\Validator\Constraints as Assert;

/**
 * PUT /dashboard/settings/ai-integrations/{provider}. The API key is WRITE-ONLY.
 *
 * Validation messages are static (never `{{ value }}`): a rejected key must not end up in a response or a log.
 * The vendor specific rules (character set, length bounds) are applied by AiIntegrationService.
 */
#[OA\Schema(description: 'All fields optional on update; `apiKey` is required when the integration does not exist yet.')]
final class AiIntegrationInput
{
    use InputPayloadTrait;

    // An empty string means "keep the stored key", so it is exempt from the rules.
    #[Assert\When(expression: 'value !== ""', constraints: [
        new Assert\Length(min: 20, max: 512, minMessage: 'The API key is too short.', maxMessage: 'The API key is too long.'),
        new Assert\Regex(pattern: '/^[\x21-\x7E]+$/D', message: 'The API key may contain only printable ASCII characters without spaces.'),
    ])]
    #[OA\Property(description: 'Write-only secret, 20-512 printable ASCII characters, no spaces. Empty or absent on update = keep the stored key.', writeOnly: true)]
    public ?string $apiKey;

    #[Assert\Length(max: 100, maxMessage: 'The model name is too long.')]
    #[Assert\Regex(pattern: '/^[A-Za-z0-9][A-Za-z0-9._:-]*$/D', message: 'The model name may contain only letters, digits and . _ : - and must start with a letter or digit.')]
    #[Assert\Regex(pattern: '/\.\./', match: false, message: 'The model name must not contain "..".')]
    #[OA\Property(description: 'Model name (<= 100 characters, [A-Za-z0-9._:-]); null or empty = vendor default.', nullable: true)]
    public ?string $model;

    #[OA\Property(description: 'Whether the integration may be used.')]
    public ?bool $enabled;

    /**
     * Never reveal the key through var_dump / dd / the profiler.
     * @return array<string, mixed>
     */
    public function __debugInfo(): array
    {
        return [
            'apiKey' => $this->provided('apiKey') ? '[redacted]' : null,
            'model' => $this->provided('model') ? $this->model : null,
            'enabled' => $this->provided('enabled') ? $this->enabled : null,
        ];
    }

    public function __serialize(): array
    {
        throw new \LogicException('The AI integration input must never be serialized.');
    }
}
