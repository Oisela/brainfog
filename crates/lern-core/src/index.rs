//! Search index: SQLite with FTS5 under `<vault>/.lern/index.sqlite`.
//!
//! The index is a pure cache. The Markdown files are the truth, so the database can be
//! deleted at any time and is rebuilt from them. A stale or damaged database file is
//! simply replaced; a database that is merely busy (another process, e.g. app and MCP
//! server at once) is never deleted.

use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::path::{Component, Path, PathBuf};
use std::time::{Duration, UNIX_EPOCH};

use rusqlite::{params, Connection, ErrorCode, OptionalExtension, TransactionBehavior};
use serde::Serialize;

use crate::error::{io, Error, Result};
use crate::frontmatter;
use crate::vault::LOCAL_DIR;
use crate::Vault;

/// Bump when tables, pragmas or the tokenizer change. A different value triggers a rebuild.
const INDEX_VERSION: i64 = 6;
/// The texts of the PDFs, see `pdftext`.
const PDF_TEXTE: &str = ".lern/pdf-text";
const DB_FILE: &str = "index.sqlite";
/// Upper bound for OR terms; keeps pathological pasted text from building huge queries.
const MAX_TRIGRAMS: usize = 200;
/// Length of the excerpt shown with a hit, in characters.
const SNIPPET_CHARS: usize = 160;
/// How much of the excerpt window lies before the first match.
const SNIPPET_LEAD: usize = 40;
/// Search candidates are fetched generously and re-ranked in Rust (exact matches first).
const MIN_CANDIDATES: usize = 50;
/// A hit counts only if, for at least one query word (its best-matching word), at least this
/// share of the word's trigrams occurs in a single word of the title or text (exact hits always
/// count). Keeps hits that share only stray trigrams across a long text out; a word with a typo
/// still keeps most of its trigrams.
const MIN_TRIGRAM_SHARE: f64 = 0.5;
/// Cap for `limit`; also keeps `limit * 5` far away from overflow and from SQLite's i64.
const MAX_LIMIT: usize = 1000;
/// Maximum directory depth walked during vault scanning (guards against pathological nesting).
const MAX_SCAN_DEPTH: usize = 32;
/// Maximum number of indexable files collected in a single scan.
const MAX_SCAN_FILES: usize = 50_000;
/// Skip files larger than this (4 MiB) before reading them into memory.
const MAX_INDEX_FILE_BYTES: u64 = 4 * 1024 * 1024;
/// Prefix size inspected for NUL bytes to detect binary files disguised with a text extension.
const BINARY_PROBE_BYTES: usize = 8 * 1024;
/// `update_path` trusts an unchanged mtime and size only if the file is older than this: on file
/// systems with a coarse clock (FAT: 2 s) two quick writes can share one mtime.
const FRESH_MTIME: Duration = Duration::from_secs(5);
/// How long a connection waits for another process holding the write lock.
const BUSY_TIMEOUT: Duration = if cfg!(test) {
    Duration::from_millis(200)
} else {
    Duration::from_secs(5)
};

impl From<rusqlite::Error> for Error {
    fn from(e: rusqlite::Error) -> Self {
        Error::Index(e.to_string())
    }
}

/// One search result.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Hit {
    /// Path relative to the vault, always with `/`.
    pub pfad: String,
    pub id: Option<String>,
    pub typ: Option<String>,
    pub titel: String,
    pub ausschnitt: String,
    /// bm25 as SQLite reports it: smaller (more negative) is better. 0 for the title fallback.
    pub rang: f64,
}

pub struct Index {
    /// Wrapped in `RefCell<Option<_>>` so read methods (`&self`) can drop the handle and
    /// replace a corrupt DB file transparently (dropping before unlink is required on Windows).
    conn: RefCell<Option<Connection>>,
    root: PathBuf,
}

/// What we know about a file on disk without reading it.
struct FileStat {
    mtime: i64,
    size: i64,
}

/// How often `open` tries again when another process holds the database. SQLite does not
/// call the busy handler in every situation (e.g. when switching to WAL while others read),
/// so the timeout alone does not cover two processes opening at the same moment.
const OPEN_ATTEMPTS: u32 = 5;

/// Why the database could not be opened: `Stale` means "worthless, delete and rebuild",
/// `Busy` means "another process has it, try again", `Fatal` means "not our business to
/// delete" (no permission, disk full, ...).
enum DbError {
    Stale(String),
    Busy(Error),
    Fatal(Error),
}

impl From<rusqlite::Error> for DbError {
    fn from(e: rusqlite::Error) -> Self {
        if is_stale(&e) {
            DbError::Stale(e.to_string())
        } else if is_busy(&e) {
            DbError::Busy(e.into())
        } else {
            DbError::Fatal(e.into())
        }
    }
}

/// Corruption or non-database errors that warrant deleting and rebuilding the cache file.
/// Never matches `SQLITE_BUSY` or `SQLITE_LOCKED`.
fn is_corrupt(e: &rusqlite::Error) -> bool {
    let err = match e {
        rusqlite::Error::SqliteFailure(err, _) => err,
        rusqlite::Error::SqlInputError { error, .. } => error,
        _ => return false,
    };
    matches!(
        err.code,
        ErrorCode::DatabaseCorrupt | ErrorCode::NotADatabase
    )
}

/// Damaged file, not a database at all, or a database that lacks/duplicates our tables.
fn is_stale(e: &rusqlite::Error) -> bool {
    if is_corrupt(e) {
        return true;
    }
    // Multi-statement scripts report schema errors as `SqlInputError`.
    let (err, msg) = match e {
        rusqlite::Error::SqliteFailure(err, msg) => (err, msg.as_deref()),
        rusqlite::Error::SqlInputError { error, msg, .. } => (error, Some(msg.as_str())),
        _ => return false,
    };
    // Plain SQLITE_ERROR: only the schema problems we know, not every syntax slip.
    err.code == ErrorCode::Unknown
        && msg.is_some_and(|m| m.contains("no such table") || m.contains("already exists"))
}

fn is_busy(e: &rusqlite::Error) -> bool {
    let err = match e {
        rusqlite::Error::SqliteFailure(err, _) => err,
        rusqlite::Error::SqlInputError { error, .. } => error,
        _ => return false,
    };
    matches!(
        err.code,
        ErrorCode::DatabaseBusy | ErrorCode::DatabaseLocked
    )
}

impl Index {
    /// Opens the index of `vault`, creating or replacing the database file if needed.
    /// A fresh database is empty; call [`Index::rebuild`] or [`Index::refresh`] to fill it.
    pub fn open(vault: &Vault) -> Result<Index> {
        // Absolute, so the root can be compared with the absolute paths a watcher reports.
        let root = std::path::absolute(vault.root()).unwrap_or_else(|_| vault.root().to_path_buf());
        let dir = root.join(LOCAL_DIR);
        std::fs::create_dir_all(&dir).map_err(io(&dir))?;
        let db = dir.join(DB_FILE);

        // Serialize open/init/replace across threads and processes so one caller never
        // unlinks the SQLite or WAL/SHM files while another is still opening them.
        let _lock =
            crate::bruecke::sperre_an(&dir.join("index.lock"), crate::bruecke::SPERRE_WARTEN)?;

        let conn = open_db_with_retry(&db)?;
        Ok(Index {
            conn: RefCell::new(Some(conn)),
            root,
        })
    }

