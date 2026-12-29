<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * K4: index for the instance SQL filter. NOT NULL comes in a later step.
 */
final class Version20261214000001 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'K4: index on inbox_notification.instance_id';
    }

    public function up(Schema $schema): void
    {
        $this->addSql('CREATE INDEX idx_inbox_notification_instance ON inbox_notification (instance_id)');
    }

    public function down(Schema $schema): void
    {
        $this->addSql('DROP INDEX idx_inbox_notification_instance ON inbox_notification');
    }
}
