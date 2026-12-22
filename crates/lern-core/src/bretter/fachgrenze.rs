//! Which PDFs belong to the active subject (#2712, code before AI): a question in one subject opened
//! the PDF of another. A subject is its folder: a Cortex, or one numbered beside it
//! („05-Experimentalphysik III“ beside „19-Klassische und Quantenoptik“). Another subject's PDF
//! opens only if his own words name it, or if he chose it as a source of the running plan.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use super::{plan, whiteboards};
use crate::objekte::{self, Typ};
use crate::{dateien, pdf, Result, Vault};

/// The active subject of a turn and the others it may open PDFs of, by folder name.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Fachgrenze {
    /// Without an active subject nothing is held back.
    pub aktiv: Option<String>,
    pub erlaubt: Vec<String>,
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
        let ordner = fachordner(vault).unwrap_or_default();
        let erlaubt = lauf
            .iter()
            .flat_map(|l| &l.quellen)
            .filter_map(plan::quelle_ort)
            .filter_map(|q| plan::datei_von(vault, q).ok().flatten())
            .filter_map(|(_, ort)| fach_von(&ordner, &ort).map(str::to_string))
            .collect();
        Fachgrenze {
            aktiv: Some(aktiv),
            erlaubt,
        }
    }

    /// Also allows the subjects his own words `frage` name, by folder, title or short name.
    pub fn mit_frage(mut self, vault: &Vault, frage: &str) -> Self {
        if self.aktiv.is_none() || frage.trim().is_empty() {
            return self;
        }
        let frage = format!(" {} ", woerter(frage));
        let (faecher, _) = objekte::list(vault, Typ::Fach).unwrap_or_default();
        for (_, name) in fachordner(vault).unwrap_or_default() {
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

    /// Of `quellen` those of a subject this turn may not open, with that subject. One walk of the
    /// folders for all of them; a PDF in no subject's folder is nobody's and stays free.
    pub fn fremde(&self, vault: &Vault, quellen: &[&str]) -> Result<BTreeMap<String, String>> {
        let mut fremd = BTreeMap::new();
        let Some(aktiv) = self.aktiv.as_deref().filter(|_| !quellen.is_empty()) else {
            return Ok(fremd);
        };
        let ordner = fachordner(vault)?;
        let bestand = pdf::bestand(vault)?;
        for q in quellen {
            // A name that fits several files or none is refused where it is opened.
            let Ok(Some(f)) = pdf::fund_in(vault, q, &bestand) else {
                continue;
            };
            if let Some(fach) = fach_von(&ordner, &f.pfad) {
                if fach != aktiv && !self.erlaubt.iter().any(|e| e == fach) {
                    fremd.insert(q.to_string(), fach.to_string());
                }
            }
        }
        Ok(fremd)
    }
}

/// `05-Optik` without its sorting number: `Optik`; of a nested Cortex the last folder.
fn ohne_nummer(name: &str) -> &str {
    name.rsplit('/')
        .next()
        .unwrap_or(name)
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

/// The folders of the subjects on this device, with the name a Cortex has.
fn fachordner(vault: &Vault) -> Result<Vec<(PathBuf, String)>> {
    let nummeriert = |n: &str| n.starts_with(|c: char| c.is_ascii_digit());
    let mut out: Vec<(PathBuf, String)> = Vec::new();
    for dv in dateien::vaults(vault)? {
        let Some(wurzel) = dv.pfad.map(PathBuf::from) else {
            continue;
        };
        let cortexe = dateien::cortexe(vault, dv.id)?;
        out.extend(cortexe.iter().map(|c| (echt(&wurzel.join(c)), c.clone())));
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
                if nummeriert(&name) && pfad.is_dir() && !out.iter().any(|(p, _)| *p == pfad) {
                    // With its parent, like a Cortex: two semesters may both have a „05-Ex3“.
                    let name = if eltern.is_empty() {
                        name
                    } else {
                        format!("{eltern}/{name}")
                    };
                    out.push((pfad, name));
                }
            }
        }
    }
    Ok(out)
}

/// The subject whose folder `ort` lies in, the innermost one.
fn fach_von<'a>(ordner: &'a [(PathBuf, String)], ort: &Path) -> Option<&'a str> {
    let ort = echt(ort);
    ordner
        .iter()
        .filter(|(p, _)| ort.starts_with(p))
        .max_by_key(|(p, _)| p.components().count())
        .map(|(_, n)| n.as_str())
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

    fn jetzt() -> chrono::DateTime<chrono::FixedOffset> {
        chrono::DateTime::parse_from_rfc3339("2026-12-22T10:00:00+01:00").unwrap()
    }
}