    #[cfg(test)]
    fn conn(&self) -> std::cell::Ref<'_, Connection> {
        std::cell::Ref::map(self.conn.borrow(), |opt| {
            opt.as_ref().expect("index connection open")
        })
    }

    fn ensure_conn(&self) -> Result<()> {
        if self.conn.borrow().is_some() {
            return Ok(());
        }
        let dir = self.root.join(LOCAL_DIR);
        std::fs::create_dir_all(&dir).map_err(io(&dir))?;
        let _lock =
            crate::bruecke::sperre_an(&dir.join("index.lock"), crate::bruecke::SPERRE_WARTEN)?;
        let conn = open_db_with_retry(&dir.join(DB_FILE))?;
        *self.conn.borrow_mut() = Some(conn);
        Ok(())
    }

    /// Drops the current SQLite handle, deletes the corrupted cache files under `index.lock`,
    /// and opens a fresh empty database. Never called for `SQLITE_BUSY`/`SQLITE_LOCKED`.
    fn replace_db_file(&self) -> Result<()> {
        *self.conn.borrow_mut() = None;
        let dir = self.root.join(LOCAL_DIR);
        std::fs::create_dir_all(&dir).map_err(io(&dir))?;
        let db = dir.join(DB_FILE);
        let _lock =
            crate::bruecke::sperre_an(&dir.join("index.lock"), crate::bruecke::SPERRE_WARTEN)?;
        remove_db_files(&db);
        let conn = open_db_with_retry(&db)?;
        *self.conn.borrow_mut() = Some(conn);
        Ok(())
    }

    /// Replaces a corrupted database file and repopulates it from the vault on disk.
    fn repair_and_rebuild(&self) -> Result<usize> {
        self.replace_db_file()?;
        let mut files = scan(&self.root, &self.root)?;
        files.extend(scan(&self.root, &self.root.join(PDF_TEXTE))?);
        let mut guard = self.conn.borrow_mut();
        let conn = guard
            .as_mut()
            .ok_or_else(|| Error::Index("index connection unavailable".into()))?;
        Ok(populate_fresh(conn, &self.root, &files)?)
    }

    /// Runs a read-only SQLite operation, rebuilding the DB once if SQLite reports corruption.
    fn with_read<T>(&self, f: impl Fn(&Connection) -> rusqlite::Result<T>) -> Result<T> {
        self.ensure_conn()?;
        let res = {
            let guard = self.conn.borrow();
            f(guard.as_ref().expect("connection ensured"))
        };
        match res {
            Ok(v) => Ok(v),
            Err(e) if is_corrupt(&e) => {
                self.repair_and_rebuild()?;
                let guard = self.conn.borrow();
                Ok(f(guard.as_ref().expect("connection rebuilt"))?)
            }
            Err(e) => Err(e.into()),
        }
    }

    /// Drops everything and reads all files again. Returns the number of indexed files.
    pub fn rebuild(&mut self) -> Result<usize> {
        let mut files = scan(&self.root, &self.root)?;
        files.extend(scan(&self.root, &self.root.join(PDF_TEXTE))?);
        self.ensure_conn()?;
        let res = {
            let mut guard = self.conn.borrow_mut();
            populate_fresh(
                guard.as_mut().expect("connection ensured"),
                &self.root,
                &files,
            )
        };
        match res {
            Ok(count) => Ok(count),
            Err(e) if is_corrupt(&e) => {
                self.replace_db_file()?;
                let mut guard = self.conn.borrow_mut();
                Ok(populate_fresh(
                    guard.as_mut().expect("connection rebuilt"),
                    &self.root,
                    &files,
                )?)
            }
            Err(e) => Err(e.into()),
        }
    }

    /// Brings the index up to date: new and changed files (by mtime and size) are read,
    /// vanished files are removed. Unchanged files are not touched.
    pub fn refresh(&mut self) -> Result<()> {
        self.refresh_prefix("")
    }

    /// Re-reads one file (or a folder) after a change, or removes it if it is gone.
    /// Meant for the file watcher. Accepts a vault-relative or an absolute path.
    pub fn update_path(&mut self, path: &Path) -> Result<()> {
        let rel = self.relative(path)?;
        if is_hidden(&rel) && !crate::pdftext::ist_textdatei(&rel) {
            return Ok(());
        }
        // `symlink_metadata`: links are never followed, exactly like the scan. Otherwise the
        // watcher would index a link target that `refresh` removes again, and could pull in
        // files from outside the vault.
        let meta = std::fs::symlink_metadata(self.root.join(&rel));
        // First, because logs and images change often and the checks below list every folder.
        if meta.as_ref().is_ok_and(|m| m.is_file()) && !is_indexable(&rel) {
            return Ok(());
        }
        // Gone (or unreadable): drop the file, or the whole folder with everything below.
        let Ok(meta) = meta else {
            return self.remove_path(path);
        };
        // A path that exists only under another spelling (`impuls.md` after a rename to
        // `Impuls.md` on a case-insensitive file system) counts as gone. Otherwise the
        // old and the new spelling would both end up in the index.
        if self.behind_symlink(&rel) || !self.spelled_exactly(&rel) {
            return self.remove_path(path);
        }
        let file_type = meta.file_type();
        if file_type.is_dir() {
            self.refresh_prefix(&rel)
        } else if !file_type.is_file() {
            self.remove_path(path)
        } else {
            let Some(st) = stat_from_meta(&meta) else {
                return self.remove_path(path);
            };
            let settled = meta
                .modified()
                .is_ok_and(|t| t.elapsed().is_ok_and(|age| age > FRESH_MTIME));
            if settled {
                self.ensure_conn()?;
                let current = {
                    let guard = self.conn.borrow();
                    is_current_conn(guard.as_ref().expect("connection ensured"), &rel, &st)
                };
                match current {
                    Ok(true) => return Ok(()),
                    Ok(false) => {}
                    Err(e) if is_corrupt(&e) => {
                        self.repair_and_rebuild()?;
                        return Ok(());
                    }
                    Err(e) => return Err(e.into()),
                }
            }
            match read_doc(&self.root, &rel, &st) {
                Some(doc) => {
                    self.ensure_conn()?;
                    let res = {
                        let mut guard = self.conn.borrow_mut();
                        (|| -> rusqlite::Result<()> {
                            let tx = write_tx(guard.as_mut().expect("connection ensured"))?;
                            delete_exact(&tx, &rel)?;
                            insert(&tx, &doc)?;
                            tx.commit()
                        })()
                    };
                    match res {
                        Ok(()) => Ok(()),
                        Err(e) if is_corrupt(&e) => {
                            self.repair_and_rebuild()?;
                            Ok(())
                        }
                        Err(e) => Err(e.into()),
                    }
                }
                None => self.remove_path(path),
            }
        }
    }

    /// Removes a file, or everything below a folder, from the index.
    pub fn remove_path(&mut self, path: &Path) -> Result<()> {
        let rel = self.relative(path)?;
        self.ensure_conn()?;
        let run = |conn: &mut Connection| -> rusqlite::Result<()> {
            let tx = write_tx(conn)?;
            delete_exact(&tx, &rel)?;
            delete_below(&tx, &rel)?;
            tx.commit()
        };
        let res = {
            let mut guard = self.conn.borrow_mut();
            run(guard.as_mut().expect("connection ensured"))
        };
        match res {
            Ok(()) => Ok(()),
            Err(e) if is_corrupt(&e) => {
                self.repair_and_rebuild()?;
                let mut guard = self.conn.borrow_mut();
                Ok(run(guard.as_mut().expect("connection rebuilt"))?)
            }
            Err(e) => Err(e.into()),
        }
    }

    /// Typo-tolerant search over title and text, best hits first.
    pub fn search(&self, query: &str, limit: usize) -> Result<Vec<Hit>> {
        self.search_at(query, limit, None)
    }

    /// The same search, optionally restricted to one exact vault-relative path.
    pub fn search_at(&self, query: &str, limit: usize, path: Option<&str>) -> Result<Vec<Hit>> {
        let limit = limit.min(MAX_LIMIT);
        if limit == 0 {
            return Ok(Vec::new());
        }
        let grams = query_trigrams(query);
        if grams.is_empty() {
            return self.search_title_fallback(query, limit, path);
        }
        let fts = fts_expression(&grams);

        let candidates = limit.saturating_mul(5).max(MIN_CANDIDATES);
        let needle = fold(query.trim());
        let needle_plain = fold_plain(query.trim());
        let needles = excerpt_needles(query);
        let words = word_trigrams(query);

        // Phase 1: pick the top `candidates` from FTS5 without reading content columns during
        // sorting, then check exact title/text match in SQLite via `instr` (no full-text copy
        // into Rust and no double-fetch of `anzeige` + `text`).
        self.with_read(|conn| {
            let mut stmt = conn.prepare(
                "WITH top AS MATERIALIZED (
                     SELECT d.rowid AS rid, d.pfad, d.id, d.typ, d.titel,
                            bm25(suche, 10.0, 1.0, 0.0) AS rang
                     FROM suche JOIN docs d ON d.rowid = suche.rowid
                     WHERE suche MATCH ?1 AND (?3 IS NULL OR d.pfad = ?3)
                     ORDER BY (COALESCE(d.typ, '') = 'brett'), rang
                     LIMIT ?2
                 )
                 SELECT top.rid, top.pfad, top.id, top.typ, top.titel,
                        instr(s.titel, ?4) > 0,
                        instr(s.text, ?4),
                        top.rang
                 FROM top CROSS JOIN suche s ON s.rowid = top.rid",
            )?;
            let rows = stmt.query_map(params![&fts, candidates as i64, path, &needle], |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, Option<String>>(2)?,
                    r.get::<_, Option<String>>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, bool>(5)?,
                    r.get::<_, i64>(6)?,
                    r.get::<_, f64>(7)?,
                ))
            })?;
            let raw_candidates = rows.collect::<std::result::Result<Vec<_>, _>>()?;

            let mut anzeige_stmt = conn.prepare("SELECT anzeige FROM suche WHERE rowid = ?1")?;
            let mut keyed = Vec::with_capacity(raw_candidates.len());
            let mut unresolved = Vec::new();
            let mut non_brett_class0 = 0usize;
            let mut non_brett_c1_idxs = Vec::new();
            let mut non_brett_class01 = 0usize;
            let mut non_brett_class2 = 0usize;
            let plain_can_upgrade =
                needle != needle_plain || needle_plain.contains(['a', 'o', 'u']);

            // Exact title hits (class 0) and exact folded text hits (class 1) need no `anzeige` fetch.
            for (idx, (rowid, pfad, id, typ, titel, title_exact, text_pos, rang)) in
                raw_candidates.into_iter().enumerate()
            {
                let is_brett = typ.as_deref() == Some("brett");
                if title_exact || fold_plain(&titel).contains(&needle_plain) {
                    if !is_brett {
                        non_brett_class0 += 1;
                        non_brett_class01 += 1;
                    }
                    keyed.push((idx, 0u8, rowid, pfad, id, typ, titel, text_pos, rang, None));
                } else if text_pos > 0 {
                    if !is_brett {
                        non_brett_c1_idxs.push(idx);
                        non_brett_class01 += 1;
                    }
                    keyed.push((idx, 1u8, rowid, pfad, id, typ, titel, text_pos, rang, None));
                } else {
                    unresolved.push((idx, rowid, pfad, id, typ, titel, rang));
                }
            }

            // Only inspect `anzeige` (one candidate at a time) for unresolved candidates that can
            // still make the top `limit`: plain-umlaut exact matches (class 1) or fuzzy hits (class 2).
            if non_brett_class0 < limit {
                let rem_after_c0 = limit - non_brett_class0;
                let mut promoted_non_brett_c1 = 0usize;
                for (idx, rowid, pfad, id, typ, titel, rang) in unresolved {
                    let is_brett = typ.as_deref() == Some("brett");
                    if is_brett && non_brett_class01 + non_brett_class2 >= limit {
                        break;
                    }
                    let need_class2 = non_brett_class01 + non_brett_class2 < limit;
                    // A plain-exact match (class 1) at `idx` can still enter top `limit` iff fewer
                    // than `rem_after_c0` non-brett class-1 hits exist with a better BM25 rank (< idx).
                    let c1_slots = rem_after_c0.saturating_sub(promoted_non_brett_c1);
                    let need_plain = plain_can_upgrade
                        && c1_slots > 0
                        && non_brett_c1_idxs
                            .get(c1_slots - 1)
                            .is_none_or(|&cutoff| idx < cutoff);
                    if !need_class2 && !need_plain {
                        break;
                    }
                    let anzeige: String = anzeige_stmt
                        .query_row([rowid], |r| r.get(0))
                        .optional()?
                        .unwrap_or_default();
                    let plain_exact = need_plain
                        && (needle != needle_plain || !anzeige.is_ascii())
                        && fold_plain(&anzeige).contains(&needle_plain);
                    if plain_exact {
                        if !is_brett {
                            non_brett_class01 += 1;
                            promoted_non_brett_c1 += 1;
                        }
                        keyed.push((
                            idx,
                            1u8,
                            rowid,
                            pfad,
                            id,
                            typ,
                            titel,
                            0,
                            rang,
                            Some(anzeige),
                        ));
                    } else if need_class2 && has_trigram_share(&titel, &anzeige, &words) {
                        if !is_brett {
                            non_brett_class2 += 1;
                        }
                        keyed.push((
                            idx,
                            2u8,
                            rowid,
                            pfad,
                            id,
                            typ,
                            titel,
                            0,
                            rang,
                            Some(anzeige),
                        ));
                    }
                }
            }

            // Stable sort: non-boards first, then match class; bm25 order (`idx`) kept within each group.
            keyed.sort_by_key(|(idx, class, _, _, _, typ, ..)| {
                (typ.as_deref() == Some("brett"), *class, *idx)
            });
            keyed.truncate(limit);

            // Phase 2: fetch `anzeige` only for the `<= limit` surviving hits not already loaded.
            let mut out = Vec::with_capacity(keyed.len());
            for (_, _, rowid, pfad, id, typ, titel, text_pos, rang, cached_anzeige) in keyed {
                let anzeige = match cached_anzeige {
                    Some(text) => text,
                    None => anzeige_stmt
                        .query_row([rowid], |r| r.get(0))
                        .optional()?
                        .unwrap_or_default(),
                };
                let ausschnitt = if text_pos > 0 {
                    let byte_pos = folded_char_to_byte(&anzeige, (text_pos - 1) as usize, true);
                    excerpt_window(&anzeige, byte_pos)
                } else {
                    excerpt(&anzeige, &needles)
                };
                out.push(Hit {
                    pfad,
                    id,
                    typ,
                    titel,
                    ausschnitt,
                    rang,
                });
            }
            Ok(out)
        })
    }

    /// Vault-relative paths of all files carrying this ID, the authoritative one first.
    /// Normally there is one; a second appears after a copy by hand, or when an agent puts
    /// a proposal with a borrowed ID into `eingang/`. Files in `eingang/` are untrusted and
    /// therefore always sort last, so they can never shadow a confirmed object.
    pub fn paths_of(&self, id: &str) -> Result<Vec<String>> {
        self.with_read(|conn| {
            let mut stmt = conn.prepare(
                "SELECT pfad FROM docs WHERE id = ?1
                 ORDER BY (substr(pfad, 1, 8) = 'eingang/'), pfad",
            )?;
            let rows = stmt.query_map([id], |r| r.get(0))?;
            rows.collect::<std::result::Result<Vec<String>, _>>()
        })
    }

    /// Number of indexed files.
    pub fn count(&self) -> Result<usize> {
        let n: i64 =
            self.with_read(|conn| conn.query_row("SELECT count(*) FROM docs", [], |r| r.get(0)))?;
        Ok(usize::try_from(n).unwrap_or(0))
    }

    /// Queries shorter than a trigram cannot use FTS: plain substring match on titles.
    fn search_title_fallback(
        &self,
        query: &str,
        limit: usize,
        path: Option<&str>,
    ) -> Result<Vec<Hit>> {
        let needle = fold(query.trim());
        if needle.is_empty() {
            return Ok(Vec::new());
        }
        // Query only `docs` (using `idx_docs_titel` or the unique `pfad` index), filter/cap
        // to `limit` in Rust, and load `substr(anzeige, 1, 161)` only for those `<= limit` hits.
        self.with_read(|conn| {
            let mut stmt = if path.is_some() {
                conn.prepare("SELECT rowid, pfad, id, typ, titel FROM docs WHERE pfad = ?1")?
            } else {
                conn.prepare("SELECT rowid, pfad, id, typ, titel FROM docs ORDER BY titel")?
            };
            let mut rows = if let Some(p) = path {
                stmt.query([p])?
            } else {
                stmt.query([])?
            };
            // Done in Rust because SQLite's LIKE only ignores case for ASCII, not for "Ä".
            let mut hits = Vec::new();
            let mut best_count = 0usize;
            while let Some(r) = rows.next()? {
                let rowid: i64 = r.get(0)?;
                let pfad: String = r.get(1)?;
                let id: Option<String> = r.get(2)?;
                let typ: Option<String> = r.get(3)?;
                let titel: String = r.get(4)?;
                let folded_titel = fold(&titel);
                if !folded_titel.contains(&needle) {
                    continue;
                }
                let is_brett = typ.as_deref() == Some("brett");
                let starts = folded_titel.starts_with(&needle);
                if !is_brett && starts {
                    best_count += 1;
                }
                hits.push((is_brett, !starts, rowid, pfad, id, typ, titel));
                // Rows arrive ordered by `titel`, so once `limit` non-board prefix hits are
                // collected, no later row can outrank them.
                if best_count >= limit {
                    break;
                }
            }
            hits.sort_by_key(|(is_brett, not_starts, ..)| (*is_brett, *not_starts));
            hits.truncate(limit);
            let mut preview_stmt =
                conn.prepare("SELECT substr(anzeige, 1, ?2) FROM suche WHERE rowid = ?1")?;
            let preview_len = (SNIPPET_CHARS + 1) as i64;
            let mut out = Vec::with_capacity(hits.len());
            for (_, _, rowid, pfad, id, typ, titel) in hits {
                let preview: String = preview_stmt
                    .query_row(params![rowid, preview_len], |r| r.get(0))
                    .optional()?
                    .unwrap_or_default();
                out.push(Hit {
                    pfad,
                    id,
                    typ,
                    titel,
                    ausschnitt: excerpt(&preview, &[]),
                    rang: 0.0,
                });
            }
            Ok(out)
        })
    }

    /// Syncs the index with the files below `prefix` (`""` = whole vault).
    fn refresh_prefix(&mut self, prefix: &str) -> Result<()> {
        let start = if prefix.is_empty() {
            self.root.clone()
        } else {
            self.root.join(prefix)
        };
        let mut on_disk = scan(&self.root, &start)?;
        // The texts of the PDFs lie in `.lern/`, which the walk leaves out; they belong to the
        // whole vault. The watcher does not see them, every refresh does.
        if prefix.is_empty() {
            on_disk.extend(scan(&self.root, &self.root.join(PDF_TEXTE))?);
        }
        self.ensure_conn()?;
        let res = {
            let mut guard = self.conn.borrow_mut();
            refresh_prefix_conn(
                guard.as_mut().expect("connection ensured"),
                &self.root,
                prefix,
                &on_disk,
            )
        };
        match res {
            Ok(()) => Ok(()),
            Err(e) if is_corrupt(&e) => {
                self.repair_and_rebuild()?;
                Ok(())
            }
            Err(e) => Err(e.into()),
        }
    }

    /// Vault-relative path with `/`, from a relative or absolute input.
    fn relative(&self, path: &Path) -> Result<String> {
        let rel = if path.is_absolute() {
            self.strip_root(path).ok_or_else(|| {
                Error::Index(format!("path is outside the vault: {}", path.display()))
            })?
        } else {
            path.to_path_buf()
        };
        let mut parts = Vec::new();
        for c in rel.components() {
            match c {
                Component::Normal(s) => parts.push(s.to_string_lossy().into_owned()),
                Component::CurDir => {}
                _ => {
                    return Err(Error::Index(format!(
                        "path is not inside the vault: {}",
                        path.display()
                    )))
                }
            }
        }
        Ok(parts.join("/"))
    }

    /// Is a folder on the way to `rel` a symlink? The scan does not enter those, so a watcher
    /// event for a file behind one must not index it either.
    fn behind_symlink(&self, rel: &str) -> bool {
        let mut current = self.root.clone();
        let parts: Vec<&str> = rel.split('/').collect();
        for part in &parts[..parts.len().saturating_sub(1)] {
            current.push(part);
            if std::fs::symlink_metadata(&current).is_ok_and(|m| m.file_type().is_symlink()) {
                return true;
            }
        }
        false
    }

    /// Does every component of `rel` exist on disk with exactly this spelling? Matters on
    /// Windows and macOS, where `stat` finds `impuls.md` although the file is `Impuls.md`.
    /// If a folder cannot be listed we cannot tell, and say yes.
    fn spelled_exactly(&self, rel: &str) -> bool {
        let mut current = self.root.clone();
        for part in rel.split('/').filter(|p| !p.is_empty()) {
            let Ok(entries) = std::fs::read_dir(&current) else {
                return true;
            };
            if !entries.flatten().any(|e| e.file_name() == part) {
                return false;
            }
            current.push(part);
        }
        true
    }

    /// Strips the vault root from an absolute path. Tries the root as given first, then its
    /// canonical form: the caller may spell the vault differently (symlink, relative root).
    /// On Windows `canonicalize` yields `\\?\C:\…` while a watcher reports `C:\…`, so the
    /// verbatim prefix is removed on both sides before comparing.
    fn strip_root(&self, path: &Path) -> Option<PathBuf> {
        let mut roots = vec![self.root.clone()];
        if let Ok(canonical) = self.root.canonicalize() {
            roots.push(canonical);
        }
        let inputs = [path.to_path_buf(), strip_verbatim(path)];
        for root in roots {
            for candidate in [root.clone(), strip_verbatim(&root)] {
                for input in &inputs {
                    if let Ok(rel) = input.strip_prefix(&candidate) {
                        return Some(rel.to_path_buf());
                    }
                }
            }
        }
        None
    }

    /// Reads the derived Cortex cache row for `ordner` (`cortexe/*.md` remains the single source of truth).
    pub fn cortex_cache_fuer_ordner(&self, ordner: &str) -> Result<Option<CortexCacheEintrag>> {
        self.with_read(|conn| {
            let mut stmt = conn.prepare(
                "SELECT pfad, id, datei_vault, ordner, art, hauptskriptum, form, dauer_min, termin,
                        hilfsmittel_json, notenschluessel_json, notation_json, zweitskript_json,
                        loesung_zu_json, ignorieren_json, aufgespart_json, entwurf
                 FROM cortex_cache
                 WHERE ordner = ?1
                 ORDER BY pfad
                 LIMIT 1",
            )?;
            stmt.query_row([ordner], cortex_cache_aus_zeile).optional()
        })
    }

    /// Lists all derived Cortex cache rows, sorted by folder name.
    pub fn cortex_cache_alle(&self) -> Result<Vec<CortexCacheEintrag>> {
        self.with_read(|conn| {
            let mut stmt = conn.prepare(
                "SELECT pfad, id, datei_vault, ordner, art, hauptskriptum, form, dauer_min, termin,
                        hilfsmittel_json, notenschluessel_json, notation_json, zweitskript_json,
                        loesung_zu_json, ignorieren_json, aufgespart_json, entwurf
                 FROM cortex_cache
                 ORDER BY ordner, pfad",
            )?;
            let rows = stmt.query_map([], cortex_cache_aus_zeile)?;
            let mut out = Vec::new();
            for row in rows {
                out.push(row?);
            }
            Ok(out)
        })
    }
}

/// Is `rel` indexed with exactly this mtime and size?
fn is_current_conn(conn: &Connection, rel: &str, st: &FileStat) -> rusqlite::Result<bool> {
    conn.prepare_cached("SELECT 1 FROM docs WHERE pfad = ?1 AND mtime = ?2 AND groesse = ?3")?
        .exists(params![rel, st.mtime, st.size])
}

/// Clears all index tables and inserts all scanned files in one write transaction.
fn populate_fresh(
    conn: &mut Connection,
    root: &Path,
    files: &[(String, FileStat)],
) -> rusqlite::Result<usize> {
    let tx = write_tx(conn)?;
    tx.execute("DELETE FROM suche", [])?;
    tx.execute("DELETE FROM docs", [])?;
    tx.execute("DELETE FROM cortex_cache", [])?;
    let mut count = 0;
    for (rel, stat) in files {
        if let Some(doc) = read_doc(root, rel, stat) {
            insert(&tx, &doc)?;
            count += 1;
        }
    }
    tx.commit()?;
    Ok(count)
}

/// Compares `on_disk` against `docs` read-only and opens `BEGIN IMMEDIATE` only if rows change.
fn refresh_prefix_conn(
    conn: &mut Connection,
    root: &Path,
    prefix: &str,
    on_disk: &[(String, FileStat)],
) -> rusqlite::Result<()> {
    let mut known: HashMap<String, (i64, i64)> = HashMap::new();
    {
        let mut stmt = conn.prepare(if prefix.is_empty() {
            "SELECT pfad, mtime, groesse FROM docs WHERE ?1 = ''"
        } else {
            // The folder itself or anything below it, see `delete_below`.
            "SELECT pfad, mtime, groesse FROM docs
             WHERE pfad = ?1 OR (pfad > ?1 || '/' AND pfad < ?1 || '0')"
        })?;
        let rows = stmt.query_map([prefix], |r| Ok((r.get(0)?, (r.get(1)?, r.get(2)?))))?;
        for row in rows {
            let (pfad, v): (String, (i64, i64)) = row?;
            known.insert(pfad, v);
        }
    }

    let present: HashSet<&str> = on_disk.iter().map(|(rel, _)| rel.as_str()).collect();
    let deleted: Vec<&String> = known
        .keys()
        .filter(|p| !present.contains(p.as_str()))
        .collect();
    let mut changed = on_disk
        .iter()
        .filter(|(rel, st)| known.get(rel) != Some(&(st.mtime, st.size)));

    // Avoid opening `BEGIN IMMEDIATE` when nothing changed (or when the only new files
    // are skipped by `read_doc`, such as disguised binary `.md` files).
    let first_write = if deleted.is_empty() {
        let mut found = None;
        for (rel, st) in changed.by_ref() {
            let doc = read_doc(root, rel, st);
            if known.contains_key(rel) || doc.is_some() {
                found = Some((rel, doc));
                break;
            }
        }
        match found {
            Some(item) => Some(item),
            None => return Ok(()),
        }
    } else {
        None
    };

    let tx = write_tx(conn)?;
    for pfad in deleted {
        delete_exact(&tx, pfad)?;
    }
    if let Some((rel, doc)) = first_write {
        delete_exact(&tx, rel)?;
        if let Some(doc) = doc {
            insert(&tx, &doc)?;
        }
    }
    for (rel, st) in changed {
        let doc = read_doc(root, rel, st);
        if !known.contains_key(rel) && doc.is_none() {
            continue;
        }
        delete_exact(&tx, rel)?;
        if let Some(doc) = doc {
            insert(&tx, &doc)?;
        }
    }
    tx.commit()
}

/// Derived SQLite cache entry for a `cortexe/*.md` file (WF6, #2725).
/// Always rebuilt from `cortexe/*.md`, never the source of truth.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct CortexCacheEintrag {
    pub pfad: String,
    pub id: String,
    pub datei_vault: String,
    pub ordner: String,
    pub art: String,
    pub hauptskriptum: Option<String>,
    pub form: Option<String>,
    pub dauer_min: Option<u32>,
    pub termin: Option<String>,
    pub hilfsmittel: Vec<String>,
    pub notenschluessel: Option<Vec<f64>>,
    pub notation: Vec<crate::cortex::NotationsEintrag>,
    pub zweitskript: Vec<String>,
    pub loesung_zu: std::collections::BTreeMap<String, String>,
    pub ignorieren: Vec<String>,
    pub aufgespart: Vec<String>,
    pub entwurf: bool,
}

fn cortex_cache_aus_zeile(row: &rusqlite::Row<'_>) -> rusqlite::Result<CortexCacheEintrag> {
    let hilfsmittel_json: String = row.get(9)?;
    let notenschluessel_json: Option<String> = row.get(10)?;
    let notation_json: String = row.get(11)?;
    let zweitskript_json: String = row.get(12)?;
    let loesung_zu_json: String = row.get(13)?;
    let ignorieren_json: String = row.get(14)?;
    let aufgespart_json: String = row.get(15)?;
    let dauer_min: Option<i64> = row.get(7)?;
    let entwurf: i64 = row.get(16)?;
    Ok(CortexCacheEintrag {
        pfad: row.get(0)?,
        id: row.get(1)?,
        datei_vault: row.get(2)?,
        ordner: row.get(3)?,
        art: row.get(4)?,
        hauptskriptum: row.get(5)?,
        form: row.get(6)?,
        dauer_min: dauer_min.and_then(|m| u32::try_from(m).ok()),
        termin: row.get(8)?,
        hilfsmittel: serde_json::from_str(&hilfsmittel_json).unwrap_or_default(),
        notenschluessel: notenschluessel_json
            .as_deref()
            .and_then(|s| serde_json::from_str(s).ok()),
        notation: serde_json::from_str(&notation_json).unwrap_or_default(),
        zweitskript: serde_json::from_str(&zweitskript_json).unwrap_or_default(),
        loesung_zu: serde_json::from_str(&loesung_zu_json).unwrap_or_default(),
        ignorieren: serde_json::from_str(&ignorieren_json).unwrap_or_default(),
        aufgespart: serde_json::from_str(&aufgespart_json).unwrap_or_default(),
        entwurf: entwurf != 0,
    })
}

