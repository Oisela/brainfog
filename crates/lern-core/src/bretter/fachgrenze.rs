//! Which PDFs belong to the active subject (#2712, code before AI): a question in one subject opened
//! the PDF of another. A subject is its folder: a Cortex, or one numbered beside it
//! („05-Experimentalphysik III“ beside „19-Klassische und Quantenoptik“). Another subject's PDF
//! opens only if his own words name it, or if he chose it as a source of the running plan.

use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::path::{Path, PathBuf};

use super::{plan, whiteboards};
use crate::objekte;
use crate::{dateien, frontmatter, pdf, Result, Vault};

/// The active subject of a turn and the others it may open PDFs of, by folder name.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Fachgrenze {
    /// Without an active subject nothing is held back.
    pub aktiv: Option<String>,
    pub erlaubt: Vec<String>,
    /// Files of other subjects are not even read, not only not opened: preparing and Dateien.
    pub streng: bool,
}

impl Fachgrenze {
    /// The subject of the open board, else the open Fach; with the subjects of the sources he chose
    /// for the plan on that board.
    pub fn neu(vault: &Vault, brett: Option<&str>, fach: Option<&str>) -> Self {
        let vom_brett = brett
            .and_then(|b| super::fuer_tutor(vault, b).ok())
            .and_then(|k| k.cortex)
            .filter(|c| !c.trim().is_empty());
        let vom_fach = || {
            let o = objekte::find(vault, fach?.parse().ok()?).ok()??;
            whiteboards::cortex_des_fachs(vault, &o).ok().flatten()
        };
        let Some(aktiv) = vom_brett.or_else(vom_fach) else {
            return Self::default();
        };
        let lauf = brett.and_then(|b| plan::lauf(vault, b).ok().flatten());
        let quellen = lauf
            .iter()
            .flat_map(|l| &l.quellen)
            .filter_map(plan::quelle_ort);
        Fachgrenze {
            erlaubt: faecher_der_quellen(vault, &aktiv, quellen),
            aktiv: Some(aktiv),
            streng: false,
        }
    }

    /// Preparing a lesson or an exercise has no board yet: the subject is the `cortex` of the wish,
    /// with the subjects of the sources he chose and those his own words `worte` name. A name that
    /// is no active Cortex on this device counts as none, then the open Fach decides as before.
    pub fn fuer_vorbereitung(
        vault: &Vault,
        cortex: Option<&str>,
        fach: Option<&str>,
        quellen: &[String],
        worte: &str,
    ) -> Self {
        let aktiv = cortex.filter(|c| {
            dateien::vaults(vault)
                .unwrap_or_default()
                .iter()
                .filter(|d| d.pfad.is_some())
                .filter_map(|d| dateien::cortexe(vault, d.id).ok())
                .any(|alle| alle.iter().any(|a| a == c))
        });
        let Some(aktiv) = aktiv else {
            return Self::neu(vault, None, fach);
        };
        Fachgrenze {
            erlaubt: faecher_der_quellen(vault, aktiv, quellen.iter().map(String::as_str)),
            aktiv: Some(aktiv.to_string()),
            streng: true,
        }
        .mit_frage(vault, worte)
    }

    /// The other subject the file `datei` (fixed ID or PDF) lies in, if this turn may not read it.
    pub fn liest_fremd(&self, vault: &Vault, datei: &str) -> Option<String> {
        let aktiv = self.aktiv.as_deref().filter(|_| self.streng)?;
        faecher_der_quellen(vault, aktiv, [datei].into_iter())
            .into_iter()
            .find(|f| f != aktiv && !self.erlaubt.contains(f))
    }

    /// Also allows the subjects his own words `frage` name, by folder, title or short name.
    pub fn mit_frage(mut self, vault: &Vault, frage: &str) -> Self {
        let Some(aktiv) = self.aktiv.as_deref().filter(|_| !frage.trim().is_empty()) else {
            return self;
        };
        let frage = format!(" {} ", woerter(frage));
        let faecher = faecher_schnell(vault);
        let basis = BasisOrdner::laden(vault, aktiv).unwrap_or_else(|_| BasisOrdner {
            aktiv: aktiv.to_string(),
            ..Default::default()
        });
        for name in basis.bekannte_namen(vault) {
            let kurz = ohne_nummer(&name).to_string();
            let mut namen = vec![kurz.clone()];
            for f in &faecher {
                if !crate::umzug::cortexe_des_fachs(f, &[name.clone(), kurz.clone()]).is_empty() {
                    let feld = |k: &str| f.doc.get_str(k).map(str::to_string);
                    namen.extend([feld("titel"), feld("kurz")].into_iter().flatten());
                }
            }
            let genannt = namen
                .iter()
                .map(|n| woerter(n))
                .any(|n| !n.is_empty() && frage.contains(&format!(" {n} ")));
            if genannt {
                self.erlaubt.push(name);
            }
        }
        self
    }

