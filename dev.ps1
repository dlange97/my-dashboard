# MyDashboard: lokalne środowisko jednym poleceniem (Windows PowerShell).
#   .\dev.ps1            uruchom wszystko (to samo co: .\dev.ps1 up)
#   .\dev.ps1 down       zatrzymaj
#   .\dev.ps1 logs [svc] logi (np. .\dev.ps1 logs auth-php)
#   .\dev.ps1 ps         status kontenerów
#   .\dev.ps1 reset      usuń kontenery i dane (baza, vendor), wymaga potwierdzenia
param(
    [ValidateSet('up', 'down', 'logs', 'ps', 'reset')]
    [string]$Command = 'up',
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
    if (Test-Path .env) { return }
    Write-Info 'Tworzę .env z losowymi sekretami (tylko przy pierwszym uruchomieniu)'
    $lines = Get-Content .env.example -Encoding UTF8 | ForEach-Object {
        if ($_ -match '^([A-Z0-9_]+)=CHANGE_ME') { "$($Matches[1])=$(New-Secret)" } else { $_ }
    }
    # UTF-8 bez BOM i z LF: docker compose źle czyta plik z BOM.
    [System.IO.File]::WriteAllText("$PSScriptRoot\.env", (($lines -join "`n") + "`n"), (New-Object System.Text.UTF8Encoding $false))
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
    Write-Info 'Buduję i uruchamiam kontenery'
    docker compose up -d --build
    if ($LASTEXITCODE -ne 0) { Stop-WithError 'docker compose up nie powiódł się.' }

    $port = Get-EnvValue 'HTTP_PORT'; if (-not $port) { $port = '80' }
    $url = if ($port -eq '80') { 'http://localhost' } else { "http://localhost:$port" }
    Wait-ForApp $url

    $email = Get-EnvValue 'DEV_ADMIN_EMAIL'; $pass = Get-EnvValue 'DEV_ADMIN_PASSWORD'
    if ($email -and $pass) {
        Write-Info "Tworzę konto administratora $email"
        # Ostrzeżenia na stderr (np. Xdebug, mysql) nie mogą przerwać skryptu.
        $ErrorActionPreference = 'Continue'
        docker compose exec -T auth-php php bin/console app:create-test-user `
            "--email=$email" "--password=$pass" --firstName=Admin --lastName=Dev --upsert | Out-Null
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
}
