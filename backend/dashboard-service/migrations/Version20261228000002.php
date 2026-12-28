<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/** Tracking: the month of a reservation, and the free providers whose account is billed. Additive. */
final class Version20261228000002 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'Tracking: budget month of a run, billed providers of an instance';
    }

    public function up(Schema $schema): void
    {
        $this->addSql('ALTER TABLE tracking_run ADD budget_month VARCHAR(7) DEFAULT NULL');
        $this->addSql('ALTER TABLE tracking_settings ADD billed_providers JSON DEFAULT NULL');
    }

    public function down(Schema $schema): void
    {
        $this->addSql('ALTER TABLE tracking_run DROP budget_month');
        $this->addSql('ALTER TABLE tracking_settings DROP billed_providers');
    }
}
