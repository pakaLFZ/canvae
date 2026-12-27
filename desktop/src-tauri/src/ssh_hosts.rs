//! The hosts of the user's ssh settings: `list` reads their names from the files and contacts nothing, `resolve` asks `ssh -G` what the settings say for one of them, and `options` gives that back as arguments for an ssh run with `-F none`. Forwards, remote commands and terminal settings are never carried over. Std only and the same file in every app that has ssh devices; keys are known by their path alone.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

const CARRIED: [&str; 22] = [
    "identityfile", "certificatefile", "identitiesonly", "identityagent", "pkcs11provider", "securitykeyprovider", "hostkeyalias", "userknownhostsfile", "globalknownhostsfile", "proxycommand", "proxyusefdpass", "addressfamily", "bindaddress", "bindinterface", "gssapiauthentication", "gssapidelegatecredentials", "hostkeyalgorithms", "pubkeyacceptedalgorithms", "kexalgorithms", "ciphers", "macs", "preferredauthentications",
];
const ONE_PATH: [&str; 5] = ["identityfile", "certificatefile", "identityagent", "pkcs11provider", "securitykeyprovider"];
const DEEPEST: usize = 16;

/// One host as the ssh settings describe it now. Keep the alias and resolve again at each connect.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Resolved {
    pub alias: String,
    pub user: String,
    pub hostname: String,
    pub port: u16,
    /// The key files ssh would try, named in the settings or ssh's own defaults; not all of them need exist.
    pub keys: Vec<String>,
    /// What the settings say beyond ssh's defaults, as ssh option names and values.
    pub extra: Vec<(String, String)>,
    /// The host this one is reached through (ProxyJump), resolved in the same way.
    pub jump: Option<Box<Resolved>>,
}

impl Resolved {
    /// The name ssh looks this host's key up by in known_hosts.
    pub fn host_key_name(&self) -> String {
        match self.extra.iter().find(|(key, _)| key == "hostkeyalias") {
            Some((_, alias)) => alias.clone(),
            None if self.port == 22 => self.hostname.clone(),
            None => format!("[{}]:{}", self.hostname, self.port),
        }
    }
}

/// ~/.ssh/config, whether or not it exists.
pub fn config_file() -> Option<PathBuf> {
    Some(home()?.join(".ssh").join("config"))
}

/// The aliases of a config file and the files it includes, in their order: every plain name on a Host line, no patterns, nothing from Match blocks. A relative Include is looked for beside the file, as ssh does for ~/.ssh/config.
pub fn list(config: &Path) -> Vec<String> {
    let mut found = Vec::new();
    collect(config, config.parent().unwrap_or(Path::new("")), 0, &mut found);
    let mut seen = std::collections::HashSet::new();
    found.retain(|alias| seen.insert(alias.clone()));
    found
}

fn collect(file: &Path, base: &Path, depth: usize, found: &mut Vec<String>) {
    let Ok(bytes) = std::fs::read(file) else { return };
    let mut block = vec!["*".to_string()];
    for line in String::from_utf8_lossy(&bytes).trim_start_matches('\u{feff}').lines() {
        let mut words = words(line);
        if words.is_empty() {
            continue;
        }
        let keyword = words.remove(0).to_lowercase();
        if keyword == "host" {
            for name in &words {
                if !name.starts_with('-') && !name.contains(['*', '?', '!']) {
                    found.push(name.clone());
                }
            }
            block = words;
        } else if keyword == "match" {
            let all = words.len() == 1 && words[0].eq_ignore_ascii_case("all");
            block = if all { vec!["*".to_string()] } else { Vec::new() };
        } else if keyword == "include" && depth < DEEPEST {
            let mut included = Vec::new();
            for pattern in &words {
                for path in expand(&base.join(from_home(pattern))) {
                    collect(&path, base, depth + 1, &mut included);
                }
            }
            included.retain(|alias| block_covers(&block, alias));
            found.append(&mut included);
        }
    }
}

