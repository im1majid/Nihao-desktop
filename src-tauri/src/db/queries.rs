use crate::error::{AppError, AppResult};
use crate::models::*;
use crate::sources::ScannedManga;
use rusqlite::{params, params_from_iter, Connection, OptionalExtension, Row, ToSql};
use std::time::{SystemTime, UNIX_EPOCH};

pub fn now_secs() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

// ---------- row mapping ----------

const MANGA_COLS: &str =
    "m.id, m.source_id, m.url, m.title, m.author, m.artist, m.description, m.genre, m.status, m.cover, m.favorite_at, m.added_at, m.notes";

fn map_manga(r: &Row) -> rusqlite::Result<Manga> {
    let genre: Option<String> = r.get(7)?;
    let favorite_at: Option<i64> = r.get(10)?;
    Ok(Manga {
        id: r.get(0)?,
        source_id: r.get(1)?,
        url: r.get(2)?,
        title: r.get(3)?,
        author: r.get(4)?,
        artist: r.get(5)?,
        description: r.get(6)?,
        genres: genre.and_then(|g| serde_json::from_str(&g).ok()).unwrap_or_default(),
        status: r.get(8)?,
        cover: r.get(9)?,
        favorite: favorite_at.is_some(),
        favorite_at,
        added_at: r.get(11)?,
        notes: r.get(12)?,
    })
}

const CHAPTER_COLS: &str =
    "id, manga_id, url, name, chapter_number, date_upload, sort_order, read, bookmark, last_page_read, page_count, scanlator, downloaded";

fn map_chapter(r: &Row) -> rusqlite::Result<Chapter> {
    Ok(Chapter {
        id: r.get(0)?,
        manga_id: r.get(1)?,
        url: r.get(2)?,
        name: r.get(3)?,
        chapter_number: r.get(4)?,
        date_upload: r.get(5)?,
        sort_order: r.get(6)?,
        read: r.get(7)?,
        bookmark: r.get(8)?,
        last_page_read: r.get(9)?,
        page_count: r.get(10)?,
        scanlator: r.get(11)?,
        downloaded: r.get(12)?,
    })
}

fn map_category(r: &Row) -> rusqlite::Result<Category> {
    Ok(Category { id: r.get(0)?, name: r.get(1)?, sort_order: r.get(2)?, flags: r.get(3)? })
}

// ---------- manga / library ----------

#[derive(Default)]
pub struct LibraryFilter {
    pub id: Option<i64>,
    pub category_id: Option<i64>,
    pub search: Option<String>,
    pub favorites_only: bool,
}

