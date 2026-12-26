<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Http;

/**
 * Request DTO helper for `#[MapRequestPayload]` (contract K2/W4).
 *
 * DTO properties are public, typed and WITHOUT defaults: the serializer only initializes the
 * fields sent by the client. That keeps PATCH semantics ("absent" differs from "null") without
 * sentinels:
 * - `provided('field')`: the client sent the field (possibly null);
 * - `toArray()`: only the sent fields, nested DTOs converted recursively.
 * Validator constraints on an absent field see `null` (NotBlank/NotNull report it as missing: 422).
 */
trait InputPayloadTrait
{
    public function provided(string $field): bool
    {
        return property_exists($this, $field) && (new \ReflectionProperty($this, $field))->isInitialized($this);
    }

    /** @return array<string, mixed> */
    public function toArray(): array
    {
        $result = [];
        foreach ((new \ReflectionObject($this))->getProperties(\ReflectionProperty::IS_PUBLIC) as $property) {
            if ($property->isStatic() || !$property->isInitialized($this)) {
                continue;
            }
            $result[$property->getName()] = self::exportValue($property->getValue($this));
        }

        return $result;
    }

    private static function exportValue(mixed $value): mixed
    {
        if (is_object($value) && method_exists($value, 'toArray')) {
            return $value->toArray();
        }
        if (is_array($value)) {
            return array_map(self::exportValue(...), $value);
        }

        return $value;
    }
}
