<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * K6: trash (soft delete). Additive nullable column + index, safe for rolling deploy
 * (old code ignores deleted_at; rows in the trash would reappear for old code only).
 */
final class Version20261214000003 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'K6: deleted_at (+ index) on event';
    }

    /** MySQL DDL commits implicitly: a wrapping transaction would only break the nesting level. */
    public function isTransactional(): bool
    {
        return false;
    }

    public function up(Schema $schema): void
    {
        $this->addSql('ALTER TABLE event ADD deleted_at DATETIME DEFAULT NULL');
        $this->addSql('CREATE INDEX idx_event_deleted_at ON event (deleted_at)');
    }

    public function down(Schema $schema): void
    {
        $this->addSql('DROP INDEX idx_event_deleted_at ON event');
        $this->addSql('ALTER TABLE event DROP deleted_at');
    }
}
