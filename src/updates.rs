//! Signed releases, manual installation only. Direct HTTPS never follows redirects.
use ring::{digest, signature};
use semver::Version;
use serde::{Deserialize, Serialize};
use std::{
    io::{Read, Write},
    os::windows::process::CommandExt,
    path::PathBuf,
    process::{Command, Stdio},
    sync::{mpsc, Mutex},
    time::Duration,
};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;
use url::Url;

const KEY: &[u8; 32] = include_bytes!("release.pub");
const LIMIT: usize = 128 * 1024 * 1024;
type Result<T> = std::result::Result<T, &'static str>;

#[derive(Deserialize)]
struct Envelope {
    payload: String,
    signature: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Release {
    product: String,
    target: String,
    version: String,
    size: usize,
    sha256: String,
}
#[derive(Serialize)]
pub struct Status {
    version: String,
    newer: bool,
    size: usize,
}
enum Source {
    File(PathBuf),
    Web(Url),
    Github,
}
#[derive(Default)]
pub struct Pending(Mutex<Option<(Release, Source)>>);

fn hex<const N: usize>(s: &str) -> Result<[u8; N]> {
    if s.len() != N * 2 || !s.is_ascii() {
        return Err("invalid");
    }
    let mut bytes = [0; N];
    for (i, b) in bytes.iter_mut().enumerate() {
        *b = u8::from_str_radix(&s[i * 2..i * 2 + 2], 16).map_err(|_| "invalid")?;
    }
    Ok(bytes)
}
fn parse(bytes: &[u8], key: &[u8]) -> Result<Release> {
    let doc: Envelope = serde_json::from_slice(bytes).map_err(|_| "invalid")?;
    signature::UnparsedPublicKey::new(&signature::ED25519, key)
        .verify(doc.payload.as_bytes(), &hex::<64>(&doc.signature)?)
        .map_err(|_| "signature")?;
    let item: Release = serde_json::from_str(&doc.payload).map_err(|_| "invalid")?;
    let v = Version::parse(&item.version).map_err(|_| "invalid")?;
    if item.product != "com.fifine.studio"
        || item.target != "windows-x86_64"
        || !v.pre.is_empty()
        || !v.build.is_empty()
        || item.size == 0
        || item.size > LIMIT
    {
        return Err("invalid");
    }
    hex::<32>(&item.sha256)?;
    Ok(item)
}
fn bounded(input: impl Read, limit: usize) -> Result<Vec<u8>> {
    let mut data = Vec::new();
    input
        .take(limit as u64 + 1)
        .read_to_end(&mut data)
        .map_err(|_| "read")?;
    if data.len() > limit {
        return Err("oversize");
    }
    Ok(data)
}
// Private releases use the user's existing GitHub CLI login. Never request a token
// from the webview or search the current directory for an executable.
fn github_args(name: Option<&str>) -> Result<Vec<String>> {
    let mut args = vec!["release".to_string(), "download".to_string()];
    if let Some(asset) = name {
        let version = asset
            .strip_prefix("fifine-studio-")
            .and_then(|s| s.strip_suffix("-setup.exe"))
            .ok_or("invalid")?;
        let v = Version::parse(version).map_err(|_| "invalid")?;
        if !v.pre.is_empty() || !v.build.is_empty() {
            return Err("invalid");
        }
        args.push(format!("v{v}"));
    }
    args.extend(
        [
            "--repo",
            "github.com/TheWitchINO/fifine-studio",
            "--pattern",
            name.unwrap_or("latest.json"),
            "--output",
            "-",
        ]
        .map(String::from),
    );
    Ok(args)
}

fn github_read(name: Option<&str>, limit: usize) -> Result<Vec<u8>> {
    let gh = [
        ("ProgramFiles", "GitHub CLI/gh.exe"),
        ("LOCALAPPDATA", "Programs/GitHub CLI/bin/gh.exe"),
    ]
    .into_iter()
    .filter_map(|(base, path)| std::env::var_os(base).map(|p| PathBuf::from(p).join(path)))
    .find(|path| path.is_absolute() && path.is_file())
    .ok_or("cli")?;
    let mut child = Command::new(gh)
        .args(github_args(name)?)
        .creation_flags(0x08000000) // CREATE_NO_WINDOW
        .env("GH_PROMPT_DISABLED", "1")
        .env("GH_NO_UPDATE_NOTIFIER", "1")
        .env("GH_NO_EXTENSION_UPDATE_NOTIFIER", "1")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .stdout(Stdio::piped())
        .spawn()
        .map_err(|_| "cli")?;
    let stdout = child.stdout.take().ok_or("github")?;
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(bounded(stdout, limit));
    });
    let timeout = Duration::from_secs(if name.is_none() { 30 } else { 150 });
    let deadline = std::time::Instant::now() + timeout;
    let data = rx.recv_timeout(timeout).unwrap_or(Err("github"));
    while data.is_ok() && std::time::Instant::now() < deadline {
        match child.try_wait() {
            Ok(Some(status)) => {
                return if status.success() {
                    data
                } else {
                    Err("github")
                }
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(25)),
            Err(_) => break,
        }
    }
    let _ = child.kill();
    let _ = child.wait();
    Err(data.err().unwrap_or("github"))
}