#[cfg(test)]
thread_local! {
    /// Number of `BEGIN IMMEDIATE` write transactions opened on this thread.
    static WRITE_TX_COUNT: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

/// Write transaction that takes the write lock up front. A deferred one that reads first
/// and writes later fails with SQLITE_BUSY at once when another process wrote in between,
/// without waiting for the busy timeout. (A free function so callers can keep borrowing
/// other fields of the index while the transaction is open.)
fn write_tx(conn: &mut Connection) -> rusqlite::Result<rusqlite::Transaction<'_>> {
    #[cfg(test)]
    WRITE_TX_COUNT.set(WRITE_TX_COUNT.get() + 1);
    conn.transaction_with_behavior(TransactionBehavior::Immediate)
}

/// `\\?\C:\x` becomes `C:\x`, `\\?\UNC\srv\share` becomes `\\srv\share`; other paths are unchanged.
pub(crate) fn strip_verbatim(path: &Path) -> PathBuf {
    let text = path.to_string_lossy();
    if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
        PathBuf::from(format!(r"\\{rest}"))
    } else if let Some(rest) = text.strip_prefix(r"\\?\") {
        PathBuf::from(rest)
    } else {
        path.to_path_buf()
    }
}

/// Opens `db` under `index.lock`, retrying on `SQLITE_BUSY` and replacing once on stale/corrupt.
fn open_db_with_retry(db: &Path) -> Result<Connection> {
    let mut replaced = false;
    let mut attempt = 0;
    loop {
        match open_db(db) {
            Ok(conn) => return Ok(conn),
            Err(DbError::Fatal(e)) => return Err(e),
            Err(DbError::Busy(e)) => {
                attempt += 1;
                if attempt >= OPEN_ATTEMPTS {
                    return Err(e);
                }
                std::thread::sleep(Duration::from_millis(50 * u64::from(attempt)));
            }
            Err(DbError::Stale(m)) => {
                if replaced {
                    return Err(Error::Index(m));
                }
                // Wrong version or damaged file: the cache is worthless, start over.
                // `open_db` has dropped its connection by now, which Windows requires
                // before the file can be deleted.
                replaced = true;
                remove_db_files(db);
            }
        }
    }
}

/// Opens the database and checks it. The connection is dropped on every error path,
/// which releases the file lock before the caller deletes a stale file.
fn open_db(db: &Path) -> std::result::Result<Connection, DbError> {
    let conn = Connection::open(db)?;
    // First, so that everything below waits for another process instead of failing.
    conn.busy_timeout(BUSY_TIMEOUT)?;
    // WAL: several processes (app watcher, MCP server, CLI) can read while one writes.
    // It is stored in the file. If the switch does not take (file system without shared
    // memory such as FUSE/SMB, or another process holds the file right now), the rollback
    // journal still locks correctly, only with less concurrency, so that is not an error.
    let _mode: String = conn.query_row("PRAGMA journal_mode = WAL", [], |r| r.get(0))?;
    // A property of the connection, not of the file, so it is set on every open. NORMAL is
    // safe with WAL; a crash may lose the last writes, which only costs a refresh.
    conn.pragma_update(None, "synchronous", "NORMAL")?;

    let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    if version == 0 {
        create_schema(&conn)?;
    } else if version != INDEX_VERSION {
        return Err(DbError::Stale(format!(
            "index version {version} is not {INDEX_VERSION}"
        )));
    }
    // O(1) table probes catch missing tables and root/first-page corruption on open without
    // `PRAGMA quick_check` or full scans. Deeper page corruption encountered later during
    // queries or updates triggers `repair_and_rebuild` (never on `SQLITE_BUSY`).
    // Selecting a non-indexed column (`mtime`) forces reading the `docs` table B-tree itself.
    conn.query_row("SELECT mtime FROM docs LIMIT 1", [], |_| Ok(()))
        .optional()?;
    conn.query_row("SELECT rowid FROM suche LIMIT 1", [], |_| Ok(()))
        .optional()?;
    conn.query_row("SELECT id FROM cortex_cache LIMIT 1", [], |_| Ok(()))
        .optional()?;
    Ok(conn)
}

/// Creates the tables and sets the version in one transaction. Two processes may both see
/// version 0; the second waits for the write lock, looks again and finds the work done.
/// Without this, the version could be set while the tables are still missing.
fn create_schema(conn: &Connection) -> std::result::Result<(), DbError> {
    conn.execute_batch("BEGIN IMMEDIATE")?;
    let result = (|| -> rusqlite::Result<()> {
        let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        if version != 0 {
            return Ok(());
        }
        conn.execute_batch(&format!(
            "CREATE TABLE docs (
                 -- explicit rowid: VACUUM may renumber an implicit one and break the link to `suche`
                 rowid   INTEGER PRIMARY KEY,
                 pfad    TEXT NOT NULL UNIQUE,
                 id      TEXT,
                 typ     TEXT,
                 titel   TEXT NOT NULL,
                 mtime   INTEGER NOT NULL,
                 groesse INTEGER NOT NULL
             );
             CREATE INDEX idx_docs_titel ON docs(titel);
             CREATE INDEX idx_docs_id ON docs(id);
             -- rowid equals docs.rowid. Trigrams make every 3-letter fragment a token, so a typo
             -- only ruins the few trigrams around it. `titel` and `text` hold the text already run
             -- through fold() (ö becomes oe), exactly like the query, so no tokenizer folding is
             -- wanted. `anzeige` is the original text for excerpts and not searchable.
             CREATE VIRTUAL TABLE suche USING fts5(
                 titel, text, anzeige UNINDEXED, tokenize = 'trigram'
             );
             CREATE TABLE cortex_cache (
                 pfad                 TEXT PRIMARY KEY,
                 id                   TEXT NOT NULL,
                 datei_vault          TEXT NOT NULL,
                 ordner               TEXT NOT NULL,
                 art                  TEXT NOT NULL,
                 hauptskriptum        TEXT,
                 form                 TEXT,
                 dauer_min            INTEGER,
                 termin               TEXT,
                 hilfsmittel_json     TEXT NOT NULL,
                 notenschluessel_json TEXT,
                 notation_json        TEXT NOT NULL,
                 zweitskript_json     TEXT NOT NULL,
                 loesung_zu_json      TEXT NOT NULL,
                 ignorieren_json      TEXT NOT NULL,
                 aufgespart_json      TEXT NOT NULL,
                 entwurf              INTEGER NOT NULL DEFAULT 0
             );
             PRAGMA user_version = {INDEX_VERSION};"
        ))
    })();
    match result {
        Ok(()) => Ok(conn.execute_batch("COMMIT")?),
        Err(e) => {
            // Best effort: the connection is dropped right after anyway.
            let _ = conn.execute_batch("ROLLBACK");
            Err(e.into())
        }
    }
}

/// Deletes the database and the files SQLite may have left beside it.
fn remove_db_files(db: &Path) {
    for suffix in ["", "-journal", "-wal", "-shm"] {
        let mut name = db.as_os_str().to_os_string();
        name.push(suffix);
        // Best effort: if it cannot be removed, the next open reports the real error.
        let _ = crate::atomic::remove_file(&PathBuf::from(name));
    }
}

struct Doc {
    pfad: String,
    id: Option<String>,
    typ: Option<String>,
    titel: String,
    text: String,
    mtime: i64,
    size: i64,
    cortex: Option<CortexCacheEintrag>,
}

fn insert(tx: &rusqlite::Transaction<'_>, doc: &Doc) -> rusqlite::Result<()> {
    tx.execute(
        "INSERT INTO docs (pfad, id, typ, titel, mtime, groesse) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![doc.pfad, doc.id, doc.typ, doc.titel, doc.mtime, doc.size],
    )?;
    let rowid = tx.last_insert_rowid();
    tx.execute(
        "INSERT INTO suche (rowid, titel, text, anzeige) VALUES (?1, ?2, ?3, ?4)",
        params![rowid, fold(&doc.titel), fold(&doc.text), doc.text],
    )?;
    if let Some(c) = &doc.cortex {
        let hilfsmittel_json =
            serde_json::to_string(&c.hilfsmittel).unwrap_or_else(|_| "[]".into());
        let notenschluessel_json = c
            .notenschluessel
            .as_ref()
            .and_then(|n| serde_json::to_string(n).ok());
        let notation_json = serde_json::to_string(&c.notation).unwrap_or_else(|_| "[]".into());
        let zweitskript_json =
            serde_json::to_string(&c.zweitskript).unwrap_or_else(|_| "[]".into());
        let loesung_zu_json = serde_json::to_string(&c.loesung_zu).unwrap_or_else(|_| "{}".into());
        let ignorieren_json = serde_json::to_string(&c.ignorieren).unwrap_or_else(|_| "[]".into());
        let aufgespart_json = serde_json::to_string(&c.aufgespart).unwrap_or_else(|_| "[]".into());
        tx.execute(
            "INSERT OR REPLACE INTO cortex_cache (
                 pfad, id, datei_vault, ordner, art, hauptskriptum, form, dauer_min, termin,
                 hilfsmittel_json, notenschluessel_json, notation_json, zweitskript_json,
                 loesung_zu_json, ignorieren_json, aufgespart_json, entwurf
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)",
            params![
                c.pfad,
                c.id,
                c.datei_vault,
                c.ordner,
                c.art,
                c.hauptskriptum,
                c.form,
                c.dauer_min.map(i64::from),
                c.termin,
                hilfsmittel_json,
                notenschluessel_json,
                notation_json,
                zweitskript_json,
                loesung_zu_json,
                ignorieren_json,
                aufgespart_json,
                i64::from(c.entwurf),
            ],
        )?;
    }
    Ok(())
}

fn delete_exact(tx: &rusqlite::Transaction<'_>, pfad: &str) -> rusqlite::Result<()> {
    let rowid: Option<i64> = tx
        .query_row("SELECT rowid FROM docs WHERE pfad = ?1", [pfad], |r| {
            r.get(0)
        })
        .optional()?;
    if let Some(rowid) = rowid {
        tx.execute("DELETE FROM suche WHERE rowid = ?1", [rowid])?;
        tx.execute("DELETE FROM docs WHERE rowid = ?1", [rowid])?;
    }
    tx.execute("DELETE FROM cortex_cache WHERE pfad = ?1", [pfad])?;
    Ok(())
}

fn delete_below(tx: &rusqlite::Transaction<'_>, dir: &str) -> rusqlite::Result<()> {
    // A range uses the index on `pfad`, and '%' or '_' in folder names mean nothing special.
    // '0' is the character right after '/', so the range holds exactly what starts with `dir/`.
    tx.execute(
        "DELETE FROM suche WHERE rowid IN
             (SELECT rowid FROM docs WHERE pfad > ?1 || '/' AND pfad < ?1 || '0')",
        [dir],
    )?;
    tx.execute(
        "DELETE FROM docs WHERE pfad > ?1 || '/' AND pfad < ?1 || '0'",
        [dir],
    )?;
    tx.execute(
        "DELETE FROM cortex_cache WHERE pfad > ?1 || '/' AND pfad < ?1 || '0'",
        [dir],
    )?;
    Ok(())
}

/// Any path component starting with a dot (`.git`, `.lern`, `.obsidian`, `.tmpXYZ`).
fn is_hidden(rel: &str) -> bool {
    rel.split('/').any(|part| part.starts_with('.'))
}

/// Markdown file outside `.lern/`, `.git/`, any other hidden folder and the bin of deleted notes
/// (what was deleted must not turn up in a search), or the text of a PDF (`pdftext`).
fn is_indexable(rel: &str) -> bool {
    crate::pdftext::ist_textdatei(rel) || is_markdown(rel)
}

fn is_markdown(rel: &str) -> bool {
    !rel.is_empty()
        && !is_hidden(rel)
        && !rel.starts_with("papierkorb/")
        && Path::new(rel)
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("md"))
}

/// Size and mtime from already-fetched metadata of a regular file.
fn stat_from_meta(meta: &std::fs::Metadata) -> Option<FileStat> {
    if !meta.is_file() {
        return None;
    }
    let mtime = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| i64::try_from(d.as_nanos()).unwrap_or(i64::MAX));
    Some(FileStat {
        mtime,
        size: i64::try_from(meta.len()).unwrap_or(i64::MAX),
    })
}

/// All indexable files below `start` as (relative path with `/`, stat), sorted by path.
fn scan(root: &Path, start: &Path) -> Result<Vec<(String, FileStat)>> {
    scan_limited(root, start, MAX_SCAN_DEPTH, MAX_SCAN_FILES)
}

fn scan_limited(
    root: &Path,
    start: &Path,
    max_depth: usize,
    max_files: usize,
) -> Result<Vec<(String, FileStat)>> {
    let mut out = Vec::new();
    if start.is_dir() && max_files > 0 {
        walk(root, start, 0, max_depth, max_files, &mut out)?;
    }
    out.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(out)
}

/// A folder that disappears or is off limits while we walk must not stop the whole scan
/// (sync tools and editors move things around). Only the vault itself is reported.
pub(crate) fn skippable(e: &std::io::Error) -> bool {
    matches!(
        e.kind(),
        std::io::ErrorKind::NotFound | std::io::ErrorKind::PermissionDenied
    )
}

fn walk(
    root: &Path,
    dir: &Path,
    depth: usize,
    max_depth: usize,
    max_files: usize,
    out: &mut Vec<(String, FileStat)>,
) -> Result<()> {
    if out.len() >= max_files {
        return Ok(());
    }
    let entries = match std::fs::read_dir(dir) {
        Ok(e) => e,
        Err(e) if dir != root && skippable(&e) => return Ok(()),
        Err(e) => return Err(io(dir)(e)),
    };
    for entry in entries {
        if out.len() >= max_files {
            break;
        }
        let entry = match entry {
            Ok(e) => e,
            Err(e) if skippable(&e) => continue,
            Err(e) => return Err(io(dir)(e)),
        };
        let name = entry.file_name();
        if name.to_string_lossy().starts_with('.') {
            continue;
        }
        // `file_type` does not follow symlinks: a link loop cannot hang the scan.
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        if kind.is_symlink() {
            continue;
        }
        let path = entry.path();
        if kind.is_dir() {
            if depth < max_depth {
                walk(root, &path, depth + 1, max_depth, max_files, out)?;
            }
        } else if kind.is_file() {
            let Ok(rel) = path.strip_prefix(root) else {
                continue;
            };
            let rel = rel
                .components()
                .map(|c| c.as_os_str().to_string_lossy().into_owned())
                .collect::<Vec<_>>()
                .join("/");
            if is_indexable(&rel) {
                // `DirEntry::metadata` does not follow symlinks and avoids a second open on Windows.
                if let Some(st) = entry.metadata().ok().and_then(|m| stat_from_meta(&m)) {
                    if st.size >= 0 && (st.size as u64) <= MAX_INDEX_FILE_BYTES {
                        out.push((rel, st));
                    }
                }
            }
        }
    }
    Ok(())
}

/// Reads up to `max_bytes` of a text file, skipping oversized files before opening and
/// aborting after the first `BINARY_PROBE_BYTES` if a NUL byte indicates binary content.
fn read_text_bytes(path: &Path, expected_size: i64, max_bytes: u64) -> Option<Vec<u8>> {
    use std::io::Read;

    if expected_size < 0 || (expected_size as u64) > max_bytes {
        return None;
    }
    let file = std::fs::File::open(path).ok()?;
    // Guard against files that grew past the cap between stat and open.
    if file.metadata().ok().is_some_and(|m| m.len() > max_bytes) {
        return None;
    }
    let mut limited = file.take(max_bytes.saturating_add(1));
    let probe_cap = BINARY_PROBE_BYTES.min(max_bytes as usize);
    let mut bytes = Vec::with_capacity((expected_size as usize).min(probe_cap));
    limited
        .by_ref()
        .take(probe_cap as u64)
        .read_to_end(&mut bytes)
        .ok()?;
    if bytes.contains(&0) {
        return None;
    }
    if bytes.len() == probe_cap {
        limited.read_to_end(&mut bytes).ok()?;
    }
    if (bytes.len() as u64) > max_bytes {
        return None;
    }
    Some(bytes)
}

/// Reads one file for the index. Unreadable, binary or oversized files are skipped (`None`)
/// instead of failing the whole run; a file can vanish between scan and read.
fn read_doc(root: &Path, rel: &str, st: &FileStat) -> Option<Doc> {
    let bytes = read_text_bytes(&root.join(rel), st.size, MAX_INDEX_FILE_BYTES)?;
    // Lossy: one stray byte in a hand-edited file must not hide the file from search.
    let raw = String::from_utf8_lossy(&bytes);
    if crate::pdftext::ist_textdatei(rel) {
        let (kopf, seiten) = crate::pdftext::aus_text(&raw)?;
        return Some(Doc {
            pfad: rel.to_string(),
            id: None,
            typ: Some("pdf".into()),
            titel: kopf.titel,
            text: seiten
                .into_iter()
                .map(|s| s.text)
                .collect::<Vec<_>>()
                .join("\n\n"),
            mtime: st.mtime,
            size: st.size,
            cortex: None,
        });
    }
    let (meta_title, id, typ, body, cortex) = match frontmatter::parse(&raw) {
        Ok(doc) => {
            let cortex =
                crate::cortex::aus_doc(&doc).map(|(cid, dv, ordner, a)| CortexCacheEintrag {
                    pfad: rel.to_string(),
                    id: cid.to_string(),
                    datei_vault: dv.to_string(),
                    ordner,
                    art: a.art,
                    hauptskriptum: a.hauptskriptum.map(|x| x.to_string()),
                    form: a.form,
                    dauer_min: a.dauer_min,
                    termin: a.termin,
                    hilfsmittel: a.hilfsmittel,
                    notenschluessel: a.notenschluessel,
                    notation: a.notation,
                    zweitskript: a.zweitskript.into_iter().map(|x| x.to_string()).collect(),
                    loesung_zu: a
                        .loesung_zu
                        .into_iter()
                        .map(|(k, v)| (k.to_string(), v.to_string()))
                        .collect(),
                    ignorieren: a.ignorieren.into_iter().map(|x| x.to_string()).collect(),
                    aufgespart: a.aufgespart.into_iter().map(|x| x.to_string()).collect(),
                    entwurf: a.entwurf,
                });
            (
                doc.get_str("titel").map(str::to_string),
                doc.get_str("id").map(str::to_string),
                doc.get_str("typ").map(str::to_string),
                doc.body,
                cortex,
            )
        }
        // Broken frontmatter: index the whole file as text, so it can still be found and fixed.
        Err(_) => (None, None, None, raw.into_owned(), None),
    };
    let titel = meta_title
        .map(|t| t.trim().to_string())
        .filter(|t| !t.is_empty())
        .or_else(|| first_heading(&body))
        .unwrap_or_else(|| file_stem(rel));
    Some(Doc {
        pfad: rel.to_string(),
        id,
        typ,
        titel,
        text: body,
        mtime: st.mtime,
        size: st.size,
        cortex,
    })
}

