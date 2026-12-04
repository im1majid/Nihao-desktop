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
    "m.id, m.source_id, m.url, m.title, m.author, m.artist, m.description, m.genre, m.status, m.cover, m.favorite_at, m.added_at";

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
    })
}

const CHAPTER_COLS: &str =
    "id, manga_id, url, name, chapter_number, date_upload, sort_order, read, bookmark, last_page_read, page_count";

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
            (SELECT COALESCE(group_concat(mc.category_id), '') FROM manga_categories mc WHERE mc.manga_id = m.id)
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
        let cats: String = r.get(14)?;
        Ok(MangaWithCounts {
            manga: map_manga(r)?,
            chapter_count: r.get(12)?,
            unread_count: r.get(13)?,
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
            "INSERT INTO chapters(manga_id, url, name, chapter_number, date_upload, sort_order)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(manga_id, url) DO UPDATE SET
                name = excluded.name, chapter_number = excluded.chapter_number,
                date_upload = excluded.date_upload, sort_order = excluded.sort_order",
            params![id, c.url, c.name, c.chapter_number, c.date_upload, c.order],
        )?;
    }
    // Drop chapters that vanished from disk.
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

pub fn set_page_count(conn: &Connection, chapter_id: i64, count: i64) -> AppResult<()> {
    conn.execute("UPDATE chapters SET page_count = ?1 WHERE id = ?2", params![count, chapter_id])?;
    Ok(())
}

/// Save reading position; marks the chapter read on the last page and records history.
pub fn update_chapter_progress(
    conn: &mut Connection,
    chapter_id: i64,
    page: i64,
    duration_secs: i64,
) -> AppResult<()> {
    let chapter = get_chapter_by_id(conn, chapter_id)?;
    let finished = chapter.page_count > 0 && page >= chapter.page_count - 1;
    let tx = conn.transaction()?;
    tx.execute(
        "UPDATE chapters SET last_page_read = ?1, read = (read OR ?2) WHERE id = ?3",
        params![page, finished, chapter_id],
    )?;
    upsert_history(&tx, chapter_id, duration_secs)?;
    tx.commit()?;
    Ok(())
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
        "SELECT h.id, h.manga_id, m.title, h.chapter_id, c.name, c.chapter_number, h.read_at, h.read_duration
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
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

pub fn get_recent_updates(conn: &Connection, limit: i64) -> AppResult<Vec<UpdateEntry>> {
    let mut stmt = conn.prepare(
        "SELECT c.manga_id, m.title, c.id, c.name, c.chapter_number, c.date_upload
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
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

