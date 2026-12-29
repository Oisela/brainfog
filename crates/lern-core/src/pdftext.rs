//! The text of the PDFs in the folders of this device, for `suche` and `lies` (BUEHNE-4).
//!
//! A drive folder of a whole studies holds a thousand PDFs, so nothing of it goes into the
//! vault or its git: the text is a cache in `.lern/pdf-text/`, one file per PDF, like the search
//! index. The app reads the text with pdf.js in the background ([`offen`], then [`ablegen`]);
//! the search index picks the files up from there. PDFs of exams kept back are never read, and
//! [`lesen`] refuses them. See `docs/format/pdf-quellen.md`.

use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::atomic::write_atomic;
use crate::error::{Error, Result};
use crate::quelltext::SeitenText;
use crate::vault::LOCAL_DIR;
use crate::{pdf, steuerung, Vault};

pub mod aufgabe;

pub(crate) const ORDNER: &str = "pdf-text";
/// Larger files are left out: the app holds the whole file in memory while it reads it.
pub const MAX_BYTES: u64 = 64 * 1024 * 1024;

/// The first line of a text file: which PDF, in which state it was read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Kopf {
    pub quelle: String,
    pub titel: String,
    /// Size and modification time of the PDF when it was read; another one means read again.
    pub stempel: String,
    pub seiten: u32,
    /// The page labels of the PDF (`/PageLabels`, LZ1), one per page from page 1: what is printed
    /// on it, „iv“ or „17“. Empty if the PDF has none.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub labels: Vec<String>,
}

fn ordner(vault: &Vault) -> PathBuf {
    vault.root().join(LOCAL_DIR).join(ORDNER)
}

/// The text file of a quelle. Hashed, so a path with folders makes one flat file name.
fn datei(vault: &Vault, quelle: &str) -> PathBuf {
    vault.root().join(index_pfad(quelle))
}

/// Vault-relative index path of a PDF source, with forward slashes on every platform.
pub fn index_pfad(quelle: &str) -> String {
    format!("{LOCAL_DIR}/{ORDNER}/{}.jsonl", quelle_hash(quelle))
}

pub(crate) fn quelle_hash(quelle: &str) -> String {
    let hash = format!("{:x}", Sha256::digest(quelle.as_bytes()));
    hash[..32].to_string()
}

/// Is `rel` (relative to the vault, with `/`) one of these text files? For the search index.
pub(crate) fn ist_textdatei(rel: &str) -> bool {
    rel.strip_prefix(&format!("{LOCAL_DIR}/{ORDNER}/"))
        .is_some_and(|name| !name.contains('/') && name.ends_with(".jsonl"))
}

pub(crate) fn stempel(pfad: &Path) -> Option<String> {
    let m = std::fs::metadata(pfad).ok()?;
    let zeit = m
        .modified()
        .ok()?
        .duration_since(UNIX_EPOCH)
        .ok()?
        .as_secs();
    Some(format!("{}-{zeit}", m.len()))
}

/// Head and pages of a text file's content; `None` if it is not one.
pub(crate) fn aus_text(text: &str) -> Option<(Kopf, Vec<SeitenText>)> {
    let mut zeilen = text.strip_prefix('\u{FEFF}').unwrap_or(text).lines();
    let kopf: Kopf = serde_json::from_str(zeilen.next()?).ok()?;
    // A broken page line is skipped like in any JSONL file, one page less loses nothing else.
    let seiten = zeilen
        .filter_map(|z| {
            let mut s = serde_json::from_str::<SeitenText>(z).ok()?;
            if s.seite == 0 {
                return None;
            }
            s.text = bereinige_text(&s.text);
            (!s.text.trim().is_empty()).then_some(s)
        })
        .collect();
    Some((kopf, seiten))
}

fn kopf_von(datei: &Path) -> Option<Kopf> {
    use std::io::BufRead;
    let f = std::fs::File::open(datei).ok()?;
    let mut erste = String::new();
    std::io::BufReader::new(f).read_line(&mut erste).ok()?;
    serde_json::from_str(erste.strip_prefix('\u{FEFF}').unwrap_or(&erste)).ok()
}

/// The PDFs whose text is missing or older than the file, newest first: the lecture running now
/// before the old semesters. Exams kept back and files over [`MAX_BYTES`] are left out.
pub fn offen(vault: &Vault) -> Result<Vec<String>> {
    let (bestand, abgeschnitten) = pdf::bestand_vollstaendig(vault)?;
    offen_fuer(vault, bestand, abgeschnitten)
}