/// The words of a config line: `Key value`, `Key=value`, "quoted words", and nothing from # on.
fn words(line: &str) -> Vec<String> {
    let mut words = Vec::new();
    let mut word = String::new();
    let mut open = false;
    let mut quoted = false;
    for c in line.chars() {
        let parts = c.is_whitespace() || (c == '=' && words.len() < 2 && (words.is_empty() || !open));
        if c == '"' {
            quoted = !quoted;
            open = true;
        } else if quoted || !(parts || (c == '#' && !open)) {
            word.push(c);
            open = true;
        } else {
            if open {
                words.push(std::mem::take(&mut word));
                open = false;
            }
            if c == '#' {
                break;
            }
        }
    }
    if open {
        words.push(word);
    }
    words
}

fn block_covers(patterns: &[String], alias: &str) -> bool {
    let mut covered = false;
    for pattern in patterns {
        match pattern.strip_prefix('!') {
            Some(refused) if fits(refused.as_bytes(), alias.as_bytes()) => return false,
            Some(_) => {}
            None => covered = covered || fits(pattern.as_bytes(), alias.as_bytes()),
        }
    }
    covered
}

fn fits(pattern: &[u8], text: &[u8]) -> bool {
    match (pattern.first(), text.first()) {
        (None, None) => true,
        (Some(b'*'), _) => fits(&pattern[1..], text) || (!text.is_empty() && fits(pattern, &text[1..])),
        (Some(b'?'), Some(_)) => fits(&pattern[1..], &text[1..]),
        (Some(wanted), Some(given)) => wanted == given && fits(&pattern[1..], &text[1..]),
        _ => false,
    }
}

/// The files a path with * and ? stands for, sorted.
fn expand(pattern: &Path) -> Vec<PathBuf> {
    let mut paths = vec![PathBuf::new()];
    for part in pattern.components() {
        let name = part.as_os_str().to_string_lossy().into_owned();
        let mut longer = Vec::new();
        for path in paths {
            if !name.contains(['*', '?']) {
                longer.push(path.join(part));
                continue;
            }
            for entry in std::fs::read_dir(&path).into_iter().flatten().flatten() {
                let given = entry.file_name().to_string_lossy().into_owned();
                if given.starts_with('.') == name.starts_with('.') && fits(name.as_bytes(), given.as_bytes()) {
                    longer.push(entry.path());
                }
            }
        }
        longer.sort();
        paths = longer;
    }
    paths
}

fn home() -> Option<PathBuf> {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from)
}

fn from_home(path: &str) -> PathBuf {
    match (path.strip_prefix("~/").or_else(|| path.strip_prefix("%d/")), home()) {
        (Some(rest), Some(home)) => home.join(rest),
        _ => PathBuf::from(path),
    }
}

/// What ssh makes of one alias, from the user's own settings or from `config`. Contacts nothing, but runs the `Match exec` commands of the settings: call it only for the host the user chose. `ssh` is the ssh program.
pub fn resolve(ssh: &str, alias: &str, config: Option<&Path>) -> Result<Resolved, String> {
    resolve_through(ssh, alias, &[], config, 0)
}

fn resolve_through(ssh: &str, alias: &str, given: &[String], config: Option<&Path>, depth: usize) -> Result<Resolved, String> {
    if alias.is_empty() || alias.starts_with('-') || alias.contains(char::is_whitespace) {
        return Err(format!("\"{alias}\" is not a host name."));
    }
    if depth > DEEPEST {
        return Err(format!("The ssh settings reach {alias} through itself (ProxyJump)."));
    }
    let mut from = Vec::new();
    if let Some(path) = config {
        from.push("-F".to_string());
        from.push(path.to_string_lossy().into_owned());
    }
    from.extend_from_slice(given);
    let said = settings(ssh, &from, alias)?;
    let usual = settings(ssh, &["-F".to_string(), "none".to_string()], alias)?;
    let mut found = Resolved {
        alias: alias.to_string(),
        user: value(&said, "user").unwrap_or_default(),
        hostname: value(&said, "hostname").unwrap_or(alias.to_string()),
        port: value(&said, "port").and_then(|port| port.parse().ok()).unwrap_or(22),
        keys: values(&said, "identityfile"),
        ..Resolved::default()
    };
    for key in CARRIED {
        let here = values(&said, key);
        if here != values(&usual, key) {
            for value in here {
                found.extra.push((key.to_string(), value));
            }
        }
    }
    let hops = value(&said, "proxyjump").filter(|hops| hops != "none").unwrap_or_default();
    let (before, last) = match hops.rsplit_once(',') {
        Some((before, last)) => (before, last),
        None => ("", hops.as_str()),
    };
    let (name, mut through) = hop(last);
    if !name.is_empty() {
        if !before.is_empty() {
            through.push("-o".to_string());
            through.push(format!("ProxyJump={before}"));
        }
        let jump = resolve_through(ssh, &name, &through, config, depth + 1)?;
        found.extra.push(("proxycommand".to_string(), jump_command(ssh, &jump)));
        found.jump = Some(Box::new(jump));
    }
    Ok(found)
}