pub fn query_mangas(conn: &Connection, f: &LibraryFilter) -> AppResult<Vec<MangaWithCounts>> {
    let mut sql = format!(
        "SELECT {MANGA_COLS},
            (SELECT COUNT(*) FROM chapters c WHERE c.manga_id = m.id),
            (SELECT COUNT(*) FROM chapters c WHERE c.manga_id = m.id AND c.read = 0),
            (SELECT COALESCE(group_concat(mc.category_id), '') FROM manga_categories mc WHERE mc.manga_id = m.id),
            EXISTS (SELECT 1 FROM chapters c WHERE c.manga_id = m.id AND c.read = 1 AND c.chapter_number > 0
                AND c.chapter_number = (SELECT MAX(n.chapter_number) FROM chapters n WHERE n.manga_id = m.id))
         FROM mangas m WHERE 1 = 1"
    );
    let mut args: Vec<Box<dyn ToSql>> = Vec::new();
    if let Some(id) = f.id {
        sql.push_str(" AND m.id = ?");
        args.push(Box::new(id));
    }
    if f.favorites_only {
        sql.push_str(" AND m.favorite_at IS NOT NULL");
    }
    if let Some(s) = f.search.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        sql.push_str(" AND m.title LIKE ? ESCAPE '\\'");
        let escaped = s.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_");
        args.push(Box::new(format!("%{escaped}%")));
    }
    if let Some(cid) = f.category_id {
        sql.push_str(" AND EXISTS (SELECT 1 FROM manga_categories mc WHERE mc.manga_id = m.id AND mc.category_id = ?)");
        args.push(Box::new(cid));
    }
    sql.push_str(" ORDER BY m.title COLLATE NOCASE");

    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(params_from_iter(args.iter().map(|a| a.as_ref())), |r| {
        let cats: String = r.get(15)?;
        let (chapter_count, unread_count): (i64, i64) = (r.get(13)?, r.get(14)?);
        let newest_read: bool = r.get(16)?;
        Ok(MangaWithCounts {
            manga: map_manga(r)?,
            chapter_count,
            unread_count,
            // Reading the newest chapter is enough: other scanlators' copies may stay unread.
            caught_up: newest_read || (chapter_count > 0 && unread_count == 0),
            category_ids: cats.split(',').filter_map(|c| c.parse().ok()).collect(),
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

pub fn get_library(
    conn: &Connection,
    category_id: Option<i64>,
    search: Option<String>,
    favorites_only: bool,
) -> AppResult<Vec<MangaWithCounts>> {
    query_mangas(conn, &LibraryFilter { id: None, category_id, search, favorites_only })
}

pub fn get_manga_by_id(conn: &Connection, id: i64) -> AppResult<Manga> {
    conn.query_row(&format!("SELECT {MANGA_COLS} FROM mangas m WHERE m.id = ?"), [id], map_manga)
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("manga {id}")))
}

/// The local id of a source entry that was saved before (opened from Browse or in the library).
pub fn find_manga_id(conn: &Connection, source_id: &str, url: &str) -> AppResult<Option<i64>> {
    Ok(conn
        .query_row("SELECT id FROM mangas WHERE source_id = ?1 AND url = ?2", params![source_id, url], |r| r.get(0))
        .optional()?)
}

pub fn get_manga_detail(conn: &Connection, id: i64) -> AppResult<MangaDetail> {
    let manga = query_mangas(conn, &LibraryFilter { id: Some(id), ..Default::default() })?
        .into_iter()
        .next()
        .ok_or_else(|| AppError::NotFound(format!("manga {id}")))?;
    Ok(MangaDetail { chapters: get_chapters_by_manga(conn, id)?, categories: get_categories(conn)?, manga })
}

/// Insert or refresh a manga (and its chapters), preserving user state
/// (favorite, read flags, progress). Returns the manga id.
pub fn upsert_manga(conn: &mut Connection, source_id: &str, m: &ScannedManga, favorite: bool) -> AppResult<i64> {
    let now = now_secs();
    let genre = serde_json::to_string(&m.genres).map_err(|e| AppError::Internal(e.to_string()))?;
    let tx = conn.transaction()?;
    let id: i64 = tx.query_row(
        "INSERT INTO mangas(source_id, url, title, author, artist, description, genre, status, cover, favorite_at, added_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
         ON CONFLICT(source_id, url) DO UPDATE SET
            title = excluded.title, author = excluded.author, artist = excluded.artist,
            description = excluded.description, genre = excluded.genre, status = excluded.status,
            cover = excluded.cover,
            favorite_at = COALESCE(mangas.favorite_at, excluded.favorite_at)
         RETURNING id",
        params![source_id, m.url, m.title, m.author, m.artist, m.description, genre, m.status, m.cover, favorite.then_some(now), now],
        |r| r.get(0),
    )?;
    for c in &m.chapters {
        tx.execute(
            "INSERT INTO chapters(manga_id, url, name, chapter_number, date_upload, sort_order, scanlator, downloaded)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT(manga_id, url) DO UPDATE SET
                name = excluded.name, chapter_number = excluded.chapter_number,
                date_upload = excluded.date_upload, sort_order = excluded.sort_order,
                scanlator = excluded.scanlator,
                downloaded = excluded.downloaded OR EXISTS (SELECT 1 FROM chapter_files f WHERE f.chapter_id = chapters.id)",
            params![id, c.url, c.name, c.chapter_number, c.date_upload, c.order, c.scanlator, c.downloaded],
        )?;
    }
    // Drop chapters that vanished from the source. An empty list (e.g. a failed or
    // partial fetch) never wipes existing chapters.
    if !m.chapters.is_empty() {
        let keep: std::collections::HashSet<&str> = m.chapters.iter().map(|c| c.url.as_str()).collect();
        let existing: Vec<(i64, String)> = {
            let mut stmt = tx.prepare("SELECT id, url FROM chapters WHERE manga_id = ?")?;
            let rows = stmt.query_map([id], |r| Ok((r.get(0)?, r.get(1)?)))?;
            rows.collect::<rusqlite::Result<_>>()?
        };
        for (cid, url) in existing {
            if !keep.contains(url.as_str()) {
                tx.execute("DELETE FROM chapters WHERE id = ?", [cid])?;
            }
        }
    }
    tx.commit()?;
    Ok(id)
}

pub fn toggle_favorite(conn: &Connection, id: i64) -> AppResult<bool> {
    let changed = conn.execute(
        "UPDATE mangas SET favorite_at = CASE WHEN favorite_at IS NULL THEN ?1 ELSE NULL END WHERE id = ?2",
        params![now_secs(), id],
    )?;
    if changed == 0 {
        return Err(AppError::NotFound(format!("manga {id}")));
    }
    Ok(conn.query_row("SELECT favorite_at IS NOT NULL FROM mangas WHERE id = ?", [id], |r| r.get(0))?)
}

/// Mihon's migration: gives the library entry `to` what the user had on `from` (read chapters,
/// bookmarks, categories, notes). With `replace`, `to` also takes over its place in the library and
/// its reading history, and `from` leaves the library. Returns the ids of chapters that became read.
pub fn migrate_entry(conn: &mut Connection, from: i64, to: i64, replace: bool) -> AppResult<Vec<i64>> {
    if from == to {
        return Err(AppError::InvalidInput("this is the same entry".into()));
    }
    let old_manga = get_manga_by_id(conn, from)?;
    let old = get_chapters_by_manga(conn, from)?;
    let new = get_chapters_by_manga(conn, to)?;
    if new.is_empty() && !old.is_empty() {
        return Err(AppError::Source("this source has no chapters for it".into()));
    }
    let highest_read = old.iter().filter(|c| c.read).map(|c| c.chapter_number).fold(0.0, f64::max);
    let same = |a: &Chapter, b: &Chapter| {
        if a.chapter_number > 0.0 {
            a.chapter_number == b.chapter_number
        } else {
            b.chapter_number <= 0.0 && a.name.trim().eq_ignore_ascii_case(b.name.trim())
        }
    };

    let tx = conn.transaction()?;
    let mut became_read = Vec::new();
    for c in &new {
        // Several scanlators may have the same chapter.
        let matches: Vec<&Chapter> = old.iter().filter(|o| same(c, o)).collect();
        let read = if matches.is_empty() {
            c.chapter_number > 0.0 && c.chapter_number <= highest_read
        } else {
            matches.iter().any(|o| o.read)
        };
        let bookmark = matches.iter().any(|o| o.bookmark);
        let page = if read || c.read { 0 } else { matches.iter().map(|o| o.last_page_read).max().unwrap_or(0) };
        tx.execute(
            "UPDATE chapters SET read = (read OR ?1), bookmark = (bookmark OR ?2), last_page_read = MAX(last_page_read, ?3)
             WHERE id = ?4",
            params![read, bookmark, page, c.id],
        )?;
        if read && !c.read {
            became_read.push(c.id);
        }
        if replace {
            for o in &matches {
                tx.execute(
                    "UPDATE OR IGNORE history SET manga_id = ?1, chapter_id = ?2 WHERE chapter_id = ?3",
                    params![to, c.id, o.id],
                )?;
            }
        }
    }
    tx.execute(
        "INSERT OR IGNORE INTO manga_categories(manga_id, category_id)
         SELECT ?1, category_id FROM manga_categories WHERE manga_id = ?2",
        params![to, from],
    )?;
    tx.execute("UPDATE mangas SET notes = ?1 WHERE id = ?2 AND notes = ''", params![old_manga.notes, to])?;
    if replace {
        tx.execute(
            "UPDATE mangas SET favorite_at = ?1, added_at = ?2 WHERE id = ?3",
            params![old_manga.favorite_at.unwrap_or_else(now_secs), old_manga.added_at, to],
        )?;
        tx.execute("UPDATE mangas SET favorite_at = NULL WHERE id = ?", [from])?;
        tx.execute("DELETE FROM manga_categories WHERE manga_id = ?", [from])?;
    } else {
        tx.execute("UPDATE mangas SET favorite_at = COALESCE(favorite_at, ?1) WHERE id = ?2", params![now_secs(), to])?;
    }
    tx.commit()?;
    Ok(became_read)
}

// ---------- chapters ----------

pub fn get_chapters_by_manga(conn: &Connection, manga_id: i64) -> AppResult<Vec<Chapter>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {CHAPTER_COLS} FROM chapters WHERE manga_id = ? ORDER BY sort_order ASC, id ASC"
    ))?;
    let rows = stmt.query_map([manga_id], map_chapter)?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

