pub mod backup;
pub mod queries;

use crate::error::{AppError, AppResult};
use rusqlite::Connection;
use std::{path::Path, sync::Mutex};

const SCHEMA: &str = include_str!("schema.sql");
/// Bump when schema.sql changes; add a `if version < N { ... }` step in `migrate`.
const SCHEMA_VERSION: i32 = 4;

pub struct Db {
    conn: Mutex<Connection>,
}

impl Db {
    pub fn open(path: &Path) -> AppResult<Self> {
        let conn = Connection::open(path)?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;",
        )?;
        migrate(&conn)?;
        Ok(Self { conn: Mutex::new(conn) })
    }

    /// Run a closure with exclusive access to the connection.
    /// Never hold this across an `.await`.
    pub fn with<T>(&self, f: impl FnOnce(&mut Connection) -> AppResult<T>) -> AppResult<T> {
        let mut guard = self
            .conn
            .lock()
            .map_err(|_| AppError::Internal("database lock poisoned".into()))?;
        f(&mut guard)
    }
}

fn migrate(conn: &Connection) -> AppResult<()> {
    let version: i32 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    // schema.sql is fully idempotent (IF NOT EXISTS), so it also upgrades v1 -> v2.
    if version < SCHEMA_VERSION {
        conn.execute_batch(SCHEMA)?;
    }
    // v3: chapter scanlator/downloaded flags and per-manga notes.
    add_column_if_missing(conn, "chapters", "scanlator", "TEXT")?;
    add_column_if_missing(conn, "chapters", "downloaded", "INTEGER NOT NULL DEFAULT 0")?;
    add_column_if_missing(conn, "mangas", "notes", "TEXT NOT NULL DEFAULT ''")?;
    // v4: the built-in MangaDex source was removed (use the MangaDex extension instead). Drop its
    // cached browse entries and their chapters/history; library entries are kept for the user.
    if version < 4 {
        conn.execute("DELETE FROM mangas WHERE source_id = 'mangadex' AND favorite_at IS NULL", [])?;
    }
    if version < SCHEMA_VERSION {
        conn.execute_batch(&format!("PRAGMA user_version = {SCHEMA_VERSION};"))?;
    }
    Ok(())
}


fn add_column_if_missing(conn: &Connection, table: &str, column: &str, decl: &str) -> AppResult<()> {
    let exists: bool = conn.query_row(
        &format!("SELECT EXISTS(SELECT 1 FROM pragma_table_info('{table}') WHERE name = ?)"),
        [column],
        |r| r.get(0),
    )?;
    if !exists {
        conn.execute_batch(&format!("ALTER TABLE {table} ADD COLUMN {column} {decl};"))?;
    }
    Ok(())
}
