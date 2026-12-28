<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/** Tracking (stage 1): seven new tables. Additive, safe before the new code. */
final class Version20261228000001 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'Tracking: topics, runs, results, seen, budget, settings, provider state';
    }

    /** MySQL DDL commits implicitly. */
    public function isTransactional(): bool
    {
        return false;
    }

    public function up(Schema $schema): void
    {
        $this->addSql("CREATE TABLE tracking_budget (instance_id VARCHAR(36) NOT NULL, month VARCHAR(7) NOT NULL, reserved_micro BIGINT DEFAULT 0 NOT NULL, spent_micro BIGINT DEFAULT 0 NOT NULL, PRIMARY KEY (instance_id, month)) DEFAULT CHARACTER SET utf8mb4 COLLATE `utf8mb4_unicode_ci` ENGINE = InnoDB");
        $this->addSql("CREATE TABLE tracking_provider_state (instance_id VARCHAR(36) NOT NULL, provider VARCHAR(16) NOT NULL, blocked_until DATETIME DEFAULT NULL, reason VARCHAR(32) DEFAULT NULL, day VARCHAR(10) DEFAULT NULL, day_count INT DEFAULT 0 NOT NULL, month VARCHAR(7) DEFAULT NULL, month_count INT DEFAULT 0 NOT NULL, updated_at DATETIME NOT NULL, PRIMARY KEY (instance_id, provider)) DEFAULT CHARACTER SET utf8mb4 COLLATE `utf8mb4_unicode_ci` ENGINE = InnoDB");
        $this->addSql("CREATE TABLE tracking_result (id VARCHAR(36) NOT NULL, instance_id VARCHAR(36) NOT NULL, topic_id VARCHAR(36) NOT NULL, url VARCHAR(2048) NOT NULL, url_hash VARCHAR(64) NOT NULL, domain VARCHAR(255) NOT NULL, title VARCHAR(200) NOT NULL, kind VARCHAR(10) NOT NULL, price DOUBLE PRECISION DEFAULT NULL, currency VARCHAR(3) DEFAULT NULL, area_m2 DOUBLE PRECISION DEFAULT NULL, rooms SMALLINT DEFAULT NULL, location VARCHAR(120) DEFAULT NULL, published_at VARCHAR(32) DEFAULT NULL, provider VARCHAR(16) NOT NULL, state VARCHAR(8) NOT NULL, first_seen_at DATETIME NOT NULL, last_seen_at DATETIME NOT NULL, first_run_id VARCHAR(36) NOT NULL, INDEX idx_tracking_result_topic (instance_id, topic_id, state), UNIQUE INDEX uniq_tracking_result_url (topic_id, url_hash), PRIMARY KEY (id)) DEFAULT CHARACTER SET utf8mb4 COLLATE `utf8mb4_unicode_ci` ENGINE = InnoDB");
        $this->addSql("CREATE TABLE tracking_run (id VARCHAR(36) NOT NULL, instance_id VARCHAR(36) NOT NULL, topic_id VARCHAR(36) NOT NULL, trigger_type VARCHAR(10) NOT NULL, requested_by VARCHAR(64) DEFAULT NULL, status VARCHAR(10) NOT NULL, error_code VARCHAR(32) DEFAULT NULL, provider VARCHAR(16) DEFAULT NULL, model VARCHAR(100) DEFAULT NULL, attempts JSON DEFAULT NULL, reserved_micro BIGINT DEFAULT 0 NOT NULL, cost_micro BIGINT DEFAULT 0 NOT NULL, found_count INT DEFAULT 0 NOT NULL, new_count INT DEFAULT 0 NOT NULL, rejected_count INT DEFAULT 0 NOT NULL, suggestions_html LONGTEXT DEFAULT NULL, active_key VARCHAR(36) DEFAULT NULL, created_at DATETIME NOT NULL, started_at DATETIME DEFAULT NULL, finished_at DATETIME DEFAULT NULL, INDEX idx_tracking_run_instance (instance_id, created_at), INDEX idx_tracking_run_topic (topic_id, created_at), UNIQUE INDEX uniq_tracking_run_active (active_key), PRIMARY KEY (id)) DEFAULT CHARACTER SET utf8mb4 COLLATE `utf8mb4_unicode_ci` ENGINE = InnoDB");
        $this->addSql("CREATE TABLE tracking_settings (instance_id VARCHAR(36) NOT NULL, provider_order JSON DEFAULT NULL, monthly_limit_micro BIGINT DEFAULT NULL, updated_at DATETIME NOT NULL, PRIMARY KEY (instance_id)) DEFAULT CHARACTER SET utf8mb4 COLLATE `utf8mb4_unicode_ci` ENGINE = InnoDB");
        $this->addSql("CREATE TABLE tracking_topic (id VARCHAR(36) NOT NULL, instance_id VARCHAR(36) NOT NULL, type VARCHAR(16) NOT NULL, name VARCHAR(100) NOT NULL, filters JSON NOT NULL, schedule VARCHAR(8) NOT NULL, next_run_at DATETIME DEFAULT NULL, last_run_at DATETIME DEFAULT NULL, failure_count INT DEFAULT 0 NOT NULL, paused_reason VARCHAR(32) DEFAULT NULL, version INT DEFAULT 1 NOT NULL, created_by VARCHAR(64) NOT NULL, created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL, deleted_at DATETIME DEFAULT NULL, INDEX idx_tracking_topic_instance (instance_id, deleted_at), INDEX idx_tracking_topic_due (next_run_at), PRIMARY KEY (id)) DEFAULT CHARACTER SET utf8mb4 COLLATE `utf8mb4_unicode_ci` ENGINE = InnoDB");
        $this->addSql("CREATE TABLE tracking_topic_seen (topic_id VARCHAR(36) NOT NULL, user_id VARCHAR(64) NOT NULL, instance_id VARCHAR(36) NOT NULL, seen_at DATETIME NOT NULL, INDEX idx_tracking_seen_instance (instance_id), PRIMARY KEY (topic_id, user_id)) DEFAULT CHARACTER SET utf8mb4 COLLATE `utf8mb4_unicode_ci` ENGINE = InnoDB");
    }

    public function down(Schema $schema): void
    {
        $this->addSql('DROP TABLE tracking_topic');
        $this->addSql('DROP TABLE tracking_run');
        $this->addSql('DROP TABLE tracking_result');
        $this->addSql('DROP TABLE tracking_topic_seen');
        $this->addSql('DROP TABLE tracking_budget');
        $this->addSql('DROP TABLE tracking_settings');
        $this->addSql('DROP TABLE tracking_provider_state');
    }
}
