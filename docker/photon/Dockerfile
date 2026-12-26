# syntax=docker/dockerfile:1.7
#
# Photon geocoder (G1, GEO-P27/P28). Own image: there is no official komoot image and community images are not
# accepted (unknown build, data downloaded at runtime). The JAR comes from GitHub Releases and is verified against
# a pinned SHA-256 (release assets are not immutable). Changing the version = one PR changing BOTH args.
#
# Targets:
#   runtime  photon serve (no curl/zstd, no shell tools beyond the base image), network `geo` (internal) only
#   import   runtime + curl/zstd/ca-certificates, used by the one-shot `photon-import` job (egress network)

# ─── fetch: download + verify the release JAR ─────────────────────────────
# Base pinned by digest in BOTH stages (Dependabot `docker` bumps tag + digest together; no ARG in FROM).
FROM eclipse-temurin:21-jre-noble@sha256:24993b031606539deb2743c4623a63285995177fcabbf8f99378a241dddab5f7 AS fetch
ARG PHOTON_VERSION=1.3.0
ARG PHOTON_SHA256=a89707c0045e4807b2a1180e132e68e108d998709f48b6c94b98a6e281f571a5
RUN apt-get update \
 && apt-get install -y --no-install-recommends curl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /build
RUN curl --proto '=https' --tlsv1.2 -fsSL -o photon.jar \
      "https://github.com/komoot/photon/releases/download/${PHOTON_VERSION}/photon-${PHOTON_VERSION}.jar" \
 && echo "${PHOTON_SHA256}  photon.jar" | sha256sum -c -

# ─── runtime ──────────────────────────────────────────────────────────────
FROM eclipse-temurin:21-jre-noble@sha256:24993b031606539deb2743c4623a63285995177fcabbf8f99378a241dddab5f7 AS runtime
ARG PHOTON_VERSION=1.3.0
LABEL org.opencontainers.image.title="mydashboard-photon" \
      org.opencontainers.image.version="${PHOTON_VERSION}" \
      org.opencontainers.image.licenses="Apache-2.0" \
      org.opencontainers.image.description="Photon geocoder (komoot/photon, Apache-2.0); data: OpenStreetMap contributors, ODbL"

# The final `find` (G1-S11, defence in depth next to no-new-privileges + cap_drop ALL): no SUID/SGID binaries.
RUN groupadd --system --gid 10001 photon \
 && useradd --system --uid 10001 --gid 10001 --home-dir /opt/photon --shell /usr/sbin/nologin photon \
 && mkdir -p /opt/photon /data \
 && chown 10001:10001 /data \
 && find / -xdev -type f \( -perm -4000 -o -perm -2000 \) -exec chmod ug-s {} +

COPY --from=fetch --chown=root:root --chmod=0444 /build/photon.jar /opt/photon/photon.jar
COPY --chown=root:root --chmod=0444 docker/photon/log4j2.xml /opt/photon/log4j2.xml
COPY --chown=root:root --chmod=0444 docker/photon/NOTICE /opt/photon/NOTICE
COPY --chown=root:root --chmod=0555 docker/photon/healthcheck.sh /usr/local/bin/photon-healthcheck

WORKDIR /opt/photon
USER 10001:10001

# GEO-P06/P22/P24: no -cors-any, no -enable-update-api, 5 results max, 1 s query timeout (below the 1.5 s the proxy
# waits, G1-S01: Photon never keeps computing for a client that gave up), request logs off
# (log4j2.xml: WARN), JVM exits on OOM (restart policy brings it back). Heap: JAVA_HEAP (compose), ~65% of mem_limit.
ENV JAVA_HEAP=2g \
    PHOTON_DATA_DIR=/data/current \
    PHOTON_LANGUAGE=pl
EXPOSE 2322
# timeout: /status plus up to three warm-up queries of 4 s each on the first successful check, later every 5 min
# four periodic warm-up queries of 3 s each (G1-R01): at most 16 s.
HEALTHCHECK --interval=15s --timeout=20s --start-period=120s --retries=5 CMD ["photon-healthcheck"]
# Shell form on purpose (variables); `exec` keeps java as PID 1 child-free for signals.
CMD exec java -Xms256m -Xmx${JAVA_HEAP} -XX:+ExitOnOutOfMemoryError -XX:+UseG1GC \
      -Djava.io.tmpdir=/tmp -Dlog4j2.configurationFile=/opt/photon/log4j2.xml -Dlog4j2.disable.jmx=true \
      -jar /opt/photon/photon.jar serve \
      -data-dir "${PHOTON_DATA_DIR}" -listen-ip 0.0.0.0 -listen-port 2322 \
      -max-results 5 -query-timeout 1 -default-language "${PHOTON_LANGUAGE}"

# ─── import (one-shot job, egress network) ────────────────────────────────
FROM runtime AS import
USER root
RUN apt-get update \
 && apt-get install -y --no-install-recommends curl ca-certificates zstd \
 && rm -rf /var/lib/apt/lists/*
COPY --chown=root:root --chmod=0555 docker/photon/import.sh /usr/local/bin/photon-import
USER 10001:10001
ENTRYPOINT ["photon-import"]
CMD ["run"]