impl Source {
    fn web(input: &str) -> Result<Self> {
        let url = Url::parse(input).map_err(|_| "url")?;
        if url.scheme() != "https"
            || url.host_str().is_none()
            || !url.username().is_empty()
            || url.password().is_some()
            || url.fragment().is_some()
            || url.query().is_some()
            || !url.path().ends_with("/latest.json")
        {
            return Err("url");
        }
        Ok(Self::Web(url))
    }
    fn read(&self, name: Option<&str>, limit: usize) -> Result<Vec<u8>> {
        match self {
            Self::File(path) => {
                let file = name.map_or_else(|| path.clone(), |s| path.with_file_name(s));
                bounded(std::fs::File::open(file).map_err(|_| "read")?, limit)
            }
            Self::Github => github_read(name, limit),
            Self::Web(url) => {
                let url = match name {
                    None => url.clone(),
                    Some(s) => url.join(s).map_err(|_| "url")?,
                };
                let timeout = if name.is_none() { 15 } else { 150 };
                let config = ureq::Agent::config_builder()
                    .https_only(true)
                    .max_redirects(0)
                    .timeout_global(Some(Duration::from_secs(timeout)))
                    .build();
                let mut response = ureq::Agent::new_with_config(config)
                    .get(url.as_str())
                    .call()
                    .map_err(|_| "network")?;
                if response.status() != 200 {
                    return Err("network");
                }
                bounded(response.body_mut().as_reader(), limit)
            }
        }
    }
}
impl Release {
    fn newer(&self, installed: &str) -> bool {
        matches!((Version::parse(&self.version),Version::parse(installed)),(Ok(new),Ok(old)) if new>old)
    }
    fn download(&self, source: &Source) -> Result<Vec<u8>> {
        let name = format!("fifine-studio-{}-setup.exe", self.version);
        let data = source.read(Some(&name), self.size)?;
        if data.len() != self.size
            || digest::digest(&digest::SHA256, &data).as_ref() != hex::<32>(&self.sha256)?
        {
            return Err("checksum");
        }
        Ok(data)
    }
}
#[tauri::command]
pub async fn check_release(app: AppHandle, address: Option<String>) -> Result<Option<Status>> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Pending>();
        let mut pending = state.0.try_lock().map_err(|_| "busy")?;
        *pending = None;
        let source = if let Some(s) = address {
            if s == "github" {
                Source::Github
            } else {
                Source::web(&s)?
            }
        } else {
            let Some(file) = app
                .dialog()
                .file()
                .add_filter("FIFINE Studio", &["json"])
                .blocking_pick_file()
            else {
                return Ok(None);
            };
            Source::File(file.into_path().map_err(|_| "read")?)
        };
        let item = parse(&source.read(None, 16384)?, KEY)?;
        let newer = item.newer(env!("CARGO_PKG_VERSION"));
        let status = Status {
            version: item.version.clone(),
            size: item.size,
            newer,
        };
        if newer {
            *pending = Some((item, source))
        }
        Ok(Some(status))
    })
    .await
    .map_err(|_| "busy")?
}
#[tauri::command]
pub fn installed_build() -> bool {
    matches!(
        tauri::utils::platform::bundle_type(),
        Some(tauri::utils::config::BundleType::Nsis)
    )
}
#[tauri::command]
pub async fn install_release(app: AppHandle, version: String) -> Result<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Pending>();
        let mut pending = state.0.try_lock().map_err(|_| "busy")?;
        let (item, source) = pending.as_ref().ok_or("stale")?;
        if item.version != version || !item.newer(env!("CARGO_PKG_VERSION")) {
            return Err("stale");
        }
        let bytes = item.download(source)?;
        let mut file = tempfile::Builder::new()
            .prefix("FifineStudio-")
            .suffix("-setup.exe")
            .tempfile()
            .map_err(|_| "write")?;
        file.write_all(&bytes).map_err(|_| "write")?;
        file.as_file().sync_all().map_err(|_| "write")?;
        let path = file.into_temp_path();
        let mut installer = std::process::Command::new(&path);
        if installed_build() {
            installer.arg("/UPDATE");
        }
        installer.spawn().map_err(|_| "launch")?;
        let _ = path.keep();
        *pending = None;
        app.state::<crate::sound::Board>().stop(&app);
        app.exit(0);
        Ok(())
    })
    .await
    .map_err(|_| "busy")?
}

