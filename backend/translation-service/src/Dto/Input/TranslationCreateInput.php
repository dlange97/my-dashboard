<?php

declare(strict_types=1);

namespace App\Dto\Input;

use MyDashboard\Shared\Http\InputPayloadTrait;
use OpenApi\Attributes as OA;
use Symfony\Component\Validator\Constraints as Assert;

/** POST /translation/admin/translations: a key with a value for every supported locale. */
#[OA\Schema(required: ['translationKey'])]
final class TranslationCreateInput
{
    use InputPayloadTrait;

    #[Assert\NotBlank(normalizer: 'trim')]
    #[Assert\Length(max: 200)]
    #[OA\Property(example: 'common.save')]
    public ?string $translationKey;

    /** @var array<string, string>|null */
    #[Assert\All([new Assert\Type('string')])]
    #[OA\Property(description: "Value per supported locale, e.g. `{\"en\": \"Save\", \"pl\": \"Zapisz\"}`.", type: "object", additionalProperties: new OA\AdditionalProperties(type: "string"))]
    public ?array $values;

    #[OA\Property(description: "Legacy alias of `values.en`.", deprecated: true)]
    public ?string $translationValueEn;

    #[OA\Property(description: "Legacy alias of `values.pl`.", deprecated: true)]
    public ?string $translationValuePl;
}
