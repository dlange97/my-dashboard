<?php

declare(strict_types=1);

namespace App\Entity;

use App\Repository\UserDeactivationOutboxRepository;
use Doctrine\DBAL\Types\Types;
use Doctrine\ORM\Mapping as ORM;

/**
 * K33 / L2-04: transactional outbox of UserDeactivated. The row is written in the same flush (transaction) as the
 * status change, so a broker outage can no longer lose a deactivation: UserDeactivationRelay sends it right after the
 * commit and, if that fails, `app:relay-user-deactivations` (auth-scheduler, every 30 s) retries with backoff until
 * the broker accepts it. The row is deleted once sent. No foreign key: the row must outlive any user cleanup.
 *
 * `revokedAt` (unix seconds) is fixed when the row is written: a retry after a reactivation and a fresh login
 * therefore never revokes the new session.
 */
#[ORM\Entity(repositoryClass: UserDeactivationOutboxRepository::class)]
#[ORM\Table(name: 'user_deactivation_outbox')]
#[ORM\Index(name: 'idx_user_deactivation_outbox_next', columns: ['next_attempt_at'])]
class UserDeactivationOutbox
{
    /** Longest pause between two attempts (seconds). */
    public const MAX_BACKOFF_SECONDS = 300;

    #[ORM\Id]
    #[ORM\GeneratedValue]
    #[ORM\Column(type: Types::INTEGER)]
    private ?int $id = null;

    #[ORM\Column(type: Types::STRING, length: 36)]
    private string $userId;

    #[ORM\Column(type: Types::INTEGER, options: ['unsigned' => true])]
    private int $revokedAt;

    #[ORM\Column(type: Types::INTEGER, options: ['unsigned' => true, 'default' => 0])]
    private int $attempts = 0;

    /** Unix seconds of the next attempt of the relay (the first attempt is made right after the commit). */
    #[ORM\Column(type: Types::INTEGER, options: ['unsigned' => true])]
    private int $nextAttemptAt;

    /** Unix seconds. */
    #[ORM\Column(type: Types::INTEGER, options: ['unsigned' => true])]
    private int $createdAt;

    public function __construct(string $userId, int $revokedAt, int $now)
    {
        $this->userId = $userId;
        $this->revokedAt = $revokedAt;
        $this->nextAttemptAt = $now;
        $this->createdAt = $now;
    }

    public function getId(): ?int
    {
        return $this->id;
    }

    public function getUserId(): string
    {
        return $this->userId;
    }

    public function getRevokedAt(): int
    {
        return $this->revokedAt;
    }

    public function getAttempts(): int
    {
        return $this->attempts;
    }

    public function getNextAttemptAt(): int
    {
        return $this->nextAttemptAt;
    }

    public function getCreatedAt(): int
    {
        return $this->createdAt;
    }

    /** Exponential backoff: 10 s, 20 s, 40 s, ... up to MAX_BACKOFF_SECONDS. */
    public function markFailed(int $now): void
    {
        ++$this->attempts;
        $this->nextAttemptAt = $now + min(self::MAX_BACKOFF_SECONDS, 10 * (2 ** min($this->attempts - 1, 10)));
    }
}
