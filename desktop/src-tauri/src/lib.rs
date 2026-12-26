//! MyDashboard desktop (Tauri 2), stage D1: shell, session in Rust, external links (D0).

mod auth;
mod commands;
mod config;
mod external;
mod http;
mod secret_store;
mod store;
mod store_commands;
mod webview;

use tauri::webview::{NewWindowResponse, PermissionKind, PermissionResponse};
use tauri::{Manager, WebviewWindowBuilder};

use crate::commands::AppState;
use crate::config::ApiOrigin;
use crate::external::Allowlist;
use crate::secret_store::KeyringStore;
use crate::store::{KeyringVault, Store};

/// Environment variables the WebView2 loader reads when the web view environment is created (Microsoft docs,
/// `CreateCoreWebView2EnvironmentWithOptions`). They can add browser arguments (e.g. a remote debugging port:
/// CDP for every local process), load another runtime, move the profile or attach a script debugger. D1-03: removed
/// from the process environment before anything else, so neither the loader nor the browser processes (which
/// inherit the environment) see them.
pub const WEBVIEW2_ENV_VARS: &[&str] = &[
    "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
    "WEBVIEW2_BROWSER_EXECUTABLE_FOLDER",
    "WEBVIEW2_USER_DATA_FOLDER",
    "WEBVIEW2_RELEASE_CHANNEL_PREFERENCE",
    "WEBVIEW2_RELEASE_CHANNELS",
    "WEBVIEW2_CHANNEL_SEARCH_KIND",
    "WEBVIEW2_PIPE_FOR_SCRIPT_DEBUGGER",
    "WEBVIEW2_WAIT_FOR_SCRIPT_DEBUGGER",
];

/// Call first in `main`, while the process has a single thread (edition 2021: `remove_var` is safe; with one
/// thread there is no concurrent reader).
pub fn scrub_webview2_environment() {
    for name in WEBVIEW2_ENV_VARS {
        std::env::remove_var(name);
    }
}

/// D1-02: a dev or loopback-http build says so in the window title, so it is never mistaken for a release.
pub fn window_title(base: &str, dev_build: bool) -> String {
    if dev_build {
        format!("{base} (dev build)")
    } else {
        base.to_string()
    }
}

/// D1-08: the app uses no camera, microphone, location, notifications, clipboard read, MIDI, sensors, fonts,
/// file system or other web permission: every request is denied without a prompt.
pub fn permission_response(_kind: &PermissionKind) -> PermissionResponse {
    PermissionResponse::Deny
}

/// Builds and runs the app. Exits with an error when the compiled configuration is unusable.
pub fn run() {
    let mut context = tauri::generate_context!();
    let origin = match ApiOrigin::compiled() {
        Ok(origin) => origin,
        Err(_) => fail("invalid compiled API origin"),
    };

    // SR-C45: CSP from tauri.conf.json + the compiled API origin in connect-src (release and dev policy).
    let security = &mut context.config_mut().app.security;
    match (
        webview::with_api_origin(security.csp.take(), &origin.as_origin()),
        webview::with_api_origin(security.dev_csp.take(), &origin.as_origin()),
    ) {
        (Ok(csp), Ok(dev_csp)) => {
            security.csp = Some(csp);
            security.dev_csp = Some(dev_csp);
        }
        _ => fail("the CSP in tauri.conf.json must be a directive map"),
    }

    let result = tauri::Builder::default()
        // D1-01: one process per user session. Two processes would refresh the same stored token at once and
        // the reuse detection would revoke the family (K1). Registered first (plugin docs). A second start only
        // brings the existing window to the front; its arguments and working directory are ignored (no deep
        // links or file arguments before D3, SR-C47). The plugin has no commands and no JS permissions.
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            focus_main_window(app);
        }))
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::auth_session,
            commands::auth_login,
            commands::auth_refresh,
            commands::auth_logout,
            commands::open_external,
            store_commands::store_load_operations,
            store_commands::store_put_operations,
            store_commands::store_delete_operations,
            store_commands::store_get_meta,
            store_commands::store_set_meta,
            store_commands::store_delete_meta,
            store_commands::store_put_records,
            store_commands::store_delete_records,
            store_commands::store_list_records,
            store_commands::store_clear_records,
            store_commands::store_wipe_scope,
            store_commands::store_list_scopes,
            store_commands::store_wipe_all,
        ])
        .setup(move |app| {
            let http = http::client(&origin)?;
            let store = KeyringStore::new(&origin.as_origin()).map_err(|_| "credential store unavailable")?;
            let links = Allowlist::for_app(origin.is_https().then(|| origin.host()));
            let auth = auth::AuthService::new(origin.clone(), http, store);
            // D2: the encrypted offline store next to the web view profile; keys in the credential store.
            let dir = app.path().app_local_data_dir()?.join("store");
            let offline = Store::new(dir, KeyringVault::new(config::KEYRING_NAMESPACE, &origin.as_origin()));
            commands::start_store(&auth, &offline);
            app.manage(AppState {
                auth,
                links,
                store: offline,
            });
            create_main_window(app)?;
            Ok(())
        })
        .run(context);
    if result.is_err() {
        fail("the app could not start");
    }
}

