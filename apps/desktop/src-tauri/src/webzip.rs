//! Web zips for game sites such as itch.io: a release web build's files, with index.html at the top of
//! the zip, packed by the app itself (raw deflate from flate2, CRC-32 from crc32fast). The run that makes
//! one (`export-web`) builds into `exports/web-release` and then runs this app with `CLI_FLAG`, so the
//! packing shows in the run's log like any other step. Only regular files inside the build folder go in:
//! links, and anything a link points at, are left out.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use flate2::write::DeflateEncoder;
use flate2::Compression;

pub const CLI_FLAG: &str = "--pack-web-zip";
/// Where the release web build goes, relative to the project root (the Play here build stays in exports/web).
pub const RELEASE_DIR: &str = "exports/web-release";

/// The zip's path relative to the project root: named after the project's folder.
pub fn zip_rel_path(root: &Path) -> String {
    let folder = root.file_name().and_then(|n| n.to_str()).unwrap_or("game");
    let safe: String = folder.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.' { c } else { '-' }).collect();
    let safe = safe.trim_matches(|c| c == '.' || c == '-');
    format!("exports/{}-web.zip", if safe.is_empty() { "game" } else { safe })
}

#[derive(Debug, PartialEq, Eq)]
pub struct Packed {
    pub files: usize,
    /// The names inside the zip, in order (paths relative to the build folder).
    pub names: Vec<String>,
    /// Size of the zip.
    pub bytes: u64,
    /// Size of the files before packing.
    pub raw: u64,
}

struct Entry {
    name: String,
    crc: u32,
    method: u16,
    packed: u32,
    size: u32,
    time: u16,
    date: u16,
    offset: u32,
}

/// The regular files under `dir`, as zip names (forward slashes), sorted. Links are skipped, never followed.
fn files_in(dir: &Path) -> Result<Vec<(String, PathBuf)>, String> {
    let mut out = Vec::new();
    for entry in walkdir::WalkDir::new(dir).follow_links(false) {
        let entry = entry.map_err(|e| format!("Could not read the build folder: {e}"))?;
        if !entry.file_type().is_file() {
            continue;
        }
        let rel = entry.path().strip_prefix(dir).map_err(|_| "A file is outside the build folder".to_string())?;
        let mut parts = Vec::new();
        for c in rel.components() {
            match c {
                std::path::Component::Normal(p) => parts.push(p.to_str().ok_or_else(|| format!("{} has a name that is not valid text", rel.display()))?.to_string()),
                _ => return Err(format!("{} is not a plain path inside the build folder", rel.display())),
            }
        }
        out.push((parts.join("/"), entry.path().to_path_buf()));
    }
    out.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(out)
}

/// A file's time as zips store it: the computer's local time (zip dates carry no time zone, and Info-ZIP's
/// zip and Python's zipfile write local times), so unpacked files show the times they had here.
fn dos_datetime(t: SystemTime) -> (u16, u16) {
    let secs = t.duration_since(SystemTime::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) as i64;
    dos_fields(secs.saturating_add(local_offset(secs)))
}

/// Seconds east of UTC on this computer at the Unix time `secs` (daylight saving included); 0 if unknown.
#[cfg(unix)]
fn local_offset(secs: i64) -> i64 {
    // time_t is 64-bit on the Macs and Linux PCs the app builds for.
    let t = secs as libc::time_t;
    // SAFETY: localtime_r reads `t` and writes only into `tm`, which outlives the call.
    let mut tm: libc::tm = unsafe { std::mem::zeroed() };
    if unsafe { libc::localtime_r(&t, &mut tm) }.is_null() {
        return 0;
    }
    tm.tm_gmtoff as i64
}

#[cfg(not(unix))]
fn local_offset(_secs: i64) -> i64 {
    0
}

/// MS-DOS date and time fields for a wall-clock time given as seconds since 1970-01-01 00:00 (two-second
/// steps, years 1980 to 2107).
fn dos_fields(secs: i64) -> (u16, u16) {
    let (days, rem) = (secs.div_euclid(86_400), secs.rem_euclid(86_400));
    // Days to a civil date (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + if month <= 2 { 1 } else { 0 };
    if year < 1980 {
        return (0, (1 << 5) | 1);
    }
    let year = year.min(2107);
    let time = ((rem / 3600) << 11) | (((rem % 3600) / 60) << 5) | ((rem % 60) / 2);
    let date = ((year - 1980) << 9) | (month << 5) | day;
    (time as u16, date as u16)
}

