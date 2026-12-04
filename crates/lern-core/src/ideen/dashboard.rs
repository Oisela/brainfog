//! Reads a backup of the claude.ai dashboard (`<ordner>/ideen/<id>.json`, one idea per file)
//! and adds every active idea that `ideen.md` does not have yet (see `docs/FORMAT.md`, "Ideen").
//! Ideas already there are never touched, so a second run adds nothing.

use std::collections::HashSet;
use std::path::Path;

use serde::Deserialize;

use super::{idee_setzen, lies, lies_roh, neue_datei, plane, IdeeSetzen};
use crate::error::{io, Result};
use crate::Vault;

/// Dashboard statuses that are taken over; done and rejected ideas stay in the backup.
const AKTIV: &[&str] = &["offen", "geplant", "in-arbeit"];

#[derive(Deserialize)]
struct Eintrag {
    titel: String,
    status: String,
    #[serde(default)]
    text: Option<String>,
    #[serde(default)]
    quelle: Option<String>,
    #[serde(default)]
    meine_prio: Option<i64>,
    #[serde(default)]
    fb_datei: Option<String>,
    #[serde(default)]
    pr: Option<u64>,
    #[serde(default)]
    rat: Option<Rat>,
}

#[derive(Deserialize)]
struct Rat {
    #[serde(default)]
    empfehlung: Option<String>,
}

/// What a run did (or, dry, would do).
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Einlesen {
    /// Ids of the ideas added, in file name order.
    pub angelegt: Vec<String>,
    /// Ids already in `ideen.md`, left as they are.
    pub vorhanden: Vec<String>,
    /// Number of files with an idea that is not active (done, rejected).
    pub inaktiv: usize,
    /// `<datei>: <grund>` for files that could not be read or written; the rest goes on.
    pub fehler: Vec<String>,
}

/// Adds the active ideas of the backup in `ordner` to `ideen.md`. With `trocken` everything is
/// checked like a real run, but nothing is written.
pub fn einlesen(vault: &Vault, ordner: &Path, trocken: bool) -> Result<Einlesen> {
    let mut da: HashSet<String> = lies(vault)?.ideen.into_iter().map(|i| i.id).collect();
    let mut stand = lies_roh(vault)?.1.unwrap_or_else(neue_datei);
    let dir = ordner.join("ideen");
    let mut dateien: Vec<_> = std::fs::read_dir(&dir)
        .map_err(io(&dir))?
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.extension().is_some_and(|x| x == "json"))
        .collect();
    dateien.sort();

    let mut bericht = Einlesen::default();
    for pfad in dateien {
        let name = pfad.file_name().unwrap_or_default().to_string_lossy();
        let eingabe = match std::fs::read(&pfad)
            .map_err(|e| e.to_string())
            .and_then(|b| uebersetze(&pfad, &b))
        {
            Ok(Some(e)) => e,
            Ok(None) => {
                bericht.inaktiv += 1;
                continue;
            }
            Err(grund) => {
                bericht.fehler.push(format!("{name}: {grund}"));
                continue;
            }
        };
        let id = eingabe.id.clone().unwrap_or_default();
        if da.contains(&id) {
            bericht.vorhanden.push(id);
            continue;
        }
        let ergebnis = if trocken {
            plane(&stand, &eingabe).map(|(neu, _)| stand = neu)
        } else {
            idee_setzen(vault, &eingabe).map(|_| ())
        };
        match ergebnis {
            Ok(()) => {
                da.insert(id.clone());
                bericht.angelegt.push(id);
            }
            Err(e) => bericht.fehler.push(format!("{name}: {e}")),
        }
    }
    Ok(bericht)
}

/// The idea of one dashboard file, `None` if it is not active.
fn uebersetze(pfad: &Path, bytes: &[u8]) -> std::result::Result<Option<IdeeSetzen>, String> {
    let e: Eintrag = serde_json::from_slice(bytes).map_err(|e| e.to_string())?;
    if !AKTIV.contains(&e.status.trim()) {
        return Ok(None);
    }
    let id = pfad
        .file_stem()
        .unwrap_or_default()
        .to_string_lossy()
        .to_lowercase();
    let prio = match e.meine_prio {
        Some(1) => Some("hoch"),
        Some(2) => Some("mittel"),
        Some(3) => Some("niedrig"),
        _ => None,
    };
    let mut schluss = Vec::new();
    if let Some(r) = e.rat.and_then(|r| r.empfehlung) {
        let r = r.split_whitespace().collect::<Vec<_>>().join(" ");
        if !r.is_empty() {
            schluss.push(format!("Empfehlung des Rats: {r}"));
        }
    }
    if let Some(pr) = e.pr {
        schluss.push(format!("PR #{pr}."));
    }
    let text = [
        e.text.unwrap_or_default().trim().to_string(),
        schluss.join(" "),
    ]
    .into_iter()
    .filter(|t| !t.is_empty())
    .collect::<Vec<_>>()
    .join("\n\n");
    Ok(Some(IdeeSetzen {
        id: Some(id),
        titel: Some(e.titel),
        status: Some(e.status.trim().to_string()),
        prio: prio.map(str::to_string),
        quelle: e.quelle.map(|q| quelle(&q, e.fb_datei.as_deref())),
        text: Some(text),
    }))
}

