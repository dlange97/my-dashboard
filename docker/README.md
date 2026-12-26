# docker/

Pliki pomocnicze dla `docker-compose.yml` z katalogu głównego repo.

- `nginx/default.conf`: API gateway, który kieruje `/auth`, `/dashboard`, `/events`, `/notification` i `/translation` do serwisów PHP-FPM, a resztę do frontendu.
- `mysql/init.sh`: tworzy bazy wszystkich serwisów przy pierwszym starcie MySQL.
- `mysql/my.cnf`: konfiguracja MySQL.
- `photon/`: własna instancja geokodera Photon 1.3.0 (G1). Obraz (`Dockerfile`, JAR przypięty SHA-256), healthcheck z rozgrzewką (`healthcheck.sh`), przekaźnik TCP `photon-gateway` (`gateway.conf`, jedyne wejście do Photona), import danych (`import.sh`, `dataset.lock`), test izolacji (`test-isolation.sh`) i wyjątki Trivy (`trivyignore.yaml`). W dev działa w profilu `geo`, import w profilu `geo-import`. Procedurę, comiesięczną aktualizację, atrybucję ODbL i pomiary opisuje `docs/deploy.md`, sekcja 8.

Uruchamianie opisuje `README.md` w katalogu głównym (`dev.cmd` / `dev.sh`).
