//! The devices a window can show: this computer's canvae workspace, and canvae workspaces on ssh hosts, typed in by hand or found in the user's ssh settings. Kept in `devices.json` of the app's config folder.

use serde::{Deserialize, Serialize};
use crate::agent_door::Door;
use crate::front::{self, Behind, Front};
use crate::ssh::{self, Link, Started};
use std::collections::HashMap;
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};
use url::Url;

pub const LOCAL: &str = "local";
/// The version of this app, and of the canvae inside it.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Clone, Serialize, Deserialize)]
pub struct Device {
    pub id: String,
    #[serde(default)]
    pub name: String,
    pub kind: String,
    #[serde(default)]
    pub root: String,
    #[serde(default)]
    pub host: String,
    #[serde(default)]
    pub user: String,
    #[serde(default)]
    pub key: String,
    #[serde(default)]
    pub ssh: String,
    /// The host's name in the user's ssh settings; its user, address and keys are then read there at each connect.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub alias: String,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Config {
    pub devices: Vec<Device>,
    pub chosen: String,
}

/// What the app asks before it puts canvae on a host.
#[derive(Clone, Serialize)]
pub struct Question {
    /// "setup" or "update".
    pub what: String,
    #[serde(skip)]
    pub system: String,
}

#[derive(Default)]
pub struct Live {
    /// "", "connecting", "connected", "asks" or "failed".
    pub state: String,
    pub error: String,
    pub step: String,
    pub question: Option<Question>,
    pub front: Option<Front>,
    pub link: Option<Link>,
    /// The local server this app started; None when it found one running, which is someone else's to stop.
    pub own: Option<OwnServer>,
    /// When the app tries again by itself, and how often it has.
    pub again: Option<Instant>,
    pub tries: usize,
    pub since: Option<Instant>,
}

/// The pauses before the app tries again by itself, in seconds; the last one goes on. Long on purpose: some hosts shut out an address that connects too often.
const PAUSES: [u64; 6] = [3, 10, 30, 60, 120, 300];
/// A connection that held this long starts the pauses anew.
const HELD: Duration = Duration::from_secs(120);

impl Live {
    pub fn fail(&mut self, message: String, away: bool) {
        self.state = "failed".into();
        self.error = message;
        self.step.clear();
        if self.since.take().is_some_and(|since| since.elapsed() > HELD) {
            self.tries = 0;
        }
        self.again = away.then(|| Instant::now() + Duration::from_secs(PAUSES[self.tries.min(PAUSES.len() - 1)]));
        self.tries += 1;
        if let Some(front) = &self.front {
            front.set(None);
        }
    }
}

/// A server on this computer that the app started, and stops again.
pub struct OwnServer {
    app: PathBuf,
    root: String,
    pid: u32,
}

/// What connecting a device came to.
pub enum Outcome {
    Connected { behind: Behind, link: Option<Link>, own: Option<OwnServer> },
    Asks { question: Question, link: Link },
}

/// What the user has said about canvae on a host.
#[derive(Clone, Default)]
pub enum Wish {
    #[default]
    Look,
    SetUp(String),
    AsItIs,
}

#[derive(Serialize)]
pub struct Shown {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub place: String,
    pub state: String,
    pub error: String,
    pub step: String,
    pub question: Option<Question>,
    pub again: bool,
    pub advice: Option<&'static str>,
}

pub fn home() -> PathBuf {
    let found = std::env::var("HOME").or_else(|_| std::env::var("USERPROFILE"));
    PathBuf::from(found.unwrap_or_else(|_| std::env::temp_dir().to_string_lossy().to_string()))
}

/// Keeps a console program from opening a console window when the app starts it on Windows; does nothing elsewhere.
/// Parameters: command, the command to adjust before it is spawned. Returns the same command for chaining.
pub fn windowless(command: &mut Command) -> &mut Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
    command
}

pub fn expand(path: &str) -> PathBuf {
    if path == "~" {
        return home();
    }
    if let Some(rest) = path.strip_prefix("~/") {
        return home().join(rest);
    }
    PathBuf::from(path)
}

