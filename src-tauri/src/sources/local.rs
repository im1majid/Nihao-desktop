use super::*;
use std::{
    cmp::Ordering,
    fs::{self, File},
    io::{BufReader, Read},
    path::PathBuf,
    time::UNIX_EPOCH,
};
use zip::ZipArchive;

pub struct LocalSource;

pub const LOCAL_SOURCE_ID: &str = "local";

#[async_trait]
impl MangaSource for LocalSource {
    fn id(&self) -> &str {
        LOCAL_SOURCE_ID
    }
    fn name(&self) -> &str {
        "Local"
    }
    fn lang(&self) -> &str {
        "other"
    }
    fn is_local(&self) -> bool {
        true
    }

    async fn scan_library(&self, location: &str) -> AppResult<Vec<ScannedManga>> {
        let root = PathBuf::from(location);
        blocking(move || scan(&root)).await
    }

    async fn get_chapters(&self, manga_url: &str) -> AppResult<Vec<ScannedChapter>> {
        let dir = PathBuf::from(manga_url);
        blocking(move || list_chapters(&dir)).await
    }

    async fn get_page_list(&self, chapter_url: &str) -> AppResult<Vec<PageDescriptor>> {
        let chapter = PathBuf::from(chapter_url);
        blocking(move || {
            Ok(list_pages(&chapter)?
                .into_iter()
                .enumerate()
                .map(|(index, name)| PageDescriptor { index, name })
                .collect())
        })
        .await
    }

    async fn get_page_bytes(&self, chapter_url: &str, index: usize) -> AppResult<ImageData> {
        let chapter = PathBuf::from(chapter_url);
        blocking(move || {
            let pages = list_pages(&chapter)?;
            let name = pages
                .get(index)
                .ok_or_else(|| AppError::NotFound(format!("page {index}")))?;
            let bytes = if chapter.is_dir() {
                fs::read(chapter.join(name))?
            } else {
                read_zip_entry(&chapter, name)?
            };
            Ok(ImageData { bytes, mime: mime_for_path(name) })
        })
        .await
    }

    async fn get_cover_bytes(&self, cover_ref: &str) -> AppResult<ImageData> {
        let cover_ref = cover_ref.to_string();
        blocking(move || {
            // `archive|entry` for covers inside archives; `|` is illegal in Windows paths.
            if let Some((archive, entry)) = cover_ref.split_once('|') {
                let bytes = read_zip_entry(Path::new(archive), entry)?;
                Ok(ImageData { bytes, mime: mime_for_path(entry) })
            } else {
                Ok(ImageData { bytes: fs::read(&cover_ref)?, mime: mime_for_path(&cover_ref) })
            }
        })
        .await
    }
}

// ---------- scanning ----------

fn scan(root: &Path) -> AppResult<Vec<ScannedManga>> {
    if !root.is_dir() {
        return Err(AppError::InvalidInput(format!("not a directory: {}", root.display())));
    }
    let entries = sorted_entries(root)?;
    // A folder is a single manga if it directly holds archives/images, or chapter
    // folders that directly hold images. Otherwise it is a library of manga folders.
    let is_manga_dir = entries
        .iter()
        .any(|p| p.is_file() && (is_archive(p) || is_supported_image(&file_name(p))))
        || entries.iter().any(|p| p.is_dir() && dir_has_images(p));

    if is_manga_dir {
        Ok(build_manga(root)?.into_iter().collect())
    } else {
        Ok(entries
            .iter()
            .filter(|p| p.is_dir())
            .filter_map(|p| build_manga(p).ok().flatten())
            .collect())
    }
}

