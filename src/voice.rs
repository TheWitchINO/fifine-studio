//! Explicit, short-lived WASAPI voice session. No audio is persisted unless
//! the user picks a destination in the native save dialog.
use crate::voice_dsp::{wav, Chain, Settings, RATE};
use serde::Serialize;
use std::{
    collections::VecDeque,
    sync::{Arc, Mutex},
    thread,
    time::{Duration, Instant},
};
use windows::{
    core::{Interface, Result as WinResult, HSTRING, PCWSTR},
    Win32::{Media::Audio::*, System::Com::*},
};

const MAX_SAMPLES: usize = 15 * RATE;
#[derive(Default, Serialize, Clone)]
pub struct Meter {
    active: bool,
    ready: bool,
    monitor: bool,
    recording: bool,
    seconds: f32,
    input: f32,
    output: f32,
    reduction: f32,
    dropped: u64,
    error: Option<String>,
}
#[derive(Default)]
struct State {
    token: u32,
    meter: Meter,
    update: Option<Settings>,
    monitor: Option<String>,
    level: u8,
    heartbeat: Option<Instant>,
    raw: Vec<f32>,
}
#[derive(Clone, Default)]
pub struct Voice(Arc<Mutex<State>>);
impl Voice {
    fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }
    pub fn stop(&self) {
        let mut st = self.lock();
        st.token = st.token.wrapping_add(1);
        st.meter.active = false;
        st.meter.recording = false;
        st.meter.monitor = false;
        st.meter.ready = false;
        st.monitor = None;
    }
}

#[tauri::command]
pub fn voice_start(
    input: String,
    settings: Settings,
    voice: tauri::State<'_, Voice>,
) -> Result<(), String> {
    settings.validate()?;
    if input.is_empty() {
        return Err("Select an input".into());
    }
    let id = {
        let mut st = voice.lock();
        if st.meter.active {
            return Err("Already running".into());
        }
        st.token = st.token.wrapping_add(1);
        st.update = None;
        st.monitor = None;
        st.heartbeat = Some(Instant::now());
        st.meter = Meter {
            active: true,
            seconds: st.raw.len() as f32 / RATE as f32,
            ..Default::default()
        };
        st.token
    };
    let handle = voice.inner().clone();
    thread::spawn(move || {
        let result = run(&handle, id, input, settings);
        let mut st = handle.lock();
        if st.token == id {
            st.meter.active = false;
            st.meter.ready = false;
            st.meter.monitor = false;
            st.meter.recording = false;
            if let Err(e) = result {
                st.meter.error = Some(e);
            }
        }
    });
    Ok(())
}
#[tauri::command]
pub fn voice_meter(voice: tauri::State<'_, Voice>) -> Meter {
    let mut st = voice.lock();
    st.heartbeat = Some(Instant::now());
    let m = st.meter.clone();
    st.meter.input = 0.;
    st.meter.output = 0.;
    st.meter.reduction = 0.;
    m
}
#[tauri::command]
pub fn voice_stop(voice: tauri::State<'_, Voice>) {
    voice.stop();
}
#[tauri::command]
pub fn voice_update(settings: Settings, voice: tauri::State<'_, Voice>) -> Result<(), String> {
    settings.validate()?;
    let mut st = voice.lock();
    if st.meter.active {
        st.update = Some(settings);
    }
    Ok(())
}
#[tauri::command]
pub fn voice_output(
    output: Option<String>,
    level: u8,
    voice: tauri::State<'_, Voice>,
) -> Result<(), String> {
    let mut st = voice.lock();
    if !st.meter.active || level > 100 || output.as_deref() == Some("") {
        return Err("Output unavailable".into());
    }
    st.monitor = output;
    st.level = level;
    st.meter.error = None;
    Ok(())
}
#[tauri::command]
pub fn voice_record(action: String, voice: tauri::State<'_, Voice>) -> Result<(), String> {
    let mut st = voice.lock();
    match action.as_str() {
        "start" if st.meter.ready && !st.meter.recording => {
            st.raw = Vec::with_capacity(MAX_SAMPLES);
            st.meter.seconds = 0.;
            st.meter.recording = true;
        }
        "stop" => st.meter.recording = false,
        "clear" => {
            st.meter.recording = false;
            st.raw = Vec::new();
            st.meter.seconds = 0.;
        }
        _ => return Err("Start the voice engine first".into()),
    }
    Ok(())
}
#[tauri::command]
pub async fn voice_sample(
    app: tauri::AppHandle,
    settings: Settings,
    save: bool,
    voice: tauri::State<'_, Voice>,
) -> Result<tauri::ipc::Response, String> {
    use tauri_plugin_dialog::DialogExt;
    settings.validate()?;
    let samples = {
        let st = voice.lock();
        if st.raw.is_empty() || st.meter.recording {
            return Err("No finished recording".into());
        }
        st.raw.clone()
    };
    tauri::async_runtime::spawn_blocking(move || {
        let data = wav(&samples, settings);
        if !save {
            return Ok(tauri::ipc::Response::new(data));
        }
        let Some(file) = app
            .dialog()
            .file()
            .add_filter("PCM WAV", &["wav"])
            .set_file_name("fifine-voice.wav")
            .blocking_save_file()
        else {
            return Ok(tauri::ipc::Response::new(Vec::<u8>::new()));
        };
        let path = file.into_path().map_err(|e| e.to_string())?;
        if !path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("wav"))
        {
            return Err("Use a .wav filename".into());
        }
        let mut tmp = tempfile::NamedTempFile::new_in(path.parent().ok_or("Missing destination")?)
            .map_err(|e| e.to_string())?;
        std::io::Write::write_all(&mut tmp, &data).map_err(|e| e.to_string())?;
        tmp.as_file().sync_all().map_err(|e| e.to_string())?;
        tmp.persist(path).map_err(|e| e.to_string())?;
        Ok(tauri::ipc::Response::new(vec![1u8]))
    })
    .await
    .map_err(|e| e.to_string())?
}

