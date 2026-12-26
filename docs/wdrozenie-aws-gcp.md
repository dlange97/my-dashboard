# Wdrożenie na AWS albo GCP: analiza i instrukcja

Stan cen i stosu: **2026-12-26**. Uzupełnia [deploy.md](deploy.md) (runbook aplikacji); tu są wybór chmury, koszty i postawienie hosta.

## 1. Wynik

**Rekomendacja (kilka–kilkadziesiąt użytkowników): AWS Lightsail 8 GB, Linux, Frankfurt (`eu-central-1`), Docker Compose, ok. 47 USD/mies. netto.**

- Najtańszy wariant AWS/GCP z 8 GB RAM: ok. 40% taniej niż VM na EC2 albo Compute Engine.
- Stos działa bez zmian w kodzie (`docker-compose.prod.yml` i runbook zakładają jeden host).
- W cenie: publiczny IPv4, 160 GB SSD, 5 TB transferu. Bez load balancera i NAT.

**Kiedy wybrać coś innego:**

| Potrzeba | Wybór |
|---|---|
| Dane w Polsce | GCP Compute Engine `e2-standard-2`, Warszawa (ok. 78 USD, z rocznym zobowiązaniem ok. 56 USD) |
| Brak statycznych kluczy na hoście (rola IAM), prywatna sieć do RDS, dostęp bez portu 22 (SSM) | AWS EC2 `t3a.large` (ok. 76 USD) |

**Ograniczenia Lightsail, które przyjmujemy:** CPU typu burstable (baseline 30% na vCPU), brak roli IAM dla instancji (kopie do S3 wymagają klucza, dlatego w 7.6 ma on tylko prawo zapisu), jedna maszyna bez HA.

## 2. Zapotrzebowanie zasobów

Źródła: `docker-compose.yml`, `docker-compose.prod.yml`, `docker stats --no-stream` i `docker system df -v` na stosie **deweloperskim** (bez ruchu).

### 2.1. Kontenery w produkcji

5× PHP-FPM, 3× scheduler, 2× worker, `live-publisher` (razem 11 kontenerów PHP), MySQL 8.4, RabbitMQ, nginx, frontend (statyczny), hub Mercure, Photon i `photon-gateway`, plus jednorazowe migracje i import.

### 2.2. RAM i CPU

| Składnik | Zmierzone (dev) | Limit prod |
|---|---|---|
| MySQL | 563 MiB | brak |
| RabbitMQ | 116 MiB | brak |
| 5× PHP-FPM | 58–145 MiB każdy, razem ok. 444 MiB | 512 MiB i 1 CPU każdy |
| 6× worker/scheduler/publisher | 18–29 MiB każdy, razem ok. 126 MiB | 512 MiB każdy |
| nginx, Mercure | 9 i 11 MiB | 256 MiB każdy |
| frontend | 77 MiB (Vite dev; w prod statyczny nginx, mniej) | 128 MiB |
| Photon | ok. 0,4 GiB w spoczynku (pomiar z deploy.md 8.6) | 3 GiB, 1,5 CPU |
| Import Photona (raz w miesiącu) | szczyt 3,97 GiB | 5,5 GiB |

- Suma zmierzona: ok. 1,35 GiB bez Photona, ok. 1,75 GiB z Photonem.
- Szacunek dla prod pod małym ruchem: 2,5–3 GiB z systemem; w szczycie 5–6 GiB.
- Suma limitów (ok. 9 GiB) przekracza 8 GB. To sufity, nie rezerwacje, ale przy jednoczesnym obciążeniu trzeba pilnować pamięci.
- CPU w spoczynku: ułamek jednego rdzenia. Szczyty: build obrazów, import Photona.
- **Wniosek: 2 vCPU i 8 GB RAM + 4 GB swap na hoście.** 4 GB RAM nie wystarczy.

### 2.3. Dysk

