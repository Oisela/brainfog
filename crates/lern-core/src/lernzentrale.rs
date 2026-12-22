//! Import from the Lernzentrale export (`lern import-lernzentrale`). One way only: the
//! Lernzentrale is read, never written. Every exercise of a topic becomes a lesson with one step,
//! every past exam a `pruefung`. IDs come from `herkunft`, so a second run changes nothing.
//!
//! Tasks without an `id` of their own (`original[]`, `zusatz[]`, some of `ueb[]`) must not hang
//! on their place in the array: a task added in front would move progress onto another task.
//! So they are matched to what the vault already holds by their text ([`ids_zuordnen`]). A
//! lesson keeps its `herkunft` and ID for good, also the position-based `<slug>-<n>` of an
//! earlier import; only a task the vault does not know yet gets a new one, from its content.
//!
//! For now only E4 (29. 10.): other subjects follow without special paths once E4 works.
//!
//! Images (`bilder`, `loesungBilder`) are copied to `anhang/<fach>/lz/` under a name taken
//! from `herkunft` and their position, so a second run finds the same bytes and changes
//! nothing. `:::bild` blocks the user added to an imported lesson (any path outside
//! `anhang/<fach>/lz/`) survive a new import at the same place in the same step.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use serde_json::Value;
use serde_yaml::Value as Yaml;

use crate::error::{io, Error, Result};
use crate::frontmatter::{self, Document};
use crate::learnharness::fnv1a_128;
use crate::lektion::anhang::{self, GROESSE_MAX, GROESSE_WARNUNG};
use crate::objekte::{self, Typ};
use crate::{lektion, slug, Id, Vault};

mod karten;

/// Subjects the import knows so far.
pub const FAECHER: [&str; 2] = ["e4", "optik"];

/// Topic fields that are read on purpose but not carried over (the app has its own form for
/// them, or they are Lernzentrale state). Listed so nothing is dropped silently.
pub const VERWORFEN_THEMA: [&str; 14] = [
    "anim",
    "anim2",
    "geaendert",
    "kapitel",
    "knr",
    "lernpfad",
    "notiz",
    "nr",
    "pfadStand",
    "quellen",
    "remnote",
    "stufe",
    "titel",
    "uebungen",
];
const GENUTZT_THEMA: [&str; 9] = [
    "original", "ueb", "zusatz", "aufgabe", "loesung", "ansatz", "mc", "formeln", "fallen",
];
const FELDER_ORIGINAL: [&str; 5] = ["id", "punkte", "quelle", "text", "bilder"];
const FELDER_UEB: [&str; 11] = [
    "id",
    "titel",
    "text",
    "tipp",
    "loesung",
    "merke",
    "minuten",
    "quelle",
    "warum",
    "bilder",
    "loesungBilder",
];
const FELDER_ZUSATZ: [&str; 5] = ["id", "titel", "text", "loesung", "quelle"];
const FELDER_PROBE: [&str; 11] = [
    "art", "aufgaben", "titel", "prof", "quelle", "link", "linkText", "datum", "dauer", "max", "nr",
];
const FELDER_TEILAUFGABE: [&str; 5] = ["nr", "punkte", "themen", "titel", "punkteGeschaetzt"];
/// Fields of an image entry (`{"src": "e4-ue25-01.png", "cap": "…", "hinweis": "…",
/// "spoiler": true}`); a plain string counts as `src`.
const FELDER_BILD: [&str; 4] = ["src", "cap", "hinweis", "spoiler"];
/// Fields that exist in the export but have no place yet; `pdf` of a topic only feeds the
/// fallback solution text.
pub const VERWORFEN_SONST: [&str; 3] = ["punkteGeschaetzt", "vollstaendig", "nr (Probe)"];

/// What an import did (or would do with `trocken`). Paths relative to the vault, with `/`.
#[derive(Debug, Clone, Default)]
pub struct Bericht {
    pub neu: Vec<String>,
    pub geaendert: Vec<String>,
    pub gleich: usize,
    pub warnungen: Vec<String>,
    /// Images the written lessons show (`:::bild` to a file under `anhang/<fach>/lz/`).
    pub bilder: usize,
    /// Image files written for the first time or with new content (paths in the vault).
    pub bilder_neu: Vec<String>,
    pub bilder_geaendert: Vec<String>,
    pub bilder_gleich: usize,
    /// Images of the export that were not carried over, each with the reason.
    pub bilder_uebersprungen: Vec<String>,
    /// `:::bild` blocks the user added to imported lessons, kept by this run.
    pub nutzerbilder: usize,
    /// Cards read from the export (also those that did not change).
    pub karten: KartenZahl,
    /// Cards changed in the app (`bearbeitet`), which this run left as they are.
    pub karten_bearbeitet: usize,
}

/// Cards of the export: questions, formulas and single traps.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct KartenZahl {
    pub mc: usize,
    pub formeln: usize,
    pub fallen: usize,
}

/// Where the export lives and where its image files are looked up.
struct Quelle {
    ordner: PathBuf,
    /// Folders searched for an image named by file name, in this order.
    bilder: Vec<PathBuf>,
    /// Images named by a file that none of the folders holds.
    fehlend: std::cell::Cell<usize>,
    /// Lessons already imported from tasks without an `id`.
    bekannt: Bekannte,
}

/// Part of two task texts that must agree for a changed text to count as the same task (a typo
/// fixed, a sentence added). Below it a task is another one.
const AEHNLICH_AB: f64 = 0.6;

/// Arrays of a topic whose tasks may have no `id` of their own.
const ARTEN_OHNE_ID: [&str; 3] = ["altaufgabe", "ueb", "zusatz"];

/// A lesson in the vault that came from a task without an `id`.
#[derive(Debug, Clone)]
struct Bekannt {
    /// The part of `herkunft` after the kind: `<slug>-<n>` or `<slug>-i<hash>`.
    id: String,
    /// Its task text, see [`normal`].
    text: String,
    /// See [`quelle_der_lektion`].
    quelle: String,
}

/// By kind and topic slug.
type Bekannte = BTreeMap<(String, String), Vec<Bekannt>>;

/// A task without an `id`, as [`ids_zuordnen`] needs it.
struct Eintrag<'a> {
    /// Index in the array.
    pos: usize,
    /// See [`normal`].
    text: String,
    /// `quelle` or `titel`: tells apart two tasks with the same short text.
    merkmal: &'a str,
    /// `quelle`; a similar text from another one is another task.
    quelle: &'a str,
}

/// Task text as the lesson holds it, with whitespace evened out.
fn normal(text: &str) -> String {
    im_container(text)
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// How much of the words two normalized texts share, 0 to 1 (Dice coefficient).
fn aehnlichkeit(a: &str, b: &str) -> f64 {
    let mut worte: BTreeMap<&str, usize> = BTreeMap::new();
    for w in a.split(' ').filter(|w| !w.is_empty()) {
        *worte.entry(w).or_default() += 1;
    }
    let anzahl_a: usize = worte.values().sum();
    let mut anzahl_b = 0;
    let mut gemeinsam = 0;
    for w in b.split(' ').filter(|w| !w.is_empty()) {
        anzahl_b += 1;
        if let Some(n) = worte.get_mut(w).filter(|n| **n > 0) {
            *n -= 1;
            gemeinsam += 1;
        }
    }
    let gesamt = anzahl_a.saturating_add(anzahl_b);
    if gesamt == 0 {
        return 0.0;
    }
    (2.0 * gemeinsam as f64 / gesamt as f64).clamp(0.0, 1.0)
}

/// `<slug>-i<hash>`: the same for the same task, wherever it stands in the array.
fn id_aus_inhalt(lz: &str, e: &Eintrag) -> String {
    let hash = fnv1a_128(format!("{}\n{}", e.merkmal, e.text).as_bytes());
    format!("{lz}-i{:012x}", hash & 0xffff_ffff_ffff)
}

/// Topic slug of an ID without an `id` of its own, `None` for any other ID.
fn slug_von(id: &str) -> Option<&str> {
    let (lz, ende) = id.rsplit_once('-')?;
    let aus_inhalt = ende
        .strip_prefix('i')
        .is_some_and(|h| h.len() == 12 && h.bytes().all(|b| b.is_ascii_hexdigit()));
    let aus_position = !ende.is_empty() && ende.bytes().all(|b| b.is_ascii_digit());
    (aus_inhalt || aus_position).then_some(lz)
}

/// The `quelle` an imported lesson names in the first line of its introduction: `*<quelle>*`,
/// for a past exam task `*<quelle> (<punkte>)*`. Empty if it names none.
fn quelle_der_lektion(art: &str, body: &str) -> String {
    let innen = body
        .lines()
        .find(|z| !z.trim().is_empty())
        .and_then(|z| z.trim().strip_prefix('*')?.strip_suffix('*'))
        .unwrap_or_default();
    let quelle = match innen.rsplit_once(" (") {
        Some((q, _)) if art == "altaufgabe" => q,
        _ => innen,
    };
    quelle.trim().to_string()
}

/// The lessons of `fach_dir` that came from tasks without an `id`. A lesson that no longer
/// reads counts with an empty text, so nothing else takes its ID by accident.
fn bekannte_lesen(vault: &Vault, fach: &str, fach_dir: &Path) -> Result<Bekannte> {
    let mut out = Bekannte::new();
    let dir = vault.root().join(fach_dir).join("lektionen");
    let es = match std::fs::read_dir(&dir) {
        Ok(es) => es,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(out),
        Err(e) => return Err(io(&dir)(e)),
    };
    let praefix = format!("lernzentrale:{fach}/");
    for e in es {
        let pfad = e.map_err(io(&dir))?.path();
        if pfad.extension().is_none_or(|x| x != "md") {
            continue;
        }
        let text = std::fs::read_to_string(&pfad).map_err(io(&pfad))?;
        let Ok(doc) = frontmatter::parse(&text) else {
            continue;
        };
        let Some((art, id)) = doc
            .get_str("herkunft")
            .and_then(|h| h.strip_prefix(&praefix))
            .and_then(|h| h.split_once('/'))
        else {
            continue;
        };
        let Some(lz) = slug_von(id).filter(|_| ARTEN_OHNE_ID.contains(&art)) else {
            continue;
        };
        let aufgabe = lektion::lade(&text)
            .ok()
            .and_then(|l| {
                let f = l.schritt("s-aufgabe")?.frage.as_ref()?.text.clone();
                Some(f.split_whitespace().collect::<Vec<_>>().join(" "))
            })
            .unwrap_or_default();
        out.entry((art.to_string(), lz.to_string()))
            .or_default()
            .push(Bekannt {
                id: id.to_string(),
                text: aufgabe,
                quelle: quelle_der_lektion(art, &doc.body),
            });
    }
    Ok(out)
}

/// The ID (the part of `herkunft` after the kind) of each task of one array, by position.
///
/// A known lesson with the same text keeps its ID wherever the task stands now, then the most
/// similar one from the same `quelle` takes a changed text, and what is left is new and gets
/// [`id_aus_inhalt`]. A lesson that finds no task stays as it is and is reported: progress must
/// never land on another task. `belegt` are IDs that tasks of this array carry themselves.
fn ids_zuordnen(
    bekannt: &Bekannte,
    (fach, art, lz): (&str, &str, &str),
    eintraege: &[Eintrag],
    belegt: &BTreeSet<String>,
    b: &mut Bericht,
) -> BTreeMap<usize, String> {
    let schluessel = (art.to_string(), lz.to_string());
    let mut frei: Vec<&Bekannt> = bekannt
        .get(&schluessel)
        .into_iter()
        .flatten()
        .filter(|k| !belegt.contains(&k.id))
        .collect();
    let an_der_stelle = |pos: usize| format!("{lz}-{}", pos.saturating_add(1));
    let mut ids = BTreeMap::new();

    // Same text; if several share it, the one at this position first.
    for nur_stelle in [true, false] {
        for e in eintraege.iter().filter(|e| !e.text.is_empty()) {
            if ids.contains_key(&e.pos) {
                continue;
            }
            let treffer = frei
                .iter()
                .position(|k| k.text == e.text && (!nur_stelle || k.id == an_der_stelle(e.pos)));
            if let Some(i) = treffer {
                ids.insert(e.pos, frei.remove(i).id.clone());
            }
        }
    }

    // A changed text: the best pairs first. Exam tasks of different years can read much alike,
    // so a pair with another `quelle` is no match, only worth a word in the report.
    let mut paare = Vec::new();
    let mut andere_quelle = Vec::new();
    for e in eintraege.iter().filter(|e| !ids.contains_key(&e.pos)) {
        for k in &frei {
            let wert = aehnlichkeit(&e.text, &k.text);
            if !wert.is_finite() || wert < AEHNLICH_AB {
                continue;
            }
            let paar = (wert, e.pos, k.id.clone());
            if !e.quelle.is_empty() && !k.quelle.is_empty() && e.quelle != k.quelle {
                andere_quelle.push(paar);
            } else {
                paare.push(paar);
            }
        }
    }
    let beste_zuerst = |x: &(f64, usize, String), y: &(f64, usize, String)| {
        y.0.total_cmp(&x.0).then(x.1.cmp(&y.1))
    };
    paare.sort_by(beste_zuerst);
    andere_quelle.sort_by(beste_zuerst);
    for (_, pos, id) in paare {
        if let Some(i) = frei.iter().position(|k| k.id == id) {
            if let std::collections::btree_map::Entry::Vacant(platz) = ids.entry(pos) {
                platz.insert(id);
                frei.remove(i);
            }
        }
    }

    // New tasks. An old lesson at the same position with another text stays untouched.
    let herkunft = |id: &str| format!("lernzentrale:{fach}/{art}/{id}");
    for e in eintraege {
        if ids.contains_key(&e.pos) {
            continue;
        }
        let neu = id_aus_inhalt(lz, e);
        let alt = an_der_stelle(e.pos);
        let verwandt = andere_quelle
            .iter()
            .filter(|(_, pos, _)| *pos == e.pos)
            .find_map(|(_, _, id)| frei.iter().position(|k| k.id == *id));
        if let Some(i) = verwandt {
            let k = frei.remove(i);
            b.warnungen.push(format!(
                "{}: ähnlicher Text, aber andere Quelle (`{}` statt `{}`), neue Lektion {}, die alte bleibt unverändert",
                herkunft(&k.id),
                e.quelle,
                k.quelle,
                herkunft(&neu)
            ));
        } else if let Some(i) = frei.iter().position(|k| k.id == alt) {
            frei.remove(i);
            b.warnungen.push(format!(
                "{}: Aufgabentext an dieser Position stark geändert, neue Lektion {}, die alte bleibt unverändert",
                herkunft(&alt),
                herkunft(&neu)
            ));
        }
        frei.retain(|k| k.id != neu);
        ids.insert(e.pos, neu);
    }
    for k in frei {
        b.warnungen.push(format!(
            "{}: nicht mehr im Export, die Lektion bleibt unverändert",
            herkunft(&k.id)
        ));
    }
    ids
}

/// An image of the export, ready to be written to the vault.
#[derive(Debug, Clone)]
struct ImportBild {
    /// Path relative to the vault, `anhang/<fach>/lz/<name>.<endung>`.
    pfad: String,
    inhalt: Vec<u8>,
    /// Caption (`cap`, then `hinweis`), already safe inside a container.
    text: String,
    /// Waits for an attempt (`verdeckt_ab=C`): solution images and task images that show a
    /// drawn-in solution (`spoiler`).
    verdeckt: bool,
}

/// One object the import would write: path relative to the vault and the document.
struct Ziel {
    pfad: PathBuf,
    doc: Document,
    /// The task has no `id` of its own, its ID comes from [`ids_zuordnen`]. A changed task text
    /// under that ID is reported.
    ohne_id: bool,
    /// For a past exam task: its `quelle` ("Altprüfung 2023, Aufgabe 6(d)"), to link it from
    /// the part of the exam it belongs to.
    fundstelle: Option<String>,
    /// Image files the lesson refers to, written together with it.
    bilder: Vec<ImportBild>,
}

/// ID derived only from `herkunft`: the same on every run and device (time part 0, as with the
/// LearnHarness import).
pub fn id_aus_herkunft(herkunft: &str) -> Id {
    Id::from_parts(0, fnv1a_128(herkunft.as_bytes()))
}

/// Reads the export in `ordner` (with `<fach>.json`, `<fach>/themen/*.json`,
/// `<fach>/probe/*.json`) and writes lessons and exams of the subject `fach`. The topic map
/// (`themen-map.json`, LZ slug → topic ID) is taken from `themen_map` or looked up in `ordner`
/// and its parent. Never touches a lesson without `herkunft`, nor `knoten/` or `notizen/`.
pub fn importieren(
    vault: &Vault,
    ordner: &Path,
    fach: Option<&str>,
    themen_map: Option<&Path>,
    trocken: bool,
) -> Result<Bericht> {
    importieren_mit_bildern(vault, ordner, fach, themen_map, None, trocken)
}

/// Like [`importieren`], with the folder that holds the image files of the export (`src` of
/// `bilder`/`loesungBilder`). Without it they are looked up in `<ordner>/<fach>/bilder`,
/// `<ordner>/bilder` and `<ordner>`.
pub fn importieren_mit_bildern(
    vault: &Vault,
    ordner: &Path,
    fach: Option<&str>,
    themen_map: Option<&Path>,
    bilder: Option<&Path>,
    trocken: bool,
) -> Result<Bericht> {
    let fach = fach.map(str::to_lowercase).ok_or_else(|| {
        Error::InvalidObject(
            "--fach fehlt: bitte das Fach angeben, zum Beispiel `--fach e4`".into(),
        )
    })?;
    if !FAECHER.contains(&fach.as_str()) {
        return Err(Error::InvalidObject(format!(
            "Fach {fach} wird noch nicht importiert, bisher nur: {}",
            FAECHER.join(", ")
        )));
    }
    let (fach_id, fach_dir) = fach_finden(vault, &fach)?;
    let mut b = Bericht::default();
    let map = themen_map_lesen(ordner, themen_map, &mut b)?;
    notenschluessel_melden(vault, ordner, &fach, &fach_dir, &mut b);
    let quelle = Quelle {
        ordner: ordner.to_path_buf(),
        bilder: match bilder {
            Some(d) => vec![d.to_path_buf()],
            None => vec![
                ordner.join(&fach).join("bilder"),
                ordner.join("bilder"),
                ordner.to_path_buf(),
            ],
        },
        fehlend: std::cell::Cell::new(0),
        bekannt: bekannte_lesen(vault, &fach, &fach_dir)?,
    };
    let mut ziele = Vec::new();
    themen_lesen(&quelle, &fach, fach_id, &fach_dir, &map, &mut ziele, &mut b)?;
    probe_lesen(ordner, &fach, fach_id, &fach_dir, &map, &mut ziele, &mut b)?;
    if quelle.fehlend.get() > 0 {
        b.warnungen.push(format!(
            "{} Bilddateien nicht gefunden (gesucht in {}); die Lernzentrale hält sie als Dateien ihres Artefakts, den Ordner mit `--bilder <ordner>` angeben",
            quelle.fehlend.get(),
            quelle
                .bilder
                .iter()
                .map(|d| d.display().to_string())
                .collect::<Vec<_>>()
                .join(", ")
        ));
    }
    aufgaben_verknuepfen(&mut ziele);
    let gesehen: BTreeSet<Id> = ziele.iter().filter_map(|z| z.doc.id()).collect();
    let benutzt = schreiben(vault, &fach, ziele, trocken, &mut b)?;
    verwaiste_bilder_melden(vault, &fach, &benutzt, &mut b);
    karten::verwaiste_melden(vault, &fach, &gesehen, trocken, &mut b)?;
    Ok(b)
}

/// Folder of the imported images, relative to the vault and with a trailing `/`. Every
/// `:::bild` with a path outside it belongs to the user.
fn lz_ordner(fach: &str) -> String {
    format!("{}/{fach}/lz/", anhang::ORDNER)
}

/// Where an image of a task comes from, for its name and the messages.
struct BildOrt<'a> {
    q: &'a Quelle,
    fach: &'a str,
    /// Slug of the task's `herkunft` without the subject (`ueb-ue25-01`).
    basis: String,
    wo: &'a str,
}

