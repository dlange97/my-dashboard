# Mercure hub: PoC L1 (live updates)

An isolated proof of concept for the Mercure hub behind nginx. It is **not** wired into the main
`docker-compose*.yml`, `docker/nginx/*` or CI. Results and the recommended production config are in
`d:\projects\worker\2026-12-25-l1-poc-postep.md`. Threat model: `2026-12-25-model-zagrozen-live-aktualizacje.md`.

> **Warning (L1P-11):** the PoC nginx (`nginx/`) contains deliberately UNSAFE variants (`/naive`, `/nolimit`,
> `/buffered`, `/echo`). Never copy them into `docker/nginx/`: CI (`docker/mercure/check-config.sh`) fails if they
> appear there. The production hub config lives in `docker/mercure/` and `docker/nginx/snippets/mercure-*.conf`.

## What runs
| Service | Role |
|---|---|
| `mercure` | production-like hub (`hub/Caddyfile`): `dunglas/mercure:v1.1.10` pinned by digest, uid 65534, `read_only`, `cap_drop: ALL`, `admin off`, transport `local`, static ES256 keys |
| `mercure-short` | same hub, `write_timeout 20s`, `heartbeat 5s`, no subscription limits (P1, connection-budget test) |
| `mercure-jwks` | same hub, subscriber keys from `jwks_uri` (P6) |
| `nginx` | `nginx:1.27-alpine`, `127.0.0.1:18080`; `location = /.well-known/mercure` is the production block (`nginx/snippets/mercure-*.conf`); the other locations are PoC variants |
| `echo` | header echo behind the same nginx snippet (what the hub would receive) |
| `client` / `keygen` | `node:20` tools (profile `tools`): test runner and throwaway key generator |

Networks: `poc_front` (host ↔ nginx ↔ client), `live_edge` (nginx ↔ hubs, `internal`), `live_pub`
(client as publisher ↔ hubs, `internal`). The hubs have no `ports:`.

## Run
From `docker/mercure-poc/` (Git Bash: `export MSYS_NO_PATHCONV=1`):
```sh
C="docker compose -p mydashboard-poc -f docker-compose.poc.yml"
$C run --rm keygen                    # throwaway keys in .keys/ (gitignored)
$C up -d
$C run --rm client node poc.mjs explore p1 p2 p3 grants auth cors lei p4src hb p6
# limit tests (nginx limit_req 30/min per IP: run them after a 60 s pause)
$C run --rm client node poc.mjs p4
POC_WORKER_CONNECTIONS=64 $C up -d --force-recreate --no-deps nginx && $C run --rm -e N=40 client node poc.mjs p4wc
# real client IP at the hub (trust ONLY the nginx address/subnet):
POC_CADDY_GLOBAL_EXTRA=$'servers {\n\t\ttrusted_proxies static <nginx-ip>/32\n\t\tclient_ip_headers X-Forwarded-For\n\t\ttrusted_proxies_strict\n\t}' $C up -d --force-recreate --no-deps mercure
```
Clean up (only PoC resources):
```sh
$C --profile tools down --remove-orphans   # containers + PoC networks; volumes are anonymous tmpfs only
rm -rf .keys
```

## Notes
- Tokens follow Mercure 1.x: header `typ: at+jwt`, `iss` = issuer block, `aud` = `resource_identifier`,
  `authorization_details[{type: "https://mercure.rocks/authorization-detail", actions, topics:[{match}]}]`.
- Subscribers use `?match=<exact topic>` (`topic=` is rejected with 400 in 1.x).
- `hub/subscriber-file.caddy` shows key loading with `{file./path}` (no shell needed, works on a static base image).
- Trivy: `docker run --rm -v /root/.cache aquasec/trivy:latest image --image-src remote --severity CRITICAL,HIGH <image@digest>`.

## Smoke of the real dev stack (L2)
`tools/dev-smoke.sh [email]` runs `tools/dev-smoke.mjs` (node:20-alpine) against nginx -> mercure of the main dev stack
(not the PoC hubs): token endpoint, delivery latency of a real change (one map point, created and hard-deleted),
envelope, per-token limit, `Last-Event-ID`, the nginx query allow-list, cookie handling and the heartbeat (~40 s).
It issues one subscriber token (counts against the 8-token cap of the user) and prints no token.
