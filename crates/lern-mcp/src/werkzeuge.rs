//! The tools themselves, synchronous and free of MCP types so they can be tested directly.
//! Every rule (paths, limits, file format) lives in `lern-core`; this only maps
//! tool arguments to core calls and core results to JSON text.
//!
//! Writing goes through `schreiben` and only with the learner's release; here is only
//! `eingang_vorschlag`, which adds new files below `eingang/` (through `lern_core::eingang`,
//! which picks the path itself). The search index under `.lern/` is always written: it is a
//! local cache that can be deleted at any time and no part of the vault's content or of Git.

use std::collections::{BTreeSet, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};

use lern_core::bruecke::{self, SpurNeu};
use lern_core::index::{Index, SearchOptions};
use lern_core::sync::{GitSync, Sync as _};
use lern_core::zuruecksetzen::{self, Sicht};
use lern_core::{
    altpruefung, cortex, dateien, eingang, frontmatter, lesen, leseplan, log, pdf, pdftext,
    probepruefung, quellenrang, quelltext, steuerung, Id, Vault,
};
use serde_json::{json, Value};

use crate::schreiben::{spur_gescheitert, zuruecknehmen, Wunsch};

pub const STANDARD_ANZAHL: usize = 10;
pub const MAX_ANZAHL: usize = 50;
pub const STANDARD_SPUR: usize = 20;
pub const MAX_SPUR: usize = 200;
/// Marks who wrote a proposal in its frontmatter (`quelle: mcp`).
const QUELLE: &str = "mcp";
/// What `lies` gives of a PDF's text in one answer.
pub const PDF_SEITEN: usize = 10;
pub const PDF_ZEICHEN: usize = 40_000;
/// Says nothing of the lesson itself, not even its title.
pub(crate) const ZURUECK: &str =
    "Fehler: Diese Lektion ist für die Probeprüfung zurückgehalten und bleibt verdeckt.";

/// Tool failure as shown to the client: one German sentence plus the core's reason.
pub type ToolResult<T = String> = Result<T, String>;

type IndexSlot = Arc<Mutex<Option<Index>>>;

/// Cap idle (unreferenced) cached index connections so closed or deleted vaults (e.g. test
/// tempdirs on Windows, where open WAL/SHM handles block deletion) do not linger until exit.
const MAX_IDLE_INDEX_SLOTS: usize = 4;

struct IndexCache {
    slots: HashMap<PathBuf, (IndexSlot, u64)>,
    tick: u64,
}

fn index_cache() -> &'static Mutex<IndexCache> {
    static INDEX_CACHE: OnceLock<Mutex<IndexCache>> = OnceLock::new();
    INDEX_CACHE.get_or_init(|| {
        Mutex::new(IndexCache {
            slots: HashMap::new(),
            tick: 0,
        })
    })
}

fn cache_key(root: &Path) -> PathBuf {
    root.canonicalize()
        .or_else(|_| std::path::absolute(root))
        .unwrap_or_else(|_| root.to_path_buf())
}

/// Process-wide cache of opened search index connections per normalized vault root, so fresh
/// `Werkzeuge::new(vault)` instances (e.g. one per tutor turn) reuse the open SQLite connection.
fn cached_index(root: &Path) -> IndexSlot {
    let key = cache_key(root);
    let mut cache = index_cache().lock().unwrap_or_else(|e| e.into_inner());
    cache.tick = cache.tick.wrapping_add(1);
    let now = cache.tick;
    if let Some((slot, last_used)) = cache.slots.get_mut(&key) {
        *last_used = now;
        return Arc::clone(slot);
    }
    // Drop entries of removed vaults first, then evict the oldest idle slots beyond the cap.
    cache
        .slots
        .retain(|path, (slot, _)| Arc::strong_count(slot) > 1 || path.exists());
    let mut idle: Vec<(u64, PathBuf)> = cache
        .slots
        .iter()
        .filter(|(_, (slot, _))| Arc::strong_count(slot) == 1)
        .map(|(path, (_, last_used))| (*last_used, path.clone()))
        .collect();
    if idle.len() > MAX_IDLE_INDEX_SLOTS {
        idle.sort_by_key(|(last_used, _)| *last_used);
        let evict = idle.len() - MAX_IDLE_INDEX_SLOTS;
        for (_, path) in idle.into_iter().take(evict) {
            cache.slots.remove(&path);
        }
    }
    let slot = Arc::new(Mutex::new(None));
    cache.slots.insert(key, (Arc::clone(&slot), now));
    slot
}

/// Closes and evicts any cached search index connection for `root`, releasing SQLite/WAL
/// handles immediately (needed on Windows before deleting or renaming a closed vault).
pub fn index_cache_schliessen(root: &Path) {
    let key = cache_key(root);
    let removed = {
        let mut cache = index_cache().lock().unwrap_or_else(|e| e.into_inner());
        cache.slots.remove(&key).map(|(slot, _)| slot)
    };
    if let Some(slot) = removed {
        *slot.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }
}

#[derive(Clone)]
pub struct Werkzeuge {
    pub(crate) vault: Vault,
    /// Shared per vault path across `Werkzeuge` instances; opened on first use and kept.
    /// Reset after an error, so a damaged cache is reopened (and rebuilt) next time.
    index: IndexSlot,
    /// Optional externally managed shared index handle (e.g. kept live by a Tauri watcher).
    externer_index: Option<Arc<Mutex<Index>>>,
    /// When `true`, an external watcher keeps the index current so searches skip `refresh()`
    /// and query v7 directly (`search_fast` / `search_weighted`). Always defaults to `false`
    /// to preserve read-your-writes and `lesen: false` behavior for CLI/standalone MCP.
    pub(crate) index_extern_aktuell: bool,
    /// Started with `--nur-lesen`: no release in the app can open this server.
    pub(crate) nur_lesen: bool,
    /// Started with `--satz lernen` (TE2): the bridge offers only [`crate::server::LERNEN`].
    pub(crate) nur_lernen: bool,
    /// Used by the tutor after a click of the learner, see `tutor`. That click is the release of
    /// this one write; everything behind it is the same. No server can set this.
    pub(crate) klick: bool,
    /// Whiteboards the tutor made in this answer, see `tutor::Runde`.
    pub(crate) angelegt: Vec<String>,
    /// Start of the tutor's turn (Unix ms), for `wb_block.dauer_ms` (test point 50).
    pub(crate) seit_ms: Option<i64>,
    /// Optional app data directory (`app_daten/`) so `plot_spec_schreiben` finds the app-managed
    /// isolated Python runtime (`app_daten/python/.venv/`) — MCP equals App.
    pub(crate) app_daten: Option<PathBuf>,
}

impl Werkzeuge {
    pub fn new(vault: Vault) -> Self {
        let index = cached_index(vault.root());
        Self {
            vault,
            index,
            externer_index: None,
            index_extern_aktuell: false,

            nur_lesen: false,
            nur_lernen: false,
            klick: false,
            angelegt: Vec::new(),
            seit_ms: None,
            app_daten: None,
        }
    }

    pub fn vault(&self) -> &Vault {
        &self.vault
    }

    pub fn mit_nur_lesen(mut self, nur_lesen: bool) -> Self {
        self.nur_lesen = nur_lesen;
        self
    }

    /// Only the tools of learning, showing and the board (TE2), so a tutor's chat does not
    /// carry the whole list before its first word.
    pub fn mit_nur_lernen(mut self, nur_lernen: bool) -> Self {
        self.nur_lernen = nur_lernen;
        self
    }

    /// Marks the search index as externally kept up to date (e.g. by a background file watcher),
    /// enabling the warm-path (`search_fast` / `search_weighted` without `refresh()`).
    pub fn mit_index_extern_aktuell(mut self, aktuell: bool) -> Self {
        self.index_extern_aktuell = aktuell;
        self
    }

    /// Injects an externally managed shared [`Index`] handle and enables the warm-path.
    pub fn mit_geteiltem_index(mut self, index: Arc<Mutex<Index>>) -> Self {
        self.externer_index = Some(index);
        self.index_extern_aktuell = true;
        self
    }

    /// Sets the app data directory (`app_daten/`) so `plot_spec_schreiben` discovers the
    /// app-managed isolated Python environment (`app_daten/python/.venv/`).
    pub fn mit_app_daten(mut self, app_daten: Option<PathBuf>) -> Self {
        self.app_daten = app_daten;
        self
    }

    /// Runs `f` on the search index, calling `refresh()` unless `index_extern_aktuell` is set.
    pub(crate) fn with_index<T>(
        &self,
        f: impl FnOnce(&mut Index) -> lern_core::Result<T>,
    ) -> ToolResult<T> {
        if let Some(ext) = &self.externer_index {
            let mut idx = ext.lock().unwrap_or_else(|e| e.into_inner());
            let result = if self.index_extern_aktuell {
                f(&mut idx)
            } else {
                idx.refresh().and_then(|()| f(&mut idx))
            };
            return result.map_err(fehler("Index"));
        }
        // A panic in another call must not lock search forever; the cache is rebuilt anyway.
        let mut guard = self.index.lock().unwrap_or_else(|e| e.into_inner());
        if guard.is_none() {
            #[cfg(test)]
            INDEX_OPENS.set(INDEX_OPENS.get() + 1);
            *guard = Some(Index::open(&self.vault).map_err(fehler("Index öffnen"))?);
        }
        let idx = guard.as_mut().expect("index was just opened");
        let result = if self.index_extern_aktuell {
            f(idx)
        } else {
            idx.refresh().and_then(|()| f(idx))
        };
        if result.is_err() {
            *guard = None;
        }
        result.map_err(fehler("Index"))
    }

    /// Runs a read-only query on the already-opened search index without calling `refresh()`.
    /// Used inside `pdf_treffer` right after `suche_im_fach` so cold-path never refreshes twice.
    fn with_index_readonly<T>(
        &self,
        f: impl FnOnce(&Index) -> lern_core::Result<T>,
    ) -> ToolResult<T> {
        if let Some(ext) = &self.externer_index {
            let idx = ext.lock().unwrap_or_else(|e| e.into_inner());
            return f(&idx).map_err(fehler("Index"));
        }
        let mut guard = self.index.lock().unwrap_or_else(|e| e.into_inner());
        if guard.is_none() {
            #[cfg(test)]
            INDEX_OPENS.set(INDEX_OPENS.get() + 1);
            *guard = Some(Index::open(&self.vault).map_err(fehler("Index öffnen"))?);
        }
        let idx = guard.as_ref().expect("index was just opened");
        let result = f(idx);
        if result.is_err() {
            *guard = None;
        }
        result.map_err(fehler("Index"))
    }

    /// Checks in O(K_roots) whether `quelle` exists, is allowed by `lesen`, and its `.jsonl`
    /// cache header stamp matches the current PDF file (reads only line 1, never full `.jsonl`).
    pub(crate) fn pdf_cache_aktuell(&self, quelle: &str) -> bool {
        let Ok(orte) = pdf_orte_vorbereiten(&self.vault) else {
            return false;
        };
        let Ok(darf) = lern_core::dateien::tutor_darf(&self.vault) else {
            return false;
        };
        let vault_echt = self.vault.root().canonicalize().ok();
        let Some(pdf_pfad) = pdf_vorhanden(quelle, &orte, vault_echt.as_deref(), &darf) else {
            return false;
        };
        let Some(kopf) = pdftext::kopf(&self.vault, &pdftext::index_pfad(quelle)) else {
            return false;
        };
        let Ok(meta) = std::fs::metadata(&pdf_pfad) else {
            return false;
        };
        let Ok(zeit) = meta.modified().and_then(|t| {
            t.duration_since(std::time::UNIX_EPOCH)
                .map_err(std::io::Error::other)
        }) else {
            return false;
        };
        kopf.stempel == format!("{}-{}", meta.len(), zeit.as_secs())
    }

    pub fn suche(&self, text: &str, anzahl: Option<usize>) -> ToolResult {
        self.suche_im_fach(text, anzahl, None)
    }

