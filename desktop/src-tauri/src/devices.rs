//! The devices a window can show: this computer's canvae workspace, and canvae workspaces on ssh hosts, typed in by hand or found in the user's ssh settings. Kept in `devices.json` of the app's config folder.

use serde::{Deserialize, Serialize};
use crate::agent_door::Door;
use crate::front::{self, Behind, Front};
use crate::ssh::{self, Link, Started};
use crate::under_way::{self, UnderWay};
use std::collections::HashMap;
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Command, ExitStatus, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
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

#[derive(Default)]
pub struct Live {
    /// "", "connecting", "connected" or "failed".
    pub state: String,
    pub error: String,
    pub step: String,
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

impl Drop for OwnServer {
    fn drop(&mut self) {
        let _ = canvae(&self.app, &["stop", &self.root, "--pid", &self.pid.to_string()], Command::status);
    }
}

/// A device that is connected.
pub struct Connected {
    pub behind: Behind,
    pub link: Option<Link>,
    pub own: Option<OwnServer>,
    /// The workspace's folder on a host, to open again next time.
    pub root: Option<String>,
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
    if device.kind != "ssh" {
        return device.root.clone();
    }
    let host = if device.alias.is_empty() { format!("{}@{}", device.user, device.host) } else { device.alias.clone() };
    let root = remote_root(device);
    if root.is_empty() { host } else { format!("{host}:{root}") }
}

fn remote_root(device: &Device) -> String {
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

/// The bundled canvae: its bun runtime and source, through the user's login shell, so cards see the same PATH (python, conda) as in a terminal; on Windows bun.exe directly, with no console window.
fn bundled(app: &Path, args: &[&str]) -> Command {
    let main = app.join("src").join("cli").join("main.ts");
    let mut command;
    if cfg!(windows) {
        command = Command::new(app.join("bun.exe"));
    } else {
        command = Command::new(std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into()));
        command.args(["-l", "-c", "exec \"$0\" \"$@\""]).arg(app.join("bun"));
    }
    command.arg(main).args(args);
    command
}

/// Runs the bundled canvae, started and waited for by `run`, and returns what it printed, or the failure text with it. The output goes to files rather than pipes, because on Windows the detached server it starts would inherit a pipe and keep this call waiting until the server ends.
fn canvae(app: &Path, args: &[&str], run: impl Fn(&mut Command) -> std::io::Result<ExitStatus>) -> Result<String, String> {
    static COUNT: AtomicUsize = AtomicUsize::new(0);
    let stamp = format!("canvae-desktop-{}-{}", std::process::id(), COUNT.fetch_add(1, Ordering::Relaxed));
    let out = std::env::temp_dir().join(format!("{stamp}.out"));
    let err = std::env::temp_dir().join(format!("{stamp}.err"));
    let make = |file: &Path| std::fs::File::create(file).map_err(|e| format!("cannot write {}: {e}", file.display()));
    let mut command = bundled(app, args);
    windowless(&mut command).env("CANVAE_SAY_PID", "1").stdin(Stdio::null()).stdout(make(&out)?).stderr(make(&err)?);
    let status = run(&mut command);
    let read = |file: &Path| String::from_utf8_lossy(&std::fs::read(file).unwrap_or_default()).to_string();
    let (printed, complaints) = (read(&out), read(&err));
    let _ = std::fs::remove_file(&out);
    let _ = std::fs::remove_file(&err);
    if !status.map_err(|e| format!("could not start canvae: {e}"))?.success() {
        return Err(format!("canvae {} failed:\n{printed}{complaints}", args.join(" ")));
    }
    Ok(printed)
}

/// The process id of the server `canvae serve` was still waiting for when it ended.
fn starting_pid(said: &str) -> Option<u32> {
    let line = said.lines().find(|line| line.starts_with("canvae starting "))?;
    line.rsplit_once("(pid ")?.1.trim_end_matches(')').parse().ok()
}

fn start_local(app: &Path, device: &Device, under_way: &UnderWay) -> Result<Connected, String> {
    let root = expand(device.root.trim());
    let root_text = root.to_string_lossy().to_string();
    let run = |command: &mut Command| under_way.status(command);
    if !root.join("canvae.json").exists() && !root.join("tabula.json").exists() {
        canvae(app, &["init", &root_text, "--title", "canvae"], run)?;
    }
    let stdout = canvae(app, &["serve", "--take-over", &root_text], run).inspect_err(|said| {
        if let Some(pid) = starting_pid(said) {
            under_way::end(pid, false);
        }
    })?;
    let own = started_pid(&stdout).map(|pid| OwnServer { app: app.to_path_buf(), root: root_text, pid });
    let port = served_port(&stdout).ok_or_else(|| format!("canvae serve printed no address:\n{stdout}"))?;
    Ok(Connected { behind: behind(port)?, link: None, own, root: None })
}

pub fn free_port() -> Result<u16, String> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| format!("no free port here: {e}"))?;
    listener.local_addr().map(|a| a.port()).map_err(|e| e.to_string())
}

