<?php

declare(strict_types=1);

namespace MyDashboard\Shared\EventSubscriber;

use Symfony\Component\EventDispatcher\EventSubscriberInterface;
use Symfony\Component\HttpKernel\Event\ResponseEvent;
use Symfony\Component\HttpKernel\KernelEvents;

/**
 * C24 / SR-C24 (F-6): API responses carry user data and must never be written to an HTTP cache (browser disk
 * cache, WebView2 profile, an intermediate proxy). Symfony's default `private, no-cache` still allows storing.
 *
 * Every main response (also 4xx/5xx from the ExceptionListener) gets `Cache-Control: no-store, private` and
 * `Pragma: no-cache`. The only exception is a response the controller explicitly marked `public` (e.g. the
 * public translation catalogue with ETag): that is a deliberate decision for data without a user.
 *
 * Register in every service (`MyDashboard\Shared\EventSubscriber\NoStoreResponseSubscriber: ~`). Runs late on
 * kernel.response (-2048): after controllers and subscribers that set their own headers, before
 * RequestIdListener (-4096).
 */
final class NoStoreResponseSubscriber implements EventSubscriberInterface
{
    public static function getSubscribedEvents(): array
    {
        return [KernelEvents::RESPONSE => ['onKernelResponse', -2048]];
    }

    public function onKernelResponse(ResponseEvent $event): void
    {
        if (!$event->isMainRequest()) {
            return;
        }

        $headers = $event->getResponse()->headers;
        if ($headers->hasCacheControlDirective('public')) {
            return;
        }

        $headers->set('Cache-Control', 'no-store, private');
        $headers->set('Pragma', 'no-cache');
    }
}
