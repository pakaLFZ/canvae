//! The exe that carries its folder: found, unpacked once, and safe when cut off, damaged, started twice or replaced by another version.
use super::*;
use std::sync::atomic::AtomicU32;

static NEXT: AtomicU32 = AtomicU32::new(0);

struct Place(PathBuf);

impl Place {
    fn new() -> Place {
        let place = std::env::temp_dir().join(format!("oneexe-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
        fs::create_dir_all(place.join("a b 便携")).unwrap();
        Place(place)
    }
    fn exe(&self) -> PathBuf {
        self.0.join("a b 便携").join("app.exe")
    }
    fn runtime(&self) -> PathBuf {
        self.0.join("a b 便携").join("runtime")
    }
    /// Writes an exe with a folder of these files behind it, as pack-exe.ts does.
    fn pack(&self, id: &str, files: &[(&str, &[u8])]) {
        let mut tar = tar::Builder::new(Vec::new());
        for (name, content) in files {
            let mut header = tar::Header::new_gnu();
            header.set_size(content.len() as u64);
            header.set_mode(0o644);
            tar.append_data(&mut header, name, *content).unwrap();
        }
        let plain = tar.into_inner().unwrap();
        let mut squeeze = zstd::Encoder::new(Vec::new(), 3).unwrap();
        squeeze.include_checksum(true).unwrap();
        io::copy(&mut plain.as_slice(), &mut squeeze).unwrap();
        let payload = squeeze.finish().unwrap();
        let mut file = b"MZ the program".to_vec();
        file.extend(&payload);
        file.extend((payload.len() as u64).to_le_bytes());
        file.extend((plain.len() as u64).to_le_bytes());
        file.extend(id.as_bytes());
        file.extend(MARK);
        fs::write(self.exe(), file).unwrap();
    }
    fn ready(&self) -> io::Result<Option<PathBuf>> {
        ready(&self.exe(), &self.runtime(), "test")
    }
    fn names(&self) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(self.runtime()).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().to_string()).filter(|n| n != ".lock").collect();
        names.sort();
        names
    }
}