/// One ProxyJump entry, `[ssh://][user@]host[:port]`, as a host and the arguments for the rest.
fn hop(text: &str) -> (String, Vec<String>) {
    let mut given = Vec::new();
    let mut host = text.trim().trim_start_matches("ssh://").trim_end_matches('/');
    if let Some((user, rest)) = host.rsplit_once('@') {
        given.push("-l".to_string());
        given.push(user.to_string());
        host = rest;
    }
    if let Some((name, port)) = host.rsplit_once(':') {
        if !name.contains(':') || name.ends_with(']') {
            given.push("-p".to_string());
            given.push(port.to_string());
            host = name;
        }
    }
    (host.trim_matches(['[', ']']).to_string(), given)
}

fn settings(ssh: &str, from: &[String], alias: &str) -> Result<Vec<(String, String)>, String> {
    let done = quiet(ssh).arg("-T").args(from).arg("-G").arg(alias).output().map_err(|e| format!("cannot run ssh: {e}"))?;
    if !done.status.success() {
        return Err(format!("ssh could not read its settings for {alias}:\n{}", String::from_utf8_lossy(&done.stderr).trim()));
    }
    let mut pairs = Vec::new();
    for line in String::from_utf8_lossy(&done.stdout).lines() {
        if let Some((key, value)) = line.split_once(' ') {
            pairs.push((key.to_lowercase(), value.trim().to_string()));
        }
    }
    Ok(pairs)
}

fn values(pairs: &[(String, String)], wanted: &str) -> Vec<String> {
    let mut found = Vec::new();
    for (key, value) in pairs {
        if key == wanted {
            found.push(value.clone());
        }
    }
    found
}

fn value(pairs: &[(String, String)], wanted: &str) -> Option<String> {
    values(pairs, wanted).into_iter().next()
}

/// The arguments that make `ssh -F none` reach this host as the user's own ssh would. Run it as `ssh -F none <options> <the app's own options> <alias>`: ssh takes the first value it is given for an option, so what stands here wins over the app's.
pub fn options(host: &Resolved) -> Vec<String> {
    let mut pairs = vec![
        ("hostname".to_string(), host.hostname.clone()),
        ("user".to_string(), host.user.clone()),
        ("port".to_string(), host.port.to_string()),
    ];
    pairs.extend(host.extra.iter().cloned());
    if cfg!(target_os = "macos") {
        pairs.push(("ignoreunknown".to_string(), "usekeychain".to_string()));
        pairs.push(("usekeychain".to_string(), "yes".to_string()));
    }
    let mut args = Vec::new();
    for (key, value) in pairs {
        let spaced = ONE_PATH.contains(&key.as_str()) && value.contains(' ');
        args.push("-o".to_string());
        args.push(if spaced { format!("{key}=\"{value}\"") } else { format!("{key}={value}") });
    }
    args
}

/// ProxyJump as the ProxyCommand ssh would make of it, but with the jump host's settings inside, since `-F none` keeps ssh from looking them up.
fn jump_command(ssh: &str, jump: &Resolved) -> String {
    let mut args = vec![ssh.to_string()];
    for fixed in ["-F", "none", "-o", "BatchMode=yes", "-o", "ConnectTimeout=15", "-o", "LogLevel=ERROR"] {
        args.push(fixed.to_string());
    }
    args.extend(options(jump));
    let mut line = String::new();
    for arg in args {
        line.push_str(&for_shell(&arg.replace('%', "%%")));
        line.push(' ');
    }
    format!("{line}-W {} {}", for_shell("[%h]:%p"), for_shell(&jump.alias))
}

