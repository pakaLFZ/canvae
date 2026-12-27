#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod front;
mod ssh;
mod ssh_hosts;
mod under_way;
mod agent_door;
#[cfg(target_os = "macos")]
mod agent_menu;
mod devices;
#[cfg(windows)]
mod portable;

use devices::{Config, Device, Live, Outcome, Shown, Wish};
use front::Front;
use ssh::HostKey;
use under_way::UnderWay;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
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
    under_way: Arc<UnderWay>,
    shown: Arc<Mutex<Option<Url>>>,
    /// The host keys shown to the user last, with the way to their host: exactly these are trusted.
    keys: Mutex<Option<(ssh::Route, Vec<HostKey>)>>,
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
    let url = shell.lives.lock().unwrap().get(id).filter(|l| l.state == "connected").and_then(|l| l.front.as_ref()).and_then(|f| Url::parse(&format!("http://127.0.0.1:{}/", f.port)).ok());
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
fn start(app: &AppHandle, id: &str, wish: Wish) {
    let shell = app.state::<Shell>();
    let Ok(chosen) = device(&shell, id) else { return };
    let link = {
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
        let link = live.link.take().and_then(|mut link| if link.ended().is_none() { Some(link) } else { None });
        devices::stop(live);
        live.state = "connecting".into();
        live.step.clear();
        live.again = None;
        if live.front.is_none() {
            live.front = Front::open(id, shell.bundled.join("web").join("dist")).ok();
        }
        link
    };
    let app = app.clone();
    let id = id.to_string();
    let starting = (chosen.kind != "ssh").then(|| shell.under_way.start());
    std::thread::spawn(move || {
        let shell = app.state::<Shell>();
        let step = |text: &str| {
            if let Some(live) = shell.lives.lock().unwrap().get_mut(&id) {
                live.step = text.into();
            }
        };
        let result = devices::connect(&shell.bundled, &chosen, &wish, link, &shell.under_way, &step);
        {
            let mut lives = shell.lives.lock().unwrap();
            let live = lives.entry(id.clone()).or_default();
            live.step.clear();
            match result {
                Ok(Outcome::Connected { behind, link, own }) => {
                    live.state = "connected".into();
                    live.error.clear();
                    live.since = Some(Instant::now());
                    live.link = link;
                    live.own = own;
                    if let Some(front) = &live.front {
                        front.set(Some(behind));
                    }
                }
                Ok(Outcome::Asks { question, link }) => {
                    live.state = "asks".into();
                    live.error.clear();
                    live.question = Some(question);
                    live.link = Some(link);
                }
                Err(message) => {
                    let away = ssh::passes(&message);
                    live.fail(message, away);
                }
            }
        }
        drop(starting);
        show_if_chosen(&app, &id);
    });
}

/// Notices a lost connection and tries the device in use again when its pause is over. Devices not in use are left alone.
fn watch(app: AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(1));
        let shell = app.state::<Shell>();
        let chosen = shell.config.lock().unwrap().chosen.clone();
        let due = {
            let mut lives = shell.lives.lock().unwrap();
            devices::refresh(&mut lives);
            lives.get(&chosen).is_some_and(|live| live.state == "failed" && live.again.is_some_and(|at| at <= Instant::now()))
        };
        if due {
            start(&app, &chosen, Wish::Look);
        }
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
            step: live.map(|l| l.step.clone()).unwrap_or_default(),
            question: live.and_then(|l| l.question.clone()),
            again: live.is_some_and(|l| l.again.is_some()),
            advice: live.and_then(|l| ssh::advice(&l.error)),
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
    start(&app, &id, Wish::Look);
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
                live.tries = 0;
            }
        }
    }
    start(&app, &id, Wish::Look);
    Ok(())
}

