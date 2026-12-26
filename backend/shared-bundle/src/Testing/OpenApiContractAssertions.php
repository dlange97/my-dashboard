<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Testing;

use PHPUnit\Framework\Assert;

/**
 * Contract checks of a generated OpenAPI document (W4), shared by the services' tests:
 * every operation is described (summary + a 2xx/3xx response), every documented error is
 * `application/problem+json` with the Problem schema (K2), and every route of the service
 * prefix is documented.
 */
trait OpenApiContractAssertions
{
    /**
     * @param array<string, mixed> $spec    decoded OpenAPI document
     * @param list<string>         $routes  "METHOD /path" of every route that must be documented
     */
    protected static function assertOpenApiContract(array $spec, array $routes): void
    {
        $documented = [];
        foreach ($spec['paths'] ?? [] as $path => $operations) {
            foreach ($operations as $method => $operation) {
                if (!is_array($operation) || !isset($operation['responses'])) {
                    continue;
                }
                $id = strtoupper((string) $method) . ' ' . $path;
                $documented[] = $id;

                Assert::assertNotEmpty($operation['summary'] ?? '', $id . ': missing summary');
                $codes = array_map('strval', array_keys($operation['responses']));
                Assert::assertNotSame([], array_filter($codes, static fn(string $c): bool => $c[0] === '2' || $c[0] === '3'), $id . ': no success response');
                Assert::assertNotContains('default', $codes, $id . ': undocumented "default" response');

                foreach ($operation['responses'] as $code => $response) {
                    if ((int) $code < 400 || (int) $code === 503) {
                        continue;
                    }
                    $schema = $response['content']['application/problem+json']['schema']['$ref'] ?? null;
                    Assert::assertSame('#/components/schemas/Problem', $schema, sprintf('%s %s: not a Problem response', $id, $code));
                }
            }
        }

        foreach ($routes as $route) {
            Assert::assertContains($route, $documented, $route . ': route is not documented');
        }
    }

    /**
     * Keys of a serialized resource must equal the documented model properties.
     *
     * @param array<string, mixed> $spec
     * @param array<string, mixed> $serialized
     */
    protected static function assertMatchesSchema(array $spec, string $schemaName, array $serialized): void
    {
        $properties = array_keys($spec['components']['schemas'][$schemaName]['properties'] ?? []);
        $keys = array_keys($serialized);
        sort($properties);
        sort($keys);

        Assert::assertSame($properties, $keys, $schemaName . ': serialized keys differ from the OpenAPI model');
    }
}