fn for_shell(word: &str) -> String {
    let plain = |c: char| c.is_ascii_alphanumeric() || "-_./:=@,+%".contains(c) || (cfg!(windows) && c == '\\');
    if word.chars().all(plain) {
        word.to_string()
    } else if cfg!(windows) {
        format!("\"{}\"", word.replace('"', "\\\""))
    } else {
        format!("'{}'", word.replace('\'', "'\\''"))
    }
}

/// After ssh refused the login: the command that would help when one of the host's keys has a passphrase and the agent does not hold it. ssh-keygen and ssh-add look, the app does not.
pub fn unlock_command(host: &Resolved) -> Option<String> {
    let held = quiet("ssh-add").arg("-L").output().map(|done| String::from_utf8_lossy(&done.stdout).into_owned()).unwrap_or_default();
    for key in &host.keys {
        let path = from_home(key);
        if !path.is_file() {
            continue;
        }
        let public = std::fs::read_to_string(format!("{}.pub", path.display())).unwrap_or_default();
        if public.split_whitespace().nth(1).is_some_and(|blob| held.contains(blob)) {
            continue;
        }
        let Ok(tried) = quiet("ssh-keygen").args(["-y", "-P", "", "-f"]).arg(&path).stdout(Stdio::null()).output() else { continue };
        if !tried.status.success() && String::from_utf8_lossy(&tried.stderr).contains("passphrase") {
            let keep = if cfg!(target_os = "macos") { "--apple-use-keychain " } else { "" };
            return Some(format!("ssh-add {keep}{}", for_shell(&path.to_string_lossy())));
        }
    }
    None
}