fn offen_fuer(vault: &Vault, bestand: Vec<pdf::Fund>, abgeschnitten: bool) -> Result<Vec<String>> {
    let verdeckt = steuerung::zurueckgehaltene_pdfs(vault)?;
    let vorhanden = aufraeumen(vault, &bestand, &verdeckt, abgeschnitten)?;
    let mut out: Vec<(std::time::SystemTime, String)> = Vec::new();
    for f in bestand {
        if steuerung::pdf_verdeckt(&verdeckt, &f.quelle) {
            continue;
        }
        let Ok(m) = std::fs::metadata(&f.pfad) else {
            continue;
        };
        if m.len() > MAX_BYTES {
            continue;
        }
        let aktuell = vorhanden.get(&f.quelle).map(String::as_str);
        if aktuell.is_none() || aktuell != stempel(&f.pfad).as_deref() {
            out.push((m.modified().unwrap_or(UNIX_EPOCH), f.quelle));
        }
    }
    out.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    Ok(out.into_iter().map(|(_, q)| q).collect())
}

/// Drops the texts of PDFs kept back now or gone, so no search finds them any more (the CLI
/// searches the index without the bridge's filters). Gone counts only while every chosen folder
/// is there and no folder was cut off at its entry limit: an unplugged drive or truncated scan
/// must not cost cached texts. Returns the `quelle -> stempel` map of kept cache files so
/// [`offen_fuer`] does not re-open every `.jsonl`.
fn aufraeumen(
    vault: &Vault,
    bestand: &[pdf::Fund],
    verdeckt: &std::collections::BTreeSet<String>,
    abgeschnitten: bool,
) -> Result<std::collections::HashMap<String, String>> {
    // A mount that is not there is often an empty folder: only one with something in it counts.
    // A truncated scan also leaves `bestand` incomplete, so vanished files are skipped while
    // held-back exams (`pdf_verdeckt`) are still removed.
    let alle_da = !abgeschnitten
        && pdf::alle_ordner(vault)?
            .iter()
            .all(|o| std::fs::read_dir(o).is_ok_and(|mut e| e.next().is_some()));
    let da: std::collections::HashSet<&str> = bestand.iter().map(|f| f.quelle.as_str()).collect();
    let mut vorhanden = std::collections::HashMap::new();
    let Ok(liste) = std::fs::read_dir(ordner(vault)) else {
        return Ok(vorhanden);
    };
    for e in liste.flatten() {
        let pfad = e.path();
        let Some(k) = kopf_von(&pfad) else {
            continue;
        };
        if steuerung::pdf_verdeckt(verdeckt, &k.quelle)
            || (alle_da && !da.contains(k.quelle.as_str()))
        {
            match crate::atomic::remove_file(&pfad) {
                Ok(()) => {}
                Err(Error::Io { source, .. }) if source.kind() == std::io::ErrorKind::NotFound => {}
                Err(err) => return Err(err),
            }
        } else if pfad == datei(vault, &k.quelle) {
            vorhanden.insert(k.quelle, k.stempel);
        }
    }
    Ok(vorhanden)
}

/// The name of a quelle without `.pdf`.
fn titel_von(quelle: &str) -> String {
    let name = pdf::name_von(quelle);
    if name.len() >= 4 && name.as_bytes()[name.len() - 4..].eq_ignore_ascii_case(b".pdf") {
        name[..name.len() - 4].to_string()
    } else {
        name.to_string()
    }
}

/// Keeps the text the app read from a PDF. A scan without a text layer gives no pages; it is
/// kept as well, so it is not read again until the file changes.
pub fn ablegen(vault: &Vault, quelle: &str, seiten: &[SeitenText]) -> Result<()> {
    ablegen_mit_labels(vault, quelle, seiten, &[])
}

/// Strips raw ASCII control characters (except `\t`, `\n`, `\r`) that `lopdf` emits for some
/// pdflatex glyph encodings (e.g. DC2 `\u{0012}` / DC3 `\u{0013}`).
fn bereinige_text(roh: &str) -> String {
    roh.chars()
        .filter(|&c| !matches!(c, '\u{0000}'..='\u{001f}') || matches!(c, '\t' | '\n' | '\r'))
        .collect()
}

