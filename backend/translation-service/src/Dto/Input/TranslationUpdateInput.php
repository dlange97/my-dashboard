<?php

declare(strict_types=1);

namespace App\Dto\Input;

use MyDashboard\Shared\Http\InputPayloadTrait;
use OpenApi\Attributes as OA;
use Symfony\Component\Validator\Constraints as Assert;

/** PUT /translation/admin/translations/{key}: empty or absent locale values keep the current value. */
final class TranslationUpdateInput
{
    use InputPayloadTrait;

    /** @var array<string, string>|null */
    #[Assert\All([new Assert\Type('string')])]
    #[OA\Property(description: "Value per supported locale, e.g. `{\"en\": \"Save\", \"pl\": \"Zapisz\"}`.", type: "object", additionalProperties: new OA\AdditionalProperties(type: "string"))]
    public ?array $values;

    #[OA\Property(description: "Legacy alias of `values.en`.", deprecated: true)]
    public ?string $translationValueEn;

    #[OA\Property(description: "Legacy alias of `values.pl`.", deprecated: true)]
    public ?string $translationValuePl;
}
