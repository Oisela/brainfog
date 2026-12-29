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
const INDEX_VERSION: i64 = 7;
/// The texts of the PDFs, see `pdftext`.
const PDF_TEXTE: &str = ".lern/pdf-text";
/// The script preprocessing caches (TOC + formulas), see `skript_cache`.
const SKRIPT_CACHE: &str = ".lern/skript-cache";
const DB_FILE: &str = "index.sqlite";
/// Upper bound for OR terms; keeps pathological pasted text from building huge queries.
const MAX_TRIGRAMS: usize = 200;
/// Upper bound for word terms in `suche_wort` queries.
const MAX_WORD_TERMS: usize = 16;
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
/// Skip Markdown/JSON files larger than this (4 MiB) before reading them into memory.
const MAX_INDEX_FILE_BYTES: u64 = 4 * 1024 * 1024;
/// Per-line safety limit when streaming `.lern/pdf-text/*.jsonl` (no whole-file 4 MiB cap).
const MAX_PDF_LINE_BYTES: usize = 512 * 1024;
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
    /// PDF source path (e.g. `Optik/Skript.pdf`) for `pdf_seite`, `toc`, and `formel` hits.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub quelle: Option<String>,
    /// 1-based PDF page number for `pdf_seite`, `toc`, and `formel` hits.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seite: Option<u32>,
    /// Printed PDF page label (`/PageLabels`) if available.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    /// Subject ID (`fach`) from frontmatter or folder/Cortex mapping.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fach: Option<String>,
    /// Cortex folder name from frontmatter or folder/Cortex mapping.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cortex: Option<String>,
}

