# syntax=docker/dockerfile:1.7
#
# One image definition for every PHP service (W5). Build context: ./backend, so the
# shared-bundle (path repository ../shared-bundle) ends up inside the prod image.
#
#   docker build -f backend/docker/php/Dockerfile --build-arg SERVICE=dashboard --target dev  backend
#   docker build -f backend/docker/php/Dockerfile --build-arg SERVICE=dashboard --target prod backend
#
# Stages (the service-independent ones come first, so all five services share their layers):
#   php-base   php-fpm + runtime extensions (intl, pdo_mysql, zip, amqp; OPcache is part of PHP since 8.5) + FastCGI healthcheck
#   dev-tools  + xdebug, pcov, composer, dev entrypoint
#   dev        dev-tools + SERVICE; code and vendor come from bind mounts / volumes
#   build      composer install --no-dev, classmap-authoritative autoloader, warmed prod cache
#   prod       php-base + /app and /shared-bundle from `build`, OPcache without timestamp checks
#              + preload, runs as www-data, no composer / xdebug / pcov

# Not 8.6 yet: xdebug 3.5 and pcov 1.0 do not build on it, lcobucci/jwt 5.6 (composer.lock) does not allow it.
ARG PHP_VERSION=8.5

# ─── php-base ──────────────────────────────────────────────────────────────────
FROM php:${PHP_VERSION}-fpm-alpine AS php-base

RUN set -eux; \
    apk add --no-cache icu-libs libzip rabbitmq-c fcgi; \
    apk add --no-cache --virtual .build-deps $PHPIZE_DEPS icu-dev libzip-dev rabbitmq-c-dev linux-headers; \
    pecl install amqp; \
    docker-php-ext-enable amqp; \
    docker-php-ext-install -j"$(nproc)" intl pdo_mysql zip; \
    apk del .build-deps; \
    rm -rf /tmp/pear /var/cache/apk/*

COPY docker/php/conf.d/app.ini "$PHP_INI_DIR/conf.d/zz-app.ini"
COPY --chmod=0755 docker/php/php-fpm-healthcheck /usr/local/bin/php-fpm-healthcheck

WORKDIR /app
EXPOSE 9000

# Liveness of the FPM pool and the Symfony kernel, straight over FastCGI (no nginx, no HTTP server).
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=5 CMD ["php-fpm-healthcheck"]

# ─── dev-tools ─────────────────────────────────────────────────────────────────
FROM php-base AS dev-tools

RUN set -eux; \
    apk add --no-cache bash git openssl unzip; \
    apk add --no-cache --virtual .build-deps $PHPIZE_DEPS linux-headers; \
    pecl install xdebug pcov; \
    # Loaded exactly once (here); conf.d/xdebug.ini only holds settings.
    docker-php-ext-enable xdebug pcov; \
    apk del .build-deps; \
    rm -rf /tmp/pear /var/cache/apk/*

COPY --from=composer:2 /usr/bin/composer /usr/bin/composer
COPY docker/php/conf.d/opcache-dev.ini "$PHP_INI_DIR/conf.d/zz-opcache.ini"
COPY docker/php/conf.d/xdebug.ini "$PHP_INI_DIR/conf.d/zz-xdebug.ini"
COPY --chmod=0755 docker/php/entrypoint-dev.sh /usr/local/bin/docker-entrypoint-dev
ENV COMPOSER_ALLOW_SUPERUSER=1

# ─── dev ───────────────────────────────────────────────────────────────────────
FROM dev-tools AS dev

ARG SERVICE
RUN test -n "$SERVICE" || (echo "Build arg SERVICE is required (auth|dashboard|events|notification|translation)" >&2; exit 1)
ENV SERVICE=${SERVICE} \
    HEALTHCHECK_PATH=/${SERVICE}/health

# Code is bind-mounted to /app and the shared-bundle to /shared-bundle (docker-compose.yml).
ENTRYPOINT ["docker-entrypoint-dev"]
CMD ["php-fpm"]

# ─── build (prod dependencies + warmed cache) ─────────────────────────────────
FROM php-base AS build

ARG SERVICE
RUN test -n "$SERVICE" || (echo "Build arg SERVICE is required (auth|dashboard|events|notification|translation)" >&2; exit 1)

COPY --from=composer:2 /usr/bin/composer /usr/bin/composer
ENV COMPOSER_ALLOW_SUPERUSER=1 \
    APP_ENV=prod \
    APP_DEBUG=0

# Path repository "../shared-bundle" resolves to /shared-bundle (symlinked into vendor/).
COPY shared-bundle/ /shared-bundle/
COPY ${SERVICE}-service/composer.json ${SERVICE}-service/composer.lock ${SERVICE}-service/symfony.lock ./
RUN composer install --no-dev --no-scripts --no-autoloader --prefer-dist --no-interaction --no-progress

COPY ${SERVICE}-service/ ./
RUN set -eux; \
    composer dump-autoload --no-dev --optimize --classmap-authoritative --no-interaction; \
    test -f vendor/autoload_runtime.php; \
    # Warming the cache needs no real secrets: placeholder values exist only for this command
    # (Doctrine needs a DATABASE_URL with serverVersion, it does not connect). Runtime env wins.
    APP_SECRET=build-only \
    DATABASE_URL="mysql://build:build@127.0.0.1:3306/build?serverVersion=9.7&charset=utf8mb4" \
    MESSENGER_TRANSPORT_DSN="in-memory://" \
    DEFAULT_URI="http://localhost" \
    php bin/console cache:warmup --env=prod --no-debug; \
    rm -rf var/log/* tests tools test-output phpunit.xml.dist phpstan.neon.dist phpcs.xml.dist

# ─── prod ──────────────────────────────────────────────────────────────────────
FROM php-base AS prod

ARG SERVICE
ENV SERVICE=${SERVICE} \
    HEALTHCHECK_PATH=/${SERVICE}/health \
    APP_ENV=prod \
    APP_DEBUG=0

COPY docker/php/conf.d/opcache-prod.ini "$PHP_INI_DIR/conf.d/zz-opcache.ini"
COPY docker/php/conf.d/prod-hardening.ini "$PHP_INI_DIR/conf.d/zz-prod-hardening.ini"
COPY docker/php/conf.d/fpm-prod.conf /usr/local/etc/php-fpm.d/zz-app.conf

# Code is owned by root and read-only for the app user; only var/ is writable.
COPY --from=build /shared-bundle /shared-bundle
COPY --from=build /app /app
RUN set -eux; \
    rm -rf /shared-bundle/vendor; \
    mkdir -p var/log config/jwt; \
    # Keep the build-time cache aside: compose mounts a tmpfs on var/cache and entrypoint-prod.sh seeds it from here.
    cp -R var/cache /opt/app-cache; \
    chown -R www-data:www-data var /opt/app-cache

COPY --chmod=0755 docker/php/entrypoint-prod.sh /usr/local/bin/entrypoint-prod

USER www-data

ENTRYPOINT ["entrypoint-prod"]

# No migrations here: they run as a separate one-off step before traffic is switched
# (docker compose -f docker-compose.yml -f docker-compose.prod.yml --profile migrate run --rm <svc>-migrate).
CMD ["php-fpm"]
