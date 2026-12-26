<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * L2 (SR-L18): per-aggregate change counter `version` (todo_item, note, shopping_list), starts at 1 and is bumped by
 * MyDashboard\Shared\Live\Doctrine\LiveResourceListener. Additive with a default: old code ignores the column
 * (rolling deploy safe); existing rows start at 1.
 */
final class Version20261226000001 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'live updates: version counter of the live aggregates';
    }

    /** MySQL DDL commits implicitly: a wrapping transaction would only break the nesting level. */
    public function isTransactional(): bool
    {
        return false;
    }

    public function up(Schema $schema): void
    {
        $this->addSql('ALTER TABLE todo_item ADD version INT UNSIGNED DEFAULT 1 NOT NULL');
        $this->addSql('ALTER TABLE note ADD version INT UNSIGNED DEFAULT 1 NOT NULL');
        $this->addSql('ALTER TABLE shopping_list ADD version INT UNSIGNED DEFAULT 1 NOT NULL');
    }

    public function down(Schema $schema): void
    {
        $this->addSql('ALTER TABLE todo_item DROP version');
        $this->addSql('ALTER TABLE note DROP version');
        $this->addSql('ALTER TABLE shopping_list DROP version');
    }
}
