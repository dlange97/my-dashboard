<?php

declare(strict_types=1);

namespace App\EventSubscriber;

use Symfony\Component\EventDispatcher\EventSubscriberInterface;
use Symfony\Component\HttpKernel\Event\ResponseEvent;
use Symfony\Component\HttpKernel\KernelEvents;

/**
 * SR-C24: every checklist response, errors included, varies by the credentials and the instance, so no cache can
 * hand one user's or instance's answer to another (`no-store` itself comes from NoStoreResponseSubscriber).
 */
final class ChecklistResponseSubscriber implements EventSubscriberInterface
{
    public const PREFIX = '/dashboard/checklists';

    public static function getSubscribedEvents(): array
    {
        return [KernelEvents::RESPONSE => ['onKernelResponse', -2000]];
    }

    public function onKernelResponse(ResponseEvent $event): void
    {
        $path = $event->getRequest()->getPathInfo();
        if (!$event->isMainRequest() || ($path !== self::PREFIX && !str_starts_with($path, self::PREFIX . '/'))) {
            return;
        }

        $event->getResponse()->setVary(['Authorization', 'Cookie', 'X-Instance-Id'], false);
    }
}
