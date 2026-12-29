#!/usr/bin/env bash
# L2-05: verify, ON THE DEPLOY HOST, the exact hub image that docker-compose.prod.yml will run (MERCURE_IMAGE) before
# `up`: the same gates as the CI job `mercure` (runtime checks with the prod Caddyfile + Trivy, blocking on fixable
# CRITICAL/HIGH), applied to the image by digest. Use it when the image does not come from the CI push to GHCR
# (e.g. built on the host), and also for a CI digest after the weekly scan failed.
#   docker/mercure/verify-image.sh "$MERCURE_IMAGE"
# The reference must be pinned (`<repo>@sha256:<64 hex>`); a tag is refused (it can move after the scan).
# For an image built on the host without a registry, push it to the deploy registry first or run the checks on
# its local id with ALLOW_LOCAL_ID=1 and pin MERCURE_IMAGE to that `sha256:<id>`.
set -euo pipefail
REF="${1:?usage: verify-image.sh <repo@sha256:digest>}"
TRIVY_IMAGE="${TRIVY_IMAGE:-aquasec/trivy:0.77.0@sha256:6c905f47039ccead7e05e9c452b9a880e02d5a410d7eb6b70fa71fd9f7f54a36}"
cd "$(dirname "$0")"
export MSYS_NO_PATHCONV=1

if [[ "$REF" =~ ^[a-z0-9][a-z0-9._/:-]*@sha256:[0-9a-f]{64}$ ]]; then
  docker image inspect "$REF" >/dev/null 2>&1 || docker pull -q "$REF" >/dev/null
elif [ "${ALLOW_LOCAL_ID:-0}" = "1" ] && [[ "$REF" =~ ^sha256:[0-9a-f]{64}$ ]]; then
  docker image inspect "$REF" >/dev/null
else
  echo "FAIL - not pinned by digest: $REF (expected <repo>@sha256:<64 hex>)" >&2
  exit 1
fi

bash ./test-image.sh "$REF"
docker run --rm -v /var/run/docker.sock:/var/run/docker.sock "$TRIVY_IMAGE" image \
  --timeout 10m --scanners vuln --severity CRITICAL,HIGH --ignore-unfixed --exit-code 1 --no-progress "$REF"
echo "ok   - Trivy: no fixable CRITICAL/HIGH"
echo "RESULT: $REF verified (image id $(docker image inspect -f '{{.Id}}' "$REF"))"
