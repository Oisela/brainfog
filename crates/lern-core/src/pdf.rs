//! Finding the PDFs of this device: the one a past exam points to, and any a tutor shows.
//!
//! PDFs never enter the vault's git (`docs/FORMAT.md`, rule 9): the exam only holds a link such
//! as `alt.pdf#page=47`. The file itself lies in `quellen/dateien/` of this device or in folders
//! chosen per device, typically the local copy of Drive with its subfolders, kept in `.lern/`
//! because the paths mean nothing on another machine. See `docs/format/pdf-quellen.md`.

use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::atomic::write_atomic;
use crate::error::{io, Error, Result};
use crate::vault::{Vault, LOCAL_DIR};

const ORDNER_DATEI: &str = "pdf-ordner";

/// Larger files are refused: they travel through the app's memory as a whole.
pub const MAX_BYTES: u64 = 256 * 1024 * 1024;

/// What a link names: a file and optionally a page.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PdfVerweis {
    pub datei: String,
    /// 1-based, from `#page=<n>`.
    pub seite: Option<u32>,
}

/// Only a plain `.pdf` name counts. Links come from a file that syncs and may be written by a
/// model, so they must not be able to name a path; web links are no local file either.
pub(crate) fn einfacher_name(name: &str) -> bool {
    !name.contains(['/', '\\', ':', '\0'])
        && !name.chars().any(char::is_control)
        && name.len() > ".pdf".len()
        && name.to_lowercase().ends_with(".pdf")
}

/// Reads `alt.pdf#page=47`. `None` for anything that is not a local PDF, such as a web link.
pub fn verweis(link: &str) -> Option<PdfVerweis> {
    let (datei, anker) = match link.trim().split_once('#') {
        Some((d, a)) => (d.trim(), a),
        None => (link.trim(), ""),
    };
    if !einfacher_name(datei) {
        return None;
    }
    let seite = anker_seite(anker);
    Some(PdfVerweis {
        datei: datei.to_string(),
        seite,
    })
}

/// The page number from a `#page=N` fragment anchor.
pub(crate) fn anker_seite(anker: &str) -> Option<u32> {
    anker
        .split('&')
        .find_map(|teil| teil.strip_prefix("page="))
        .and_then(|n| n.trim().parse::<u32>().ok())
        .filter(|n| *n > 0)
}

/// The folders chosen on this device, in the order they were added. One per line in
/// `.lern/pdf-ordner`; a file from before holds just one. Empty lines and lines starting with
/// `#` are no folder: the file is also edited by hand.
pub fn ordner(vault: &Vault) -> Result<Vec<PathBuf>> {
    let home = home();
    zeilen(vault)?
        .iter()
        .filter_map(|l| ordner_zeile(l, home.as_deref()).transpose())
        .collect()
}

/// `HOME`, on Windows `USERPROFILE` (where `HOME` is usually not set).
fn home() -> Option<std::ffi::OsString> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .filter(|h| !h.is_empty())
}

fn ordner_zeile(zeile: &str, home: Option<&std::ffi::OsStr>) -> Result<Option<PathBuf>> {
    let l = zeile.trim();
    if l.is_empty() || l.starts_with('#') {
        return Ok(None);
    }
    // A line written by hand often starts with `~/`; the app itself writes whole paths. Kept as
    // `~/…` it would be a folder named `~` below the working directory, silently empty.
    match (l.strip_prefix("~/"), home) {
        (Some(rest), Some(home)) => Ok(Some(PathBuf::from(home).join(rest))),
        (Some(_), None) => Err(Error::Rejected(format!(
            "Der PDF-Ordner „{l}“ in .lern/{ORDNER_DATEI} beginnt mit ~/, aber weder HOME noch USERPROFILE ist gesetzt. Trag den ganzen Pfad ein."
        ))),
        (None, _) => Ok(Some(PathBuf::from(l))),
    }
}

