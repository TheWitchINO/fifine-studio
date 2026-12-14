//! Native input pipeline. A job owns one temporary input and is cancelled by ID.
use crate::commands::SetEffectRequest;
use crate::effect_engine::{EffectFrame, Rgb};
use image::{AnimationDecoder, ImageDecoder};
use std::io::{BufReader, Write};
use std::sync::{
    atomic::{AtomicBool, AtomicU32, Ordering},
    Arc, Mutex,
};
use tauri::{
    ipc::{InvokeBody, Request, Response},
    Emitter, State,
};
use tempfile::NamedTempFile;

const MAX_FRAMES: usize = 18000;
const MAX_INPUT: u64 = 1024 * 1024 * 1024;
const MAX_US: u64 = 1_200_000_000;
const RECORD: usize = 4 + 126 * 3;
struct Job {
    id: u32,
    input: Option<NamedTempFile>,
    gif: bool,
    cancel: Arc<AtomicBool>,
    size: u64,
}
#[derive(Default)]
pub struct Jobs(Mutex<Option<Job>>);
static SEQUENCE: AtomicU32 = AtomicU32::new(1);

#[tauri::command]
pub fn media_begin(gif: bool, jobs: State<Jobs>) -> Result<u32, String> {
    let id = SEQUENCE.fetch_add(1, Ordering::Relaxed);
    let input = tempfile::Builder::new()
        .prefix("fifine-")
        .suffix(if gif { ".gif" } else { ".mp4" })
        .tempfile()
        .map_err(|e| e.to_string())?;
    let old = jobs
        .0
        .lock()
        .map_err(|_| "Media job unavailable")?
        .replace(Job {
            id,
            input: Some(input),
            gif,
            cancel: Arc::default(),
            size: 0,
        });
    if let Some(old) = old {
        old.cancel.store(true, Ordering::Release);
    }
    Ok(id)
}
#[tauri::command]
pub fn media_upload(request: Request<'_>, jobs: State<Jobs>) -> Result<(), String> {
    let InvokeBody::Raw(data) = request.body() else {
        return Err("Binary chunk expected".into());
    };
    if data.len() < 5 || data.len() > 4194308 {
        return Err("Invalid media chunk".into());
    }
    let id = u32::from_le_bytes(data[..4].try_into().unwrap());
    let mut slot = jobs.0.lock().map_err(|_| "Media job unavailable")?;
    let job = slot
        .as_mut()
        .filter(|j| j.id == id)
        .ok_or("Import cancelled")?;
    job.size += (data.len() - 4) as u64;
    if job.size > MAX_INPUT {
        return Err("File exceeds 1 GiB".into());
    }
    job.input
        .as_mut()
        .ok_or("Input already closed")?
        .write_all(&data[4..])
        .map_err(|e| e.to_string())
}
#[tauri::command]
pub fn media_cancel(id: u32, jobs: State<Jobs>) {
    if let Ok(mut slot) = jobs.0.lock() {
        if slot.as_ref().is_some_and(|job| job.id == id) {
            if let Some(job) = slot.take() {
                job.cancel.store(true, Ordering::Release);
            }
        }
    }
}

struct Progress<'a> {
    cancel: &'a AtomicBool,
    report: &'a dyn Fn(usize),
}
impl Progress<'_> {
    fn check(&self, n: usize) -> Result<(), String> {
        if self.cancel.load(Ordering::Acquire) {
            return Err("Import cancelled".into());
        }
        if n % 90 == 0 {
            (self.report)(n);
        }
        Ok(())
    }
}

#[tauri::command]
pub async fn media_decode(
    id: u32,
    app: tauri::AppHandle,
    jobs: State<'_, Jobs>,
) -> Result<Response, String> {
    let (path, gif, cancel) = {
        let mut slot = jobs.0.lock().map_err(|_| "Media job unavailable")?;
        let job = slot
            .as_mut()
            .filter(|j| j.id == id)
            .ok_or("Import cancelled")?;
        (
            job.input
                .take()
                .ok_or("Input already closed")?
                .into_temp_path(),
            job.gif,
            job.cancel.clone(),
        )
    };
    let decoded = tauri::async_runtime::spawn_blocking(move || {
        let progress = Progress {
            cancel: &cancel,
            report: &|n| {
                let _ = app.emit("clip-progress", (id, n));
            },
        };
        if gif {
            let file = std::fs::File::open(&path).map_err(|e| e.to_string())?;
            decode_gif(BufReader::new(file), &progress)
        } else {
            decode_video(&path, &progress)
        }
    })
    .await;
    media_cancel(id, jobs);
    decoded.map_err(|e| e.to_string())?.map(Response::new)
}

