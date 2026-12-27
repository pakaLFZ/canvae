#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod devices;
#[cfg(windows)]
mod portable;

use devices::{Config, Device, HostKey, Live, Shown};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
#[cfg(target_os = "macos")]
use tauri::menu::{Menu, MenuItem, MenuItemKind, PredefinedMenuItem};
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, RunEvent, State, Url, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;

struct Shell {
    file: PathBuf,
    bundled: PathBuf,
    config: Mutex<Config>,
    lives: Mutex<HashMap<String, Live>>,
    shown: Arc<Mutex<Option<Url>>>,
}

fn loading_url() -> Url {
    let base = if cfg!(windows) { "http://tauri.localhost/" } else { "tauri://localhost/" };
    Url::parse(base).unwrap().join("index.html").unwrap()
}

fn device(shell: &Shell, id: &str) -> Result<Device, String> {
    shell.config.lock().unwrap().devices.iter().find(|d| d.id == id).cloned().ok_or_else(|| format!("no device {id}"))
}

/// Puts the main window on the chosen device's board once it is connected, unless it already shows it.
fn show_if_chosen(app: &AppHandle, id: &str) {
    let shell = app.state::<Shell>();
    if shell.config.lock().unwrap().chosen != id {
        return;
    }
    let url = shell.lives.lock().unwrap().get(id).and_then(|l| if l.state == "connected" { l.url.clone() } else { None });
    let (Some(url), Some(window)) = (url, app.get_webview_window("main")) else { return };
    let title = match device(&shell, id) {
        Ok(d) if d.kind == "ssh" => format!("canvae — {}", devices::label(&d)),
        _ => "canvae".into(),
    };
    let _ = window.set_title(&title);
    *shell.shown.lock().unwrap() = Some(url.clone());
    let here = window.url().ok();
    let already = here.map(|h| h.host() == url.host() && h.port() == url.port()).unwrap_or(false);
    if !already {
        let _ = window.navigate(url);
    }
}

/// Connects a device in the background; a device already connecting is left to finish.
fn start(app: &AppHandle, id: &str) {
    let shell = app.state::<Shell>();
    let Ok(chosen) = device(&shell, id) else { return };
    let port = {
        let mut lives = shell.lives.lock().unwrap();
        devices::refresh(&mut lives);
        let live = lives.entry(id.to_string()).or_default();
        if live.state == "connecting" {
            return;
        }
        if live.state == "connected" {
            drop(lives);
            show_if_chosen(app, id);
            return;
        }
        devices::stop(live);
        live.state = "connecting".into();
        live.error.clear();
        live.port
    };
    let app = app.clone();
    let id = id.to_string();
    std::thread::spawn(move || {
        let shell = app.state::<Shell>();
        let result = devices::connect(&shell.bundled, &chosen, port);
        {
            let mut lives = shell.lives.lock().unwrap();
            let live = lives.entry(id.clone()).or_default();
            match result {
                Ok(connected) => {
                    live.state = "connected".into();
                    live.url = Some(connected.url);
                    live.tunnel = connected.tunnel;
                    live.own = connected.own;
                    if connected.port.is_some() {
                        live.port = connected.port;
                    }
                }
                Err(message) => {
                    live.state = "failed".into();
                    live.error = message;
                }
            }
        }
        show_if_chosen(&app, &id);
    });
}

fn open_settings(app: &AppHandle) -> Result<(), String> {
    let window = app.get_webview_window("main").ok_or("no main window")?;
    let _ = window.set_focus();
    window.eval("window.__canvaeDesktop && window.__canvaeDesktop.openSettings()").map_err(|e| e.to_string())
}

#[derive(serde::Serialize)]
struct States {
    chosen: String,
    devices: Vec<Shown>,
}

