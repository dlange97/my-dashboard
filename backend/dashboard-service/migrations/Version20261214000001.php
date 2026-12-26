<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * K4: indexes for the instance SQL filter (note already has IDX_NOTE_INSTANCE). NOT NULL comes in a later step.
 */
final class Version20261214000001 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'K4: indexes on instance_id';
    }

    public function up(Schema $schema): void
    {
        $this->addSql('CREATE INDEX idx_shopping_list_instance ON shopping_list (instance_id)');
        $this->addSql('CREATE INDEX idx_shopping_list_product_instance ON shopping_list_product (instance_id)');
        $this->addSql('CREATE INDEX idx_todo_item_instance ON todo_item (instance_id)');
    }

    public function down(Schema $schema): void
    {
        $this->addSql('DROP INDEX idx_shopping_list_instance ON shopping_list');
        $this->addSql('DROP INDEX idx_shopping_list_product_instance ON shopping_list_product');
        $this->addSql('DROP INDEX idx_todo_item_instance ON todo_item');
    }
}