fn default_local_root() -> String {
    std::env::var("CANVAE_HOME").unwrap_or_else(|_| "~/canvae-boards".into())
}

pub fn default_config() -> Config {
    let local = Device {
        id: LOCAL.into(),
        name: "This computer".into(),
        kind: "local".into(),
        root: default_local_root(),
        host: String::new(),
        user: String::new(),
        key: String::new(),
        ssh: String::new(),
        alias: String::new(),
    };
    Config { devices: vec![local], chosen: LOCAL.into() }
}

/// A device for a host of the ssh settings.
pub fn from_settings(id: &str, alias: &str) -> Device {
    Device {
        id: id.into(),
        name: String::new(),
        kind: "ssh".into(),
        root: String::new(),
        host: String::new(),
        user: String::new(),
        key: String::new(),
        ssh: String::new(),
        alias: alias.into(),
    }
}

pub fn load(file: &Path) -> Config {
    let read = std::fs::read_to_string(file).ok().and_then(|text| serde_json::from_str::<Config>(&text).ok());
    let mut config = read.unwrap_or_else(default_config);
    if !config.devices.iter().any(|d| d.id == LOCAL) {
        config.devices.insert(0, default_config().devices.remove(0));
    }
    if !config.devices.iter().any(|d| d.id == config.chosen) {
        config.chosen = LOCAL.into();
    }
    config
}

pub fn save(file: &Path, config: &Config) -> Result<(), String> {
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("cannot make {}: {e}", dir.display()))?;
    }
    let text = serde_json::to_string_pretty(config).map_err(|e| e.to_string())?;
    std::fs::write(file, text + "\n").map_err(|e| format!("cannot write {}: {e}", file.display()))
}

pub fn check(devices: &[Device]) -> Result<(), String> {
    let mut seen = std::collections::HashSet::new();
    for device in devices {
        if !seen.insert(device.id.clone()) {
            return Err(format!("two devices share the id {}", device.id));
        }
        if device.kind == "ssh" && !device.alias.is_empty() {
            if device.alias.starts_with('-') || device.alias.contains(char::is_whitespace) {
                return Err(format!("{} is not a host name", device.alias));
            }
        } else if device.kind == "ssh" {
            if device.host.trim().is_empty() || device.user.trim().is_empty() {
                return Err(format!("{} needs a host and a user", device.name));
            }
            if device.host.starts_with('-') || device.host.contains(char::is_whitespace) || device.user.starts_with('-') {
                return Err(format!("{} has a host or user that ssh would read as an option", device.name));
            }
        } else if device.kind != "local" {
            return Err(format!("{} has the unknown kind {}", device.name, device.kind));
        }
    }
    if !devices.iter().any(|d| d.id == LOCAL) {
        return Err("This computer cannot be removed".into());
    }
    Ok(())
}

pub fn label(device: &Device) -> String {
    let unnamed = device.name.trim().is_empty() || (device.id == LOCAL && device.name == "This device");
    if !unnamed {
        return device.name.clone();
    }
    if device.kind == "ssh" {
        return if device.alias.is_empty() { device.host.clone() } else { device.alias.clone() };
    }
    "This computer".into()
}

pub fn place(device: &Device) -> String {
    if !device.alias.is_empty() {
        return format!("{}:{}", device.alias, remote_root(device));
    }
    if device.kind == "ssh" {
        return format!("{}@{}:{}", device.user, device.host, remote_root(device));
    }
    device.root.clone()
}

fn remote_root(device: &Device) -> String {
    if device.root.trim().is_empty() {
        return "~/canvae-boards".into();
    }
    device.root.trim().to_string()
}

pub fn served_port(stdout: &str) -> Option<u16> {
    for word in stdout.split_whitespace() {
        if word.starts_with("http://") {
            if let Ok(url) = Url::parse(word) {
                return url.port();
            }
        }
    }
    None
}

/// The process id of the server `canvae serve` has just started; None when it found one running ("already serving ...").
fn started_pid(stdout: &str) -> Option<u32> {
    let line = stdout.lines().find(|line| line.starts_with("canvae serving "))?;
    line.rsplit_once("(pid ")?.1.split(',').next()?.trim().parse().ok()
}

