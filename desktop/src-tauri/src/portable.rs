//! Windows: one exe that carries the folder it runs on. The packer (pack-exe.ts) puts that folder, as a compressed tar,
//! behind the program in the same file. The first start unpacks it into %LOCALAPPDATA%\<app>\runtime\<id>, where the id
//! comes from the contents; later starts find it there. An exe with nothing behind it (a development build) runs on the
//! folder beside it, as before. The user's data and settings are never in there.
//!
//! A folder counts as done only under its final name, which it gets after the last file is written, so an unpacking that
//! was cut off is thrown away by the next start. One start at a time works in the runtime folder. The folders of other
//! versions are removed, unless an app of that version is open (hold) or a program still runs from them (runs).

use std::fs::{self, File, OpenOptions};
use std::io::{self, BufReader, ErrorKind, Read, Seek, SeekFrom};
use std::os::windows::ffi::OsStrExt;
use std::os::windows::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread::{sleep, spawn, JoinHandle};
use std::time::{Duration, Instant};
use windows_sys::Win32::Graphics::Gdi::{CreateFontW, DeleteObject};
use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
use windows_sys::Win32::UI::HiDpi::{GetDpiForSystem, SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2};
use windows_sys::Win32::UI::WindowsAndMessaging::*;

/// The last bytes of the file: the payload's length, the size it unpacks to, its id, and this mark.
const MARK: &[u8; 8] = b"ONEEXE01";
const FOOTER: u64 = 8 + 8 + 16 + 8;
/// Left free on the disk besides what is unpacked.
const SPARE: u64 = 100 << 20;
/// How long a virus scanner may hold a new file before the finished folder cannot be renamed.
const PATIENCE: Duration = Duration::from_secs(60);
const SHOW_AFTER: Duration = Duration::from_secs(1);
const SHARE_READ_WRITE: u32 = 1 | 2;
const WINDOW_LOG: u32 = 27;

struct Payload {
    start: u64,
    length: u64,
    unpacked: u64,
    id: String,
}

/// The folder this exe runs on, unpacked first when needed; None when the exe carries none. When it cannot be made ready,
/// the person is told why in a message and the app ends.
pub fn folder(app: &str) -> Option<PathBuf> {
    let made = std::env::current_exe().and_then(|exe| {
        let home = PathBuf::from(std::env::var_os("LOCALAPPDATA").ok_or_else(|| io::Error::other("LOCALAPPDATA is not set"))?);
        ready(&exe, &home.join(app).join("runtime"), app)
    });
    made.unwrap_or_else(|reason| {
        say(app, &told(app, &reason));
        std::process::exit(1)
    })
}

/// The reason in words for the person.
fn told(app: &str, reason: &io::Error) -> String {
    if reason.kind() == ErrorKind::StorageFull {
        return format!("There is not enough free space on the disk for {app} to get ready.\n\n{reason}\n\nFree some space, then open {app} again.");
    }
    format!("{app} could not get ready.\n\n{reason}\n\nOpen it again. If that does not help, download it again.")
}

/// Finds or makes the unpacked folder below `runtime`. Returns None when `exe` carries no folder.
pub fn ready(exe: &Path, runtime: &Path, app: &str) -> io::Result<Option<PathBuf>> {
    let mut file = File::open(exe)?;
    let Some(payload) = find(&mut file)? else { return Ok(None) };
    let splash = Splash::start(format!("{app} is getting ready…"));
    fs::create_dir_all(runtime)?;
    let alone = OpenOptions::new().create(true).truncate(false).write(true).open(runtime.join(".lock"))?;
    alone.lock()?;
    let folder = runtime.join(&payload.id);
    if !folder.is_dir() {
        clear(runtime, &payload.id);
        make(&mut file, &payload, runtime, &folder)?;
    } else {
        clear(runtime, &payload.id);
    }
    hold(&folder)?;
    drop(alone);
    drop(splash);
    Ok(Some(folder))
}

