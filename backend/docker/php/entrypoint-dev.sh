#!/bin/sh
# Dev entrypoint for every PHP service (W5). Fails loudly: any error stops the container,
# `docker compose ps` shows it restarting and `docker compose logs <svc>` shows why.
#   1. wait for MySQL (DATABASE_URL), max DB_WAIT_SECONDS; skipped with DB_WAIT=0 (live-publisher: no database)
#   2. JWT: auth-service (JWT_KEY_ROLE=issuer) generates the pair if missing and publishes ONLY the
#      public key to /jwt-public; the others (JWT_KEY_ROLE=verifier) wait for that public key
#   2b. Mercure (MERCURE_KEY_ROLE=subscriber|publisher): ES256 pair in the own volume, public key to /mercure-public
#   3. composer install when vendor/ is missing or stale
#   4. doctrine:migrations:migrate (no "|| true": a failed migration is a failed start)
set -eu

cd /app
log() { echo "=== [${SERVICE:-php}] $*"; }

# ── 1. MySQL ──────────────────────────────────────────────────────────────────
if [ "${DB_WAIT:-1}" = "1" ]; then
wait_seconds="${DB_WAIT_SECONDS:-120}"
log "Waiting for MySQL (max ${wait_seconds}s)"
elapsed=0
until php -r '
    $u = parse_url((string) getenv("DATABASE_URL"));
    if (!is_array($u) || !isset($u["host"])) { fwrite(STDERR, "DATABASE_URL is missing or invalid\n"); exit(2); }
    $dsn = sprintf("mysql:host=%s;port=%d;dbname=%s", $u["host"], $u["port"] ?? 3306, ltrim($u["path"] ?? "", "/"));
    try { new PDO($dsn, urldecode($u["user"] ?? ""), urldecode($u["pass"] ?? ""), [PDO::ATTR_TIMEOUT => 2]); }
    catch (PDOException $e) { fwrite(STDERR, "  " . $e->getMessage() . "\n"); exit(1); }
' 2>/tmp/db-wait.err; do
    status=$?
    if [ "$status" -eq 2 ]; then cat /tmp/db-wait.err >&2; exit 1; fi
    elapsed=$((elapsed + 2))
    if [ "$elapsed" -ge "$wait_seconds" ]; then
        log "MySQL not reachable after ${wait_seconds}s:" >&2
        cat /tmp/db-wait.err >&2
        exit 1
    fi
    sleep 2
done
log "MySQL is ready"
else
    log "No database for this container (DB_WAIT=0)"
fi

# ── 2. JWT keys ───────────────────────────────────────────────────────────────
case "${JWT_KEY_ROLE:-verifier}" in
    issuer)
        if [ ! -f config/jwt/private.pem ]; then
            : "${JWT_PASSPHRASE:?JWT_PASSPHRASE is required to generate the JWT key pair}"
            log "Generating JWT key pair"
            mkdir -p config/jwt
            openssl genpkey -out config/jwt/private.pem -aes256 -algorithm rsa \
                -pkeyopt rsa_keygen_bits:4096 -pass env:JWT_PASSPHRASE
            openssl pkey -in config/jwt/private.pem -out config/jwt/public.pem -pubout -passin env:JWT_PASSPHRASE
        fi
        chmod 600 config/jwt/private.pem
        chmod 644 config/jwt/public.pem
        chown www-data:www-data config/jwt/private.pem config/jwt/public.pem
        if [ -d /jwt-public ]; then
            # Atomic publish: verifiers never see a half-written key.
            cp config/jwt/public.pem /jwt-public/.public.pem.tmp
            chmod 644 /jwt-public/.public.pem.tmp
            mv /jwt-public/.public.pem.tmp /jwt-public/public.pem
            log "JWT public key published to /jwt-public"
        fi
        ;;
    verifier)
        log "Waiting for the JWT public key (published by auth-service)"
        elapsed=0
        until [ -f config/jwt/public.pem ]; do
            elapsed=$((elapsed + 2))
            if [ "$elapsed" -ge 300 ]; then log "JWT public key not found after 300s" >&2; exit 1; fi
            sleep 2
        done
        if [ -f config/jwt/private.pem ]; then
            log "WARNING: a JWT private key is mounted in a verifier service; only auth-service may hold it" >&2
        fi
        ;;
    none) ;;
    *) log "Unknown JWT_KEY_ROLE=${JWT_KEY_ROLE}" >&2; exit 1 ;;
esac

# ── 2b. Mercure keys (L2, D-L5 b) ─────────────────────────────────────────────
# ES256 (EC P-256) pairs, dev only; prod mounts them as Docker secrets. auth-php (subscriber) and live-publisher
# (publisher) each generate their own pair in their own volume and publish ONLY the public key to /mercure-public,
# under the file names the hub's Caddyfile reads ({file./run/secrets/mercure_<role>_pub}).
mercure_key_pair() {
    role="$1"; key="$2"
    if [ ! -f "$key" ]; then
        log "Generating the Mercure ${role} key pair (ES256)"
        mkdir -p "$(dirname "$key")"
        umask 077
        openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out "$key.tmp"
        mv "$key.tmp" "$key"
        umask 022
    fi
    chmod 600 "$key"
    chown www-data:www-data "$key"
    if [ -d /mercure-public ]; then
        openssl pkey -in "$key" -pubout -out "/mercure-public/.mercure_${role}_pub.tmp"
        chmod 644 "/mercure-public/.mercure_${role}_pub.tmp"
        mv "/mercure-public/.mercure_${role}_pub.tmp" "/mercure-public/mercure_${role}_pub"
        log "Mercure ${role} public key published to /mercure-public"
    fi
}
case "${MERCURE_KEY_ROLE:-none}" in
    subscriber) mercure_key_pair subscriber "${MERCURE_SUBSCRIBER_KEY:?MERCURE_SUBSCRIBER_KEY is required}" ;;
    publisher) mercure_key_pair publisher "${MERCURE_PUBLISHER_KEY:?MERCURE_PUBLISHER_KEY is required}" ;;
    none) ;;
    *) log "Unknown MERCURE_KEY_ROLE=${MERCURE_KEY_ROLE}" >&2; exit 1 ;;
esac

# ── 3. Composer ───────────────────────────────────────────────────────────────
if [ ! -f vendor/autoload.php ] || ! php -r "require 'vendor/autoload.php';" >/dev/null 2>&1 \
    || [ composer.lock -nt vendor/composer/installed.json ]; then
    log "Installing dependencies"
    composer install --no-interaction --prefer-dist --no-progress
fi

# ── 4. Migrations + cache ─────────────────────────────────────────────────────
if [ "${RUN_MIGRATIONS:-1}" = "1" ]; then
    log "Running migrations"
    php bin/console doctrine:migrations:migrate --no-interaction --allow-no-migration
fi
php bin/console cache:clear --no-interaction
# cache:clear runs as root; php-fpm (www-data) must still be able to write below var/ (profiler storage,
# logs, runtime caches). Without this APP_DEBUG=0 gives HTTP 500 "Unable to create the storage directory".
chown -R www-data:www-data var 2>/dev/null || true
chmod -R u+rwX,g+rwX var 2>/dev/null || true

log "Ready"
exec docker-php-entrypoint "$@"
