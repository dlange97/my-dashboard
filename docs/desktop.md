# Aplikacja desktopowa (Tauri 2)

Kod: `desktop/src-tauri`. Front: `frontend` budowany w trybie `desktop` (`npm run build:desktop`, katalog `dist-desktop`). CI: `.github/workflows/desktop.yml`.

## Weryfikacja instalatora (SR-C49, N-2)

Instalator nie ma jeszcze podpisu Authenticode (K14). Pochodzenie potwierdzają dwie rzeczy:
- suma SHA-256 z `SHA256SUMS.txt`;
- atestacja GitHub (`actions/attest-build-provenance`).

### Wydanie dla użytkowników (od D3, tag `desktop-v<wersja>`)

Instalator wydania jest prawdziwy tylko wtedy, gdy atestacja wskazuje **tag wydania** i **workflow wydania**. Samo repo i nazwa workflow to za mało, bo atestowane są też wewnętrzne buildy dev z `main` (niżej).

```sh
# 1. Suma kontrolna (porównaj z SHA256SUMS.txt z tej samej strony wydania)
sha256sum MyDashboard_<wersja>_x64-setup.exe

# 2. Atestacja: to repo, tag tego wydania, workflow wydania
gh attestation verify MyDashboard_<wersja>_x64-setup.exe \
  --repo <owner>/my-dashboard \
  --source-ref refs/tags/desktop-v<wersja> \
  --signer-workflow <owner>/my-dashboard/.github/workflows/<workflow-wydania>.yml
```

Odrzuć plik, gdy którekolwiek polecenie kończy się błędem albo gdy `--source-ref` nie zgadza się z wersją z nazwy pliku. Plik `--signer-workflow` będzie znany dopiero w D3, gdy powstanie workflow albo job wydania w środowisku `desktop-release`. Do tego czasu **nie ma** instalatora do dystrybucji.

### Wewnętrzne buildy dev (D1, artefakt `...-NOT-FOR-DISTRIBUTION`)

Job `installer` buduje je tylko z `main` (push albo ręczne uruchomienie na `main`). Taki build:
- łączy się z `http://localhost` (lokalny stos dev);
- ma w tytule okna `(dev build)`;
- ma atestację z `--source-ref refs/heads/main` i workflow `desktop.yml`.

Ten build nie przejdzie weryfikacji wydania powyżej, bo nie pochodzi z tagu `desktop-v*`, i nie wolno go rozdawać użytkownikom. `build.rs` odrzuca flagę loopback-http przy buildzie z tagu i przy `MYDASHBOARD_RELEASE_FOR_DISTRIBUTION=1`.

## Znane ograniczenia (do zamknięcia przed wdrożeniem firmowym)

- **D1-12:** refresh token w Credential Manager jest zapisywany z `CRED_PERSIST_ENTERPRISE` (crate `keyring` 3.6.3). W domenie z profilami mobilnymi (roaming) wpis wędruje z profilem na inne komputery. Przed pierwszym wdrożeniem w takiej firmie trzeba przejść na `CRED_PERSIST_LOCAL_MACHINE` (własne `CredWriteW` i migracja istniejącego wpisu).

## Offline data (D2)

- Checklist data for offline work lives in `%LOCALAPPDATA%\<identifier>\store\*.bin`. There is one file per (user, instance), encrypted with XChaCha20-Poly1305. Each file has its own key in Windows Credential Manager (`mydashboard/<api-origin>/store/<hash>`). The file names hold no user or instance ids. The files hold no plain text apart from those two technical ids.
- Signing out, a session the server ended, and another user signing in all delete the keys first and then the files. A forced logout always wipes: the desktop is a token client.
- Since D2 the session entry `mydashboard/<api-origin>/refresh` holds `mds1`, the user id and the refresh token. A D1 entry (token only) still works and is rewritten at the next refresh. A D1 build cannot read the new format: it refreshes with an invalid token and signs out.