pub fn get_chapter_by_id(conn: &Connection, id: i64) -> AppResult<Chapter> {
    conn.query_row(&format!("SELECT {CHAPTER_COLS} FROM chapters WHERE id = ?"), [id], map_chapter)
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("chapter {id}")))
}

/// Chapter plus the id of the source that owns its manga.
pub fn get_chapter_context(conn: &Connection, id: i64) -> AppResult<(Chapter, String)> {
    let chapter = get_chapter_by_id(conn, id)?;
    let source_id: String =
        conn.query_row("SELECT source_id FROM mangas WHERE id = ?", [chapter.manga_id], |r| r.get(0))?;
    Ok((chapter, source_id))
}

/// Where a downloaded novel chapter is, relative to the novel downloads folder.
pub fn chapter_file(conn: &Connection, chapter_id: i64) -> AppResult<Option<String>> {
    Ok(conn
        .query_row("SELECT path FROM chapter_files WHERE chapter_id = ?", [chapter_id], |r| r.get(0))
        .optional()?)
}

/// The folder that holds a novel's downloaded chapters, if it has any.
pub fn novel_folder(conn: &Connection, manga_id: i64) -> AppResult<Option<String>> {
    let path: Option<String> = conn
        .query_row(
            "SELECT f.path FROM chapter_files f JOIN chapters c ON c.id = f.chapter_id WHERE c.manga_id = ? LIMIT 1",
            [manga_id],
            |r| r.get(0),
        )
        .optional()?;
    Ok(path.and_then(|p| p.rsplit_once('/').map(|(dir, _)| dir.to_string())))
}

/// Whether a downloaded chapter, or a deleted one whose file is still there, uses this path.
/// Windows ignores case in file names, so this does too.
pub fn chapter_file_taken(conn: &Connection, path: &str) -> AppResult<bool> {
    Ok(conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM chapter_files WHERE path = ?1 COLLATE NOCASE)
             OR EXISTS(SELECT 1 FROM orphan_files WHERE path = ?1 COLLATE NOCASE)",
        [path],
        |r| r.get(0),
    )?)
}

