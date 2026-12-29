<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * A todo may carry a shopping list and a checklist run. Additive: old code ignores the nullable columns (rolling
 * deploy safe). A purged target leaves NULL.
 */
final class Version20261227000001 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'todo_item: attached shopping list and checklist run';
    }

    /** MySQL DDL commits implicitly: a wrapping transaction would only break the nesting level. */
    public function isTransactional(): bool
    {
        return false;
    }

    public function up(Schema $schema): void
    {
        $this->addSql('ALTER TABLE todo_item ADD shopping_list_id INT DEFAULT NULL, ADD checklist_run_id VARCHAR(36) DEFAULT NULL');
        $this->addSql('ALTER TABLE todo_item ADD CONSTRAINT FK_40CA430123245BF9 FOREIGN KEY (shopping_list_id) REFERENCES shopping_list (id) ON DELETE SET NULL');
        $this->addSql('ALTER TABLE todo_item ADD CONSTRAINT FK_40CA4301E5B6E990 FOREIGN KEY (checklist_run_id) REFERENCES checklist_run (id) ON DELETE SET NULL');
        $this->addSql('CREATE INDEX IDX_40CA430123245BF9 ON todo_item (shopping_list_id)');
        $this->addSql('CREATE INDEX IDX_40CA4301E5B6E990 ON todo_item (checklist_run_id)');
    }

    public function down(Schema $schema): void
    {
        $this->addSql('ALTER TABLE todo_item DROP FOREIGN KEY FK_40CA430123245BF9, DROP FOREIGN KEY FK_40CA4301E5B6E990');
        $this->addSql('DROP INDEX IDX_40CA430123245BF9 ON todo_item');
        $this->addSql('DROP INDEX IDX_40CA4301E5B6E990 ON todo_item');
        $this->addSql('ALTER TABLE todo_item DROP shopping_list_id, DROP checklist_run_id');
    }
}
