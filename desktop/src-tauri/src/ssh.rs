//! One ssh connection to a host: canvae is looked for, set up, started and forwarded over it. On macOS and Linux everything shares that one connection (ControlMaster); OpenSSH for Windows cannot share, so there each command connects anew. Every run is `ssh -F none` with the host's options, so the user's own forwards never collide with the app's, and BatchMode, so nothing waits for an answer nobody sees.

use crate::devices::{expand, home, windowless, Device};
use crate::ssh_hosts::{self, Resolved};
use crate::under_way::{Held, UnderWay};
use serde::Serialize;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Output, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

/// How to reach a device: worked out anew at each connect, so a change in the ssh settings counts at once.
pub struct Route {
    program: String,
    options: Vec<String>,
    host: Resolved,
}

#[derive(Clone, Serialize)]
pub struct HostKey {
    pub host: String,
    pub kind: String,
    pub fingerprint: String,
    pub line: String,
}

/// The ssh settings the app lists hosts from; CANVAE_SSH_CONFIG names another file, for tests.
fn other_config() -> Option<PathBuf> {
    std::env::var_os("CANVAE_SSH_CONFIG").map(PathBuf::from)
}

/// The host names of the user's ssh settings. Reads files and contacts nothing.
pub fn found() -> Vec<String> {
    other_config().or_else(ssh_hosts::config_file).map(|file| ssh_hosts::list(&file)).unwrap_or_default()
}

pub fn route(device: &Device) -> Result<Route, String> {
    let program = if device.ssh.trim().is_empty() { "ssh".to_string() } else { expand(device.ssh.trim()).to_string_lossy().to_string() };
    if !device.alias.is_empty() {
        let host = ssh_hosts::resolve("ssh", &device.alias, other_config().as_deref())?;
        return Ok(Route::to(program, host));
    }
    let name = device.host.trim().to_string();
    let mut host = Resolved { alias: name.clone(), hostname: name, user: device.user.trim().into(), port: 22, ..Resolved::default() };
    if !device.key.trim().is_empty() {
        let key = expand(device.key.trim());
        if !key.exists() {
            return Err(format!("No key file at {}", key.display()));
        }
        let key = key.to_string_lossy().to_string();
        host.keys.push(key.clone());
        host.extra = vec![("identityfile".into(), key), ("identitiesonly".into(), "yes".into())];
    }
    Ok(Route::to(program, host))
}

impl Route {
    fn to(program: String, host: Resolved) -> Route {
        Route { program, options: ssh_hosts::options(&host), host }
    }

    fn command(&self, first: &[String]) -> Command {
        let mut command = Command::new(&self.program);
        windowless(&mut command);
        command.args(["-F", "none"]).args(first).args(&self.options);
        for option in ["BatchMode=yes", "ConnectTimeout=10", "ServerAliveInterval=5", "ServerAliveCountMax=3", "LogLevel=ERROR"] {
            command.args(["-o", option]);
        }
        command.stdin(Stdio::null());
        command
    }

    /// ssh's refusal, with the one command that helps when the key is locked.
    fn explain(&self, said: &str) -> String {
        let said = said.trim();
        let locked = if said.contains("Permission denied") { ssh_hosts::unlock_command(&self.host) } else { None };
        match locked {
            Some(command) => format!("The key for {} has a passphrase. Run this once in a terminal, then reconnect:\n{command}", self.host.alias),
            None => said.to_string(),
        }
    }

    fn known_hosts(&self) -> PathBuf {
        let named = self.host.extra.iter().find(|(key, _)| key == "userknownhostsfile");
        match named.and_then(|(_, files)| files.split_whitespace().next()) {
            Some(file) => expand(file),
            None => home().join(".ssh").join("known_hosts"),
        }
    }

    fn is_known(&self) -> Result<bool, String> {
        let found = windowless(&mut Command::new("ssh-keygen")).arg("-F").arg(self.host.host_key_name()).arg("-f").arg(self.known_hosts()).stdin(Stdio::null()).output().map_err(|e| format!("cannot run ssh-keygen: {e}"))?;
        Ok(found.status.success() && !found.stdout.is_empty())
    }

