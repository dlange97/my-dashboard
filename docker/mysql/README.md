# docker/mysql

## Overview

MySQL setup for local development (and the single-host compose deployment).

## Contents

- `init.sh`: creates all service databases (and `_test` variants) and grants them to `MYSQL_USER`
  (admin/dev account, e.g. for a GUI client; no service uses it).
- `service-users.sh`: one user per service (`auth_svc`, `dashboard_svc`, `events_svc`,
  `notification_svc`, `translation_svc`) with privileges on its own database and its `_test`
  variant only. Passwords: `<SERVICE>_DB_PASSWORD` in `.env`. Idempotent.
- `my.cnf`: server settings.

## Behavior

Both scripts are mounted into `/docker-entrypoint-initdb.d/` (`10-init.sh`, `20-service-users.sh`) and
run automatically on the first start with an empty `mysql97_data` volume.

For an EXISTING volume (init scripts do not run again) apply the service users with:

```bash
./backend/helper-scripts/mysql-service-users.sh
```

It recreates only the `mysql` container (data volume kept) so it gets the new passwords, runs
`service-users.sh` and checks that every user can reach its own database and NOT the others.
