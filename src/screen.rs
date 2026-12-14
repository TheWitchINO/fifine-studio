//! Capture only a low-resolution colour grid, never a full-size bitmap.
use crate::{
    effect_engine::Rgb,
    live::{H, W},
};
use serde::Serialize;
use windows::{
    core::BOOL,
    Win32::{
        Foundation::{LPARAM, RECT},
        Graphics::Gdi::*,
    },
};

#[derive(Serialize, Clone, PartialEq)]
pub struct Display {
    pub id: String,
    x: i32,
    y: i32,
    width: i32,
    height: i32,
}

unsafe extern "system" fn collect(m: HMONITOR, _: HDC, _: *mut RECT, param: LPARAM) -> BOOL {
    let mut info = MONITORINFOEXW::default();
    info.monitorInfo.cbSize = std::mem::size_of_val(&info) as u32;
    if GetMonitorInfoW(m, &mut info.monitorInfo).as_bool() {
        let r = info.monitorInfo.rcMonitor;
        let id = String::from_utf16_lossy(&info.szDevice)
            .trim_end_matches('\0')
            .to_owned();
        let list = &mut *(param.0 as *mut Vec<Display>);
        list.push(Display {
            id,
            x: r.left,
            y: r.top,
            width: r.right - r.left,
            height: r.bottom - r.top,
        });
    }
    BOOL(1)
}
#[tauri::command]
pub fn live_displays() -> Vec<Display> {
    let mut list = Vec::new();
    unsafe {
        let _ = EnumDisplayMonitors(
            None,
            None,
            Some(collect),
            LPARAM(&mut list as *mut Vec<Display> as isize),
        );
    }
    list
}

pub struct Grid {
    dc: HDC,
    bitmap: HBITMAP,
    old: HGDIOBJ,
    bits: *mut u8,
}
impl Grid {
    pub fn new() -> Result<Self, String> {
        unsafe {
            let dc = CreateCompatibleDC(None);
            if dc.0.is_null() {
                return Err("No display context".into());
            }
            let info = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: W as i32,
                    biHeight: -(H as i32),
                    biPlanes: 1,
                    biBitCount: 32,
                    ..Default::default()
                },
                ..Default::default()
            };
            let mut bits = std::ptr::null_mut();
            let bitmap = CreateDIBSection(Some(dc), &info, DIB_RGB_COLORS, &mut bits, None, 0)
                .map_err(|e| {
                    let _ = DeleteDC(dc);
                    e.to_string()
                })?;
            let old = SelectObject(dc, bitmap.into());
            let grid = Self {
                dc,
                bitmap,
                old,
                bits: bits.cast(),
            };
            if old.0.is_null() || bits.is_null() || SetStretchBltMode(dc, HALFTONE) == 0 {
                return Err("Cannot create colour surface".into());
            }
            let _ = SetBrushOrgEx(dc, 0, 0, None);
            Ok(grid)
        }
    }
    pub fn sample(&mut self, display: &Display) -> Result<Vec<Rgb>, String> {
        if !live_displays().contains(display) {
            return Err("Display disconnected or resized".into());
        }
        unsafe {
            let dc = GetDC(None);
            if dc.0.is_null() {
                return Err("Display unavailable".into());
            }
            let result = self.copy(dc, display);
            let _ = ReleaseDC(None, dc);
            result
        }
    }
    unsafe fn copy(&mut self, dc: HDC, d: &Display) -> Result<Vec<Rgb>, String> {
        if !StretchBlt(
            self.dc,
            0,
            0,
            W as i32,
            H as i32,
            Some(dc),
            d.x,
            d.y,
            d.width,
            d.height,
            SRCCOPY,
        )
        .as_bool()
            || !GdiFlush().as_bool()
        {
            return Err("Screen Sync unavailable".into());
        }
        // DIB rows are top-down BGRX with a four-byte stride per pixel.
        Ok(std::slice::from_raw_parts(self.bits, 4 * W * H)
            .as_chunks::<4>()
            .0
            .iter()
            .map(|p| Rgb(p[2], p[1], p[0]))
            .collect())
    }
}
impl Drop for Grid {
    fn drop(&mut self) {
        unsafe {
            let _ = SelectObject(self.dc, self.old);
            let _ = DeleteObject(self.bitmap.into());
            let _ = DeleteDC(self.dc);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn gdi_offscreen_colour_and_orientation() {
        let source = Grid::new().unwrap();
        let mut dest = Grid::new().unwrap();
        let d = Display {
            id: String::new(),
            x: 0,
            y: 0,
            width: W as i32,
            height: H as i32,
        };
        unsafe {
            let bytes = std::slice::from_raw_parts_mut(source.bits, 4 * W * H);
            for (i, p) in bytes.as_chunks_mut::<4>().0.iter_mut().enumerate() {
                p.copy_from_slice(if i < W * H / 2 {
                    &[0, 10, 250, 0]
                } else {
                    &[250, 10, 0, 0]
                });
            }
            let frame = dest.copy(source.dc, &d).unwrap();
            assert_eq!(frame[0], Rgb(250, 10, 0));
            assert_eq!(frame[W * H - 1], Rgb(0, 10, 250));
        }
    }
}