fn zeilen(vault: &Vault) -> Result<Vec<String>> {
    let path = vault.root().join(LOCAL_DIR).join(ORDNER_DATEI);
    match std::fs::read_to_string(&path) {
        Ok(s) => Ok(s.lines().map(str::to_string).collect()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(e) => Err(io(&path)(e)),
    }
}

/// Writes the lines back as they were, so comments written by hand survive the app.
fn zeilen_schreiben(vault: &Vault, zeilen: &[String]) -> Result<()> {
    let path = vault.root().join(LOCAL_DIR).join(ORDNER_DATEI);
    let text: String = zeilen.iter().map(|z| format!("{z}\n")).collect();
    write_atomic(&path, text.as_bytes())
}

/// Adds a folder of this device (a second choice adds, it never replaces the first). A folder
/// in the vault is refused: its files would be read twice, and the vault is no PDF store.
pub fn ordner_hinzufuegen(vault: &Vault, neu: &Path) -> Result<()> {
    let echt = neu
        .canonicalize()
        .ok()
        .filter(|p| p.is_dir())
        .ok_or_else(|| Error::InvalidObject(format!("{} is not a folder", neu.display())))?;
    if vault
        .root()
        .canonicalize()
        .is_ok_and(|v| echt.starts_with(v))
    {
        return Err(Error::Rejected(
            "Dieser Ordner liegt im Vault; PDFs dort gehören nach quellen/dateien/.".into(),
        ));
    }
    let mut liste = zeilen(vault)?;
    if !ordner(vault)?
        .iter()
        .any(|o| o.canonicalize().is_ok_and(|o| o == echt))
    {
        liste.push(neu.display().to_string());
    }
    zeilen_schreiben(vault, &liste)
}

/// Forgets a folder; one that was never chosen is no error.
pub fn ordner_entfernen(vault: &Vault, weg: &Path) -> Result<()> {
    let mut liste = zeilen(vault)?;
    let home = home();
    let ziel = weg.canonicalize().unwrap_or_else(|_| weg.to_path_buf());
    // A line that cannot be read is kept: it is not the folder to forget.
    liste.retain(|z| {
        ordner_zeile(z, home.as_deref())
            .ok()
            .flatten()
            .is_none_or(|p| p.canonicalize().unwrap_or(p) != ziel)
    });
    zeilen_schreiben(vault, &liste)
}

/// Where [`finde`] looks, in this order: `quellen/dateien/` of the vault, then the chosen
/// folders. The one place that knows it.
pub fn orte(vault: &Vault) -> Result<Vec<PathBuf>> {
    let mut orte = vec![vault.path("quellen").join("dateien")];
    orte.extend(alle_ordner(vault)?);
    Ok(orte)
}

/// The chosen folders, then the Datei-Vaults of this device (0.5): the vaults took over the PDF
/// folders, the old list still counts so nothing chosen before is lost. A folder in both is
/// walked once, see [`bestand`].
pub fn alle_ordner(vault: &Vault) -> Result<Vec<PathBuf>> {
    let mut out = ordner(vault)?;
    out.extend(
        crate::dateien::vaults(vault)?
            .into_iter()
            .filter_map(|d| d.pfad.map(PathBuf::from)),
    );
    Ok(out)
}

/// Shortens a local path for messages that may reach a model: vault-relative if inside the vault,
/// `~` if it is the home folder itself, otherwise only its basename (or `"Ordner"`).
pub(crate) fn pfad_anzeige(vault: Option<&Vault>, pfad: &Path) -> String {
    pfad_anzeige_mit_home(vault, pfad, home().as_deref().map(Path::new))
}

fn pfad_anzeige_mit_home(vault: Option<&Vault>, pfad: &Path, home: Option<&Path>) -> String {
    if let Some(v) = vault {
        if let Ok(rel) = pfad.strip_prefix(v.root()) {
            let s = rel.to_string_lossy().replace('\\', "/");
            if !s.is_empty() {
                return s;
            }
        }
    }
    if ist_home_pfad(pfad, home) {
        return "~".into();
    }
    pfad.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .filter(|n| !n.is_empty())
        .unwrap_or_else(|| "Ordner".into())
}

fn ist_home_pfad(pfad: &Path, home: Option<&Path>) -> bool {
    if let Some(h) = home {
        if pfad == h {
            return true;
        }
        if let (Ok(a), Ok(b)) = (pfad.canonicalize(), h.canonicalize()) {
            if a == b {
                return true;
            }
        }
    }
    if pfad
        .parent()
        .is_some_and(|p| p == Path::new("/home") || p == Path::new("/Users"))
        && pfad.file_name().is_some()
    {
        return true;
    }
    let s = pfad.to_string_lossy();
    let norm = s.trim_end_matches(['/', '\\']);
    let bytes = norm.as_bytes();
    if bytes.len() > 9
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && matches!(bytes[2], b'/' | b'\\')
    {
        let rest = &norm[3..];
        if let Some(after) = rest
            .strip_prefix("Users/")
            .or_else(|| rest.strip_prefix("Users\\"))
            .or_else(|| rest.strip_prefix("users/"))
            .or_else(|| rest.strip_prefix("users\\"))
        {
            return !after.is_empty() && !after.contains(['/', '\\']);
        }
    }
    false
}

/// For a message when a PDF is not found: where it was looked for, and what the tutor should do
/// instead of letting the learner wait (PDF-ORDNER-MEHRERE).
pub fn nicht_gefunden_hinweis(vault: &Vault) -> String {
    let orte = orte(vault)
        .unwrap_or_default()
        .iter()
        .map(|o| pfad_anzeige(Some(vault), o))
        .collect::<Vec<_>>()
        .join(", ");
    format!(
        "Durchsucht: {orte}. Liegt die Datei woanders oder ist der Abgleich noch nicht durch? Bitte den Nutzer um einen Screenshot oder darum, sie in einen dieser Ordner zu legen."
    )
}

/// How a PDF is named for `zeige_pdf` and the app: its path below the folder it lies in, with
/// `/` (`Optik/Skript.pdf`), or just its name. Never a way out of the folder.
pub fn gueltige_quelle(quelle: &str) -> bool {
    let klein = quelle.to_lowercase();
    klein.ends_with(".pdf")
        && !klein.ends_with(".original.pdf")
        && !quelle.contains(['\\', ':', '\0'])
        && !quelle.chars().any(char::is_control)
        && quelle
            .split('/')
            .all(|t| !t.is_empty() && !t.starts_with('.'))
}

/// The file name of a quelle, the part an exam's link names.
pub fn name_von(quelle: &str) -> &str {
    quelle.rsplit('/').next().unwrap_or(quelle)
}

/// A drive folder of a whole studies is a few thousand entries; this many is a wrong choice
/// (the home folder) and is cut off instead of walked for minutes.
const MAX_EINTRAEGE: usize = 50_000;
const MAX_TIEFE: usize = 12;

/// One PDF of the folders.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Fund {
    pub quelle: String,
    pub pfad: PathBuf,
}

/// Every PDF in [`orte`], walked once per call. Hidden entries and symbolic links are left out
/// (no loops, nothing outside the folders); a file reached through two chosen folders counts
/// once, under the first, and of two files with the same quelle in two places the first one
/// counts.
pub fn bestand(vault: &Vault) -> Result<Vec<Fund>> {
    Ok(bestand_mit_verdeckten(vault)?.0)
}

/// [`bestand`], and beside it the files hidden behind a quelle an earlier place already has.
/// One walk serves [`fund_in`] and [`doppelt_in`] together.
pub fn bestand_mit_verdeckten(vault: &Vault) -> Result<(Vec<Fund>, Vec<Fund>)> {
    let (out, verdeckt, _) = bestand_mit_limit(vault, MAX_EINTRAEGE)?;
    Ok((out, verdeckt))
}

/// Like [`bestand`], also reporting whether any location hit [`MAX_EINTRAEGE`] so callers know
/// the list is incomplete.
pub(crate) fn bestand_vollstaendig(vault: &Vault) -> Result<(Vec<Fund>, bool)> {
    let (out, _, abgeschnitten) = bestand_mit_limit(vault, MAX_EINTRAEGE)?;
    Ok((out, abgeschnitten))
}

pub(crate) fn bestand_mit_limit(
    vault: &Vault,
    max_eintraege: usize,
) -> Result<(Vec<Fund>, Vec<Fund>, bool)> {
    let vault_echt = vault.root().canonicalize().ok();
    let mut out = Vec::new();
    let mut verdeckt = Vec::new();
    let mut gesehen = std::collections::HashSet::new();
    let mut quellen = std::collections::HashSet::new();
    let mut abgeschnitten = false;
    let darf = crate::dateien::tutor_darf_aufgeloest(vault)?;
    for ort in orte(vault)? {
        let mut hier = Vec::new();
        // Each location gets its own budget so one oversized folder cannot hide later ones.
        let mut eintraege = 0;
        let mut ort_abgeschnitten = false;
        lauf(
            &ort,
            &ort,
            0,
            vault_echt.as_deref(),
            max_eintraege,
            &mut eintraege,
            &mut ort_abgeschnitten,
            &mut hier,
        );
        abgeschnitten |= ort_abgeschnitten;
        for f in hier {
            // The first place wins: a quelle another place already has is not reachable by that
            // name, and two files must not take turns under one name (their text would be read
            // again on every run).
            // Resolved once for both checks below, there are thousands of files (card 3019).
            let echt = crate::dateien::normalisiere_pfad(&f.pfad);
            // A folder kept from the tutor is not there at all, so neither index nor MCP see it.
            if !darf(&echt) {
                continue;
            }
            if quellen.contains(&f.quelle) {
                if !gesehen.contains(&echt) {
                    verdeckt.push(f);
                }
            } else if gesehen.insert(echt) {
                quellen.insert(f.quelle.clone());
                out.push(f);
            }
        }
    }
    Ok((out, verdeckt, abgeschnitten))
}

