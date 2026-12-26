<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * Schema clean-up (doctrine:schema:validate "not in sync" found in W1).
 * Metadata only: index renames to the ORM names, DBAL 3 type comments removed from DATETIME columns.
 * No data changes. rate_limit_log is excluded from the ORM schema via doctrine.dbal.schema_filter.
 */
final class Version20261214000003 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'Schema clean-up: ORM index names, DATETIME columns without DBAL 3 comments';
    }

    public function up(Schema $schema): void
    {
        $this->addSql('ALTER TABLE checkout_invite CHANGE used_at used_at DATETIME DEFAULT NULL, CHANGE created_at created_at DATETIME NOT NULL');
        $this->addSql('ALTER TABLE checkout_invite RENAME INDEX uniq_checkout_invite_hash TO UNIQ_158E158CD1B862B8');
        $this->addSql('ALTER TABLE instance CHANGE created_at created_at DATETIME NOT NULL, CHANGE updated_at updated_at DATETIME NOT NULL');
        $this->addSql('ALTER TABLE instance RENAME INDEX uniq_instance_subdomain TO UNIQ_4230B1DEC1D5962E');
        $this->addSql('ALTER TABLE jwt_session_setting CHANGE created_at created_at DATETIME NOT NULL, CHANGE updated_at updated_at DATETIME NOT NULL');
        $this->addSql('ALTER TABLE role_definition RENAME INDEX uniq_role_slug TO UNIQ_E70445F4989D9B62');
        $this->addSql('ALTER TABLE user_instance RENAME INDEX idx_user_instance_user TO IDX_A2BD55DEA76ED395');
        $this->addSql('ALTER TABLE user_instance RENAME INDEX idx_user_instance_instance TO IDX_A2BD55DE3A51721D');
        $this->addSql('ALTER TABLE user_invite CHANGE expires_at expires_at DATETIME NOT NULL, CHANGE accepted_at accepted_at DATETIME DEFAULT NULL, CHANGE created_at created_at DATETIME NOT NULL');
        $this->addSql('ALTER TABLE user_invite RENAME INDEX uniq_user_invite_reference TO UNIQ_A2B00BEAAEA34913');
        $this->addSql('ALTER TABLE user_invite RENAME INDEX uniq_user_invite_token_hash TO UNIQ_A2B00BEAB3BC57DA');
    }

    public function down(Schema $schema): void
    {
        $this->addSql('ALTER TABLE checkout_invite CHANGE used_at used_at DATETIME DEFAULT NULL COMMENT \'(DC2Type:datetime_immutable)\', CHANGE created_at created_at DATETIME NOT NULL COMMENT \'(DC2Type:datetime_immutable)\'');
        $this->addSql('ALTER TABLE checkout_invite RENAME INDEX UNIQ_158E158CD1B862B8 TO UNIQ_checkout_invite_hash');
        $this->addSql('ALTER TABLE instance CHANGE created_at created_at DATETIME NOT NULL COMMENT \'(DC2Type:datetime_immutable)\', CHANGE updated_at updated_at DATETIME NOT NULL COMMENT \'(DC2Type:datetime_immutable)\'');
        $this->addSql('ALTER TABLE instance RENAME INDEX UNIQ_4230B1DEC1D5962E TO UNIQ_instance_subdomain');
        $this->addSql('ALTER TABLE jwt_session_setting CHANGE created_at created_at DATETIME NOT NULL COMMENT \'(DC2Type:datetime_immutable)\', CHANGE updated_at updated_at DATETIME NOT NULL COMMENT \'(DC2Type:datetime_immutable)\'');
        $this->addSql('ALTER TABLE role_definition RENAME INDEX UNIQ_E70445F4989D9B62 TO UNIQ_ROLE_SLUG');
        $this->addSql('ALTER TABLE user_instance RENAME INDEX IDX_A2BD55DE3A51721D TO IDX_user_instance_instance');
        $this->addSql('ALTER TABLE user_instance RENAME INDEX IDX_A2BD55DEA76ED395 TO IDX_user_instance_user');
        $this->addSql('ALTER TABLE user_invite CHANGE expires_at expires_at DATETIME NOT NULL COMMENT \'(DC2Type:datetime_immutable)\', CHANGE accepted_at accepted_at DATETIME DEFAULT NULL COMMENT \'(DC2Type:datetime_immutable)\', CHANGE created_at created_at DATETIME NOT NULL COMMENT \'(DC2Type:datetime_immutable)\'');
        $this->addSql('ALTER TABLE user_invite RENAME INDEX UNIQ_A2B00BEAAEA34913 TO UNIQ_user_invite_reference');
        $this->addSql('ALTER TABLE user_invite RENAME INDEX UNIQ_A2B00BEAB3BC57DA TO UNIQ_user_invite_token_hash');
    }
}