    /// Of `quellen` those of a subject this turn may not open, with that subject. Resolves each
    /// source directly against configured roots and known Datei-Vault records without walking PDF
    /// folders; a PDF in no subject's folder is nobody's and stays free.
    pub fn fremde(&self, vault: &Vault, quellen: &[&str]) -> Result<BTreeMap<String, String>> {
        let mut fremd = BTreeMap::new();
        let Some(aktiv) = self.aktiv.as_deref().filter(|_| !quellen.is_empty()) else {
            return Ok(fremd);
        };
        let basis = BasisOrdner::laden(vault, aktiv)?;
        let orte: Vec<(PathBuf, Option<PathBuf>, bool)> = pdf::orte(vault)?
            .into_iter()
            .enumerate()
            .map(|(i, ort)| {
                let echt = ort.canonicalize().ok();
                (ort, echt, i == 0)
            })
            .collect();
        let vault_echt = vault.root().canonicalize().ok();
        let darf = dateien::tutor_darf_aufgeloest(vault)?;
        let hat_einfache_ordner = !pdf::ordner(vault)?.is_empty();
        let mut bestand: Option<Vec<pdf::Fund>> = None;
        let mut bekannte_pdfs: Option<Vec<BekanntesPdf>> = None;
        for q in quellen {
            // A name that fits several files or none is refused where it is opened.
            let Some((quelle, pfad)) = quelle_aufloesen(
                vault,
                q,
                &orte,
                vault_echt.as_deref(),
                &darf,
                hat_einfache_ordner,
                &mut bestand,
                &mut bekannte_pdfs,
            )?
            else {
                continue;
            };
            if let Some(fach) = basis.fach_fuer_datei(&quelle, &pfad) {
                if fach != aktiv && !self.erlaubt.iter().any(|e| e == &fach) {
                    fremd.insert(q.to_string(), fach);
                }
            }
        }
        Ok(fremd)
    }
}

/// The subjects the files `quellen` (fixed IDs or PDFs) lie in; a file in none is left out.
fn faecher_der_quellen<'a>(
    vault: &Vault,
    aktiv: &str,
    quellen: impl Iterator<Item = &'a str>,
) -> Vec<String> {
    let orte: Vec<PathBuf> = quellen
        .filter_map(|q| plan::datei_von(vault, q).ok().flatten())
        .map(|(_, ort)| ort)
        .collect();
    if orte.is_empty() {
        return Vec::new();
    }
    let basis = BasisOrdner::laden(vault, aktiv).unwrap_or_default();
    let wurzeln = pdf_wurzeln(vault);
    orte.iter()
        .filter_map(|ort| basis.fach_fuer_pfad(ort, &wurzeln))
        .collect()
}

/// Of a nested Cortex the last folder.
fn letzter(name: &str) -> &str {
    name.rsplit('/').next().unwrap_or(name)
}

/// `05-Optik` without its sorting number: `Optik`.
fn ohne_nummer(name: &str) -> &str {
    letzter(name)
        .trim_start_matches(|z: char| z.is_ascii_digit())
        .trim_start_matches(['-', '_', ' ', '.'])
}

/// Lowercase words with single spaces; „III“ and „3“ are the same, as he types or dictates it.
fn woerter(t: &str) -> String {
    t.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .map(|w| match w {
            "ii" => "2",
            "iii" => "3",
            "iv" => "4",
            "vi" => "6",
            w => w,
        })
        .collect::<Vec<_>>()
        .join(" ")
}

fn echt(p: &Path) -> PathBuf {
    p.canonicalize().unwrap_or_else(|_| p.to_path_buf())
}

/// `05-Ex3` or `3_Mechanik`: one or two digits, a separator, a name. No year, date or ID.
fn wie_fachordner(name: &str) -> bool {
    let rest = name.trim_start_matches(|z: char| z.is_ascii_digit());
    matches!(name.len() - rest.len(), 1..=2)
        && rest.starts_with(['-', '_', ' ', '.'])
        && ohne_nummer(name).starts_with(char::is_alphabetic)
}

fn pdf_wurzeln(vault: &Vault) -> Vec<PathBuf> {
    pdf::orte(vault)
        .unwrap_or_default()
        .into_iter()
        .map(|p| echt(&p))
        .collect()
}