    /// The first host on the way whose key is not known: a jump host, or the host itself.
    pub fn unknown(self) -> Result<Route, String> {
        if let Some(jump) = &self.host.jump {
            let before = Route::to(self.program.clone(), (**jump).clone()).unknown()?;
            if !before.is_known()? {
                return Ok(before);
            }
        }
        Ok(self)
    }

    /// The key the host shows now. ssh writes it into an empty file of its own and tries no login, so ports, aliases and jump hosts count as they do for the real connection.
    pub fn host_key(&self, under_way: &UnderWay) -> Result<Vec<HostKey>, String> {
        let file = scratch()?.join("host-key");
        let _ = std::fs::remove_file(&file);
        let mut first = Vec::new();
        for option in [format!("UserKnownHostsFile=\"{}\"", file.display()), "GlobalKnownHostsFile=none".into(), "StrictHostKeyChecking=accept-new".into(), "HashKnownHosts=no".into(), "PreferredAuthentications=none".into()] {
            first.extend(["-o".to_string(), option]);
        }
        let done = under_way.output(self.command(&first).arg(&self.host.alias).arg("true")).map_err(|e| format!("cannot run ssh: {e}"))?;
        let text = std::fs::read_to_string(&file).unwrap_or_default();
        let _ = std::fs::remove_file(&file);
        let mut keys = Vec::new();
        for line in text.lines().filter(|line| !line.trim().is_empty()) {
            let mut child = windowless(&mut Command::new("ssh-keygen")).args(["-lf", "-"]).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().map_err(|e| format!("cannot run ssh-keygen: {e}"))?;
            if let Some(mut input) = child.stdin.take() {
                let _ = writeln!(input, "{line}");
            }
            let printed = child.wait_with_output().map_err(|e| e.to_string())?;
            let said = String::from_utf8_lossy(&printed.stdout).to_string();
            let kind = said.split_whitespace().last().unwrap_or("").trim_matches(|c| c == '(' || c == ')').to_string();
            let fingerprint = said.split_whitespace().nth(1).unwrap_or("").to_string();
            keys.push(HostKey { host: self.host.alias.clone(), kind, fingerprint, line: line.to_string() });
        }
        if keys.is_empty() {
            return Err(format!("{} gave no host key: {}", self.host.alias, String::from_utf8_lossy(&done.stderr).trim()));
        }
        Ok(keys)
    }

    /// Adds the keys whose fingerprints the user has seen; a host that is known already is left as it is.
    pub fn trust(&self, keys: &[HostKey]) -> Result<(), String> {
        let file = self.known_hosts();
        if self.is_known()? {
            return Err(format!("{} already holds a key for {}", file.display(), self.host.host_key_name()));
        }
        if let Some(dir) = file.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        let before = std::fs::read(&file).unwrap_or_default();
        let mut text = String::new();
        if before.last().is_some_and(|byte| *byte != b'\n') {
            text.push('\n');
        }
        for key in keys {
            text.push_str(&key.line);
            text.push('\n');
        }
        let mut out = std::fs::OpenOptions::new().create(true).append(true).open(&file).map_err(|e| format!("cannot open {}: {e}", file.display()))?;
        out.write_all(text.as_bytes()).map_err(|e| format!("cannot write {}: {e}", file.display()))
    }
}

/// What the user can do about a failure of this computer's own ssh, in plain words; the reason itself stays beside it.
pub fn advice(said: &str) -> Option<&'static str> {
    let missing = said.contains("cannot run ssh") && (said.contains("(os error 2)") || said.contains("program not found"));
    if !missing {
        return None;
    }
    Some(if cfg!(windows) { "Windows' OpenSSH client is missing. Add it in Settings, System, Optional features." } else { "The ssh program is missing on this computer. Install OpenSSH, then reconnect." })
}

/// True when trying again by itself makes sense: the network or the host was away. A refused key or an unknown host needs the user.
pub fn passes(said: &str) -> bool {
    ["timed out", "Could not resolve", "unreachable", "No route to host", "Connection refused", "Connection reset", "Connection closed", "closed by remote host", "Broken pipe", "not responding", "the connection was lost", "does not answer"].iter().any(|word| said.contains(word))
}

