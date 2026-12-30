//! Minimal reader for Electron's asar archives.

use anyhow::{Context, Result, bail};
use serde_json::Value;
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Component, Path};

/// Extracts `archive` into `out` and returns the number of files written.
/// Files marked "unpacked" (Windows binaries) and links are left out.
pub fn extract(archive: &Path, out: &Path) -> Result<usize> {
    let mut f = File::open(archive).with_context(|| format!("open {}", archive.display()))?;
    let len = f.metadata()?.len();
    let mut head = [0u8; 16];
    f.read_exact(&mut head).context("asar header")?;
    let word = |i: usize| u32::from_le_bytes(head[i..i + 4].try_into().unwrap()) as u64;
    let (header_size, json_size) = (word(4), word(12));
    if json_size > len || header_size > len {
        bail!("{} is not an asar archive", archive.display());
    }
    let mut json = vec![0u8; json_size as usize];
    f.read_exact(&mut json)?;
    let header: Value = serde_json::from_slice(&json).context("asar index")?;
    fs::create_dir_all(out)?;
    let mut count = 0;
    walk(&mut f, len, 8 + header_size, &header, out, &mut count)?;
    Ok(count)
}

/// A name is safe when it is exactly one normal path component.
fn safe_name(name: &str) -> bool {
    let mut parts = Path::new(name).components();
    matches!(parts.next(), Some(Component::Normal(_)))
        && parts.next().is_none()
        && !name.contains('\\')
}

fn walk(f: &mut File, len: u64, base: u64, node: &Value, dir: &Path, count: &mut usize) -> Result<()> {
    let Some(files) = node["files"].as_object() else {
        return Ok(());
    };
    for (name, entry) in files {
        if !safe_name(name) {
            bail!("unsafe name in archive: {name:?}");
        }
        let path = dir.join(name);
        if entry.get("files").is_some() {
            fs::create_dir_all(&path)?;
            walk(f, len, base, entry, &path, count)?;
        } else if entry["unpacked"] == true || entry.get("link").is_some() {
            continue;
        } else {
            let offset: u64 = entry["offset"].as_str().context("asar offset")?.parse()?;
            let size = entry["size"].as_u64().context("asar size")?;
            let start = base.checked_add(offset).context("asar offset")?;
            if start.checked_add(size).is_none_or(|end| end > len) {
                bail!("{name} reaches past the end of the archive");
            }
            f.seek(SeekFrom::Start(start))?;
            let mut data = vec![0u8; size as usize];
            f.read_exact(&mut data)?;
            fs::write(&path, data)?;
            *count += 1;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn build(index: &str, body: &[u8]) -> Vec<u8> {
        let mut json = index.as_bytes().to_vec();
        let n = json.len() as u32;
        while json.len() % 4 != 0 {
            json.push(0);
        }
        let mut v = Vec::new();
        for w in [4, json.len() as u32 + 8, json.len() as u32 + 4, n] {
            v.extend(w.to_le_bytes());
        }
        v.extend(json);
        v.extend(body);
        v
    }

    fn run(tag: &str, bytes: &[u8]) -> (Result<usize>, std::path::PathBuf) {
        let d = std::env::temp_dir().join(format!("synapse-asar-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        fs::write(d.join("a.asar"), bytes).unwrap();
        (extract(&d.join("a.asar"), &d.join("out")), d)
    }

    #[test]
    fn extracts_nested_files() {
        let a = build(
            r#"{"files":{"d":{"files":{"x.js":{"offset":"0","size":3}}},"y":{"offset":"3","size":2},"n":{"unpacked":true,"size":9}}}"#,
            b"abcde",
        );
        let (r, d) = run("ok", &a);
        assert_eq!(r.unwrap(), 2);
        assert_eq!(fs::read(d.join("out/d/x.js")).unwrap(), b"abc");
        assert_eq!(fs::read(d.join("out/y")).unwrap(), b"de");
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn refuses_names_that_leave_the_directory() {
        let a = build(r#"{"files":{"..":{"files":{"x":{"offset":"0","size":1}}}}}"#, b"a");
        let (r, d) = run("bad", &a);
        assert!(r.is_err());
        assert!(!d.join("x").exists());
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn refuses_sizes_past_the_end() {
        let a = build(r#"{"files":{"x":{"offset":"0","size":999}}}"#, b"a");
        let (r, d) = run("long", &a);
        assert!(r.is_err());
        fs::remove_dir_all(d).unwrap();
    }
}