/// Reads the footer. Returns where the payload is, or None when the file does not end with one.
fn find(file: &mut File) -> io::Result<Option<Payload>> {
    let size = file.metadata()?.len();
    if size < FOOTER {
        return Ok(None);
    }
    let mut end = [0u8; FOOTER as usize];
    file.seek(SeekFrom::Start(size - FOOTER))?;
    file.read_exact(&mut end)?;
    if &end[32..40] != MARK {
        return Ok(None);
    }
    let number = |at: usize| u64::from_le_bytes(end[at..at + 8].try_into().unwrap());
    let id = String::from_utf8_lossy(&end[16..32]).to_string();
    let (length, unpacked) = (number(0), number(8));
    match (size - FOOTER).checked_sub(length) {
        Some(start) if is_id(&id) => Ok(Some(Payload { start, length, unpacked, id })),
        _ => Err(io::Error::new(ErrorKind::InvalidData, "The file is damaged.")),
    }
}

fn is_id(name: &str) -> bool {
    name.len() == 16 && name.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// Unpacks beside the final place, then gives the folder its name. What was written is removed when it fails.
fn make(file: &mut File, payload: &Payload, runtime: &Path, folder: &Path) -> io::Result<()> {
    let needed = payload.unpacked + SPARE;
    if let Some(free) = free_space(runtime).filter(|free| *free < needed) {
        return Err(io::Error::new(ErrorKind::StorageFull, format!("It needs {} MB; {} MB are free.", needed >> 20, free >> 20)));
    }
    let part = runtime.join(format!("{}.part", payload.id));
    let done = unpack(file, payload, &part).and_then(|_| patiently(|| fs::rename(&part, folder)));
    if done.is_err() {
        let _ = fs::remove_dir_all(&part);
    }
    done
}

fn unpack(file: &mut File, payload: &Payload, part: &Path) -> io::Result<()> {
    fs::create_dir_all(part)?;
    file.seek(SeekFrom::Start(payload.start))?;
    let mut reader = zstd::Decoder::new(BufReader::with_capacity(1 << 20, file.take(payload.length)))?;
    reader.window_log_max(WINDOW_LOG)?;
    let mut archive = tar::Archive::new(reader);
    archive.set_preserve_mtime(false);
    // The long form of the path (\\?\) has no limit of 260 letters, which node_modules can pass.
    archive.unpack(fs::canonicalize(part)?)?;
    // To the end, so that the checksum at the end of the payload is read as well.
    io::copy(&mut archive.into_inner(), &mut io::sink()).map(|_| ())
}

fn patiently(mut act: impl FnMut() -> io::Result<()>) -> io::Result<()> {
    let until = Instant::now() + PATIENCE;
    loop {
        match act() {
            Err(reason) if reason.kind() == ErrorKind::PermissionDenied && Instant::now() < until => sleep(Duration::from_millis(100)),
            other => return other,
        }
    }
}

/// Removes what unpackings left behind and the folders of other versions, as far as nothing runs from them. Anything whose name is not one of ours stays.
fn clear(runtime: &Path, keep: &str) {
    for entry in fs::read_dir(runtime).into_iter().flatten().flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        let (id, kind) = name.split_once('.').unwrap_or((&name, ""));
        if !is_id(id) || name == keep {
            continue;
        }
        match kind {
            "" if runs(&entry.path()) => {}
            "" => {
                let old = runtime.join(format!("{name}.old"));
                if fs::rename(entry.path(), &old).is_ok() {
                    let _ = fs::remove_dir_all(old);
                }
            }
            "part" | "old" => drop(fs::remove_dir_all(entry.path())),
            _ => {}
        }
    }
}

