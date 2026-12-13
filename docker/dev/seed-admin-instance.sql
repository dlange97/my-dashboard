-- Tylko dev: tworzy instancję "Dev" i przypisuje do niej konto administratora,
-- żeby po zalogowaniu od razu można było pracować. Skrypt można uruchamiać wielokrotnie.
-- @email ustawia dev.ps1 / dev.sh przed tym plikiem.
SET @iid := '00000000-0000-4000-8000-000000000001';

INSERT IGNORE INTO `instance` (id, name, subdomain, created_at, updated_at)
VALUES (@iid, 'Dev', 'dev', NOW(), NOW());

INSERT IGNORE INTO `user_instance` (user_id, instance_id)
SELECT id, @iid FROM `user` WHERE email = @email;

UPDATE `user` SET instance_id = @iid WHERE email = @email AND instance_id IS NULL;
