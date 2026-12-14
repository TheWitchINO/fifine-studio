//! Core Audio is apartment-bound. Keep all interfaces on a single MTA thread,
//! and release them when the mixer has been out of view for several seconds.
use serde::{Deserialize, Serialize};
use std::{
    hash::{DefaultHasher, Hash, Hasher},
    ptr::null,
    sync::mpsc::{sync_channel, RecvTimeoutError, SyncSender},
    time::{Duration, Instant},
};
use tokio::sync::oneshot;
use windows::{
    core::{Interface, Result as WinResult, PWSTR},
    Win32::{
        Devices::FunctionDiscovery::PKEY_Device_FriendlyName,
        Foundation::CloseHandle,
        Media::Audio::{
            Endpoints::{IAudioEndpointVolume, IAudioMeterInformation},
            *,
        },
        System::{
            Com::{
                StructuredStorage::{PropVariantClear, PropVariantToStringAlloc},
                *,
            },
            Threading::{
                OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
                PROCESS_QUERY_LIMITED_INFORMATION,
            },
        },
    },
};

#[derive(Serialize, Clone)]
struct Device {
    id: String,
    name: String,
    default: bool,
}
#[derive(Serialize)]
struct Strip {
    id: String,
    name: String,
    volume: u8,
    muted: bool,
    active: bool,
    peak: Option<f32>,
    stereo: Option<[f32; 2]>,
    pid: Option<u32>,
}
#[derive(Serialize)]
pub struct Snapshot {
    inputs: Vec<Device>,
    outputs: Vec<Device>,
    input: Option<Strip>,
    output: Option<Strip>,
    apps: Option<Vec<Strip>>,
}

#[derive(Deserialize, Debug)]
#[serde(tag = "kind", content = "value", rename_all = "lowercase")]
enum Operation {
    Volume(u8),
    Mute(bool),
}
#[derive(Deserialize, Debug)]
pub struct Change {
    endpoint: String,
    session: Option<String>,
    action: Operation,
}
impl Change {
    fn validate(&self) -> Result<(), String> {
        if self.endpoint.is_empty()
            || self.session.as_deref() == Some("")
            || matches!(self.action, Operation::Volume(101..))
        {
            return Err("Invalid mixer request".into());
        }
        Ok(())
    }
}

enum Job {
    Read([String; 2], bool, oneshot::Sender<Result<Snapshot, String>>),
    Write(Change, oneshot::Sender<Result<(), String>>),
}
pub struct Mixer(SyncSender<Job>);
impl Mixer {
    pub fn spawn() -> Self {
        let (tx, rx) = sync_channel(32);
        std::thread::spawn(move || {
            // SAFETY: all COM calls and releases run here, between initialization and teardown.
            unsafe {
                if CoInitializeEx(None, COINIT_MULTITHREADED).is_err() {
                    return;
                }
                let mut cache: Option<Desk> = None;
                loop {
                    match rx.recv_timeout(Duration::from_secs(5)) {
                        Ok(Job::Read(keys, force, reply)) => {
                            if force
                                || cache.as_ref().is_none_or(|d| {
                                    d.keys != keys || d.at.elapsed() >= Duration::from_secs(2)
                                })
                            {
                                cache = None;
                                match Desk::open(keys) {
                                    Ok(d) => cache = Some(d),
                                    Err(e) => {
                                        let _ = reply.send(Err(e.to_string()));
                                        continue;
                                    }
                                }
                            }
                            if let Some(d) = cache.as_ref() {
                                let _ = reply.send(Ok(d.snapshot()));
                            }
                        }
                        Ok(Job::Write(change, reply)) => {
                            let result = cache
                                .as_ref()
                                .ok_or_else(|| "Mixer unavailable".to_string())
                                .and_then(|d| d.apply(&change));
                            let _ = reply.send(result);
                        }
                        Err(RecvTimeoutError::Timeout) => cache = None,
                        Err(RecvTimeoutError::Disconnected) => break,
                    }
                }
                drop(cache);
                CoUninitialize();
            }
        });
        Self(tx)
    }
}
#[tauri::command]
pub async fn mixer_snapshot(
    input: String,
    output: String,
    refresh: bool,
    mixer: tauri::State<'_, Mixer>,
) -> Result<Snapshot, String> {
    let (tx, rx) = oneshot::channel();
    mixer
        .0
        .try_send(Job::Read([input, output], refresh, tx))
        .map_err(|_| "Mixer busy")?;
    rx.await.map_err(|_| "Mixer unavailable")?
}
#[tauri::command]
pub async fn mixer_change(request: Change, mixer: tauri::State<'_, Mixer>) -> Result<(), String> {
    request.validate()?;
    let (tx, rx) = oneshot::channel();
    mixer
        .0
        .try_send(Job::Write(request, tx))
        .map_err(|_| "Mixer busy")?;
    rx.await.map_err(|_| "Mixer unavailable")?
}