/// Reads only `faecher/*/fach.md` instead of `objekte::list`'s full vault walk.
fn faecher_schnell(vault: &Vault) -> Vec<objekte::Objekt> {
    std::fs::read_dir(vault.path("faecher"))
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let path = e.path().join("fach.md");
            let doc = frontmatter::read(&path).ok()?;
            (doc.get_str("typ") == Some("fach") && doc.id().is_some())
                .then_some(objekte::Objekt { path, doc })
        })
        .collect()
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

struct BekanntesPdf {
    rel: String,
    pfad: PathBuf,
    wurzel: PathBuf,
    wurzel_echt: Option<PathBuf>,
}

/// Resolves a PDF source directly in O(K_roots). For bare file names, falls back to
/// `pdf::fund_in` only when plain `.lern/pdf-ordner` roots are configured; Datei-Vault-only
/// vaults resolve uniquely via in-memory `bekannte_dateien` with full symlink and root checks
/// (0 `pdf::bestand()` walks).
#[allow(clippy::too_many_arguments)]
fn quelle_aufloesen(
    vault: &Vault,
    q: &str,
    orte: &[(PathBuf, Option<PathBuf>, bool)],
    vault_echt: Option<&Path>,
    darf: &impl Fn(&Path) -> bool,
    hat_einfache_ordner: bool,
    bestand: &mut Option<Vec<pdf::Fund>>,
    bekannte_pdfs: &mut Option<Vec<BekanntesPdf>>,
) -> Result<Option<(String, PathBuf)>> {
    if !pdf::gueltige_quelle(q) || q.matches('/').count() > 12 {
        return Ok(None);
    }
    for (ort, basis_echt, ist_eigen) in orte {
        let pfad = ort.join(q);
        if !std::fs::symlink_metadata(&pfad).is_ok_and(|m| m.is_file())
            || !ohne_symlink_ordner(ort, q)
        {
            continue;
        }
        let (Some(basis), Ok(pfad_echt)) = (basis_echt.as_ref(), pfad.canonicalize()) else {
            continue;
        };
        if !pfad_echt.starts_with(basis) {
            continue;
        }
        if !*ist_eigen {
            if vault_echt.is_some_and(|v| pfad_echt.starts_with(v)) {
                continue;
            }
            if !darf(&dateien::normalisiere_pfad(&pfad)) {
                continue;
            }
        }
        return Ok(Some((q.to_string(), pfad)));
    }
    if q.contains('/') {
        return Ok(None);
    }
    if hat_einfache_ordner {
        let funde = match bestand {
            Some(f) => f,
            None => bestand.insert(pdf::bestand(vault)?),
        };
        return Ok(pdf::fund_in(vault, q, funde)
            .ok()
            .flatten()
            .map(|f| (f.quelle, f.pfad)));
    }
    // Datei-Vault-only bare filename: look up uniquely among known Datei-Vault files in memory
    // with the same symlink, root containment and `lesen` checks (0 directory walks).
    let alle = bekannte_pdfs.get_or_insert_with(|| {
        let mut out = Vec::new();
        for dv in dateien::vaults(vault).unwrap_or_default() {
            let Some(wurzel) = dv.pfad.map(PathBuf::from) else {
                continue;
            };
            let wurzel_echt = wurzel.canonicalize().ok();
            for d in dateien::bekannte_dateien(vault, dv.id).unwrap_or_default() {
                if pdf::gueltige_quelle(&d.pfad) && d.pfad.matches('/').count() <= 12 {
                    let pfad = wurzel.join(&d.pfad);
                    out.push(BekanntesPdf {
                        rel: d.pfad,
                        pfad,
                        wurzel: wurzel.clone(),
                        wurzel_echt: wurzel_echt.clone(),
                    });
                }
            }
        }
        out
    });
    let mut treffer: Vec<(String, PathBuf)> = alle
        .iter()
        .filter(|e| pdf::name_von(&e.rel) == q)
        .filter(|e| {
            if !std::fs::symlink_metadata(&e.pfad).is_ok_and(|m| m.is_file())
                || !ohne_symlink_ordner(&e.wurzel, &e.rel)
            {
                return false;
            }
            let (Some(basis), Ok(pfad_echt)) = (e.wurzel_echt.as_ref(), e.pfad.canonicalize())
            else {
                return false;
            };
            if !pfad_echt.starts_with(basis) {
                return false;
            }
            if vault_echt.is_some_and(|v| pfad_echt.starts_with(v)) {
                return false;
            }
            darf(&dateien::normalisiere_pfad(&e.pfad))
        })
        .map(|e| (e.rel.clone(), e.pfad.clone()))
        .collect();
    if treffer.len() == 1 {
        Ok(treffer.pop())
    } else {
        Ok(None)
    }
}

