#!/bin/sh
# Prod entrypoint (SEC-09). The container runs with a read-only root filesystem and tmpfs over /app/var/cache
# (docker-compose.prod.yml), which hides the cache warmed at build time. Seed the tmpfs from the image copy
# (/opt/app-cache) before PHP starts, so the OPcache preload file and the compiled container are in place and the
# first request does not rebuild them. Without a tmpfs (plain `docker run`) it copies into the image layer instead.
set -eu

if [ -d /opt/app-cache/prod ] && [ ! -e /app/var/cache/prod/App_KernelProdContainer.php ]; then
    mkdir -p /app/var/cache
    cp -R /opt/app-cache/. /app/var/cache/
fi

exec docker-php-entrypoint "$@"