/// The command an agent runs: the bundled canvae, with this computer's workspace as its home.
pub fn door(app: &Path, config: &Config, kept: PathBuf) -> Door {
    let root = config.devices.iter().find(|d| d.id == LOCAL).map_or_else(default_local_root, |d| d.root.clone());
    Door {
        app: "canvae",
        run: vec![app.join(if cfg!(windows) { "bun.exe" } else { "bun" }), app.join("src").join("cli").join("main.ts")],
        env: vec![("CANVAE_HOME", expand(root.trim()))],
        kept,
    }
}

/// Runs the bundled canvae (its bun runtime and source) through the user's login shell, so cards see the same PATH (python, conda) as in a terminal.
#[cfg(not(windows))]
fn canvae(app: &Path, args: &[&str]) -> Result<String, String> {
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    let output = Command::new(shell)
        .arg("-l")
        .arg("-c")
        .arg("exec \"$0\" \"$@\"")
        .arg(app.join("bun"))
        .arg(app.join("src").join("cli").join("main.ts"))
        .args(args)
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("could not start canvae: {e}"))?;
    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    if !output.status.success() {
        return Err(format!("canvae {} failed:\n{}{}", args.join(" "), stdout, String::from_utf8_lossy(&output.stderr)));
    }
    Ok(stdout)
}

/// Runs the bundled canvae on Windows: bun.exe directly, with no console window. Its output goes to a file rather than a pipe,
/// because the detached server it starts would otherwise inherit the pipe and keep this call waiting until the server ends.
/// Parameters: app, the bundled app folder; args, the canvae arguments. Returns what canvae printed, or the failure text.
#[cfg(windows)]
fn canvae(app: &Path, args: &[&str]) -> Result<String, String> {
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let out_path = std::env::temp_dir().join(format!("canvae-desktop-{}-{stamp}.out", std::process::id()));
    let out_file = std::fs::File::create(&out_path).map_err(|e| format!("cannot write {}: {e}", out_path.display()))?;
    let err_file = out_file.try_clone().map_err(|e| e.to_string())?;
    let mut command = Command::new(app.join("bun.exe"));
    windowless(&mut command);
    let status = command
        .arg(app.join("src").join("cli").join("main.ts"))
        .args(args)
        .stdin(Stdio::null())
        .stdout(out_file)
        .stderr(err_file)
        .status()
        .map_err(|e| format!("could not start canvae: {e}"));
    let printed = std::fs::read_to_string(&out_path).unwrap_or_default();
    let _ = std::fs::remove_file(&out_path);
    if !status?.success() {
        return Err(format!("canvae {} failed:\n{printed}", args.join(" ")));
    }
    Ok(printed)
}

fn start_local(app: &Path, device: &Device) -> Result<Outcome, String> {
    let root = expand(device.root.trim());
    let root_text = root.to_string_lossy().to_string();
    if !root.join("canvae.json").exists() && !root.join("tabula.json").exists() {
        canvae(app, &["init", &root_text, "--title", "canvae"])?;
    }
    let stdout = canvae(app, &["serve", &root_text])?;
    let port = served_port(&stdout).ok_or_else(|| format!("canvae serve printed no address:\n{stdout}"))?;
    let own = started_pid(&stdout).map(|pid| OwnServer { app: app.to_path_buf(), root: root_text, pid });
    Ok(Outcome::Connected { behind: behind(port)?, link: None, own })
}

pub fn free_port() -> Result<u16, String> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| format!("no free port here: {e}"))?;
    listener.local_addr().map(|a| a.port()).map_err(|e| e.to_string())
}

fn behind(port: u16) -> Result<Behind, String> {
    let version = front::version_at(port).map_err(|e| format!("canvae does not answer: {e}"))?;
    Ok(Behind { port, same_version: version == VERSION })
}