/// [`ablegen`] with the PDF's page labels (LZ1), so „Seite 17“ finds the page printed 17.
pub fn ablegen_mit_labels(
    vault: &Vault,
    quelle: &str,
    seiten: &[SeitenText],
    labels: &[String],
) -> Result<()> {
    if steuerung::pdf_verdeckt(&steuerung::zurueckgehaltene_pdfs(vault)?, quelle) {
        return Err(Error::Rejected(
            "Dieses PDF gehört zu einer zurückgehaltenen Prüfung, sein Text wird nicht gelesen."
                .into(),
        ));
    }
    let fund = pdf::fund(vault, quelle)?
        .ok_or_else(|| Error::InvalidObject(format!("no local PDF named {quelle}")))?;
    let kopf = Kopf {
        quelle: fund.quelle.clone(),
        titel: titel_von(&fund.quelle),
        stempel: stempel(&fund.pfad).unwrap_or_default(),
        seiten: seiten.iter().map(|s| s.seite).max().unwrap_or(0),
        labels: labels.to_vec(),
    };
    let mut text = serde_json::to_string(&serde_json::to_value(&kopf)?)?;
    text.push('\n');
    for s in seiten {
        let sauber = bereinige_text(&s.text);
        let sauber = sauber.trim();
        if sauber.is_empty() {
            continue;
        }
        let zeile = SeitenText {
            seite: s.seite,
            text: sauber.to_string(),
        };
        text.push_str(&serde_json::to_string(&serde_json::to_value(&zeile)?)?);
        text.push('\n');
    }
    write_atomic(&datei(vault, &fund.quelle), text.as_bytes())
}

/// The text of a PDF: `None` if it was not read yet. Exams kept back are refused.
pub fn lesen(vault: &Vault, quelle: &str) -> Result<Option<(Kopf, Vec<SeitenText>)>> {
    lesen_mit(vault, quelle, &steuerung::zurueckgehaltene_pdfs(vault)?)
}

/// [`lesen`] for many PDFs in a row, with [`steuerung::zurueckgehaltene_pdfs`] read once.
pub fn lesen_mit(
    vault: &Vault,
    quelle: &str,
    verdeckt: &std::collections::BTreeSet<String>,
) -> Result<Option<(Kopf, Vec<SeitenText>)>> {
    if steuerung::pdf_verdeckt(verdeckt, quelle) {
        return Err(Error::Rejected(
            "Dieses PDF gehört zu einer zurückgehaltenen Prüfung und bleibt verdeckt.".into(),
        ));
    }
    if let Ok(t) = std::fs::read_to_string(datei(vault, quelle)) {
        return Ok(aus_text(&t));
    }
    if !quelle.contains('/') {
        if let Some(fund) = pdf::fund(vault, quelle)? {
            if fund.quelle != quelle {
                if let Ok(t) = std::fs::read_to_string(datei(vault, &fund.quelle)) {
                    return Ok(aus_text(&t));
                }
            }
        }
    }
    Ok(None)
}

/// Stack size for `lopdf` parsing/extraction: Windows worker threads default to 1–2 MB,
/// which complex LaTeX PDFs can overflow (#2591).
const PDF_STACK_BYTES: usize = 16 * 1024 * 1024;

fn panic_meldung(payload: &(dyn std::any::Any + Send)) -> String {
    if let Some(s) = payload.downcast_ref::<&str>() {
        (*s).to_string()
    } else if let Some(s) = payload.downcast_ref::<String>() {
        s.clone()
    } else {
        "unbekannter Fehler".to_string()
    }
}

/// Runs `lopdf` work on a dedicated 16 MB-stack thread with `catch_unwind` so stack overflows on
/// Windows and parser panics become a clean `Err` instead of aborting the app (#2591).
pub(crate) fn mit_pdf_worker<T, F>(f: F) -> Result<T>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T> + Send + 'static,
{
    let handle = std::thread::Builder::new()
        .name("pdf-worker".into())
        .stack_size(PDF_STACK_BYTES)
        .spawn(move || std::panic::catch_unwind(std::panic::AssertUnwindSafe(f)))
        .map_err(|e| {
            Error::Rejected(format!(
                "PDF-Verarbeitung konnte nicht gestartet werden: {e}"
            ))
        })?;
    match handle.join() {
        Ok(Ok(res)) => res,
        Ok(Err(payload)) => Err(Error::Rejected(format!(
            "PDF konnte nicht verarbeitet werden (interner Fehler: {})",
            panic_meldung(&*payload)
        ))),
        Err(_) => Err(Error::Rejected(
            "PDF konnte nicht verarbeitet werden (Worker-Thread abgebrochen)".into(),
        )),
    }
}

