use serde::{Deserialize, Serialize};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::State;

use crate::effect_engine::{sample_to_device, Effect, EffectFrame, Rgb};
use crate::profiles::{bundled_profiles, DeviceProfile};
use crate::render::{RenderOptions, Renderer};
use crate::state::{AppState, Metrics, PlaybackHandle};

#[derive(Debug, Serialize)]
pub struct ConnectedDevice {
    pub id: String,
    pub name: String,
    pub profile_id: String,
    pub status: String,
    pub brightness: u8,
    pub vendor_id: u16,
    pub product_id: u16,
    pub interface_number: i32,
    pub capabilities: Vec<String>,
}

fn capabilities_for_profile(profile_id: &str) -> Vec<String> {
    let mut capabilities = vec!["rgb".into()];
    if profile_id == "am8-pro" {
        capabilities.extend(["mixer".into(), "configuration".into(), "eq".into()]);
    }
    capabilities
}

#[derive(Debug, Deserialize)]
pub struct SetEffectRequest {
    pub device_id: String,
    pub effect: Effect,
    #[serde(default)]
    pub render: RenderOptions,
    #[serde(default = "default_brightness")]
    pub brightness: u8,
    #[serde(default)]
    pub start_at_ms: Option<u64>,
    #[serde(default)]
    pub keep_existing: bool,
    #[serde(default)]
    pub replace_all: bool,
}

fn default_brightness() -> u8 {
    80
}

fn validate_effect(effect: &Effect) -> Result<(), String> {
    if effect.frames.is_empty() {
        return Err("effect must contain at least one frame".into());
    }
    if effect.fps == 0 || effect.fps > 240 {
        return Err("effect FPS must be between 1 and 240".into());
    }
    for (index, frame) in effect.frames.iter().enumerate() {
        if frame.pixels.len() != crate::effect_engine::SOURCE_PIXELS {
            return Err(format!(
                "frame {index} must contain {} RGB pixels",
                crate::effect_engine::SOURCE_PIXELS
            ));
        }
    }
    Ok(())
}

#[derive(Debug, Deserialize)]
pub struct PreviewRequest {
    pub effect: Effect,
    pub frame: usize,
    pub rows: usize,
    pub columns: usize,
}

#[derive(Debug, Deserialize)]
pub struct ConfigRequest {
    pub device_id: String,
    pub command: String,
    pub value: u8,
}

#[derive(Debug, Deserialize, Clone)]
pub struct EqPoint {
    pub filter_type: u16,
    pub frequency: f32,
    pub q: f32,
    pub gain: f32,
}

#[derive(Debug, Deserialize)]
pub struct EqRequest {
    pub device_id: String,
    pub channel: String,
    pub points: Vec<EqPoint>,
}

#[derive(Clone, Copy)]
enum FeifanLayout {
    Matrix {
        header: &'static [u8],
        positions: &'static [(usize, usize)],
        order: &'static str,
    },
    Linear {
        header: &'static [u8],
        count: usize,
        reverse: bool,
        order: &'static str,
    },
    LegacyStrip {
        count: usize,
    },
    LegacyStripChannels {
        counts: &'static [usize],
    },
}

const AM8_POSITIONS: &[(usize, usize)] = &[
    (0, 1),
    (0, 0),
    (0, 0),
    (2, 0),
    (5, 0),
    (5, 0),
    (5, 1),
    (5, 2),
    (5, 2),
    (2, 2),
    (0, 2),
    (0, 2),
];

const AM9_POSITIONS: &[(usize, usize)] = &[
    (0, 2),
    (0, 0),
    (0, 0),
    (2, 0),
    (4, 0),
    (4, 0),
    (4, 2),
    (4, 5),
    (4, 5),
    (2, 5),
    (0, 5),
    (0, 5),
];

const AM68_POSITIONS: &[(usize, usize)] = &[
    (3, 0),
    (4, 1),
    (4, 2),
    (4, 3),
    (3, 4),
    (2, 4),
    (1, 4),
    (0, 3),
    (0, 2),
    (0, 1),
    (1, 0),
    (2, 0),
];

const K688X_POSITIONS: &[(usize, usize)] = &[
    (0, 0),
    (5, 1),
    (5, 2),
    (5, 0),
    (2, 0),
    (0, 0),
    (0, 2),
    (0, 2),
    (2, 2),
    (2, 2),
    (0, 0),
];

const K688X_WIRELESS_POSITIONS: &[(usize, usize)] = &[
    (0, 1),
    (0, 0),
    (0, 0),
    (2, 0),
    (5, 0),
    (5, 0),
    (5, 1),
    (5, 2),
    (5, 2),
    (2, 2),
    (0, 2),
    (0, 2),
];

const SC8_POSITIONS: &[(usize, usize)] = &[
    (3, 3),
    (3, 2),
    (3, 1),
    (2, 4),
    (1, 5),
    (3, 6),
    (3, 5),
    (3, 4),
    (3, 4),
    (2, 4),
    (2, 5),
    (2, 6),
];

