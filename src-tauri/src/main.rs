#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod launch;

use std::collections::hash_map::DefaultHasher;
use std::collections::HashMap;
use std::fs::{self, File};
use std::hash::{Hash, Hasher};
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State, WebviewWindowBuilder};

use launch::{Launch, LaunchState};

const WINDOW_ATTEMPTS: u32 = 40;

type Children = Arc<Mutex<HashMap<u32, Child>>>;

#[derive(Default)]
struct AppState {
    exports: Mutex<HashMap<u32, (File, PathBuf)>>,
    next_export: AtomicU32,
    /// Running FFmpeg processes, killed when the app exits.
    children: Children,
    /// Process id of the FFmpeg that is converting an export, or 0.
    converting: Arc<AtomicU32>,
    convert_cancelled: Arc<AtomicBool>,
}

fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

/// A command that does not flash a console window.
fn tool(name: &str) -> Command {
    let mut cmd = Command::new(name);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

#[tauri::command]
fn read_text(path: String) -> Result<String, String> {
    fs::read_to_string(path).map_err(err)
}

#[tauri::command]
fn write_text(path: String, text: String) -> Result<(), String> {
    fs::write(path, text).map_err(err)
}

#[tauri::command]
fn file_exists(path: String) -> bool {
    Path::new(&path).is_file()
}

#[tauri::command]
fn remove_file(path: String) -> Result<(), String> {
    fs::remove_file(path).map_err(err)
}

#[tauri::command]
fn autosave_path(app: AppHandle) -> Result<String, String> {
    let dir = app.path().app_data_dir().map_err(err)?;
    fs::create_dir_all(&dir).map_err(err)?;
    Ok(dir.join("untitled.kesit.autosave").to_string_lossy().into_owned())
}

#[tauri::command]
fn reveal(path: String) -> Result<(), String> {
    tool("explorer").args(["/select,", &path]).spawn().map(|_| ()).map_err(err)
}

#[tauri::command]
fn ffmpeg_version() -> Option<String> {
    let out = tool("ffmpeg").arg("-version").output().ok()?;
    String::from_utf8_lossy(&out.stdout).lines().next().map(str::to_owned)
}

fn probe(path: &str, args: &[&str]) -> Option<String> {
    let out = tool("ffprobe")
        .args(["-v", "error"])
        .args(args)
        .args(["-of", "default=noprint_wrappers=1:nokey=1", path])
        .output()
        .ok()?;
    let text = String::from_utf8_lossy(&out.stdout).trim().to_owned();
    (!text.is_empty()).then_some(text)
}

/// Cache location for the converted copy of a source file.
fn cache_file(app: &AppHandle, source: &Path, extra: &str) -> Result<PathBuf, String> {
    let dir = app.path().app_cache_dir().map_err(err)?.join("media");
    fs::create_dir_all(&dir).map_err(err)?;
    let meta = fs::metadata(source).map_err(err)?;
    let mut hasher = DefaultHasher::new();
    source.hash(&mut hasher);
    meta.len().hash(&mut hasher);
    meta.modified().ok().hash(&mut hasher);
    extra.hash(&mut hasher);
    Ok(dir.join(format!("{:016x}.mp4", hasher.finish())))
}

const H264: [&str; 14] = [
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-pix_fmt", "yuv420p", "-g", "12", "-bf", "0",
    "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2",
];
const AAC: [&str; 6] = ["-c:a", "aac", "-b:a", "256k", "-ac", "2"];

/// Runs FFmpeg to completion, reporting progress to the window.
fn run_ffmpeg(
    app: &AppHandle,
    children: &Children,
    running: Option<&AtomicU32>,
    id: &str,
    args: Vec<String>,
    out: &Path,
    seconds: f64,
) -> Result<(), String> {
    let part = out.with_extension("part");
    let mut child = tool("ffmpeg")
        .args(["-y", "-nostdin", "-loglevel", "error", "-progress", "pipe:1", "-nostats"])
        .args(&args)
        .args(["-movflags", "+faststart", "-f", "mp4"])
        .arg(&part)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("FFmpeg could not be started: {e}"))?;
    let pid = child.id();
    if let Some(slot) = running {
        slot.store(pid, Ordering::Relaxed);
    }
    let stdout = child.stdout.take();
    let mut stderr = child.stderr.take();
    children.lock().unwrap().insert(pid, child);

    let errors = std::thread::spawn(move || {
        let mut text = String::new();
        if let Some(pipe) = stderr.as_mut() {
            let _ = pipe.read_to_string(&mut text);
        }
        text
    });
    if let Some(pipe) = stdout {
        for line in BufReader::new(pipe).lines().map_while(Result::ok) {
            let micros = line.strip_prefix("out_time_us=").or_else(|| line.strip_prefix("out_time_ms="));
            if let (Some(value), true) = (micros.and_then(|v| v.parse::<f64>().ok()), seconds > 0.0) {
                let progress = (value / 1_000_000.0 / seconds).clamp(0.0, 1.0);
                let _ = app.emit("conform-progress", serde_json::json!({ "id": id, "progress": progress }));
            }
        }
    }
    if let Some(slot) = running {
        slot.store(0, Ordering::Relaxed);
    }
    let status = match children.lock().unwrap().remove(&pid) {
        Some(mut child) => child.wait().map_err(err)?,
        None => {
            let _ = fs::remove_file(&part);
            return Err("cancelled".into());
        }
    };
    let log = errors.join().unwrap_or_default();
    if !status.success() {
        let _ = fs::remove_file(&part);
        return Err(log.lines().last().unwrap_or("FFmpeg failed").to_owned());
    }
    fs::rename(&part, out).map_err(err)
}

