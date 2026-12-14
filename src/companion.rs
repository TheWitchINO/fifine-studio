//! Optional local integrations and the compact window. No network listener.
use std::{
    path::Path,
    sync::{mpsc, Mutex},
    thread,
};
use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, PhysicalSize, State, WebviewWindow,
};
use windows::{
    core::{Interface, HSTRING},
    Win32::{
        Foundation::{
            CloseHandle, GetLastError, ERROR_ALREADY_EXISTS, HANDLE, WAIT_FAILED, WAIT_TIMEOUT,
        },
        System::{Com::*, Threading::*},
        UI::Shell::{IShellLinkW, ShellLink},
    },
};

struct Layout {
    pos: PhysicalPosition<i32>,
    size: PhysicalSize<u32>,
    maximized: bool,
    top: bool,
}
#[derive(Default)]
pub struct Compact(Mutex<Option<Layout>>);
fn resize(
    w: &WebviewWindow,
    old: &mut Option<Layout>,
    active: bool,
    pin: bool,
) -> tauri::Result<()> {
    if active {
        if old.is_none() {
            let maximized = w.is_maximized()?;
            if maximized {
                w.unmaximize()?;
            }
            *old = Some(Layout {
                pos: w.outer_position()?,
                size: w.inner_size()?,
                maximized,
                top: w.is_always_on_top()?,
            });
            w.set_min_size(Some(LogicalSize::new(390., 345.)))?;
            w.set_size(LogicalSize::new(490., 395.))?;
        }
        w.set_always_on_top(pin)?;
    } else if let Some(layout) = old.as_ref() {
        if w.is_maximized()? {
            w.unmaximize()?;
        }
        w.set_always_on_top(layout.top)?;
        w.set_position(layout.pos)?;
        w.set_min_size(Some(LogicalSize::new(1100., 700.)))?;
        w.set_size(layout.size)?;
        if layout.maximized {
            w.maximize()?;
        }
        *old = None;
    }
    Ok(())
}
#[tauri::command]
pub fn compact_window(
    window: WebviewWindow,
    state: State<'_, Compact>,
    active: bool,
    pin: bool,
) -> Result<(), String> {
    let mut old = state.0.lock().map_err(|_| "Window state unavailable")?;
    if let Err(e) = resize(&window, &mut old, active, pin) {
        let _ = resize(&window, &mut old, false, false);
        return Err(e.to_string());
    }
    Ok(())
}

// The command-line client can only signal slots 1–12 or stop. No path, script,
// audio data or profile commands cross this boundary.
fn event_name(i: u32) -> HSTRING {
    HSTRING::from(format!(r"Local\FifineStudio-Soundboard-v1-{i}"))
}
fn argument(value: &str) -> Option<u32> {
    if value == "--stop-sounds" {
        return Some(0);
    }
    let slot = value.strip_prefix("--pad=")?.parse::<u32>().ok()?;
    (1..=12).contains(&slot).then_some(slot)
}
pub fn dispatch_cli() {
    let Some(value) = std::env::args_os().nth(1) else {
        return;
    };
    let value = value.to_string_lossy();
    if !value.starts_with("--pad") && !value.starts_with("--stop-sounds") {
        return;
    }
    let Some(slot) = argument(&value) else {
        std::process::exit(2)
    };
    let ok = unsafe {
        OpenEventW(EVENT_MODIFY_STATE, false, &event_name(slot)).is_ok_and(|e| {
            let ok = SetEvent(e).is_ok();
            let _ = CloseHandle(e);
            ok
        })
    };
    std::process::exit(if ok { 0 } else { 3 });
}
struct Handles(Vec<HANDLE>);
impl Drop for Handles {
    fn drop(&mut self) {
        for item in self.0.drain(..) {
            unsafe {
                let _ = CloseHandle(item);
            }
        }
    }
}
impl Handles {
    fn open() -> Result<Self, String> {
        let mut events = Self(Vec::new());
        for i in 0..=12 {
            let name = event_name(i);
            let e =
                unsafe { CreateEventW(None, false, false, &name) }.map_err(|e| e.to_string())?;
            let exists = unsafe { GetLastError() } == ERROR_ALREADY_EXISTS;
            events.0.push(e);
            if exists {
                return Err("Another copy of Studio is handling the pads".into());
            }
        }
        Ok(events)
    }
}
#[derive(Default)]
pub struct Deck(Mutex<Option<(mpsc::Sender<()>, thread::JoinHandle<()>)>>);
#[tauri::command]
pub fn sound_deck(app: AppHandle, state: State<'_, Deck>, enabled: bool) -> Result<(), String> {
    let mut lock = state.0.lock().map_err(|_| "Deck unavailable")?;
    if !enabled {
        if let Some((tx, worker)) = lock.take() {
            let _ = tx.send(());
            let _ = worker.join();
        }
        return Ok(());
    }
    if lock.is_some() {
        return Ok(());
    }
    let (tx, rx) = mpsc::channel();
    let (reply, ready) = mpsc::channel();
    let worker = thread::spawn(move || {
        let events = match Handles::open() {
            Ok(events) => events,
            Err(e) => {
                let _ = reply.send(Err(e));
                return;
            }
        };
        let _ = reply.send(Ok(()));
        loop {
            let result = unsafe { WaitForMultipleObjects(&events.0, false, 100) };
            if result == WAIT_FAILED || !matches!(rx.try_recv(), Err(mpsc::TryRecvError::Empty)) {
                return;
            }
            if result != WAIT_TIMEOUT && result.0 <= 12 {
                let _ = app.emit("sound-pad", result.0);
            }
        }
    });
    ready.recv().map_err(|_| "Deck unavailable")??;
    *lock = Some((tx, worker));
    Ok(())
}