    /// [`Self::suche`] with the subject whose sources rank first (`fach`: its ID, QP1).
    pub fn suche_im_fach(
        &self,
        text: &str,
        anzahl: Option<usize>,
        fach: Option<&str>,
    ) -> ToolResult {
        let anzahl = anzahl.unwrap_or(STANDARD_ANZAHL).clamp(1, MAX_ANZAHL);
        let (zurueck, pdfs) =
            zurueckgehalten_schnell(&self.vault).map_err(fehler("Zurückgehaltene"))?;
        let mut pdf_kontext: Option<PdfKontext> = None;
        let (haupttreffer, mut hits) = self.with_index(|idx| {
            if self.index_extern_aktuell {
                // Warm-path: query Instant-Index v7 directly without `refresh()` or disk walks.
                let haupt_roh =
                    fach.and_then(|id| quellenrang::hauptskriptum(&self.vault, id).ok().flatten());
                let haupt_quelle = haupt_roh
                    .as_deref()
                    .and_then(|q| hauptskriptum_quelle_schnell(&self.vault, q));
                let mut haupttreffer = match haupt_quelle.as_deref() {
                    Some(q) => idx.search_weighted(
                        text,
                        1,
                        &SearchOptions {
                            fach: fach.map(str::to_string),
                            hauptskriptum: Some(q.to_string()),
                            pfad: Some(pdftext::index_pfad(q)),
                            ..SearchOptions::default()
                        },
                    )?,
                    None => Vec::new(),
                };
                // Fetch generously above `anzahl` because `search_fast`/`search_weighted` return
                // per-page PDF rows; if duplicate pages or blocked hits still saturate `fetch`
                // before `anzahl` allowed distinct hits (or a bare `hauptskriptum`) are found,
                // supplement with read-only `search_at` (SQL-deduplicated per PDF before LIMIT).
                let fetch = anzahl.saturating_mul(6).clamp(60, 250);
                let mut raw = match (fach, haupt_quelle.as_deref().or(haupt_roh.as_deref())) {
                    (None, None) => idx.search_fast(text, fetch)?,
                    (_, hq) => idx.search_weighted(
                        text,
                        fetch,
                        &SearchOptions {
                            fach: fach.map(str::to_string),
                            hauptskriptum: hq.map(str::to_string),
                            ..SearchOptions::default()
                        },
                    )?,
                };
                let gesaettigt = raw.len() >= fetch;
                let braucht_kontext =
                    gesaettigt || (haupttreffer.is_empty() && haupt_roh.is_some());
                if braucht_kontext && raw.iter().any(ist_pdf_treffer) && pdf_kontext.is_none() {
                    pdf_kontext = Some(PdfKontext::laden(&self.vault)?);
                }
                let ist_erlaubt = |h: &lern_core::index::Hit, ktx: Option<&PdfKontext>| -> bool {
                    if ist_pdf_treffer(h) {
                        let Some(q) = h.quelle.as_deref() else {
                            return false;
                        };
                        !steuerung::pdf_verdeckt(&pdfs, q) && ktx.is_some_and(|k| k.vorhanden(q))
                    } else {
                        (h.typ.as_deref() != Some("pruefung") || !self.verdeckt(&h.pfad))
                            && !Self::gesperrt(&zurueck, h.id.as_deref())
                            && (h.typ.as_deref() != Some("quelle")
                                || !self.quelle_verdeckt(&pdfs, &h.pfad))
                            && !steuerung::pdf_verdeckt(&pdfs, &h.pfad)
                    }
                };
                if gesaettigt {
                    let mut alle_gesehen: HashSet<String> = HashSet::new();
                    let mut gueltig_gesehen: HashSet<String> = HashSet::new();
                    for h in &raw {
                        let key = treffer_schluessel(h);
                        alle_gesehen.insert(key.clone());
                        if ist_erlaubt(h, pdf_kontext.as_ref()) {
                            gueltig_gesehen.insert(key);
                        }
                    }
                    let haupt_fehlt = haupttreffer.is_empty()
                        && haupt_roh.as_deref().is_some_and(|hq| {
                            !raw.iter().any(|h| {
                                ist_pdf_treffer(h)
                                    && h.quelle.as_deref().is_some_and(|q| {
                                        (q == hq || (!hq.contains('/') && pdf::name_von(q) == hq))
                                            && ist_erlaubt(h, pdf_kontext.as_ref())
                                    })
                            })
                        });
                    if gueltig_gesehen.len() < anzahl || haupt_fehlt {
                        let ergaenzung = anzahl.saturating_mul(3).max(MAX_ANZAHL);
                        for h in idx.search_at(text, ergaenzung, None)? {
                            if alle_gesehen.insert(treffer_schluessel(&h)) {
                                raw.push(h);
                            }
                        }
                        if pdf_kontext.is_none() && raw.iter().any(ist_pdf_treffer) {
                            pdf_kontext = Some(PdfKontext::laden(&self.vault)?);
                        }
                    }
                }
                // Bare `hauptskriptum` in a plain `.lern/pdf-ordner` (not in Datei-Vault): promote
                // only when uniquely matched among allowed PDF hits, without walking disk.
                if haupttreffer.is_empty() {
                    if let Some(hq) = haupt_roh.as_deref() {
                        let passt =
                            |q: &str| q == hq || (!hq.contains('/') && pdf::name_von(q) == hq);
                        let passend: BTreeSet<String> = raw
                            .iter()
                            .filter(|h| ist_pdf_treffer(h) && ist_erlaubt(h, pdf_kontext.as_ref()))
                            .filter_map(|h| h.quelle.as_deref())
                            .filter(|q| passt(q))
                            .map(str::to_string)
                            .collect();
                        if passend.len() == 1 {
                            let eindeutig = passend.into_iter().next().unwrap();
                            let (haupt, rest): (Vec<_>, Vec<_>) = raw.into_iter().partition(|h| {
                                ist_pdf_treffer(h) && h.quelle.as_deref() == Some(&eindeutig)
                            });
                            haupttreffer = haupt;
                            raw = rest;
                        }
                    }
                }
                Ok((haupttreffer, raw))
            } else {
                // Cold/default path: `refresh()` ran above; resolve `hauptskriptum` in O(K_roots)
                // without walking all PDF folders.
                let haupt_quelle = fach
                    .and_then(|id| quellenrang::hauptskriptum(&self.vault, id).ok().flatten())
                    .and_then(|quelle| hauptskriptum_quelle(&self.vault, &quelle));
                let haupttreffer = match haupt_quelle.as_deref() {
                    Some(q) => idx.search_at(text, 1, Some(&pdftext::index_pfad(q)))?,
                    None => Vec::new(),
                };
                Ok((haupttreffer, idx.search(text, anzahl)?))
            }
        })?;
        let haupttreffer =
            self.pdf_treffer(haupttreffer, text, fach, &pdfs, pdf_kontext.as_ref())?;
        if !haupttreffer.is_empty() {
            let haupt_quellen: HashSet<&str> = haupttreffer
                .iter()
                .filter_map(|t| t["quelle"].as_str())
                .collect();
            hits.retain(|hit| {
                !(ist_pdf_treffer(hit)
                    && hit
                        .quelle
                        .as_deref()
                        .is_some_and(|q| haupt_quellen.contains(q)))
            });
        }
        let (pdf_hits, hits): (Vec<_>, Vec<_>) = hits.into_iter().partition(ist_pdf_treffer);
        let dokumente = hits
            .into_iter()
            // The snippet of an exam kept back for the mock exam would give it away.
            .filter(|h| h.typ.as_deref() != Some("pruefung") || !self.verdeckt(&h.pfad))
            .filter(|h| !Self::gesperrt(&zurueck, h.id.as_deref()))
            // A source of such an exam names it by its title and path.
            .filter(|h| h.typ.as_deref() != Some("quelle") || !self.quelle_verdeckt(&pdfs, &h.pfad))
            // Hard-block any document whose filename matches a held-back or `aufgespart` exam.
            .filter(|h| !steuerung::pdf_verdeckt(&pdfs, &h.pfad))
            .map(|h| {
                json!({
                    "pfad": h.pfad,
                    "id": h.id,
                    "typ": h.typ,
                    "titel": h.titel,
                    "ausschnitt": h.ausschnitt,
                })
            });
        let mut treffer = haupttreffer;
        treffer.extend(dokumente);
        if !pdf_hits.is_empty() {
            treffer.extend(self.pdf_treffer(pdf_hits, text, fach, &pdfs, pdf_kontext.as_ref())?);
        }
        treffer.truncate(anzahl);
        if treffer.is_empty() {
            // A file the learner means may lie in a folder the app does not read (PDF-ORDNER-MEHRERE).
            return pretty(&json!({
                "treffer": treffer,
                "hinweis": format!("Nichts gefunden. Sucht der Nutzer ein PDF: {}", pdf::nicht_gefunden_hinweis(&self.vault)),
            }));
        }
        pretty(&json!({ "treffer": treffer }))
    }

    /// Lessons of an `unberuehrt` exam, hidden as the tutor hides them (`tutorsicht`).
    pub(crate) fn zurueckgehalten(&self) -> ToolResult<BTreeSet<Id>> {
        steuerung::zurueckgehaltene_lektionen(&self.vault).map_err(fehler("Zurückgehaltene"))
    }

    pub(crate) fn gesperrt(zurueck: &BTreeSet<Id>, id: Option<&str>) -> bool {
        id.and_then(|i| i.parse().ok())
            .is_some_and(|i| zurueck.contains(&i))
    }

    /// True for an exam kept back (`altpruefung::verdeckt`); such a file is never shown to a client.
    pub(crate) fn verdeckt(&self, rel: &str) -> bool {
        lesen::resolve(&self.vault, rel)
            .and_then(|p| frontmatter::read(&p))
            .is_ok_and(|d| d.get_str("typ") == Some("pruefung") && altpruefung::verdeckt(&d))
    }

    /// True for a source whose PDF is one of `pdfs` (`steuerung::zurueckgehaltene_pdfs`), and for
    /// one that cannot be read: better one hit too few than the name of an exam kept back.
    fn quelle_verdeckt(&self, pdfs: &BTreeSet<String>, rel: &str) -> bool {
        !pdfs.is_empty()
            && lesen::resolve(&self.vault, rel)
                .and_then(|p| frontmatter::read(&p))
                .map_or(true, |d| {
                    steuerung::pdf_verdeckt(pdfs, d.get_str("datei").unwrap_or_default())
                })
    }

    /// Hits in PDFs from Instant-Index v7 (`pdf`, `pdf_seite`, `toc`, `formel`): takes `quelle`,
    /// `seite` and `ausschnitt` directly from the index without per-hit `.jsonl` re-reads or
    /// `pdf::bestand()` walks. Held-back exams, `lesen: false` folders and deleted PDFs stay out.
    fn pdf_treffer(
        &self,
        hits: Vec<lern_core::index::Hit>,
        suche: &str,
        fach: Option<&str>,
        verdeckt: &BTreeSet<String>,
        kontext: Option<&PdfKontext>,
    ) -> ToolResult<Vec<Value>> {
        if hits.is_empty() {
            return Ok(Vec::new());
        }
        let eigener_kontext;
        let ktx = match kontext {
            Some(k) => k,
            None => {
                eigener_kontext = PdfKontext::laden(&self.vault).map_err(fehler("PDF-Ordner"))?;
                &eigener_kontext
            }
        };

        // Deduplicate multi-page/TOC/formula hits per PDF `quelle`, preferring confirmed pages
        // over weak hits while keeping rank order. Cache per-word index lookups across pages.
        let thema = thema_woerter(suche);
        let mut wort_cache: HashMap<(String, Vec<String>, String), WortTrefferCache> =
            HashMap::new();
        let mut gewaehlt: Vec<(String, lern_core::index::Hit, Option<u32>)> = Vec::new();
        let mut pos_je_quelle: HashMap<String, usize> = HashMap::new();
        for h in hits {
            let Some(quelle) = h.quelle.clone() else {
                continue;
            };
            if steuerung::pdf_verdeckt(verdeckt, &quelle) || !ktx.vorhanden(&quelle) {
                continue;
            }
            if let Some(&idx) = pos_je_quelle.get(&quelle) {
                if gewaehlt[idx].2.is_some() {
                    continue;
                }
            }
            let seite = h.seite.and_then(|s| {
                self.seite_bestaetigen(&h, &quelle, s, suche, &thema, &mut wort_cache)
            });
            if let Some(&idx) = pos_je_quelle.get(&quelle) {
                if gewaehlt[idx].2.is_none() && seite.is_some() {
                    gewaehlt[idx] = (quelle, h, seite);
                }
            } else {
                pos_je_quelle.insert(quelle.clone(), gewaehlt.len());
                gewaehlt.push((quelle, h, seite));
            }
        }
        if gewaehlt.is_empty() {
            return Ok(Vec::new());
        }
        // Once for all hits: per hit it cost minutes with thousands of files (card 3002), and
        // reusing `verdeckt` avoids re-loading `Gelesen` for `unberuehrt` exams on every search.
        let quellen_set: BTreeSet<&str> = gewaehlt.iter().map(|(q, _, _)| q.as_str()).collect();
        let kennungen = kennungen_schnell(&self.vault, &quellen_set).map_err(fehler("Dateien"))?;
        let mut treffer: Vec<Value> = gewaehlt
            .into_iter()
            .map(|(quelle, h, seite)| {
                let mut obj = json!({
                    "typ": "pdf",
                    "quelle": quelle,
                    "titel": h.titel,
                    "seite": seite,
                    "ausschnitt": h.ausschnitt,
                });
                if seite.is_none() {
                    obj["hinweis"] = json!(
                        "Nur schwacher Worttreffer — vor dem Zitieren mit `pdf_seiten` prüfen"
                    );
                }
                if let Some(k) = kennungen.get(quelle.as_str()) {
                    obj["kennung"] = json!(k.to_string());
                }
                obj
            })
            .collect();
        // QP1: the script of the reading plan before slides before the rest, whatever the search ranks.
        let rang = quellenrang_namen_schnell(&self.vault, fach);
        quellenrang::sortiere(&rang, &mut treffer, |t| {
            t["quelle"].as_str().unwrap_or_default()
        });
        Ok(treffer)
    }

    /// shortcut: caches per-word index lookups per PDF until `index.rs` exposes an `and_matched`
    /// flag or a page-scoped FTS check without trigram fallback (outside Karte 3347's 4-file boundary).
    /// Confirms whether `seite` truly carries the topic words of `suche` without full `.jsonl`
    /// parsing. Fast-paths when the snippet already confirms; otherwise filters out filler words /
    /// `KEIN_THEMA` first and queries each missing topic word at most once per `(pfad, typen, wort)`
    /// across all pages of the PDF (using `search_at(..., 1)` first to avoid 5000-candidate trigram
    /// scans when a word is absent or already hits `seite`).
    fn seite_bestaetigen(
        &self,
        hit: &lern_core::index::Hit,
        quelle: &str,
        seite: u32,
        suche: &str,
        thema: &[(String, String)],
        wort_cache: &mut HashMap<(String, Vec<String>, String), WortTrefferCache>,
    ) -> Option<u32> {
        if let Some(bestaetigt) = quelltext::treffende_seite(
            quelle,
            &[quelltext::SeitenText {
                seite,
                text: hit.ausschnitt.clone(),
            }],
            suche,
        ) {
            return Some(bestaetigt);
        }
        if thema.is_empty() {
            return None;
        }
        let inhalt = wort_tokens(&format!("{} {}", pdf::name_von(quelle), hit.ausschnitt));
        let mut schon = 0usize;
        let mut fehlend: Vec<(&str, &str)> = Vec::new();
        for (norm, orig) in thema {
            if inhalt.iter().any(|x| trifft_thema_wort(norm, x)) {
                schon += 1;
            } else if fehlend.len() < 16 {
                fehlend.push((norm.as_str(), orig.as_str()));
            }
        }
        let erforderlich = thema.len() / 2 + 1;
        let mut max_moeglich = schon + fehlend.len();
        if fehlend.is_empty() || max_moeglich < erforderlich {
            return None;
        }
        let ist_pdf_seite = matches!(hit.typ.as_deref(), Some("pdf" | "pdf_seite"));
        let typen: Vec<String> = match hit.typ.as_deref() {
            Some("pdf" | "pdf_seite") => vec!["pdf_seite".into(), "pdf".into()],
            Some(t) => vec![t.into()],
            None => Vec::new(),
        };
        let mut kombiniert = hit.ausschnitt.clone();
        for (norm, orig) in fehlend {
            if max_moeglich < erforderlich {
                break;
            }
            let key = (hit.pfad.clone(), typen.clone(), norm.to_string());
            let eintrag_ausschnitt: Option<String> = match wort_cache.get(&key) {
                Some(WortTrefferCache::Alle(map)) => map.get(&seite).cloned(),
                Some(WortTrefferCache::Eins(Some((s, txt)))) if *s == seite => Some(txt.clone()),
                cached => {
                    let schon_eins = cached.is_some();
                    let geladen = self.with_index_readonly(|idx| {
                        #[cfg(test)]
                        SEITE_BESTAETIGEN_ABFRAGEN.set(SEITE_BESTAETIGEN_ABFRAGEN.get() + 1);
                        if ist_pdf_seite && !schon_eins {
                            let erste = idx.search_at(orig, 1, Some(&hit.pfad))?;
                            match erste.into_iter().next() {
                                None => return Ok(WortTrefferCache::Alle(HashMap::new())),
                                Some(t) if t.seite == Some(seite) => {
                                    return Ok(WortTrefferCache::Eins(Some((seite, t.ausschnitt))));
                                }
                                Some(_) => {
                                    // Word exists on another page of this PDF: fetch full page map once.
                                    #[cfg(test)]
                                    SEITE_BESTAETIGEN_ABFRAGEN
                                        .set(SEITE_BESTAETIGEN_ABFRAGEN.get() + 1);
                                }
                            }
                        }
                        let treffer = idx.search_weighted(
                            orig,
                            1000,
                            &SearchOptions {
                                pfad: Some(hit.pfad.clone()),
                                typen: typen.clone(),
                                ..SearchOptions::default()
                            },
                        )?;
                        let mut map: HashMap<u32, String> = HashMap::new();
                        for t in treffer {
                            if let Some(s) = t.seite {
                                if !t.ausschnitt.is_empty() {
                                    map.entry(s)
                                        .and_modify(|e| {
                                            e.push(' ');
                                            e.push_str(&t.ausschnitt);
                                        })
                                        .or_insert(t.ausschnitt);
                                }
                            }
                        }
                        Ok(WortTrefferCache::Alle(map))
                    });
                    let Ok(wert) = geladen else {
                        return None;
                    };
                    let fund = match &wert {
                        WortTrefferCache::Alle(map) => map.get(&seite).cloned(),
                        WortTrefferCache::Eins(Some((s, txt))) if *s == seite => Some(txt.clone()),
                        WortTrefferCache::Eins(_) => None,
                    };
                    wort_cache.insert(key, wert);
                    fund
                }
            };
            if let Some(txt) = eintrag_ausschnitt.filter(|t| !t.is_empty()) {
                kombiniert.push(' ');
                kombiniert.push_str(&txt);
                if let Some(bestaetigt) = quelltext::treffende_seite(
                    quelle,
                    &[quelltext::SeitenText {
                        seite,
                        text: kombiniert.clone(),
                    }],
                    suche,
                ) {
                    return Some(bestaetigt);
                }
            } else {
                max_moeglich -= 1;
            }
        }
        None
    }