| Co | Rozmiar |
|---|---|
| Indeks Photona (Polska) | 3,0 GB; przy imporcie skrypt wymaga ≥ 20 GB wolnego |
| Wolumen MySQL (dev) | 1,1 GB |
| Obrazy (2 ostatnie wydania) | ok. 3–5 GB |
| Cache buildów | do ok. 9 GB (można czyścić) |
| System, swap, logi | ok. 15 GB |

Minimum 80 GB SSD; Lightsail 8 GB daje 160 GB.

### 2.4. Architektura procesora

Zostajemy przy **x86_64**: obraz huba Mercure buduje CI na `ubuntu-latest` (tylko amd64). ARM (`t4g`, ok. 20% taniej) wymagałby budowy i testów wszystkich obrazów dla arm64.

## 3. Co do czego nie pasuje (wariant w pełni zarządzany)

| Element | ECS/Fargate | Cloud Run | Skutek |
|---|---|---|---|
| PHP-FPM (FastCGI) | działa z nginx jako osobnym zadaniem lub sidecarem | wymaga HTTP: nginx jako sidecar w każdej usłudze | przebudowa gatewaya |
| SSE (Mercure) | ALB: podnieść idle timeout | żądanie maks. 60 min | klient i tak musi się łączyć ponownie |
| Mercure, transport `local` | 1 replika | `min=max=1` | hub się nie skaluje |
| Workery i schedulery | usługi 24/7 | worker pools / rozliczanie instancyjne | płaci się cały czas; schedulera nie wolno zdublować |
| RabbitMQ | Amazon MQ | brak usługi Google (VM, GKE lub dostawca zewnętrzny) | |
| Photon (indeks Lucene 3 GB) | pobieranie indeksu przy starcie albo EC2; sieciowy system plików to zły wybór dla indeksu | indeks w obrazie lub osobna VM | najtrudniejszy element |
| Lock i limiter (`flock`, cache plikowy) | przy > 1 replice potrzebny Redis | jak obok | zmiana konfiguracji i kodu, dodatkowy koszt |
| Sekrety jako pliki, sieci `internal`, `read_only` | trzeba odtworzyć (Secrets Manager, security groups) | Secret Manager, VPC | ryzyko osłabienia izolacji przy przenoszeniu |

Dla GCP sensowniejszy od Cloud Run jest **GKE Autopilot** (uruchamia kontenery tak, jak są), dlatego to on jest wyceniony.

## 4. Koszty miesięczne (USD, netto, on-demand, 730 h)

Założenia: do 50 użytkowników, 20 GB ruchu wychodzącego/mies., dane MySQL < 20 GB, jedna strefa (bez HA), 7 dziennych snapshotów (ok. 30 GB), bez domeny i usługi e-mail. „~” oznacza szacunek, nie pozycję z cennika. VAT doliczyć, jeśli nie rozliczasz odwrotnego obciążenia.

### 4.1. Wariant A: jedna VM z Docker Compose

| Pozycja | Lightsail 8 GB (Frankfurt) | EC2 `t3a.large` (Frankfurt) | GCE `e2-standard-2` (Warszawa) |
|---|---|---|---|
| VM (2 vCPU, 8 GB) | 44,00 | 63,07 | 59,19 |
| Dysk | w cenie (160 GB) | 7,62 (80 GB gp3) | 10,40 (80 GB pd-balanced) |
| Publiczny IPv4 | w cenie | 3,65 | 3,65 |
| Snapshoty | ~1,50 (0,05/GB) | 1,62 (0,054/GB) | ~2,00 |
| Kopie bazy w S3/GCS | ~0,50 | ~0,50 | ~0,50 |
| Ruch wychodzący 20 GB | 0 (pakiet 5 TB) | 0 (darmowe 100 GB) | ~2,30 (0,12/GiB) |
| Load balancer, NAT | 0 | 0 | 0 |
| **Razem** | **~46–47** | **~76** | **~78** |

