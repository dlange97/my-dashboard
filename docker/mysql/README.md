# docker/mysql

## Overview

MySQL setup for local development.

## Contents

- `init.sh` — creates all service databases (and `_test` variants) and grants them to `MYSQL_USER`.

## Behavior

`init.sh` is mounted by Docker Compose into `/docker-entrypoint-initdb.d/` and executed automatically on the first MySQL container startup.
