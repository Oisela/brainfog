//! File watcher that keeps the search index in step with the vault.
//!
//! Editors, sync tools and our own atomic writes produce bursts of events in an order that
//! differs per platform (temp file, rename, delete and re-create, ...). So the watcher does
//! not try to interpret the sequence. It only collects the *paths* that were touched, waits
//! until things have been quiet for a moment and then looks at what is on disk now.
//! Whatever the final state is, that is what the index gets.

use std::collections::BTreeSet;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use notify::event::EventKind;
use notify::{Config, Event, RecommendedWatcher, RecursiveMode, Watcher as _};

use crate::error::Error;
use crate::index::{strip_verbatim, Index};
use crate::{Result, Vault};

/// Extensions of editor scratch files. Real notes are `.md`, nothing else is indexed anyway;
/// the list only keeps these out of the callback noise.
const JUNK_EXTENSIONS: [&str; 7] = ["tmp", "swp", "swx", "swo", "bak", "part", "crdownload"];

/// A failed update (e.g. the index is busy because `lern index neu` runs) is retried as a
/// full refresh; without this the change would be missing until the next event.
const RETRY_DELAY: Duration = Duration::from_millis(500);
const MAX_RETRIES: u32 = 5;
/// More touched paths than this (a sync pull, an unpacked archive) are handled by one full
/// refresh: cheaper than a transaction per path, and the list cannot grow without bound.
const MAX_PENDING_PATHS: usize = 1000;

#[derive(Debug, Clone)]
pub struct WatchOptions {
    /// How long no new event may arrive before the collected paths are applied.
    pub quiet: Duration,
    /// Upper bound for the wait, so a steady stream of events cannot postpone the update forever.
    pub max_delay: Duration,
}

impl Default for WatchOptions {
    fn default() -> Self {
        WatchOptions {
            quiet: Duration::from_millis(200),
            max_delay: Duration::from_secs(2),
        }
    }
}

/// Keeps the index of a vault up to date while it exists. Dropping it stops the watcher
/// and waits for the background thread.
pub struct Watcher {
    // Declared first: dropping the OS watcher stops events before the worker is told to stop.
    os_watcher: Option<RecommendedWatcher>,
    tx: Sender<Msg>,
    worker: Option<JoinHandle<()>>,
}

enum Msg {
    Event(notify::Result<Event>),
    Rescan,
    Stop,
}

impl Watcher {
    /// Starts watching `vault` recursively.
    ///
    /// The index is brought up to date once before this returns, so changes made while no
    /// watcher was running are caught up. After that, `on_update` is called from the
    /// background thread after each applied batch with the vault-relative paths (always `/`)
    /// that were looked at. An **empty slice** means "something unknown changed, treat
    /// everything as changed" (the watcher fell back to a full `refresh`). Problems while
    /// updating the index go to `on_error`; the watcher keeps running. A panic in a callback
    /// is caught and reported to `on_error` the same way.
    pub fn start(
        vault: &Vault,
        opts: WatchOptions,
        on_update: impl FnMut(&[String]) + Send + 'static,
        on_error: impl FnMut(&Error) + Send + 'static,
    ) -> Result<Watcher> {
        // Absolute and without `.` components from the start: for a relative root, notify
        // reports events as `<cwd>/./a.md` (Windows), which would match no prefix.
        let root = std::path::absolute(vault.root()).unwrap_or_else(|_| vault.root().to_path_buf());
        let mut index = Index::open(vault)?;

        let (tx, rx) = mpsc::channel();
        let event_tx = tx.clone();
        let mut os_watcher = RecommendedWatcher::new(
            move |res| {
                // The receiver is gone only while shutting down.
                let _ = event_tx.send(Msg::Event(res));
            },
            // Consistent with the index scan, which never enters links; following them would
            // also watch trees outside the vault and can exhaust `max_user_watches` (Linux).
            Config::default().with_follow_symlinks(false),
        )
        .map_err(notify_error)?;
        os_watcher
            .watch(&root, RecursiveMode::Recursive)
            .map_err(notify_error)?;

        // After the watch is registered, so a change between refresh and watch cannot be lost.
        index.refresh()?;

        let mut roots = vec![root.clone(), strip_verbatim(&root)];
        if let Ok(canonical) = root.canonicalize() {
            roots.push(strip_verbatim(&canonical));
            roots.push(canonical);
        }
        roots.dedup();
        let mut worker = Worker {
            index,
            roots,
            opts,
            on_update: Box::new(on_update),
            on_error: Box::new(on_error),
        };
        let handle = std::thread::Builder::new()
            .name("lern-watch".into())
            .spawn(move || worker.run(&rx))
            .map_err(|e| Error::Index(format!("cannot start watcher thread: {e}")))?;

        Ok(Watcher {
            os_watcher: Some(os_watcher),
            tx,
            worker: Some(handle),
        })
    }
}

impl Watcher {
    /// Asks for a full comparison of index and vault, e.g. after a sync pull rewrote many
    /// files. Some platforms (Windows) cannot tell us that events were lost, so the app
    /// should call this whenever it knows that a lot changed at once. `on_update` then
    /// receives an empty slice.
    pub fn rescan(&self) {
        let _ = self.tx.send(Msg::Rescan);
    }
}

