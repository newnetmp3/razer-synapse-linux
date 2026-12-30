//! synapse-setup imports Razer Synapse 4's client for razer-synapse-linux.
//!
//! Nothing of Razer's is shipped with this project. This tool asks Razer's
//! public package list for the current version, as Razer's own installer
//! does, downloads the package from Razer and unpacks the client from it.

mod asar;

use anyhow::{Context, Result, bail};
use md5::{Digest, Md5};
use serde_json::{Value, json};
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::Duration;

const DISCOVERY: &str = "https://discovery3.razerapi.com/api/v1/endpoints";
const MANIFEST: &str = "https://manifest3.razerapi.com/api/v1/releases";
/// Packages are only ever downloaded from here.
const PACKAGE_HOST: &str = "https://manifest-assets.razersynapse.com/";
/// Goes up when setup takes more from a package, so it is imported again.
const IMPORT_VERSION: u64 = 1;

struct Package {
    version: String,
    url: String,
    md5: String,
    size: u64,
}

fn main() {
    if let Err(e) = run() {
        eprintln!("synapse-setup: {e:#}");
        std::process::exit(1);
    }
}

fn run() -> Result<()> {
    let mut package = None;
    let (mut check, mut force) = (false, false);
    let mut args = std::env::args().skip(1);
    while let Some(a) = args.next() {
        match a.as_str() {
            "--package" => package = Some(PathBuf::from(args.next().context("--package needs a path")?)),
            "--check" => check = true,
            "--force" => force = true,
            _ => {
                println!(
                    "usage: synapse-setup [--check] [--force] [--package RazerAppEngineSetup.exe]\n\n\
                     --check    only show the current and the imported version\n\
                     --force    import even if this version is already imported\n\
                     --package  use a downloaded package; it must be the current version"
                );
                return Ok(());
            }
        }
    }

    let data = data_dir()?;
    println!("==> Asking Razer for the current version");
    let pkg = current_package()?;
    let have = imported(&data);
    println!("    current {}, imported {}", pkg.version, have.as_deref().unwrap_or("none"));
    if check {
        return Ok(());
    }
    if have.as_deref() == Some(&pkg.version) && !force {
        println!("    nothing to do");
        return Ok(());
    }

    let exe = match package {
        Some(p) => p,
        None => download(&pkg)?,
    };
    println!("==> Verifying the package");
    if md5_of(&exe)? != pkg.md5 {
        bail!("{} does not match the checksum in Razer's package list", exe.display());
    }

    println!("==> Unpacking the client");
    fs::create_dir_all(&data)?;
    let tmp = data.join("import.tmp");
    let _ = fs::remove_dir_all(&tmp);
    fs::create_dir_all(&tmp)?;
    let status = Command::new("7z")
        .args(["e", "-y", "-r"])
        .arg(format!("-o{}", tmp.display()))
        .arg(&exe)
        .arg("*app.asar")
        .stdout(Stdio::null())
        .status()
        .context("run 7z (install 7-Zip)")?;
    if !status.success() {
        bail!("7z could not unpack {}", exe.display());
    }
    // 7-Zip keeps this installer's backslashes in the file's name.
    let archive = fs::read_dir(&tmp)?
        .filter_map(|e| e.ok().map(|e| e.path()))
        .find(|p| p.is_file() && p.to_string_lossy().ends_with("app.asar"))
        .context("no app.asar in this package")?;
    let n = asar::extract(&archive, &tmp.join("app"))?;
    println!("    {n} files");

    let app = data.join("app");
    let _ = fs::remove_dir_all(&app);
    fs::rename(tmp.join("app"), &app)?;
    fs::remove_dir_all(&tmp)?;
    fs::write(
        data.join("import.json"),
        json!({ "version": pkg.version, "import": IMPORT_VERSION }).to_string(),
    )?;
    println!("==> Synapse {} imported into {}", pkg.version, app.display());
    Ok(())
}

fn env_dir(var: &str, fallback: &str) -> Result<PathBuf> {
    match std::env::var_os(var).map(PathBuf::from) {
        Some(p) if p.is_absolute() => Ok(p),
        _ => Ok(PathBuf::from(std::env::var_os("HOME").context("HOME is not set")?).join(fallback)),
    }
}

fn data_dir() -> Result<PathBuf> {
    Ok(env_dir("XDG_DATA_HOME", ".local/share")?.join("razer-synapse-linux"))
}

fn imported(data: &Path) -> Option<String> {
    let v: Value = serde_json::from_slice(&fs::read(data.join("import.json")).ok()?).ok()?;
    if v["import"] != IMPORT_VERSION || !data.join("app/package.json").exists() {
        return None;
    }
    v["version"].as_str().map(str::to_owned)
}