const SC9_POSITIONS: &[(usize, usize)] = &[
    (2, 3),
    (2, 3),
    (2, 4),
    (2, 4),
    (0, 0),
    (2, 0),
    (3, 1),
    (3, 2),
    (3, 3),
    (3, 4),
    (2, 6),
    (0, 6),
];

fn feifan_layout(product_id: u16) -> Option<FeifanLayout> {
    match product_id {
        40976 => Some(FeifanLayout::Matrix {
            header: &[0xa5, 0x5a, 0xfe, 0x26, 0x0b, 0x0c],
            positions: AM8_POSITIONS,
            order: "RGB",
        }),
        40969 => Some(FeifanLayout::Matrix {
            header: &[0xa5, 0x5a, 0xfe, 0x26, 0x0b, 0x0c],
            positions: AM9_POSITIONS,
            order: "BGR",
        }),
        0x0a68 => Some(FeifanLayout::Matrix {
            header: &[0xa5, 0x5a, 0xfe, 0x26, 0x0b, 0x0c],
            positions: AM68_POSITIONS,
            order: "BGR",
        }),
        0x0a8a => Some(FeifanLayout::Matrix {
            header: &[0xa5, 0x5a, 0xfe, 0x23, 0x04, 0x0b],
            positions: K688X_POSITIONS,
            order: "BGR",
        }),
        0x0a6a => Some(FeifanLayout::Matrix {
            header: &[0xa5, 0x5a, 0xfe, 0x26, 0x0b, 0x0c],
            positions: K688X_WIRELESS_POSITIONS,
            order: "RGB",
        }),
        3208 => Some(FeifanLayout::Matrix {
            header: &[0xa5, 0x5a, 0xfe, 0x26, 0x0b, 0x0c],
            positions: SC8_POSITIONS,
            order: "RGB",
        }),
        2969 => Some(FeifanLayout::Matrix {
            header: &[0xa5, 0x5a, 0xfe, 0x26, 0x0b, 0x0c],
            positions: SC9_POSITIONS,
            order: "RGB",
        }),
        2688 => Some(FeifanLayout::Linear {
            header: &[0xa5, 0x5a, 0xfe, 0x20, 0x0b, 0x0a],
            count: 10,
            reverse: true,
            order: "BGR",
        }),
        681 => Some(FeifanLayout::Linear {
            header: &[0xa5, 0x5a, 0xfe, 0x1d, 0x0b, 0x09],
            count: 9,
            reverse: true,
            order: "BGR",
        }),
        0x0a9c | 24 | 0x21 | 97 | 2841 => Some(FeifanLayout::Linear {
            header: &[0xa5, 0x5a, 0xfe, 0x1d, 0x0b, 0x09],
            count: 9,
            reverse: true,
            order: "BRG",
        }),
        102 => Some(FeifanLayout::LegacyStrip { count: 32 }),
        136 => Some(FeifanLayout::LegacyStrip { count: 36 }),
        0x0a09 | 0x0b06 | 2566 | 0x0b09 => Some(FeifanLayout::LegacyStrip { count: 15 }),
        162 => Some(FeifanLayout::LegacyStrip { count: 20 }),
        166 => Some(FeifanLayout::LegacyStrip { count: 120 }),
        3 => Some(FeifanLayout::LegacyStrip { count: 200 }),
        5 => Some(FeifanLayout::LegacyStrip { count: 400 }),
        1 => Some(FeifanLayout::LegacyStripChannels { counts: &[24, 24] }),
        _ => None,
    }
}

fn change_am9_data(value: i32) -> [u8; 2] {
    let value = value.clamp(0, 0xffff) as u16;
    [(value & 0xff) as u8, (value >> 8) as u8]
}

pub fn build_am8_pro_eq_packet(points: &[EqPoint], channel: &str) -> Vec<u8> {
    let mut packet = vec![
        0xa5,
        0x5a,
        0xfe,
        0x66,
        0x0a,
        if channel == "Music" { 0x00 } else { 0x01 },
    ];
    for point in points.iter().take(10) {
        let gain = if point.gain >= 0.0 {
            point.gain * 256.0
        } else {
            65536.0 + point.gain * 256.0
        };
        let q = (point.q * 1024.0).round() as i32;
        packet.extend([1, 0]);
        packet.extend(change_am9_data(point.filter_type as i32));
        packet.extend(change_am9_data(point.frequency.round() as i32));
        packet.extend(change_am9_data(q));
        packet.extend(change_am9_data(gain.round() as i32));
    }
    for _ in points.iter().take(10).count()..10 {
        packet.extend([0, 0, 1, 0, 0x2c, 1, 0xcd, 2, 0, 0]);
    }
    packet.push(0x16);
    packet.resize(256, 0);
    let mut report = vec![0];
    report.extend(packet);
    report
}

