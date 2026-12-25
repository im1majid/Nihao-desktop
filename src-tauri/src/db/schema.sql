-- Schema adapted from Mihon (_ref/mihon/data/.../sqldelight): manga, chapter,
-- category, manga_category, history. Timestamps are unix seconds.

CREATE TABLE IF NOT EXISTS mangas (
    id            INTEGER NOT NULL PRIMARY KEY,
    source_id     TEXT    NOT NULL,
    url           TEXT    NOT NULL,
    title         TEXT    NOT NULL,
    author        TEXT,
    artist        TEXT,
    description   TEXT,
    genre         TEXT,               -- JSON array of strings
    status        INTEGER NOT NULL DEFAULT 0,
    cover         TEXT,
    favorite_at   INTEGER,
    added_at      INTEGER NOT NULL,
    UNIQUE(source_id, url)
);
CREATE INDEX IF NOT EXISTS mangas_favorite_at_index ON mangas(favorite_at) WHERE favorite_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS chapters (
    id              INTEGER NOT NULL PRIMARY KEY,
    manga_id        INTEGER NOT NULL,
    url             TEXT    NOT NULL,
    name            TEXT    NOT NULL,
    chapter_number  REAL    NOT NULL DEFAULT -1,
    date_upload     INTEGER,
    sort_order      INTEGER NOT NULL DEFAULT 0,
    read            INTEGER NOT NULL DEFAULT 0,
    bookmark        INTEGER NOT NULL DEFAULT 0,
    last_page_read  INTEGER NOT NULL DEFAULT 0,
    page_count      INTEGER NOT NULL DEFAULT 0,
    UNIQUE(manga_id, url),
    FOREIGN KEY(manga_id) REFERENCES mangas(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS chapters_manga_id_index ON chapters(manga_id);
CREATE INDEX IF NOT EXISTS chapters_unread_index ON chapters(manga_id) WHERE read = 0;

CREATE TABLE IF NOT EXISTS categories (
    id          INTEGER NOT NULL PRIMARY KEY,
    name        TEXT    NOT NULL,
    sort_order  INTEGER NOT NULL UNIQUE,
    flags       INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO categories(id, name, sort_order, flags) VALUES (0, 'Default', -1, 0);
CREATE TRIGGER IF NOT EXISTS system_category_delete_trigger
BEFORE DELETE ON categories
WHEN old.id <= 0
BEGIN
    SELECT RAISE(ABORT, 'System category can''t be deleted');
END;

CREATE TABLE IF NOT EXISTS manga_categories (
    manga_id     INTEGER NOT NULL,
    category_id  INTEGER NOT NULL,
    UNIQUE(manga_id, category_id),
    FOREIGN KEY(manga_id)    REFERENCES mangas(id)     ON DELETE CASCADE,
    FOREIGN KEY(category_id) REFERENCES categories(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS manga_categories_category_index ON manga_categories(category_id);

CREATE TABLE IF NOT EXISTS history (
    id             INTEGER NOT NULL PRIMARY KEY,
    manga_id       INTEGER NOT NULL,
    chapter_id     INTEGER NOT NULL UNIQUE,
    read_at        INTEGER,
    read_duration  INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY(manga_id)   REFERENCES mangas(id)   ON DELETE CASCADE,
    FOREIGN KEY(chapter_id) REFERENCES chapters(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS history_manga_id_index ON history(manga_id);
CREATE INDEX IF NOT EXISTS history_read_at_index ON history(read_at);

-- v2: extension stores (Mihon index.min.json repos) and key/value app settings.
CREATE TABLE IF NOT EXISTS extension_repos (
    id          INTEGER NOT NULL PRIMARY KEY,
    base_url    TEXT    NOT NULL UNIQUE,
    index_url   TEXT    NOT NULL,
    name        TEXT    NOT NULL,
    short_name  TEXT,
    website     TEXT    NOT NULL DEFAULT '',
    discord     TEXT,
    signing_key TEXT    NOT NULL DEFAULT '',
    added_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS app_settings (
    key   TEXT NOT NULL PRIMARY KEY,
    value TEXT NOT NULL
);

-- v6: stores of novel plugins, and downloaded novel chapters as files. Paths are relative to the
-- novel downloads folder. (v5 kept the text in a table, chapter_texts; see `downloads.rs`.)
CREATE TABLE IF NOT EXISTS novel_repos (
    id         INTEGER NOT NULL PRIMARY KEY,
    index_url  TEXT    NOT NULL UNIQUE,
    name       TEXT    NOT NULL,
    website    TEXT    NOT NULL DEFAULT '',
    added_at   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS chapter_files (
    chapter_id  INTEGER NOT NULL PRIMARY KEY,
    path        TEXT    NOT NULL UNIQUE,
    FOREIGN KEY(chapter_id) REFERENCES chapters(id) ON DELETE CASCADE
);
-- Files whose chapter is gone, however that happened. `downloads.rs` deletes them.
CREATE TABLE IF NOT EXISTS orphan_files (path TEXT NOT NULL PRIMARY KEY);
CREATE TRIGGER IF NOT EXISTS chapter_file_deleted AFTER DELETE ON chapter_files
BEGIN
    INSERT OR IGNORE INTO orphan_files(path) VALUES (old.path);
END;