/// The pages with text of a PDF whose text the app has not read yet, from page `ab` on, read now
/// with lopdf: `n` and one more, so the caller knows where to go on, as with a read text
/// (test F41: the tutor gave up on „noch nicht eingelesen“). Not kept: lopdf reads rougher than
/// the app's pdf.js, which still reads the whole file later. `None` where there is no such PDF,
/// it is over [`MAX_BYTES`] or no PDF lopdf can open. Exams kept back are refused.
pub fn sofort(
    vault: &Vault,
    quelle: &str,
    ab: u32,
    n: usize,
) -> Result<Option<(Kopf, Vec<SeitenText>)>> {
    let Some(f) = pfad_pruefen(vault, quelle)? else {
        return Ok(None);
    };
    mit_pdf_worker(move || {
        let Ok(doc) = lopdf::Document::load(&f.pfad) else {
            return Ok(None);
        };
        let gesamt = u32::try_from(doc.get_pages().len()).unwrap_or(u32::MAX);
        // Pages without text are skipped as in a read text: a scanned page between costs nothing.
        let text = (ab.max(1)..=gesamt)
            .filter_map(|s| {
                let t = bereinige_text(&doc.extract_text(&[s]).ok()?);
                let t = t.trim();
                (!t.is_empty()).then(|| SeitenText {
                    seite: s,
                    text: t.to_string(),
                })
            })
            .take(n.saturating_add(1))
            .collect();
        let kopf = Kopf {
            titel: titel_von(&f.quelle),
            stempel: stempel(&f.pfad).unwrap_or_default(),
            seiten: gesamt,
            quelle: f.quelle,
            labels: Vec::new(),
        };
        Ok(Some((kopf, text)))
    })
}

/// Refuses the PDF of an exam kept back.
pub(crate) fn nicht_verdeckt(vault: &Vault, quelle: &str) -> Result<()> {
    if steuerung::pdf_verdeckt(&steuerung::zurueckgehaltene_pdfs(vault)?, quelle) {
        return Err(Error::Rejected(
            "Dieses PDF gehört zu einer zurückgehaltenen Prüfung und bleibt verdeckt.".into(),
        ));
    }
    Ok(())
}

/// Checks visibility, existence and [`MAX_BYTES`] for a local PDF before opening it with lopdf.
pub(crate) fn pfad_pruefen(vault: &Vault, quelle: &str) -> Result<Option<pdf::Fund>> {
    nicht_verdeckt(vault, quelle)?;
    let Some(f) = pdf::fund(vault, quelle)? else {
        return Ok(None);
    };
    if std::fs::metadata(&f.pfad).map_or(true, |m| m.len() > MAX_BYTES) {
        return Ok(None);
    }
    Ok(Some(f))
}

/// The pages with text in `bereiche` (from, to; PDF pages from 1), read now with lopdf as in
/// [`sofort`], for a lesson on ticked pages of a PDF the app has not read yet (#1337).
pub fn seiten_jetzt(
    vault: &Vault,
    quelle: &str,
    bereiche: &[(u32, u32)],
) -> Result<Option<Vec<SeitenText>>> {
    let Some(f) = pfad_pruefen(vault, quelle)? else {
        return Ok(None);
    };
    let bereiche = bereiche.to_vec();
    mit_pdf_worker(move || {
        let Ok(doc) = lopdf::Document::load(&f.pfad) else {
            return Ok(None);
        };
        let gesamt = doc.get_pages().len() as u32;
        let text = (1..=gesamt)
            .filter(|s| bereiche.iter().any(|(a, b)| (a..=b).contains(&s)))
            .filter_map(|s| {
                let t = bereinige_text(&doc.extract_text(&[s]).ok()?);
                let t = t.trim();
                (!t.is_empty()).then(|| SeitenText {
                    seite: s,
                    text: t.to_string(),
                })
            })
            .collect();
        Ok(Some(text))
    })
}

