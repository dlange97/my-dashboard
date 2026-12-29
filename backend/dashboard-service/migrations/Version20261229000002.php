<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/** Tracking: retention of hidden results counts from the moment of hiding. Those hidden so far start counting now. */
final class Version20261229000002 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'Tracking: when a result was hidden';
    }

    /** MySQL DDL commits implicitly. */
    public function isTransactional(): bool
    {
        return false;
    }

    public function up(Schema $schema): void
    {
        $this->addSql('ALTER TABLE tracking_result ADD hidden_at DATETIME DEFAULT NULL');
        $this->addSql("UPDATE tracking_result SET hidden_at = UTC_TIMESTAMP() WHERE state = 'hidden'");
    }

    public function down(Schema $schema): void
    {
        $this->addSql('ALTER TABLE tracking_result DROP hidden_at');
    }
}
