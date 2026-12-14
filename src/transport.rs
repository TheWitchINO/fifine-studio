#![allow(dead_code)]

use hidapi::HidDevice;

use crate::effect_engine::Rgb;

pub trait RgbTransport {
    fn send_rgb(&self, report_id: u8, colors: &[Rgb]) -> Result<(), String>;
}

pub struct HidRgbTransport<'a> {
    device: &'a HidDevice,
    rgb_order: [usize; 3],
}

impl<'a> HidRgbTransport<'a> {
    pub fn new(device: &'a HidDevice, order: &str) -> Result<Self, String> {
        let mut rgb_order = [0; 3];
        for (index, channel) in order.chars().enumerate() {
            let slot = match channel {
                'R' => 0,
                'G' => 1,
                'B' => 2,
                _ => return Err(format!("unsupported RGB channel {channel}")),
            };
            if index > 2 {
                return Err("RGB order must contain three channels".into());
            }
            rgb_order[slot] = index;
        }
        Ok(Self { device, rgb_order })
    }
}

impl RgbTransport for HidRgbTransport<'_> {
    fn send_rgb(&self, report_id: u8, colors: &[Rgb]) -> Result<(), String> {
        let mut report = Vec::with_capacity(colors.len() * 3 + 1);
        report.push(report_id);
        for color in colors {
            let values = [color.0, color.1, color.2];
            report.extend([
                values[self.rgb_order[0]],
                values[self.rgb_order[1]],
                values[self.rgb_order[2]],
            ]);
        }
        self.device
            .write(&report)
            .map(|_| ())
            .map_err(|error| error.to_string())
    }
}