impl Drop for Watcher {
    fn drop(&mut self) {
        self.os_watcher = None;
        let _ = self.tx.send(Msg::Stop);
        if let Some(handle) = self.worker.take() {
            let _ = handle.join();
        }
    }
}

fn notify_error(e: notify::Error) -> Error {
    Error::Index(format!("file watcher: {e}"))
}

type UpdateFn = Box<dyn FnMut(&[String]) + Send>;
type ErrorFn = Box<dyn FnMut(&Error) + Send>;

struct Worker {
    index: Index,
    roots: Vec<PathBuf>,
    opts: WatchOptions,
    on_update: UpdateFn,
    on_error: ErrorFn,
}

impl Worker {
    fn run(&mut self, rx: &mpsc::Receiver<Msg>) {
        let mut pending = Pending::default();
        // Time of the first event in the current batch; bounds the wait by `max_delay`.
        let mut first: Option<Instant> = None;
        // When to apply `pending`; `None` while there is nothing to do.
        let mut deadline: Option<Instant> = None;
        let mut failures = 0;
        loop {
            let msg = match deadline {
                None => match rx.recv() {
                    Ok(m) => m,
                    Err(_) => return,
                },
                Some(d) => match recv_until(rx, d) {
                    Ok(m) => m,
                    Err(RecvTimeoutError::Timeout) => {
                        first = None;
                        deadline = None;
                        if self.apply(std::mem::take(&mut pending)) {
                            failures = 0;
                        } else if failures < MAX_RETRIES {
                            failures += 1;
                            pending.rescan = true;
                            deadline = Some(Instant::now() + RETRY_DELAY);
                        } else {
                            failures = 0;
                        }
                        continue;
                    }
                    Err(RecvTimeoutError::Disconnected) => return,
                },
            };
            let relevant = match msg {
                Msg::Stop => return,
                Msg::Rescan => {
                    pending.rescan = true;
                    true
                }
                Msg::Event(res) => pending.add(&self.roots, res),
            };
            if relevant {
                let now = Instant::now();
                let start = *first.get_or_insert(now);
                deadline = Some((now + self.opts.quiet).min(start + self.opts.max_delay));
            }
        }
    }

    /// Returns `false` if something failed, so the caller schedules a retry.
    fn apply(&mut self, pending: Pending) -> bool {
        if pending.rescan {
            for r in &self.roots {
                crate::datei_cache::ungueltig_unter(r);
            }
            return match self.index.refresh() {
                Ok(()) => {
                    self.report_update(&[]);
                    true
                }
                Err(e) => {
                    self.report_error(&e);
                    false
                }
            };
        }
        let mut done = Vec::new();
        let mut ok = true;
        for rel in pending.paths {
            if let Some(root) = self.roots.first() {
                crate::datei_cache::ungueltig(&root.join(&rel));
            }
            // `update_path` looks at the disk as it is now and handles gone, folder, note
            // and anything else itself, so the order of events never matters.
            match self.index.update_path(Path::new(&rel)) {
                Ok(()) => done.push(rel),
                Err(e) => {
                    self.report_error(&e);
                    ok = false;
                }
            }
        }
        if !done.is_empty() {
            self.report_update(&done);
        }
        ok
    }

    // A panic in a callback must not silently end the worker: the index would go stale
    // without anyone noticing.
    fn report_update(&mut self, paths: &[String]) {
        let cb = &mut self.on_update;
        if catch_unwind(AssertUnwindSafe(|| cb(paths))).is_err() {
            self.report_error(&Error::Index("update callback panicked".into()));
        }
    }

    fn report_error(&mut self, e: &Error) {
        let cb = &mut self.on_error;
        // If the error callback panics as well, there is nobody left to tell.
        let _ = catch_unwind(AssertUnwindSafe(|| cb(e)));
    }
}

/// `recv_timeout` still hands out queued messages once the time is up, so under a steady stream
/// of events `max_delay` would never take effect.
fn recv_until(
    rx: &mpsc::Receiver<Msg>,
    deadline: Instant,
) -> std::result::Result<Msg, RecvTimeoutError> {
    let wait = deadline.saturating_duration_since(Instant::now());
    if wait.is_zero() {
        return Err(RecvTimeoutError::Timeout);
    }
    rx.recv_timeout(wait)
}

/// Paths and flags collected from notify events since the last update.
#[derive(Debug, Default, PartialEq, Eq)]
struct Pending {
    /// Vault-relative, `/`-separated.
    paths: BTreeSet<String>,
    /// Events could not be mapped to paths (overflow, error, unknown): do a full refresh.
    rescan: bool,
}

impl Pending {
    #[cfg(test)]
    fn is_empty(&self) -> bool {
        !self.rescan && self.paths.is_empty()
    }

    /// Records one notify result. Returns whether the event is relevant at all, i.e. whether
    /// the quiet timer should restart (a repeated write to a known path still means the
    /// file is being written). `roots` are the spellings of the vault root events may use.
    fn add(&mut self, roots: &[PathBuf], res: notify::Result<Event>) -> bool {
        match res {
            // The OS dropped events or the watch broke: single paths cannot be trusted.
            Err(_) => {
                self.rescan = true;
                true
            }
            Ok(event) => self.add_event(roots, &event),
        }
    }