/// When the quelle exists in more than one place: every file of that name, the one that is
/// opened first. Empty when it is unique or not found. Lets a message name both.
pub fn doppelt(vault: &Vault, quelle: &str) -> Result<Vec<PathBuf>> {
    let (funde, verdeckt) = bestand_mit_verdeckten(vault)?;
    Ok(fund_in(vault, quelle, &funde)?
        .map(|g| doppelt_in(&g, &verdeckt))
        .unwrap_or_default())
}

/// [`doppelt`] for the file [`fund_in`] found, with the hidden files of the same walk.
pub fn doppelt_in(gewinner: &Fund, verdeckt: &[Fund]) -> Vec<PathBuf> {
    let mut pfade: Vec<PathBuf> = verdeckt
        .iter()
        .filter(|f| f.quelle == gewinner.quelle)
        .map(|f| f.pfad.clone())
        .collect();
    if !pfade.is_empty() {
        pfade.insert(0, gewinner.pfad.clone());
    }
    pfade
}

#[allow(clippy::too_many_arguments)]
fn lauf(
    basis: &Path,
    dir: &Path,
    tiefe: usize,
    vault: Option<&Path>,
    max_eintraege: usize,
    eintraege: &mut usize,
    abgeschnitten: &mut bool,
    out: &mut Vec<Fund>,
) {
    // A missing or unreadable folder just has no PDFs to offer.
    let Ok(liste) = std::fs::read_dir(dir) else {
        return;
    };
    for e in liste.flatten() {
        *eintraege += 1;
        if *eintraege > max_eintraege {
            *abgeschnitten = true;
            return;
        }
        if e.file_name().to_string_lossy().starts_with('.') {
            continue;
        }
        // `file_type` does not follow symbolic links.
        let Ok(art) = e.file_type() else { continue };
        let pfad = e.path();
        if art.is_dir() && tiefe < MAX_TIEFE {
            // A chosen folder around the vault: the vault's own PDFs come from quellen/dateien.
            if vault.is_none_or(|v| pfad.canonicalize().ok().as_deref() != Some(v)) {
                lauf(
                    basis,
                    &pfad,
                    tiefe + 1,
                    vault,
                    max_eintraege,
                    eintraege,
                    abgeschnitten,
                    out,
                );
            }
        } else if art.is_file() {
            let Ok(rel) = pfad.strip_prefix(basis) else {
                continue;
            };
            let quelle = rel
                .components()
                .map(|c| c.as_os_str().to_string_lossy().into_owned())
                .collect::<Vec<_>>()
                .join("/");
            if gueltige_quelle(&quelle) {
                out.push(Fund { quelle, pfad });
            }
        }
    }
}

/// The file of a quelle on this device. A path (`Optik/Skript.pdf`) must match exactly; a plain
/// name is looked for in `quellen/dateien/` first (where an exam's link points), then in all
/// folders below. Two different files of that name are an error, never a silent guess.
pub fn finde(vault: &Vault, quelle: &str) -> Result<Option<PathBuf>> {
    Ok(fund(vault, quelle)?.map(|f| f.pfad))
}

/// Like [`finde`], with the full quelle the file is known by (`Optik/Skript.pdf` for
/// `Skript.pdf`), as its text is kept in `pdftext`.
pub fn fund(vault: &Vault, quelle: &str) -> Result<Option<Fund>> {
    // Found in quellen/dateien/ or no quelle at all: no need to walk the folders.
    if let Some(f) = eigen(vault, quelle) {
        return Ok(f);
    }
    if quelle.contains('/') {
        if let Some(f) = direkt_in_ordnern(vault, quelle)? {
            return Ok(Some(f));
        }
    }
    fund_in(vault, quelle, &bestand(vault)?)
}

/// Checks each configured root directly in priority order (`O(K_roots)`) for an already-validated
/// relative `quelle` containing `/`, enforcing the same symlink, depth, containment and `lesen`
/// boundaries as [`bestand`].
fn direkt_in_ordnern(vault: &Vault, quelle: &str) -> Result<Option<Fund>> {
    if quelle.matches('/').count() > MAX_TIEFE {
        return Ok(None);
    }
    let vault_echt = vault.root().canonicalize().ok();
    let darf = crate::dateien::tutor_darf_aufgeloest(vault)?;
    for ort in alle_ordner(vault)? {
        let pfad = ort.join(quelle);
        if !std::fs::symlink_metadata(&pfad).is_ok_and(|m| m.is_file())
            || !ohne_symlink_ordner(&ort, quelle)
        {
            continue;
        }
        let (Ok(basis), Ok(echt)) = (ort.canonicalize(), pfad.canonicalize()) else {
            continue;
        };
        if !echt.starts_with(&basis) {
            continue;
        }
        if vault_echt.as_deref().is_some_and(|v| echt.starts_with(v)) {
            continue;
        }
        let norm = crate::dateien::normalisiere_pfad(&pfad);
        if !darf(&norm) {
            continue;
        }
        return Ok(Some(Fund {
            quelle: quelle.to_string(),
            pfad,
        }));
    }
    Ok(None)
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

/// `Some` when the answer needs no walk: the file in `quellen/dateien/`, or `None` for a name
/// that is no quelle.
fn eigen(vault: &Vault, quelle: &str) -> Option<Option<Fund>> {
    if !gueltige_quelle(quelle) {
        return Some(None);
    }
    let ordner = vault.path("quellen").join("dateien");
    let eigen = ordner.join(quelle);
    let ok = std::fs::symlink_metadata(&eigen).is_ok_and(|m| m.is_file())
        && ordner
            .canonicalize()
            .ok()
            .zip(eigen.canonicalize().ok())
            .is_some_and(|(basis, echt)| echt.starts_with(&basis));
    ok.then(|| {
        Some(Fund {
            quelle: quelle.to_string(),
            pfad: eigen,
        })
    })
}

/// [`fund`] in a [`bestand`] already walked.
pub fn fund_in(vault: &Vault, quelle: &str, funde: &[Fund]) -> Result<Option<Fund>> {
    if let Some(f) = eigen(vault, quelle) {
        return Ok(f);
    }
    if let Some(exakt) = funde.iter().find(|f| f.quelle == quelle) {
        return Ok(Some(exakt.clone()));
    }
    if quelle.contains('/') {
        return Ok(None);
    }
    let mut treffer: Vec<Fund> = funde
        .iter()
        .filter(|f| name_von(&f.quelle) == quelle)
        .cloned()
        .collect();
    match treffer.len() {
        0 => Ok(None),
        1 => Ok(treffer.pop()),
        _ => Err(Error::Rejected(format!(
            "„{quelle}“ gibt es mehrmals: {}. Nenne den ganzen Pfad.",
            treffer
                .iter()
                .map(|f| f.quelle.as_str())
                .collect::<Vec<_>>()
                .join(", ")
        ))),
    }
}

/// The quellen [`finde`] can find, sorted.
pub fn namen(vault: &Vault) -> Result<Vec<String>> {
    let mut namen: Vec<String> = bestand(vault)?.into_iter().map(|f| f.quelle).collect();
    namen.sort();
    namen.dedup();
    Ok(namen)
}

/// The bytes of a PDF found by [`finde`].
pub fn lies(vault: &Vault, datei: &str) -> Result<Vec<u8>> {
    let path = finde(vault, datei)?
        .ok_or_else(|| Error::InvalidObject(format!("no local PDF named {datei}")))?;
    let meta = std::fs::metadata(&path).map_err(io(&path))?;
    let groesse = meta.len();
    if groesse > MAX_BYTES {
        return Err(Error::InvalidObject(format!(
            "{datei} is too large to open ({} MB)",
            groesse / (1024 * 1024)
        )));
    }
    crate::datei_cache::lies_bytes(&path, &meta)
}

/// File modification time (Unix ms) and byte length of a PDF found by [`finde`], for cache validation.
pub fn meta(vault: &Vault, datei: &str) -> Result<(u64, u64)> {
    let path = finde(vault, datei)?
        .ok_or_else(|| Error::InvalidObject(format!("no local PDF named {datei}")))?;
    let m = std::fs::metadata(&path).map_err(io(&path))?;
    let mtime_ms = m
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_millis() as u64);
    Ok((mtime_ms, m.len()))
}

