# Mercure hub (live updates, L2). SR-L30 / L1P-05.
#
# Thin layer over the upstream image, pinned by digest (Mercure.rocks 1.1.10, Caddy v2.11.9, Alpine 3.24):
#   - `apk upgrade`: the upstream image ships 13 HIGH CVEs in its Alpine packages (busybox, openssl; PoC L1),
#     the Go binary itself had none. The upgrade makes the result depend on the build date, so the build is NOT
#     reproducible from this file alone: CI records the digest of the image it built and scanned
#     (job `mercure`, step summary) and docker-compose.prod.yml runs that digest (MERCURE_IMAGE). Rebuilt weekly
#     (.github/workflows/mercure-scan.yml).
#   - no default Caddyfile: the config is always mounted read-only (docker/mercure/Caddyfile[.dev]);
#   - non-root (the upstream image has no USER).
# Target (Z, L1P-05): `scratch` / distroless `static:nonroot` with the static /usr/bin/caddy only (no busybox,
# no openssl); needs a healthcheck that does not run inside the container (see docs/deploy.md, "Mercure").
#
# AGPL-3.0 (K36): the hub runs unmodified, in its own container.
FROM dunglas/mercure:v1.1.10@sha256:a23048514eaefd8c4f3e89850c2bbcf6b5866cd678f393d15e5c322024fb3914

RUN apk upgrade --no-cache \
    && rm -f /etc/caddy/Caddyfile \
    && apk info -v 2>/dev/null | sort > /etc/mercure-packages.txt

USER 65534:65534
EXPOSE 8080
# Listens on :8080 only (admin off, auto_https off); /healthz is answered by the Caddyfile, never routed by nginx.
HEALTHCHECK --interval=10s --timeout=3s --retries=5 CMD ["wget", "-q", "-O", "/dev/null", "http://127.0.0.1:8080/healthz"]
CMD ["caddy", "run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"]