fn build_manga(dir: &Path) -> AppResult<Option<ScannedManga>> {
    let chapters = list_chapters(dir)?;
    if chapters.is_empty() {
        return Ok(None);
    }
    let details = fs::read_to_string(dir.join("details.json"))
        .ok()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(s.trim_start_matches('\u{feff}')).ok());
    let text = |key: &str| {
        details
            .as_ref()
            .and_then(|d| d.get(key))
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from)
    };
    let genres = details
        .as_ref()
        .and_then(|d| d.get("genre"))
        .and_then(|g| g.as_array())
        .map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect())
        .unwrap_or_default();
    let status = details
        .as_ref()
        .and_then(|d| d.get("status"))
        .and_then(|s| s.as_i64().or_else(|| s.as_str().and_then(|x| x.trim().parse().ok())))
        .unwrap_or(0) as i32;

    Ok(Some(ScannedManga {
        url: path_string(dir),
        title: text("title").unwrap_or_else(|| file_name(dir)),
        author: text("author"),
        artist: text("artist"),
        description: text("description"),
        genres,
        status,
        cover: find_cover(dir, &chapters),
        chapters,
    }))
}

fn list_chapters(dir: &Path) -> AppResult<Vec<ScannedChapter>> {
    let entries = sorted_entries(dir)?;
    let mut found: Vec<(PathBuf, String)> = entries
        .iter()
        .filter_map(|p| {
            if p.is_file() && is_archive(p) {
                Some((p.clone(), p.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default()))
            } else if p.is_dir() && dir_has_images(p) {
                Some((p.clone(), file_name(p)))
            } else {
                None
            }
        })
        .collect();
    // Loose images in the manga folder form a single chapter.
    if found.is_empty() && entries.iter().any(|p| p.is_file() && is_supported_image(&file_name(p))) {
        found.push((dir.to_path_buf(), file_name(dir)));
    }
    Ok(found
        .into_iter()
        .enumerate()
        .map(|(i, (path, name))| ScannedChapter {
            url: path_string(&path),
            chapter_number: parse_chapter_number(&name).unwrap_or((i + 1) as f64),
            date_upload: mtime_secs(&path),
            order: i as i64,
            name,
            scanlator: None,
            downloaded: true,
        })
        .collect())
}

fn find_cover(dir: &Path, chapters: &[ScannedChapter]) -> Option<String> {
    if let Ok(entries) = sorted_entries(dir) {
        let explicit = entries.iter().find(|p| {
            p.is_file()
                && is_supported_image(&file_name(p))
                && p.file_stem().map(|s| s.to_string_lossy().eq_ignore_ascii_case("cover")).unwrap_or(false)
        });
        if let Some(p) = explicit {
            return Some(path_string(p));
        }
    }
    let first = PathBuf::from(&chapters.first()?.url);
    let page = list_pages(&first).ok()?.into_iter().next()?;
    if first.is_dir() {
        Some(path_string(&first.join(page)))
    } else {
        Some(format!("{}|{}", path_string(&first), page))
    }
}

// ---------- pages ----------

fn list_pages(chapter: &Path) -> AppResult<Vec<String>> {
    let mut names: Vec<String> = if chapter.is_dir() {
        fs::read_dir(chapter)?
            .filter_map(|e| e.ok())
            .filter(|e| e.path().is_file())
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .filter(|n| !n.starts_with('.') && is_supported_image(n))
            .collect()
    } else if is_archive(chapter) {
        let archive = ZipArchive::new(BufReader::new(File::open(chapter)?))?;
        archive
            .file_names()
            .filter(|n| !n.ends_with('/') && !n.contains("__MACOSX") && is_supported_image(n))
            .map(String::from)
            .collect()
    } else {
        return Err(AppError::NotFound(path_string(chapter)));
    };
    names.sort_by(|a, b| natural_cmp(a, b));
    Ok(names)
}

fn read_zip_entry(archive: &Path, entry: &str) -> AppResult<Vec<u8>> {
    let mut zip = ZipArchive::new(BufReader::new(File::open(archive)?))?;
    let mut file = zip.by_name(entry)?;
    let mut buf = Vec::with_capacity(file.size() as usize);
    file.read_to_end(&mut buf)?;
    Ok(buf)
}

