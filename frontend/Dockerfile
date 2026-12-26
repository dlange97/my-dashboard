# syntax=docker/dockerfile:1.7
#
# Stages (W5):
#   build  npm ci + vite build + CSP hash of the inline theme script in index.html
#   prod   static SPA served by unprivileged nginx on :8080 (docker-compose.prod.yml, target: prod)
#   dev    Vite dev server (docker-compose.yml). LAST stage on purpose: a build without --target
#          (the dev compose service) keeps producing exactly the dev image it produced before W5.

# ─── packages (named build context) ────────────────────────────
# F7a S06: placeholder for the named context "packages" (compose additional_contexts, CI build-contexts),
# which replaces this stage. Without the context the COPY --from=packages below fails (fail closed) instead
# of BuildKit resolving "packages" as an image from a registry.
FROM scratch AS packages

# ─── build ─────────────────────────────────────────────────────
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
# F7a: shared sync core (../packages/sync-core, Vite alias @mydashboard/sync-core). Named build context
# "packages": docker-compose.prod.yml (additional_contexts) and CI (build-contexts) pass ./packages.
COPY --from=packages sync-core /packages/sync-core
COPY . .
# APP_VERSION: client version compared with X-Min-Client-Version (default: package.json version).
# APP_PWA_KILL_SWITCH=1: emergency build whose sw.js unregisters itself (docs/pwa.md).
ARG APP_VERSION=""
ARG APP_PWA_KILL_SWITCH=""
RUN APP_VERSION="$APP_VERSION" APP_PWA_KILL_SWITCH="$APP_PWA_KILL_SWITCH" npm run build \
 && node docker/csp-hash.mjs dist/index.html > /tmp/csp.conf

# ─── prod ──────────────────────────────────────────────────────
FROM nginxinc/nginx-unprivileged:1.27-alpine AS prod
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /tmp/csp.conf /etc/nginx/snippets/csp.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --retries=3 CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1

# ─── dev ───────────────────────────────────────────────────────
FROM node:22-alpine AS dev

WORKDIR /app

COPY package.json package-lock.json* ./

RUN npm install

COPY . .

EXPOSE 3000

CMD ["npm", "run", "dev", "--", "--host", "0.0.0.0"]