// All PWSTR values passed here are caller-owned COM task allocations.
unsafe fn take_string(p: PWSTR) -> String {
    if p.is_null() {
        return String::new();
    }
    let value = p.to_string().unwrap_or_default();
    CoTaskMemFree(Some(p.0.cast()));
    value
}
unsafe fn device_name(device: &IMMDevice) -> WinResult<String> {
    let props = device.OpenPropertyStore(STGM_READ)?;
    let mut value = props.GetValue(&PKEY_Device_FriendlyName)?;
    let text = PropVariantToStringAlloc(&value);
    let _ = PropVariantClear(&mut value);
    Ok(take_string(text?))
}
unsafe fn process_name(pid: u32) -> Option<String> {
    let exe = process_exe(pid)?;
    Some(
        std::path::Path::new(&exe)
            .file_stem()?
            .to_string_lossy()
            .into_owned(),
    )
}
pub(crate) unsafe fn process_exe(pid: u32) -> Option<String> {
    let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
    let mut buffer = [0u16; 1024];
    let mut len = buffer.len() as u32;
    let result = QueryFullProcessImageNameW(
        process,
        PROCESS_NAME_WIN32,
        PWSTR(buffer.as_mut_ptr()),
        &mut len,
    );
    let _ = CloseHandle(process);
    result.ok()?;
    let path = String::from_utf16_lossy(&buffer[..len as usize]);
    Some(
        std::path::Path::new(&path)
            .file_name()?
            .to_string_lossy()
            .into_owned(),
    )
}
// Instance identifiers can include full paths. Only expose an opaque key to the UI.
fn instance_key(id: &str) -> String {
    let mut hasher = DefaultHasher::new();
    id.hash(&mut hasher);
    format!("{:016x}", hasher.finish())
}