    fn add_event(&mut self, roots: &[PathBuf], event: &Event) -> bool {
        // Reading a file (which the index does itself) produces access events. Ignoring them
        // is what keeps the watcher from feeding on its own work.
        if matches!(event.kind, EventKind::Access(_)) {
            return false;
        }
        if event.need_rescan() {
            self.rescan = true;
            return true;
        }
        if event.paths.is_empty() {
            // An event we cannot place. Only a full comparison is safe.
            if matches!(event.kind, EventKind::Any | EventKind::Other) {
                self.rescan = true;
                return true;
            }
            return false;
        }
        let mut relevant = false;
        for path in &event.paths {
            if let Some(rel) = relative(roots, path) {
                if is_relevant(&rel) {
                    relevant = true;
                    // A full refresh covers every path.
                    if !self.rescan {
                        self.paths.insert(rel);
                    }
                }
            }
        }
        if self.paths.len() > MAX_PENDING_PATHS {
            self.rescan = true;
            self.paths.clear();
        }
        relevant
    }
}

/// Vault-relative path with `/`, or `None` for the root itself and for paths outside.
/// Tolerates `\\?\` prefixes on either side; `strip_prefix` compares components, so stray
/// `.` components (`C:\vault\.\a.md`) do not matter.
fn relative(roots: &[PathBuf], path: &Path) -> Option<String> {
    let plain = strip_verbatim(path);
    let rel = roots.iter().find_map(|r| {
        let r_plain = strip_verbatim(r);
        [path, plain.as_path()]
            .into_iter()
            .find_map(|p| p.strip_prefix(r).or_else(|_| p.strip_prefix(&r_plain)).ok())
    })?;
    let parts: Vec<_> = rel
        .components()
        .map(|c| c.as_os_str().to_string_lossy().into_owned())
        .collect();
    if parts.is_empty() {
        None
    } else {
        Some(parts.join("/"))
    }
}

