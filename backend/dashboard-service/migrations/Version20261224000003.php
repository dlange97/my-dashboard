<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * C-backend-fix2 (N3): `checklist_run_user_quota`, run events per participant (the per-user quota of a shared run).
 * Additive and safe for a rolling deploy: old code never reads or writes the table (its events are then not counted
 * per user until the new code runs, which only delays the quota). The backfill counts the existing events once.
 */
final class Version20261224000003 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'checklists: run events per participant (per-user quota of run events)';
    }

    /** MySQL DDL commits implicitly: a wrapping transaction would only break the nesting level. */
    public function isTransactional(): bool
    {
        return false;
    }

    public function up(Schema $schema): void
    {
        $this->addSql('CREATE TABLE checklist_run_user_quota (event_count INT DEFAULT 0 NOT NULL, user_id VARCHAR(64) NOT NULL, instance_id VARCHAR(36) NOT NULL, run_id VARCHAR(36) NOT NULL, INDEX idx_cl_run_quota_instance (instance_id), INDEX IDX_B114534A84E3FEC4 (run_id), PRIMARY KEY (run_id, user_id)) DEFAULT CHARACTER SET utf8mb4 COLLATE `utf8mb4_unicode_ci` ENGINE = InnoDB');
        $this->addSql('ALTER TABLE checklist_run_user_quota ADD CONSTRAINT FK_B114534A84E3FEC4 FOREIGN KEY (run_id) REFERENCES checklist_run (id) ON DELETE CASCADE');
        $this->addSql('INSERT INTO checklist_run_user_quota (instance_id, run_id, user_id, event_count) SELECT e.instance_id, e.run_id, e.user_id, COUNT(*) FROM checklist_run_event e GROUP BY e.instance_id, e.run_id, e.user_id');
    }

    public function down(Schema $schema): void
    {
        $this->addSql('DROP TABLE checklist_run_user_quota');
    }
}
