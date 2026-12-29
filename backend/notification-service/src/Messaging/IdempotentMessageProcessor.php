<?php

declare(strict_types=1);

namespace App\Messaging;

use Doctrine\DBAL\Exception\UniqueConstraintViolationException;
use Doctrine\ORM\EntityManagerInterface;
use MyDashboard\Shared\Message\IntegrationEvent;
use Psr\Log\LoggerInterface;

/**
 * Exactly-once processing of an integration event for the inbox (contract K5).
 *
 * The `processed_message` marker (PK = messageId) and everything the handler writes share one
 * transaction: a redelivered or duplicated message hits the primary key and is skipped, and a
 * failing handler rolls the marker back, so Messenger can retry it. Side effects outside the
 * database (e-mail, push) are at-least-once.
 */
final readonly class IdempotentMessageProcessor
{
    public function __construct(
        private EntityManagerInterface $em,
        private LoggerInterface $logger,
    ) {
    }

    /**
     * @param callable(): void $work
     * @return bool true when processed now, false when the message was already processed
     */
    public function process(IntegrationEvent $event, callable $work): bool
    {
        $connection = $this->em->getConnection();
        $connection->beginTransaction();

        try {
            $connection->insert('processed_message', [
                'message_id' => $event->getMessageId(),
                'message_type' => substr((new \ReflectionClass($event))->getShortName(), 0, 100),
                'processed_at' => (new \DateTimeImmutable())->format('Y-m-d H:i:s'),
            ]);
        } catch (UniqueConstraintViolationException) {
            $connection->rollBack();
            $this->logger->info('Duplicate integration event skipped.', [
                'messageId' => $event->getMessageId(),
                'event' => $event::class,
            ]);

            return false;
        }

        try {
            $work();
            $connection->commit();
        } catch (\Throwable $e) {
            if ($connection->isTransactionActive()) {
                $connection->rollBack();
            }

            throw $e;
        }

        return true;
    }
}