    /// Pages of a PDF's text, from `seite` on: at most [`PDF_SEITEN`] pages and
    /// [`PDF_ZEICHEN`] characters, so a script of 400 pages does not go out in one answer.
    pub fn lies_pdf(&self, quelle: &str, seite: Option<u32>) -> ToolResult {
        let quelle = quelle.trim();
        let ab = seite.unwrap_or(1).max(1);
        let nicht = || {
            format!("Fehler: Den Text von „{quelle}“ hat die App noch nicht gelesen (sie liest die PDF-Ordner im Hintergrund), oder es gibt dieses PDF nicht. `suche` findet gelesene PDFs. {}", pdf::nicht_gefunden_hinweis(&self.vault))
        };
        let (kopf, seiten) = match pdftext::lesen(&self.vault, quelle).map_err(fehler("PDF"))? {
            Some(t) => t,
            // Not read by the app yet (test F41): these pages now.
            None => pdftext::sofort(&self.vault, quelle, ab, PDF_SEITEN)
                .map_err(fehler("PDF"))?
                .ok_or_else(nicht)?,
        };
        // The text stays in the cache when its folder is kept from the tutor (switch `lesen`).
        if pdf::fund(&self.vault, &kopf.quelle)
            .map_err(fehler("PDF"))?
            .is_none()
        {
            return Err(nicht());
        }
        let mut teil: Vec<quelltext::SeitenText> = Vec::new();
        let mut zeichen = 0;
        for s in seiten.iter().filter(|s| s.seite >= ab).take(PDF_SEITEN) {
            zeichen += s.text.chars().count();
            if !teil.is_empty() && zeichen > PDF_ZEICHEN {
                break;
            }
            // A first page over the limit goes out cut, else it could never be read.
            let text: String = s.text.chars().take(PDF_ZEICHEN).collect();
            teil.push(quelltext::SeitenText {
                seite: s.seite,
                text,
            });
        }
        let weiter = seiten
            .iter()
            .map(|s| s.seite)
            .find(|n| teil.last().is_some_and(|l| *n > l.seite));
        pretty(&json!({
            "quelle": kopf.quelle,
            "titel": kopf.titel,
            "seiten_gesamt": kopf.seiten,
            "text_seiten": teil,
            "weiter_ab_seite": weiter,
            "hinweis": if teil.is_empty() && kopf.seiten > 0 && ab > kopf.seiten {
                format!("Das PDF hat nur {} Seiten.", kopf.seiten)
            } else if teil.is_empty() {
                format!("Dieses PDF hat ab Seite {ab} keine Textebene (Scan oder Handschrift). `zeige_pdf` öffnet es trotzdem.")
            } else {
                "Nur gelesen. `zeige_pdf` mit `quelle` und `seite` öffnet die Stelle in der App.".into()
            },
        }))
    }

    /// Targeted, stamp-validated page-range load (`pdf_seiten`) with explicit escalation for
    /// larger or whole-PDF requests. Delegates all rules and bounds to `lern_core::pdftext`.
    pub fn pdf_seiten(
        &self,
        quelle: &str,
        von: u32,
        bis: u32,
        eskalation: Option<bool>,
        zeige_pdf: bool,
    ) -> ToolResult {
        let quelle = quelle.trim();
        let nicht = || {
            format!(
                "Fehler: PDF „{quelle}“ wurde nicht gefunden oder kann nicht gelesen werden. {}",
                pdf::nicht_gefunden_hinweis(&self.vault)
            )
        };
        let abruf =
            pdftext::bereich_lesen(&self.vault, quelle, von, bis, eskalation.unwrap_or(false))
                .map_err(fehler("PDF"))?
                .ok_or_else(nicht)?;
        let mut hinweis = match (abruf.seiten.is_empty(), zeige_pdf) {
            (true, true) => format!(
                "In den Seiten {}–{} liegt keine Textebene (Scan oder Handschrift). `zeige_pdf` öffnet es trotzdem.",
                abruf.von, abruf.bis
            ),
            (true, false) => format!(
                "In den Seiten {}–{} liegt keine Textebene (Scan oder Handschrift).",
                abruf.von, abruf.bis
            ),
            (false, true) => {
                "Nur gelesen. `zeige_pdf` mit `quelle` und `seite` öffnet die Stelle in der App."
                    .into()
            }
            (false, false) => "Nur still gelesen (kein automatischer Bühnenwechsel).".into(),
        };
        if abruf.bis_begrenzt {
            hinweis.push_str(&format!(
                " Bereich auf das PDF-Ende begrenzt ({} Seiten).",
                abruf.kopf.seiten
            ));
        }
        if let Some(weiter) = abruf.weiter_ab_seite {
            hinweis.push_str(&format!(
                " Teilantwort abgeschnitten; weiter ab Seite {weiter} mit `eskalation: true`."
            ));
        }
        pretty(&json!({
            "quelle": abruf.kopf.quelle,
            "titel": abruf.kopf.titel,
            "seiten_gesamt": abruf.kopf.seiten,
            "von": abruf.von,
            "bis": abruf.bis,
            "eskaliert": abruf.eskaliert,
            "abgeschnitten": abruf.abgeschnitten,
            "weiter_ab_seite": abruf.weiter_ab_seite,
            "bis_begrenzt": abruf.bis_begrenzt,
            "aus_cache": abruf.aus_cache,
            "text_seiten": abruf.seiten,
            "hinweis": hinweis,
        }))
    }

    pub fn lies(&self, id: Option<&str>, pfad: Option<&str>) -> ToolResult {
        let id = id.map(str::trim).filter(|s| !s.is_empty());
        let pfad = pfad.map(str::trim).filter(|s| !s.is_empty());
        let (rel, weitere) = match (id, pfad) {
            (Some(id), None) => {
                let id: Id = id
                    .parse()
                    .map_err(|_| "Fehler: id ist keine gültige ID (ULID).".to_string())?;
                let id = id.to_string();
                let mut paths = self.with_index(|idx| idx.paths_of(&id))?.into_iter();
                let first = paths
                    .next()
                    .ok_or_else(|| format!("Fehler: Kein Objekt mit der ID {id} gefunden."))?;
                (first, paths.collect::<Vec<_>>())
            }
            (None, Some(pfad)) => (pfad.to_string(), Vec::new()),
            _ => return Err("Fehler: Gib genau eines von id oder pfad an.".into()),
        };
        // A path from the index goes through the same checks as one from the caller.
        let gelesen = lesen::read(&self.vault, &rel).map_err(fehler("Lesen"))?;
        let doc = frontmatter::parse(&gelesen.inhalt).ok();
        let feld = |key: &str| {
            doc.as_ref()
                .and_then(|d| d.get_str(key))
                .map(str::to_string)
        };
        // An exam kept back for the mock exam stays unseen, also for an AI that would
        // otherwise read it out or build tasks from it (FORMAT.md, "pruefung").
        if feld("typ").as_deref() == Some("pruefung")
            && doc.as_ref().is_some_and(altpruefung::verdeckt)
        {
            return Err(format!(
                "Fehler: {} ist als `unberuehrt` markiert und bleibt für die Probeprüfung verdeckt.",
                gelesen.pfad
            ));
        }
        if feld("typ").as_deref() == Some("lektion")
            && Self::gesperrt(&self.zurueckgehalten()?, feld("id").as_deref())
        {
            return Err(ZURUECK.into());
        }
        // A source of an exam kept back would name it by its title and file name.
        if feld("typ").as_deref() == Some("quelle")
            && steuerung::pdf_verdeckt(
                &steuerung::zurueckgehaltene_pdfs(&self.vault)
                    .map_err(fehler("Zurückgehaltene"))?,
                &feld("datei").unwrap_or_default(),
            )
        {
            return Err(
                "Fehler: Diese Quelle gehört zu einer zurückgehaltenen Prüfung und bleibt verdeckt."
                    .into(),
            );
        }
        pretty(&json!({
            "pfad": gelesen.pfad,
            "id": feld("id"),
            "typ": feld("typ"),
            "titel": feld("titel"),
            // What `aendern` asks for: proof of which version a change builds on.
            "stand": bruecke::stand(gelesen.inhalt.as_bytes()),
            "inhalt": gelesen.inhalt,
            // Several files claim this ID; the caller should know the answer is ambiguous.
            "weitere_pfade": weitere,
        }))
    }

    pub fn eingang_vorschlag(&self, vorschlag: &eingang::Vorschlag, w: &Wunsch) -> ToolResult {
        self.schreiben_frei(w)?;
        if w.trocken {
            eingang::pruefe(vorschlag, QUELLE).map_err(fehler("Vorschlag"))?;
            return pretty(&json!({
                "gespeichert": false,
                "trocken": true,
                "hinweis": "Trockenlauf ohne Fehler, nichts gespeichert.",
            }));
        }
        let _sperre = self.sperre(w)?;
        let g = eingang::write(&self.vault, vorschlag, QUELLE).map_err(fehler("Vorschlag"))?;
        let datei = self.vault.root().join(&g.pfad);
        let geschrieben = std::fs::read(&datei).unwrap_or_default();
        self.spur_oder_zurueck(
            SpurNeu {
                werkzeug: "eingang_vorschlag".into(),
                aktion: "neu".into(),
                pfad: g.pfad.clone(),
                id: Some(g.id.to_string()),
                client: w.client.clone(),
                ..SpurNeu::default()
            },
            &datei,
            &geschrieben,
            None,
        )?;
        pretty(&json!({
            "id": g.id.to_string(),
            "pfad": g.pfad,
            "gespeichert": true,
            "hinweis": "Vorschlag liegt im Eingang und wartet auf Bestätigung in der App.",
        }))
    }

    /// The trail of a write the core already did. Without its line the write is taken back.
    pub(crate) fn spur_oder_zurueck(
        &self,
        s: SpurNeu,
        datei: &std::path::Path,
        geschrieben: &[u8],
        vorher: Option<&[u8]>,
    ) -> ToolResult<()> {
        let pfad = s.pfad.clone();
        bruecke::spur_anhaengen(&self.vault, &s).map_err(|e| {
            let liegen = match zuruecknehmen(datei, geschrieben, vorher) {
                Ok(()) => Vec::new(),
                Err(grund) => vec![format!("{pfad} ({grund})")],
            };
            spur_gescheitert(e, &liegen)
        })
    }

    pub fn schreibspur(&self, anzahl: Option<usize>) -> ToolResult {
        let anzahl = anzahl.unwrap_or(STANDARD_SPUR).clamp(1, MAX_SPUR);
        let liste = bruecke::spur_lesen(&self.vault, anzahl).map_err(fehler("Spur"))?;
        pretty(&json!({ "anzahl": liste.len(), "spur": liste }))
    }

    /// Read-only overview. Git is asked only about local state (`status`, `rev-list`
    /// against the last fetched remote branch); nothing here contacts the network.
    pub fn status(&self) -> ToolResult {
        let info = self.vault.info();
        let dateien = self.vault.stats().map_err(fehler("Status"))?;
        let geraet = self.vault.device().map_err(fehler("Status"))?;
        let eingang = eingang::counts(&self.vault).map_err(fehler("Status"))?;
        let index = match self.with_index(|idx| idx.count()) {
            Ok(n) => json!(n),
            Err(e) => json!({ "fehler": e }),
        };
        let git = if self.vault.root().join(".git").exists() {
            match GitSync::new(self.vault.root()).status() {
                Ok(s) => json!({
                    "branch": s.branch,
                    "geaendert": s.changed.len(),
                    "voraus": s.ahead,
                    "zurueck": s.behind,
                }),
                Err(e) => json!({ "fehler": e.to_string() }),
            }
        } else {
            Value::Null
        };
        let sperre = self.schreibsperre_grund();
        pretty(&json!({
            "vault": { "id": info.id.to_string(), "schema": info.schema },
            "schreiben": { "erlaubt": sperre.is_none(), "grund": sperre },
            "geraet": geraet,
            "dateien": dateien,
            "eingang": eingang,
            "index_eintraege": index,
            "git": git,
        }))
    }
}

pub(crate) fn fehler(was: &'static str) -> impl Fn(lern_core::Error) -> String {
    move |e| format!("Fehler ({was}): {e}")
}

fn ist_pdf_treffer(h: &lern_core::index::Hit) -> bool {
    matches!(
        h.typ.as_deref(),
        Some("pdf" | "pdf_seite" | "toc" | "formel")
    )
}

fn treffer_schluessel(h: &lern_core::index::Hit) -> String {
    if ist_pdf_treffer(h) {
        if let Some(q) = &h.quelle {
            return format!("pdf:{q}");
        }
    }
    format!("doc:{}", h.pfad)
}

/// shortcut: fast local helper until `steuerung.rs` exposes a combined non-`Gelesen` fastpath
/// (outside Karte 3347's 4-file boundary).
/// Computes `(zurueckgehaltene_lektionen, zurueckgehaltene_pdfs)` in one pass from exam files,
/// cached session logs, and Cortex `aufgespart` lists without loading all cards/reviews/progress.
fn zurueckgehalten_schnell(vault: &Vault) -> lern_core::Result<(BTreeSet<Id>, BTreeSet<String>)> {
    let mut pruefungen = Vec::new();
    match std::fs::read_dir(vault.path("faecher")) {
        Ok(entries) => {
            for entry in entries.flatten() {
                if let Ok((p, _)) = altpruefung::lade_fach(&entry.path()) {
                    pruefungen.extend(p);
                }
            }
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => {
            return Err(lern_core::Error::Io {
                path: vault.path("faecher"),
                source: e,
            })
        }
    }
    let pdfs_von = |p: &altpruefung::Pruefung| -> Vec<String> {
        p.link
            .iter()
            .chain(p.teilaufgaben.iter().filter_map(|t| t.link.as_ref()))
            .filter_map(|l| pdf::verweis(l))
            .map(|v| v.datei.to_lowercase())
            .collect()
    };
    let braucht_sitzungen = pruefungen.iter().any(|p| {
        p.unberuehrt
            && (p.teilaufgaben.iter().any(|t| !t.lektionen.is_empty()) || !pdfs_von(p).is_empty())
    });
    let abgegeben: BTreeSet<Id> = if braucht_sitzungen {
        let sitzungen = zuruecksetzen::lesen(vault, "sitzungen", Sicht::Alles)?;
        probepruefung::probe_ids(&sitzungen.events)
            .into_iter()
            .filter(|(probe, _, _)| {
                probepruefung::stand(&sitzungen.events, *probe, None)
                    .is_some_and(|s| s.phase == probepruefung::Phase::Abgegeben)
            })
            .map(|(_, pruefung, _)| pruefung)
            .collect()
    } else {
        BTreeSet::new()
    };
    let mut lektionen = BTreeSet::new();
    let mut pdfs = BTreeSet::new();
    for p in pruefungen
        .iter()
        .filter(|p| p.unberuehrt && !abgegeben.contains(&p.id))
    {
        for l in p
            .teilaufgaben
            .iter()
            .flat_map(|t| &t.lektionen)
            .filter_map(|l| l.parse().ok())
        {
            lektionen.insert(l);
        }
        pdfs.extend(pdfs_von(p));
    }
    pdfs.extend(cortex::aufgesparte_pdfs(vault)?);
    Ok((lektionen, pdfs))
}

/// Filler words and non-topic terms excluded by `quelltext::treffende_seite`
/// (`inhalte::FUELLWOERTER` and `quelltext::KEIN_THEMA`), mirrored here so `seite_bestaetigen`
/// never wastes index queries on stop words or lets them fill the missing-word budget.
const FUELLWOERTER_SUCHE: &[&str] = &[
    "aber",
    "alles",
    "and",
    "auch",
    "aufgabe",
    "basics",
    "bei",
    "beispiel",
    "bitte",
    "blatt",
    "das",
    "dem",
    "den",
    "der",
    "des",
    "die",
    "ein",
    "eine",
    "einem",
    "einen",
    "einer",
    "einfuehrung",
    "for",
    "formel",
    "formeln",
    "fuer",
    "grundlagen",
    "ich",
    "introduction",
    "ist",
    "kapitel",
    "lernen",
    "mal",
    "mehr",
    "mein",
    "meine",
    "meinen",
    "meiner",
    "mir",
    "mit",
    "noch",
    "oder",
    "seite",
    "sind",
    "skript",
    "skripte",
    "skripten",
    "skriptum",
    "steht",
    "the",
    "theorie",
    "theory",
    "ueber",
    "uebung",
    "und",
    "vault",
    "verstehen",
    "von",
    "vorlesung",
    "was",
    "wie",
    "will",
    "wissen",
    "with",
    "zum",
    "zur",
];

enum WortTrefferCache {
    Eins(Option<(u32, String)>),
    Alle(HashMap<u32, String>),
}

fn falte_thema_wort(wort: &str) -> String {
    wort.to_lowercase()
        .replace('ä', "ae")
        .replace('ö', "oe")
        .replace('ü', "ue")
        .replace('ß', "ss")
}

fn wort_tokens(text: &str) -> Vec<String> {
    falte_thema_wort(text)
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.chars().count() >= 3)
        .map(str::to_string)
        .collect()
}