`t3.large` zamiast `t3a.large`: +7 USD. Roczne zobowiązanie: GCP do −37% na VM (razem ~56), AWS Savings Plans zbliżony rząd (nie weryfikowano stawki). Lightsail nie ma zobowiązań.

### 4.2. Wariant B: VM + zarządzana baza

VM zostaje 8 GB (Photon wyznacza rozmiar, więc wyniesienie MySQL jej nie zmniejsza).

| Pozycja | Lightsail + Lightsail DB 2 GB | EC2 + RDS `db.t4g.small` | GCE + Cloud SQL `db-g1-small` |
|---|---|---|---|
| VM i reszta z wariantu A | ~47 | ~76 | ~78 |
| Instancja bazy | ~30 | 27,01 (0,037/h) | ~30,70 (~0,042/h) |
| Dysk bazy 20 GB | w cenie | 2,74 (0,137/GB) | ~4,40 |
| Kopie w cenie usługi | tak | do rozmiaru bazy | płatne wg użycia, ~1 |
| **Razem** | **~77** | **~106** | **~114** |

`db-g1-small` to współdzielony rdzeń bez SLA. Wersje HA kosztują około 2×.

### 4.3. Wariant C: w pełni zarządzany

| Pozycja (AWS, Frankfurt) | USD |
|---|---|
| Fargate: 13 zadań 0,25 vCPU/0,5 GB + Photon 1 vCPU/4 GB (4,25 vCPU, 10,5 GB) | ~184 |
| RDS `db.t4g.small` + 20 GB | 30 |
| Amazon MQ `mq.t3.micro` (przy wymaganym `mq.m7g.medium`: ~120) | 23 |
| ALB (0,027/h + LCU) | ~23 |
| NAT Gateway (0,052/h + 0,052/GB) | ~39 |
| 3× publiczny IPv4 (ALB w 2 strefach, NAT) | 11 |
| ElastiCache `cache.t4g.micro` (lock, limiter) | ~13 |
| Secrets Manager (~15 × 0,40), CloudWatch, ECR | ~10 |
| **Razem** | **~330** |

| Pozycja (GCP, Warszawa, GKE Autopilot) | USD |
|---|---|
| Pody: ~3,5 vCPU i ~9 GiB (stawka Warszawy przyjęta ~25% powyżej Iowa) | ~185 |
| Opłata za klaster 0,10/h (pokrywa ją darmowy kredyt 74,40 dla jednego klastra) | 0 |
| Cloud SQL `db-g1-small` + 20 GB | ~35 |
| Load balancer (0,025/h + 0,008/GiB) + IP | ~23 |
| Cloud NAT, dysk indeksu, obrazy, sekrety, ruch | ~10 |
| **Razem** (RabbitMQ i Redis jako pody) | **~250** |

C kosztuje 5–7 razy więcej niż A i wymaga zmian w aplikacji. Cloud Run z rozliczaniem instancyjnym (min. 1 vCPU na instancję) wyszedłby przy tej liczbie procesów jeszcze drożej.

### 4.4. Punkt odniesienia: Hetzner

CX33 (4 vCPU, 8 GB, 80 GB, Niemcy): 8,49 EUR/mies. netto, z IPv4 i kopiami ok. 11 EUR. Około 4× taniej, ten sam runbook. Minusy: mniej usług dookoła, ceny rosły w 2026 r., dostępność linii CX bywa ograniczona (źródło zewnętrzne z września 2026).

## 5. Kiedy zmienić wariant

| Sygnał | Działanie | Koszt |
|---|---|---|
| RAM > 80% stale, OOM Photona lub PHP | Lightsail 16 GB (4 vCPU) ze snapshotu | 84 |
| CPU stale > 30% albo pojemność burst regularnie < 20% | jak wyżej lub EC2 `m7i-flex.large` | 84 / ~100 |
| Płacący klienci, wymagane RPO < 24 h lub SLA | wariant B (EC2 + RDS Multi-AZ) | ~135+ |
| Wdrożenia bez przerwy, ≥ 2 repliki, ponad ok. 200 jednocześnie aktywnych użytkowników (próg szacunkowy) | wariant C; wcześniej Redis dla locków i limiterów (deploy.md 7.5 i 8.5) | 250–350 |