// Packed format: width, height, count, JPEG length, poster, then timing + RGB records.
struct Clip {
    width: usize,
    height: usize,
    poster: Vec<u8>,
    samples: Vec<(u64, [u8; 378])>,
    stride: usize,
}
impl Clip {
    fn new(width: usize, height: usize) -> Result<Self, String> {
        if width == 0 || height == 0 || width > 8192 || height > 8192 || width * height > 16_777_216
        {
            return Err("Unsupported frame size".into());
        }
        Ok(Self {
            width,
            height,
            poster: Vec::new(),
            samples: Vec::new(),
            stride: 1,
        })
    }
    fn add(
        &mut self,
        time: u64,
        index: usize,
        pixel: impl Fn(usize, usize) -> [u8; 3],
    ) -> Result<(), String> {
        if time >= MAX_US {
            return Err("Clip exceeds 20 minutes".into());
        }
        if index % self.stride != 0 {
            return Ok(());
        }
        if self.samples.len() == MAX_FRAMES {
            // Lower the sample rate for long video without shortening the timeline.
            self.samples = self.samples.drain(..).step_by(2).collect();
            self.stride *= 2;
        }
        let (w, h) = (self.width, self.height);
        let mut frame = [0; 378];
        for i in 0..126 {
            let mut sum = [0_u32; 3];
            for v in 0..4 {
                for u in 0..4 {
                    let x = (8 * (i % 21) + u * 2 + 1) * w / (21 * 8);
                    let y = (8 * (i / 21) + v * 2 + 1) * h / (6 * 8);
                    let p = pixel(x, y);
                    for c in 0..3 {
                        sum[c] += p[c] as u32;
                    }
                }
            }
            for c in 0..3 {
                frame[3 * i + c] = ((sum[c] + 8) / 16) as u8;
            }
        }
        if self.samples.is_empty() || index == 12 {
            let (pw, ph) = if w >= h {
                (320, (320 * h / w).max(1))
            } else {
                ((320 * w / h).max(1), 320)
            };
            let mut rgb = Vec::with_capacity(pw * ph * 3);
            for y in 0..ph {
                for x in 0..pw {
                    rgb.extend(pixel(x * w / pw, y * h / ph));
                }
            }
            self.poster.clear();
            image::codecs::jpeg::JpegEncoder::new_with_quality(&mut self.poster, 82)
                .encode(&rgb, pw as u32, ph as u32, image::ExtendedColorType::Rgb8)
                .map_err(|e| e.to_string())?;
        }
        self.samples.push((time, frame));
        Ok(())
    }
    fn finish(self, end: u64) -> Result<Vec<u8>, String> {
        if self.samples.is_empty() {
            return Err("No frames decoded".into());
        }
        if end > MAX_US + 1000 {
            return Err("Clip exceeds 20 minutes".into());
        }
        let mut bytes = Vec::with_capacity(16 + self.poster.len() + RECORD * self.samples.len());
        for v in [
            self.width,
            self.height,
            self.samples.len(),
            self.poster.len(),
        ] {
            bytes.extend((v as u32).to_le_bytes());
        }
        bytes.extend(self.poster);
        for (i, (start, rgb)) in self.samples.iter().enumerate() {
            let next = self.samples.get(i + 1).map_or(end, |f| f.0);
            let duration = next.saturating_sub(*start).max(10) as u32;
            bytes.extend(duration.to_le_bytes());
            bytes.extend(rgb);
        }
        Ok(bytes)
    }
}
fn decode_gif<R: std::io::BufRead + std::io::Seek>(
    input: R,
    progress: &Progress,
) -> Result<Vec<u8>, String> {
    let decoder = image::codecs::gif::GifDecoder::new(input).map_err(|e| e.to_string())?;
    let (w, h) = decoder.dimensions();
    let mut clip = Clip::new(w as usize, h as usize)?;
    let mut time = 0;
    for (i, frame) in decoder.into_frames().enumerate() {
        progress.check(i)?;
        if i >= MAX_FRAMES {
            return Err("GIF exceeds 18,000 frames".into());
        }
        let frame = frame.map_err(|e| e.to_string())?;
        let (num, den) = frame.delay().numer_denom_ms();
        let image = frame.buffer();
        clip.add(time, i, |x, y| {
            let p = image.get_pixel(x as u32, y as u32).0;
            [0, 1, 2].map(|c| ((p[c] as u16 * p[3] as u16 + 127) / 255) as u8)
        })?;
        time += if num == 0 {
            100000
        } else {
            num as u64 * 1000 / den as u64
        };
    }
    clip.finish(time)
}

