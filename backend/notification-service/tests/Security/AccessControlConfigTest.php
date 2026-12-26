<?php

declare(strict_types=1);

namespace App\Tests\Security;

use PHPUnit\Framework\TestCase;
use Symfony\Component\Yaml\Yaml;

/**
 * Guards the access_control contract: write access to notification settings
 * (global e-mail templates) requires platform.manage (SEC-02), read access settings.view.
 */
final class AccessControlConfigTest extends TestCase
{
    /** @var list<array<string, mixed>> */
    private array $rules;

    protected function setUp(): void
    {
        /** @var array{security: array{access_control: list<array<string, mixed>>}} $config */
        $config      = Yaml::parseFile(__DIR__ . '/../../config/packages/security.yaml');
        $this->rules = $config['security']['access_control'];
    }

    public function testSettingsReadRequiresSettingsView(): void
    {
        $rule = $this->firstMatchingRule('/notification/settings/templates', 'GET');

        self::assertStringContainsString("'settings.view'", (string) ($rule['allow_if'] ?? ''));
    }

    /** @return iterable<string, array{string}> */
    public static function writeMethods(): iterable
    {
        foreach (['POST', 'PUT', 'PATCH', 'DELETE'] as $method) {
            yield $method => [$method];
        }
    }

    #[\PHPUnit\Framework\Attributes\DataProvider('writeMethods')]
    public function testSettingsWriteRequiresPlatformManage(string $method): void
    {
        $rule = $this->firstMatchingRule('/notification/settings/templates/resource-shared-note', $method);

        self::assertStringContainsString("'platform.manage'", (string) ($rule['allow_if'] ?? ''));
    }

    /** @return array<string, mixed> */
    private function firstMatchingRule(string $path, string $method): array
    {
        foreach ($this->rules as $rule) {
            $pattern = '#' . str_replace('#', '\#', (string) $rule['path']) . '#';
            if (preg_match($pattern, $path) !== 1) {
                continue;
            }

            /** @var list<string> $methods */
            $methods = $rule['methods'] ?? [];
            if ($methods === [] || in_array($method, $methods, true)) {
                return $rule;
            }
        }

        self::fail(sprintf('No access_control rule matches %s %s', $method, $path));
    }
}