impl Drop for Place {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

const ONE: &str = "1111111111111111";
const TWO: &str = "2222222222222222";

#[test]
fn an_exe_with_nothing_behind_it_runs_as_before() {
    let place = Place::new();
    fs::write(place.exe(), b"MZ a program that is longer than the footer of a packed one is").unwrap();
    assert!(place.ready().unwrap().is_none());
    assert!(!place.runtime().exists());
}

#[test]
fn it_unpacks_once_with_long_and_foreign_names() {
    let place = Place::new();
    let long = format!("{}/ü 名.txt", vec!["node_modules_with_a_long_name"; 12].join("/"));
    place.pack(ONE, &[("bun.exe", b"program"), (&long, b"deep")]);
    let folder = place.ready().unwrap().unwrap();
    assert_eq!(fs::read(folder.join("bun.exe")).unwrap(), b"program");
    assert_eq!(fs::read(fs::canonicalize(&folder).unwrap().join(long.replace('/', "\\"))).unwrap(), b"deep");
    fs::write(folder.join("bun.exe"), b"kept").unwrap();
    assert_eq!(place.ready().unwrap().unwrap(), folder);
    assert_eq!(fs::read(folder.join("bun.exe")).unwrap(), b"kept");
}

#[test]
fn a_half_unpacked_folder_does_not_count() {
    let place = Place::new();
    place.pack(ONE, &[("bun.exe", b"program")]);
    let part = place.runtime().join(format!("{ONE}.part"));
    fs::create_dir_all(&part).unwrap();
    fs::write(part.join("half"), b"").unwrap();
    let folder = place.ready().unwrap().unwrap();
    assert!(!folder.join("half").exists() && folder.join("bun.exe").exists());
    assert_eq!(place.names(), [ONE]);
}

#[test]
fn a_damaged_file_is_refused_and_leaves_nothing() {
    let place = Place::new();
    place.pack(ONE, &[("bun.exe", &[7u8; 5000]), ("other", b"other")]);
    let mut bytes = fs::read(place.exe()).unwrap();
    let middle = 14 + (bytes.len() - 14 - FOOTER as usize) / 2;
    bytes[middle] ^= 0xff;
    fs::write(place.exe(), bytes).unwrap();
    assert!(place.ready().is_err());
    assert!(place.names().is_empty());
}

#[test]
fn two_starts_at_once_share_one_folder() {
    let place = Place::new();
    let big = vec![3u8; 20_000_000];
    place.pack(ONE, &[("bun.exe", &big), ("src/main.ts", b"main")]);
    let folders: Vec<_> = std::thread::scope(|scope| {
        let starts: Vec<_> = (0..4).map(|_| scope.spawn(|| place.ready().unwrap().unwrap())).collect();
        starts.into_iter().map(|start| start.join().unwrap()).collect()
    });
    assert!(folders.iter().all(|folder| folder == &folders[0]));
    assert_eq!(fs::metadata(folders[0].join("bun.exe")).unwrap().len(), 20_000_000);
    assert_eq!(place.names(), [ONE]);
}

#[test]
fn another_version_goes_unless_something_runs_from_it() {
    let place = Place::new();
    let program = fs::read(PathBuf::from(std::env::var("SystemRoot").unwrap()).join("System32").join("ping.exe")).unwrap();
    let old = place.runtime().join(ONE);
    fs::create_dir_all(old.join("node").join("bin")).unwrap();
    fs::write(old.join("node").join("bin").join("ping.exe"), program).unwrap();
    fs::create_dir_all(place.runtime().join("somebody else's")).unwrap();
    let mut running = std::process::Command::new(old.join("node").join("bin").join("ping.exe")).args(["-n", "30", "127.0.0.1"]).stdout(std::process::Stdio::null()).spawn().unwrap();
    place.pack(TWO, &[("bun.exe", b"two")]);
    place.ready().unwrap();
    assert_eq!(place.names(), [ONE, TWO, "somebody else's"]);
    assert!(old.join("node").join("bin").join("ping.exe").exists());
    running.kill().unwrap();
    running.wait().unwrap();
    sleep(Duration::from_millis(300));
    place.ready().unwrap();
    assert_eq!(place.names(), [TWO, "somebody else's"]);
}

#[test]
fn a_version_whose_app_is_open_stays() {
    let place = Place::new();
    place.pack(ONE, &[("bun.exe", b"one")]);
    place.ready().unwrap();
    place.pack(TWO, &[("bun.exe", b"two")]);
    place.ready().unwrap();
    assert_eq!(place.names(), [ONE, TWO]);
}

#[test]
fn a_full_disk_is_said_with_the_sizes() {
    let place = Place::new();
    place.pack(ONE, &[("bun.exe", b"program")]);
    let mut bytes = fs::read(place.exe()).unwrap();
    let at = bytes.len() - FOOTER as usize + 8;
    bytes[at..at + 8].copy_from_slice(&(1u64 << 50).to_le_bytes());
    fs::write(place.exe(), bytes).unwrap();
    let reason = place.ready().unwrap_err();
    assert_eq!(reason.kind(), ErrorKind::StorageFull);
    assert!(told("canvae", &reason).contains("not enough free space"));
    assert!(place.names().is_empty());
}

#[test]
fn the_window_that_waits_closes_with_its_work() {
    let begun = Instant::now();
    let splash = Splash::start("canvae is getting ready…".into());
    let over = splash.done.clone();
    sleep(SHOW_AFTER + Duration::from_millis(300));
    assert!(!over.load(Ordering::Relaxed));
    drop(splash);
    assert!(over.load(Ordering::Relaxed) && begun.elapsed() < SHOW_AFTER + Duration::from_secs(3));
}
