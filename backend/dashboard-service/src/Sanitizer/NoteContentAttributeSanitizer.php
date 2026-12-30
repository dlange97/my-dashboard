<?php

declare(strict_types=1);

namespace App\Sanitizer;

use Symfony\Component\HtmlSanitizer\HtmlSanitizerConfig;
use Symfony\Component\HtmlSanitizer\Visitor\AttributeSanitizer\AttributeSanitizerInterface;

/**
 * Value rules of the note allow-list (same as the web sanitizeRichText.js):
 * style keeps only the last safe `color` declaration, class keeps only `language-*`,
 * target keeps only `_blank`.
 */
final class NoteContentAttributeSanitizer implements AttributeSanitizerInterface
{
    private const SAFE_COLOR = '/^(#[0-9a-f]{3,8}|rgba?\(\s*[\d.\s,%]+\)|[a-z]{3,20})$/i';
    private const SAFE_CLASS = '/^language-[a-z0-9_+-]+$/i';

    public function getSupportedElements(): ?array
    {
        return null;
    }

    /** @return list<string> */
    public function getSupportedAttributes(): array
    {
        return ['style', 'class', 'target'];
    }

    public function sanitizeAttribute(string $element, string $attribute, string $value, HtmlSanitizerConfig $config): ?string
    {
        return match ($attribute) {
            'style' => $this->sanitizeStyle($value),
            'class' => $this->sanitizeClass($value),
            'target' => $value === '_blank' ? '_blank' : null,
            default => $value,
        };
    }

    private function sanitizeStyle(string $value): ?string
    {
        $color = null;
        foreach (explode(';', $value) as $declaration) {
            $parts = explode(':', $declaration);
            if (count($parts) < 2 || strtolower(trim($parts[0])) !== 'color') {
                continue;
            }
            $candidate = trim($parts[1]);
            if (preg_match(self::SAFE_COLOR, $candidate) === 1) {
                $color = $candidate;
            }
        }

        return $color === null ? null : 'color: ' . $color;
    }

    private function sanitizeClass(string $value): ?string
    {
        $classes = array_values(array_filter(
            preg_split('/\s+/', trim($value)) ?: [],
            static fn(string $class): bool => preg_match(self::SAFE_CLASS, $class) === 1,
        ));

        return $classes === [] ? null : implode(' ', $classes);
    }
}