## 6. Warunki przed produkcją

Blokujące:

- [ ] **Osobni użytkownicy RabbitMQ** per rola, bez tagu `administrator` ([deploy.md 9.4a](deploy.md)). Dziś przejęcie dowolnego kontenera z dostępem do brokera pozwala publikować `UserDeactivated` i `LiveChange`.
- [ ] **Prawdziwy dostawca e-mail.** Provider `log` jest w prod odrzucany, a obsługiwany jest webhook HTTP (`NOTIFICATION_EMAIL_API_URL`/`_KEY`, nagłówek `X-Provider-Key`), nie SMTP. Bez tego zaproszenia nie dochodzą.
- [ ] Pełny audyt bezpieczeństwa aktualnego kodu; brak otwartych ustaleń krytycznych i wysokich.
- [ ] Zielone CI na `main`; `MERCURE_IMAGE` z joba `mercure-publish` (deploy.md 9.2).
- [ ] Alarm na tempo `change_seq` checklist per instancja i użytkownik (warunek z przeglądu bezpieczeństwa synchronizacji). W tym dokumencie nie ma gotowej implementacji.
- [ ] Odtworzenie kopii zapasowej przećwiczone (7.6).

Do sprawdzenia:

- [ ] `docker/nginx/prod.conf` i mapa subdomen zakładają `mydashboard.com`. Przy innej domenie blok 443 nadal jest domyślny, ale sprawdź funkcje zależne od subdomen i w razie potrzeby zmień konfigurację przez PR.
- [ ] Wyjątki Trivy dla Photona wygasają **2027-01-23** (deploy.md 8.3).
- [ ] Umowa powierzenia z dostawcą chmury i e-mail, polityka prywatności, rejestr czynności (deploy.md 2.2a).
- [ ] Przy przenoszeniu istniejących danych: zapytanie z deploy.md 8.7 i backfill 3.3.
- [ ] Ryzyko przyjęte: kontenery w sieci `mydashboard` mogą otworzyć FastCGI innych serwisów (deploy.md 8.1).

## 7. Instrukcja: Lightsail 8 GB

Zastąp `app.example.com`, `<admin-ip>`, `<owner>` własnymi wartościami. Sekretów nie wklejaj do czatów, zgłoszeń ani repo.

### 7.1. Konto i instancja (na swoim komputerze, AWS CLI)

Najpierw: MFA na koncie root (bez kluczy dostępowych roota), praca na osobnym użytkowniku/roli z MFA, alert budżetowy (AWS Budgets, np. 70 USD).

```bash
export AWS_REGION=eu-central-1
aws lightsail get-bundles --query "bundles[?ramSizeInGb==\`8.0\`].[bundleId,price,cpuCount]" --output table   # potwierdź ID (44 USD)
aws lightsail create-instances --instance-names mydashboard --availability-zone eu-central-1a \
  --blueprint-id ubuntu_24_04 --bundle-id large_3_0
aws lightsail allocate-static-ip --static-ip-name mydashboard-ip
aws lightsail attach-static-ip --static-ip-name mydashboard-ip --instance-name mydashboard
# Tylko IPv4 (bez AAAA): reguły portów poniżej dotyczą wtedy jedynego adresu instancji.
aws lightsail set-ip-address-type --resource-type Instance --resource-name mydashboard --ip-address-type ipv4
# Zastępuje wszystkie reguły: 80/443 publicznie, SSH tylko z Twojego adresu.
aws lightsail put-instance-public-ports --instance-name mydashboard --port-infos \
  fromPort=80,toPort=80,protocol=tcp fromPort=443,toPort=443,protocol=tcp \
  fromPort=22,toPort=22,protocol=tcp,cidrs=<admin-ip>/32
aws lightsail enable-add-on --resource-name mydashboard \
  --add-on-request 'addOnType=AutoSnapshot,autoSnapshotAddOnRequest={snapshotTimeOfDay=02:00}'
aws lightsail get-instance-port-states --instance-name mydashboard   # sprawdź też reguły IPv6
```

