const COMMANDS: &[&str] = &["device_states", "devices_get", "devices_set", "device_open", "device_retry", "device_setup", "hosts_found", "host_open", "settings_open", "host_key_scan", "host_key_trust", "agent_line"];

fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(COMMANDS))).expect("tauri build failed");
}