fn shortcuts(dir: &Path, exe: &Path) -> windows::core::Result<()> {
    unsafe {
        let target = HSTRING::from(exe.as_os_str());
        for i in 0..=12 {
            let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
            link.SetPath(&target)?;
            let (name, args) = if i == 0 {
                ("Stop sounds".to_string(), "--stop-sounds".to_string())
            } else {
                (format!("Pad {i:02}"), format!("--pad={i}"))
            };
            link.SetArguments(&HSTRING::from(args))?;
            let file: IPersistFile = link.cast()?;
            file.Save(
                &HSTRING::from(dir.join(format!("{name}.lnk")).as_os_str()),
                true,
            )?;
        }
        Ok(())
    }
}
#[tauri::command]
pub async fn sound_shortcuts(app: AppHandle) -> Result<String, String> {
    let path = app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("Soundboard shortcuts");
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&path).map_err(|e| e.to_string())?;
    thread::spawn(move || unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED)
            .ok()
            .map_err(|e| e.to_string())?;
        let result = shortcuts(&path, &exe);
        CoUninitialize();
        result.map_err(|e| e.to_string())?;
        Ok(path.to_string_lossy().into_owned())
    })
    .join()
    .map_err(|_| "Shortcut creation failed")?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cli_is_limited_to_sound_controls() {
        for value in [
            "--pad=0",
            "--pad=13",
            "--pad=a",
            "--stop-sounds other",
            "--pad=-1",
        ] {
            assert_eq!(argument(value), None);
        }
        assert_eq!(argument("--pad=12"), Some(12));
        assert_eq!(argument("--stop-sounds"), Some(0));
    }
    #[test]
    fn create_local_shortcuts() {
        let folder = tempfile::tempdir().unwrap();
        unsafe {
            CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok().unwrap();
            shortcuts(folder.path(), &std::env::current_exe().unwrap()).unwrap();
            CoUninitialize();
        }
        assert_eq!(std::fs::read_dir(folder.path()).unwrap().count(), 13);
        assert!(folder.path().join("Pad 12.lnk").exists());
    }
}

// One Studio per Windows session and WebView data directory. An isolated
// preview profile must never activate the user's normal Studio window.
pub struct Instance(HANDLE);
// A kernel event is not thread-affine. Only the owner closes the handle.
unsafe impl Send for Instance {}
impl Drop for Instance {
    fn drop(&mut self) {
        unsafe {
            let _ = CloseHandle(self.0);
        }
    }
}
impl Instance {
    pub fn claim() -> windows::core::Result<Option<Self>> {
        use std::hash::{DefaultHasher, Hash, Hasher};
        let mut hash = DefaultHasher::new();
        std::env::var_os("WEBVIEW2_USER_DATA_FOLDER").hash(&mut hash);
        let name = HSTRING::from(format!(r"Local\FifineStudio-Activate-{:x}", hash.finish()));
        unsafe {
            let event = Self(CreateEventW(None, false, false, &name)?);
            if GetLastError() == ERROR_ALREADY_EXISTS {
                if !std::env::args_os().any(|a| a == "--tray") {
                    SetEvent(event.0)?;
                }
                return Ok(None);
            }
            Ok(Some(event))
        }
    }
    pub fn listen(self, app: AppHandle) {
        thread::spawn(move || self.wait(app));
    }
    fn wait(self, app: AppHandle) {
        use windows::Win32::Foundation::WAIT_OBJECT_0;
        while unsafe { WaitForSingleObject(self.0, INFINITE) } == WAIT_OBJECT_0 {
            crate::show_main_window(&app);
        }
    }
}
