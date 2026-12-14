//! Short-time spectrum of the selected playback endpoint. No recording buffer.
use crate::voice::Capture;
use std::{
    f32::consts::TAU,
    time::{Duration, Instant},
};
use windows::Win32::{Media::Audio::MMDeviceEnumerator, System::Com::*};
const N: usize = 2048;
pub const BANDS: usize = 21;
pub type Levels = [f32; BANDS];
struct Apartment;
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { CoUninitialize() }
    }
}
pub struct Spectrum {
    capture: Capture,
    _apartment: Apartment,
    samples: [f32; N],
    buffer: Vec<f32>,
    last: Instant,
}
impl Spectrum {
    pub fn open(id: &str) -> Result<Self, String> {
        unsafe {
            CoInitializeEx(None, COINIT_MULTITHREADED)
                .ok()
                .map_err(|e| e.to_string())?;
            let apartment = Apartment;
            let api = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                .map_err(|e| e.to_string())?;
            let capture = Capture::loopback(&api, id).map_err(|e| format!("WASAPI · {e}"))?;
            Ok(Self {
                capture,
                _apartment: apartment,
                samples: [0.; N],
                buffer: Vec::with_capacity(4096),
                last: Instant::now(),
            })
        }
    }
    pub fn read(&mut self) -> Result<Levels, String> {
        for _ in 0..16 {
            self.buffer.clear();
            unsafe { self.capture.read(&mut self.buffer) }.map_err(|e| format!("WASAPI · {e}"))?;
            let n = self.buffer.len().min(N);
            if n == 0 {
                break;
            }
            self.last = Instant::now();
            self.samples.copy_within(n.., 0);
            self.samples[N - n..].copy_from_slice(&self.buffer[self.buffer.len() - n..]);
        }
        // Some endpoints stop producing packets entirely between streams.
        if self.last.elapsed() > Duration::from_millis(65) {
            self.samples.fill(0.);
            return Ok([0.; BANDS]);
        }
        Ok(analyze(&self.samples))
    }
}
fn analyze(input: &[f32; N]) -> Levels {
    let mut fft = [(0f32, 0f32); N];
    for (i, &sample) in input.iter().enumerate() {
        let j = i.reverse_bits() >> (usize::BITS - N.ilog2());
        if sample.is_finite() {
            fft[j].0 = sample * (0.5 - 0.5 * (TAU * i as f32 / N as f32).cos());
        }
    }
    for stage in 1..=N.ilog2() {
        let width = 1 << stage;
        let (sin, cos) = (-TAU / width as f32).sin_cos();
        for row in fft.chunks_exact_mut(width) {
            let (mut re, mut im) = (1., 0.);
            let (left, right) = row.split_at_mut(width / 2);
            for (p, q) in left.iter_mut().zip(right) {
                let a = q.0 * re - q.1 * im;
                let b = q.1 * re + q.0 * im;
                *q = (p.0 - a, p.1 - b);
                *p = (p.0 + a, p.1 + b);
                (re, im) = (re * cos - im * sin, re * sin + im * cos);
            }
        }
    }
    let mut bands = [0f32; BANDS];
    for (i, &(re, im)) in fft.iter().enumerate().take(N / 2).skip(2) {
        let freq = i as f32 * 48000. / N as f32;
        let band = ((freq / 46.).ln() / 400f32.ln() * BANDS as f32) as usize;
        if band < BANDS {
            bands[band] = bands[band].max((re * re + im * im).sqrt() * 4. / N as f32);
        }
    }
    bands
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn peaks_follow_frequency_and_amplitude() {
        let mut last = None;
        for hz in [94., 1000., 9000.] {
            let bands = analyze(&std::array::from_fn(|i| {
                0.5 * (TAU * i as f32 * hz / 48000.).sin()
            }));
            let (i, peak) = bands
                .iter()
                .enumerate()
                .max_by(|a, b| a.1.total_cmp(b.1))
                .unwrap();
            assert!(last.is_none_or(|n| i > n));
            assert!((0.4..0.51).contains(peak));
            last = Some(i);
        }
        assert_eq!(analyze(&[0.; N]), [0.; BANDS]);
    }
}
