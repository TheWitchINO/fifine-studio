use serde::Serialize;

#[derive(Clone, Debug, Serialize)]
pub struct DeviceProfile {
    pub id: String,
    pub display_name: String,
    pub vendor_id: u16,
    pub product_id: u16,
    pub led_rows: u16,
    pub led_columns: u16,
    pub rgb_order: String,
    pub usage: u16,
    pub usage_page: u16,
    pub status: String,
}

fn profile(
    id: &str,
    display_name: &str,
    vendor_id: u16,
    product_id: u16,
    led_rows: u16,
    led_columns: u16,
    rgb_order: &str,
) -> DeviceProfile {
    DeviceProfile {
        id: id.into(),
        display_name: display_name.into(),
        vendor_id,
        product_id,
        led_rows,
        led_columns,
        rgb_order: rgb_order.into(),
        usage: 0x55aa,
        usage_page: 0xff00,
        status: "profile".into(),
    }
}

fn legacy_profile(
    id: &str,
    display_name: &str,
    vendor_id: u16,
    product_id: u16,
    led_columns: u16,
) -> DeviceProfile {
    let mut result = profile(
        id,
        display_name,
        vendor_id,
        product_id,
        1,
        led_columns,
        "RGB",
    );
    result.usage = 0x0001;
    result.usage_page = 0x000c;
    result
}

pub fn bundled_profiles() -> Vec<DeviceProfile> {
    vec![
        // USB IDs and LED geometries are copied from the active Feifan profiles.
        profile("am8t", "fifine AM8T", 12610, 40976, 6, 3, "RGB"),
        profile("am8-pro", "fifine AM8 Pro", 12610, 424, 6, 3, "RGB"),
        profile("am9", "fifine AM9", 12610, 40969, 5, 6, "BGR"),
        profile("am68", "fifine AM68", 12610, 0x0a68, 5, 5, "BGR"),
        profile("a8-plus", "fifine A8Plus", 12610, 2688, 5, 15, "BGR"),
        profile("a9", "fifine A9", 12610, 681, 5, 15, "BGR"),
        profile("h9c-neo", "fifine H9C NEO", 12610, 0x0a9c, 1, 9, "BRG"),
        profile("h13", "fifine H13", 12610, 0x21, 6, 5, "BRG"),
        profile("h16", "fifine H16", 12610, 97, 2, 2, "BRG"),
        profile("h18v", "fifine H18V", 12610, 24, 1, 9, "BRG"),
        profile("h19", "fifine H19", 12610, 2841, 6, 5, "BRG"),
        profile("k688x", "fifine K688X", 12610, 0x0a8a, 6, 3, "BGR"),
        profile(
            "k688x-wireless",
            "fifine K688X 2.4G",
            12610,
            0x0a6a,
            6,
            3,
            "RGB",
        ),
        profile("sc8", "fifine SC8", 12610, 3208, 4, 7, "RGB"),
        profile("sc9", "fifine SC9", 12610, 2969, 4, 7, "RGB"),
        legacy_profile("bm66-pro", "fifine BM66 Pro", 12610, 102, 32),
        legacy_profile("bm88-pro", "fifine BM88 Pro", 12610, 0x0088, 36),
        legacy_profile("bs6", "fifine BS6", 0x3142, 0x0a09, 15),
        legacy_profile("bs6d", "fifine BS6", 0x3142, 0x0b06, 15),
        legacy_profile("bs9", "fifine BS9", 0x3142, 2566, 15),
        legacy_profile("bs9d", "fifine BS9", 0x3142, 0x0b09, 15),
        legacy_profile("ls2", "fifine LS2", 12610, 162, 20),
        legacy_profile("ls6", "fifine LS6", 12610, 166, 120),
        legacy_profile("led-band", "fifine LED band", 26115, 3, 200),
        legacy_profile("light-box", "fifine light box", 26115, 5, 400),
        legacy_profile("freqchip-hid", "FREQCHIP-HID", 26115, 1, 48),
        legacy_profile("bm38", "fifine BM38", 0x3142, 56, 48),
        profile("generic-21x6", "FIFINE RGB device", 0, 0, 6, 21, "RGB"),
    ]
}
