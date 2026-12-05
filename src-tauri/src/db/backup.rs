//! Library backup: library entries, categories, chapter read state and history as JSON.
//! The frontend adds its own settings under `settings`, which this side ignores.

use crate::error::AppResult;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

const BACKUP_VERSION: i64 = 1;

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Backup {
    pub version: i64,
    pub created_at: i64,
    pub categories: Vec<BackupCategory>,
    pub mangas: Vec<BackupManga>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupCategory {
    pub name: String,
    pub sort_order: i64,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupManga {
    pub source_id: String,
    pub url: String,
    pub title: String,
    pub author: Option<String>,
    pub artist: Option<String>,
    pub description: Option<String>,
    pub genre: Option<String>,
    pub status: i64,
    pub cover: Option<String>,
    pub favorite_at: Option<i64>,
    pub added_at: i64,
    #[serde(default)]
    pub notes: String,
    pub categories: Vec<String>,
    pub chapters: Vec<BackupChapter>,
    pub history: Vec<BackupHistory>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupChapter {
    pub url: String,
    pub name: String,
    pub chapter_number: f64,
    pub date_upload: Option<i64>,
    pub sort_order: i64,
    pub read: bool,
    pub bookmark: bool,
    pub last_page_read: i64,
    pub scanlator: Option<String>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupHistory {
    pub chapter_url: String,
    pub read_at: Option<i64>,
    pub read_duration: i64,
}

pub fn export(conn: &Connection) -> AppResult<Backup> {
    let categories = {
        let mut stmt = conn.prepare("SELECT name, sort_order FROM categories WHERE id > 0 ORDER BY sort_order")?;
        let rows = stmt.query_map([], |r| Ok(BackupCategory { name: r.get(0)?, sort_order: r.get(1)? }))?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };

    let mut stmt = conn.prepare(
        "SELECT id, source_id, url, title, author, artist, description, genre, status, cover, favorite_at, added_at, notes
         FROM mangas m
         WHERE favorite_at IS NOT NULL OR EXISTS (SELECT 1 FROM history h WHERE h.manga_id = m.id)",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok((
            r.get::<_, i64>(0)?,
            BackupManga {
                source_id: r.get(1)?,
                url: r.get(2)?,
                title: r.get(3)?,
                author: r.get(4)?,
                artist: r.get(5)?,
                description: r.get(6)?,
                genre: r.get(7)?,
                status: r.get(8)?,
                cover: r.get(9)?,
                favorite_at: r.get(10)?,
                added_at: r.get(11)?,
                notes: r.get(12)?,
                categories: Vec::new(),
                chapters: Vec::new(),
                history: Vec::new(),
            },
        ))
    })?;
    let mut mangas = Vec::new();
    for row in rows {
        let (id, mut manga) = row?;
        let mut cats = conn.prepare(
            "SELECT c.name FROM manga_categories mc JOIN categories c ON c.id = mc.category_id WHERE mc.manga_id = ? AND c.id > 0",
        )?;
        manga.categories = cats.query_map([id], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
        let mut chapters = conn.prepare(
            "SELECT url, name, chapter_number, date_upload, sort_order, read, bookmark, last_page_read, scanlator
             FROM chapters WHERE manga_id = ? ORDER BY sort_order",
        )?;
        manga.chapters = chapters
            .query_map([id], |r| {
                Ok(BackupChapter {
                    url: r.get(0)?,
                    name: r.get(1)?,
                    chapter_number: r.get(2)?,
                    date_upload: r.get(3)?,
                    sort_order: r.get(4)?,
                    read: r.get(5)?,
                    bookmark: r.get(6)?,
                    last_page_read: r.get(7)?,
                    scanlator: r.get(8)?,
                })
            })?
            .collect::<rusqlite::Result<_>>()?;
        let mut history = conn.prepare(
            "SELECT c.url, h.read_at, h.read_duration FROM history h JOIN chapters c ON c.id = h.chapter_id WHERE h.manga_id = ?",
        )?;
        manga.history = history
            .query_map([id], |r| Ok(BackupHistory { chapter_url: r.get(0)?, read_at: r.get(1)?, read_duration: r.get(2)? }))?
            .collect::<rusqlite::Result<_>>()?;
        mangas.push(manga);
    }

    Ok(Backup { version: BACKUP_VERSION, created_at: super::queries::now_secs(), categories, mangas })
}

/// Merges a backup into the database: entries are matched by source and url, categories by name,
/// and read/bookmark flags only ever get set, never cleared.
pub fn import(conn: &mut Connection, backup: &Backup) -> AppResult<usize> {
    let tx = conn.transaction()?;
    for cat in &backup.categories {
        let exists: bool =
            tx.query_row("SELECT EXISTS(SELECT 1 FROM categories WHERE name = ?)", [&cat.name], |r| r.get(0))?;
        if !exists {
            tx.execute(
                "INSERT INTO categories(name, sort_order, flags) SELECT ?1, COALESCE(MAX(sort_order), -1) + 1, 0 FROM categories",
                [&cat.name],
            )?;
        }
    }

    for m in &backup.mangas {
        let manga_id: i64 = tx.query_row(
            "INSERT INTO mangas(source_id, url, title, author, artist, description, genre, status, cover, favorite_at, added_at, notes)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
             ON CONFLICT(source_id, url) DO UPDATE SET
                favorite_at = COALESCE(mangas.favorite_at, excluded.favorite_at),
                notes = CASE WHEN mangas.notes = '' THEN excluded.notes ELSE mangas.notes END
             RETURNING id",
            params![
                m.source_id, m.url, m.title, m.author, m.artist, m.description, m.genre, m.status, m.cover,
                m.favorite_at, m.added_at, m.notes
            ],
            |r| r.get(0),
        )?;
        for name in &m.categories {
            let cid: Option<i64> = tx
                .query_row("SELECT id FROM categories WHERE name = ?", [name], |r| r.get(0))
                .optional()?;
            if let Some(cid) = cid {
                tx.execute(
                    "INSERT OR IGNORE INTO manga_categories(manga_id, category_id) VALUES (?1, ?2)",
                    params![manga_id, cid],
                )?;
            }
        }
        for c in &m.chapters {
            tx.execute(
                "INSERT INTO chapters(manga_id, url, name, chapter_number, date_upload, sort_order, read, bookmark, last_page_read, scanlator)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
                 ON CONFLICT(manga_id, url) DO UPDATE SET
                    read = chapters.read OR excluded.read,
                    bookmark = chapters.bookmark OR excluded.bookmark,
                    last_page_read = MAX(chapters.last_page_read, excluded.last_page_read)",
                params![
                    manga_id, c.url, c.name, c.chapter_number, c.date_upload, c.sort_order, c.read, c.bookmark,
                    c.last_page_read, c.scanlator
                ],
            )?;
        }
        for h in &m.history {
            tx.execute(
                "INSERT INTO history(manga_id, chapter_id, read_at, read_duration)
                 SELECT ?1, id, ?2, ?3 FROM chapters WHERE manga_id = ?1 AND url = ?4
                 ON CONFLICT(chapter_id) DO UPDATE SET
                    read_at = MAX(COALESCE(history.read_at, 0), COALESCE(excluded.read_at, 0)),
                    read_duration = MAX(history.read_duration, excluded.read_duration)",
                params![manga_id, h.read_at, h.read_duration, h.chapter_url],
            )?;
        }
    }
    tx.commit()?;
    Ok(backup.mangas.len())
}