fn quiet(program: &str) -> Command {
    let mut command = Command::new(program);
    command.stdin(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(name: &str, files: &[(&str, &str)]) -> PathBuf {
        let folder = std::env::temp_dir().join(format!("ssh-hosts-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        for (file, text) in files {
            let path = folder.join(file);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
        }
        folder
    }

    fn carried<'a>(host: &'a Resolved, key: &str) -> Vec<&'a str> {
        host.extra.iter().filter(|(name, _)| name == key).map(|(_, value)| value.as_str()).collect()
    }

    #[test]
    fn names_are_listed_without_patterns_and_match_blocks() {
        let config = "\u{feff}# mine\r\nHost lab lab-gpu  # two names\r\n  HostName lab.example.org\r\nHOST=\"spare\" *.example.org !old web?\r\nMatch host foo exec \"true\"\r\n  Include hidden\r\nHost lab -oBad\r\n";
        let at = folder("names", &[("config", config), ("hidden", "Host secret\n")]);
        assert_eq!(list(&at.join("config")), ["lab", "lab-gpu", "spare"]);
        assert!(list(&at.join("missing")).is_empty());
    }

    #[test]
    fn included_files_are_read_where_their_block_lets_them() {
        let config = "Include conf.d/*.conf \"other file\"\nHost gpu-*\n  Include narrow\nMatch all\n  Include last\n  Include config\n";
        let files = [
            ("config", config),
            ("conf.d/b.conf", "Host b\n"),
            ("conf.d/a.conf", "Include deeper\nHost a\n  Include deeper-still\n"),
            ("deeper-still", "Host never\n"),
            ("conf.d/.c.conf", "Host hidden\n"),
            ("conf.d/notes.txt", "Host notes\n"),
            ("deeper", "Host deep\n"),
            ("other file", "Host other\n"),
            ("narrow", "Host gpu-1 cpu-1\n"),
            ("last", "Host last\n"),
        ];
        let at = folder("include", &files);
        assert_eq!(list(&at.join("config")), ["deep", "a", "b", "other", "gpu-1", "last"]);
    }

    #[test]
    fn a_host_is_what_ssh_says_and_forwards_stay_behind() {
        let config = "Host lab\n  HostName %h.example.org\n  User me\n  Port 2200\n  IdentityFile \"~/.ssh/lab key\"\n  IdentitiesOnly yes\n  HostKeyAlias the-lab\n  LocalForward 8000 localhost:8000\n  RemoteForward 9000 localhost:9000\n  DynamicForward 1080\n  RemoteCommand tmux\n  RequestTTY yes\n";
        let at = folder("resolve", &[("config", config)]);
        let host = resolve("ssh", "lab", Some(&at.join("config"))).unwrap();
        assert_eq!((host.user.as_str(), host.hostname.as_str(), host.port), ("me", "lab.example.org", 2200));
        assert_eq!(host.keys, ["~/.ssh/lab key"]);
        assert_eq!(host.host_key_name(), "the-lab");
        let args = options(&host).join(" ");
        assert!(args.contains("-o identityfile=\"~/.ssh/lab key\" -o identitiesonly=yes"), "{args}");
        for word in ["forward", "remotecommand", "requesttty"] {
            assert!(!args.to_lowercase().contains(word), "{args}");
        }
        let mut again = vec!["-F".to_string(), "none".to_string()];
        again.extend(options(&host));
        let read_back = settings("ssh", &again, "lab").unwrap();
        assert_eq!(values(&read_back, "identityfile"), ["~/.ssh/lab key"]);
        assert_eq!(value(&read_back, "hostname").as_deref(), Some("lab.example.org"));
    }

    #[test]
    fn a_host_with_no_keys_of_its_own_is_left_to_ssh() {
        let at = folder("bare", &[("config", "Host bare\n  HostName 192.0.2.7\n")]);
        let host = resolve("ssh", "bare", Some(&at.join("config"))).unwrap();
        assert!(host.extra.is_empty(), "{:?}", host.extra);
        assert!(!host.keys.is_empty());
        assert_eq!(host.host_key_name(), "192.0.2.7");
    }

    #[test]
    fn jump_hosts_carry_their_own_settings() {
        let config = "Host inner\n  HostName 10.0.0.5\n  ProxyJump first,you@second:2222\nHost first\n  HostName first.example.org\n  IdentityFile ~/.ssh/first\nHost second\n  HostName second.example.org\n  IdentityFile \"~/.ssh/%n's key\"\nHost *\n  User me\n";
        let at = folder("jump", &[("config", config)]);
        let host = resolve("ssh", "inner", Some(&at.join("config"))).unwrap();
        let second = host.jump.as_deref().unwrap();
        assert_eq!((second.user.as_str(), second.hostname.as_str(), second.port), ("you", "second.example.org", 2222));
        let first = second.jump.as_deref().unwrap();
        assert_eq!((first.user.as_str(), first.hostname.as_str()), ("me", "first.example.org"));
        assert!(first.jump.is_none());
        let command = carried(&host, "proxycommand")[0];
        assert!(command.starts_with("ssh -F none ") && command.contains("second.example.org") && command.contains("first.example.org"), "{command}");
        assert!(command.contains("%%n") && command.contains("[%h]:%p"), "{command}");
    }

    #[test]
    fn a_jump_to_itself_ends() {
        let at = folder("loop", &[("config", "Host a\n  ProxyJump b\nHost b\n  ProxyJump a\n")]);
        assert!(resolve("ssh", "a", Some(&at.join("config"))).unwrap_err().contains("through itself"));
        assert!(resolve("ssh", "-oProxyCommand=x", None).is_err());
    }

    #[test]
    fn a_key_with_a_passphrase_is_named_with_its_command() {
        let at = folder("locked", &[("open/.keep", "")]);
        for (name, words) in [("open/key", ""), ("a locked key", "secret")] {
            assert!(quiet("ssh-keygen").args(["-q", "-t", "ed25519", "-N", words, "-f"]).arg(at.join(name)).status().unwrap().success());
        }
        let with = |name: &str| Resolved { keys: vec![at.join(name).to_string_lossy().into_owned()], ..Resolved::default() };
        assert_eq!(unlock_command(&with("open/key")), None);
        assert_eq!(unlock_command(&with("missing")), None);
        let command = unlock_command(&with("a locked key")).unwrap();
        assert!(command.starts_with("ssh-add ") && command.contains("a locked key"), "{command}");
    }
}
