<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use App\Entity\UserDeactivationOutbox;
use MyDashboard\Shared\Message\UserDeactivated;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\Messenger\Transport\InMemory\InMemoryTransport;

/**
 * K33 / L2-04: a deactivation left in the outbox by a broker outage is published by the relay command (auth-scheduler)
 * with its original `at`, then deleted; rows whose backoff has not elapsed wait.
 */
final class UserDeactivationOutboxTest extends AuthWebTestCase
{
    public function testRelayPublishesDueRowsAndDeletesThem(): void
    {
        $connection = $this->em()->getConnection();
        $connection->executeStatement('DELETE FROM user_deactivation_outbox');
        $now = time();
        $due = new UserDeactivationOutbox('outbox-due', $now - 118, $now - 120);
        $due->markFailed($now - 100); // retry due 90 s ago
        $waiting = new UserDeactivationOutbox('outbox-waiting', $now, $now);
        $waiting->markFailed($now); // next attempt in 10 s
        $this->em()->persist($due);
        $this->em()->persist($waiting);
        $this->em()->flush();
        $transport = static::getContainer()->get('messenger.transport.user_events');
        self::assertInstanceOf(InMemoryTransport::class, $transport);
        $transport->reset();

        $tester = new CommandTester((new Application(static::$kernel))->find('app:relay-user-deactivations'));
        self::assertSame(0, $tester->execute([]));

        $sent = array_map(static fn ($e): object => $e->getMessage(), $transport->getSent());
        self::assertCount(1, $sent);
        self::assertInstanceOf(UserDeactivated::class, $sent[0]);
        self::assertSame('outbox-due', $sent[0]->userId);
        self::assertSame($now - 118, $sent[0]->at);
        self::assertStringContainsString('sent=1 failed=0 pending=1', $tester->getDisplay());
        self::assertSame(['outbox-waiting'], $connection->fetchFirstColumn('SELECT user_id FROM user_deactivation_outbox'));
        $connection->executeStatement('DELETE FROM user_deactivation_outbox');
    }
}