use windows::{
    core::{HSTRING, PCWSTR},
    Win32::{
        Media::MediaFoundation::*,
        System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED},
    },
};
struct Runtime;
impl Drop for Runtime {
    fn drop(&mut self) {
        unsafe {
            let _ = MFShutdown();
            CoUninitialize();
        }
    }
}
struct Locked<'a>(&'a IMFMediaBuffer);
impl Drop for Locked<'_> {
    fn drop(&mut self) {
        unsafe {
            let _ = self.0.Unlock();
        }
    }
}

fn decode_video(path: &std::path::Path, progress: &Progress) -> Result<Vec<u8>, String> {
    let err = |e: windows::core::Error| format!("Windows Media Foundation · {e}");
    // All COM objects and buffer locks stay on this worker thread.
    unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED)
            .ok()
            .map_err(err)?;
        if let Err(e) = MFStartup(MF_VERSION, MFSTARTUP_FULL) {
            CoUninitialize();
            return Err(err(e));
        }
        let _runtime = Runtime;
        let mut attributes = None;
        MFCreateAttributes(&mut attributes, 1).map_err(err)?;
        let attrs = attributes.ok_or("Missing video attributes")?;
        attrs
            .SetUINT32(&MF_SOURCE_READER_ENABLE_VIDEO_PROCESSING, 1)
            .map_err(err)?;
        let url = HSTRING::from(path.as_os_str());
        let reader = MFCreateSourceReaderFromURL(PCWSTR(url.as_ptr()), &attrs).map_err(err)?;
        let stream = MF_SOURCE_READER_FIRST_VIDEO_STREAM.0 as u32;
        reader
            .SetStreamSelection(MF_SOURCE_READER_ALL_STREAMS.0 as u32, false)
            .map_err(err)?;
        reader.SetStreamSelection(stream, true).map_err(err)?;
        let format = MFCreateMediaType().map_err(err)?;
        format
            .SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)
            .map_err(err)?;
        format
            .SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_RGB32)
            .map_err(err)?;
        reader
            .SetCurrentMediaType(stream, None, &format)
            .map_err(err)?;
        let current = reader.GetCurrentMediaType(stream).map_err(err)?;
        let size = current.GetUINT64(&MF_MT_FRAME_SIZE).map_err(err)?;
        let w = (size >> 32) as usize;
        let h = size as u32 as usize;
        let mut clip = Clip::new(w, h)?;
        let rate = current.GetUINT64(&MF_MT_FRAME_RATE).unwrap_or(0);
        let fallback = if rate >> 32 > 0 {
            1_000_000 * (rate as u32 as u64) / (rate >> 32)
        } else {
            33333
        };
        let mut first = None;
        let mut end = 0;
        let mut n = 0;
        let mut idle = 0;
        let mut stride = current
            .GetUINT32(&MF_MT_DEFAULT_STRIDE)
            .unwrap_or((w * 4) as u32) as i32;
        loop {
            progress.check(n)?;
            let (mut flags, mut ts, mut sample) = (0, 0, None);
            reader
                .ReadSample(
                    stream,
                    0,
                    None,
                    Some(&mut flags),
                    Some(&mut ts),
                    Some(&mut sample),
                )
                .map_err(err)?;
            if flags & MF_SOURCE_READERF_ERROR.0 as u32 != 0 {
                return Err("Video decoder error".into());
            }
            if flags & MF_SOURCE_READERF_CURRENTMEDIATYPECHANGED.0 as u32 != 0 {
                let mt = reader.GetCurrentMediaType(stream).map_err(err)?;
                if mt.GetUINT64(&MF_MT_FRAME_SIZE).map_err(err)? != size
                    || mt.GetGUID(&MF_MT_SUBTYPE).map_err(err)? != MFVideoFormat_RGB32
                {
                    return Err("Changing video format".into());
                }
                stride = mt
                    .GetUINT32(&MF_MT_DEFAULT_STRIDE)
                    .unwrap_or((w * 4) as u32) as i32;
            }
            if let Some(sample) = sample {
                idle = 0;
                let start = ts.saturating_sub(*first.get_or_insert(ts)).max(0) as u64 / 10;
                let dur = sample.GetSampleDuration().unwrap_or(0);
                let last = end;
                end = start
                    + if dur > 0 {
                        dur as u64 / 10
                    } else {
                        fallback.max(1)
                    };
                if n > 0 && start <= clip.samples.last().map_or(0, |f| f.0) {
                    end = last;
                    continue;
                }
                let buffer = sample.ConvertToContiguousBuffer().map_err(err)?;
                let (mut ptr, mut len) = (std::ptr::null_mut(), 0);
                buffer.Lock(&mut ptr, None, Some(&mut len)).map_err(err)?;
                let _lock = Locked(&buffer);
                let step = stride.unsigned_abs() as usize;
                if ptr.is_null() || step < w * 4 || (h - 1) * step + w * 4 > len as usize {
                    return Err("Incomplete video sample".into());
                }
                // IMFMediaBuffer guarantees len valid bytes until Unlock. Negative stride is bottom up.
                let data = std::slice::from_raw_parts(ptr, len as usize);
                clip.add(start, n, |x, y| {
                    let row = if stride < 0 { h - y - 1 } else { y };
                    let k = row * step + x * 4;
                    [data[k + 2], data[k + 1], data[k]]
                })?;
                n += 1;
            } else {
                idle += 1;
                if idle > 256 {
                    return Err("Video has no readable samples".into());
                }
            }
            if flags & MF_SOURCE_READERF_ENDOFSTREAM.0 as u32 != 0 {
                break;
            }
        }
        clip.finish(end)
    }
}

