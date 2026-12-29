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
        return 'K6: deleted_at (+ index) on note, shopping_list, todo_item';
    }

    /** MySQL DDL commits implicitly: a wrapping transaction would only break the nesting level. */
    public function isTransactional(): bool
    {
        return false;
    }

    public function up(Schema $schema): void
    {
        $this->addSql('ALTER TABLE note ADD deleted_at DATETIME DEFAULT NULL');
        $this->addSql('CREATE INDEX idx_note_deleted_at ON note (deleted_at)');
        $this->addSql('ALTER TABLE shopping_list ADD deleted_at DATETIME DEFAULT NULL');
        $this->addSql('CREATE INDEX idx_shopping_list_deleted_at ON shopping_list (deleted_at)');
        $this->addSql('ALTER TABLE todo_item ADD deleted_at DATETIME DEFAULT NULL');
        $this->addSql('CREATE INDEX idx_todo_item_deleted_at ON todo_item (deleted_at)');
    }

    public function down(Schema $schema): void
    {
        $this->addSql('DROP INDEX idx_note_deleted_at ON note');
        $this->addSql('ALTER TABLE note DROP deleted_at');
        $this->addSql('DROP INDEX idx_shopping_list_deleted_at ON shopping_list');
        $this->addSql('ALTER TABLE shopping_list DROP deleted_at');
        $this->addSql('DROP INDEX idx_todo_item_deleted_at ON todo_item');
        $this->addSql('ALTER TABLE todo_item DROP deleted_at');
    }
}