pub fn build_am8_pro_config_packet(command: &str, value: u8) -> Option<Vec<u8>> {
    let packet = match command {
        "lightSwitch" => vec![0, 0xa5, 0x5a, 0xfe, 0x02, 0x11, value, 0x16],
        "noiseSwitch" => vec![0, 0xa5, 0x5a, 0xfe, 0x02, 0x02, value, 0x16],
        "virtualSwitch" => vec![0, 0xa5, 0x5a, 0xfe, 0x02, 0x03, value, 0x16],
        "realTimeSwitch" => vec![0, 0xa5, 0x5a, 0xfe, 0x02, 0x05, value, 0x16],
        "auxSwitch" => vec![0, 0xa5, 0x5a, 0xfe, 0x02, 0x07, value, 0x16],
        "headphoneSwitch" => vec![0, 0xa5, 0x5a, 0xfe, 0x02, 0x08, value, 0x16],
        "micSwitch" => vec![0, 0xa5, 0x5a, 0xfe, 0x02, 0x01, value, 0x16],
        "48V" => vec![0, 0xa5, 0x5a, 0xfe, 0x02, 0x06, value, 0x16],
        "inRecord" => vec![0, 0xa5, 0x5a, 0xfe, 0x02, 0x10, value, 0x16],
        "light" => vec![0, 0xa5, 0x5a, 0xfe, 0x02, 0x00, value, 0x16],
        "voice" => vec![0, 0xa5, 0x5a, 0xfe, 0x02, 0x04, value, 0x16],
        "eq" => vec![0, 0xa5, 0x5a, 0xfe, 0x02, 0x09, value, 0x16],
        "inputVolumn" => vec![0, 0xa5, 0x5a, 0xfe, 0x02, 0x0d, value, 0x16],
        "outputVolumn" => vec![0, 0xa5, 0x5a, 0xfe, 0x02, 0x0e, value, 0x16],
        "mixVolumn" => vec![0, 0xa5, 0x5a, 0xfe, 0x02, 0x0f, value, 0x16],
        "volumnMode" => vec![0, 0xa5, 0x5a, 0xfe, 0x02, 0x0c, value, 0x16],
        "reset" => vec![0, 0xa5, 0x5a, 0xfe, 0x01, 0x20, 0x16],
        _ => return None,
    };
    Some(packet)
}

#[cfg(test)]
pub fn build_bm38_reports(frame: &EffectFrame) -> Vec<Vec<u8>> {
    let colors = sample_to_device(frame, 1, 48);
    let mut payload = vec![65, 48];
    for color in colors.iter().rev() {
        payload.extend([color.0, color.1, color.2]);
    }
    payload.push(1);
    payload
        .chunks(64)
        .map(|chunk| {
            let mut report = vec![0];
            report.extend_from_slice(chunk);
            report.resize(65, 0);
            report
        })
        .collect()
}

pub fn build_am8_pro_report(frame: &EffectFrame, brightness: u8) -> Vec<u8> {
    const LED_POSITIONS: [(usize, usize); 12] = [
        (0, 1),
        (0, 0),
        (0, 0),
        (2, 0),
        (5, 0),
        (5, 0),
        (5, 1),
        (5, 2),
        (5, 2),
        (2, 2),
        (0, 2),
        (0, 2),
    ];
    let mut payload = vec![0xa5, 0x5a, 0xfe, 0x26, 0x0b, 0x0c];
    for (row, column) in LED_POSITIONS {
        let pixel = frame.pixels[row * 21 + column * 10];
        payload.extend(scale_rgb(pixel, brightness));
    }
    payload.push(0x16);
    payload.resize(256, 0);
    let mut report = vec![0];
    report.extend(payload);
    report
}

fn build_feifan_report(frame: &EffectFrame, brightness: u8, layout: FeifanLayout) -> Vec<u8> {
    let mut payload = match layout {
        FeifanLayout::Matrix { header, .. } | FeifanLayout::Linear { header, .. } => {
            header.to_vec()
        }
        FeifanLayout::LegacyStrip { count } => {
            let _ = count;
            return Vec::new();
        }
        FeifanLayout::LegacyStripChannels { counts } => {
            let _ = counts;
            return Vec::new();
        }
    };
    match layout {
        FeifanLayout::Matrix {
            positions, order, ..
        } => {
            for &(row, column) in positions {
                let pixel = frame.pixels[row * 21 + column];
                append_rgb(&mut payload, scale_rgb(pixel, brightness), order);
            }
        }
        FeifanLayout::Linear {
            count,
            reverse,
            order,
            ..
        } => {
            let colors = sample_to_device(frame, 1, count);
            let iterator: Box<dyn Iterator<Item = &Rgb>> = if reverse {
                Box::new(colors.iter().rev())
            } else {
                Box::new(colors.iter())
            };
            for color in iterator {
                append_rgb(&mut payload, scale_rgb(*color, brightness), order);
            }
        }
        FeifanLayout::LegacyStrip { .. } => unreachable!("legacy strips use chunked reports"),
        FeifanLayout::LegacyStripChannels { .. } => {
            unreachable!("legacy channel strips use chunked reports")
        }
    }
    payload.push(0x16);
    payload.resize(256, 0);
    let mut report = vec![0];
    report.extend(payload);
    report
}