/// Converts a file the web view cannot decode into an H.264/AAC copy.
#[tauri::command]
async fn conform(app: AppHandle, state: State<'_, AppState>, id: String, path: String) -> Result<String, String> {
    let children = state.children.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let out = cache_file(&app, Path::new(&path), "")?;
        if !out.exists() {
            let seconds = probe(&path, &["-show_entries", "format=duration"]).and_then(|s| s.parse().ok()).unwrap_or(0.0);
            let has_video = probe(&path, &["-select_streams", "v:0", "-show_entries", "stream=codec_type"]).is_some();
            let mut args: Vec<String> = vec!["-i".into(), path.clone()];
            if has_video {
                args.extend(["-map", "0:v:0", "-map", "0:a:0?"].map(String::from));
                args.extend(H264.map(String::from));
            } else {
                args.extend(["-map", "0:a:0", "-vn"].map(String::from));
            }
            args.extend(AAC.map(String::from));
            run_ffmpeg(&app, &children, None, &id, args, &out, seconds)?;
        }
        Ok(out.to_string_lossy().into_owned())
    })
    .await
    .map_err(err)?
}

/// Splits "shot.0042.png" into ("shot.", 42, 4 digits, "png").
fn sequence_parts(name: &str) -> Option<(String, u64, usize, String)> {
    let (stem, ext) = name.rsplit_once('.')?;
    let digits = stem.chars().rev().take_while(char::is_ascii_digit).count();
    if digits == 0 {
        return None;
    }
    let (prefix, number) = stem.split_at(stem.len() - digits);
    Some((prefix.to_owned(), number.parse().ok()?, digits, ext.to_owned()))
}

/// Turns a numbered image sequence into a video, starting at the picked frame.
#[tauri::command]
async fn conform_sequence(app: AppHandle, state: State<'_, AppState>, id: String, first: String, fps: f64) -> Result<String, String> {
    let children = state.children.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let first_path = PathBuf::from(&first);
        let dir = first_path.parent().ok_or("no folder")?.to_path_buf();
        let name = first_path.file_name().and_then(|n| n.to_str()).ok_or("bad file name")?;
        let (prefix, start, digits, ext) = sequence_parts(name).ok_or("The file name has no frame number.")?;
        let frame = |n: u64| dir.join(format!("{prefix}{n:0digits$}.{ext}"));
        let count = (start..).take_while(|n| frame(*n).is_file()).count();
        let out = cache_file(&app, &first_path, &format!("{count}@{fps}"))?;
        if !out.exists() {
            let pattern = dir.join(format!("{}%0{digits}d.{ext}", prefix.replace('%', "%%")));
            let mut args: Vec<String> = Vec::new();
            if ext.eq_ignore_ascii_case("exr") {
                args.extend(["-apply_trc", "iec61966_2_1"].map(String::from));
            }
            args.extend(["-framerate".into(), fps.to_string(), "-start_number".into(), start.to_string(), "-i".into()]);
            args.push(pattern.to_string_lossy().into_owned());
            args.extend(H264.map(String::from));
            run_ffmpeg(&app, &children, None, &id, args, &out, count as f64 / fps)?;
        }
        Ok(out.to_string_lossy().into_owned())
    })
    .await
    .map_err(err)?
}