#[tauri::command]
fn device_states(shell: State<Shell>) -> States {
    let config = shell.config.lock().unwrap().clone();
    let mut lives = shell.lives.lock().unwrap();
    devices::refresh(&mut lives);
    let mut shown = Vec::new();
    for d in &config.devices {
        let live = lives.get(&d.id);
        shown.push(Shown {
            id: d.id.clone(),
            name: devices::label(d),
            kind: d.kind.clone(),
            place: devices::place(d),
            state: live.map(|l| l.state.clone()).filter(|s| !s.is_empty()).unwrap_or_else(|| "idle".into()),
            error: live.map(|l| l.error.clone()).unwrap_or_default(),
        });
    }
    States { chosen: config.chosen, devices: shown }
}

#[tauri::command]
fn devices_get(shell: State<Shell>) -> Config {
    shell.config.lock().unwrap().clone()
}

/// Saves the device list; a device whose settings changed is disconnected, and connected again if the window shows it.
#[tauri::command]
fn devices_set(app: AppHandle, shell: State<Shell>, devices: Vec<Device>) -> Result<(), String> {
    let before = shell.config.lock().unwrap().clone();
    let mut devices = devices;
    for device in devices.iter_mut() {
        device.ssh = before.devices.iter().find(|d| d.id == device.id).map(|d| d.ssh.clone()).unwrap_or_default();
    }
    devices::check(&devices)?;
    let mut config = Config { devices, chosen: before.chosen.clone() };
    if !config.devices.iter().any(|d| d.id == config.chosen) {
        config.chosen = devices::LOCAL.into();
    }
    devices::save(&shell.file, &config)?;
    let mut changed = Vec::new();
    for old in &before.devices {
        let now = config.devices.iter().find(|d| d.id == old.id);
        let same = now.map(|n| serde_json::to_string(n).ok() == serde_json::to_string(old).ok()).unwrap_or(false);
        if !same {
            changed.push(old.id.clone());
        }
    }
    {
        let mut lives = shell.lives.lock().unwrap();
        for id in &changed {
            if let Some(live) = lives.get_mut(id) {
                devices::stop(live);
                live.state.clear();
                live.error.clear();
                live.url = None;
            }
        }
    }
    let chosen = config.chosen.clone();
    let reopen = changed.contains(&chosen) || chosen != before.chosen;
    *shell.config.lock().unwrap() = config;
    if reopen {
        drop(shell);
        device_open(app, chosen)?;
    }
    Ok(())
}

/// Shows a device's board in the main window: the loading page until it answers, then the board.
#[tauri::command]
fn device_open(app: AppHandle, id: String) -> Result<(), String> {
    let shell = app.state::<Shell>();
    device(&shell, &id)?;
    {
        let mut config = shell.config.lock().unwrap();
        config.chosen = id.clone();
        devices::save(&shell.file, &config)?;
    }
    let connected = shell.lives.lock().unwrap().get(&id).map(|l| l.state == "connected").unwrap_or(false);
    if !connected {
        if let Some(window) = app.get_webview_window("main") {
            *shell.shown.lock().unwrap() = None;
            let _ = window.navigate(loading_url());
        }
    }
    start(&app, &id);
    Ok(())
}

#[tauri::command]
fn device_retry(app: AppHandle, id: String) -> Result<(), String> {
    let shell = app.state::<Shell>();
    device(&shell, &id)?;
    {
        let mut lives = shell.lives.lock().unwrap();
        if let Some(live) = lives.get_mut(&id) {
            if live.state != "connecting" {
                devices::stop(live);
                live.state.clear();
            }
        }
    }
    start(&app, &id);
    Ok(())
}

#[tauri::command]
fn settings_open(app: AppHandle) -> Result<(), String> {
    open_settings(&app)
}

#[tauri::command]
fn host_key_known(host: String) -> Result<bool, String> {
    devices::host_key_known(&host)
}

#[tauri::command]
async fn host_key_scan(host: String) -> Result<Vec<HostKey>, String> {
    devices::host_key_scan(&host)
}

#[tauri::command]
async fn host_key_trust(host: String, lines: Vec<String>) -> Result<(), String> {
    devices::host_key_trust(&host, &lines)
}