fn behind(port: u16) -> Result<Behind, String> {
    let version = front::version_at(port).map_err(|e| format!("canvae does not answer: {e}"))?;
    Ok(Behind { port, same_version: version == VERSION })
}

/// Connects a device. On a host the app installs and updates its own copy by itself, asking nothing (user, 2026-12-28); where that fails and the host has an older canvae, that one serves.
pub fn connect(app: &Path, device: &Device, link: Option<Link>, under_way: &Arc<UnderWay>, step: &dyn Fn(&str)) -> Result<Connected, String> {
    if device.kind != "ssh" {
        return start_local(app, device, under_way);
    }
    let mut link = match link {
        Some(link) => link,
        None => Link::open(ssh::route(device)?, under_way)?,
    };
    let root = remote_root(device);
    let mut started = ssh::start(&link, VERSION, &root, false)?;
    if let Started::Wanting { older, system } = &started {
        let put = ssh::set_up(&link, app, VERSION, system, step);
        step("Opening your boards");
        started = match put {
            Ok(()) => ssh::start(&link, VERSION, &root, false)?,
            Err(_) if *older => ssh::start(&link, VERSION, &root, true)?,
            Err(message) => return Err(message),
        };
    }
    let Started::Served(remote, root) = started else { return Err(format!("canvae does not start on {}", device.name)) };
    let port = free_port()?;
    link.forward(port, remote)?;
    Ok(Connected { behind: behind(port)?, link: Some(link), own: None, root })
}