fn part_path(path: &str) -> PathBuf {
    PathBuf::from(format!("{path}.part"))
}

#[tauri::command]
fn export_open(state: State<'_, AppState>, path: String) -> Result<u32, String> {
    let part = part_path(&path);
    let file = File::create(&part).map_err(err)?;
    let id = state.next_export.fetch_add(1, Ordering::Relaxed) + 1;
    state.exports.lock().unwrap().insert(id, (file, part));
    Ok(id)
}

fn header_number(request: &Request<'_>, name: &str) -> Result<u64, String> {
    request
        .headers()
        .get(name)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse().ok())
        .ok_or_else(|| format!("missing header {name}"))
}

/// Writes one chunk of an export; the body is the raw bytes, the position comes in the headers.
#[tauri::command(async)]
fn export_write(request: Request<'_>, state: State<'_, AppState>) -> Result<(), String> {
    let InvokeBody::Raw(data) = request.body() else {
        return Err("expected raw bytes".into());
    };
    let id = header_number(&request, "x-id")? as u32;
    let position = header_number(&request, "x-pos")?;
    let mut exports = state.exports.lock().unwrap();
    let (file, _) = exports.get_mut(&id).ok_or("unknown export")?;
    file.seek(SeekFrom::Start(position)).map_err(err)?;
    file.write_all(data).map_err(err)
}

/// Moves the finished export into place, with the index at the front when FFmpeg is available.
#[tauri::command(async)]
fn export_finish(state: State<'_, AppState>, id: u32, path: String) -> Result<(), String> {
    let (file, part) = state.exports.lock().unwrap().remove(&id).ok_or("unknown export")?;
    file.sync_all().map_err(err)?;
    drop(file);
    let remux = tool("ffmpeg")
        .args(["-y", "-nostdin", "-loglevel", "error", "-i"])
        .arg(&part)
        .args(["-c", "copy", "-movflags", "+faststart", "-f", "mp4"])
        .arg(&path)
        .status();
    if matches!(remux, Ok(status) if status.success()) {
        let _ = fs::remove_file(&part);
        return Ok(());
    }
    let _ = fs::remove_file(&path);
    fs::rename(&part, &path).map_err(err)
}

/// Hardware encoders first; the software one works wherever FFmpeg was built with it.
const HEVC_ENCODERS: [&str; 4] = ["hevc_nvenc", "hevc_amf", "hevc_qsv", "libx265"];

/// Turns a finished H.264 export into H.265 with the first FFmpeg encoder that works on this computer.
/// Returns that encoder's name, or an empty string when none worked and the H.264 file was kept instead.
#[tauri::command]
async fn export_convert(
    app: AppHandle,
    state: State<'_, AppState>,
    id: u32,
    path: String,
    bitrate: u64,
    seconds: f64,
) -> Result<String, String> {
    let (file, part) = state.exports.lock().unwrap().remove(&id).ok_or("unknown export")?;
    file.sync_all().map_err(err)?;
    drop(file);
    let children = state.children.clone();
    let running = state.converting.clone();
    let cancelled = state.convert_cancelled.clone();
    cancelled.store(false, Ordering::Relaxed);
    tauri::async_runtime::spawn_blocking(move || {
        let out = PathBuf::from(&path);
        let event = format!("export-{id}");
        for encoder in HEVC_ENCODERS {
            if cancelled.load(Ordering::Relaxed) {
                break;
            }
            let mut args: Vec<String> = vec!["-i".into(), part.to_string_lossy().into_owned()];
            args.extend(["-map", "0:v:0", "-map", "0:a:0?", "-c:v", encoder, "-b:v"].map(String::from));
            args.push(bitrate.to_string());
            args.extend(["-pix_fmt", "yuv420p", "-tag:v", "hvc1", "-c:a", "copy"].map(String::from));
            if encoder == "libx265" {
                args.extend(["-preset", "fast", "-x265-params", "log-level=error"].map(String::from));
            }
            if run_ffmpeg(&app, &children, Some(&running), &event, args, &out, seconds).is_ok() {
                let _ = fs::remove_file(&part);
                return Ok(encoder.to_owned());
            }
        }
        if cancelled.load(Ordering::Relaxed) {
            let _ = fs::remove_file(&part);
            return Err("cancelled".into());
        }
        let _ = fs::remove_file(&out);
        fs::rename(&part, &out).map_err(err)?;
        Ok(String::new())
    })
    .await
    .map_err(err)?
}