/// Packs the files under `dir` into `zip` (written beside it first, then renamed, so a stopped run never
/// leaves half a zip under the final name).
pub fn pack(dir: &Path, zip: &Path) -> Result<Packed, String> {
    if !dir.join("index.html").is_file() {
        return Err(format!("{} has no index.html: build the game for the web first", dir.display()));
    }
    let files = files_in(dir)?;
    if files.len() >= 0xFFFF {
        return Err("The build has too many files for a zip".into());
    }
    let tmp = zip.with_extension("zip.part");
    let result = write_zip(&files, &tmp);
    match result {
        Ok(packed) => {
            std::fs::rename(&tmp, zip).map_err(|e| format!("Could not save {}: {e}", zip.display()))?;
            Ok(packed)
        }
        Err(e) => {
            let _ = std::fs::remove_file(&tmp);
            Err(e)
        }
    }
}

fn write_zip(files: &[(String, PathBuf)], out_path: &Path) -> Result<Packed, String> {
    let too_big = || "The build is too large for a zip without Zip64 (4 GB)".to_string();
    let mut out = std::io::BufWriter::new(std::fs::File::create(out_path).map_err(|e| format!("Could not create {}: {e}", out_path.display()))?);
    let mut entries = Vec::with_capacity(files.len());
    let mut offset: u64 = 0;
    let mut raw: u64 = 0;
    for (name, path) in files {
        let data = std::fs::read(path).map_err(|e| format!("Could not read {name}: {e}"))?;
        let size = u32::try_from(data.len()).map_err(|_| too_big())?;
        raw += data.len() as u64;
        let crc = crc32fast::hash(&data);
        let mut enc = DeflateEncoder::new(Vec::with_capacity(data.len() / 2), Compression::best());
        enc.write_all(&data).map_err(|e| format!("Could not pack {name}: {e}"))?;
        let deflated = enc.finish().map_err(|e| format!("Could not pack {name}: {e}"))?;
        // Already-packed data (images, sounds) is stored as it is when deflating would not shrink it.
        let (method, body) = if deflated.len() < data.len() { (8u16, deflated) } else { (0u16, data) };
        let packed = u32::try_from(body.len()).map_err(|_| too_big())?;
        let modified = std::fs::metadata(path).and_then(|m| m.modified()).unwrap_or(SystemTime::UNIX_EPOCH);
        let (time, date) = dos_datetime(modified);
        let here = u32::try_from(offset).map_err(|_| too_big())?;
        let mut header = Vec::with_capacity(30 + name.len());
        header.extend_from_slice(&0x0403_4b50u32.to_le_bytes());
        header.extend_from_slice(&20u16.to_le_bytes()); // version needed: 2.0
        header.extend_from_slice(&0x0800u16.to_le_bytes()); // names are UTF-8
        header.extend_from_slice(&method.to_le_bytes());
        header.extend_from_slice(&time.to_le_bytes());
        header.extend_from_slice(&date.to_le_bytes());
        header.extend_from_slice(&crc.to_le_bytes());
        header.extend_from_slice(&packed.to_le_bytes());
        header.extend_from_slice(&size.to_le_bytes());
        header.extend_from_slice(&(name.len() as u16).to_le_bytes());
        header.extend_from_slice(&0u16.to_le_bytes());
        header.extend_from_slice(name.as_bytes());
        out.write_all(&header).and_then(|_| out.write_all(&body)).map_err(|e| format!("Could not write the zip: {e}"))?;
        offset += (header.len() + body.len()) as u64;
        entries.push(Entry { name: name.clone(), crc, method, packed, size, time, date, offset: here });
    }
    let cd_start = u32::try_from(offset).map_err(|_| too_big())?;
    let mut cd_size: u64 = 0;
    for e in &entries {
        let mut rec = Vec::with_capacity(46 + e.name.len());
        rec.extend_from_slice(&0x0201_4b50u32.to_le_bytes());
        rec.extend_from_slice(&(0x0300u16 | 20).to_le_bytes()); // made by: Unix, zip 2.0 (so the permissions below count)
        rec.extend_from_slice(&20u16.to_le_bytes());
        rec.extend_from_slice(&0x0800u16.to_le_bytes());
        rec.extend_from_slice(&e.method.to_le_bytes());
        rec.extend_from_slice(&e.time.to_le_bytes());
        rec.extend_from_slice(&e.date.to_le_bytes());
        rec.extend_from_slice(&e.crc.to_le_bytes());
        rec.extend_from_slice(&e.packed.to_le_bytes());
        rec.extend_from_slice(&e.size.to_le_bytes());
        rec.extend_from_slice(&(e.name.len() as u16).to_le_bytes());
        rec.extend_from_slice(&0u16.to_le_bytes()); // extra
        rec.extend_from_slice(&0u16.to_le_bytes()); // comment
        rec.extend_from_slice(&0u16.to_le_bytes()); // disk
        rec.extend_from_slice(&0u16.to_le_bytes()); // internal attributes
        rec.extend_from_slice(&((0o100644u32) << 16).to_le_bytes()); // a regular file, rw-r--r--
        rec.extend_from_slice(&e.offset.to_le_bytes());
        rec.extend_from_slice(e.name.as_bytes());
        out.write_all(&rec).map_err(|e| format!("Could not write the zip: {e}"))?;
        cd_size += rec.len() as u64;
    }
    let count = entries.len() as u16;
    let mut end = Vec::with_capacity(22);
    end.extend_from_slice(&0x0605_4b50u32.to_le_bytes());
    end.extend_from_slice(&0u16.to_le_bytes());
    end.extend_from_slice(&0u16.to_le_bytes());
    end.extend_from_slice(&count.to_le_bytes());
    end.extend_from_slice(&count.to_le_bytes());
    end.extend_from_slice(&u32::try_from(cd_size).map_err(|_| too_big())?.to_le_bytes());
    end.extend_from_slice(&cd_start.to_le_bytes());
    end.extend_from_slice(&0u16.to_le_bytes());
    out.write_all(&end).map_err(|e| format!("Could not write the zip: {e}"))?;
    out.flush().map_err(|e| format!("Could not write the zip: {e}"))?;
    let bytes = offset + cd_size + end.len() as u64;
    Ok(Packed { files: entries.len(), names: files.iter().map(|(name, _)| name.clone()).collect(), bytes, raw })
}