// Voice uses mono float PCM. Soundboard uses stereo and can follow the default output.
unsafe fn client(
    api: &IMMDeviceEnumerator,
    id: &str,
    flow: EDataFlow,
    loopback: bool,
) -> WinResult<IAudioClient> {
    shared_client(api, id, flow, loopback, 1)
}
pub(crate) unsafe fn shared_client(
    api: &IMMDeviceEnumerator,
    id: &str,
    flow: EDataFlow,
    loopback: bool,
    channels: u16,
) -> WinResult<IAudioClient> {
    let h = HSTRING::from(id);
    let device = if id.is_empty() && flow == eRender && !loopback && channels == 2 {
        api.GetDefaultAudioEndpoint(eRender, eConsole)?
    } else {
        api.GetDevice(PCWSTR(h.as_ptr()))?
    };
    if device.cast::<IMMEndpoint>()?.GetDataFlow()? != flow {
        return Err(windows::Win32::Foundation::E_INVALIDARG.into());
    }
    let c: IAudioClient = device.Activate(CLSCTX_ALL, None)?;
    let fmt = WAVEFORMATEX {
        wFormatTag: 3,
        nChannels: channels,
        nSamplesPerSec: RATE as u32,
        nAvgBytesPerSec: RATE as u32 * 4 * channels as u32,
        nBlockAlign: 4 * channels,
        wBitsPerSample: 32,
        cbSize: 0,
    };
    c.Initialize(
        AUDCLNT_SHAREMODE_SHARED,
        AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM
            | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY
            | AUDCLNT_STREAMFLAGS_NOPERSIST
            | if loopback {
                AUDCLNT_STREAMFLAGS_LOOPBACK
            } else {
                0
            },
        800_000,
        0,
        &fmt,
        None,
    )?;
    Ok(c)
}
pub(crate) struct Capture {
    source: IAudioCaptureClient,
    _client: IAudioClient,
}
impl Capture {
    unsafe fn open(api: &IMMDeviceEnumerator, id: &str) -> WinResult<Self> {
        Self::create(client(api, id, eCapture, false)?)
    }
    pub(crate) unsafe fn loopback(api: &IMMDeviceEnumerator, id: &str) -> WinResult<Self> {
        Self::create(client(api, id, eRender, true)?)
    }
    unsafe fn create(c: IAudioClient) -> WinResult<Self> {
        let source = c.GetService()?;
        c.Start()?;
        Ok(Self { source, _client: c })
    }
    pub(crate) unsafe fn read(&self, data: &mut Vec<f32>) -> WinResult<u32> {
        if self.source.GetNextPacketSize()? == 0 {
            return Ok(0);
        }
        let (mut ptr, mut n, mut flags) = (std::ptr::null_mut(), 0, 0);
        self.source
            .GetBuffer(&mut ptr, &mut n, &mut flags, None, None)?;
        if n > 0 {
            if ptr.is_null() || flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 != 0 {
                data.resize(n as usize, 0.);
            } else {
                // WASAPI guarantees n valid frames until ReleaseBuffer; our format is mono f32.
                data.extend_from_slice(std::slice::from_raw_parts(ptr.cast::<f32>(), n as usize));
            }
        }
        self.source.ReleaseBuffer(n)?;
        Ok(flags)
    }
}
struct Output {
    sink: IAudioRenderClient,
    client: IAudioClient,
    max: u32,
    started: bool,
    queue: VecDeque<f32>,
}
impl Output {
    unsafe fn open(api: &IMMDeviceEnumerator, id: &str) -> WinResult<Self> {
        let c = client(api, id, eRender, false)?;
        Ok(Self {
            sink: c.GetService()?,
            max: c.GetBufferSize()?,
            client: c,
            started: false,
            queue: VecDeque::with_capacity(RATE / 5),
        })
    }
    unsafe fn flush(&mut self) -> WinResult<()> {
        let room = self.max.saturating_sub(self.client.GetCurrentPadding()?);
        let n = room.min(self.queue.len() as u32);
        if n == 0 {
            return Ok(());
        }
        let p = self.sink.GetBuffer(n)?;
        // Exactly n writable mono floats were requested.
        for i in 0..n as usize {
            p.cast::<f32>()
                .add(i)
                .write(self.queue.pop_front().unwrap_or_default());
        }
        self.sink.ReleaseBuffer(n, 0)?;
        if !self.started {
            self.client.Start()?;
            self.started = true;
        }
        Ok(())
    }
}
struct Apartment;
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { CoUninitialize() }
    }
}
fn run(v: &Voice, id: u32, input: String, settings: Settings) -> Result<(), String> {
    let demo = input == "demo";
    let mut chain = Chain::new(settings);
    let mut previous: Option<Chain> = None;
    let mut fade = 0;
    let mut queued = None;
    let mut data = Vec::with_capacity(RATE / 8);
    let mut target = None;
    let mut output: Option<Output> = None;
    let mut sample_index = 0usize;
    let mut clock = Instant::now();
    // Interfaces never leave this thread. Release all clients before the apartment.
    unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED)
            .ok()
            .map_err(|e| e.to_string())?;
        let _apartment = Apartment;
        let api: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).map_err(|e| e.to_string())?;
        let capture = if demo {
            None
        } else {
            Some(Capture::open(&api, &input).map_err(|e| format!("WASAPI · {e}"))?)
        };
        loop {
            let (monitor, level) = {
                let mut st = v.lock();
                if st.token != id
                    || st
                        .heartbeat
                        .is_none_or(|t| t.elapsed() > Duration::from_secs(4))
                {
                    break;
                }
                st.meter.ready = true;
                if let Some(update) = st.update.take() {
                    queued = Some(update);
                }
                (st.monitor.clone(), st.level as f32 / 100.)
            };
            if previous.is_none() {
                if let Some(s) = queued.take() {
                    previous = Some(std::mem::replace(&mut chain, Chain::new(s)));
                    fade = 0;
                }
            }
            if target != monitor {
                output = None;
                target = monitor;
                if let Some(name) = &target {
                    match Output::open(&api, name) {
                        Ok(stream) => output = Some(stream),
                        Err(e) => {
                            let mut st = v.lock();
                            if st.token != id {
                                break;
                            }
                            st.monitor = None;
                            st.meter.error = Some(format!("WASAPI · {e}"));
                        }
                    }
                }
            }
            let mut lost = 0;
            data.clear();
            if let Some(c) = &capture {
                let flags = c.read(&mut data).map_err(|e| format!("WASAPI · {e}"))?;
                if sample_index > 0 && flags & AUDCLNT_BUFFERFLAGS_DATA_DISCONTINUITY.0 as u32 != 0
                {
                    lost += 1;
                }
            } else if Instant::now() >= clock {
                clock += Duration::from_millis(10);
                for i in 0..480 {
                    let t = (sample_index + i) as f32 / RATE as f32;
                    let env = (t * 4.3).sin().abs().powi(3);
                    data.push(
                        0.002 * (t * 250.).sin()
                            + env
                                * (0.39 * (t * 1120.).sin()
                                    + 0.13 * (t * 3360.).sin()
                                    + 0.043 * (t * 39000.).sin()),
                    );
                }
            }
            sample_index += data.len();
            for x in &mut data {
                *x = if x.is_finite() { x.clamp(-1., 1.) } else { 0. };
            }
            {
                let mut st = v.lock();
                if st.token != id {
                    break;
                }
                if st.meter.recording {
                    let n = (MAX_SAMPLES - st.raw.len()).min(data.len());
                    st.raw.extend_from_slice(&data[..n]);
                    st.meter.seconds = st.raw.len() as f32 / RATE as f32;
                    if st.raw.len() >= MAX_SAMPLES {
                        st.meter.recording = false;
                    }
                }
            }
            let (mut before, mut after, mut reduction) = (0f32, 0f32, 0f32);
            for &x in &data {
                let mut y = chain.tick(x);
                if let Some(old) = previous.as_mut() {
                    let a = old.tick(x);
                    fade += 1;
                    y = a + (y - a) * fade as f32 / 960.;
                    if fade >= 960 {
                        previous = None;
                    }
                }
                before = before.max(x.abs());
                after = after.max(y.abs());
                reduction = reduction.max(chain.reduction);
                if let Some(out) = &mut output {
                    out.queue.push_back(y * level);
                }
            }
            if let Some(out) = &mut output {
                if out.queue.len() > RATE / 10 {
                    out.queue.drain(..out.queue.len() - RATE / 20);
                    lost += 1;
                }
                if let Err(e) = out.flush() {
                    output = None;
                    let mut st = v.lock();
                    if st.token != id {
                        break;
                    }
                    st.monitor = None;
                    st.meter.error = Some(format!("WASAPI · {e}"));
                }
            }
            {
                let mut st = v.lock();
                if st.token != id {
                    break;
                }
                let m = &mut st.meter;
                m.monitor = output.is_some();
                m.input = m.input.max(before);
                m.output = m.output.max(after);
                m.reduction = m.reduction.max(reduction);
                m.dropped += lost;
            }
            if data.is_empty() {
                thread::sleep(Duration::from_millis(3));
            }
        }
    }
    Ok(())
}

#[cfg(test)]
#[test]
fn loopback_initializes_without_starting_capture() {
    unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED).ok().unwrap();
        let _apartment = Apartment;
        let api: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).unwrap();
        let Ok(device) = api.GetDefaultAudioEndpoint(eRender, eConsole) else {
            return;
        };
        let raw = device.GetId().unwrap();
        let id = raw.to_string().unwrap();
        CoTaskMemFree(Some(raw.0.cast()));
        // Verify the exact production format and flags without calling Start or GetBuffer.
        let stream = client(&api, &id, eRender, true).unwrap();
        let _: IAudioCaptureClient = stream.GetService().unwrap();
        let board = shared_client(&api, "", eRender, false, 2).unwrap();
        let _: IAudioRenderClient = board.GetService().unwrap();
        assert!(client(&api, &id, eCapture, false).is_err());
    }
}
