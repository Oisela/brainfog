//! Safe LaTeX project creation, loading, and PDF export within the open vault
//! (and configured Datei-Vaults), keeping build artifacts isolated under `.lern/tex-build/`.

use std::io::Read;
use std::path::{Component, Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::atomic::{write_atomic, write_atomic_new};
use crate::error::{io, Error, Result};
use crate::latex::compiler::{
    build_ordner, ist_gueltiges_pdf, projekt_id, pruefe_hauptdatei, synctex_datei,
};
use crate::latex::gliederung::{gliederung, Abschnitt};
use crate::latex::vorlagen::{self, VorlageArt};
use crate::Vault;

const MAX_TEX_BYTES: u64 = 10 * 1024 * 1024;
const MAX_PROJEKT_DATEIEN: usize = 500;
const MAX_TIEFE: usize = 6;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LatexProjekt {
    pub projekt_id: String,
    pub projekt_ordner: PathBuf,
    pub build_ordner: PathBuf,
    /// Project-relative main `.tex` file (e.g. `main.tex`).
    pub hauptdatei: String,
    /// Project-relative `.tex` file that was opened (may be a subfile via `\input`).
    pub aktive_datei: String,
    /// UTF-8 contents of `aktive_datei`.
    pub inhalt: String,
    /// Sorted project-relative file list (`.tex`, `.bib`, `bilder/...`).
    pub dateien: Vec<String>,
    /// Extracted heading outline of `aktive_datei`.
    pub gliederung: Vec<Abschnitt>,
    /// Existing compiled preview PDF inside `build_ordner`, if already built.
    pub pdf_pfad: Option<PathBuf>,
    /// Existing SyncTeX file inside `build_ordner`, if already built.
    pub synctex_pfad: Option<PathBuf>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PdfExportErgebnis {
    pub pfad: PathBuf,
    pub bytes: usize,
}

/// Validates that `eingabe` stays strictly inside the open vault or one of its configured
/// Datei-Vaults, rejecting path traversal (`..`), escaping symlinks, and `.git`/`.lern`.
pub fn pfad_sicher_im_vault(
    vault: &Vault,
    eingabe: &Path,
    muss_existieren: bool,
) -> Result<PathBuf> {
    let text = eingabe.to_string_lossy();
    if text.trim().is_empty() || text.contains('\0') {
        return Err(Error::Rejected("Ungültiger Pfad.".into()));
    }
    if eingabe
        .components()
        .any(|c| matches!(c, Component::ParentDir))
    {
        return Err(Error::Rejected(
            "Pfad darf den Vault nicht verlassen (`..` ist unzulässig).".into(),
        ));
    }

    let kandidat = if eingabe.is_absolute() {
        eingabe.to_path_buf()
    } else {
        vault.root().join(eingabe)
    };

    let wurzeln = erlaubte_wurzeln(vault)?;
    if muss_existieren {
        let canon = std::fs::canonicalize(&kandidat).map_err(io(&kandidat))?;
        pruefe_in_wurzeln(&canon, &wurzeln)?;
        return Ok(canon);
    }

    // Walk up to the deepest existing ancestor so symlinks on existing prefixes are checked.
    let mut existierend = kandidat.as_path();
    let mut rest = Vec::new();
    while !existierend.exists() {
        let Some(name) = existierend.file_name() else {
            return Err(Error::Rejected(
                "Zielpfad hat keinen vorhandenen Basisordner im Vault.".into(),
            ));
        };
        rest.push(name.to_os_string());
        existierend = existierend
            .parent()
            .ok_or_else(|| Error::Rejected("Zielpfad liegt außerhalb des Vaults.".into()))?;
    }
    rest.reverse();

    let mut ziel = std::fs::canonicalize(existierend).map_err(io(existierend))?;
    pruefe_in_wurzeln(&ziel, &wurzeln)?;
    for seg in rest {
        let s = seg.to_string_lossy();
        if s.is_empty() || s == "." || s == ".." || s == ".git" || s == ".lern" {
            return Err(Error::Rejected(format!("Unzulässiger Ordnername: {s}")));
        }
        ziel.push(seg);
    }
    pruefe_in_wurzeln(&ziel, &wurzeln)?;
    Ok(ziel)
}

fn erlaubte_wurzeln(vault: &Vault) -> Result<Vec<PathBuf>> {
    let mut out = vec![std::fs::canonicalize(vault.root()).map_err(io(vault.root()))?];
    if let Ok(ds) = crate::dateien::vaults(vault) {
        for d in ds {
            if let Some(p) = d.pfad {
                if let Ok(c) = std::fs::canonicalize(Path::new(&p)) {
                    if !out.contains(&c) {
                        out.push(c);
                    }
                }
            }
        }
    }
    Ok(out)
}

fn pruefe_in_wurzeln(pfad: &Path, wurzeln: &[PathBuf]) -> Result<()> {
    for wurzel in wurzeln {
        if let Ok(rel) = pfad.strip_prefix(wurzel) {
            if rel
                .components()
                .any(|c| matches!(c, Component::Normal(s) if s == ".git" || s == ".lern"))
            {
                return Err(Error::Rejected(
                    "Zugriff auf interne Vault-Ordner (`.git` / `.lern`) ist nicht erlaubt.".into(),
                ));
            }
            return Ok(());
        }
    }
    Err(Error::Rejected(
        "Pfad liegt außerhalb des geöffneten Vaults.".into(),
    ))
}

/// Creates a new LaTeX project folder with `main.tex`, optional `literatur.bib`, and `bilder/`
/// from one of the built-in L1 starter templates. Never overwrites an existing `main.tex`.
pub fn projekt_anlegen(
    vault: &Vault,
    ziel_ordner: &Path,
    titel: &str,
    vorlage_art: VorlageArt,
) -> Result<LatexProjekt> {
    let projekt_dir = pfad_sicher_im_vault(vault, ziel_ordner, false)?;
    let vorlage = vorlagen::erzeugen(vorlage_art, titel);
    let haupt = projekt_dir.join(vorlage.hauptdatei);
    if haupt.exists() {
        return Err(Error::Rejected(format!(
            "In diesem Ordner existiert bereits eine `{}`.",
            vorlage.hauptdatei
        )));
    }

    std::fs::create_dir_all(projekt_dir.join("bilder")).map_err(io(&projekt_dir))?;
    write_atomic_new(&haupt, vorlage.inhalt.as_bytes())?;
    if let Some(bib) = vorlage.literatur_bib {
        let bib_pfad = projekt_dir.join("literatur.bib");
        if !bib_pfad.exists() {
            write_atomic_new(&bib_pfad, bib.as_bytes())?;
        }
    }
    projekt_laden(vault, &projekt_dir)
}

/// Resolves a vault-safe `.tex` file or project folder into `(projekt_ordner, hauptdatei, aktive_datei)`.
pub fn projekt_aufloesen(
    vault: &Vault,
    pfad: &Path,
    hauptdatei_override: Option<&str>,
) -> Result<(PathBuf, String, String)> {
    let echt = pfad_sicher_im_vault(vault, pfad, true)?;
    let (projekt_ordner, aktive_datei) = if echt.is_dir() {
        (echt, None)
    } else if echt.is_file() {
        let name = echt
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or_else(|| Error::Rejected("Ungültiger Dateiname.".into()))?;
        if !name.to_ascii_lowercase().ends_with(".tex") {
            return Err(Error::Rejected(
                "Es können nur `.tex`-Dateien oder Projektordner geöffnet werden.".into(),
            ));
        }
        let ordner = echt
            .parent()
            .ok_or_else(|| Error::Rejected("Datei hat keinen Projektordner.".into()))?
            .to_path_buf();
        let wurzeln = erlaubte_wurzeln(vault)?;
        pruefe_in_wurzeln(&ordner, &wurzeln)?;
        // Subfiles like `kapitel/einleitung.tex` without `\documentclass`: detect `../main.tex`.
        if !enthaelt_documentclass(&echt) && !ordner.join("main.tex").is_file() {
            if let (Some(ober), Some(unter)) =
                (ordner.parent(), ordner.file_name().and_then(|n| n.to_str()))
            {
                if ober.join("main.tex").is_file() && pruefe_in_wurzeln(ober, &wurzeln).is_ok() {
                    (ober.to_path_buf(), Some(format!("{unter}/{name}")))
                } else {
                    (ordner, Some(name.to_string()))
                }
            } else {
                (ordner, Some(name.to_string()))
            }
        } else {
            (ordner, Some(name.to_string()))
        }
    } else {
        return Err(Error::Rejected("Pfad ist weder Datei noch Ordner.".into()));
    };

    let hauptdatei = match hauptdatei_override {
        Some(h) => {
            let norm = pruefe_hauptdatei(h)?;
            let voll = std::fs::canonicalize(projekt_ordner.join(&norm))
                .map_err(io(projekt_ordner.join(&norm)))?;
            if !voll.starts_with(&projekt_ordner) || !voll.is_file() {
                return Err(Error::Rejected(
                    "Gewählte Hauptdatei liegt außerhalb des Projektordners.".into(),
                ));
            }
            norm
        }
        None => finde_hauptdatei(&projekt_ordner, aktive_datei.as_deref())?,
    };
    let aktiv = aktive_datei.unwrap_or_else(|| hauptdatei.clone());
    Ok((projekt_ordner, hauptdatei, aktiv))
}

/// Loads a LaTeX project (from either its folder or a `.tex` file inside it).
pub fn projekt_laden(vault: &Vault, pfad: &Path) -> Result<LatexProjekt> {
    let (projekt_ordner, hauptdatei, aktive_datei) = projekt_aufloesen(vault, pfad, None)?;
    let aktiv_pfad = projekt_ordner.join(&aktive_datei);
    let inhalt = lies_text_begrenzt(&aktiv_pfad, MAX_TEX_BYTES)?;
    let abschnitte = gliederung(&inhalt);
    let dateien = sammle_projekt_dateien(&projekt_ordner)?;

    let id = projekt_id(&projekt_ordner);
    let build = build_ordner(vault, &id)?;
    let stem = Path::new(&hauptdatei)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("main");
    let pdf_kandidat = build.join(format!("{stem}.pdf"));
    let pdf_pfad = ist_gueltiges_pdf(&pdf_kandidat).then_some(pdf_kandidat);
    let synctex_pfad = synctex_datei(&build, &hauptdatei);

    Ok(LatexProjekt {
        projekt_id: id,
        projekt_ordner,
        build_ordner: build,
        hauptdatei,
        aktive_datei,
        inhalt,
        dateien,
        gliederung: abschnitte,
        pdf_pfad,
        synctex_pfad,
    })
}

/// Exports the compiled preview PDF from `<vault>/.lern/tex-build/<projekt-id>/` atomically
/// to a validated `.pdf` destination inside the vault (or a configured Datei-Vault).
pub fn pdf_exportieren(
    vault: &Vault,
    projekt_pfad: &Path,
    hauptdatei_override: Option<&str>,
    ziel_pfad: &Path,
) -> Result<PdfExportErgebnis> {
    let (projekt_ordner, hauptdatei, _) =
        projekt_aufloesen(vault, projekt_pfad, hauptdatei_override)?;
    let ziel = pfad_sicher_im_vault(vault, ziel_pfad, false)?;
    if !ziel
        .to_string_lossy()
        .to_ascii_lowercase()
        .ends_with(".pdf")
    {
        return Err(Error::Rejected(
            "Zielpfad für den PDF-Export muss auf `.pdf` enden.".into(),
        ));
    }

    let quelle = vorschau_pfad(vault, &projekt_ordner, &hauptdatei)?;
    let bytes = std::fs::read(&quelle).map_err(io(&quelle))?;
    let groesse = bytes.len();
    write_atomic(&ziel, &bytes)?;
    Ok(PdfExportErgebnis {
        pfad: ziel,
        bytes: groesse,
    })
}

/// The valid preview PDF of the last build of `projekt_pfad` (the main file as set or found).
pub fn vorschau_pdf(
    vault: &Vault,
    projekt_pfad: &Path,
    hauptdatei_override: Option<&str>,
) -> Result<PathBuf> {
    let (projekt_ordner, hauptdatei, _) =
        projekt_aufloesen(vault, projekt_pfad, hauptdatei_override)?;
    vorschau_pfad(vault, &projekt_ordner, &hauptdatei)
}

fn vorschau_pfad(vault: &Vault, projekt_ordner: &Path, hauptdatei: &str) -> Result<PathBuf> {
    let build = build_ordner(vault, &projekt_id(projekt_ordner))?;
    let stem = Path::new(hauptdatei)
        .file_stem()
        .and_then(|s| s.to_str())
        .ok_or_else(|| Error::Rejected("Ungültiger Hauptdatei-Name.".into()))?;
    let quelle = build.join(format!("{stem}.pdf"));
    if !ist_gueltiges_pdf(&quelle) {
        return Err(Error::Rejected(
            "Noch kein gültiges PDF vorhanden. Bitte zuerst kompilieren.".into(),
        ));
    }
    Ok(quelle)
}

fn finde_hauptdatei(projekt_ordner: &Path, aktive_datei: Option<&str>) -> Result<String> {
    if let Some(aktiv) = aktive_datei {
        if enthaelt_documentclass(&projekt_ordner.join(aktiv)) {
            return Ok(aktiv.to_string());
        }
    }
    if projekt_ordner.join("main.tex").is_file() {
        return Ok("main.tex".to_string());
    }
    let mut tex_dateien: Vec<String> = std::fs::read_dir(projekt_ordner)
        .map_err(io(projekt_ordner))?
        .filter_map(std::result::Result::ok)
        .filter(|e| e.file_type().is_ok_and(|t| t.is_file()))
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| n.to_ascii_lowercase().ends_with(".tex") && !n.starts_with('-'))
        .collect();
    tex_dateien.sort();

    if let Some(gefunden) = tex_dateien
        .iter()
        .find(|n| enthaelt_documentclass(&projekt_ordner.join(n)))
    {
        return Ok(gefunden.clone());
    }
    if let Some(aktiv) = aktive_datei {
        return Ok(aktiv.to_string());
    }
    tex_dateien
        .into_iter()
        .next()
        .ok_or_else(|| Error::Rejected("Kein `.tex`-Dokument in diesem Ordner gefunden.".into()))
}

fn enthaelt_documentclass(pfad: &Path) -> bool {
    let Ok(f) = std::fs::File::open(pfad) else {
        return false;
    };
    let mut bytes = Vec::new();
    if f.take(16 * 1024).read_to_end(&mut bytes).is_err() {
        return false;
    }
    let buf = String::from_utf8_lossy(&bytes);
    buf.lines().any(|z| {
        let sauber = z.trim_start_matches(|c: char| c.is_whitespace() || c == '\u{FEFF}');
        !sauber.starts_with('%') && sauber.contains("\\documentclass")
    })
}

fn lies_text_begrenzt(pfad: &Path, limit: u64) -> Result<String> {
    let meta = std::fs::metadata(pfad).map_err(io(pfad))?;
    if meta.len() > limit {
        return Err(Error::Rejected("LaTeX-Datei ist zu groß zum Laden.".into()));
    }
    std::fs::read_to_string(pfad).map_err(io(pfad))
}

fn sammle_projekt_dateien(projekt_ordner: &Path) -> Result<Vec<String>> {
    let mut out = Vec::new();
    sammle_rekursiv(projekt_ordner, projekt_ordner, 0, &mut out)?;
    out.sort();
    Ok(out)
}

fn sammle_rekursiv(
    basis: &Path,
    aktuell: &Path,
    tiefe: usize,
    out: &mut Vec<String>,
) -> Result<()> {
    if tiefe > MAX_TIEFE || out.len() >= MAX_PROJEKT_DATEIEN {
        return Ok(());
    }
    let eintraege = std::fs::read_dir(aktuell).map_err(io(aktuell))?;
    for eintrag in eintraege.filter_map(std::result::Result::ok) {
        if out.len() >= MAX_PROJEKT_DATEIEN {
            break;
        }
        let name = eintrag.file_name();
        let name_s = name.to_string_lossy();
        if name_s.starts_with('.') {
            continue;
        }
        let Ok(ft) = eintrag.file_type() else {
            continue;
        };
        if ft.is_symlink() {
            continue;
        }
        let pfad = eintrag.path();
        if ft.is_dir() {
            sammle_rekursiv(basis, &pfad, tiefe + 1, out)?;
        } else if ft.is_file() {
            if let Ok(rel) = pfad.strip_prefix(basis) {
                let s = rel.to_string_lossy().replace('\\', "/");
                out.push(s);
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn creates_and_loads_latex_project_from_template_with_outline() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = Vault::init(tmp.path()).unwrap();

        let p = projekt_anlegen(
            &vault,
            Path::new("notizen/labor-1"),
            "Optik Versuch 1",
            VorlageArt::Laborprotokoll,
        )
        .unwrap();

        assert_eq!(p.hauptdatei, "main.tex");
        assert_eq!(p.aktive_datei, "main.tex");
        assert!(p.inhalt.contains(r"\title{Optik Versuch 1}"));
        assert!(p.dateien.contains(&"main.tex".to_string()));
        assert!(p.dateien.contains(&"literatur.bib".to_string()));
        assert!(p.projekt_ordner.join("bilder").is_dir());
        assert!(!p.gliederung.is_empty());
        assert!(p
            .build_ordner
            .starts_with(vault.root().join(".lern").join("tex-build")));

        // Creating again in the same folder refuses to overwrite main.tex.
        assert!(projekt_anlegen(
            &vault,
            Path::new("notizen/labor-1"),
            "Andere",
            VorlageArt::Minimal
        )
        .is_err());

        // Loading by file path also works.
        let geladen = projekt_laden(&vault, &p.projekt_ordner.join("main.tex")).unwrap();
        assert_eq!(geladen.projekt_id, p.projekt_id);
        assert_eq!(geladen.hauptdatei, "main.tex");

        // Loading an `\input` subfile detects parent `main.tex` as hauptdatei.
        let kapitel = p.projekt_ordner.join("kapitel");
        std::fs::create_dir_all(&kapitel).unwrap();
        std::fs::write(kapitel.join("einleitung.tex"), "\\section{Intro}\nText.\n").unwrap();
        let sub = projekt_laden(&vault, &kapitel.join("einleitung.tex")).unwrap();
        assert_eq!(sub.projekt_id, p.projekt_id);
        assert_eq!(sub.hauptdatei, "main.tex");
        assert_eq!(sub.aktive_datei, "kapitel/einleitung.tex");
        assert_eq!(sub.gliederung.len(), 1);
        assert_eq!(sub.gliederung[0].titel, "Intro");
    }

    #[test]
    fn path_safety_rejects_escape_and_internal_vault_dirs() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = Vault::init(tmp.path()).unwrap();
        let aussen = tempfile::tempdir().unwrap();

        assert!(pfad_sicher_im_vault(&vault, Path::new("../aussen"), false).is_err());
        assert!(pfad_sicher_im_vault(&vault, aussen.path(), false).is_err());
        assert!(pfad_sicher_im_vault(&vault, Path::new(".lern/tex-build"), false).is_err());
        assert!(pfad_sicher_im_vault(&vault, Path::new(".git/config"), false).is_err());

        #[cfg(unix)]
        {
            let link = vault.root().join("notizen").join("flucht");
            std::os::unix::fs::symlink(aussen.path(), &link).unwrap();
            assert!(pfad_sicher_im_vault(&vault, &link, true).is_err());
            assert!(pfad_sicher_im_vault(&vault, &link.join("neu"), false).is_err());
        }
    }

    #[test]
    fn pdf_export_copies_built_pdf_atomically_within_vault_and_blocks_outside() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = Vault::init(tmp.path()).unwrap();
        let p = projekt_anlegen(
            &vault,
            Path::new("notizen/abgabe"),
            "Blatt 1",
            VorlageArt::Hausuebung,
        )
        .unwrap();

        // Without a built PDF, export fails clearly.
        assert!(pdf_exportieren(
            &vault,
            &p.projekt_ordner,
            None,
            Path::new("notizen/abgabe/blatt1.pdf")
        )
        .is_err());

        // Truncated PDF (header without %%EOF) must be rejected by load and export.
        std::fs::create_dir_all(&p.build_ordner).unwrap();
        std::fs::write(
            p.build_ordner.join("main.pdf"),
            b"%PDF-1.4\n%abgeschnitten\n",
        )
        .unwrap();
        assert!(projekt_laden(&vault, &p.projekt_ordner)
            .unwrap()
            .pdf_pfad
            .is_none());
        assert!(pdf_exportieren(
            &vault,
            &p.projekt_ordner,
            None,
            Path::new("notizen/abgabe/blatt1.pdf")
        )
        .is_err());

        // Place a valid preview PDF in the isolated build directory.
        let pdf_daten = b"%PDF-1.4\n%test\n%%EOF\n";
        std::fs::write(p.build_ordner.join("main.pdf"), pdf_daten).unwrap();
        assert!(projekt_laden(&vault, &p.projekt_ordner)
            .unwrap()
            .pdf_pfad
            .is_some());

        let exp = pdf_exportieren(
            &vault,
            &p.projekt_ordner,
            None,
            Path::new("notizen/abgabe/blatt1.pdf"),
        )
        .unwrap();
        assert_eq!(exp.bytes, pdf_daten.len());
        assert_eq!(std::fs::read(&exp.pfad).unwrap(), pdf_daten);

        // Non-PDF extension and paths outside vault are rejected.
        assert!(pdf_exportieren(
            &vault,
            &p.projekt_ordner,
            None,
            Path::new("notizen/abgabe/blatt1.txt")
        )
        .is_err());
        let aussen = tempfile::tempdir().unwrap();
        assert!(pdf_exportieren(
            &vault,
            &p.projekt_ordner,
            None,
            &aussen.path().join("escape.pdf")
        )
        .is_err());
    }

    #[test]
    fn documentclass_detection_handles_empty_bom_and_16kib_utf8_boundary() {
        let tmp = tempfile::tempdir().unwrap();

        let leer = tmp.path().join("leer.tex");
        std::fs::write(&leer, "").unwrap();
        assert!(!enthaelt_documentclass(&leer));

        // BOM before `% \documentclass` must still be recognized as a comment.
        let bom_kommentar = tmp.path().join("bom_kommentar.tex");
        std::fs::write(
            &bom_kommentar,
            "\u{FEFF}% \\documentclass{article}\r\n\\section{A}\r\n",
        )
        .unwrap();
        assert!(!enthaelt_documentclass(&bom_kommentar));

        // Multi-byte UTF-8 character (`🧪`, 4 bytes) straddling the 16 KiB boundary must not
        // break UTF-8 decoding or hide `\documentclass`.
        let grenze = tmp.path().join("grenze.tex");
        let mut inhalt = String::from("\u{FEFF}\\documentclass{article}\r\n");
        let ziel: usize = 16 * 1024 - 2;
        inhalt.push_str(&"a".repeat(ziel.saturating_sub(inhalt.len())));
        inhalt.push_str("🧪αü\n");
        std::fs::write(&grenze, &inhalt).unwrap();
        assert!(enthaelt_documentclass(&grenze));
    }
}
