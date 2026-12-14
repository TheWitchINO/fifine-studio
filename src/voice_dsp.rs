//! Mono voice strip, independent of the USB transport. All times are at 48 kHz.
use crate::commands::EqPoint;
use serde::Deserialize;
use std::f64::consts::TAU;

pub const RATE: usize = 48000;
#[derive(Debug, Clone, Deserialize)]
pub struct Settings {
    pub bypass: bool,
    pub trim: f32,
    pub lowcut: f32,
    pub gate: f32,
    pub deess: f32,
    pub threshold: f32,
    pub ratio: f32,
    pub attack: f32,
    pub release: f32,
    pub gain: f32,
    pub ceiling: f32,
    pub bands: Vec<EqPoint>,
}
pub fn validate_bands(points: &[EqPoint]) -> Result<(), String> {
    if points.len() > 10
        || points.iter().any(|b| {
            b.filter_type > 2
                || !(20.0..=20000.0).contains(&b.frequency)
                || !(0.1..=20.).contains(&b.q)
                || !(-24.0..=24.0).contains(&b.gain)
        })
    {
        return Err("Invalid EQ band".into());
    }
    Ok(())
}
impl Settings {
    pub fn validate(&self) -> Result<(), String> {
        for (v, min, max) in [
            (self.trim, -18., 18.),
            (self.lowcut, 0., 250.),
            (self.gate, -80., -20.),
            (self.deess, 0., 12.),
            (self.threshold, -48., 0.),
            (self.ratio, 1., 10.),
            (self.attack, 1., 80.),
            (self.release, 30., 600.),
            (self.gain, -18., 18.),
            (self.ceiling, -12., 0.),
        ] {
            if !(min..=max).contains(&v) {
                return Err("Invalid voice settings".into());
            }
        }
        validate_bands(&self.bands)
    }
}
#[derive(Default)]
struct Biquad {
    b: [f64; 3],
    a: [f64; 2],
    z: [f64; 2],
}
impl Biquad {
    fn new(kind: u16, hz: f32, q: f32, gain: f32) -> Self {
        let (s, c) = (TAU * hz as f64 / RATE as f64).sin_cos();
        let a = 10f64.powf(gain as f64 / 40.);
        let alpha = s / (2. * q as f64);
        let (p, m, k) = (a + 1., a - 1., (2. * a).sqrt() * s);
        // Peak and unit-slope shelves use the same convention as the EQ plot.
        let [b0, b1, b2, a0, a1, a2] = match kind {
            0 => [
                a * (p - m * c + k),
                2. * a * (m - p * c),
                a * (p - m * c - k),
                p + m * c + k,
                -2. * (m + p * c),
                p + m * c - k,
            ],
            1 => [
                1. + alpha * a,
                -2. * c,
                1. - alpha * a,
                1. + alpha / a,
                -2. * c,
                1. - alpha / a,
            ],
            2 => [
                a * (p + m * c + k),
                -2. * a * (m + p * c),
                a * (p + m * c - k),
                p - m * c + k,
                2. * (m - p * c),
                p - m * c - k,
            ],
            _ => [
                (1. + c) / 2.,
                -1. - c,
                (1. + c) / 2.,
                1. + alpha,
                -2. * c,
                1. - alpha,
            ],
        };
        Self {
            b: [b0 / a0, b1 / a0, b2 / a0],
            a: [a1 / a0, a2 / a0],
            z: [0.; 2],
        }
    }
    fn tick(&mut self, x: f64) -> f64 {
        let y = self.b[0] * x + self.z[0];
        self.z = [
            self.b[1] * x - self.a[0] * y + self.z[1],
            self.b[2] * x - self.a[1] * y,
        ];
        y
    }
}
fn amp(db: f32) -> f32 {
    10f32.powf(db / 20.)
}
fn coeff(ms: f32) -> f32 {
    1. - (-1000. / (RATE as f32 * ms)).exp()
}
fn follow(value: &mut f32, target: f32, attack: f32, release: f32) {
    let k = if target > *value { attack } else { release };
    *value += k * (target - *value);
}
pub struct Chain {
    filters: Vec<Biquad>,
    high: Biquad,
    settings: Settings,
    trim: f32,
    gain: f32,
    ceiling: f32,
    gate_threshold: f32,
    attack: f32,
    release: f32,
    env: f32,
    gate_gain: f32,
    hold: usize,
    sibilance: f32,
    pub reduction: f32,
    limit: f32,
}
impl Chain {
    pub fn new(s: Settings) -> Self {
        let mut filters = Vec::with_capacity(11);
        if s.lowcut > 0. {
            filters.push(Biquad::new(
                3,
                s.lowcut.max(1.),
                std::f32::consts::FRAC_1_SQRT_2,
                0.,
            ));
        }
        filters.extend(
            s.bands
                .iter()
                .map(|b| Biquad::new(b.filter_type, b.frequency, b.q, b.gain)),
        );
        Self {
            filters,
            high: Biquad::new(3, 5500., 0.707, 0.),
            trim: amp(s.trim),
            gain: amp(s.gain),
            ceiling: amp(s.ceiling),
            gate_threshold: amp(s.gate),
            attack: coeff(s.attack),
            release: coeff(s.release),
            settings: s,
            env: 0.,
            gate_gain: 0.,
            hold: 0,
            sibilance: 0.,
            reduction: 0.,
            limit: 1.,
        }
    }
    pub fn tick(&mut self, input: f32) -> f32 {
        if self.settings.bypass {
            return input.clamp(-1., 1.);
        }
        let mut y = (input * self.trim) as f64;
        for filter in &mut self.filters {
            y = filter.tick(y);
        }
        let mut x = (y as f32).clamp(-1000., 1000.);
        if self.settings.gate > -80. {
            if x.abs() > self.gate_threshold {
                self.hold = RATE / 12;
            }
            let target = if self.hold > 0 {
                self.hold -= 1;
                1.
            } else {
                0.
            };
            follow(&mut self.gate_gain, target, coeff(1.), coeff(45.));
            x *= self.gate_gain;
        }
        if self.settings.deess > 0. {
            let high = self.high.tick(x as f64) as f32;
            follow(&mut self.sibilance, high.abs(), coeff(1.), coeff(55.));
            let amount = ((self.sibilance - 0.025) * 12.).clamp(0., 1.);
            x *= amp(-amount * self.settings.deess);
        }
        follow(&mut self.env, x.abs(), self.attack, self.release);
        let above = (20. * self.env.max(1e-8).log10() - self.settings.threshold).max(0.);
        self.reduction = above * (1. - 1. / self.settings.ratio);
        x *= amp(-self.reduction) * self.gain;
        let target = (self.ceiling / x.abs().max(1e-8)).min(1.);
        self.limit = target.min(self.limit + coeff(70.) * (1. - self.limit));
        (x * self.limit).clamp(-self.ceiling, self.ceiling)
    }
}
pub fn wav(raw: &[f32], s: Settings) -> Vec<u8> {
    let mut chain = Chain::new(s);
    let len = raw.len() as u32 * 2;
    let mut bytes = Vec::with_capacity(44 + len as usize);
    bytes.extend(b"RIFF");
    bytes.extend((36 + len).to_le_bytes());
    bytes.extend(b"WAVEfmt ");
    bytes.extend(16u32.to_le_bytes());
    bytes.extend([1, 0, 1, 0]);
    bytes.extend((RATE as u32).to_le_bytes());
    bytes.extend((RATE as u32 * 2).to_le_bytes());
    bytes.extend([2, 0, 16, 0]);
    bytes.extend(b"data");
    bytes.extend(len.to_le_bytes());
    for x in raw {
        bytes.extend(((chain.tick(*x) * 32767.).round() as i16).to_le_bytes());
    }
    bytes
}

