//! The devices a window can show: this computer's canvae workspace, and canvae workspaces on ssh hosts reached through one `ssh -L` forward each. Kept in `devices.json` of the app's config folder.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::Read;
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};
use url::Url;

pub const LOCAL: &str = "local";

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
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Config {
    pub devices: Vec<Device>,
    pub chosen: String,
}

#[derive(Default)]
pub struct Live {
    pub state: String,
    pub error: String,
    pub url: Option<Url>,
    pub port: Option<u16>,
    pub tunnel: Option<Child>,
    /// The local server this app started; None when it found one running, which is someone else's to stop.
    pub own: Option<OwnServer>,
}

/// A server on this computer that the app started, and stops again.
pub struct OwnServer {
    app: PathBuf,
    root: String,
    pid: u32,
}

/// What connecting a device gives: the address its board is served at here, and what has to end with the app.
pub struct Connected {
    pub url: Url,
    pub tunnel: Option<Child>,
    pub port: Option<u16>,
    pub own: Option<OwnServer>,
}

#[derive(Serialize)]
pub struct Shown {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub place: String,
    pub state: String,
    pub error: String,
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
        name: "This device".into(),
        kind: "local".into(),
        root: default_local_root(),
        host: String::new(),
        user: String::new(),
        key: String::new(),
        ssh: String::new(),
    };
    Config { devices: vec![local], chosen: LOCAL.into() }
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
        if device.kind == "ssh" {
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
        return Err("This device cannot be removed".into());
    }
    Ok(())
}

pub fn label(device: &Device) -> String {
    if !device.name.trim().is_empty() {
        return device.name.clone();
    }
    if device.kind == "ssh" {
        return device.host.clone();
    }
    "This device".into()
}

pub fn place(device: &Device) -> String {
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

fn quote(text: &str) -> String {
    format!("'{}'", text.replace('\'', "'\\''"))
}

fn remote_path(path: &str) -> String {
    if path == "~" {
        return "~".into();
    }
    if let Some(rest) = path.strip_prefix("~/") {
        return format!("~/{}", quote(rest));
    }
    quote(path)
}

fn ssh_program(device: &Device) -> String {
    if device.ssh.trim().is_empty() {
        return "ssh".into();
    }
    expand(device.ssh.trim()).to_string_lossy().to_string()
}

fn ssh_base(device: &Device) -> Result<Command, String> {
    let mut command = Command::new(ssh_program(device));
    windowless(&mut command);
    command.args(["-F", "none", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=3"]);
    if !device.key.trim().is_empty() {
        let key = expand(device.key.trim());
        if !key.exists() {
            return Err(format!("No key file at {}", key.display()));
        }
        command.arg("-i").arg(key).args(["-o", "IdentitiesOnly=yes"]);
    }
    command.stdin(Stdio::null());
    Ok(command)
}

fn served_port(stdout: &str) -> Option<u16> {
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

fn start_local(app: &Path, device: &Device) -> Result<Connected, String> {
    let root = expand(device.root.trim());
    let root_text = root.to_string_lossy().to_string();
    if !root.join("canvae.json").exists() && !root.join("tabula.json").exists() {
        canvae(app, &["init", &root_text, "--title", "canvae"])?;
    }
    let stdout = canvae(app, &["serve", &root_text])?;
    let port = served_port(&stdout).ok_or_else(|| format!("canvae serve printed no address:\n{stdout}"))?;
    let url = Url::parse(&format!("http://127.0.0.1:{port}/")).map_err(|e| e.to_string())?;
    let own = started_pid(&stdout).map(|pid| OwnServer { app: app.to_path_buf(), root: root_text, pid });
    Ok(Connected { url, tunnel: None, port: None, own })
}

pub fn free_port() -> Result<u16, String> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| format!("no free port here: {e}"))?;
    listener.local_addr().map(|a| a.port()).map_err(|e| e.to_string())
}

/// Starts (or finds) `canvae serve <root>` on the host, then forwards `port` here to it. Returns the forward's ssh process, whose stdin the app holds open: when the app ends in any way, the remote `cat` reads end of file and the forward closes with it.
fn start_ssh(device: &Device, port: u16) -> Result<Child, String> {
    let target = format!("{}@{}", device.user.trim(), device.host.trim());
    let serve = format!("canvae serve {}", remote_path(&remote_root(device)));
    let output = ssh_base(device)?
        .arg(&target)
        .arg(format!("bash -lc {}", quote(&serve)))
        .output()
        .map_err(|e| format!("cannot run ssh ({}): {e}", ssh_program(device)))?;
    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).to_string();
    if !output.status.success() {
        return Err(format!("{}{}", stderr.trim(), if stdout.trim().is_empty() { String::new() } else { format!("\n{}", stdout.trim()) }));
    }
    let remote = served_port(&stdout).ok_or_else(|| format!("canvae serve on {} printed no address:\n{stdout}{stderr}", device.host))?;
    let mut tunnel = ssh_base(device)?
        .args(["-T", "-o", "ExitOnForwardFailure=yes", "-L"])
        .arg(format!("{port}:127.0.0.1:{remote}"))
        .arg(&target)
        .arg("cat > /dev/null")
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("cannot run ssh ({}): {e}", ssh_program(device)))?;
    let started = Instant::now();
    while started.elapsed() < Duration::from_secs(20) {
        if let Ok(Some(_)) = tunnel.try_wait() {
            let mut said = String::new();
            if let Some(mut err) = tunnel.stderr.take() {
                let _ = err.read_to_string(&mut said);
            }
            return Err(format!("the ssh forward closed: {}", said.trim()));
        }
        if TcpStream::connect_timeout(&format!("127.0.0.1:{port}").parse().unwrap(), Duration::from_millis(300)).is_ok() {
            return Ok(tunnel);
        }
        std::thread::sleep(Duration::from_millis(200));
    }
    let _ = tunnel.kill();
    let _ = tunnel.wait();
    Err(format!("the ssh forward to {} did not open within 20 s", device.host))
}

