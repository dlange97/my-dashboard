// Release builds are GUI apps without a console window.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // D1-03: first, while the process is single-threaded and before any web view exists.
    mydashboard_desktop_lib::scrub_webview2_environment();
    mydashboard_desktop_lib::run();
}
