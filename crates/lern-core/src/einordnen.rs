//! "Ordner einordnen lassen" (0.5, D7): Claude proposes kind and origin for the files of one
//! folder of a Datei-Vault. The core decides what the model sees (paths only, never contents, one
//! folder at a time) and checks what comes back; nothing is stored until the user confirms each
//! file through [`dateien::claude_uebernehmen`].

use serde::Serialize;
use serde_json::{json, Value};

use crate::dateien::{self, MAX_HERKUNFT, WAEHLBAR};
use crate::error::Error;
use crate::ki::{self, Prompt};
use crate::{Id, Vault};

pub const PROMPT_NAME: &str = "einordnen";
pub const STANDARD_PROMPT: &str = include_str!("ki/einordnen.md");
pub const WERKZEUG: &str = "einordnen";
/// Files per call. shortcut: a bigger folder is done in turns, files without a kind first.
pub const MAX_DATEIEN: usize = 200;

/// What one call is about.
#[derive(Debug, Clone)]
pub struct Auftrag {
    pub vault: Id,
    pub ordner: String,
    /// Files the model sees: ID and path relative to the Datei-Vault.
    pub dateien: Vec<(Id, String)>,
    /// Files of the folder left for the next turn.
    pub mehr: usize,
    pub prompt: Prompt,
    pub kontext: String,
}

/// One proposal, checked, not stored.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "EinordnenVorschlag.ts"))]
pub struct EinordnenVorschlag {
    pub kennung: Id,
    pub pfad: String,
    pub art: String,
    pub herkunft: Option<String>,
}

fn abgelehnt(text: impl Into<String>) -> Error {
    Error::Rejected(text.into())
}

/// The files of `ordner` (with its subfolders) the tutor may read, those without a kind first.
pub fn auftrag(v: &Vault, vault: Id, ordner: &str) -> ki::Result<Auftrag> {
    if ordner.is_empty() {
        // The top level is every folder at once.
        return Err(abgelehnt("Wähle einen Ordner, nicht die oberste Ebene.").into());
    }
    let praefix = format!("{ordner}/");
    let mut dateien = Vec::new();
    let darf = dateien::lesen_erlaubt(v, vault)?;
    let verdeckt = crate::steuerung::zurueckgehaltene_pdfs(v)?;
    let tutor_darf = dateien::tutor_darf(v)?;
    let wurzel = dateien::wurzel(v, vault).ok();
    for d in dateien::dateien(v, vault)? {
        if !d.pfad.starts_with(&praefix) {
            continue;
        }
        let eltern = d.pfad.rsplit_once('/').map_or("", |(o, _)| o);
        if !darf(eltern) || crate::steuerung::pdf_verdeckt(&verdeckt, &d.pfad) {
            continue;
        }
        if let Some(ref w) = wurzel {
            let ort = w.join(&d.pfad);
            let echt = ort.canonicalize().unwrap_or(ort);
            if !tutor_darf(&echt)
                || echt.file_name().is_some_and(|n| {
                    crate::steuerung::pdf_verdeckt(&verdeckt, &n.to_string_lossy())
                })
            {
                continue;
            }
        }
        dateien.push(d);
    }
    if dateien.is_empty() {
        return Err(
            abgelehnt("In diesem Ordner gibt es keine Dateien, die der Tutor lesen darf.").into(),
        );
    }
    // Stable: within each group the paths stay sorted.
    dateien.sort_by_key(|d| d.art.is_some());
    let mehr = dateien.len().saturating_sub(MAX_DATEIEN);
    dateien.truncate(MAX_DATEIEN);
    let mut kontext = format!("Ordner: {ordner}\n\n");
    for d in &dateien {
        kontext.push_str(&format!("- {}\n", d.pfad));
    }
    Ok(Auftrag {
        vault,
        ordner: ordner.to_string(),
        dateien: dateien.into_iter().map(|d| (d.kennung, d.pfad)).collect(),
        mehr,
        prompt: ki::lade_prompt_mit(v, PROMPT_NAME, STANDARD_PROMPT)?,
        kontext,
    })
}

/// The tool of the call; [`annehmen`] checks its input again, the schema is only a guide.
pub fn werkzeug() -> Value {
    json!([{
        "name": WERKZEUG,
        "description": "Gibt die Vorschläge für die Dateien des Ordners ab. Genau einmal aufrufen.",
        "input_schema": {
            "type": "object",
            "additionalProperties": false,
            "required": ["dateien"],
            "properties": {
                "dateien": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "additionalProperties": false,
                        "required": ["pfad", "art"],
                        "properties": {
                            "pfad": {"type": "string", "description": "genau wie in der Liste"},
                            "art": {"type": "string", "enum": WAEHLBAR},
                            "herkunft": {"type": "string", "description": "kurz, leer wenn unklar"},
                        },
                    },
                },
            },
        },
    }])
}