/// `bilder` and `loesungBilder` of a task. What cannot be carried over is reported with its
/// reason; the lesson is written without it.
fn aufgaben_bilder(
    q: &Quelle,
    fach: &str,
    art: &str,
    id: &str,
    v: &Value,
    wo: &str,
    b: &mut Bericht,
) -> (Vec<ImportBild>, Vec<ImportBild>) {
    let ort = BildOrt {
        q,
        fach,
        basis: slug::slug(&format!("{art}-{id}")),
        wo,
    };
    (
        bilder_feld(&ort, v, "bilder", false, b),
        bilder_feld(&ort, v, "loesungBilder", true, b),
    )
}

/// The images of one field. The file name is `<basis>-b<n>` (task) or `<basis>-l<n>`
/// (solution) with `n` the position in the export, so a skipped image does not rename the
/// others.
fn bilder_feld(
    ort: &BildOrt,
    v: &Value,
    feld: &str,
    loesung: bool,
    b: &mut Bericht,
) -> Vec<ImportBild> {
    let eintraege: Vec<&Value> = match v.get(feld) {
        None | Some(Value::Null) => Vec::new(),
        Some(Value::Array(a)) => a.iter().collect(),
        Some(x) => vec![x],
    };
    let mut out = Vec::new();
    for (i, e) in eintraege.into_iter().enumerate() {
        let wo = format!("{} {feld}[{i}]", ort.wo);
        let (src, cap, hinweis, spoiler) = match e {
            Value::String(t) => (t.trim(), "", "", false),
            Value::Object(_) => {
                unbekannte(e, &FELDER_BILD, &wo, b);
                let spoiler = e.get("spoiler").and_then(Value::as_bool) == Some(true);
                (s(e, "src"), s(e, "cap"), s(e, "hinweis"), spoiler)
            }
            _ => {
                b.bilder_uebersprungen
                    .push(format!("{wo}: weder Dateiname noch Objekt"));
                continue;
            }
        };
        let (endung, inhalt) = match bild_holen(ort.q, src) {
            Ok(x) => x,
            Err(grund) => {
                b.bilder_uebersprungen
                    .push(format!("{wo} `{}`: {grund}", kurz(src)));
                continue;
            }
        };
        let art = if loesung { 'l' } else { 'b' };
        let mut text = im_container(cap);
        if !hinweis.is_empty() {
            if !text.is_empty() {
                text.push_str("\n\n");
            }
            text.push_str(&format!("Hinweis: {}", im_container(hinweis)));
        }
        out.push(ImportBild {
            pfad: format!(
                "{}{}-{art}{}.{endung}",
                lz_ordner(ort.fach),
                ort.basis,
                i + 1
            ),
            inhalt,
            text,
            verdeckt: loesung || spoiler,
        });
    }
    out
}

/// A `src` shortened for a message (data URLs and SVG text can be long).
fn kurz(src: &str) -> String {
    match src.char_indices().nth(40) {
        Some((i, _)) => format!("{}…", &src[..i]),
        None => src.to_string(),
    }
}

/// Reads one image of the export: a data URL, SVG text or a file name in one of the image
/// folders. Web addresses are never fetched. Returns the file ending and the bytes.
fn bild_holen(q: &Quelle, src: &str) -> std::result::Result<(String, Vec<u8>), String> {
    if src.is_empty() {
        return Err("ohne `src`".into());
    }
    let (endung, inhalt) = if let Some(rest) = src.strip_prefix("data:") {
        data_url(rest)?
    } else if src.starts_with("<svg") || src.starts_with("<?xml") {
        ("svg".to_string(), src.as_bytes().to_vec())
    } else if src.contains("://") || src.starts_with("//") {
        return Err("externe Adresse, wird nicht heruntergeladen".into());
    } else {
        datei_holen(q, src)?
    };
    let passt = match endung.as_str() {
        "png" => inhalt.starts_with(b"\x89PNG\r\n\x1a\n"),
        "jpg" | "jpeg" => inhalt.starts_with(&[0xff, 0xd8, 0xff]),
        "webp" => inhalt.len() > 12 && inhalt.starts_with(b"RIFF") && &inhalt[8..12] == b"WEBP",
        _ => {
            crate::bruecke::pruefe_svg_inhalt(&inhalt, false)?;
            true
        }
    };
    if !passt {
        return Err(format!("Inhalt ist kein {endung}-Bild"));
    }
    let n = inhalt.len() as u64;
    if endung != "svg" && n > GROESSE_WARNUNG {
        return Err(format!(
            "Rasterbild mit {}, über {} wird es nicht übernommen (verkleinern oder als SVG)",
            anhang::mb(n),
            anhang::mb(GROESSE_WARNUNG)
        ));
    }
    if n > GROESSE_MAX {
        return Err(format!(
            "{} groß, die App lädt höchstens {}",
            anhang::mb(n),
            anhang::mb(GROESSE_MAX)
        ));
    }
    Ok((endung, inhalt))
}

/// `data:<typ>[;base64],<daten>` without the `data:`.
fn data_url(rest: &str) -> std::result::Result<(String, Vec<u8>), String> {
    let (kopf, daten) = rest
        .split_once(',')
        .ok_or("Data-URL kaputt: kein Komma vor den Daten")?;
    let mut teile = kopf.split(';');
    let typ = teile.next().unwrap_or_default().trim().to_ascii_lowercase();
    let ist_base64 = teile.any(|t| t.trim().eq_ignore_ascii_case("base64"));
    let endung = anhang::ENDUNGEN
        .iter()
        .find(|(_, m)| *m == typ)
        .map(|(e, _)| (*e).to_string())
        .ok_or_else(|| format!("Data-URL mit Typ `{typ}`, erlaubt sind png, jpg, webp und svg"))?;
    let inhalt = if ist_base64 {
        base64_lesen(daten).ok_or("Data-URL kaputt: kein gültiges Base64")?
    } else {
        prozent_lesen(daten).ok_or("Data-URL kaputt: ungültige %-Kodierung")?
    };
    if inhalt.is_empty() {
        return Err("Data-URL kaputt: ohne Daten".into());
    }
    Ok((endung, inhalt))
}

/// Standard or URL-safe Base64, padding optional, whitespace ignored.
pub(crate) fn base64_lesen(text: &str) -> Option<Vec<u8>> {
    let zeichen: Vec<u8> = text.bytes().filter(|c| !c.is_ascii_whitespace()).collect();
    let ohne = zeichen
        .strip_suffix(b"==")
        .or_else(|| zeichen.strip_suffix(b"="))
        .unwrap_or(&zeichen);
    if ohne.len() % 4 == 1 {
        return None;
    }
    let mut out = Vec::with_capacity(ohne.len() * 3 / 4);
    let (mut puffer, mut bits) = (0u32, 0u32);
    for &c in ohne {
        let wert = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            _ => return None,
        };
        puffer = (puffer << 6) | u32::from(wert);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((puffer >> bits) as u8);
            puffer &= (1 << bits) - 1;
        }
    }
    Some(out)
}

/// `%XX` escapes of a data URL without `;base64`.
fn prozent_lesen(text: &str) -> Option<Vec<u8>> {
    let b = text.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let hex = b.get(i + 1..i + 3)?;
            if !hex.iter().all(u8::is_ascii_hexdigit) {
                return None;
            }
            out.push(u8::from_str_radix(std::str::from_utf8(hex).ok()?, 16).ok()?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    Some(out)
}

/// An image named by a relative file name (`e4-ue25-01.png`, `sub/x.svg`), from the first
/// image folder that holds it.
fn datei_holen(q: &Quelle, src: &str) -> std::result::Result<(String, Vec<u8>), String> {
    let teile: Vec<&str> = src.split('/').collect();
    if src.contains(['\\', ':'])
        || teile
            .iter()
            .any(|t| t.is_empty() || *t == "." || *t == "..")
    {
        return Err("kein Dateiname im Export (absolut, `..` oder `\\`)".into());
    }
    let endung = src
        .rsplit_once('.')
        .map(|(_, e)| e.to_ascii_lowercase())
        .filter(|e| anhang::ENDUNGEN.iter().any(|(x, _)| x == e))
        .ok_or("Endung nicht erlaubt (png, jpg, jpeg, webp, svg)")?;
    for dir in &q.bilder {
        let pfad = teile.iter().fold(dir.clone(), |p, t| p.join(t));
        let Ok(meta) = std::fs::symlink_metadata(&pfad) else {
            continue;
        };
        if !meta.is_file() {
            continue;
        }
        let Ok(basis) = dir.canonicalize() else {
            continue;
        };
        let Ok(echt) = pfad.canonicalize() else {
            continue;
        };
        if !echt.starts_with(&basis) {
            return Err("Datei zeigt über einen Link aus dem Bildordner hinaus".into());
        }
        if meta.len() > GROESSE_MAX {
            return Err(format!(
                "{} groß, die App lädt höchstens {}",
                anhang::mb(meta.len()),
                anhang::mb(GROESSE_MAX)
            ));
        }
        use std::io::Read;
        let mut inhalt = Vec::new();
        std::fs::File::open(&echt)
            .and_then(|f| f.take(GROESSE_MAX + 1).read_to_end(&mut inhalt))
            .map_err(|e| format!("nicht lesbar ({e})"))?;
        if inhalt.len() as u64 > GROESSE_MAX {
            return Err(format!(
                "{} groß, die App lädt höchstens {}",
                anhang::mb(inhalt.len() as u64),
                anhang::mb(GROESSE_MAX)
            ));
        }
        return Ok((endung, inhalt));
    }
    q.fehlend.set(q.fehlend.get() + 1);
    Err("Datei nicht gefunden".into())
}

/// Files in `anhang/<fach>/lz/` that no imported lesson refers to any more (the task or the
/// image left the Lernzentrale). They are reported, never deleted.
fn verwaiste_bilder_melden(vault: &Vault, fach: &str, benutzt: &BTreeSet<String>, b: &mut Bericht) {
    let ordner = lz_ordner(fach);
    let Ok(es) = std::fs::read_dir(vault.root().join(&ordner)) else {
        return;
    };
    let mut namen: Vec<String> = es
        .filter_map(|e| e.ok())
        .filter(|e| e.file_type().is_ok_and(|t| t.is_file()))
        .map(|e| format!("{ordner}{}", e.file_name().to_string_lossy()))
        .filter(|p| !benutzt.contains(p))
        .collect();
    namen.sort();
    for p in namen {
        b.warnungen.push(format!(
            "{p}: keine importierte Lektion zeigt das Bild mehr (nicht gelöscht)"
        ));
    }
}

/// A `:::bild` block the user added to an imported lesson, with its place.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Nutzerbild {
    /// `""` for the introduction, else the step's anchor (`s-aufgabe`).
    abschnitt: String,
    /// Number of imported blocks and paragraphs before it in its section.
    nach: usize,
    /// Nothing imported follows it in its section, so it stays at the end.
    ende: bool,
    text: String,
}

/// A section of a lesson body: the introduction or one step, with its blocks and paragraphs
/// as line ranges (inclusive).
struct Abschnitt {
    schluessel: String,
    kopf: Option<usize>,
    einheiten: Vec<(usize, usize)>,
}

/// A step heading as the lesson reader sees it: `##` after at most three spaces.
fn ist_schritt(zeile: &str) -> bool {
    let rest = zeile.trim_start_matches(' ');
    zeile.len() - rest.len() <= 3
        && rest
            .strip_prefix("##")
            .is_some_and(|r| r.is_empty() || r.starts_with([' ', '\t']))
}

/// The step's anchor (`s-aufgabe` from `{#s-aufgabe verdeckt_ab=C}`), else the heading.
fn schritt_schluessel(zeile: &str) -> String {
    match zeile.split_once("{#") {
        Some((_, r)) => r
            .split(|c: char| c.is_whitespace() || c == '}')
            .next()
            .unwrap_or_default()
            .to_string(),
        None => zeile.trim().to_string(),
    }
}

fn gliedern(zeilen: &[&str]) -> Vec<Abschnitt> {
    let mut out = vec![Abschnitt {
        schluessel: String::new(),
        kopf: None,
        einheiten: Vec::new(),
    }];
    let mut i = 0;
    while i < zeilen.len() {
        let t = zeilen[i].trim();
        if ist_schritt(zeilen[i]) {
            out.push(Abschnitt {
                schluessel: schritt_schluessel(zeilen[i]),
                kopf: Some(i),
                einheiten: Vec::new(),
            });
            i += 1;
            continue;
        }
        if t.is_empty() {
            i += 1;
            continue;
        }
        let start = i;
        if t.starts_with(":::") && t != ":::" {
            // A container runs to its closing `:::` (or to the end of an unclosed one).
            i += 1;
            while i < zeilen.len() && zeilen[i].trim() != ":::" {
                i += 1;
            }
            i = i.min(zeilen.len() - 1);
        } else {
            // A paragraph runs to the next blank line, block or step.
            while i + 1 < zeilen.len() {
                let n = zeilen[i + 1];
                if n.trim().is_empty() || n.trim().starts_with(":::") || ist_schritt(n) {
                    break;
                }
                i += 1;
            }
        }
        if let Some(a) = out.last_mut() {
            a.einheiten.push((start, i));
        }
        i += 1;
    }
    out
}

/// Whether a block's first line is a `:::bild` of the user (path outside `lz`).
fn ist_nutzerbild(zeile: &str, lz: &str) -> bool {
    let Some(rest) = zeile.trim().strip_prefix(":::bild") else {
        return false;
    };
    (rest.is_empty() || rest.starts_with(char::is_whitespace)) && !rest.trim_start().starts_with(lz)
}

/// The user's `:::bild` blocks of a lesson body, in file order.
fn nutzerbilder(body: &str, lz: &str) -> Vec<Nutzerbild> {
    let zeilen: Vec<&str> = body.lines().collect();
    let mut out = Vec::new();
    for a in gliedern(&zeilen) {
        let eigen: Vec<bool> = a
            .einheiten
            .iter()
            .map(|(s, _)| ist_nutzerbild(zeilen[*s], lz))
            .collect();
        let mut nach = 0;
        for (k, &(s, e)) in a.einheiten.iter().enumerate() {
            if eigen[k] {
                out.push(Nutzerbild {
                    abschnitt: a.schluessel.clone(),
                    nach,
                    ende: eigen[k + 1..].iter().all(|x| *x),
                    text: zeilen[s..=e].join("\n"),
                });
            } else {
                nach += 1;
            }
        }
    }
    out
}

/// Puts the user's images into a freshly imported body at their places: before the same
/// imported block or paragraph of the same section, or at its end. A step that no longer
/// exists sends its images to the end of the last section; their keys are returned.
fn einsetzen(body: &str, bilder: &[Nutzerbild]) -> (String, Vec<String>) {
    let zeilen: Vec<&str> = body.lines().collect();
    let abschnitte = gliedern(&zeilen);
    let mut einfuegen: BTreeMap<usize, Vec<String>> = BTreeMap::new();
    let mut fehlend = Vec::new();
    for nb in bilder {
        let (a, ende) = match abschnitte.iter().find(|a| a.schluessel == nb.abschnitt) {
            Some(a) => (a, nb.ende || nb.nach >= a.einheiten.len()),
            None => {
                fehlend.push(nb.abschnitt.clone());
                // `gliedern` always returns the introduction, so there is a last section.
                let Some(a) = abschnitte.last() else { continue };
                (a, true)
            }
        };
        let (zeile, davor) = if !ende {
            (a.einheiten[nb.nach].0, true)
        } else {
            match (a.einheiten.last(), a.kopf) {
                (Some(&(_, e)), _) => (e + 1, false),
                (None, Some(k)) => (k + 1, false),
                (None, None) => (0, true),
            }
        };
        let neu = einfuegen.entry(zeile).or_default();
        if davor {
            neu.extend([nb.text.clone(), String::new()]);
        } else {
            neu.extend([String::new(), nb.text.clone()]);
        }
    }
    let mut out: Vec<String> = Vec::new();
    for (i, z) in zeilen.iter().enumerate() {
        if let Some(n) = einfuegen.remove(&i) {
            out.extend(n);
        }
        out.push((*z).to_string());
    }
    for (_, n) in einfuegen {
        out.extend(n);
    }
    let mut text = out.join("\n");
    text.push('\n');
    (text, fehlend)
}