DNS: rekord `A app.example.com` na statyczny adres. Rekord `AAAA` dodaj tylko, gdy świadomie obsługujesz IPv6 (wtedy `--ip-address-type dualstack` i reguły portów z `ipv6Cidrs`, SSH bez `::/0`). Zalecany rekord `CAA` dla `letsencrypt.org`.

### 7.2. Host

```bash
sudo -i
apt-get update && apt-get -y upgrade && apt-get -y install unattended-upgrades ca-certificates curl git age certbot
# Docker z oficjalnego repozytorium (wymagany Compose >= 2.24)
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
gpg --show-keys /etc/apt/keyrings/docker.asc   # odcisk musi być 9DC8 5822 9FC7 DD38 854A  E2D8 8D81 803C 0EBF CD88
echo "deb [arch=amd64 signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo $VERSION_CODENAME) stable" > /etc/apt/sources.list.d/docker.list
apt-get update && apt-get -y install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
printf '{"log-driver":"json-file","log-opts":{"max-size":"20m","max-file":"5"}}\n' > /etc/docker/daemon.json
systemctl restart docker
fallocate -l 4G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile && echo '/swapfile none swap sw 0 0' >> /etc/fstab
# SSH: tylko klucze, bez logowania roota
printf 'PasswordAuthentication no\nKbdInteractiveAuthentication no\nPermitRootLogin no\n' > /etc/ssh/sshd_config.d/00-hardening.conf && systemctl reload ssh
```

Dostęp do Dockera = dostęp roota: nie dodawaj zwykłych kont do grupy `docker`. Porty publikowane przez Dockera omijają `ufw`, więc zaporą jest firewall Lightsail.

Kod (deploy key **tylko do odczytu**):

```bash
git clone git@github.com:<owner>/my-dashboard.git /opt/mydashboard && cd /opt/mydashboard
git checkout <tag-lub-sha-z-zielonym-CI>
```

### 7.3. Sekrety

```bash
cd /opt/mydashboard
umask 077
cp .env.example .env.prod && chmod 600 .env.prod
echo .env.prod >> .git/info/exclude   # .gitignore obejmuje tylko .env i secrets/
for k in MYSQL_ROOT_PASSWORD MYSQL_PASSWORD AUTH_DB_PASSWORD DASHBOARD_DB_PASSWORD EVENTS_DB_PASSWORD \
         NOTIFICATION_DB_PASSWORD TRANSLATION_DB_PASSWORD RABBITMQ_DEFAULT_PASS JWT_PASSPHRASE \
         AUTH_APP_SECRET DASHBOARD_APP_SECRET EVENTS_APP_SECRET NOTIFICATION_APP_SECRET TRANSLATION_APP_SECRET \
         DEV_ADMIN_PASSWORD; do
  sed -i "s|^$k=.*|$k=$(openssl rand -hex 32)|" .env.prod
done
nano .env.prod
grep -n CHANGE_ME .env.prod   # nic nie może zostać
```

W `.env.prod` ustaw:

```bash
APP_ENV=prod
APP_PUBLIC_URL=https://app.example.com
CORS_ALLOW_ORIGIN=^https://app\.example\.com$
MERCURE_ISSUER=https://app.example.com
MERCURE_RESOURCE_IDENTIFIER=https://app.example.com/.well-known/mercure
MERCURE_IMAGE=ghcr.io/<owner>/mydashboard-mercure@sha256:<digest>
TLS_CERT_DIR=./secrets/tls
GEOCODING_ENABLED=false            # true dopiero po imporcie (7.5); przykład ma false
GEOCODING_OPERATOR_CONTACT=<adres funkcyjny>
GEOCODING_CACHE_KEY_SECRET=<openssl rand -hex 32>
IMAGE_TAG=<sha>
NOTIFICATION_EMAIL_PROVIDER=<provider>   # + NOTIFICATION_EMAIL_API_URL / _KEY
```