/// Keeps the proposals that name a file of the call and an allowed kind, at most one per file;
/// an origin that is too long or not one line is dropped, not the proposal. Nothing usable is an
/// error: the call brought nothing to confirm.
pub fn annehmen(auftrag: &Auftrag, eingabe: &Value) -> crate::Result<Vec<EinordnenVorschlag>> {
    let mut out: Vec<EinordnenVorschlag> = Vec::new();
    for e in eingabe["dateien"].as_array().into_iter().flatten() {
        let (Some(pfad), Some(art)) = (e["pfad"].as_str(), e["art"].as_str()) else {
            continue;
        };
        let Some((kennung, _)) = auftrag.dateien.iter().find(|(_, p)| p == pfad) else {
            continue;
        };
        if !WAEHLBAR.contains(&art) || out.iter().any(|v| v.kennung == *kennung) {
            continue;
        }
        let herkunft = e["herkunft"]
            .as_str()
            .map(str::trim)
            .filter(|h| {
                !h.is_empty() && h.chars().count() <= MAX_HERKUNFT && !h.contains(char::is_control)
            })
            .map(str::to_string);
        out.push(EinordnenVorschlag {
            kennung: *kennung,
            pfad: pfad.to_string(),
            art: art.to_string(),
            herkunft,
        });
    }
    if out.is_empty() {
        return Err(abgelehnt(
            "Das Modell hat keinen gültigen Vorschlag abgegeben.",
        ));
    }
    out.sort_by(|a, b| a.pfad.cmp(&b.pfad));
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dateien::Schalter;
    use std::path::Path;

    fn aufbau() -> (tempfile::TempDir, tempfile::TempDir, Vault, Id) {
        let g = tempfile::tempdir().unwrap();
        let v = Vault::init(g.path()).unwrap();
        v.set_device("pc").unwrap();
        let drive = tempfile::tempdir().unwrap();
        for rel in [
            "T3/Skript.pdf",
            "T3/Blatt 1.pdf",
            "T3/privat/Tagebuch.md",
            "Optik/Klausur.pdf",
        ] {
            let p = drive.path().join(rel);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(p, rel).unwrap();
        }
        let id = dateien::einrichten(&v, drive.path()).unwrap().id;
        dateien::einlesen(&v, id).unwrap();
        (g, drive, v, id)
    }

    fn kennung(v: &Vault, id: Id, pfad: &str) -> Id {
        dateien::dateien(v, id)
            .unwrap()
            .into_iter()
            .find(|d| d.pfad == pfad)
            .unwrap()
            .kennung
    }

    #[test]
    fn the_call_sees_one_folder_without_what_the_tutor_may_not_read() {
        let (_g, _d, v, id) = aufbau();
        dateien::schalter_setzen(&v, id, "T3/privat", Schalter::Lesen, false).unwrap();
        let a = auftrag(&v, id, "T3").unwrap();
        let pfade: Vec<&str> = a.dateien.iter().map(|(_, p)| p.as_str()).collect();
        assert_eq!(pfade, ["T3/Blatt 1.pdf", "T3/Skript.pdf"]);
        assert!(a.kontext.contains("- T3/Skript.pdf") && !a.kontext.contains("Optik"));
        assert_eq!(a.mehr, 0);
        assert!(
            auftrag(&v, id, "").is_err(),
            "never the whole vault at once"
        );
        assert!(auftrag(&v, id, "T3/privat").is_err());
    }

    #[test]
    fn auftrag_skips_held_back_exam_pdfs_and_locked_symlinks() {
        let (_g, drive, v, id) = aufbau();
        dateien::schalter_setzen(&v, id, "T3/privat", Schalter::Lesen, false).unwrap();
        let geheim = drive.path().join("T3/Klausur_2025.pdf");
        std::fs::write(&geheim, b"%PDF-1.4\n").unwrap();
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&geheim, drive.path().join("T3/Alias.pdf")).unwrap();
            std::os::unix::fs::symlink(
                drive.path().join("T3/privat/Tagebuch.md"),
                drive.path().join("T3/Leck.md"),
            )
            .unwrap();
        }
        dateien::einlesen(&v, id).unwrap();

        let fach = Id::new();
        let pruefung = Id::new();
        std::fs::create_dir_all(v.path("faecher/f/pruefungen")).unwrap();
        std::fs::write(
            v.path("faecher/f/fach.md"),
            format!("---\nid: {fach}\ntyp: fach\nschema: 1\ntitel: T3\n---\n"),
        )
        .unwrap();
        std::fs::write(
            v.path("faecher/f/pruefungen/geheim.md"),
            format!("---\nid: {pruefung}\ntyp: pruefung\nschema: 1\ntitel: Geheim\nfach: {fach}\nart: pruefung\nunberuehrt: true\nlink: Klausur_2025.pdf\nteilaufgaben: []\n---\n"),
        )
        .unwrap();

        let a = auftrag(&v, id, "T3").unwrap();
        let pfade: Vec<&str> = a.dateien.iter().map(|(_, p)| p.as_str()).collect();
        assert_eq!(pfade, ["T3/Blatt 1.pdf", "T3/Skript.pdf"]);
    }

    #[test]
    fn only_allowed_kinds_for_files_of_the_call_get_through() {
        let (_g, _d, v, id) = aufbau();
        let a = auftrag(&v, id, "T3").unwrap();
        let lang = "x".repeat(MAX_HERKUNFT + 1);
        let eingabe = json!({"dateien": [
            {"pfad": "T3/Skript.pdf", "art": "skript", "herkunft": " Prof. Huber "},
            {"pfad": "T3/Skript.pdf", "art": "buch"},
            {"pfad": "T3/Blatt 1.pdf", "art": "uebungsblatt", "herkunft": lang},
            {"pfad": "Optik/Klausur.pdf", "art": "altpruefung"},
            {"pfad": "T3/Skript.pdf", "art": "roman"},
        ]});
        let vs = annehmen(&a, &eingabe).unwrap();
        assert_eq!(
            vs,
            [
                EinordnenVorschlag {
                    kennung: kennung(&v, id, "T3/Blatt 1.pdf"),
                    pfad: "T3/Blatt 1.pdf".into(),
                    art: "uebungsblatt".into(),
                    herkunft: None,
                },
                EinordnenVorschlag {
                    kennung: kennung(&v, id, "T3/Skript.pdf"),
                    pfad: "T3/Skript.pdf".into(),
                    art: "skript".into(),
                    herkunft: Some("Prof. Huber".into()),
                },
            ]
        );
        assert!(annehmen(&a, &json!({"dateien": [{"pfad": "x", "art": "skript"}]})).is_err());
        assert!(annehmen(&a, &json!("kaputt")).is_err());
    }

    #[test]
    fn only_the_confirmation_files_it_and_says_who_proposed() {
        let (g, _d, v, id) = aufbau();
        dateien::schalter_setzen(&v, id, "T3", Schalter::Cortex, true).unwrap();
        let skript = kennung(&v, id, "T3/Skript.pdf");
        let a = auftrag(&v, id, "T3").unwrap();
        annehmen(
            &a,
            &json!({"dateien": [{"pfad": "T3/Skript.pdf", "art": "skript"}]}),
        )
        .unwrap();
        let vorher = |v: &Vault| {
            dateien::dateien(v, id)
                .unwrap()
                .into_iter()
                .find(|d| d.kennung == skript)
                .unwrap()
        };
        assert_eq!(vorher(&v).art, None, "a proposal alone files nothing");

        dateien::claude_uebernehmen(&v, id, skript, "skript", Some("Prof. Huber"), true).unwrap();
        let d = vorher(&v);
        assert_eq!(
            (d.art.as_deref(), d.cortex.as_deref(), d.herkunft.as_deref()),
            (Some("skript"), Some("T3"), Some("Prof. Huber"))
        );
        let log = log_text(g.path());
        assert!(log.contains(r#""von":"claude""#) && log.contains(r#""vorschlag":"geaendert""#));

        assert!(dateien::claude_uebernehmen(&v, id, skript, "roman", None, false).is_err());
        let lang = "x".repeat(MAX_HERKUNFT + 1);
        assert!(dateien::claude_uebernehmen(&v, id, skript, "skript", Some(&lang), false).is_err());
        assert!(dateien::claude_uebernehmen(&v, id, Id::new(), "skript", None, false).is_err());
        assert_eq!(vorher(&v).herkunft.as_deref(), Some("Prof. Huber"));
    }

    fn log_text(root: &Path) -> String {
        let mut t = String::new();
        for e in std::fs::read_dir(root.join(dateien::ORDNER)).unwrap() {
            t.push_str(&std::fs::read_to_string(e.unwrap().path()).unwrap());
        }
        t
    }
}
