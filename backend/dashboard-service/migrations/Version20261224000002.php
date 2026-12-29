<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * C-backend-fix (C-SEC-03): `checklist_run.event_count`, the quota of run events. Additive and safe for a rolling
 * deploy: the column has a default, old code never reads or writes it (its events are then not counted until the
 * new code runs, which only delays the quota). The backfill counts the existing events once.
 */
final class Version20261224000002 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'checklists: run event counter (quota of run events)';
    }

    /** MySQL DDL commits implicitly: a wrapping transaction would only break the nesting level. */
    public function isTransactional(): bool
    {
        return false;
    }

    public function up(Schema $schema): void
    {
        $this->addSql('ALTER TABLE checklist_run ADD event_count INT DEFAULT 0 NOT NULL');
        $this->addSql('UPDATE checklist_run r SET r.event_count = (SELECT COUNT(*) FROM checklist_run_event e WHERE e.instance_id = r.instance_id AND e.run_id = r.id)');
    }

    public function down(Schema $schema): void
    {
        $this->addSql('ALTER TABLE checklist_run DROP event_count');
    }
}