/// Connects a device. A host without canvae, or with an old copy of it, is asked about first; the connection made for that is handed back and used for the rest.
pub fn connect(app: &Path, device: &Device, wish: &Wish, link: Option<Link>, step: &dyn Fn(&str)) -> Result<Outcome, String> {
    if device.kind != "ssh" {
        return start_local(app, device);
    }
    let mut link = match link {
        Some(link) => link,
        None => Link::open(ssh::route(device)?)?,
    };
    if let Wish::SetUp(system) = wish {
        ssh::set_up(&link, app, VERSION, system, step)?;
        step("Starting canvae");
    }
    let (what, system) = match ssh::start(&link, VERSION, &remote_root(device), matches!(wish, Wish::AsItIs))? {
        Started::Served(remote) => {
            let port = free_port()?;
            link.forward(port, remote)?;
            return Ok(Outcome::Connected { behind: behind(port)?, link: Some(link), own: None });
        }
        Started::Missing(system) => ("setup", system),
        Started::Old(_, system) => ("update", system),
    };
    Ok(Outcome::Asks { question: Question { what: what.into(), system }, link })
}

/// Ends what the app keeps for a device: its connection, and its server here if the app started it and it is still that one. The address the window loads stays, so a page asked for meanwhile is the app's screen.
pub fn stop(live: &mut Live) {
    if let Some(front) = &live.front {
        front.set(None);
    }
    live.link = None;
    live.question = None;
    if let Some(own) = live.own.take() {
        let _ = canvae(&own.app, &["stop", &own.root, "--pid", &own.pid.to_string()]);
    }
}

/// Marks a connected device whose connection has ended, or whose canvae no longer answers.
pub fn refresh(lives: &mut HashMap<String, Live>) {
    for live in lives.values_mut() {
        if live.state != "connected" {
            continue;
        }
        if let Some(said) = live.link.as_mut().and_then(|link| link.ended()) {
            live.link = None;
            live.fail(if said.is_empty() { "the connection was lost".into() } else { said }, true);
        } else if live.front.as_ref().is_some_and(|front| front.silent()) {
            live.fail("canvae there stopped answering".into(), true);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_served_port_is_read_past_other_output() {
        assert_eq!(served_port("hello\nalready serving /x on http://127.0.0.1:4321/\n"), Some(4321));
        assert_eq!(served_port("nothing"), None);
    }

    #[test]
    fn only_a_server_it_started_is_the_apps_own() {
        assert_eq!(started_pid("canvae serving /my (pid 7, x)/b on http://127.0.0.1:4321/ (pid 812, log /my/server.log)\n"), Some(812));
        assert_eq!(started_pid("already serving /x on http://127.0.0.1:4321/\n"), None);
    }

    fn ssh_device(alias: &str, host: &str, user: &str) -> Device {
        let mut device = from_settings("lab", alias);
        device.host = host.into();
        device.user = user.into();
        device
    }

    #[test]
    fn a_host_of_the_ssh_settings_needs_its_name_alone() {
        let local = default_config().devices.remove(0);
        let found = ssh_device("lab", "", "");
        assert!(check(&[local.clone(), found.clone()]).is_ok());
        assert_eq!((label(&found), place(&found)), ("lab".into(), "lab:~/canvae-boards".into()));
        assert!(check(&[local.clone(), ssh_device("-oProxyCommand=x", "", "")]).is_err());
        assert!(check(&[local, ssh_device("", "lab.example.org", "")]).is_err());
    }

    #[test]
    fn a_device_file_from_before_reads_and_writes_the_same() {
        let before = r#"{"devices":[{"id":"lab","name":"Lab","kind":"ssh","root":"~/b","host":"lab.example.org","user":"me","key":"~/.ssh/k","ssh":""}],"chosen":"lab"}"#;
        let config: Config = serde_json::from_str(before).unwrap();
        assert_eq!(serde_json::to_string(&config).unwrap(), before);
    }

    #[test]
    fn the_pauses_grow_and_a_refusal_waits_for_the_user() {
        let mut live = Live::default();
        let mut pauses = Vec::new();
        for _ in 0..8 {
            live.fail("timed out".into(), true);
            pauses.push((live.again.unwrap() - Instant::now()).as_secs_f64().round() as u64);
        }
        assert_eq!(pauses, [3, 10, 30, 60, 120, 300, 300, 300]);
        live.fail("Permission denied".into(), false);
        assert!(live.again.is_none());
    }
}
