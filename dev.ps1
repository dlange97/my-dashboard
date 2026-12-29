# MyDashboard: lokalne środowisko jednym poleceniem (Windows PowerShell).
#   .\dev.ps1            uruchom wszystko (to samo co: .\dev.ps1 up)
#   .\dev.ps1 down       zatrzymaj
#   .\dev.ps1 logs [svc] logi (np. .\dev.ps1 logs auth-php)
#   .\dev.ps1 ps         status kontenerów
#   .\dev.ps1 reset      usuń kontenery i dane (baza, vendor), wymaga potwierdzenia
#   .\dev.ps1 mobile     Metro (Expo) w Dockerze dla telefonu z Expo Go (ta sama sieć Wi-Fi)
#   .\dev.ps1 emulator   emulator Androida + Metro + Expo Go + aplikacja (-Shot: zrzut ekranu)
#   .\dev.ps1 emulator-setup -AcceptLicenses   jednorazowa instalacja emulatora (4-5 GB)
#   .\dev.ps1 mobile-stop   zatrzymaj Metro
#   .\dev.ps1 fixtures   dane przykładowe NA ŻĄDANIE (prefiks "[demo] ", tylko dodaje); fixtures-clean usuwa tylko je (kosz)
param(
    [ValidateSet('up', 'down', 'logs', 'ps', 'reset', 'mobile', 'mobile-stop', 'emulator', 'emulator-setup', 'fixtures', 'fixtures-clean')]
    [string]$Command = 'up',
    [switch]$AcceptLicenses,
    [switch]$Shot,
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$Rest
)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

function Write-Info($msg) { Write-Host "==> $msg" -ForegroundColor Cyan }
function Stop-WithError($msg) { Write-Host "Błąd: $msg" -ForegroundColor Red; exit 1 }

function Get-EnvValue($key) {
    $line = Get-Content .env | Where-Object { $_ -match "^$key=" } | Select-Object -Last 1
    if ($line) { return $line.Substring($key.Length + 1) } else { return '' }
}

function New-Secret {
    $bytes = New-Object byte[] 16
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    return -join ($bytes | ForEach-Object { $_.ToString('x2') })
}

function Assert-Docker {
    if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
        Stop-WithError 'Nie znaleziono Dockera. Zainstaluj Docker Desktop: https://www.docker.com/products/docker-desktop/'
    }
    docker info *> $null
    if ($LASTEXITCODE -ne 0) { Stop-WithError 'Docker nie działa. Uruchom Docker Desktop i spróbuj ponownie.' }
}

function Initialize-EnvFile {
    if (Test-Path .env) { Add-MissingEnvKeys; return }
    Write-Info 'Tworzę .env z losowymi sekretami (tylko przy pierwszym uruchomieniu)'
    $lines = Get-Content .env.example -Encoding UTF8 | ForEach-Object {
        if ($_ -match '^([A-Z0-9_]+)=CHANGE_ME') { "$($Matches[1])=$(New-Secret)" } else { $_ }
    }
    # UTF-8 bez BOM i z LF: docker compose źle czyta plik z BOM.
    [System.IO.File]::WriteAllText("$PSScriptRoot\.env", (($lines -join "`n") + "`n"), (New-Object System.Text.UTF8Encoding $false))
}

# Dopisuje na końcu .env brakujące sekrety (KEY=CHANGE_ME... w .env.example), np. po aktualizacji repo.
# Istniejących wartości nie zmienia.
function Add-MissingEnvKeys {
    $existing = Get-Content .env -Encoding UTF8 | ForEach-Object { if ($_ -match '^([A-Z0-9_]+)=') { $Matches[1] } }
    $added = @()
    foreach ($line in (Get-Content .env.example -Encoding UTF8)) {
        if ($line -match '^([A-Z0-9_]+)=CHANGE_ME' -and $existing -notcontains $Matches[1]) {
            $added += $Matches[1]
        }
    }
    if ($added.Count -eq 0) { return }
    $content = [System.IO.File]::ReadAllText("$PSScriptRoot\.env")
    if ($content.Length -gt 0 -and -not $content.EndsWith("`n")) { $content += "`n" }
    foreach ($key in $added) { $content += "$key=$(New-Secret)`n" }
    # UTF-8 bez BOM i z LF: docker compose źle czyta plik z BOM.
    [System.IO.File]::WriteAllText("$PSScriptRoot\.env", $content, (New-Object System.Text.UTF8Encoding $false))
    Write-Info "Dopisano do .env nowe sekrety: $($added -join ', ')"
}

# W9: klucz szyfrujący kluczy API integracji AI (compose secret FILE, poza gitem: ./secrets/ jest w .gitignore).
# Tworzony raz; istniejącego nie nadpisujemy (utrata klucza = utrata zapisanych kluczy API, nie danych użytkownika).
function Initialize-AiKey {
    $file = Join-Path $PSScriptRoot 'secrets\dev\AI_KEYS_ENCRYPTION_KEY'
    if (Test-Path $file) { return }
    Write-Info 'Generuję klucz szyfrujący integracji AI (secrets\dev\AI_KEYS_ENCRYPTION_KEY)'
    New-Item -ItemType Directory -Force (Split-Path $file) | Out-Null
    $bytes = New-Object byte[] 32
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    [System.IO.File]::WriteAllText($file, [Convert]::ToBase64String($bytes), (New-Object System.Text.UTF8Encoding $false))
}

function Wait-ForApp($url) {
    Write-Info 'Czekam na backend (pierwszy start: composer install + migracje, może potrwać kilka minut)'
    for ($i = 0; $i -lt 120; $i++) {
        try {
            $r = Invoke-WebRequest -Uri "$url/auth/health" -UseBasicParsing -TimeoutSec 5
            if ($r.StatusCode -eq 200) { return }
        } catch { }
        Start-Sleep -Seconds 5
    }
    Stop-WithError 'Backend nie odpowiada po 10 min. Sprawdź logi: .\dev.ps1 logs auth-php'
}