struct Session {
    id: String,
    name: String,
    pid: u32,
    info: IAudioSessionControl2,
    volume: ISimpleAudioVolume,
    meter: Option<IAudioMeterInformation>,
}
enum Control {
    Master(IAudioEndpointVolume),
    App(ISimpleAudioVolume),
}
impl Control {
    unsafe fn write(&self, action: &Operation) -> WinResult<()> {
        match (self, action) {
            (Self::Master(v), Operation::Volume(p)) => {
                v.SetMasterVolumeLevelScalar(*p as f32 / 100., null())
            }
            (Self::Master(v), Operation::Mute(b)) => v.SetMute(*b, null()),
            (Self::App(v), Operation::Volume(p)) => v.SetMasterVolume(*p as f32 / 100., null()),
            (Self::App(v), Operation::Mute(b)) => v.SetMute(*b, null()),
        }
    }
}
fn percent(v: f32) -> u8 {
    (v.clamp(0., 1.) * 100.).round() as u8
}
unsafe fn peak(meter: &Option<IAudioMeterInformation>) -> Option<f32> {
    meter.as_ref()?.GetPeakValue().ok().map(|v| v.clamp(0., 1.))
}
impl Session {
    unsafe fn open(c: IAudioSessionControl) -> Option<Self> {
        let info = c.cast::<IAudioSessionControl2>().ok()?;
        if info.GetState().ok()? == AudioSessionStateExpired {
            return None;
        }
        let raw = take_string(info.GetSessionInstanceIdentifier().ok()?);
        if raw.is_empty() {
            return None;
        }
        let id = instance_key(&raw);
        let pid = info.GetProcessId().unwrap_or_default();
        let display = info
            .GetDisplayName()
            .ok()
            .map(|p| take_string(p))
            .unwrap_or_default();
        let name = if info.IsSystemSoundsSession().0 == 0 {
            "System sounds".into()
        } else if !display.trim().is_empty() && !display.starts_with('@') && !display.contains('\\')
        {
            display
        } else {
            process_name(pid).unwrap_or_else(|| format!("PID {pid}"))
        };
        Some(Self {
            id,
            name,
            pid,
            info,
            volume: c.cast().ok()?,
            meter: c.cast().ok(),
        })
    }
    unsafe fn read(&self) -> Option<Strip> {
        let state = self.info.GetState().ok()?;
        if state == AudioSessionStateExpired {
            return None;
        }
        Some(Strip {
            id: self.id.clone(),
            name: self.name.clone(),
            volume: percent(self.volume.GetMasterVolume().ok()?),
            muted: self.volume.GetMute().ok()?.as_bool(),
            active: state == AudioSessionStateActive,
            peak: peak(&self.meter),
            stereo: None,
            pid: Some(self.pid),
        })
    }
}
unsafe fn sessions(device: &IMMDevice) -> WinResult<Vec<Session>> {
    let manager: IAudioSessionManager2 = device.Activate(CLSCTX_ALL, None)?;
    let list = manager.GetSessionEnumerator()?;
    let mut result: Vec<_> = (0..list.GetCount()?)
        .filter_map(|i| Session::open(list.GetSession(i).ok()?))
        .collect();
    result.sort_by_cached_key(|s| (s.name.to_lowercase(), s.pid, s.id.clone()));
    Ok(result)
}
struct Endpoint {
    info: Device,
    volume: IAudioEndpointVolume,
    meter: Option<IAudioMeterInformation>,
    apps: Option<Vec<Session>>,
}
impl Endpoint {
    unsafe fn read(&self) -> Option<Strip> {
        let stereo = self.meter.as_ref().and_then(|meter| {
            if meter.GetMeteringChannelCount().ok()? != 2 {
                return None;
            }
            let mut values = [0., 0.];
            meter.GetChannelsPeakValues(&mut values).ok()?;
            Some(values)
        });
        Some(Strip {
            id: self.info.id.clone(),
            name: self.info.name.clone(),
            volume: percent(self.volume.GetMasterVolumeLevelScalar().ok()?),
            muted: self.volume.GetMute().ok()?.as_bool(),
            active: true,
            peak: peak(&self.meter),
            stereo,
            pid: None,
        })
    }
}
#[derive(Default)]
struct Bank {
    list: Vec<Device>,
    selected: Option<Endpoint>,
}
fn matches_key(info: &Device, key: &str) -> bool {
    if key.is_empty() {
        info.default
    } else {
        info.id == key
    }
}
impl Bank {
    unsafe fn open(api: &IMMDeviceEnumerator, flow: EDataFlow, key: &str) -> WinResult<Self> {
        let default = api
            .GetDefaultAudioEndpoint(flow, eConsole)
            .and_then(|d| d.GetId())
            .ok()
            .map(|p| take_string(p));
        let list = api.EnumAudioEndpoints(flow, DEVICE_STATE_ACTIVE)?;
        let mut bank = Self::default();
        for index in 0..list.GetCount()? {
            let Ok(device) = list.Item(index) else {
                continue;
            };
            let Ok(raw) = device.GetId() else { continue };
            let id = take_string(raw);
            if id.is_empty() {
                continue;
            }
            let info = Device {
                default: default.as_ref() == Some(&id),
                name: device_name(&device)
                    .ok()
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| format!("Audio {}", index + 1)),
                id,
            };
            bank.list.push(info.clone());
            if !matches_key(&info, key) {
                continue;
            }
            let Ok(volume) = device.Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None) else {
                continue;
            };
            bank.selected = Some(Endpoint {
                info,
                volume,
                meter: device.Activate(CLSCTX_ALL, None).ok(),
                apps: if flow == eRender {
                    sessions(&device).ok()
                } else {
                    None
                },
            });
        }
        Ok(bank)
    }
}
struct Desk {
    at: Instant,
    keys: [String; 2],
    input: Bank,
    output: Bank,
}
impl Desk {
    unsafe fn open(keys: [String; 2]) -> WinResult<Self> {
        let api: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        let input = Bank::open(&api, eCapture, &keys[0]).unwrap_or_default();
        let output = Bank::open(&api, eRender, &keys[1]).unwrap_or_default();
        Ok(Self {
            at: Instant::now(),
            keys,
            input,
            output,
        })
    }
    unsafe fn snapshot(&self) -> Snapshot {
        let output = self.output.selected.as_ref();
        Snapshot {
            inputs: self.input.list.clone(),
            outputs: self.output.list.clone(),
            input: self.input.selected.as_ref().and_then(|s| s.read()),
            output: output.and_then(|s| s.read()),
            apps: output
                .and_then(|o| o.apps.as_ref())
                .map(|apps| apps.iter().filter_map(|s| s.read()).collect()),
        }
    }
    unsafe fn apply(&self, c: &Change) -> Result<(), String> {
        c.validate()?;
        // Never redirect a pending write to a different device, PID or default endpoint.
        let endpoint = [&self.input, &self.output]
            .iter()
            .filter_map(|bank| bank.selected.as_ref())
            .find(|e| e.info.id == c.endpoint)
            .ok_or("Device disconnected")?;
        let control = if let Some(id) = &c.session {
            let session = endpoint
                .apps
                .iter()
                .flatten()
                .find(|s| s.id == *id && s.read().is_some())
                .ok_or("Session ended")?;
            Control::App(session.volume.clone())
        } else {
            Control::Master(endpoint.volume.clone())
        };
        control.write(&c.action).map_err(|e| e.to_string())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pinned_target_never_falls_back_to_default() {
        let d = Device {
            id: "speakers".into(),
            name: "Speakers".into(),
            default: true,
        };
        assert!(matches_key(&d, ""));
        assert!(matches_key(&d, "speakers"));
        assert!(!matches_key(&d, "offline"));
        assert_ne!(instance_key("app#1"), instance_key("app#2"));
    }
    #[test]
    fn reject_invalid_targets_and_out_of_range_levels() {
        let mut c = Change {
            endpoint: "x".into(),
            session: None,
            action: Operation::Volume(101),
        };
        assert!(c.validate().is_err());
        c.action = Operation::Volume(0);
        assert!(c.validate().is_ok());
        c.session = Some(String::new());
        assert!(c.validate().is_err());
        c.endpoint.clear();
        c.session = None;
        assert!(c.validate().is_err());
        assert_eq!(percent(0.455), 46);
    }
    #[test]
    fn private_silent_session_roundtrip() {
        // This client is never started. A unique nonpersistent session isolates
        // readback checks from every user application and both master faders.
        unsafe {
            CoInitializeEx(None, COINIT_MULTITHREADED).ok().unwrap();
            {
                let api: IMMDeviceEnumerator =
                    CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).unwrap();
                let Ok(device) = api.GetDefaultAudioEndpoint(eRender, eConsole) else {
                    drop(api);
                    CoUninitialize();
                    eprintln!("No default audio output");
                    return;
                };
                let client: IAudioClient = device.Activate(CLSCTX_ALL, None).unwrap();
                let format = client.GetMixFormat().unwrap();
                let guid = CoCreateGuid().unwrap();
                let init = client.Initialize(
                    AUDCLNT_SHAREMODE_SHARED,
                    AUDCLNT_STREAMFLAGS_NOPERSIST,
                    1_000_000,
                    0,
                    format,
                    Some(&guid),
                );
                CoTaskMemFree(Some(format.cast()));
                init.unwrap();
                let control: IAudioSessionControl = client.GetService().unwrap();
                let info: IAudioSessionControl2 = control.cast().unwrap();
                let key = instance_key(&take_string(info.GetSessionInstanceIdentifier().unwrap()));
                let id = take_string(device.GetId().unwrap());
                let desk = Desk::open([String::new(), id.clone()]).unwrap();
                let read = || {
                    desk.snapshot()
                        .apps
                        .unwrap()
                        .into_iter()
                        .find(|s| s.id == key)
                        .unwrap()
                };
                assert_eq!(read().pid, Some(std::process::id()));
                let mut change = Change {
                    endpoint: id,
                    session: Some(key.clone()),
                    action: Operation::Volume(37),
                };
                desk.apply(&change).unwrap();
                assert_eq!(read().volume, 37);
                change.action = Operation::Mute(true);
                desk.apply(&change).unwrap();
                assert!(read().muted);
                change.action = Operation::Mute(false);
                desk.apply(&change).unwrap();
                assert!(!read().muted);
                change.session = Some("gone".into());
                assert!(desk.apply(&change).is_err());
            }
            CoUninitialize();
        }
    }
}