fn append_rgb(payload: &mut Vec<u8>, color: [u8; 3], order: &str) {
    for channel in order.bytes() {
        let value = match channel {
            b'R' => color[0],
            b'G' => color[1],
            b'B' => color[2],
            _ => 0,
        };
        payload.push(value);
    }
}

fn build_legacy_strip_reports(frame: &EffectFrame, brightness: u8, count: usize) -> Vec<Vec<u8>> {
    let colors = sample_to_device(frame, 1, count);
    let mut payload = vec![65, (count.min(250)) as u8];
    if count > 250 {
        payload.push((count - 250).min(255) as u8);
    }
    for color in colors.iter().rev() {
        let scaled = scale_rgb(*color, brightness);
        payload.extend([scaled[0], scaled[1], scaled[2]]);
    }
    payload.push(1);
    payload
        .chunks(64)
        .map(|chunk| {
            let mut report = vec![0];
            report.extend_from_slice(chunk);
            report.resize(65, 0);
            report
        })
        .collect()
}

fn scale_rgb(pixel: Rgb, brightness: u8) -> [u8; 3] {
    let factor = brightness.min(100) as u16;
    [pixel.0, pixel.1, pixel.2].map(|channel| ((channel as u16 * factor) / 100) as u8)
}

fn build_legacy_channel_reports(
    frame: &EffectFrame,
    brightness: u8,
    counts: &[usize],
) -> Vec<Vec<u8>> {
    let total = counts.iter().sum::<usize>();
    let colors = sample_to_device(frame, 1, total);
    let mut payload = vec![65];
    payload.extend(counts.iter().map(|count| (*count).min(255) as u8));
    let mut offset = 0usize;
    for count in counts {
        let end = (offset + *count).min(colors.len());
        for color in colors[offset..end].iter().rev() {
            let scaled = scale_rgb(*color, brightness);
            payload.extend([scaled[0], scaled[1], scaled[2]]);
        }
        offset = end;
    }
    payload.push(1);
    payload
        .chunks(64)
        .map(|chunk| {
            let mut report = vec![0];
            report.extend_from_slice(chunk);
            report.resize(65, 0);
            report
        })
        .collect()
}

#[tauri::command]
pub fn list_profiles() -> Vec<DeviceProfile> {
    bundled_profiles()
}

#[tauri::command]
pub fn list_devices() -> Vec<ConnectedDevice> {
    let profiles = bundled_profiles();
    let mut devices = Vec::new();
    if let Ok(api) = hidapi::HidApi::new() {
        for info in api.device_list() {
            let id = device_key(info);
            if let Some(profile) = profiles.iter().find(|profile| {
                profile.vendor_id == info.vendor_id()
                    && profile.product_id == info.product_id()
                    && (profile.usage == 0
                        || (profile.usage == info.usage()
                            && profile.usage_page == info.usage_page()))
            }) {
                devices.push(ConnectedDevice {
                    id,
                    name: info
                        .product_string()
                        .map(str::to_owned)
                        .unwrap_or_else(|| profile.display_name.clone()),
                    profile_id: profile.id.clone(),
                    status: "connected".into(),
                    brightness: 80,
                    vendor_id: info.vendor_id(),
                    product_id: info.product_id(),
                    interface_number: info.interface_number(),
                    capabilities: capabilities_for_profile(&profile.id),
                });
            }
        }
    }
    if devices.is_empty() {
        devices.extend(
            profiles
                .into_iter()
                .filter(|profile| profile.id != "generic-21x6")
                .map(|profile| {
                    let capabilities = capabilities_for_profile(&profile.id);
                    ConnectedDevice {
                        id: profile.id.clone(),
                        name: profile.display_name,
                        profile_id: profile.id,
                        status: "preview".into(),
                        brightness: 80,
                        vendor_id: profile.vendor_id,
                        product_id: profile.product_id,
                        interface_number: -1,
                        capabilities,
                    }
                }),
        );
    }
    devices
}

fn device_key(info: &hidapi::DeviceInfo) -> String {
    // One instance per HID path, even when two units share a VID/PID and interface.
    let hash = info
        .path()
        .to_bytes()
        .iter()
        .fold(0xcbf29ce484222325u64, |h, &b| {
            (h ^ b as u64).wrapping_mul(0x100000001b3)
        });
    format!(
        "hid-{:04x}-{:04x}-{}-{hash:016x}",
        info.vendor_id(),
        info.product_id(),
        info.interface_number()
    )
}

fn open_exact(id: &str) -> Result<(hidapi::HidDevice, u16, u16), String> {
    let api = hidapi::HidApi::new().map_err(|e| e.to_string())?;
    let profiles = bundled_profiles();
    let info = api
        .device_list()
        .find(|info| {
            device_key(info) == id
                && profiles.iter().any(|p| {
                    p.vendor_id == info.vendor_id()
                        && p.product_id == info.product_id()
                        && p.usage == info.usage()
                        && p.usage_page == info.usage_page()
                })
        })
        .ok_or("Device disconnected")?;
    let device = info.open_device(&api).map_err(|e| e.to_string())?;
    Ok((device, info.vendor_id(), info.product_id()))
}

