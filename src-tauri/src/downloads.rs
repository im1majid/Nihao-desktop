//! Downloads. Novel chapters are saved by the app itself, one after the other, as HTML files in
//! `<app data>/novel-downloads/<source>/<novel>/`. Comics are downloaded by Suwayomi-Server, which
//! has its own queue and folder; pausing covers both.

use crate::db::{queries, Db};
use crate::error::{AppError, AppResult};
use crate::sources::novel::NOVEL_PREFIX;
use crate::sources::SourceRegistry;
use rusqlite::OptionalExtension;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

/// Pause between two chapters, to go easy on the sites.
const PAUSE: Duration = Duration::from_millis(700);
/// After this many failures in a row the site is probably down or wants a check: stop asking it.
const MAX_FAILURES: usize = 3;
const QUEUE_SETTING: &str = "novel_download_queue";

/// Saved chapters can also be opened in a browser. Nothing in them may run or load there, except
/// images.
const HEAD: &str = "<!doctype html>\n<meta charset=\"utf-8\">\n<meta http-equiv=\"Content-Security-Policy\" \
content=\"default-src 'none'; img-src http: https: data:; style-src 'unsafe-inline'\">\n<title>";

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum DownloadState {
    Queued,
    Downloading,
    Error,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QueueItem {
    /// `None`: a chapter Suwayomi downloads that isn't in the app's own database.
    pub chapter_id: Option<i64>,
    /// Suwayomi's id of the chapter; `None` for novels.
    pub engine_id: Option<i64>,
    pub manga_id: Option<i64>,
    pub manga_title: String,
    pub chapter_name: String,
    pub state: DownloadState,
    /// 0 to 1, for comics.
    pub progress: Option<f64>,
    pub error: Option<String>,
}

#[derive(Default)]
struct Queue {
    items: Vec<QueueItem>,
    paused: bool,
    working: bool,
}

/// The queue as kept between launches.
#[derive(Default, Serialize, Deserialize)]
struct SavedQueue {
    chapters: Vec<i64>,
    paused: bool,
}

pub struct Downloads {
    db: Arc<Db>,
    novels: PathBuf,
    comics: PathBuf,
    queue: Mutex<Queue>,
}

impl Downloads {
    /// `data`: the app's data folder.
    pub fn new(db: Arc<Db>, data: &Path) -> Self {
        let this = Self {
            db,
            novels: data.join("novel-downloads"),
            comics: data.join("suwayomi-data").join("downloads"),
            queue: Mutex::default(),
        };
        if let Err(e) = this.move_texts_to_files() {
            eprintln!("[downloads] could not move the saved chapters to files: {e}");
        }
        this.delete_orphans();
        this
    }

    pub fn novels_dir(&self) -> &Path {
        &self.novels
    }

    pub fn comics_dir(&self) -> &Path {
        &self.comics
    }

    /// Where Suwayomi keeps the chapters of one entry.
    pub fn comic_dir(&self, source_name: &str, title: &str) -> PathBuf {
        self.comics.join("mangas").join(engine_file_name(source_name)).join(engine_file_name(title))
    }

    // ---------- files ----------

    /// Version 1.1.4 kept downloaded chapters inside the database.
    fn move_texts_to_files(&self) -> AppResult<()> {
        let old: Vec<i64> = self.db.with(|c| {
            let table = "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'chapter_texts')";
            if !c.query_row(table, [], |r| r.get::<_, bool>(0))? {
                return Ok(Vec::new());
            }
            let mut stmt = c.prepare("SELECT chapter_id FROM chapter_texts")?;
            let ids = stmt.query_map([], |r| r.get(0))?.collect::<rusqlite::Result<Vec<_>>>()?;
            Ok(ids)
        })?;
        for id in old {
            let html: Option<String> = self.db.with(|c| {
                Ok(c.query_row("SELECT html FROM chapter_texts WHERE chapter_id = ?", [id], |r| r.get(0)).optional()?)
            })?;
            if let Some(html) = html {
                self.save_chapter(id, "", &html)?;
            }
            self.db.with(|c| Ok(c.execute("DELETE FROM chapter_texts WHERE chapter_id = ?", [id])?))?;
        }
        Ok(())
    }

    /// `source_name`: names the folder; empty takes the source's id.
    pub fn save_chapter(&self, chapter_id: i64, source_name: &str, html: &str) -> AppResult<()> {
        let (chapter, manga) = self.db.with(|c| {
            let chapter = queries::get_chapter_by_id(c, chapter_id)?;
            let manga = queries::get_manga_by_id(c, chapter.manga_id)?;
            Ok((chapter, manga))
        })?;
        let source = match source_name {
            "" => manga.source_id.trim_start_matches(NOVEL_PREFIX),
            name => name,
        };
        // One folder for the whole novel, even when its title or its source's name changes.
        let folder = self
            .db
            .with(|c| queries::novel_folder(c, manga.id))?
            .unwrap_or_else(|| format!("{}/{}", file_name(source), file_name(&manga.title)));
        // Numbered, so the folder lists them in reading order.
        let name = file_name(&format!("{:04} {}", chapter.sort_order + 1, chapter.name));
        let path = match self.db.with(|c| queries::chapter_file(c, chapter_id))? {
            Some(path) => path,
            None => (1..)
                .map(|n| if n == 1 { format!("{folder}/{name}.html") } else { format!("{folder}/{name} ({n}).html") })
                .find(|p| !self.db.with(|c| queries::chapter_file_taken(c, p)).unwrap_or(false))
                .ok_or_else(|| AppError::Internal("no free file name".into()))?,
        };
        let file = self.novels.join(&path);
        if let Some(parent) = file.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let title = chapter.name.replace('&', "&amp;").replace('<', "&lt;");
        std::fs::write(&file, format!("{HEAD}{title}</title>\n<body dir=\"auto\">\n{html}"))?;
        self.db.with(|c| queries::set_chapter_file(c, chapter_id, &path))
    }

    /// A downloaded chapter's text; `None` if it isn't downloaded or its file was removed by hand.
    pub fn read_chapter(&self, chapter_id: i64) -> AppResult<Option<String>> {
        let Some(path) = self.db.with(|c| queries::chapter_file(c, chapter_id))? else { return Ok(None) };
        match std::fs::read_to_string(self.novels.join(&path)) {
            Ok(html) => Ok(Some(html)),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                self.delete_chapters(&[chapter_id])?;
                Ok(None)
            }
            Err(e) => Err(e.into()),
        }
    }

    pub fn delete_chapters(&self, chapter_ids: &[i64]) -> AppResult<()> {
        self.db.with(|c| queries::remove_chapter_files(c, chapter_ids))?;
        self.delete_orphans();
        Ok(())
    }

    /// Deletes files the app saved for chapters that are no longer downloaded, and folders this
    /// leaves empty. Files it didn't save are never touched.
    pub fn delete_orphans(&self) {
        let Ok(paths) = self.db.with(|c| queries::orphan_files(c)) else { return };
        for path in paths {
            let file = self.novels.join(&path);
            match std::fs::remove_file(&file) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
                    // Open in another program, probably. Tried again next time.
                    eprintln!("[downloads] could not delete {}: {e}", file.display());
                    continue;
                }
                _ => {}
            }
            let _ = self.db.with(|c| queries::forget_orphan_file(c, &path));
            for folder in file.ancestors().skip(1).take_while(|f| *f != self.novels) {
                // Refuses to remove a folder that still has something in it.
                if std::fs::remove_dir(folder).is_err() {
                    break;
                }
            }
        }
    }

    // ---------- the queue of novel chapters ----------

    fn queue(&self) -> MutexGuard<'_, Queue> {
        self.queue.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn remember(&self, queue: &Queue) {
        let saved = SavedQueue {
            chapters: queue.items.iter().filter_map(|i| i.chapter_id).collect(),
            paused: queue.paused,
        };
        if let Ok(json) = serde_json::to_string(&saved) {
            let _ = self.db.with(|c| queries::set_setting(c, QUEUE_SETTING, &json));
        }
    }

    /// Carries on with what the last run left.
    pub fn resume_last_run(&self, app: &AppHandle) {
        let saved: SavedQueue = self
            .db
            .with(|c| queries::get_setting(c, QUEUE_SETTING))
            .ok()
            .flatten()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        self.queue().paused = saved.paused;
        let _ = self.add(app, &saved.chapters);
    }

    pub fn paused(&self) -> bool {
        self.queue().paused
    }

    pub fn items(&self) -> Vec<QueueItem> {
        self.queue().items.clone()
    }

    /// Queues novel chapters that aren't downloaded yet; failed ones get another try. Returns how
    /// many there are to download.
    pub fn add(&self, app: &AppHandle, chapter_ids: &[i64]) -> AppResult<usize> {
        let mut new = Vec::new();
        for id in chapter_ids {
            // Chapters can vanish between two launches.
            let Ok((chapter, source_id)) = self.db.with(|c| queries::get_chapter_context(c, *id)) else { continue };
            if !source_id.starts_with(NOVEL_PREFIX) || chapter.downloaded {
                continue;
            }
            let title = self.db.with(|c| queries::get_manga_by_id(c, chapter.manga_id))?.title;
            new.push(QueueItem {
                chapter_id: Some(*id),
                engine_id: None,
                manga_id: Some(chapter.manga_id),
                manga_title: title,
                chapter_name: chapter.name,
                state: DownloadState::Queued,
                progress: None,
                error: None,
            });
        }
        let count = new.len();
        if count > 0 {
            let mut q = self.queue();
            for item in new {
                match q.items.iter_mut().find(|i| i.chapter_id == item.chapter_id) {
                    Some(old) if old.state == DownloadState::Error => *old = item,
                    Some(_) => {}
                    None => q.items.push(item),
                }
            }
            self.remember(&q);
        }
        self.work(app);
        Ok(count)
    }

    pub fn set_paused(&self, app: &AppHandle, paused: bool) {
        {
            let mut q = self.queue();
            q.paused = paused;
            self.remember(&q);
        }
        self.work(app);
    }

    /// Takes chapters out of the queue (`None`: all of them), the one in progress included.
    pub fn cancel(&self, chapter_ids: Option<&[i64]>) {
        let mut q = self.queue();
        match chapter_ids {
            Some(ids) => q.items.retain(|i| i.chapter_id.is_none_or(|id| !ids.contains(&id))),
            None => q.items.clear(),
        }
        self.remember(&q);
    }

    fn work(&self, app: &AppHandle) {
        {
            let mut q = self.queue();
            if q.working || q.paused || !q.items.iter().any(|i| i.state == DownloadState::Queued) {
                return;
            }
            q.working = true;
        }
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            let this = app.state::<Arc<Downloads>>().inner().clone();
            let sources = app.state::<crate::AppState>().sources.clone();
            let mut failures = 0;
            while let Some((id, manga_id)) = this.next() {
                let result = this.fetch(&sources, id).await;
                failures = if result.is_ok() { 0 } else { failures + 1 };
                this.finish(&app, id, manga_id, result, failures >= MAX_FAILURES);
                tokio::time::sleep(PAUSE).await;
            }
        });
    }

    /// The next chapter to download. `None` also ends the worker.
    fn next(&self) -> Option<(i64, i64)> {
        let mut q = self.queue();
        let paused = q.paused;
        let next = q.items.iter_mut().find(|i| !paused && i.state == DownloadState::Queued);
        match next.and_then(|i| Some((i.chapter_id?, i.manga_id?, i))) {
            Some((id, manga_id, item)) => {
                item.state = DownloadState::Downloading;
                Some((id, manga_id))
            }
            None => {
                q.working = false;
                None
            }
        }
    }

    async fn fetch(&self, sources: &SourceRegistry, chapter_id: i64) -> AppResult<(String, String)> {
        let (chapter, source_id) = self.db.with(|c| queries::get_chapter_context(c, chapter_id))?;
        let source = sources
            .novel(&source_id)?
            .ok_or_else(|| AppError::InvalidInput("this chapter is not a novel chapter".into()))?;
        let html = source.chapter_html(&chapter.url).await?;
        Ok((crate::sources::MangaSource::name(source.as_ref()).to_string(), html))
    }

    fn finish(&self, app: &AppHandle, id: i64, manga_id: i64, result: AppResult<(String, String)>, give_up: bool) {
        // Cancelled in the meantime: leave nothing behind.
        if !self.queue().items.iter().any(|i| i.chapter_id == Some(id)) {
            return;
        }
        let result = result.and_then(|(source, html)| self.save_chapter(id, &source, &html));
        let mut q = self.queue();
        match result {
            Ok(()) => q.items.retain(|i| i.chapter_id != Some(id)),
            Err(e) => {
                let error = e.to_string();
                for item in &mut q.items {
                    let hopeless = give_up && item.manga_id == Some(manga_id) && item.state == DownloadState::Queued;
                    if item.chapter_id == Some(id) || hopeless {
                        item.state = DownloadState::Error;
                        item.error = Some(error.clone());
                    }
                }
            }
        }
        self.remember(&q);
        drop(q);
        let _ = app.emit("downloads:changed", manga_id);
    }
}