/// `game-studio --pack-web-zip <build folder> <zip file>`: the run step that packs a web build.
pub fn run_cli(args: &[String]) -> i32 {
    let [dir, zip] = args else {
        eprintln!("usage: {CLI_FLAG} <build folder> <zip file>");
        return 2;
    };
    match pack(Path::new(dir), Path::new(zip)) {
        Ok(p) => {
            println!("Packed {} files ({:.1} MB, {:.1} MB before packing) into {zip}", p.files, p.bytes as f64 / 1_048_576.0, p.raw as f64 / 1_048_576.0);
            let shown: Vec<&str> = p.names.iter().take(12).map(String::as_str).collect();
            let more = if p.names.len() > shown.len() { format!(" and {} more", p.names.len() - shown.len()) } else { String::new() };
            println!("In the zip: {}{more}", shown.join(", "));
            println!("Upload it to itch.io as an HTML game (Kind of project: HTML, then This file will be played in the browser). Single-threaded, so leave SharedArrayBuffer support off.");
            0
        }
        Err(e) => {
            eprintln!("{e}");
            1
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    fn u16_at(b: &[u8], i: usize) -> u16 {
        u16::from_le_bytes([b[i], b[i + 1]])
    }
    fn u32_at(b: &[u8], i: usize) -> u32 {
        u32::from_le_bytes([b[i], b[i + 1], b[i + 2], b[i + 3]])
    }

    /// Reads a zip back by its central directory: (name, contents) for every entry.
    fn read_back(zip: &[u8]) -> Vec<(String, Vec<u8>)> {
        let end = zip.len() - 22;
        assert_eq!(u32_at(zip, end), 0x0605_4b50);
        let count = u16_at(zip, end + 10) as usize;
        let mut at = u32_at(zip, end + 16) as usize;
        let mut out = Vec::new();
        for _ in 0..count {
            assert_eq!(u32_at(zip, at), 0x0201_4b50);
            let method = u16_at(zip, at + 10);
            let crc = u32_at(zip, at + 16);
            let packed = u32_at(zip, at + 20) as usize;
            let size = u32_at(zip, at + 24) as usize;
            let name_len = u16_at(zip, at + 28) as usize;
            let local = u32_at(zip, at + 42) as usize;
            let name = String::from_utf8(zip[at + 46..at + 46 + name_len].to_vec()).unwrap();
            assert_eq!(u32_at(zip, local), 0x0403_4b50);
            let start = local + 30 + u16_at(zip, local + 26) as usize + u16_at(zip, local + 28) as usize;
            let body = &zip[start..start + packed];
            let data = if method == 8 {
                let mut v = Vec::new();
                flate2::read::DeflateDecoder::new(body).read_to_end(&mut v).unwrap();
                v
            } else {
                body.to_vec()
            };
            assert_eq!(data.len(), size, "{name}");
            assert_eq!(crc32fast::hash(&data), crc, "{name}");
            out.push((name, data));
            at += 46 + name_len;
        }
        out
    }

    fn build_folder() -> tempfile::TempDir {
        let tmp = tempfile::tempdir().unwrap();
        let web = tmp.path().join("web");
        std::fs::create_dir_all(web.join("assets")).unwrap();
        std::fs::write(web.join("index.html"), "<!doctype html><title>Game</title>".repeat(50)).unwrap();
        // Data that does not shrink (stored) and data that does (deflated).
        let noise: Vec<u8> = (0..40_000u32).map(|i| (i.wrapping_mul(2_654_435_761) >> 13) as u8).collect();
        std::fs::write(web.join("index.wasm"), &noise).unwrap();
        std::fs::write(web.join("assets").join("notes.txt"), "rain ".repeat(2000)).unwrap();
        std::fs::write(tmp.path().join("secret.txt"), "not for the zip").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(tmp.path().join("secret.txt"), web.join("leak.txt")).unwrap();
        tmp
    }

    #[test]
    fn packs_the_build_with_index_html_at_the_top_and_leaves_links_out() {
        let tmp = build_folder();
        let zip = tmp.path().join("Game-web.zip");
        let packed = pack(&tmp.path().join("web"), &zip).unwrap();
        assert_eq!(packed.files, 3);
        let bytes = std::fs::read(&zip).unwrap();
        assert_eq!(packed.bytes, bytes.len() as u64);
        let entries = read_back(&bytes);
        let names: Vec<&str> = entries.iter().map(|(n, _)| n.as_str()).collect();
        assert_eq!(names, ["assets/notes.txt", "index.html", "index.wasm"]);
        assert_eq!(packed.names, names);
        assert_eq!(entries[0].1, "rain ".repeat(2000).into_bytes());
        assert!(!bytes.windows(15).any(|w| w == b"not for the zip"));
        assert!(!tmp.path().join("Game-web.zip.part").exists());
        // The text is deflated, the noise stored.
        assert!(packed.bytes < packed.raw);
    }

    #[test]
    fn macos_unzip_accepts_it() {
        let unzip = Path::new("/usr/bin/unzip");
        if !unzip.is_file() {
            return;
        }
        let tmp = build_folder();
        let zip = tmp.path().join("Game-web.zip");
        pack(&tmp.path().join("web"), &zip).unwrap();
        let out = std::process::Command::new(unzip).arg("-t").arg(&zip).output().unwrap();
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stdout));
        assert!(String::from_utf8_lossy(&out.stdout).contains("No errors detected"));
    }

    #[test]
    fn refuses_a_folder_without_a_web_build() {
        let tmp = tempfile::tempdir().unwrap();
        let err = pack(tmp.path(), &tmp.path().join("x.zip")).unwrap_err();
        assert!(err.contains("no index.html"), "{err}");
        assert!(!tmp.path().join("x.zip").exists());
    }

    #[test]
    fn names_the_zip_after_the_project_folder() {
        assert_eq!(zip_rel_path(Path::new("/p/Sunset-Cliffs")), "exports/Sunset-Cliffs-web.zip");
        assert_eq!(zip_rel_path(Path::new("/p/My Game (2)")), "exports/My-Game--2-web.zip");
        assert_eq!(zip_rel_path(Path::new("/p/..")), "exports/game-web.zip");
    }

    #[test]
    fn dates_are_stored_the_dos_way() {
        // 2026-12-08 13:45:30.
        let (time, date) = dos_fields(1_796_737_530);
        assert_eq!((date >> 9) + 1980, 2026);
        assert_eq!((date >> 5) & 0xF, 12);
        assert_eq!(date & 0x1F, 8);
        assert_eq!((time >> 11, (time >> 5) & 0x3F, (time & 0x1F) * 2), (13, 45, 30));
        assert_eq!(dos_fields(0), (0, 33));
        assert_eq!(dos_fields(i64::MAX / 2).1 >> 9, 2107 - 1980);
    }

    /// Zips hold local times: the offset matches what macOS's own `date` says for the same moments
    /// (one in winter, one in summer, so daylight saving is covered where the computer has it).
    #[cfg(target_os = "macos")]
    #[test]
    fn dates_are_the_computers_local_time() {
        for secs in [1_796_737_530_i64, 1_781_000_000] {
            let out = std::process::Command::new("/bin/date").args(["-r", &secs.to_string(), "+%z"]).output().unwrap();
            let z = String::from_utf8(out.stdout).unwrap();
            let z = z.trim();
            let sign = if z.starts_with('-') { -1 } else { 1 };
            let expected = sign * (z[1..3].parse::<i64>().unwrap() * 3600 + z[3..5].parse::<i64>().unwrap() * 60);
            assert_eq!(local_offset(secs), expected, "offset at {secs} ({z})");
            let t = SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(secs as u64);
            assert_eq!(dos_datetime(t), dos_fields(secs + expected));
        }
    }
}