Jeśli wydajesz aplikację desktop, rozszerz `CORS_ALLOW_ORIGIN` wg deploy.md 7.2.

Klucze wygeneruj jako root dokładnie wg deploy.md:

- JWT: 2.2 (przed komendami: `export JWT_PASSPHRASE="$(grep '^JWT_PASSPHRASE=' .env.prod | cut -d= -f2-)"`, po nich `unset JWT_PASSPHRASE`);
- klucz integracji AI: 2.2a;
- Mercure (dwie pary): 9.3.

Kopię `.env.prod` i katalogu `secrets/` trzymaj w menedżerze haseł, poza hostem i **osobno od kopii bazy**.

Token GHCR (tylko `read:packages`): `docker login ghcr.io -u <owner> --password-stdin` (token podaj na wejściu, nie jako argument). Potem:

```bash
docker/mercure/verify-image.sh "$(grep '^MERCURE_IMAGE=' .env.prod | cut -d= -f2-)"
docker logout ghcr.io   # token leży jawnie w /root/.docker/config.json; zaloguj się ponownie przy kolejnym wydaniu
```

### 7.4. TLS

Pierwszy certyfikat (port 80 jeszcze wolny):

```bash
certbot certonly --standalone -d app.example.com
cat > /etc/letsencrypt/renewal-hooks/deploy/mydashboard.sh <<'EOF'
#!/bin/sh
set -eu
install -d -m 700 /opt/mydashboard/secrets/tls
install -m 400 -o root -g root /etc/letsencrypt/live/app.example.com/fullchain.pem /opt/mydashboard/secrets/tls/fullchain.pem
install -m 400 -o root -g root /etc/letsencrypt/live/app.example.com/privkey.pem  /opt/mydashboard/secrets/tls/privkey.pem
docker ps -q -f name=mydashboard-nginx | grep -q . && docker exec mydashboard-nginx nginx -s reload || true
EOF
chmod 700 /etc/letsencrypt/renewal-hooks/deploy/mydashboard.sh
/etc/letsencrypt/renewal-hooks/deploy/mydashboard.sh
```

Odnawianie przez webroot wymaga montowania, którego `docker-compose.prod.yml` nie ma. Dodaj lokalny plik hosta (poza repo):

```bash
install -d /var/www/certbot
cat > /opt/mydashboard/docker-compose.host.yml <<'EOF'
services:
  nginx:
    volumes:
      - /var/www/certbot:/var/www/certbot:ro
EOF
echo docker-compose.host.yml >> /opt/mydashboard/.git/info/exclude
```

### 7.5. Pierwsze uruchomienie i migracje

```bash
cd /opt/mydashboard
dc() { docker compose -f docker-compose.yml -f docker-compose.prod.yml -f docker-compose.host.yml --env-file .env.prod "$@"; }
export IMAGE_TAG=$(git rev-parse --short=12 HEAD)
export APP_VERSION=$(git describe --tags --exact-match 2>/dev/null | sed -n "s/^v\([0-9]*\.[0-9]*\.[0-9]*\)$/\1/p")
dc config --quiet && dc build

# Geokoder: 30+ minut na małej maszynie, przy spokojnym dysku (deploy.md 8.2 i 8.6)
dc --profile geo-import build photon-import
dc --profile geo-import run --rm photon-import
sed -i 's/^GEOCODING_ENABLED=.*/GEOCODING_ENABLED=true/' .env.prod   # + GEOCODING_DATASET_VERSION=release-YYMMDD

dc up -d --wait mysql rabbitmq          # świeży wolumen tworzy bazy i użytkowników per serwis
dc up -d --wait photon photon-gateway
```

