//! A single time base and colour surface shared by the preview and all selected HID writers.
use crate::{
    effect_engine::Rgb,
    screen,
    spectrum::{Levels, Spectrum, BANDS},
    state::AppState,
};
use serde::{Deserialize, Serialize};
use std::{
    sync::{Arc, Mutex},
    thread,
    time::{Duration, Instant},
};
use tauri::{Manager, State};
pub const W: usize = 42;
pub const H: usize = 12;
#[derive(Clone, Copy, Debug, Deserialize)]
pub struct Zone {
    pub x: u8,
    pub y: u8,
    pub w: u8,
    pub h: u8,
    pub turn: u8,
}
impl Zone {
    pub fn valid(self) -> bool {
        self.w >= 5
            && self.h >= 5
            && self.x as u16 + self.w as u16 <= 100
            && self.y as u16 + self.h as u16 <= 100
            && self.turn < 4
    }
    pub fn index(self, x: f64, y: f64, w: usize, h: usize) -> usize {
        let (u, v) = match self.turn {
            1 => (1. - y, x),
            2 => (1. - x, 1. - y),
            3 => (y, 1. - x),
            _ => (x, y),
        };
        let ix = ((self.x as f64 + self.w as f64 * u) * (w - 1) as f64 / 100.).round() as usize;
        let iy = ((self.y as f64 + self.h as f64 * v) * (h - 1) as f64 / 100.).round() as usize;
        iy * w + ix
    }
}
#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Mode {
    Spectrum,
    Pulse,
    Wave,
}
#[derive(Clone, Copy, Deserialize)]
pub struct Tone {
    mode: Mode,
    colors: [Rgb; 2],
    sensitivity: u16,
    smooth: u8,
    brightness: u8,
    saturation: u16,
}
impl Tone {
    fn validate(self) -> Result<(), String> {
        if self.sensitivity > 300
            || self.smooth > 95
            || self.brightness > 100
            || self.saturation > 200
        {
            return Err("Invalid live parameters".into());
        }
        Ok(())
    }
}
#[derive(Clone, Copy, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    Demo,
    Audio,
    Screen,
}
#[derive(Default, Clone)]
pub struct Live(Arc<Mutex<Inner>>);
#[derive(Default)]
struct Inner {
    token: u32,
    active: bool,
    applied: bool,
    heartbeat: Option<Instant>,
    tone: Option<Tone>,
    frame: Option<Arc<Vec<Rgb>>>,
    seq: u64,
    error: Option<String>,
}
impl Live {
    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }
    pub fn frame(&self, id: u32) -> Option<Arc<Vec<Rgb>>> {
        let st = self.lock();
        if st.token == id && st.active {
            st.frame.clone()
        } else {
            None
        }
    }
    pub fn attach(&self, id: u32) {
        let mut st = self.lock();
        if st.token == id {
            st.applied = true;
        }
    }
    pub fn stop(&self) {
        let mut st = self.lock();
        st.active = false;
        st.frame = None;
        st.applied = false;
    }
}
#[derive(Serialize)]
pub struct Snapshot {
    active: bool,
    seq: u64,
    frame: Option<Vec<Rgb>>,
    error: Option<String>,
    targets: Vec<String>,
}
#[tauri::command]
pub fn live_read(id: u32, state: State<'_, AppState>) -> Snapshot {
    let targets = state
        .playback
        .lock()
        .unwrap()
        .iter()
        .filter(|h| h.live == Some(id))
        .map(|h| h.device_id.clone())
        .collect();
    let mut st = state.live.lock();
    let current = st.token == id;
    if current {
        st.heartbeat = Some(Instant::now());
    }
    Snapshot {
        active: current && st.active,
        seq: st.seq,
        frame: if current {
            st.frame.as_deref().cloned()
        } else {
            None
        },
        error: if current { st.error.clone() } else { None },
        targets,
    }
}
#[tauri::command]
pub fn live_tune(id: u32, tone: Tone, state: State<'_, AppState>) -> Result<(), String> {
    tone.validate()?;
    let mut st = state.live.lock();
    if st.token != id || !st.active {
        return Err("Live session ended".into());
    }
    st.tone = Some(tone);
    Ok(())
}
pub fn stop_current(state: State<'_, AppState>, preview_only: bool) {
    let id = state.live.lock().token;
    let _ = live_stop(id, preview_only, state);
}
#[tauri::command]
pub fn live_stop(id: u32, preview_only: bool, state: State<'_, AppState>) -> Result<(), String> {
    let _guard = state.transitions.lock().map_err(|_| "State unavailable")?;
    {
        let st = state.live.lock();
        if st.token != id || (preview_only && st.applied) {
            return Ok(());
        }
    }
    state.live.stop();
    stop_targets(&state, id)
}
#[tauri::command]
pub fn live_detach(
    id: u32,
    devices: Vec<String>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let _guard = state.transitions.lock().map_err(|_| "State unavailable")?;
    let ids: Vec<_> = state
        .playback
        .lock()
        .map_err(|_| "State unavailable")?
        .iter()
        .filter(|h| h.live == Some(id) && devices.contains(&h.device_id))
        .map(|h| h.device_id.clone())
        .collect();
    for device in ids {
        crate::commands::stop_playback_for_device(&state, &device)?;
    }
    Ok(())
}
fn stop_targets(state: &State<'_, AppState>, id: u32) -> Result<(), String> {
    let ids: Vec<_> = state
        .playback
        .lock()
        .map_err(|_| "State unavailable")?
        .iter()
        .filter(|h| h.live == Some(id))
        .map(|h| h.device_id.clone())
        .collect();
    for device in ids {
        crate::commands::stop_playback_for_device(state, &device)?;
    }
    Ok(())
}
#[tauri::command]
pub fn live_start(
    source: Source,
    endpoint: String,
    tone: Tone,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<u32, String> {
    tone.validate()?;
    if source != Source::Demo && endpoint.is_empty() {
        return Err("Select a source".into());
    }
    let _guard = state.transitions.lock().map_err(|_| "State unavailable")?;
    let mut st = state.live.lock();
    if st.active {
        return Err("Stop the current live source first".into());
    }
    let id = st.token.wrapping_add(1);
    *st = Inner {
        active: true,
        token: id,
        tone: Some(tone),
        heartbeat: Some(Instant::now()),
        ..Default::default()
    };
    drop(st);
    thread::spawn(move || {
        let state = app.state::<AppState>();
        let result = run(&state, id, source, endpoint);
        let Ok(_guard) = state.transitions.lock() else {
            return;
        };
        let mut st = state.live.lock();
        if st.token == id {
            st.active = false;
            st.applied = false;
            st.frame = None;
            st.error = result.err();
        }
        drop(st);
        let _ = stop_targets(&state, id);
    });
    Ok(id)
}

fn run(state: &AppState, id: u32, source: Source, endpoint: String) -> Result<(), String> {
    let mut screen = if source == Source::Screen {
        let display = screen::live_displays()
            .into_iter()
            .find(|d| d.id == endpoint)
            .ok_or("Display unavailable")?;
        Some((screen::Grid::new()?, display))
    } else {
        None
    };
    let mut audio = if source == Source::Audio {
        Some(Spectrum::open(&endpoint)?)
    } else {
        None
    };
    let start = Instant::now();
    let period = Duration::from_secs_f64(1. / if screen.is_some() { 30. } else { 60. });
    let mut next = start;
    let mut prev: Option<Arc<Vec<Rgb>>> = None;
    loop {
        let (tone, applied) = {
            let st = state.live.lock();
            if !st.active
                || st.token != id
                || (!st.applied
                    && st
                        .heartbeat
                        .is_none_or(|t| t.elapsed() > Duration::from_secs(5)))
            {
                break;
            }
            (st.tone.unwrap(), st.applied)
        };
        if applied {
            let _guard = state.transitions.lock().map_err(|_| "State unavailable")?;
            if !state
                .playback
                .lock()
                .map_err(|_| "State unavailable")?
                .iter()
                .any(|h| h.live == Some(id))
            {
                break;
            }
        }
        let pixels = if let Some((grid, d)) = &mut screen {
            grid.sample(d)?
        } else {
            let levels = if let Some(input) = &mut audio {
                input.read()?
            } else {
                demo(start.elapsed().as_secs_f32())
            };
            visualize(levels, tone)
        };
        let frame = Arc::new(process(
            pixels,
            tone,
            prev.as_deref().map(Vec::as_slice),
            source == Source::Screen,
        ));
        {
            let mut st = state.live.lock();
            if !st.active || st.token != id {
                break;
            }
            st.frame = Some(frame.clone());
            st.seq += 1;
        }
        prev = Some(frame);
        next += period;
        if let Some(wait) = next.checked_duration_since(Instant::now()) {
            thread::sleep(wait);
        } else {
            next = Instant::now();
        }
    }
    Ok(())
}
fn demo(t: f32) -> Levels {
    std::array::from_fn(|i| {
        let p = i as f32;
        let wave = (t * 3. + p * 0.55).sin() * 0.32 + (t * 5. - p * 1.35).cos() * 0.16 + 0.52;
        10f32.powf((wave - 1.) * 2.15)
    })
}
fn visualize(bands: Levels, tone: Tone) -> Vec<Rgb> {
    let levels = bands
        .map(|v| ((v * tone.sensitivity as f32 / 100.).max(1e-6).log10() / 2.5 + 1.).clamp(0., 1.));
    let peak = levels.iter().copied().fold(0., f32::max);
    let [Rgb(r, g, b), Rgb(u, v, w)] = tone.colors;
    let mut frame = Vec::with_capacity(W * H);
    for y in 0..H {
        let height = (H - 1 - y) as f32 / (H - 1) as f32;
        for x in 0..W {
            let pos = x as f32 / (W - 1) as f32;
            let freq = pos * (BANDS - 1) as f32;
            let lo = levels[freq.floor() as usize];
            let volume = lo + (levels[freq.ceil() as usize] - lo) * freq.fract();
            let (amount, mix) = match tone.mode {
                Mode::Spectrum => ((volume * H as f32 - (H - 1 - y) as f32).clamp(0., 1.), pos),
                Mode::Wave => (
                    (volume * (H as f32 / 2.) - ((height - 0.5).abs() * (H - 1) as f32 - 0.5))
                        .clamp(0., 1.),
                    pos,
                ),
                Mode::Pulse => (peak, peak),
            };
            // A one-row strip takes column peaks. Keep volume in the colour as well as the bar height.
            let amount = if matches!(tone.mode, Mode::Pulse) {
                amount
            } else {
                amount * volume.sqrt()
            };
            let channel =
                |a: u8, b: u8| ((a as f32 * (1. - mix) + b as f32 * mix) * amount).round() as u8;
            frame.push(Rgb(channel(r, u), channel(g, v), channel(b, w)));
        }
    }
    frame
}
fn process(mut pixels: Vec<Rgb>, tone: Tone, prev: Option<&[Rgb]>, screen: bool) -> Vec<Rgb> {
    let blend = if prev.is_none() {
        0.
    } else {
        tone.smooth as f32 / 100.
    };
    for (i, p) in pixels.iter_mut().enumerate() {
        let Rgb(r, g, b) = *p;
        let gray = 0.2126 * r as f32 + 0.7152 * g as f32 + 0.0722 * b as f32;
        let Rgb(a, c, d) = prev.map(|v| v[i]).unwrap_or_default();
        let scale = |v: u8, old: u8| {
            let x = if screen {
                gray + (v as f32 - gray) * tone.saturation as f32 / 100.
            } else {
                v as f32
            };
            let target = x.clamp(0., 255.) * tone.brightness as f32 / 100.;
            let mixed = (old as f32 * blend + target * (1. - blend)).round() as u8;
            if mixed == old && target.round() as u8 != old {
                if target > old as f32 {
                    old + 1
                } else {
                    old - 1
                }
            } else {
                mixed
            }
        };
        *p = Rgb(scale(r, a), scale(g, c), scale(b, d));
    }
    pixels
}

#[cfg(test)]
mod tests {
    use super::*;
    fn tone() -> Tone {
        Tone {
            mode: Mode::Spectrum,
            colors: [Rgb(255, 0, 0), Rgb(0, 0, 255)],
            brightness: 100,
            sensitivity: 100,
            smooth: 0,
            saturation: 100,
        }
    }
    #[test]
    fn spectrum_edges_and_silence() {
        for mode in [Mode::Pulse, Mode::Spectrum, Mode::Wave] {
            let t = Tone { mode, ..tone() };
            let black = visualize([0.; BANDS], t);
            assert_eq!(black, vec![Rgb(0, 0, 0); W * H]);
        }
        let mut levels = [0.; BANDS];
        levels[0] = 1.;
        let left = visualize(levels, tone());
        assert_eq!(left[0], Rgb(255, 0, 0));
        assert_eq!(left[W - 1], Rgb(0, 0, 0));
        let quiet = visualize([0.03; BANDS], tone());
        assert!(quiet[W * (H - 1)].0 > 0 && quiet[W * (H - 1)].0 < left[W * (H - 1)].0);
        levels[BANDS - 1] = 1.;
        assert_eq!(visualize(levels, tone())[W - 1], Rgb(0, 0, 255));
    }
    #[test]
    fn screen_filter_is_bounded_and_fades_to_black() {
        let t = Tone {
            smooth: 90,
            saturation: 0,
            ..tone()
        };
        let mut prev = process(vec![Rgb(255, 0, 0)], t, None, true);
        assert_eq!(prev[0], Rgb(54, 54, 54));
        for _ in 0..100 {
            prev = process(vec![Rgb(0, 0, 0)], t, Some(&prev), true);
        }
        assert_eq!(prev[0], Rgb(0, 0, 0));
        assert!(Tone { smooth: 100, ..t }.validate().is_err());
    }
    #[test]
    fn stale_source_cannot_feed_other_groups() {
        let live = Live::default();
        {
            let mut s = live.lock();
            s.active = true;
            s.token = 42;
            s.frame = Some(Arc::new(vec![Rgb::default(); W * H]));
        }
        assert!(live.frame(41).is_none());
        assert_eq!(live.frame(42).unwrap().len(), W * H);
        live.stop();
        assert!(live.frame(42).is_none());
    }
}
