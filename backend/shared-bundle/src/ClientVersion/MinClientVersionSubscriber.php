<?php

declare(strict_types=1);

namespace MyDashboard\Shared\ClientVersion;

use Symfony\Component\EventDispatcher\EventSubscriberInterface;
use Symfony\Component\HttpKernel\Event\ResponseEvent;
use Symfony\Component\HttpKernel\KernelEvents;

/**
 * Adds `X-Min-Client-Version` to every main response when a minimum is configured (ClientVersionPolicy).
 * Exposed to cross-origin clients (desktop) via `expose_headers` in nelmio_cors.
 */
final readonly class MinClientVersionSubscriber implements EventSubscriberInterface
{
    public function __construct(private ClientVersionPolicy $policy)
    {
    }

    public static function getSubscribedEvents(): array
    {
        return [KernelEvents::RESPONSE => ['onKernelResponse', -2040]];
    }

    public function onKernelResponse(ResponseEvent $event): void
    {
        $minimum = $this->policy->minimum();
        if ($minimum === null || !$event->isMainRequest()) {
            return;
        }

        $event->getResponse()->headers->set(ClientVersionPolicy::RESPONSE_HEADER, $minimum->toString());
    }
}