/// The subject whose `kurz` matches (case does not matter), with its folder relative to the vault.
fn fach_finden(vault: &Vault, kurz: &str) -> Result<(Id, PathBuf)> {
    let (faecher, _) = objekte::list(vault, Typ::Fach)?;
    let treffer: Vec<_> = faecher
        .iter()
        .filter(|o| {
            o.doc
                .get_str("kurz")
                .is_some_and(|k| k.trim().to_lowercase() == kurz.to_lowercase())
        })
        .collect();
    let [o] = treffer.as_slice() else {
        return Err(Error::InvalidObject(format!(
            "im Vault gibt es {} Fächer mit kurz: {kurz}, erwartet genau eins",
            treffer.len()
        )));
    };
    let id = o
        .id()
        .ok_or_else(|| Error::InvalidObject(format!("Fach {kurz} hat keine id")))?;
    let dir = o
        .path
        .parent()
        .and_then(|p| p.strip_prefix(vault.root()).ok())
        .map(Path::to_path_buf)
        .ok_or_else(|| Error::InvalidObject(format!("Fach {kurz} hat keinen Ordner")))?;
    Ok((id, dir))
}

/// `fach.md` belongs to whoever set up the subject, so the import never writes it. A
/// grade key in `<fach>.json` that the vault lacks is reported for a manual edit instead.
fn notenschluessel_melden(
    vault: &Vault,
    ordner: &Path,
    fach: &str,
    fach_dir: &Path,
    b: &mut Bericht,
) {
    let Ok(roh) = json_lesen(&ordner.join(format!("{fach}.json"))) else {
        return;
    };
    let Some(lz) = roh.get("notenschluessel").filter(|n| n.is_array()) else {
        return;
    };
    if crate::altpruefung::notenschluessel(&vault.root().join(fach_dir)).is_none() {
        b.warnungen.push(format!(
            "{fach}.json: notenschluessel {lz} fehlt in fach.md oder ist dort ungültig, bitte von Hand eintragen (der Import schreibt fach.md nicht)"
        ));
    }
}

fn json_lesen(pfad: &Path) -> Result<Value> {
    let text = std::fs::read_to_string(pfad).map_err(io(pfad))?;
    // PowerShell writes a BOM; JSON itself does not allow one.
    serde_json::from_str(text.trim_start_matches('\u{feff}'))
        .map_err(|e| Error::InvalidObject(format!("{}: {e}", pfad.display())))
}

/// LZ slug → topic ID from `themen-map.json` (`lz`, and the ID as first word of `ausgabe`).
fn themen_map_lesen(
    ordner: &Path,
    explizit: Option<&Path>,
    b: &mut Bericht,
) -> Result<BTreeMap<String, Id>> {
    let kandidaten: Vec<PathBuf> = match explizit {
        Some(p) => vec![p.to_path_buf()],
        None => [Some(ordner), ordner.parent()]
            .into_iter()
            .flatten()
            .map(|d| d.join("themen-map.json"))
            .collect(),
    };
    let Some(pfad) = kandidaten.iter().find(|p| p.is_file()) else {
        return Err(Error::InvalidObject(format!(
            "themen-map.json nicht gefunden (gesucht: {})",
            kandidaten
                .iter()
                .map(|p| p.display().to_string())
                .collect::<Vec<_>>()
                .join(", ")
        )));
    };
    let wert = json_lesen(pfad)?;
    let eintraege = wert.as_array().ok_or_else(|| {
        Error::InvalidObject(format!("{}: erwartet ein JSON-Array", pfad.display()))
    })?;
    let mut map = BTreeMap::new();
    for e in eintraege {
        let lz = e.get("lz").and_then(Value::as_str);
        let id = e
            .get("ausgabe")
            .and_then(Value::as_str)
            .and_then(|a| a.split_whitespace().next())
            .and_then(|s| s.parse::<Id>().ok());
        match (lz, id) {
            (Some(lz), Some(id)) => {
                map.insert(lz.to_string(), id);
            }
            _ => b.warnungen.push(format!(
                "themen-map.json: Eintrag ohne lz oder ID übersprungen: {e}"
            )),
        }
    }
    Ok(map)
}

fn s<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k)
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("")
}

fn unbekannte(v: &Value, bekannt: &[&str], wo: &str, b: &mut Bericht) {
    for k in v.as_object().into_iter().flat_map(|o| o.keys()) {
        if !bekannt.contains(&k.as_str()) {
            b.warnungen
                .push(format!("{wo}: unbekanntes Feld `{k}` nicht übernommen"));
        }
    }
}

