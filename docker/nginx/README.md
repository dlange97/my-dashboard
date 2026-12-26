# docker/nginx

## Overview

Nginx is the API gateway: one entry point, routing by path prefix to the PHP-FPM services
(FastCGI) and everything else to the frontend.

## Contents

- `default.conf`: **dev** (docker-compose.yml). HTTP on :80, Vite dev server with HMR (ws:), relaxed CSP.
- `prod.conf`: **production** (docker-compose.prod.yml). :80 redirects to HTTPS, TLS on :443
  (certificates in `/etc/nginx/tls`), HSTS, strict CSP (API: `default-src 'none'`; the SPA image sends its
  own policy without `unsafe-inline`/`unsafe-eval`), `/<svc>/ready` only from loopback + exact allow-listed addresses (exact-match
  locations, `snippets/ready-acl.conf`), `client_max_body_size 1m`, JSON access log, optional `real_ip`.
- `snippets/request-id.conf`: `$req_id`, the correlation ID (valid client `X-Request-Id` or `$request_id`).
- `snippets/fastcgi-symfony.conf`: FastCGI parameters shared by every PHP location (passes `X-Request-Id`).
- `nginx.conf`: main config mounted in dev and prod: `worker_processes 2`, `worker_connections 4096`,
  `worker_rlimit_nofile 8192` (connection budget of the live streams, L1P-02).
- `snippets/mercure-zones.conf` / `snippets/mercure-location.conf`: live updates hub (L2) at
  `= /.well-known/mercure`: query allow-list (only `match=`, at most 16, the only escape `%2F`), request-header
  allow-list (only the hub cookie, never `jwt_token`/`refresh_token`), SSE without buffering, `limit_conn` 40 per IP
  and `live_total` 1600, `limit_req` 60/min per IP. The hub cookie (`__Host-mercure_access_token` in prod,
  `mercure_access_token` in dev) is removed from every other location (maps in `default.conf` / `prod.conf`).
  docs/deploy.md, section 9.
- `default.conf.simple`: old reference config (not used).

Every response carries `X-Request-Id`; the PHP services log the same value (`extra.request_id`) and pass it
to Messenger consumers.

## Check

```bash
docker compose exec nginx nginx -t
```
- `snippets/ready-acl.conf`: loopback-only ACL of the `/<svc>/ready` locations (prod); extra addresses via `ready-allow.default.conf` / `NGINX_READY_ALLOW_CONF`.
- `real-ip.off.conf` (default) / `real-ip.example.conf`: `set_real_ip_from` for a load balancer in front of
  nginx (prod, mounted via `NGINX_REAL_IP_CONF`). The PHP services get the client address only as `REMOTE_ADDR`;
  client-sent `X-Forwarded-For` is replaced, never trusted (docs/deploy.md).
- `test-prod-conf.sh`: runs the real `prod.conf` in Docker against a stub PHP-FPM (ready ACL, XFF spoofing,
  real_ip, body limit, headers, live updates hub location with an echo hub). Used by CI and runnable locally; creates and removes only its own resources.