/// Whether a program inside the folder runs, such as a server that outlives the app: Windows lets nobody write to a running exe.
/// Renaming the folder does not tell, as Windows allows that while a program in it runs.
fn runs(folder: &Path) -> bool {
    fs::read_dir(folder).into_iter().flatten().flatten().any(|entry| {
        let path = entry.path();
        match entry.file_type() {
            Ok(kind) if kind.is_dir() => runs(&path),
            Ok(_) if path.extension().is_some_and(|end| end.eq_ignore_ascii_case("exe")) => OpenOptions::new().write(true).open(&path).is_err(),
            _ => false,
        }
    })
}

/// Keeps a file of the folder open for as long as this app runs, so that another version cannot rename the folder and so leaves it.
fn hold(folder: &Path) -> io::Result<()> {
    let file = OpenOptions::new().create(true).truncate(false).write(true).share_mode(SHARE_READ_WRITE).open(folder.join(".in-use"))?;
    std::mem::forget(file);
    Ok(())
}

fn free_space(folder: &Path) -> Option<u64> {
    let mut free = 0u64;
    let name: Vec<u16> = folder.as_os_str().encode_wide().chain([0]).collect();
    let known = unsafe { GetDiskFreeSpaceExW(name.as_ptr(), &mut free, std::ptr::null_mut(), std::ptr::null_mut()) };
    (known != 0).then_some(free)
}

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain([0]).collect()
}

fn say(app: &str, text: &str) {
    unsafe { MessageBoxW(std::ptr::null_mut(), wide(text).as_ptr(), wide(app).as_ptr(), MB_OK | MB_ICONERROR | MB_SETFOREGROUND) };
}

/// A small window with one line of text, shown only when getting ready takes longer than SHOW_AFTER. It closes when this
/// is dropped, so also before a message about something that went wrong.
struct Splash {
    done: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl Splash {
    fn start(text: String) -> Splash {
        let done = Arc::new(AtomicBool::new(false));
        let over = done.clone();
        let thread = spawn(move || {
            let begun = Instant::now();
            while begun.elapsed() < SHOW_AFTER {
                if over.load(Ordering::Relaxed) {
                    return;
                }
                sleep(Duration::from_millis(20));
            }
            unsafe { show(&text, &over) }
        });
        Splash { done, thread: Some(thread) }
    }
}

impl Drop for Splash {
    fn drop(&mut self) {
        self.done.store(true, Ordering::Relaxed);
        let _ = self.thread.take().map(JoinHandle::join);
    }
}

unsafe fn show(text: &str, over: &AtomicBool) {
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    let scaled = |size: i32| size * GetDpiForSystem() as i32 / 96;
    let (width, height) = (scaled(340), scaled(92));
    let (x, y) = ((GetSystemMetrics(SM_CXSCREEN) - width) / 2, (GetSystemMetrics(SM_CYSCREEN) - height) / 2);
    const CENTRED: u32 = 0x1 | 0x200; // SS_CENTER, SS_CENTERIMAGE
    let none = std::ptr::null_mut();
    let window = CreateWindowExW(WS_EX_APPWINDOW, wide("STATIC").as_ptr(), wide(text).as_ptr(), WS_POPUP | WS_BORDER | WS_VISIBLE | CENTRED, x, y, width, height, none, none, none, std::ptr::null());
    let font = CreateFontW(-scaled(15), 0, 0, 0, 400, 0, 0, 0, 1, 0, 0, 5, 0, wide("Segoe UI").as_ptr());
    SendMessageW(window, WM_SETFONT, font as usize, 1);
    SetForegroundWindow(window);
    let mut message = std::mem::zeroed();
    while !over.load(Ordering::Relaxed) {
        while PeekMessageW(&mut message, none, 0, 0, PM_REMOVE) != 0 {
            DispatchMessageW(&message);
        }
        sleep(Duration::from_millis(15));
    }
    // While this window is in front, the app may put its next one there too; without this it could open behind another program's.
    AllowSetForegroundWindow(std::process::id());
    DestroyWindow(window);
    DeleteObject(font);
}

#[cfg(test)]
#[path = "portable_tests.rs"]
mod tests;