fn open_am8(id: &str) -> Result<hidapi::HidDevice, String> {
    match open_exact(id)? {
        (device, 12610, 424) => Ok(device),
        _ => Err("AM8 Pro required".into()),
    }
}

#[tauri::command]
pub fn set_effect(request: SetEffectRequest, state: State<'_, AppState>) -> Result<(), String> {
    validate_effect(&request.effect)?;
    if !request.device_id.starts_with("hid-") {
        return if bundled_profiles().iter().any(|p| p.id == request.device_id) {
            Ok(())
        } else {
            Err("Unknown device".into())
        };
    }
    let render = Renderer::new(request.effect, request.render)?;
    let _guard = state.transitions.lock().map_err(|_| "state lock failed")?;
    let live = render.options.live;
    if let Some(id) = live {
        if state.live.frame(id).is_none() || render.options.zone.is_none() {
            return Err("Live source not ready".into());
        }
    }
    let (device, vid, pid) = open_exact(&request.device_id)?;
    let writer = match (vid, pid) {
        (0x3142, 56) => Writer::Arm,
        (12610, 424) => Writer::Mic,
        _ => Writer::Other(feifan_layout(pid).ok_or("Profile has no validated RGB writer")?),
    };
    if request.replace_all && !request.keep_existing {
        stop_playback(&state)?;
    } else {
        stop_playback_for_device(&state, &request.device_id)?;
    }
    let id = request.device_id;
    let stop = Arc::new(AtomicBool::new(false));
    let metrics = Arc::new(Mutex::new(Metrics {
        id: id.clone(),
        scene: render.effect.name.clone(),
        target: render.effect.fps,
        status: "starting".into(),
        ..Default::default()
    }));
    let playback = Session {
        id: id.clone(),
        writer,
        render,
        brightness: request.brightness.min(100),
        stop: stop.clone(),
        metrics: metrics.clone(),
        audio: state.audio.clone(),
        live: state.live.clone(),
    };
    let join = thread::spawn(move || playback.run(device, request.start_at_ms));
    state
        .playback
        .lock()
        .map_err(|_| "state lock failed")?
        .push(PlaybackHandle {
            live,
            device_id: id,
            stop,
            metrics,
            join: Some(join),
        });
    if let Some(id) = live {
        state.live.attach(id);
    }
    Ok(())
}

#[derive(Clone, Copy)]
enum Writer {
    Arm,
    Mic,
    Other(FeifanLayout),
}
impl Writer {
    fn strip(self) -> bool {
        matches!(
            self,
            Self::Arm
                | Self::Other(
                    FeifanLayout::Linear { .. }
                        | FeifanLayout::LegacyStrip { .. }
                        | FeifanLayout::LegacyStripChannels { .. }
                )
        )
    }
    fn reports(self, frame: &EffectFrame, brightness: u8) -> Vec<Vec<u8>> {
        match self {
            Self::Arm => build_bm38_reports_scaled(frame, brightness),
            Self::Mic => vec![build_am8_pro_report(frame, brightness)],
            Self::Other(layout) => match layout {
                FeifanLayout::LegacyStrip { count } => {
                    build_legacy_strip_reports(frame, brightness, count)
                }
                FeifanLayout::LegacyStripChannels { counts } => {
                    build_legacy_channel_reports(frame, brightness, counts)
                }
                _ => vec![build_feifan_report(frame, brightness, layout)],
            },
        }
    }
}