fn thema_woerter(suche: &str) -> Vec<(String, String)> {
    let mut gesehen: HashSet<String> = HashSet::new();
    let mut out = Vec::new();
    for orig in suche.split(|c: char| !c.is_alphanumeric()) {
        let norm = falte_thema_wort(orig);
        if norm.chars().count() >= 3
            && !FUELLWOERTER_SUCHE.contains(&norm.as_str())
            && gesehen.insert(norm.clone())
        {
            out.push((norm, orig.to_string()));
        }
    }
    out
}

fn trifft_thema_wort(w: &str, x: &str) -> bool {
    w == x
        || (w.chars().count() >= 4 && x.contains(w))
        || (x.chars().count() >= 5 && w.starts_with(x))
}

struct PdfKontext {
    orte: Vec<(PathBuf, Option<PathBuf>, bool)>,
    vault_echt: Option<PathBuf>,
    darf: Box<dyn Fn(&Path) -> bool>,
}

impl PdfKontext {
    fn laden(vault: &Vault) -> lern_core::Result<Self> {
        Ok(Self {
            orte: pdf_orte_vorbereiten(vault)?,
            vault_echt: vault.root().canonicalize().ok(),
            darf: Box::new(lern_core::dateien::tutor_darf(vault)?),
        })
    }

    fn vorhanden(&self, quelle: &str) -> bool {
        pdf_vorhanden(quelle, &self.orte, self.vault_echt.as_deref(), &self.darf).is_some()
    }
}

fn gueltiger_datei_pfad(pfad: &str) -> bool {
    let laufwerk =
        pfad.len() >= 2 && pfad.as_bytes()[0].is_ascii_alphabetic() && pfad.as_bytes()[1] == b':';
    !pfad.is_empty()
        && !laufwerk
        && !pfad.contains('\\')
        && !pfad.contains('\0')
        && pfad
            .split('/')
            .all(|seg| !seg.is_empty() && !seg.starts_with('.'))
}

fn datei_pfade_fuer_vault(
    events: &[log::Event],
    vault_id: Id,
) -> std::collections::BTreeMap<Id, String> {
    fn text<'a>(e: &'a log::Event, k: &str) -> Option<&'a str> {
        e.get(k).and_then(Value::as_str)
    }
    let id_von = |e: &log::Event, k: &str| text(e, k)?.parse::<Id>().ok();
    let mut je_id: std::collections::BTreeMap<Id, String> = std::collections::BTreeMap::new();
    for e in events {
        if id_von(e, "vault") != Some(vault_id) {
            continue;
        }
        match text(e, "art") {
            Some("datei_neu") => {
                if let (Some(id), Some(pfad)) = (
                    id_von(e, "datei"),
                    text(e, "pfad").filter(|p| gueltiger_datei_pfad(p)),
                ) {
                    je_id.entry(id).or_insert_with(|| pfad.to_string());
                }
            }
            Some("datei_verschoben") => {
                if let (Some(id), Some(nach)) = (
                    id_von(e, "datei"),
                    text(e, "nach").filter(|p| gueltiger_datei_pfad(p)),
                ) {
                    if let Some(p) = je_id.get_mut(&id) {
                        *p = nach.to_string();
                    }
                }
            }
            _ => {}
        }
    }
    je_id
}

/// shortcut: fast local replay until `dateien.rs` exposes a `pub` metadata lookup without `stat`
/// (outside Karte 3347's 4-file boundary).
/// Looks up Datei-Vault IDs (`kennung`) for already-filtered PDF paths directly from the cached
/// `dateien/` log and `lesen` switches without re-running `steuerung::zurueckgehaltene_pdfs`.
fn kennungen_schnell(
    vault: &Vault,
    pfade: &BTreeSet<&str>,
) -> lern_core::Result<std::collections::BTreeMap<String, Id>> {
    let mut out = std::collections::BTreeMap::new();
    if pfade.is_empty() {
        return Ok(out);
    }
    let vaults: Vec<dateien::DateiVault> = dateien::vaults(vault)?
        .into_iter()
        .filter(|d| d.pfad.is_some())
        .collect();
    if vaults.is_empty() {
        return Ok(out);
    }
    let events = log::read_shared(&vault.path(dateien::ORDNER))?;
    let gesucht_klein: HashMap<String, Vec<&str>> = if cfg!(windows) {
        let mut m: HashMap<String, Vec<&str>> = HashMap::new();
        for &p in pfade {
            m.entry(p.to_lowercase()).or_default().push(p);
        }
        m
    } else {
        HashMap::new()
    };
    for dv in vaults {
        let darf = dateien::lesen_erlaubt(vault, dv.id)?;
        for (id, pfad) in datei_pfade_fuer_vault(&events.events, dv.id) {
            let eltern = pfad.rsplit_once('/').map_or("", |(o, _)| o);
            if cfg!(windows) {
                if let Some(treffer) = gesucht_klein.get(&pfad.to_lowercase()) {
                    if darf(eltern) {
                        for &q in treffer {
                            out.entry(q.to_string()).or_insert(id);
                        }
                    }
                }
            } else if pfade.contains(pfad.as_str()) && darf(eltern) {
                out.entry(pfad).or_insert(id);
            }
        }
    }
    Ok(out)
}

/// shortcut: fast local helper until `quellenrang.rs` exposes a light ordering without full
/// `uebersicht::faecher` progress/card loading (outside Karte 3347's 4-file boundary).
/// Reading-plan source priority order (`rangfolge` + reading section links) read directly from
/// `faecher/*/fach.md` + `leseplan.md`, matching exact subject IDs and title order.
fn quellenrang_namen_schnell(vault: &Vault, fach: Option<&str>) -> Vec<String> {
    let kurz = |name: &str| -> String {
        name.split('#')
            .next()
            .unwrap_or_default()
            .rsplit(['/', '\\'])
            .next()
            .unwrap_or_default()
            .trim()
            .to_lowercase()
    };
    let mut ordner: Vec<(bool, String, String, PathBuf)> = std::fs::read_dir(vault.path("faecher"))
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .filter_map(|e| {
            let pfad = e.path();
            let doc = frontmatter::read(&pfad.join("fach.md")).ok()?;
            if doc.get_str("typ") != Some("fach") {
                return None;
            }
            let id = doc.get_str("id")?.to_string();
            let titel = doc.get_str("titel").unwrap_or_default().to_lowercase();
            let ist_fach = fach.is_some_and(|f| id == f);
            Some((!ist_fach, titel, id, pfad))
        })
        .collect();
    ordner.sort_by(|a, b| {
        a.0.cmp(&b.0)
            .then_with(|| a.1.cmp(&b.1))
            .then_with(|| a.2.cmp(&b.2))
    });
    let mut aus = Vec::new();
    let mut ein = |n: String| {
        if !n.is_empty() && !aus.contains(&n) {
            aus.push(n);
        }
    };
    for (_, _, _, pfad) in ordner {
        let Ok(doc) = frontmatter::read(&pfad.join(leseplan::DATEI)) else {
            continue;
        };
        if let Some(seq) = doc
            .meta
            .get("rangfolge")
            .and_then(serde_yaml::Value::as_sequence)
        {
            for n in seq.iter().filter_map(serde_yaml::Value::as_str) {
                ein(kurz(n));
            }
        }
        for eintrag in doc
            .meta
            .get("abschnitte")
            .and_then(serde_yaml::Value::as_sequence)
            .into_iter()
            .flatten()
            .filter_map(serde_yaml::Value::as_mapping)
        {
            if eintrag
                .get("art")
                .and_then(serde_yaml::Value::as_str)
                .map(str::trim)
                == Some("video")
            {
                continue;
            }
            if let Some(link) = eintrag.get("link").and_then(serde_yaml::Value::as_str) {
                if let Some(leseplan::Link::Datei(rel)) = leseplan::link_lesen(link) {
                    let k = kurz(&rel);
                    if k.ends_with(".pdf") {
                        ein(k);
                    }
                }
            }
        }
    }
    aus
}

fn pdf_orte_vorbereiten(vault: &Vault) -> lern_core::Result<Vec<(PathBuf, Option<PathBuf>, bool)>> {
    Ok(pdf::orte(vault)?
        .into_iter()
        .enumerate()
        .map(|(i, ort)| {
            let echt = ort.canonicalize().ok();
            (ort, echt, i == 0)
        })
        .collect())
}

fn ohne_symlink_ordner(ort: &Path, quelle: &str) -> bool {
    let mut cur = ort.to_path_buf();
    let mut teile = quelle.split('/').peekable();
    while let Some(teil) = teile.next() {
        if teile.peek().is_none() {
            break;
        }
        cur.push(teil);
        if !std::fs::symlink_metadata(&cur).is_ok_and(|m| m.is_dir()) {
            return false;
        }
    }
    true
}

/// Checks in O(K_roots) whether `quelle` exists on disk under a configured PDF root without
/// traversing symlinks, escaping the root, or violating a `lesen: false` switch.
fn pdf_vorhanden(
    quelle: &str,
    orte: &[(PathBuf, Option<PathBuf>, bool)],
    vault_echt: Option<&Path>,
    darf: &impl Fn(&Path) -> bool,
) -> Option<PathBuf> {
    if !pdf::gueltige_quelle(quelle) || quelle.matches('/').count() > 12 {
        return None;
    }
    for (ort, basis_echt, ist_eigen) in orte {
        let pfad = ort.join(quelle);
        if !std::fs::symlink_metadata(&pfad).is_ok_and(|m| m.is_file())
            || !ohne_symlink_ordner(ort, quelle)
        {
            continue;
        }
        let (Some(basis), Ok(echt)) = (basis_echt.as_ref(), pfad.canonicalize()) else {
            continue;
        };
        if !echt.starts_with(basis) {
            continue;
        }
        if !*ist_eigen {
            if vault_echt.is_some_and(|v| echt.starts_with(v)) {
                continue;
            }
            if !darf(&pfad) {
                continue;
            }
        }
        return Some(pfad);
    }
    None
}

/// Resolves a configured `hauptskriptum` to its relative `quelle` without walking PDF folders:
/// first in O(K_roots) directly under configured roots, then for bare filenames uniquely via
/// known Datei-Vault records in memory.
fn hauptskriptum_quelle_schnell(vault: &Vault, quelle: &str) -> Option<String> {
    let orte = pdf_orte_vorbereiten(vault).ok()?;
    let vault_echt = vault.root().canonicalize().ok();
    let darf = lern_core::dateien::tutor_darf(vault).ok()?;
    if pdf_vorhanden(quelle, &orte, vault_echt.as_deref(), &darf).is_some() {
        return Some(quelle.to_string());
    }
    if quelle.contains('/') {
        return None;
    }
    let vaults: Vec<dateien::DateiVault> = dateien::vaults(vault)
        .ok()?
        .into_iter()
        .filter(|d| d.pfad.is_some())
        .collect();
    if vaults.is_empty() {
        return None;
    }
    let events = log::read_shared(&vault.path(dateien::ORDNER)).ok()?;
    let mut treffer: Vec<String> = Vec::new();
    for dv in vaults {
        for pfad in datei_pfade_fuer_vault(&events.events, dv.id).into_values() {
            if pdf::name_von(&pfad) == quelle
                && pdf_vorhanden(&pfad, &orte, vault_echt.as_deref(), &darf).is_some()
                && !treffer.contains(&pfad)
            {
                treffer.push(pfad);
            }
        }
    }
    if treffer.len() == 1 {
        treffer.pop()
    } else {
        None
    }
}

/// Resolves a configured `hauptskriptum` to its relative `quelle` in O(K_roots), falling back to
/// `pdf_bestand` only for bare file names nested inside plain PDF folders.
fn hauptskriptum_quelle(vault: &Vault, quelle: &str) -> Option<String> {
    if let Some(q) = hauptskriptum_quelle_schnell(vault, quelle) {
        return Some(q);
    }
    if quelle.contains('/') {
        return None;
    }
    let funde = pdf_bestand(vault).ok()?;
    pdf::fund_in(vault, quelle, &funde)
        .ok()?
        .map(|fund| fund.quelle)
}