fn dateien(dir: &Path) -> Result<Vec<PathBuf>> {
    let mut v = Vec::new();
    match std::fs::read_dir(dir) {
        Ok(es) => {
            for e in es {
                let p = e.map_err(io(dir))?.path();
                if p.extension().is_some_and(|x| x == "json") && p.is_file() {
                    v.push(p);
                }
            }
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(io(dir)(e)),
    }
    v.sort();
    Ok(v)
}

/// `minuten` is a number in some topics and a string ("15") in others.
fn minuten(v: &Value) -> Option<u64> {
    match v.get("minuten")? {
        Value::Number(n) => n.as_u64(),
        Value::String(s) => s.trim().parse().ok(),
        _ => None,
    }
}

/// Recommendations the Lernzentrale appends to sheet task titles.
const EMPFEHLUNGEN: [&str; 3] = ["machen", "optional", "weglassen"];

/// Splits a sheet task title like `Madelung-Konstante von NaCl (machen, S. 88)` into the
/// title, the recommendation and the page. Any other trailing parenthesis is part of the title.
fn blatt_titel(t: &str) -> (&str, Option<&str>, Option<&str>) {
    let t = t.trim();
    let Some((kern, innen)) = t
        .strip_suffix(')')
        .and_then(|r| r.rfind('(').map(|i| (&r[..i], &r[i + 1..])))
    else {
        return (t, None, None);
    };
    let (mut empfehlung, mut seite) = (None, None);
    for teil in innen.split(',').map(str::trim) {
        let ist_seite = teil.strip_prefix("S.").map(str::trim).is_some_and(|n| {
            !n.is_empty()
                && n.chars()
                    .all(|c| c.is_ascii_digit() || c == '–' || c == '-')
        });
        if ist_seite && seite.is_none() {
            seite = Some(teil);
        } else if EMPFEHLUNGEN.contains(&teil) && empfehlung.is_none() {
            empfehlung = Some(teil);
        } else {
            return (t, None, None);
        }
    }
    let kern = kern.trim_end();
    if kern.is_empty() {
        return (t, None, None);
    }
    (kern, empfehlung, seite)
}

fn stamm(p: &Path) -> String {
    p.file_stem()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned()
}

/// Text that goes inside a container: a line starting with `#`/`##` would open a step and a
/// line starting with `:::` would close the container, so both are defused.
fn im_container(text: &str) -> String {
    text.trim()
        .replace("\r\n", "\n")
        .lines()
        .map(|z| {
            let t = z.trim_start();
            if t.starts_with(":::") {
                format!("\\{t}")
            } else if t.starts_with("# ") || t.starts_with("## ") {
                format!("###{}", t.trim_start_matches('#'))
            } else {
                z.to_string()
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// One hint as a numbered list item, continuation lines indented.
fn hinweis(text: &str) -> String {
    let t = im_container(text);
    let mut z = t.lines();
    let erste = z.next().unwrap_or("");
    let rest: Vec<String> = z.map(|l| format!("   {l}")).collect();
    std::iter::once(format!("1. {erste}"))
        .chain(rest)
        .collect::<Vec<_>>()
        .join("\n")
}

struct Aufgabe<'a> {
    art: &'a str,
    rolle: &'a str,
    id: String,
    titel: String,
    einleitung: Vec<String>,
    text: String,
    tipp: String,
    loesung: String,
    merke: String,
    minuten: Option<u64>,
    thema: Option<Id>,
    ohne_id: bool,
    /// `bilder` of the task: open ones go to the introduction, `spoiler` ones into the step.
    bilder: Vec<ImportBild>,
    /// `loesungBilder`: in the step after the solution, waiting for an attempt.
    loesung_bilder: Vec<ImportBild>,
}

/// One `:::bild` block (ends with a newline).
fn bild_block(b: &ImportBild) -> String {
    let regel = if b.verdeckt { " verdeckt_ab=C" } else { "" };
    if b.text.is_empty() {
        format!(":::bild {}{regel}\n:::\n", b.pfad)
    } else {
        format!(":::bild {}{regel}\n{}\n:::\n", b.pfad, b.text)
    }
}

fn lektion(fach: &str, fach_id: Id, fach_dir: &Path, a: Aufgabe) -> Ziel {
    let herkunft = format!("lernzentrale:{fach}/{}/{}", a.art, a.id);
    let id = id_aus_herkunft(&herkunft);
    let mut doc = Document::new(id, Typ::Lektion.as_str(), &a.titel);
    doc.set("fach", fach_id.to_string());
    if let Some(t) = a.thema {
        doc.set("thema", t.to_string());
    }
    if let Some(m) = a.minuten {
        doc.set("dauer_min", m);
    }
    doc.set("rolle", a.rolle);
    doc.set("herkunft", herkunft);
    let mut body = String::new();
    for e in a.einleitung.iter().filter(|e| !e.trim().is_empty()) {
        body.push_str(e.trim());
        body.push_str("\n\n");
    }
    // The step is covered in every level (`verdeckt_ab=C`), and so are its images until the
    // first attempt. An image the task needs therefore goes to the introduction, which is
    // open in every level; one that shows a solution waits in the step.
    let (verdeckt, offen): (Vec<&ImportBild>, Vec<&ImportBild>) =
        a.bilder.iter().partition(|b| b.verdeckt);
    for b in offen {
        body.push_str(&bild_block(b));
        body.push('\n');
    }
    body.push_str("## Aufgabe {#s-aufgabe verdeckt_ab=C}\n\n");
    for b in verdeckt {
        body.push_str(&bild_block(b));
        body.push('\n');
    }
    body.push_str(&format!(":::frage\n{}\n:::\n\n", im_container(&a.text)));
    if !a.tipp.is_empty() {
        body.push_str(&format!(":::hinweise\n{}\n:::\n\n", hinweis(&a.tipp)));
    }
    body.push_str(&format!(":::loesung\n{}\n:::\n", im_container(&a.loesung)));
    for b in &a.loesung_bilder {
        body.push('\n');
        body.push_str(&bild_block(b));
    }
    if !a.merke.is_empty() {
        body.push_str(&format!(
            "\n:::kernaussage\n{}\n:::\n",
            im_container(&a.merke)
        ));
    }
    doc.body = body;
    let pfad = fach_dir
        .join("lektionen")
        .join(slug::file_name(&id, &a.titel));
    Ziel {
        pfad,
        doc,
        ohne_id: a.ohne_id,
        fundstelle: None,
        bilder: a.bilder.into_iter().chain(a.loesung_bilder).collect(),
    }
}

fn ohne_loesung(pdf: &str) -> String {
    if pdf.is_empty() {
        "Keine ausgearbeitete Lösung in der Lernzentrale.".into()
    } else {
        format!("Keine ausgearbeitete Lösung in der Lernzentrale. Lösung im PDF: `{pdf}`")
    }
}

fn themen_lesen(
    q: &Quelle,
    fach: &str,
    fach_id: Id,
    fach_dir: &Path,
    map: &BTreeMap<String, Id>,
    ziele: &mut Vec<Ziel>,
    b: &mut Bericht,
) -> Result<()> {
    let bekannt: Vec<&str> = GENUTZT_THEMA
        .iter()
        .chain(VERWORFEN_THEMA.iter())
        .chain(["pdf"].iter())
        .copied()
        .collect();
    let themen = q.ordner.join(fach).join("themen");
    let pfade = dateien(&themen)?;
    // A wrong folder (one level too deep) must not look like an export that lost everything:
    // every card of the subject would be marked `verwaist`.
    if pfade.is_empty() {
        return Err(Error::InvalidObject(format!(
            "keine Themen in {}: ist das der Exportordner (darin `{fach}/themen/*.json`)? Nichts geändert",
            themen.display()
        )));
    }
    for pfad in pfade {
        let lz = stamm(&pfad);
        let wo = format!("{fach}/themen/{lz}.json");
        let t = json_lesen(&pfad)?;
        unbekannte(&t, &bekannt, &wo, b);
        let thema = map.get(&lz).copied();
        if thema.is_none() {
            b.warnungen.push(format!(
                "{wo}: Thema {lz} fehlt in themen-map.json, Lektionen ohne thema"
            ));
        }
        let thema_titel = s(&t, "titel");
        let liste = |feld: &str| -> Vec<&Value> {
            t.get(feld)
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .collect()
        };
        let ids = |art: &str, feld: &str, merkmal: &str, b: &mut Bericht| {
            let eigene = liste(feld);
            let belegt: BTreeSet<String> = eigene
                .iter()
                .map(|v| s(v, "id").to_string())
                .filter(|id| !id.is_empty())
                .collect();
            let eintraege: Vec<Eintrag> = eigene
                .iter()
                .enumerate()
                .filter(|(_, v)| s(v, "id").is_empty())
                .map(|(pos, v)| Eintrag {
                    pos,
                    text: normal(s(v, "text")),
                    merkmal: s(v, merkmal),
                    quelle: s(v, "quelle").trim(),
                })
                .collect();
            ids_zuordnen(&q.bekannt, (fach, art, &lz), &eintraege, &belegt, b)
        };
        let alt_ids = ids("altaufgabe", "original", "quelle", b);
        for (i, o) in liste("original").into_iter().enumerate() {
            unbekannte(o, &FELDER_ORIGINAL, &format!("{wo} original[{i}]"), b);
            let quelle = s(o, "quelle");
            // The topic's own worked task is one of its past exam tasks; reuse its solution.
            let passt = !quelle.is_empty() && s(&t, "aufgabe").contains(quelle);
            let (tipp, loesung) = if passt {
                (s(&t, "ansatz").to_string(), s(&t, "loesung").to_string())
            } else {
                (String::new(), ohne_loesung(s(&t, "pdf")))
            };
            let titel = if quelle.is_empty() {
                format!("{thema_titel}: Altaufgabe {}", i + 1)
            } else {
                format!("{thema_titel}: {quelle}")
            };
            let (id, ohne_id) = match s(o, "id") {
                "" => (alt_ids[&i].clone(), true),
                x => (x.to_string(), false),
            };
            let wo_o = format!("{wo} original[{i}]");
            let (bilder, loesung_bilder) = aufgaben_bilder(q, fach, "altaufgabe", &id, o, &wo_o, b);
            ziele.push(lektion(
                fach,
                fach_id,
                fach_dir,
                Aufgabe {
                    art: "altaufgabe",
                    rolle: "altaufgabe",
                    id,
                    titel,
                    einleitung: vec![format!("*{quelle} ({})*", s(o, "punkte"))],
                    text: s(o, "text").into(),
                    tipp,
                    loesung,
                    merke: String::new(),
                    minuten: None,
                    thema,
                    ohne_id,
                    bilder,
                    loesung_bilder,
                },
            ));
            if let Some(z) = ziele.last_mut().filter(|_| !quelle.is_empty()) {
                z.fundstelle = Some(quelle.to_string());
            }
        }
        let ueb_ids = ids("ueb", "ueb", "titel", b);
        for (i, u) in liste("ueb").into_iter().enumerate() {
            unbekannte(u, &FELDER_UEB, &format!("{wo} ueb[{i}]"), b);
            let (id, ohne_id) = match s(u, "id") {
                "" => (ueb_ids[&i].clone(), true),
                x => (x.to_string(), false),
            };
            let wo_u = format!("{wo} ueb[{i}]");
            let (bilder, loesung_bilder) = aufgaben_bilder(q, fach, "ueb", &id, u, &wo_u, b);
            ziele.push(lektion(
                fach,
                fach_id,
                fach_dir,
                Aufgabe {
                    art: "ueb",
                    rolle: "uebung",
                    id,
                    titel: s(u, "titel").into(),
                    einleitung: vec![format!("*{}*", s(u, "quelle")), s(u, "warum").into()],
                    text: s(u, "text").into(),
                    tipp: s(u, "tipp").into(),
                    loesung: s(u, "loesung").into(),
                    merke: s(u, "merke").into(),
                    minuten: minuten(u),
                    thema,
                    ohne_id,
                    bilder,
                    loesung_bilder,
                },
            ));
        }
        let zusatz_ids = ids("zusatz", "zusatz", "titel", b);
        for (i, z) in liste("zusatz").into_iter().enumerate() {
            unbekannte(z, &FELDER_ZUSATZ, &format!("{wo} zusatz[{i}]"), b);
            let (id, ohne_id) = match s(z, "id") {
                "" => (zusatz_ids[&i].clone(), true),
                x => (x.to_string(), false),
            };
            ziele.push(lektion(
                fach,
                fach_id,
                fach_dir,
                Aufgabe {
                    art: "zusatz",
                    rolle: "uebung",
                    id,
                    titel: s(z, "titel").into(),
                    einleitung: vec![format!("*{}*", s(z, "quelle"))],
                    text: s(z, "text").into(),
                    tipp: String::new(),
                    loesung: s(z, "loesung").into(),
                    merke: String::new(),
                    minuten: None,
                    thema,
                    ohne_id,
                    bilder: Vec::new(),
                    loesung_bilder: Vec::new(),
                },
            ));
        }
        let kontext = karten::Thema {
            fach,
            fach_id,
            fach_dir,
            lz: &lz,
            thema,
            titel: thema_titel,
            wo: &wo,
        };
        karten::ziele(&kontext, &t, ziele, b);
    }
    Ok(())
}

fn nr_text(v: Option<&Value>) -> String {
    match v {
        Some(Value::String(s)) => s.trim().to_string(),
        Some(Value::Number(n)) => n.to_string(),
        _ => String::new(),
    }
}

fn probe_lesen(
    ordner: &Path,
    fach: &str,
    fach_id: Id,
    fach_dir: &Path,
    map: &BTreeMap<String, Id>,
    ziele: &mut Vec<Ziel>,
    b: &mut Bericht,
) -> Result<()> {
    let bekannt: Vec<&str> = FELDER_PROBE
        .iter()
        .chain(["vollstaendig"].iter())
        .copied()
        .collect();
    for pfad in dateien(&ordner.join(fach).join("probe"))? {
        let name = stamm(&pfad);
        let wo = format!("{fach}/probe/{name}.json");
        let p = json_lesen(&pfad)?;
        unbekannte(&p, &bekannt, &wo, b);
        let aufgaben: Vec<&Value> = p
            .get("aufgaben")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .collect();
        let themen = |a: &Value, b: &mut Bericht| -> (Vec<String>, Option<Id>) {
            let mut v = Vec::new();
            for t in a
                .get("themen")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
            {
                let lz = t.as_str().unwrap_or_default();
                match map.get(lz) {
                    Some(id) => v.push(id.to_string()),
                    None => {
                        b.warnungen
                            .push(format!("{wo}: Thema {lz} fehlt in themen-map.json"));
                        v.push(lz.to_string());
                    }
                }
            }
            let erstes = v.first().and_then(|s| s.parse().ok());
            (v, erstes)
        };
        match s(&p, "art") {
            "pruefung" => {
                let herkunft = format!("lernzentrale:{fach}/pruefung/{name}");
                let id = id_aus_herkunft(&herkunft);
                let titel = match s(&p, "titel") {
                    "" => name.clone(),
                    t => t.to_string(),
                };
                let mut doc = Document::new(id, Typ::Pruefung.as_str(), &titel);
                doc.set("fach", fach_id.to_string());
                doc.set("art", "pruefung");
                for k in ["datum", "prof", "quelle", "link"] {
                    if !s(&p, k).is_empty() {
                        doc.set(k, s(&p, k));
                    }
                }
                // `dauer` is whole minutes in the vault (altpruefung rejects anything else);
                // the Lernzentrale uses the field for the allowed aids, which go to the text.
                let erlaubt = match p.get("dauer") {
                    Some(Value::Number(n)) if n.is_u64() => {
                        doc.set("dauer", n.as_u64().unwrap_or_default());
                        String::new()
                    }
                    _ => match s(&p, "dauer") {
                        "" => String::new(),
                        d => format!("Erlaubt: {d}\n"),
                    },
                };
                if let Some(m) = p
                    .get("max")
                    .and_then(Value::as_f64)
                    .filter(|m| m.is_finite())
                {
                    doc.set("max", m);
                }
                doc.set("herkunft", herkunft);
                let mut teile = Vec::new();
                for (i, a) in aufgaben.iter().enumerate() {
                    unbekannte(a, &FELDER_TEILAUFGABE, &format!("{wo} aufgaben[{i}]"), b);
                    let mut m = serde_yaml::Mapping::new();
                    m.insert("nr".into(), nr_text(a.get("nr")).into());
                    if let Some(pk) = a.get("punkte") {
                        match pk.as_f64() {
                            Some(wert) if wert.is_finite() => {
                                m.insert("punkte".into(), wert.into());
                            }
                            // Left out, so the validation before writing skips the exam with a reason.
                            _ => b.warnungen.push(format!(
                                "{wo} aufgaben[{i}]: punkte `{}` nicht lesbar",
                                pk.as_str().map_or_else(|| pk.to_string(), str::to_string)
                            )),
                        }
                    }
                    m.insert("titel".into(), s(a, "titel").into());
                    let (t, _) = themen(a, b);
                    m.insert(
                        "themen".into(),
                        Yaml::Sequence(t.into_iter().map(Yaml::from).collect()),
                    );
                    teile.push(Yaml::Mapping(m));
                }
                doc.set("teilaufgaben", Yaml::Sequence(teile));
                doc.body = match s(&p, "linkText") {
                    "" => erlaubt,
                    t if erlaubt.is_empty() => format!("{t}\n"),
                    t => format!("{t}\n\n{erlaubt}"),
                };
                let pfad = fach_dir
                    .join("pruefungen")
                    .join(slug::file_name(&id, &titel));
                ziele.push(Ziel {
                    pfad,
                    doc,
                    ohne_id: false,
                    fundstelle: None,
                    bilder: Vec::new(),
                });
            }
            "uebung" => {
                for (i, a) in aufgaben.iter().enumerate() {
                    unbekannte(a, &FELDER_TEILAUFGABE, &format!("{wo} aufgaben[{i}]"), b);
                    let nr = nr_text(a.get("nr"));
                    let (_, thema) = themen(a, b);
                    // The sheet's name and the page go to the first line, so lists stay
                    // readable: "A37: Madelung-Konstante von NaCl".
                    let (kern, empfehlung, seite) = blatt_titel(s(a, "titel"));
                    let titel = match (nr.as_str(), kern) {
                        ("", k) => k.to_string(),
                        (n, "") => n.to_string(),
                        (n, k) => format!("{n}: {k}"),
                    };
                    let mut fundort = vec![s(&p, "titel").to_string()];
                    if !nr.is_empty() {
                        fundort.push(format!("Aufgabe {nr}"));
                    }
                    fundort.extend(seite.map(str::to_string));
                    fundort.retain(|f| !f.is_empty());
                    let mut einleitung = vec![format!("*{}*", fundort.join(", "))];
                    einleitung
                        .extend(empfehlung.map(|e| format!("Empfehlung der Lernzentrale: {e}")));
                    einleitung.push(s(&p, "quelle").to_string());
                    let link = match (s(&p, "linkText"), s(&p, "link")) {
                        (_, "") => String::new(),
                        ("", l) => format!("Lösung: <{l}>"),
                        (t, l) => format!("Lösung: [{t}]({l})"),
                    };
                    ziele.push(lektion(
                        fach,
                        fach_id,
                        fach_dir,
                        Aufgabe {
                            art: &name,
                            rolle: "uebung",
                            id: nr.clone(),
                            titel,
                            einleitung,
                            text: match seite {
                                Some(sx) => format!("Blatt-Aufgabe {nr} ({sx}): {kern}"),
                                None => format!("Blatt-Aufgabe {nr}: {kern}"),
                            },
                            tipp: String::new(),
                            loesung: if link.is_empty() {
                                ohne_loesung("")
                            } else {
                                link
                            },
                            merke: String::new(),
                            minuten: None,
                            thema,
                            ohne_id: false,
                            bilder: Vec::new(),
                            loesung_bilder: Vec::new(),
                        },
                    ));
                }
            }
            art => b.warnungen.push(format!(
                "{wo}: übersprungen (art `{art}`, {} Aufgaben)",
                aufgaben.len()
            )),
        }
    }
    Ok(())
}

/// Number of the exam part a past exam task belongs to: "6(d)" → "6", "VI.4a, b" → "VI".
fn teil_nr(rest: &str) -> &str {
    rest.split(['(', '.', ',', ' ']).next().unwrap_or("").trim()
}

/// One piece of a task number for [`natuerlich`]: a number (arabic or roman) or other text.
#[derive(Debug, PartialEq, Eq, PartialOrd, Ord)]
enum NrTeil {
    Zahl(u64),
    Text(String),
}

/// Value of an upper-case roman numeral in canonical form ("IV", not "IIII"), else `None`.
/// A lone C, D, L or M is a letter ("2C"), not a numeral.
fn roemisch(s: &str) -> Option<u64> {
    const ZIFFERN: [(u64, &str); 13] = [
        (1000, "M"),
        (900, "CM"),
        (500, "D"),
        (400, "CD"),
        (100, "C"),
        (90, "XC"),
        (50, "L"),
        (40, "XL"),
        (10, "X"),
        (9, "IX"),
        (5, "V"),
        (4, "IV"),
        (1, "I"),
    ];
    if s.is_empty() || matches!(s, "C" | "D" | "L" | "M") || s.len() > 15 {
        return None;
    }
    let wert: u64 = s
        .chars()
        .map(|c| {
            ZIFFERN
                .iter()
                .find(|(_, z)| z.len() == 1 && z.starts_with(c))
                .map(|(w, _)| *w)
        })
        .collect::<Option<Vec<u64>>>()?
        .iter()
        .fold((0, 0), |(summe, vorige), &w| {
            // A smaller digit before a larger one subtracts (IV): it was added once already.
            if vorige < w {
                ((summe + w).saturating_sub(2 * vorige), w)
            } else {
                (summe + w, w)
            }
        })
        .0;
    // Only the canonical spelling counts, so "IIII" or "IXI" stay text.
    let mut rest = wert;
    let mut kanonisch = String::new();
    for (w, z) in ZIFFERN {
        while rest >= w {
            kanonisch.push_str(z);
            rest -= w;
        }
    }
    (kanonisch == s).then_some(wert)
}

/// Splits a task number into numbers and text: "VI.4a" → 6, ".", 4, "a".
fn nr_teile(s: &str) -> Vec<NrTeil> {
    let mut teile = Vec::new();
    let mut zeichen = s.chars().peekable();
    while let Some(&c) = zeichen.peek() {
        let mut lauf = String::new();
        if c.is_ascii_digit() {
            while let Some(&d) = zeichen.peek().filter(|d| d.is_ascii_digit()) {
                lauf.push(d);
                zeichen.next();
            }
            // Very long digit runs (no task number) keep their text order.
            match lauf.parse() {
                Ok(n) => teile.push(NrTeil::Zahl(n)),
                Err(_) => teile.push(NrTeil::Text(lauf)),
            }
        } else if c.is_alphabetic() {
            while let Some(&d) = zeichen.peek().filter(|d| d.is_alphabetic()) {
                lauf.push(d);
                zeichen.next();
            }
            match roemisch(&lauf) {
                Some(n) => teile.push(NrTeil::Zahl(n)),
                None => teile.push(NrTeil::Text(lauf.to_lowercase())),
            }
        } else {
            lauf.push(c);
            zeichen.next();
            teile.push(NrTeil::Text(lauf));
        }
    }
    teile
}

/// Natural order of task numbers: arabic and roman numbers by value, letters as text, so
/// "I.2" < "I.10" < "II.1" and "6(b)" < "6(d)". Numbers come before text in the same place,
/// letters compare without case.
fn natuerlich(a: &str, b: &str) -> std::cmp::Ordering {
    nr_teile(a).cmp(&nr_teile(b))
}

/// Links every part of an imported exam to the past exam tasks taken from it (`lektionen`,
/// in the order of the sub-parts), so a mock exam can show the task and its solution. The
/// task's `quelle` names the exam by its title: "Altprüfung 2023, Aufgabe 6(d)".
fn aufgaben_verknuepfen(ziele: &mut [Ziel]) {
    let mut nach_quelle: Vec<(String, Id)> = ziele
        .iter()
        .filter_map(|z| Some((z.fundstelle.clone()?, z.doc.id()?)))
        .collect();
    // "I.2" before "I.10", "IV" before "IX": the order of the sub-parts in the exam.
    nach_quelle.sort_by(|(a, ia), (b, ib)| natuerlich(a, b).then(a.cmp(b)).then(ia.cmp(ib)));
    for z in ziele.iter_mut() {
        if z.doc.get_str("typ") != Some(Typ::Pruefung.as_str()) {
            continue;
        }
        let praefix = format!("{}, Aufgabe ", z.doc.get_str("titel").unwrap_or_default());
        let Some(Yaml::Sequence(teile)) = z.doc.meta.get_mut("teilaufgaben") else {
            continue;
        };
        for t in teile.iter_mut() {
            let Some(m) = t.as_mapping_mut() else {
                continue;
            };
            let nr = m
                .get("nr")
                .and_then(Yaml::as_str)
                .unwrap_or_default()
                .to_string();
            let ids: Vec<Yaml> = nach_quelle
                .iter()
                .filter(|(q, _)| {
                    q.strip_prefix(&praefix)
                        .is_some_and(|rest| !nr.is_empty() && teil_nr(rest) == nr)
                })
                .map(|(_, id)| Yaml::from(id.to_string()))
                .collect();
            if !ids.is_empty() {
                m.insert("lektionen".into(), Yaml::Sequence(ids));
            }
        }
    }
}

/// Existing files of the subject's `lektionen/` and `pruefungen/` by ID (from the file name).
fn vorhandene(vault: &Vault, ziele: &[Ziel]) -> Result<BTreeMap<Id, PathBuf>> {
    let ordner: BTreeSet<PathBuf> = ziele
        .iter()
        .filter_map(|z| z.pfad.parent().map(Path::to_path_buf))
        .collect();
    let mut out = BTreeMap::new();
    for o in ordner {
        let dir = vault.root().join(&o);
        let es = match std::fs::read_dir(&dir) {
            Ok(es) => es,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
            Err(e) => return Err(io(&dir)(e)),
        };
        for e in es {
            let name = e
                .map_err(io(&dir))?
                .file_name()
                .to_string_lossy()
                .into_owned();
            if let Some(id) = name.get(..26).and_then(|s| s.parse().ok()) {
                out.insert(id, o.join(&name));
            }
        }
    }
    Ok(out)
}

/// Writes lessons, exams and their images. Returns the image paths the written (or unchanged)
/// lessons refer to.
fn schreiben(
    vault: &Vault,
    fach: &str,
    ziele: Vec<Ziel>,
    trocken: bool,
    b: &mut Bericht,
) -> Result<BTreeSet<String>> {
    let vorhanden = vorhandene(vault, &ziele)?;
    let lz = lz_ordner(fach);
    let mut gesehen = BTreeSet::new();
    let mut benutzt: BTreeMap<String, String> = BTreeMap::new();
    for mut z in ziele {
        let Some(id) = z.doc.id() else { continue };
        let herkunft = z.doc.get_str("herkunft").unwrap_or_default().to_string();
        if !gesehen.insert(id) {
            b.warnungen.push(format!(
                "{herkunft}: doppelt im Export, nur das erste übernommen"
            ));
            continue;
        }
        let typ = z.doc.get_str("typ").unwrap_or_default().to_string();
        let ist_lektion = typ == Typ::Lektion.as_str();
        let ist_karte = typ == Typ::Karte.as_str();
        let alt = match vorhanden.get(&id) {
            Some(alt) => {
                let alt_voll = vault.root().join(alt);
                let alt_text = std::fs::read_to_string(&alt_voll).map_err(io(&alt_voll))?;
                let alt_doc = frontmatter::parse(&alt_text)
                    .ok()
                    .filter(|d| d.get_str("herkunft").is_some_and(|h| !h.is_empty()));
                let Some(alt_doc) = alt_doc else {
                    b.warnungen.push(format!(
                        "{}: vorhanden ohne herkunft, wird nie überschrieben",
                        pfad_text(alt)
                    ));
                    continue;
                };
                // Changed in the app: the card is the learner's now, whole, frontmatter included.
                if ist_karte && crate::karten::bearbeitet(&alt_doc) {
                    b.karten_bearbeitet += 1;
                    continue;
                }
                // `unberuehrt` belongs to the user: resetting it would reveal the exam kept back.
                if let Some(u) = alt_doc.meta.get("unberuehrt") {
                    z.doc.set("unberuehrt", u.clone());
                }
                // So does what a card has to reach, with the blocks only the learner writes.
                if ist_karte {
                    if let Some(t) = alt_doc.meta.get("tiefe") {
                        z.doc.set("tiefe", t.clone());
                    }
                    for b in crate::karten::eigene_bloecke(&alt_doc) {
                        z.doc.body = format!("{}\n\n{b}\n", z.doc.body.trim_end());
                    }
                }
                // Images the user added (`:::bild` outside `anhang/<fach>/lz/`) stay where
                // they were; everything else of the file is the Lernzentrale's.
                let eigene = if ist_lektion {
                    nutzerbilder(&alt_doc.body, &lz)
                } else {
                    Vec::new()
                };
                if !eigene.is_empty() {
                    let (body, fehlend) = einsetzen(&z.doc.body, &eigene);
                    z.doc.body = body;
                    for f in fehlend {
                        b.warnungen.push(format!(
                            "{herkunft}: Schritt `{f}` gibt es nicht mehr, eigenes Bild ans Ende gesetzt"
                        ));
                    }
                    b.nutzerbilder += eigene.len();
                }
                Some((alt.clone(), alt_text))
            }
            None => None,
        };
        let text = z.doc.render();
        // What the app would report as broken must not be written and counted as new.
        let befund = if ist_lektion {
            lektion::lade(&text)
                .err()
                .map(|f| f.first().map(|b| b.text.clone()).unwrap_or_default())
        } else if ist_karte {
            crate::karten::datei_lesen(&z.doc).err()
        } else {
            crate::altpruefung::Pruefung::from_document(&z.doc)
                .err()
                .map(|e| e.to_string())
        };
        if let Some(befund) = befund {
            let was = match (ist_lektion, ist_karte) {
                (true, _) => "Lektion",
                (_, true) => "Karte",
                _ => "Prüfung",
            };
            b.warnungen.push(format!(
                "{herkunft}: {was} ungültig, übersprungen ({befund})"
            ));
            continue;
        }
        // Images first: a lesson never points to a file that is not there yet.
        for bild in &z.bilder {
            match benutzt.insert(bild.pfad.clone(), herkunft.clone()) {
                Some(andere) if andere != herkunft => {
                    b.warnungen.push(format!(
                        "{}: Name schon von {andere} belegt, von {herkunft} überschrieben",
                        bild.pfad
                    ));
                }
                _ => {}
            }
            b.bilder += 1;
            let voll = vault.root().join(&bild.pfad);
            match std::fs::read(&voll) {
                Ok(da) if da == bild.inhalt => {
                    b.bilder_gleich += 1;
                    continue;
                }
                Ok(_) => b.bilder_geaendert.push(bild.pfad.clone()),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                    b.bilder_neu.push(bild.pfad.clone());
                }
                Err(e) => return Err(io(&voll)(e)),
            }
            if !trocken {
                if let Some(dir) = voll.parent() {
                    std::fs::create_dir_all(dir).map_err(io(dir))?;
                }
                crate::atomic::write_atomic(&voll, &bild.inhalt)?;
            }
        }
        // A changed title renames the existing file (same ID), so no duplicate is left behind.
        let mut umbenennen = None;
        if let Some((alt, alt_text)) = alt {
            if alt_text == text && alt == z.pfad {
                b.gleich += 1;
                continue;
            }
            if alt != z.pfad {
                umbenennen = Some(alt);
            }
            // A task without an `id` that was matched by similarity: worth a look, it could be
            // another task after all. Texts only: an image added above the step shifts the line
            // numbers of the question.
            let aufgabe = |t: &str| {
                lektion::lade(t).ok().and_then(|l| {
                    l.schritt("s-aufgabe").map(|s| {
                        (
                            s.erklaerung.clone(),
                            s.frage.as_ref().map(|f| f.text.clone()),
                        )
                    })
                })
            };
            if z.ohne_id && aufgabe(&alt_text).is_some_and(|a| Some(a) != aufgabe(&text)) {
                b.warnungen.push(format!(
                    "{herkunft}: Aufgabentext geändert, als dieselbe Aufgabe weitergeführt"
                ));
            }
            b.geaendert.push(pfad_text(&z.pfad));
        } else {
            b.neu.push(pfad_text(&z.pfad));
        }
        if !trocken {
            let neu = vault.root().join(&z.pfad);
            if let Some(alt) = umbenennen {
                // Rename first: on Windows a change in case alone is the same file.
                // Retried for a moment: on Windows a scanner or sync tool may hold the file.
                crate::atomic::rename(&vault.root().join(alt), &neu)?;
            }
            frontmatter::write(&neu, &z.doc)?;
        }
    }
    Ok(benutzt.into_keys().collect())
}

fn pfad_text(p: &Path) -> String {
    p.to_string_lossy().replace('\\', "/")
}

/// File name of an object, for a report line.
fn stamm_id(p: &Path) -> String {
    p.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const THEMA: &str = "01M63GBWTKM5ZNGAV9ZP25C42K";

    #[test]
    fn task_numbers_sort_naturally() {
        let mut nrn = vec![
            "I.10", "II.1", "I.2", "IX.1", "V.3", "IV", "I.2b", "I.2a", "6(d)", "6(b)", "10", "2",
        ];
        nrn.sort_by(|a, b| natuerlich(a, b));
        // Roman numbers count by value, so a mixed list interleaves (exams use one kind).
        assert_eq!(
            nrn,
            [
                "I.2", "I.2a", "I.2b", "I.10", "2", "II.1", "IV", "V.3", "6(b)", "6(d)", "IX.1",
                "10"
            ]
        );
        assert_eq!(roemisch("XIV"), Some(14));
        assert_eq!(roemisch("MCMXC"), Some(1990));
        // Not canonical or a lone letter: text, sorted as such.
        for kein in ["IIII", "IXI", "VV", "C", "Aufgabe", "iv", ""] {
            assert_eq!(roemisch(kein), None, "{kein}");
        }
        assert!(natuerlich("2a", "2C").is_lt());
    }

    #[test]
    fn exam_parts_link_their_tasks_in_natural_order() {
        let pruefung_id = Id::new();
        let mut pruefung = Document::new(pruefung_id, "pruefung", "Altprüfung 2023");
        pruefung.meta.insert(
            "teilaufgaben".into(),
            serde_yaml::from_str("[{nr: I, punkte: 10}, {nr: II, punkte: 5}]").unwrap(),
        );
        let mut ziele = vec![Ziel {
            pfad: PathBuf::from("p.md"),
            doc: pruefung,
            ohne_id: false,
            fundstelle: None,
            bilder: Vec::new(),
        }];
        let mut ids = BTreeMap::new();
        for nr in ["I.10", "II.1", "I.2", "I.1"] {
            let id = Id::new();
            ids.insert(nr, id.to_string());
            ziele.push(Ziel {
                pfad: PathBuf::from(format!("{nr}.md")),
                doc: Document::new(id, "lektion", nr),
                ohne_id: false,
                fundstelle: Some(format!("Altprüfung 2023, Aufgabe {nr}")),
                bilder: Vec::new(),
            });
        }
        aufgaben_verknuepfen(&mut ziele);
        let teile: Vec<Vec<String>> = ziele[0].doc.meta["teilaufgaben"]
            .as_sequence()
            .unwrap()
            .iter()
            .map(|t| serde_yaml::from_value(t["lektionen"].clone()).unwrap())
            .collect();
        assert_eq!(
            teile[0],
            [
                ids["I.1"].as_str(),
                ids["I.2"].as_str(),
                ids["I.10"].as_str()
            ]
        );
        assert_eq!(teile[1], [ids["II.1"].as_str()]);
    }

    fn schreibe(p: &Path, v: &Value) {
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(
            p,
            format!("\u{feff}{}", serde_json::to_string_pretty(v).unwrap()),
        )
        .unwrap();
    }

    /// `herkunft` of a new task without an `id` in the small export.
    fn herkunft_aus(art: &str, merkmal: &str, text: &str) -> String {
        let e = Eintrag {
            pos: 0,
            text: normal(text),
            merkmal,
            quelle: "",
        };
        format!("lernzentrale:e4/{art}/{}", id_aus_inhalt("drude", &e))
    }

    fn alt_1() -> String {
        herkunft_aus("altaufgabe", "Altprüfung 2025, Aufgabe 1", "Berechne n.")
    }

    fn alt_2() -> String {
        let text = "## Teil\nZeige x.\n:::";
        herkunft_aus("altaufgabe", "Altprüfung 2023, Aufgabe 2", text)
    }

    fn zusatz_1() -> String {
        herkunft_aus("zusatz", "Zusatz", "Mehr.")
    }

    fn alt_2_bild() -> String {
        let id = alt_2();
        slug::slug(&format!("altaufgabe-{}", id.rsplit('/').next().unwrap()))
    }

    /// A small export with the real structure (synthetic content).
    fn export(dir: &Path) -> PathBuf {
        let ex = dir.join("quelle").join("exams");
        schreibe(
            &dir.join("quelle").join("themen-map.json"),
            &json!([{"lz": "drude", "knr": 5, "nr": 4, "titel": "Drude", "ausgabe": format!("{THEMA} C:\\x.md")}]),
        );
        schreibe(
            &ex.join("e4.json"),
            &json!({"kurz": "E4", "notenschluessel": [87, 75, 63, 50]}),
        );
        schreibe(
            &ex.join("e4/themen/drude.json"),
            &json!({
                "titel": "Drude", "pdf": "alt.pdf#page=3", "stufe": 0, "mc": [],
                "aufgabe": "*Altprüfung 2025, Aufgabe 1 (5 P)*\n\nBerechne n.",
                "ansatz": "Atome pro Zelle durch $a^3$.", "loesung": "$$n=4/a^3$$",
                "original": [
                    {"quelle": "Altprüfung 2025, Aufgabe 1", "punkte": "5 P", "text": "Berechne n."},
                    {"quelle": "Altprüfung 2023, Aufgabe 2", "punkte": "3 P", "text": "## Teil\nZeige x.\n:::",
                        "bilder": []}
                ],
                "ueb": [{"id": "eigen-drude-1", "titel": "Drude verstehen", "text": "1. Nenne\n2. Leite her",
                    "tipp": "Stationär heißt\n$\\dot v=0$.", "loesung": "**Schritt 1**", "merke": "$\\sigma=ne\\mu$",
                    "minuten": "15", "quelle": "Eigene Aufgabe", "warum": "Kommt oft.", "neuesFeld": 1,
                    "bilder": ["a.png"], "loesungBilder": ["b.png"]}],
                "zusatz": [{"titel": "Zusatz", "text": "Mehr.", "loesung": "So.", "quelle": "Blatt 3"}]
            }),
        );
        schreibe(
            &ex.join("e4/probe/alt-2025.json"),
            &json!({"art": "pruefung", "titel": "Altprüfung 2025", "prof": "Beispiel", "max": 100,
                "datum": "2025-03-07", "dauer": "A4-Zettel", "quelle": "Echte Prüfung", "link": "alt.pdf#page=47",
                "linkText": "Lösungen im PDF", "nr": 2,
                "aufgaben": [{"nr": "1", "punkte": 10, "themen": ["drude", "unbekannt"], "titel": "Fermigas"},
                             {"nr": 2, "punkte": 7.5, "themen": [], "titel": "Rest"}]}),
        );
        schreibe(
            &ex.join("e4/probe/ue-2025.json"),
            &json!({"art": "uebung", "titel": "Übungen WS 2025 (Blatt 1–11)", "link": "https://example.org", "linkText": "Ordner",
                "quelle": "PUE 2025", "vollstaendig": true, "nr": 5,
                "aufgaben": [{"nr": "A01", "punkte": 2, "punkteGeschaetzt": true, "themen": ["drude"],
                    "titel": "Einheitszellen (2D) (machen, S. 4)"}]}),
        );
        schreibe(
            &ex.join("e4/probe/probe-1.json"),
            &json!({"titel": "Probe 1", "nr": 1}),
        );
        ex
    }

    fn vault(dir: &Path) -> Vault {
        let v = Vault::init(&dir.join("vault")).unwrap();
        let mut f = objekte::create(&v, Typ::Fach, "E4 Festkörperphysik", None).unwrap();
        f.doc.set("kurz", "E4");
        frontmatter::write(&f.path, &f.doc).unwrap();
        v
    }

    /// Adds cards to the topic of the small export.
    fn mit_karten(ex: &Path, mc: Value) {
        let pfad = ex.join("e4/themen/drude.json");
        let mut thema = json_lesen(&pfad).unwrap();
        thema["mc"] = mc;
        thema["formeln"] = json!([
            {"f": "\\sigma=\\frac{ne^2\\tau}{m}", "k": "Leitfähigkeit"},
            {"f": "E_F\\propto n^{2/3}"},
        ]);
        thema["fallen"] = json!(["Nicht $m^*$ nehmen.", "  ", "Vorzeichen\nprüfen."]);
        schreibe(&pfad, &thema);
    }

    fn frage(q: &str) -> Value {
        json!({"q": q, "opts": ["$a$", "$b$", "$c$"], "richtig": [0, 2], "erkl": "Weil.",
            "quelle": "Claude, aus Thema drude"})
    }

    fn karten_dateien(v: &Vault) -> Vec<objekte::Objekt> {
        objekte::list(v, Typ::Karte).unwrap().0
    }

    #[test]
    fn a_subject_is_found_by_its_short_name_in_any_case() {
        let dir = tempfile::tempdir().unwrap();
        let v = vault(dir.path());
        let mut f = objekte::create(&v, Typ::Fach, "Optik", None).unwrap();
        f.doc.set("kurz", "Ö1");
        frontmatter::write(&f.path, &f.doc).unwrap();
        assert_eq!(fach_finden(&v, "ö1").unwrap().0, f.id().unwrap());
        assert!(fach_finden(&v, "e4").is_ok());
    }

    #[test]
    fn cards_of_a_topic_are_imported_and_a_second_run_changes_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let (v, ex) = (vault(dir.path()), export(dir.path()));
        mit_karten(
            &ex,
            json!([frage("Was gilt für $n$?"), frage("Und für $m$?")]),
        );
        let b = importieren(&v, &ex, Some("e4"), None, false).unwrap();
        // 2 questions, 2 formulas and one file for the traps of the topic.
        assert_eq!(b.neu.len(), 6 + 5, "{b:?}");
        assert_eq!(
            b.karten,
            KartenZahl {
                mc: 2,
                formeln: 2,
                fallen: 2
            }
        );
        let dateien = karten_dateien(&v);
        assert_eq!(dateien.len(), 5);
        assert!(dateien
            .iter()
            .all(|o| o.path.parent().unwrap().ends_with("karten")));
        assert!(dateien
            .iter()
            .all(|o| o.doc.get_str("thema") == Some(THEMA)));

        let karte = |art: &str| {
            dateien
                .iter()
                .find(|o| o.doc.get_str("art") == Some(art))
                .unwrap()
        };
        let mc = karte("mc");
        assert_eq!(mc.doc.get_str("quelle"), Some("Claude, aus Thema drude"));
        let herkunft = mc.doc.get_str("herkunft").unwrap();
        assert!(
            herkunft.starts_with("lernzentrale:e4/mc/drude-"),
            "{herkunft}"
        );
        assert_eq!(mc.doc.id(), Some(id_aus_herkunft(herkunft)));
        let crate::karten::DateiInhalt::Mc {
            frage,
            optionen,
            richtig,
            erklaerung,
        } = crate::karten::datei_lesen(&mc.doc).unwrap()
        else {
            panic!("no mc");
        };
        assert!(frage.ends_with('?'));
        assert_eq!(optionen, ["$a$", "$b$", "$c$"]);
        assert_eq!(richtig, [0, 2]);
        assert_eq!(erklaerung, "Weil.");

        let formel = dateien
            .iter()
            .find(|o| o.titel() == "Drude: Leitfähigkeit")
            .unwrap();
        let crate::karten::DateiInhalt::Formel { name, formel } =
            crate::karten::datei_lesen(&formel.doc).unwrap()
        else {
            panic!("no formula");
        };
        assert_eq!(name, "Leitfähigkeit");
        assert_eq!(formel, "$$\\sigma=\\frac{ne^2\\tau}{m}$$");

        assert_eq!(
            crate::karten::datei_lesen(&karte("fallen").doc).unwrap(),
            crate::karten::DateiInhalt::Fallen(vec![
                "Nicht $m^*$ nehmen.".into(),
                "Vorzeichen prüfen.".into()
            ])
        );

        let zweiter = importieren(&v, &ex, Some("e4"), None, false).unwrap();
        assert!(zweiter.neu.is_empty(), "{zweiter:?}");
        assert!(zweiter.geaendert.is_empty(), "{zweiter:?}");
        assert_eq!(zweiter.gleich, 11);
    }

    #[test]
    fn a_question_keeps_its_card_when_it_moves_and_a_changed_text_is_reported() {
        let dir = tempfile::tempdir().unwrap();
        let (v, ex) = (vault(dir.path()), export(dir.path()));
        mit_karten(&ex, json!([frage("Eins?"), frage("Zwei?")]));
        importieren(&v, &ex, Some("e4"), None, false).unwrap();
        let ids = |v: &Vault| -> BTreeSet<Id> {
            karten_dateien(v).iter().filter_map(|o| o.id()).collect()
        };
        let vorher = ids(&v);

        // Moved in the array: the same cards, so the review history stays with its question.
        mit_karten(&ex, json!([frage("Zwei?"), frage("Eins?")]));
        let b = importieren(&v, &ex, Some("e4"), None, false).unwrap();
        assert!(b.neu.is_empty() && b.geaendert.is_empty(), "{b:?}");
        assert_eq!(ids(&v), vorher);

        // A new text is a new card, the old one stays with its history and is reported.
        mit_karten(&ex, json!([frage("Zwei, neu?"), frage("Eins?")]));
        let b = importieren(&v, &ex, Some("e4"), None, false).unwrap();
        assert_eq!(b.neu.len(), 1, "{b:?}");
        assert!(
            b.warnungen
                .iter()
                .any(|w| w.contains("nicht mehr im Export")),
            "{b:?}"
        );
        assert_eq!(ids(&v).len(), vorher.len() + 1);

        // The old text is no longer asked; once it is back, it counts again.
        let verwaist = |v: &Vault| {
            karten_dateien(v)
                .iter()
                .filter(|o| crate::karten::verwaist(&o.doc))
                .count()
        };
        assert_eq!(verwaist(&v), 1);
        mit_karten(
            &ex,
            json!([frage("Zwei?"), frage("Zwei, neu?"), frage("Eins?")]),
        );
        importieren(&v, &ex, Some("e4"), None, false).unwrap();
        assert_eq!(verwaist(&v), 0);
    }

    #[test]
    fn an_export_without_topics_is_refused_and_keeps_the_cards() {
        let dir = tempfile::tempdir().unwrap();
        let (v, ex) = (vault(dir.path()), export(dir.path()));
        mit_karten(&ex, json!([frage("Eins?")]));
        importieren(&v, &ex, Some("e4"), None, false).unwrap();
        let stand = |v: &Vault| -> Vec<String> {
            karten_dateien(v)
                .iter()
                .map(|o| std::fs::read_to_string(v.root().join(&o.path)).unwrap())
                .collect()
        };
        let vorher = stand(&v);

        // One level too deep: `themen-map.json` is still found above, `e4/themen` is not.
        std::fs::copy(
            dir.path().join("quelle/themen-map.json"),
            ex.join("themen-map.json"),
        )
        .unwrap();
        for trocken in [true, false] {
            let e = importieren(&v, &ex.join("e4"), Some("e4"), None, trocken).unwrap_err();
            assert!(e.to_string().contains("themen"), "{e}");
        }
        assert_eq!(stand(&v), vorher);
        assert!(!karten_dateien(&v)
            .iter()
            .any(|o| crate::karten::verwaist(&o.doc)));
    }

    /// Changes a card the way the app does.
    fn in_der_app_aendern(v: &Vault, id: Id, wert: &str) {
        let id = id.to_string();
        let e = crate::karten::bearbeiten::entwurf(v, &id).unwrap();
        let name = e.felder.iter().find(|f| f.name != "frage").unwrap();
        let felder = BTreeMap::from([(name.name.clone(), wert.to_string())]);
        let heute = chrono::Local::now().date_naive();
        crate::karten::bearbeiten::speichern(v, &id, &e.stand, &felder, heute).unwrap();
    }

    #[test]
    fn an_import_leaves_a_card_changed_in_the_app_as_it_is() {
        let dir = tempfile::tempdir().unwrap();
        let (v, ex) = (vault(dir.path()), export(dir.path()));
        mit_karten(&ex, json!([frage("Eins?"), frage("Zwei?")]));
        importieren(&v, &ex, Some("e4"), None, false).unwrap();
        let dateien = karten_dateien(&v);
        let karte = dateien
            .iter()
            .find(|o| o.doc.get_str("art") == Some("mc") && o.doc.body.contains("Eins?"))
            .unwrap();
        in_der_app_aendern(&v, karte.id().unwrap(), "Meine Erklärung");
        let geaendert = std::fs::read(&karte.path).unwrap();
        assert!(String::from_utf8_lossy(&geaendert).contains("bearbeitet: true"));

        for trocken in [true, false] {
            let b = importieren(&v, &ex, Some("e4"), None, trocken).unwrap();
            assert_eq!(b.karten_bearbeitet, 1, "{b:?}");
            assert!(b.neu.is_empty() && b.geaendert.is_empty(), "{b:?}");
        }
        assert_eq!(std::fs::read(&karte.path).unwrap(), geaendert);

        // A card nobody changed still follows the export.
        let anders = karten_dateien(&v)
            .into_iter()
            .find(|o| o.doc.get_str("art") == Some("mc") && o.doc.body.contains("Zwei?"))
            .unwrap();
        std::fs::write(
            &anders.path,
            std::fs::read_to_string(&anders.path)
                .unwrap()
                .replace("Zwei?", "Von Hand?"),
        )
        .unwrap();
        let b = importieren(&v, &ex, Some("e4"), None, false).unwrap();
        assert_eq!(b.geaendert.len(), 1, "{b:?}");
    }

    #[test]
    fn a_card_changed_in_the_app_stays_active_when_the_export_loses_it() {
        let dir = tempfile::tempdir().unwrap();
        let (v, ex) = (vault(dir.path()), export(dir.path()));
        mit_karten(&ex, json!([frage("Eins?"), frage("Zwei?")]));
        importieren(&v, &ex, Some("e4"), None, false).unwrap();
        let karte = karten_dateien(&v)
            .into_iter()
            .find(|o| o.doc.get_str("art") == Some("mc") && o.doc.body.contains("Eins?"))
            .unwrap();
        in_der_app_aendern(&v, karte.id().unwrap(), "Meine Erklärung");
        let geaendert = std::fs::read(&karte.path).unwrap();

        mit_karten(&ex, json!([frage("Zwei?")]));
        let b = importieren(&v, &ex, Some("e4"), None, false).unwrap();
        assert!(
            b.warnungen.iter().any(|w| w.contains("bleibt aktiv")),
            "{b:?}"
        );
        assert_eq!(std::fs::read(&karte.path).unwrap(), geaendert);
    }

    #[test]
    fn a_card_the_export_lost_is_no_longer_asked() {
        let dir = tempfile::tempdir().unwrap();
        let (v, ex) = (vault(dir.path()), export(dir.path()));
        mit_karten(&ex, json!([]));
        let pfad = ex.join("e4/themen/drude.json");
        let mut thema = json_lesen(&pfad).unwrap();
        thema["formeln"] = json!([{"f": "a=1", "k": "Bleibt"}, {"f": "b=1", "k": "Alt"}]);
        schreibe(&pfad, &thema);
        importieren(&v, &ex, Some("e4"), None, false).unwrap();
        thema["formeln"] = json!([{"f": "a=1", "k": "Bleibt"}, {"f": "b=2", "k": "Neu"}]);
        schreibe(&pfad, &thema);
        importieren(&v, &ex, Some("e4"), None, false).unwrap();
        let heute = chrono::Local::now().date_naive();
        // Locked or not does not matter here: without stage A the topic hides them all.
        let fragen = crate::karten::alle_fragen(&v, heute).unwrap();
        assert!(fragen.iter().any(|f| f.contains("Neu")), "{fragen:?}");
        assert!(fragen.iter().any(|f| f.contains("Bleibt")), "{fragen:?}");
        assert!(!fragen.iter().any(|f| f.contains("Alt")), "{fragen:?}");
    }

    #[test]
    fn a_dry_run_marks_no_card() {
        let dir = tempfile::tempdir().unwrap();
        let (v, ex) = (vault(dir.path()), export(dir.path()));
        mit_karten(&ex, json!([frage("Eins?"), frage("Zwei?")]));
        importieren(&v, &ex, Some("e4"), None, false).unwrap();
        mit_karten(&ex, json!([frage("Eins?")]));
        importieren(&v, &ex, Some("e4"), None, true).unwrap();
        assert!(!karten_dateien(&v)
            .iter()
            .any(|o| crate::karten::verwaist(&o.doc)));
    }

    #[test]
    fn questions_with_the_same_stem_all_become_cards() {
        let dir = tempfile::tempdir().unwrap();
        let (v, ex) = (vault(dir.path()), export(dir.path()));
        let mit =
            |opts: Value| json!({"q": "Welche Aussage stimmt?", "opts": opts, "richtig": [0]});
        let (eins, zwei) = (mit(json!(["a", "b"])), mit(json!(["c", "d"])));
        mit_karten(&ex, json!([eins, zwei, frage("Anders?")]));
        let b = importieren(&v, &ex, Some("e4"), None, false).unwrap();
        assert!(!b.warnungen.iter().any(|w| w.contains("doppelt")), "{b:?}");
        let mc = |v: &Vault| {
            karten_dateien(v)
                .iter()
                .filter(|o| o.doc.get_str("art") == Some("mc"))
                .count()
        };
        assert_eq!(mc(&v), 3);

        // Same stem again, the options merely shuffled: the same two cards.
        mit_karten(
            &ex,
            json!([
                mit(json!(["b", "a"])),
                mit(json!(["d", "c"])),
                frage("Anders?")
            ]),
        );
        importieren(&v, &ex, Some("e4"), None, false).unwrap();
        assert_eq!(mc(&v), 3);

        // Only a real copy is one card.
        mit_karten(&ex, json!([mit(json!(["a", "b"])), mit(json!(["a", "b"]))]));
        let b = importieren(&v, &ex, Some("e4"), None, true).unwrap();
        assert!(b.warnungen.iter().any(|w| w.contains("doppelt")), "{b:?}");
    }

    #[test]
    fn formulas_with_the_same_text_keep_their_names() {
        let dir = tempfile::tempdir().unwrap();
        let (v, ex) = (vault(dir.path()), export(dir.path()));
        mit_karten(&ex, json!([]));
        let pfad = ex.join("e4/themen/drude.json");
        let mut thema = json_lesen(&pfad).unwrap();
        thema["formeln"] = json!([{"f": "E=mc^2", "k": "Ruhe"}, {"f": "E=mc^2", "k": "Masse"}]);
        schreibe(&pfad, &thema);
        let b = importieren(&v, &ex, Some("e4"), None, false).unwrap();
        assert!(!b.warnungen.iter().any(|w| w.contains("doppelt")), "{b:?}");
        let formeln = karten_dateien(&v)
            .iter()
            .filter(|o| o.doc.get_str("art") == Some("formel"))
            .count();
        assert_eq!(formeln, 2);
    }

    #[test]
    fn broken_questions_are_reported_and_skipped() {
        let dir = tempfile::tempdir().unwrap();
        let (v, ex) = (vault(dir.path()), export(dir.path()));
        mit_karten(
            &ex,
            json!([
                {"q": "Index zu groß?", "opts": ["a", "b"], "richtig": [2]},
                {"q": "Nichts richtig?", "opts": ["a", "b"], "richtig": []},
                {"q": "", "opts": ["a", "b"], "richtig": [0]},
                {"q": "Gut?", "opts": ["a", "b"], "richtig": [0], "neuesFeld": 1}
            ]),
        );
        let b = importieren(&v, &ex, Some("e4"), None, false).unwrap();
        assert_eq!(b.karten.mc, 1);
        let ungueltig = b
            .warnungen
            .iter()
            .filter(|w| w.contains("Frage ungültig"))
            .count();
        assert_eq!(ungueltig, 3, "{b:?}");
        assert!(b.warnungen.iter().any(|w| w.contains("mc[3]: unbekanntes")));
    }

    #[test]
    fn without_fach_it_stops_with_a_hint() {
        let dir = tempfile::tempdir().unwrap();
        let (v, ex) = (vault(dir.path()), export(dir.path()));
        let e = importieren(&v, &ex, None, None, false)
            .unwrap_err()
            .to_string();
        assert!(e.contains("--fach e4"), "{e}");
        let e = importieren(&v, &ex, Some("t3"), None, false)
            .unwrap_err()
            .to_string();
        assert!(e.contains("bisher nur: e4"), "{e}");
    }

    #[test]
    fn imports_lessons_and_exams_and_a_second_run_changes_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let (v, ex) = (vault(dir.path()), export(dir.path()));
        let b = importieren(&v, &ex, Some("E4"), None, false).unwrap();
        // 2 past exam tasks, 1 exercise, 1 extra, 1 sheet task, 1 past exam.
        assert_eq!(b.neu.len(), 6, "{b:?}");
        assert!(
            b.warnungen.iter().any(|w| w.contains("`neuesFeld`")),
            "{b:?}"
        );
        assert!(
            b.warnungen
                .iter()
                .any(|w| w.contains("probe-1.json: übersprungen")),
            "{b:?}"
        );
        assert!(
            b.warnungen.iter().any(|w| w.contains("Thema unbekannt")),
            "{b:?}"
        );

        let (lektionen, _) = objekte::list(&v, Typ::Lektion).unwrap();
        assert_eq!(lektionen.len(), 5);
        for l in &lektionen {
            let text = std::fs::read_to_string(&l.path).unwrap();
            let lk = lektion::lade(&text).unwrap_or_else(|e| panic!("{text}\n{e:?}"));
            assert!(lk.schritt("s-aufgabe").is_some());
            assert!(l
                .doc
                .get_str("herkunft")
                .unwrap()
                .starts_with("lernzentrale:e4/"));
        }
        let ueb = lektionen
            .iter()
            .find(|l| l.doc.get_str("herkunft") == Some("lernzentrale:e4/ueb/eigen-drude-1"))
            .unwrap();
        assert_eq!(ueb.doc.get_str("rolle"), Some("uebung"));
        assert_eq!(ueb.doc.get_str("thema"), Some(THEMA));
        assert_eq!(
            ueb.id(),
            Some(id_aus_herkunft("lernzentrale:e4/ueb/eigen-drude-1"))
        );
        assert!(ueb
            .doc
            .body
            .contains(":::kernaussage\n$\\sigma=ne\\mu$\n:::"));
        assert!(ueb.doc.body.contains("1. Stationär heißt\n   $\\dot v=0$."));
        assert_eq!(
            ueb.doc.meta.get("dauer_min").and_then(Yaml::as_u64),
            Some(15)
        );
        // The exercise names two image files the export folder does not hold.
        assert_eq!(b.bilder, 0);
        assert_eq!(b.bilder_uebersprungen.len(), 2, "{b:?}");
        assert!(
            b.bilder_uebersprungen[0].contains("ueb[0] bilder[0] `a.png`: Datei nicht gefunden"),
            "{b:?}"
        );
        assert!(
            b.warnungen
                .iter()
                .any(|w| w.contains("2 Bilddateien nicht gefunden")),
            "{b:?}"
        );
        let alt1 = lektionen
            .iter()
            .find(|l| l.doc.get_str("herkunft") == Some(alt_1().as_str()))
            .unwrap();
        assert_eq!(alt1.doc.get_str("rolle"), Some("altaufgabe"));
        assert!(
            alt1.doc.body.contains("$$n=4/a^3$$"),
            "solution of the topic's task"
        );
        let alt2 = lektionen
            .iter()
            .find(|l| l.doc.get_str("herkunft") == Some(alt_2().as_str()))
            .unwrap();
        assert!(alt2.doc.body.contains("Lösung im PDF: `alt.pdf#page=3`"));

        let (pruefungen, _) = objekte::list(&v, Typ::Pruefung).unwrap();
        let p = &pruefungen[0].doc;
        assert_eq!(p.get_str("prof"), Some("Beispiel"));
        assert_eq!(p.get_str("link"), Some("alt.pdf#page=47"));
        let teile = p.meta.get("teilaufgaben").unwrap().as_sequence().unwrap();
        assert_eq!(teile[0].get("titel").unwrap().as_str(), Some("Fermigas"));
        assert_eq!(teile[0].get("themen").unwrap()[0].as_str(), Some(THEMA));
        assert_eq!(teile[1].get("nr").unwrap().as_str(), Some("2"));
        assert!(p.body.contains("Erlaubt: A4-Zettel"), "{}", p.body);

        // What the app reads: the exam list must not report imported exams as broken.
        let fach_dir = pruefungen[0].path.parent().unwrap().parent().unwrap();
        let (gelesen, kaputt) = crate::altpruefung::lade_fach(fach_dir).unwrap();
        assert!(kaputt.is_empty(), "{kaputt:?}");
        assert_eq!(gelesen[0].prof.as_deref(), Some("Beispiel"));
        assert_eq!(gelesen[0].link.as_deref(), Some("alt.pdf#page=47"));
        assert_eq!(gelesen[0].dauer_min, None);
        let titel = gelesen[0].teilaufgaben[0].titel.as_deref();
        assert_eq!(titel, Some("Fermigas"));
        // Part 1 is linked to the past exam task "Altprüfung 2025, Aufgabe 1"; a mock exam
        // shows its task text and, in the correction, its solution.
        let drude1 = id_aus_herkunft(&alt_1()).to_string();
        assert_eq!(
            gelesen[0].teilaufgaben[0].lektionen,
            std::slice::from_ref(&drude1)
        );
        let a = &gelesen[0].teilaufgaben[0].altaufgaben;
        assert_eq!(
            (a[0].lektion.as_str(), a[0].aufgabe.as_str()),
            (drude1.as_str(), "Berechne n.")
        );
        assert_eq!(a[0].loesung.as_deref(), Some("$$n=4/a^3$$"));
        assert!(gelesen[0].teilaufgaben[1].lektionen.is_empty());
        let kurz = crate::lernen::lektionen(&v).unwrap();
        let k = kurz
            .iter()
            .find(|l| l.herkunft.as_deref() == Some(alt_1().as_str()))
            .unwrap();
        assert_eq!(k.rolle.as_deref(), Some("altaufgabe"));

        let zweiter = importieren(&v, &ex, Some("e4"), None, false).unwrap();
        assert!(
            zweiter.neu.is_empty() && zweiter.geaendert.is_empty(),
            "{zweiter:?}"
        );
        assert_eq!(zweiter.gleich, 6);
        let hinweis = |b: &Bericht| b.warnungen.iter().any(|w| w.contains("notenschluessel"));
        assert!(hinweis(&zweiter), "{:?}", zweiter.warnungen);
        let fach_md = fach_dir.join("fach.md");
        let text = std::fs::read_to_string(&fach_md).unwrap();
        let mit = text.replacen("kurz: E4", "kurz: E4\nnotenschluessel: [87, 75, 63, 50]", 1);
        std::fs::write(&fach_md, mit).unwrap();
        let dritter = importieren(&v, &ex, Some("e4"), None, false).unwrap();
        assert!(!hinweis(&dritter), "{:?}", dritter.warnungen);
    }

    #[test]
    fn dry_run_writes_nothing_and_lessons_without_herkunft_stay_untouched() {
        let dir = tempfile::tempdir().unwrap();
        let (v, ex) = (vault(dir.path()), export(dir.path()));
        let b = importieren(&v, &ex, Some("e4"), None, true).unwrap();
        assert_eq!(b.neu.len(), 6);
        assert!(objekte::list(&v, Typ::Lektion).unwrap().0.is_empty());

        // A hand-made lesson that happens to carry an imported ID is never overwritten.
        importieren(&v, &ex, Some("e4"), None, false).unwrap();
        let id = id_aus_herkunft(&zusatz_1());
        let l = objekte::find(&v, id).unwrap().unwrap();
        let mut doc = l.doc.clone();
        doc.meta.remove("herkunft");
        doc.body = "Eigene Fassung\n".into();
        frontmatter::write(&l.path, &doc).unwrap();
        let vorher = std::fs::read_to_string(&l.path).unwrap();
        let b = importieren(&v, &ex, Some("e4"), None, false).unwrap();
        assert_eq!(std::fs::read_to_string(&l.path).unwrap(), vorher);
        assert!(
            b.warnungen.iter().any(|w| w.contains("ohne herkunft")),
            "{b:?}"
        );

        // An imported lesson edited by hand (herkunft kept) counts as changed and is rewritten.
        let ueb = objekte::find(&v, id_aus_herkunft("lernzentrale:e4/ueb/eigen-drude-1"))
            .unwrap()
            .unwrap();
        let mut doc = ueb.doc.clone();
        doc.body.push_str(
            "
Nachtrag
",
        );
        frontmatter::write(&ueb.path, &doc).unwrap();
        let b = importieren(&v, &ex, Some("e4"), None, false).unwrap();
        assert_eq!(b.geaendert.len(), 1, "{b:?}");
        assert!(!std::fs::read_to_string(&ueb.path)
            .unwrap()
            .contains("Nachtrag"));
    }

    #[test]
    fn a_new_import_keeps_unberuehrt() {
        let dir = tempfile::tempdir().unwrap();
        let (v, ex) = (vault(dir.path()), export(dir.path()));
        importieren(&v, &ex, Some("e4"), None, false).unwrap();
        let id = id_aus_herkunft("lernzentrale:e4/pruefung/alt-2025");
        let p = objekte::find(&v, id).unwrap().unwrap();
        crate::altpruefung::markiere_unberuehrt(&p.path, true).unwrap();
        let vorher = std::fs::read_to_string(&p.path).unwrap();
        let b = importieren(&v, &ex, Some("e4"), None, false).unwrap();
        assert_eq!(std::fs::read_to_string(&p.path).unwrap(), vorher);
        assert!(b.geaendert.is_empty(), "{b:?}");
        assert_eq!(b.gleich, 6);
    }

    #[test]
    fn a_new_import_keeps_what_a_card_has_to_reach() {
        let dir = tempfile::tempdir().unwrap();
        let (v, ex) = (vault(dir.path()), export(dir.path()));
        mit_karten(&ex, json!([frage("Was gilt?")]));
        importieren(&v, &ex, Some("e4"), None, false).unwrap();
        let karten = karten_dateien(&v);
        let formel = karten
            .iter()
            .find(|o| o.doc.get_str("art") == Some("formel"))
            .unwrap();
        let mut doc = formel.doc.clone();
        doc.set("tiefe", "erkennen");
        doc.body
            .push_str("\n:::mc\nWelche?\n\n- [ ] a\n- [x] b\n:::\n");
        frontmatter::write(&formel.path, &doc).unwrap();

        importieren(&v, &ex, Some("e4"), None, false).unwrap();
        let text = std::fs::read_to_string(&formel.path).unwrap();
        assert!(text.contains("tiefe: erkennen"), "{text}");
        assert!(text.contains(":::mc") && text.contains("- [x] b"), "{text}");
        // Twice would be the block once more each time.
        importieren(&v, &ex, Some("e4"), None, false).unwrap();
        let text = std::fs::read_to_string(&formel.path).unwrap();
        assert_eq!(text.matches(":::mc").count(), 1, "{text}");
    }

    #[test]
    fn invalid_exams_are_reported_and_skipped() {
        let dir = tempfile::tempdir().unwrap();
        let (v, ex) = (vault(dir.path()), export(dir.path()));
        let probe = ex.join("e4/probe");
        schreibe(
            &probe.join("alt-p.json"),
            &json!({"art": "pruefung", "titel": "P", "datum": "2024-03-01",
                "aufgaben": [{"nr": "1", "punkte": "10 P", "themen": [], "titel": "A"}]}),
        );
        schreibe(
            &probe.join("alt-nr.json"),
            &json!({"art": "pruefung", "titel": "N", "datum": "2024-03-01",
                "aufgaben": [{"punkte": 4, "themen": [], "titel": "B"}]}),
        );
        let b = importieren(&v, &ex, Some("e4"), None, false).unwrap();
        let w = |s: &str| b.warnungen.iter().any(|w| w.contains(s));
        assert!(w("punkte `10 P` nicht lesbar"), "{b:?}");
        assert!(w("pruefung/alt-p: Prüfung ungültig, übersprungen"), "{b:?}");
        assert!(
            w("pruefung/alt-nr: Prüfung ungültig, übersprungen"),
            "{b:?}"
        );
        assert_eq!(objekte::list(&v, Typ::Pruefung).unwrap().0.len(), 1);
    }

    /// Text of the task a lesson shows, by `herkunft`.
    fn aufgabe_von(v: &Vault, herkunft: &str) -> String {
        let l = objekte::find(v, id_aus_herkunft(herkunft))
            .unwrap()
            .unwrap();
        let text = std::fs::read_to_string(&l.path).unwrap();
        let l = lektion::lade(&text).unwrap();
        let schritt = l.schritt("s-aufgabe").unwrap();
        schritt.frage.as_ref().unwrap().text.clone()
    }

    fn themen_aendern(ex: &Path, aendern: impl FnOnce(&mut Value)) {
        let pfad = ex.join("e4/themen/drude.json");
        let mut t = json_lesen(&pfad).unwrap();
        aendern(&mut t);
        schreibe(&pfad, &t);
    }

    /// The lessons as an import of the time when the ID came from the array position left them.
    fn wie_frueher(v: &Vault, alle: &[(&str, &str)]) {
        for (heute, frueher) in alle {
            let l = objekte::find(v, id_aus_herkunft(heute)).unwrap().unwrap();
            let id = id_aus_herkunft(frueher);
            let text = std::fs::read_to_string(&l.path)
                .unwrap()
                .replace(&l.doc.id().unwrap().to_string(), &id.to_string())
                .replace(heute, frueher);
            std::fs::remove_file(&l.path).unwrap();
            let name = l.doc.get_str("titel").unwrap();
            let pfad = l.path.with_file_name(slug::file_name(&id, name));
            std::fs::write(pfad, text).unwrap();
        }
    }

    #[test]
    fn the_id_of_a_new_task_does_not_depend_on_its_position() {
        let dir = tempfile::tempdir().unwrap();
        let (v, ex) = (vault(dir.path()), export(dir.path()));
        themen_aendern(&ex, |t| {
            t["original"].as_array_mut().unwrap().reverse();
        });
        importieren(&v, &ex, Some("e4"), None, false).unwrap();
        assert_eq!(aufgabe_von(&v, &alt_1()), "Berechne n.");
        assert!(aufgabe_von(&v, &alt_2()).contains("Zeige x."));
    }

    #[test]
    fn a_task_added_in_front_leaves_progress_on_its_task() {
        let dir = tempfile::tempdir().unwrap();
        let (v, ex) = (vault(dir.path()), export(dir.path()));
        importieren(&v, &ex, Some("e4"), None, false).unwrap();
        themen_aendern(&ex, |t| {
            t["original"].as_array_mut().unwrap().insert(
                0,
                json!({"quelle": "Altprüfung 2026, Aufgabe 3", "punkte": "4 P", "text": "Neu."}),
            );
        });
        let b = importieren(&v, &ex, Some("e4"), None, false).unwrap();
        assert_eq!(b.neu.len(), 1, "{b:?}");
        assert!(b.geaendert.is_empty(), "{b:?}");
        assert!(!b.warnungen.iter().any(|w| w.contains("Position")), "{b:?}");
        assert_eq!(aufgabe_von(&v, &alt_1()), "Berechne n.");
        assert!(aufgabe_von(&v, &alt_2()).contains("Zeige x."));
        let neu = herkunft_aus("altaufgabe", "Altprüfung 2026, Aufgabe 3", "Neu.");
        assert_eq!(aufgabe_von(&v, &neu), "Neu.");
        // a further run changes nothing
        let b = importieren(&v, &ex, Some("e4"), None, false).unwrap();
        assert!(b.neu.is_empty() && b.geaendert.is_empty(), "{b:?}");
    }

    #[test]
    fn ids_from_an_earlier_import_stay_when_the_array_changes() {
        let dir = tempfile::tempdir().unwrap();
        let (v, ex) = (vault(dir.path()), export(dir.path()));
        importieren(&v, &ex, Some("e4"), None, false).unwrap();
        let (eins, zwei) = (
            "lernzentrale:e4/altaufgabe/drude-1",
            "lernzentrale:e4/altaufgabe/drude-2",
        );
        let zusatz = "lernzentrale:e4/zusatz/drude-1";
        wie_frueher(
            &v,
            &[(&alt_1(), eins), (&alt_2(), zwei), (&zusatz_1(), zusatz)],
        );
        // the same export: every lesson is found under its old ID, nothing moves (only the exam
        // written above with the new ID follows, a real old vault has the old one in it)
        let b = importieren(&v, &ex, Some("e4"), None, false).unwrap();
        assert!(b.neu.is_empty(), "{b:?}");
        assert!(
            b.geaendert.iter().all(|p| p.contains("pruefungen")),
            "{b:?}"
        );
        let b = importieren(&v, &ex, Some("e4"), None, false).unwrap();
        assert!(b.neu.is_empty() && b.geaendert.is_empty(), "{b:?}");
        assert_eq!(b.gleich, 6);

        // a new task in front and the two others swapped: still on their old IDs
        themen_aendern(&ex, |t| {
            let o = t["original"].as_array_mut().unwrap();
            o.swap(0, 1);
            o.insert(
                0,
                json!({"quelle": "Altprüfung 2026, Aufgabe 3", "punkte": "4 P", "text": "Neu."}),
            );
        });
        let b = importieren(&v, &ex, Some("e4"), None, false).unwrap();
        assert_eq!(b.neu.len(), 1, "{b:?}");
        assert_eq!(aufgabe_von(&v, eins), "Berechne n.");
        assert!(aufgabe_von(&v, zwei).contains("Zeige x."));
        assert_eq!(objekte::list(&v, Typ::Lektion).unwrap().0.len(), 6);
    }

    #[test]
    fn a_small_correction_stays_the_same_task() {
        let dir = tempfile::tempdir().unwrap();
        let (v, ex) = (vault(dir.path()), export(dir.path()));
        themen_aendern(&ex, |t| {
            t["zusatz"][0]["text"] = json!("Berechne die Dichte der freien Elektronen im Metall.");
        });
        importieren(&v, &ex, Some("e4"), None, false).unwrap();
        let alt = herkunft_aus(
            "zusatz",
            "Zusatz",
            "Berechne die Dichte der freien Elektronen im Metall.",
        );
        themen_aendern(&ex, |t| {
            t["zusatz"][0]["text"] = json!("Berechne die Dichte der freien Elektronen in Metall.");
        });
        let b = importieren(&v, &ex, Some("e4"), None, false).unwrap();
        assert!(b.neu.is_empty(), "{b:?}");
        assert_eq!(b.geaendert.len(), 1, "{b:?}");
        assert!(aufgabe_von(&v, &alt).ends_with("in Metall."));
        assert!(
            b.warnungen
                .iter()
                .any(|w| w.contains(&alt) && w.contains("als dieselbe Aufgabe")),
            "{b:?}"
        );
    }

    #[test]
    fn original_and_zusatz_with_an_id_of_their_own_are_imported_under_it() {
        let dir = tempfile::tempdir().unwrap();
        let (v, ex) = (vault(dir.path()), export(dir.path()));
        themen_aendern(&ex, |t| {
            t["original"][0]["id"] = json!("eigen-alt-1");
            t["zusatz"][0]["id"] = json!("eigen-zusatz-1");
        });
        let b = importieren(&v, &ex, Some("e4"), None, false).unwrap();
        assert_eq!(
            aufgabe_von(&v, "lernzentrale:e4/altaufgabe/eigen-alt-1"),
            "Berechne n."
        );
        assert_eq!(
            aufgabe_von(&v, "lernzentrale:e4/zusatz/eigen-zusatz-1"),
            "Mehr."
        );
        assert!(!b.warnungen.iter().any(|w| w.contains("`id`")), "{b:?}");
        let zweiter = importieren(&v, &ex, Some("e4"), None, false).unwrap();
        assert!(
            zweiter.neu.is_empty() && zweiter.geaendert.is_empty(),
            "{zweiter:?}"
        );
    }

    #[test]
    fn a_similar_task_from_another_source_is_a_new_lesson_with_a_warning() {
        let dir = tempfile::tempdir().unwrap();
        let (v, ex) = (vault(dir.path()), export(dir.path()));
        let (text, quelle) = (
            "Berechne die Dichte der freien Elektronen im Metall.",
            "Altprüfung 2023, Aufgabe 6(d)",
        );
        themen_aendern(&ex, |t| {
            t["original"][1]["text"] = json!(text);
            t["original"][1]["quelle"] = json!(quelle);
        });
        importieren(&v, &ex, Some("e4"), None, false).unwrap();
        let alt = herkunft_aus("altaufgabe", quelle, text);

        // a fix of the text in the same source stays the same task, also with new points
        let korrigiert = "Berechne die Dichte der freien Elektronen in Metall.";
        themen_aendern(&ex, |t| {
            t["original"][1]["text"] = json!(korrigiert);
            t["original"][1]["punkte"] = json!("4 P");
        });
        let b = importieren(&v, &ex, Some("e4"), None, false).unwrap();
        assert!(b.neu.is_empty(), "{b:?}");
        assert_eq!(aufgabe_von(&v, &alt), korrigiert);

        // another year: the old lesson and its progress stay, the new one starts empty
        let (ander, andere) = (
            "Berechne die Dichte der freien Elektronen im Kupfer.",
            "Altprüfung 2024, Aufgabe 5",
        );
        themen_aendern(&ex, |t| {
            t["original"][1]["text"] = json!(ander);
            t["original"][1]["quelle"] = json!(andere);
        });
        let b = importieren(&v, &ex, Some("e4"), None, false).unwrap();
        assert_eq!(b.neu.len(), 1, "{b:?}");
        assert_eq!(aufgabe_von(&v, &alt), korrigiert, "the old lesson stays");
        assert_eq!(
            aufgabe_von(&v, &herkunft_aus("altaufgabe", andere, ander)),
            ander
        );
        assert!(
            b.warnungen
                .iter()
                .any(|w| w.contains(&alt) && w.contains("andere Quelle")),
            "{b:?}"
        );
    }

    #[test]
    fn another_text_at_the_same_position_becomes_a_new_lesson_with_a_warning() {
        let dir = tempfile::tempdir().unwrap();
        let (v, ex) = (vault(dir.path()), export(dir.path()));
        importieren(&v, &ex, Some("e4"), None, false).unwrap();
        let alt = "lernzentrale:e4/zusatz/drude-1";
        wie_frueher(&v, &[(&zusatz_1(), alt)]);
        themen_aendern(&ex, |t| {
            t["zusatz"][0]["text"] = json!("Etwas ganz anderes: leite die Formel her.");
        });
        let vorher = objekte::find(&v, id_aus_herkunft(alt)).unwrap().unwrap();
        let vorher = std::fs::read_to_string(vorher.path).unwrap();

        let b = importieren(&v, &ex, Some("e4"), None, false).unwrap();

        assert_eq!(b.neu.len(), 1, "{b:?}");
        assert!(
            b.warnungen
                .iter()
                .any(|w| w.contains(alt) && w.contains("stark geändert")),
            "{b:?}"
        );
        let l = objekte::find(&v, id_aus_herkunft(alt)).unwrap().unwrap();
        assert_eq!(std::fs::read_to_string(l.path).unwrap(), vorher);
    }

    #[test]
    fn a_task_gone_from_the_export_is_reported_and_stays() {
        let dir = tempfile::tempdir().unwrap();
        let (v, ex) = (vault(dir.path()), export(dir.path()));
        importieren(&v, &ex, Some("e4"), None, false).unwrap();
        themen_aendern(&ex, |t| {
            t["zusatz"] = json!([]);
        });
        let b = importieren(&v, &ex, Some("e4"), None, false).unwrap();
        assert!(
            b.warnungen
                .iter()
                .any(|w| w.contains("nicht mehr im Export")),
            "{b:?}"
        );
        assert!(objekte::find(&v, id_aus_herkunft(&zusatz_1()))
            .unwrap()
            .is_some());
    }

    #[test]
    fn texts_are_compared_by_their_words() {
        assert_eq!(aehnlichkeit("a b c d", "a b c d"), 1.0);
        assert_eq!(aehnlichkeit("a b", "c d"), 0.0);
        assert_eq!(aehnlichkeit("", ""), 0.0);
        assert!(aehnlichkeit("a b c d e", "a b c d f") >= AEHNLICH_AB);
        assert_eq!(slug_von("drude-1"), Some("drude"));
        assert_eq!(slug_von("ue-25-i0123456789ab"), Some("ue-25"));
        assert_eq!(slug_von("eigen-text"), None);
        assert_eq!(slug_von("drude-i123"), None);
    }

    #[test]
    fn sheet_tasks_get_a_short_title_and_the_source_as_first_line() {
        let dir = tempfile::tempdir().unwrap();
        let (v, ex) = (vault(dir.path()), export(dir.path()));
        importieren(&v, &ex, Some("e4"), None, false).unwrap();
        let id = id_aus_herkunft("lernzentrale:e4/ue-2025/A01");
        let l = objekte::find(&v, id).unwrap().unwrap();
        assert_eq!(l.doc.get_str("titel"), Some("A01: Einheitszellen (2D)"));
        assert!(
            l.doc.body.starts_with(
                "*Übungen WS 2025 (Blatt 1–11), Aufgabe A01, S. 4*\n\nEmpfehlung der Lernzentrale: machen\n\nPUE 2025\n\n"
            ),
            "{}",
            l.doc.body
        );
        assert!(l
            .doc
            .body
            .contains("Blatt-Aufgabe A01 (S. 4): Einheitszellen (2D)"));
        let name = l.path.file_name().unwrap().to_string_lossy().into_owned();
        assert!(!name.contains("uebungen"), "{name}");
    }

    #[test]
    fn only_known_suffixes_leave_a_sheet_title() {
        assert_eq!(
            blatt_titel("Madelung-Konstante von NaCl (machen, S. 88)"),
            ("Madelung-Konstante von NaCl", Some("machen"), Some("S. 88"))
        );
        assert_eq!(
            blatt_titel("Ganzzahlige Gitter (optional)"),
            ("Ganzzahlige Gitter", Some("optional"), None)
        );
        assert_eq!(blatt_titel("Zellen (2D)"), ("Zellen (2D)", None, None));
        assert_eq!(blatt_titel("(machen)"), ("(machen)", None, None));
        assert_eq!(blatt_titel("Ohne Klammer"), ("Ohne Klammer", None, None));
    }

    #[test]
    fn a_changed_title_renames_the_file_without_a_duplicate() {
        let dir = tempfile::tempdir().unwrap();
        let (v, ex) = (vault(dir.path()), export(dir.path()));
        importieren(&v, &ex, Some("e4"), None, false).unwrap();
        // Like a vault imported before the titles were shortened: same ID, long file name.
        let id = id_aus_herkunft("lernzentrale:e4/ue-2025/A01");
        let vorher = objekte::find(&v, id).unwrap().unwrap().path;
        let lang = vorher.with_file_name(format!("{id}-uebungen-ws-2025-a01-einheitszellen.md"));
        std::fs::rename(&vorher, &lang).unwrap();

        let b = importieren(&v, &ex, Some("e4"), None, false).unwrap();
        assert!(b.neu.is_empty(), "{b:?}");
        assert_eq!(b.geaendert.len(), 1, "{b:?}");
        assert!(!lang.exists());
        assert!(vorher.exists());
        assert_eq!(objekte::list(&v, Typ::Lektion).unwrap().0.len(), 5);

        let b = importieren(&v, &ex, Some("e4"), None, false).unwrap();
        assert!(b.neu.is_empty() && b.geaendert.is_empty(), "{b:?}");
        assert_eq!(b.gleich, 6);

        // A new title in the Lernzentrale moves the file; the sheet task's ID hangs on its
        // number, not on an array position, so no "moved" warning.
        let pfad = ex.join("e4/probe/ue-2025.json");
        let mut p = json_lesen(&pfad).unwrap();
        p["aufgaben"][0]["titel"] = json!("Primitive Zellen (machen, S. 4)");
        schreibe(&pfad, &p);
        let b = importieren(&v, &ex, Some("e4"), None, false).unwrap();
        assert_eq!(b.geaendert.len(), 1, "{b:?}");
        assert!(!b.warnungen.iter().any(|w| w.contains("Position")), "{b:?}");
        assert!(!vorher.exists());
        let neu = objekte::find(&v, id).unwrap().unwrap();
        assert_eq!(neu.doc.get_str("titel"), Some("A01: Primitive Zellen"));
        assert_eq!(objekte::list(&v, Typ::Lektion).unwrap().0.len(), 5);
    }

    #[test]
    fn past_exam_tasks_name_their_part() {
        assert_eq!(teil_nr("6(d)"), "6");
        assert_eq!(teil_nr("6(e i, ii)"), "6");
        assert_eq!(teil_nr("VI.4a, b"), "VI");
        assert_eq!(teil_nr("VIII"), "VIII");
        assert_eq!(teil_nr("7"), "7");
    }

    #[test]
    fn container_text_cannot_break_the_lesson() {
        assert_eq!(im_container("## Teil\n:::\nx"), "### Teil\n\\:::\nx");
    }

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\nkein echtes Bild, nur der Kopf";
    const SVG_B64: &str =
        "PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxIDEiLz4=";

    /// The small export with images in the form of the real one (`{src, cap, hinweis,
    /// spoiler}`, files in a separate folder) plus data URLs and broken entries.
    fn export_mit_bildern(dir: &Path) -> (PathBuf, PathBuf) {
        let ex = export(dir);
        let bilder = dir.join("lz-bilder");
        std::fs::create_dir_all(&bilder).unwrap();
        std::fs::write(bilder.join("aufgabe.png"), PNG).unwrap();
        std::fs::write(bilder.join("loesung.png"), PNG).unwrap();
        std::fs::write(bilder.join("scan.png"), PNG).unwrap();
        let mut gross = PNG.to_vec();
        gross.resize(GROESSE_WARNUNG as usize + 1, 0);
        std::fs::write(bilder.join("riesig.png"), gross).unwrap();
        let pfad = ex.join("e4/themen/drude.json");
        let mut t = json_lesen(&pfad).unwrap();
        t["ueb"][0]["bilder"] = json!([
            {"src": "aufgabe.png", "cap": "Originalaufgabe"},
            {"src": format!("data:image/svg+xml;base64,{SVG_B64}"), "cap": "Skizze $a$"},
            {"src": "https://example.org/x.png", "cap": "Web"},
            {"src": "data:image/png;base64,@@kaputt@@", "cap": "Kaputt"},
            {"src": "riesig.png", "cap": "Zu groß"}
        ]);
        t["ueb"][0]["loesungBilder"] = json!([{"src": "loesung.png", "cap": "Musterlösung"}]);
        t["original"][1]["bilder"] = json!([{"src": "scan.png", "cap": "Scan",
            "hinweis": "Enthält die studentische Lösung.", "spoiler": true}]);
        schreibe(&pfad, &t);
        (ex, bilder)
    }

    fn mit_bildern(v: &Vault, ex: &Path, bilder: &Path) -> Bericht {
        importieren_mit_bildern(v, ex, Some("e4"), None, Some(bilder), false).unwrap()
    }

    #[test]
    fn images_are_copied_under_a_fixed_name_and_a_second_run_changes_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let v = vault(dir.path());
        let (ex, bilder) = export_mit_bildern(dir.path());
        let b = mit_bildern(&v, &ex, &bilder);
        let lz = "anhang/e4/lz/";
        assert_eq!(
            b.bilder_neu,
            [
                format!("{lz}{}-b1.png", alt_2_bild()),
                format!("{lz}ueb-eigen-drude-1-b1.png"),
                format!("{lz}ueb-eigen-drude-1-b2.svg"),
                format!("{lz}ueb-eigen-drude-1-l1.png"),
            ],
            "{b:?}"
        );
        assert_eq!(b.bilder, 4);
        let grund = |s: &str| b.bilder_uebersprungen.iter().any(|u| u.contains(s));
        assert!(
            grund("bilder[2] `https://example.org/x.png`: externe Adresse"),
            "{b:?}"
        );
        assert!(grund("bilder[3]") && grund("Data-URL kaputt"), "{b:?}");
        assert!(
            grund("bilder[4] `riesig.png`: Rasterbild mit 2,0 MB"),
            "{b:?}"
        );
        assert_eq!(b.bilder_uebersprungen.len(), 3, "{b:?}");
        assert_eq!(
            std::fs::read(v.root().join(format!("{lz}ueb-eigen-drude-1-l1.png"))).unwrap(),
            PNG
        );
        let svg = std::fs::read_to_string(v.root().join(format!("{lz}ueb-eigen-drude-1-b2.svg")));
        assert!(svg.unwrap().starts_with("<svg "));

        // The task images are open in the introduction; the solution image waits in the step.
        let ueb = objekte::find(&v, id_aus_herkunft("lernzentrale:e4/ueb/eigen-drude-1"))
            .unwrap()
            .unwrap();
        let body = &ueb.doc.body;
        assert!(
            body.contains(&format!(
                ":::bild {lz}ueb-eigen-drude-1-b1.png\nOriginalaufgabe\n:::\n\n:::bild {lz}ueb-eigen-drude-1-b2.svg\nSkizze $a$\n:::\n\n## Aufgabe"
            )),
            "{body}"
        );
        assert!(
            body.contains(&format!(
                ":::\n\n:::bild {lz}ueb-eigen-drude-1-l1.png verdeckt_ab=C\nMusterlösung\n:::\n\n:::kernaussage"
            )),
            "{body}"
        );
        let l = lektion::lade(&std::fs::read_to_string(&ueb.path).unwrap()).unwrap();
        assert_eq!(l.einleitung_bilder.len(), 2);
        assert_eq!(l.schritte[0].bilder.len(), 1);
        // A task image with a drawn-in solution (`spoiler`) waits for an attempt as well.
        let alt2 = objekte::find(&v, id_aus_herkunft(&alt_2()))
            .unwrap()
            .unwrap();
        assert!(
            alt2.doc.body.contains(&format!(
                "## Aufgabe {{#s-aufgabe verdeckt_ab=C}}\n\n:::bild {lz}{}-b1.png verdeckt_ab=C\nScan\n\nHinweis: Enthält die studentische Lösung.\n:::\n\n:::frage",
                alt_2_bild()
            )),
            "{}",
            alt2.doc.body
        );
        // What `lern pruefe` and the app check, files included (the test vault has no topic).
        match crate::startpruefung::pruefe_vault(v.root()) {
            crate::startpruefung::Pruefung::Fehler(f) => {
                let f: Vec<_> = f.iter().filter(|e| !e.contains("`thema`")).collect();
                assert!(f.is_empty(), "{f:?}");
            }
            andere => panic!("{andere:?}"),
        }

        let zweiter = mit_bildern(&v, &ex, &bilder);
        assert!(
            zweiter.neu.is_empty()
                && zweiter.geaendert.is_empty()
                && zweiter.bilder_neu.is_empty()
                && zweiter.bilder_geaendert.is_empty(),
            "{zweiter:?}"
        );
        assert_eq!((zweiter.bilder, zweiter.bilder_gleich), (4, 4));

        // New bytes in the Lernzentrale: same name, the file changes, the lesson does not.
        let mut anders = PNG.to_vec();
        anders.push(1);
        std::fs::write(bilder.join("loesung.png"), &anders).unwrap();
        let dritter = mit_bildern(&v, &ex, &bilder);
        assert_eq!(
            dritter.bilder_geaendert,
            [format!("{lz}ueb-eigen-drude-1-l1.png")]
        );
        assert!(dritter.geaendert.is_empty(), "{dritter:?}");

        // A dry run reports but writes nothing.
        std::fs::remove_file(v.root().join(format!("{lz}ueb-eigen-drude-1-b1.png"))).unwrap();
        let trocken =
            importieren_mit_bildern(&v, &ex, Some("e4"), None, Some(&bilder), true).unwrap();
        assert_eq!(
            trocken.bilder_neu,
            [format!("{lz}ueb-eigen-drude-1-b1.png")]
        );
        assert!(!v
            .root()
            .join(format!("{lz}ueb-eigen-drude-1-b1.png"))
            .exists());
    }

    #[test]
    fn images_in_the_export_folder_are_found_without_a_flag() {
        let dir = tempfile::tempdir().unwrap();
        let v = vault(dir.path());
        let (ex, bilder) = export_mit_bildern(dir.path());
        // First without the files (like a vault imported before images were carried over):
        // only the data URL comes along.
        let b = importieren(&v, &ex, Some("e4"), None, false).unwrap();
        assert_eq!(b.bilder, 1, "{b:?}");
        std::fs::rename(&bilder, ex.join("e4").join("bilder")).unwrap();
        let b = importieren(&v, &ex, Some("e4"), None, false).unwrap();
        assert_eq!(b.bilder, 4, "{b:?}");
        assert!(
            !b.warnungen.iter().any(|w| w.contains("nicht gefunden")),
            "{b:?}"
        );
        // The images move the question down a few lines; that is no shifted task.
        assert_eq!(b.geaendert.len(), 2, "{b:?}");
        assert!(!b.warnungen.iter().any(|w| w.contains("Position")), "{b:?}");
    }

    #[test]
    fn data_urls_are_decoded_or_reported() {
        assert_eq!(base64_lesen("aGFsbG8=").unwrap(), b"hallo");
        assert_eq!(base64_lesen("aGFs\nbG8").unwrap(), b"hallo");
        assert_eq!(base64_lesen("-_8").unwrap(), [0xfb, 0xff]);
        assert!(base64_lesen("a").is_none());
        assert!(base64_lesen("ab$c").is_none());
        let (e, svg) =
            data_url("image/svg+xml,%3Csvg%20viewBox%3D%220%200%201%201%22%2F%3E").unwrap();
        assert_eq!(
            (e.as_str(), svg.as_slice()),
            ("svg", &b"<svg viewBox=\"0 0 1 1\"/>"[..])
        );
        assert!(data_url("image/svg+xml,%3Csvg%2")
            .unwrap_err()
            .contains("kaputt"));
        assert!(data_url("image/png;base64").unwrap_err().contains("kaputt"));
        assert!(data_url("image/gif;base64,R0lG")
            .unwrap_err()
            .contains("image/gif"));
        let q = Quelle {
            ordner: PathBuf::new(),
            bilder: Vec::new(),
            fehlend: std::cell::Cell::new(0),
            bekannt: Bekannte::new(),
        };
        // Decodes fine, but the bytes are no PNG.
        assert!(bild_holen(&q, "data:image/png;base64,aGFsbG8=")
            .unwrap_err()
            .contains("kein png-Bild"));
        assert!(bild_holen(&q, "../x.png")
            .unwrap_err()
            .contains("kein Dateiname"));
        assert!(bild_holen(&q, "x.gif").unwrap_err().contains("Endung"));
        let (e, _) = bild_holen(&q, "<svg viewBox='0 0 1 1'/>").unwrap();
        assert_eq!(e, "svg");
    }

    #[test]
    fn images_the_user_added_survive_a_new_import() {
        let dir = tempfile::tempdir().unwrap();
        let v = vault(dir.path());
        let (ex, bilder) = export_mit_bildern(dir.path());
        mit_bildern(&v, &ex, &bilder);
        let skizze = |n: u8| format!("<svg viewBox='0 0 {n} 1'/>");
        std::fs::create_dir_all(v.root().join("anhang/e4")).unwrap();
        for n in 1..=4 {
            std::fs::write(v.root().join(format!("anhang/e4/k{n}.svg")), skizze(n)).unwrap();
        }
        let ueb = objekte::find(&v, id_aus_herkunft("lernzentrale:e4/ueb/eigen-drude-1"))
            .unwrap()
            .unwrap();
        // In the introduction before the first imported image, in the step before the
        // question, after the solution image and at the end of the step.
        let body = ueb
            .doc
            .body
            .replacen(
                ":::bild anhang/e4/lz/ueb-eigen-drude-1-b1.png",
                ":::bild anhang/e4/k1.svg\nMeine Skizze\n:::\n\n:::bild anhang/e4/lz/ueb-eigen-drude-1-b1.png",
                1,
            )
            .replacen(
                "## Aufgabe {#s-aufgabe verdeckt_ab=C}\n\n",
                "## Aufgabe {#s-aufgabe verdeckt_ab=C}\n\n:::bild anhang/e4/k2.svg verdeckt_ab=C\nAus dem Kopf\n:::\n\n",
                1,
            )
            .replacen(
                "Musterlösung\n:::\n",
                "Musterlösung\n:::\n\n:::bild anhang/e4/k3.svg\n:::\n",
                1,
            );
        let body = format!("{body}\n:::bild anhang/e4/k4.svg\nGanz unten\n:::\n");
        let mut doc = ueb.doc.clone();
        doc.body = body;
        frontmatter::write(&ueb.path, &doc).unwrap();
        let vorher = std::fs::read_to_string(&ueb.path).unwrap();
        lektion::lade(&vorher).unwrap_or_else(|e| panic!("{vorher}\n{e:?}"));

        let b = mit_bildern(&v, &ex, &bilder);
        assert_eq!(b.nutzerbilder, 4, "{b:?}");
        assert!(b.geaendert.is_empty(), "{b:?}");
        assert_eq!(std::fs::read_to_string(&ueb.path).unwrap(), vorher);

        // A change in the Lernzentrale rewrites the lesson; the user's images keep their places.
        let pfad = ex.join("e4/themen/drude.json");
        let mut t = json_lesen(&pfad).unwrap();
        t["ueb"][0]["text"] = json!("Neuer Text.");
        t["ueb"][0]["merke"] = json!("");
        schreibe(&pfad, &t);
        let b = mit_bildern(&v, &ex, &bilder);
        assert_eq!(b.geaendert.len(), 1, "{b:?}");
        let neu = std::fs::read_to_string(&ueb.path).unwrap();
        assert!(neu.contains("Neuer Text."));
        let eigene = |t: &str| -> Vec<(String, String)> {
            nutzerbilder(&frontmatter::parse(t).unwrap().body, "anhang/e4/lz/")
                .into_iter()
                .map(|n| (n.abschnitt, n.text))
                .collect()
        };
        assert_eq!(eigene(&neu), eigene(&vorher));
        let pos = |s: &str| neu.find(s).unwrap_or_else(|| panic!("{s} fehlt in {neu}"));
        assert!(pos("k1.svg") < pos("lz/ueb-eigen-drude-1-b1.png"));
        assert!(pos("## Aufgabe") < pos("k2.svg") && pos("k2.svg") < pos(":::frage"));
        assert!(pos("lz/ueb-eigen-drude-1-l1.png") < pos("k3.svg"));
        assert!(
            neu.ends_with(":::bild anhang/e4/k4.svg\nGanz unten\n:::\n"),
            "{neu}"
        );
        lektion::lade(&neu).unwrap_or_else(|e| panic!("{neu}\n{e:?}"));
        // And the next run finds nothing to do.
        let b = mit_bildern(&v, &ex, &bilder);
        assert!(b.geaendert.is_empty() && b.neu.is_empty(), "{b:?}");
    }

    #[test]
    fn user_images_go_back_to_their_section_and_position() {
        let lz = "anhang/e4/lz/";
        let alt = "Einleitung\n\n:::bild anhang/e4/k1.svg\n:::\n\n## A {#s-a}\n\n:::frage\nF\n:::\n\n:::bild anhang/e4/k2.svg\nZwei\n:::\n\n:::loesung\nL\n:::\n\n## Weg {#s-weg}\n\n:::bild x.svg\n:::\n";
        let eigen = nutzerbilder(alt, lz);
        assert_eq!(eigen.len(), 3);
        assert_eq!(
            (eigen[0].abschnitt.as_str(), eigen[0].nach, eigen[0].ende),
            ("", 1, true)
        );
        assert_eq!(
            (eigen[1].abschnitt.as_str(), eigen[1].nach, eigen[1].ende),
            ("s-a", 1, false)
        );
        // The import rewrote the step with an extra block and dropped the step `s-weg`.
        let neu = "Einleitung\n\n## A {#s-a}\n\n:::frage\nG\n:::\n\n:::loesung\nL\n:::\n\n:::kernaussage\nK\n:::\n";
        let (text, fehlend) = einsetzen(neu, &eigen);
        assert_eq!(fehlend, ["s-weg"]);
        assert_eq!(
            text,
            "Einleitung\n\n:::bild anhang/e4/k1.svg\n:::\n\n## A {#s-a}\n\n:::frage\nG\n:::\n\n:::bild anhang/e4/k2.svg\nZwei\n:::\n\n:::loesung\nL\n:::\n\n:::kernaussage\nK\n:::\n\n:::bild x.svg\n:::\n"
        );
        // Imported images are never taken for the user's.
        assert!(nutzerbilder(":::bild anhang/e4/lz/a.png\n:::\n", lz).is_empty());
    }

    #[test]
    fn themen_map_rejects_non_array_json() {
        let dir = tempfile::tempdir().unwrap();
        let map_path = dir.path().join("themen-map.json");
        std::fs::write(&map_path, r#"{"lz": "01J00000000000000000000000"}"#).unwrap();
        let mut b = Bericht::default();
        let err = themen_map_lesen(dir.path(), Some(&map_path), &mut b).unwrap_err();
        assert!(
            matches!(err, Error::InvalidObject(ref m) if m.contains("JSON-Array")),
            "expected InvalidObject for non-array JSON, got {err:?}"
        );
    }

    #[test]
    fn aehnlichkeit_handles_empty_and_stays_finite_clamped() {
        assert_eq!(aehnlichkeit("", ""), 0.0);
        assert_eq!(aehnlichkeit("   ", "  "), 0.0);
        assert_eq!(aehnlichkeit("alpha beta", ""), 0.0);
        assert_eq!(aehnlichkeit("alpha beta", "gamma delta"), 0.0);
        assert_eq!(aehnlichkeit("alpha beta", "alpha beta"), 1.0);
        let teil = aehnlichkeit("a b c", "a b d");
        assert!(teil.is_finite() && (0.0..=1.0).contains(&teil));
    }

    #[test]
    fn ids_zuordnen_handles_empty_and_max_pos_without_panic() {
        let leer = Bekannte::new();
        let mut b = Bericht::default();
        assert!(
            ids_zuordnen(&leer, ("e4", "ueb", "drude"), &[], &BTreeSet::new(), &mut b).is_empty()
        );

        let eintrag = Eintrag {
            pos: usize::MAX,
            text: "aufgabe".into(),
            merkmal: "m",
            quelle: "",
        };
        let ids = ids_zuordnen(
            &leer,
            ("e4", "ueb", "drude"),
            &[eintrag],
            &BTreeSet::new(),
            &mut b,
        );
        assert_eq!(ids.len(), 1);
        assert!(ids[&usize::MAX].starts_with("drude-i"));
    }

    #[test]
    fn empty_topic_and_broken_exam_numbers_do_not_panic() {
        let dir = tempfile::tempdir().unwrap();
        let v = vault(dir.path());
        let ex = dir.path().join("quelle").join("exams");
        schreibe(
            &dir.path().join("quelle").join("themen-map.json"),
            &json!([{"lz": "leer", "ausgabe": format!("{THEMA} x.md")}]),
        );
        schreibe(&ex.join("e4/themen/leer.json"), &json!({}));
        schreibe(
            &ex.join("e4/probe/kaputt.json"),
            &json!({
                "art": "pruefung",
                "titel": "Kaputt",
                "max": -5,
                "dauer": u64::MAX,
                "aufgaben": [
                    {"nr": "1", "punkte": -1.5, "themen": []},
                    {"nr": "2", "punkte": "NaN", "themen": []},
                    {"nr": "3", "punkte": "Infinity", "themen": []}
                ]
            }),
        );
        schreibe(
            &ex.join("e4/probe/ok.json"),
            &json!({
                "art": "pruefung",
                "titel": "Leer-Prüfung",
                "max": 0,
                "aufgaben": []
            }),
        );

        let b = importieren(&v, &ex, Some("e4"), None, false).unwrap();
        assert_eq!(b.neu.len(), 1, "{b:?}");
        assert_eq!(b.karten, KartenZahl::default());
        assert!(
            b.warnungen
                .iter()
                .any(|w| w.contains("kaputt") && w.contains("ungültig")),
            "{b:?}"
        );
    }
}