struct Session {
    id: String,
    writer: Writer,
    render: Renderer,
    brightness: u8,
    stop: Arc<AtomicBool>,
    metrics: Arc<Mutex<Metrics>>,
    audio: crate::platform::Audio,
    live: crate::live::Live,
}
impl Session {
    fn update(&self, f: impl FnOnce(&mut Metrics)) {
        if let Ok(mut m) = self.metrics.lock() {
            f(&mut m);
        }
    }
    fn run(&self, mut device: hidapi::HidDevice, start_at: Option<u64>) {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as i128;
        let delta = start_at
            .map(|t| (t as i128 - now).clamp(-60000, 10000))
            .unwrap_or(0)
            + self.render.options.delay as i128;
        let epoch = Instant::now() + Duration::from_millis(delta.max(0) as u64);
        let late = Duration::from_millis((-delta).max(0) as u64);
        let fps = self.render.effect.fps as f64;
        let mut next = 0u64;
        let mut measured = epoch;
        let mut frames = 0u64;
        while !self.stop.load(Ordering::Acquire) {
            let due = epoch + Duration::from_secs_f64(next as f64 / fps) - late;
            if let Some(wait) = due.checked_duration_since(Instant::now()) {
                thread::park_timeout(wait);
                continue;
            }
            let elapsed = epoch.elapsed() + late;
            let tick = (elapsed.as_secs_f64() * fps).floor() as u64;
            let ms = elapsed.as_secs_f64() * 1000.;
            let Some(idx) = self.render.index(ms) else {
                self.update(|m| {
                    m.status = "completed".into();
                    m.fps = 0.;
                });
                return;
            };
            let frame = if let Some(id) = self.render.options.live {
                let Some(source) = self.live.frame(id) else {
                    return;
                };
                self.render.render_live(&source, self.writer.strip())
            } else {
                let level = self.audio.lock().ok().and_then(|a| a.output);
                self.render.render(idx, level, self.writer.strip())
            };
            let sent = self
                .writer
                .reports(&frame, self.brightness)
                .into_iter()
                .try_for_each(|report| {
                    device
                        .write(&report)
                        .map_err(|e| e.to_string())
                        .and_then(|n| {
                            // hidapi windows-native returns 0 for immediate success, or padded bytes for async completion.
                            if n == 0 || n >= report.len() {
                                Ok(())
                            } else {
                                Err(format!("Short HID write: {n} of {}", report.len()))
                            }
                        })
                });
            if let Err(e) = sent {
                self.update(|m| {
                    m.error = Some(e);
                    m.status = "reconnecting".into();
                    m.fps = 0.;
                });
                drop(device);
                loop {
                    thread::park_timeout(Duration::from_secs(2));
                    if self.stop.load(Ordering::Acquire) {
                        return;
                    }
                    match open_exact(&self.id) {
                        Ok((new, _, _)) => {
                            device = new;
                            break;
                        }
                        Err(error) => self.update(|m| m.error = Some(error)),
                    }
                }
                self.update(|m| m.reconnects += 1);
                measured = Instant::now();
                frames = 0;
                continue;
            }
            frames += 1;
            let sample = measured.elapsed().as_secs_f64();
            self.update(|m| {
                m.status = "playing".into();
                m.error = None;
                m.frames += 1;
                m.dropped += tick.saturating_sub(next);
                if sample >= 1. {
                    m.fps = (frames as f64 / sample * 10.).round() / 10.;
                }
            });
            if sample >= 1. {
                measured = Instant::now();
                frames = 0;
            }
            next = tick.max(next) + 1;
        }
    }
}

#[tauri::command]
pub fn playback_metrics(state: State<'_, AppState>) -> Vec<Metrics> {
    state
        .playback
        .lock()
        .map(|list| {
            list.iter()
                .filter_map(|h| h.metrics.lock().ok().map(|m| m.clone()))
                .collect()
        })
        .unwrap_or_default()
}

#[tauri::command]
pub fn send_config(request: ConfigRequest) -> Result<(), String> {
    let device = open_am8(&request.device_id)?;
    let command = request.command.as_str();
    let mut value = request.value;
    if let Some(mode) = ["inputVolumn", "outputVolumn", "mixVolumn"]
        .iter()
        .position(|&s| s == command)
    {
        value = volume_byte(value, mode);
        let packet = build_am8_pro_config_packet("volumnMode", mode as u8).unwrap();
        device.write(&packet).map_err(|e| e.to_string())?;
    }
    let packet =
        build_am8_pro_config_packet(command, value).ok_or("Unsupported AM8 Pro command")?;
    device.write(&packet).map(|_| ()).map_err(|e| e.to_string())
}
fn volume_byte(value: u8, mode: usize) -> u8 {
    ((value.min(100) as u16 * if mode == 2 { 24 } else { 27 } + 50) / 100) as u8
}
#[tauri::command]
pub fn send_eq(request: EqRequest) -> Result<(), String> {
    if !matches!(request.channel.as_str(), "Music" | "Mic") {
        return Err("Invalid EQ channel".into());
    }
    crate::voice_dsp::validate_bands(&request.points)?;
    let device = open_am8(&request.device_id)?;
    let packet = build_am8_pro_eq_packet(&request.points, &request.channel);
    device.write(&packet).map(|_| ()).map_err(|e| e.to_string())
}

#[derive(Serialize)]
pub struct MicStatus {
    muted: bool,
    levels: [u8; 3],
}
fn decode_mic(data: &[u8]) -> Option<MicStatus> {
    let data = if data.starts_with(&[0, 0xa5, 0x5a, 0xfe]) {
        &data[1..]
    } else {
        data
    };
    if data.len() < 16
        || !data.starts_with(&[0xa5, 0x5a, 0xfe])
        || data[5] > 1
        || data[12] > 27
        || data[13] > 27
        || data[14] > 24
        || data[15] != 12
    {
        return None;
    }
    Some(MicStatus {
        muted: data[5] != 0,
        levels: [data[12], data[13], data[14]],
    })
}

#[tauri::command]
pub async fn read_mic(device_id: String) -> Result<MicStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let device = open_am8(&device_id)?;
        device
            .write(&[0, 165, 90, 254, 0, 22])
            .map_err(|e| e.to_string())?;
        let mut buf = [0; 257];
        let len = device
            .read_timeout(&mut buf, 160)
            .map_err(|e| e.to_string())?;
        decode_mic(&buf[..len]).ok_or("No recognized AM8 Pro status report".to_owned())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub fn stop_effect(
    device_ids: Option<Vec<String>>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let _guard = state.transitions.lock().map_err(|_| "state lock failed")?;
    if let Some(device_ids) = device_ids {
        for id in device_ids {
            stop_playback_for_device(&state, &id)?;
        }
        Ok(())
    } else {
        stop_playback(&state)
    }
}

