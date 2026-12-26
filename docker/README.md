# docker/

Pliki pomocnicze dla `docker-compose.yml` z katalogu głównego repo.

- `nginx/default.conf`: API gateway, który kieruje `/auth`, `/dashboard`, `/events`, `/notification` i `/translation` do serwisów PHP-FPM, a resztę do frontendu.
- `mysql/init.sh`: tworzy bazy wszystkich serwisów przy pierwszym starcie MySQL.
- `mysql/my.cnf`: konfiguracja MySQL.

Uruchamianie opisuje `README.md` w katalogu głównym (`dev.cmd` / `dev.sh`).