#[cfg(test)]
mod tests {
    use super::*;
    use ring::signature::{Ed25519KeyPair, KeyPair};
    fn signed(version: &str) -> (Vec<u8>, Vec<u8>) {
        let key = Ed25519KeyPair::from_seed_unchecked(&[7; 32]).unwrap();
        let payload=serde_json::json!({"product":"com.fifine.studio","target":"windows-x86_64","version":version,"size":3,
        "sha256":"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"}).to_string();
        let sig = key
            .sign(payload.as_bytes())
            .as_ref()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<String>();
        (
            serde_json::to_vec(&serde_json::json!({"payload":payload,"signature":sig})).unwrap(),
            key.public_key().as_ref().to_vec(),
        )
    }
    #[test]
    fn signature_and_version() {
        let (mut data, key) = signed("1.10.0");
        let item = parse(&data, &key).unwrap();
        assert!(item.newer("1.9.9"));
        assert!(!item.newer("1.10.0"));
        assert!(!item.newer("2.0.0"));
        assert!(parse(&data, KEY).is_err());
        let index = data.windows(6).position(|w| w == b"1.10.0").unwrap();
        data[index] = b'9';
        assert!(parse(&data, &key).is_err());
        assert!(parse(&signed("2.0.0-rc.1").0, &key).is_err());
    }
    #[test]
    fn local_package_hash_and_limits() {
        let (bytes, key) = signed("1.2.3");
        let r = parse(&bytes, &key).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("fifine-studio-1.2.3-setup.exe");
        let src = Source::File(dir.path().join("latest.json"));
        for (contents, ok) in [("abc", true), ("abd", false), ("abcd", false), ("", false)] {
            std::fs::write(&path, contents).unwrap();
            assert_eq!(r.download(&src).is_ok(), ok);
        }
    }
    #[test]
    fn github_downloads_only_exact_assets_from_our_repository() {
        let args = github_args(None).unwrap();
        assert_eq!(
            args,
            [
                "release",
                "download",
                "--repo",
                "github.com/TheWitchINO/fifine-studio",
                "--pattern",
                "latest.json",
                "--output",
                "-"
            ]
        );
        let asset = "fifine-studio-1.10.0-setup.exe";
        let args = github_args(Some(asset)).unwrap();
        assert_eq!(args[2], "v1.10.0");
        assert_eq!(args[6], asset);
        for bad in [
            "../other.exe",
            "fifine-studio-*-setup.exe",
            "fifine-studio-1.0.0-beta-setup.exe",
        ] {
            assert!(github_args(Some(bad)).is_err());
        }
    }
    #[test]
    fn https_only() {
        for value in [
            "file:///latest.json",
            "http://example.org/latest.json",
            "https://u:p@example.org/latest.json",
            "https://example.org/other.json",
        ] {
            assert!(Source::web(value).is_err());
        }
        assert!(Source::web("https://example.org/a/latest.json").is_ok());
    }
    #[test]
    #[ignore = "requires a packaged release; never launches it"]
    fn packaged_release() {
        let src = Source::File(PathBuf::from("../latest.json"));
        let r = parse(&src.read(None, 16384).unwrap(), KEY).unwrap();
        assert_eq!(r.version, env!("CARGO_PKG_VERSION"));
        assert!(r.download(&src).unwrap().starts_with(b"MZ"));
    }
}
