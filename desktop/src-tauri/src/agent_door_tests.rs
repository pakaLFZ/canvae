//! Every place here is a folder of the test's own; the user's real ones are never touched.
use super::*;

fn room(name: &str) -> PathBuf {
    let room = std::env::temp_dir().join(format!("agent-door-{}-{name}", std::process::id()));
    let _ = fs::remove_dir_all(&room);
    fs::create_dir_all(&room).unwrap();
    room
}

fn door(room: &Path, program: &str) -> Door {
    let program = room.join(program);
    fs::create_dir_all(program.parent().unwrap()).unwrap();
    fs::write(&program, "#!/bin/sh\necho \"$DOOR_ROOT\"\nfor word in \"$@\"; do echo \"<$word>\"; done\nexit 7\n").unwrap();
    executable(&program).unwrap();
    Door {
        app: "canvae",
        run: vec![program.clone(), program],
        env: vec![("DOOR_ROOT", room.join("it's $HOME"))],
        kept: room.join("Application Support"),
    }
}

#[cfg(unix)]
#[test]
fn the_launcher_runs_the_program_with_its_settings_and_the_agents_words() {
    let room = room("runs");
    let door = door(&room, "My App's.app/bun");
    let launcher = write_launcher(&door, &room.join("home/.local/bin"), None).unwrap();
    assert_eq!(launcher, room.join("home/.local/bin/canvae"));
    let run = |command: &mut Command| {
        let output = command.args(["skill", "two words", "$x"]).output().unwrap();
        assert_eq!(output.status.code(), Some(7));
        String::from_utf8(output.stdout).unwrap()
    };
    let words = format!("<{}>\n<skill>\n<two words>\n<$x>\n", door.run[1].display());
    assert_eq!(run(Command::new(&launcher).env_remove("DOOR_ROOT")), format!("{}\n{words}", door.env[0].1.display()));
    assert_eq!(run(Command::new(&launcher).env("DOOR_ROOT", "mine")), format!("mine\n{words}"));
}

#[test]
fn an_app_that_moved_renews_its_launcher() {
    let room = room("moved");
    let shared = room.join("bin");
    let first = write_launcher(&door(&room, "Downloads/bun"), &shared, None).unwrap();
    let moved = write_launcher(&door(&room, "Applications/bun"), &shared, Some(&first)).unwrap();
    assert_eq!(first, moved);
    let text = fs::read_to_string(&moved).unwrap();
    assert!(text.contains("Applications") && !text.contains("Downloads"));
    assert_eq!(fs::read_dir(&shared).unwrap().count(), if cfg!(windows) { 2 } else { 1 });
}

#[test]
fn a_file_of_somebody_else_stays_and_the_apps_own_folder_takes_the_launcher() {
    let room = room("theirs");
    let door = door(&room, "bun");
    let shared = room.join("bin");
    fs::create_dir_all(&shared).unwrap();
    let place = shared.join(if cfg!(windows) { "canvae.cmd" } else { "canvae" });
    fs::write(&place, "#!/bin/sh\nexec bun ~/canvae/src/cli/main.ts\n").unwrap();
    let launcher = write_launcher(&door, &shared, Some(&place)).unwrap();
    assert!(launcher.starts_with(&door.kept));
    assert!(fs::read_to_string(&place).unwrap().contains("~/canvae/src"));
}

#[cfg(unix)]
#[test]
fn a_link_stays_even_when_it_is_broken_or_leads_to_a_launcher_of_ours() {
    let room = room("links");
    let door = door(&room, "bun");
    let shared = room.join("bin");
    fs::create_dir_all(&shared).unwrap();
    let ours = write_launcher(&door, &room.join("other"), None).unwrap();
    for target in [room.join("gone"), ours] {
        let place = shared.join("canvae");
        let _ = fs::remove_file(&place);
        std::os::unix::fs::symlink(&target, &place).unwrap();
        assert!(write_launcher(&door, &shared, None).unwrap().starts_with(&door.kept));
        assert_eq!(fs::read_link(&place).unwrap(), target);
    }
}

#[test]
fn a_command_of_that_name_elsewhere_on_the_path_is_not_hidden() {
    let room = room("elsewhere");
    let door = door(&room, "bun");
    let theirs = room.join("canvae-of-the-user");
    fs::write(&theirs, "\x7fELF").unwrap();
    assert!(write_launcher(&door, &room.join("bin"), Some(&theirs)).unwrap().starts_with(&door.kept));
    assert!(!room.join("bin").join("canvae").exists());
}

#[test]
fn a_place_that_does_not_last_gets_no_launcher_in_the_shared_folder() {
    assert!(lasts(Path::new("/Applications/canvae.app/Contents/Resources/app/bun")));
    assert!(!lasts(Path::new("/Volumes/canvae/canvae.app/Contents/Resources/app/bun")));
    assert!(!lasts(Path::new("/private/var/folders/x/T/AppTranslocation/1/d/canvae.app/Contents/Resources/app/bun")));
}

#[test]
fn nothing_is_written_without_the_program_or_for_a_launcher_that_would_run_itself() {
    let room = room("none");
    let mut door = door(&room, "bun");
    let launcher = write_launcher(&door, &room.join("bin"), None).unwrap();
    door.run = vec![launcher];
    assert!(write_launcher(&door, &room.join("new"), None).is_err());
    door.run = vec![room.join("missing")];
    assert!(write_launcher(&door, &room.join("new"), None).is_err());
    assert!(!room.join("new").exists());
}

#[test]
fn the_batch_file_names_the_users_folders_by_their_variables() {
    let door = Door {
        app: "canvae",
        run: vec![r"\\?\C:\Users\Zoë\AppData\Local\canvae\runtime\0a\bun.exe".into(), r"C:\Users\Zoë\AppData\Local\canvae\runtime\0a\src\cli\main.ts".into()],
        env: vec![("CANVAE_HOME", r"C:\Users\Zoë\100% boards".into())],
        kept: PathBuf::new(),
    };
    let variable = |name: &str| match name {
        "LOCALAPPDATA" => Some(r"C:\Users\Zoë\AppData\Local".to_string()),
        "USERPROFILE" => Some(r"C:\Users\Zoë".to_string()),
        _ => None,
    };
    let expected = "@rem made by canvae, which renews this when it opens\r\n@echo off\r\nsetlocal\r\nif not defined CANVAE_HOME set \"CANVAE_HOME=%USERPROFILE%\\100%% boards\"\r\n\"%LOCALAPPDATA%\\canvae\\runtime\\0a\\bun.exe\" \"%LOCALAPPDATA%\\canvae\\runtime\\0a\\src\\cli\\main.ts\" %*\r\n";
    assert_eq!(cmd(&door, variable), expected);
    assert!(cmd(&door, |_| None).contains("\r\nchcp 65001 >nul\r\n"));
}