/// `nutzer`, `leitung` or `feedback:<id>` where the dashboard said so in its own words;
/// anything else stays as written.
fn quelle(q: &str, fb_datei: Option<&str>) -> String {
    let klein = q.trim().to_lowercase();
    if klein.starts_with("feedback") {
        // The feedback file is `<id>.md` or `<id>-<slug>.md`; an id has no `-`.
        let id = fb_datei
            .and_then(|f| Path::new(f).file_stem()?.to_str()?.split('-').next())
            .filter(|id| !id.is_empty());
        return id.map_or("feedback".into(), |id| format!("feedback:{id}"));
    }
    for wer in ["nutzer", "leitung"] {
        if klein.starts_with(wer) {
            return wer.into();
        }
    }
    q.trim().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ideen::DATEI;

    const VORHANDEN: &str = "---\nid: 01JD0000000000000000000010\ntyp: ideen\nschema: 1\ntitel: Ideen\n---\nVorwort.\n\n## Schon da {#schon-da}\nstatus: geplant\nquelle: nutzer\n\nVon Hand.\n";

    fn sicherung() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        let ideen = dir.path().join("ideen");
        std::fs::create_dir(&ideen).unwrap();
        let dateien = [
            (
                "Fb-01ABC.json",
                r#"{"titel":"Knopf zu klein","status":"in-arbeit","quelle":"feedback","fb_datei":"eingang/feedback/01ABC.md","meine_prio":1,"text":"Der Knopf ist zu klein.","rat":{"empfehlung":"Größer machen,\nnicht bunter.","urteil":"ja"},"pr":12,"erstellt":"2026-11-01"}"#,
            ),
            (
                "leiser-ton.json",
                r#"{"titel":"Leiser Ton","status":"offen","quelle":"Nutzer, 9. 11.","meine_prio":3,"erstellt":"2026-11-02"}"#,
            ),
            (
                "alt.json",
                r#"{"titel":"Schon erledigt","status":"umgesetzt","quelle":"leitung","erstellt":"2026-10-01"}"#,
            ),
            (
                "schon-da.json",
                r#"{"titel":"Anders","status":"offen","quelle":"leitung","erstellt":"2026-10-01"}"#,
            ),
            ("kaputt.json", r#"{"titel": "#),
            ("notiz.txt", "kein JSON"),
        ];
        for (name, inhalt) in dateien {
            std::fs::write(ideen.join(name), inhalt).unwrap();
        }
        dir
    }

    #[test]
    fn adds_active_ideas_once_and_keeps_the_rest() {
        let v_dir = tempfile::tempdir().unwrap();
        let v = Vault::init(v_dir.path()).unwrap();
        std::fs::write(v.root().join(DATEI), VORHANDEN).unwrap();
        let s = sicherung();

        // Dry: the same report, nothing written.
        let trocken = einlesen(&v, s.path(), true).unwrap();
        assert_eq!(
            std::fs::read_to_string(v.root().join(DATEI)).unwrap(),
            VORHANDEN
        );

        let b = einlesen(&v, s.path(), false).unwrap();
        assert_eq!(b, trocken);
        assert_eq!(b.angelegt, ["fb-01abc", "leiser-ton"]);
        assert_eq!(b.vorhanden, ["schon-da"]);
        assert_eq!(b.inaktiv, 1);
        assert_eq!(b.fehler.len(), 1, "{:?}", b.fehler);
        assert!(b.fehler[0].starts_with("kaputt.json: "));

        let text = std::fs::read_to_string(v.root().join(DATEI)).unwrap();
        assert!(text.starts_with(VORHANDEN), "{text}");
        let ideen = lies(&v).unwrap();
        assert!(ideen.kaputt.is_empty(), "{:?}", ideen.kaputt);
        let fb = &ideen.ideen[1];
        assert_eq!(
            (fb.titel.as_str(), fb.status.as_str(), fb.prio.as_deref()),
            ("Knopf zu klein", "in-arbeit", Some("hoch"))
        );
        assert_eq!(fb.quelle.as_deref(), Some("feedback:01ABC"));
        assert_eq!(
            fb.text,
            "Der Knopf ist zu klein.\n\nEmpfehlung des Rats: Größer machen, nicht bunter. PR #12."
        );
        let ton = &ideen.ideen[2];
        assert_eq!(ton.prio.as_deref(), Some("niedrig"));
        assert_eq!(ton.quelle.as_deref(), Some("nutzer"));
        assert_eq!(ton.text, "");

        // Second run: nothing new, the file stays byte for byte.
        let zweit = einlesen(&v, s.path(), false).unwrap();
        assert!(zweit.angelegt.is_empty());
        assert_eq!(zweit.vorhanden, ["fb-01abc", "leiser-ton", "schon-da"]);
        assert_eq!(std::fs::read_to_string(v.root().join(DATEI)).unwrap(), text);
    }

    #[test]
    fn a_missing_backup_folder_is_an_error() {
        let v_dir = tempfile::tempdir().unwrap();
        let v = Vault::init(v_dir.path()).unwrap();
        assert!(einlesen(&v, &v_dir.path().join("fehlt"), true).is_err());
    }

    #[test]
    fn sources_in_the_dashboards_words() {
        assert_eq!(quelle("Nutzer · Teil 1", None), "nutzer");
        assert_eq!(quelle("leitung", None), "leitung");
        assert_eq!(quelle("feedback", None), "feedback");
        assert_eq!(
            quelle("feedback", Some("eingang/feedback/01X-knopf.md")),
            "feedback:01X"
        );
        assert_eq!(quelle(" Plan E1 ", None), "Plan E1");
    }
}