/// The user's answer to the question about canvae on a host: put it there, or go on with the older one it has.
#[tauri::command]
fn device_setup(app: AppHandle, id: String, yes: bool) -> Result<(), String> {
    let shell = app.state::<Shell>();
    let question = shell.lives.lock().unwrap().get(&id).and_then(|live| live.question.clone()).ok_or("nothing was asked")?;
    start(&app, &id, if yes { Wish::SetUp(question.system) } else { Wish::AsItIs });
    Ok(())
}

/// The hosts of the user's ssh settings that are not devices yet, read anew each time. Contacts nothing.
#[tauri::command]
fn hosts_found(shell: State<Shell>) -> Vec<String> {
    let devices = shell.config.lock().unwrap().devices.clone();
    let mut found = ssh::found();
    found.retain(|alias| !devices.iter().any(|d| &d.alias == alias || (d.alias.is_empty() && &d.host == alias)));
    found
}

/// Makes a host of the ssh settings a device and opens it.
#[tauri::command]
fn host_open(app: AppHandle, alias: String) -> Result<(), String> {
    let shell = app.state::<Shell>();
    if !hosts_found(app.state()).contains(&alias) {
        return Err(format!("{alias} is not in the ssh settings"));
    }
    let id = {
        let mut config = shell.config.lock().unwrap();
        let mut id = alias.clone();
        for n in 2.. {
            if !config.devices.iter().any(|d| d.id == id) {
                break;
            }
            id = format!("{alias}-{n}");
        }
        config.devices.push(devices::from_settings(&id, &alias));
        id
    };
    device_open(app, id)
}

#[tauri::command]
fn settings_open(app: AppHandle) -> Result<(), String> {
    open_settings(&app)
}

/// What the user gives an agent (Settings on Windows, where there is no menu bar).
#[tauri::command]
async fn agent_line() -> Option<String> {
    agent_door::line("canvae")
}

/// The key of a device's host, or of the host it is reached through when that one is not known yet, for the user to compare.
#[tauri::command]
async fn host_key_scan(app: AppHandle, id: String) -> Result<Vec<HostKey>, String> {
    let shell = app.state::<Shell>();
    let route = ssh::route(&device(&shell, &id)?)?.unknown()?;
    let keys = route.host_key(&shell.under_way)?;
    *shell.keys.lock().unwrap() = Some((route, keys.clone()));
    Ok(keys)
}

#[tauri::command]
async fn host_key_trust(app: AppHandle) -> Result<(), String> {
    let shell = app.state::<Shell>();
    let (route, keys) = shell.keys.lock().unwrap().take().ok_or("fetch the host key first")?;
    route.trust(&keys)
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
        .invoke_handler(tauri::generate_handler![device_states, devices_get, devices_set, device_open, device_retry, device_setup, hosts_found, host_open, settings_open, host_key_scan, host_key_trust, agent_line]);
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
            let bundled = carried.map_or_else(|| app.path().resource_dir().map(|place| place.join("app")), Ok)?;
            agent_door::open(devices::door(&bundled, &config, app.path().app_config_dir()?));
            app.manage(Shell {
                file,
                bundled,
                config: Mutex::new(config),
                lives: Mutex::new(HashMap::new()),
                under_way: Arc::default(),
                shown: shown.clone(),
                keys: Mutex::new(None),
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
                .initialization_script(include_str!("../../inject/fold.js"))
                .initialization_script(include_str!("../../inject/top-row.js"))
                .initialization_script(include_str!("../../inject/panels.js"));
            window.build()?;
            #[cfg(target_os = "macos")]
            agent_menu::add(app.handle(), "canvae", 3)?;
            start(app.handle(), &chosen, Wish::Look);
            watch(app.handle().clone());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("canvae failed to start");
    app.run(|app, event| {
        if let RunEvent::Exit = event {
            let shell = app.state::<Shell>();
            for window in app.webview_windows().values() {
                let _ = window.hide();
            }
            shell.under_way.close(Duration::from_secs(5));
            let mut lives = shell.lives.lock().unwrap();
            for live in lives.values_mut() {
                devices::stop(live);
            }
            ssh::clean();
        }
    });
}