/// The only window, created here (config `create: false`) so it gets the navigation handlers (SR-C42).
fn create_main_window(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == webview::MAIN_WINDOW)
        .cloned()
        .ok_or("main window missing in tauri.conf.json")?;
    let dev = tauri::is_dev();
    let title = window_title(config.title.as_str(), config::DEV_BUILD);
    WebviewWindowBuilder::from_config(app.handle(), &config)?
        .title(title)
        // D1-08: no downloads (a page could otherwise drop files into Downloads), no permission prompts, no
        // autofill suggestions saved in the WebView2 profile.
        .on_download(|_webview, _event| false)
        .on_permission_request(|_webview, kind| permission_response(&kind))
        .general_autofill_enabled(false)
        // Everything outside the app's own origin is blocked; links go through open_external.
        .on_navigation(move |url| {
            let allowed = webview::is_app_url(url, dev);
            if !allowed && cfg!(debug_assertions) {
                eprintln!("[mydashboard] blocked navigation to {}", webview::redacted(url));
            }
            allowed
        })
        // window.open / target=_blank never opens a window (the page routes links to open_external).
        .on_new_window(|url, _features| {
            if cfg!(debug_assertions) {
                eprintln!("[mydashboard] blocked new window for {}", webview::redacted(&url));
            }
            NewWindowResponse::Deny
        })
        .build()?;
    Ok(())
}

/// Second start (D1-01): show, restore and focus the existing window. Errors are ignored (nothing to report to).
fn focus_main_window<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    if let Some(window) = app.get_webview_window(webview::MAIN_WINDOW) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn fail(reason: &str) -> ! {
    eprintln!("[mydashboard] {reason}");
    std::process::exit(1)
}

#[cfg(test)]
mod build_policy_tests;
#[cfg(test)]
mod d2_flow_tests;

#[cfg(test)]
mod tests {
    use super::*;

    /// D1-03: every WebView2 override in the environment is gone before the web view is created.
    #[test]
    fn webview2_overrides_are_removed_from_the_environment() {
        for name in WEBVIEW2_ENV_VARS {
            std::env::set_var(name, "--remote-debugging-port=9222");
        }
        scrub_webview2_environment();
        for name in WEBVIEW2_ENV_VARS {
            assert!(std::env::var_os(name).is_none(), "{name}");
        }
        for name in [
            "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
            "WEBVIEW2_BROWSER_EXECUTABLE_FOLDER",
            "WEBVIEW2_USER_DATA_FOLDER",
            "WEBVIEW2_RELEASE_CHANNEL_PREFERENCE",
        ] {
            assert!(WEBVIEW2_ENV_VARS.contains(&name), "{name}");
        }
    }

    #[test]
    fn dev_builds_are_marked_in_the_title() {
        assert_eq!(window_title("MyDashboard", true), "MyDashboard (dev build)");
        assert_eq!(window_title("MyDashboard", false), "MyDashboard");
        // A debug build is always a dev build (checked at compile time).
        const _: () = assert!(!cfg!(debug_assertions) || config::DEV_BUILD);
    }

    /// D1-08: no web permission is ever granted or left to a prompt.
    #[test]
    fn every_permission_request_is_denied() {
        for kind in [
            PermissionKind::Microphone,
            PermissionKind::Camera,
            PermissionKind::Geolocation,
            PermissionKind::Notifications,
            PermissionKind::ClipboardRead,
            PermissionKind::DisplayCapture,
            PermissionKind::Midi,
            PermissionKind::Sensors,
            PermissionKind::LocalFonts,
            PermissionKind::WindowManagement,
            PermissionKind::AutomaticDownloads,
            PermissionKind::FileSystemAccess,
            PermissionKind::Other,
        ] {
            assert!(matches!(permission_response(&kind), PermissionResponse::Deny));
        }
    }
}