/// A folder only this user can open, for the connections' sockets.
fn scratch() -> Result<PathBuf, String> {
    let dir = std::env::temp_dir().join(format!("canvae-{}", std::process::id()));
    if !dir.is_dir() {
        std::fs::create_dir(&dir).map_err(|e| format!("cannot make {}: {e}", dir.display()))?;
        #[cfg(unix)]
        std::fs::set_permissions(&dir, std::os::unix::fs::PermissionsExt::from_mode(0o700)).map_err(|e| e.to_string())?;
    }
    Ok(dir)
}

pub fn clean() {
    let _ = std::fs::remove_dir_all(std::env::temp_dir().join(format!("canvae-{}", std::process::id())));
}

fn take_errors(child: &mut Child) -> String {
    let mut said = String::new();
    if let Some(mut err) = child.stderr.take() {
        let _ = err.read_to_string(&mut said);
    }
    said
}

/// The connection to one host. The app holds the standard input of its ssh process open: when the app ends in any way, the `cat` on the host reads end of file and the connection closes with it.
pub struct Link {
    pub route: Route,
    control: Option<PathBuf>,
    child: Option<Held>,
    under_way: Arc<UnderWay>,
}

impl Link {
    pub fn open(route: Route, under_way: &Arc<UnderWay>) -> Result<Link, String> {
        if cfg!(windows) {
            return Ok(Link { route, control: None, child: None, under_way: under_way.clone() });
        }
        static COUNT: AtomicUsize = AtomicUsize::new(0);
        let control = scratch()?.join(COUNT.fetch_add(1, Ordering::Relaxed).to_string());
        let first = ["-o".to_string(), "ControlMaster=yes".into(), "-o".into(), format!("ControlPath={}", control.display())];
        let mut child = hold(under_way, route.command(&first).arg("-T").arg(&route.host.alias).arg("cat > /dev/null"))?;
        let started = Instant::now();
        while !control.exists() {
            if let Ok(Some(_)) = child.child.try_wait() {
                return Err(route.explain(&take_errors(&mut child.child)));
            }
            if started.elapsed() > Duration::from_secs(60) {
                return Err(format!("{} timed out while logging in", route.host.alias));
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        Ok(Link { route, control: Some(control), child: Some(child), under_way: under_way.clone() })
    }

    /// An ssh command for this host over the connection there is; where it is gone, `ProxyCommand=false` keeps ssh from opening a second one.
    fn command(&self) -> Command {
        let Some(control) = &self.control else { return self.route.command(&[]) };
        let mut command = Command::new(&self.route.program);
        command.args(["-F", "none", "-o", "BatchMode=yes", "-o", "LogLevel=ERROR", "-o", "ProxyCommand=false", "-o"]).arg(format!("ControlPath={}", control.display())).stdin(Stdio::null());
        command
    }

    /// Runs a script in the user's login shell on the host, with `input` as its standard input. Returns what it printed.
    pub fn run(&self, script: &str, input: Option<Stdio>) -> Result<String, String> {
        let mut command = self.command();
        command.arg(&self.route.host.alias).arg(format!("bash -lc {}", quote(script)));
        let done = self.under_way.output(command.stdin(input.unwrap_or_else(Stdio::null))).map_err(|e| format!("cannot run ssh: {e}"))?;
        let Output { status, stdout, stderr } = done;
        let stdout = String::from_utf8_lossy(&stdout).to_string();
        if status.success() {
            return Ok(stdout);
        }
        Err(self.route.explain(&format!("{}\n{}", String::from_utf8_lossy(&stderr).trim(), stdout.trim())))
    }

    /// Forwards `port` here to `remote` on the host.
    pub fn forward(&mut self, port: u16, remote: u16) -> Result<(), String> {
        let between = format!("{port}:127.0.0.1:{remote}");
        if self.control.is_some() {
            let done = self.under_way.output(self.command().args(["-O", "forward", "-L", &between]).arg(&self.route.host.alias)).map_err(|e| format!("cannot run ssh: {e}"))?;
            if !done.status.success() {
                return Err(format!("the ssh forward did not open: {}", String::from_utf8_lossy(&done.stderr).trim()));
            }
            return Ok(());
        }
        let mut child = hold(&self.under_way, self.route.command(&[]).args(["-T", "-o", "ExitOnForwardFailure=yes", "-L", &between]).arg(&self.route.host.alias).arg("cat > /dev/null"))?;
        let started = Instant::now();
        while TcpStream::connect_timeout(&([127, 0, 0, 1], port).into(), Duration::from_millis(300)).is_err() {
            if let Ok(Some(_)) = child.child.try_wait() {
                return Err(self.route.explain(&take_errors(&mut child.child)));
            }
            if started.elapsed() > Duration::from_secs(20) {
                return Err(format!("the ssh forward to {} timed out", self.route.host.alias));
            }
            std::thread::sleep(Duration::from_millis(200));
        }
        self.child = Some(child);
        Ok(())
    }

    /// What ssh said when the connection has ended; None while it lives.
    pub fn ended(&mut self) -> Option<String> {
        let child = &mut self.child.as_mut()?.child;
        match child.try_wait() {
            Ok(Some(_)) => Some(take_errors(child).trim().to_string()),
            _ => None,
        }
    }
}

impl Drop for Link {
    fn drop(&mut self) {
        self.child = None;
        if let Some(control) = &self.control {
            let _ = std::fs::remove_file(control);
        }
    }
}

fn hold(under_way: &Arc<UnderWay>, command: &mut Command) -> Result<Held, String> {
    under_way.hold(command.stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::piped())).map_err(|e| format!("cannot run ssh: {e}"))
}

pub fn quote(text: &str) -> String {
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

/// What the start on a host came to.
#[derive(Debug, PartialEq)]
pub enum Started {
    /// The port there, and the folder of the workspace.
    Served(u16, Option<String>),
    /// No copy of the app's there as new as the app; whether the host has an older canvae, and what kind of system it is (`uname -s -m`, and `musl` where that is its C library).
    Wanting { older: bool, system: String },
}

/// Starts the app's own copy on the host (~/.canvae/app/<version>, the newest, never older than the app): it opens the workspace that has boards and takes the place of an older server (`canvae serve --find --take-over`). With `older_too`, for a host where the app could not put its copy, whatever canvae is there serves as it is.
fn start_script(want: &str, root: &str, older_too: bool) -> String {
    let script = r#"
want=@WANT@; app=~/.canvae/app; set -- @ROOT@
newer() { [ "$(printf '%s\n' "$1" "$2" | sort -V | tail -n 1)" = "$1" ]; }
system="$(uname -s) $(uname -m)"; ls /lib/ld-musl-* >/dev/null 2>&1 && system="$system musl"
have=$(ls "$app" 2>/dev/null | sort -V | tail -n 1)
if [ -n "$have" ] && newer "$have" "$want"; then exec "$app/$have/canvae" serve --find --take-over "$@"; fi
if [ -n "$have" ]; then canvae="$app/$have/canvae"; else canvae=$(command -v canvae); fi
if [ @OLDER@ = no ] || [ -z "$canvae" ]; then echo "canvae-wanting $([ -n "$canvae" ] && echo older || echo none) $system"; exit 0; fi
root="${1:-$HOME/canvae-boards}"
[ -e "$root/canvae.json" ] || [ -e "$root/tabula.json" ] || [ -e "$root/board.json" ] || "$canvae" init "$root" --title canvae
exec "$canvae" serve "$root"
"#;
    script.replace("@WANT@", &quote(want)).replace("@ROOT@", &if root.is_empty() { String::new() } else { remote_path(root) }).replace("@OLDER@", if older_too { "yes" } else { "no" })
}

fn read_start(said: &str) -> Option<Started> {
    for line in said.lines() {
        if let Some((which, system)) = line.strip_prefix("canvae-wanting ").and_then(|rest| rest.split_once(' ')) {
            return Some(Started::Wanting { older: which == "older", system: system.trim().into() });
        }
    }
    crate::devices::served_port(said).map(|port| Started::Served(port, served_root(said)))
}

/// The folder in the line that names the server's address: "canvae serving <folder> on http…", "already serving …" or "<folder> moved from canvae …".
fn served_root(said: &str) -> Option<String> {
    let line = said.lines().find(|line| line.contains(" on http://"))?;
    let named = line.strip_prefix("canvae serving ").or(line.strip_prefix("already serving "));
    let folder = named.and_then(|rest| rest.split(" on http://").next()).or(line.split(" moved from canvae ").next())?;
    folder.starts_with('/').then(|| folder.to_string())
}

pub fn start(link: &Link, want: &str, root: &str, older_too: bool) -> Result<Started, String> {
    let said = link.run(&start_script(want, root, older_too), None)?;
    read_start(&said).ok_or_else(|| format!("canvae on {} printed no address:\n{said}", link.route.host.alias))
}

/// The npm package bun's makers publish for a system, by its `uname`, and what bun calls the system.
fn bun_for(system: &str) -> Option<(&'static str, [&'static str; 3])> {
    match system {
        "Linux x86_64" => Some(("bun-linux-x64-baseline", ["linux", "x64", "glibc"])),
        "Linux x86_64 musl" => Some(("bun-linux-x64-musl-baseline", ["linux", "x64", "musl"])),
        "Linux aarch64" => Some(("bun-linux-aarch64", ["linux", "arm64", "glibc"])),
        "Linux aarch64 musl" => Some(("bun-linux-aarch64-musl", ["linux", "arm64", "musl"])),
        "Darwin arm64" => Some(("bun-darwin-aarch64", ["darwin", "arm64", "glibc"])),
        "Darwin x86_64" => Some(("bun-darwin-x64-baseline", ["darwin", "x64", "glibc"])),
        _ => None,
    }
}

const FILES: [&str; 6] = ["src", "web", "skill", "package.json", "bun.lock", "LICENSE"];

const FETCH: &str = r#"
set -e -o pipefail; cd ~/.canvae/app/.new
get() { if command -v curl >/dev/null; then curl -fsSL --connect-timeout 15 --max-time 900 "$1"; else wget -qO- -T 15 -t 1 "$1"; fi; }
get @URL@ | tar -xzf -
mv package/bin/bun bun; rm -rf package
BUN_INSTALL_CACHE_DIR="$PWD/.cache" ./bun install --production --frozen-lockfile >&2; rm -rf .cache
"#;

const FINISH: &str = r#"
set -e; app=~/.canvae/app; cd "$app/.new"
cat > canvae <<'END'
#!/usr/bin/env bash
here="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
exec "$here/bun" "$here/src/cli/main.ts" "$@"
END
chmod +x canvae bun; ./canvae --help >/dev/null
cd "$app"; rm -rf @WANT@; mv .new @WANT@
for old in */; do [ "$old" = @WANT@/ ] || ps ax -o args= | grep -F "/.canvae/app/$old" | grep -vq grep || rm -rf "$old"; done
mkdir -p ~/.local/bin; mine=$(readlink ~/.local/bin/canvae || true)
if [ ! -e ~/.local/bin/canvae ] || [ "${mine#*/.canvae/app/}" != "$mine" ]; then ln -sfn "$app/"@WANT@/canvae ~/.local/bin/canvae; fi
"#;

/// Puts this app's canvae into ~/.canvae/app/<version> on the host, beside what is there, which stays as it is: its files go over the connection, bun and the packages come from the npm registry, fetched on the host, or here when the host has no internet.
pub fn set_up(link: &Link, app: &Path, want: &str, system: &str, step: &dyn Fn(&str)) -> Result<(), String> {
    let host = &link.route.host.alias;
    let (package, names) = bun_for(system).ok_or_else(|| format!("canvae has no version for {host} ({system})"))?;
    let bun = app.join(if cfg!(windows) { "bun.exe" } else { "bun" });
    let version = windowless(&mut Command::new(&bun)).arg("--version").output().map_err(|e| format!("cannot run {}: {e}", bun.display()))?;
    let version = String::from_utf8_lossy(&version.stdout).trim().to_string();
    let url = format!("https://registry.npmjs.org/@oven/{package}/-/{package}-{version}.tgz");
    step(&format!("Copying canvae to {host}"));
    send(link, app, &FILES, "rm -rf ~/.canvae/app/.new && mkdir -p ~/.canvae/app/.new && tar -xzf - -C ~/.canvae/app/.new")?;
    step(&format!("Fetching what it needs on {host}"));
    if let Err(there) = link.run(&FETCH.replace("@URL@", &quote(&url)), None) {
        step(&format!("{host} has no internet, fetching here"));
        let here = scratch()?.join("fetch");
        let _ = std::fs::remove_dir_all(&here);
        let fetched = fetch_here(&link.under_way, app, &bun, &here, &url, &names).and_then(|_| {
            step(&format!("Copying it to {host}"));
            send(link, &here, &["bun", "node_modules"], "cd ~/.canvae/app/.new && rm -rf node_modules package bun .cache && tar -xzf -")
        });
        let _ = std::fs::remove_dir_all(&here);
        fetched.map_err(|here| format!("bun could not be fetched on {host}:\n{there}\nnor on this computer:\n{here}"))?;
    }
    step("Finishing");
    link.run(&FINISH.replace("@WANT@", &quote(want)), None).map(|_| ())
}

fn done(under_way: &UnderWay, command: &mut Command) -> Result<(), String> {
    let output = under_way.output(windowless(command).stdin(Stdio::null())).map_err(|e| format!("cannot run {}: {e}", command.get_program().to_string_lossy()))?;
    if output.status.success() { Ok(()) } else { Err(String::from_utf8_lossy(&output.stderr).trim().to_string()) }
}

fn fetch_here(under_way: &UnderWay, app: &Path, bun: &Path, here: &Path, url: &str, names: &[&str; 3]) -> Result<(), String> {
    std::fs::create_dir_all(here).map_err(|e| e.to_string())?;
    for file in ["package.json", "bun.lock"] {
        std::fs::copy(app.join(file), here.join(file)).map_err(|e| e.to_string())?;
    }
    done(under_way, Command::new("curl").args(["-fsSL", "--connect-timeout", "15", "--max-time", "900", "-o", "bun.tgz", url]).current_dir(here))?;
    done(under_way, Command::new("tar").args(["-xzf", "bun.tgz"]).current_dir(here))?;
    std::fs::rename(here.join("package").join("bin").join("bun"), here.join("bun")).map_err(|e| e.to_string())?;
    let [os, cpu, libc] = names;
    done(under_way, Command::new(bun).args(["install", "--production", "--frozen-lockfile"]).args([format!("--os={os}"), format!("--cpu={cpu}"), format!("--libc={libc}")]).current_dir(here))
}

/// Packs files of `from` and unpacks them on the host with `script`.
fn send(link: &Link, from: &Path, files: &[&str], script: &str) -> Result<(), String> {
    let mut tar = windowless(&mut Command::new("tar"))
        .args(["-czf", "-"])
        .args(files)
        .current_dir(from)
        .env("COPYFILE_DISABLE", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("cannot run tar: {e}"))?;
    let packed = tar.stdout.take().ok_or("tar gave no output")?;
    let sent = link.run(script, Some(packed.into()));
    let packed = tar.wait().map_err(|e| e.to_string())?;
    sent?;
    if packed.success() { Ok(()) } else { Err(format!("tar could not pack {}", from.display())) }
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
    fn only_a_network_that_was_away_is_tried_again() {
        assert!(passes("ssh: connect to host lab port 22: Operation timed out"));
        assert!(passes("ssh: Could not resolve hostname lab: nodename nor servname provided"));
        assert!(!passes("me@lab: Permission denied (publickey)."));
        assert!(!passes("Host key verification failed."));
    }

    #[test]
    fn a_missing_ssh_comes_with_what_to_do() {
        let mut device = crate::devices::from_settings("lab", "");
        device.host = "192.0.2.1".into();
        device.user = "me".into();
        device.ssh = "/no/such/ssh".into();
        let said = Link::open(route(&device).unwrap(), &Arc::default()).and_then(|link| link.run("true", None)).err().unwrap();
        assert!(advice(&said).is_some(), "{said}");
        assert!(!passes(&said));
        assert!(advice("cannot run ssh: program not found").is_some());
        assert!(advice("me@lab: Permission denied (publickey).").is_none());
    }

    #[cfg(unix)]
    #[test]
    fn closing_ends_a_connection_under_way_at_once() {
        use std::os::unix::fs::PermissionsExt;
        let ssh = std::env::temp_dir().join(format!("canvae-slow-ssh-{}", std::process::id()));
        std::fs::write(&ssh, "#!/bin/bash\nexec sleep 30\n").unwrap();
        std::fs::set_permissions(&ssh, std::fs::Permissions::from_mode(0o755)).unwrap();
        let mut device = crate::devices::from_settings("lab", "");
        device.host = "192.0.2.1".into();
        device.user = "me".into();
        device.ssh = ssh.to_string_lossy().to_string();
        let under_way = Arc::new(UnderWay::default());
        let theirs = under_way.clone();
        let connecting = std::thread::spawn(move || Link::open(route(&device).unwrap(), &theirs).err());
        std::thread::sleep(Duration::from_millis(500));
        let closing = Instant::now();
        under_way.close(Duration::from_secs(5));
        assert!(connecting.join().unwrap().is_some());
        assert!(closing.elapsed() < Duration::from_secs(2));
        let _ = std::fs::remove_file(&ssh);
    }

    #[test]
    fn the_answer_of_the_start_is_read_past_the_login_shell() {
        assert_eq!(read_start("Welcome\ncanvae-wanting none Linux x86_64\n"), Some(Started::Wanting { older: false, system: "Linux x86_64".into() }));
        assert_eq!(read_start("canvae-wanting older Linux x86_64 musl\n"), Some(Started::Wanting { older: true, system: "Linux x86_64 musl".into() }));
        assert_eq!(read_start("already serving /b on http://127.0.0.1:4321/\n"), Some(Started::Served(4321, Some("/b".into()))));
        assert_eq!(read_start("stopped the server (pid 7)\n/my boards moved from canvae 0.1.0 to 0.2.1 on http://127.0.0.1:4321/\n"), Some(Started::Served(4321, Some("/my boards".into()))));
        assert_eq!(read_start("motd\n"), None);
    }

    /// Runs the start script here, in a home of its own holding the given files, with stand-ins for canvae.
    #[cfg(unix)]
    fn started(name: &str, copies: &[&str], older_too: bool) -> String {
        use std::os::unix::fs::PermissionsExt;
        let home = std::env::temp_dir().join(format!("canvae-start-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        std::fs::create_dir_all(&home).unwrap();
        for version in copies {
            let dir = home.join(".canvae/app").join(version);
            std::fs::create_dir_all(&dir).unwrap();
            std::fs::write(dir.join("canvae"), format!("#!/bin/bash\necho \"{version} $*\"\n")).unwrap();
            std::fs::set_permissions(dir.join("canvae"), std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let done = Command::new("bash").arg("-c").arg(start_script("0.10.0", "~/boards", older_too)).env("HOME", &home).env("PATH", "/usr/bin:/bin").output().unwrap();
        let _ = std::fs::remove_dir_all(&home);
        String::from_utf8_lossy(&done.stdout).to_string()
    }

    #[cfg(unix)]
    #[test]
    fn a_copy_as_new_as_the_app_is_started_and_an_older_one_is_not() {
        assert!(started("none", &[], false).starts_with("canvae-wanting none "));
        assert!(started("old", &["0.9.0"], false).starts_with("canvae-wanting older "));
        assert!(started("nothing", &[], true).starts_with("canvae-wanting none "));
        let served = |name: &str, copies: &[&str]| started(name, copies, false).split(" /").next().unwrap().to_string();
        assert_eq!(served("same", &["0.9.0", "0.10.0"]), "0.10.0 serve --find --take-over");
        assert_eq!(served("newer", &["0.11.0"]), "0.11.0 serve --find --take-over");
        let older = started("older", &["0.9.0"], true);
        assert!(older.starts_with("0.9.0 init ") && older.contains("\n0.9.0 serve "), "{older}");
    }
}