fn stop_playback(state: &State<'_, AppState>) -> Result<(), String> {
    state.live.stop();
    let handles = {
        let mut playback = state.playback.lock().map_err(|_| "state lock failed")?;
        std::mem::take(&mut *playback)
    };
    for mut handle in handles {
        handle.stop.store(true, Ordering::Relaxed);
        if let Some(join) = handle.join.take() {
            join.thread().unpark();
            let _ = join.join();
        }
    }
    Ok(())
}

pub(crate) fn stop_playback_for_device(
    state: &State<'_, AppState>,
    device_id: &str,
) -> Result<(), String> {
    let handles = {
        let mut playback = state.playback.lock().map_err(|_| "state lock failed")?;
        let mut stopped = Vec::new();
        let mut active = Vec::with_capacity(playback.len());
        for handle in std::mem::take(&mut *playback) {
            if handle.device_id == device_id {
                stopped.push(handle);
            } else {
                active.push(handle);
            }
        }
        *playback = active;
        stopped
    };
    for mut handle in handles {
        handle.stop.store(true, Ordering::Relaxed);
        if let Some(join) = handle.join.take() {
            join.thread().unpark();
            let _ = join.join();
        }
    }
    Ok(())
}

fn build_bm38_reports_scaled(frame: &EffectFrame, brightness: u8) -> Vec<Vec<u8>> {
    let colors = sample_to_device(frame, 1, 48);
    let mut payload = vec![65, 48];
    for color in colors.iter().rev() {
        let scaled = scale_rgb(*color, brightness);
        payload.extend([scaled[0], scaled[1], scaled[2]]);
    }
    payload.push(1);
    payload
        .chunks(64)
        .map(|chunk| {
            let mut report = vec![0];
            report.extend_from_slice(chunk);
            report.resize(65, 0);
            report
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mixer_limits_and_status() {
        assert_eq!(volume_byte(100, 0), 27);
        assert_eq!(volume_byte(50, 2), 12);
        assert!(decode_mic(&[0; 17]).is_none());
        let mut data = [0; 17];
        data[..4].copy_from_slice(&[0, 165, 90, 254]);
        data[6] = 1;
        data[16] = 12;
        assert!(decode_mic(&data).unwrap().muted);
    }
    #[test]
    fn am8_uses_full_width() {
        let mut frame = EffectFrame {
            pixels: vec![Rgb(0, 0, 0); 126],
        };
        frame.pixels[10] = Rgb(100, 30, 20);
        assert_eq!(&build_am8_pro_report(&frame, 100)[7..10], &[100, 30, 20]);
    }
    #[test]
    fn bm38_reports_match_the_existing_64_byte_transport() {
        let frame = EffectFrame {
            pixels: vec![Rgb(12, 34, 56); 21 * 6],
        };
        let reports = build_bm38_reports(&frame);
        assert_eq!(reports.len(), 3);
        assert!(reports
            .iter()
            .all(|report| report.len() == 65 && report[0] == 0));
        assert_eq!(reports[0][1], 65);
        assert_eq!(reports[0][2], 48);
        assert_eq!(&reports[0][3..6], &[12, 34, 56]);
        assert_eq!(reports[2][19], 1);
    }

    #[test]
    fn am8_pro_report_matches_the_existing_matrix_header() {
        let frame = EffectFrame {
            pixels: vec![Rgb(100, 50, 25); 21 * 6],
        };
        let report = build_am8_pro_report(&frame, 80);
        assert_eq!(report.len(), 257);
        assert_eq!(&report[1..7], &[0xa5, 0x5a, 0xfe, 0x26, 0x0b, 0x0c]);
        assert_eq!(&report[7..10], &[80, 40, 20]);
        assert_eq!(report[43], 0x16);
    }

    #[test]
    fn am9_report_uses_the_profile_positions_and_bgr_order() {
        let frame = EffectFrame {
            pixels: vec![Rgb(100, 50, 25); 21 * 6],
        };
        let report = build_feifan_report(&frame, 80, feifan_layout(40969).expect("AM9 layout"));
        assert_eq!(report.len(), 257);
        assert_eq!(&report[1..7], &[0xa5, 0x5a, 0xfe, 0x26, 0x0b, 0x0c]);
        assert_eq!(&report[7..10], &[20, 40, 80]);
        assert_eq!(report[43], 0x16);
    }

    #[test]
    fn legacy_strip_report_preserves_count_and_64_byte_chunks() {
        let frame = EffectFrame {
            pixels: vec![Rgb(100, 50, 25); 21 * 6],
        };
        let reports = build_legacy_strip_reports(&frame, 80, 32);
        assert_eq!(reports.len(), 2);
        assert!(reports.iter().all(|report| report.len() == 65));
        assert_eq!(&reports[0][1..3], &[65, 32]);
        assert_eq!(&reports[0][3..6], &[80, 40, 20]);
    }

    #[test]
    fn freqchip_report_preserves_rgb_and_two_channel_header() {
        let frame = EffectFrame {
            pixels: vec![Rgb(100, 50, 25); 21 * 6],
        };
        let reports = build_legacy_channel_reports(&frame, 80, &[24, 24]);
        assert_eq!(reports.len(), 3);
        assert_eq!(&reports[0][1..4], &[65, 24, 24]);
        assert_eq!(&reports[0][4..7], &[80, 40, 20]);
        assert_eq!(reports[2][20], 1);
    }

    #[test]
    fn effect_validation_rejects_empty_or_wrong_sized_frames() {
        let empty = Effect {
            id: "empty".into(),
            name: "Empty".into(),
            fps: 20,
            frames: vec![],
            loop_mode: "loop".into(),
        };
        assert!(validate_effect(&empty).is_err());
        let invalid = Effect {
            id: "invalid".into(),
            name: "Invalid".into(),
            fps: 20,
            frames: vec![EffectFrame {
                pixels: vec![Rgb(0, 0, 0)],
            }],
            loop_mode: "loop".into(),
        };
        assert!(validate_effect(&invalid).is_err());
    }

    #[test]
    fn am8_pro_config_packet_matches_the_existing_command_table() {
        let packet = build_am8_pro_config_packet("lightSwitch", 1).unwrap();
        assert_eq!(packet, vec![0, 0xa5, 0x5a, 0xfe, 0x02, 0x11, 1, 0x16]);
        let reset = build_am8_pro_config_packet("reset", 0).unwrap();
        assert_eq!(reset, vec![0, 0xa5, 0x5a, 0xfe, 0x01, 0x20, 0x16]);
        assert!(build_am8_pro_config_packet("unknown", 1).is_none());
    }

    #[test]
    fn am8_pro_eq_packet_encodes_gain_and_channel() {
        let packet = build_am8_pro_eq_packet(
            &[EqPoint {
                filter_type: 1,
                frequency: 1000.0,
                q: 1.5,
                gain: -3.0,
            }],
            "Music",
        );
        assert_eq!(packet.len(), 257);
        assert_eq!(&packet[1..7], &[0xa5, 0x5a, 0xfe, 0x66, 0x0a, 0x00]);
        assert_eq!(&packet[7..9], &[1, 0]);
        assert_eq!(&packet[9..11], &[1, 0]);
        assert_eq!(&packet[11..13], &change_am9_data(1000));
        assert_eq!(&packet[13..15], &change_am9_data(1536));
        assert_eq!(&packet[15..17], &change_am9_data(64768));
        assert_eq!(packet[256], 0);
    }
}

#[tauri::command]
pub fn preview_frame(request: PreviewRequest) -> Result<Vec<Rgb>, String> {
    let frame = request
        .effect
        .frames
        .get(request.frame % request.effect.frames.len().max(1))
        .ok_or("effect has no frames")?;
    Ok(sample_to_device(frame, request.rows, request.columns))
}

#[tauri::command]
pub fn import_effect(json: String) -> Result<Effect, String> {
    serde_json::from_str(&json).map_err(|error| format!("invalid effect: {error}"))
}

// The native chooser is the only source of the destination path.
#[tauri::command]
pub async fn export_library(app: tauri::AppHandle, json: String) -> Result<bool, String> {
    use tauri_plugin_dialog::DialogExt;
    tauri::async_runtime::spawn_blocking(move || {
        let Some(file) = app
            .dialog()
            .file()
            .add_filter("FIFINE Studio", &["json"])
            .set_file_name("fifine-studio-library.json")
            .blocking_save_file()
        else {
            return Ok(false);
        };
        let path = file.into_path().map_err(|e| e.to_string())?;
        save_json(&path, json.as_bytes()).map_err(|e| e.to_string())?;
        Ok(true)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn save_json(path: &std::path::Path, data: &[u8]) -> std::io::Result<()> {
    use std::{
        fs,
        io::{Error, ErrorKind, Write},
    };
    if !path
        .extension()
        .is_some_and(|s| s.eq_ignore_ascii_case("json"))
    {
        return Err(Error::new(ErrorKind::InvalidInput, "Use a .json filename"));
    }
    let tmp = path.with_extension(format!("json.{}.tmp", std::process::id()));
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&tmp)?;
    let result = file.write_all(data).and_then(|_| file.sync_all());
    drop(file);
    let result = result.and_then(|_| fs::rename(&tmp, path));
    if result.is_err() {
        let _ = fs::remove_file(tmp);
    }
    result
}

#[test]
fn export_replaces_only_the_chosen_json() {
    let path = std::env::temp_dir().join(format!(
        "fifine-check-{}-{}.json",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    assert!(save_json(&path.with_extension("txt"), b"{}").is_err());
    save_json(&path, b"{}").unwrap();
    save_json(&path, b"[1]").unwrap();
    assert_eq!(std::fs::read(&path).unwrap(), b"[1]");
    std::fs::remove_file(path).unwrap();
}