#[derive(serde::Deserialize)]
struct Packet {
    request: SetEffectRequest,
    colors: [[u8; 3]; 2],
    treatment: String,
    direction: String,
}
fn read_u32(data: &[u8]) -> usize {
    u32::from_le_bytes(data[..4].try_into().unwrap()) as usize
}
fn parse_packet(data: &[u8]) -> Result<SetEffectRequest, String> {
    if data.len() < 4 {
        return Err("Missing media header".into());
    }
    let offset = 4 + read_u32(data);
    if offset > 65536
        || offset >= data.len()
        || (data.len() - offset) % RECORD != 0
        || (data.len() - offset) / RECORD > MAX_FRAMES
    {
        return Err("Invalid media length".into());
    }
    let Packet {
        mut request,
        colors,
        treatment,
        direction,
    } = serde_json::from_slice(&data[4..offset]).map_err(|e| e.to_string())?;
    if request.render.pattern.is_some() || !request.effect.frames.is_empty() {
        return Err("Expected media frames".into());
    }
    request.render.durations.clear();
    for record in data[offset..].chunks_exact(RECORD) {
        let ms = read_u32(record) as f64 / 1000.;
        if ms < 0.01 {
            return Err("Invalid frame duration".into());
        }
        request.render.durations.push(ms);
        let mut pixels = Vec::with_capacity(126);
        for (i, px) in record[4..].chunks_exact(3).enumerate() {
            let color = match treatment.as_str() {
                "original" => [px[0], px[1], px[2]],
                "tint" => {
                    let peak = px[0].max(px[1]).max(px[2]);
                    colors[0].map(|v| ((v as u32 * peak as u32 + 127) / 255) as u8)
                }
                "gradient" => {
                    let (step, last) = if direction == "vertical" {
                        (i / 21, 5)
                    } else {
                        (i % 21, 20)
                    };
                    std::array::from_fn(|c| {
                        ((colors[0][c] as usize * (last - step)
                            + colors[1][c] as usize * step
                            + last / 2)
                            / last) as u8
                    })
                }
                _ => return Err("Invalid color treatment".into()),
            };
            pixels.push(Rgb(color[0], color[1], color[2]));
        }
        if direction == "reverse" {
            pixels.reverse();
        }
        request.effect.frames.push(EffectFrame { pixels });
    }
    Ok(request)
}
#[tauri::command]
pub fn play_media(
    request: Request<'_>,
    state: State<'_, crate::state::AppState>,
) -> Result<(), String> {
    let InvokeBody::Raw(data) = request.body() else {
        return Err("Expected RGB data".into());
    };
    crate::commands::set_effect(parse_packet(data)?, state)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn gif() -> Vec<u8> {
        let hex="47494638396101000100800000ff00000000ff21f90400050000002c000000000100010000020244010021f904000f0000002c00000000010001000002024c01003b";
        (0..hex.len())
            .step_by(2)
            .map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap())
            .collect()
    }
    #[test]
    fn gif_timing_color_and_packet() {
        let bytes = decode_gif(
            std::io::Cursor::new(gif()),
            &Progress {
                cancel: &AtomicBool::new(false),
                report: &|_| {},
            },
        )
        .unwrap();
        assert_eq!(read_u32(&bytes[8..]), 2);
        let data = &bytes[16 + read_u32(&bytes[12..])..];
        assert_eq!(read_u32(data), 50000);
        assert_eq!(read_u32(&data[RECORD..]), 150000);
        assert_eq!(&data[4..7], &[255, 0, 0]);
        assert_eq!(&data[RECORD + 4..RECORD + 7], &[0, 0, 255]);
        let header=br#"{"request":{"device_id":"test","effect":{"id":"a","name":"test","frames":[],"fps":60}},"treatment":"tint","direction":"horizontal","colors":[[0,255,1],[0,0,0]]}"#;
        let mut packet = (header.len() as u32).to_le_bytes().to_vec();
        packet.extend(header);
        packet.extend(data);
        let result = parse_packet(&packet).unwrap();
        assert_eq!(result.render.durations, vec![50., 150.]);
        assert_eq!(result.effect.frames[1].pixels[100], Rgb(0, 255, 1));
        packet.pop();
        assert!(parse_packet(&packet).is_err());
    }
    #[test]
    fn rejects_bad_input_and_cancel() {
        let cancelled = Progress {
            cancel: &AtomicBool::new(true),
            report: &|_| {},
        };
        assert_eq!(
            decode_gif(std::io::Cursor::new(gif()), &cancelled).unwrap_err(),
            "Import cancelled"
        );
        assert!(decode_gif(std::io::Cursor::new(vec![0, 1, 2]), &cancelled).is_err());
        assert!(Clip::new(0, 100).is_err());
        assert!(parse_packet(&[0, 1, 2, 3]).is_err());
    }
    #[test]
    fn h264_orientation_and_timed_native_playback() {
        let mut file = tempfile::Builder::new().suffix(".mp4").tempfile().unwrap();
        file.write_all(include_bytes!("../tests/spectrum.mp4"))
            .unwrap();
        let path = file.into_temp_path();
        let bytes = decode_video(
            &path,
            &Progress {
                cancel: &AtomicBool::new(false),
                report: &|_| {},
            },
        )
        .unwrap();
        assert_eq!(read_u32(&bytes), 160);
        assert_eq!(read_u32(&bytes[4..]), 96);
        assert_eq!(read_u32(&bytes[8..]), 32);
        let header=br#"{"request":{"device_id":"test","effect":{"id":"a","name":"video","frames":[],"fps":60}},"treatment":"original","direction":"horizontal","colors":[[0,255,1],[0,0,0]]}"#;
        let mut packet = (header.len() as u32).to_le_bytes().to_vec();
        packet.extend(header);
        packet.extend(&bytes[16 + read_u32(&bytes[12..])..]);
        let request = parse_packet(&packet).unwrap();
        let renderer = crate::render::Renderer::new(request.effect, request.render).unwrap();
        let first = renderer.render(renderer.index(0.).unwrap(), None, false);
        assert!(first.pixels[0].0 > 185 && first.pixels[125].1 > 185);
        let last = renderer.render(renderer.index(1200.).unwrap(), None, false);
        assert!(last.pixels[0].2 > 185 && last.pixels[125].1 > 185);
    }
    #[test]
    fn adaptive_sampling_keeps_full_duration() {
        let mut clip = Clip::new(4, 4).unwrap();
        clip.samples = (0..18000).map(|i| (i * 10000, [0; 378])).collect();
        clip.add(180000000, 18000, |_, _| [128; 3]).unwrap();
        assert_eq!(clip.samples.len(), 9001);
        let bytes = clip.finish(180010000).unwrap();
        assert_eq!(
            bytes[16..]
                .chunks_exact(RECORD)
                .map(read_u32)
                .sum::<usize>(),
            180010000
        );
    }
}