fn agent() -> ureq::Agent {
    let wait = Some(Duration::from_secs(30));
    ureq::Agent::config_builder()
        .https_only(true)
        .timeout_connect(wait)
        .timeout_recv_response(wait)
        .build()
        .into()
}

fn get_json(url: &str) -> Result<Value> {
    let mut res = agent().get(url).call().with_context(|| format!("ask {url}"))?;
    let body = res.body_mut().read_to_vec().with_context(|| format!("read {url}"))?;
    serde_json::from_slice(&body).with_context(|| format!("{url} did not answer with JSON"))
}

fn current_package() -> Result<Package> {
    let e = get_json(DISCOVERY)?;
    let hash = e["data"]["items"]
        .as_array()
        .and_then(|a| a.iter().find(|i| i["name"] == "prod"))
        .and_then(|i| i["hash"].as_str())
        .context("no production release in Razer's answer")?;
    if !hash.chars().all(|c| c.is_ascii_alphanumeric()) {
        bail!("unexpected release id {hash:?}");
    }
    // The installer also sends the PC's maker and model; they are left empty.
    let list = get_json(&format!(
        "{MANIFEST}/{hash}/tags/prod/products?os=windows&osver=11&arch=64&mfr=&model=0&sku=&l=en-US"
    ))?;
    engine_package(&list)
}

/// Finds Razer App Engine, which holds the client, among Synapse's modules.
fn engine_package(list: &Value) -> Result<Package> {
    let module = list["data"]["items"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|p| p["name"] == "Anne")
        .flat_map(|p| p["modules"].as_array().into_iter().flatten())
        .find(|m| m["name"] == "Razer App Engine")
        .context("Synapse 4 is not in Razer's package list")?;
    let text = |k: &str| module[k].as_str().map(str::to_owned).with_context(|| format!("package has no {k}"));
    let pkg = Package {
        version: text("version")?,
        url: text("download_url")?,
        md5: text("download_file_checksum")?.to_lowercase(),
        size: module["file_size"].as_u64().unwrap_or(0),
    };
    if !pkg.url.starts_with(PACKAGE_HOST) {
        bail!("unexpected download address {}", pkg.url);
    }
    if !pkg.version.chars().all(|c| c.is_ascii_digit() || c == '.') {
        bail!("unexpected version {:?}", pkg.version);
    }
    Ok(pkg)
}

fn download(pkg: &Package) -> Result<PathBuf> {
    let dir = env_dir("XDG_CACHE_HOME", ".cache")?.join("razer-synapse-linux");
    fs::create_dir_all(&dir)?;
    let file = dir.join(format!("RazerAppEngineSetup-{}.exe", pkg.version));
    if file.exists() && md5_of(&file)? == pkg.md5 {
        println!("==> Using {}", file.display());
        return Ok(file);
    }
    println!("==> Downloading {} ({} MB)", pkg.url, pkg.size / 1_000_000);
    let part = file.with_extension("part");
    let mut res = agent().get(&pkg.url).call().context("download failed")?;
    let mut from = res.body_mut().as_reader();
    let mut to = File::create(&part)?;
    let mut buf = vec![0u8; 1 << 16];
    let (mut done, mut shown) = (0u64, 0);
    loop {
        let n = from.read(&mut buf).context("download failed")?;
        if n == 0 {
            break;
        }
        to.write_all(&buf[..n])?;
        done += n as u64;
        let percent = (done * 100).checked_div(pkg.size).unwrap_or(0).min(100);
        if percent >= shown + 5 {
            shown = percent;
            println!("    {percent} %");
        }
    }
    fs::rename(&part, &file)?;
    Ok(file)
}

fn md5_of(path: &Path) -> Result<String> {
    let mut f = File::open(path).with_context(|| format!("open {}", path.display()))?;
    let mut h = Md5::new();
    let mut buf = vec![0u8; 1 << 20];
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(h.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn list(url: &str) -> Value {
        json!({"data": {"items": [
            {"name": "Chroma", "modules": []},
            {"name": "Anne", "modules": [
                {"name": "Razer Synapse"},
                {"name": "Razer App Engine", "version": "4.0.1", "download_url": url,
                 "download_file_checksum": "AB", "file_size": 5}]}]}})
    }

    #[test]
    fn finds_the_engine() {
        let p = engine_package(&list("https://manifest-assets.razersynapse.com/x.exe")).unwrap();
        assert_eq!((p.version.as_str(), p.md5.as_str(), p.size), ("4.0.1", "ab", 5));
    }

    #[test]
    fn refuses_other_hosts() {
        assert!(engine_package(&list("https://example.com/x.exe")).is_err());
    }
}