#[cfg(target_os = "macos")]
fn menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let menu = Menu::default(app)?;
    if let Some(MenuItemKind::Submenu(first)) = menu.items()?.into_iter().next() {
        let settings = MenuItem::with_id(app, "settings", "Settings…", true, Some("CmdOrCtrl+,"))?;
        first.insert(&PredefinedMenuItem::separator(app)?, 1)?;
        first.insert(&settings, 2)?;
    }
    Ok(menu)
}

fn main() {
    // Windows: the folder the app runs on is inside the exe; elsewhere, and in a development build, it is the bundle's.
    #[cfg(windows)]
    let carried = portable::folder("canvae");
    #[cfg(not(windows))]
    let carried: Option<PathBuf> = None;
    let shown: Arc<Mutex<Option<Url>>> = Arc::new(Mutex::new(None));
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![device_states, devices_get, devices_set, device_open, device_retry, settings_open, host_key_known, host_key_scan, host_key_trust]);
    // macOS keeps its menu bar with Settings (Cmd+,); Windows has no menu row, and the page's title bar takes Ctrl+, instead.
    #[cfg(target_os = "macos")]
    let builder = builder.menu(menu).on_menu_event(|app, event| {
        if event.id().as_ref() == "settings" {
            let _ = open_settings(app);
        }
    });
    let app = builder
        .setup(move |app| {
            let file = app.path().app_config_dir()?.join("devices.json");
            let config = devices::load(&file);
            let chosen = config.chosen.clone();
            app.manage(Shell {
                file,
                bundled: carried.map_or_else(|| app.path().resource_dir().map(|place| place.join("app")), Ok)?,
                config: Mutex::new(config),
                lives: Mutex::new(HashMap::new()),
                shown: shown.clone(),
            });
            let allowed = shown.clone();
            let opener = app.handle().clone();
            let new_window_opener = app.handle().clone();
            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("canvae")
                .inner_size(720.0, 480.0)
                .min_inner_size(720.0, 480.0)
                .center()
                .initialization_script(include_str!("../../inject/desktop-style.js"))
                .initialization_script(include_str!("../../inject/desktop.js"))
                .on_navigation(move |url| {
                    let external = url.scheme() == "http" || url.scheme() == "https";
                    if !external || url.host_str() == Some("tauri.localhost") {
                        return true;
                    }
                    if let Some(base) = allowed.lock().unwrap().as_ref() {
                        if url.host() == base.host() && url.port() == base.port() {
                            return true;
                        }
                    }
                    let _ = opener.opener().open_url(url.as_str(), None::<&str>);
                    false
                })
                .on_new_window(move |url, _features| {
                    let _ = new_window_opener.opener().open_url(url.as_str(), None::<&str>);
                    NewWindowResponse::Deny
                });
            // Windows: no frame or menu row; a light Mica backdrop shows through the page's matte glass title bar (inject/titlebar.js).
            #[cfg(windows)]
            let window = window
                .decorations(false)
                .transparent(true)
                .effects(tauri::window::EffectsBuilder::new().effect(tauri::window::Effect::MicaLight).build());
            // macOS: the title bar is laid over the page, and the traffic lights stand on the centre line of the page's own 40 px top row.
            #[cfg(target_os = "macos")]
            let window = window
                .title_bar_style(tauri::TitleBarStyle::Overlay)
                .hidden_title(true)
                .traffic_light_position(tauri::LogicalPosition::new(13.0, 22.0));
            #[cfg(any(windows, target_os = "macos"))]
            let window = window
                .initialization_script(include_str!("../../inject/titlebar.js"))
                .initialization_script(include_str!("../../inject/top-row.js"))
                .initialization_script(include_str!("../../inject/panels.js"));
            window.build()?;
            start(app.handle(), &chosen);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("canvae failed to start");
    app.run(|app, event| {
        if let RunEvent::Exit = event {
            let shell = app.state::<Shell>();
            let mut lives = shell.lives.lock().unwrap();
            for live in lives.values_mut() {
                devices::stop(live);
            }
        }
    });
}
