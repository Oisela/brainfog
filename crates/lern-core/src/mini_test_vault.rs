//! Deterministic 1-click mini test vault generator (#2723): builds a compact, self-contained
//! physics vault in an isolated empty directory without any real learner data or personal names.

use std::collections::BTreeMap;
use std::path::{Component, Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::atomic::write_atomic_new;
use crate::cortex::{Angaben, Dimension, Einheitensystem, MatheKontext, SymbolBedeutung};
use crate::error::{io, Error, Result};
use crate::frontmatter::Document;
use crate::slug::{file_name, slug};
use crate::testvault::pdf_mit_zeilen;
use crate::vault::{VaultInfo, FOLDERS, VAULT_GITIGNORE};
use crate::{Id, SCHEMA_VERSION};

/// Device identifier used for deterministic log files in the mini test vault.
pub const GERAET: &str = "mini-test";
/// Deterministic subject / Cortex folder name.
pub const FACH_ORDNER: &str = "physik-mini";
/// Deterministic PDF file name under `quellen/dateien/`.
pub const PDF_DATEI: &str = "physik-mini-skript.pdf";

// Fixed timestamp (2026-01-15T10:00:00Z) so generated IDs and logs are byte-for-byte reproducible.
const ZEIT_MS: u64 = 1_768_471_200_000;
const ZEIT_ISO: &str = "2026-01-15T10:00:00Z";
const LOG_DATEI: &str = "mini-test-2026-01.jsonl";

/// Summary returned after creating a mini test vault.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MiniTestVaultErgebnis {
    pub pfad: PathBuf,
    pub dateien: usize,
    pub fach: String,
    pub komponenten: MiniTestVaultKomponenten,
}

/// Deterministic IDs and paths of the generated components.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MiniTestVaultKomponenten {
    pub fach_id: String,
    pub cortex_ordner: String,
    pub pdf: String,
    pub uebung_id: String,
    pub lektion_id: String,
    pub altpruefung_id: String,
    pub whiteboard_id: String,
}

fn feste_id(nr: u128) -> Id {
    Id::from_parts(ZEIT_MS, nr)
}

/// Rejects parent-dir escapes, symlinks, non-directories, and non-empty directories.
fn pruefe_leeres_ziel(ziel: &Path) -> Result<()> {
    if ziel.as_os_str().is_empty() {
        return Err(Error::Rejected("Zielpfad darf nicht leer sein.".into()));
    }
    if ziel.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err(Error::Rejected("Zielpfad darf kein `..` enthalten.".into()));
    }
    match std::fs::symlink_metadata(ziel) {
        Ok(meta) => {
            if meta.file_type().is_symlink() {
                return Err(Error::Rejected(format!(
                    "{} ist ein Symlink und wird abgelehnt.",
                    ziel.display()
                )));
            }
            if !meta.is_dir() {
                return Err(Error::Rejected(format!(
                    "{} ist kein Ordner.",
                    ziel.display()
                )));
            }
            if std::fs::read_dir(ziel).map_err(io(ziel))?.next().is_some() {
                return Err(Error::Rejected(format!(
                    "{} ist nicht leer; der Mini-Test-Vault wird nur in einen leeren Ordner geschrieben.",
                    ziel.display()
                )));
            }
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => {
            return Err(Error::Io {
                path: ziel.to_path_buf(),
                source: e,
            })
        }
    }
    Ok(())
}

/// Writes `inhalt` to `pfad` atomically without clobbering any existing file or symlink.
fn schreibe_neu(pfad: &Path, inhalt: &[u8], zaehler: &mut usize) -> Result<()> {
    match write_atomic_new(pfad, inhalt) {
        Ok(()) => {
            *zaehler += 1;
            Ok(())
        }
        Err(Error::Io { source, .. }) if source.kind() == std::io::ErrorKind::AlreadyExists => {
            Err(Error::Rejected(format!(
                "{} existiert bereits und wird nicht überschrieben.",
                pfad.display()
            )))
        }
        Err(e) => Err(e),
    }
}