pub fn connect(app: &Path, device: &Device, port: Option<u16>) -> Result<Connected, String> {
    if device.kind != "ssh" {
        return start_local(app, device);
    }
    let port = match port {
        Some(port) => port,
        None => free_port()?,
    };
    let tunnel = start_ssh(device, port)?;
    let url = Url::parse(&format!("http://127.0.0.1:{port}/")).map_err(|e| e.to_string())?;
    Ok(Connected { url, tunnel: Some(tunnel), port: Some(port), own: None })
}

/// Ends what the app keeps for a device: its forward, and its server here if the app started it and it is still that one.
pub fn stop(live: &mut Live) {
    if let Some(mut tunnel) = live.tunnel.take() {
        let _ = tunnel.kill();
        let _ = tunnel.wait();
    }
    if let Some(own) = live.own.take() {
        let _ = canvae(&own.app, &["stop", &own.root, "--pid", &own.pid.to_string()]);
    }
}

/// Marks an ssh device whose forward has ended as not connected.
pub fn refresh(lives: &mut HashMap<String, Live>) {
    for live in lives.values_mut() {
        let ended = match live.tunnel.as_mut() {
            Some(tunnel) => matches!(tunnel.try_wait(), Ok(Some(_))),
            None => false,
        };
        if ended {
            let mut said = String::new();
            if let Some(tunnel) = live.tunnel.as_mut() {
                if let Some(mut err) = tunnel.stderr.take() {
                    let _ = err.read_to_string(&mut said);
                }
            }
            live.tunnel = None;
            live.state = "failed".into();
            live.error = format!("the ssh forward closed{}", if said.trim().is_empty() { String::new() } else { format!(": {}", said.trim()) });
        }
    }
}

#[derive(Serialize)]
pub struct HostKey {
    pub kind: String,
    pub fingerprint: String,
    pub line: String,
}

fn plain_host(host: &str) -> Result<String, String> {
    let host = host.trim();
    if host.is_empty() || host.starts_with('-') || !host.chars().all(|c| c.is_ascii_alphanumeric() || ".-_:[]".contains(c)) {
        return Err(format!("{host} is not a host name"));
    }
    Ok(host.to_string())
}

fn known_hosts() -> PathBuf {
    home().join(".ssh").join("known_hosts")
}

pub fn host_key_known(host: &str) -> Result<bool, String> {
    let host = plain_host(host)?;
    let output = windowless(&mut Command::new("ssh-keygen")).arg("-F").arg(&host).arg("-f").arg(known_hosts()).stdin(Stdio::null()).output().map_err(|e| e.to_string())?;
    Ok(output.status.success() && !output.stdout.is_empty())
}

pub fn host_key_scan(host: &str) -> Result<Vec<HostKey>, String> {
    let host = plain_host(host)?;
    let output = windowless(&mut Command::new("ssh-keyscan")).args(["-T", "8"]).arg(&host).stdin(Stdio::null()).output().map_err(|e| format!("cannot run ssh-keyscan: {e}"))?;
    let mut keys = Vec::new();
    for line in String::from_utf8_lossy(&output.stdout).lines() {
        if line.starts_with('#') || line.trim().is_empty() {
            continue;
        }
        let mut child = windowless(&mut Command::new("ssh-keygen")).args(["-lf", "-"]).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().map_err(|e| e.to_string())?;
        if let Some(mut input) = child.stdin.take() {
            use std::io::Write;
            let _ = writeln!(input, "{line}");
        }
        let printed = child.wait_with_output().map_err(|e| e.to_string())?;
        let words: Vec<String> = String::from_utf8_lossy(&printed.stdout).split_whitespace().map(String::from).collect();
        let fingerprint = words.get(1).cloned().unwrap_or_default();
        let kind = words.last().cloned().unwrap_or_default().trim_matches(|c| c == '(' || c == ')').to_string();
        keys.push(HostKey { kind, fingerprint, line: line.to_string() });
    }
    if keys.is_empty() {
        return Err(format!("{host} gave no host key: {}", String::from_utf8_lossy(&output.stderr).trim()));
    }
    Ok(keys)
}

/// Adds exactly the lines a scan of this host returned, after the user has seen their fingerprints.
pub fn host_key_trust(host: &str, lines: &[String]) -> Result<(), String> {
    let host = plain_host(host)?;
    let scanned = host_key_scan(&host)?;
    let file = known_hosts();
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let mut text = std::fs::read_to_string(&file).unwrap_or_default();
    if !text.is_empty() && !text.ends_with('\n') {
        text.push('\n');
    }
    for line in lines {
        if !scanned.iter().any(|k| &k.line == line) {
            return Err("the host's keys changed since they were shown; fetch them again".into());
        }
        text.push_str(line);
        text.push('\n');
    }
    std::fs::write(&file, text).map_err(|e| format!("cannot write {}: {e}", file.display()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_home_folder_stays_unquoted_for_the_remote_shell() {
        assert_eq!(remote_path("~/tabula-boards"), "~/'tabula-boards'");
        assert_eq!(remote_path("/data/my boards"), "'/data/my boards'");
        assert_eq!(quote("canvae serve ~/'a'"), "'canvae serve ~/'\\''a'\\'''");
    }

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

    #[test]
    fn only_a_host_name_reaches_ssh_keyscan() {
        assert!(plain_host("192.0.2.10").is_ok());
        assert!(plain_host("-oProxyCommand=x").is_err());
        assert!(plain_host("a b").is_err());
    }
}