Na tym hoście zawsze używaj powyższej funkcji `dc` (z `docker-compose.host.yml`), nie tej z deploy.md: inaczej nginx straci montowanie webroot i odnawianie certyfikatu przestanie działać.

Następnie funkcja `deploy_service` i kolejność z **deploy.md 3.2** (migracja → przełączenie → `ready`; błąd migracji zatrzymuje wdrożenie).

Po starcie:

```bash
certbot certonly --webroot -w /var/www/certbot -d app.example.com --cert-name app.example.com --force-renewal
certbot renew --dry-run
dc exec auth-php php bin/console app:generate-checkout-link   # jednorazowy link: pierwsza instancja; traktuj jak sekret
dc exec auth-php php bin/console app:platform:grant <konto-operatora>   # deploy.md 3.6
```

Potem obowiązkowa lista z **deploy.md 3.5** (m.in. `/ready` z internetu daje 403) i 9.5.

### 7.6. Kopie zapasowe

Trzy warstwy: snapshot dzienny (7.1), szyfrowany zrzut bazy poza hostem, sekrety offline. Snapshot zawiera cały dysk (bazę i klucze razem), więc konto AWS musi mieć MFA i minimalne uprawnienia; snapshotów nie udostępniaj ani nie eksportuj.

1. Na swoim komputerze: `age-keygen -o backup.key`. Klucz prywatny **nie trafia na serwer**; na serwerze jest tylko publiczny (`age1...`). Kopię `backup.key` trzymaj w menedżerze haseł: bez niej kopie są nie do odczytania.
2. Bucket S3 w `eu-central-1`: Block Public Access, wersjonowanie, Object Lock z domyślną retencją 30 dni, szyfrowanie, lifecycle 30 dni.
3. Użytkownik IAM z jedynym uprawnieniem `s3:PutObject` na `arn:aws:s3:::<bucket>/db/*`. Klucz w `/root/.aws/credentials` (0600), rotacja co 90 dni.

```bash
snap install aws-cli --classic
cat > /usr/local/sbin/mydashboard-backup <<'EOF'
#!/bin/bash
set -euo pipefail
umask 077
cd /opt/mydashboard
f=/var/backups/db-$(date +%F-%H%M).sql.gz.age
docker compose -f docker-compose.yml -f docker-compose.prod.yml --env-file .env.prod exec -T mysql sh -c \
  'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysqldump -uroot --single-transaction --routines --databases auth dashboard events notifications translations' \
  | gzip | age -r '<age-public-key>' > "$f"
aws s3 cp --region eu-central-1 "$f" "s3://<bucket>/db/"
rm -f "$f"
EOF
chmod 700 /usr/local/sbin/mydashboard-backup
echo '30 2 * * * root /usr/local/sbin/mydashboard-backup 2>&1 | logger -t mydashboard-backup' > /etc/cron.d/mydashboard-backup
/usr/local/sbin/mydashboard-backup
```

Odtworzenie (ćwicz co kwartał na osobnej, odizolowanej instancji): pobierz plik kontem administratora, `age -d -i backup.key plik | gunzip | docker compose ... exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot'`. Indeksu Photona nie kopiujemy (można zaimportować ponownie).

### 7.7. Monitoring

- Alarmy Lightsail z powiadomieniem e-mail: `StatusCheckFailed`, `CPUUtilization`, `BurstCapacityPercentage` < 20%.
- Zewnętrzny monitor dostępności co 1–5 min: `https://app.example.com/auth/health` i pozostałe `/<svc>/health` (nie otwieraj `/ready`).
- Cron co 5 min z alertem: kontenery `unhealthy`/restartujące się, dysk > 80%, `messenger:failed:show` niepuste, brak świeżej kopii.
- Logi i alarmy aplikacyjne: deploy.md 4, 8.5, 9.6. Logi zostają na hoście; przed wysyłką na zewnątrz zamaskuj dane (9.6).
- Co miesiąc: aktualizacja danych Photona (8.3), aktualizacje systemu i restart, przegląd skanów Trivy.

