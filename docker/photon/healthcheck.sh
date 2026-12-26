#!/usr/bin/env bash
# Photon healthcheck: GET /status on loopback, healthy only on HTTP 200. Uses bash /dev/tcp so the runtime image
# needs no curl/wget. Prints nothing (the response is not logged).
#
# G1-S01 warm-up: right after a start the index pages are cold and real queries time out (they would count in the
# proxy's circuit breaker). Until the marker in /tmp (tmpfs, gone with the container) exists, the check also runs
# five control queries (search Kraków, search Warszawa, reverse in Warsaw, two long 12-word queries) and reports
# healthy only when all five answer 200 within 3 s each (worst case 3 + 5 x 3 = 18 s < the 20 s check timeout).
#
# G1-R01 periodic warm-up: after hours without traffic the host reclaims the page cache of the mmap-ed index and
# the first real queries are slow again (seen: first run after ~11 h idle failed). So when the marker is older than
# WARM_EVERY seconds, the check runs a rotating set of control queries (exact, fuzzy/misspelled, street, reverse)
# and refreshes the marker. A failed periodic warm-up does not make the container unhealthy (/status decides); the
# marker stays old, so the next check tries again.
set -u
MARKER=/tmp/.photon-warm
WARM_EVERY=300
HEAVY_FUZZY='/api?q=Krakow%20Warszawa%20Gdansk%20Lodz%20Poznan%20Wroclaw%20Szczecin%20Lublin%20Katowice%20Bydgoszcz%20Torun%20Rzeszow&limit=5&lang=pl'
HEAVY_POLISH='/api?q=%C5%81%C3%B3d%C5%BA%20Krak%C3%B3w%20ulica%20D%C5%82uga%20Floria%C5%84ska%20Marsza%C5%82kowska%20Piotrkowska%20Ko%C5%9Bciuszki%20Mickiewicza%20Sienkiewicza%20Rynek%20G%C5%82%C3%B3wny&limit=5&lang=pl'

get() { # path [read timeout] -> 0 on HTTP 200
  local line
  exec 3<>/dev/tcp/127.0.0.1/2322 || return 1
  printf 'GET %s HTTP/1.0\r\nHost: localhost\r\nConnection: close\r\n\r\n' "$1" >&3
  IFS= read -r -t "${2:-4}" line <&3 || { exec 3>&-; return 1; }
  exec 3>&-
  [[ "$line" =~ ^HTTP/1\.[01]\ 200 ]]
}

get /status || exit 1

if [[ ! -f "$MARKER" ]]; then
  get '/api?q=Krak%C3%B3w&limit=1' 3 || exit 1
  get '/api?q=Warszawa&limit=1' 3 || exit 1
  get '/reverse?lat=52.2297&lon=21.0122&limit=1' 3 || exit 1
  # G1-R01: two long multi-word queries warm the fuzzy path (a 12-word query took 1.4 s right after start without them).
  get "$HEAVY_FUZZY" 3 || exit 1
  get "$HEAVY_POLISH" 3 || exit 1
  : > "$MARKER"
  exit 0
fi

now=$(date +%s)
(( now - $(stat -c %Y "$MARKER") < WARM_EVERY )) && exit 0

periodic=(
  "$HEAVY_FUZZY"
  "$HEAVY_POLISH"
  '/api?q=Krak%C3%B3w&limit=5&lang=pl'
  '/api?q=Warszawa%20Marsza%C5%82kowska&limit=5&lang=pl'
  '/api?q=Gdansk%20Dluga&limit=5&lang=pl'
  '/api?q=Wroclwa%20Rynek&limit=5&lang=pl'
  '/api?q=%C5%81%C3%B3d%C5%BA%20Piotrkowska%2012&limit=5&lang=pl'
  '/api?q=Pozna%C5%84%20Stary%20Rynek&limit=5&lang=pl'
  '/reverse?lat=50.0614&lon=19.9372&limit=1&lang=pl'
  '/reverse?lat=54.3520&lon=18.6466&limit=1&lang=pl'
)
# Both heavy queries every time, then 2 of the other 8 in rotation: 4 queries of at most 3 s.
start=$(( 2 + now / WARM_EVERY % 4 * 2 ))
for path in "${periodic[@]:0:2}" "${periodic[@]:start:2}"; do
  get "$path" 3 || exit 0
done
: > "$MARKER"
exit 0