#[cfg(test)]
mod tests {
    use super::*;
    fn neutral() -> Settings {
        Settings {
            bypass: false,
            trim: 0.,
            lowcut: 0.,
            gate: -80.,
            deess: 0.,
            threshold: 0.,
            ratio: 1.,
            attack: 5.,
            release: 150.,
            gain: 0.,
            ceiling: 0.,
            bands: vec![],
        }
    }
    fn rms(s: Settings, hz: f32, level: f32) -> f32 {
        let mut chain = Chain::new(s);
        let mut sum = 0.;
        for i in 0..RATE {
            let sample = level * (i as f32 * std::f32::consts::TAU * hz / RATE as f32).sin();
            let y = chain.tick(sample);
            if i >= RATE / 2 {
                sum += y * y;
            }
        }
        (sum * 2. / RATE as f32).sqrt()
    }
    #[test]
    fn filter_response_and_gain() {
        let mut s = neutral();
        s.lowcut = 120.;
        assert!(rms(s.clone(), 30., 0.1) < 0.006);
        assert!(rms(s.clone(), 1000., 0.1) > 0.069);
        s.bands.push(EqPoint {
            filter_type: 1,
            frequency: 1000.,
            q: 1.,
            gain: 6.,
        });
        assert!((rms(s.clone(), 1000., 0.1) - 0.141).abs() < 0.002);
        s.bands[0].filter_type = 2;
        assert!(rms(s.clone(), 8000., 0.1) > 0.138);
        s.bands[0].filter_type = 0;
        s.lowcut = 0.;
        assert!(rms(s, 100., 0.1) > 0.138);
    }
    #[test]
    fn dynamics_gate_sibilance_compressor_and_ceiling() {
        let mut s = neutral();
        s.gate = -45.;
        assert_eq!(rms(s.clone(), 1000., 0.001), 0.);
        assert!(rms(s.clone(), 1000., 0.1) > 0.069);
        s.deess = 10.;
        assert!(rms(s.clone(), 10000., 0.35) < 0.13);
        assert!(rms(s.clone(), 200., 0.35) > 0.23);
        s.threshold = -24.;
        s.ratio = 5.;
        assert!(rms(s.clone(), 200., 0.5) < 0.14);
        s.ceiling = -6.;
        s.gain = 18.;
        let mut c = Chain::new(s);
        for _ in 0..10000 {
            assert!(c.tick(0.9).abs() <= 0.502);
        }
    }
    #[test]
    fn sample_and_validation() {
        let mut s = neutral();
        s.trim = 12.;
        s.bypass = true;
        let bytes = wav(&[0., 1., -1.], s.clone());
        assert_eq!(bytes.len(), 50);
        assert_eq!(&bytes[44..], &[0, 0, 255, 127, 1, 128]);
        s.trim = f32::NAN;
        assert!(s.validate().is_err());
        assert!(validate_bands(&[EqPoint {
            filter_type: 0,
            frequency: 1.,
            gain: 1.,
            q: 1.
        }])
        .is_err());
    }
}
