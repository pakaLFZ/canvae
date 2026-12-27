//! The app's command for an agent, with nothing to install: a small launcher that runs the program inside the app. The same file is in canvae, folio, narro and paperbank.
//!
//! It is written when the app opens and renewed when the app has moved: on a Mac as ~/.local/bin/<app>, on Windows as <app>.cmd (and <app>, for Git Bash) in %LOCALAPPDATA%\Microsoft\WindowsApps, which is on every user's PATH. PATH itself is never changed. A launcher says at its top which app made it; a file or link that does not is somebody else's and stays as it is. Where another command has the name, there or anywhere on the PATH (an older folio from pip), or the app stands in a place that does not last (a disk image, a download not moved yet), nothing is written there: the launcher stays in the app's own folder, and the line for the agent has its full path.

use std::fs::{self, OpenOptions};
use std::io::{self, ErrorKind, Write};
use std::path::{Path, PathBuf};
#[cfg(not(windows))]
use std::process::{Command, Stdio};
use std::sync::Mutex;

pub struct Door {
    pub app: &'static str,
    /// The program and what comes before the agent's own words.
    pub run: Vec<PathBuf>,
    /// Settings the program needs, unless the agent has set its own.
    pub env: Vec<(&'static str, PathBuf)>,
    /// The app's own folder.
    pub kept: PathBuf,
}

/// The launcher, once it is written.
static LAUNCHER: Mutex<Option<PathBuf>> = Mutex::new(None);

/// Writes the launcher in the background: asking the login shell may take a moment.
pub fn open(door: Door) {
    std::thread::spawn(move || {
        let mut launcher = LAUNCHER.lock().unwrap();
        let Some(shared) = shared() else { return };
        match write_launcher(&door, &shared, taken(door.app).as_deref()) {
            Ok(path) => *launcher = Some(path),
            Err(reason) => eprintln!("no {} command for agents: {reason}", door.app),
        }
    });
}

/// What the user gives an agent: the command's name when a shell finds this launcher by it, else its full path.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn line(app: &str) -> Option<String> {
    let launcher = LAUNCHER.lock().unwrap().clone()?;
    if named(app).is_some_and(|found| found == launcher) {
        return Some(format!("Use {app}: run `{app} skill` first."));
    }
    let path = launcher.display();
    Some(format!("Use {app}: run `\"{path}\" skill` first. Where its guide says `{app}`, use \"{path}\"."))
}

/// Puts the line on the clipboard, or says that the command is not there yet.
#[cfg(target_os = "macos")]
pub fn copy(app: &str) {
    let Some(line) = line(app) else {
        let words = format!("display alert \"The {app} command is not ready yet\" message \"It comes once {app} is set up on this Mac.\"");
        let _ = Command::new("/usr/bin/osascript").args(["-e", &words]).status();
        return;
    };
    if let Ok(mut board) = Command::new("/usr/bin/pbcopy").env("LC_CTYPE", "UTF-8").stdin(Stdio::piped()).spawn() {
        let _ = board.stdin.take().map(|mut input| input.write_all(line.as_bytes()));
        let _ = board.wait();
    }
}

fn shared() -> Option<PathBuf> {
    if cfg!(windows) {
        return std::env::var_os("LOCALAPPDATA").map(|data| PathBuf::from(data).join("Microsoft").join("WindowsApps"));
    }
    std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".local/bin"))
}

/// The command that has this name now, also one whose folder only an interactive shell has on its PATH (~/.zshrc).
fn taken(app: &str) -> Option<PathBuf> {
    named(app).or_else(|| if cfg!(windows) { None } else { asked(app, "-il") })
}

/// The command a login shell runs for this name, if there is one.
#[cfg(not(windows))]
fn named(app: &str) -> Option<PathBuf> {
    asked(app, "-l")
}

#[cfg(windows)]
fn asked(_: &str, _: &str) -> Option<PathBuf> {
    None
}

#[cfg(not(windows))]
fn asked(app: &str, kind: &str) -> Option<PathBuf> {
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    let output = Command::new(shell).args([kind, "-c", &format!("command -v {app}")]).stdin(Stdio::null()).output().ok()?;
    let said = String::from_utf8_lossy(&output.stdout).to_string();
    said.lines().last().filter(|last| output.status.success() && !last.is_empty()).map(PathBuf::from)
}

#[cfg(windows)]
fn named(app: &str) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    for folder in std::env::split_paths(&path) {
        for end in ["com", "exe", "bat", "cmd"] {
            let file = folder.join(format!("{app}.{end}"));
            if file.is_file() {
                return Some(file);
            }
        }
    }
    None
}

