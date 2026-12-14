use serde::{Deserialize, Serialize};

pub const SOURCE_WIDTH: usize = 21;
pub const SOURCE_HEIGHT: usize = 6;
#[allow(dead_code)]
pub const SOURCE_PIXELS: usize = SOURCE_WIDTH * SOURCE_HEIGHT;

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Serialize)]
pub struct Rgb(pub u8, pub u8, pub u8);

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct EffectFrame {
    pub pixels: Vec<Rgb>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Effect {
    pub id: String,
    pub name: String,
    pub fps: u16,
    pub frames: Vec<EffectFrame>,
    #[serde(default)]
    pub loop_mode: String,
}

pub fn sample_to_device(frame: &EffectFrame, rows: usize, columns: usize) -> Vec<Rgb> {
    let rows = rows.max(1);
    let columns = columns.max(1);
    let mut output = Vec::with_capacity(rows * columns);
    for row in 0..rows {
        for column in 0..columns {
            let x = if columns == 1 {
                0.0
            } else {
                column as f32 / (columns - 1) as f32 * (SOURCE_WIDTH - 1) as f32
            };
            let y = if rows == 1 {
                0.0
            } else {
                row as f32 / (rows - 1) as f32 * (SOURCE_HEIGHT - 1) as f32
            };
            let x0 = x.floor() as usize;
            let y0 = y.floor() as usize;
            let x1 = (x0 + 1).min(SOURCE_WIDTH - 1);
            let y1 = (y0 + 1).min(SOURCE_HEIGHT - 1);
            let tx = x - x0 as f32;
            let ty = y - y0 as f32;
            let a = frame.pixels[y0 * SOURCE_WIDTH + x0];
            let b = frame.pixels[y0 * SOURCE_WIDTH + x1];
            let c = frame.pixels[y1 * SOURCE_WIDTH + x0];
            let d = frame.pixels[y1 * SOURCE_WIDTH + x1];
            output.push(Rgb(
                interpolate(a.0, b.0, c.0, d.0, tx, ty),
                interpolate(a.1, b.1, c.1, d.1, tx, ty),
                interpolate(a.2, b.2, c.2, d.2, tx, ty),
            ));
        }
    }
    output
}

fn interpolate(a: u8, b: u8, c: u8, d: u8, tx: f32, ty: f32) -> u8 {
    let top = a as f32 + (b as f32 - a as f32) * tx;
    let bottom = c as f32 + (d as f32 - c as f32) * tx;
    (top + (bottom - top) * ty).round().clamp(0.0, 255.0) as u8
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scales_a_single_source_pixel_to_a_device_strip() {
        let frame = EffectFrame {
            pixels: vec![Rgb(12, 34, 56); SOURCE_PIXELS],
        };
        let output = sample_to_device(&frame, 1, 48);
        assert_eq!(output.len(), 48);
        assert!(output
            .iter()
            .all(|pixel| pixel.0 == 12 && pixel.1 == 34 && pixel.2 == 56));
    }

    #[test]
    fn interpolates_between_corners() {
        let mut pixels = vec![Rgb(0, 0, 0); SOURCE_PIXELS];
        pixels[0] = Rgb(255, 0, 0);
        pixels[SOURCE_WIDTH - 1] = Rgb(0, 255, 0);
        pixels[(SOURCE_HEIGHT - 1) * SOURCE_WIDTH] = Rgb(0, 0, 255);
        pixels[SOURCE_PIXELS - 1] = Rgb(255, 255, 255);
        let output = sample_to_device(&EffectFrame { pixels }, 2, 2);
        assert_eq!(output[0], Rgb(255, 0, 0));
        assert_eq!(output[1], Rgb(0, 255, 0));
        assert_eq!(output[2], Rgb(0, 0, 255));
        assert_eq!(output[3], Rgb(255, 255, 255));
    }
}
