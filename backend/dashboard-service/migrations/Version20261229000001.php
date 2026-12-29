<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/** Tracking: shared status and note, last price change and its history. Additive, no backfill, safe before the new code. */
final class Version20261229000001 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'Tracking: annotations of results and price history';
    }

    /** MySQL DDL commits implicitly. */
    public function isTransactional(): bool
    {
        return false;
    }

    public function up(Schema $schema): void
    {
        $this->addSql('ALTER TABLE tracking_result ADD previous_price DOUBLE PRECISION DEFAULT NULL, ADD price_changed_at DATETIME DEFAULT NULL, ADD status VARCHAR(12) DEFAULT NULL, ADD note VARCHAR(1000) DEFAULT NULL, ADD annotated_by VARCHAR(64) DEFAULT NULL, ADD annotated_at DATETIME DEFAULT NULL, ADD annotation_version INT DEFAULT 0 NOT NULL');
        $this->addSql('CREATE TABLE tracking_price_point (id VARCHAR(36) NOT NULL, instance_id VARCHAR(36) NOT NULL, topic_id VARCHAR(36) NOT NULL, result_id VARCHAR(36) NOT NULL, price DOUBLE PRECISION NOT NULL, currency VARCHAR(3) NOT NULL, provider VARCHAR(16) NOT NULL, seen_at DATETIME NOT NULL, INDEX idx_tracking_price_result (instance_id, result_id, seen_at), INDEX idx_tracking_price_topic (topic_id), PRIMARY KEY (id)) DEFAULT CHARACTER SET utf8mb4 COLLATE `utf8mb4_unicode_ci` ENGINE = InnoDB');
    }

    public function down(Schema $schema): void
    {
        $this->addSql('DROP TABLE tracking_price_point');
        $this->addSql('ALTER TABLE tracking_result DROP previous_price, DROP price_changed_at, DROP status, DROP note, DROP annotated_by, DROP annotated_at, DROP annotation_version');
    }
}
