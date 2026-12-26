<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use MyDashboard\Shared\Message\AccessRequested;
use MyDashboard\Shared\Message\RequestAccessNotificationMessage;
use MyDashboard\Shared\Message\ResourceShared;
use MyDashboard\Shared\Message\UserInvited;
use Symfony\Component\Messenger\Exception\HandlerFailedException;
use Symfony\Component\Messenger\Exception\UnrecoverableMessageHandlingException;
use Symfony\Component\Messenger\MessageBusInterface;

/**
 * Contract K5: events from auth/dashboard/events are handled idempotently (processed_message),
 * carry the instance of the inbox notification, and the HTTP fallback /notification/internal is gone.
 */
final class IntegrationEventHandlingTest extends NotificationWebTestCase
{
    private function bus(): MessageBusInterface
    {
        return static::getContainer()->get(MessageBusInterface::class);
    }

    private function countRows(string $sql): int
    {
        return (int) $this->em()->getConnection()->fetchOne($sql);
    }

    public function testResourceSharedCreatesOneNotificationEvenWhenDelivered3Times(): void
    {
        $event = new ResourceShared('note', '42', 'Plan', 'user-a', 'user-b', self::INSTANCE_A);

        $this->bus()->dispatch($event);
        $this->bus()->dispatch($event);
        // Same messageId, new object (e.g. redelivery after a broker restart).
        $this->bus()->dispatch(new ResourceShared('note', '42', 'Plan', 'user-a', 'user-b', self::INSTANCE_A, $event->messageId));

        self::assertSame(1, $this->countRows('SELECT COUNT(*) FROM inbox_notification'));
        self::assertSame(1, $this->countRows('SELECT COUNT(*) FROM processed_message'));

        $inbox = $this->json($this->api('GET', '/notification/inbox', $this->token('user-a')));
        self::assertSame(1, $inbox['unreadCount']);
        self::assertSame('resource-shared-note', $inbox['items'][0]['type']);
        self::assertSame('42', $inbox['items'][0]['payload']['resourceId']);

        // Strict instance scope: not visible from another instance of the same user.
        $fromB = $this->json($this->api('GET', '/notification/inbox', $this->token('user-a', instances: [self::INSTANCE_A, self::INSTANCE_B]), instanceId: self::INSTANCE_B));
        self::assertSame(0, $fromB['unreadCount']);
    }

    /** SR-C52 contract: dashboard publishes ResourceShared(type: checklist); notification turns it into an inbox entry. */
    public function testChecklistShareCreatesAnInboxEntry(): void
    {
        $this->bus()->dispatch(new ResourceShared(ResourceShared::TYPE_CHECKLIST, '018f0000-0000-7000-8000-0000000000aa', 'Pakowanie', 'user-a', 'user-b', self::INSTANCE_A));

        $inbox = $this->json($this->api('GET', '/notification/inbox', $this->token('user-a')));
        self::assertSame(1, $inbox['unreadCount']);
        self::assertSame('resource-shared-checklist', $inbox['items'][0]['type']);
        self::assertSame('checklist', $inbox['items'][0]['payload']['resourceType']);
        self::assertSame('018f0000-0000-7000-8000-0000000000aa', $inbox['items'][0]['payload']['resourceId']);
    }

    public function testUserInvitedAndAccessRequestedCarryInstances(): void
    {
        $this->bus()->dispatch(new UserInvited('user-c', 'c@example.com', 'ref-1', 'http://app/invite/x', [
            'userId' => 'user-a', 'email' => 'a@example.com', 'firstName' => 'A', 'lastName' => 'Admin',
        ], self::INSTANCE_B));

        $this->bus()->dispatch(new AccessRequested(
            ['email' => 'new@example.com', 'firstName' => 'New', 'lastName' => 'User', 'message' => 'hi'],
            [
                ['id' => 'admin-a', 'email' => 'a@example.com', 'instanceId' => self::INSTANCE_A],
                ['id' => 'admin-b', 'email' => 'b@example.com', 'instanceId' => self::INSTANCE_B],
            ],
        ));

        $rows = $this->em()->getConnection()->fetchAllKeyValue(
            'SELECT recipient_user_id, instance_id FROM inbox_notification ORDER BY recipient_user_id',
        );
        self::assertSame([
            'admin-a' => self::INSTANCE_A,
            'admin-b' => self::INSTANCE_B,
            'user-c' => self::INSTANCE_B,
        ], $rows);
        self::assertSame(2, $this->countRows('SELECT COUNT(*) FROM processed_message'));
    }

    public function testInvalidEventIsUnrecoverableAndLeavesNoMarker(): void
    {
        try {
            $this->bus()->dispatch(new ResourceShared('unknown', '1', 'X', 'user-a', 'user-b', self::INSTANCE_A));
            self::fail('Expected an unrecoverable failure.');
        } catch (HandlerFailedException $e) {
            self::assertInstanceOf(UnrecoverableMessageHandlingException::class, $e->getPrevious());
        }

        self::assertSame(0, $this->countRows('SELECT COUNT(*) FROM processed_message'));
    }

    public function testFailingHandlerRollsBackMarkerSoRetryCanSucceed(): void
    {
        $tooLong = str_repeat('x', 80); // recipient_user_id is VARCHAR(36): the INSERT fails
        $event = new ResourceShared('todo', '7', 'Buy milk', $tooLong, 'user-b', self::INSTANCE_A);

        try {
            $this->bus()->dispatch($event);
            self::fail('Expected the handler to fail.');
        } catch (HandlerFailedException) {
        }

        self::assertSame(0, $this->countRows('SELECT COUNT(*) FROM processed_message'), 'marker rolled back => retry is possible');
        self::assertSame(0, $this->countRows('SELECT COUNT(*) FROM inbox_notification'));
    }

    public function testLegacyRequestAccessMessageIsStillHandled(): void
    {
        $this->bus()->dispatch(new RequestAccessNotificationMessage(
            ['email' => 'old@example.com'],
            [['id' => 'admin-a', 'email' => 'a@example.com']],
        ));

        self::assertSame(1, $this->countRows('SELECT COUNT(*) FROM inbox_notification'));
    }

    public function testInternalHttpEndpointsAreGone(): void
    {
        foreach (['resource-shared', 'user-invited', 'request-access'] as $path) {
            $this->client->request('POST', '/notification/internal/' . $path, server: [
                'CONTENT_TYPE' => 'application/json',
                'HTTP_X_INSTANCE_ID' => self::INSTANCE_A,
            ], content: '{}');

            self::assertSame(404, $this->client->getResponse()->getStatusCode(), $path);
        }
    }
}
