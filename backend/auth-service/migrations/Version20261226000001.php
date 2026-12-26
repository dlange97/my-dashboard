<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * K33 / L2-04: transactional outbox of UserDeactivated (App\Entity\UserDeactivationOutbox). A row is written in the
 * same transaction as the deactivation and deleted once the broker accepted the event; auth-scheduler retries rows
 * left by a broker outage. Additive: old code ignores the table (rolling deploy safe); migrate before the new code,
 * which writes the row on every deactivation.
 */
final class Version20261226000001 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'K33 / L2-04: user_deactivation_outbox (UserDeactivated outbox)';
    }

    /** MySQL DDL commits implicitly: a wrapping transaction would only break the nesting level. */
    public function isTransactional(): bool
    {
        return false;
    }

    public function up(Schema $schema): void
    {
        $this->addSql('CREATE TABLE user_deactivation_outbox (id INT AUTO_INCREMENT NOT NULL, user_id VARCHAR(36) NOT NULL, revoked_at INT UNSIGNED NOT NULL, attempts INT UNSIGNED DEFAULT 0 NOT NULL, next_attempt_at INT UNSIGNED NOT NULL, created_at INT UNSIGNED NOT NULL, INDEX idx_user_deactivation_outbox_next (next_attempt_at), PRIMARY KEY (id)) DEFAULT CHARACTER SET utf8mb4 COLLATE `utf8mb4_unicode_ci` ENGINE = InnoDB');
    }

    public function down(Schema $schema): void
    {
        $this->addSql('DROP TABLE user_deactivation_outbox');
    }
}
