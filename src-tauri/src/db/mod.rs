pub mod queries;

use crate::error::{AppError, AppResult};
use rusqlite::Connection;
use std::{path::Path, sync::Mutex};

const SCHEMA: &str = include_str!("schema.sql");
/// Bump when schema.sql changes; add a `if version < N { ... }` step in `migrate`.
const SCHEMA_VERSION: i32 = 2;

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
    if version < SCHEMA_VERSION {
        conn.execute_batch(&format!("PRAGMA user_version = {SCHEMA_VERSION};"))?;
    }
    Ok(())
}