/// A name Windows accepts for a file or folder.
fn file_name(name: &str) -> String {
    let clean: String = name
        .chars()
        .map(|c| if c.is_control() || "\"*/:<>?\\|".contains(c) { '_' } else { c })
        .take(80)
        .collect();
    let clean = clean.trim().trim_end_matches('.').trim_end();
    let stem = clean.split('.').next().unwrap_or("").trim_end().to_ascii_uppercase();
    let reserved = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (stem.len() == 4 && (stem.starts_with("COM") || stem.starts_with("LPT")) && stem.ends_with(|c: char| c.is_ascii_digit()));
    match clean {
        "" => "_".into(),
        _ if reserved => format!("_{clean}"),
        _ => clean.to_string(),
    }
}

/// How Suwayomi names folders (Mihon's `buildValidFilename`).
fn engine_file_name(name: &str) -> String {
    let name = name.trim_matches(|c| c == '.' || c == ' ');
    if name.is_empty() {
        return "(invalid)".into();
    }
    name.chars()
        .map(|c| if c < '\u{20}' || c == '\u{7f}' || "\"*/:<>?\\|".contains(c) { '_' } else { c })
        .take(240)
        .collect()
}

/// Size of everything in a folder. 0 if there is no such folder.
pub fn folder_size(dir: &Path) -> u64 {
    std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| match e.file_type() {
            Ok(t) if t.is_dir() => folder_size(&e.path()),
            Ok(t) if t.is_file() => e.metadata().map(|m| m.len()).unwrap_or(0),
            _ => 0,
        })
        .sum()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sources::{ScannedChapter, ScannedManga};

    fn novel(chapters: &[&str]) -> ScannedManga {
        ScannedManga {
            url: "n".into(),
            title: "What? A: title...".into(),
            author: None,
            artist: None,
            description: None,
            genres: Vec::new(),
            status: 1,
            cover: None,
            chapters: chapters
                .iter()
                .enumerate()
                .map(|(i, name)| ScannedChapter {
                    url: format!("n/{i}"),
                    name: (*name).into(),
                    chapter_number: i as f64 + 1.0,
                    date_upload: None,
                    order: i as i64,
                    scanlator: None,
                    downloaded: false,
                })
                .collect(),
        }
    }

    fn setup(name: &str) -> (PathBuf, Arc<Db>, i64, Vec<i64>) {
        let dir = std::env::temp_dir().join(format!("nihao-downloads-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let db = Arc::new(Db::open(Path::new(":memory:")).unwrap());
        let (manga, ids) = db
            .with(|c| {
                let id = queries::upsert_manga(c, "ln:demo", &novel(&["One", "الفصل 2"]), true)?;
                Ok((id, queries::get_chapters_by_manga(c, id)?.iter().map(|c| c.id).collect()))
            })
            .unwrap();
        (dir, db, manga, ids)
    }

    #[test]
    fn chapters_are_files_that_go_away_with_the_download() {
        let (dir, db, manga, ids) = setup("files");
        let d = Downloads::new(db.clone(), &dir);
        for id in &ids {
            d.save_chapter(*id, "Demo", "<p>text</p>").unwrap();
        }
        let folder = dir.join("novel-downloads/Demo/What_ A_ title");
        let second = folder.join("0002 الفصل 2.html");
        assert!(folder.join("0001 One.html").is_file() && second.is_file());
        assert!(d.read_chapter(ids[1]).unwrap().unwrap().ends_with("<p>text</p>"));

        // Something the user put there stays, and so does its folder.
        std::fs::write(folder.join("mine.txt"), "x").unwrap();
        d.delete_chapters(&ids[..1]).unwrap();
        assert!(!folder.join("0001 One.html").exists() && second.is_file());
        assert_eq!(d.read_chapter(ids[0]).unwrap(), None);

        // Removed by hand: no longer downloaded.
        std::fs::remove_file(&second).unwrap();
        assert_eq!(d.read_chapter(ids[1]).unwrap(), None);
        assert!(!db.with(|c| queries::get_chapter_by_id(c, ids[1])).unwrap().downloaded);
        assert!(folder.join("mine.txt").is_file());

        // The novel is deleted: its file goes at the next clean-up.
        std::fs::remove_file(folder.join("mine.txt")).unwrap();
        d.save_chapter(ids[0], "Demo", "x").unwrap();
        db.with(|c| Ok(c.execute("DELETE FROM mangas WHERE id = ?", [manga])?)).unwrap();
        d.delete_orphans();
        assert!(!dir.join("novel-downloads/Demo").exists() && dir.join("novel-downloads").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn saved_texts_become_files() {
        let (dir, db, _, ids) = setup("move");
        db.with(|c| {
            c.execute_batch("CREATE TABLE chapter_texts (chapter_id INTEGER PRIMARY KEY, html TEXT NOT NULL)")?;
            c.execute("INSERT INTO chapter_texts VALUES (?, '<p>old</p>')", [ids[0]])?;
            Ok(())
        })
        .unwrap();
        for _ in 0..2 {
            let d = Downloads::new(db.clone(), &dir);
            assert!(d.read_chapter(ids[0]).unwrap().unwrap().contains("<p>old</p>"));
            let left: i64 = db.with(|c| Ok(c.query_row("SELECT COUNT(*) FROM chapter_texts", [], |r| r.get(0))?)).unwrap();
            assert_eq!(left, 0);
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn names_are_valid_on_windows() {
        assert_eq!(file_name("a/b: c?"), "a_b_ c_");
        assert_eq!(file_name("../.."), ".._");
        assert_eq!(file_name(".."), "_");
        assert_eq!(file_name("con"), "_con");
        assert_eq!(file_name("Com1.x"), "_Com1.x");
        assert_eq!(engine_file_name("Name (EN): x."), "Name (EN)_ x");
    }
}
