//! What the app has started and not finished: the processes it waits for, and the starts of a server on this computer. When the app closes, the processes are ended at once, and a start is given the moment it needs to clean up after itself.

use std::io;
use std::process::{Child, Command, ExitStatus, Output, Stdio};
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;

#[derive(Default)]
struct State {
    closing: bool,
    processes: Vec<u32>,
    starts: usize,
}

#[derive(Default)]
pub struct UnderWay {
    state: Mutex<State>,
    changed: Condvar,
}

/// A process that lives as long as this does.
pub struct Held {
    pub child: Child,
    under_way: Arc<UnderWay>,
}

/// A start of a server on this computer, under way until this is dropped.
pub struct Start(Arc<UnderWay>);

impl UnderWay {
    /// Starts nothing any more once the app is closing.
    fn spawn(&self, command: &mut Command) -> io::Result<Child> {
        let mut state = self.state.lock().unwrap();
        if state.closing {
            return Err(io::Error::other("canvae is closing"));
        }
        let child = command.spawn()?;
        state.processes.push(child.id());
        Ok(child)
    }

    fn forget(&self, pid: u32) {
        self.state.lock().unwrap().processes.retain(|known| *known != pid);
    }

    pub fn status(&self, command: &mut Command) -> io::Result<ExitStatus> {
        let mut child = self.spawn(command)?;
        let status = child.wait();
        self.forget(child.id());
        status
    }

    pub fn output(&self, command: &mut Command) -> io::Result<Output> {
        let child = self.spawn(command.stdout(Stdio::piped()).stderr(Stdio::piped()))?;
        let pid = child.id();
        let output = child.wait_with_output();
        self.forget(pid);
        output
    }

    pub fn hold(self: &Arc<Self>, command: &mut Command) -> io::Result<Held> {
        Ok(Held { child: self.spawn(command)?, under_way: self.clone() })
    }

    pub fn start(self: &Arc<Self>) -> Start {
        self.state.lock().unwrap().starts += 1;
        Start(self.clone())
    }

    /// Ends every process and waits for the starts to clean up, at most `patience`.
    pub fn close(&self, patience: Duration) {
        let processes = {
            let mut state = self.state.lock().unwrap();
            state.closing = true;
            std::mem::take(&mut state.processes)
        };
        for pid in processes {
            end(pid, true);
        }
        let _ = self.changed.wait_timeout_while(self.state.lock().unwrap(), patience, |state| state.starts > 0);
    }
}

impl Drop for Held {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        self.under_way.forget(self.child.id());
    }
}

impl Drop for Start {
    fn drop(&mut self) {
        self.0.state.lock().unwrap().starts -= 1;
        self.0.changed.notify_all();
    }
}

/// Ends a process by its id: asked to end, or `at_once`. On Windows always at once, with what it started.
pub fn end(pid: u32, at_once: bool) {
    let pid = pid.to_string();
    let mut command = if cfg!(windows) { Command::new("taskkill") } else { Command::new("kill") };
    if cfg!(windows) {
        command.args(["/F", "/T", "/PID", &pid]);
    } else {
        command.args([if at_once { "-KILL" } else { "-TERM" }, &pid]);
    }
    let _ = crate::devices::windowless(&mut command).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status();
}
