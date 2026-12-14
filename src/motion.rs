//! Procedural lighting. One three-second cycle, shared by USB, thumbnails and editing.
use crate::effect_engine::{EffectFrame, Rgb};
use serde::Deserialize;
use std::f64::consts::TAU;

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Aurora,
    Comet,
    Gradient,
    Scanner,
    Ripple,
    Twinkle,
    Vortex,
    Fireworks,
}
#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Direction {
    Horizontal,
    Vertical,
    Reverse,
}
#[derive(Clone, Debug, Deserialize)]
pub struct Pattern {
    mode: Mode,
    colors: [Rgb; 2],
    density: u8,
    width: u8,
    direction: Direction,
    rate: u16,
}
fn pulse(t: f64) -> f64 {
    0.5 + 0.5 * (TAU * t).cos()
}
fn mix([Rgb(r, g, b), Rgb(x, y, z)]: [Rgb; 2], t: f64, k: f64) -> Rgb {
    let ch = |a: u8, b: u8| ((a as f64 + (b as f64 - a as f64) * t) * k).round() as u8;
    Rgb(ch(r, x), ch(g, y), ch(b, z))
}
impl Pattern {
    fn pixel(&self, i: usize, t: f64) -> Rgb {
        let col = i % 21;
        let x = if matches!(self.direction, Direction::Reverse) {
            20 - col
        } else {
            col
        } as f64
            / 20.;
        let y = (i / 21) as f64 / 5.;
        let (u, v) = if matches!(self.direction, Direction::Vertical) {
            (y, x)
        } else {
            (x, y)
        };
        let d = self.density as f64 / 100.;
        let w = self.width as f64 / 100.;
        let r = (u - 0.5).hypot(v - 0.5);
        let (shade, power) = match self.mode {
            Mode::Gradient => (pulse(u * (0.5 + 3. * d) - t), 0.25 + 0.75 * w),
            Mode::Comet => {
                let trail = (t - u * (1. + (3. * d).floor()) - 0.08 * v).rem_euclid(1.);
                (trail.sqrt(), (-trail / (0.035 + w * 0.36)).exp())
            }
            Mode::Scanner => {
                let dist = (u - pulse(t)).abs();
                (
                    pulse(d * 4. * u + v * 0.25),
                    (-dist / (0.025 + w * 0.24)).exp(),
                )
            }
            Mode::Ripple => {
                let radius = (u - 0.38).hypot((v - 0.5) * 0.55);
                let a = radius * (1.4 + 4. * d) - t * 2.;
                (pulse(a * 0.5), pulse(a).powf(1. + 6. * (1. - w)))
            }
            Mode::Aurora => {
                let wind = 0.28 * (TAU * (u - t)).sin() + 0.13 * (TAU * (2. * u + t)).cos();
                let a = u * (1. + d * 3.) + wind - t + 0.32 * v;
                (
                    pulse(a),
                    0.06 + 0.94 * pulse(v * 0.65 + wind * 0.7 - 0.3).powf(3. - 2.5 * w),
                )
            }
            Mode::Twinkle => {
                let seed = ((u * 131. + v * 497. + 1.).sin() * 43758.5453).rem_euclid(1.);
                let a = pulse(t * (1. + (seed * 3.).floor()) + seed * 79.);
                (
                    seed,
                    a.powf(3. + (1. - w) * 24.) * if seed < 0.08 + 0.92 * d { 1. } else { 0.08 },
                )
            }
            Mode::Vortex => {
                let a = (v - 0.5).atan2(u - 0.5) / TAU * (1. + (3. * d).floor()) + 2. * r - t;
                (pulse(a), pulse(a * 2.).powf(3.2 - 3. * w))
            }
            Mode::Fireworks => {
                let mut best = (0., 0.);
                for n in 0..(2 + (d * 5.) as usize) {
                    let j = n as f64;
                    let age = (t + j * 0.381966).fract();
                    let dx = u - (0.22 + 0.56 * (0.4 + j * 0.618).fract());
                    let dy = (v - 0.4 - 0.17 * (j * 3.).cos() - age * age * 0.4) * 0.43;
                    let dist = (dx.hypot(dy) - age * 0.49).abs();
                    let spokes = pulse(dy.atan2(dx) * 1.6 + j);
                    let light = (-dist / (0.018 + 0.065 * w)).exp()
                        * (0.22 + 0.78 * spokes)
                        * (1. - age).sqrt();
                    if light > best.1 {
                        best = ((j * 0.73 + age * 0.25).fract(), light);
                    }
                }
                best
            }
        };
        mix(self.colors, shade, power)
    }
    fn frame(&self, t: f64) -> EffectFrame {
        EffectFrame {
            pixels: (0..126).map(|i| self.pixel(i, t)).collect(),
        }
    }
    pub fn generate(&self) -> Result<Vec<EffectFrame>, String> {
        if self.width > 100 || self.density > 100 || !(10..=240).contains(&self.rate) {
            return Err("Invalid motion parameters".into());
        }
        let n = self.rate as usize * 3;
        Ok((0..n).map(|i| self.frame(i as f64 / n as f64)).collect())
    }
}
#[tauri::command]
pub fn generate_motion(pattern: Pattern, poster: bool) -> Result<tauri::ipc::Response, String> {
    let frames = if poster {
        vec![pattern.frame(0.237)]
    } else {
        pattern.generate()?
    };
    let bytes: Vec<u8> = frames
        .into_iter()
        .flat_map(|frame| frame.pixels.into_iter().flat_map(|Rgb(r, g, b)| [r, g, b]))
        .collect();
    Ok(tauri::ipc::Response::new(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn sample(mode: Mode) -> Pattern {
        Pattern {
            mode,
            colors: [Rgb(255, 0, 0), Rgb(0, 0, 255)],
            density: 45,
            width: 54,
            direction: Direction::Horizontal,
            rate: 60,
        }
    }
    #[test]
    fn all_generators_move_and_preserve_palette() {
        for mode in [
            Mode::Aurora,
            Mode::Comet,
            Mode::Gradient,
            Mode::Scanner,
            Mode::Ripple,
            Mode::Twinkle,
            Mode::Vortex,
            Mode::Fireworks,
        ] {
            let spec = sample(mode);
            let frames = spec.generate().unwrap();
            assert_eq!(frames.len(), 180);
            assert!(frames
                .iter()
                .all(|f| f.pixels.len() == 126 && f.pixels.iter().all(|p| p.1 == 0)));
            assert_ne!(frames[0].pixels, frames[37].pixels);
        }
    }
    #[test]
    fn reverse_mirrors_each_row_and_rate_is_bounded() {
        let mut spec = sample(Mode::Comet);
        let forward = spec.generate().unwrap();
        spec.direction = Direction::Reverse;
        let reverse = spec.generate().unwrap();
        for x in 0..21 {
            assert_eq!(forward[22].pixels[x], reverse[22].pixels[20 - x]);
        }
        spec.rate = 241;
        assert!(spec.generate().is_err());
    }
    #[test]
    fn preview_matches_renderer_and_clock() {
        use crate::{
            effect_engine::Effect,
            render::{RenderOptions, Renderer},
        };
        let spec = sample(Mode::Aurora);
        let pixels = spec.generate().unwrap();
        let effect = Effect {
            id: "test".into(),
            name: "test".into(),
            fps: 60,
            loop_mode: "once".into(),
            frames: vec![pixels[0].clone()],
        };
        let renderer = Renderer::new(
            effect,
            RenderOptions {
                pattern: Some(spec),
                speed: 2.,
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(renderer.index(502.), Some(60));
        assert_eq!(renderer.index(1501.), None);
        assert_eq!(renderer.render(60, None, false).pixels, pixels[60].pixels);
    }
}
