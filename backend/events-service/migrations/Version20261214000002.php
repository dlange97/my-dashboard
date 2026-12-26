<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * Schema clean-up (W1: schema:validate not in sync). Metadata only, no data changes. rate_limit_log is excluded via schema_filter.
 */
final class Version20261214000002 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'Schema clean-up: JSON comment, route.color default';
    }

    public function up(Schema $schema): void
    {
        $this->addSql('ALTER TABLE event CHANGE shared_with_user_ids shared_with_user_ids JSON NOT NULL');
        $this->addSql('ALTER TABLE route CHANGE color color VARCHAR(16) DEFAULT \'#6366f1\' NOT NULL');
    }

    public function down(Schema $schema): void
    {
        $this->addSql('ALTER TABLE event CHANGE shared_with_user_ids shared_with_user_ids JSON NOT NULL COMMENT \'(DC2Type:json)\'');
        $this->addSql('ALTER TABLE route CHANGE color color VARCHAR(16) DEFAULT \'#6366F1\' NOT NULL');
    }
}
