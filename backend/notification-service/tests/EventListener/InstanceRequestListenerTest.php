<?php

declare(strict_types=1);

namespace App\Tests\EventListener;

use App\EventListener\InstanceRequestListener;
use Doctrine\Persistence\ManagerRegistry;
use MyDashboard\Shared\Security\JwtUser;
use PHPUnit\Framework\TestCase;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Event\RequestEvent;
use Symfony\Component\HttpKernel\HttpKernelInterface;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorage;
use Symfony\Component\Security\Core\Authentication\Token\UsernamePasswordToken;

final class InstanceRequestListenerTest extends TestCase
{
    /** @param list<string>|null $instances */
    private function listener(?array $instances = null, bool $authenticated = false): InstanceRequestListener
    {
        $storage = new TokenStorage();
        if ($authenticated) {
            $user = new JwtUser('u1', 'u1@example.com', null, null, [], [], $instances);
            $storage->setToken(new UsernamePasswordToken($user, 'api', $user->getRoles()));
        }

        $registry = $this->createMock(ManagerRegistry::class);
        $registry->method('getManagers')->willReturn([]);

        return new InstanceRequestListener($storage, $registry);
    }

    private function dispatch(InstanceRequestListener $listener, Request $request): RequestEvent
    {
        $event = new RequestEvent($this->createMock(HttpKernelInterface::class), $request, HttpKernelInterface::MAIN_REQUEST);
        $listener->onKernelRequest($event);

        return $event;
    }

    public function testHealthEndpointBypassesInstanceHeaderRequirement(): void
    {
        $request = Request::create('/notification/health', 'GET');
        $event   = $this->dispatch($this->listener(), $request);

        $this->assertFalse($event->hasResponse());
        $this->assertFalse($request->attributes->has('instanceId'));
    }

    public function testRegularEndpointStillRequiresInstanceHeader(): void
    {
        $event = $this->dispatch($this->listener(), Request::create('/notification/inbox', 'GET'));

        $this->assertTrue($event->hasResponse());
        $this->assertSame(400, $event->getResponse()->getStatusCode());
        $this->assertSame('application/problem+json', $event->getResponse()->headers->get('Content-Type'));
        $body = json_decode((string) $event->getResponse()->getContent(), true);
        $this->assertSame('Missing required X-Instance-Id header', $body['error']);
        $this->assertSame($body['detail'], $body['error']);
        $this->assertSame('instance_required', $body['code']);
    }

    public function testUnauthenticatedRequestKeepsLegacyBehaviour(): void
    {
        $request = Request::create('/notification/inbox', 'GET', server: ['HTTP_X_INSTANCE_ID' => 'i-1']);
        $event   = $this->dispatch($this->listener(), $request);

        $this->assertFalse($event->hasResponse());
        $this->assertSame('i-1', $request->attributes->get('instanceId'));
    }

    public function testForeignInstanceIsForbiddenAndOwnIsAccepted(): void
    {
        $listener = $this->listener(['i-1', 'i-2'], true);

        $foreign = $this->dispatch($listener, Request::create('/notification/inbox', server: ['HTTP_X_INSTANCE_ID' => 'i-3']));
        $this->assertSame(403, $foreign->getResponse()?->getStatusCode());
        $this->assertSame('instance_access_denied', json_decode((string) $foreign->getResponse()->getContent(), true)['code']);

        $request = Request::create('/notification/inbox?instance_id=i-2');
        $this->assertFalse($this->dispatch($listener, $request)->hasResponse());
        $this->assertSame('i-2', $request->attributes->get('instanceId'));
    }

    public function testSingleInstanceFallbackAndLegacyToken(): void
    {
        $request = Request::create('/notification/inbox');
        $this->assertFalse($this->dispatch($this->listener(['i-1'], true), $request)->hasResponse());
        $this->assertSame('i-1', $request->attributes->get('instanceId'));

        $legacy = $this->dispatch($this->listener(null, true), Request::create('/notification/inbox', server: ['HTTP_X_INSTANCE_ID' => 'i-1']));
        $this->assertSame(401, $legacy->getResponse()?->getStatusCode());
        $this->assertSame('instance_membership_missing', json_decode((string) $legacy->getResponse()->getContent(), true)['code']);
    }
}
