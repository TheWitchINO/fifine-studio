//! Soundboard clips are decoded once in the WebView, then mixed here at 48 kHz.
//! A single shared-mode render client handles all pads, including in the tray.
use serde::{Deserialize, Serialize};
use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
    thread,
    time::{Duration, Instant},
};
use tauri::{
    ipc::{InvokeBody, Request},
    AppHandle, Emitter, Manager, State,
};
use windows::Win32::{Media::Audio::*, System::Com::*};

const SLOTS: usize = 12;
const RATE: usize = 48000;
#[derive(Clone, Deserialize)]
pub struct Play {
    slot: usize,
    title: String,
    start: usize,
    end: usize,
    level: u8,
    repeat: bool,
}
struct Track {
    spec: Play,
    at: usize,
}
#[derive(Default)]
struct Mixer {
    samples: [Vec<i16>; SLOTS],
    tracks: [Option<Track>; SLOTS],
    master: u8,
    exclusive: bool,
    output: String,
    route: u64,
    running: bool,
    caption: Option<PathBuf>,
    last: String,
}
#[derive(Clone, Default)]
pub struct Board(Arc<Mutex<Mixer>>);
#[derive(Clone, Serialize)]
struct Progress {
    positions: [Option<f32>; SLOTS],
    error: Option<String>,
}
impl Mixer {
    fn load(&mut self, slot: usize, pcm: &[u8]) -> Result<(), String> {
        if slot >= SLOTS || pcm.len() > RATE * 4 * 30 || !pcm.len().is_multiple_of(4) {
            return Err("Invalid stereo PCM".into());
        }
        self.tracks[slot] = None;
        self.samples[slot] = pcm
            .as_chunks::<2>()
            .0
            .iter()
            .map(|b| i16::from_le_bytes(*b))
            .collect();
        Ok(())
    }
    fn play(&mut self, p: Play) -> Result<(), String> {
        let i = p.slot;
        if i >= SLOTS
            || p.level > 100
            || p.title.chars().count() > 80
            || p.start >= p.end
            || p.end > self.samples[i].len() / 2
        {
            return Err("Invalid pad or trim range".into());
        }
        if self.exclusive {
            self.tracks.fill_with(|| None);
        }
        self.tracks[i] = Some(Track {
            at: p.start,
            spec: p,
        });
        Ok(())
    }
    fn mix(&mut self, out: &mut [f32]) {
        out.fill(0.);
        for (i, t) in self.tracks.iter_mut().enumerate() {
            let Some(track) = t else { continue };
            let p = &track.spec;
            let gain = (p.level as f32 * self.master as f32) / (10000. * 32768.);
            let fade = 144.min((p.end - p.start) / 2).max(1);
            for pair in out.as_chunks_mut::<2>().0 {
                let envelope =
                    fade.min(track.at - p.start + 1).min(p.end - track.at) as f32 / fade as f32;
                for (ch, s) in pair.iter_mut().enumerate() {
                    *s += self.samples[i][track.at * 2 + ch] as f32 * gain * envelope;
                }
                track.at += 1;
                if track.at == p.end {
                    if p.repeat {
                        track.at = p.start;
                    } else {
                        *t = None;
                        break;
                    }
                }
            }
        }
        for sample in out {
            *sample = sample.clamp(-1., 1.);
        }
    }
    fn progress(&self, error: Option<String>) -> Progress {
        Progress {
            positions: std::array::from_fn(|i| {
                self.tracks[i]
                    .as_ref()
                    .map(|t| (t.at - t.spec.start) as f32 / (t.spec.end - t.spec.start) as f32)
            }),
            error,
        }
    }
    fn caption(&mut self) -> Result<(), String> {
        let Some(path) = &self.caption else {
            return Ok(());
        };
        let text = self
            .tracks
            .iter()
            .flatten()
            .map(|t| t.spec.title.replace(['\n', '\r'], " "))
            .collect::<Vec<_>>()
            .join("  •  ");
        if text != self.last {
            std::fs::write(path, &text).map_err(|e| e.to_string())?;
            self.last = text;
        }
        Ok(())
    }
}
impl Board {
    fn lock(&self) -> std::sync::MutexGuard<'_, Mixer> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }
    pub fn stop(&self, app: &AppHandle) {
        let mut m = self.lock();
        m.tracks.fill_with(|| None);
        m.route = m.route.wrapping_add(1);
        let err = m.caption().err();
        let _ = app.emit("sound-progress", m.progress(err));
    }
    fn run(&self, app: &AppHandle) {
        loop {
            let (output, route) = {
                let m = self.lock();
                (m.output.clone(), m.route)
            };
            let result = self.stream(app, output, route);
            let mut m = self.lock();
            let mut error = None;
            if route == m.route {
                if let Err(e) = result {
                    m.tracks.fill_with(|| None);
                    error = Some(format!("WASAPI · {e}"));
                }
            }
            if m.tracks.iter().any(Option::is_some) {
                continue;
            }
            m.running = false;
            let caption_error = m.caption().err();
            let error = error.or(caption_error);
            let _ = app.emit("sound-progress", m.progress(error));
            break;
        }
    }
    fn stream(&self, app: &AppHandle, output: String, route: u64) -> windows::core::Result<()> {
        struct Apartment;
        impl Drop for Apartment {
            fn drop(&mut self) {
                unsafe { CoUninitialize() }
            }
        }
        unsafe {
            CoInitializeEx(None, COINIT_MULTITHREADED).ok()?;
            let _apartment = Apartment;
            let api = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
            let client = crate::voice::shared_client(&api, &output, eRender, false, 2)?;
            let sink: IAudioRenderClient = client.GetService()?;
            let capacity = client.GetBufferSize()?;
            let mut started = false;
            let mut stamp = Instant::now() - Duration::from_secs(1);
            loop {
                let padding = client.GetCurrentPadding()?;
                {
                    let mut m = self.lock();
                    if m.route != route {
                        break;
                    }
                    if stamp.elapsed() >= Duration::from_millis(40) {
                        let error = m.caption().err();
                        let _ = app.emit("sound-progress", m.progress(error));
                        stamp = Instant::now();
                    }
                    if m.tracks.iter().all(Option::is_none) {
                        if padding == 0 {
                            break;
                        }
                    } else {
                        // Keep at most 25 ms queued to limit pad and stop latency.
                        let n = capacity.min(1200).saturating_sub(padding);
                        if n > 0 {
                            let data = sink.GetBuffer(n)?;
                            m.mix(std::slice::from_raw_parts_mut(
                                data.cast::<f32>(),
                                n as usize * 2,
                            ));
                            sink.ReleaseBuffer(n, 0)?;
                            if !started {
                                client.Start()?;
                                started = true;
                            }
                        }
                    }
                }
                thread::sleep(Duration::from_millis(4));
            }
        }
        Ok(())
    }
}
#[tauri::command]
pub fn sound_load(request: Request<'_>, board: State<'_, Board>) -> Result<(), String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("PCM required".into());
    };
    let (slot, pcm) = bytes.split_first().ok_or("Missing slot")?;
    board.lock().load(*slot as usize, pcm)
}
#[tauri::command]
pub fn sound_play(spec: Play, board: State<'_, Board>, app: AppHandle) -> Result<(), String> {
    let mut m = board.lock();
    m.play(spec)?;
    if !m.running {
        m.running = true;
        let worker = board.inner().clone();
        thread::spawn(move || worker.run(&app));
    }
    Ok(())
}
#[tauri::command]
pub fn sound_stop(
    slot: Option<usize>,
    board: State<'_, Board>,
    app: AppHandle,
) -> Result<(), String> {
    if let Some(i) = slot {
        let mut m = board.lock();
        *m.tracks.get_mut(i).ok_or("Invalid pad")? = None;
        let _ = app.emit("sound-progress", m.progress(None));
    } else {
        board.stop(&app);
    }
    Ok(())
}
#[tauri::command]
pub fn sound_setup(
    master: u8,
    exclusive: bool,
    output: String,
    board: State<'_, Board>,
    app: AppHandle,
) {
    if board.lock().output != output {
        board.stop(&app);
    }
    let mut m = board.lock();
    m.output = output;
    m.exclusive = exclusive;
    m.master = master.min(100);
}
#[tauri::command]
pub fn sound_obs(enabled: bool, board: State<'_, Board>, app: AppHandle) -> Result<String, String> {
    let mut m = board.lock();
    if !enabled {
        if let Some(path) = &m.caption {
            std::fs::write(path, []).map_err(|e| e.to_string())?;
        }
        m.caption = None;
        m.last.clear();
        return Ok(String::new());
    }
    let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join("soundboard-now-playing.txt");
    std::fs::write(&path, []).map_err(|e| e.to_string())?;
    m.caption = Some(path.clone());
    m.last.clear();
    m.caption()?;
    Ok(path.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn pad(slot: usize) -> Play {
        Play {
            slot,
            title: format!("Pad {slot}"),
            start: 1,
            end: 3,
            level: 100,
            repeat: false,
        }
    }
    fn mixer() -> Mixer {
        let mut m = Mixer {
            master: 100,
            ..Default::default()
        };
        let pcm: Vec<_> = [123i16, 456, 24576, -24576, -16384, 16384, 345, 987]
            .into_iter()
            .flat_map(i16::to_le_bytes)
            .collect();
        for i in 0..2 {
            m.load(i, &pcm).unwrap();
        }
        m
    }
    #[test]
    fn stereo_trim_gain_and_repeat() {
        let mut m = mixer();
        m.master = 50;
        m.play(Play {
            level: 50,
            repeat: true,
            ..pad(0)
        })
        .unwrap();
        let mut out = [0.; 6];
        m.mix(&mut out);
        assert_eq!(out, [0.1875, -0.1875, -0.125, 0.125, 0.1875, -0.1875]);
        assert_eq!(m.progress(None).positions[0], Some(0.5));
        m.load(0, &[]).unwrap();
        m.mix(&mut out);
        assert_eq!(out, [0.; 6]);
    }
    #[test]
    fn overlap_limiter_and_exclusive_playback() {
        let mut m = mixer();
        let mut out = [0.; 6];
        m.play(pad(0)).unwrap();
        m.play(pad(1)).unwrap();
        m.mix(&mut out);
        assert_eq!(out, [1., -1., -1., 1., 0., 0.]);
        assert!(m.tracks.iter().all(Option::is_none));
        m.exclusive = true;
        m.play(pad(0)).unwrap();
        assert!(m.play(Play { end: 5, ..pad(1) }).is_err());
        assert!(m.play(pad(SLOTS)).is_err());
        assert!(m.load(0, &[1, 2]).is_err());
        assert!(m.tracks[0].is_some());
        m.play(pad(1)).unwrap();
        assert!(m.tracks[0].is_none());
        assert!(m.tracks[1].is_some());
    }
    #[test]
    fn obs_lists_active_titles_and_clears_after_playback() {
        let mut m = mixer();
        let file = std::env::temp_dir().join(format!("studio-obs-{}.txt", std::process::id()));
        m.caption = Some(file.clone());
        m.play(Play {
            title: "Звук\n1".into(),
            ..pad(0)
        })
        .unwrap();
        m.play(pad(1)).unwrap();
        m.caption().unwrap();
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "Звук 1  •  Pad 1");
        m.mix(&mut [0.; 6]);
        m.caption().unwrap();
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "");
        std::fs::remove_file(file).unwrap();
    }
}
