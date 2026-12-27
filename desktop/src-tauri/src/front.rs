//! The address the window loads: a small server inside the app, one per device, that stays up whether or not the device can be reached. It sends the app's own pages (the bundled `web/dist`) when the device's canvae is the app's version, and passes everything else on to the device; with another version the device's own pages are passed on too, since pages and server have to match. While the device can't be reached a page asked for is the app's own screen, so the window never ends on the browser's error page.

use std::io::{Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

const SCREEN: &str = include_str!("../../loading/index.html");
const HEAD_LIMIT: usize = 64 * 1024;

#[derive(Clone, Copy, PartialEq, Debug)]
pub struct Behind {
    pub port: u16,
    pub same_version: bool,
}

#[derive(Default)]
struct Shared {
    behind: Mutex<Option<Behind>>,
    silent: AtomicBool,
}

pub struct Front {
    pub port: u16,
    shared: Arc<Shared>,
}

impl Front {
    /// Takes the port that belongs to `name`, so what the pages keep in the browser is found again at the next start, or any free one.
    pub fn open(name: &str, pages: PathBuf) -> Result<Front, String> {
        let hash = name.bytes().fold(0xcbf2_9ce4_8422_2325_u64, |hash, byte| (hash ^ u64::from(byte)).wrapping_mul(0x0100_0000_01b3));
        let own = 43_000 + (hash % 1_000) as u16;
        let listener = TcpListener::bind(("127.0.0.1", own)).or_else(|_| TcpListener::bind("127.0.0.1:0")).map_err(|e| format!("no free port here: {e}"))?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        let shared = Arc::new(Shared::default());
        let serving = shared.clone();
        std::thread::spawn(move || {
            for client in listener.incoming().flatten() {
                let shared = serving.clone();
                let pages = pages.clone();
                std::thread::spawn(move || answer(client, &shared, &pages));
            }
        });
        Ok(Front { port, shared })
    }

    pub fn set(&self, behind: Option<Behind>) {
        self.shared.silent.store(false, Ordering::Relaxed);
        *self.shared.behind.lock().unwrap() = behind;
    }

    /// True when the device's server closed a request without a word, or took none, since the last `set`.
    pub fn silent(&self) -> bool {
        self.shared.silent.load(Ordering::Relaxed)
    }
}

struct Asked {
    get: bool,
    path: String,
    document: bool,
}

fn read_head(client: &mut TcpStream) -> Option<(Vec<u8>, usize)> {
    let mut read = Vec::new();
    let mut chunk = [0u8; 8192];
    loop {
        let n = client.read(&mut chunk).ok().filter(|n| *n > 0)?;
        read.extend_from_slice(&chunk[..n]);
        if let Some(at) = read.windows(4).position(|w| w == b"\r\n\r\n") {
            return Some((read, at + 4));
        }
        if read.len() > HEAD_LIMIT {
            return None;
        }
    }
}

fn is_board(path: &str) -> bool {
    let token = path.trim_matches('/');
    token.len() == 8 && token.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn asked(head: &str) -> Asked {
    let mut words = head.lines().next().unwrap_or("").split(' ');
    let get = words.next() == Some("GET");
    let path = words.next().unwrap_or("/").split('?').next().unwrap_or("/").to_string();
    let page = path == "/" || is_board(&path);
    let document = get && (page || head.to_ascii_lowercase().contains("\r\nsec-fetch-dest: document"));
    Asked { get, path, document }
}

/// The request's head as it goes on to the device: every request has a connection of its own, so the next one can be answered here.
fn closing(head: &str) -> String {
    let mut lines = Vec::new();
    for line in head.trim_end().split("\r\n") {
        let name = line.split(':').next().unwrap_or("").to_ascii_lowercase();
        if name != "connection" && name != "keep-alive" {
            lines.push(line);
        }
    }
    lines.push("Connection: close");
    lines.join("\r\n") + "\r\n\r\n"
}

fn kind(file: &Path) -> &'static str {
    match file.extension().and_then(|e| e.to_str()).unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" => "text/javascript",
        "css" => "text/css",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "woff2" => "font/woff2",
        "wasm" => "application/wasm",
        "json" => "application/json",
        _ => "application/octet-stream",
    }
}

