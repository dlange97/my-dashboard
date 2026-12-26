<?php

declare(strict_types=1);

namespace App\Tests\Functional;

/**
 * K8: PATCH /dashboard/shopping-lists/{listId}/products/{productId}/bought with `shopping.view`.
 */
final class ShoppingBoughtTest extends DashboardWebTestCase
{
    private const VIEW_ONLY = ['dashboard.view', 'shopping.view'];

    public function testViewerOfSharedListCanTickProductOff(): void
    {
        $list    = $this->createList('owner');
        $product = $list['products'][0];
        $this->shareListDirectly($list['id'], ['viewer']);
        $viewer = $this->token('viewer', self::VIEW_ONLY);

        $response = $this->api('PATCH', sprintf('/dashboard/shopping-lists/%d/products/%d/bought', $list['id'], $product['id']), $viewer, ['bought' => true]);

        self::assertSame(200, $response->getStatusCode(), (string) $response->getContent());
        $body = $this->json($response);
        self::assertTrue($body['bought']);
        self::assertSame($product['id'], $body['id']);

        $untick = $this->api('PATCH', sprintf('/dashboard/shopping-lists/%d/products/%d/bought', $list['id'], $product['id']), $viewer, ['bought' => false]);
        self::assertFalse($this->json($untick)['bought']);
    }

    public function testOtherMutationsStillNeedShoppingManage(): void
    {
        $list = $this->createList('owner');
        $this->shareListDirectly($list['id'], ['viewer']);
        $viewer = $this->token('viewer', self::VIEW_ONLY);

        $delete = $this->api('DELETE', sprintf('/dashboard/shopping-lists/%d/products/%d', $list['id'], $list['products'][0]['id']), $viewer);
        self::assertSame(403, $delete->getStatusCode());

        $rename = $this->api('PATCH', sprintf('/dashboard/shopping-lists/%d', $list['id']), $viewer, ['name' => 'x']);
        self::assertSame(403, $rename->getStatusCode());
    }

    public function testListAccessIsRequired(): void
    {
        $list = $this->createList('owner');

        $response = $this->api(
            'PATCH',
            sprintf('/dashboard/shopping-lists/%d/products/%d/bought', $list['id'], $list['products'][0]['id']),
            $this->token('stranger', self::VIEW_ONLY),
            ['bought' => true],
        );

        self::assertSame(403, $response->getStatusCode());
    }

    public function testWithoutShoppingViewIsForbidden(): void
    {
        $list = $this->createList('owner');

        $response = $this->api(
            'PATCH',
            sprintf('/dashboard/shopping-lists/%d/products/%d/bought', $list['id'], $list['products'][0]['id']),
            $this->token('owner', ['dashboard.view']),
            ['bought' => true],
        );

        self::assertSame(403, $response->getStatusCode());
    }

    public function testValidation(): void
    {
        $list = $this->createList('owner');
        $uri  = sprintf('/dashboard/shopping-lists/%d/products/%d/bought', $list['id'], $list['products'][0]['id']);
        $token = $this->token('owner');

        $missing = $this->api('PATCH', $uri, $token, []);
        self::assertSame(422, $missing->getStatusCode());
        self::assertSame('application/problem+json', $missing->headers->get('Content-Type'));

        $wrongType = $this->api('PATCH', $uri, $token, ['bought' => 'yes']);
        self::assertSame(422, $wrongType->getStatusCode());
        self::assertSame('bought', $this->json($wrongType)['violations'][0]['propertyPath']);

        $this->client->request('PATCH', $uri, server: [
            'HTTP_AUTHORIZATION' => 'Bearer ' . $token,
            'CONTENT_TYPE' => 'application/json',
            'HTTP_X_INSTANCE_ID' => self::INSTANCE_A,
        ], content: '{bad');
        self::assertSame(400, $this->client->getResponse()->getStatusCode());

        $unknown = $this->api('PATCH', sprintf('/dashboard/shopping-lists/%d/products/999999/bought', $list['id']), $token, ['bought' => true]);
        self::assertSame(404, $unknown->getStatusCode());
    }
}