/// Known subject folders on this device (Cortexe and flat top-level numbered siblings), without
/// walking all PDF files on disk.
#[derive(Default)]
struct BasisOrdner {
    aktiv: String,
    alle_cortexe: Vec<(PathBuf, String)>,
    bekannte: Vec<(PathBuf, String)>,
    stufen: [Vec<String>; 2],
}

impl BasisOrdner {
    fn laden(vault: &Vault, aktiv: &str) -> Result<Self> {
        let nummeriert = |n: &str| n.starts_with(|c: char| c.is_ascii_digit());
        let mut bekannte: Vec<(PathBuf, String)> = Vec::new();
        let mut alle_cortexe: Vec<(PathBuf, String)> = Vec::new();
        for dv in dateien::vaults(vault)? {
            let Some(wurzel) = dv.pfad.map(PathBuf::from) else {
                continue;
            };
            let cortexe = dateien::cortexe(vault, dv.id)?;
            let neu = cortexe.iter().map(|c| (echt(&wurzel.join(c)), c.clone()));
            bekannte.extend(neu.clone());
            alle_cortexe.extend(neu);
            for c in cortexe {
                let (eltern, name) = c.rsplit_once('/').unwrap_or(("", &c));
                if !nummeriert(name) {
                    continue;
                }
                for e in std::fs::read_dir(wurzel.join(eltern))
                    .into_iter()
                    .flatten()
                    .flatten()
                {
                    let name = e.file_name().to_string_lossy().into_owned();
                    let pfad = echt(&e.path());
                    if nummeriert(&name)
                        && pfad.is_dir()
                        && !bekannte.iter().any(|(p, _)| *p == pfad)
                    {
                        // With its parent, like a Cortex: two semesters may both have a „05-Ex3“.
                        let name = if eltern.is_empty() {
                            name
                        } else {
                            format!("{eltern}/{name}")
                        };
                        bekannte.push((pfad, name));
                    }
                }
            }
        }
        let namen = |l: &[(PathBuf, String)]| l.iter().map(|(_, n)| n.clone()).collect::<Vec<_>>();
        // The active one first: of two semesters' „05-Ex3“ a copy counts as his. Real subjects
        // before folders merely beside them: `Archiv/01-Semester/10-Quantenmechanik` is QM.
        let mut echte = vec![aktiv.to_string()];
        echte.extend(namen(&alle_cortexe));
        let stufen = [echte, namen(&bekannte)];
        Ok(BasisOrdner {
            aktiv: aktiv.to_string(),
            alle_cortexe,
            bekannte,
            stufen,
        })
    }

    /// Subject folder names known from Cortexe, flat siblings, in-memory Datei-Vault records,
    /// and (only when configured) plain `.lern/pdf-ordner` subdirectories.
    fn bekannte_namen(&self, vault: &Vault) -> Vec<String> {
        let mut out: BTreeSet<String> = self.bekannte.iter().map(|(_, n)| n.clone()).collect();
        for dv in dateien::vaults(vault).unwrap_or_default() {
            let Some(wurzel) = dv.pfad.map(|p| echt(Path::new(&p))) else {
                continue;
            };
            let mut gesehen_eltern = HashSet::new();
            for d in dateien::bekannte_dateien(vault, dv.id).unwrap_or_default() {
                let eltern = d.pfad.rsplit_once('/').map_or("", |(o, _)| o);
                if eltern.is_empty() || !gesehen_eltern.insert(eltern.to_string()) {
                    continue;
                }
                if let Some(fach) = self.fach_fuer_rel(&d.pfad, &wurzel) {
                    out.insert(fach);
                }
            }
        }
        let einfache = pdf::ordner(vault).unwrap_or_default();
        if !einfache.is_empty() {
            let vault_echt = vault.root().canonicalize().ok();
            let mut besucht = 0usize;
            for wurzel in einfache {
                let Ok(wurzel_echt) = wurzel.canonicalize() else {
                    continue;
                };
                if vault_echt
                    .as_deref()
                    .is_some_and(|v| wurzel_echt.starts_with(v))
                {
                    continue;
                }
                self.sammle_ordner_namen(
                    &wurzel,
                    &wurzel_echt,
                    vault_echt.as_deref(),
                    "",
                    0,
                    &mut besucht,
                    &mut out,
                );
            }
        }
        out.into_iter().collect()
    }