/// A bookmark: title, level (1 on top), page.
pub type Lesezeichen = (String, u32, u32);

/// The bookmarks of a PDF (#1337): its page count and its bookmarks in order. No bookmarks: an
/// empty list; `None` as in [`sofort`].
pub fn lesezeichen(vault: &Vault, quelle: &str) -> Result<Option<(u32, Vec<Lesezeichen>)>> {
    let Some(f) = pfad_pruefen(vault, quelle)? else {
        return Ok(None);
    };
    mit_pdf_worker(move || {
        let Ok(doc) = lopdf::Document::load(&f.pfad) else {
            return Ok(None);
        };
        let gesamt = doc.get_pages().len() as u32;
        // A PDF without an outline is an error in lopdf; for us it is just no chapters.
        let marken = doc.get_toc().map_or_else(
            |_| Vec::new(),
            |toc| {
                toc.toc
                    .into_iter()
                    .filter_map(|t| {
                        let titel = t.title.trim().to_string();
                        let seite = u32::try_from(t.page).ok()?;
                        let ebene = u32::try_from(t.level).ok()?;
                        (!titel.is_empty() && (1..=gesamt).contains(&seite))
                            .then_some((titel, ebene, seite))
                    })
                    .collect()
            },
        );
        Ok(Some((gesamt, marken)))
    })
}

/// The header and pages of a PDF's text if it was read as the file is now: `None` if not read
/// yet, or not since it changed (its pages may have moved). A page without text is missing.
pub fn aktuell_mit_kopf(vault: &Vault, quelle: &str) -> Result<Option<(Kopf, Vec<SeitenText>)>> {
    nicht_verdeckt(vault, quelle)?;
    let Some(fund) = pdf::fund(vault, quelle)? else {
        return Ok(None);
    };
    let Some((kopf, seiten)) = std::fs::read_to_string(datei(vault, &fund.quelle))
        .ok()
        .and_then(|t| aus_text(&t))
    else {
        return Ok(None);
    };
    let jetzt = stempel(&fund.pfad);
    Ok((jetzt.as_deref() == Some(kopf.stempel.as_str())).then_some((kopf, seiten)))
}

/// The pages of a PDF's text if it was read as the file is now: `None` if not read yet, or not
/// since it changed (its pages may have moved). A page without text is missing.
pub fn aktuell(vault: &Vault, quelle: &str) -> Result<Option<Vec<SeitenText>>> {
    Ok(aktuell_mit_kopf(vault, quelle)?.map(|(_, seiten)| seiten))
}

pub const STANDARD_BEREICH_SEITEN: u32 = 10;
pub const ESKALATION_BEREICH_SEITEN: u32 = 40;
pub const STANDARD_BEREICH_ZEICHEN: usize = 40_000;
pub const ESKALATION_BEREICH_ZEICHEN: usize = 80_000;

/// Result of a targeted, stamp-validated page-range read (`pdf_seiten`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SeitenAbruf {
    pub kopf: Kopf,
    pub von: u32,
    pub bis: u32,
    pub eskaliert: bool,
    pub abgeschnitten: bool,
    pub weiter_ab_seite: Option<u32>,
    pub bis_begrenzt: bool,
    pub aus_cache: bool,
    pub seiten: Vec<SeitenText>,
}

