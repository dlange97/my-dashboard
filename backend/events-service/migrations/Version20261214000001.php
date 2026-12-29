<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * K4: indexes for the instance SQL filter. NOT NULL comes in a later step.
 */
final class Version20261214000001 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'K4: indexes on instance_id';
    }

    public function up(Schema $schema): void
    {
        $this->addSql('CREATE INDEX idx_event_instance ON event (instance_id)');
        $this->addSql('CREATE INDEX idx_map_point_instance ON map_point (instance_id)');
        $this->addSql('CREATE INDEX idx_route_instance ON route (instance_id)');
    }

    public function down(Schema $schema): void
    {
        $this->addSql('DROP INDEX idx_event_instance ON event');
        $this->addSql('DROP INDEX idx_map_point_instance ON map_point');
        $this->addSql('DROP INDEX idx_route_instance ON route');
    }
}