/// Whether a change at `rel` can affect the index. Deliberately generous for names without
/// a known note extension, because a deleted folder looks exactly like that (even `2024`);
/// `Index::update_path` decides with the file system in hand.
fn is_relevant(rel: &str) -> bool {
    // Include the cache folders themselves: on inotify, a file written right after creating
    // `.lern/pdf-text` or `.lern/skript-cache` can beat `inotify_add_watch`, leaving only the
    // folder event (which `Index::update_path` already refreshes).
    if crate::index::ist_lern_cache_datei(rel)
        || matches!(rel, ".lern/pdf-text" | ".lern/skript-cache")
    {
        return true;
    }
    // Hidden anywhere on the way: `.lern/` (our own database), `.git/`, `.swp`, `.#lock` files.
    if rel.split('/').any(|part| part.starts_with('.')) {
        return false;
    }
    let name = rel.rsplit('/').next().unwrap_or(rel);
    if name.ends_with('~') {
        return false;
    }
    match Path::new(name).extension().and_then(|e| e.to_str()) {
        Some(ext) => !JUNK_EXTENSIONS.iter().any(|j| ext.eq_ignore_ascii_case(j)),
        None => true,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use notify::event::{AccessKind, CreateKind, ModifyKind, RemoveKind, RenameMode};
    use std::fs;
    use std::sync::mpsc::Receiver;

    // ---- pure event handling -------------------------------------------------------------

    fn roots() -> Vec<PathBuf> {
        vec![PathBuf::from("/v")]
    }

    fn ev(kind: EventKind, paths: &[&str]) -> notify::Result<Event> {
        let mut e = Event::new(kind);
        for p in paths {
            e = e.add_path(PathBuf::from(p));
        }
        Ok(e)
    }

    fn collect(events: Vec<notify::Result<Event>>) -> Pending {
        let mut p = Pending::default();
        for e in events {
            p.add(&roots(), e);
        }
        p
    }

    fn set(paths: &[&str]) -> BTreeSet<String> {
        paths.iter().map(|s| (*s).to_string()).collect()
    }

    #[test]
    fn rename_pair_keeps_both_paths() {
        let p = collect(vec![
            ev(
                EventKind::Modify(ModifyKind::Name(RenameMode::From)),
                &["/v/notizen/a.md"],
            ),
            ev(
                EventKind::Modify(ModifyKind::Name(RenameMode::To)),
                &["/v/notizen/b.md"],
            ),
        ]);
        assert_eq!(p.paths, set(&["notizen/a.md", "notizen/b.md"]));
        assert!(!p.rescan);

        let both = collect(vec![ev(
            EventKind::Modify(ModifyKind::Name(RenameMode::Both)),
            &["/v/x/alt", "/v/x/neu"],
        )]);
        assert_eq!(both.paths, set(&["x/alt", "x/neu"]));
    }

    #[test]
    fn atomic_write_pattern_leaves_only_the_target() {
        // write_atomic: hidden temp file in the same folder, then rename onto the target.
        let p = collect(vec![
            ev(EventKind::Create(CreateKind::File), &["/v/n/.tmpAb12"]),
            ev(
                EventKind::Modify(ModifyKind::Name(RenameMode::From)),
                &["/v/n/.tmpAb12"],
            ),
            ev(
                EventKind::Modify(ModifyKind::Name(RenameMode::To)),
                &["/v/n/a.md"],
            ),
        ]);
        assert_eq!(p.paths, set(&["n/a.md"]));
    }

    #[test]
    fn editor_scratch_files_are_ignored() {
        let p = collect(vec![
            ev(EventKind::Create(CreateKind::File), &["/v/n/.a.md.swp"]),
            ev(EventKind::Create(CreateKind::File), &["/v/n/a.md~"]),
            ev(EventKind::Create(CreateKind::File), &["/v/n/.#a.md"]),
            ev(EventKind::Create(CreateKind::File), &["/v/n/a.md.tmp"]),
            ev(EventKind::Create(CreateKind::File), &["/v/n/a.TMP"]),
        ]);
        assert!(p.is_empty(), "{p:?}");
    }

    #[test]
    fn lern_git_and_hidden_paths_are_ignored() {
        let p = collect(vec![
            ev(
                EventKind::Modify(ModifyKind::Any),
                &["/v/.lern/index.sqlite"],
            ),
            ev(
                EventKind::Modify(ModifyKind::Any),
                &["/v/.lern/index.sqlite-journal"],
            ),
            ev(EventKind::Modify(ModifyKind::Any), &["/v/.git/index"]),
            ev(
                EventKind::Create(CreateKind::File),
                &["/v/n/.versteckt/a.md"],
            ),
        ]);
        assert!(p.is_empty(), "{p:?}");
    }

    #[test]
    fn folders_and_vanished_paths_are_kept() {
        let p = collect(vec![
            ev(
                EventKind::Modify(ModifyKind::Name(RenameMode::Both)),
                &["/v/faecher/mathe", "/v/faecher/analysis"],
            ),
            ev(EventKind::Remove(RemoveKind::Folder), &["/v/faecher/v1.0"]),
            ev(EventKind::Remove(RemoveKind::File), &["/v/faecher/b.md"]),
        ]);
        assert_eq!(
            p.paths,
            set(&[
                "faecher/mathe",
                "faecher/analysis",
                "faecher/v1.0",
                "faecher/b.md"
            ])
        );
    }

    #[test]
    fn access_events_are_ignored() {
        let mut p = Pending::default();
        let changed = p.add(
            &roots(),
            ev(EventKind::Access(AccessKind::Any), &["/v/n/a.md"]),
        );
        assert!(!changed);
        assert!(p.is_empty());
    }

    #[test]
    fn errors_overflow_and_unplaceable_events_request_a_rescan() {
        let err = collect(vec![Err(notify::Error::generic("boom"))]);
        assert!(err.rescan);

        let overflow = collect(vec![Ok(
            Event::new(EventKind::Other).set_flag(notify::event::Flag::Rescan)
        )]);
        assert!(overflow.rescan);

        let unknown = collect(vec![ev(EventKind::Any, &[])]);
        assert!(unknown.rescan);
    }

    #[test]
    fn only_relevant_events_restart_the_timer() {
        let mut p = Pending::default();
        let write = || ev(EventKind::Modify(ModifyKind::Any), &["/v/a.md"]);
        assert!(p.add(&roots(), write()));
        // Same path again: still a sign that the file is being written.
        assert!(p.add(&roots(), write()));
        assert!(!p.add(
            &roots(),
            ev(EventKind::Modify(ModifyKind::Any), &["/v/.lern/x"])
        ));
    }

    #[test]
    fn paths_outside_the_vault_and_the_root_itself_are_ignored() {
        let p = collect(vec![
            ev(EventKind::Modify(ModifyKind::Any), &["/anderswo/a.md"]),
            ev(EventKind::Modify(ModifyKind::Any), &["/v"]),
        ]);
        assert!(p.is_empty(), "{p:?}");
    }

    #[test]
    fn dot_components_in_event_paths_are_harmless() {
        let mut p = Pending::default();
        p.add(
            &roots(),
            ev(EventKind::Create(CreateKind::File), &["/v/./n/./a.md"]),
        );
        assert_eq!(p.paths, set(&["n/a.md"]));
    }

    #[cfg(windows)]
    #[test]
    fn windows_verbatim_and_dot_paths_are_matched() {
        // A relative vault: notify reports `C:\vault\.\a.md` while canonicalize gives `\\?\C:\vault`.
        let roots = vec![PathBuf::from(r"C:\vault"), PathBuf::from(r"\\?\C:\vault")];
        for event_path in [r"C:\vault\.\a.md", r"\\?\C:\vault\n\a.md"] {
            let rel = relative(&roots, Path::new(event_path)).unwrap();
            assert!(rel == "a.md" || rel == "n/a.md", "{rel}");
        }
    }

    #[test]
    fn alternative_root_spelling_is_understood() {
        let roots = vec![PathBuf::from("/link/v"), PathBuf::from("/real/v")];
        let mut p = Pending::default();
        p.add(
            &roots,
            ev(EventKind::Create(CreateKind::File), &["/real/v/a.md"]),
        );
        assert_eq!(p.paths, set(&["a.md"]));
    }

    #[test]
    fn a_flood_of_paths_becomes_one_rescan() {
        let mut p = Pending::default();
        for i in 0..=MAX_PENDING_PATHS {
            let pfad = format!("/v/n/{i}.md");
            assert!(p.add(&roots(), ev(EventKind::Create(CreateKind::File), &[&pfad])));
        }
        assert!(p.rescan);
        assert!(p.paths.is_empty(), "a full refresh covers them all");
        // Further events still restart the timer, but collect nothing.
        assert!(p.add(
            &roots(),
            ev(EventKind::Create(CreateKind::File), &["/v/n/x.md"])
        ));
        assert!(p.paths.is_empty());
    }

    #[test]
    fn queued_events_cannot_postpone_the_update_past_max_delay() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        fs::write(dir.path().join("a.md"), note("marabu")).unwrap();
        let (utx, updates) = mpsc::channel();
        let mut worker = Worker {
            index: Index::open(&vault).unwrap(),
            roots: roots(),
            opts: WatchOptions {
                quiet: Duration::ZERO,
                max_delay: Duration::ZERO,
            },
            on_update: Box::new(move |paths| utx.send(paths.to_vec()).unwrap()),
            on_error: Box::new(|e| panic!("{e}")),
        };
        // Everything is queued before the worker looks: the deadline of the first event has
        // passed when the next message is already waiting.
        let (tx, rx) = mpsc::channel();
        for _ in 0..3 {
            let event = ev(EventKind::Modify(ModifyKind::Any), &["/v/a.md"]);
            tx.send(Msg::Event(event)).unwrap();
        }
        tx.send(Msg::Stop).unwrap();
        worker.run(&rx);
        assert_eq!(updates.try_recv().unwrap(), ["a.md"]);
    }

    // ---- with a real file system ---------------------------------------------------------

    const TIMEOUT: Duration = Duration::from_secs(10);

    struct Fixture {
        _dir: tempfile::TempDir,
        vault: Vault,
        /// Own connection, opened before the watcher, only used for reading.
        reader: Index,
        updates: Receiver<Vec<String>>,
        errors: Receiver<String>,
        watcher: Option<Watcher>,
    }

    fn start_with(prepare: impl FnOnce(&Vault)) -> Fixture {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        prepare(&vault);
        let reader = Index::open(&vault).unwrap();
        let (utx, updates) = mpsc::channel();
        let (etx, errors) = mpsc::channel();
        let watcher = Watcher::start(
            &vault,
            WatchOptions {
                quiet: Duration::from_millis(50),
                max_delay: Duration::from_secs(1),
            },
            move |paths| {
                let _ = utx.send(paths.to_vec());
            },
            move |e| {
                let _ = etx.send(e.to_string());
            },
        )
        .unwrap();
        Fixture {
            _dir: dir,
            vault,
            reader,
            updates,
            errors,
            watcher: Some(watcher),
        }
    }

    fn start() -> Fixture {
        start_with(|_| {})
    }

    fn note(word: &str) -> String {
        format!("---\nid: 01JC8Z5Q6V3T9X0M2K4N7R8S1A\ntyp: notiz\nschema: 1\ntitel: Notiz\n---\nText mit {word}\n")
    }

    impl Fixture {
        fn path(&self, rel: &str) -> PathBuf {
            self.vault.root().join(rel)
        }

        fn found(&self, word: &str) -> Vec<String> {
            let mut v: Vec<String> = self
                .reader
                .search(word, 20)
                .unwrap()
                .into_iter()
                .map(|h| h.pfad)
                .collect();
            v.sort();
            v
        }

        /// Waits until searching for `word` returns exactly `expected` (no fixed sleep:
        /// the file system and the CI machine decide how long this takes).
        fn expect(&self, word: &str, expected: &[&str]) {
            let start = Instant::now();
            loop {
                let got = self.found(word);
                if got == expected {
                    return;
                }
                assert!(
                    start.elapsed() < TIMEOUT,
                    "search for {word:?}: expected {expected:?}, got {got:?}; errors: {:?}",
                    self.errors.try_iter().collect::<Vec<_>>()
                );
                std::thread::sleep(Duration::from_millis(25));
            }
        }

        /// Waits until some update batch (not necessarily the first) names `rel`.
        fn expect_update(&self, rel: &str) {
            let start = Instant::now();
            let mut seen = Vec::new();
            while start.elapsed() < TIMEOUT {
                if let Ok(batch) = self.updates.recv_timeout(Duration::from_millis(100)) {
                    if batch.iter().any(|p| p == rel) {
                        return;
                    }
                    seen.push(batch);
                }
            }
            panic!("no update for {rel:?}, saw {seen:?}");
        }

        fn assert_no_errors(&self) {
            let errors: Vec<_> = self.errors.try_iter().collect();
            assert!(errors.is_empty(), "{errors:?}");
        }
    }

    #[test]
    fn new_file_is_found() {
        let f = start();
        fs::create_dir_all(f.path("notizen")).unwrap();
        fs::write(f.path("notizen/a.md"), note("zebrafink")).unwrap();
        f.expect("zebrafink", &["notizen/a.md"]);
        // The first batch may name only the new folder; collect until the file shows up.
        f.expect_update("notizen/a.md");
        f.assert_no_errors();
    }

    #[test]
    fn atomic_write_is_found_and_replaces_old_content() {
        let f = start();
        let target = f.path("notizen/a.md");
        crate::atomic::write_atomic(&target, note("kolibri").as_bytes()).unwrap();
        f.expect("kolibri", &["notizen/a.md"]);

        crate::atomic::write_atomic(&target, note("wombat").as_bytes()).unwrap();
        f.expect("wombat", &["notizen/a.md"]);
        f.expect("kolibri", &[]);
        f.assert_no_errors();
    }

    #[test]
    fn deleted_file_is_gone() {
        let f = start();
        fs::write(f.path("a.md"), note("pelikan")).unwrap();
        f.expect("pelikan", &["a.md"]);
        fs::remove_file(f.path("a.md")).unwrap();
        f.expect("pelikan", &[]);
        f.assert_no_errors();
    }

    #[test]
    fn renamed_file_moves_in_the_index() {
        let f = start();
        fs::write(f.path("alt.md"), note("narwal")).unwrap();
        f.expect("narwal", &["alt.md"]);
        fs::rename(f.path("alt.md"), f.path("neu.md")).unwrap();
        f.expect("narwal", &["neu.md"]);
        f.assert_no_errors();
    }

    #[test]
    fn renamed_folder_moves_all_files() {
        let f = start();
        fs::create_dir_all(f.path("faecher/mathe")).unwrap();
        fs::write(f.path("faecher/mathe/a.md"), note("axolotl")).unwrap();
        fs::write(f.path("faecher/mathe/b.md"), note("axolotl")).unwrap();
        f.expect("axolotl", &["faecher/mathe/a.md", "faecher/mathe/b.md"]);

        fs::rename(f.path("faecher/mathe"), f.path("faecher/analysis")).unwrap();
        f.expect(
            "axolotl",
            &["faecher/analysis/a.md", "faecher/analysis/b.md"],
        );
        f.assert_no_errors();
    }

    #[test]
    fn renamed_folder_with_a_numeric_name_moves_all_files() {
        // Looks like vim's probe file `4913`, but is a real folder.
        let f = start();
        fs::create_dir_all(f.path("klausur/2024")).unwrap();
        fs::write(f.path("klausur/2024/a.md"), note("seeotter")).unwrap();
        f.expect("seeotter", &["klausur/2024/a.md"]);

        fs::rename(f.path("klausur/2024"), f.path("klausur/2025")).unwrap();
        f.expect("seeotter", &["klausur/2025/a.md"]);
        f.assert_no_errors();
    }

    #[test]
    fn case_only_rename_leaves_one_entry() {
        let f = start();
        fs::write(f.path("impuls.md"), note("erdmaennchen")).unwrap();
        f.expect("erdmaennchen", &["impuls.md"]);
        fs::rename(f.path("impuls.md"), f.path("Impuls.md")).unwrap();
        f.expect("erdmaennchen", &["Impuls.md"]);
        f.assert_no_errors();
    }

    #[test]
    fn a_panicking_callback_is_reported_and_the_watcher_keeps_running() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        let (utx, updates) = mpsc::channel();
        let (etx, errors) = mpsc::channel();
        let mut first = true;
        let _watcher = Watcher::start(
            &vault,
            WatchOptions {
                quiet: Duration::from_millis(50),
                max_delay: Duration::from_secs(1),
            },
            move |paths| {
                if std::mem::take(&mut first) {
                    panic!("boom");
                }
                let _ = utx.send(paths.to_vec());
            },
            move |e| {
                let _ = etx.send(e.to_string());
            },
        )
        .unwrap();

        fs::write(dir.path().join("a.md"), note("ameisenbaer")).unwrap();
        let msg = errors.recv_timeout(TIMEOUT).unwrap();
        assert!(msg.contains("panicked"), "{msg}");

        fs::write(dir.path().join("b.md"), note("pinguin")).unwrap();
        let start = Instant::now();
        loop {
            let batch = updates.recv_timeout(TIMEOUT).unwrap();
            if batch.iter().any(|p| p == "b.md") {
                break;
            }
            assert!(start.elapsed() < TIMEOUT);
        }
    }

    #[test]
    fn a_busy_index_is_retried_until_the_change_lands() {
        let f = start();
        // Another process (e.g. `lern index neu`) holds the write lock for a while.
        let other = rusqlite::Connection::open(f.vault.root().join(".lern/index.sqlite")).unwrap();
        other.execute_batch("BEGIN EXCLUSIVE").unwrap();
        fs::write(f.path("notizen/a.md"), note("kolibri")).unwrap();
        assert!(
            f.errors.recv_timeout(TIMEOUT).is_ok(),
            "the busy index is reported"
        );
        other.execute_batch("ROLLBACK").unwrap();
        drop(other);
        f.expect("kolibri", &["notizen/a.md"]);
    }

    #[test]
    fn rescan_on_request_reports_an_empty_batch() {
        let f = start();
        f.watcher.as_ref().unwrap().rescan();
        let start = Instant::now();
        loop {
            let batch = f.updates.recv_timeout(TIMEOUT).unwrap();
            if batch.is_empty() {
                break;
            }
            assert!(start.elapsed() < TIMEOUT);
        }
        f.assert_no_errors();
    }

    #[test]
    fn watcher_event_invalidates_datei_cache() {
        let f = start();
        let pfad = f.path("notizen/cache-wache.md");
        fs::create_dir_all(pfad.parent().unwrap()).unwrap();
        fs::write(&pfad, note("nebelhorn")).unwrap();
        f.expect("nebelhorn", &["notizen/cache-wache.md"]);

        assert!(crate::datei_cache::lies_bytes_pfad(&pfad).is_ok());
        assert!(crate::datei_cache::global_enthaelt(&pfad));

        fs::write(&pfad, note("leuchtturm")).unwrap();
        f.expect("leuchtturm", &["notizen/cache-wache.md"]);
        assert!(!crate::datei_cache::global_enthaelt(&pfad));
        let neu = String::from_utf8(crate::datei_cache::lies_bytes_pfad(&pfad).unwrap()).unwrap();
        assert!(neu.contains("leuchtturm"), "{neu}");
    }

    #[test]
    fn editor_backup_and_rewrite_pattern() {
        // vim with 'backupcopy=no': probe file, original renamed to a~, new file written,
        // backup deleted.
        let f = start();
        fs::write(f.path("a.md"), note("okapi")).unwrap();
        f.expect("okapi", &["a.md"]);

        fs::write(f.path("4913"), "").unwrap();
        fs::remove_file(f.path("4913")).unwrap();
        fs::rename(f.path("a.md"), f.path("a.md~")).unwrap();
        fs::write(f.path("a.md"), note("murmel")).unwrap();
        fs::remove_file(f.path("a.md~")).unwrap();

        f.expect("murmel", &["a.md"]);
        f.expect("okapi", &[]);
        f.assert_no_errors();
    }

    #[test]
    fn editor_temp_file_replaces_original() {
        // Write a temp file, delete the original, rename the temp file into its place.
        let f = start();
        fs::write(f.path("a.md"), note("luchs")).unwrap();
        f.expect("luchs", &["a.md"]);

        fs::write(f.path(".a.md.swp"), note("nandu")).unwrap();
        fs::remove_file(f.path("a.md")).unwrap();
        fs::rename(f.path(".a.md.swp"), f.path("a.md")).unwrap();

        f.expect("nandu", &["a.md"]);
        f.expect("luchs", &[]);
        f.assert_no_errors();
    }

    #[test]
    fn changes_made_while_no_watcher_ran_are_caught_up() {
        let f = start_with(|vault| {
            fs::write(vault.root().join("vorher.md"), note("lemming")).unwrap();
        });
        // The refresh happens inside `start`, so no waiting for events here.
        assert_eq!(f.found("lemming"), ["vorher.md"]);
    }

    #[test]
    fn own_index_writes_do_not_trigger_updates() {
        let f = start();
        fs::write(f.path("a.md"), note("uhu")).unwrap();
        f.expect("uhu", &["a.md"]);
        // Drain what the write itself caused.
        while f.updates.recv_timeout(Duration::from_millis(500)).is_ok() {}

        // Writing into .lern and touching ignored files must stay silent.
        fs::write(f.path(".lern/etwas.txt"), "x").unwrap();
        fs::write(f.path("a.md~"), "x").unwrap();
        assert!(f.updates.recv_timeout(Duration::from_millis(700)).is_err());
        f.assert_no_errors();
    }

    #[cfg(unix)]
    #[test]
    fn linked_folders_outside_the_vault_are_not_watched() {
        let outside = tempfile::tempdir().unwrap();
        let f = start_with(|vault| {
            std::os::unix::fs::symlink(outside.path(), vault.root().join("link")).unwrap();
        });
        // Positive control first: the watcher is live and events inside the vault arrive.
        fs::write(f.path("a.md"), note("tapir")).unwrap();
        f.expect("tapir", &["a.md"]);
        f.expect_update("a.md");
        while f.updates.recv_timeout(Duration::from_millis(500)).is_ok() {}

        // Following the link would put a watch on the outside tree and report this file.
        fs::write(outside.path().join("b.md"), note("gnu")).unwrap();
        assert!(
            f.updates.recv_timeout(Duration::from_millis(700)).is_err(),
            "a change behind the link must not produce an update"
        );
        assert_eq!(f.found("gnu"), Vec::<String>::new());
        f.assert_no_errors();
    }

    #[test]
    fn lern_pdf_text_and_skript_cache_are_relevant_while_other_lern_files_stay_ignored() {
        let relevant = collect(vec![
            ev(
                EventKind::Create(CreateKind::Folder),
                &["/v/.lern/pdf-text"],
            ),
            ev(
                EventKind::Create(CreateKind::Folder),
                &["/v/.lern/skript-cache"],
            ),
            ev(
                EventKind::Create(CreateKind::File),
                &["/v/.lern/pdf-text/0123456789abcdef.jsonl"],
            ),
            ev(
                EventKind::Modify(ModifyKind::Any),
                &["/v/.lern/skript-cache/fedcba9876543210.json"],
            ),
        ]);
        assert_eq!(
            relevant.paths,
            set(&[
                ".lern/pdf-text",
                ".lern/skript-cache",
                ".lern/pdf-text/0123456789abcdef.jsonl",
                ".lern/skript-cache/fedcba9876543210.json",
            ])
        );
        assert!(!relevant.rescan);

        let ignored = collect(vec![
            ev(
                EventKind::Modify(ModifyKind::Any),
                &["/v/.lern/index.sqlite"],
            ),
            ev(
                EventKind::Modify(ModifyKind::Any),
                &["/v/.lern/index.sqlite-wal"],
            ),
            ev(
                EventKind::Modify(ModifyKind::Any),
                &["/v/.lern/index.sqlite-shm"],
            ),
            ev(EventKind::Modify(ModifyKind::Any), &["/v/.lern/index.lock"]),
            ev(
                EventKind::Create(CreateKind::File),
                &["/v/.lern/pdf-text/.tmpAb12"],
            ),
            ev(
                EventKind::Create(CreateKind::File),
                &["/v/.lern/pdf-text/.versteckt.jsonl"],
            ),
            ev(
                EventKind::Create(CreateKind::File),
                &["/v/.lern/pdf-text/sub/a.jsonl"],
            ),
            ev(
                EventKind::Create(CreateKind::File),
                &["/v/.lern/pdf-text/notiz.txt"],
            ),
            ev(
                EventKind::Create(CreateKind::File),
                &["/v/.lern/skript-cache/.tmpAb12"],
            ),
            ev(
                EventKind::Create(CreateKind::File),
                &["/v/.lern/skript-cache/.versteckt.json"],
            ),
            ev(
                EventKind::Create(CreateKind::File),
                &["/v/.lern/skript-cache/sub/a.json"],
            ),
            ev(
                EventKind::Create(CreateKind::File),
                &["/v/.lern/skript-cache/a.jsonl"],
            ),
            ev(EventKind::Modify(ModifyKind::Any), &["/v/.lern/geraet"]),
        ]);
        assert!(ignored.is_empty(), "{ignored:?}");
    }

    #[test]
    fn watcher_indexes_new_pdf_text_and_skript_cache_live() {
        let f = start();

        let pdf_rel = ".lern/pdf-text/0123456789abcdef0123456789abcdef.jsonl";
        let pdf_jsonl = concat!(
            "{\"quelle\":\"Optik/Skript.pdf\",\"titel\":\"Skript\",\"stempel\":\"10-20\",\"seiten\":2,\"labels\":[\"iv\",\"7\"]}\n",
            "{\"seite\":1,\"text\":\"Vorwort zur Wellenoptik\"}\n",
            "{\"seite\":2,\"text\":\"Brewsterwinkel an der Glasplatte\"}\n"
        );
        crate::atomic::write_atomic(&f.path(pdf_rel), pdf_jsonl.as_bytes()).unwrap();

        let start_t = Instant::now();
        loop {
            let hits = f.reader.search_fast("Brewsterwinkel", 5).unwrap();
            if hits.len() == 1
                && hits[0].typ.as_deref() == Some("pdf_seite")
                && hits[0].quelle.as_deref() == Some("Optik/Skript.pdf")
                && hits[0].seite == Some(2)
                && hits[0].label.as_deref() == Some("7")
            {
                break;
            }
            assert!(
                start_t.elapsed() < TIMEOUT,
                "expected pdf_seite hit, got {hits:?}; errors: {:?}",
                f.errors.try_iter().collect::<Vec<_>>()
            );
            std::thread::sleep(Duration::from_millis(25));
        }

        let cache_rel = ".lern/skript-cache/0123456789abcdef0123456789abcdef.json";
        let cache_json = serde_json::json!({
            "schema": crate::skript_cache::SCHEMA,
            "quelle": "Optik/Skript.pdf",
            "stempel": "10-20",
            "seiten": 40,
            "toc": [
                {"titel": "Fresnelbeugung", "ebene": 1, "von": 12, "bis": 25}
            ],
            "toc_herkunft": "lesezeichen",
            "formeln": [
                {
                    "art": "satz",
                    "nummer": "3.1",
                    "titel": "Snelliussches Brechungsgesetz",
                    "seite": 14,
                    "kurz": "n1 sin(a) = n2 sin(b)"
                }
            ]
        });
        crate::atomic::write_json(&f.path(cache_rel), &cache_json).unwrap();

        let start_t = Instant::now();
        loop {
            let toc_hits = f.reader.search_fast("Fresnelbeugung", 5).unwrap();
            let formel_hits = f.reader.search_fast("Snelliussches", 5).unwrap();
            if toc_hits
                .iter()
                .any(|h| h.typ.as_deref() == Some("toc") && h.seite == Some(12))
                && formel_hits
                    .iter()
                    .any(|h| h.typ.as_deref() == Some("formel") && h.seite == Some(14))
            {
                break;
            }
            assert!(
                start_t.elapsed() < TIMEOUT,
                "expected toc & formel hits, got toc={toc_hits:?} formel={formel_hits:?}"
            );
            std::thread::sleep(Duration::from_millis(25));
        }

        fs::remove_file(f.path(pdf_rel)).unwrap();
        fs::remove_file(f.path(cache_rel)).unwrap();
        let start_t = Instant::now();
        loop {
            if f.reader
                .search_fast("Brewsterwinkel", 5)
                .unwrap()
                .is_empty()
                && f.reader
                    .search_fast("Fresnelbeugung", 5)
                    .unwrap()
                    .is_empty()
            {
                break;
            }
            assert!(
                start_t.elapsed() < TIMEOUT,
                "deleted cache files stayed indexed"
            );
            std::thread::sleep(Duration::from_millis(25));
        }
        f.assert_no_errors();
    }

    #[test]
    fn dropping_the_watcher_stops_it() {
        let mut f = start();
        drop(f.watcher.take());
        fs::write(f.path("spaet.md"), note("quokka")).unwrap();
        assert!(f.updates.recv_timeout(Duration::from_millis(700)).is_err());
        assert_eq!(f.found("quokka"), Vec::<String>::new());
    }
}