/// Context boosts and optional filters for [`Index::search_weighted`].
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SearchOptions {
    /// Boost hits matching this subject (`docs.fach`).
    pub fach: Option<String>,
    /// Boost hits matching this Cortex folder (`docs.cortex`).
    pub cortex: Option<String>,
    /// Boost hits from this primary PDF source (`docs.quelle`).
    pub hauptskriptum: Option<String>,
    /// Optional exact vault-relative path filter (`docs.pfad`).
    pub pfad: Option<String>,
    /// Optional whitelist of `docs.typ` values (empty = all types).
    pub typen: Vec<String>,
    /// Whole words only: no trigram fallback, whose full scan costs many times the word search.
    pub nur_woerter: bool,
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
        let files = scan_all(&self.root)?;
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
        let files = scan_all(&self.root)?;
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
        if is_hidden(&rel) && !ist_lern_cache_datei(&rel) && rel != PDF_TEXTE && rel != SKRIPT_CACHE
        {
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
            let mut verdeckt = VerdecktePdfs::neu(&self.root);
            match prepare_file(&self.root, &rel, &st, &mut verdeckt) {
                Some(prepared) => {
                    self.ensure_conn()?;
                    let res = {
                        let mut guard = self.conn.borrow_mut();
                        (|| -> rusqlite::Result<()> {
                            let conn = guard.as_mut().expect("connection ensured");
                            let mut zuordnung = if ist_lern_cache_datei(&rel) {
                                Zuordnung::laden(conn)?
                            } else {
                                Zuordnung::default()
                            };
                            let tx = write_tx(conn)?;
                            let (mut zuordnung_geaendert, mut sperre_geaendert) =
                                meta_status_exact(&tx, &rel)?;
                            if let PreparedFile::Markdown(ref doc) = prepared {
                                if doc.typ.as_deref() == Some("fach") || doc.cortex.is_some() {
                                    zuordnung_geaendert = true;
                                }
                                if doc.typ.as_deref() == Some("pruefung") || doc.cortex.is_some() {
                                    sperre_geaendert = true;
                                }
                            }
                            delete_exact(&tx, &rel)?;
                            insert_prepared(&tx, &rel, &st, prepared, &mut zuordnung)?;
                            if zuordnung_geaendert {
                                sync_cache_zuordnung(&tx)?;
                            }
                            if sperre_geaendert {
                                purge_verdeckte_cache_rows(&tx, &mut verdeckt)?;
                            }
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
            let (z1, _) = meta_status_exact(&tx, &rel)?;
            let z2 = zuordnung_below(&tx, &rel)?;
            delete_exact(&tx, &rel)?;
            delete_below(&tx, &rel)?;
            if z1 || z2 {
                sync_cache_zuordnung(&tx)?;
            }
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

    /// Typo-tolerant search over title and text, best hits first (backwards-compatible API:
    /// maps `pdf_seite` rows to `typ = "pdf"`, one hit per PDF file, excludes `toc`/`formel`).
    pub fn search(&self, query: &str, limit: usize) -> Result<Vec<Hit>> {
        self.search_at(query, limit, None)
    }

    /// The same search, optionally restricted to one exact vault-relative path.
    pub fn search_at(&self, query: &str, limit: usize, path: Option<&str>) -> Result<Vec<Hit>> {
        let limit = limit.min(MAX_LIMIT);
        if limit == 0 {
            return Ok(Vec::new());
        }
        let Some((and_expr, or_expr)) = word_query_expressions(query) else {
            return self.search_title_fallback(query, limit, path, None, false);
        };
        let needles = excerpt_needles(query);
        self.with_read(|conn| {
            let mut out = Vec::new();
            let mut seen_rowids = HashSet::new();
            let mut seen_pdf_paths = HashSet::new();

            for expr in [Some(and_expr.as_str()), or_expr.as_deref()]
                .into_iter()
                .flatten()
            {
                if out.len() >= limit {
                    break;
                }
                // Deduplicate `pdf_seite` rows per `pfad` in SQL before `LIMIT` so a
                // multi-page PDF can never crowd out notes or other PDFs.
                let fetch_cap = limit.saturating_add(out.len());
                let mut stmt = conn.prepare(
                    "WITH matched AS (
                         SELECT d.rowid, d.pfad, d.id, d.typ, d.titel, d.quelle, d.seite,
                                d.label, d.fach, d.cortex,
                                bm25(suche_wort, 10.0, 1.0) AS rang
                         FROM suche_wort JOIN docs d ON d.rowid = suche_wort.rowid
                         WHERE suche_wort MATCH ?1
                           AND (?3 IS NULL OR d.pfad = ?3)
                           AND COALESCE(d.typ, '') NOT IN ('toc', 'formel')
                     ),
                     dedup AS (
                         SELECT *, ROW_NUMBER() OVER (
                             PARTITION BY CASE WHEN typ = 'pdf_seite' THEN pfad ELSE CAST(rowid AS TEXT) END
                             ORDER BY rang, rowid
                         ) AS rn
                         FROM matched
                     )
                     SELECT rowid, pfad, id, typ, titel, quelle, seite, label, fach, cortex, rang
                     FROM dedup
                     WHERE rn = 1
                     ORDER BY (COALESCE(typ, '') = 'brett'), rang
                     LIMIT ?2",
                )?;
                let mut anzeige_stmt =
                    conn.prepare_cached("SELECT anzeige FROM suche WHERE rowid = ?1")?;
                let rows = stmt.query_map(params![expr, fetch_cap as i64, path], |r| {
                    Ok((
                        r.get::<_, i64>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, Option<String>>(2)?,
                        r.get::<_, Option<String>>(3)?,
                        r.get::<_, String>(4)?,
                        r.get::<_, Option<String>>(5)?,
                        r.get::<_, Option<i64>>(6)?,
                        r.get::<_, Option<String>>(7)?,
                        r.get::<_, Option<String>>(8)?,
                        r.get::<_, Option<String>>(9)?,
                        r.get::<_, f64>(10)?,
                    ))
                })?;
                for row in rows {
                    if out.len() >= limit {
                        break;
                    }
                    let (rowid, pfad, id, mut typ, titel, quelle, seite, label, fach, cortex, rang) =
                        row?;
                    if !seen_rowids.insert(rowid) {
                        continue;
                    }
                    if typ.as_deref() == Some("pdf_seite") {
                        if !seen_pdf_paths.insert(pfad.clone()) {
                            continue;
                        }
                        typ = Some("pdf".into());
                    }
                    let quelle = if typ.as_deref() == Some("fach") {
                        None
                    } else {
                        quelle
                    };
                    let anzeige: String = anzeige_stmt
                        .query_row([rowid], |r| r.get(0))
                        .optional()?
                        .unwrap_or_default();
                    out.push(Hit {
                        pfad,
                        id,
                        typ,
                        titel,
                        ausschnitt: excerpt(&anzeige, &needles),
                        rang,
                        quelle,
                        seite: seite.and_then(|s| u32::try_from(s).ok()),
                        label,
                        fach,
                        cortex,
                    });
                }
            }
            if out.len() < limit {
                let extra = trigram_search_conn(
                    conn,
                    query,
                    limit - out.len(),
                    path,
                    None,
                    false,
                    &seen_rowids,
                    &seen_pdf_paths,
                )?;
                out.extend(extra);
            }
            Ok(out)
        })
    }

    /// Read-only `< 2 ms` primary search over all v7 entries (`pdf_seite`, `toc`, `formel`,
    /// and Vault `.md`) via `unicode61` FTS5 + SQLite `snippet()`, falling back to trigram
    /// `suche` only when fewer than `limit` hits are found. Never requires `refresh()`.
    pub fn search_fast(&self, query: &str, limit: usize) -> Result<Vec<Hit>> {
        self.search_v7(query, limit, None)
    }

    /// Read-only context-weighted search (`hauptskriptum`, `fach`, `cortex`, optional `pfad`
    /// and `typen` filters) via `unicode61` FTS5 with trigram fallback. Never requires `refresh()`.
    pub fn search_weighted(
        &self,
        query: &str,
        limit: usize,
        opts: &SearchOptions,
    ) -> Result<Vec<Hit>> {
        self.search_v7(query, limit, Some(opts))
    }

    fn search_v7(
        &self,
        query: &str,
        limit: usize,
        opts: Option<&SearchOptions>,
    ) -> Result<Vec<Hit>> {
        let limit = limit.min(MAX_LIMIT);
        if limit == 0 {
            return Ok(Vec::new());
        }
        let path = opts.and_then(|o| o.pfad.as_deref());
        let Some((and_expr, or_expr)) = word_query_expressions(query) else {
            return self.search_title_fallback(query, limit, path, opts, true);
        };
        self.with_read(|conn| {
            let mut out = Vec::new();
            let mut seen_rowids = HashSet::new();
            let empty_pdf = HashSet::new();

            for expr in [Some(and_expr.as_str()), or_expr.as_deref()]
                .into_iter()
                .flatten()
            {
                if out.len() >= limit {
                    break;
                }
                let fetch_limit = limit + seen_rowids.len();
                let rows = query_word_v7_conn(conn, expr, fetch_limit, opts)?;
                for (rowid, hit) in rows {
                    if out.len() >= limit {
                        break;
                    }
                    if seen_rowids.insert(rowid) {
                        out.push(hit);
                    }
                }
            }
            if out.len() < limit && !opts.is_some_and(|o| o.nur_woerter) {
                let extra = trigram_search_conn(
                    conn,
                    query,
                    limit - out.len(),
                    path,
                    opts,
                    true,
                    &seen_rowids,
                    &empty_pdf,
                )?;
                out.extend(extra);
            }
            Ok(out)
        })
    }

    /// The stored text of a `pdf_seite`, `toc` or `formel` hit as the file spells it. The snippet of
    /// [`Index::search_fast`] is folded (`E` becomes `e`), which no formula survives.
    pub(crate) fn pdf_hit_text(&self, hit: &Hit) -> Result<Option<String>> {
        self.with_read(|conn| {
            conn.prepare_cached(
                "SELECT s.anzeige FROM docs d JOIN suche s ON s.rowid = d.rowid
                 WHERE d.quelle = ?1 AND d.seite = ?2 AND d.typ = ?3 AND d.titel = ?4 LIMIT 1",
            )?
            .query_row(params![hit.quelle, hit.seite, hit.typ, hit.titel], |r| {
                r.get(0)
            })
            .optional()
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

    /// Number of indexed entries.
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
        opts: Option<&SearchOptions>,
        v7_mode: bool,
    ) -> Result<Vec<Hit>> {
        let needle = fold(query.trim());
        if needle.is_empty() {
            return Ok(Vec::new());
        }
        // Query only `docs` (using `idx_docs_titel` or `idx_docs_pfad`), filter/cap
        // to `limit` in Rust, and load `substr(anzeige, 1, 161)` only for those `<= limit` hits.
        self.with_read(|conn| {
            let mut stmt = if path.is_some() {
                conn.prepare(
                    "SELECT rowid, pfad, id, typ, titel, quelle, seite, label, fach, cortex
                     FROM docs WHERE pfad = ?1",
                )?
            } else {
                conn.prepare(
                    "SELECT rowid, pfad, id, typ, titel, quelle, seite, label, fach, cortex
                     FROM docs ORDER BY titel",
                )?
            };
            let mut rows = if let Some(p) = path {
                stmt.query([p])?
            } else {
                stmt.query([])?
            };
            // Done in Rust because SQLite's LIKE only ignores case for ASCII, not for "Ä".
            let mut hits = Vec::new();
            let mut seen_pdf_paths = HashSet::new();
            let mut best_count = 0usize;
            while let Some(r) = rows.next()? {
                let rowid: i64 = r.get(0)?;
                let pfad: String = r.get(1)?;
                let id: Option<String> = r.get(2)?;
                let mut typ: Option<String> = r.get(3)?;
                let titel: String = r.get(4)?;
                let quelle: Option<String> = r.get(5)?;
                let seite: Option<i64> = r.get(6)?;
                let label: Option<String> = r.get(7)?;
                let fach: Option<String> = r.get(8)?;
                let cortex: Option<String> = r.get(9)?;
                if !v7_mode && matches!(typ.as_deref(), Some("toc" | "formel")) {
                    continue;
                }
                if let Some(o) = opts {
                    if !o.typen.is_empty()
                        && !typ
                            .as_deref()
                            .is_some_and(|t| o.typen.iter().any(|allowed| allowed == t))
                    {
                        continue;
                    }
                }
                let folded_titel = fold(&titel);
                if !folded_titel.contains(&needle) {
                    continue;
                }
                if !v7_mode && typ.as_deref() == Some("pdf_seite") {
                    if !seen_pdf_paths.insert(pfad.clone()) {
                        continue;
                    }
                    typ = Some("pdf".into());
                }
                let is_brett = typ.as_deref() == Some("brett");
                let starts = folded_titel.starts_with(&needle);
                let boost = opts.map_or(0.0, |o| {
                    context_boost(
                        o,
                        quelle.as_deref(),
                        fach.as_deref(),
                        cortex.as_deref(),
                        typ.as_deref(),
                    )
                });
                if !is_brett && starts && opts.is_none() {
                    best_count += 1;
                }
                hits.push((
                    is_brett, !starts, boost, rowid, pfad, id, typ, titel, quelle, seite, label,
                    fach, cortex,
                ));
                // Rows arrive ordered by `titel`, so once `limit` non-board prefix hits are
                // collected (without context weighting), no later row can outrank them.
                if best_count >= limit {
                    break;
                }
            }
            hits.sort_by(|a, b| {
                a.0.cmp(&b.0)
                    .then_with(|| a.1.cmp(&b.1))
                    .then_with(|| a.2.total_cmp(&b.2))
            });
            hits.truncate(limit);
            let mut preview_stmt =
                conn.prepare("SELECT substr(anzeige, 1, ?2) FROM suche WHERE rowid = ?1")?;
            let preview_len = (SNIPPET_CHARS + 1) as i64;
            let mut out = Vec::with_capacity(hits.len());
            for (_, _, boost, rowid, pfad, id, typ, titel, quelle, seite, label, fach, cortex) in
                hits
            {
                let preview: String = preview_stmt
                    .query_row(params![rowid, preview_len], |r| r.get(0))
                    .optional()?
                    .unwrap_or_default();
                let quelle = if typ.as_deref() == Some("fach") {
                    None
                } else {
                    quelle
                };
                out.push(Hit {
                    pfad,
                    id,
                    typ,
                    titel,
                    ausschnitt: excerpt(&preview, &[]),
                    rang: boost,
                    quelle,
                    seite: seite.and_then(|s| u32::try_from(s).ok()),
                    label,
                    fach,
                    cortex,
                });
            }
            Ok(out)
        })
    }

    /// Syncs the index with the files below `prefix` (`""` = whole vault).
    fn refresh_prefix(&mut self, prefix: &str) -> Result<()> {
        let on_disk = if prefix.is_empty() {
            scan_all(&self.root)?
        } else {
            scan(&self.root, &self.root.join(prefix))?
        };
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

/// Context boost (negative = better in BM25) for `search_weighted` and title fallback.
fn context_boost(
    opts: &SearchOptions,
    quelle: Option<&str>,
    fach: Option<&str>,
    cortex: Option<&str>,
    typ: Option<&str>,
) -> f64 {
    let mut delta = 0.0;
    if typ != Some("fach")
        && opts
            .hauptskriptum
            .as_deref()
            .is_some_and(|h| quelle == Some(h))
    {
        delta -= 5.0;
    }
    if opts.fach.as_deref().is_some_and(|f| fach == Some(f)) {
        delta -= 3.0;
    }
    if opts
        .cortex
        .as_deref()
        .is_some_and(|c| cortex.is_some_and(|dc| dc.eq_ignore_ascii_case(c)))
    {
        delta -= 3.0;
    }
    if matches!(typ, Some("toc" | "formel")) {
        delta -= 1.5;
    }
    delta
}

/// Builds `(and_expr, optional_or_expr)` for `suche_wort` (`unicode61`) from folded query words.
/// Returns `None` for queries shorter than 3 folded chars (handled by `search_title_fallback`).
fn word_query_expressions(query: &str) -> Option<(String, Option<String>)> {
    let words = query_words(query);
    if words.is_empty() {
        return None;
    }
    let mut seen_words = HashSet::new();
    let mut groups = Vec::new();
    for (ae, plain) in words {
        let ae_str: String = ae.iter().collect();
        if !seen_words.insert(ae_str.clone()) {
            continue;
        }
        let mut variants = Vec::new();
        let mut seen_v = HashSet::new();
        let mut push_v = |s: String| {
            if !s.is_empty() && seen_v.insert(s.clone()) {
                variants.push(format!("\"{}\"*", s.replace('"', "\"\"")));
            }
        };
        push_v(ae_str);
        // Plain-typed umlaut queries ("Warme", "Lange", "Schrodinger"): add single-vowel
        // expansions so they hit `suche_wort` on the < 2 ms fastpath instead of trigram.
        if ae == plain && plain.len() <= 18 {
            let mut expanded_count = 0usize;
            for (i, &c) in plain.iter().enumerate() {
                if matches!(c, 'a' | 'o' | 'u') && expanded_count < 4 {
                    let mut expanded = String::with_capacity(plain.len() + 1);
                    for &ch in &plain[..=i] {
                        expanded.push(ch);
                    }
                    expanded.push('e');
                    for &ch in &plain[i + 1..] {
                        expanded.push(ch);
                    }
                    push_v(expanded);
                    expanded_count += 1;
                }
            }
        }
        if variants.len() == 1 {
            groups.push(variants.pop().unwrap());
        } else {
            groups.push(format!("({})", variants.join(" OR ")));
        }
        if groups.len() >= MAX_WORD_TERMS {
            break;
        }
    }
    if groups.is_empty() {
        return None;
    }
    if groups.len() == 1 {
        Some((groups.pop().unwrap(), None))
    } else {
        let and_expr = groups.join(" AND ");
        let or_expr = groups.join(" OR ");
        Some((and_expr, Some(or_expr)))
    }
}

/// Executes the `< 2 ms` `suche_wort` (`unicode61`) primary query with SQLite `snippet()`.
fn query_word_v7_conn(
    conn: &Connection,
    expr: &str,
    limit: usize,
    opts: Option<&SearchOptions>,
) -> rusqlite::Result<Vec<(i64, Hit)>> {
    let mut sql = String::from(
        "SELECT d.rowid, d.pfad, d.id, d.typ, d.titel, d.quelle, d.seite, d.label,
                d.fach, d.cortex,
                COALESCE(
                    NULLIF(snippet(suche_wort, 1, '', '', '…', 24), ''),
                    snippet(suche_wort, 0, '', '', '…', 24)
                ), ",
    );
    let mut param_values: Vec<rusqlite::types::Value> = vec![
        rusqlite::types::Value::from(expr.to_string()),
        rusqlite::types::Value::from(limit as i64),
    ];
    if let Some(o) = opts {
        sql.push_str(
            "(bm25(suche_wort, 10.0, 1.0)
              - CASE WHEN ?3 IS NOT NULL AND d.quelle = ?3 AND COALESCE(d.typ, '') != 'fach' THEN 5.0 ELSE 0.0 END
              - CASE WHEN ?4 IS NOT NULL AND d.fach = ?4 THEN 3.0 ELSE 0.0 END
              - CASE WHEN ?5 IS NOT NULL AND lower(COALESCE(d.cortex, '')) = lower(?5) THEN 3.0 ELSE 0.0 END
              - CASE WHEN d.typ IN ('toc', 'formel') THEN 1.5 ELSE 0.0 END) AS rang ",
        );
        param_values.push(o.hauptskriptum.clone().into());
        param_values.push(o.fach.clone().into());
        param_values.push(o.cortex.clone().into());
    } else {
        sql.push_str("bm25(suche_wort, 10.0, 1.0) AS rang ");
    }
    sql.push_str(
        "FROM suche_wort JOIN docs d ON d.rowid = suche_wort.rowid
         WHERE suche_wort MATCH ?1",
    );
    if let Some(o) = opts {
        if let Some(p) = &o.pfad {
            let idx = param_values.len() + 1;
            sql.push_str(&format!(" AND d.pfad = ?{idx}"));
            param_values.push(p.clone().into());
        }
        if !o.typen.is_empty() {
            let placeholders: Vec<String> = o
                .typen
                .iter()
                .map(|t| {
                    let idx = param_values.len() + 1;
                    param_values.push(t.clone().into());
                    format!("?{idx}")
                })
                .collect();
            sql.push_str(&format!(" AND d.typ IN ({})", placeholders.join(", ")));
        }
    }
    sql.push_str(" ORDER BY (COALESCE(d.typ, '') = 'brett'), rang LIMIT ?2");

    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(rusqlite::params_from_iter(param_values), |r| {
        let rowid: i64 = r.get(0)?;
        let typ: Option<String> = r.get(3)?;
        let quelle: Option<String> = if typ.as_deref() == Some("fach") {
            None
        } else {
            r.get(5)?
        };
        let raw_snippet: String = r.get(10)?;
        let seite: Option<i64> = r.get(6)?;
        Ok((
            rowid,
            Hit {
                pfad: r.get(1)?,
                id: r.get(2)?,
                typ,
                titel: r.get(4)?,
                ausschnitt: tidy(&raw_snippet),
                rang: r.get(11)?,
                quelle,
                seite: seite.and_then(|s| u32::try_from(s).ok()),
                label: r.get(7)?,
                fach: r.get(8)?,
                cortex: r.get(9)?,
            },
        ))
    })?;
    rows.collect::<std::result::Result<Vec<_>, _>>()
}

/// Stage-2 trigram fallback over `suche`, called only when `suche_wort` returned `< limit` hits.
#[allow(clippy::too_many_arguments)]
fn trigram_search_conn(
    conn: &Connection,
    query: &str,
    limit: usize,
    path: Option<&str>,
    opts: Option<&SearchOptions>,
    v7_mode: bool,
    exclude_rowids: &HashSet<i64>,
    exclude_pdf_paths: &HashSet<String>,
) -> rusqlite::Result<Vec<Hit>> {
    if limit == 0 {
        return Ok(Vec::new());
    }
    let grams = query_trigrams(query);
    if grams.is_empty() {
        return Ok(Vec::new());
    }
    let fts = fts_expression(&grams);

    let candidates = limit.saturating_mul(5).max(MIN_CANDIDATES);
    let needle = fold(query.trim());
    let needle_plain = fold_plain(query.trim());
    let needles = excerpt_needles(query);
    let words = word_trigrams(query);

    let mut param_values: Vec<rusqlite::types::Value> = vec![
        fts.into(),
        (candidates as i64).into(),
        path.map(str::to_string).into(),
        needle.clone().into(),
    ];
    let mut filters = String::new();
    if !v7_mode {
        filters.push_str(" AND COALESCE(d.typ, '') NOT IN ('toc', 'formel')");
    }
    if !exclude_rowids.is_empty() {
        let mut ids: Vec<i64> = exclude_rowids.iter().copied().collect();
        ids.sort_unstable();
        let placeholders: Vec<String> = ids
            .into_iter()
            .map(|id| {
                let idx = param_values.len() + 1;
                param_values.push(id.into());
                format!("?{idx}")
            })
            .collect();
        filters.push_str(&format!(
            " AND d.rowid NOT IN ({})",
            placeholders.join(", ")
        ));
    }
    if !v7_mode && !exclude_pdf_paths.is_empty() {
        let mut paths: Vec<&str> = exclude_pdf_paths.iter().map(String::as_str).collect();
        paths.sort_unstable();
        let placeholders: Vec<String> = paths
            .into_iter()
            .map(|p| {
                let idx = param_values.len() + 1;
                param_values.push(p.to_string().into());
                format!("?{idx}")
            })
            .collect();
        filters.push_str(&format!(
            " AND NOT (d.typ = 'pdf_seite' AND d.pfad IN ({}))",
            placeholders.join(", ")
        ));
    }
    if let Some(o) = opts {
        if !o.typen.is_empty() {
            let placeholders: Vec<String> = o
                .typen
                .iter()
                .map(|t| {
                    let idx = param_values.len() + 1;
                    param_values.push(t.clone().into());
                    format!("?{idx}")
                })
                .collect();
            filters.push_str(&format!(" AND d.typ IN ({})", placeholders.join(", ")));
        }
    }
    // In backwards-compatible mode (`!v7_mode`), deduplicate `pdf_seite` rows per `pfad`
    // in SQL before `LIMIT ?2` so a large PDF never fills the candidate window alone.
    let sql = if v7_mode {
        format!(
            "WITH top AS MATERIALIZED (
                 SELECT d.rowid AS rid, d.pfad, d.id, d.typ, d.titel, d.quelle, d.seite, d.label,
                        d.fach, d.cortex, bm25(suche, 10.0, 1.0, 0.0) AS rang
                 FROM suche JOIN docs d ON d.rowid = suche.rowid
                 WHERE suche MATCH ?1 AND (?3 IS NULL OR d.pfad = ?3){filters}
                 ORDER BY (COALESCE(d.typ, '') = 'brett'), rang
                 LIMIT ?2
             )
             SELECT top.rid, top.pfad, top.id, top.typ, top.titel, top.quelle, top.seite, top.label,
                    top.fach, top.cortex,
                    instr(s.titel, ?4) > 0,
                    instr(s.text, ?4),
                    top.rang
             FROM top CROSS JOIN suche s ON s.rowid = top.rid"
        )
    } else {
        format!(
            "WITH matched AS (
                 SELECT d.rowid AS rid, d.pfad, d.id, d.typ, d.titel, d.quelle, d.seite, d.label,
                        d.fach, d.cortex, bm25(suche, 10.0, 1.0, 0.0) AS rang
                 FROM suche JOIN docs d ON d.rowid = suche.rowid
                 WHERE suche MATCH ?1 AND (?3 IS NULL OR d.pfad = ?3){filters}
             ),
             dedup AS (
                 SELECT *, ROW_NUMBER() OVER (
                     PARTITION BY CASE WHEN typ = 'pdf_seite' THEN pfad ELSE CAST(rid AS TEXT) END
                     ORDER BY rang, rid
                 ) AS rn
                 FROM matched
             ),
             top AS MATERIALIZED (
                 SELECT rid, pfad, id, typ, titel, quelle, seite, label, fach, cortex, rang
                 FROM dedup
                 WHERE rn = 1
                 ORDER BY (COALESCE(typ, '') = 'brett'), rang
                 LIMIT ?2
             )
             SELECT top.rid, top.pfad, top.id, top.typ, top.titel, top.quelle, top.seite, top.label,
                    top.fach, top.cortex,
                    instr(s.titel, ?4) > 0,
                    instr(s.text, ?4),
                    top.rang
             FROM top CROSS JOIN suche s ON s.rowid = top.rid"
        )
    };

    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(rusqlite::params_from_iter(param_values), |r| {
        Ok((
            r.get::<_, i64>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, Option<String>>(2)?,
            r.get::<_, Option<String>>(3)?,
            r.get::<_, String>(4)?,
            r.get::<_, Option<String>>(5)?,
            r.get::<_, Option<i64>>(6)?,
            r.get::<_, Option<String>>(7)?,
            r.get::<_, Option<String>>(8)?,
            r.get::<_, Option<String>>(9)?,
            r.get::<_, bool>(10)?,
            r.get::<_, i64>(11)?,
            r.get::<_, f64>(12)?,
        ))
    })?;
    let raw_candidates = rows.collect::<std::result::Result<Vec<_>, _>>()?;

    let mut anzeige_stmt = conn.prepare_cached("SELECT anzeige FROM suche WHERE rowid = ?1")?;
    let mut keyed = Vec::with_capacity(raw_candidates.len());
    let mut unresolved = Vec::new();
    let mut non_brett_class0 = 0usize;
    let mut non_brett_c1_idxs = Vec::new();
    let mut non_brett_class01 = 0usize;
    let mut non_brett_class2 = 0usize;
    let plain_can_upgrade = needle != needle_plain || needle_plain.contains(['a', 'o', 'u']);

    for (
        idx,
        (
            rowid,
            pfad,
            id,
            typ,
            titel,
            quelle,
            seite,
            label,
            fach,
            cortex,
            title_exact,
            text_pos,
            rang,
        ),
    ) in raw_candidates.into_iter().enumerate()
    {
        if exclude_rowids.contains(&rowid) {
            continue;
        }
        if !v7_mode && typ.as_deref() == Some("pdf_seite") && exclude_pdf_paths.contains(&pfad) {
            continue;
        }
        let is_brett = typ.as_deref() == Some("brett");
        let weighted_rang = rang
            + opts.map_or(0.0, |o| {
                context_boost(
                    o,
                    quelle.as_deref(),
                    fach.as_deref(),
                    cortex.as_deref(),
                    typ.as_deref(),
                )
            });
        if title_exact || fold_plain(&titel).contains(&needle_plain) {
            if !is_brett {
                non_brett_class0 += 1;
                non_brett_class01 += 1;
            }
            keyed.push((
                idx,
                0u8,
                rowid,
                pfad,
                id,
                typ,
                titel,
                quelle,
                seite,
                label,
                fach,
                cortex,
                text_pos,
                weighted_rang,
                None,
            ));
        } else if text_pos > 0 {
            if !is_brett {
                non_brett_c1_idxs.push(idx);
                non_brett_class01 += 1;
            }
            keyed.push((
                idx,
                1u8,
                rowid,
                pfad,
                id,
                typ,
                titel,
                quelle,
                seite,
                label,
                fach,
                cortex,
                text_pos,
                weighted_rang,
                None,
            ));
        } else {
            unresolved.push((
                idx,
                rowid,
                pfad,
                id,
                typ,
                titel,
                quelle,
                seite,
                label,
                fach,
                cortex,
                weighted_rang,
            ));
        }
    }

    if non_brett_class0 < limit {
        let rem_after_c0 = limit - non_brett_class0;
        let mut promoted_non_brett_c1 = 0usize;
        for (idx, rowid, pfad, id, typ, titel, quelle, seite, label, fach, cortex, weighted_rang) in
            unresolved
        {
            let is_brett = typ.as_deref() == Some("brett");
            if is_brett && non_brett_class01 + non_brett_class2 >= limit {
                break;
            }
            let need_class2 = non_brett_class01 + non_brett_class2 < limit;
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
                    quelle,
                    seite,
                    label,
                    fach,
                    cortex,
                    0,
                    weighted_rang,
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
                    quelle,
                    seite,
                    label,
                    fach,
                    cortex,
                    0,
                    weighted_rang,
                    Some(anzeige),
                ));
            }
        }
    }

    keyed.sort_by(|a, b| {
        (a.5.as_deref() == Some("brett"))
            .cmp(&(b.5.as_deref() == Some("brett")))
            .then_with(|| a.1.cmp(&b.1))
            .then_with(|| {
                if opts.is_some() {
                    a.13.total_cmp(&b.13)
                } else {
                    a.0.cmp(&b.0)
                }
            })
    });

    let mut seen_pdf = exclude_pdf_paths.clone();
    let mut out = Vec::with_capacity(limit.min(keyed.len()));
    for (
        _,
        _,
        rowid,
        pfad,
        id,
        mut typ,
        titel,
        quelle,
        seite,
        label,
        fach,
        cortex,
        text_pos,
        rang,
        cached_anzeige,
    ) in keyed
    {
        if out.len() >= limit {
            break;
        }
        if !v7_mode && typ.as_deref() == Some("pdf_seite") {
            if !seen_pdf.insert(pfad.clone()) {
                continue;
            }
            typ = Some("pdf".into());
        }
        let anzeige = match cached_anzeige {
            Some(text) => text,
            None => anzeige_stmt
                .query_row([rowid], |r| r.get(0))
                .optional()?
                .unwrap_or_default(),
        };
        let ausschnitt = if text_pos > 0 {
            let byte_pos = folded_char_to_byte(&anzeige, (text_pos - 1) as usize, true);
            excerpt_window(&anzeige, byte_pos, SNIPPET_CHARS)
        } else {
            excerpt(&anzeige, &needles)
        };
        let quelle = if typ.as_deref() == Some("fach") {
            None
        } else {
            quelle
        };
        out.push(Hit {
            pfad,
            id,
            typ,
            titel,
            ausschnitt,
            rang,
            quelle,
            seite: seite.and_then(|s| u32::try_from(s).ok()),
            label,
            fach,
            cortex,
        });
    }
    Ok(out)
}

/// Is `rel` indexed with exactly this mtime and size? O(1) lookup via `datei_stand`.
fn is_current_conn(conn: &Connection, rel: &str, st: &FileStat) -> rusqlite::Result<bool> {
    conn.prepare_cached(
        "SELECT 1 FROM datei_stand WHERE pfad = ?1 AND mtime = ?2 AND groesse = ?3",
    )?
    .exists(params![rel, st.mtime, st.size])
}

/// Clears all index tables and inserts all scanned files in one write transaction.
fn populate_fresh(
    conn: &mut Connection,
    root: &Path,
    files: &[(String, FileStat)],
) -> rusqlite::Result<usize> {
    let tx = write_tx(conn)?;
    tx.execute("DELETE FROM suche_wort", [])?;
    tx.execute("DELETE FROM suche", [])?;
    tx.execute("DELETE FROM docs", [])?;
    tx.execute("DELETE FROM datei_stand", [])?;
    tx.execute("DELETE FROM cortex_cache", [])?;
    let mut zuordnung = Zuordnung::default();
    let mut verdeckt = VerdecktePdfs::neu(root);
    let mut count = 0;
    for (rel, stat) in files {
        if let Some(prepared) = prepare_file(root, rel, stat, &mut verdeckt) {
            if insert_prepared(&tx, rel, stat, prepared, &mut zuordnung)? {
                count += 1;
            }
        }
    }
    tx.commit()?;
    Ok(count)
}

/// Compares `on_disk` against `datei_stand` read-only and opens `BEGIN IMMEDIATE` only if rows change.
fn refresh_prefix_conn(
    conn: &mut Connection,
    root: &Path,
    prefix: &str,
    on_disk: &[(String, FileStat)],
) -> rusqlite::Result<()> {
    let mut known: HashMap<String, (i64, i64)> = HashMap::new();
    {
        let mut stmt = conn.prepare(if prefix.is_empty() {
            "SELECT pfad, mtime, groesse FROM datei_stand WHERE ?1 = ''"
        } else {
            // The folder itself or anything below it, see `delete_below`.
            "SELECT pfad, mtime, groesse FROM datei_stand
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

    let mut verdeckt = VerdecktePdfs::neu(root);
    // Avoid opening `BEGIN IMMEDIATE` when nothing changed (or when the only new files
    // are skipped by `prepare_file`, such as disguised binary `.md` files).
    let first_write = if deleted.is_empty() {
        let mut found = None;
        for (rel, st) in changed.by_ref() {
            let prep = prepare_file(root, rel, st, &mut verdeckt);
            if known.contains_key(rel) || prep.is_some() {
                found = Some((rel, st, prep));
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

    let mut zuordnung = Zuordnung::laden(conn)?;
    let tx = write_tx(conn)?;
    let mut zuordnung_geaendert = false;
    let mut sperre_geaendert = false;
    for pfad in deleted {
        let (z, _) = meta_status_exact(&tx, pfad)?;
        zuordnung_geaendert |= z;
        delete_exact(&tx, pfad)?;
    }
    let mut apply_one = |rel: &str,
                         st: &FileStat,
                         prep: Option<PreparedFile>,
                         zuordnung: &mut Zuordnung|
     -> rusqlite::Result<()> {
        let (z, s) = meta_status_exact(&tx, rel)?;
        zuordnung_geaendert |= z;
        sperre_geaendert |= s;
        if let Some(PreparedFile::Markdown(ref doc)) = prep {
            if doc.typ.as_deref() == Some("fach") || doc.cortex.is_some() {
                zuordnung_geaendert = true;
            }
            if doc.typ.as_deref() == Some("pruefung") || doc.cortex.is_some() {
                sperre_geaendert = true;
            }
        }
        delete_exact(&tx, rel)?;
        if let Some(prep) = prep {
            insert_prepared(&tx, rel, st, prep, zuordnung)?;
        }
        Ok(())
    };
    if let Some((rel, st, prep)) = first_write {
        apply_one(rel, st, prep, &mut zuordnung)?;
    }
    for (rel, st) in changed {
        let prep = prepare_file(root, rel, st, &mut verdeckt);
        if !known.contains_key(rel) && prep.is_none() {
            continue;
        }
        apply_one(rel, st, prep, &mut zuordnung)?;
    }
    if zuordnung_geaendert {
        sync_cache_zuordnung(&tx)?;
    }
    if sperre_geaendert {
        purge_verdeckte_cache_rows(&tx, &mut verdeckt)?;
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
    conn.query_row("SELECT rowid FROM suche_wort LIMIT 1", [], |_| Ok(()))
        .optional()?;
    conn.query_row("SELECT mtime FROM datei_stand LIMIT 1", [], |_| Ok(()))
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
                 -- explicit rowid: VACUUM may renumber an implicit one and break the link to FTS
                 rowid   INTEGER PRIMARY KEY,
                 pfad    TEXT NOT NULL,
                 id      TEXT,
                 typ     TEXT,
                 titel   TEXT NOT NULL,
                 quelle  TEXT,
                 seite   INTEGER,
                 label   TEXT,
                 fach    TEXT,
                 cortex  TEXT,
                 mtime   INTEGER NOT NULL,
                 groesse INTEGER NOT NULL
             );
             CREATE INDEX idx_docs_pfad ON docs(pfad);
             CREATE INDEX idx_docs_titel ON docs(titel);
             CREATE INDEX idx_docs_id ON docs(id);
             CREATE INDEX idx_docs_quelle_seite ON docs(quelle, seite);
             CREATE TABLE datei_stand (
                 pfad    TEXT PRIMARY KEY,
                 mtime   INTEGER NOT NULL,
                 groesse INTEGER NOT NULL
             );
             -- rowid equals docs.rowid. Trigrams make every 3-letter fragment a token, so a typo
             -- only ruins the few trigrams around it. `titel` and `text` hold the text already run
             -- through fold() (ö becomes oe), exactly like the query, so no tokenizer folding is
             -- wanted. `anzeige` is the original text for excerpts and not searchable.
             CREATE VIRTUAL TABLE suche USING fts5(
                 titel, text, anzeige UNINDEXED, tokenize = 'trigram'
             );
             -- rowid equals docs.rowid. Folded word-level FTS5 for the < 2 ms primary path.
             CREATE VIRTUAL TABLE suche_wort USING fts5(
                 titel, text, tokenize = 'unicode61'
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
    quelle: Option<String>,
    seite: Option<u32>,
    label: Option<String>,
    fach: Option<String>,
    cortex_name: Option<String>,
    text: String,
    mtime: i64,
    size: i64,
    cortex: Option<CortexCacheEintrag>,
}

/// Folder/source -> `(fach, cortex)` lookup built from indexed `fach` docs and `cortex_cache`.
#[derive(Default)]
struct Zuordnung {
    cortexe: HashMap<String, String>,
    faecher_titel: HashMap<String, String>,
    /// Exact folded `hauptskriptum` paths containing `/` -> subject ID.
    faecher_quelle: HashMap<String, String>,
    /// Bare folded `hauptskriptum` filenames (no `/`): `Some(id)` if unique, `None` on collision.
    faecher_dateiname: HashMap<String, Option<String>>,
}

impl Zuordnung {
    fn laden(conn: &Connection) -> rusqlite::Result<Self> {
        let mut z = Zuordnung::default();
        {
            let mut stmt = conn.prepare("SELECT ordner FROM cortex_cache")?;
            let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
            for ordner in rows {
                let ordner = ordner?;
                z.cortexe.insert(fold(&ordner), ordner);
            }
        }
        {
            let mut stmt = conn.prepare(
                "SELECT id, titel, quelle FROM docs WHERE typ = 'fach' AND id IS NOT NULL",
            )?;
            let rows = stmt.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, Option<String>>(2)?,
                ))
            })?;
            for row in rows {
                let (id, titel, quelle) = row?;
                z.registriere_fach(&id, &titel, quelle.as_deref());
            }
        }
        Ok(z)
    }

    fn registriere_fach(&mut self, id: &str, titel: &str, hauptskriptum: Option<&str>) {
        let k = fold(titel.trim());
        if !k.is_empty() {
            self.faecher_titel.insert(k, id.to_string());
        }
        if let Some(q) = hauptskriptum.map(str::trim).filter(|s| !s.is_empty()) {
            if q.contains('/') {
                self.faecher_quelle.insert(fold(q), id.to_string());
            } else {
                self.faecher_dateiname
                    .entry(fold(q))
                    .and_modify(|existing| {
                        if existing.as_deref() != Some(id) {
                            *existing = None;
                        }
                    })
                    .or_insert_with(|| Some(id.to_string()));
            }
        }
    }

    fn registriere_doc(&mut self, doc: &Doc) {
        if let Some(c) = &doc.cortex {
            self.cortexe.insert(fold(&c.ordner), c.ordner.clone());
        }
        if doc.typ.as_deref() == Some("fach") {
            if let Some(id) = doc.id.as_deref() {
                self.registriere_fach(id, &doc.titel, doc.quelle.as_deref());
            }
        }
    }

    fn fuer_quelle(&self, quelle: &str) -> (Option<String>, Option<String>) {
        let ordner = quelle
            .split_once('/')
            .map(|(o, _)| o.trim())
            .filter(|s| !s.is_empty());
        let cortex = ordner.map(|o| {
            self.cortexe
                .get(&fold(o))
                .cloned()
                .unwrap_or_else(|| o.to_string())
        });
        let name = quelle.rsplit('/').next().unwrap_or(quelle);
        // Priority: exact path match -> folder name match -> unambiguous bare filename match.
        let fach = self
            .faecher_quelle
            .get(&fold(quelle))
            .or_else(|| ordner.and_then(|o| self.faecher_titel.get(&fold(o))))
            .or_else(|| {
                self.faecher_dateiname
                    .get(&fold(name))
                    .and_then(Option::as_ref)
            })
            .cloned();
        (fach, cortex)
    }
}

/// Lazily loads held-back exam/Cortex PDF names once per index operation when cache files are
/// touched. Caches load failures explicitly (`Some(None)`) so callers fail closed instead of
/// indexing or keeping held-back exam data.
struct VerdecktePdfs<'a> {
    root: &'a Path,
    cache: Option<Option<std::collections::BTreeSet<String>>>,
}

impl<'a> VerdecktePdfs<'a> {
    fn neu(root: &'a Path) -> Self {
        Self { root, cache: None }
    }

    /// Returns `None` when the blocklist could not be loaded (fail-closed).
    fn laden(&mut self) -> Option<&std::collections::BTreeSet<String>> {
        self.cache
            .get_or_insert_with(|| {
                Vault::open(self.root)
                    .ok()
                    .and_then(|v| crate::steuerung::zurueckgehaltene_pdfs(&v).ok())
            })
            .as_ref()
    }

    /// Returns `None` when the blocklist could not be loaded (fail-closed).
    fn ist_verdeckt(&mut self, quelle: &str) -> Option<bool> {
        Some(crate::steuerung::pdf_verdeckt(self.laden()?, quelle))
    }
}

/// Returns `(touches_zuordnung, touches_verdeckt_sources)` for an exact indexed path.
fn meta_status_exact(tx: &rusqlite::Transaction<'_>, pfad: &str) -> rusqlite::Result<(bool, bool)> {
    let is_cortex = tx
        .prepare_cached("SELECT 1 FROM cortex_cache WHERE pfad = ?1 LIMIT 1")?
        .exists([pfad])?;
    if is_cortex {
        return Ok((true, true));
    }
    let is_fach = tx
        .prepare_cached("SELECT 1 FROM docs WHERE pfad = ?1 AND typ = 'fach' LIMIT 1")?
        .exists([pfad])?;
    let is_pruefung = tx
        .prepare_cached("SELECT 1 FROM docs WHERE pfad = ?1 AND typ = 'pruefung' LIMIT 1")?
        .exists([pfad])?;
    Ok((is_fach, is_pruefung))
}

/// Returns `true` if any indexed subject or Cortex entry exists below `dir/`.
fn zuordnung_below(tx: &rusqlite::Transaction<'_>, dir: &str) -> rusqlite::Result<bool> {
    let has_cortex = tx
        .prepare_cached(
            "SELECT 1 FROM cortex_cache WHERE pfad > ?1 || '/' AND pfad < ?1 || '0' LIMIT 1",
        )?
        .exists([dir])?;
    if has_cortex {
        return Ok(true);
    }
    tx.prepare_cached(
        "SELECT 1 FROM docs
         WHERE pfad > ?1 || '/' AND pfad < ?1 || '0' AND typ = 'fach' LIMIT 1",
    )?
    .exists([dir])
}

/// Re-applies `fach` and `cortex` metadata to indexed PDF/TOC/formula rows inside the current
/// transaction without re-reading PDF or cache files from disk.
fn sync_cache_zuordnung(tx: &rusqlite::Transaction<'_>) -> rusqlite::Result<()> {
    let zuordnung = Zuordnung::laden(tx)?;
    let sources: Vec<String> = {
        let mut stmt = tx.prepare_cached(
            "SELECT DISTINCT quelle FROM docs
             WHERE typ IN ('pdf_seite', 'toc', 'formel') AND quelle IS NOT NULL",
        )?;
        let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };
    let mut update = tx.prepare_cached(
        "UPDATE docs SET fach = ?1, cortex = ?2
         WHERE quelle = ?3 AND typ IN ('pdf_seite', 'toc', 'formel')
           AND (fach IS NOT ?1 OR cortex IS NOT ?2)",
    )?;
    for quelle in sources {
        let (fach, cortex) = zuordnung.fuer_quelle(&quelle);
        update.execute(params![fach, cortex, quelle])?;
    }
    Ok(())
}

/// Removes already-indexed PDF/TOC/formula cache rows whose source is now held back by an
/// untouched exam or Cortex `aufgespart` rule (clearing `datei_stand` so unblocking re-indexes).
/// Fails closed if the blocklist cannot be loaded: drops all cached PDF/TOC/formula rows (and
/// their `datei_stand` entries) so held-back exams cannot stay indexed; the next `refresh()`
/// re-indexes allowed caches once the error is resolved.
fn purge_verdeckte_cache_rows(
    tx: &rusqlite::Transaction<'_>,
    verdeckt: &mut VerdecktePdfs<'_>,
) -> rusqlite::Result<()> {
    let entries: Vec<(String, String)> = {
        let mut stmt = tx.prepare_cached(
            "SELECT DISTINCT pfad, quelle FROM docs
             WHERE typ IN ('pdf_seite', 'toc', 'formel') AND quelle IS NOT NULL",
        )?;
        let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };
    if entries.is_empty() {
        return Ok(());
    }
    match verdeckt.laden() {
        Some(set) => {
            for (pfad, quelle) in entries {
                if crate::steuerung::pdf_verdeckt(set, &quelle) {
                    delete_exact(tx, &pfad)?;
                }
            }
        }
        None => {
            for (pfad, _) in entries {
                delete_exact(tx, &pfad)?;
            }
        }
    }
    Ok(())
}

fn insert_doc(tx: &rusqlite::Transaction<'_>, doc: &Doc) -> rusqlite::Result<()> {
    tx.prepare_cached(
        "INSERT INTO docs (pfad, id, typ, titel, quelle, seite, label, fach, cortex, mtime, groesse)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
    )?
    .execute(params![
        doc.pfad,
        doc.id,
        doc.typ,
        doc.titel,
        doc.quelle,
        doc.seite.map(i64::from),
        doc.label,
        doc.fach,
        doc.cortex_name,
        doc.mtime,
        doc.size
    ])?;
    let rowid = tx.last_insert_rowid();
    let folded_titel = fold(&doc.titel);
    let folded_text = fold(&doc.text);
    tx.prepare_cached("INSERT INTO suche (rowid, titel, text, anzeige) VALUES (?1, ?2, ?3, ?4)")?
        .execute(params![rowid, folded_titel, folded_text, doc.text])?;
    tx.prepare_cached("INSERT INTO suche_wort (rowid, titel, text) VALUES (?1, ?2, ?3)")?
        .execute(params![rowid, folded_titel, folded_text])?;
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

fn record_datei_stand(
    tx: &rusqlite::Transaction<'_>,
    pfad: &str,
    st: &FileStat,
) -> rusqlite::Result<()> {
    tx.prepare_cached(
        "INSERT OR REPLACE INTO datei_stand (pfad, mtime, groesse) VALUES (?1, ?2, ?3)",
    )?
    .execute(params![pfad, st.mtime, st.size])?;
    Ok(())
}

fn delete_exact(tx: &rusqlite::Transaction<'_>, pfad: &str) -> rusqlite::Result<()> {
    tx.prepare_cached(
        "DELETE FROM suche_wort WHERE rowid IN (SELECT rowid FROM docs WHERE pfad = ?1)",
    )?
    .execute([pfad])?;
    tx.prepare_cached("DELETE FROM suche WHERE rowid IN (SELECT rowid FROM docs WHERE pfad = ?1)")?
        .execute([pfad])?;
    tx.prepare_cached("DELETE FROM docs WHERE pfad = ?1")?
        .execute([pfad])?;
    tx.prepare_cached("DELETE FROM datei_stand WHERE pfad = ?1")?
        .execute([pfad])?;
    tx.prepare_cached("DELETE FROM cortex_cache WHERE pfad = ?1")?
        .execute([pfad])?;
    Ok(())
}

fn delete_below(tx: &rusqlite::Transaction<'_>, dir: &str) -> rusqlite::Result<()> {
    // A range uses the index on `pfad`, and '%' or '_' in folder names mean nothing special.
    // '0' is the character right after '/', so the range holds exactly what starts with `dir/`.
    tx.execute(
        "DELETE FROM suche_wort WHERE rowid IN
             (SELECT rowid FROM docs WHERE pfad > ?1 || '/' AND pfad < ?1 || '0')",
        [dir],
    )?;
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
        "DELETE FROM datei_stand WHERE pfad > ?1 || '/' AND pfad < ?1 || '0'",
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

/// `.lern/pdf-text/<name>.jsonl` (excluding dot-prefixed temp files).
fn ist_pdf_textdatei(rel: &str) -> bool {
    crate::pdftext::ist_textdatei(rel)
        && rel
            .rsplit('/')
            .next()
            .is_some_and(|name| !name.starts_with('.'))
}

/// `.lern/skript-cache/<name>.json` (excluding dot-prefixed temp files).
fn ist_skript_cache_datei(rel: &str) -> bool {
    rel.strip_prefix(".lern/skript-cache/").is_some_and(|name| {
        !name.contains('/') && !name.starts_with('.') && name.ends_with(".json")
    })
}

/// Cache files under `.lern/` that both the search index and file watcher actively index.
pub(crate) fn ist_lern_cache_datei(rel: &str) -> bool {
    ist_pdf_textdatei(rel) || ist_skript_cache_datei(rel)
}

/// Markdown file outside `.lern/`, `.git/`, any other hidden folder and the bin of deleted notes
/// (what was deleted must not turn up in a search), PDF texts, or script caches.
fn is_indexable(rel: &str) -> bool {
    ist_lern_cache_datei(rel) || is_markdown(rel)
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

/// Scans Vault Markdown files first (so `fach.md` and `cortexe/*.md` populate `Zuordnung`),
/// followed by `.lern/pdf-text/*.jsonl` and `.lern/skript-cache/*.json`.
fn scan_all(root: &Path) -> Result<Vec<(String, FileStat)>> {
    let mut files = scan(root, root)?;
    files.extend(scan(root, &root.join(PDF_TEXTE))?);
    files.extend(scan(root, &root.join(SKRIPT_CACHE))?);
    Ok(files)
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
                    // PDF JSONL files are streamed line-by-line (no 4 MiB whole-file cap).
                    let within_cap = ist_pdf_textdatei(&rel)
                        || (st.size >= 0 && (st.size as u64) <= MAX_INDEX_FILE_BYTES);
                    if st.size >= 0 && within_cap {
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

/// Reads one line into `buf` capped at `max_bytes`. Returns `Ok(None)` at EOF,
/// `Ok(Some(true))` when the line fit within `max_bytes`, or `Ok(Some(false))` after draining
/// an oversized line up to the next newline so subsequent lines stay aligned.
fn read_line_bounded(
    reader: &mut impl std::io::BufRead,
    buf: &mut Vec<u8>,
    max_bytes: usize,
) -> std::io::Result<Option<bool>> {
    buf.clear();
    let mut oversized = false;
    loop {
        let avail = reader.fill_buf()?;
        if avail.is_empty() {
            return if buf.is_empty() && !oversized {
                Ok(None)
            } else {
                Ok(Some(!oversized))
            };
        }
        if let Some(nl) = avail.iter().position(|&b| b == b'\n') {
            if !oversized {
                if buf.len() + nl <= max_bytes {
                    buf.extend_from_slice(&avail[..nl]);
                } else {
                    oversized = true;
                    buf.clear();
                }
            }
            reader.consume(nl + 1);
            return Ok(Some(!oversized));
        }
        let len = avail.len();
        if !oversized {
            if buf.len() + len <= max_bytes {
                buf.extend_from_slice(avail);
            } else {
                oversized = true;
                buf.clear();
            }
        }
        reader.consume(len);
    }
}

/// Strips raw ASCII control characters (except `\t`, `\n`, `\r`), matching `pdftext`.
fn bereinige_pdf_text(roh: &str) -> String {
    roh.chars()
        .filter(|&c| !matches!(c, '\u{0000}'..='\u{001f}') || matches!(c, '\t' | '\n' | '\r'))
        .collect()
}

fn open_pdf_jsonl(
    path: &Path,
) -> Option<(crate::pdftext::Kopf, std::io::BufReader<std::fs::File>)> {
    let file = std::fs::File::open(path).ok()?;
    let mut reader = std::io::BufReader::new(file);
    let mut buf = Vec::new();
    match read_line_bounded(&mut reader, &mut buf, MAX_PDF_LINE_BYTES).ok()? {
        Some(true) if !buf.contains(&0) => {
            let line = String::from_utf8_lossy(&buf);
            let kopf: crate::pdftext::Kopf =
                serde_json::from_str(line.strip_prefix('\u{FEFF}').unwrap_or(&line)).ok()?;
            Some((kopf, reader))
        }
        _ => None,
    }
}

fn read_skript_cache(path: &Path, expected_size: i64) -> Option<crate::skript_cache::SkriptCache> {
    let bytes = read_text_bytes(path, expected_size, MAX_INDEX_FILE_BYTES)?;
    let raw = String::from_utf8_lossy(&bytes);
    let cache: crate::skript_cache::SkriptCache = serde_json::from_str(&raw).ok()?;
    (cache.schema == crate::skript_cache::SCHEMA
        && crate::pdf::gueltige_quelle(&cache.quelle)
        && crate::skript_cache::gueltiger_stempel(&cache.stempel))
    .then_some(cache)
}

enum PreparedFile {
    Markdown(Box<Doc>),
    PdfJsonl(Box<(crate::pdftext::Kopf, std::io::BufReader<std::fs::File>)>),
    SkriptCache(crate::skript_cache::SkriptCache),
}

fn prepare_file(
    root: &Path,
    rel: &str,
    st: &FileStat,
    verdeckt: &mut VerdecktePdfs<'_>,
) -> Option<PreparedFile> {
    if ist_pdf_textdatei(rel) {
        let (kopf, reader) = open_pdf_jsonl(&root.join(rel))?;
        if verdeckt.ist_verdeckt(&kopf.quelle) != Some(false) {
            return None;
        }
        Some(PreparedFile::PdfJsonl(Box::new((kopf, reader))))
    } else if ist_skript_cache_datei(rel) {
        let cache = read_skript_cache(&root.join(rel), st.size)?;
        if verdeckt.ist_verdeckt(&cache.quelle) != Some(false) {
            return None;
        }
        Some(PreparedFile::SkriptCache(cache))
    } else {
        read_doc(root, rel, st).map(|d| PreparedFile::Markdown(Box::new(d)))
    }
}

fn insert_prepared(
    tx: &rusqlite::Transaction<'_>,
    rel: &str,
    st: &FileStat,
    prepared: PreparedFile,
    zuordnung: &mut Zuordnung,
) -> rusqlite::Result<bool> {
    match prepared {
        PreparedFile::Markdown(doc) => {
            zuordnung.registriere_doc(&doc);
            insert_doc(tx, &doc)?;
            record_datei_stand(tx, rel, st)?;
            Ok(true)
        }
        PreparedFile::PdfJsonl(pdf) => {
            let (kopf, mut reader) = *pdf;
            if stream_pdf_jsonl_reader(tx, rel, st, &kopf, &mut reader, zuordnung)? {
                record_datei_stand(tx, rel, st)?;
                Ok(true)
            } else {
                Ok(false)
            }
        }
        PreparedFile::SkriptCache(cache) => {
            insert_skript_cache(tx, rel, st, &cache, zuordnung)?;
            record_datei_stand(tx, rel, st)?;
            Ok(true)
        }
    }
}

/// Streams the page lines of `.lern/pdf-text/*.jsonl` after the header line (no 4 MiB whole-file
/// cap, only per-line cap) and inserts one `typ = 'pdf_seite'` row per non-empty page.
/// On mid-stream I/O errors, cleans up partial rows and returns `Ok(false)` so `datei_stand`
/// is not recorded and the next refresh retries the file.
fn stream_pdf_jsonl_reader(
    tx: &rusqlite::Transaction<'_>,
    rel: &str,
    st: &FileStat,
    kopf: &crate::pdftext::Kopf,
    reader: &mut impl std::io::BufRead,
    zuordnung: &Zuordnung,
) -> rusqlite::Result<bool> {
    let mut buf = Vec::with_capacity(4096);
    let (fach, cortex_name) = zuordnung.fuer_quelle(&kopf.quelle);
    loop {
        match read_line_bounded(reader, &mut buf, MAX_PDF_LINE_BYTES) {
            Ok(None) => return Ok(true),
            Err(_) => {
                delete_exact(tx, rel)?;
                return Ok(false);
            }
            Ok(Some(within_cap)) => {
                if !within_cap || buf.is_empty() {
                    continue;
                }
                let line = String::from_utf8_lossy(&buf);
                let Ok(s) = serde_json::from_str::<crate::quelltext::SeitenText>(&line) else {
                    continue;
                };
                if s.seite == 0 {
                    continue;
                }
                let sauber = bereinige_pdf_text(&s.text);
                let sauber = sauber.trim();
                if sauber.is_empty() {
                    continue;
                }
                let label = s
                    .seite
                    .checked_sub(1)
                    .and_then(|idx| kopf.labels.get(idx as usize))
                    .map(|l| l.trim())
                    .filter(|l| !l.is_empty())
                    .map(str::to_string);
                let doc = Doc {
                    pfad: rel.to_string(),
                    id: None,
                    typ: Some("pdf_seite".into()),
                    titel: kopf.titel.clone(),
                    quelle: Some(kopf.quelle.clone()),
                    seite: Some(s.seite),
                    label,
                    fach: fach.clone(),
                    cortex_name: cortex_name.clone(),
                    text: sauber.to_string(),
                    mtime: st.mtime,
                    size: st.size,
                    cortex: None,
                };
                insert_doc(tx, &doc)?;
            }
        }
    }
}

fn insert_skript_cache(
    tx: &rusqlite::Transaction<'_>,
    rel: &str,
    st: &FileStat,
    cache: &crate::skript_cache::SkriptCache,
    zuordnung: &Zuordnung,
) -> rusqlite::Result<()> {
    let (fach, cortex_name) = zuordnung.fuer_quelle(&cache.quelle);
    for kap in &cache.toc {
        let titel = kap.titel.trim();
        if titel.is_empty() {
            continue;
        }
        let text = if kap.von == kap.bis {
            format!("{titel} (S. {})", kap.von)
        } else {
            format!("{titel} (S. {}-{})", kap.von, kap.bis)
        };
        let doc = Doc {
            pfad: rel.to_string(),
            id: None,
            typ: Some("toc".into()),
            titel: titel.to_string(),
            quelle: Some(cache.quelle.clone()),
            seite: Some(kap.von),
            label: None,
            fach: fach.clone(),
            cortex_name: cortex_name.clone(),
            text,
            mtime: st.mtime,
            size: st.size,
            cortex: None,
        };
        insert_doc(tx, &doc)?;
    }
    for f in &cache.formeln {
        let art = match f.art {
            crate::skript_cache::FormelArt::Formel => "Formel",
            crate::skript_cache::FormelArt::Definition => "Definition",
            crate::skript_cache::FormelArt::Satz => "Satz",
        };
        let basis_titel = f.titel.trim();
        let kurz = f.kurz.as_deref().map(str::trim).filter(|s| !s.is_empty());
        if basis_titel.is_empty() && kurz.is_none() {
            continue;
        }
        let titel = match f.nummer.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            Some(nr) => format!("{art} {nr}: {basis_titel}"),
            None => format!("{art}: {basis_titel}"),
        };
        let text = match kurz {
            Some(k) => format!("{titel} — {k} (S. {})", f.seite),
            None => format!("{titel} (S. {})", f.seite),
        };
        let doc = Doc {
            pfad: rel.to_string(),
            id: None,
            typ: Some("formel".into()),
            titel,
            quelle: Some(cache.quelle.clone()),
            seite: Some(f.seite),
            label: None,
            fach: fach.clone(),
            cortex_name: cortex_name.clone(),
            text,
            mtime: st.mtime,
            size: st.size,
            cortex: None,
        };
        insert_doc(tx, &doc)?;
    }
    Ok(())
}

/// Extracts a subject ID from `faecher/<ULID>-<slug>/...` when frontmatter omits `fach`.
fn fach_aus_pfad(rel: &str) -> Option<String> {
    let rest = rel.strip_prefix("faecher/")?;
    let seg = rest.split('/').next()?;
    let prefix = seg.split('-').next()?;
    prefix.parse::<crate::Id>().ok().map(|id| id.to_string())
}

/// Reads one Markdown file for the index. Unreadable, binary or oversized files are skipped (`None`)
/// instead of failing the whole run; a file can vanish between scan and read.
fn read_doc(root: &Path, rel: &str, st: &FileStat) -> Option<Doc> {
    let bytes = read_text_bytes(&root.join(rel), st.size, MAX_INDEX_FILE_BYTES)?;
    // Lossy: one stray byte in a hand-edited file must not hide the file from search.
    let raw = String::from_utf8_lossy(&bytes);
    let (meta_title, id, typ, quelle, fach, cortex_name, body, cortex) =
        match frontmatter::parse(&raw) {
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
                let id = doc.get_str("id").map(str::to_string);
                let typ = doc.get_str("typ").map(str::to_string);
                let quelle = (typ.as_deref() == Some("fach"))
                    .then(|| {
                        doc.get_str("hauptskriptum")
                            .map(str::trim)
                            .filter(|s| !s.is_empty())
                            .map(str::to_string)
                    })
                    .flatten();
                let fach = doc
                    .get_str("fach")
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string)
                    .or_else(|| {
                        (typ.as_deref() == Some("fach"))
                            .then(|| id.clone())
                            .flatten()
                    })
                    .or_else(|| fach_aus_pfad(rel));
                let cortex_name = doc
                    .get_str("cortex")
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string)
                    .or_else(|| cortex.as_ref().map(|c| c.ordner.clone()));
                (
                    doc.get_str("titel").map(str::to_string),
                    id,
                    typ,
                    quelle,
                    fach,
                    cortex_name,
                    doc.body,
                    cortex,
                )
            }
            // Broken frontmatter: index the whole file as text, so it can still be found and fixed.
            Err(_) => (
                None,
                None,
                None,
                None,
                fach_aus_pfad(rel),
                None,
                raw.into_owned(),
                None,
            ),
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
        quelle,
        seite: None,
        label: None,
        fach,
        cortex_name,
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

/// [`excerpt`] of up to `max_chars` characters around the words of `query`, for
/// `pre_retrieval`: in the spelling of the file, unlike the snippet of [`Index::search_fast`].
pub(crate) fn excerpt_for(text: &str, query: &str, max_chars: usize) -> String {
    excerpt_of(text, &excerpt_needles(query), max_chars)
}

/// Slices a bounded UTF-8 window of `max_chars` characters around `match_byte` (with up to
/// `SNIPPET_LEAD` leading characters), without collecting the whole document into `Vec<char>`.
fn excerpt_window(text: &str, match_byte: usize, max_chars: usize) -> String {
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
    let (window, has_more) = match rest.char_indices().nth(max_chars) {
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
    excerpt_of(text, needles, SNIPPET_CHARS)
}

fn excerpt_of(text: &str, needles: &[String], max_chars: usize) -> String {
    if needles.is_empty() {
        return excerpt_window(text, 0, max_chars);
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
    excerpt_window(text, match_byte, max_chars)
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
    fn v7_schema_has_indexes_and_rebuilds_from_v6_and_corrupt_db() {
        let (_d, v) = vault();
        put(&v, "notizen/a.md", &note("Alpha", "Text"));
        let idx = built(&v);
        let version: i64 = idx
            .conn()
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, 7);
        let has_obj = |conn: &Connection, kind: &str, name: &str| -> bool {
            conn.query_row(
                "SELECT 1 FROM sqlite_master WHERE type = ?1 AND name = ?2",
                params![kind, name],
                |_| Ok(()),
            )
            .optional()
            .unwrap()
            .is_some()
        };
        assert!(has_obj(&idx.conn(), "index", "idx_docs_pfad"));
        assert!(has_obj(&idx.conn(), "index", "idx_docs_titel"));
        assert!(has_obj(&idx.conn(), "index", "idx_docs_id"));
        assert!(has_obj(&idx.conn(), "index", "idx_docs_quelle_seite"));
        assert!(has_obj(&idx.conn(), "table", "datei_stand"));
        assert!(has_obj(&idx.conn(), "table", "suche_wort"));
        drop(idx);

        // Downgrading user_version to 6 must trigger a clean rebuild to v7.
        {
            let conn = Connection::open(db_path(&v)).unwrap();
            conn.pragma_update(None, "user_version", 6).unwrap();
        }
        let mut idx = Index::open(&v).unwrap();
        assert_eq!(count(&idx), 0);
        let version: i64 = idx
            .conn()
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, 7);
        assert!(has_obj(&idx.conn(), "index", "idx_docs_pfad"));
        assert!(has_obj(&idx.conn(), "index", "idx_docs_quelle_seite"));
        assert!(has_obj(&idx.conn(), "table", "datei_stand"));
        assert!(has_obj(&idx.conn(), "table", "suche_wort"));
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
                let res = excerpt_window(&big, target_byte, SNIPPET_CHARS);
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
                            .query_row("SELECT rowid FROM suche_wort LIMIT 1", [], |_| Ok(()))
                            .optional()
                            .is_ok()
                        && raw
                            .query_row("SELECT mtime FROM datei_stand LIMIT 1", [], |_| Ok(()))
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

        // 2. Self-heal on `refresh` (read-only scan of `datei_stand`).
        corrupt_page_for("refresh", &|c| {
            drain(c, "SELECT pfad, mtime, groesse FROM datei_stand")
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

    #[test]
    fn v7_streams_over_4mib_pdf_jsonl_page_by_page_with_labels_and_metadata() {
        let (_d, v) = vault();
        let fach_id = "01M61H2CE45YKR6N0PCTWSMM3C";
        put(
            &v,
            &format!("faecher/{fach_id}-optik/fach.md"),
            &format!(
                "---\nid: {fach_id}\ntyp: fach\nschema: 1\ntitel: Optik\nhauptskriptum: Optik/Gross.pdf\n---\n"
            ),
        );
        put(
            &v,
            "cortexe/optik.md",
            "---\nid: 01M61H2CE45YKR6N0PCTWSMM3D\ntyp: cortex\nschema: 1\ndatei_vault: 01M61H2CE45YKR6N0PCTWSMM3E\nordner: Optik\nart: fach\n---\n",
        );

        let rel = ".lern/pdf-text/aabbccdd00112233445566778899aabb.jsonl";
        let pfad = v.root().join(rel);
        fs::create_dir_all(pfad.parent().unwrap()).unwrap();
        let seiten_anzahl = 480u32;
        let labels: Vec<String> = (1..=seiten_anzahl)
            .map(|s| if s == 1 { "iv".into() } else { format!("S{s}") })
            .collect();
        let kopf = crate::pdftext::Kopf {
            quelle: "Optik/Gross.pdf".into(),
            titel: "Grosses Optikskript".into(),
            stempel: "5000000-1700000000".into(),
            seiten: seiten_anzahl,
            labels,
        };
        let mut out = Vec::with_capacity(5 * 1024 * 1024);
        use std::io::Write;
        serde_json::to_writer(&mut out, &kopf).unwrap();
        out.push(b'\n');
        let fueller =
            "Elektromagnetische Wellen, Beugung am Doppelspalt und Polarisation. ".repeat(145);
        for s in 1..=seiten_anzahl {
            let marker = match s {
                1 => "AnfangsmarkerAlpha",
                240 => "MittenmarkerBeta",
                480 => "EndmarkerOmegaJenseits4MiB",
                _ => "Standardabsatz",
            };
            let zeile = crate::quelltext::SeitenText {
                seite: s,
                text: format!("Seite {s} {marker}. {fueller}"),
            };
            serde_json::to_writer(&mut out, &zeile).unwrap();
            out.push(b'\n');
        }
        // Oversized single page line (> MAX_PDF_LINE_BYTES) must be skipped without aborting.
        writeln!(
            &mut out,
            "{{\"seite\":481,\"text\":\"{}\"}}",
            "x".repeat(MAX_PDF_LINE_BYTES + 1024)
        )
        .unwrap();
        let nach_riesen = crate::quelltext::SeitenText {
            seite: 482,
            text: "SeiteNachUebergrosserZeileGefunden".into(),
        };
        serde_json::to_writer(&mut out, &nach_riesen).unwrap();
        out.push(b'\n');
        assert!(
            out.len() as u64 > MAX_INDEX_FILE_BYTES,
            "fixture must exceed 4 MiB, got {} bytes",
            out.len()
        );
        fs::write(&pfad, &out).unwrap();

        let mut idx = Index::open(&v).unwrap();
        assert_eq!(idx.rebuild().unwrap(), 3);

        // Read-only fastpath finds page 1, middle page, page 480 (past 4 MiB) and page 482.
        let h1 = idx.search_fast("AnfangsmarkerAlpha", 5).unwrap();
        assert_eq!(h1.len(), 1);
        assert_eq!(h1[0].typ.as_deref(), Some("pdf_seite"));
        assert_eq!(h1[0].quelle.as_deref(), Some("Optik/Gross.pdf"));
        assert_eq!(h1[0].seite, Some(1));
        assert_eq!(h1[0].label.as_deref(), Some("iv"));
        assert_eq!(h1[0].fach.as_deref(), Some(fach_id));
        assert_eq!(h1[0].cortex.as_deref(), Some("Optik"));

        let h480 = idx.search_fast("EndmarkerOmegaJenseits4MiB", 5).unwrap();
        assert_eq!(h480.len(), 1);
        assert_eq!(h480[0].typ.as_deref(), Some("pdf_seite"));
        assert_eq!(h480[0].seite, Some(480));
        assert_eq!(h480[0].label.as_deref(), Some("S480"));
        assert_eq!(h480[0].fach.as_deref(), Some(fach_id));
        assert_eq!(h480[0].cortex.as_deref(), Some("Optik"));

        let h482 = idx
            .search_fast("SeiteNachUebergrosserZeileGefunden", 5)
            .unwrap();
        assert_eq!(h482.len(), 1);
        assert_eq!(h482[0].seite, Some(482));

        // O(1) incremental skip via `datei_stand`: unchanged refresh opens 0 write transactions.
        let before = WRITE_TX_COUNT.get();
        idx.refresh().unwrap();
        assert_eq!(WRITE_TX_COUNT.get() - before, 0);

        // Deleting the JSONL removes every page row cleanly.
        fs::remove_file(&pfad).unwrap();
        idx.update_path(Path::new(rel)).unwrap();
        assert!(idx
            .search_fast("EndmarkerOmegaJenseits4MiB", 5)
            .unwrap()
            .is_empty());
        assert_eq!(count(&idx), 2);
    }

    #[test]
    fn v7_indexes_skript_cache_toc_and_formeln_and_search_weighted_boosts_context() {
        let (_d, v) = vault();
        let fach_optik = "01M61H2CE45YKR6N0PCTWSMM3C";
        let fach_mech = "01M61H2CE45YKR6N0PCTWSMM3F";
        put(
            &v,
            &format!("faecher/{fach_optik}-optik/fach.md"),
            &format!(
                "---\nid: {fach_optik}\ntyp: fach\nschema: 1\ntitel: Optik\nhauptskriptum: Optik/Skript.pdf\n---\n"
            ),
        );
        put(
            &v,
            &format!("faecher/{fach_mech}-mechanik/fach.md"),
            &format!("---\nid: {fach_mech}\ntyp: fach\nschema: 1\ntitel: Mechanik\n---\n"),
        );
        put(
            &v,
            "notizen/optik-notiz.md",
            &format!(
                "---\nid: 01JC8Z5Q6V3T9X0M2K4N7R8S1B\ntyp: notiz\nschema: 1\ntitel: Wellenausbreitung Notiz\nfach: {fach_optik}\ncortex: Optik\n---\nWellenausbreitung in Medien.\n"
            ),
        );
        put(
            &v,
            "notizen/mech-notiz.md",
            &format!(
                "---\nid: 01JC8Z5Q6V3T9X0M2K4N7R8S1C\ntyp: notiz\nschema: 1\ntitel: Wellenausbreitung Mechanik\nfach: {fach_mech}\ncortex: Mechanik\n---\nWellenausbreitung auf einer Saite.\n"
            ),
        );

        let cache_rel = ".lern/skript-cache/11223344556677889900aabbccddeeff.json";
        let cache_json = serde_json::json!({
            "schema": crate::skript_cache::SCHEMA,
            "quelle": "Optik/Skript.pdf",
            "stempel": "100-200",
            "seiten": 80,
            "toc": [
                {"titel": "Kapitel 4 Wellenausbreitung im Medium", "ebene": 1, "von": 32, "bis": 48},
                {"titel": "Kapitel 5 Holographie", "ebene": 1, "von": 49, "bis": 60}
            ],
            "toc_herkunft": "lesezeichen",
            "formeln": [
                {
                    "art": "formel",
                    "nummer": "4.2",
                    "titel": "Wellengleichung",
                    "seite": 35,
                    "kurz": "nabla^2 E = (1/c^2) d^2E/dt^2"
                },
                {
                    "art": "satz",
                    "nummer": "5.1",
                    "titel": "Babinetsches Prinzip",
                    "seite": 52,
                    "kurz": "Komplementaere Beugungsschirme"
                }
            ]
        });
        crate::atomic::write_json(&v.root().join(cache_rel), &cache_json).unwrap();

        let _built = built(&v);
        // Fresh read-only Index handle without calling `refresh()`.
        let reader = Index::open(&v).unwrap();

        let toc = reader.search_fast("Holographie", 5).unwrap();
        assert_eq!(toc.len(), 1);
        assert_eq!(toc[0].typ.as_deref(), Some("toc"));
        assert_eq!(toc[0].quelle.as_deref(), Some("Optik/Skript.pdf"));
        assert_eq!(toc[0].seite, Some(49));
        assert_eq!(toc[0].fach.as_deref(), Some(fach_optik));
        assert_eq!(toc[0].cortex.as_deref(), Some("Optik"));

        let formel = reader.search_fast("Babinetsches", 5).unwrap();
        assert_eq!(formel.len(), 1);
        assert_eq!(formel[0].typ.as_deref(), Some("formel"));
        assert_eq!(formel[0].quelle.as_deref(), Some("Optik/Skript.pdf"));
        assert_eq!(formel[0].seite, Some(52));
        assert_eq!(formel[0].fach.as_deref(), Some(fach_optik));
        assert_eq!(formel[0].cortex.as_deref(), Some("Optik"));

        // Weighted search boosts matching fach/cortex/hauptskriptum and filters by type.
        let boosted_optik = reader
            .search_weighted(
                "Wellenausbreitung",
                5,
                &SearchOptions {
                    fach: Some(fach_optik.into()),
                    cortex: Some("Optik".into()),
                    hauptskriptum: Some("Optik/Skript.pdf".into()),
                    ..SearchOptions::default()
                },
            )
            .unwrap();
        assert!(!boosted_optik.is_empty());
        assert_eq!(boosted_optik[0].typ.as_deref(), Some("toc"));
        assert_eq!(boosted_optik[0].quelle.as_deref(), Some("Optik/Skript.pdf"));

        let boosted_mech = reader
            .search_weighted(
                "Wellenausbreitung",
                5,
                &SearchOptions {
                    fach: Some(fach_mech.into()),
                    cortex: Some("Mechanik".into()),
                    typen: vec!["notiz".into()],
                    ..SearchOptions::default()
                },
            )
            .unwrap();
        assert_eq!(boosted_mech[0].pfad, "notizen/mech-notiz.md");
        assert_eq!(boosted_mech[0].fach.as_deref(), Some(fach_mech));
        assert_eq!(boosted_mech[0].cortex.as_deref(), Some("Mechanik"));

        // Typo fallback still works on `search_fast`.
        let typo = reader.search_fast("Holografie", 5).unwrap();
        assert!(!typo.is_empty());
        assert_eq!(typo[0].typ.as_deref(), Some("toc"));
    }

    #[test]
    fn v7_benchmark_1000_pdf_pages_200_notes_toc_formeln_under_10ms_debug() {
        use std::time::Instant;

        let (_d, v) = vault();
        let fach_id = "01M61H2CE45YKR6N0PCTWSMM3C";
        put(
            &v,
            &format!("faecher/{fach_id}-quanten/fach.md"),
            &format!(
                "---\nid: {fach_id}\ntyp: fach\nschema: 1\ntitel: Quantenphysik\nhauptskriptum: Quantenphysik/Skript.pdf\n---\n"
            ),
        );

        // 1,000 PDF pages in one > 4 MiB JSONL file (~4.5 MiB).
        let pdf_rel = ".lern/pdf-text/00112233445566778899aabbccddeeff.jsonl";
        let pdf_pfad = v.root().join(pdf_rel);
        fs::create_dir_all(pdf_pfad.parent().unwrap()).unwrap();
        let labels: Vec<String> = (1..=1000).map(|s| format!("P{s}")).collect();
        let kopf = crate::pdftext::Kopf {
            quelle: "Quantenphysik/Skript.pdf".into(),
            titel: "Skriptum Quantenphysik".into(),
            stempel: "4600000-1700000000".into(),
            seiten: 1000,
            labels,
        };
        let mut raw = Vec::with_capacity(5 * 1024 * 1024);
        serde_json::to_writer(&mut raw, &kopf).unwrap();
        raw.push(b'\n');
        let absatz = "Thermodynamik, Elektrodynamik, Mechanik, Wellenfunktion und Eigenwertproblem im Hilbertraum. ".repeat(48);
        for s in 1..=1000u32 {
            let extra = if s == 1000 {
                "LetzteTausendsteSeiteJenseitsVierMiB."
            } else if s == 999 {
                "EinzigartigeSeiteNeunNeunNeun."
            } else if s % 40 == 0 {
                "Quantenchromodynamik und Gittereichtheorie."
            } else {
                "Allgemeine Herleitung der Bewegungsgleichung."
            };
            let zeile = crate::quelltext::SeitenText {
                seite: s,
                text: format!("Abschnitt {s}: {extra} {absatz}"),
            };
            serde_json::to_writer(&mut raw, &zeile).unwrap();
            raw.push(b'\n');
        }
        assert!(
            raw.len() as u64 > MAX_INDEX_FILE_BYTES,
            "1000-page JSONL must exceed 4 MiB, got {} bytes",
            raw.len()
        );
        fs::write(&pdf_pfad, &raw).unwrap();

        // 200 notes, lessons, and exercises.
        for i in 0..200u32 {
            let (ordner, typ) = match i % 3 {
                0 => ("notizen", "notiz"),
                1 => (
                    "faecher/01M61H2CE45YKR6N0PCTWSMM3C-quanten/lektionen",
                    "lektion",
                ),
                _ => (
                    "faecher/01M61H2CE45YKR6N0PCTWSMM3C-quanten/uebungen",
                    "uebung",
                ),
            };
            let extra = if i < 15 {
                "Quantenchromodynamik Anwendung."
            } else {
                "Stoerungstheorie und Variationsprinzip."
            };
            put(
                &v,
                &format!("{ordner}/item-{i:03}.md"),
                &format!(
                    "---\nid: 01JC8Z5Q6V3T9X0M2K4N7R{i:04}\ntyp: {typ}\nschema: 1\ntitel: Eintrag {i:03} {typ}\nfach: {fach_id}\ncortex: Quantenphysik\n---\n{extra} Grundbegriffe der Physik.\n"
                ),
            );
        }

        // TOC and formula register in `.lern/skript-cache/`.
        let toc: Vec<_> = (1..=30u32)
            .map(|k| {
                serde_json::json!({
                    "titel": format!("Kapitel {k} Quantenchromodynamik Teil {k}"),
                    "ebene": 1,
                    "von": (k - 1) * 33 + 1,
                    "bis": (k * 33).min(1000),
                })
            })
            .collect();
        let formeln: Vec<_> = (1..=40u32)
            .map(|f| {
                serde_json::json!({
                    "art": if f % 2 == 0 { "satz" } else { "formel" },
                    "nummer": format!("{f}.1"),
                    "titel": format!("Erhaltungssatz Nummer {f}"),
                    "seite": f * 20,
                    "kurz": format!("H_{f} psi = E_{f} psi"),
                })
            })
            .collect();
        let cache_json = serde_json::json!({
            "schema": crate::skript_cache::SCHEMA,
            "quelle": "Quantenphysik/Skript.pdf",
            "stempel": "4600000-1700000000",
            "seiten": 1000,
            "toc": toc,
            "toc_herkunft": "lesezeichen",
            "formeln": formeln,
        });
        crate::atomic::write_json(
            &v.root()
                .join(".lern/skript-cache/00112233445566778899aabbccddeeff.json"),
            &cache_json,
        )
        .unwrap();

        let _warm = built(&v);
        let reader = Index::open(&v).unwrap();
        assert!(
            reader.count().unwrap() >= 1270,
            "expected >= 1270 indexed rows, got {}",
            reader.count().unwrap()
        );

        // Verify page 1000 (> 4 MiB into JSONL) is found with exact page and label.
        let p1000 = reader
            .search_fast("LetzteTausendsteSeiteJenseitsVierMiB", 5)
            .unwrap();
        assert_eq!(p1000.len(), 1);
        assert_eq!(p1000[0].typ.as_deref(), Some("pdf_seite"));
        assert_eq!(p1000[0].seite, Some(1000));
        assert_eq!(p1000[0].label.as_deref(), Some("P1000"));

        // Latency target: `search_fast` < 10 ms in Debug (< 2 ms in Release).
        let fast_budget = Duration::from_millis(if cfg!(debug_assertions) { 10 } else { 2 });
        let (hits, elapsed) = (0..5)
            .map(|_| {
                let t = Instant::now();
                let res = reader.search_fast("Quantenchromodynamik", 10).unwrap();
                (res, t.elapsed())
            })
            .min_by_key(|(_, d)| *d)
            .unwrap();
        assert_eq!(hits.len(), 10);
        assert!(
            elapsed < fast_budget,
            "search_fast on 1000 PDF pages + 200 notes + TOC/formeln took {elapsed:?}, expected < {fast_budget:?}"
        );

        let (weighted, w_elapsed) = (0..5)
            .map(|_| {
                let t = Instant::now();
                let res = reader
                    .search_weighted(
                        "Quantenchromodynamik",
                        10,
                        &SearchOptions {
                            fach: Some(fach_id.into()),
                            cortex: Some("Quantenphysik".into()),
                            hauptskriptum: Some("Quantenphysik/Skript.pdf".into()),
                            ..SearchOptions::default()
                        },
                    )
                    .unwrap();
                (res, t.elapsed())
            })
            .min_by_key(|(_, d)| *d)
            .unwrap();
        assert_eq!(weighted.len(), 10);
        assert_eq!(weighted[0].typ.as_deref(), Some("toc"));
        assert!(
            w_elapsed < fast_budget,
            "search_weighted took {w_elapsed:?}, expected < {fast_budget:?}"
        );

        // Typo fallback still finds hits on the large index.
        let typo = reader.search_fast("Quantenchromodynmik", 5).unwrap();
        assert!(!typo.is_empty());
    }

    #[test]
    fn v7_search_multipage_pdf_does_not_crowd_out_notes_or_starve_trigram() {
        let (_d, v) = vault();
        let pdf_rel = ".lern/pdf-text/fedcba9876543210fedcba9876543210.jsonl";
        let pdf_pfad = v.root().join(pdf_rel);
        fs::create_dir_all(pdf_pfad.parent().unwrap()).unwrap();
        let kopf = crate::pdftext::Kopf {
            quelle: "Quanten/Quantenmechanik.pdf".into(),
            titel: "Quantenmechanik Lehrbuch".into(),
            stempel: "1000-2000".into(),
            seiten: 140,
            labels: Vec::new(),
        };
        let mut raw = Vec::new();
        serde_json::to_writer(&mut raw, &kopf).unwrap();
        raw.push(b'\n');
        for s in 1..=140u32 {
            let zeile = crate::quelltext::SeitenText {
                seite: s,
                text: format!("Seite {s} behandelt Quantenmechanik und Operatoren."),
            };
            serde_json::to_writer(&mut raw, &zeile).unwrap();
            raw.push(b'\n');
        }
        fs::write(&pdf_pfad, &raw).unwrap();

        put(
            &v,
            "notizen/qm-notiz.md",
            &note("Uebersicht", "Zusammenfassung zur Quantenmechanik."),
        );
        put(
            &v,
            "notizen/qm-typo.md",
            &note("Skizze", "Eintrag ueber Quantenmechnik im Labor."),
        );

        let idx = built(&v);
        // Exact search must return both the single collapsed PDF hit AND the note (plus typo note).
        let hits = idx.search("Quantenmechanik", 5).unwrap();
        let p = paths(&hits);
        assert!(p.contains(&pdf_rel), "missing PDF hit: {p:?}");
        assert!(
            p.contains(&"notizen/qm-notiz.md"),
            "note was crowded out by multi-page PDF: {p:?}"
        );
        assert!(
            p.contains(&"notizen/qm-typo.md"),
            "trigram fallback note was crowded out by multi-page PDF: {p:?}"
        );
        assert_eq!(
            hits.iter().filter(|h| h.pfad == pdf_rel).count(),
            1,
            "legacy search() must collapse pdf_seite rows to one hit per PDF"
        );
        assert_eq!(
            hits.iter()
                .find(|h| h.pfad == pdf_rel)
                .unwrap()
                .typ
                .as_deref(),
            Some("pdf")
        );

        // Typo query hitting Stage-2 trigram directly must also return both PDF and notes.
        let typo_hits = idx.search("Quantenmechank", 5).unwrap();
        let tp = paths(&typo_hits);
        assert!(tp.contains(&pdf_rel), "missing PDF hit: {tp:?}");
        assert!(
            tp.contains(&"notizen/qm-notiz.md"),
            "note was crowded out in trigram fallback: {tp:?}"
        );
        assert_eq!(typo_hits.iter().filter(|h| h.pfad == pdf_rel).count(), 1);
    }

    #[test]
    fn v7_stream_pdf_jsonl_io_error_cleans_up_partial_rows_and_omits_datei_stand() {
        struct FailingReader {
            data: Vec<u8>,
            pos: usize,
        }
        impl std::io::Read for FailingReader {
            fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
                if self.pos < self.data.len() {
                    let n = (self.data.len() - self.pos).min(buf.len());
                    buf[..n].copy_from_slice(&self.data[self.pos..self.pos + n]);
                    self.pos += n;
                    Ok(n)
                } else {
                    Err(std::io::Error::new(
                        std::io::ErrorKind::Interrupted,
                        "simulated mid-stream I/O error",
                    ))
                }
            }
        }

        let (_d, v) = vault();
        let idx = Index::open(&v).unwrap();
        let rel = ".lern/pdf-text/1234567890abcdef1234567890abcdef.jsonl";
        let st = FileStat {
            mtime: 12345,
            size: 512,
        };
        let kopf = crate::pdftext::Kopf {
            quelle: "Optik/Failing.pdf".into(),
            titel: "Failing Skript".into(),
            stempel: "512-12345".into(),
            seiten: 10,
            labels: Vec::new(),
        };
        let pages = format!(
            "{}\n{}\n",
            serde_json::to_string(&crate::quelltext::SeitenText {
                seite: 1,
                text: "Seite eins Teilinhalt".into(),
            })
            .unwrap(),
            serde_json::to_string(&crate::quelltext::SeitenText {
                seite: 2,
                text: "Seite zwei Teilinhalt".into(),
            })
            .unwrap(),
        );
        let mut reader = std::io::BufReader::new(FailingReader {
            data: pages.into_bytes(),
            pos: 0,
        });

        let mut guard = idx.conn.borrow_mut();
        let conn = guard.as_mut().unwrap();
        let tx = write_tx(conn).unwrap();
        let zuordnung = Zuordnung::default();
        let ok = stream_pdf_jsonl_reader(&tx, rel, &st, &kopf, &mut reader, &zuordnung).unwrap();
        assert!(!ok, "mid-stream I/O error must report incomplete stream");
        tx.commit().unwrap();
        drop(guard);

        assert_eq!(idx.count().unwrap(), 0, "partial rows must be rolled back");
        assert!(
            !is_current_conn(&idx.conn(), rel, &st).unwrap(),
            "datei_stand must not mark failed PDF as indexed"
        );
    }

    #[test]
    fn v7_zuordnung_prefers_folder_and_avoids_bare_filename_collisions() {
        let mut z = Zuordnung::default();
        z.registriere_fach("F_MECH", "Mechanik", Some("Mechanik/Skript.pdf"));
        z.registriere_fach("F_OPTIK", "Optik", None);
        z.registriere_fach("F_EDYN", "Elektrodynamik", Some("Jackson.pdf"));
        z.registriere_fach("F_A", "FachA", Some("Buch.pdf"));
        z.registriere_fach("F_B", "FachB", Some("Buch.pdf"));

        // Exact path wins for Mechanik.
        assert_eq!(
            z.fuer_quelle("Mechanik/Skript.pdf"),
            (Some("F_MECH".into()), Some("Mechanik".into()))
        );
        // Folder match assigns Optik/Skript.pdf to Optik, NOT Mechanik.
        assert_eq!(
            z.fuer_quelle("Optik/Skript.pdf"),
            (Some("F_OPTIK".into()), Some("Optik".into()))
        );
        // Path-qualified hauptskriptum does not leak as a bare filename into unrelated folders.
        assert_eq!(
            z.fuer_quelle("Unbekannt/Skript.pdf"),
            (None, Some("Unbekannt".into()))
        );
        // Unique bare filename still resolves when folder doesn't match a subject title.
        assert_eq!(
            z.fuer_quelle("Vorlesung/Jackson.pdf"),
            (Some("F_EDYN".into()), Some("Vorlesung".into()))
        );
        // Colliding bare filename is treated as ambiguous (None), not last-writer-wins.
        assert_eq!(
            z.fuer_quelle("Unbekannt/Buch.pdf"),
            (None, Some("Unbekannt".into()))
        );
    }

    #[test]
    fn v7_incremental_fach_and_cortex_updates_sync_existing_pdf_and_cache_rows() {
        let (_d, v) = vault();
        let fach_id = "01M61H2CE45YKR6N0PCTWSMM3C";
        let pdf_rel = ".lern/pdf-text/0a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d.jsonl";
        let cache_rel = ".lern/skript-cache/0a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d.json";

        let pdf_pfad = v.root().join(pdf_rel);
        fs::create_dir_all(pdf_pfad.parent().unwrap()).unwrap();
        let kopf = crate::pdftext::Kopf {
            quelle: "Optik/Skript.pdf".into(),
            titel: "Optikskript".into(),
            stempel: "100-200".into(),
            seiten: 1,
            labels: Vec::new(),
        };
        let seite = crate::quelltext::SeitenText {
            seite: 1,
            text: "Interferometrie am Michelson-Aufbau.".into(),
        };
        fs::write(
            &pdf_pfad,
            format!(
                "{}\n{}\n",
                serde_json::to_string(&kopf).unwrap(),
                serde_json::to_string(&seite).unwrap()
            ),
        )
        .unwrap();

        let cache_json = serde_json::json!({
            "schema": crate::skript_cache::SCHEMA,
            "quelle": "Optik/Skript.pdf",
            "stempel": "100-200",
            "seiten": 1,
            "toc": [{"titel": "Interferometrie Kapitel", "ebene": 1, "von": 1, "bis": 1}],
            "toc_herkunft": "lesezeichen",
            "formeln": []
        });
        crate::atomic::write_json(&v.root().join(cache_rel), &cache_json).unwrap();

        // Indexed before fach.md or cortexe/optik.md exist.
        let mut idx = built(&v);
        let h_pdf = idx.search_fast("Michelson", 5).unwrap();
        assert_eq!(h_pdf.len(), 1);
        assert_eq!(h_pdf[0].fach, None);
        assert_eq!(h_pdf[0].cortex.as_deref(), Some("Optik"));

        // Creating fach.md and calling update_path syncs existing pdf_seite and toc rows.
        let fach_rel = format!("faecher/{fach_id}-optik/fach.md");
        put(
            &v,
            &fach_rel,
            &format!(
                "---\nid: {fach_id}\ntyp: fach\nschema: 1\ntitel: Optik\nhauptskriptum: Optik/Skript.pdf\n---\n"
            ),
        );
        idx.update_path(Path::new(&fach_rel)).unwrap();

        let h_pdf = idx.search_fast("Michelson", 5).unwrap();
        assert_eq!(h_pdf[0].fach.as_deref(), Some(fach_id));
        let h_toc = idx.search_fast("Interferometrie Kapitel", 5).unwrap();
        assert_eq!(h_toc[0].fach.as_deref(), Some(fach_id));
        // `fach` hit itself must not expose `quelle` (reserved for pdf_seite/toc/formel).
        let h_fach = idx.search_fast("Optik", 10).unwrap();
        assert_eq!(
            h_fach
                .iter()
                .find(|h| h.typ.as_deref() == Some("fach"))
                .and_then(|h| h.quelle.as_deref()),
            None
        );

        // Creating cortexe/optik.md with canonical casing updates `cortex` on existing rows.
        let cortex_rel = "cortexe/optik.md";
        put(
            &v,
            cortex_rel,
            "---\nid: 01M61H2CE45YKR6N0PCTWSMM3D\ntyp: cortex\nschema: 1\ndatei_vault: 01M61H2CE45YKR6N0PCTWSMM3E\nordner: OPTIK\nart: fach\n---\n",
        );
        idx.update_path(Path::new(cortex_rel)).unwrap();
        assert_eq!(
            idx.search_fast("Michelson", 5).unwrap()[0]
                .cortex
                .as_deref(),
            Some("OPTIK")
        );

        // Deleting fach.md via refresh() clears stale `fach` IDs without touching PDF files.
        fs::remove_file(v.root().join(&fach_rel)).unwrap();
        idx.refresh().unwrap();
        assert_eq!(idx.search_fast("Michelson", 5).unwrap()[0].fach, None);
        assert_eq!(
            idx.search_fast("Interferometrie Kapitel", 5).unwrap()[0].fach,
            None
        );
    }

    #[test]
    fn v7_skript_cache_validates_fields_and_excludes_held_back_exams() {
        let (_d, v) = vault();
        let fach_id = "01M61H2CE45YKR6N0PCTWSMM3C";
        put(
            &v,
            &format!("faecher/{fach_id}-optik/fach.md"),
            &format!("---\nid: {fach_id}\ntyp: fach\nschema: 1\ntitel: Optik\n---\n"),
        );

        // Invalid quelle and invalid stempel are rejected.
        let bad_quelle = serde_json::json!({
            "schema": crate::skript_cache::SCHEMA,
            "quelle": "../evil.pdf",
            "stempel": "100-200",
            "seiten": 5,
            "toc": [{"titel": "UngueltigeQuelleMarker", "ebene": 1, "von": 1, "bis": 5}],
            "toc_herkunft": "lesezeichen",
            "formeln": []
        });
        crate::atomic::write_json(
            &v.root()
                .join(".lern/skript-cache/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.json"),
            &bad_quelle,
        )
        .unwrap();
        let bad_stempel = serde_json::json!({
            "schema": crate::skript_cache::SCHEMA,
            "quelle": "Optik/Kaputt.pdf",
            "stempel": "kein-gueltiger-stempel",
            "seiten": 5,
            "toc": [{"titel": "UngueltigerStempelMarker", "ebene": 1, "von": 1, "bis": 5}],
            "toc_herkunft": "lesezeichen",
            "formeln": []
        });
        crate::atomic::write_json(
            &v.root()
                .join(".lern/skript-cache/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.json"),
            &bad_stempel,
        )
        .unwrap();

        // Valid cache for an exam PDF that is initially NOT held back.
        let exam_cache = serde_json::json!({
            "schema": crate::skript_cache::SCHEMA,
            "quelle": "Optik/Klausur2025.pdf",
            "stempel": "500-1700000000",
            "seiten": 8,
            "toc": [{"titel": "KapitelStrengGeheimAlpha", "ebene": 1, "von": 1, "bis": 4}],
            "toc_herkunft": "lesezeichen",
            "formeln": [
                {"art": "formel", "nummer": "1", "titel": "FormelVerborgenBeta", "seite": 2, "kurz": "a=b"}
            ]
        });
        crate::atomic::write_json(
            &v.root()
                .join(".lern/skript-cache/cccccccccccccccccccccccccccccccc.json"),
            &exam_cache,
        )
        .unwrap();

        let mut idx = built(&v);
        assert!(idx
            .search_fast("UngueltigeQuelleMarker", 5)
            .unwrap()
            .is_empty());
        assert!(idx
            .search_fast("UngueltigerStempelMarker", 5)
            .unwrap()
            .is_empty());
        assert_eq!(
            idx.search_fast("KapitelStrengGeheimAlpha", 5)
                .unwrap()
                .len(),
            1
        );

        // Now mark the exam as untouched (`unberuehrt: true`): update_path purges cached rows.
        let pruefung_rel = format!("faecher/{fach_id}-optik/pruefungen/klausur-2025.md");
        put(
            &v,
            &pruefung_rel,
            &format!(
                "---\nid: 01JC8Z5Q6V3T9X0M2K4N7R8S1A\ntyp: pruefung\nschema: 1\ntitel: Klausur 2025\nfach: {fach_id}\nart: pruefung\nunberuehrt: true\nlink: Klausur2025.pdf\n---\n"
            ),
        );
        idx.update_path(Path::new(&pruefung_rel)).unwrap();
        assert!(idx
            .search_fast("KapitelStrengGeheimAlpha", 5)
            .unwrap()
            .is_empty());
        assert!(idx
            .search_weighted("FormelVerborgenBeta", 5, &SearchOptions::default())
            .unwrap()
            .is_empty());

        // Rebuild keeps it excluded and unchanged refresh opens 0 write transactions.
        idx.rebuild().unwrap();
        assert!(idx
            .search_fast("KapitelStrengGeheimAlpha", 5)
            .unwrap()
            .is_empty());
        let before = WRITE_TX_COUNT.get();
        idx.refresh().unwrap();
        assert_eq!(WRITE_TX_COUNT.get() - before, 0);

        // Unblocking the exam (`unberuehrt: false`) lets the next refresh() re-index it.
        put(
            &v,
            &pruefung_rel,
            &format!(
                "---\nid: 01JC8Z5Q6V3T9X0M2K4N7R8S1A\ntyp: pruefung\nschema: 1\ntitel: Klausur 2025\nfach: {fach_id}\nart: pruefung\nunberuehrt: false\nlink: Klausur2025.pdf\n---\n"
            ),
        );
        idx.refresh().unwrap();
        assert_eq!(
            idx.search_fast("KapitelStrengGeheimAlpha", 5)
                .unwrap()
                .len(),
            1
        );
    }

    #[test]
    fn v7_verdeckte_pdfs_fails_closed_on_blocklist_error_and_recovers() {
        let (_d, v) = vault();
        let fach_id = "01M61H2CE45YKR6N0PCTWSMM3C";
        put(
            &v,
            &format!("faecher/{fach_id}-optik/fach.md"),
            &format!("---\nid: {fach_id}\ntyp: fach\nschema: 1\ntitel: Optik\n---\n"),
        );
        put(
            &v,
            "notizen/normal.md",
            "---\nid: 01JC8Z5Q6V3T9X0M2K4N7R8S99\ntyp: notiz\nschema: 1\ntitel: Normale Notiz\n---\nBrechungsindex bleibt sichtbar.\n",
        );

        let pruefung_rel = format!("faecher/{fach_id}-optik/pruefungen/klausur-2025.md");
        let pruefung_md = format!(
            "---\nid: 01JC8Z5Q6V3T9X0M2K4N7R8S1A\ntyp: pruefung\nschema: 1\ntitel: Klausur 2025\nfach: {fach_id}\nart: pruefung\nunberuehrt: true\nlink: Klausur2025.pdf\n---\n"
        );
        put(&v, &pruefung_rel, &pruefung_md);

        let exam_pdf_rel = ".lern/pdf-text/11111111111111111111111111111111.jsonl";
        let allowed_pdf_rel = ".lern/pdf-text/22222222222222222222222222222222.jsonl";
        let exam_cache_rel = ".lern/skript-cache/11111111111111111111111111111111.json";

        let write_pdf = |rel: &str, quelle: &str, text: &str| {
            let p = v.root().join(rel);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            let kopf = crate::pdftext::Kopf {
                quelle: quelle.into(),
                titel: quelle.into(),
                stempel: "100-200".into(),
                seiten: 1,
                labels: Vec::new(),
            };
            let seite = crate::quelltext::SeitenText {
                seite: 1,
                text: text.into(),
            };
            fs::write(
                &p,
                format!(
                    "{}\n{}\n",
                    serde_json::to_string(&kopf).unwrap(),
                    serde_json::to_string(&seite).unwrap()
                ),
            )
            .unwrap();
        };
        write_pdf(
            exam_pdf_rel,
            "Optik/Klausur2025.pdf",
            "StrengGeheimPdfOmega",
        );
        write_pdf(
            allowed_pdf_rel,
            "Optik/Skript.pdf",
            "ErlaubtesSkriptKapitelDelta",
        );
        let exam_cache = serde_json::json!({
            "schema": crate::skript_cache::SCHEMA,
            "quelle": "Optik/Klausur2025.pdf",
            "stempel": "100-200",
            "seiten": 1,
            "toc": [{"titel": "VerborgenKapitelSigma", "ebene": 1, "von": 1, "bis": 1}],
            "toc_herkunft": "lesezeichen",
            "formeln": []
        });
        crate::atomic::write_json(&v.root().join(exam_cache_rel), &exam_cache).unwrap();

        // Corrupt a review log entry (directory at a .jsonl path fails cross-platform on read)
        // so `steuerung::zurueckgehaltene_pdfs` returns Err.
        let broken_log = v.root().join("reviews/kaputt-2026-01.jsonl");
        fs::create_dir_all(&broken_log).unwrap();
        assert!(crate::steuerung::zurueckgehaltene_pdfs(&v).is_err());

        // 1. Indexing path fails closed: exam data is NOT indexed and `datei_stand` is NOT set,
        // while regular Markdown notes stay searchable.
        let mut idx = built(&v);
        assert_eq!(idx.search_fast("Brechungsindex", 5).unwrap().len(), 1);
        assert!(idx.search("StrengGeheimPdfOmega", 5).unwrap().is_empty());
        assert!(idx
            .search_fast("StrengGeheimPdfOmega", 5)
            .unwrap()
            .is_empty());
        assert!(idx
            .search_weighted("VerborgenKapitelSigma", 5, &SearchOptions::default())
            .unwrap()
            .is_empty());
        assert!(idx
            .search_fast("ErlaubtesSkriptKapitelDelta", 5)
            .unwrap()
            .is_empty());
        let stand_count: i64 = idx
            .conn()
            .query_row(
                "SELECT COUNT(*) FROM datei_stand WHERE pfad IN (?1, ?2, ?3)",
                params![exam_pdf_rel, allowed_pdf_rel, exam_cache_rel],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(stand_count, 0);

        // Unchanged refresh while still broken opens 0 write transactions and never leaks.
        let before = WRITE_TX_COUNT.get();
        idx.refresh().unwrap();
        assert_eq!(WRITE_TX_COUNT.get() - before, 0);

        // Fixing the log error lets refresh() index the allowed PDF while keeping the exam blocked.
        fs::remove_dir(&broken_log).unwrap();
        assert!(crate::steuerung::zurueckgehaltene_pdfs(&v).is_ok());
        idx.refresh().unwrap();
        assert_eq!(
            idx.search_fast("ErlaubtesSkriptKapitelDelta", 5)
                .unwrap()
                .len(),
            1
        );
        assert!(idx.search("StrengGeheimPdfOmega", 5).unwrap().is_empty());
        assert!(idx
            .search_fast("VerborgenKapitelSigma", 5)
            .unwrap()
            .is_empty());

        // 2. Purge path fails closed: if an exam PDF was already indexed before being marked
        // untouched and the blocklist fails during update_path, cached PDF/TOC rows are purged
        // immediately (clearing datei_stand) and allowed PDFs recover on the next healthy refresh.
        fs::remove_file(v.root().join(&pruefung_rel)).unwrap();
        idx.refresh().unwrap();
        assert_eq!(idx.search_fast("StrengGeheimPdfOmega", 5).unwrap().len(), 1);
        assert_eq!(
            idx.search_fast("VerborgenKapitelSigma", 5).unwrap().len(),
            1
        );

        fs::create_dir_all(&broken_log).unwrap();
        put(&v, &pruefung_rel, &pruefung_md);
        idx.update_path(Path::new(&pruefung_rel)).unwrap();
        assert!(idx
            .search_fast("StrengGeheimPdfOmega", 5)
            .unwrap()
            .is_empty());
        assert!(idx
            .search_fast("VerborgenKapitelSigma", 5)
            .unwrap()
            .is_empty());

        fs::remove_dir(&broken_log).unwrap();
        idx.refresh().unwrap();
        assert_eq!(
            idx.search_fast("ErlaubtesSkriptKapitelDelta", 5)
                .unwrap()
                .len(),
            1
        );
        assert!(idx
            .search_fast("StrengGeheimPdfOmega", 5)
            .unwrap()
            .is_empty());
        assert!(idx
            .search_fast("VerborgenKapitelSigma", 5)
            .unwrap()
            .is_empty());
    }
}