/// Ends what the app keeps for a device: its connection, and its server here if the app started it and it is still that one. The address the window loads stays, so a page asked for meanwhile is the app's screen.
pub fn stop(live: &mut Live) {
    if let Some(front) = &live.front {
        front.set(None);
    }
    live.link = None;
    live.own = None;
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

    /// A bundled canvae whose `serve` starts a stand-in server, says its process id, and takes `seconds` until the server answers. Returns the app folder, which also holds the boards.
    #[cfg(unix)]
    fn slow_app(name: &str, seconds: u32, before_the_server: u32) -> PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let app = std::env::temp_dir().join(format!("canvae-slow-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&app);
        std::fs::create_dir_all(&app).unwrap();
        std::fs::write(app.join("canvae.json"), "{}").unwrap();
        let script = format!("#!/bin/bash\ncd \"$(dirname \"$0\")\"\n[ \"$2\" = serve ] || {{ echo \"$@\" > stopped; exit; }}\nsleep {before_the_server}\nsleep 60 > /dev/null 2>&1 &\necho $! > server\necho \"canvae starting $3 (pid $!)\"\nsleep {seconds}\necho \"canvae serving $3 on http://127.0.0.1:$(cat port)/ (pid $!, log x)\"\n");
        std::fs::write(app.join("bun"), script).unwrap();
        std::fs::set_permissions(app.join("bun"), std::fs::Permissions::from_mode(0o755)).unwrap();
        app
    }

    #[cfg(unix)]
    fn start_and_close(app: &Path, after: Duration) -> (Result<Connected, String>, Duration) {
        let mut device = default_config().devices.remove(0);
        device.root = app.to_string_lossy().to_string();
        let under_way = Arc::new(UnderWay::default());
        let (theirs, app) = (under_way.clone(), app.to_path_buf());
        let start = under_way.start();
        let starting = std::thread::spawn(move || {
            let outcome = start_local(&app, &device, &theirs);
            drop(start);
            outcome
        });
        std::thread::sleep(after);
        let closing = Instant::now();
        under_way.close(Duration::from_secs(5));
        let took = closing.elapsed();
        (starting.join().unwrap(), took)
    }

    #[cfg(unix)]
    fn server_runs(app: &Path) -> bool {
        let pid = std::fs::read_to_string(app.join("server")).unwrap();
        std::thread::sleep(Duration::from_millis(200));
        let state = Command::new("ps").args(["-o", "stat=", "-p", pid.trim()]).output().unwrap();
        !state.stdout.is_empty() && !state.stdout.starts_with(b"Z")
    }

    #[cfg(unix)]
    #[test]
    fn closing_while_the_server_starts_leaves_none() {
        let app = slow_app("server", 30, 0);
        let (outcome, took) = start_and_close(&app, Duration::from_secs(3));
        assert!(outcome.is_err());
        assert!(took < Duration::from_secs(3), "{took:?}");
        assert!(!server_runs(&app));
    }

    #[cfg(unix)]
    #[test]
    fn closing_before_there_is_a_server_starts_none() {
        let app = slow_app("early", 30, 30);
        let (outcome, took) = start_and_close(&app, Duration::from_secs(1));
        assert!(outcome.is_err());
        assert!(took < Duration::from_secs(3), "{took:?}");
        assert!(!app.join("server").exists());
        let (outcome, _) = start_and_close(&slow_app("never", 0, 0), Duration::ZERO);
        assert!(outcome.is_err());
    }

    #[cfg(unix)]
    #[test]
    fn a_server_the_app_did_not_start_is_left_alone() {
        let app = slow_app("found", 0, 0);
        std::fs::write(app.join("bun"), "#!/bin/bash\necho \"already serving $3 on http://127.0.0.1:1/\"\nsleep 30\n").unwrap();
        let (outcome, _) = start_and_close(&app, Duration::from_secs(1));
        assert!(outcome.is_err());
        assert!(!app.join("stopped").exists());
    }

    #[cfg(unix)]
    #[test]
    fn a_server_that_never_answers_is_stopped_again() {
        let app = slow_app("silent", 0, 0);
        std::fs::write(app.join("port"), free_port().unwrap().to_string()).unwrap();
        let mut device = default_config().devices.remove(0);
        device.root = app.to_string_lossy().to_string();
        assert!(start_local(&app, &device, &UnderWay::default()).is_err());
        assert!(std::fs::read_to_string(app.join("stopped")).unwrap().contains("--pid"));
        under_way::end(std::fs::read_to_string(app.join("server")).unwrap().trim().parse().unwrap(), true);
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

    /// On a host of the tester's own: CANVAE_TEST_APP is a bundled app folder, CANVAE_TEST_SSH a program that calls ssh with settings that name the host `lab`. Prints what the user would see.
    #[test]
    #[ignore]
    fn on_a_host() {
        let app = PathBuf::from(std::env::var("CANVAE_TEST_APP").unwrap());
        let mut device = ssh_device("lab", "", "");
        device.ssh = std::env::var("CANVAE_TEST_SSH").unwrap();
        device.root = std::env::var("CANVAE_TEST_ROOT").unwrap_or_default();
        let started = Instant::now();
        let step = |text: &str| println!("{:5.1} s  {text}", started.elapsed().as_secs_f32());
        match connect(&app, &device, None, &Arc::new(UnderWay::default()), &step) {
            Ok(connected) => {
                println!("{:5.1} s  connected, {}", started.elapsed().as_secs_f32(), connected.root.unwrap_or_default());
                println!("canvae {} answers, the app draws its own pages: {}", front::version_at(connected.behind.port).unwrap(), connected.behind.same_version);
            }
            Err(message) => println!("{:5.1} s  failed: {message}", started.elapsed().as_secs_f32()),
        }
    }

    #[test]
    fn a_host_of_the_ssh_settings_needs_its_name_alone() {
        let local = default_config().devices.remove(0);
        let found = ssh_device("lab", "", "");
        assert!(check(&[local.clone(), found.clone()]).is_ok());
        assert_eq!((label(&found), place(&found)), ("lab".into(), "lab".into()));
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