/// Generates a deterministic, compact physics test vault in `ziel`.
///
/// Refuses non-empty directories, symlinks, `..` path components, and never overwrites existing
/// files.
pub fn erzeuge(ziel: &Path) -> Result<MiniTestVaultErgebnis> {
    pruefe_leeres_ziel(ziel)?;
    std::fs::create_dir_all(ziel).map_err(io(ziel))?;
    if std::fs::symlink_metadata(ziel)
        .map_err(io(ziel))?
        .file_type()
        .is_symlink()
    {
        return Err(Error::Rejected(format!(
            "{} ist ein Symlink und wird abgelehnt.",
            ziel.display()
        )));
    }

    let mut dateien = 0usize;

    // 1. Base vault structure
    for ordner in FOLDERS {
        let dir = ziel.join(ordner);
        std::fs::create_dir_all(&dir).map_err(io(&dir))?;
        schreibe_neu(&dir.join(".gitkeep"), b"", &mut dateien)?;
    }

    let vault_id = feste_id(1);
    let fach_id = feste_id(2);
    let thema_id = feste_id(3);
    let knoten_id = feste_id(4);
    let lektion_id = feste_id(5);
    let uebung_id = feste_id(6);
    let altpruefung_id = feste_id(7);
    let datei_vault_id = feste_id(8);
    let cortex_id = feste_id(9);
    let brett_id = feste_id(10);
    let elem_text_id = feste_id(11);
    let elem_formel_id = feste_id(12);

    let info = VaultInfo {
        id: vault_id,
        schema: SCHEMA_VERSION,
        test: true,
    };
    let mut info_json = serde_json::to_string_pretty(&info)?;
    info_json.push('\n');
    schreibe_neu(&ziel.join("vault.json"), info_json.as_bytes(), &mut dateien)?;
    schreibe_neu(
        &ziel.join(".gitignore"),
        VAULT_GITIGNORE.as_bytes(),
        &mut dateien,
    )?;
    schreibe_neu(
        &ziel.join(".lern").join("geraet"),
        format!("{GERAET}\n").as_bytes(),
        &mut dateien,
    )?;

    // 2. Subject (physik-mini), topic, and concept node
    let fach_dir = ziel
        .join("faecher")
        .join(format!("{fach_id}-{FACH_ORDNER}"));
    let fach_md = format!(
        "---\nid: {fach_id}\ntyp: fach\nschema: {SCHEMA_VERSION}\ntitel: Physik Mini\nkurz: PM\n\
         uni: true\ndatum: 2026-06-15\n---\n\
         Synthetisches Physik-Testfach für den 1-Klick-Mini-Test-Vault. Keine echten Lerndaten.\n"
    );
    schreibe_neu(&fach_dir.join("fach.md"), fach_md.as_bytes(), &mut dateien)?;

    let thema_titel = "Harmonischer Oszillator";
    let thema_md = format!(
        "---\nid: {thema_id}\ntyp: thema\nschema: {SCHEMA_VERSION}\ntitel: {thema_titel}\n\
         fach: {fach_id}\n---\n\
         Grundlagen des harmonischen Oszillators (synthetisch).\n"
    );
    schreibe_neu(
        &fach_dir
            .join("themen")
            .join(file_name(&thema_id, thema_titel)),
        thema_md.as_bytes(),
        &mut dateien,
    )?;

    let knoten_titel = "Periodendauer des Federpendels";
    let knoten_md = format!(
        "---\nid: {knoten_id}\ntyp: knoten\nschema: {SCHEMA_VERSION}\ntitel: {knoten_titel}\n\
         art: konzept\naussage: T = 2*pi*sqrt(m/D) ist unabhängig von der Amplitude.\n\
         fach: {fach_id}\nthemen:\n- {thema_id}\n---\n\
         Synthetischer Konzeptknoten für den Mini-Test-Vault.\n"
    );
    schreibe_neu(
        &ziel
            .join("knoten")
            .join(file_name(&knoten_id, knoten_titel)),
        knoten_md.as_bytes(),
        &mut dateien,
    )?;

    // 3. Cortex with physics notation context
    let mut symbole = BTreeMap::new();
    symbole.insert(
        "D".to_string(),
        SymbolBedeutung::groesse("Federkonstante", "N/m", Dimension::neu(1, 0, -2, 0, 0)),
    );
    symbole.insert(
        "m".to_string(),
        SymbolBedeutung::groesse("Masse", "kg", Dimension::MASSE),
    );
    symbole.insert(
        "omega".to_string(),
        SymbolBedeutung::groesse("Kreisfrequenz", "1/s", Dimension::FREQUENZ),
    );
    let angaben = Angaben {
        art: "fach".into(),
        form: Some("schriftlich".into()),
        tiefe: Some("herleiten".into()),
        hilfsmittel: vec!["taschenrechner".into()],
        mathe_kontext: Some(MatheKontext {
            einheitensystem: Einheitensystem::Si,
            symbole,
            operatoren: BTreeMap::new(),
            notations_delta: vec![
                "Federkonstante als D statt k".into(),
                "Kreisfrequenz als \\omega_0 = \\sqrt{D/m}".into(),
            ],
        }),
        ..Angaben::default()
    };
    let mut cortex_doc = Document::new(cortex_id, crate::cortex::TYP, FACH_ORDNER);
    cortex_doc.set("datei_vault", datei_vault_id.to_string());
    cortex_doc.set("ordner", FACH_ORDNER);
    if let serde_yaml::Value::Mapping(m) = serde_yaml::to_value(&angaben)
        .map_err(|e| Error::Rejected(format!("Cortex-Angaben ungültig: {e}")))?
    {
        cortex_doc.meta.extend(m);
    }
    schreibe_neu(
        &ziel
            .join(crate::cortex::ORDNER)
            .join(format!("{cortex_id}-{}.md", slug(FACH_ORDNER))),
        cortex_doc.render().as_bytes(),
        &mut dateien,
    )?;

    // 4. Minimal valid text PDF readable by lopdf / pdftext (ASCII without parentheses/backslashes)
    let pdf_bytes = pdf_mit_zeilen(&[vec![
        (
            72.0,
            760.0,
            16.0,
            "Physik Mini Skript - Harmonischer Oszillator",
        ),
        (72.0, 728.0, 12.0, "Bewegungsgleichung: m * x'' = -D * x"),
        (72.0, 704.0, 12.0, "Kreisfrequenz: omega^2 = D / m"),
        (72.0, 680.0, 12.0, "Periodendauer: T = 2 * pi / omega"),
    ]]);
    schreibe_neu(
        &ziel.join("quellen").join("dateien").join(PDF_DATEI),
        &pdf_bytes,
        &mut dateien,
    )?;

    // 5. Exercise sheet (Übung)
    let uebung_titel = "Übung 1: Harmonischer Oszillator";
    let uebung_md = format!(
        "---\nid: {uebung_id}\ntyp: pruefung\nschema: {SCHEMA_VERSION}\ntitel: '{uebung_titel}'\n\
         fach: {fach_id}\nart: uebung\nabgabe: 2026-02-01\nlink: {PDF_DATEI}\n\
         unberuehrt: false\nteilaufgaben:\n\
         - nr: 1a\n  punkte: 1\n  titel: Bewegungsgleichung des Federpendels aufstellen\n  \
           themen:\n  - {thema_id}\n  hinweise:\n  - Rückstellkraft F = -D x ansetzen.\n\
         - nr: 1b\n  punkte: 1\n  titel: Periodendauer für m = 0.5 kg und D = 50 N/m berechnen\n  \
           themen:\n  - {thema_id}\n  hinweise:\n  - T = 2 pi sqrt(m/D) einsetzen.\n---\n\
         Synthetisches Übungsblatt für den Mini-Test-Vault.\n"
    );
    schreibe_neu(
        &fach_dir
            .join("pruefungen")
            .join(file_name(&uebung_id, uebung_titel)),
        uebung_md.as_bytes(),
        &mut dateien,
    )?;

    // 6. Lesson (Lektion)
    let lektion_titel = "Federpendel Einstieg";
    let lektion_md = format!(
        "---\nid: {lektion_id}\ntyp: lektion\nschema: {SCHEMA_VERSION}\ntitel: {lektion_titel}\n\
         fach: {fach_id}\nthema: {thema_id}\nknoten:\n- {knoten_id}\ndauer_min: 5\n\
         ki: geprueft\n---\n\
         Für kleine Auslenkungen schwingt ein Federpendel harmonisch mit $T = 2\\pi\\sqrt{{m/D}}$.\n\n\
         ## Verständnis {{#s-probe lehrt={knoten_id}}}\n\n\
         :::frage\nDie Amplitude wird verdoppelt. Wie ändert sich die Periodendauer $T$?\n\n\
         - [ ] $T$ verdoppelt sich.\n- [x] $T$ bleibt gleich.\n- [ ] $T$ halbiert sich.\n:::\n\n\
         :::loesung\nIn $T = 2\\pi\\sqrt{{m/D}}$ kommt die Amplitude nicht vor.\n:::\n\n\
         ## Abschluss {{#s-abschluss}}\n\n\
         :::kernaussage\nDie Periodendauer $T = 2\\pi\\sqrt{{m/D}}$ hängt nur von $m$ und $D$ ab.\n:::\n"
    );
    schreibe_neu(
        &fach_dir
            .join("lektionen")
            .join(file_name(&lektion_id, lektion_titel)),
        lektion_md.as_bytes(),
        &mut dateien,
    )?;

    // 7. Kept-back past exam (`aufgespart: true` + `unberuehrt: true` for core parser compatibility)
    let altpruefung_titel = "Altprüfung Mechanik 2025 (Mini-Test)";
    let altpruefung_md = format!(
        "---\nid: {altpruefung_id}\ntyp: pruefung\nschema: {SCHEMA_VERSION}\n\
         titel: '{altpruefung_titel}'\nfach: {fach_id}\ndatum: 2025-02-15\nart: pruefung\n\
         dauer: 60\nmax: 10\nunberuehrt: true\naufgespart: true\nteilaufgaben:\n\
         - nr: '1'\n  punkte: 4\n  titel: Bewegungsgleichung herleiten\n  familie: Schwingungen\n  \
           themen:\n  - {thema_id}\n\
         - nr: '2'\n  punkte: 6\n  titel: Energieerhaltung beim Oszillator\n  familie: Schwingungen\n  \
           themen:\n  - {thema_id}\n---\n\
         Erlaubt: Taschenrechner. Synthetische aufgesparte Altprüfung, keine echten Daten.\n\n\
         ## 1\n\nLeiten Sie die Bewegungsgleichung des Federpendels her.\n\n\
         ## 2\n\nZeigen Sie die Energieerhaltung $E = \\frac{{1}}{{2}} m \\dot{{x}}^2 + \\frac{{1}}{{2}} D x^2$.\n"
    );
    schreibe_neu(
        &fach_dir
            .join("pruefungen")
            .join(file_name(&altpruefung_id, altpruefung_titel)),
        altpruefung_md.as_bytes(),
        &mut dateien,
    )?;

    // 8. Whiteboard (valid Brett format: head + JSONL log)
    let brett_titel = "Whiteboard Federpendel";
    let brett_dir = ziel
        .join(crate::bretter::ORDNER)
        .join(format!("{brett_id}-{}", slug(brett_titel)));
    let mut brett_doc = Document::new(brett_id, "brett", brett_titel);
    brett_doc.set("fach", fach_id.to_string());
    brett_doc.set("thema", thema_id.to_string());
    brett_doc.set("cortex", FACH_ORDNER);
    schreibe_neu(
        &brett_dir.join("brett.md"),
        brett_doc.render().as_bytes(),
        &mut dateien,
    )?;

    let log_zeilen = [
        json!({
            "t": ZEIT_ISO,
            "art": "brett_lege",
            "schritt": 1,
            "wer": "tutor",
            "satz": "Ausgangspunkt: Federpendel mit Masse m und Federkonstante D.",
            "element": {
                "art": "text",
                "id": elem_text_id.to_string(),
                "x": 4,
                "y": 4,
                "text": "Harmonischer Oszillator: Rückstellkraft proportional zur Auslenkung."
            }
        }),
        json!({
            "t": ZEIT_ISO,
            "art": "brett_lege",
            "schritt": 2,
            "wer": "tutor",
            "satz": "Daraus folgt die Periodendauer.",
            "element": {
                "art": "formel",
                "id": elem_formel_id.to_string(),
                "x": 4,
                "y": 18,
                "formel": "$T = 2\\pi\\sqrt{\\frac{m}{D}}$"
            }
        }),
    ];
    let mut log_inhalt = String::new();
    for z in &log_zeilen {
        log_inhalt.push_str(&serde_json::to_string(z)?);
        log_inhalt.push('\n');
    }
    schreibe_neu(
        &brett_dir.join(LOG_DATEI),
        log_inhalt.as_bytes(),
        &mut dateien,
    )?;

    Ok(MiniTestVaultErgebnis {
        pfad: ziel.to_path_buf(),
        dateien,
        fach: FACH_ORDNER.to_string(),
        komponenten: MiniTestVaultKomponenten {
            fach_id: fach_id.to_string(),
            cortex_ordner: FACH_ORDNER.to_string(),
            pdf: PDF_DATEI.to_string(),
            uebung_id: uebung_id.to_string(),
            lektion_id: lektion_id.to_string(),
            altpruefung_id: altpruefung_id.to_string(),
            whiteboard_id: brett_id.to_string(),
        },
    })
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use super::*;
    use crate::{
        altpruefung, blatt, bretter, cortex, frontmatter, lektion, objekte, pdftext, Vault,
    };

    fn sammle_dateien(wurzel: &Path) -> BTreeMap<PathBuf, Vec<u8>> {
        fn lauf(basis: &Path, dir: &Path, out: &mut BTreeMap<PathBuf, Vec<u8>>) {
            for e in std::fs::read_dir(dir).unwrap() {
                let p = e.unwrap().path();
                if p.is_dir() {
                    lauf(basis, &p, out);
                } else {
                    let rel = p.strip_prefix(basis).unwrap().to_path_buf();
                    out.insert(rel, std::fs::read(&p).unwrap());
                }
            }
        }
        let mut out = BTreeMap::new();
        lauf(wurzel, wurzel, &mut out);
        out
    }

    #[test]
    fn determinismus_identische_struktur_und_inhalte() {
        let a = tempfile::tempdir().unwrap();
        let b = tempfile::tempdir().unwrap();
        let ziel_a = a.path().join("mini");
        let ziel_b = b.path().join("mini");

        let erg_a = erzeuge(&ziel_a).unwrap();
        let erg_b = erzeuge(&ziel_b).unwrap();

        assert_eq!(erg_a.dateien, erg_b.dateien);
        assert_eq!(erg_a.fach, erg_b.fach);
        assert_eq!(erg_a.komponenten, erg_b.komponenten);
        assert_eq!(sammle_dateien(&ziel_a), sammle_dateien(&ziel_b));
    }

    #[test]
    fn roundtrip_alle_komponenten_vom_core_parser_ladbar() {
        let dir = tempfile::tempdir().unwrap();
        let ziel = dir.path().join("mini-vault");
        let erg = erzeuge(&ziel).unwrap();

        // 1. Vault opens cleanly and is marked as test vault
        let vault = Vault::open(&ziel).unwrap();
        assert!(vault.info().test);
        assert_eq!(vault.device().unwrap().as_deref(), Some(GERAET));

        // 2. Subject + Cortex with notation
        let faecher = objekte::list(&vault, objekte::Typ::Fach).unwrap().0;
        assert_eq!(faecher.len(), 1);
        assert_eq!(
            faecher[0].id().unwrap().to_string(),
            erg.komponenten.fach_id
        );

        let cortexe = cortex::alle(&vault).unwrap();
        assert_eq!(cortexe.len(), 1);
        assert_eq!(cortexe[0].ordner, FACH_ORDNER);
        let mk = cortexe[0].angaben.mathe_kontext.as_ref().unwrap();
        assert_eq!(mk.einheitensystem, Einheitensystem::Si);
        assert!(mk.symbole.contains_key("D"));
        assert!(!mk.notations_delta.is_empty());

        // 3. Valid text PDF readable by pdftext::sofort (lopdf)
        let (kopf, seiten) = pdftext::sofort(&vault, PDF_DATEI, 1, 5)
            .unwrap()
            .expect("PDF muss lesbar sein");
        assert_eq!(kopf.seiten, 1);
        assert_eq!(seiten.len(), 1);
        assert!(
            seiten[0].text.contains("Harmonischer Oszillator")
                && seiten[0].text.contains("omega^2 = D / m")
                && seiten[0].text.contains("T = 2 * pi / omega"),
            "unerwarteter PDF-Text: {}",
            seiten[0].text
        );

        // 4. Exercise sheet (Übung)
        let blaetter = blatt::alle_blaetter(
            &vault,
            chrono::NaiveDate::from_ymd_opt(2026, 1, 20).unwrap(),
        )
        .unwrap();
        assert_eq!(blaetter.len(), 1);
        assert_eq!(blaetter[0].1.id, erg.komponenten.uebung_id);
        assert_eq!(blaetter[0].1.teile.len(), 2);

        // 5. Lesson (Lektion)
        let lektionen = objekte::list(&vault, objekte::Typ::Lektion).unwrap().0;
        assert_eq!(lektionen.len(), 1);
        let lektion_text = std::fs::read_to_string(&lektionen[0].path).unwrap();
        let geladen = lektion::lade(&lektion_text).expect("Lektion muss fehlerfrei laden");
        assert_eq!(geladen.schritte.len(), 2);
        let befunde = lektion::pruefe_lektion(Some(&vault), &lektionen[0].path);
        assert!(
            befunde
                .iter()
                .all(|b| b.schwere != lektion::Schwere::Fehler),
            "Lektion hat Prüffehler: {befunde:?}"
        );

        // 6. Past exam with aufgespart: true and unberuehrt: true
        let fach_dir = faecher[0].path.parent().unwrap();
        let (pruefungen, kaputt) = altpruefung::lade_fach(fach_dir).unwrap();
        assert!(kaputt.is_empty(), "Kaputte Prüfungen: {kaputt:?}");
        let alt = pruefungen
            .iter()
            .find(|p| p.id.to_string() == erg.komponenten.altpruefung_id)
            .expect("Altprüfung muss geladen werden");
        assert!(alt.unberuehrt);
        assert_eq!(alt.art, altpruefung::Art::Pruefung);
        assert_eq!(alt.teilaufgaben.len(), 2);
        let alt_pfad = objekte::find(&vault, alt.id).unwrap().unwrap().path;
        let alt_doc = frontmatter::read(&alt_pfad).unwrap();
        assert!(altpruefung::verdeckt(&alt_doc));
        assert_eq!(
            alt_doc.meta.get("aufgespart"),
            Some(&serde_yaml::Value::Bool(true))
        );

        // 7. Whiteboard (Brett)
        let liste = bretter::liste(&vault).unwrap();
        assert_eq!(liste.len(), 1);
        assert_eq!(liste[0].id, erg.komponenten.whiteboard_id);
        let stand = bretter::lesen(&vault, &erg.komponenten.whiteboard_id).unwrap();
        assert_eq!(stand.elemente.len(), 2);
        let (_, brett_befunde) = bretter::pruefe(&vault).unwrap();
        assert!(
            brett_befunde.is_empty(),
            "Whiteboard hat Prüfbefunde: {brett_befunde:?}"
        );
    }

    #[test]
    fn lehnt_nicht_leeren_ordner_und_ueberschreiben_ab() {
        let dir = tempfile::tempdir().unwrap();
        let ziel = dir.path().join("nicht-leer");
        std::fs::create_dir_all(&ziel).unwrap();
        let sentinel = ziel.join("wichtig.md");
        std::fs::write(&sentinel, "unveraendert").unwrap();

        let err = erzeuge(&ziel).unwrap_err();
        assert!(matches!(err, Error::Rejected(_)), "{err:?}");
        assert_eq!(std::fs::read_to_string(&sentinel).unwrap(), "unveraendert");
    }

    #[test]
    fn lehnt_parent_dir_und_datei_als_ziel_ab() {
        let dir = tempfile::tempdir().unwrap();
        let datei = dir.path().join("datei.txt");
        std::fs::write(&datei, "x").unwrap();

        assert!(matches!(erzeuge(&datei), Err(Error::Rejected(_))));
        assert!(matches!(
            erzeuge(&dir.path().join("a").join("..").join("b")),
            Err(Error::Rejected(_))
        ));
    }

    #[cfg(unix)]
    #[test]
    fn lehnt_symlink_als_ziel_ab() {
        let dir = tempfile::tempdir().unwrap();
        let echt = dir.path().join("echt");
        std::fs::create_dir_all(&echt).unwrap();
        let link = dir.path().join("link");
        std::os::unix::fs::symlink(&echt, &link).unwrap();

        assert!(matches!(erzeuge(&link), Err(Error::Rejected(_))));
        assert!(std::fs::read_dir(&echt).unwrap().next().is_none());
    }
}