// ---------- helpers ----------

fn path_string(p: &Path) -> String {
    p.to_string_lossy().into_owned()
}

fn file_name(p: &Path) -> String {
    p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
}

fn is_archive(p: &Path) -> bool {
    matches!(
        p.extension().map(|e| e.to_string_lossy().to_lowercase()).as_deref(),
        Some("cbz" | "zip")
    )
}

fn sorted_entries(dir: &Path) -> AppResult<Vec<PathBuf>> {
    let mut v: Vec<PathBuf> = fs::read_dir(dir)?
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .filter(|p| !file_name(p).starts_with('.'))
        .collect();
    v.sort_by(|a, b| natural_cmp(&file_name(a), &file_name(b)));
    Ok(v)
}

fn dir_has_images(dir: &Path) -> bool {
    fs::read_dir(dir)
        .map(|rd| rd.filter_map(|e| e.ok()).any(|e| e.path().is_file() && is_supported_image(&e.file_name().to_string_lossy())))
        .unwrap_or(false)
}

fn mtime_secs(p: &Path) -> Option<i64> {
    let t = fs::metadata(p).ok()?.modified().ok()?;
    Some(t.duration_since(UNIX_EPOCH).ok()?.as_secs() as i64)
}

/// Last number in the name, e.g. "Vol 2 Ch 15.5" -> 15.5.
fn parse_chapter_number(name: &str) -> Option<f64> {
    let b = name.as_bytes();
    let (mut i, mut last) = (0, None);
    while i < b.len() {
        if b[i].is_ascii_digit() {
            let start = i;
            while i < b.len() && b[i].is_ascii_digit() {
                i += 1;
            }
            if i + 1 < b.len() && b[i] == b'.' && b[i + 1].is_ascii_digit() {
                i += 1;
                while i < b.len() && b[i].is_ascii_digit() {
                    i += 1;
                }
            }
            last = name[start..i].parse::<f64>().ok();
        } else {
            i += 1;
        }
    }
    last
}

/// Case-insensitive natural ordering ("2" < "10").
pub fn natural_cmp(a: &str, b: &str) -> Ordering {
    let (mut ai, mut bi) = (a.chars().peekable(), b.chars().peekable());
    loop {
        match (ai.peek().copied(), bi.peek().copied()) {
            (None, None) => return Ordering::Equal,
            (None, _) => return Ordering::Less,
            (_, None) => return Ordering::Greater,
            (Some(x), Some(y)) => {
                if x.is_ascii_digit() && y.is_ascii_digit() {
                    let na = take_digits(&mut ai);
                    let nb = take_digits(&mut bi);
                    let (ta, tb) = (na.trim_start_matches('0'), nb.trim_start_matches('0'));
                    let o = ta.len().cmp(&tb.len()).then_with(|| ta.cmp(tb));
                    if o != Ordering::Equal {
                        return o;
                    }
                } else {
                    let o = x.to_lowercase().next().unwrap_or(x).cmp(&y.to_lowercase().next().unwrap_or(y));
                    if o != Ordering::Equal {
                        return o;
                    }
                    ai.next();
                    bi.next();
                }
            }
        }
    }
}

fn take_digits(it: &mut std::iter::Peekable<std::str::Chars<'_>>) -> String {
    let mut s = String::new();
    while let Some(&c) = it.peek() {
        if !c.is_ascii_digit() {
            break;
        }
        s.push(c);
        it.next();
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn natural_order() {
        assert_eq!(natural_cmp("ch2", "ch10"), Ordering::Less);
        assert_eq!(natural_cmp("Ch 01", "ch 1"), Ordering::Equal);
    }

    #[test]
    fn chapter_numbers() {
        assert_eq!(parse_chapter_number("Vol 2 Ch 15.5"), Some(15.5));
        assert_eq!(parse_chapter_number("Prologue"), None);
    }
}

