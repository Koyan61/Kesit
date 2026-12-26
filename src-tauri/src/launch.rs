//! How the program was started: with a project to open, as a second copy, or to make a video without a window.

use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicI32, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

pub const EXIT_FAILED: i32 = 1;
pub const EXIT_USAGE: i32 = 2;
pub const EXIT_TIME: i32 = 4;

const DEFAULT_MINUTES: u64 = 30;
const FILE_TYPE: &str = "Kesit.Project";
const REQUEST: &str = "open-request";

pub const USAGE: &str = "\
Kesit.exe [project.kesit]
Kesit.exe export <project.kesit> <video.mp4> [options]
  --size 2160x3840   frame size (default: the size of the project)
  --mbps 40          bitrate (default: fits the size)
  --log file.txt     progress and errors (default: the name of the video with .log)
  --minutes 30       stop after this long
Kesit.exe register   open .kesit files with this copy of Kesit
Exit codes: 0 done, 1 failed, 2 wrong arguments, 3 missing media, 4 out of time";

#[derive(Clone, Serialize)]
pub struct Job {
    pub project: String,
    pub video: String,
    width: Option<u32>,
    height: Option<u32>,
    mbps: Option<f64>,
    #[serde(skip)]
    log: PathBuf,
    #[serde(skip)]
    minutes: u64,
}

pub enum Launch {
    Window(Option<String>),
    Export(Job),
    Register,
}

/// A path as the app can use it later, whatever folder the program was started from.
fn full(path: &str) -> String {
    std::path::absolute(path).map(|p| p.to_string_lossy().into_owned()).unwrap_or_else(|_| path.to_owned())
}

pub fn parse(args: &[String]) -> Result<Launch, String> {
    match args.first().map(String::as_str) {
        None => Ok(Launch::Window(None)),
        Some("register") => Ok(Launch::Register),
        Some("export") => parse_export(&args[1..]).map(Launch::Export),
        Some(path) => Ok(Launch::Window(Some(full(path)))),
    }
}

fn parse_export(args: &[String]) -> Result<Job, String> {
    let mut files = Vec::new();
    let (mut size, mut mbps, mut log, mut minutes) = (None, None, None, DEFAULT_MINUTES);
    let mut rest = args.iter();
    while let Some(arg) = rest.next() {
        if !arg.starts_with("--") {
            files.push(full(arg));
            continue;
        }
        let value = rest.next().ok_or_else(|| format!("{arg} needs a value"))?;
        let bad = || format!("{arg} {value} is not valid");
        match arg.as_str() {
            "--size" => {
                let (w, h) = value.split_once('x').ok_or_else(bad)?;
                let side = |s: &str| s.parse::<u32>().ok().filter(|n| (16..=8192).contains(n) && n % 2 == 0).ok_or_else(bad);
                size = Some((side(w)?, side(h)?));
            }
            "--mbps" => mbps = Some(value.parse::<f64>().ok().filter(|n| *n >= 0.5 && *n <= 400.0).ok_or_else(bad)?),
            "--log" => log = Some(PathBuf::from(full(value))),
            "--minutes" => minutes = value.parse::<u64>().ok().filter(|n| (1..=1440).contains(n)).ok_or_else(bad)?,
            _ => return Err(format!("unknown option {arg}")),
        }
    }
    let [project, video] = files.try_into().map_err(|_| "a project and a video file are needed".to_owned())?;
    if !Path::new(&project).is_file() {
        return Err(format!("{project} was not found"));
    }
    if !video.to_lowercase().ends_with(".mp4") {
        return Err("the video file must end in .mp4".into());
    }
    let log = log.unwrap_or_else(|| Path::new(&video).with_extension("log"));
    Ok(Job { project, video, width: size.map(|s| s.0), height: size.map(|s| s.1), mbps, log, minutes })
}

/// The folder that belongs to one user of the app: its settings, and the files two copies talk through.
pub fn profile() -> PathBuf {
    std::env::var_os("WEBVIEW2_USER_DATA_FOLDER").map(PathBuf::from).unwrap_or_else(|| {
        PathBuf::from(std::env::var_os("LOCALAPPDATA").unwrap_or_default()).join("com.bakkal.kesit")
    })
}

#[link(name = "user32")]
extern "system" {
    fn AllowSetForegroundWindow(process: u32) -> i32;
}

#[link(name = "shell32")]
extern "system" {
    fn SHChangeNotify(event: i32, flags: u32, a: *const u8, b: *const u8);
}

/// Holds the profile for this copy. When another copy has it, hands the project over to that one and returns None.
pub fn claim(profile: &Path, project: Option<&str>) -> Option<File> {
    use std::os::windows::fs::OpenOptionsExt;
    const SHARING_VIOLATION: i32 = 32;
    const ANY_PROCESS: u32 = u32::MAX;
    let _ = fs::create_dir_all(profile);
    match OpenOptions::new().write(true).create(true).truncate(false).share_mode(0).open(profile.join("running.lock")) {
        Ok(file) => {
            let _ = fs::remove_file(profile.join(REQUEST));
            Some(file)
        }
        Err(e) if e.raw_os_error() == Some(SHARING_VIOLATION) => {
            // Windows lets the running copy come to the front only when the one that was just started allows it.
            unsafe { AllowSetForegroundWindow(ANY_PROCESS) };
            let part = profile.join(format!("{REQUEST}.{}", std::process::id()));
            if fs::write(&part, project.unwrap_or_default()).is_ok() {
                let _ = fs::rename(&part, profile.join(REQUEST));
            }
            None
        }
        // A folder that cannot be written to is no reason not to start.
        Err(_) => std::env::current_exe().and_then(File::open).ok(),
    }
}

