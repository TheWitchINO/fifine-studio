use crate::effect_engine::{Effect, EffectFrame, Rgb};
use serde::Deserialize;

#[derive(Debug, Clone, Deserialize)]
#[serde(default)]
pub struct RenderOptions {
    pub pattern: Option<crate::motion::Pattern>,
    pub durations: Vec<f64>,
    pub speed: f64,
    pub animation: String,
    pub order: String,
    pub gains: [u8; 3],
    pub gamma: f64,
    pub reverse: bool,
    pub segment: [usize; 2],
    pub delay: u64,
    pub reactive: bool,
    pub zone: Option<crate::live::Zone>,
    pub live: Option<u32>,
    pub row: i32,
}
impl Default for RenderOptions {
    fn default() -> Self {
        Self {
            pattern: None,
            durations: vec![],
            speed: 1.,
            animation: String::new(),
            order: "RGB".into(),
            gains: [100; 3],
            gamma: 1.,
            reverse: false,
            segment: [0, 1],
            delay: 0,
            reactive: false,
            zone: None,
            live: None,
            row: -1,
        }
    }
}
pub struct Renderer {
    pub options: RenderOptions,
    pub effect: Effect,
    ends: Vec<f64>,
    indices: Vec<usize>,
    lut: [[u8; 256]; 3],
    channels: [usize; 3],
}
impl Renderer {
    pub fn new(mut effect: Effect, mut options: RenderOptions) -> Result<Self, String> {
        if let Some(pattern) = &options.pattern {
            effect.frames = pattern.generate()?;
            options.durations = vec![3000. / effect.frames.len() as f64; effect.frames.len()];
            options.animation.clear();
        } else if effect.frames.len() == 1
            && matches!(
                options.animation.as_str(),
                "breathing" | "rainbow" | "chase"
            )
        {
            effect.frames.resize(180, effect.frames[0].clone());
            options.durations = vec![1000. / 60.; 180];
        }
        let count = effect.frames.len();
        if options.zone.is_some_and(|z| !z.valid())
            || count == 0
            || !(0.25..=4.).contains(&options.speed)
            || !(0.4..=3.).contains(&options.gamma)
            || options.delay > 5000
            || options.segment[0] >= options.segment[1]
            || options.segment[1] > 128
            || !(-1..=5).contains(&options.row)
        {
            return Err("Invalid scene parameters".into());
        }
        let mut order = options.order.as_bytes().to_vec();
        order.sort_unstable();
        if order != b"BGR" {
            return Err("Invalid channel permutation".into());
        }
        let channels = std::array::from_fn(|i| match options.order.as_bytes()[i] {
            b'R' => 0,
            b'G' => 1,
            _ => 2,
        });
        let lut = std::array::from_fn(|i| {
            std::array::from_fn(|v| {
                ((v as f64 / 255.).powf(options.gamma) * 255. * options.gains[i] as f64 / 100.)
                    .round() as u8
            })
        });
        let mut indices: Vec<_> = (0..count).collect();
        if options.animation == "static" {
            indices.truncate(1);
        } else if effect.loop_mode == "pingpong" && count > 2 {
            indices.extend((1..count - 1).rev());
        }
        let mut time = 0.;
        let mut ends = Vec::with_capacity(indices.len());
        for &idx in &indices {
            let duration = options
                .durations
                .get(idx)
                .copied()
                .unwrap_or(1000. / effect.fps as f64);
            if !(0.01..=86400000.).contains(&duration) {
                return Err("Invalid frame duration".into());
            }
            time += duration / options.speed;
            ends.push(time);
        }
        Ok(Self {
            options,
            effect,
            ends,
            indices,
            lut,
            channels,
        })
    }
    pub fn index(&self, ms: f64) -> Option<usize> {
        let cycle = *self.ends.last()?;
        if self.effect.loop_mode == "once" && ms >= cycle {
            return None;
        }
        let slot = self.ends.partition_point(|&end| end <= ms % cycle);
        self.indices.get(slot).copied()
    }
    pub fn render(&self, idx: usize, level: Option<f32>, strip: bool) -> EffectFrame {
        self.render_source(idx, level, strip, &self.effect.frames[idx].pixels, 21, 6)
    }
    pub fn render_live(&self, source: &[Rgb], strip: bool) -> EffectFrame {
        self.render_source(0, None, strip, source, crate::live::W, crate::live::H)
    }
    fn render_source(
        &self,
        idx: usize,
        level: Option<f32>,
        strip: bool,
        source: &[Rgb],
        width: usize,
        height: usize,
    ) -> EffectFrame {
        let phase = idx as f64 / self.effect.frames.len() as f64;
        let [part, count] = self.options.segment;
        let mode = self.options.animation.as_str();
        let gain = if mode == "breathing" {
            0.625 + 0.375 * (phase * std::f64::consts::TAU).sin()
        } else {
            1.
        };
        let audio = if self.options.reactive || mode == "audio" {
            level
                .map(|v| 0.08 + 0.92 * (v as f64 * 2.).min(1.))
                .unwrap_or(1.)
        } else {
            1.
        };
        let sample = |i: usize| {
            let x = if self.options.reverse {
                20 - i % 21
            } else {
                i % 21
            };
            let x = ((part * 20 + x) as f64 / count as f64).round() as usize;
            let position = (i / 21) * 21 + x;
            let offset = if mode == "chase" { idx * 2 } else { 0 };
            let mapped = if let Some(zone) = self.options.zone {
                zone.index(x as f64 / 20., (i / 21) as f64 / 5., width, height)
            } else {
                position
            };
            let Rgb(r, g, b) = source[(mapped + offset) % source.len()];
            let mut rgb = [r, g, b];
            if mode == "rainbow" {
                let hue = (phase * 360. + position as f64 * 3.) % 360.;
                let light = (r.max(g).max(b) as f64 / 510.).max(0.18);
                let chroma = light * 1.64;
                let x = chroma * (1. - ((hue / 60.) % 2. - 1.).abs());
                let c = chroma;
                let values = match (hue / 60.) as u8 {
                    0 => [c, x, 0.],
                    1 => [x, c, 0.],
                    2 => [0., c, x],
                    3 => [0., x, c],
                    4 => [x, 0., c],
                    _ => [c, 0., x],
                };
                rgb = values.map(|v| ((v + light - c / 2.) * 255.).round() as u8);
            }
            let [r, g, b] = self
                .channels
                .map(|c| self.lut[c][(rgb[c] as f64 * gain * audio).round() as usize]);
            Rgb(r, g, b)
        };
        let mut pixels: Vec<_> = (0..126).map(sample).collect();
        if strip {
            for x in 0..21 {
                let row = if self.options.row < 0 {
                    (0..6)
                        .max_by_key(|r| {
                            let Rgb(a, b, c) = pixels[r * 21 + x];
                            a.max(b).max(c)
                        })
                        .unwrap_or(0)
                } else {
                    self.options.row as usize
                };
                pixels[x] = pixels[row * 21 + x];
            }
        }
        EffectFrame { pixels }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn scene() -> Effect {
        Effect {
            id: "a".into(),
            name: "a".into(),
            fps: 60,
            loop_mode: "pingpong".into(),
            frames: vec![
                EffectFrame {
                    pixels: vec![Rgb(1, 2, 3); 126]
                };
                3
            ],
        }
    }
    #[test]
    fn durations_keep_real_time() {
        let r = Renderer::new(
            scene(),
            RenderOptions {
                speed: 0.5,
                durations: vec![50., 100., 200.],
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(
            [0., 99., 100., 300., 700., 900.].map(|t| r.index(t).unwrap()),
            [0, 0, 1, 2, 1, 0]
        );
    }
    #[test]
    fn calibrated_strip_samples_all_rows() {
        let mut s = scene();
        s.frames[0].pixels[105] = Rgb(200, 20, 10);
        let r = Renderer::new(
            s,
            RenderOptions {
                order: "BGR".into(),
                gains: [50, 100, 100],
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(r.render(0, None, true).pixels[0], Rgb(10, 20, 100));
        assert_eq!(r.render(0, None, false).pixels[0], Rgb(3, 2, 1));
    }
    #[test]
    fn maps_live_and_static_zones_before_calibration() {
        use crate::live::{Zone, H, W};
        let z = Zone {
            x: 50,
            y: 0,
            w: 50,
            h: 100,
            turn: 1,
        };
        let mut scene = scene();
        scene.frames[0].pixels[20] = Rgb(200, 20, 10);
        let mut live = vec![Rgb(1, 2, 3); W * H];
        live[W - 1] = Rgb(200, 20, 10);
        let opts = RenderOptions {
            zone: Some(z),
            row: 0,
            order: "BGR".into(),
            gains: [50, 100, 100],
            ..Default::default()
        };
        let r = Renderer::new(scene.clone(), opts.clone()).unwrap();
        assert_eq!(r.render_live(&live, true).pixels[0], Rgb(10, 20, 100));
        assert_eq!(r.render(0, None, false).pixels[0], Rgb(10, 20, 100));
        assert!(Renderer::new(
            scene,
            RenderOptions {
                zone: Some(Zone { w: 60, ..z }),
                ..opts
            }
        )
        .is_err());
    }
    #[test]
    fn panorama_splits_frame() {
        let mut s = scene();
        s.frames[0].pixels[10] = Rgb(210, 0, 0);
        let r = Renderer::new(
            s,
            RenderOptions {
                segment: [1, 2],
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(r.render(0, None, false).pixels[0], Rgb(210, 0, 0));
    }
}