/// Reads pages `von..=bis` (1-indexed PDF pages) with strict bounds, freshness validation via
/// `size-mtime`, and explicit escalation for larger or whole-PDF requests.
pub fn bereich_lesen(
    vault: &Vault,
    quelle: &str,
    von: u32,
    bis: u32,
    eskalation: bool,
) -> Result<Option<SeitenAbruf>> {
    let quelle = quelle.trim();
    if von == 0 || bis == 0 {
        return Err(Error::Rejected(
            "Seitenzahlen beginnen bei 1 (`von` >= 1, `bis` >= 1).".into(),
        ));
    }
    if von > bis {
        return Err(Error::Rejected(format!(
            "`von` ({von}) darf nicht größer als `bis` ({bis}) sein."
        )));
    }
    let angefragt = (bis - von).saturating_add(1);
    if !eskalation && angefragt > STANDARD_BEREICH_SEITEN {
        return Err(Error::Rejected(format!(
            "Angefragt sind {angefragt} Seiten (Grenze ohne Eskalation: {STANDARD_BEREICH_SEITEN}). \
             Grenze den Bereich ein oder setze `eskalation: true`."
        )));
    }
    nicht_verdeckt(vault, quelle)?;

    let max_seiten = if eskalation {
        ESKALATION_BEREICH_SEITEN
    } else {
        STANDARD_BEREICH_SEITEN
    };
    let max_zeichen = if eskalation {
        ESKALATION_BEREICH_ZEICHEN
    } else {
        STANDARD_BEREICH_ZEICHEN
    };

    let grenzen = move |seiten: u32| -> Result<(u32, bool, u32)> {
        if seiten > 0 && von > seiten {
            return Err(Error::Rejected(format!(
                "Seite {von} liegt hinter dem Ende (das PDF hat nur {seiten} Seiten)."
            )));
        }
        let ziel_bis = if seiten > 0 { bis.min(seiten) } else { bis };
        let bis_begrenzt = seiten > 0 && bis > seiten;
        let fenster_bis = ziel_bis.min(von.saturating_add(max_seiten - 1));
        Ok((ziel_bis, bis_begrenzt, fenster_bis))
    };

    let (kopf, ziel_bis, bis_begrenzt, fenster_bis, aus_cache, roh_seiten) =
        if let Some((kopf, cached)) = aktuell_mit_kopf(vault, quelle)? {
            let (ziel_bis, bis_begrenzt, fenster_bis) = if kopf.seiten == 0 {
                (0, true, 0)
            } else {
                grenzen(kopf.seiten)?
            };
            let seiten = if kopf.seiten == 0 {
                Vec::new()
            } else {
                cached
                    .into_iter()
                    .filter(|s| (von..=fenster_bis).contains(&s.seite))
                    .collect()
            };
            (kopf, ziel_bis, bis_begrenzt, fenster_bis, true, seiten)
        } else {
            let Some(f) = pfad_pruefen(vault, quelle)? else {
                return Ok(None);
            };
            let Some((kopf, ziel_bis, bis_begrenzt, fenster_bis, seiten)) =
                mit_pdf_worker(move || {
                    let Ok(doc) = lopdf::Document::load(&f.pfad) else {
                        return Ok(None);
                    };
                    let gesamt = u32::try_from(doc.get_pages().len()).unwrap_or(u32::MAX);
                    let (ziel_bis, bis_begrenzt, fenster_bis) = if gesamt == 0 {
                        (0, true, 0)
                    } else {
                        grenzen(gesamt)?
                    };
                    let seiten = if gesamt == 0 {
                        Vec::new()
                    } else {
                        (von..=fenster_bis)
                            .filter_map(|s| {
                                let raw = bereinige_text(&doc.extract_text(&[s]).ok()?);
                                let text = raw.trim();
                                (!text.is_empty()).then(|| SeitenText {
                                    seite: s,
                                    text: text.to_string(),
                                })
                            })
                            .collect()
                    };
                    let kopf = Kopf {
                        titel: titel_von(&f.quelle),
                        stempel: stempel(&f.pfad).unwrap_or_default(),
                        seiten: gesamt,
                        quelle: f.quelle,
                        labels: Vec::new(),
                    };
                    Ok(Some((kopf, ziel_bis, bis_begrenzt, fenster_bis, seiten)))
                })?
            else {
                return Ok(None);
            };
            (kopf, ziel_bis, bis_begrenzt, fenster_bis, false, seiten)
        };

    let mut teil = Vec::new();
    let mut zeichen = 0usize;
    let mut wegen_zeichen_abgeschnitten = false;
    let mut naechste_seite = None;
    for s in roh_seiten {
        let laenge = s.text.chars().count();
        if !teil.is_empty() && zeichen.saturating_add(laenge) > max_zeichen {
            wegen_zeichen_abgeschnitten = true;
            naechste_seite = Some(s.seite);
            break;
        }
        if laenge > max_zeichen {
            wegen_zeichen_abgeschnitten = true;
        }
        zeichen += laenge.min(max_zeichen);
        teil.push(SeitenText {
            seite: s.seite,
            text: s.text.chars().take(max_zeichen).collect(),
        });
    }
    let abgeschnitten = fenster_bis < ziel_bis || wegen_zeichen_abgeschnitten;
    let weiter_ab_seite = if let Some(n) = naechste_seite {
        Some(n)
    } else if fenster_bis < ziel_bis {
        Some(fenster_bis + 1)
    } else {
        None
    };
    Ok(Some(SeitenAbruf {
        kopf,
        von,
        bis: ziel_bis,
        eskaliert: eskalation,
        abgeschnitten,
        weiter_ab_seite,
        bis_begrenzt,
        aus_cache,
        seiten: teil,
    }))
}

