<#
  MyDashboard: lokalne testy aplikacji mobile (Windows PowerShell). Wywoływane przez dev.ps1:
    .\dev.cmd mobile                   Metro (Expo) w Dockerze dla telefonu z Expo Go w tej samej sieci Wi-Fi
    .\dev.cmd emulator                 emulator Androida + Metro + Expo Go + otwarcie aplikacji
    .\dev.cmd emulator -Shot           j.w. + zrzut ekranu do mobile\.shots\
    .\dev.cmd emulator-setup -AcceptLicenses   jednorazowa instalacja emulatora (ok. 4-5 GB, bez admina)
    .\dev.cmd mobile-stop              zatrzymuje Metro

  Na hoście nie trzeba Node: Metro działa w kontenerze, zależności leżą w wolumenie
  mydashboard_mobile_nm (kod w mobile\ montowany tylko do odczytu i kopiowany w kontenerze, mobile\node_modules nietknięty).
  Metro w Dockerze nie widzi zmian plików z dysku Windows: po zmianie kodu uruchom komendę ponownie.
  Metro jest serwerem deweloperskim bez uwierzytelniania: tryb telefonu wystawia go w sieci lokalnej,
  używaj tylko w zaufanej sieci (nie w publicznym Wi-Fi). Tryb emulatora nasłuchuje tylko na localhost.

  Lokalizacja Androida (JDK + SDK + AVD): zmienna ANDROID_ROOT, albo istniejący <dysk>:\Android\Sdk,
  albo (przy instalacji) dysk lokalny z największą ilością wolnego miejsca: <dysk>:\Android.
  Licencje Android SDK akceptujesz Ty, przełącznikiem -AcceptLicenses (https://developer.android.com/studio/terms).
#>
param(
    [ValidateSet('phone', 'emulator', 'stop', 'emulator-setup')]
    [string]$Action = 'phone',
    [switch]$AcceptLicenses,
    [switch]$Shot
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$mobile = Join-Path $repo 'mobile'
# Metro bundles packages/sync-core as source (mobile/metro.config.js). Only that folder is mounted, read-only:
# in phone mode Metro serves watchFolders on the LAN, and the repo root holds .env and secrets/.
$syncCore = Join-Path $repo 'packages\sync-core'
$name = 'mydashboard-metro'
$avd = 'MyDashboardPixel'
$sdkPackages = @('platform-tools', 'emulator', 'platforms;android-35', 'system-images;android-35;google_apis;x86_64')

function Write-Info($m) { Write-Host "==> $m" -ForegroundColor Cyan }
function Stop-WithError($m) { Write-Host "Błąd: $m" -ForegroundColor Red; exit 1 }

function Get-EnvValue($key) {
    $f = Join-Path $repo '.env'
    if (-not (Test-Path $f)) { return '' }
    $line = Get-Content $f | Where-Object { $_ -match "^$key=" } | Select-Object -Last 1
    if ($line) { return $line.Substring($key.Length + 1) } else { return '' }
}

function Assert-Docker {
    if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { Stop-WithError 'Nie znaleziono Dockera.' }
    docker info *> $null
    if ($LASTEXITCODE -ne 0) { Stop-WithError 'Docker nie działa. Uruchom Docker Desktop.' }
}

function Get-AndroidRoot([bool]$forInstall) {
    if ($env:ANDROID_ROOT) { return $env:ANDROID_ROOT }
    $drives = Get-PSDrive -PSProvider FileSystem | Where-Object { $_.Used -ne $null -and $_.Name.Length -eq 1 } | Sort-Object Free -Descending
    foreach ($d in $drives) { $p = "$($d.Name):\Android"; if (Test-Path "$p\Sdk\emulator\emulator.exe") { return $p } }
    if ($forInstall) { return "$($drives[0].Name):\Android" }
    return $null
}

function Invoke-Adb {
    $old = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    try { & adb.exe @args 2>&1 | ForEach-Object { "$_" } } finally { $ErrorActionPreference = $old }
}

function Set-AndroidEnv($root) {
    $sdk = "$root\Sdk"
    $env:JAVA_HOME = "$root\jdk17"; $env:ANDROID_HOME = $sdk; $env:ANDROID_SDK_ROOT = $sdk
    $env:Path = "$root\jdk17\bin;$sdk\cmdline-tools\latest\bin;$sdk\platform-tools;$sdk\emulator;$env:Path"
    return $sdk
}

function Start-Metro([string]$target) {
    Assert-Docker
    docker rm -f $name *> $null
    $port = Get-EnvValue 'HTTP_PORT'; if (-not $port) { $port = '80' }
    if ($port -notmatch '^\d{1,5}$') { Stop-WithError 'HTTP_PORT w .env musi być liczbą (1-65535).' }
    if ($target -eq 'emulator') {
        $ip = '10.0.2.2'; $publish = '127.0.0.1:8081:8081'
    } else {
        $route = Get-NetRoute -DestinationPrefix '0.0.0.0/0' | Sort-Object RouteMetric | Select-Object -First 1
        $ip = (Get-NetIPAddress -InterfaceIndex $route.InterfaceIndex -AddressFamily IPv4 | Select-Object -First 1).IPAddress
        $publish = "${ip}:8081:8081"
        Write-Host "UWAGA: Metro nie ma uwierzytelniania i jest dostępny w Twojej sieci pod ${ip}:8081, a logowanie do API idzie przez http. Używaj tylko w zaufanej sieci (nie w publicznym Wi-Fi) i zatrzymaj po testach: .\dev.cmd mobile-stop." -ForegroundColor Yellow
    }
    $api = if ($port -eq '80') { "http://$ip" } else { "http://${ip}:$port" }
    Write-Info "Tryb: $target | API: $api | Metro: exp://${ip}:8081"
    try { $null = Invoke-WebRequest -Uri 'http://localhost/auth/health' -UseBasicParsing -TimeoutSec 5 } catch { Write-Host 'Uwaga: stos nie odpowiada na http://localhost/auth/health (uruchom: .\dev.cmd up).' -ForegroundColor Yellow }
    # Kod z hosta (tylko do odczytu, /src) jest kopiowany do /app w kontenerze; na dysk hosta nic nie jest zapisywane.
    $inner = 'set -e; cd /src; tar --exclude=./node_modules --exclude=./.expo --exclude=./.shots -cf - . | tar -xf - -C /app; cd /app; cmp -s package-lock.json node_modules/.lock-copy || { npm ci --no-audit --no-fund; cp package-lock.json node_modules/.lock-copy; }; exec npx expo start --port 8081 --lan'
    docker run --name $name -d -p $publish `
        --cap-drop ALL --security-opt no-new-privileges `
        -v "${mobile}:/src:ro" -v "${syncCore}:/packages/sync-core:ro" -v mydashboard_mobile_nm:/app/node_modules -w /app `
        -e CI=1 -e EXPO_NO_TELEMETRY=1 -e "EXPO_PUBLIC_API_URL=$api" -e "REACT_NATIVE_PACKAGER_HOSTNAME=$ip" `
        node:26 sh -lc $inner | Out-Null
    if ($LASTEXITCODE -ne 0) { Stop-WithError 'Nie udało się uruchomić kontenera Metro.' }
    Write-Info 'Czekam na Metro (pierwszy start: instalacja zależności w wolumenie, 1-2 min)'
    for ($i = 0; $i -lt 90; $i++) {
        if ((curl.exe -s -m 3 "http://$(if ($target -eq 'emulator') { '127.0.0.1' } else { $ip }):8081/status") -eq 'packager-status:running') { return $ip }
        Start-Sleep 5
    }
    Stop-WithError "Metro nie wystartował. Logi: docker logs $name"
}

function Install-Emulator {
    if (-not $AcceptLicenses) { Stop-WithError 'Dodaj -AcceptLicenses, jeśli akceptujesz licencje Android SDK (https://developer.android.com/studio/terms).' }
    $root = Get-AndroidRoot $true
    $sdk = Set-AndroidEnv $root
    $tmp = "$root\_download"
    Write-Info "Instalacja w $root (JDK 17, Android SDK, obraz Androida 35, AVD $avd)"
    New-Item -ItemType Directory -Force $root, $sdk, $tmp | Out-Null
    if (-not (Test-Path "$root\jdk17\bin\java.exe")) {
        Write-Info 'Pobieram JDK 17 (Temurin)'
        Invoke-WebRequest 'https://api.adoptium.net/v3/binary/latest/17/ga/windows/x64/jdk/hotspot/normal/eclipse' -OutFile "$tmp\jdk17.zip"
        Expand-Archive "$tmp\jdk17.zip" "$tmp\jdk" -Force
        Move-Item (Get-ChildItem "$tmp\jdk" -Directory | Select-Object -First 1).FullName "$root\jdk17" -Force
    }
    if (-not (Test-Path "$sdk\cmdline-tools\latest\bin\sdkmanager.bat")) {
        Write-Info 'Pobieram Android command-line tools'
        Invoke-WebRequest 'https://dl.google.com/android/repository/commandlinetools-win-11076708_latest.zip' -OutFile "$tmp\cmdline.zip"
        Expand-Archive "$tmp\cmdline.zip" "$tmp\cmdline" -Force
        New-Item -ItemType Directory -Force "$sdk\cmdline-tools" | Out-Null
        Move-Item "$tmp\cmdline\cmdline-tools" "$sdk\cmdline-tools\latest" -Force
    }
    $old = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    Write-Info 'Akceptuję licencje Android SDK (na Twoje polecenie: -AcceptLicenses)'
    1..40 | ForEach-Object { 'y' } | & sdkmanager.bat --sdk_root=$sdk --licenses *> $null
    & sdkmanager.bat --sdk_root=$sdk @sdkPackages
    $ErrorActionPreference = $old
    if (-not (Test-Path "$sdk\emulator\emulator.exe") -or -not (Test-Path "$sdk\system-images\android-35\google_apis\x86_64")) {
        Stop-WithError 'sdkmanager nie zainstalował pakietów (licencje lub sieć).'
    }
    $img = $sdkPackages[3]
    $ErrorActionPreference = 'Continue'
    if (-not ((& avdmanager.bat list avd 2>&1 | Out-String) -match $avd)) {
        'no' | & avdmanager.bat create avd -n $avd -k $img -d pixel_6 --force *> $null
        $ini = "$env:USERPROFILE\.android\avd\$avd.avd\config.ini"
        if (Test-Path $ini) { Add-Content $ini "hw.ramSize=4096`nhw.keyboard=yes`ndisk.dataPartition.size=8G" }
    }
    $ErrorActionPreference = $old
    Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
    Write-Info 'Akceleracja emulatora:'
    & "$sdk\emulator\emulator.exe" -accel-check 2>&1 | Select-Object -Last 3
    Write-Host "`nGotowe. Uruchom: .\dev.cmd emulator" -ForegroundColor Green
}

function Start-AndroidEmulator {
    $root = Get-AndroidRoot $false
    if (-not $root) { Stop-WithError 'Brak emulatora. Zainstaluj: .\dev.cmd emulator-setup -AcceptLicenses' }
    $sdk = Set-AndroidEnv $root
    Invoke-Adb start-server | Out-Null
    $null = Start-Metro 'emulator'
    if (-not ((Invoke-Adb devices) -match 'emulator-\d+\s+device')) {
        Write-Info 'Startuję emulator (pierwszy start trwa kilka minut)'
        Start-Process "$sdk\emulator\emulator.exe" -ArgumentList '-avd', $avd, '-gpu', 'auto', '-no-snapshot-save'
        Invoke-Adb wait-for-device | Out-Null
        do { Start-Sleep 5 } until (((Invoke-Adb shell getprop sys.boot_completed) | Out-String).Trim() -eq '1')
    }
    # Expo Go obsługuje tylko jedno SDK: wersja główna musi być taka jak pakietu expo w mobile\package.json.
    $sdkMajor = [regex]::Match((Get-Content (Join-Path $mobile 'package.json') -Raw), '"expo":\s*"[~^]?(\d+)\.').Groups[1].Value
    if (-not $sdkMajor) { Stop-WithError 'Nie odczytano wersji expo z mobile\package.json.' }
    $installed = [regex]::Match((Invoke-Adb shell dumpsys package host.exp.exponent | Out-String), 'versionName=(\d+)\.').Groups[1].Value
    if ($installed -ne $sdkMajor) {
        Write-Info "Instaluję Expo Go dla SDK $sdkMajor"
        $v = Invoke-RestMethod 'https://api.expo.dev/v2/versions/latest'
        $url = $v.data.sdkVersions."$sdkMajor.0.0".androidClientUrl
        if (-not $url) { Stop-WithError "Nie znaleziono Expo Go dla SDK $sdkMajor. Pobierz APK z https://expo.dev/go" }
        # Tylko oficjalne wydanie Expo na GitHubie, a plik musi mieć sumę SHA-256 podaną przez GitHub dla tego wydania.
        $m = [regex]::Match($url, '\Ahttps://github\.com/expo/expo-go-releases/releases/download/(Expo-Go-\d+\.\d+\.\d+)/(Expo-Go-\d+\.\d+\.\d+\.apk)\z')
        if (-not $m.Success) { Stop-WithError "Nieoczekiwany adres Expo Go: $url" }
        $release = Invoke-RestMethod "https://api.github.com/repos/expo/expo-go-releases/releases/tags/$($m.Groups[1].Value)"
        $digest = ($release.assets | Where-Object { $_.name -eq $m.Groups[2].Value }).digest
        if ($digest -notmatch '\Asha256:[0-9a-f]{64}\z') { Stop-WithError 'GitHub nie podał sumy SHA-256 dla Expo Go. Pobierz APK z https://expo.dev/go' }
        $apk = Join-Path $env:TEMP "expo-go-$sdkMajor.apk"
        Invoke-WebRequest $url -OutFile $apk
        if ("sha256:$((Get-FileHash $apk -Algorithm SHA256).Hash)" -ne $digest) {
            Remove-Item $apk -ErrorAction SilentlyContinue
            Stop-WithError 'Suma SHA-256 pobranego Expo Go się nie zgadza. Nie instaluję.'
        }
        $out = (Invoke-Adb install -r $apk | Out-String)
        Remove-Item $apk -ErrorAction SilentlyContinue
        if ($out -notmatch 'Success') { Stop-WithError "Instalacja Expo Go nie powiodła się: $($out.Trim())" }
    }
    Invoke-Adb shell am start -a android.intent.action.VIEW -d 'exp://10.0.2.2:8081' | Out-Null
    Write-Info 'Aplikacja ładuje się w Expo Go (pierwsza paczka ok. 1 min). Logowanie: konto z .env (DEV_ADMIN_*).'
    if ($Shot) {
        Start-Sleep 90
        $dir = Join-Path $mobile '.shots'; New-Item -ItemType Directory -Force $dir | Out-Null
        $f = Join-Path $dir ("android-{0}.png" -f (Get-Date -Format 'yyyy-MM-dd-HHmmss'))
        cmd /c "`"$sdk\platform-tools\adb.exe`" exec-out screencap -p > `"$f`""
        Write-Info "Zrzut: $f"
    }
}

switch ($Action) {
    'stop'           { Assert-Docker; docker rm -f $name *> $null; Write-Info 'Zatrzymano Metro' }
    'phone'          { $null = Start-Metro 'phone'; Write-Host "Telefon: Expo Go -> Enter URL manually -> exp://$((Get-NetRoute -DestinationPrefix '0.0.0.0/0' | Sort-Object RouteMetric | ForEach-Object { (Get-NetIPAddress -InterfaceIndex $_.InterfaceIndex -AddressFamily IPv4 | Select-Object -First 1).IPAddress } | Select-Object -First 1)):8081`nLogi: docker logs -f $name | Zatrzymanie: .\dev.cmd mobile-stop" }
    'emulator'       { Start-AndroidEmulator }
    'emulator-setup' { Install-Emulator }
}