    #[allow(clippy::too_many_arguments)]
    fn sammle_ordner_namen(
        &self,
        dir: &Path,
        wurzel_echt: &Path,
        vault_echt: Option<&Path>,
        rel_praefix: &str,
        tiefe: usize,
        besucht: &mut usize,
        out: &mut BTreeSet<String>,
    ) {
        const MAX_ORDNER: usize = 5_000;
        if tiefe >= 12 || *besucht >= MAX_ORDNER {
            return;
        }
        let Ok(entries) = std::fs::read_dir(dir) else {
            return;
        };
        for entry in entries.flatten() {
            if *besucht >= MAX_ORDNER {
                break;
            }
            let pfad = entry.path();
            if !std::fs::symlink_metadata(&pfad).is_ok_and(|m| m.is_dir()) {
                continue;
            }
            let Ok(echt_pfad) = pfad.canonicalize() else {
                continue;
            };
            if !echt_pfad.starts_with(wurzel_echt)
                || vault_echt.is_some_and(|v| echt_pfad.starts_with(v))
            {
                continue;
            }
            *besucht += 1;
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') {
                continue;
            }
            let rel = if rel_praefix.is_empty() {
                name
            } else {
                format!("{rel_praefix}/{name}")
            };
            if let Some(fach) = self.fach_fuer_rel(&format!("{rel}/_"), wurzel_echt) {
                out.insert(fach);
            }
            self.sammle_ordner_namen(
                &pfad,
                wurzel_echt,
                vault_echt,
                &rel,
                tiefe + 1,
                besucht,
                out,
            );
        }
    }

    /// Classifies an absolute file path (e.g. from `plan::datei_von`) by stripping its root.
    fn fach_fuer_pfad(&self, ort: &Path, wurzeln: &[PathBuf]) -> Option<String> {
        let ort_echt = echt(ort);
        for w in wurzeln {
            if let Ok(rel) = ort_echt.strip_prefix(w) {
                let quelle = rel
                    .components()
                    .map(|c| c.as_os_str().to_string_lossy().into_owned())
                    .collect::<Vec<_>>()
                    .join("/");
                if !quelle.is_empty() {
                    return self.fach_fuer_datei(&quelle, &ort_echt);
                }
            }
        }
        fach_von_mit_tiefe(&self.bekannte, &ort_echt).map(|(_, n)| n)
    }

    /// Classifies a known Datei-Vault path under a canonicalized root without per-file `stat`.
    fn fach_fuer_rel(&self, quelle: &str, wurzel_echt: &Path) -> Option<String> {
        let pfad_echt = wurzel_echt.join(quelle);
        self.klassifiziere(quelle, &pfad_echt, |ueber, i| {
            let mut p = wurzel_echt.to_path_buf();
            for seg in &ueber[..=i] {
                p.push(seg);
            }
            Some(p)
        })
    }

    /// Classifies a single resolved file `(quelle, pfad)` including nested copies (#2757).
    fn fach_fuer_datei(&self, quelle: &str, pfad: &Path) -> Option<String> {
        let pfad_echt = echt(pfad);
        let teile_len = quelle.split('/').count();
        self.klassifiziere(quelle, &pfad_echt, |_, i| {
            pfad.ancestors().nth(teile_len - 1 - i).map(echt)
        })
    }

    fn klassifiziere(
        &self,
        quelle: &str,
        pfad_echt: &Path,
        ordner_pfad: impl Fn(&[&str], usize) -> Option<PathBuf>,
    ) -> Option<String> {
        let mut beste = fach_von_mit_tiefe(&self.bekannte, pfad_echt);
        if fach_von_mit_tiefe(&self.alle_cortexe, pfad_echt).is_some() {
            return beste.map(|(_, n)| n);
        }
        let teile: Vec<&str> = quelle.split('/').collect();
        if teile.len() < 2 {
            return beste.map(|(_, n)| n);
        }
        let ueber = &teile[..teile.len() - 1];
        // The outermost, as a subject has numbered folders of its own (`01-Skript`). A known
        // folder itself is no copy: in `01-Semester/03-Mechanik` the subject lies deeper.
        let kopie = self.stufen.iter().find_map(|namen| {
            ueber.iter().enumerate().find_map(|(i, t)| {
                let name = namen.iter().find(|n| letzter(n) == *t)?;
                let p = ordner_pfad(ueber, i)?;
                (!self.bekannte.iter().any(|(b, _)| *b == p)).then(|| (p, name.clone()))
            })
        });
        if let Some((p, name)) = kopie {
            let tiefe = p.components().count();
            if beste.as_ref().is_none_or(|(b, _)| tiefe >= *b) {
                beste = Some((tiefe, name));
            }
        } else if beste.is_none() && wie_fachordner(letzter(&self.aktiv)) {
            // Without numbered subjects a number means nothing.
            if let Some(i) = ueber.iter().position(|t| wie_fachordner(t)) {
                return Some(ueber[i].to_string());
            }
        }
        beste.map(|(_, n)| n)
    }
}