fn oeffne_lopdf(pfad: &Path) -> Result<(u64, std::path::PathBuf)> {
    let groesse = std::fs::metadata(pfad).map_err(io(pfad))?.len();
    if groesse > MAX_BYTES {
        return Err(Error::Rejected(format!(
            "Das PDF ist zu groß zum Prüfen ({} MB).",
            groesse / (1024 * 1024)
        )));
    }
    Ok((groesse, pfad.to_path_buf()))
}

/// Number of pages in a local PDF, parsed with `lopdf` on the large-stack PDF worker.
/// Zero pages (e.g. password-protected PDFs loaded silently by `lopdf`) count as unreadable so
/// callers fall back to `pdf.js`.
pub fn seitenanzahl(pfad: &Path) -> Result<u32> {
    let (_groesse, pfad) = oeffne_lopdf(pfad)?;
    crate::pdftext::mit_pdf_worker(move || {
        let doc = lopdf::Document::load(&pfad)
            .map_err(|e| Error::Rejected(format!("Das PDF konnte nicht gelesen werden: {e}")))?;
        let len = doc.get_pages().len();
        if len == 0 {
            return Err(Error::Rejected(
                "Das PDF enthält keine lesbaren Seiten.".into(),
            ));
        }
        u32::try_from(len).map_err(|_| Error::Rejected("Das PDF hat zu viele Seiten.".into()))
    })
}