/// Writes the launcher into `shared` when the name is free there and in the user's shell (`named`), else into the app's own folder. Returns its path.
fn write_launcher(door: &Door, shared: &Path, named: Option<&Path>) -> io::Result<PathBuf> {
    for part in &door.run {
        if !part.exists() || is_ours(part, door.app) {
            return Err(io::Error::new(ErrorKind::NotFound, format!("{} is not its program", part.display())));
        }
    }
    let name = if cfg!(windows) { format!("{}.cmd", door.app) } else { door.app.to_string() };
    let place = shared.join(&name);
    let free = named.is_none_or(|found| is_ours(found, door.app));
    if lasts(&door.run[0]) && (free || is_ours(&place, door.app)) && write_both(door, &place).is_ok() {
        return Ok(place);
    }
    let place = door.kept.join(&name);
    write_both(door, &place)?;
    Ok(place)
}

fn lasts(program: &Path) -> bool {
    let path = program.to_string_lossy();
    !path.contains("/AppTranslocation/") && !path.starts_with("/Volumes/")
}

fn write_both(door: &Door, place: &Path) -> io::Result<()> {
    if !cfg!(windows) {
        return write(place, &sh(door), door.app);
    }
    write(place, &cmd(door, |name| std::env::var(name).ok()), door.app)?;
    let _ = write(&place.with_extension(""), &sh(door), door.app);
    Ok(())
}

/// Only a plain file that says so at its top is one of ours.
fn is_ours(path: &Path, app: &str) -> bool {
    let plain = fs::symlink_metadata(path).is_ok_and(|found| found.is_file() && found.len() < 1 << 16);
    let text = if plain { fs::read(path).unwrap_or_default() } else { Vec::new() };
    String::from_utf8_lossy(&text).lines().take(2).any(|line| line.ends_with(&mark(app)))
}

fn mark(app: &str) -> String {
    format!("made by {app}, which renews this when it opens")
}

fn write(place: &Path, text: &str, app: &str) -> io::Result<()> {
    let folder = place.parent().unwrap_or(place);
    fs::create_dir_all(folder)?;
    if !is_ours(place, app) {
        // Fails when anything has this name, a broken link too.
        let mut file = OpenOptions::new().write(true).create_new(true).open(place)?;
        file.write_all(text.as_bytes())?;
        return executable(place);
    }
    if fs::read(place)? == text.as_bytes() {
        return executable(place);
    }
    let part = folder.join(format!(".{app}-{}.part", std::process::id()));
    fs::write(&part, text).and_then(|_| executable(&part)).and_then(|_| fs::rename(&part, place)).inspect_err(|_| drop(fs::remove_file(&part)))
}

#[cfg(unix)]
fn executable(path: &Path) -> io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(path, fs::Permissions::from_mode(0o755))
}

#[cfg(not(unix))]
fn executable(_: &Path) -> io::Result<()> {
    Ok(())
}

/// The path without the \\?\ that Tauri writes before one of Windows, from which some programs start nothing.
fn plain(path: &Path) -> String {
    let text = path.to_string_lossy();
    text.strip_prefix(r"\\?\").filter(|rest| !rest.starts_with("UNC")).unwrap_or(&text).to_string()
}

fn sh(door: &Door) -> String {
    let quoted = |path: &Path| format!("'{}'", plain(path).replace('\'', r"'\''"));
    let mut text = format!("#!/bin/sh\n# {}\n", mark(door.app));
    for (name, value) in &door.env {
        text += &format!("[ -n \"${name}\" ] || {name}={}\nexport {name}\n", quoted(value));
    }
    text += "exec";
    for part in &door.run {
        text += &format!(" {}", quoted(part));
    }
    text + " \"$@\"\n"
}

/// A batch file is read in the console's old code page, so a user's folder is written as its variable, and what is still not plain ASCII needs UTF-8 switched on.
fn cmd(door: &Door, variable: impl Fn(&str) -> Option<String>) -> String {
    let written = |path: &Path| {
        let path = plain(path);
        for name in ["LOCALAPPDATA", "APPDATA", "USERPROFILE"] {
            if let Some(rest) = variable(name).and_then(|folder| path.strip_prefix(&format!("{folder}\\")).map(str::to_string)) {
                return format!("%{name}%\\{}", rest.replace('%', "%%"));
            }
        }
        path.replace('%', "%%")
    };
    let mut body = String::new();
    for (name, value) in &door.env {
        body += &format!("if not defined {name} set \"{name}={}\"\r\n", written(value));
    }
    for part in &door.run {
        body += &format!("\"{}\" ", written(part));
    }
    let page = if body.is_ascii() { "" } else { "chcp 65001 >nul\r\n" };
    format!("@rem {}\r\n@echo off\r\nsetlocal\r\n{page}{body}%*\r\n", mark(door.app))
}

#[cfg(test)]
#[path = "agent_door_tests.rs"]
mod tests;