fn file_stem(rel: &str) -> String {
    let name = rel.rsplit('/').next().unwrap_or(rel);
    Path::new(name)
        .file_stem()
        .map_or_else(|| name.to_string(), |s| s.to_string_lossy().into_owned())
}

/// First `# ` heading outside fenced code blocks (a `# comment` in code is not a title).
fn first_heading(body: &str) -> Option<String> {
    let mut in_fence = false;
    for line in body.lines() {
        let line = line.trim_end();
        if line.trim_start().starts_with("```") || line.trim_start().starts_with("~~~") {
            in_fence = !in_fence;
        } else if !in_fence {
            if let Some(h) = line.strip_prefix("# ") {
                let h = h.trim();
                if !h.is_empty() {
                    return Some(h.to_string());
                }
            }
        }
    }
    None
}

/// Lowercase, `ä`/`ö`/`ü` as `ae`/`oe`/`ue`, `ß` as `ss`, other accents dropped. Index and
/// query both go through this, so "Schroedinger" and "Schrödinger" are the same word.
fn fold(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    fold_str_into(s, true, &mut out);
    out
}

/// Like [`fold`], but `ä`/`ö`/`ü` become `a`/`o`/`u` so queries typed without umlauts ("Lange")
/// match words with umlauts ("Länge").
fn fold_plain(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    fold_str_into(s, false, &mut out);
    out
}

trait FoldSink {
    fn push_char(&mut self, c: char);
    fn last_is_aou(&self) -> bool;
}

impl FoldSink for Vec<char> {
    fn push_char(&mut self, c: char) {
        self.push(c);
    }
    fn last_is_aou(&self) -> bool {
        matches!(self.last(), Some('a' | 'o' | 'u'))
    }
}

impl FoldSink for String {
    fn push_char(&mut self, c: char) {
        self.push(c);
    }
    fn last_is_aou(&self) -> bool {
        matches!(self.as_bytes().last(), Some(b'a' | b'o' | b'u'))
    }
}

fn fold_str_into(s: &str, umlaut_e: bool, out: &mut String) {
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        let b = bytes[i];
        if b < 0x80 {
            out.push(b.to_ascii_lowercase() as char);
            i += 1;
        } else {
            let c = s[i..].chars().next().unwrap();
            fold_char(c, umlaut_e, out);
            i += c.len_utf8();
        }
    }
}

/// Appends the folded form of one character (possibly several characters long).
/// With `umlaut_e`, `ä`/`ö`/`ü` (and NFD `a`/`o`/`u` + U+0308) become `ae`/`oe`/`ue`;
/// without it they become `a`/`o`/`u` so queries without umlauts match short words too.
fn fold_char(c: char, umlaut_e: bool, out: &mut impl FoldSink) {
    if c.is_ascii() {
        out.push_char(c.to_ascii_lowercase());
        return;
    }
    for c in c.to_lowercase() {
        match c {
            'ä' => {
                out.push_char('a');
                if umlaut_e {
                    out.push_char('e');
                }
            }
            'ö' => {
                out.push_char('o');
                if umlaut_e {
                    out.push_char('e');
                }
            }
            'ü' => {
                out.push_char('u');
                if umlaut_e {
                    out.push_char('e');
                }
            }
            'ß' => {
                out.push_char('s');
                out.push_char('s');
            }
            '\u{0308}' => {
                if umlaut_e && out.last_is_aou() {
                    out.push_char('e');
                }
            }
            '\u{0300}'..='\u{036f}' => {}
            'à' | 'á' | 'â' | 'ã' | 'å' => out.push_char('a'),
            'ò' | 'ó' | 'ô' | 'õ' => out.push_char('o'),
            'ù' | 'ú' | 'û' => out.push_char('u'),
            'è' | 'é' | 'ê' | 'ë' => out.push_char('e'),
            'ì' | 'í' | 'î' | 'ï' => out.push_char('i'),
            'ç' => out.push_char('c'),
            'ñ' => out.push_char('n'),
            _ => out.push_char(c),
        }
    }
}

struct FoldCounter {
    count: usize,
    last_is_aou: bool,
}

impl FoldSink for FoldCounter {
    fn push_char(&mut self, c: char) {
        self.count += 1;
        self.last_is_aou = matches!(c, 'a' | 'o' | 'u');
    }
    fn last_is_aou(&self) -> bool {
        self.last_is_aou
    }
}

/// Maps a 0-based character offset in `fold(text)` / `fold_plain(text)` back to the starting
/// UTF-8 byte offset in `text` without allocating a character array over the whole document.
fn folded_char_to_byte(text: &str, target: usize, umlaut_e: bool) -> usize {
    let bytes = text.as_bytes();
    let mut i = 0;
    let mut counter = FoldCounter {
        count: 0,
        last_is_aou: false,
    };
    while i < bytes.len() {
        let b = bytes[i];
        if b < 0x80 {
            counter.count += 1;
            counter.last_is_aou = matches!(b, b'a' | b'A' | b'o' | b'O' | b'u' | b'U');
            if counter.count > target {
                return i;
            }
            i += 1;
        } else {
            let c = text[i..].chars().next().unwrap();
            fold_char(c, umlaut_e, &mut counter);
            if counter.count > target {
                return i;
            }
            i += c.len_utf8();
        }
    }
    0
}

fn fold_chars(s: &str) -> Vec<char> {
    let mut out = Vec::with_capacity(s.len());
    for c in s.chars() {
        fold_char(c, true, &mut out);
    }
    out
}

fn fold_plain_chars(s: &str) -> Vec<char> {
    let mut out = Vec::with_capacity(s.len());
    for c in s.chars() {
        fold_char(c, false, &mut out);
    }
    out
}

/// Letters, digits and combining marks (`U+0300..=U+036F`), so an NFD umlaut (`a` + `U+0308`)
/// stays inside its word instead of splitting it.
fn is_word_char(c: char) -> bool {
    c.is_alphanumeric() || ('\u{0300}'..='\u{036f}').contains(&c)
}

/// Words of the query that are long enough to form trigrams, each in both foldings
/// (`(ae, plain)`). Words shorter than 4 letters ("der", "und", "für") are left out whenever
/// the query also contains a longer word, so a filler word alone never satisfies the
/// minimum trigram share.
fn query_words(query: &str) -> Vec<(Vec<char>, Vec<char>)> {
    let words: Vec<(Vec<char>, Vec<char>)> = query
        .split(|c: char| !is_word_char(c))
        .map(|w| (fold_chars(w), fold_plain_chars(w)))
        .filter(|(ae, _)| ae.len() >= 3)
        .collect();
    if words.iter().any(|(_, plain)| plain.len() >= 4) {
        words
            .into_iter()
            .filter(|(_, plain)| plain.len() >= 4)
            .collect()
    } else {
        words
    }
}

/// True if at least one query word reaches `MIN_TRIGRAM_SHARE` in a single word of `titel`
/// or `text` (in either `ae` or `plain` folding). Streams words with one reused buffer and
/// stops on the first match instead of allocating word lists over the whole document.
fn has_trigram_share(titel: &str, text: &str, words: &[(Vec<String>, Vec<String>)]) -> bool {
    if words.is_empty() {
        return false;
    }
    let mut seen: HashSet<&str> = HashSet::new();
    let mut padded = String::new();
    let matches = |padded: &str, grams: &[String]| -> bool {
        !grams.is_empty()
            && grams.iter().filter(|g| padded.contains(g.as_str())).count() as f64
                / grams.len() as f64
                >= MIN_TRIGRAM_SHARE
    };
    for word in titel
        .split(|c: char| !is_word_char(c))
        .chain(text.split(|c: char| !is_word_char(c)))
    {
        if word.is_empty() || !seen.insert(word) {
            continue;
        }
        padded.clear();
        padded.push_str("  ");
        fold_str_into(word, true, &mut padded);
        if padded.len() > 2 {
            padded.push(' ');
            if words.iter().any(|(ae, _)| matches(&padded, ae)) {
                return true;
            }
            if word.is_ascii() {
                if words.iter().any(|(_, plain)| matches(&padded, plain)) {
                    return true;
                }
                continue;
            }
        }
        padded.clear();
        padded.push_str("  ");
        fold_str_into(word, false, &mut padded);
        if padded.len() > 2 {
            padded.push(' ');
            if words.iter().any(|(_, plain)| matches(&padded, plain)) {
                return true;
            }
        }
    }
    false
}

/// Unique 3-character windows of `chars` padded as `"  <word> "` (`pg_trgm`).
fn padded_trigrams(chars: &[char]) -> Vec<String> {
    if chars.len() < 3 {
        return Vec::new();
    }
    let mut padded = Vec::with_capacity(chars.len() + 3);
    padded.extend([' ', ' ']);
    padded.extend_from_slice(chars);
    padded.push(' ');
    let mut seen = HashSet::new();
    padded
        .windows(3)
        .map(|w| w.iter().collect::<String>())
        .filter(|g| seen.insert(g.clone()))
        .collect()
}

/// What to look for in a text to center the excerpt, most telling first: the whole query,
/// then its words, then single trigrams (a typo in every word still leaves some).
fn excerpt_needles(query: &str) -> Vec<String> {
    let mut needles = Vec::new();
    let mut seen = HashSet::new();
    let mut push = |s: String| {
        if !s.is_empty() && seen.insert(s.clone()) {
            needles.push(s);
        }
    };
    let trimmed = query.trim();
    push(fold(trimmed));
    push(fold_plain(trimmed));
    let words = query_words(query);
    for (ae, plain) in &words {
        push(ae.iter().collect());
        push(plain.iter().collect());
    }
    let mut gram_count = 0usize;
    for (ae, plain) in &words {
        for chars in [ae, plain] {
            for gram in chars.windows(3) {
                if gram_count < MAX_TRIGRAMS {
                    let s: String = gram.iter().collect();
                    if seen.insert(s.clone()) {
                        gram_count += 1;
                        needles.push(s);
                    }
                }
            }
        }
    }
    needles
}

/// Slices a bounded UTF-8 window of `SNIPPET_CHARS` characters around `match_byte` (with up to
/// `SNIPPET_LEAD` leading characters), without collecting the whole document into `Vec<char>`.
fn excerpt_window(text: &str, match_byte: usize) -> String {
    let match_byte = match_byte.min(text.len());
    let start_byte = if match_byte == 0 || SNIPPET_LEAD == 0 {
        match_byte
    } else {
        text[..match_byte]
            .char_indices()
            .rev()
            .nth(SNIPPET_LEAD - 1)
            .map_or(0, |(i, _)| i)
    };
    let rest = &text[start_byte..];
    let (window, has_more) = match rest.char_indices().nth(SNIPPET_CHARS) {
        Some((end_rel, _)) => (&rest[..end_rel], true),
        None => (rest, false),
    };
    let mut out = tidy(window);
    if start_byte > 0 {
        out.insert(0, '…');
    }
    if has_more {
        out.push('…');
    }
    out
}

/// A window of about `SNIPPET_CHARS` characters around the first place where one of the
/// needles occurs, or from the start of the text. Cuts only at character boundaries,
/// newlines become spaces. (FTS5's own `snippet()` counts trigram tokens, which gives
/// excerpts of a few letters.)
fn excerpt(text: &str, needles: &[String]) -> String {
    if needles.is_empty() {
        return excerpt_window(text, 0);
    }
    let folded = fold(text);
    let mut plain_cache: Option<String> = None;
    let match_byte = needles
        .iter()
        .find_map(|n| {
            if let Some(pos) = folded.find(n.as_str()) {
                let char_pos = folded[..pos].chars().count();
                return Some(folded_char_to_byte(text, char_pos, true));
            }
            if !text.is_ascii() && n.contains(['a', 'o', 'u']) {
                let plain = plain_cache.get_or_insert_with(|| fold_plain(text));
                if let Some(pos) = plain.find(n.as_str()) {
                    let char_pos = plain[..pos].chars().count();
                    return Some(folded_char_to_byte(text, char_pos, false));
                }
            }
            None
        })
        .unwrap_or(0);
    excerpt_window(text, match_byte)
}

/// The distinct trigrams of the folded query words (at most `MAX_TRIGRAMS`); empty if no
/// word has three letters. Also includes the plain-folded trigrams (`ä` as `a`) and
/// single-vowel umlaut expansions (`a` as `ae`) so that short words like "Hohe" / "Höhe"
/// still share trigrams in the FTS index.
fn query_trigrams(query: &str) -> Vec<String> {
    let words = query_words(query);
    let mut seen = HashSet::new();
    let mut grams = Vec::new();
    let mut push = |chars: &[char]| {
        for w in chars.windows(3) {
            let gram: String = w.iter().collect();
            if grams.len() < MAX_TRIGRAMS && seen.insert(gram.clone()) {
                grams.push(gram);
            }
        }
    };
    for (ae, _) in &words {
        push(ae);
    }
    for (_, plain) in &words {
        push(plain);
        for (i, &c) in plain.iter().enumerate() {
            if matches!(c, 'a' | 'o' | 'u') {
                let mut expanded = Vec::with_capacity(plain.len() + 1);
                expanded.extend_from_slice(&plain[..=i]);
                expanded.push('e');
                expanded.extend_from_slice(&plain[i + 1..]);
                push(&expanded);
            }
        }
    }
    grams
}

/// Boundary-padded trigrams per query word in both foldings (`(ae, plain)`).
fn word_trigrams(query: &str) -> Vec<(Vec<String>, Vec<String>)> {
    query_words(query)
        .into_iter()
        .map(|(ae, plain)| (padded_trigrams(&ae), padded_trigrams(&plain)))
        .filter(|(ae, _)| !ae.is_empty())
        .collect()
}

/// Builds the FTS5 expression from the trigrams of a user query.
///
/// The text is cut into words and every word into overlapping 3-letter pieces, joined by OR.
/// Each piece is a quoted string, so no input can be read as FTS syntax (`"`, `*`, `-`,
/// `AND`, `(` are all just characters). A typo spoils only 3 of a word's trigrams,
/// so the word still matches, and bm25 puts the documents with most pieces first.
fn fts_expression(grams: &[String]) -> String {
    grams
        .iter()
        .map(|g| format!("\"{}\"", g.replace('"', "\"\"")))
        .collect::<Vec<_>>()
        .join(" OR ")
}