/// The head of the text file at `rel` (a search hit), to name its PDF.
pub fn kopf(vault: &Vault, rel: &str) -> Option<Kopf> {
    ist_textdatei(rel)
        .then(|| kopf_von(&vault.root().join(rel)))
        .flatten()
}

#[cfg(test)]
mod tests;

#[cfg(test)]
mod fastpath_tests {
    use super::*;

    #[test]
    fn bereich_lesen_cache_hit_works_and_blocks_lesen_false() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(&dir.path().join("v")).unwrap();
        vault.set_device("pc").unwrap();

        let uni = dir.path().join("uni");
        std::fs::create_dir_all(uni.join("Optik")).unwrap();
        std::fs::create_dir_all(uni.join("Privat")).unwrap();
        std::fs::write(uni.join("Optik/Skript.pdf"), b"%PDF-1.4\noptik").unwrap();
        std::fs::write(uni.join("Privat/Geheim.pdf"), b"%PDF-1.4\ngeheim").unwrap();
        let id = crate::dateien::einrichten(&vault, &uni).unwrap().id;

        ablegen(
            &vault,
            "Optik/Skript.pdf",
            &[
                SeitenText {
                    seite: 1,
                    text: "Seite eins".into(),
                },
                SeitenText {
                    seite: 2,
                    text: "Seite zwei".into(),
                },
            ],
        )
        .unwrap();
        ablegen(
            &vault,
            "Privat/Geheim.pdf",
            &[SeitenText {
                seite: 1,
                text: "Vertraulich".into(),
            }],
        )
        .unwrap();

        let abruf = bereich_lesen(&vault, "Optik/Skript.pdf", 1, 2, false)
            .unwrap()
            .unwrap();
        assert!(abruf.aus_cache);
        assert_eq!(abruf.seiten.len(), 2);
        assert_eq!(abruf.seiten[0].text, "Seite eins");

        // Switch `lesen: false` must block cached reads too.
        crate::dateien::schalter_setzen(
            &vault,
            id,
            "Privat",
            crate::dateien::Schalter::Lesen,
            false,
        )
        .unwrap();
        assert!(bereich_lesen(&vault, "Privat/Geheim.pdf", 1, 1, false)
            .unwrap()
            .is_none());
    }

    #[test]
    fn offen_fuer_single_pass_detects_stale_missing_and_cleans_orphans() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(&dir.path().join("v")).unwrap();
        let uni = dir.path().join("uni");
        std::fs::create_dir_all(uni.join("Optik")).unwrap();
        std::fs::write(uni.join("Optik/Aktuell.pdf"), b"%PDF-1.4\na").unwrap();
        std::fs::write(uni.join("Optik/Geaendert.pdf"), b"%PDF-1.4\nb").unwrap();
        std::fs::write(uni.join("Optik/Neu.pdf"), b"%PDF-1.4\nc").unwrap();
        std::fs::write(uni.join("Optik/Weg.pdf"), b"%PDF-1.4\nd").unwrap();
        pdf::ordner_hinzufuegen(&vault, &uni).unwrap();

        ablegen(&vault, "Optik/Aktuell.pdf", &[]).unwrap();
        ablegen(&vault, "Optik/Geaendert.pdf", &[]).unwrap();
        ablegen(&vault, "Optik/Weg.pdf", &[]).unwrap();

        // Mutate one file (size changes => stamp changes) and delete another.
        std::fs::write(uni.join("Optik/Geaendert.pdf"), b"%PDF-1.4\nb-neu-laenger").unwrap();
        std::fs::remove_file(uni.join("Optik/Weg.pdf")).unwrap();
        let weg_cache = datei(&vault, "Optik/Weg.pdf");
        assert!(weg_cache.is_file());

        let mut ergebnis = offen(&vault).unwrap();
        ergebnis.sort();
        assert_eq!(ergebnis, ["Optik/Geaendert.pdf", "Optik/Neu.pdf"]);
        assert!(
            !weg_cache.exists(),
            "orphaned cache file must be removed during single-pass cleanup"
        );
    }
}