fn send(client: &mut TcpStream, kind: &str, cache: &str, body: &[u8]) {
    let head = format!("HTTP/1.1 200 OK\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nCache-Control: {cache}\r\nConnection: close\r\n\r\n", body.len());
    let _ = client.write_all(head.as_bytes()).and_then(|_| client.write_all(body));
}

/// The app's own file for a path, if it has one.
fn own_file(pages: &Path, asked: &Asked) -> Option<PathBuf> {
    if !asked.get {
        return None;
    }
    if asked.path == "/" || is_board(&asked.path) {
        return Some(pages.join("index.html")).filter(|file| file.is_file());
    }
    let relative = Path::new(asked.path.strip_prefix('/')?);
    let plain = relative.starts_with("assets") && relative.components().all(|part| matches!(part, Component::Normal(_)));
    Some(pages.join(relative)).filter(|file| plain && file.is_file())
}

fn answer(mut client: TcpStream, shared: &Shared, pages: &Path) {
    let _ = client.set_nodelay(true);
    let Some((read, end)) = read_head(&mut client) else { return };
    let head = String::from_utf8_lossy(&read[..end]).to_string();
    let asked = asked(&head);
    let behind = *shared.behind.lock().unwrap();
    let Some(behind) = behind else {
        if asked.document {
            send(&mut client, "text/html; charset=utf-8", "no-store", SCREEN.as_bytes());
        }
        return;
    };
    if behind.same_version {
        if let Some(body) = own_file(pages, &asked).and_then(|file| std::fs::read(&file).ok().map(|body| (file, body))) {
            return send(&mut client, kind(&body.0), "no-cache", &body.1);
        }
    }
    let answered = pass_on(&client, &closing(&head), &read[end..], behind.port);
    if !answered {
        shared.silent.store(true, Ordering::Relaxed);
        if asked.document {
            send(&mut client, "text/html; charset=utf-8", "no-store", SCREEN.as_bytes());
        }
    }
}

/// Passes one request on and its answer back. False when the device's server gave none although the window still waited for it.
fn pass_on(client: &TcpStream, head: &str, rest: &[u8], port: u16) -> bool {
    let Ok(mut device) = TcpStream::connect_timeout(&([127, 0, 0, 1], port).into(), Duration::from_secs(5)) else { return false };
    let _ = device.set_nodelay(true);
    if device.write_all(head.as_bytes()).and_then(|_| device.write_all(rest)).is_err() {
        return false;
    }
    let left = Arc::new(AtomicBool::new(false));
    let (Ok(mut from_client), Ok(mut to_device), Ok(mut to_client)) = (client.try_clone(), device.try_clone(), client.try_clone()) else { return false };
    let leaving = left.clone();
    std::thread::spawn(move || {
        let ended = std::io::copy(&mut from_client, &mut to_device);
        leaving.store(true, Ordering::Relaxed);
        let _ = to_device.shutdown(if ended.is_ok() { Shutdown::Both } else { Shutdown::Write });
    });
    let mut chunk = [0u8; 32 * 1024];
    let mut answered = false;
    while let Ok(n) = device.read(&mut chunk) {
        if n == 0 {
            break;
        }
        answered = true;
        if to_client.write_all(&chunk[..n]).is_err() {
            break;
        }
    }
    let gone = left.load(Ordering::Relaxed);
    let _ = device.shutdown(Shutdown::Both);
    if answered || gone {
        let _ = client.shutdown(Shutdown::Both);
        return true;
    }
    false
}