/// One line of plain text for display.
fn tidy(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        (dir, vault)
    }

    fn put(vault: &Vault, rel: &str, content: &str) {
        let path = vault.root().join(rel);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, content).unwrap();
    }

    fn note(titel: &str, body: &str) -> String {
        format!("---\nid: 01JC8Z5Q6V3T9X0M2K4N7R8S1A\ntyp: notiz\nschema: 1\ntitel: {titel}\n---\n{body}\n")
    }

    fn paths(hits: &[Hit]) -> Vec<&str> {
        hits.iter().map(|h| h.pfad.as_str()).collect()
    }

    fn built(vault: &Vault) -> Index {
        let mut idx = Index::open(vault).unwrap();
        idx.rebuild().unwrap();
        idx
    }

    #[test]
    fn rebuild_counts_files_and_stores_fields() {
        let (_d, v) = vault();
        put(
            &v,
            "notizen/a.md",
            &note("Bloch-Theorem", "Periodische Potentiale."),
        );
        put(&v, "faecher/f/themen/b.md", "# Debye-Modell\n\nPhononen.\n");
        put(&v, "notizen/ohne-titel.md", "Nur Text ohne Überschrift.\n");
        put(&v, "notizen/bild.png", "binary");
        let mut idx = Index::open(&v).unwrap();
        assert_eq!(idx.rebuild().unwrap(), 3);

        let hit = &idx.search("Bloch", 10).unwrap()[0];
        assert_eq!(hit.pfad, "notizen/a.md");
        assert_eq!(hit.titel, "Bloch-Theorem");
        assert_eq!(hit.id.as_deref(), Some("01JC8Z5Q6V3T9X0M2K4N7R8S1A"));
        assert_eq!(hit.typ.as_deref(), Some("notiz"));
        assert!(hit.ausschnitt.contains("Periodische"));

        // Title from the first heading, then from the file name.
        let hit = &idx.search("Debye", 10).unwrap()[0];
        assert_eq!(hit.titel, "Debye-Modell");
        assert_eq!(hit.pfad, "faecher/f/themen/b.md");
        let hit = &idx.search("ohne-titel", 10).unwrap()[0];
        assert_eq!(hit.titel, "ohne-titel");
        assert_eq!(hit.id, None);
    }

    #[test]
    fn heading_inside_code_fence_is_not_a_title() {
        assert_eq!(
            first_heading("```\n# kommentar\n```\n# Echt\n").as_deref(),
            Some("Echt")
        );
        assert_eq!(first_heading("kein Titel\n## Unterpunkt\n"), None);
    }

    #[test]
    fn finds_despite_typos_and_missing_umlauts() {
        let (_d, v) = vault();
        put(
            &v,
            "notizen/s.md",
            &note("Schrödinger-Gleichung", "Zeitabhängig."),
        );
        put(&v, "notizen/x.md", &note("Wärmeleitung", "Fourier."));
        let idx = built(&v);
        for q in [
            "Schrödinger",
            "Schrodinger",
            "schrödiner",
            "SCHRÖDINGER",
            "Schrödingr Gleichung",
        ] {
            let hits = idx.search(q, 5).unwrap();
            assert_eq!(paths(&hits).first(), Some(&"notizen/s.md"), "query {q}");
        }
        let hits = idx.search("warmeleitung", 5).unwrap();
        assert_eq!(paths(&hits).first(), Some(&"notizen/x.md"));
    }

    #[test]
    fn umlauts_and_sharp_s_are_folded_the_same_in_index_and_query() {
        let (_d, v) = vault();
        put(&v, "notizen/s.md", &note("Schrödinger", "Gleichung."));
        put(&v, "notizen/o.md", &note("Straße", "Wegweiser."));
        put(
            &v,
            "notizen/e.md",
            &note("Schroedinger Katze", "Gedankenexperiment."),
        );
        put(&v, "notizen/g.md", &note("GROSSE ÄNDERUNG", "Übung."));
        let idx = built(&v);
        let hits = idx.search("Schroedinger", 5).unwrap();
        assert!(paths(&hits).contains(&"notizen/s.md"));
        assert!(paths(&hits).contains(&"notizen/e.md"));
        let hits = idx.search("Schrödinger", 5).unwrap();
        assert!(paths(&hits).contains(&"notizen/s.md"));
        assert!(paths(&hits).contains(&"notizen/e.md"));
        for q in ["strasse", "Straße", "STRASSE"] {
            assert_eq!(paths(&idx.search(q, 5).unwrap()), ["notizen/o.md"], "{q}");
        }
        assert_eq!(
            paths(&idx.search("aenderung", 5).unwrap()),
            ["notizen/g.md"]
        );
        assert_eq!(paths(&idx.search("uebung", 5).unwrap()), ["notizen/g.md"]);
        // The typo still finds it.
        let hits = idx.search("Schrödiner", 5).unwrap();
        assert_eq!(paths(&hits).first(), Some(&"notizen/s.md"));
    }

    #[test]
    fn a_note_matching_one_word_of_a_longer_query_is_found() {
        let (_d, v) = vault();
        put(
            &v,
            "notizen/d.md",
            &note("Drehimpuls", "Der Drehimpuls L = r x p ist erhalten."),
        );
        let idx = built(&v);
        for q in [
            "Drehimpuls starrer Körper",
            "Wie berechnet man den Drehimpuls eines starren Körpers",
        ] {
            let hits = idx.search(q, 5).unwrap();
            assert_eq!(hits.len(), 1, "{q}");
        }
    }

    #[test]
    fn a_single_shared_trigram_is_noise() {
        let (_d, v) = vault();
        put(&v, "notizen/a.md", &note("Thermodynamik", "Entropie."));
        put(&v, "notizen/b.md", &note("Chromosom", "Biologie."));
        let idx = built(&v);
        // "Schroedinger" and "Chromosom" share only the trigram "chr".
        let hits = idx.search("Schrödinger", 5).unwrap();
        assert!(hits.is_empty(), "{:?}", paths(&hits));
        assert_eq!(idx.search("Chromosom", 5).unwrap().len(), 1);
        // Exact hits stay even for a long query phrase inside a long text.
        let hits = idx.search("Entropie", 5).unwrap();
        assert_eq!(paths(&hits), ["notizen/a.md"]);
    }

    #[test]
    fn short_words_are_found_without_umlauts() {
        let (_d, v) = vault();
        put(&v, "notizen/w.md", &note("Wärme", "Thermische Energie."));
        put(&v, "notizen/h.md", &note("Höhe", "Potentielle Energie."));
        put(&v, "notizen/l.md", &note("Länge", "Metrisches Maß."));
        put(&v, "notizen/s.md", &note("Sehen", "Optik und gehen."));
        let idx = built(&v);
        assert_eq!(paths(&idx.search("Warme", 5).unwrap()), ["notizen/w.md"]);
        assert_eq!(paths(&idx.search("Hohe", 5).unwrap()), ["notizen/h.md"]);
        assert_eq!(paths(&idx.search("Lange", 5).unwrap()), ["notizen/l.md"]);
    }

    #[test]
    fn typos_in_words_up_to_eight_letters_are_found() {
        let (_d, v) = vault();
        put(&v, "notizen/i.md", &note("Impuls", "Erhaltungsgröße."));
        put(&v, "notizen/w.md", &note("Welle", "Phasengeschwindigkeit."));
        put(&v, "notizen/e.md", &note("Entropie", "Zustandsgröße."));
        put(&v, "notizen/b.md", &note("Biologie", "Zellkern."));
        let idx = built(&v);
        assert_eq!(paths(&idx.search("Impals", 5).unwrap()), ["notizen/i.md"]);
        assert_eq!(paths(&idx.search("Welel", 5).unwrap()), ["notizen/w.md"]);
        assert_eq!(paths(&idx.search("Entorpie", 5).unwrap()), ["notizen/e.md"]);
    }

    #[test]
    fn long_mechanics_note_does_not_match_unrelated_queries() {
        let (_d, v) = vault();
        let body = "\
In der klassischen Mechanik beschreibt die Bewegungsgleichung nach Newton, wie eine äußere \
Kraft die zeitliche Änderung des Impulses eines Massenpunktes bestimmt. Der Impuls p = m v \
ist dabei proportional zur Masse und zur Geschwindigkeit des bewegten Körpers. Wirkt auf ein \
abgeschlossenes System keine resultierende äußere Kraft, bleibt der Gesamtimpuls erhalten. \
Bei einer Verschiebung entlang eines Weges verrichtet die Kraft mechanische Arbeit, wodurch \
sich die kinetische Energie des Massenpunktes ändert. In einem konservativen Kraftfeld kann \
man zusätzlich eine potentielle Energie definieren, sodass die Summe aus kinetischer und \
potentieller Energie als Gesamtenergie mit konstanten Werten erhalten bleibt. Im Formalismus \
von Lagrange folgt die Bewegung aus der Differenz von kinetischer und potentieller Energie. \
Für Drehbewegungen um eine feste Achse oder einen Bezugspunkt tritt das Drehmoment an die \
Stelle der Kraft und der Drehimpuls an die Stelle des linearen Impulses. In einem \
Zentralkraftfeld verschwindet das Drehmoment, weshalb der Drehimpuls nach Betrag und Richtung \
erhalten bleibt und die Bahnbewegung in einer festen Ebene verläuft. Wird ein elastisches \
System aus seiner stabilen Gleichgewichtslage ausgelenkt, führt eine rücktreibende Kraft zu \
einer harmonischen Schwingung mit fester Phase um die Ruhelage. Die Eigenfrequenz dieser \
Schwingung hängt von der Federkonstante und der trägen Masse ab, während Reibungskräfte eine \
gedämpfte Bewegung verursachen und die mechanische Energie allmählich in thermische Wärme \
umwandeln.";
        assert!(body.split_whitespace().count() >= 150);
        put(
            &v,
            "notizen/mechanik.md",
            &note("Grundlagen der Mechanik", body),
        );
        let idx = built(&v);
        assert!(idx.search("Quantenfeld", 5).unwrap().is_empty());
        assert!(idx.search("Laser", 5).unwrap().is_empty());
        assert_eq!(
            paths(&idx.search("Impuls", 5).unwrap()),
            ["notizen/mechanik.md"]
        );
        assert_eq!(
            paths(&idx.search("Impals", 5).unwrap()),
            ["notizen/mechanik.md"]
        );
    }

    #[test]
    fn plain_umlaut_folding_ranks_in_exact_classes() {
        let (_d, v) = vault();
        put(
            &v,
            "notizen/solange.md",
            &note("Solange die Feder schwingt", "Harmonischer Oszillator."),
        );
        put(
            &v,
            "notizen/laenge.md",
            &note("Länge der Kette", "Abstand der Glieder."),
        );
        let idx = built(&v);
        let hits = idx.search("Lange", 5).unwrap();
        assert_eq!(paths(&hits).first(), Some(&"notizen/laenge.md"));
    }

    #[test]
    fn short_filler_words_do_not_bypass_minimum_share() {
        let (_d, v) = vault();
        put(
            &v,
            "notizen/bio.md",
            &note("Biologie der Zelle", "Die Zelle und der Zellkern."),
        );
        let mut idx = built(&v);
        assert!(idx.search("Spinor der Elektronen", 5).unwrap().is_empty());
        assert!(idx.search("Spinor für Elektronen", 5).unwrap().is_empty());

        put(
            &v,
            "notizen/spin.md",
            &note("Spinor", "Drehung der Elektronen im Spinorraum."),
        );
        idx.refresh().unwrap();
        assert_eq!(
            paths(&idx.search("Spinor der Elektronen", 5).unwrap()),
            ["notizen/spin.md"]
        );

        // Queries consisting solely of short words still match those words.
        assert_eq!(
            paths(&idx.search("der", 5).unwrap()),
            ["notizen/bio.md", "notizen/spin.md"]
        );
    }

    #[test]
    fn nfd_umlauts_and_combining_marks_are_folded() {
        let (_d, v) = vault();
        put(
            &v,
            "notizen/nfd.md",
            &note(
                "Wa\u{0308}rme und Ho\u{0308}he",
                "U\u{0308}bung zur La\u{0308}nge im Cafe\u{0301} mit Citroe\u{0308}n.",
            ),
        );
        let idx = built(&v);
        for q in [
            "Wärme",
            "Waerme",
            "Warme",
            "Wa\u{0308}rme",
            "Höhe",
            "Hoehe",
            "Hohe",
            "Ho\u{0308}he",
            "Übung",
            "Uebung",
            "Länge",
            "Lange",
            "Café",
            "Cafe",
            "Cafe\u{0301}",
            "Citroen",
        ] {
            assert_eq!(
                paths(&idx.search(q, 5).unwrap()),
                ["notizen/nfd.md"],
                "query {q}"
            );
        }
    }

    #[test]
    fn excerpt_maps_back_through_length_changing_folding() {
        let (_d, v) = vault();
        let long = format!("{} Schrödinger {}", "äöüß ".repeat(100), "ÄÖÜ ".repeat(100));
        put(&v, "notizen/lang.md", &note("Lang", &long));
        let idx = built(&v);
        for q in ["Schroedinger", "Schrödinger", "Schrodinger"] {
            let hit = &idx.search(q, 5).unwrap()[0];
            assert!(
                hit.ausschnitt.contains("Schrödinger"),
                "{q}: {}",
                hit.ausschnitt
            );
            assert!(hit.ausschnitt.chars().count() <= SNIPPET_CHARS + 2);
        }
        // A match at the very end of the text must not run past it.
        put(&v, "notizen/ende.md", &note("Ende", "ßßß Größe"));
        let mut idx = idx;
        idx.refresh().unwrap();
        let hit = &idx.search("groesse", 5).unwrap()[0];
        assert!(hit.ausschnitt.contains("Größe"), "{}", hit.ausschnitt);
    }

    #[test]
    fn title_hit_ranks_before_text_hit() {
        let (_d, v) = vault();
        put(
            &v,
            "notizen/a-text.md",
            &note(
                "Allgemeines",
                "Hier wird der Fermi-Impuls erwähnt, mehr nicht.",
            ),
        );
        put(&v, "notizen/b-titel.md", &note("Fermi-Impuls", "Kurz."));
        let idx = built(&v);
        let hits = idx.search("Fermi-Impuls", 5).unwrap();
        assert_eq!(paths(&hits), ["notizen/b-titel.md", "notizen/a-text.md"]);
    }

    #[test]
    fn exact_match_beats_fuzzy_match() {
        let (_d, v) = vault();
        put(&v, "notizen/a.md", &note("Fermi", "Fermion Fermium Fermat"));
        put(
            &v,
            "notizen/b.md",
            &note("Anderes", "Die Fermi-Energie ist wichtig."),
        );
        let idx = built(&v);
        let hits = idx.search("Fermi-Energie", 5).unwrap();
        assert_eq!(hits[0].pfad, "notizen/b.md");
    }

    #[test]
    fn limit_is_respected() {
        let (_d, v) = vault();
        for i in 0..8 {
            put(
                &v,
                &format!("notizen/{i}.md"),
                &note(&format!("Welle {i}"), "Welle"),
            );
        }
        let idx = built(&v);
        assert_eq!(idx.search("Welle", 3).unwrap().len(), 3);
        assert!(idx.search("Welle", 0).unwrap().is_empty());
    }

    #[test]
    fn short_queries_fall_back_to_titles() {
        let (_d, v) = vault();
        put(&v, "notizen/a.md", &note("Äther", "x"));
        put(&v, "notizen/b.md", &note("Wasser", "ä"));
        let idx = built(&v);
        let hits = idx.search("äT", 5).unwrap();
        assert_eq!(paths(&hits), ["notizen/a.md"]);
        assert!(idx.search("", 5).unwrap().is_empty());
        assert!(idx.search("   ", 5).unwrap().is_empty());
    }

    #[test]
    fn user_input_never_breaks_the_query() {
        let (_d, v) = vault();
        put(
            &v,
            "notizen/a.md",
            &note("Test", "AND OR NOT near \"quoted\" (klammer) a*b -minus"),
        );
        let idx = built(&v);
        let queries = [
            "\"",
            "\"\"\"",
            "*",
            "-",
            "AND",
            "OR",
            "NOT",
            "NEAR(",
            "(",
            ")",
            "a AND",
            "\"unclosed",
            "titel:test",
            "test*",
            "-test",
            "^test",
            "x OR (",
            "\\",
            "'; DROP TABLE docs; --",
            "%",
            "_",
            "col:",
            "{",
            "a b c d e f g h i j",
            "\u{0}",
            "AND AND AND OR",
        ];
        for q in queries {
            idx.search(q, 5)
                .unwrap_or_else(|e| panic!("query {q:?}: {e}"));
        }
        assert!(!idx.search("\"quoted\"", 5).unwrap().is_empty());
        assert!(!idx.search("AND", 5).unwrap().is_empty());
        let long = "wellenfunktion ".repeat(500);
        idx.search(&long, 5).unwrap();
    }

    #[test]
    fn refresh_picks_up_new_changed_and_deleted_files() {
        let (_d, v) = vault();
        put(&v, "notizen/a.md", &note("Alpha", "Zitronensaft Text"));
        put(&v, "notizen/b.md", &note("Beta", "zweiter Text"));
        let mut idx = built(&v);

        put(&v, "notizen/c.md", &note("Gamma", "neu hinzugekommen"));
        // Different size, so the change is seen even on file systems with coarse mtime.
        put(
            &v,
            "notizen/a.md",
            &note("Alpha", "geänderter und längerer Inhalt Quarkonium"),
        );
        fs::remove_file(v.root().join("notizen/b.md")).unwrap();
        idx.refresh().unwrap();

        assert!(idx
            .search("Gamma", 5)
            .unwrap()
            .iter()
            .any(|h| h.pfad == "notizen/c.md"));
        assert_eq!(
            paths(&idx.search("Quarkonium", 5).unwrap()),
            ["notizen/a.md"]
        );
        assert!(idx.search("Zitronensaft", 5).unwrap().is_empty());
        assert!(idx.search("Beta", 5).unwrap().is_empty());
        assert_eq!(count(&idx), 2);
    }

    fn count(idx: &Index) -> i64 {
        idx.conn()
            .query_row("SELECT count(*) FROM docs", [], |r| r.get(0))
            .unwrap()
    }

    #[test]
    fn deleted_notes_are_not_indexed() {
        assert!(is_indexable("notizen/a.md"));
        assert!(!is_indexable("papierkorb/notizen/a.md"));
    }

    #[test]
    fn refresh_skips_unchanged_files() {
        let (_d, v) = vault();
        put(&v, "notizen/a.md", &note("Alpha", "Text"));
        let mut idx = built(&v);
        // Plant a marker in the stored row: a re-read would overwrite it.
        idx.conn()
            .execute("UPDATE docs SET typ = 'marker'", [])
            .unwrap();
        idx.refresh().unwrap();
        let typ: String = idx
            .conn()
            .query_row("SELECT typ FROM docs", [], |r| r.get(0))
            .unwrap();
        assert_eq!(typ, "marker");
    }

    #[test]
    fn update_and_remove_path_accept_relative_and_absolute_paths() {
        let (_d, v) = vault();
        let mut idx = built(&v);
        put(&v, "notizen/w.md", &note("Watcher", "Datei erscheint"));
        idx.update_path(Path::new("notizen/w.md")).unwrap();
        assert_eq!(idx.search("Watcher", 5).unwrap().len(), 1);

        put(
            &v,
            "notizen/w.md",
            &note("Watcher", "jetzt mit Zusatz Hamiltonian"),
        );
        idx.update_path(&v.root().join("notizen/w.md")).unwrap();
        assert_eq!(idx.search("Hamiltonian", 5).unwrap().len(), 1);
        assert_eq!(count(&idx), 1, "update must replace, not duplicate");

        // A deleted file passed to update_path is removed.
        fs::remove_file(v.root().join("notizen/w.md")).unwrap();
        idx.update_path(Path::new("notizen/w.md")).unwrap();
        assert!(idx.search("Watcher", 5).unwrap().is_empty());

        // Folders: remove everything below, but not a sibling with the same name prefix.
        put(&v, "notizen/sub/x.md", &note("Xenon", "x"));
        put(&v, "notizen/sub2/y.md", &note("Ypsilon", "y"));
        idx.refresh().unwrap();
        idx.remove_path(Path::new("notizen/sub")).unwrap();
        assert!(idx.search("Xenon", 5).unwrap().is_empty());
        assert_eq!(idx.search("Ypsilon", 5).unwrap().len(), 1);

        // Hidden and non-Markdown paths are ignored, outside paths are an error.
        idx.update_path(Path::new(".lern/index.md")).unwrap();
        idx.update_path(Path::new("notizen/bild.png")).unwrap();
        assert!(idx
            .update_path(Path::new("/definitely/elsewhere/a.md"))
            .is_err());
        assert!(idx.update_path(Path::new("../a.md")).is_err());
    }

    #[test]
    fn broken_frontmatter_is_still_indexed_as_text() {
        let (_d, v) = vault();
        put(
            &v,
            "notizen/kaputt.md",
            "---\ntitel: [unclosed\nid: x\n\nDer Text mit Pauli-Prinzip.\n",
        );
        put(
            &v,
            "notizen/yaml.md",
            "---\n- a\n- b\n---\nListe statt Mapping Heisenberg\n",
        );
        let mut idx = Index::open(&v).unwrap();
        assert_eq!(idx.rebuild().unwrap(), 2);
        let hits = idx.search("Pauli-Prinzip", 5).unwrap();
        assert_eq!(paths(&hits), ["notizen/kaputt.md"]);
        assert_eq!(hits[0].titel, "kaputt");
        assert_eq!(hits[0].id, None);
        assert_eq!(idx.search("Heisenberg", 5).unwrap().len(), 1);
    }

    #[test]
    fn invalid_utf8_does_not_abort() {
        let (_d, v) = vault();
        fs::write(
            v.root().join("notizen/latin1.md"),
            b"# Titel\nCaf\xe9 Text Wellenl\xe4nge\n",
        )
        .unwrap();
        let mut idx = Index::open(&v).unwrap();
        assert_eq!(idx.rebuild().unwrap(), 1);
        assert_eq!(idx.search("Titel", 5).unwrap().len(), 1);
    }

    #[test]
    fn git_lern_and_hidden_folders_are_ignored() {
        let (_d, v) = vault();
        put(&v, ".git/info/x.md", &note("Gitinternes", "x"));
        put(&v, ".lern/cache.md", &note("Lokales", "x"));
        put(&v, ".obsidian/n.md", &note("Obsidianzeug", "x"));
        put(&v, "notizen/.versteckt.md", &note("Versteckt", "x"));
        put(&v, "notizen/sichtbar.md", &note("Sichtbar", "x"));
        let mut idx = Index::open(&v).unwrap();
        assert_eq!(idx.rebuild().unwrap(), 1);
        for q in ["Gitinternes", "Lokales", "Obsidianzeug", "Versteckt"] {
            assert!(idx.search(q, 5).unwrap().is_empty(), "{q}");
        }
    }

    #[test]
    fn paths_use_forward_slashes() {
        let (_d, v) = vault();
        put(&v, "faecher/a/themen/t.md", &note("Tief", "x"));
        let idx = built(&v);
        assert_eq!(
            idx.search("Tief", 1).unwrap()[0].pfad,
            "faecher/a/themen/t.md"
        );
    }

    fn db_path(v: &Vault) -> PathBuf {
        v.root().join(".lern").join("index.sqlite")
    }

    #[test]
    fn garbage_database_is_replaced() {
        let (_d, v) = vault();
        put(&v, "notizen/a.md", &note("Alpha", "Text"));
        fs::create_dir_all(v.root().join(".lern")).unwrap();
        fs::write(
            db_path(&v),
            b"this is not a sqlite database at all, just bytes".repeat(100),
        )
        .unwrap();
        let mut idx = Index::open(&v).unwrap();
        assert_eq!(idx.rebuild().unwrap(), 1);
        assert_eq!(idx.search("Alpha", 5).unwrap().len(), 1);
    }

    #[test]
    fn old_schema_version_is_rebuilt() {
        let (_d, v) = vault();
        put(&v, "notizen/a.md", &note("Alpha", "Text"));
        built(&v);
        {
            let conn = Connection::open(db_path(&v)).unwrap();
            conn.pragma_update(None, "user_version", 99).unwrap();
        }
        let mut idx = Index::open(&v).unwrap();
        assert_eq!(count(&idx), 0, "stale database must be dropped");
        idx.refresh().unwrap();
        assert_eq!(idx.search("Alpha", 5).unwrap().len(), 1);
    }

    #[test]
    fn database_with_missing_tables_is_rebuilt() {
        let (_d, v) = vault();
        fs::create_dir_all(v.root().join(".lern")).unwrap();
        {
            let conn = Connection::open(db_path(&v)).unwrap();
            conn.pragma_update(None, "user_version", INDEX_VERSION)
                .unwrap();
        }
        assert_eq!(count(&Index::open(&v).unwrap()), 0);
    }

    #[test]
    fn index_persists_between_opens() {
        let (_d, v) = vault();
        put(&v, "notizen/a.md", &note("Alpha", "Text"));
        drop(built(&v));
        let idx = Index::open(&v).unwrap();
        assert_eq!(idx.search("Alpha", 5).unwrap().len(), 1);
    }

    #[test]
    fn rebuild_forgets_stale_rows() {
        let (_d, v) = vault();
        put(&v, "notizen/a.md", &note("Alpha", "Text"));
        let mut idx = built(&v);
        fs::remove_file(v.root().join("notizen/a.md")).unwrap();
        assert_eq!(idx.rebuild().unwrap(), 0);
        assert!(idx.search("Alpha", 5).unwrap().is_empty());
    }

    #[test]
    fn paths_of_id_and_count() {
        let (_d, v) = vault();
        put(&v, "notizen/b.md", &note("Beta", "Text"));
        put(&v, "notizen/a.md", &note("Alpha", "Text"));
        put(&v, "notizen/ohne.md", "# Ohne ID\n");
        // a proposal claiming the same ID sorts before `notizen/` by name, but must come last
        put(&v, "eingang/a.md", &note("Fälschung", "Text"));
        let idx = built(&v);
        assert_eq!(idx.count().unwrap(), 4);
        assert_eq!(
            idx.paths_of("01JC8Z5Q6V3T9X0M2K4N7R8S1A").unwrap(),
            ["notizen/a.md", "notizen/b.md", "eingang/a.md"]
        );
        assert!(idx
            .paths_of("01JC8Z5Q6V3T9X0M2K4N7R8S1B")
            .unwrap()
            .is_empty());
    }

    #[test]
    fn locked_database_is_reported_not_deleted() {
        let (_d, v) = vault();
        put(&v, "notizen/a.md", &note("Alpha", "Text"));
        drop(built(&v));
        // Another process holds the database exclusively (rollback-journal mode locks readers out).
        let other = Connection::open(db_path(&v)).unwrap();
        other
            .query_row("PRAGMA journal_mode = DELETE", [], |r| {
                r.get::<_, String>(0)
            })
            .unwrap();
        other.execute_batch("BEGIN EXCLUSIVE").unwrap();
        assert!(Index::open(&v).is_err());
        assert!(db_path(&v).exists());
        other.execute_batch("ROLLBACK").unwrap();
        drop(other);
        // Data survived: nothing was deleted and rebuilt.
        let idx = Index::open(&v).unwrap();
        assert_eq!(count(&idx), 1);
    }

    #[test]
    fn concurrent_first_open_creates_the_schema_once() {
        let (_d, v) = vault();
        put(&v, "notizen/a.md", &note("Alpha", "Text"));
        let handles: Vec<_> = (0..4)
            .map(|_| {
                let v = v.clone();
                std::thread::spawn(move || {
                    let mut idx = Index::open(&v).unwrap();
                    idx.refresh().unwrap();
                    idx.search("Alpha", 5).unwrap().len()
                })
            })
            .collect();
        for h in handles {
            assert_eq!(h.join().unwrap(), 1);
        }
    }

    #[test]
    fn uses_wal_and_explicit_rowid() {
        let (_d, v) = vault();
        let idx = Index::open(&v).unwrap();
        let mode: String = idx
            .conn()
            .query_row("PRAGMA journal_mode", [], |r| r.get(0))
            .unwrap();
        assert_eq!(mode, "wal");
        let sync: i64 = idx
            .conn()
            .query_row("PRAGMA synchronous", [], |r| r.get(0))
            .unwrap();
        assert_eq!(sync, 1, "NORMAL");
        let pk: i64 = idx
            .conn()
            .query_row(
                "SELECT pk FROM pragma_table_info('docs') WHERE name = 'rowid'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(pk, 1);
    }

    #[test]
    fn foreign_database_with_version_zero_is_replaced() {
        let (_d, v) = vault();
        fs::create_dir_all(v.root().join(".lern")).unwrap();
        {
            let conn = Connection::open(db_path(&v)).unwrap();
            conn.execute_batch("CREATE TABLE docs (x)").unwrap();
        }
        let mut idx = Index::open(&v).unwrap();
        assert_eq!(idx.rebuild().unwrap(), 0);
    }

    #[test]
    fn update_path_on_deleted_or_renamed_folder_removes_hits() {
        let (_d, v) = vault();
        put(&v, "notizen/alt/x.md", &note("Xenon", "x"));
        put(&v, "notizen/alt/tief/y.md", &note("Ypsilon", "y"));
        put(&v, "notizen/bleibt.md", &note("Bleibt", "b"));
        let mut idx = built(&v);

        fs::rename(v.root().join("notizen/alt"), v.root().join("notizen/neu")).unwrap();
        idx.update_path(Path::new("notizen/alt")).unwrap();
        assert!(idx.search("Xenon", 5).unwrap().is_empty());
        assert!(idx.search("Ypsilon", 5).unwrap().is_empty());
        // The new name is picked up by updating the folder, recursively.
        idx.update_path(&v.root().join("notizen/neu")).unwrap();
        assert_eq!(
            paths(&idx.search("Ypsilon", 5).unwrap()),
            ["notizen/neu/tief/y.md"]
        );

        fs::remove_dir_all(v.root().join("notizen/neu")).unwrap();
        idx.update_path(&v.root().join("notizen/neu")).unwrap();
        assert!(idx.search("Ypsilon", 5).unwrap().is_empty());
        assert_eq!(idx.search("Bleibt", 5).unwrap().len(), 1);
    }

    #[test]
    fn update_path_with_other_spelling_does_not_duplicate() {
        let (_d, v) = vault();
        put(&v, "notizen/impuls.md", &note("Impulserhaltung", "x"));
        let mut idx = built(&v);

        // Case-only rename. On a case-insensitive file system the old spelling still
        // "exists" for stat; it must not become a second entry.
        fs::rename(
            v.root().join("notizen/impuls.md"),
            v.root().join("notizen/Impuls.md"),
        )
        .unwrap();
        idx.update_path(Path::new("notizen/impuls.md")).unwrap();
        idx.update_path(Path::new("notizen/Impuls.md")).unwrap();
        assert_eq!(
            paths(&idx.search("Impulserhaltung", 5).unwrap()),
            ["notizen/Impuls.md"]
        );

        // The same for a renamed folder.
        fs::rename(v.root().join("notizen"), v.root().join("Notizen")).unwrap();
        idx.update_path(Path::new("notizen")).unwrap();
        idx.update_path(Path::new("Notizen")).unwrap();
        assert_eq!(
            paths(&idx.search("Impulserhaltung", 5).unwrap()),
            ["Notizen/Impuls.md"]
        );
    }

    #[test]
    fn excerpt_is_centered_on_the_match_and_cuts_at_characters() {
        let (_d, v) = vault();
        let long = format!("{} Quarkonium {}", "äöü ".repeat(300), "ßß ".repeat(300));
        put(&v, "notizen/lang.md", &note("Lang", &long));
        let idx = built(&v);
        for q in ["Quarkonium", "Quarkonim"] {
            let hit = &idx.search(q, 5).unwrap()[0];
            assert!(hit.ausschnitt.contains("Quark"), "{q}: {}", hit.ausschnitt);
            assert!(hit.ausschnitt.starts_with('…') && hit.ausschnitt.ends_with('…'));
            assert!(hit.ausschnitt.chars().count() <= SNIPPET_CHARS + 2);
            assert!(!hit.ausschnitt.contains('\n'));
        }
        // No match position (title-only hit): the excerpt starts at the beginning of the text.
        put(
            &v,
            "notizen/kurz.md",
            &note("Zebrastreifen", "Anfang des Textes.\nZweite Zeile."),
        );
        let mut idx = idx;
        idx.refresh().unwrap();
        let hit = &idx.search("Zebrastreifen", 5).unwrap()[0];
        assert_eq!(hit.ausschnitt, "Anfang des Textes. Zweite Zeile.");
    }

    #[test]
    fn huge_limit_does_not_overflow() {
        let (_d, v) = vault();
        put(&v, "notizen/a.md", &note("Alpha", "Text"));
        let idx = built(&v);
        assert_eq!(idx.search("Alpha", usize::MAX).unwrap().len(), 1);
        assert_eq!(idx.search("al", usize::MAX).unwrap().len(), 1);
    }

    #[cfg(unix)]
    #[test]
    fn unreadable_subfolder_does_not_abort_the_scan() {
        use std::os::unix::fs::PermissionsExt;
        let (_d, v) = vault();
        put(&v, "notizen/ok.md", &note("Lesbar", "x"));
        put(&v, "gesperrt/x.md", &note("Gesperrt", "x"));
        let locked = v.root().join("gesperrt");
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o000)).unwrap();
        let readable_anyway = fs::read_dir(&locked).is_ok(); // running as root
        let mut idx = Index::open(&v).unwrap();
        let result = idx.rebuild();
        idx.refresh().unwrap();
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o755)).unwrap();
        let n = result.unwrap();
        assert_eq!(n, if readable_anyway { 2 } else { 1 });
    }

    #[cfg(unix)]
    #[test]
    fn symlinks_are_not_followed_by_scan_or_update() {
        let (_d, v) = vault();
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("fremd.md"), note("Fremd", "draussen")).unwrap();
        std::os::unix::fs::symlink(outside.path(), v.root().join("notizen/link")).unwrap();
        std::os::unix::fs::symlink(
            outside.path().join("fremd.md"),
            v.root().join("notizen/datei-link.md"),
        )
        .unwrap();
        let mut idx = Index::open(&v).unwrap();
        assert_eq!(idx.rebuild().unwrap(), 0);
        idx.update_path(Path::new("notizen/datei-link.md")).unwrap();
        idx.update_path(Path::new("notizen/link")).unwrap();
        idx.update_path(&v.root().join("notizen/link/fremd.md"))
            .unwrap();
        assert!(idx.search("Fremd", 5).unwrap().is_empty());
        assert_eq!(count(&idx), 0);
    }

    #[cfg(unix)]
    #[test]
    fn relative_vault_path_matches_absolute_update_path() {
        let (d, _v) = vault();
        // Reach the temp vault through a relative path without changing the working directory.
        let cwd = std::env::current_dir().unwrap();
        let ups = cwd
            .components()
            .filter(|c| matches!(c, Component::Normal(_)))
            .count();
        let mut rel = PathBuf::new();
        for _ in 0..ups {
            rel.push("..");
        }
        for c in d.path().components() {
            if let Component::Normal(n) = c {
                rel.push(n);
            }
        }
        let v = Vault::open(&rel).unwrap();
        let mut idx = Index::open(&v).unwrap();
        let abs = d.path().canonicalize().unwrap().join("notizen/r.md");
        fs::write(&abs, note("Relativ", "x")).unwrap();
        idx.update_path(&abs).unwrap();
        assert_eq!(paths(&idx.search("Relativ", 5).unwrap()), ["notizen/r.md"]);
        fs::remove_file(&abs).unwrap();
        idx.update_path(&abs).unwrap();
        assert!(idx.search("Relativ", 5).unwrap().is_empty());
    }

    #[test]
    fn verbatim_prefix_is_stripped() {
        assert_eq!(
            strip_verbatim(Path::new(r"\\?\C:\vault\a.md")),
            PathBuf::from(r"C:\vault\a.md")
        );
        assert_eq!(
            strip_verbatim(Path::new(r"\\?\UNC\srv\share")),
            PathBuf::from(r"\\srv\share")
        );
        assert_eq!(strip_verbatim(Path::new("/tmp/x")), PathBuf::from("/tmp/x"));
    }

    #[test]
    fn concurrent_open_replaces_stale_schema_without_racing() {
        let (_d, v) = vault();
        put(&v, "notizen/a.md", &note("Alpha", "Text"));
        drop(built(&v));
        {
            let conn = Connection::open(db_path(&v)).unwrap();
            conn.pragma_update(None, "user_version", 1).unwrap();
        }
        let handles: Vec<_> = (0..4)
            .map(|_| {
                let v = v.clone();
                std::thread::spawn(move || {
                    let mut idx = Index::open(&v).unwrap();
                    idx.refresh().unwrap();
                    idx.search("Alpha", 5).unwrap().len()
                })
            })
            .collect();
        for h in handles {
            assert_eq!(h.join().unwrap(), 1);
        }
    }

    #[test]
    fn update_path_indexes_pdf_text_file_under_lern() {
        let (_d, v) = vault();
        let mut idx = built(&v);
        std::fs::create_dir_all(v.path("quellen/dateien")).unwrap();
        std::fs::write(v.path("quellen/dateien/optik.pdf"), "x").unwrap();
        crate::pdftext::ablegen(
            &v,
            "optik.pdf",
            &[crate::quelltext::SeitenText {
                seite: 1,
                text: "Brewsterwinkel an Glas".into(),
            }],
        )
        .unwrap();
        let datei = std::fs::read_dir(v.root().join(PDF_TEXTE))
            .unwrap()
            .next()
            .unwrap()
            .unwrap()
            .path();
        idx.update_path(&datei).unwrap();
        assert_eq!(idx.search("Brewsterwinkel", 5).unwrap().len(), 1);
    }

    #[test]
    fn boards_rank_behind_real_content() {
        let (_d, v) = vault();
        for i in 0..35 {
            put(
                &v,
                &format!("bretter/b{i:02}/brett.md"),
                &format!("---\nid: b{i:02}\ntyp: brett\nschema: 1\ntitel: Interferenz\n---\n"),
            );
        }
        put(
            &v,
            "bretter/spezial/brett.md",
            "---\nid: spezial\ntyp: brett\nschema: 1\ntitel: Nurbrett\n---\n",
        );
        let langer_text = "Grundlagen der Wellenoptik und Überlagerung. ".repeat(20);
        put(
            &v,
            "faecher/f/themen/t.md",
            &format!(
                "---\nid: t1\ntyp: thema\nschema: 1\ntitel: Interferenz\n---\n{langer_text}\n"
            ),
        );
        put(
            &v,
            "faecher/f/lektionen/l.md",
            &format!(
                "---\nid: l1\ntyp: lektion\nschema: 1\ntitel: Beugung\n---\nInterferenz am Spalt. {langer_text}\n"
            ),
        );
        put(&v, "notizen/n.md", &note("Interferenz", &langer_text));
        put(
            &v,
            "notizen/ohne-kopf.md",
            &format!("# Interferenz\n\n{langer_text}\n"),
        );

        let idx = built(&v);
        let hits = idx.search("Interferenz", 10).unwrap();
        let top4: HashSet<&str> = hits[..4].iter().map(|h| h.pfad.as_str()).collect();
        assert_eq!(
            top4,
            HashSet::from([
                "faecher/f/themen/t.md",
                "faecher/f/lektionen/l.md",
                "notizen/n.md",
                "notizen/ohne-kopf.md",
            ]),
            "got: {:?}",
            paths(&hits)
        );
        assert!(hits[4..].iter().all(|h| h.typ.as_deref() == Some("brett")));

        // Title fallback (queries shorter than 3 chars) also keeps boards behind content.
        let kurz = idx.search("In", 10).unwrap();
        let kurz_top3: HashSet<&str> = kurz[..3].iter().map(|h| h.pfad.as_str()).collect();
        assert_eq!(
            kurz_top3,
            HashSet::from([
                "faecher/f/themen/t.md",
                "notizen/n.md",
                "notizen/ohne-kopf.md",
            ]),
            "got: {:?}",
            paths(&kurz)
        );

        // Boards remain searchable when nothing else matches.
        assert_eq!(
            paths(&idx.search("Nurbrett", 5).unwrap()),
            ["bretter/spezial/brett.md"]
        );
    }

    #[test]
    fn synthetic_150_file_vault_limits_skips_utf8_and_ranking() {
        let (_d, v) = vault();

        // 1) Exact title hit (highest priority).
        put(
            &v,
            "faecher/physik/themen/000-quantenmechanik.md",
            &note(
                "Quantenmechanik",
                "Grundlagen:\u{00A0}iℏ\u{2003}∂ψ/∂t\u{2009}=\u{00A0}Ĥψ\u{2003}mit\u{00A0}∫|ψ|²\u{2009}dx = 1.",
            ),
        );
        // 2) Exact text hit with multi-byte whitespace, umlauts and formula symbols deep in text.
        let utf8_body = format!(
            "{} Übergang:\u{00A0}∑ₙ\u{2003}∇²ψ\u{2009}≈\u{00A0}Quantenmechanik\u{2003}→\u{00A0}ℝ⊕ℂ {}",
            "äöüß\u{00A0}∫∂ℏ\u{2003}".repeat(40),
            "ÄÖÜ\u{2009}ψ∇\u{00A0}".repeat(40)
        );
        put(
            &v,
            "notizen/001-utf8-formeln.md",
            &note("Wellenfunktionen und Übergänge", &utf8_body),
        );
        // 3) Board with exact title (must still rank behind real content).
        put(
            &v,
            "bretter/002-brett/brett.md",
            "---\nid: b-qm\ntyp: brett\nschema: 1\ntitel: Quantenmechanik\n---\n",
        );
        // 4) Remaining 147 valid notes across subfolders -> 150 valid Markdown files total.
        for i in 3..150 {
            let folder = match i % 3 {
                0 => "notizen/serie-a",
                1 => "notizen/serie-b",
                _ => "faecher/physik/lektionen",
            };
            let title = if i < 25 {
                format!("Quantenmechanik Kapitel {i:03}")
            } else {
                format!("Notiz Nummer {i:03} über Überlagerung")
            };
            let body = if i < 40 {
                format!(
                    "Abschnitt {i}: Quantenmechanik mit Formel ∫\u{00A0}ψ_{i}(x)\u{2003}dx\u{2009}→\u{00A0}ℝ."
                )
            } else {
                format!("Allgemeine Übungsnotiz {i} zu Größe, Länge und Wärme (∂E/∂t ≈ 0).")
            };
            put(&v, &format!("{folder}/doc-{i:03}.md"), &note(&title, &body));
        }

        // Binary files: known binary extensions AND a binary file disguised as `.md`.
        fs::write(
            v.root().join("notizen/bild.png"),
            b"\x89PNG\r\n\x1a\n\x00\x00",
        )
        .unwrap();
        fs::write(v.root().join("notizen/archiv.zip"), b"PK\x03\x04\x00\x00").unwrap();
        fs::write(
            v.root().join("notizen/bin_getarnt.md"),
            b"# Geheimwort\n\x00\x01\x02binary payload Geheimwort",
        )
        .unwrap();

        // Oversized Markdown file (> MAX_INDEX_FILE_BYTES).
        let mut huge = b"---\ntitel: Riesendatei\n---\nRiesendatei ".to_vec();
        huge.resize(MAX_INDEX_FILE_BYTES as usize + 1024, b'x');
        fs::write(v.root().join("notizen/riesig.md"), &huge).unwrap();

        let mut idx = Index::open(&v).unwrap();
        assert_eq!(idx.rebuild().unwrap(), 150);

        // Skipped files never enter the index, neither via rebuild nor update_path.
        assert!(idx.search("Geheimwort", 10).unwrap().is_empty());
        assert!(idx.search("Riesendatei", 10).unwrap().is_empty());
        idx.update_path(Path::new("notizen/bin_getarnt.md"))
            .unwrap();
        idx.update_path(Path::new("notizen/riesig.md")).unwrap();
        assert_eq!(count(&idx), 150);

        // Hit limits on both FTS trigram search and short title fallback.
        assert!(idx.search("Quantenmechanik", 0).unwrap().is_empty());
        let top5 = idx.search("Quantenmechanik", 5).unwrap();
        assert_eq!(top5.len(), 5);
        assert_eq!(top5[0].pfad, "faecher/physik/themen/000-quantenmechanik.md");
        assert!(top5.iter().all(|h| h.typ.as_deref() != Some("brett")));

        let short5 = idx.search("Qu", 5).unwrap();
        assert_eq!(short5.len(), 5);
        assert!(short5.iter().all(|h| h.typ.as_deref() != Some("brett")));

        // UTF-8 safety: multi-byte whitespace, umlauts and math symbols in excerpts.
        let utf8_hits = idx.search("Übergang", 5).unwrap();
        assert_eq!(utf8_hits[0].pfad, "notizen/001-utf8-formeln.md");
        assert!(utf8_hits[0].ausschnitt.contains("Übergang"));
        assert!(utf8_hits[0].ausschnitt.chars().count() <= SNIPPET_CHARS + 2);

        // Refresh on unchanged 150-file vault stays stable.
        idx.refresh().unwrap();
        assert_eq!(count(&idx), 150);
    }

    #[test]
    fn scan_caps_depth_and_file_count() {
        let (_d, v) = vault();
        put(&v, "notizen/d0.md", "# Ebene 0\n");
        put(&v, "notizen/a/d1.md", "# Ebene 1\n");
        put(&v, "notizen/a/b/d2.md", "# Ebene 2\n");
        put(&v, "notizen/a/b/c/d3.md", "# Ebene 3\n");

        // Depth cap 2: root(0) -> notizen(1) -> a(2), so `a/b` (depth 3) is not entered.
        let shallow = scan_limited(v.root(), v.root(), 2, 100).unwrap();
        let shallow_paths: Vec<&str> = shallow.iter().map(|(p, _)| p.as_str()).collect();
        assert!(shallow_paths.contains(&"notizen/d0.md"));
        assert!(shallow_paths.contains(&"notizen/a/d1.md"));
        assert!(!shallow_paths.contains(&"notizen/a/b/d2.md"));
        assert!(!shallow_paths.contains(&"notizen/a/b/c/d3.md"));

        // File-count cap stops collection at the limit.
        let capped = scan_limited(v.root(), v.root(), MAX_SCAN_DEPTH, 2).unwrap();
        assert_eq!(capped.len(), 2);
    }

    #[cfg(unix)]
    #[test]
    fn symlink_loop_in_vault_does_not_hang_or_index() {
        let (_d, v) = vault();
        put(
            &v,
            "notizen/ok.md",
            &note("Schleifenfest", "Sicherer Text."),
        );
        fs::create_dir_all(v.root().join("notizen/a")).unwrap();
        fs::create_dir_all(v.root().join("notizen/b")).unwrap();
        // Direct self-loop and mutual A <-> B directory symlink cycle.
        std::os::unix::fs::symlink(v.root().join("notizen"), v.root().join("notizen/self_loop"))
            .unwrap();
        std::os::unix::fs::symlink(v.root().join("notizen/b"), v.root().join("notizen/a/to_b"))
            .unwrap();
        std::os::unix::fs::symlink(v.root().join("notizen/a"), v.root().join("notizen/b/to_a"))
            .unwrap();

        let mut idx = Index::open(&v).unwrap();
        assert_eq!(idx.rebuild().unwrap(), 1);
        idx.refresh().unwrap();
        assert_eq!(
            paths(&idx.search("Schleifenfest", 5).unwrap()),
            ["notizen/ok.md"]
        );
    }

    #[test]
    fn an_empty_vault_and_missing_folders_are_no_error() {
        let (_d, v) = vault();
        let mut idx = built(&v);
        for folder in crate::vault::FOLDERS {
            fs::remove_dir_all(v.root().join(folder)).unwrap();
        }
        assert_eq!(idx.rebuild().unwrap(), 0);
        idx.refresh().unwrap();
        idx.update_path(Path::new("")).unwrap();
        idx.update_path(Path::new("notizen")).unwrap();
        assert_eq!(count(&idx), 0);
        assert!(idx.search("Impuls", 5).unwrap().is_empty());
        assert!(idx.search("im", 5).unwrap().is_empty());
    }

    #[test]
    fn update_path_rereads_only_what_may_have_changed() {
        let (_d, v) = vault();
        put(&v, "notizen/a.md", &note("Alpha", "Text"));
        let datei = v.root().join("notizen/a.md");
        let setze_alter = |sekunden| {
            let zeit = std::time::SystemTime::now() - Duration::from_secs(sekunden);
            let f = fs::File::options().write(true).open(&datei).unwrap();
            f.set_modified(zeit).unwrap();
        };
        let marker = |idx: &Index| {
            idx.conn()
                .execute("UPDATE docs SET typ = 'marker'", [])
                .unwrap();
        };
        let typ = |idx: &Index| -> String {
            idx.conn()
                .query_row("SELECT typ FROM docs", [], |r| r.get(0))
                .unwrap()
        };
        setze_alter(3600);
        let mut idx = built(&v);
        marker(&idx);
        idx.update_path(Path::new("notizen/a.md")).unwrap();
        assert_eq!(typ(&idx), "marker", "same mtime and size: not read again");

        // Same size, other mtime.
        setze_alter(1800);
        idx.update_path(Path::new("notizen/a.md")).unwrap();
        assert_eq!(typ(&idx), "notiz");

        // Just written: a second write may share the mtime, so the stamp is not trusted.
        setze_alter(0);
        idx.refresh().unwrap();
        marker(&idx);
        idx.update_path(Path::new("notizen/a.md")).unwrap();
        assert_eq!(typ(&idx), "notiz");
    }

    #[test]
    fn folder_updates_leave_neighbours_with_similar_names_alone() {
        let (_d, v) = vault();
        // `-` and `.` sort before `/`, `0` right after it; `%` and `_` are no wildcards.
        let nachbarn = ["n/a_b-c/x.md", "n/a_b.c/x.md", "n/a_b0/x.md", "n/aXb/x.md"];
        for rel in nachbarn {
            put(&v, rel, &note("Nachbar", "x"));
        }
        put(&v, "n/a_b/x.md", &note("Ordner", "x"));
        put(&v, "n/a_b/ä/y.md", &note("Ordner", "y"));
        let mut idx = built(&v);
        assert_eq!(count(&idx), 6);

        fs::remove_dir_all(v.root().join("n/a_b/ä")).unwrap();
        idx.update_path(Path::new("n/a_b")).unwrap();
        assert_eq!(count(&idx), 5);
        fs::remove_dir_all(v.root().join("n/a_b")).unwrap();
        idx.update_path(Path::new("n/a_b")).unwrap();
        assert_eq!(count(&idx), 4);
        assert!(idx.search("Ordner", 5).unwrap().is_empty());
    }

    #[test]
    fn files_and_folders_gone_after_the_scan_are_skipped() {
        let (_d, v) = vault();
        put(&v, "notizen/a.md", &note("Alpha", "Text"));
        let files = scan(v.root(), v.root()).unwrap();
        fs::remove_dir_all(v.root().join("notizen")).unwrap();
        assert!(read_doc(v.root(), &files[0].0, &files[0].1).is_none());

        let mut out = Vec::new();
        let weg = v.root().join("notizen");
        walk(v.root(), &weg, 0, 4, 10, &mut out).unwrap();
        assert!(out.is_empty());
        // Only the vault itself must be readable: "no notes" would empty the index.
        assert!(walk(&weg, &weg, 0, 4, 10, &mut out).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn update_path_drops_broken_links_and_locked_folders() {
        use std::os::unix::fs::PermissionsExt;
        let (_d, v) = vault();
        put(&v, "notizen/a.md", &note("Alpha", "Text"));
        put(&v, "gesperrt/x.md", &note("Gesperrt", "x"));
        let mut idx = built(&v);

        let datei = v.root().join("notizen/a.md");
        fs::remove_file(&datei).unwrap();
        std::os::unix::fs::symlink(v.root().join("gibt-es-nicht.md"), &datei).unwrap();
        idx.update_path(Path::new("notizen/a.md")).unwrap();
        assert!(idx.search("Alpha", 5).unwrap().is_empty());

        let locked = v.root().join("gesperrt");
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o000)).unwrap();
        let readable_anyway = fs::read_dir(&locked).is_ok(); // running as root
        let result = idx.update_path(Path::new("gesperrt"));
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o755)).unwrap();
        result.unwrap();
        assert_eq!(count(&idx), i64::from(readable_anyway));
    }

    #[test]
    fn cortex_cache_is_derived_from_cortexe_md_and_rebuilds_cleanly() {
        let (_d, v) = vault();
        v.set_device("pc").unwrap();
        let drive = tempfile::tempdir().unwrap();
        fs::create_dir_all(drive.path().join("Elektrostatik")).unwrap();
        fs::write(drive.path().join("Elektrostatik/skript.pdf"), b"%PDF").unwrap();
        let dv = crate::dateien::einrichten(&v, drive.path()).unwrap().id;
        crate::dateien::einlesen(&v, dv).unwrap();
        let haupt = crate::Id::new();
        let zweit = crate::Id::new();
        let blatt = crate::Id::new();
        let loesung = crate::Id::new();
        let geheim = crate::Id::new();

        let mut loesung_zu = std::collections::BTreeMap::new();
        loesung_zu.insert(loesung, blatt);
        let c = crate::cortex::einrichten(
            &v,
            dv,
            "Elektrostatik",
            crate::cortex::Angaben {
                art: "fach".into(),
                hauptskriptum: Some(haupt),
                zweitskript: vec![zweit],
                loesung_zu,
                aufgespart: vec![geheim],
                form: Some("schriftlich".into()),
                dauer_min: Some(90),
                termin: Some("2027-01-25".into()),
                notenschluessel: Some(vec![87.5, 75.0, 62.5, 50.0]),
                hilfsmittel: vec!["cheatsheet".into(), "taschenrechner".into()],
                notation: vec![crate::cortex::NotationsEintrag {
                    symbol: "E".into(),
                    bedeutung: "elektrisches Feld".into(),
                    einheit: Some("V/m".into()),
                    standard_abweichung: None,
                    quelle: Some("skript.pdf".into()),
                }],
                entwurf: true,
                ..crate::cortex::Angaben::default()
            },
        )
        .unwrap();

        let idx = built(&v);
        let row = idx
            .cortex_cache_fuer_ordner("Elektrostatik")
            .unwrap()
            .unwrap();
        assert_eq!(row.id, c.id.to_string());
        assert_eq!(
            row.hauptskriptum.as_deref(),
            Some(haupt.to_string().as_str())
        );
        assert_eq!(row.zweitskript, vec![zweit.to_string()]);
        assert_eq!(
            row.loesung_zu.get(&loesung.to_string()),
            Some(&blatt.to_string())
        );
        assert_eq!(row.aufgespart, vec![geheim.to_string()]);
        assert_eq!(row.dauer_min, Some(90));
        assert_eq!(row.termin.as_deref(), Some("2027-01-25"));
        assert_eq!(row.notenschluessel, Some(vec![87.5, 75.0, 62.5, 50.0]));
        assert_eq!(row.hilfsmittel, vec!["cheatsheet", "taschenrechner"]);
        assert_eq!(row.notation.len(), 1);
        assert_eq!(row.notation[0].symbol, "E");
        assert!(row.entwurf);
        assert_eq!(idx.cortex_cache_alle().unwrap().len(), 1);

        // Deleting the SQLite cache and rebuilding recreates the exact same row from cortexe/*.md.
        drop(idx);
        remove_db_files(&v.root().join(LOCAL_DIR).join(DB_FILE));
        let mut idx2 = built(&v);
        assert_eq!(
            idx2.cortex_cache_fuer_ordner("Elektrostatik").unwrap(),
            Some(row)
        );

        // Deleting the markdown file removes the derived cache row on refresh.
        fs::remove_dir_all(v.path(crate::cortex::ORDNER)).unwrap();
        idx2.refresh().unwrap();
        assert!(idx2
            .cortex_cache_fuer_ordner("Elektrostatik")
            .unwrap()
            .is_none());

        // A DB with current user_version but missing `cortex_cache` is detected on open and rebuilt.
        drop(idx2);
        let db = v.root().join(LOCAL_DIR).join(DB_FILE);
        let conn = Connection::open(&db).unwrap();
        conn.execute_batch("DROP TABLE cortex_cache;").unwrap();
        drop(conn);
        let idx3 = Index::open(&v).unwrap();
        assert!(idx3.cortex_cache_alle().unwrap().is_empty());
    }

    #[test]
    fn remove_db_files_deletes_db_sidecars_and_invalidates_cache() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join(DB_FILE);
        let paths: Vec<PathBuf> = ["", "-journal", "-wal", "-shm"]
            .into_iter()
            .map(|suffix| {
                let mut name = db.as_os_str().to_os_string();
                name.push(suffix);
                PathBuf::from(name)
            })
            .collect();
        for p in &paths {
            fs::write(p, b"stale").unwrap();
            assert_eq!(crate::datei_cache::lies_bytes_pfad(p).unwrap(), b"stale");
            assert!(crate::datei_cache::global_enthaelt(p));
        }

        remove_db_files(&db);

        for p in &paths {
            assert!(!p.exists(), "expected {} to be removed", p.display());
            assert!(
                !crate::datei_cache::global_enthaelt(p),
                "expected cache entry for {} to be invalidated",
                p.display()
            );
        }

        // Calling again when none of the files exist is a no-op.
        remove_db_files(&db);
    }

    #[test]
    fn v6_schema_has_titel_and_id_indexes_and_rebuilds_from_v5_and_corrupt_db() {
        let (_d, v) = vault();
        put(&v, "notizen/a.md", &note("Alpha", "Text"));
        let idx = built(&v);
        let version: i64 = idx
            .conn()
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, 6);
        let has_index = |conn: &Connection, name: &str| -> bool {
            conn.query_row(
                "SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = ?1",
                [name],
                |_| Ok(()),
            )
            .optional()
            .unwrap()
            .is_some()
        };
        assert!(has_index(&idx.conn(), "idx_docs_titel"));
        assert!(has_index(&idx.conn(), "idx_docs_id"));
        drop(idx);

        // Downgrading user_version to 5 must trigger a clean rebuild to v6.
        {
            let conn = Connection::open(db_path(&v)).unwrap();
            conn.pragma_update(None, "user_version", 5).unwrap();
        }
        let mut idx = Index::open(&v).unwrap();
        assert_eq!(count(&idx), 0);
        let version: i64 = idx
            .conn()
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, 6);
        assert!(has_index(&idx.conn(), "idx_docs_titel"));
        assert!(has_index(&idx.conn(), "idx_docs_id"));
        idx.refresh().unwrap();
        assert_eq!(count(&idx), 1);

        // Flush into main DB file, then corrupt a B-tree page (SQLITE_CORRUPT, valid header).
        idx.conn()
            .query_row("PRAGMA journal_mode = DELETE", [], |r| {
                r.get::<_, String>(0)
            })
            .unwrap();
        let page_size: usize = idx
            .conn()
            .query_row("PRAGMA page_size", [], |r| r.get::<_, i64>(0))
            .unwrap() as usize;
        drop(idx);

        let mut bytes = fs::read(db_path(&v)).unwrap();
        assert!(bytes.len() >= page_size * 3);
        for b in &mut bytes[page_size..page_size * 3] {
            *b = 0xFF;
        }
        fs::write(db_path(&v), &bytes).unwrap();

        let mut rebuilt = Index::open(&v).unwrap();
        rebuilt.refresh().unwrap();
        assert_eq!(
            paths(&rebuilt.search("Alpha", 5).unwrap()),
            ["notizen/a.md"]
        );
    }

    #[test]
    fn refresh_unchanged_opens_zero_write_transactions() {
        let (_d, v) = vault();
        for i in 0..5 {
            put(
                &v,
                &format!("notizen/n{i}.md"),
                &note(&format!("Notiz {i}"), "Inhalt"),
            );
        }
        // Disguised binary `.md` file that `read_doc` skips must not force a write tx either.
        fs::write(v.root().join("notizen/bin.md"), b"# Bin\n\x00\x01payload").unwrap();
        let mut idx = built(&v);

        // Hold an active BEGIN IMMEDIATE write lock on a second connection.
        // If `refresh()` tried to open BEGIN IMMEDIATE, it would block and fail with SQLITE_BUSY.
        let blocker = Connection::open(db_path(&v)).unwrap();
        blocker.execute_batch("BEGIN IMMEDIATE").unwrap();

        let before = WRITE_TX_COUNT.get();
        idx.refresh().unwrap();
        assert_eq!(
            WRITE_TX_COUNT.get() - before,
            0,
            "unchanged refresh must open zero BEGIN IMMEDIATE transactions"
        );

        blocker.execute_batch("ROLLBACK").unwrap();
        drop(blocker);

        // Modifying, adding, and deleting files must open exactly one write tx and update search.
        put(&v, "notizen/neu.md", &note("Neuzugang", "Supraleitung"));
        put(&v, "notizen/n0.md", &note("Notiz 0", "Geaendert Fermigas"));
        fs::remove_file(v.root().join("notizen/n1.md")).unwrap();

        let before = WRITE_TX_COUNT.get();
        idx.refresh().unwrap();
        assert_eq!(WRITE_TX_COUNT.get() - before, 1);
        assert_eq!(
            paths(&idx.search("Supraleitung", 5).unwrap()),
            ["notizen/neu.md"]
        );
        assert_eq!(
            paths(&idx.search("Fermigas", 5).unwrap()),
            ["notizen/n0.md"]
        );
        assert!(
            !paths(&idx.search("Notiz", 10).unwrap()).contains(&"notizen/n1.md"),
            "deleted file must no longer appear in search results"
        );
    }

    #[test]
    fn open_and_search_meet_latency_targets_on_large_vault() {
        use std::time::Instant;

        let (_d, v) = vault();
        let filler =
            "Klassische Physik, Thermodynamik, Wärme, Länge und Übung mit ∫∂ℏψ. ".repeat(80);
        for i in 0..60 {
            let body = if i < 55 {
                format!("{filler}\nKapitel {i}: Quantenchromodynamik im Detail.\n{filler}")
            } else {
                format!("{filler}\nKapitel {i}: Allgemeine Notiz ohne Zielwort.")
            };
            let title = if i < 5 {
                format!("Quantenchromodynamik Band {i:02}")
            } else {
                format!("Skriptum Kapitel {i:02}")
            };
            put(&v, &format!("notizen/doc-{i:02}.md"), &note(&title, &body));
        }
        // Keep one reader open (like the app watcher) so WAL/SHM stay warm and we measure
        // `Index::open` itself rather than cold WAL teardown/recreation.
        let _warm = built(&v);

        // Strict targets (< 5 ms open, < 50 ms search) in release; generous headroom in debug
        // builds for slow CI runners and parallel test contention (still catches O(N) regressions).
        let open_budget = Duration::from_millis(if cfg!(debug_assertions) { 50 } else { 5 });
        let search_budget = Duration::from_millis(if cfg!(debug_assertions) { 150 } else { 50 });
        let window_budget = Duration::from_millis(if cfg!(debug_assertions) { 25 } else { 5 });

        // Open warm DB: O(1) probes (no PRAGMA quick_check / count(*)).
        let open_ms = (0..3)
            .map(|_| {
                let t = Instant::now();
                let _idx = Index::open(&v).unwrap();
                t.elapsed()
            })
            .min()
            .unwrap();
        assert!(
            open_ms < open_budget,
            "Index::open took {open_ms:?}, expected < {open_budget:?}"
        );
        let idx = Index::open(&v).unwrap();

        // Exact FTS search across 55 large candidates (best of 3 avoids scheduler jitter).
        let (hits, exact_ms) = (0..3)
            .map(|_| {
                let t = Instant::now();
                let res = idx.search("Quantenchromodynamik", 10).unwrap();
                (res, t.elapsed())
            })
            .min_by_key(|(_, d)| *d)
            .unwrap();
        assert_eq!(hits.len(), 10);
        assert!(hits[0].titel.starts_with("Quantenchromodynamik"));
        assert!(hits[5].ausschnitt.contains("Quantenchromodynamik"));
        assert!(hits[5].ausschnitt.chars().count() <= SNIPPET_CHARS + 2);
        assert!(
            exact_ms < search_budget,
            "exact search took {exact_ms:?}, expected < {search_budget:?}"
        );

        // Short title fallback ("Qu"): queries `docs` first.
        let (short_hits, short_ms) = (0..3)
            .map(|_| {
                let t = Instant::now();
                let res = idx.search("Qu", 10).unwrap();
                (res, t.elapsed())
            })
            .min_by_key(|(_, d)| *d)
            .unwrap();
        assert_eq!(short_hits.len(), 5);
        assert!(short_hits[0].ausschnitt.chars().count() <= SNIPPET_CHARS + 2);
        assert!(
            short_ms < search_budget,
            "short title fallback took {short_ms:?}, expected < {search_budget:?}"
        );

        // Typo/fuzzy search.
        let (fuzzy_hits, fuzzy_ms) = (0..3)
            .map(|_| {
                let t = Instant::now();
                let res = idx.search("Quantenchromodynmik", 10).unwrap();
                (res, t.elapsed())
            })
            .min_by_key(|(_, d)| *d)
            .unwrap();
        assert_eq!(fuzzy_hits.len(), 10);
        assert!(
            fuzzy_ms < search_budget,
            "fuzzy search took {fuzzy_ms:?}, expected < {search_budget:?}"
        );

        // Bounded UTF-8 window excerpt on a ~1 MiB multi-byte document (no full chars().collect()).
        let mut big = "äöüß ∫∂ℏ ".repeat(40_000);
        let target_byte = big.len();
        big.push_str("Quantenfeldtheorie ");
        big.push_str(&"ÄÖÜ ψ∇ ".repeat(40_000));
        let (win, win_ms) = (0..3)
            .map(|_| {
                let t = Instant::now();
                let res = excerpt_window(&big, target_byte);
                (res, t.elapsed())
            })
            .min_by_key(|(_, d)| *d)
            .unwrap();
        assert!(win.contains("Quantenfeldtheorie"), "{win}");
        assert!(win.starts_with('…') && win.ends_with('…'), "{win}");
        assert!(win.chars().count() <= SNIPPET_CHARS + 2);
        assert!(
            win_ms < window_budget,
            "excerpt_window on ~1 MiB doc took {win_ms:?}, expected < {window_budget:?}"
        );
    }

    #[test]
    fn plain_exact_with_better_bm25_beats_later_folded_exact_hit() {
        let (_d, v) = vault();
        // `laenge.md` has folded text `"laenge"` (`instr(s.text, "lange") == 0`), so it lands in
        // `unresolved`, while repeating `"Länge"` gives it a better FTS5 BM25 rank (`idx = 0`)
        // than `solange.md` (`idx = 1`, `instr(s.text, "lange") > 0`).
        put(
            &v,
            "notizen/laenge.md",
            &note(
                "Kette",
                "Länge der Kette, Länge der Feder, Länge des Pendels.",
            ),
        );
        put(
            &v,
            "notizen/solange.md",
            &note(
                "Pause",
                "Solange wir warten, lesen wir noch viele andere Absätze über Mechanik, Optik und Akustik im Lehrbuch.",
            ),
        );
        let idx = built(&v);

        let top1 = idx.search("Lange", 1).unwrap();
        assert_eq!(paths(&top1), ["notizen/laenge.md"]);
        assert!(
            top1[0].ausschnitt.contains("Länge"),
            "excerpt should highlight plain-umlaut match: {}",
            top1[0].ausschnitt
        );

        let top2 = idx.search("Lange", 2).unwrap();
        assert_eq!(paths(&top2), ["notizen/laenge.md", "notizen/solange.md"]);
    }

    #[test]
    fn deep_page_corruption_self_heals_on_read_and_write_paths() {
        let (_d, v) = vault();
        let target_id = "01JC8Z5Q6V3T9X0M2K4N7R8119";
        let filler = "Thermodynamik, Elektrodynamik und Quantenmechanik im Detail. ".repeat(10);
        // 120 notes with 26-char IDs and ~60-char titles ensure `docs`, `idx_docs_id`, and
        // `suche` each span multiple B-tree leaf pages (> 4 KiB each).
        for i in 0..120 {
            let id = format!("01JC8Z5Q6V3T9X0M2K4N7R8{i:03}");
            let title =
                format!("Ausfuehrliches Physik-Skriptum Kapitel {i:03} Grundlagen und Herleitung");
            let extra = if i == 119 {
                "Zielwort: Magnetohydrodynamik."
            } else {
                "Regulaerer Abschnitt mit Inhalt."
            };
            let content = format!(
                "---\nid: {id}\ntyp: notiz\nschema: 1\ntitel: {title}\n---\n{filler}\n{extra}\n"
            );
            put(&v, &format!("notizen/doc-{i:03}.md"), &content);
        }

        // Build and checkpoint the multi-page DB once, then reuse `clean` for each corruption case.
        let mut init = Index::open(&v).unwrap();
        assert_eq!(init.rebuild().unwrap(), 120);
        init.conn()
            .query_row("PRAGMA journal_mode = DELETE", [], |r| {
                r.get::<_, String>(0)
            })
            .unwrap();
        let page_size: usize = init
            .conn()
            .query_row("PRAGMA page_size", [], |r| r.get::<_, i64>(0))
            .unwrap() as usize;
        let page_count: usize = init
            .conn()
            .query_row("PRAGMA page_count", [], |r| r.get::<_, i64>(0))
            .unwrap() as usize;
        drop(init);
        assert!(page_count >= 20, "need multi-page DB, got {page_count}");
        let clean = fs::read(db_path(&v)).unwrap();

        // Finds a single non-root page whose corruption passes the O(1) `open_db` probes but
        // triggers `SQLITE_CORRUPT` on `probe` (proving runtime self-healing, not open-time).
        let corrupt_page_for =
            |label: &str, probe: &dyn Fn(&Connection) -> rusqlite::Result<()>| {
                let mut corrupt_bytes = None;
                for page in (1..page_count).rev() {
                    let mut bytes = clean.clone();
                    for b in &mut bytes[page * page_size..(page + 1) * page_size] {
                        *b = 0xFF;
                    }
                    remove_db_files(&db_path(&v));
                    fs::write(db_path(&v), &bytes).unwrap();
                    let Ok(raw) = Connection::open(db_path(&v)) else {
                        continue;
                    };
                    let o1_ok = raw
                        .query_row("SELECT mtime FROM docs LIMIT 1", [], |_| Ok(()))
                        .optional()
                        .is_ok()
                        && raw
                            .query_row("SELECT rowid FROM suche LIMIT 1", [], |_| Ok(()))
                            .optional()
                            .is_ok()
                        && raw
                            .query_row("SELECT id FROM cortex_cache LIMIT 1", [], |_| Ok(()))
                            .optional()
                            .is_ok();
                    if !o1_ok {
                        continue;
                    }
                    let probe_res = probe(&raw);
                    drop(raw);
                    if let Err(ref e) = probe_res {
                        if is_corrupt(e) {
                            corrupt_bytes = Some(bytes);
                            break;
                        }
                    }
                }
                let bytes = corrupt_bytes.unwrap_or_else(|| {
                    panic!("failed to find a deep page that passes open_db but corrupts `{label}`")
                });
                remove_db_files(&db_path(&v));
                fs::write(db_path(&v), &bytes).unwrap();
                // Confirm `open_db` itself accepts the corrupted file (O(1) probes pass).
                assert!(open_db(&db_path(&v)).is_ok());
                remove_db_files(&db_path(&v));
                fs::write(db_path(&v), &bytes).unwrap();
            };

        let drain = |c: &Connection, sql: &str| -> rusqlite::Result<()> {
            let mut stmt = c.prepare(sql)?;
            let mut rows = stmt.query([])?;
            while rows.next()?.is_some() {}
            Ok(())
        };

        // 1. Self-heal on `search` (read path) after O(1) `Index::open`.
        corrupt_page_for("search", &|c| {
            drain(
                c,
                "SELECT rowid FROM suche WHERE suche MATCH '\"mag\" OR \"agn\"'",
            )
        });
        let idx = Index::open(&v).unwrap();
        let hits = idx.search("Magnetohydrodynamik", 5).unwrap();
        assert_eq!(paths(&hits), ["notizen/doc-119.md"]);
        assert_eq!(
            idx.conn()
                .query_row("PRAGMA quick_check", [], |r| r.get::<_, String>(0))
                .unwrap(),
            "ok"
        );
        drop(idx);

        // 2. Self-heal on `refresh` (read-only scan of `docs`).
        corrupt_page_for("refresh", &|c| {
            drain(c, "SELECT pfad, mtime, groesse FROM docs")
        });
        let mut idx = Index::open(&v).unwrap();
        idx.refresh().unwrap();
        assert_eq!(
            paths(&idx.search("Magnetohydrodynamik", 5).unwrap()),
            ["notizen/doc-119.md"]
        );
        assert_eq!(
            idx.conn()
                .query_row("PRAGMA quick_check", [], |r| r.get::<_, String>(0))
                .unwrap(),
            "ok"
        );
        drop(idx);

        // 3. Self-heal on `rebuild`.
        corrupt_page_for("rebuild", &|c| {
            c.execute_batch("BEGIN")?;
            let res = c.execute("DELETE FROM suche", []);
            let _ = c.execute_batch("ROLLBACK");
            res.map(|_| ())
        });
        let mut idx = Index::open(&v).unwrap();
        assert_eq!(idx.rebuild().unwrap(), 120);
        assert_eq!(
            paths(&idx.search("Magnetohydrodynamik", 5).unwrap()),
            ["notizen/doc-119.md"]
        );
        assert_eq!(
            idx.conn()
                .query_row("PRAGMA quick_check", [], |r| r.get::<_, String>(0))
                .unwrap(),
            "ok"
        );
        drop(idx);

        // 4. Self-heal on `paths_of`.
        corrupt_page_for("paths_of", &|c| {
            let mut stmt = c.prepare("SELECT pfad FROM docs WHERE id = ?1")?;
            let mut rows = stmt.query([target_id])?;
            while rows.next()?.is_some() {}
            Ok(())
        });
        let idx = Index::open(&v).unwrap();
        assert_eq!(idx.paths_of(target_id).unwrap(), ["notizen/doc-119.md"]);
        assert_eq!(
            idx.conn()
                .query_row("PRAGMA quick_check", [], |r| r.get::<_, String>(0))
                .unwrap(),
            "ok"
        );
        drop(idx);

        // 5. SQLITE_BUSY must still report an error and never delete/replace the database.
        let mut idx = Index::open(&v).unwrap();
        let blocker = Connection::open(db_path(&v)).unwrap();
        blocker.execute_batch("BEGIN IMMEDIATE").unwrap();
        put(&v, "notizen/extra.md", &note("Extra", "Neu"));
        let busy_err = idx.refresh().unwrap_err();
        assert!(
            matches!(busy_err, Error::Index(_)),
            "expected Index busy error, got {busy_err:?}"
        );
        blocker.execute_batch("ROLLBACK").unwrap();
        drop(blocker);
        assert_eq!(
            idx.count().unwrap(),
            120,
            "busy error must not have wiped the existing database"
        );
    }
}