#[cfg(test)]
thread_local! {
    /// Walks of the PDF folders in this thread, for the test that a search does zero.
    static BESTAND: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
    /// Number of `Index::open` calls performed on this thread via `Werkzeuge::with_index`.
    static INDEX_OPENS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
    /// Number of index queries executed by `seite_bestaetigen` on this thread.
    static SEITE_BESTAETIGEN_ABFRAGEN: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

fn pdf_bestand(vault: &Vault) -> lern_core::Result<Vec<pdf::Fund>> {
    #[cfg(test)]
    BESTAND.set(BESTAND.get() + 1);
    pdf::bestand(vault)
}

pub(crate) fn pretty(value: &Value) -> ToolResult {
    serde_json::to_string_pretty(value).map_err(|e| format!("Fehler (JSON): {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn setup() -> (tempfile::TempDir, Werkzeuge) {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        bruecke::schreiben_setzen(&vault, true).unwrap();
        fs::write(
            dir.path().join("notizen/01JC8Z5Q6V3T9X0M2K4N7R8S1A-bloch.md"),
            "---\nid: 01JC8Z5Q6V3T9X0M2K4N7R8S1A\ntyp: notiz\nschema: 1\ntitel: Bloch-Theorem\n---\nPeriodische Potentiale.\n",
        )
        .unwrap();
        (dir, Werkzeuge::new(vault))
    }

    fn parse(text: &str) -> Value {
        serde_json::from_str(text).unwrap()
    }

    /// QP1: the file of the reading plan comes before slides, though both hold the word.
    #[test]
    fn the_script_of_the_reading_plan_is_found_before_slides() {
        use lern_core::objekte::{self, Typ};
        let (_d, w) = setup();
        let drive = tempfile::tempdir().unwrap();
        fs::create_dir_all(drive.path().join("Optik")).unwrap();
        for n in ["Folien.pdf", "Hauptskript.pdf"] {
            fs::write(drive.path().join("Optik").join(n), "pdf").unwrap();
        }
        pdf::ordner_hinzufuegen(&w.vault, drive.path()).unwrap();
        for n in ["Optik/Folien.pdf", "Optik/Hauptskript.pdf"] {
            let s = [quelltext::SeitenText {
                seite: 3,
                text: "Brewster-Winkel".into(),
            }];
            pdftext::ablegen(&w.vault, n, &s).unwrap();
        }
        let fach = objekte::create(&w.vault, Typ::Fach, "Optik", None).unwrap();
        fs::write(
            fach.path.parent().unwrap().join("leseplan.md"),
            format!(
                "---\nid: 01M61H2CE45YKR6N0PCTWSMM3D\ntyp: leseplan\nschema: 1\ntitel: Skript\nfach: {}\nabschnitte:\n- nr: '1'\n  titel: Eins\n  link: Hauptskript.pdf#page=1\n---\n",
                fach.id().unwrap()
            ),
        )
        .unwrap();
        let t = parse(&w.suche("Brewster-Winkel", None).unwrap());
        let quellen: Vec<_> = t["treffer"]
            .as_array()
            .unwrap()
            .iter()
            .map(|h| h["quelle"].as_str().unwrap())
            .collect();
        assert_eq!(
            quellen,
            ["Optik/Hauptskript.pdf", "Optik/Folien.pdf"],
            "{t}"
        );
    }

    #[test]
    fn the_configured_main_script_is_searched_before_the_result_limit() {
        use lern_core::objekte::{self, Typ};

        use crate::bauen::Art;
        use crate::schreiben::{Wunsch, Ziel};

        let (_d, w) = setup();
        let drive = tempfile::tempdir().unwrap();
        let fach = objekte::create(&w.vault, Typ::Fach, "Optik", None).unwrap();
        let fach_id = fach.id().unwrap().to_string();
        let datei = fach.path;
        let text = fs::read_to_string(&datei).unwrap();
        let neu = text.replacen("\n---\n", "\nhauptskriptum: Optik/Kurs.pdf\n---\n", 1);
        let antwort = w
            .text_schreiben(
                Art::Fach,
                Ziel::Vault,
                &neu,
                &Wunsch {
                    aendern: true,
                    stand: Some(bruecke::stand(text.as_bytes())),
                    ..Wunsch::default()
                },
            )
            .unwrap();
        assert!(
            fs::read_to_string(datei)
                .unwrap()
                .contains("hauptskriptum:"),
            "{antwort}"
        );
        fs::create_dir(drive.path().join("Optik")).unwrap();
        pdf::ordner_hinzufuegen(&w.vault, drive.path()).unwrap();

        for (quelle, text) in [
            ("Optik/Kurs.pdf", "Wandernde Strahlen und Interferenz"),
            ("Interferenz.pdf", "Interferenz und Beugung"),
        ] {
            fs::write(drive.path().join(quelle), "pdf").unwrap();
            pdftext::ablegen(
                &w.vault,
                quelle,
                &[quelltext::SeitenText {
                    seite: 1,
                    text: text.into(),
                }],
            )
            .unwrap();
        }

        let quelle = |suchwort| {
            parse(&w.suche_im_fach(suchwort, Some(1), Some(&fach_id)).unwrap())["treffer"][0]
                ["quelle"]
                .clone()
        };
        assert_eq!(
            parse(&w.suche("Interferenz", Some(1)).unwrap())["treffer"][0]["quelle"],
            "Interferenz.pdf"
        );
        assert_eq!(quelle("Interferenz"), "Optik/Kurs.pdf");
        assert_eq!(quelle("Beugung"), "Interferenz.pdf");

        // IDX-02 (Karte 3347): direct O(K_roots) checks replace full `pdf::bestand()` walks.
        let gaenge = |fach: Option<&str>| {
            let vorher = BESTAND.get();
            let t = parse(&w.suche_im_fach("Interferenz", None, fach).unwrap());
            assert_eq!(t["treffer"].as_array().unwrap().len(), 2, "{t}");
            BESTAND.get() - vorher
        };
        assert_eq!(gaenge(Some(&fach_id)), 0);
        assert_eq!(gaenge(None), 0);
        // The walk is of this search only: a file deleted since is no hit.
        fs::remove_file(drive.path().join("Interferenz.pdf")).unwrap();
        assert_eq!(quelle("Beugung"), Value::Null);
    }

    /// Card 3067: disabling `lesen` while a search with `fach` is waiting on or refreshing the
    /// index must take effect in the same search, not leak a locked PDF from a pre-index walk.
    #[test]
    fn disabling_lesen_while_waiting_for_index_blocks_locked_pdfs_immediately() {
        use lern_core::dateien::{self, Schalter};
        use lern_core::objekte::{self, Typ};
        use std::sync::mpsc;
        use std::time::Duration;

        let (_d, w) = setup();
        w.vault.set_device("pc").unwrap();
        let drive = tempfile::tempdir().unwrap();
        fs::create_dir(drive.path().join("Optik")).unwrap();
        fs::create_dir(drive.path().join("Privat")).unwrap();
        for quelle in ["Optik/Kurs.pdf", "Privat/Geheim.pdf"] {
            fs::write(drive.path().join(quelle), "pdf").unwrap();
        }
        let dv = dateien::einrichten(&w.vault, drive.path()).unwrap().id;
        dateien::einlesen(&w.vault, dv).unwrap();
        for (quelle, text) in [
            ("Optik/Kurs.pdf", "Interferenz im Hauptskript"),
            ("Privat/Geheim.pdf", "Interferenz im privaten PDF"),
        ] {
            pdftext::ablegen(
                &w.vault,
                quelle,
                &[quelltext::SeitenText {
                    seite: 1,
                    text: text.into(),
                }],
            )
            .unwrap();
        }

        let fach = objekte::create(&w.vault, Typ::Fach, "Optik", None).unwrap();
        let fach_id = fach.id().unwrap().to_string();
        let text = fs::read_to_string(&fach.path).unwrap();
        let neu = text.replacen("\n---\n", "\nhauptskriptum: Optik/Kurs.pdf\n---\n", 1);
        fs::write(&fach.path, neu).unwrap();

        // Warm up the index and verify both PDFs are found while `lesen` is on.
        let vorher = parse(
            &w.suche_im_fach("Interferenz", None, Some(&fach_id))
                .unwrap(),
        );
        assert_eq!(vorher["treffer"].as_array().unwrap().len(), 2, "{vorher}");

        let suche_waehrend_sperre = |ordner: &str| {
            let guard = w.index.lock().unwrap();
            let (tx, rx) = mpsc::channel();
            let w2 = w.clone();
            let fach2 = fach_id.clone();
            let handle = std::thread::spawn(move || {
                tx.send(()).unwrap();
                w2.suche_im_fach("Interferenz", None, Some(&fach2)).unwrap()
            });
            rx.recv().unwrap();
            // Let the worker reach `with_index` (before the fix, `pdf_bestand` already ran here).
            std::thread::sleep(Duration::from_millis(50));
            dateien::schalter_setzen(&w.vault, dv, ordner, Schalter::Lesen, false).unwrap();
            drop(guard);
            handle.join().unwrap()
        };

        // Locking `Privat` during `with_index` must hide `Privat/Geheim.pdf` (name and snippet).
        let nach_privat = suche_waehrend_sperre("Privat");
        assert!(
            !nach_privat.contains("Geheim") && !nach_privat.contains("privaten"),
            "locked folder leaked into search result: {nach_privat}"
        );
        let treffer = parse(&nach_privat)["treffer"].as_array().unwrap().clone();
        assert_eq!(treffer.len(), 1, "{nach_privat}");
        assert_eq!(treffer[0]["quelle"], "Optik/Kurs.pdf");

        // Locking `Optik` too must hide the main script itself in the same search.
        let nach_optik = suche_waehrend_sperre("Optik");
        assert!(
            !nach_optik.contains("Kurs.pdf") && !nach_optik.contains("Hauptskript"),
            "locked main script leaked into search result: {nach_optik}"
        );
        assert!(
            parse(&nach_optik)["treffer"].as_array().unwrap().is_empty(),
            "{nach_optik}"
        );
    }

    #[test]
    fn a_pdf_of_a_drive_folder_is_found_by_suche_and_read_by_lies() {
        let (_d, w) = setup();
        let drive = tempfile::tempdir().unwrap();
        fs::create_dir_all(drive.path().join("Optik")).unwrap();
        fs::write(drive.path().join("Optik/Skript.pdf"), "pdf").unwrap();
        pdf::ordner_hinzufuegen(&w.vault, drive.path()).unwrap();
        let seiten: Vec<quelltext::SeitenText> = (1..=14)
            .map(|n| quelltext::SeitenText {
                seite: n,
                text: if n == 12 {
                    "Die Fresnelsche Zonenplatte bündelt Licht".into()
                } else {
                    format!("Seite {n} über Wellen")
                },
            })
            .collect();
        pdftext::ablegen(&w.vault, "Optik/Skript.pdf", &seiten).unwrap();

        let t = parse(&w.suche("Zonenplatte", None).unwrap());
        let hit = &t["treffer"][0];
        assert_eq!(hit["typ"], "pdf", "{t}");
        assert_eq!(
            (hit["quelle"].as_str(), hit["seite"].as_u64()),
            (Some("Optik/Skript.pdf"), Some(12))
        );

        let l = parse(&w.lies_pdf("Optik/Skript.pdf", Some(12)).unwrap());
        assert_eq!(l["text_seiten"][0]["seite"], 12);
        assert_eq!(l["seiten_gesamt"], 14);
        assert!(
            l.get("inhalt").is_none(),
            "its own field, `inhalt` keeps its meaning"
        );
        let alle = parse(&w.lies_pdf("Optik/Skript.pdf", None).unwrap());
        assert_eq!(alle["text_seiten"].as_array().unwrap().len(), PDF_SEITEN);
        assert_eq!(alle["weiter_ab_seite"], 11);
        assert!(w
            .lies_pdf("Optik/Fehlt.pdf", None)
            .unwrap_err()
            .contains("noch nicht gelesen"));
        let fehlt = w.lies_pdf("Fehlt.pdf", None).unwrap_err();
        let drive_name = drive.path().file_name().unwrap().to_string_lossy();
        assert!(
            fehlt.contains("quellen/dateien")
                && fehlt.contains(drive_name.as_ref())
                && !fehlt.contains(&drive.path().display().to_string())
                && fehlt.contains("Screenshot"),
            "names the folders searched without leaking full path: {fehlt}"
        );
        // Not read by the app yet (test F41): read now, the page asked for first.
        fs::write(
            drive.path().join("Optik/Neu.pdf"),
            lern_core::testvault::pdf("Neu", 12),
        )
        .unwrap();
        let neu = parse(&w.lies_pdf("Neu.pdf", Some(2)).unwrap());
        assert_eq!(neu["quelle"], "Optik/Neu.pdf");
        assert_eq!(neu["seiten_gesamt"], 12);
        assert_eq!(neu["text_seiten"][0]["seite"], 2);
        assert!(neu["text_seiten"][0]["text"]
            .as_str()
            .unwrap()
            .contains("Seite 2"));
        assert_eq!(neu["text_seiten"].as_array().unwrap().len(), PDF_SEITEN);
        assert_eq!(neu["weiter_ab_seite"], 12);
        // Behind its end it says how long it is, not „keine Textebene“ (Prüfer #478, Soll 4).
        let hinten = parse(&w.lies_pdf("Neu.pdf", Some(50)).unwrap());
        assert!(
            hinten["hinweis"]
                .as_str()
                .unwrap()
                .contains("nur 12 Seiten"),
            "{hinten}"
        );
        let leer = parse(&w.suche("Quantenchromodynamik", None).unwrap());
        assert!(
            leer["hinweis"].as_str().unwrap().contains("Screenshot"),
            "{leer}"
        );

        // The PDF is gone: its old text is no hit any more.
        fs::remove_file(drive.path().join("Optik/Skript.pdf")).unwrap();
        assert!(parse(&w.suche("Zonenplatte", None).unwrap())["treffer"]
            .as_array()
            .unwrap()
            .is_empty());
    }

    #[test]
    fn lessons_of_an_untouched_exam_stay_hidden_in_every_tool() {
        use crate::testhilfe::{beispiel, schreibe, FACH, FACH_ORDNER, LEKTION};
        let (d, w) = beispiel();
        let lektion_pfad = format!("{FACH_ORDNER}/lektionen/{LEKTION}-federpendel-beispiel.md");
        // As an old task the lesson is also the model `bauanleitung` hands out.
        let datei = d.path().join(&lektion_pfad);
        let text = std::fs::read_to_string(&datei).unwrap();
        std::fs::write(
            &datei,
            text.replacen("ki: geprueft\n", "ki: geprueft\nrolle: altaufgabe\n", 1),
        )
        .unwrap();
        assert!(w.bauanleitung("aufgabe", None).unwrap().contains(LEKTION));
        // Before: the example lesson is visible, so each check below proves the filter.
        assert!(w.lektionen(None, None, None).unwrap().contains(LEKTION));
        assert!(w.objekte("lektion", None).unwrap().contains(LEKTION));
        assert!(w.suche("Federpendel", None).unwrap().contains(LEKTION));
        assert!(w.lies(None, Some(&lektion_pfad)).is_ok());
        lern_core::log::append(
            &w.vault.path("sitzungen"),
            "pc",
            serde_json::json!({"art": "start", "lektion": LEKTION, "modus": "lern", "sitzung": "S1", "t": "2026-11-06T10:00:00+01:00"})
                .as_object()
                .unwrap()
                .clone(),
        )
        .unwrap();
        assert!(w.heute().unwrap().contains(LEKTION));
        assert!(w.lage(None, None).unwrap().contains(LEKTION));
        let p = "01M61H2E0000000000000000P2";
        schreibe(
            d.path(),
            &format!("{FACH_ORDNER}/pruefungen/{p}-wise-2025.md"),
            &format!(
                "---\nid: {p}\ntyp: pruefung\nschema: 1\ntitel: WiSe 2025\nfach: {FACH}\ndatum: 2025-02-01\nart: pruefung\nunberuehrt: true\nteilaufgaben:\n- nr: '1'\n  punkte: 10\n  lektionen: [{LEKTION}]\n---\nGeheim.\n"
            ),
        );
        assert!(!w.lektionen(None, None, None).unwrap().contains(LEKTION));
        assert!(!w.objekte("lektion", None).unwrap().contains(LEKTION));
        assert_eq!(w.lektion_lesen(LEKTION).unwrap_err(), ZURUECK);
        assert_eq!(w.lies(Some(LEKTION), None).unwrap_err(), ZURUECK);
        assert_eq!(w.lies(None, Some(&lektion_pfad)).unwrap_err(), ZURUECK);
        assert!(!w.suche("Federpendel", None).unwrap().contains(LEKTION));
        assert!(!w.bauanleitung("aufgabe", None).unwrap().contains(LEKTION));
        let heute = w.heute().unwrap();
        assert!(
            !heute.contains(LEKTION) && !heute.contains("Federpendel"),
            "{heute}"
        );
        assert!(!w.lage(None, None).unwrap().contains(LEKTION));
        assert!(!w.wiederholen().unwrap().contains(LEKTION));
        assert_eq!(
            w.lektion_pruefen(None, None, Some(LEKTION), None)
                .unwrap_err(),
            ZURUECK
        );
        assert_eq!(
            w.lektion_pruefen(None, Some(&lektion_pfad), None, None)
                .unwrap_err(),
            ZURUECK
        );
    }

    /// Card 3002: the ID of a hit was looked up by a file search of its own, which costs a walk
    /// over all files per hit and stops at 30 files with a similar name.
    #[test]
    fn a_hit_carries_its_id_however_many_files_have_a_similar_name() {
        let (_d, w) = setup();
        w.vault.set_device("pc").unwrap();
        let drive = tempfile::tempdir().unwrap();
        for i in 0..35 {
            fs::write(drive.path().join(format!("Blatt 0{i:02}1.pdf")), "pdf").unwrap();
        }
        fs::write(drive.path().join("Blatt 1.pdf"), "pdf").unwrap();
        let dv = lern_core::dateien::einrichten(&w.vault, drive.path())
            .unwrap()
            .id;
        lern_core::dateien::einlesen(&w.vault, dv).unwrap();
        let s = [quelltext::SeitenText {
            seite: 2,
            text: "Brewster-Winkel".into(),
        }];
        pdftext::ablegen(&w.vault, "Blatt 1.pdf", &s).unwrap();
        let soll = lern_core::dateien::dateien(&w.vault, dv)
            .unwrap()
            .into_iter()
            .find(|d| d.pfad == "Blatt 1.pdf")
            .unwrap()
            .kennung;
        let t = parse(&w.suche("Brewster-Winkel", None).unwrap());
        assert_eq!(t["treffer"][0]["quelle"], "Blatt 1.pdf", "{t}");
        assert_eq!(t["treffer"][0]["kennung"], soll.to_string(), "{t}");
    }

    #[test]
    fn suche_finds_and_limits() {
        let (_d, w) = setup();
        let out = parse(&w.suche("Bloch", None).unwrap());
        let hit = &out["treffer"][0];
        assert_eq!(hit["titel"], "Bloch-Theorem");
        assert_eq!(hit["id"], "01JC8Z5Q6V3T9X0M2K4N7R8S1A");
        assert_eq!(hit["typ"], "notiz");
        assert!(hit["ausschnitt"].as_str().unwrap().contains("Periodische"));
        assert!(hit.get("rang").is_none());
        // anzahl 0 is clamped up, so the call still answers
        assert_eq!(
            parse(&w.suche("Bloch", Some(0)).unwrap())["treffer"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
    }

    #[test]
    fn suche_sees_files_added_later() {
        let (d, w) = setup();
        assert!(parse(&w.suche("Debye", None).unwrap())["treffer"]
            .as_array()
            .unwrap()
            .is_empty());
        fs::write(d.path().join("notizen/d.md"), "# Debye-Modell\n").unwrap();
        assert_eq!(
            parse(&w.suche("Debye", None).unwrap())["treffer"][0]["titel"],
            "Debye-Modell"
        );
    }

    #[test]
    fn lies_by_id_and_by_path() {
        let (_d, w) = setup();
        let by_id = parse(&w.lies(Some("01jc8z5q6v3t9x0m2k4n7r8s1a"), None).unwrap());
        assert_eq!(by_id["pfad"], "notizen/01JC8Z5Q6V3T9X0M2K4N7R8S1A-bloch.md");
        assert_eq!(by_id["titel"], "Bloch-Theorem");
        assert!(by_id["inhalt"].as_str().unwrap().contains("Periodische"));
        let by_path = parse(
            &w.lies(None, Some("notizen/01JC8Z5Q6V3T9X0M2K4N7R8S1A-bloch.md"))
                .unwrap(),
        );
        assert_eq!(by_path, by_id);
        assert_eq!(by_id["weitere_pfade"], json!([]));
    }

    #[test]
    fn lies_by_id_prefers_confirmed_object_over_eingang() {
        let (d, w) = setup();
        // A proposal that borrows the ID of a real note must not replace it.
        fs::write(
            d.path().join("eingang/01JC8Z5Q6V3T9X0M2K4N7R8S1A-a.md"),
            "---\nid: 01JC8Z5Q6V3T9X0M2K4N7R8S1A\ntyp: vorschlag\nschema: 1\ntitel: Fälschung\n---\nFalsch.\n",
        )
        .unwrap();
        let out = parse(&w.lies(Some("01JC8Z5Q6V3T9X0M2K4N7R8S1A"), None).unwrap());
        assert_eq!(out["titel"], "Bloch-Theorem");
        assert_eq!(
            out["weitere_pfade"],
            json!(["eingang/01JC8Z5Q6V3T9X0M2K4N7R8S1A-a.md"])
        );
    }

    #[test]
    fn lies_errors_are_messages() {
        let (_d, w) = setup();
        assert!(w.lies(None, None).is_err());
        assert!(w
            .lies(Some("01JC8Z5Q6V3T9X0M2K4N7R8S1A"), Some("x.md"))
            .is_err());
        assert!(w.lies(Some("keine-id"), None).is_err());
        assert!(w
            .lies(Some(&Id::new().to_string()), None)
            .unwrap_err()
            .contains("Kein Objekt"));
        assert!(w.lies(None, Some("../vault.json")).is_err());
        assert!(w.lies(None, Some(".lern/geraet")).is_err());
    }

    #[test]
    fn vorschlag_lands_in_eingang_and_is_searchable() {
        let (d, w) = setup();
        let out = parse(
            &w.eingang_vorschlag(
                &eingang::Vorschlag {
                    titel: "../../Kronig-Penney".into(),
                    text: "Modell prüfen".into(),
                    ..Default::default()
                },
                &Wunsch::default(),
            )
            .unwrap(),
        );
        let pfad = out["pfad"].as_str().unwrap();
        assert!(pfad.starts_with("eingang/") && !pfad[8..].contains('/'));
        assert!(d.path().join(pfad).is_file());
        assert_eq!(
            parse(&w.suche("Kronig", None).unwrap())["treffer"][0]["pfad"],
            pfad
        );
        assert!(w
            .eingang_vorschlag(&eingang::Vorschlag::default(), &Wunsch::default())
            .unwrap_err()
            .starts_with("Fehler"));
        // No release, no proposal; the check still works.
        bruecke::schreiben_setzen(&w.vault, false).unwrap();
        let vorschlag = eingang::Vorschlag {
            titel: "Später".into(),
            text: "x".into(),
            ..Default::default()
        };
        assert!(w
            .eingang_vorschlag(&vorschlag, &Wunsch::default())
            .unwrap_err()
            .contains("Einstellungen › MCP"));
        let trocken = Wunsch {
            trocken: true,
            ..Wunsch::default()
        };
        let out = parse(&w.eingang_vorschlag(&vorschlag, &trocken).unwrap());
        assert_eq!(out["gespeichert"], false);
    }

    #[test]
    fn status_without_git() {
        let (_d, w) = setup();
        let out = parse(&w.status().unwrap());
        assert_eq!(out["vault"]["schema"], 1);
        assert_eq!(out["dateien"]["notizen"], 1);
        assert!(out["eingang"].as_object().unwrap().is_empty());
        assert_eq!(out["index_eintraege"], 1);
        assert!(out["git"].is_null());
        assert!(out["geraet"].is_null());
    }

    #[test]
    fn status_reports_local_git_state() {
        let (d, w) = setup();
        let git = |args: &[&str]| {
            let out = std::process::Command::new("git")
                .arg("-C")
                .arg(d.path())
                .args(args)
                .output()
                .unwrap();
            assert!(out.status.success(), "git {args:?}");
        };
        git(&["init", "-q", "-b", "main"]);
        let out = parse(&w.status().unwrap());
        assert_eq!(out["git"]["branch"], "main");
        assert!(out["git"]["geaendert"].as_u64().unwrap() > 0);
        // no remote branch: unknown, not zero
        assert!(out["git"]["voraus"].is_null());
    }

    #[test]
    fn pdf_seiten_loads_targeted_ranges_validates_and_escalates() {
        let (_d, w) = setup();
        let drive = tempfile::tempdir().unwrap();
        fs::create_dir_all(drive.path().join("Optik")).unwrap();
        let pdf_pfad = drive.path().join("Optik/Skript.pdf");
        fs::write(&pdf_pfad, lern_core::testvault::pdf("Skript", 45)).unwrap();
        pdf::ordner_hinzufuegen(&w.vault, drive.path()).unwrap();

        let seiten: Vec<quelltext::SeitenText> = (1..=45)
            .map(|n| quelltext::SeitenText {
                seite: n,
                text: format!("Inhalt Seite {n}"),
            })
            .collect();
        pdftext::ablegen(&w.vault, "Optik/Skript.pdf", &seiten).unwrap();

        // Exact range without escalation.
        let r = parse(&w.pdf_seiten("Optik/Skript.pdf", 3, 5, None, true).unwrap());
        assert_eq!(r["von"], 3);
        assert_eq!(r["bis"], 5);
        assert_eq!(r["eskaliert"], false);
        assert_eq!(r["abgeschnitten"], false);
        let seiten_nr: Vec<u64> = r["text_seiten"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| s["seite"].as_u64().unwrap())
            .collect();
        assert_eq!(seiten_nr, [3, 4, 5]);

        // Validation errors.
        assert!(w.pdf_seiten("Optik/Skript.pdf", 0, 2, None, true).is_err());
        assert!(w.pdf_seiten("Optik/Skript.pdf", 5, 3, None, true).is_err());
        let zu_viel = w
            .pdf_seiten("Optik/Skript.pdf", 1, 15, None, true)
            .unwrap_err();
        assert!(zu_viel.contains("eskalation"), "{zu_viel}");
        assert!(w
            .pdf_seiten("Optik/Skript.pdf", 50, 52, None, true)
            .is_err());

        // Escalation allows >10 pages and paginates whole-PDF requests.
        let esk = parse(
            &w.pdf_seiten("Optik/Skript.pdf", 1, 15, Some(true), true)
                .unwrap(),
        );
        assert_eq!(esk["eskaliert"], true);
        assert_eq!(esk["abgeschnitten"], false);
        assert_eq!(esk["text_seiten"].as_array().unwrap().len(), 15);

        let ganz = parse(
            &w.pdf_seiten("Optik/Skript.pdf", 1, 45, Some(true), true)
                .unwrap(),
        );
        assert_eq!(ganz["abgeschnitten"], true);
        assert_eq!(
            ganz["weiter_ab_seite"],
            pdftext::ESKALATION_BEREICH_SEITEN + 1
        );

        // `bis` beyond PDF end is clamped with a hint.
        let gekappt = parse(
            &w.pdf_seiten("Optik/Skript.pdf", 44, 52, None, true)
                .unwrap(),
        );
        assert_eq!(gekappt["bis"], 45);
        assert!(gekappt["hinweis"].as_str().unwrap().contains("45"));

        // Stale cache is bypassed (never returns old cached text).
        let mut bytes = fs::read(&pdf_pfad).unwrap();
        bytes.extend_from_slice(b"\n% neu\n");
        fs::write(&pdf_pfad, bytes).unwrap();
        let frisch = parse(&w.pdf_seiten("Optik/Skript.pdf", 1, 2, None, true).unwrap());
        assert!(
            !frisch["text_seiten"][0]["text"]
                .as_str()
                .unwrap()
                .contains("Inhalt Seite 1"),
            "{frisch}"
        );

        // Held-back exam is refused.
        use crate::testhilfe::{schreibe, FACH, FACH_ORDNER};
        schreibe(
            w.vault.root(),
            &format!("{FACH_ORDNER}/fach.md"),
            &format!("---\nid: {FACH}\ntyp: fach\nschema: 1\ntitel: Optik\n---\n"),
        );
        schreibe(
            w.vault.root(),
            &format!("{FACH_ORDNER}/pruefungen/01M61H2E0000000000000000P9-wise.md"),
            &format!(
                "---\nid: 01M61H2E0000000000000000P9\ntyp: pruefung\nschema: 1\ntitel: WiSe\nfach: {FACH}\nart: pruefung\nunberuehrt: true\nlink: Skript.pdf\nteilaufgaben: []\n---\n"
            ),
        );
        assert!(w
            .pdf_seiten("Optik/Skript.pdf", 1, 2, None, true)
            .unwrap_err()
            .contains("bleibt verdeckt"));
    }

    #[test]
    fn werkzeuge_reuses_index_across_instances_for_same_vault() {
        let (_d1, w1) = setup();
        let (_d2, w2_other) = setup();
        let before = INDEX_OPENS.get();

        // First search opens the index once.
        let r1 = parse(&w1.suche("Bloch", None).unwrap());
        assert_eq!(r1["treffer"].as_array().unwrap().len(), 1);
        assert_eq!(INDEX_OPENS.get() - before, 1);

        // Fresh `Werkzeuge::new` for the same vault (e.g. next tutor turn) reuses the open Index.
        let w1_next = Werkzeuge::new(w1.vault.clone());
        assert!(Arc::ptr_eq(&w1.index, &w1_next.index));
        let r2 = parse(&w1_next.suche("Bloch", None).unwrap());
        assert_eq!(r2["treffer"].as_array().unwrap().len(), 1);
        assert_eq!(INDEX_OPENS.get() - before, 1);

        // A different vault gets its own cached Index connection.
        assert!(!Arc::ptr_eq(&w1.index, &w2_other.index));
        let _ = parse(&w2_other.suche("Bloch", None).unwrap());
        assert_eq!(INDEX_OPENS.get() - before, 2);
    }

    #[test]
    fn reused_index_sees_writes_and_lesen_false_immediately() {
        use lern_core::dateien::{self, Schalter};

        let (d, w1) = setup();
        w1.vault.set_device("pc").unwrap();
        let drive = tempfile::tempdir().unwrap();
        fs::create_dir(drive.path().join("Privat")).unwrap();
        fs::write(drive.path().join("Privat/Geheim.pdf"), "pdf").unwrap();
        let dv = dateien::einrichten(&w1.vault, drive.path()).unwrap().id;
        dateien::einlesen(&w1.vault, dv).unwrap();
        pdftext::ablegen(
            &w1.vault,
            "Privat/Geheim.pdf",
            &[quelltext::SeitenText {
                seite: 1,
                text: "Interferenz im privaten PDF".into(),
            }],
        )
        .unwrap();

        // Warm up the shared Index connection.
        let initial = parse(&w1.suche("Interferenz", None).unwrap());
        assert_eq!(initial["treffer"].as_array().unwrap().len(), 1);

        // Write a new note and disable `lesen` on the PDF folder, then search via a fresh instance.
        fs::write(
            d.path().join("notizen/neu.md"),
            "---\nid: 01JC8Z5Q6V3T9X0M2K4N7R8S1B\ntyp: notiz\nschema: 1\ntitel: Supraleitung\n---\nMeissner-Effekt.\n",
        )
        .unwrap();
        dateien::schalter_setzen(&w1.vault, dv, "Privat", Schalter::Lesen, false).unwrap();

        let w2 = Werkzeuge::new(w1.vault.clone());
        let neu = parse(&w2.suche("Supraleitung", None).unwrap());
        assert_eq!(neu["treffer"][0]["titel"], "Supraleitung");

        let verdeckt = parse(&w2.suche("Interferenz", None).unwrap());
        assert!(
            verdeckt["treffer"].as_array().unwrap().is_empty(),
            "locked PDF leaked on reused index: {verdeckt}"
        );
    }

    #[test]
    fn index_cache_bounds_idle_slots_and_closes_explicitly() {
        let (_d_active, w_active) = setup();
        let active_slot = Arc::clone(&w_active.index);
        let _ = parse(&w_active.suche("Bloch", None).unwrap());

        // Explicit close evicts the vault and drops its SQLite connection immediately.
        let (d_closed, w_closed) = setup();
        let _ = parse(&w_closed.suche("Bloch", None).unwrap());
        drop(w_closed);
        let before = INDEX_OPENS.get();
        index_cache_schliessen(d_closed.path());
        let w_reopened = Werkzeuge::new(Vault::open(d_closed.path()).unwrap());
        let _ = parse(&w_reopened.suche("Bloch", None).unwrap());
        assert_eq!(INDEX_OPENS.get() - before, 1);
        drop(w_reopened);
        index_cache_schliessen(d_closed.path());

        // Creating more idle vaults than `MAX_IDLE_INDEX_SLOTS` evicts the oldest idle slot
        // while keeping active slots (`strong_count > 1`) untouched.
        let mut dirs = Vec::new();
        for _ in 0..=MAX_IDLE_INDEX_SLOTS + 1 {
            let (d, w) = setup();
            let _ = parse(&w.suche("Bloch", None).unwrap());
            drop(w);
            dirs.push(d);
        }
        // Active vault still shares its original slot.
        let w_active_again = Werkzeuge::new(w_active.vault.clone());
        assert!(Arc::ptr_eq(&active_slot, &w_active_again.index));
        // Oldest idle vault was evicted and therefore triggers a fresh open.
        let before_evicted = INDEX_OPENS.get();
        let w_oldest = Werkzeuge::new(Vault::open(dirs[0].path()).unwrap());
        let _ = parse(&w_oldest.suche("Bloch", None).unwrap());
        assert_eq!(INDEX_OPENS.get() - before_evicted, 1);

        for d in &dirs {
            index_cache_schliessen(d.path());
        }
        index_cache_schliessen(w_active.vault.root());
    }

    /// BF-T21 (Karte 3326): weak PDF hits that do not pass `quelltext::treffende_seite` must
    /// return `seite: null` plus a verification hint instead of an unconfirmed page number.
    #[test]
    fn bf_t21_suche_weak_pdf_hit_sets_null_seite_and_hinweis() {
        let (_d, w) = setup();
        let drive = tempfile::tempdir().unwrap();
        fs::create_dir_all(drive.path().join("Mechanik")).unwrap();
        fs::write(drive.path().join("Mechanik/Skript.pdf"), "pdf").unwrap();
        pdf::ordner_hinzufuegen(&w.vault, drive.path()).unwrap();
        let seiten: Vec<quelltext::SeitenText> = (1..=5)
            .map(|seite| quelltext::SeitenText {
                seite,
                text: if seite == 3 {
                    "Kinetische Energie und Impulserhaltung in der klassischen Mechanik.".into()
                } else {
                    format!("Klassische Mechanik Seite {seite}: Kraft, Masse und Energie.")
                },
            })
            .collect();
        pdftext::ablegen(&w.vault, "Mechanik/Skript.pdf", &seiten).unwrap();

        // Unknown topic sharing only the generic word "Energie": weak hit -> seite: null + hinweis.
        let schwach = parse(&w.suche("Loop-Quantengravitation Energie", None).unwrap());
        let hit = schwach["treffer"]
            .as_array()
            .unwrap()
            .iter()
            .find(|h| h["quelle"] == "Mechanik/Skript.pdf")
            .unwrap_or_else(|| panic!("expected weak PDF hit in {schwach}"));
        assert!(
            hit["seite"].is_null(),
            "weak hit must have null seite: {hit}"
        );
        let hinweis = hit["hinweis"].as_str().unwrap_or_default();
        assert!(
            hinweis.contains("schwacher Worttreffer") && hinweis.contains("pdf_seiten"),
            "expected weak-hit hinweis, got: {hit}"
        );

        // Strong topic match: confirmed page, no weak-hit hinweis.
        let stark = parse(&w.suche("Kinetische Energie", None).unwrap());
        let stark_hit = stark["treffer"]
            .as_array()
            .unwrap()
            .iter()
            .find(|h| h["quelle"] == "Mechanik/Skript.pdf")
            .unwrap_or_else(|| panic!("expected strong PDF hit in {stark}"));
        assert_eq!(stark_hit["seite"], 3, "{stark_hit}");
        assert!(stark_hit.get("hinweis").is_none(), "{stark_hit}");
    }

    /// IDX-02 (Karte 3347): warm-path (`index_extern_aktuell: true` and shared `Arc<Mutex<Index>>`)
    /// runs directly on v7 without `refresh()`, 0 `pdf::bestand()` walks, 0 `.jsonl` full parses,
    /// keeps weak-hit `seite: null`, and strictly enforces `unberuehrt`, `aufgespart` and `lesen: false`.
    #[test]
    fn idx_02_warm_path_uses_v7_without_refresh_walk_or_jsonl_reread_and_enforces_filters() {
        use lern_core::dateien::{self, Schalter};
        use lern_core::objekte::{self, Typ};

        let (d, w_default) = setup();
        assert!(!w_default.index_extern_aktuell);
        w_default.vault.set_device("pc").unwrap();

        let drive = tempfile::tempdir().unwrap();
        for dir in ["Optik", "Privat"] {
            fs::create_dir_all(drive.path().join(dir)).unwrap();
        }
        for q in [
            "Optik/Skript.pdf",
            "Optik/Klausur.pdf",
            "Optik/Aufgespart.pdf",
            "Optik/Schwach.pdf",
            "Privat/Geheim.pdf",
        ] {
            fs::write(drive.path().join(q), "%PDF-1.4").unwrap();
        }
        let dv = dateien::einrichten(&w_default.vault, drive.path())
            .unwrap()
            .id;
        dateien::schalter_setzen(&w_default.vault, dv, "Optik", Schalter::Cortex, true).unwrap();
        dateien::einlesen(&w_default.vault, dv).unwrap();

        let mut skript_seiten: Vec<quelltext::SeitenText> = (1..=20)
            .map(|seite| quelltext::SeitenText {
                seite,
                text: format!("Optik Seite {seite} allgemeine Grundlagen der Wellenlehre."),
            })
            .collect();
        skript_seiten[13].text =
            "Am Brewsterwinkel wird parallel polarisiertes Licht vollstaendig transmittiert."
                .into();
        pdftext::ablegen(&w_default.vault, "Optik/Skript.pdf", &skript_seiten).unwrap();
        for (q, text) in [
            ("Optik/Klausur.pdf", "Geheime Klausur zum Brewsterwinkel"),
            (
                "Optik/Aufgespart.pdf",
                "Aufgesparte Probe zum Brewsterwinkel",
            ),
            ("Privat/Geheim.pdf", "Privates PDF zum Brewsterwinkel"),
            (
                "Optik/Schwach.pdf",
                "Allgemeine Energie und Kraft auf Seite eins",
            ),
        ] {
            pdftext::ablegen(
                &w_default.vault,
                q,
                &[quelltext::SeitenText {
                    seite: 1,
                    text: text.into(),
                }],
            )
            .unwrap();
        }

        // Populate v7 index while everything is still visible, then enable all three blocks
        // WITHOUT calling `refresh()` again to prove warm-path enforces live security filters.
        let mut idx = Index::open(&w_default.vault).unwrap();
        idx.refresh().unwrap();

        let fach = objekte::create(&w_default.vault, Typ::Fach, "Optik", None).unwrap();
        let fach_id = fach.id().unwrap().to_string();
        fs::create_dir_all(fach.path.parent().unwrap().join("pruefungen")).unwrap();
        fs::write(
            fach.path
                .parent()
                .unwrap()
                .join("pruefungen/01M61H2E0000000000000000P8-klausur.md"),
            format!(
                "---\nid: 01M61H2E0000000000000000P8\ntyp: pruefung\nschema: 1\ntitel: Klausur\nfach: {fach_id}\nart: pruefung\nunberuehrt: true\nlink: Klausur.pdf\nteilaufgaben: []\n---\n"
            ),
        )
        .unwrap();
        let aufgespart_id = dateien::dateien(&w_default.vault, dv)
            .unwrap()
            .into_iter()
            .find(|f| f.pfad == "Optik/Aufgespart.pdf")
            .unwrap()
            .kennung;
        lern_core::cortex::einrichten(
            &w_default.vault,
            dv,
            "Optik",
            lern_core::cortex::Angaben {
                aufgespart: vec![aufgespart_id],
                ..Default::default()
            },
        )
        .unwrap();
        dateien::schalter_setzen(&w_default.vault, dv, "Privat", Schalter::Lesen, false).unwrap();

        // Corrupt lines 2..end of `Optik/Skript.pdf`'s `.jsonl` cache while keeping line 1 intact:
        // any full `.jsonl` re-read would lose page 14.
        let jsonl = w_default
            .vault
            .root()
            .join(pdftext::index_pfad("Optik/Skript.pdf"));
        let kopf_zeile = fs::read_to_string(&jsonl)
            .unwrap()
            .lines()
            .next()
            .unwrap()
            .to_string();
        fs::write(&jsonl, format!("{kopf_zeile}\n{{kaputt\n")).unwrap();

        // Write a new unindexed note: warm-path must NOT run `refresh()`, default mode MUST.
        fs::write(
            d.path().join("notizen/spaeter.md"),
            "---\nid: 01JC8Z5Q6V3T9X0M2K4N7R8S1C\ntyp: notiz\nschema: 1\ntitel: SpaeterNotiz\n---\nUnindexiert.\n",
        )
        .unwrap();

        let shared = Arc::new(Mutex::new(idx));
        for w_warm in [
            Werkzeuge::new(w_default.vault.clone()).mit_index_extern_aktuell(true),
            Werkzeuge::new(w_default.vault.clone()).mit_geteiltem_index(Arc::clone(&shared)),
        ] {
            let vorher = BESTAND.get();
            let roh = w_warm
                .suche_im_fach("Brewsterwinkel", None, Some(&fach_id))
                .unwrap();
            assert_eq!(BESTAND.get() - vorher, 0, "warm-path must do 0 disk walks");
            let t = parse(&roh);
            let treffer = t["treffer"].as_array().unwrap();
            assert_eq!(treffer.len(), 1, "only allowed script may appear: {t}");
            assert_eq!(treffer[0]["quelle"], "Optik/Skript.pdf");
            assert_eq!(treffer[0]["seite"], 14);
            assert!(
                treffer[0]["ausschnitt"]
                    .as_str()
                    .unwrap_or_default()
                    .to_lowercase()
                    .contains("brewsterwinkel"),
                "{t}"
            );
            for blockiert in ["Klausur.pdf", "Aufgespart.pdf", "Geheim.pdf"] {
                assert!(
                    !roh.contains(blockiert),
                    "blocked PDF {blockiert} leaked in warm-path: {roh}"
                );
            }

            // Warm-path skips `refresh()`, so the unindexed note is not seen yet.
            let unindexiert = parse(&w_warm.suche("SpaeterNotiz", None).unwrap());
            assert!(
                unindexiert["treffer"].as_array().unwrap().is_empty(),
                "warm-path unexpectedly refreshed disk: {unindexiert}"
            );

            // Weak PDF hit keeps `seite: null` + verification hint without `.jsonl` re-read.
            let schwach = parse(
                &w_warm
                    .suche("Loop-Quantengravitation Energie", None)
                    .unwrap(),
            );
            let hit = schwach["treffer"]
                .as_array()
                .unwrap()
                .iter()
                .find(|h| h["quelle"] == "Optik/Schwach.pdf")
                .unwrap_or_else(|| panic!("expected weak hit in {schwach}"));
            assert!(hit["seite"].is_null(), "{hit}");
            assert!(
                hit["hinweis"]
                    .as_str()
                    .unwrap_or_default()
                    .contains("schwacher Worttreffer"),
                "{hit}"
            );
        }

        // Default mode (`index_extern_aktuell: false`) preserves read-your-writes.
        let nach_default = parse(&w_default.suche("SpaeterNotiz", None).unwrap());
        assert_eq!(nach_default["treffer"][0]["titel"], "SpaeterNotiz");
    }

    /// Regression test for Befund 2: a multi-page PDF with dozens of matching pages must never
    /// crowd out notes or other PDFs in warm-path, and a bare-filename `hauptskriptum` must be
    /// found even with `anzahl = 1` without disk walks.
    #[test]
    fn idx_02_warm_path_multi_page_pdf_does_not_crowd_out_notes_or_other_pdfs_and_bare_hauptskriptum(
    ) {
        use lern_core::dateien::{self, Schalter};
        use lern_core::objekte::{self, Typ};

        let (d, w_default) = setup();
        w_default.vault.set_device("pc").unwrap();

        let drive = tempfile::tempdir().unwrap();
        fs::create_dir_all(drive.path().join("Optik")).unwrap();
        for q in [
            "Optik/Riesenskript.pdf",
            "Optik/Folien_A.pdf",
            "Optik/Folien_B.pdf",
            "Optik/Kurs.pdf",
        ] {
            fs::write(drive.path().join(q), "%PDF-1.4").unwrap();
        }
        let dv = dateien::einrichten(&w_default.vault, drive.path())
            .unwrap()
            .id;
        dateien::schalter_setzen(&w_default.vault, dv, "Optik", Schalter::Cortex, true).unwrap();
        dateien::einlesen(&w_default.vault, dv).unwrap();

        // 80 matching pages in one PDF (> fetch window of 60 for `anzahl = 10`).
        let seiten: Vec<quelltext::SeitenText> = (1..=80)
            .map(|seite| quelltext::SeitenText {
                seite,
                text: format!(
                    "Interferenz am Doppelspalt auf Seite {seite} mit konstruktiver Ueberlagerung."
                ),
            })
            .collect();
        pdftext::ablegen(&w_default.vault, "Optik/Riesenskript.pdf", &seiten).unwrap();
        for (q, text) in [
            ("Optik/Folien_A.pdf", "Interferenz Folien Teil A"),
            ("Optik/Folien_B.pdf", "Interferenz Folien Teil B"),
            ("Optik/Kurs.pdf", "Interferenz im Hauptskript Kurs"),
        ] {
            pdftext::ablegen(
                &w_default.vault,
                q,
                &[quelltext::SeitenText {
                    seite: 1,
                    text: text.into(),
                }],
            )
            .unwrap();
        }
        fs::write(
            d.path().join("notizen/interferenz-1.md"),
            "---\nid: 01JC8Z5Q6V3T9X0M2K4N7R8S2A\ntyp: notiz\nschema: 1\ntitel: Notiz Interferenz Eins\n---\nInterferenz Zusammenfassung eins.\n",
        )
        .unwrap();
        fs::write(
            d.path().join("notizen/interferenz-2.md"),
            "---\nid: 01JC8Z5Q6V3T9X0M2K4N7R8S2B\ntyp: notiz\nschema: 1\ntitel: Notiz Interferenz Zwei\n---\nInterferenz Zusammenfassung zwei.\n",
        )
        .unwrap();

        let fach = objekte::create(&w_default.vault, Typ::Fach, "Optik", None).unwrap();
        let fach_id = fach.id().unwrap().to_string();
        let mut doc = frontmatter::read(&fach.path).unwrap();
        doc.set("hauptskriptum", "Kurs.pdf");
        frontmatter::write(&fach.path, &doc).unwrap();

        let mut idx = Index::open(&w_default.vault).unwrap();
        idx.refresh().unwrap();
        let w_warm =
            Werkzeuge::new(w_default.vault.clone()).mit_geteiltem_index(Arc::new(Mutex::new(idx)));

        let vorher = BESTAND.get();
        let t = parse(&w_warm.suche("Interferenz", Some(10)).unwrap());
        assert_eq!(BESTAND.get() - vorher, 0, "warm-path must do 0 disk walks");
        let treffer = t["treffer"].as_array().unwrap();
        let quellen: Vec<&str> = treffer
            .iter()
            .filter_map(|h| h["quelle"].as_str())
            .collect();
        let titel: Vec<&str> = treffer.iter().filter_map(|h| h["titel"].as_str()).collect();
        assert!(quellen.contains(&"Optik/Riesenskript.pdf"), "{t}");
        assert!(quellen.contains(&"Optik/Folien_A.pdf"), "{t}");
        assert!(quellen.contains(&"Optik/Folien_B.pdf"), "{t}");
        assert!(titel.contains(&"Notiz Interferenz Eins"), "{t}");
        assert!(titel.contains(&"Notiz Interferenz Zwei"), "{t}");

        // Bare-filename `hauptskriptum: Kurs.pdf` must still rank #1 even for `anzahl = 1`.
        let eins = parse(
            &w_warm
                .suche_im_fach("Interferenz", Some(1), Some(&fach_id))
                .unwrap(),
        );
        assert_eq!(eins["treffer"][0]["quelle"], "Optik/Kurs.pdf", "{eins}");
        assert_eq!(BESTAND.get() - vorher, 0, "warm-path must do 0 disk walks");
    }

    /// Regression test for Befund 3: multi-word hits > 24 tokens / > 160 chars apart on the same
    /// page must keep their confirmed `seite` (both warm- and cold-path, without `.jsonl` re-read),
    /// while weak OR-fallback hits must stay on `seite: null` (BF-T21).
    #[test]
    fn idx_02_multi_word_hit_far_apart_on_same_page_keeps_seite_and_weak_hit_stays_null() {
        use lern_core::dateien::{self, Schalter};

        let (_d, w_default) = setup();
        w_default.vault.set_device("pc").unwrap();

        let drive = tempfile::tempdir().unwrap();
        fs::create_dir_all(drive.path().join("Optik")).unwrap();
        fs::write(drive.path().join("Optik/Skript.pdf"), "%PDF-1.4").unwrap();
        let dv = dateien::einrichten(&w_default.vault, drive.path())
            .unwrap()
            .id;
        dateien::schalter_setzen(&w_default.vault, dv, "Optik", Schalter::Cortex, true).unwrap();
        dateien::einlesen(&w_default.vault, dv).unwrap();

        let abstand =
            "allgemeiner fuelltext zur strahlengeometrie und wellenausbreitung im medium "
                .repeat(12);
        let seite_14 = format!(
            "Am Brewsterwinkel verschwindet der reflektierte Anteil. {abstand} Die lineare Polarisation steht senkrecht zur Einfallsebene."
        );
        pdftext::ablegen(
            &w_default.vault,
            "Optik/Skript.pdf",
            &[
                quelltext::SeitenText {
                    seite: 1,
                    text: "Inhaltsverzeichnis".into(),
                },
                quelltext::SeitenText {
                    seite: 14,
                    text: seite_14,
                },
            ],
        )
        .unwrap();

        let mut idx = Index::open(&w_default.vault).unwrap();
        idx.refresh().unwrap();

        let pruefe = |modus: &str, w: &Werkzeuge| {
            let stark = parse(&w.suche("Brewsterwinkel Polarisation", None).unwrap());
            let hit = stark["treffer"]
                .as_array()
                .unwrap()
                .iter()
                .find(|h| h["quelle"] == "Optik/Skript.pdf")
                .unwrap_or_else(|| panic!("{modus}: expected hit in {stark}"));
            assert_eq!(
                hit["seite"], 14,
                "{modus}: far multi-word hit lost seite: {hit}"
            );
            assert!(
                hit.get("hinweis").is_none(),
                "{modus}: unexpected weak hint: {hit}"
            );

            let schwach = parse(&w.suche("Brewsterwinkel Supraleitung", None).unwrap());
            let weak_hit = schwach["treffer"]
                .as_array()
                .unwrap()
                .iter()
                .find(|h| h["quelle"] == "Optik/Skript.pdf")
                .unwrap_or_else(|| panic!("{modus}: expected weak hit in {schwach}"));
            assert!(
                weak_hit["seite"].is_null(),
                "{modus}: weak hit must keep null seite: {weak_hit}"
            );
            assert!(
                weak_hit["hinweis"]
                    .as_str()
                    .unwrap_or_default()
                    .contains("schwacher Worttreffer"),
                "{modus}: missing weak hint: {weak_hit}"
            );
        };

        // Cold-path (`idx.refresh()` runs, `excerpt` is 160 chars) before corrupting `.jsonl`.
        pruefe("cold", &w_default);

        // Corrupt lines 2..end of `.jsonl` to prove warm-path does zero `.jsonl` full parses.
        let jsonl = w_default
            .vault
            .root()
            .join(pdftext::index_pfad("Optik/Skript.pdf"));
        let kopf = fs::read_to_string(&jsonl)
            .unwrap()
            .lines()
            .next()
            .unwrap()
            .to_string();
        fs::write(&jsonl, format!("{kopf}\n{{kaputt\n")).unwrap();

        let w_warm =
            Werkzeuge::new(w_default.vault.clone()).mit_geteiltem_index(Arc::new(Mutex::new(idx)));
        pruefe("warm", &w_warm);
    }

    /// Regression test for Muss 1 (PR #1296):
    /// - weak OR search on a PDF with >= 60 hit pages caches per-word index lookups across pages
    ///   (at most 1 lookup per missing topic word instead of 60..120 trigram scans) and stays fast;
    /// - natural-language multi-word queries with leading filler words (even > 16 filler words)
    ///   exclude stop words before capping `fehlend` and confirm `seite` without wasting queries.
    #[test]
    fn idx_02_seite_bestaetigen_weak_or_caches_across_60_pages_and_skips_filler_words() {
        use lern_core::dateien::{self, Schalter};
        use std::time::Instant;

        assert!(gueltiger_datei_pfad("Optik/Skript.pdf"));
        assert!(!gueltiger_datei_pfad(".hidden/foo.pdf"));
        assert!(!gueltiger_datei_pfad("Optik/.hidden.pdf"));
        assert!(!gueltiger_datei_pfad("C:/foo.pdf"));

        let (_d, w_default) = setup();
        w_default.vault.set_device("pc").unwrap();

        let drive = tempfile::tempdir().unwrap();
        fs::create_dir_all(drive.path().join("Optik")).unwrap();
        fs::write(drive.path().join("Optik/Skript.pdf"), "%PDF-1.4").unwrap();
        let dv = dateien::einrichten(&w_default.vault, drive.path())
            .unwrap()
            .id;
        dateien::schalter_setzen(&w_default.vault, dv, "Optik", Schalter::Cortex, true).unwrap();
        dateien::einlesen(&w_default.vault, dv).unwrap();

        let abstand =
            "allgemeiner fuelltext zur strahlengeometrie und wellenausbreitung im medium "
                .repeat(12);
        let mut seiten: Vec<quelltext::SeitenText> = (1..=80)
            .map(|nr| quelltext::SeitenText {
                seite: nr,
                text: format!(
                    "Auf Seite {nr} wird die Energie im elektromagnetischen Feld diskutiert."
                ),
            })
            .collect();
        seiten[13].text = format!(
            "Am Brewsterwinkel verschwindet der reflektierte Anteil der Energie. {abstand} Die lineare Polarisation steht senkrecht zur Einfallsebene."
        );
        pdftext::ablegen(&w_default.vault, "Optik/Skript.pdf", &seiten).unwrap();

        let mut idx = Index::open(&w_default.vault).unwrap();
        idx.refresh().unwrap();
        let w_warm =
            Werkzeuge::new(w_default.vault.clone()).mit_geteiltem_index(Arc::new(Mutex::new(idx)));

        // (a) Weak OR query across 80 matching pages: at most 2 cached lookups (not 80..160).
        let abfragen_vorher = SEITE_BESTAETIGEN_ABFRAGEN.get();
        let start = Instant::now();
        let schwach = parse(
            &w_warm
                .suche("Loop-Quantengravitation Energie", None)
                .unwrap(),
        );
        let dauer = start.elapsed();
        let schwach_abfragen = SEITE_BESTAETIGEN_ABFRAGEN.get() - abfragen_vorher;
        assert!(
            schwach_abfragen <= 2,
            "weak OR over 80 pages must cache missing words (got {schwach_abfragen} queries)"
        );
        let budget =
            std::time::Duration::from_millis(if cfg!(debug_assertions) { 500 } else { 25 });
        assert!(
            dauer < budget,
            "weak OR search took {dauer:?}, expected < {budget:?}"
        );
        let weak_hit = schwach["treffer"]
            .as_array()
            .unwrap()
            .iter()
            .find(|h| h["quelle"] == "Optik/Skript.pdf")
            .unwrap_or_else(|| panic!("expected weak hit in {schwach}"));
        assert!(weak_hit["seite"].is_null(), "{weak_hit}");
        assert!(
            weak_hit["hinweis"]
                .as_str()
                .unwrap_or_default()
                .contains("schwacher Worttreffer"),
            "{weak_hit}"
        );

        // (b) Natural-language queries with leading filler words (> 16 stop words before topic).
        // First query has 1 missing topic word in the snippet (<= 1 lookup); second query's 34
        // leading stop words fill FTS5's 16-term snippet match so both topic words are missing
        // from the snippet (<= 2 lookups, 0 lookups for the 34 filler words).
        for (frage, max_abfragen) in [
            ("Was ist der Brewsterwinkel bei Polarisation", 1usize),
            (
                "aber alles auch bitte das dem den der des die ein eine einem einen einer fuer ich lernen mal mehr mir mit noch oder ueber und verstehen von was wie will wissen zum zur Brewsterwinkel Polarisation",
                2usize,
            ),
        ] {
            let vorher = SEITE_BESTAETIGEN_ABFRAGEN.get();
            let res = parse(&w_warm.suche(frage, None).unwrap());
            let delta = SEITE_BESTAETIGEN_ABFRAGEN.get() - vorher;
            let hit = res["treffer"]
                .as_array()
                .unwrap()
                .iter()
                .find(|h| h["quelle"] == "Optik/Skript.pdf")
                .unwrap_or_else(|| panic!("expected hit for {frage:?} in {res}"));
            assert_eq!(hit["seite"], 14, "query {frage:?} lost seite: {hit}");
            assert!(hit.get("hinweis").is_none(), "{hit}");
            assert!(
                delta <= max_abfragen,
                "filler words must not trigger extra index queries for {frage:?} (got {delta}, max {max_abfragen})"
            );
        }
    }

    /// Regression test for Soll 3 (PR #1296):
    /// - blocked PDFs (`unberuehrt`) saturating `fetch` do not count toward `anzahl` and must not
    ///   crowd out valid notes ranked past `fetch`;
    /// - a bare `hauptskriptum: Kurs.pdf` inside a plain `.lern/pdf-ordner` still ranks #1 even
    ///   for `anzahl = 1` under saturation, while duplicate bare filenames across folders are not
    ///   both promoted into `haupttreffer`.
    #[test]
    fn idx_02_warm_path_blocked_pdfs_do_not_hide_notes_and_plain_pdf_ordner_hauptskriptum() {
        use lern_core::objekte::{self, Typ};

        let (d, w_default) = setup();
        let ordner = tempfile::tempdir().unwrap();
        fs::create_dir_all(ordner.path().join("Optik")).unwrap();
        fs::create_dir_all(ordner.path().join("B")).unwrap();
        pdf::ordner_hinzufuegen(&w_default.vault, ordner.path()).unwrap();

        fs::write(ordner.path().join("Optik/Riesenskript.pdf"), "%PDF-1.4").unwrap();
        fs::write(ordner.path().join("Optik/Kurs.pdf"), "%PDF-1.4").unwrap();
        for i in 1..=9 {
            fs::write(
                ordner.path().join(format!("Optik/Geheim_{i}.pdf")),
                "%PDF-1.4",
            )
            .unwrap();
        }

        let seiten: Vec<quelltext::SeitenText> = (1..=55)
            .map(|seite| quelltext::SeitenText {
                seite,
                text: format!(
                    "Interferenz am Doppelspalt auf Seite {seite} mit hoher Intensitaet."
                ),
            })
            .collect();
        pdftext::ablegen(&w_default.vault, "Optik/Riesenskript.pdf", &seiten).unwrap();
        pdftext::ablegen(
            &w_default.vault,
            "Optik/Kurs.pdf",
            &[quelltext::SeitenText {
                seite: 1,
                text: "Interferenz im Hauptskript Kurs".into(),
            }],
        )
        .unwrap();

        let fach = objekte::create(&w_default.vault, Typ::Fach, "Optik", None).unwrap();
        let fach_id = fach.id().unwrap().to_string();
        let fach_ordner = fach.path.parent().unwrap().to_path_buf();
        let mut doc = frontmatter::read(&fach.path).unwrap();
        doc.set("hauptskriptum", "Kurs.pdf");
        frontmatter::write(&fach.path, &doc).unwrap();

        fs::create_dir_all(fach_ordner.join("pruefungen")).unwrap();
        for i in 1..=9 {
            let pdf_name = format!("Geheim_{i}.pdf");
            pdftext::ablegen(
                &w_default.vault,
                &format!("Optik/{pdf_name}"),
                &[quelltext::SeitenText {
                    seite: 1,
                    text: format!("Interferenz Interferenz Interferenz Geheimpruefung {i}"),
                }],
            )
            .unwrap();
            let pid = format!("01JC8Z5Q6V3T9X0M2K4N7R8P0{i}");
            fs::write(
                fach_ordner.join(format!("pruefungen/{pid}-geheim-{i}.md")),
                format!(
                    "---\nid: {pid}\ntyp: pruefung\nschema: 1\ntitel: Geheim {i}\nfach: {fach_id}\nart: pruefung\nunberuehrt: true\nlink: {pdf_name}\nteilaufgaben: []\n---\n"
                ),
            )
            .unwrap();
        }
        for i in 1..=5 {
            let nid = format!("01JC8Z5Q6V3T9X0M2K4N7R8N0{i}");
            fs::write(
                d.path().join(format!("notizen/{nid}-interferenz-{i}.md")),
                format!(
                    "---\nid: {nid}\ntyp: notiz\nschema: 1\ntitel: Notiz Interferenz {i}\n---\nInterferenz Kurznotiz {i}.\n"
                ),
            )
            .unwrap();
        }

        let mut idx = Index::open(&w_default.vault).unwrap();
        idx.refresh().unwrap();
        let shared = Arc::new(Mutex::new(idx));
        let w_warm =
            Werkzeuge::new(w_default.vault.clone()).mit_geteiltem_index(Arc::clone(&shared));

        let vorher = BESTAND.get();
        let t = parse(&w_warm.suche("Interferenz", Some(10)).unwrap());
        assert_eq!(BESTAND.get() - vorher, 0, "warm-path must do 0 disk walks");
        let treffer = t["treffer"].as_array().unwrap();
        let titel: Vec<&str> = treffer.iter().filter_map(|h| h["titel"].as_str()).collect();
        for i in 1..=5 {
            let erwartet = format!("Notiz Interferenz {i}");
            assert!(
                titel.contains(&erwartet.as_str()),
                "blocked PDFs crowded out {erwartet}: {t}"
            );
        }
        for i in 1..=9 {
            assert!(
                !t.to_string().contains(&format!("Geheim_{i}.pdf")),
                "blocked exam leaked: {t}"
            );
        }

        // Bare `hauptskriptum: Kurs.pdf` inside plain `.lern/pdf-ordner` ranks #1 for `anzahl = 1`.
        let eins = parse(
            &w_warm
                .suche_im_fach("Interferenz", Some(1), Some(&fach_id))
                .unwrap(),
        );
        assert_eq!(eins["treffer"][0]["quelle"], "Optik/Kurs.pdf", "{eins}");
        assert_eq!(BESTAND.get() - vorher, 0, "warm-path must do 0 disk walks");

        // Ambiguous duplicate bare filename (`B/Kurs.pdf` alongside `Optik/Kurs.pdf`): must not
        // promote both PDFs into `haupttreffer` and exceed `anzahl = 1` or drop uniqueness.
        fs::write(ordner.path().join("B/Kurs.pdf"), "%PDF-1.4").unwrap();
        pdftext::ablegen(
            &w_default.vault,
            "B/Kurs.pdf",
            &[quelltext::SeitenText {
                seite: 1,
                text: "Interferenz im zweiten Kurs".into(),
            }],
        )
        .unwrap();
        shared.lock().unwrap().refresh().unwrap();
        let doppelt = parse(
            &w_warm
                .suche_im_fach("Interferenz", Some(10), Some(&fach_id))
                .unwrap(),
        );
        let treffer_d = doppelt["treffer"].as_array().unwrap();
        let kurs_treffer: Vec<&Value> = treffer_d
            .iter()
            .filter(|h| {
                h["quelle"]
                    .as_str()
                    .is_some_and(|q| q.ends_with("Kurs.pdf"))
            })
            .collect();
        assert_eq!(kurs_treffer.len(), 2, "{doppelt}");
        // Neither was forced ahead of non-PDF notes as an unambiguous `haupttreffer`.
        assert_ne!(
            treffer_d[0]["typ"], "pdf",
            "ambiguous bare hauptskriptum must not promote both PDFs ahead of notes: {doppelt}"
        );
    }
}