/// Drops an export that is being written, or stops the conversion that follows it.
#[tauri::command]
fn export_abort(state: State<'_, AppState>, id: u32) {
    if let Some((file, part)) = state.exports.lock().unwrap().remove(&id) {
        drop(file);
        let _ = fs::remove_file(part);
    }
    state.convert_cancelled.store(true, Ordering::Relaxed);
    let pid = state.converting.swap(0, Ordering::Relaxed);
    if pid != 0 {
        if let Some(mut child) = state.children.lock().unwrap().remove(&pid) {
            let _ = child.kill();
        }
    }
}

/// Drops unfinished exports and stops every FFmpeg.
fn clean_up(app: &AppHandle) {
    let state = app.state::<AppState>();
    for (_, (file, part)) in state.exports.lock().unwrap().drain() {
        drop(file);
        let _ = fs::remove_file(part);
    }
    for (_, mut child) in state.children.lock().unwrap().drain() {
        let _ = child.kill();
    }
}

fn main() {
    let args: Vec<String> = std::env::args_os().skip(1).map(|a| a.to_string_lossy().into_owned()).collect();
    let (project, job) = match launch::parse(&args) {
        Ok(Launch::Window(project)) => (project, None),
        Ok(Launch::Export(job)) => (None, Some(job)),
        Ok(Launch::Register) => std::process::exit(if launch::register(true) { 0 } else { launch::EXIT_FAILED }),
        Err(message) => {
            let _ = writeln!(std::io::stderr(), "{message}\n\n{}", launch::USAGE);
            std::process::exit(launch::EXIT_USAGE);
        }
    };
    let profile = launch::profile();
    let mut held = None;
    if job.is_none() {
        held = launch::claim(&profile, project.as_deref());
        if held.is_none() {
            return;
        }
        // Copies with a profile of their own are for scripts and leave the file type alone.
        if !cfg!(debug_assertions) && std::env::var_os("WEBVIEW2_USER_DATA_FOLDER").is_none() {
            std::thread::spawn(|| launch::register(false));
        }
    }
    let launch_state = LaunchState::new(project, job.clone()).unwrap_or_else(|message| {
        let _ = writeln!(std::io::stderr(), "{message}");
        std::process::exit(launch::EXIT_USAGE);
    });
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::default())
        .manage(launch_state)
        .setup(move |app| {
            if let Some(job) = &job {
                launch::watch_time(app.handle().clone(), job.minutes(), clean_up);
            } else {
                launch::watch_requests(app.handle().clone(), profile.clone());
            }
            let config = app.config().app.windows[0].clone();
            // The web view of a copy that has just closed can hold the profile for a few seconds more.
            for attempt in 1.. {
                let mut window = WebviewWindowBuilder::from_config(app.handle(), &config)?;
                if job.is_some() {
                    window = window.visible(false).data_directory(profile.join("export"));
                }
                match window.build() {
                    Ok(_) => break,
                    Err(_) if attempt < WINDOW_ATTEMPTS => std::thread::sleep(Duration::from_millis(500)),
                    Err(e) => {
                        app.state::<LaunchState>().line(&format!("failed: {e}"));
                        std::process::exit(launch::EXIT_FAILED);
                    }
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            read_text,
            write_text,
            file_exists,
            remove_file,
            autosave_path,
            reveal,
            ffmpeg_version,
            conform,
            conform_sequence,
            export_open,
            export_write,
            export_finish,
            export_convert,
            export_abort,
            launch::take_project,
            launch::export_job,
            launch::job_log,
            launch::job_exit,
        ])
        .build(tauri::generate_context!())
        .expect("Kesit could not start")
        .run(move |app, event| {
            let _ = &held;
            if let RunEvent::Exit = event {
                clean_up(app);
                let state = app.state::<LaunchState>();
                if state.job.is_some() {
                    std::process::exit(state.code.load(Ordering::Relaxed));
                }
            }
        });
}
