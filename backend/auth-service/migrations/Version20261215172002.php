<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * K9 (W4): minimal storage of access requests per instance (count for admins, de-duplication).
 * Personal data, purged after 90 days by app:purge-access-requests.
 */
final class Version20261215172002 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'K9: access_request table';
    }

    public function up(Schema $schema): void
    {
        $this->addSql('CREATE TABLE access_request (id VARCHAR(36) NOT NULL, instance_id VARCHAR(36) NOT NULL, email VARCHAR(180) NOT NULL, first_name VARCHAR(100) DEFAULT NULL, last_name VARCHAR(100) DEFAULT NULL, message LONGTEXT DEFAULT NULL, status VARCHAR(20) DEFAULT \'pending\' NOT NULL, request_id VARCHAR(128) DEFAULT NULL, created_at DATETIME NOT NULL, INDEX idx_access_request_instance_status (instance_id, status, created_at), INDEX idx_access_request_instance_email (instance_id, email), INDEX idx_access_request_created_at (created_at), PRIMARY KEY (id)) DEFAULT CHARACTER SET utf8mb4 COLLATE `utf8mb4_unicode_ci` ENGINE = InnoDB');
    }

    public function down(Schema $schema): void
    {
        $this->addSql('DROP TABLE access_request');
    }
}
