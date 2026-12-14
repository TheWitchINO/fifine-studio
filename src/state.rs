use serde::Serialize;
use std::sync::{atomic::AtomicBool, Arc, Mutex};
use std::thread::JoinHandle;
#[derive(Default)]
pub struct AppState {
    pub live: crate::live::Live,
    pub playback: Mutex<Vec<PlaybackHandle>>,
    pub audio: crate::platform::Audio,
    pub transitions: Mutex<()>,
}
#[derive(Default, Clone, Serialize)]
pub struct Metrics {
    pub id: String,
    pub scene: String,
    pub status: String,
    pub fps: f64,
    pub target: u16,
    pub frames: u64,
    pub dropped: u64,
    pub reconnects: u64,
    pub error: Option<String>,
}
pub struct PlaybackHandle {
    pub live: Option<u32>,
    pub device_id: String,
    pub stop: Arc<AtomicBool>,
    pub metrics: Arc<Mutex<Metrics>>,
    pub join: Option<JoinHandle<()>>,
}