function Invoke-Up {
    Assert-Docker
    Initialize-EnvFile
    Initialize-AiKey
    # Użytkownicy MySQL per serwis: na istniejącym wolumenie skrypty init się nie uruchamiają (idempotentne).
    Write-Info 'Uruchamiam MySQL i aktualizuję użytkowników per serwis'
    docker compose up -d --wait mysql
    if ($LASTEXITCODE -ne 0) { Stop-WithError 'MySQL nie wystartował.' }
    docker compose exec -T mysql bash /docker-entrypoint-initdb.d/20-service-users.sh | Out-Null
    if ($LASTEXITCODE -ne 0) { Stop-WithError 'Nie udało się utworzyć użytkowników MySQL per serwis.' }
    Write-Info 'Buduję i uruchamiam kontenery'
    docker compose up -d --build
    if ($LASTEXITCODE -ne 0) { Stop-WithError 'docker compose up nie powiódł się.' }

    $port = Get-EnvValue 'HTTP_PORT'; if (-not $port) { $port = '80' }
    $url = if ($port -eq '80') { 'http://localhost' } else { "http://localhost:$port" }
    Wait-ForApp $url

    $email = Get-EnvValue 'DEV_ADMIN_EMAIL'; $pass = Get-EnvValue 'DEV_ADMIN_PASSWORD'
    if ($email -and $pass) {
        Write-Info "Tworzę konto administratora i operatora platformy (tylko dev) $email"
        # Ostrzeżenia na stderr (np. Xdebug, mysql) nie mogą przerwać skryptu.
        $ErrorActionPreference = 'Continue'
        docker compose exec -T auth-php php bin/console app:create-test-user `
            "--email=$email" "--password=$pass" --firstName=Admin --lastName=Dev --platform --upsert | Out-Null
        $sql = "SET @email = '$email';`n" + (Get-Content docker\dev\seed-admin-instance.sql -Raw -Encoding UTF8)
        $sql | docker compose exec -T -e "MYSQL_PWD=$(Get-EnvValue 'MYSQL_ROOT_PASSWORD')" mysql mysql -uroot auth 2>$null
        $ErrorActionPreference = 'Stop'
    }

    Write-Host ''
    Write-Host '  Gotowe!' -ForegroundColor Green
    Write-Host "    Aplikacja:  $url"
    Write-Host '    RabbitMQ:   http://localhost:15672  (login i hasło: RABBITMQ_DEFAULT_* w .env)'
    Write-Host '    MySQL:      localhost:3306          (MYSQL_USER / MYSQL_PASSWORD w .env)'
    Write-Host "    Logowanie:  $email"
    Write-Host "    Hasło:      $pass"
    Write-Host ''
}

# Dane przykładowe NA ŻĄDANIE (nie są częścią up): dodaje rekordy z prefiksem "[demo] " przez API jako konto DEV_ADMIN_* z .env;
# clean przenosi do kosza tylko je. Nie zmienia kont, haseł, ról ani innych danych.
function Invoke-Fixtures($mode) {
    Assert-Docker
    $email = Get-EnvValue 'DEV_ADMIN_EMAIL'; $pass = Get-EnvValue 'DEV_ADMIN_PASSWORD'
    if (-not $email -or -not $pass) { Stop-WithError 'Brak DEV_ADMIN_EMAIL / DEV_ADMIN_PASSWORD w .env.' }
    $port = Get-EnvValue 'HTTP_PORT'; if (-not $port) { $port = '80' }
    try { $null = Invoke-WebRequest "http://localhost:$port/auth/health" -UseBasicParsing -TimeoutSec 5 } catch { Stop-WithError 'Stos nie działa. Uruchom: .\dev.cmd up' }
    $env:FIXTURE_EMAIL = $email; $env:FIXTURE_PASSWORD = $pass
    try {
        docker compose run --rm --no-deps -v "$PSScriptRoot\docker\dev\fixtures:/fixtures:ro" `
            -e FIXTURE_EMAIL -e FIXTURE_PASSWORD -e "FIXTURE_MODE=$mode" frontend node /fixtures/load.mjs
    } finally {
        Remove-Item Env:FIXTURE_EMAIL, Env:FIXTURE_PASSWORD -ErrorAction SilentlyContinue
    }
}
switch ($Command) {
    'up'    { Invoke-Up }
    'down'  { Assert-Docker; docker compose down }
    'logs'  { Assert-Docker; docker compose logs -f --tail=200 @Rest }
    'ps'    { Assert-Docker; docker compose ps }
    'reset' {
        Assert-Docker
        $a = Read-Host 'Usunąć kontenery ORAZ wszystkie dane (baza, vendor, klucze JWT)? [t/N]'
        if ($a -match '^[tTyY]$') { docker compose down -v --remove-orphans } else { Write-Host 'Anulowano.' }
    }
    'fixtures'       { Invoke-Fixtures 'load' }
    'fixtures-clean' { Invoke-Fixtures 'clean' }
    'mobile'         { & "$PSScriptRoot\docker\dev\mobile.ps1" -Action phone }
    'mobile-stop'    { & "$PSScriptRoot\docker\dev\mobile.ps1" -Action stop }
    'emulator'       { & "$PSScriptRoot\docker\dev\mobile.ps1" -Action emulator -Shot:$Shot }
    'emulator-setup' { & "$PSScriptRoot\docker\dev\mobile.ps1" -Action emulator-setup -AcceptLicenses:$AcceptLicenses }
}