/// The version of the canvae that answers on a port here; empty for one from before it said so.
pub fn version_at(port: u16) -> Result<String, String> {
    let mut stream = TcpStream::connect_timeout(&([127, 0, 0, 1], port).into(), Duration::from_secs(5)).map_err(|e| e.to_string())?;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(20)));
    stream.write_all(b"GET /api/workspace HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n").map_err(|e| e.to_string())?;
    let mut said = String::new();
    stream.read_to_string(&mut said).map_err(|e| e.to_string())?;
    let body = said.find('{').zip(said.rfind('}')).map(|(from, to)| &said[from..=to]).ok_or("canvae did not answer")?;
    let answer: serde_json::Value = serde_json::from_str(body).map_err(|e| e.to_string())?;
    Ok(answer.get("version").and_then(|v| v.as_str()).unwrap_or("").to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ask(port: u16, request: &str) -> String {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        stream.write_all(request.as_bytes()).unwrap();
        let mut said = String::new();
        let _ = stream.read_to_string(&mut said);
        said
    }

    fn get(port: u16, path: &str) -> String {
        ask(port, &format!("GET {path} HTTP/1.1\r\nHost: x\r\nConnection: keep-alive\r\n\r\n"))
    }

    /// A stand-in for a device's server: it answers every request with the request itself.
    fn device() -> u16 {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for mut client in listener.incoming().flatten() {
                let (mut asked, end) = read_head(&mut client).unwrap();
                let head = String::from_utf8_lossy(&asked[..end]).to_string();
                let length: usize = head.lines().find_map(|line| line.strip_prefix("Content-Length: ")).map_or(0, |n| n.parse().unwrap());
                let mut chunk = [0u8; 4096];
                while asked.len() < end + length {
                    let n = client.read(&mut chunk).unwrap();
                    asked.extend_from_slice(&chunk[..n]);
                }
                let _ = client.write_all(&[b"HTTP/1.1 200 OK\r\nConnection: close\r\n\r\ndevice ", asked.as_slice()].concat());
            }
        });
        port
    }

    fn pages() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("canvae-front-{}-{:?}", std::process::id(), std::thread::current().id()));
        std::fs::create_dir_all(dir.join("assets")).unwrap();
        std::fs::write(dir.join("index.html"), "own page").unwrap();
        std::fs::write(dir.join("assets").join("a.js"), "own code").unwrap();
        dir
    }

    #[test]
    fn without_a_device_a_page_is_the_apps_screen_and_data_gets_no_answer() {
        let front = Front::open("no device", pages()).unwrap();
        assert!(get(front.port, "/").contains("id=\"retry\""));
        assert!(get(front.port, "/0a1b2c3d/?page=x").contains("id=\"retry\""));
        assert_eq!(get(front.port, "/api/boards"), "");
    }

    #[test]
    fn the_apps_pages_go_with_a_device_of_its_version() {
        let front = Front::open("same", pages()).unwrap();
        front.set(Some(Behind { port: device(), same_version: true }));
        assert!(get(front.port, "/").ends_with("own page"));
        assert!(get(front.port, "/0a1b2c3d/").ends_with("own page"));
        assert!(get(front.port, "/assets/a.js").ends_with("own code"));
        assert!(get(front.port, "/assets/../index.html").contains("device GET"));
        let posted = ask(front.port, "POST /api/boards HTTP/1.1\r\nConnection: keep-alive\r\nContent-Length: 2\r\n\r\n{}");
        assert!(posted.contains("device POST /api/boards") && posted.contains("Connection: close\r\n\r\n{}") && !posted.contains("keep-alive"));
    }

    #[test]
    fn a_request_in_pieces_arrives_whole() {
        let front = Front::open("pieces", pages()).unwrap();
        front.set(Some(Behind { port: device(), same_version: true }));
        let mut stream = TcpStream::connect(("127.0.0.1", front.port)).unwrap();
        for piece in ["POST /api/bo", "ards HTTP/1.1\r\nContent-Length: 10\r\n\r", "\n", "{\"a\":", " 12}"] {
            stream.write_all(piece.as_bytes()).unwrap();
            std::thread::sleep(Duration::from_millis(60));
        }
        let mut said = String::new();
        let _ = stream.read_to_string(&mut said);
        assert!(said.contains("device POST /api/boards HTTP/1.1") && said.ends_with("\r\n\r\n{\"a\": 12}"), "{said}");
    }

    #[test]
    fn another_version_sends_its_own_pages() {
        let front = Front::open("other", pages()).unwrap();
        front.set(Some(Behind { port: device(), same_version: false }));
        assert!(get(front.port, "/").contains("device GET / "));
        assert!(get(front.port, "/assets/a.js").contains("device GET /assets/a.js"));
    }

    #[test]
    fn a_device_that_stops_answering_is_noticed() {
        let front = Front::open("gone", pages()).unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        drop(listener);
        front.set(Some(Behind { port, same_version: false }));
        assert!(!front.silent());
        assert!(get(front.port, "/").contains("id=\"retry\""));
        assert!(front.silent());
    }
}
