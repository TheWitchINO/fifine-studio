//! Win32 thread-wide hotkeys and foreground transitions. No keyboard hook.
//! Only matching rule IDs leave the worker. Profile contents live in the editor.
use serde::Deserialize;
use std::{
    collections::{HashMap, HashSet},
    sync::mpsc::{self, RecvTimeoutError},
    time::{Duration, Instant},
};
use tauri::{
    menu::{MenuItem, Submenu},
    AppHandle, Emitter, State, Wry,
};
use windows::Win32::UI::{Input::KeyboardAndMouse::*, WindowsAndMessaging::*};

#[derive(Deserialize)]
pub struct Item {
    id: String,
    label: String,
    combo: Option<String>,
    exe: Option<String>,
}
type Job = (Vec<Item>, bool, tokio::sync::oneshot::Sender<Vec<String>>);
type Labels = Vec<(MenuItem<Wry>, &'static str, &'static str)>;
pub struct Automation {
    labels: Labels,
    channel: mpsc::Sender<Job>,
    actions: Submenu<Wry>,
    pause: MenuItem<Wry>,
}
fn chord(value: &str) -> Option<(HOT_KEY_MODIFIERS, u32)> {
    let (mods, key) = value.rsplit_once('+')?;
    let flags = match mods {
        "Ctrl+Alt" => MOD_CONTROL | MOD_ALT,
        "Ctrl+Shift" => MOD_CONTROL | MOD_SHIFT,
        "Alt+Shift" => MOD_ALT | MOD_SHIFT,
        _ => return None,
    };
    let code = match key.as_bytes() {
        [k @ (b'A'..=b'Z' | b'0'..=b'9')] => u32::from(*k),
        _ => {
            let n = key.strip_prefix('F')?.parse::<u32>().ok()?;
            if !(1..=11).contains(&n) || key != format!("F{n}") {
                return None;
            }
            0x6f + n
        }
    };
    Some((flags | MOD_NOREPEAT, code))
}
fn foreground() -> Option<String> {
    unsafe {
        let mut pid = 0;
        let window = GetForegroundWindow();
        if window.0.is_null() || GetWindowThreadProcessId(window, Some(&mut pid)) == 0 {
            return None;
        }
        crate::mixer::process_exe(pid).map(|name| name.to_lowercase())
    }
}
fn unregister(keys: &mut HashMap<i32, String>) {
    for (number, _) in keys.drain() {
        unsafe {
            let _ = UnregisterHotKey(None, number);
        }
    }
}
fn worker(app: AppHandle, rx: mpsc::Receiver<Job>) {
    let mut keys = HashMap::new();
    let mut apps = Vec::new();
    let mut last = None;
    let mut check = Instant::now();
    let mut pulse = Instant::now();
    let mut number = 1;
    loop {
        let wait = if keys.is_empty() { 250 } else { 32 };
        match rx.recv_timeout(Duration::from_millis(wait)) {
            Ok((entries, paused, result)) => {
                unregister(&mut keys);
                let mut failed = Vec::new();
                apps.clear();
                for item in entries {
                    if let Some(key) = item.combo {
                        number = number % 0xbffe + 1;
                        if let Some((mods, vk)) = chord(&key) {
                            if unsafe { RegisterHotKey(None, number, mods, vk) }.is_ok() {
                                keys.insert(number, item.id);
                                continue;
                            }
                        }
                        failed.push(item.id);
                    } else if let Some(exe) = item.exe {
                        if !paused {
                            apps.push((exe.to_lowercase(), item.id));
                        }
                    }
                }
                // A settings change does not constitute a transition to a different app.
                last = if apps.is_empty() { None } else { foreground() };
                let _ = result.send(failed);
            }
            Err(RecvTimeoutError::Disconnected) => break,
            Err(RecvTimeoutError::Timeout) => {}
        }
        if !keys.is_empty() {
            let mut msg = MSG::default();
            while unsafe { PeekMessageW(&mut msg, None, WM_HOTKEY, WM_HOTKEY, PM_REMOVE) }.as_bool()
            {
                if msg.message == WM_HOTKEY {
                    if let Some(id) = keys.get(&(msg.wParam.0 as i32)) {
                        let _ = app.emit("studio-action", format!("key:{id}"));
                    }
                }
            }
        }
        if !apps.is_empty() && check.elapsed() >= Duration::from_millis(650) {
            check = Instant::now();
            if let Some(current) = foreground() {
                if last.as_ref() != Some(&current) {
                    for (exe, id) in &apps {
                        if *exe == current {
                            let _ = app.emit("studio-action", format!("app:{id}"));
                        }
                    }
                    last = Some(current);
                }
            }
        }
        // Wake a hidden WebView without relying on throttled JavaScript timers.
        if pulse.elapsed() >= Duration::from_secs(5) {
            pulse = Instant::now();
            let _ = app.emit("studio-action", "tick");
        }
    }
    unregister(&mut keys);
}
impl Automation {
    pub fn new(
        app: AppHandle,
        actions: Submenu<Wry>,
        pause: MenuItem<Wry>,
        labels: Labels,
    ) -> Self {
        let (channel, rx) = mpsc::channel();
        std::thread::spawn(move || worker(app, rx));
        Self {
            labels,
            channel,
            actions,
            pause,
        }
    }
    fn menu(&self, app: &AppHandle, items: &[Item], paused: bool, ru: bool) -> tauri::Result<()> {
        for (item, en, local) in &self.labels {
            item.set_text(if ru { *local } else { *en })?;
        }
        for i in (0..self.actions.items()?.len()).rev() {
            self.actions.remove_at(i)?;
        }
        self.actions.set_text(if ru {
            "Быстрые действия"
        } else {
            "Quick actions"
        })?;
        self.pause.set_text(match (ru, paused) {
            (true, true) => "Возобновить автоматизацию",
            (true, false) => "Приостановить автоматизацию",
            (false, true) => "Resume automation",
            _ => "Pause automation",
        })?;
        for entry in items {
            let label: String = entry
                .label
                .chars()
                .filter(|c| !c.is_control())
                .take(82)
                .collect();
            let item = MenuItem::with_id(
                app,
                format!("quick:{}", entry.id),
                label.replace('&', "&&"),
                true,
                None::<&str>,
            )?;
            self.actions.append(&item)?;
        }
        self.actions.set_enabled(!items.is_empty())?;
        Ok(())
    }
}
#[tauri::command]
pub async fn automation_configure(
    app: AppHandle,
    state: State<'_, Automation>,
    items: Vec<Item>,
    paused: bool,
    ru: bool,
) -> Result<Vec<String>, String> {
    let mut ids = HashSet::new();
    if items.len() > 64
        || items.iter().any(|i| {
            i.id.is_empty()
                || i.id.len() > 72
                || !i.id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
                || !ids.insert(&i.id)
        })
    {
        return Err("Invalid automation list".into());
    }
    state
        .menu(&app, &items, paused, ru)
        .map_err(|e| e.to_string())?;
    let (tx, rx) = tokio::sync::oneshot::channel();
    state
        .channel
        .send((items, paused, tx))
        .map_err(|_| "Automation unavailable")?;
    rx.await.map_err(|_| "Automation unavailable".into())
}
#[tauri::command]
pub fn automation_show(app: AppHandle) {
    crate::show_main_window(&app);
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn supported_chords_require_modifiers() {
        for value in [
            "F12",
            "Ctrl+Alt+F12",
            "Alt+A",
            "Ctrl+Alt++",
            "Ctrl+Shift+F0",
            "Alt+Shift+F02",
            "Ctrl+Alt+aa",
        ] {
            assert!(chord(value).is_none());
        }
        assert_eq!(chord("Ctrl+Alt+F11").unwrap().1, 0x7a);
        assert_eq!(chord("Ctrl+Shift+9").unwrap().1, b'9' as u32);
        assert_eq!(chord("Alt+Shift+J").unwrap().1, b'J' as u32);
    }
    #[test]
    fn hotkey_collision_and_release() {
        let (mods, vk) = chord("Ctrl+Shift+F11").unwrap();
        unsafe {
            if RegisterHotKey(None, 101, mods, vk).is_err() {
                return;
            }
            let collision = RegisterHotKey(None, 102, mods, vk);
            UnregisterHotKey(None, 101).unwrap();
            assert!(collision.is_err());
            RegisterHotKey(None, 102, mods, vk).unwrap();
            UnregisterHotKey(None, 102).unwrap();
        }
    }
}