### 7.8. Kolejne wydania i rollback

Wydanie: kopia (`mydashboard-backup`) → `git fetch && git checkout <nowy-tag>` → nowy `IMAGE_TAG` i `MERCURE_IMAGE` → `dc build` → deploy.md 3.1–3.5.

Rollback:

```bash
cd /opt/mydashboard
git checkout <poprzedni-sha>                 # compose i konfiguracja nginx są montowane z repo
export IMAGE_TAG=<poprzedni-sha-12>          # zaktualizuj też IMAGE_TAG i MERCURE_IMAGE w .env.prod
dc up -d --no-deps --wait <svc>-php <pomocnicze>   # kolejność odwrotna, deploy.md 5
```

Migracje są addytywne i zwykle ich nie cofamy (deploy.md 5; przy cofaniu przez serializer Messengera patrz 7.4). Trzymaj obrazy co najmniej dwóch wydań (nie używaj `docker system prune -a`). Awaria hosta: nowa instancja ze snapshotu, przepięcie statycznego IP.

## 8. Źródła i wiarygodność cen (sprawdzone 2026-12-26)

Oficjalne:

- AWS Price List (pliki `eu-central-1`: EC2, VPC, RDS, ECS, ELB, Amazon MQ, Lightsail, ElastiCache, Data Transfer, CloudWatch, ECR, Secrets Manager): `https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/index.json`
- Lightsail: [pakiety](https://docs.aws.amazon.com/lightsail/latest/userguide/amazon-lightsail-bundles.html), [baseline CPU](https://docs.aws.amazon.com/lightsail/latest/userguide/baseline-cpu-performance.html)
- GCP: [VM](https://cloud.google.com/products/compute/pricing/general-purpose), [sieć i IPv4](https://cloud.google.com/vpc/network-pricing), [Cloud SQL](https://cloud.google.com/sql/pricing) (widoczne stawki to Iowa), [Cloud Run](https://cloud.google.com/run/pricing), [GKE](https://cloud.google.com/kubernetes-engine/pricing) (Iowa), [Load Balancing](https://cloud.google.com/load-balancing/pricing), [NAT](https://cloud.google.com/nat/pricing), [limit czasu Cloud Run](https://docs.cloud.google.com/run/docs/configuring/request-timeout)
- Hetzner: [zmiana cen](https://docs.hetzner.com/general/infrastructure-and-availability/price-adjustment/) (odczytane przez wyszukiwarkę)

Zewnętrzne (dla stawek regionalnych GCP, niepotwierdzone w cenniku Google dla Warszawy):

- [gcloud-compute.com: e2-standard-2](https://gcloud-compute.com/e2-standard-2.html), [pd-balanced](https://gcloud-compute.com/pd-balanced.html) (dane z 2026-12-20)
- [Cloud SQL db-g1-small](https://instances.usage.ai/gcp/sql/db-g1-small) (przez wyszukiwarkę)

**Szacunki, nie cennik:** dysk i kopie Cloud SQL oraz snapshoty GCE w Warszawie, stawki GKE Autopilot w Warszawie, Lightsail DB 2 GB, liczba i rozmiar zadań w wariancie C, ruch 20 GB, progi z rozdziału 5.

**Niesprawdzone w praktyce:** instrukcja z rozdziału 7 nie była uruchomiona w chmurze; czas buildu i importu Photona na CPU burstable 2 vCPU (import ma sztywny limit 30 s na paczkę, przy przerwaniu powtórz; deploy.md 8.6); zachowanie pod obciążeniem; zapotrzebowanie RAM w prod (pomiary pochodzą z dev bez ruchu). Przed zakupem potwierdź ceny w kalkulatorach dostawców.