/// Display aspect ratio (`height / width`) of 1-based page `seite`, respecting `/CropBox`,
/// `/MediaBox`, and `/Rotate` (including inherited values).
pub fn seitenformat(pfad: &Path, seite: u32) -> Result<f64> {
    let (_groesse, pfad) = oeffne_lopdf(pfad)?;
    crate::pdftext::mit_pdf_worker(move || {
        let doc = lopdf::Document::load(&pfad)
            .map_err(|e| Error::Rejected(format!("Das PDF konnte nicht gelesen werden: {e}")))?;
        let id = *doc
            .get_pages()
            .get(&seite)
            .ok_or_else(|| Error::Rejected(format!("Seite {seite} gibt es im PDF nicht.")))?;
        let [x0, y0, x1, y1] = crate::pdf_notizen::rahmen(&doc, id)
            .ok_or_else(|| Error::Rejected("Das PDF hat keine gültige Seitengröße.".into()))?;
        let (mut b, mut h) = ((x1 - x0) as f64, (y1 - y0) as f64);
        let mut knoten = doc.get_dictionary(id).ok();
        for _ in 0..32 {
            let Some(dict) = knoten else { break };
            if let Ok(rot) = dict
                .get_deref(b"Rotate", &doc)
                .and_then(lopdf::Object::as_i64)
            {
                if rot.rem_euclid(180) == 90 {
                    std::mem::swap(&mut b, &mut h);
                }
                break;
            }
            knoten = dict
                .get_deref(b"Parent", &doc)
                .ok()
                .and_then(|o| o.as_dict().ok());
        }
        if !(b.is_finite() && h.is_finite() && b > 0.0 && h > 0.0) {
            return Err(Error::Rejected(
                "Das PDF hat keine gültige Seitengröße.".into(),
            ));
        }
        Ok(h / b)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(&dir.path().join("v")).unwrap();
        (dir, vault)
    }

    #[test]
    fn a_link_names_a_file_and_a_page() {
        let v = verweis("e4-altpruefungen.pdf#page=48").unwrap();
        assert_eq!(v.datei, "e4-altpruefungen.pdf");
        assert_eq!(v.seite, Some(48));
        assert_eq!(verweis(" alt.PDF ").unwrap().seite, None);
        assert_eq!(verweis("alt.pdf#zoom=2&page=3").unwrap().seite, Some(3));
        assert_eq!(verweis("alt.pdf#page=0").unwrap().seite, None);
        assert_eq!(verweis("alt.pdf#page=x").unwrap().seite, None);
    }

    #[test]
    fn only_a_plain_pdf_name_is_a_local_file() {
        for boese in [
            "https://drive.google.com/file/d/1x/view",
            "../../aussen.pdf",
            "..\\aussen.pdf",
            "C:\\aussen.pdf",
            "C:aussen.pdf",
            "/etc/x.pdf",
            "tool.exe",
            ".pdf",
            "",
            "a\u{7}.pdf",
        ] {
            assert_eq!(verweis(boese), None, "{boese}");
        }
    }

    #[test]
    fn the_vault_folder_comes_first_then_the_chosen_one() {
        let (dir, vault) = fixture();
        assert_eq!(finde(&vault, "alt.pdf").unwrap(), None);
        assert!(lies(&vault, "alt.pdf").is_err());

        let drive = dir.path().join("drive");
        std::fs::create_dir_all(&drive).unwrap();
        std::fs::write(drive.join("alt.pdf"), "aus drive").unwrap();
        ordner_hinzufuegen(&vault, &drive).unwrap();
        assert_eq!(ordner(&vault).unwrap(), std::slice::from_ref(&drive));
        assert_eq!(lies(&vault, "alt.pdf").unwrap(), b"aus drive");

        let dateien = vault.path("quellen/dateien");
        std::fs::create_dir_all(&dateien).unwrap();
        std::fs::write(dateien.join("alt.pdf"), "im vault").unwrap();
        assert_eq!(lies(&vault, "alt.pdf").unwrap(), b"im vault");
        std::fs::write(dateien.join("notiz.txt"), "x").unwrap();
        assert_eq!(namen(&vault).unwrap(), ["alt.pdf"]);
    }

    #[test]
    fn a_datei_vault_is_a_pdf_folder_too() {
        let (dir, vault) = fixture();
        vault.set_device("pc").unwrap();
        let uni = dir.path().join("uni");
        std::fs::create_dir_all(uni.join("T3")).unwrap();
        std::fs::write(uni.join("T3/blatt.pdf"), "aus dem vault").unwrap();
        crate::dateien::einrichten(&vault, &uni).unwrap();
        assert!(
            ordner(&vault).unwrap().is_empty(),
            "the old list stays as it is"
        );
        // The vault keeps its folder canonical; on Windows the temp folder is a 8.3 short path.
        assert_eq!(alle_ordner(&vault).unwrap(), [uni.canonicalize().unwrap()]);
        assert_eq!(lies(&vault, "blatt.pdf").unwrap(), b"aus dem vault");
        ordner_hinzufuegen(&vault, &uni).unwrap();
        assert_eq!(
            bestand(&vault).unwrap().len(),
            1,
            "a folder in both counts once"
        );
    }

    #[test]
    fn a_folder_the_tutor_may_not_read_has_no_pdfs() {
        let (dir, vault) = fixture();
        vault.set_device("pc").unwrap();
        let uni = dir.path().join("uni");
        std::fs::create_dir_all(uni.join("Privat/Alt")).unwrap();
        std::fs::create_dir_all(uni.join("T3")).unwrap();
        std::fs::write(uni.join("Privat/Alt/geheim.pdf"), "x").unwrap();
        std::fs::write(uni.join("T3/blatt.pdf"), "y").unwrap();
        let id = crate::dateien::einrichten(&vault, &uni).unwrap().id;
        crate::dateien::schalter_setzen(
            &vault,
            id,
            "Privat",
            crate::dateien::Schalter::Lesen,
            false,
        )
        .unwrap();
        // Through the old folder list too: the switch belongs to the place, not the way there.
        ordner_hinzufuegen(&vault, &uni).unwrap();
        assert_eq!(namen(&vault).unwrap(), ["T3/blatt.pdf"]);
        assert_eq!(finde(&vault, "geheim.pdf").unwrap(), None);
    }

    /// Card 3019: each PDF was resolved on disk a second time for the switch `lesen`.
    #[test]
    fn a_walk_resolves_each_pdf_once() {
        use crate::dateien::AUFGELOEST;
        let (dir, vault) = fixture();
        vault.set_device("pc").unwrap();
        let uni = dir.path().join("uni");
        std::fs::create_dir_all(&uni).unwrap();
        crate::dateien::einrichten(&vault, &uni).unwrap();
        let aufgeloest = || {
            let vorher = AUFGELOEST.get();
            bestand(&vault).unwrap();
            AUFGELOEST.get() - vorher
        };
        let leer = aufgeloest();
        for i in 0..20 {
            std::fs::write(uni.join(format!("{i}.pdf")), "x").unwrap();
        }
        assert_eq!(aufgeloest() - leer, 20);
    }

    #[test]
    fn of_one_quelle_in_two_places_the_first_place_counts() {
        let (dir, vault) = fixture();
        let dateien = vault.path("quellen/dateien");
        let drive = dir.path().join("drive");
        std::fs::create_dir_all(&dateien).unwrap();
        std::fs::create_dir_all(&drive).unwrap();
        std::fs::write(dateien.join("alt.pdf"), "im vault").unwrap();
        std::fs::write(drive.join("alt.pdf"), "aus drive").unwrap();
        ordner_hinzufuegen(&vault, &drive).unwrap();
        let b = bestand(&vault).unwrap();
        assert_eq!(b.len(), 1);
        assert_eq!(b[0].pfad, dateien.join("alt.pdf"));
        assert_eq!(
            b[0].pfad,
            finde(&vault, "alt.pdf").unwrap().unwrap(),
            "the same file both ways"
        );
    }

    #[test]
    fn a_file_outside_the_two_folders_cannot_be_reached() {
        let (dir, vault) = fixture();
        std::fs::write(dir.path().join("aussen.pdf"), "x").unwrap();
        assert_eq!(finde(&vault, "../../aussen.pdf").unwrap(), None);
        assert!(lies(&vault, "../../aussen.pdf").is_err());
    }

    #[test]
    fn folders_are_added_never_replaced_and_can_be_forgotten() {
        let (dir, vault) = fixture();
        assert!(ordner_hinzufuegen(&vault, &dir.path().join("fehlt")).is_err());
        assert!(
            ordner_hinzufuegen(&vault, vault.root()).is_err(),
            "not the vault"
        );
        let (a, b) = (dir.path().join("a"), dir.path().join("b"));
        std::fs::create_dir_all(&a).unwrap();
        std::fs::create_dir_all(&b).unwrap();
        ordner_hinzufuegen(&vault, &a).unwrap();
        ordner_hinzufuegen(&vault, &b).unwrap();
        ordner_hinzufuegen(&vault, &a).unwrap();
        assert_eq!(ordner(&vault).unwrap(), [a.clone(), b.clone()]);
        ordner_entfernen(&vault, &a).unwrap();
        ordner_entfernen(&vault, &a).unwrap();
        assert_eq!(ordner(&vault).unwrap(), [b]);
    }

    #[test]
    fn a_subfolder_pdf_is_found_by_path_and_by_a_unique_name() {
        let (dir, vault) = fixture();
        let uni = dir.path().join("uni");
        std::fs::create_dir_all(uni.join("Optik/Blaetter")).unwrap();
        std::fs::create_dir_all(uni.join(".versteckt")).unwrap();
        std::fs::write(uni.join("Optik/Skript.pdf"), "skript").unwrap();
        std::fs::write(uni.join("Optik/Blaetter/Blatt1.pdf"), "b1").unwrap();
        std::fs::write(uni.join(".versteckt/x.pdf"), "x").unwrap();
        ordner_hinzufuegen(&vault, &uni).unwrap();
        assert_eq!(
            namen(&vault).unwrap(),
            ["Optik/Blaetter/Blatt1.pdf", "Optik/Skript.pdf"]
        );
        assert_eq!(lies(&vault, "Optik/Skript.pdf").unwrap(), b"skript");
        assert_eq!(lies(&vault, "Blatt1.pdf").unwrap(), b"b1");
        assert_eq!(
            finde(&vault, "Optik/Blatt1.pdf").unwrap(),
            None,
            "a path must match"
        );
        for boese in [
            "../uni/Optik/Skript.pdf",
            "Optik/../Optik/Skript.pdf",
            ".versteckt/x.pdf",
            "/etc/x.pdf",
        ] {
            assert_eq!(finde(&vault, boese).unwrap(), None, "{boese}");
        }

        // The same name in two places: refused, the path decides.
        std::fs::create_dir_all(uni.join("Mechanik")).unwrap();
        std::fs::write(uni.join("Mechanik/Blatt1.pdf"), "m1").unwrap();
        let e = finde(&vault, "Blatt1.pdf").unwrap_err().to_string();
        assert!(
            e.contains("Mechanik/Blatt1.pdf") && e.contains("Optik/Blaetter/Blatt1.pdf"),
            "{e}"
        );
        assert_eq!(lies(&vault, "Mechanik/Blatt1.pdf").unwrap(), b"m1");

        // A second folder inside the first adds no second copy of its files.
        ordner_hinzufuegen(&vault, &uni.join("Optik")).unwrap();
        assert_eq!(namen(&vault).unwrap().len(), 3);
        assert_eq!(lies(&vault, "Skript.pdf").unwrap(), b"skript");
    }

    #[test]
    fn the_folder_stays_on_the_device() {
        let (dir, vault) = fixture();
        std::fs::create_dir_all(dir.path().join("d")).unwrap();
        ordner_hinzufuegen(&vault, &dir.path().join("d")).unwrap();
        let ignore = std::fs::read_to_string(vault.root().join(".gitignore")).unwrap();
        assert!(ignore.contains(".lern/"));
        assert!(vault.root().join(".lern/pdf-ordner").is_file());
    }

    #[test]
    fn several_folders_one_per_line_comments_and_empty_lines_do_not_count() {
        let (dir, vault) = fixture();
        let (uni, chrome) = (dir.path().join("uni"), dir.path().join("chrome"));
        std::fs::create_dir_all(&uni).unwrap();
        std::fs::create_dir_all(&chrome).unwrap();
        std::fs::write(chrome.join("paper.pdf"), "paper").unwrap();
        let datei = vault.root().join(".lern/pdf-ordner");
        std::fs::create_dir_all(datei.parent().unwrap()).unwrap();
        std::fs::write(
            &datei,
            format!(
                "# Drive\n{}\n\n  # Browser\n{}\n",
                uni.display(),
                chrome.display()
            ),
        )
        .unwrap();
        assert_eq!(ordner(&vault).unwrap(), [uni.clone(), chrome.clone()]);
        assert_eq!(lies(&vault, "paper.pdf").unwrap(), b"paper");

        // Adding and removing in the app keeps what was written by hand.
        let drei = dir.path().join("drei");
        std::fs::create_dir_all(&drei).unwrap();
        ordner_hinzufuegen(&vault, &drei).unwrap();
        ordner_entfernen(&vault, &uni).unwrap();
        let text = std::fs::read_to_string(&datei).unwrap();
        assert!(
            text.contains("# Drive") && text.contains("# Browser"),
            "{text}"
        );
        assert_eq!(ordner(&vault).unwrap(), [chrome, drei]);
    }

    #[test]
    fn of_one_name_in_two_folders_the_first_wins_and_both_are_named() {
        let (dir, vault) = fixture();
        let (a, b) = (dir.path().join("a"), dir.path().join("b"));
        std::fs::create_dir_all(&a).unwrap();
        std::fs::create_dir_all(&b).unwrap();
        std::fs::write(a.join("x.pdf"), "aus a").unwrap();
        std::fs::write(b.join("x.pdf"), "aus b").unwrap();
        std::fs::write(b.join("y.pdf"), "y").unwrap();
        ordner_hinzufuegen(&vault, &a).unwrap();
        ordner_hinzufuegen(&vault, &b).unwrap();
        assert_eq!(lies(&vault, "x.pdf").unwrap(), b"aus a");
        assert_eq!(
            doppelt(&vault, "x.pdf").unwrap(),
            [a.join("x.pdf"), b.join("x.pdf")]
        );
        assert!(doppelt(&vault, "y.pdf").unwrap().is_empty());
        assert!(doppelt(&vault, "fehlt.pdf").unwrap().is_empty());
    }

    #[test]
    fn a_line_written_by_hand_may_start_at_home() {
        let home = std::ffi::OsStr::new("/home/x");
        assert_eq!(
            ordner_zeile("  ~/GoogleDrive/Aus Chrome gespeichert ", Some(home)).unwrap(),
            Some(PathBuf::from(home).join("GoogleDrive/Aus Chrome gespeichert"))
        );
        assert_eq!(
            ordner_zeile("/a/~/b", None).unwrap(),
            Some(PathBuf::from("/a/~/b"))
        );
        assert_eq!(ordner_zeile(" # x", None).unwrap(), None);
    }

    #[test]
    fn without_a_home_a_line_at_home_is_an_error_not_a_wrong_path() {
        let e = ordner_zeile("~/Drive", None).unwrap_err().to_string();
        assert!(e.contains("~/Drive") && e.contains("USERPROFILE"), "{e}");
    }

    #[test]
    fn a_missing_pdf_names_the_folders_searched() {
        let (dir, vault) = fixture();
        let uni = dir.path().join("uni");
        std::fs::create_dir_all(&uni).unwrap();
        ordner_hinzufuegen(&vault, &uni).unwrap();
        let e = nicht_gefunden_hinweis(&vault);
        assert!(e.contains("quellen/dateien") && e.contains("uni"), "{e}");
        assert!(!e.contains(&dir.path().display().to_string()), "{e}");
        assert!(e.contains("Screenshot"), "{e}");
    }

    #[test]
    fn home_folder_as_pdf_folder_does_not_leak_account_name() {
        let (dir, vault) = fixture();
        let fake_home = dir.path().join("geheimkonto");
        std::fs::create_dir_all(&fake_home).unwrap();
        assert_eq!(
            pfad_anzeige_mit_home(Some(&vault), &fake_home, Some(&fake_home)),
            "~"
        );
        assert_eq!(
            pfad_anzeige_mit_home(Some(&vault), Path::new("/home/geheimkonto"), None),
            "~"
        );
        assert_eq!(
            pfad_anzeige_mit_home(Some(&vault), Path::new("C:\\Users\\geheimkonto"), None),
            "~"
        );

        let datei = vault.root().join(".lern/pdf-ordner");
        std::fs::create_dir_all(datei.parent().unwrap()).unwrap();
        std::fs::write(&datei, "/home/geheimkonto\n").unwrap();
        let hinweis = nicht_gefunden_hinweis(&vault);
        assert!(hinweis.contains("~"), "{hinweis}");
        assert!(!hinweis.contains("geheimkonto"), "{hinweis}");
    }

    #[test]
    fn original_backup_pdfs_are_never_listed_or_resolved_as_sources() {
        let (dir, vault) = fixture();
        let uni = dir.path().join("uni");
        std::fs::create_dir_all(&uni).unwrap();
        std::fs::create_dir_all(vault.path("quellen/dateien")).unwrap();
        std::fs::write(uni.join("Skript.pdf"), "skript").unwrap();
        std::fs::write(uni.join("Skript.original.pdf"), "original").unwrap();
        std::fs::write(vault.path("quellen/dateien/Klausur.original.pdf"), "geheim").unwrap();
        ordner_hinzufuegen(&vault, &uni).unwrap();

        assert_eq!(namen(&vault).unwrap(), ["Skript.pdf"]);
        assert_eq!(finde(&vault, "Skript.original.pdf").unwrap(), None);
        assert_eq!(finde(&vault, "Klausur.original.pdf").unwrap(), None);
        assert!(lies(&vault, "Skript.original.pdf").is_err());
        assert!(lies(&vault, "Klausur.original.pdf").is_err());
    }

    #[test]
    fn a_root_pdf_is_resolved_even_when_a_subfolder_has_the_same_name() {
        let (dir, vault) = fixture();
        let uni = dir.path().join("uni");
        std::fs::create_dir_all(uni.join("Optik")).unwrap();
        std::fs::write(uni.join("Skript.pdf"), "root").unwrap();
        std::fs::write(uni.join("Optik/Skript.pdf"), "sub").unwrap();
        ordner_hinzufuegen(&vault, &uni).unwrap();

        // Both exact relative paths resolve cleanly (root has no `/`, so its full path is the name).
        assert_eq!(lies(&vault, "Skript.pdf").unwrap(), b"root");
        assert_eq!(lies(&vault, "Optik/Skript.pdf").unwrap(), b"sub");

        // Background PDF text sync can index both without repeating the ambiguity error.
        let offen = crate::pdftext::offen(&vault).unwrap();
        assert_eq!(offen.len(), 2);
        for quelle in &offen {
            crate::pdftext::ablegen(&vault, quelle, &[]).unwrap();
        }
        assert!(crate::pdftext::offen(&vault).unwrap().is_empty());

        // Two subfolders with the same file name and no root file still require the full path.
        std::fs::create_dir_all(uni.join("Mechanik")).unwrap();
        std::fs::write(uni.join("Optik/Blatt.pdf"), "o").unwrap();
        std::fs::write(uni.join("Mechanik/Blatt.pdf"), "m").unwrap();
        let err = finde(&vault, "Blatt.pdf").unwrap_err().to_string();
        assert!(err.contains("gibt es mehrmals"), "{err}");
    }

    #[test]
    fn entry_limit_is_per_location_and_reports_truncation() {
        let (dir, vault) = fixture();
        let gross = dir.path().join("gross");
        let klein = dir.path().join("klein");
        std::fs::create_dir_all(&gross).unwrap();
        std::fs::create_dir_all(&klein).unwrap();
        for i in 0..6 {
            std::fs::write(gross.join(format!("f{i}.txt")), "x").unwrap();
        }
        std::fs::write(klein.join("ziel.pdf"), "pdf").unwrap();
        ordner_hinzufuegen(&vault, &gross).unwrap();
        ordner_hinzufuegen(&vault, &klein).unwrap();

        let (funde, _, abgeschnitten) = bestand_mit_limit(&vault, 3).unwrap();
        assert!(abgeschnitten, "oversized first folder must flag truncation");
        assert!(
            funde.iter().any(|f| f.quelle == "ziel.pdf"),
            "later location must not be cut off by earlier folder's entry count: {funde:?}"
        );

        let (alle, _, abgeschnitten_alle) = bestand_mit_limit(&vault, 20).unwrap();
        assert!(!abgeschnitten_alle);
        assert!(alle.iter().any(|f| f.quelle == "ziel.pdf"));
    }

    #[test]
    fn meta_returns_mtime_and_size() {
        let (dir, vault) = fixture();
        let ordner = dir.path().join("skripten");
        std::fs::create_dir_all(&ordner).unwrap();
        let pfad = ordner.join("kap1.pdf");
        std::fs::write(&pfad, b"%PDF-1.4\n12345").unwrap();
        ordner_hinzufuegen(&vault, &ordner).unwrap();

        let (mtime1, len1) = meta(&vault, "kap1.pdf").unwrap();
        assert!(mtime1 > 0);
        assert_eq!(len1, 14);

        std::fs::write(&pfad, b"%PDF-1.4\n1234567890").unwrap();
        let (_mtime2, len2) = meta(&vault, "kap1.pdf").unwrap();
        assert_eq!(len2, 19);
    }

    #[test]
    fn seitenanzahl_counts_valid_pdf_pages_and_rejects_bad_files() {
        let dir = tempfile::tempdir().unwrap();
        let pdf_pfad = dir.path().join("skript.pdf");
        std::fs::write(&pdf_pfad, crate::testvault::pdf("Skript", 3)).unwrap();
        assert_eq!(seitenanzahl(&pdf_pfad).unwrap(), 3);

        let kaputt = dir.path().join("kaputt.pdf");
        std::fs::write(&kaputt, b"kein pdf").unwrap();
        assert!(seitenanzahl(&kaputt).is_err());

        let fehlt = dir.path().join("fehlt.pdf");
        assert!(seitenanzahl(&fehlt).is_err());

        // Zero-page PDFs (as lopdf yields for encrypted files) must return Err so callers fall back.
        use lopdf::dictionary;
        let mut leer_doc = lopdf::Document::with_version("1.5");
        let pages_id = leer_doc.add_object(dictionary! {
            "Type" => "Pages",
            "Kids" => vec![],
            "Count" => 0,
        });
        let catalog_id = leer_doc.add_object(dictionary! {
            "Type" => "Catalog",
            "Pages" => pages_id,
        });
        leer_doc.trailer.set("Root", catalog_id);
        let leer_pfad = dir.path().join("leer.pdf");
        leer_doc.save(&leer_pfad).unwrap();
        assert!(seitenanzahl(&leer_pfad).is_err());
    }

    #[test]
    fn seitenformat_respects_mediabox_cropbox_and_rotate() {
        let dir = tempfile::tempdir().unwrap();
        let a4_pfad = dir.path().join("a4.pdf");
        std::fs::write(&a4_pfad, crate::testvault::pdf("Skript", 1)).unwrap();
        let f = seitenformat(&a4_pfad, 1).unwrap();
        assert!((f - (842.0 / 595.0)).abs() < 1e-4, "{f}");
        assert!(seitenformat(&a4_pfad, 2).is_err());

        use lopdf::dictionary;
        let mut doc = lopdf::Document::with_version("1.5");
        let pages_id = doc.new_object_id();
        let p_rot = doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "MediaBox" => vec![0.into(), 0.into(), 595.into(), 842.into()],
            "Rotate" => 90,
        });
        let p_crop = doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "MediaBox" => vec![0.into(), 0.into(), 595.into(), 842.into()],
            "CropBox" => vec![0.into(), 0.into(), 400.into(), 200.into()],
        });
        doc.objects.insert(
            pages_id,
            lopdf::Object::Dictionary(dictionary! {
                "Type" => "Pages",
                "Kids" => vec![p_rot.into(), p_crop.into()],
                "Count" => 2,
            }),
        );
        let catalog_id = doc.add_object(dictionary! {
            "Type" => "Catalog",
            "Pages" => pages_id,
        });
        doc.trailer.set("Root", catalog_id);
        let pfad = dir.path().join("sonder.pdf");
        doc.save(&pfad).unwrap();

        let f_rot = seitenformat(&pfad, 1).unwrap();
        assert!((f_rot - (595.0 / 842.0)).abs() < 1e-4, "{f_rot}");
        let f_crop = seitenformat(&pfad, 2).unwrap();
        assert!((f_crop - 0.5).abs() < 1e-4, "{f_crop}");
    }

    #[test]
    fn ordner_entfernen_matches_non_canonical_paths() {
        let (dir, vault) = fixture();
        let a = dir.path().join("a");
        let b = dir.path().join("b");
        std::fs::create_dir_all(&a).unwrap();
        std::fs::create_dir_all(&b).unwrap();

        ordner_hinzufuegen(&vault, &a).unwrap();
        ordner_hinzufuegen(&vault, &b).unwrap();

        let mit_punkten = b.join("..").join("a");
        ordner_entfernen(&vault, &mit_punkten).unwrap();
        assert_eq!(ordner(&vault).unwrap(), std::slice::from_ref(&b));

        #[cfg(unix)]
        {
            let link = dir.path().join("link-zu-b");
            std::os::unix::fs::symlink(&b, &link).unwrap();
            ordner_entfernen(&vault, &link).unwrap();
            assert!(ordner(&vault).unwrap().is_empty());
        }
    }

    #[test]
    fn fastpath_finds_nested_pdf_without_walking_and_enforces_security() {
        use crate::dateien::AUFGELOEST;

        let (dir, vault) = fixture();
        vault.set_device("pc").unwrap();

        let uni = dir.path().join("uni");
        let zweit = dir.path().join("zweit");
        let aussen = dir.path().join("aussen");
        std::fs::create_dir_all(uni.join("Optik")).unwrap();
        std::fs::create_dir_all(uni.join("Privat")).unwrap();
        std::fs::create_dir_all(zweit.join("Optik")).unwrap();
        std::fs::create_dir_all(zweit.join("Privat")).unwrap();
        std::fs::create_dir_all(&aussen).unwrap();

        // 500 PDFs spread across nested folders.
        for g in 0..25 {
            let sub = uni.join(format!("Semester{g:02}/Fach{g:02}"));
            std::fs::create_dir_all(&sub).unwrap();
            for i in 0..20 {
                std::fs::write(sub.join(format!("blatt_{i:02}.pdf")), b"%PDF-1.4\n").unwrap();
            }
        }
        let ziel = uni.join("Optik/Skript.pdf");
        std::fs::write(&ziel, b"%PDF-1.4\noptik-uni").unwrap();
        std::fs::write(uni.join("Optik/notiz.txt"), b"txt").unwrap();
        std::fs::write(uni.join("Optik/Skript.original.pdf"), b"orig").unwrap();
        std::fs::write(uni.join("Privat/Geheim.pdf"), b"%PDF-1.4\ngeheim").unwrap();
        std::fs::write(zweit.join("Optik/Skript.pdf"), b"%PDF-1.4\noptik-zweit").unwrap();
        std::fs::write(zweit.join("Privat/NurZweit.pdf"), b"%PDF-1.4\nzweit-ok").unwrap();
        let aussen_pdf = aussen.join("extern.pdf");
        std::fs::write(&aussen_pdf, b"%PDF-1.4\nextern").unwrap();

        let uni_id = crate::dateien::einrichten(&vault, &uni).unwrap().id;
        crate::dateien::einrichten(&vault, &zweit).unwrap();
        crate::dateien::schalter_setzen(
            &vault,
            uni_id,
            "Privat",
            crate::dateien::Schalter::Lesen,
            false,
        )
        .unwrap();

        // Exact result matches `bestand` and respects root priority (`uni` before `zweit`).
        let aus_bestand = bestand(&vault)
            .unwrap()
            .into_iter()
            .find(|f| f.quelle == "Optik/Skript.pdf")
            .unwrap();
        let vorher = AUFGELOEST.get();
        let t0 = std::time::Instant::now();
        let (mtime, len) = meta(&vault, "Optik/Skript.pdf").unwrap();
        let dauer = t0.elapsed();
        let aufloesungen = AUFGELOEST.get() - vorher;

        assert!(mtime > 0);
        assert_eq!(len, b"%PDF-1.4\noptik-uni".len() as u64);
        assert!(
            aufloesungen < 20,
            "fast-path must not walk 500 PDFs (resolved {aufloesungen} paths)"
        );
        assert!(
            dauer < std::time::Duration::from_millis(20),
            "meta() on 500-PDF vault took {dauer:?}"
        );
        assert_eq!(fund(&vault, "Optik/Skript.pdf").unwrap(), Some(aus_bestand));

        // If the first root blocks a folder (`lesen: false`), a later allowed root still wins,
        // while a file only in the blocked folder stays hidden.
        assert_eq!(finde(&vault, "Privat/Geheim.pdf").unwrap(), None);
        assert_eq!(
            lies(&vault, "Privat/NurZweit.pdf").unwrap(),
            b"%PDF-1.4\nzweit-ok"
        );

        // Traversal and non-PDFs remain blocked.
        for boese in [
            "../aussen/extern.pdf",
            "Optik/../Optik/Skript.pdf",
            "Optik/notiz.txt",
            "Optik/Skript.original.pdf",
            "/etc/passwd.pdf",
        ] {
            assert_eq!(finde(&vault, boese).unwrap(), None, "{boese}");
        }

        // Symlink file or symlink directory escaping the root remains blocked.
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&aussen_pdf, uni.join("Optik/Escape.pdf")).unwrap();
            std::os::unix::fs::symlink(&aussen, uni.join("EscapeDir")).unwrap();
            assert_eq!(finde(&vault, "Optik/Escape.pdf").unwrap(), None);
            assert_eq!(finde(&vault, "EscapeDir/extern.pdf").unwrap(), None);
        }
    }

    #[test]
    fn lies_reads_through_datei_cache() {
        let (dir, vault) = fixture();
        let uni = dir.path().join("uni");
        std::fs::create_dir_all(uni.join("Optik")).unwrap();
        let pfad = uni.join("Optik/CacheTest.pdf");
        std::fs::write(&pfad, b"%PDF-1.4\ncached-content").unwrap();
        ordner_hinzufuegen(&vault, &uni).unwrap();

        crate::datei_cache::ungueltig(&pfad);
        assert!(!crate::datei_cache::global_enthaelt(&pfad));

        let erst = lies(&vault, "Optik/CacheTest.pdf").unwrap();
        assert_eq!(erst, b"%PDF-1.4\ncached-content");
        assert!(
            crate::datei_cache::global_enthaelt(&pfad),
            "pdf::lies must populate datei_cache"
        );

        let zweit = lies(&vault, "Optik/CacheTest.pdf").unwrap();
        assert_eq!(zweit, erst);
    }
}
