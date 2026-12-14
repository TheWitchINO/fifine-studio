use serde::Serialize;
use std::sync::{Arc, Mutex};
use windows::{
    core::w,
    Win32::{
        Media::Audio::{
            eCapture, eConsole, eRender,
            Endpoints::{IAudioEndpointVolume, IAudioMeterInformation},
            IMMDeviceEnumerator, MMDeviceEnumerator,
        },
        System::{Com::*, Registry::*},
    },
};

#[derive(Default, Serialize, Clone, Copy)]
pub struct Levels {
    pub output: Option<f32>,
    pub input: Option<f32>,
    pub muted: Option<bool>,
}
pub type Audio = Arc<Mutex<Levels>>;
#[tauri::command]
pub fn audio_levels(state: tauri::State<'_, crate::state::AppState>) -> Levels {
    state.audio.lock().map(|l| *l).unwrap_or_default()
}

// Only aggregate peaks and endpoint mute are read. No waveform or samples are recorded.
pub fn watch_audio(audio: Audio) {
    std::thread::spawn(move || unsafe {
        if CoInitializeEx(None, COINIT_MULTITHREADED).is_err() {
            return;
        }
        loop {
            let Ok(api): windows::core::Result<IMMDeviceEnumerator> =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
            else {
                std::thread::sleep(std::time::Duration::from_secs(3));
                continue;
            };
            let output = api
                .GetDefaultAudioEndpoint(eRender, eConsole)
                .ok()
                .and_then(|d| d.Activate::<IAudioMeterInformation>(CLSCTX_ALL, None).ok());
            let input = api.GetDefaultAudioEndpoint(eCapture, eConsole).ok();
            let mic = input
                .as_ref()
                .and_then(|d| d.Activate::<IAudioMeterInformation>(CLSCTX_ALL, None).ok());
            let volume = input
                .as_ref()
                .and_then(|d| d.Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None).ok());
            for _ in 0..100 {
                let current = Levels {
                    output: output.as_ref().and_then(|m| m.GetPeakValue().ok()),
                    input: mic.as_ref().and_then(|m| m.GetPeakValue().ok()),
                    muted: volume
                        .as_ref()
                        .and_then(|v| v.GetMute().ok())
                        .map(|b| b.as_bool()),
                };
                if let Ok(mut l) = audio.lock() {
                    *l = current
                }
                std::thread::sleep(std::time::Duration::from_millis(25));
            }
        }
    });
}

#[tauri::command]
pub fn startup(enabled: Option<bool>) -> Result<bool, String> {
    let key = w!("Software\\Microsoft\\Windows\\CurrentVersion\\Run");
    let name = w!("FIFINE Studio");
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let command: Vec<u16> = format!("\"{}\" --tray\0", exe.display())
        .encode_utf16()
        .collect();
    unsafe {
        let mut data = [0u16; 2048];
        let mut size = std::mem::size_of_val(&data) as u32;
        let result = RegGetValueW(
            HKEY_CURRENT_USER,
            key,
            name,
            RRF_RT_REG_SZ,
            None,
            Some(data.as_mut_ptr().cast()),
            Some(&mut size),
        );
        let current = result.is_ok() && data.get(..size as usize / 2) == Some(command.as_slice());
        match enabled {
            None => Ok(current),
            Some(true) => {
                RegSetKeyValueW(
                    HKEY_CURRENT_USER,
                    key,
                    name,
                    REG_SZ.0,
                    Some(command.as_ptr().cast()),
                    (command.len() * 2) as u32,
                )
                .ok()
                .map_err(|e| e.to_string())?;
                Ok(true)
            }
            Some(false) => {
                if current {
                    RegDeleteKeyValueW(HKEY_CURRENT_USER, key, name)
                        .ok()
                        .map_err(|e| e.to_string())?;
                }
                Ok(false)
            }
        }
    }
}
