#!/bin/sh
# Loads the PUBLIC keys from read-only files into the env read by the Caddyfile ({env.*}), then starts the hub.
# The hub never gets a private key.
set -eu
MERCURE_PUBLISHER_JWT_KEY="$(cat /keys/publisher.pub.pem)"
export MERCURE_PUBLISHER_JWT_KEY
if [ "${HUB_SUB_MODE:-jwt}" = "jwt" ]; then
  MERCURE_SUBSCRIBER_JWT_KEY="$(cat /keys/subscriber.pub.pem)"
  export MERCURE_SUBSCRIBER_JWT_KEY
fi
exec caddy run --config /poc/Caddyfile --adapter caddyfile