/// The subject whose folder `ort_echt` lies in, the innermost one, with its component depth.
fn fach_von_mit_tiefe(ordner: &[(PathBuf, String)], ort_echt: &Path) -> Option<(usize, String)> {
    ordner
        .iter()
        .filter(|(p, _)| ort_echt.starts_with(p))
        .map(|(p, n)| (p.components().count(), n.clone()))
        .max_by_key(|(tiefe, _)| *tiefe)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dateien::Schalter;

    #[test]
    fn another_subjects_pdf_is_foreign_until_his_words_name_it() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let drive = tempfile::tempdir().unwrap();
        let (optik, ex3) = (
            "19-Klassische und Quantenoptik",
            "05-Experimentalphysik III",
        );
        for p in [
            format!("{optik}/Skript.pdf"),
            format!("{ex3}/Felder.pdf"),
            "09-T3/Kurs.pdf".into(),
            "Lose.pdf".into(),
        ] {
            let ort = drive.path().join(p);
            std::fs::create_dir_all(ort.parent().unwrap()).unwrap();
            std::fs::write(ort, "%PDF").unwrap();
        }
        let vid = dateien::einrichten(&v, drive.path()).unwrap().id;
        // The numbered folders beside it count although they are no Cortex.
        dateien::schalter_setzen(&v, vid, optik, Schalter::Cortex, true).unwrap();
        dateien::einlesen(&v, vid).unwrap();
        let brett = whiteboards::anlegen(&v, optik, jetzt()).unwrap();
        let g = Fachgrenze::neu(&v, Some(&brett.id), None);
        assert_eq!(g.aktiv.as_deref(), Some(optik));
        let felder = format!("{ex3}/Felder.pdf");
        let eigen = format!("{optik}/Skript.pdf");
        let alle = [felder.as_str(), eigen.as_str(), "Lose.pdf", "Fehlt.pdf"];
        let fremd = |g: &Fachgrenze| g.fremde(&v, &alle).unwrap();
        assert_eq!(
            fremd(&g),
            BTreeMap::from([(felder.clone(), ex3.to_string())])
        );
        // A bare file name is no way around it.
        assert_eq!(g.fremde(&v, &["Felder.pdf"]).unwrap().len(), 1);
        for f in [
            "Was ist der Feldoperator?",
            "Zeig mir die Experimentalphysik",
            "",
        ] {
            assert_eq!(fremd(&g.clone().mit_frage(&v, f)).len(), 1, "{f}");
        }
        for f in [
            "Öffne das Skript aus Experimentalphysik III",
            "zeig mir experimentalphysik 3 dazu",
        ] {
            assert!(fremd(&g.clone().mit_frage(&v, f)).is_empty(), "{f}");
        }
        // Without an active subject nothing is held back.
        assert!(fremd(&Fachgrenze::neu(&v, None, None)).is_empty());
    }

    /// #2757: only folders directly beside the active subject counted.
    #[test]
    fn nested_subject_folders_are_foreign_too() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let drive = tempfile::tempdir().unwrap();
        let qm = "10-Quantenmechanik";
        let fremde = [
            ("03-Mechanik/a.pdf", "03-Mechanik"),
            ("vault-a/03-Mechanik/b.pdf", "03-Mechanik"),
            ("Archiv/alt/03-Mechanik/01-Skript/c.pdf", "03-Mechanik"),
            ("Semester1/05-Ex3/d.pdf", "05-Ex3"),
            ("01-Semester/03-Mechanik/j.pdf", "03-Mechanik"),
            ("01-Semester/05-Ex3/k.pdf", "01-Semester"),
        ];
        let freie = [
            "10-Quantenmechanik/03-Blatt/e.pdf",
            "Archiv/10-Quantenmechanik/03-Blatt/f.pdf",
            "01-Semester/10-Quantenmechanik/g.pdf",
            "Archiv/01-Semester/10-Quantenmechanik/l.pdf",
            "Archiv/2025/h.pdf",
            "Archiv/12-10 Vorlesung/i.pdf",
            "Archiv/03-Mechanik.pdf",
        ];
        for p in fremde.iter().map(|(p, _)| p).chain(&freie) {
            let ort = drive.path().join(p);
            std::fs::create_dir_all(ort.parent().unwrap()).unwrap();
            std::fs::write(ort, "%PDF").unwrap();
        }
        let g = Fachgrenze {
            aktiv: Some(qm.into()),
            erlaubt: vec![],
            ..Default::default()
        };
        let alle: Vec<&str> = fremde.iter().map(|(p, _)| *p).chain(freie).collect();
        let soll: BTreeMap<String, String> = fremde
            .iter()
            .map(|(p, f)| (p.to_string(), f.to_string()))
            .collect();
        // A plain PDF folder knows no Cortex; the names in the path are enough.
        pdf::ordner_hinzufuegen(&v, drive.path()).unwrap();
        // Without a Cortex nothing says that „03-Mechanik“ is a subject; it stays with the outermost.
        let mut ohne_cortex = soll.clone();
        ohne_cortex.insert(fremde[4].0.into(), "01-Semester".into());
        assert_eq!(g.fremde(&v, &alle).unwrap(), ohne_cortex);
        let vid = dateien::einrichten(&v, drive.path()).unwrap().id;
        dateien::schalter_setzen(&v, vid, qm, Schalter::Cortex, true).unwrap();
        dateien::einlesen(&v, vid).unwrap();
        assert_eq!(g.fremde(&v, &alle).unwrap(), soll);
        // Named by him, the copies open too.
        let g = g.mit_frage(&v, "Zeig mir das aus Mechanik und Ex3");
        let zu: Vec<String> = g.fremde(&v, &alle).unwrap().into_keys().collect();
        assert_eq!(zu, ["01-Semester/05-Ex3/k.pdf"]);
        // Without numbered subjects a number is just a chapter.
        let g = Fachgrenze {
            aktiv: Some("Optik".into()),
            erlaubt: vec![],
            ..Default::default()
        };
        let kapitel = ["Semester1/05-Ex3/d.pdf"];
        assert!(g.fremde(&v, &kapitel).unwrap().is_empty());
    }

    #[test]
    fn fachgrenze_resolves_without_walking_all_pdfs_on_disk() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let drive = tempfile::tempdir().unwrap();
        let (optik, ex3) = ("19-Optik", "05-Experimentalphysik III");
        for p in [format!("{optik}/Skript.pdf"), format!("{ex3}/Felder.pdf")] {
            let ort = drive.path().join(p);
            std::fs::create_dir_all(ort.parent().unwrap()).unwrap();
            std::fs::write(ort, "%PDF").unwrap();
        }
        let vid = dateien::einrichten(&v, drive.path()).unwrap().id;
        dateien::schalter_setzen(&v, vid, optik, Schalter::Cortex, true).unwrap();
        dateien::einlesen(&v, vid).unwrap();

        // Add hundreds of extra PDFs on disk after `einlesen`; any `pdf::bestand()` walk would
        // visit and resolve every single one of them.
        let extra = drive.path().join(optik).join("Archiv");
        std::fs::create_dir_all(&extra).unwrap();
        for i in 0..300 {
            std::fs::write(extra.join(format!("extra-{i:03}.pdf")), "%PDF").unwrap();
        }

        let brett = whiteboards::anlegen(&v, optik, jetzt()).unwrap();
        crate::dateien::AUFGELOEST.set(0);
        let g = Fachgrenze::neu(&v, Some(&brett.id), None);
        let fremd = g
            .fremde(
                &v,
                &[&format!("{ex3}/Felder.pdf"), &format!("{optik}/Skript.pdf")],
            )
            .unwrap();
        assert_eq!(
            fremd,
            BTreeMap::from([(format!("{ex3}/Felder.pdf"), ex3.to_string())])
        );
        let g_erlaubt = g.mit_frage(&v, "Zeig mir das aus Experimentalphysik 3");
        assert!(g_erlaubt
            .fremde(&v, &[&format!("{ex3}/Felder.pdf")])
            .unwrap()
            .is_empty());
        assert!(
            crate::dateien::AUFGELOEST.get() < 50,
            "expected no full PDF disk walk, but resolved {} paths",
            crate::dateien::AUFGELOEST.get()
        );
    }

    #[test]
    fn plain_pdf_folder_blocks_bare_filename_and_unlocks_via_mit_frage() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let drive = tempfile::tempdir().unwrap();
        for p in [
            "05-Experimentalphysik III/Felder.pdf",
            "Semester1/05-Ex3/d.pdf",
            "19-Optik/Skript.pdf",
        ] {
            let ort = drive.path().join(p);
            std::fs::create_dir_all(ort.parent().unwrap()).unwrap();
            std::fs::write(ort, "%PDF").unwrap();
        }
        pdf::ordner_hinzufuegen(&v, drive.path()).unwrap();

        let g = Fachgrenze {
            aktiv: Some("19-Optik".into()),
            erlaubt: vec![],
            ..Default::default()
        };
        // Bare filename in a plain `.lern/pdf-ordner` subfolder must not fail open.
        assert_eq!(
            g.fremde(&v, &["Felder.pdf"]).unwrap(),
            BTreeMap::from([(
                "Felder.pdf".to_string(),
                "05-Experimentalphysik III".to_string(),
            )])
        );
        // Nested folder in a plain `.lern/pdf-ordner` is blocked and unlockable via `mit_frage`.
        assert_eq!(
            g.fremde(&v, &["Semester1/05-Ex3/d.pdf"]).unwrap(),
            BTreeMap::from([("Semester1/05-Ex3/d.pdf".to_string(), "05-Ex3".to_string())])
        );
        assert!(g
            .clone()
            .mit_frage(&v, "Zeig mir das aus Ex3")
            .fremde(&v, &["Semester1/05-Ex3/d.pdf"])
            .unwrap()
            .is_empty());
        assert!(g
            .mit_frage(&v, "Zeig mir Experimentalphysik 3")
            .fremde(&v, &["Felder.pdf"])
            .unwrap()
            .is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn bekannte_dateien_branch_rejects_symlink_folder_escape() {
        use std::os::unix::fs::symlink;

        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let drive = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        std::fs::write(outside.path().join("Escape.pdf"), "%PDF").unwrap();

        let optik = "19-Optik";
        let ex3 = "05-Ex3";
        std::fs::create_dir_all(drive.path().join(optik)).unwrap();
        std::fs::create_dir_all(drive.path().join(ex3)).unwrap();
        std::fs::write(drive.path().join(optik).join("Skript.pdf"), "%PDF").unwrap();
        std::fs::write(drive.path().join(ex3).join("Escape.pdf"), "%PDF").unwrap();

        let vid = dateien::einrichten(&v, drive.path()).unwrap().id;
        dateien::schalter_setzen(&v, vid, optik, Schalter::Cortex, true).unwrap();
        dateien::einlesen(&v, vid).unwrap();

        // Replace the indexed folder with a symlink pointing outside the Datei-Vault root.
        std::fs::remove_dir_all(drive.path().join(ex3)).unwrap();
        symlink(outside.path(), drive.path().join(ex3)).unwrap();

        let g = Fachgrenze {
            aktiv: Some(optik.into()),
            erlaubt: vec![],
            ..Default::default()
        };
        assert!(g.fremde(&v, &["Escape.pdf"]).unwrap().is_empty());
    }

    /// VB-04: preparing keeps to the subject of the wish; chosen sources, named subjects and files
    /// in no subject stay readable, and an unknown or removed Cortex holds nothing back.
    #[test]
    fn preparing_reads_no_file_of_another_subject() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let drive = tempfile::tempdir().unwrap();
        for p in [
            "Optik/a.md",
            "Mechanik/b.md",
            "Mechanik/c.pdf",
            "Archiv/d.md",
        ] {
            let ort = drive.path().join(p);
            std::fs::create_dir_all(ort.parent().unwrap()).unwrap();
            std::fs::write(ort, "%PDF").unwrap();
        }
        let vid = dateien::einrichten(&v, drive.path()).unwrap().id;
        dateien::einlesen(&v, vid).unwrap();
        for c in ["Optik", "Mechanik"] {
            dateien::schalter_setzen(&v, vid, c, Schalter::Cortex, true).unwrap();
        }
        let id = |pfad: &str| {
            let alle = dateien::dateien(&v, vid).unwrap();
            let d = alle.into_iter().find(|d| d.pfad == pfad).unwrap();
            d.kennung.to_string()
        };
        let fremd = id("Mechanik/b.md");
        let fuer = |c: Option<&str>, q: &[String], w: &str| {
            Fachgrenze::fuer_vorbereitung(&v, c, None, q, w)
        };
        let g = fuer(Some("Optik"), &[id("Optik/a.md")], "Brechung");
        assert_eq!(g.liest_fremd(&v, &fremd).as_deref(), Some("Mechanik"));
        assert_eq!(
            g.liest_fremd(&v, "Mechanik/c.pdf").as_deref(),
            Some("Mechanik")
        );
        for frei in [id("Optik/a.md"), id("Archiv/d.md"), "Fehlt.pdf".into()] {
            assert_eq!(g.liest_fremd(&v, &frei), None, "{frei}");
        }
        for g in [
            fuer(Some("Optik"), std::slice::from_ref(&fremd), "Brechung"),
            fuer(Some("Optik"), &[], "Pendel aus Mechanik und Optik"),
            fuer(None, &[], ""),
            fuer(Some("Gelöscht"), &[], ""),
            Fachgrenze { streng: false, ..g },
        ] {
            assert_eq!(g.liest_fremd(&v, &fremd), None, "{g:?}");
        }
        dateien::schalter_setzen(&v, vid, "Optik", Schalter::Cortex, false).unwrap();
        assert_eq!(fuer(Some("Optik"), &[], ""), Fachgrenze::default());
    }

    fn jetzt() -> chrono::DateTime<chrono::FixedOffset> {
        chrono::DateTime::parse_from_rfc3339("2026-12-22T10:00:00+01:00").unwrap()
    }
}
