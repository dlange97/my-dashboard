<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * Shopping categories: `shopping_list.category_order` (JSON, NULL = default order).
 * Additive nullable column: safe for rolling deploy (old code ignores the column).
 */
final class Version20261216000001 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'shopping_list.category_order (nullable JSON)';
    }

    /** MySQL DDL commits implicitly: a wrapping transaction would only break the nesting level. */
    public function isTransactional(): bool
    {
        return false;
    }

    public function up(Schema $schema): void
    {
        $this->addSql('ALTER TABLE shopping_list ADD category_order JSON DEFAULT NULL');
    }

    public function down(Schema $schema): void
    {
        $this->addSql('ALTER TABLE shopping_list DROP category_order');
    }
}