#[derive(Default)]
pub struct LaunchState {
    pub project: Mutex<Option<String>>,
    pub job: Option<Job>,
    log: Mutex<Option<File>>,
    /// What an export ends the program with.
    pub code: AtomicI32,
}

impl LaunchState {
    pub fn new(project: Option<String>, job: Option<Job>) -> Result<Self, String> {
        let log = match &job {
            Some(job) => Some(File::create(&job.log).map_err(|e| format!("{}: {e}", job.log.display()))?),
            None => None,
        };
        Ok(Self { project: Mutex::new(project), job, log: Mutex::new(log), code: AtomicI32::new(0) })
    }

    pub fn line(&self, text: &str) {
        let _ = writeln!(std::io::stdout(), "{text}");
        if let Some(file) = self.log.lock().unwrap().as_mut() {
            let _ = writeln!(file, "{text}");
        }
    }
}

/// The project the app was asked to open, once.
#[tauri::command]
pub fn take_project(state: State<'_, LaunchState>) -> Option<String> {
    state.project.lock().unwrap().take()
}

#[tauri::command]
pub fn export_job(state: State<'_, LaunchState>) -> Option<Job> {
    state.job.clone()
}

#[tauri::command]
pub fn job_log(state: State<'_, LaunchState>, text: String) {
    state.line(&text);
}

#[tauri::command]
pub fn job_exit(app: AppHandle, state: State<'_, LaunchState>, code: i32) {
    state.code.store(code, Ordering::Relaxed);
    // Closing the window ends the program and, unlike a plain exit, frees the profile for the next export at once.
    match app.get_webview_window("main") {
        Some(window) if window.destroy().is_ok() => {}
        _ => app.exit(code),
    }
}

/// Brings the window forward when another copy was started, and passes on the project it was given.
pub fn watch_requests(app: AppHandle, profile: PathBuf) {
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_millis(150));
        let file = profile.join(REQUEST);
        let Ok(project) = fs::read_to_string(&file) else { continue };
        let _ = fs::remove_file(&file);
        if let Some(window) = app.get_webview_window("main") {
            if window.is_minimized().unwrap_or(false) {
                let _ = window.unminimize();
            }
            let _ = window.set_focus();
        }
        if !project.is_empty() {
            *app.state::<LaunchState>().project.lock().unwrap() = Some(project);
            let _ = app.emit("open-request", ());
        }
    });
}

/// Ends an export that takes too long, whatever it is stuck on.
pub fn watch_time(app: AppHandle, minutes: u64, stop: impl Fn(&AppHandle) + Send + 'static) {
    let end = Instant::now() + Duration::from_secs(minutes * 60);
    std::thread::spawn(move || {
        while Instant::now() < end {
            std::thread::sleep(Duration::from_millis(500));
        }
        app.state::<LaunchState>().line(&format!("failed: not finished after {minutes} min"));
        stop(&app);
        std::process::exit(EXIT_TIME);
    });
}

impl Job {
    pub fn minutes(&self) -> u64 {
        self.minutes
    }
}

fn reg(args: &[&str]) -> Option<String> {
    let out = crate::tool("reg").args(args).output().ok().filter(|o| o.status.success())?;
    Some(String::from_utf8_lossy(&out.stdout).into_owned())
}

/// Makes Windows open .kesit files with this program. Unless forced, another copy that still exists keeps them.
pub fn register(force: bool) -> bool {
    let Ok(exe) = std::env::current_exe().map(|p| p.to_string_lossy().into_owned()) else { return false };
    let class = format!(r"HKCU\Software\Classes\{FILE_TYPE}");
    let command = format!(r"{class}\shell\open\command");
    if !force {
        if let Some(current) = reg(&["query", &command, "/ve"]) {
            let owner = current.split('"').nth(1).unwrap_or_default();
            if Path::new(owner).is_file() {
                return true;
            }
        }
    }
    let set = |key: &str, value: &str| reg(&["add", key, "/ve", "/d", value, "/f"]).is_some();
    let done = set(&class, "Kesit")
        && set(&format!(r"{class}\DefaultIcon"), &format!("{exe},0"))
        && set(&command, &format!("\"{exe}\" \"%1\""))
        && set(r"HKCU\Software\Classes\.kesit", FILE_TYPE);
    const ASSOCIATIONS_CHANGED: i32 = 0x0800_0000;
    unsafe { SHChangeNotify(ASSOCIATIONS_CHANGED, 0, std::ptr::null(), std::ptr::null()) };
    done
}