pub fn set_chapter_file(conn: &mut Connection, chapter_id: i64, path: &str) -> AppResult<()> {
    let tx = conn.transaction()?;
    tx.execute("INSERT OR REPLACE INTO chapter_files(chapter_id, path) VALUES (?1, ?2)", params![chapter_id, path])?;
    tx.execute("UPDATE chapters SET downloaded = 1 WHERE id = ?", [chapter_id])?;
    tx.commit()?;
    Ok(())
}

/// Forgets the files of these chapters; they are then listed in `orphan_files`.
pub fn remove_chapter_files(conn: &mut Connection, chapter_ids: &[i64]) -> AppResult<()> {
    let tx = conn.transaction()?;
    for id in chapter_ids {
        if tx.execute("DELETE FROM chapter_files WHERE chapter_id = ?", [id])? > 0 {
            tx.execute("UPDATE chapters SET downloaded = 0 WHERE id = ?", [id])?;
        }
    }
    tx.commit()?;
    Ok(())
}

pub fn orphan_files(conn: &Connection) -> AppResult<Vec<String>> {
    let mut stmt = conn.prepare("SELECT path FROM orphan_files")?;
    let rows = stmt.query_map([], |r| r.get(0))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub fn forget_orphan_file(conn: &Connection, path: &str) -> AppResult<()> {
    conn.execute("DELETE FROM orphan_files WHERE path = ?", [path])?;
    Ok(())
}

/// Every downloaded novel chapter with its entry, in reading order, and its file.
pub fn downloaded_novel_chapters(conn: &Connection) -> AppResult<Vec<(Manga, i64, String, String)>> {
    let mut stmt = conn.prepare(
        "SELECT c.manga_id, c.id, c.name, f.path FROM chapter_files f JOIN chapters c ON c.id = f.chapter_id
         ORDER BY c.manga_id, c.sort_order, c.id",
    )?;
    let rows: Vec<(i64, i64, String, String)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?
        .collect::<rusqlite::Result<_>>()?;
    let mut mangas: std::collections::HashMap<i64, Manga> = std::collections::HashMap::new();
    rows.into_iter()
        .map(|(manga_id, id, name, path)| {
            let manga = match mangas.get(&manga_id) {
                Some(m) => m.clone(),
                None => {
                    let m = get_manga_by_id(conn, manga_id)?;
                    mangas.insert(manga_id, m.clone());
                    m
                }
            };
            Ok((manga, id, name, path))
        })
        .collect()
}

/// Our entry id and chapter id for a chapter of `source_id`.
pub fn find_chapter(conn: &Connection, source_id: &str, manga_url: &str, chapter_url: &str) -> AppResult<Option<(i64, i64)>> {
    Ok(conn
        .query_row(
            "SELECT m.id, c.id FROM mangas m JOIN chapters c ON c.manga_id = m.id
             WHERE m.source_id = ?1 AND m.url = ?2 AND c.url = ?3",
            [source_id, manga_url, chapter_url],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?)
}

/// Replaces which chapters of the sources with this id prefix count as downloaded.
pub fn sync_downloaded(conn: &mut Connection, source_prefix: &str, downloaded: &[i64]) -> AppResult<()> {
    let tx = conn.transaction()?;
    tx.execute(
        "UPDATE chapters SET downloaded = 0 WHERE downloaded = 1 AND manga_id IN
             (SELECT id FROM mangas WHERE substr(source_id, 1, length(?1)) = ?1)",
        [source_prefix],
    )?;
    for id in downloaded {
        tx.execute("UPDATE chapters SET downloaded = 1 WHERE id = ?", [id])?;
    }
    tx.commit()?;
    Ok(())
}

pub fn set_page_count(conn: &Connection, chapter_id: i64, count: i64) -> AppResult<()> {
    conn.execute("UPDATE chapters SET page_count = ?1 WHERE id = ?2", params![count, chapter_id])?;
    Ok(())
}

/// Save reading position; marks the chapter read on the last page and records history.
/// Returns whether this call is what finished the chapter.
pub fn update_chapter_progress(
    conn: &mut Connection,
    chapter_id: i64,
    page: i64,
    duration_secs: i64,
    record_history: bool,
) -> AppResult<bool> {
    let chapter = get_chapter_by_id(conn, chapter_id)?;
    let finished = chapter.page_count > 0 && page >= chapter.page_count - 1;
    let tx = conn.transaction()?;
    tx.execute(
        "UPDATE chapters SET last_page_read = ?1, read = (read OR ?2) WHERE id = ?3",
        params![page, finished, chapter_id],
    )?;
    if record_history {
        upsert_history(&tx, chapter_id, duration_secs)?;
    }
    tx.commit()?;
    Ok(finished && !chapter.read)
}

fn upsert_history(conn: &Connection, chapter_id: i64, duration_secs: i64) -> AppResult<()> {
    conn.execute(
        "INSERT INTO history(manga_id, chapter_id, read_at, read_duration)
         SELECT manga_id, id, ?1, ?2 FROM chapters WHERE id = ?3
         ON CONFLICT(chapter_id) DO UPDATE SET
            read_at = excluded.read_at, read_duration = history.read_duration + excluded.read_duration",
        params![now_secs(), duration_secs, chapter_id],
    )?;
    Ok(())
}

pub fn mark_chapter_read(conn: &mut Connection, chapter_id: i64, read: bool) -> AppResult<()> {
    let tx = conn.transaction()?;
    let changed = tx.execute(
        "UPDATE chapters SET read = ?1, last_page_read = CASE WHEN ?1 = 0 THEN 0 ELSE last_page_read END WHERE id = ?2",
        params![read, chapter_id],
    )?;
    if changed == 0 {
        return Err(AppError::NotFound(format!("chapter {chapter_id}")));
    }
    if read {
        upsert_history(&tx, chapter_id, 0)?;
    }
    tx.commit()?;
    Ok(())
}

pub fn toggle_chapter_bookmark(conn: &Connection, chapter_id: i64) -> AppResult<bool> {
    let changed = conn.execute("UPDATE chapters SET bookmark = NOT bookmark WHERE id = ?", [chapter_id])?;
    if changed == 0 {
        return Err(AppError::NotFound(format!("chapter {chapter_id}")));
    }
    Ok(conn.query_row("SELECT bookmark FROM chapters WHERE id = ?", [chapter_id], |r| r.get(0))?)
}

// ---------- categories ----------

pub fn get_categories(conn: &Connection) -> AppResult<Vec<Category>> {
    let mut stmt = conn.prepare("SELECT id, name, sort_order, flags FROM categories ORDER BY sort_order")?;
    let rows = stmt.query_map([], map_category)?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

pub fn create_category(conn: &Connection, name: &str) -> AppResult<Category> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 64 {
        return Err(AppError::InvalidInput("category name must be 1-64 characters".into()));
    }
    conn.execute(
        "INSERT INTO categories(name, sort_order, flags)
         SELECT ?1, COALESCE(MAX(sort_order), -1) + 1, 0 FROM categories",
        [name],
    )?;
    let id = conn.last_insert_rowid();
    Ok(conn.query_row("SELECT id, name, sort_order, flags FROM categories WHERE id = ?", [id], map_category)?)
}

pub fn set_manga_categories(conn: &mut Connection, manga_id: i64, category_ids: &[i64]) -> AppResult<()> {
    let tx = conn.transaction()?;
    tx.execute("DELETE FROM manga_categories WHERE manga_id = ?", [manga_id])?;
    for cid in category_ids {
        tx.execute(
            "INSERT OR IGNORE INTO manga_categories(manga_id, category_id) VALUES (?1, ?2)",
            params![manga_id, cid],
        )?;
    }
    tx.commit()?;
    Ok(())
}

// ---------- history / updates ----------

pub fn get_history(conn: &Connection, limit: i64) -> AppResult<Vec<HistoryEntry>> {
    let mut stmt = conn.prepare(
        "SELECT h.id, h.manga_id, m.title, h.chapter_id, c.name, c.chapter_number, h.read_at, h.read_duration,
                m.favorite_at IS NOT NULL
         FROM history h
         JOIN mangas m ON m.id = h.manga_id
         JOIN chapters c ON c.id = h.chapter_id
         WHERE h.read_at IS NOT NULL
         ORDER BY h.read_at DESC LIMIT ?",
    )?;
    let rows = stmt.query_map([limit], |r| {
        Ok(HistoryEntry {
            id: r.get(0)?,
            manga_id: r.get(1)?,
            manga_title: r.get(2)?,
            chapter_id: r.get(3)?,
            chapter_name: r.get(4)?,
            chapter_number: r.get(5)?,
            read_at: r.get(6)?,
            read_duration: r.get(7)?,
            in_library: r.get(8)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

pub fn delete_history_entry(conn: &Connection, id: i64) -> AppResult<()> {
    conn.execute("DELETE FROM history WHERE id = ?", [id])?;
    Ok(())
}

pub fn clear_history(conn: &Connection) -> AppResult<()> {
    conn.execute("DELETE FROM history", [])?;
    Ok(())
}

pub fn delete_category(conn: &Connection, id: i64) -> AppResult<()> {
    if id <= 0 {
        return Err(AppError::InvalidInput("system category can't be deleted".into()));
    }
    conn.execute("DELETE FROM categories WHERE id = ?", [id])?;
    Ok(())
}

pub fn rename_category(conn: &Connection, id: i64, name: &str) -> AppResult<()> {
    let name = name.trim();
    if id <= 0 || name.is_empty() || name.chars().count() > 64 {
        return Err(AppError::InvalidInput("invalid category".into()));
    }
    conn.execute("UPDATE categories SET name = ?1 WHERE id = ?2", params![name, id])?;
    Ok(())
}

pub fn get_library_stats(conn: &Connection) -> AppResult<LibraryStats> {
    let count = |sql: &str| -> rusqlite::Result<i64> { conn.query_row(sql, [], |r| r.get(0)) };
    Ok(LibraryStats {
        manga_count: count("SELECT COUNT(*) FROM mangas WHERE favorite_at IS NOT NULL")?,
        chapter_count: count(
            "SELECT COUNT(*) FROM chapters c JOIN mangas m ON m.id = c.manga_id WHERE m.favorite_at IS NOT NULL",
        )?,
        read_count: count(
            "SELECT COUNT(*) FROM chapters c JOIN mangas m ON m.id = c.manga_id WHERE m.favorite_at IS NOT NULL AND c.read = 1",
        )?,
        unread_count: count(
            "SELECT COUNT(*) FROM chapters c JOIN mangas m ON m.id = c.manga_id WHERE m.favorite_at IS NOT NULL AND c.read = 0",
        )?,
        total_read_duration_secs: count("SELECT COALESCE(SUM(read_duration), 0) FROM history")?,
        local_count: count("SELECT COUNT(*) FROM mangas WHERE favorite_at IS NOT NULL AND source_id = 'local'")?,
    })
}

// ---------- settings / extension repos ----------

pub fn get_setting(conn: &Connection, key: &str) -> AppResult<Option<String>> {
    Ok(conn
        .query_row("SELECT value FROM app_settings WHERE key = ?", [key], |r| r.get(0))
        .optional()?)
}

pub fn set_setting(conn: &Connection, key: &str, value: &str) -> AppResult<()> {
    conn.execute(
        "INSERT INTO app_settings(key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )?;
    Ok(())
}

fn map_repo(r: &Row) -> rusqlite::Result<ExtensionRepo> {
    Ok(ExtensionRepo {
        id: r.get(0)?,
        base_url: r.get(1)?,
        index_url: r.get(2)?,
        name: r.get(3)?,
        short_name: r.get(4)?,
        website: r.get(5)?,
        discord: r.get(6)?,
        signing_key: r.get(7)?,
        added_at: r.get(8)?,
    })
}

pub fn get_extension_repos(conn: &Connection) -> AppResult<Vec<ExtensionRepo>> {
    let mut stmt = conn.prepare(
        "SELECT id, base_url, index_url, name, short_name, website, discord, signing_key, added_at
         FROM extension_repos ORDER BY name COLLATE NOCASE",
    )?;
    let rows = stmt.query_map([], map_repo)?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

pub fn insert_extension_repo(conn: &Connection, repo: &ExtensionRepo) -> AppResult<ExtensionRepo> {
    let exists: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM extension_repos WHERE base_url = ?)",
        [&repo.base_url],
        |r| r.get(0),
    )?;
    if exists {
        return Err(AppError::InvalidInput("this extension store is already added".into()));
    }
    conn.execute(
        "INSERT INTO extension_repos(base_url, index_url, name, short_name, website, discord, signing_key, added_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![repo.base_url, repo.index_url, repo.name, repo.short_name, repo.website, repo.discord, repo.signing_key, now_secs()],
    )?;
    let id = conn.last_insert_rowid();
    Ok(conn.query_row(
        "SELECT id, base_url, index_url, name, short_name, website, discord, signing_key, added_at FROM extension_repos WHERE id = ?",
        [id],
        map_repo,
    )?)
}

pub fn delete_extension_repo(conn: &Connection, id: i64) -> AppResult<()> {
    conn.execute("DELETE FROM extension_repos WHERE id = ?", [id])?;
    Ok(())
}

fn map_novel_repo(r: &rusqlite::Row) -> rusqlite::Result<NovelRepo> {
    Ok(NovelRepo { id: r.get(0)?, index_url: r.get(1)?, name: r.get(2)?, website: r.get(3)? })
}

/// Stores of novel plugins, in the order they were added.
pub fn get_novel_repos(conn: &Connection) -> AppResult<Vec<NovelRepo>> {
    let mut stmt = conn.prepare("SELECT id, index_url, name, website FROM novel_repos ORDER BY id")?;
    let rows = stmt.query_map([], map_novel_repo)?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub fn insert_novel_repo(conn: &Connection, index_url: &str, name: &str, website: &str) -> AppResult<NovelRepo> {
    let added = conn.execute(
        "INSERT OR IGNORE INTO novel_repos(index_url, name, website, added_at) VALUES (?1, ?2, ?3, ?4)",
        params![index_url, name, website, now_secs()],
    )?;
    if added == 0 {
        return Err(AppError::InvalidInput("this extension store is already added".into()));
    }
    Ok(NovelRepo { id: conn.last_insert_rowid(), index_url: index_url.into(), name: name.into(), website: website.into() })
}

pub fn delete_novel_repo(conn: &Connection, id: i64) -> AppResult<()> {
    conn.execute("DELETE FROM novel_repos WHERE id = ?", [id])?;
    Ok(())
}

/// Ids of library membership for remote browse results: set of favorite urls of a source.
pub fn favorite_urls(conn: &Connection, source_id: &str) -> AppResult<std::collections::HashSet<String>> {
    let mut stmt = conn.prepare("SELECT url FROM mangas WHERE source_id = ? AND favorite_at IS NOT NULL")?;
    let rows = stmt.query_map([source_id], |r| r.get::<_, String>(0))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub fn get_recent_updates(conn: &Connection, limit: i64) -> AppResult<Vec<UpdateEntry>> {
    let mut stmt = conn.prepare(
        "SELECT c.manga_id, m.title, c.id, c.name, c.chapter_number, c.date_upload, c.downloaded
         FROM chapters c JOIN mangas m ON m.id = c.manga_id
         WHERE m.favorite_at IS NOT NULL AND c.read = 0
         ORDER BY COALESCE(c.date_upload, 0) DESC, c.id DESC LIMIT ?",
    )?;
    let rows = stmt.query_map([limit], |r| {
        Ok(UpdateEntry {
            manga_id: r.get(0)?,
            manga_title: r.get(1)?,
            chapter_id: r.get(2)?,
            chapter_name: r.get(3)?,
            chapter_number: r.get(4)?,
            date_upload: r.get(5)?,
            downloaded: r.get(6)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}


// ---------- batch chapter actions ----------

pub fn set_chapters_read(conn: &mut Connection, ids: &[i64], read: bool) -> AppResult<()> {
    let tx = conn.transaction()?;
    for id in ids {
        tx.execute(
            "UPDATE chapters SET read = ?1, last_page_read = CASE WHEN ?1 = 0 THEN 0 ELSE last_page_read END WHERE id = ?2",
            params![read, id],
        )?;
        if read {
            upsert_history(&tx, *id, 0)?;
        }
    }
    tx.commit()?;
    Ok(())
}

/// Marks unread chapters numbered in `(0, up_to]` as read without adding history, as Mihon does
/// when a tracker reports further progress. Returns the ids it changed.
pub fn mark_read_up_to(conn: &mut Connection, manga_id: i64, up_to: f64) -> AppResult<Vec<i64>> {
    if !(up_to > 0.0) {
        return Ok(Vec::new());
    }
    let tx = conn.transaction()?;
    let ids: Vec<i64> = {
        let mut stmt = tx.prepare(
            "SELECT id FROM chapters WHERE manga_id = ?1 AND read = 0 AND chapter_number > 0 AND chapter_number <= ?2",
        )?;
        let rows = stmt.query_map(params![manga_id, up_to], |r| r.get(0))?;
        rows.collect::<Result<_, _>>()?
    };
    for id in &ids {
        tx.execute("UPDATE chapters SET read = 1 WHERE id = ?1", params![id])?;
    }
    tx.commit()?;
    Ok(ids)
}

pub fn set_chapters_bookmark(conn: &mut Connection, ids: &[i64], bookmark: bool) -> AppResult<()> {
    let tx = conn.transaction()?;
    for id in ids {
        tx.execute("UPDATE chapters SET bookmark = ?1 WHERE id = ?2", params![bookmark, id])?;
    }
    tx.commit()?;
    Ok(())
}

/// Updates the downloaded flags of a manga's chapters, keyed by chapter url.
pub fn set_downloaded_flags(
    conn: &mut Connection,
    manga_id: i64,
    flags: &std::collections::HashMap<String, bool>,
) -> AppResult<()> {
    let tx = conn.transaction()?;
    for (url, downloaded) in flags {
        tx.execute(
            "UPDATE chapters SET downloaded = ?1 WHERE manga_id = ?2 AND url = ?3",
            params![downloaded, manga_id, url],
        )?;
    }
    tx.commit()?;
    Ok(())
}

pub fn set_manga_notes(conn: &Connection, manga_id: i64, notes: &str) -> AppResult<()> {
    conn.execute("UPDATE mangas SET notes = ?1 WHERE id = ?2", params![notes, manga_id])?;
    Ok(())
}

pub fn chapter_ids_by_url(conn: &Connection, manga_id: i64) -> AppResult<std::collections::HashMap<String, i64>> {
    let mut stmt = conn.prepare("SELECT url, id FROM chapters WHERE manga_id = ?")?;
    let rows = stmt.query_map([manga_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// Deletes entries that aren't in the library, with their chapters and history.
pub fn clear_non_library(conn: &Connection) -> AppResult<usize> {
    Ok(conn.execute("DELETE FROM mangas WHERE favorite_at IS NULL", [])?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sources::ScannedChapter;

    fn entry(url: &str, numbers: &[f64]) -> ScannedManga {
        ScannedManga {
            url: url.into(),
            title: "Same title".into(),
            author: None,
            artist: None,
            description: None,
            genres: Vec::new(),
            status: 1,
            cover: None,
            chapters: numbers
                .iter()
                .enumerate()
                .map(|(i, n)| ScannedChapter {
                    url: format!("{url}/{i}"),
                    name: format!("Chapter {n}"),
                    chapter_number: *n,
                    date_upload: None,
                    order: i as i64,
                    scanlator: None,
                    downloaded: false,
                })
                .collect(),
        }
    }

    fn db() -> crate::db::Db {
        crate::db::Db::open(std::path::Path::new(":memory:")).unwrap()
    }

    fn read_numbers(c: &Connection, id: i64) -> Vec<f64> {
        get_chapters_by_manga(c, id).unwrap().iter().filter(|c| c.read).map(|c| c.chapter_number).collect()
    }

    #[test]
    fn migrating_replaces_the_library_entry() {
        db().with(|c| {
            let from = upsert_manga(c, "a", &entry("old", &[1.0, 2.0, 3.0, 4.0]), true)?;
            c.execute("UPDATE mangas SET favorite_at = 11, added_at = 10, notes = 'n' WHERE id = ?", [from])?;
            let cat = create_category(c, "Reading")?.id;
            set_manga_categories(c, from, &[cat])?;
            let old = get_chapters_by_manga(c, from)?;
            // Chapter 2 was skipped, 4 is half read.
            set_chapters_read(c, &[old[0].id, old[2].id], true)?;
            set_chapters_bookmark(c, &[old[1].id], true)?;
            c.execute("UPDATE chapters SET last_page_read = 5 WHERE id = ?", [old[3].id])?;

            let to = upsert_manga(c, "b", &entry("new", &[1.0, 2.0, 2.5, 3.0, 4.0, 5.0]), false)?;
            assert_eq!(migrate_entry(c, from, to, true)?.len(), 3);

            let library = get_library(c, None, None, true)?;
            assert_eq!(library.len(), 1);
            assert_eq!((library[0].manga.id, library[0].manga.favorite_at, library[0].manga.added_at), (to, Some(11), 10));
            assert_eq!(library[0].manga.notes, "n");
            assert_eq!(library[0].category_ids, vec![cat]);
            assert_eq!(read_numbers(c, to), vec![1.0, 2.5, 3.0]);
            let new = get_chapters_by_manga(c, to)?;
            assert!(new[1].bookmark);
            assert_eq!(new[4].last_page_read, 5);
            let history = get_history(c, 10)?;
            assert!(history.len() == 2 && history.iter().all(|h| h.manga_id == to));
            Ok(())
        })
        .unwrap();
    }

    #[test]
    fn copying_keeps_both_and_empty_targets_are_refused() {
        db().with(|c| {
            let from = upsert_manga(c, "a", &entry("old", &[1.0, 2.0]), true)?;
            let ids: Vec<i64> = get_chapters_by_manga(c, from)?.iter().map(|c| c.id).collect();
            set_chapters_read(c, &ids, true)?;
            let empty = upsert_manga(c, "c", &entry("none", &[]), false)?;
            assert!(migrate_entry(c, from, empty, true).is_err());
            assert!(migrate_entry(c, from, from, true).is_err());
            let to = upsert_manga(c, "b", &entry("new", &[1.0, 2.0]), false)?;
            migrate_entry(c, from, to, false)?;
            assert_eq!(get_library(c, None, None, true)?.len(), 2);
            assert_eq!(read_numbers(c, to), vec![1.0, 2.0]);
            assert!(get_history(c, 10)?.iter().all(|h| h.manga_id == from));
            Ok(())
        })
        .unwrap();
    }

    #[test]
    fn caught_up_follows_the_newest_chapter() {
        db().with(|c| {
            let caught_up = |c: &Connection| get_library(c, None, None, true).unwrap()[0].caught_up;
            // Chapter 2 from two scanlators.
            let id = upsert_manga(c, "a", &entry("m", &[1.0, 2.0, 2.0]), true)?;
            let chapters = get_chapters_by_manga(c, id)?;
            assert!(!caught_up(c));
            set_chapters_read(c, &[chapters[0].id], true)?;
            assert!(!caught_up(c));
            set_chapters_read(c, &[chapters[1].id], true)?;
            assert!(caught_up(c));
            // A new chapter comes out.
            upsert_manga(c, "a", &entry("m", &[1.0, 2.0, 2.0, 3.0]), true)?;
            assert!(!caught_up(c));
            Ok(())
        })
        .unwrap();
    }

    #[test]
    fn downloaded_novel_chapters_survive_a_refresh() {
        db().with(|c| {
            let novel = entry("n", &[1.0]);
            let id = upsert_manga(c, "ln:demo", &novel, true)?;
            let chapter = get_chapters_by_manga(c, id)?[0].id;
            set_chapter_file(c, chapter, "a/1.html")?;
            upsert_manga(c, "ln:demo", &novel, true)?;
            assert!(get_chapter_by_id(c, chapter)?.downloaded);
            sync_downloaded(c, "suwayomi:", &[])?;
            assert!(get_chapter_by_id(c, chapter)?.downloaded);
            assert!(chapter_file_taken(c, "A/1.html")?);
            remove_chapter_files(c, &[chapter])?;
            assert!(!get_chapter_by_id(c, chapter)?.downloaded);
            assert_eq!(orphan_files(c)?, ["a/1.html"]);
            forget_orphan_file(c, "a/1.html")?;
            // The entry itself going away counts too.
            set_chapter_file(c, chapter, "a/1.html")?;
            c.execute("DELETE FROM mangas WHERE id = ?", [id])?;
            assert_eq!(orphan_files(c)?, ["a/1.html"]);
            Ok(())
        })
        .unwrap();
    }
}
