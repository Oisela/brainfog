//! A tutor session held outside the app (Claude.ai over the MCP bridge), entered afterwards
//! (`docs/format/tutor.md`, „Sitzungen außerhalb der App“). Three events in `sitzungen/`, appended
//! only: `tutor_start` with `modus: "extern"`, `tutor_extern` with what sat and what did not, and
//! `tutor_ende` with the summary. Every check is here, so no client can write a session the app
//! would read differently.

use serde_json::{json, Value};

use crate::ki;
use crate::log;
use crate::objekte::{self, Typ};
use crate::{Id, Vault};

use super::{gesperrt, Result, ORDNER};

pub const MAX_THEMA: usize = 200;
pub const MAX_ZUSAMMENFASSUNG: usize = 4000;
pub const MAX_PUNKT: usize = 500;
/// Per list; a session with more points was no session but a course.
pub const MAX_PUNKTE: usize = 20;

/// One thing that sat or did not, optionally tied to a node of the vault.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct EinPunkt {
    pub text: String,
    pub knoten: Option<String>,
    /// It sat only after a hint, a shown error or a step done for him.
    pub hilfe: bool,
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct Eintrag {
    pub thema: String,
    /// Nodes the session was about, IDs of `knoten/`.
    pub knoten: Vec<String>,
    pub sass: Vec<EinPunkt>,
    pub nicht: Vec<EinPunkt>,
    pub zusammenfassung: String,
    /// Who held the session, e.g. the MCP client name. Kept in `modell`.
    pub client: Option<String>,
}

pub(super) fn knoten_id(vault: &Vault, id: &str) -> Result<String> {
    let id = id.trim();
    let gueltig = id
        .parse::<Id>()
        .ok()
        .and_then(|i| objekte::find(vault, i).ok().flatten())
        .filter(|o| o.doc.get_str("typ") == Some(Typ::Knoten.as_str()));
    match gueltig {
        Some(o) => Ok(o.id().map(|i| i.to_string()).unwrap_or_else(|| id.into())),
        None => gesperrt(&format!(
            "Einen Knoten `{id}` gibt es nicht. IDs nur aus `lernstand` oder `objekte` mit typ knoten."
        )),
    }
}

fn punkte(vault: &Vault, liste: &[EinPunkt], name: &str) -> Result<Vec<Value>> {
    if liste.len() > MAX_PUNKTE {
        return gesperrt(&format!("`{name}` hat höchstens {MAX_PUNKTE} Punkte."));
    }
    liste
        .iter()
        .map(|p| {
            let text = p.text.trim();
            if text.is_empty() {
                return gesperrt(&format!("Ein Punkt in `{name}` ist leer."));
            }
            if text.chars().count() > MAX_PUNKT {
                return gesperrt(&format!(
                    "Ein Punkt in `{name}` ist länger als {MAX_PUNKT} Zeichen."
                ));
            }
            let mut v = json!({ "text": text });
            if let Some(k) = p.knoten.as_deref().filter(|k| !k.trim().is_empty()) {
                v["knoten"] = knoten_id(vault, k)?.into();
            }
            if p.hilfe {
                v["hilfe"] = true.into();
            }
            Ok(v)
        })
        .collect()
}

/// The events of `e`, checked, without `sitzung` and `t`. Writes nothing (dry run). The device
/// counts as a check too: without its name no log line can be written.
pub fn pruefe(vault: &Vault, e: &Eintrag) -> Result<Vec<(&'static str, Value)>> {
    ki::geraet(vault)?;
    let thema = e.thema.trim();
    if thema.is_empty() {
        return gesperrt("`thema` fehlt: ein Satz, worum es ging.");
    }
    if thema.contains('\n') || thema.chars().count() > MAX_THEMA {
        return gesperrt(&format!(
            "`thema` ist eine Zeile mit höchstens {MAX_THEMA} Zeichen."
        ));
    }
    let zusammenfassung = e.zusammenfassung.trim();
    if zusammenfassung.is_empty() {
        return gesperrt("`zusammenfassung` fehlt.");
    }
    if zusammenfassung.chars().count() > MAX_ZUSAMMENFASSUNG {
        return gesperrt(&format!(
            "`zusammenfassung` hat höchstens {MAX_ZUSAMMENFASSUNG} Zeichen."
        ));
    }
    if e.knoten.len() > MAX_PUNKTE {
        return gesperrt(&format!("`knoten` hat höchstens {MAX_PUNKTE} IDs."));
    }
    let mut knoten = Vec::new();
    for k in &e.knoten {
        let k = knoten_id(vault, k)?;
        if !knoten.contains(&k) {
            knoten.push(k);
        }
    }
    let sass = punkte(vault, &e.sass, "sass")?;
    let nicht = punkte(vault, &e.nicht, "nicht")?;
    let modell = e.client.as_deref().map(str::trim).unwrap_or_default();
    Ok(vec![
        (
            "tutor_start",
            json!({
                "thema": thema,
                "modus": "extern",
                "modell": modell,
                "aufwand": "",
                "lektionen": [],
                "knoten": knoten,
            }),
        ),
        ("tutor_extern", json!({ "sass": sass, "nicht": nicht })),
        ("tutor_ende", json!({ "kernaussage": zusammenfassung })),
    ])
}

/// Checks `e` and appends its three events under a new session ID.
pub fn eintragen(vault: &Vault, e: &Eintrag) -> Result<Id> {
    eintragen_als(vault, e, Id::new())
}

/// Like [`eintragen`] with a given session ID, so a trail line written before can name it.
pub fn eintragen_als(vault: &Vault, e: &Eintrag, id: Id) -> Result<Id> {
    let ereignisse = pruefe(vault, e)?;
    let geraet = ki::geraet(vault)?;
    // One time for all three: the session took place before, not while it is written.
    let t = chrono::Local::now()
        .fixed_offset()
        .to_rfc3339_opts(chrono::SecondsFormat::Secs, false);
    for (art, felder) in ereignisse {
        let Value::Object(mut ev) = felder else {
            unreachable!("events are built as objects");
        };
        ev.insert("art".into(), art.into());
        ev.insert("sitzung".into(), id.to_string().into());
        ev.insert("t".into(), t.clone().into());
        log::append(&vault.path(ORDNER), &geraet, ev)?;
    }
    Ok(id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gefuehrt::{liste, GefuehrtFehler, TutorModus, TutorPhase, TutorSitzung};

    const KNOTEN: &str = "01JC8Z5Q6V3T9X0M2K4N7R8S1A";

    fn vault() -> (tempfile::TempDir, Vault) {
        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();
        v.set_device("pc").unwrap();
        let k = v.path("knoten");
        std::fs::create_dir_all(&k).unwrap();
        std::fs::write(
            k.join(format!("{KNOTEN}-bloch.md")),
            format!("---\nid: {KNOTEN}\ntyp: knoten\nschema: 1\ntitel: Bloch\naussage: x\n---\n"),
        )
        .unwrap();
        (d, v)
    }

    fn eintrag() -> Eintrag {
        Eintrag {
            thema: "Bloch-Theorem".into(),
            knoten: vec![KNOTEN.into()],
            sass: vec![EinPunkt {
                text: "Periodizität erklärt".into(),
                knoten: Some(KNOTEN.into()),
                hilfe: true,
            }],
            nicht: vec![EinPunkt {
                text: "Bandlücke am Zonenrand".into(),
                knoten: None,
                hilfe: false,
            }],
            zusammenfassung: "Bloch sitzt, Bandlücke noch nicht.".into(),
            client: Some("claude-ai".into()),
        }
    }

    fn fehler(v: &Vault, e: &Eintrag) -> String {
        match eintragen(v, e) {
            Err(GefuehrtFehler::Gesperrt(m)) => m,
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn a_session_is_entered_and_shows_in_the_list() {
        let (_d, v) = vault();
        let id = eintragen(&v, &eintrag()).unwrap();
        let s = TutorSitzung::lade(&v, id).unwrap().ansicht().unwrap();
        assert_eq!((s.modus, s.phase), (TutorModus::Extern, TutorPhase::Ende));
        assert!(!s.seite_moeglich);
        assert_eq!(
            s.kernaussage.as_deref(),
            Some("Bloch sitzt, Bandlücke noch nicht.")
        );
        let z = liste(&v).unwrap();
        assert_eq!((z.len(), z[0].thema.as_str()), (1, "Bloch-Theorem"));
        let events = log::read_all(&v.path("sitzungen")).unwrap().events;
        let ext = events
            .iter()
            .find(|e| e.get("art").and_then(Value::as_str) == Some("tutor_extern"))
            .unwrap();
        assert_eq!(ext["sass"][0]["knoten"], KNOTEN);
        assert_eq!(ext["sass"][0]["hilfe"], true);
        assert!(ext["nicht"][0].get("knoten").is_none());
        // Only when it was so: an old reader sees the same line as before.
        assert!(ext["nicht"][0].get("hilfe").is_none());
    }

    #[test]
    fn inputs_are_checked_before_anything_is_written() {
        let (_d, v) = vault();
        let mut e = eintrag();
        e.thema = "  ".into();
        assert!(fehler(&v, &e).contains("thema"));
        let mut e = eintrag();
        e.zusammenfassung = String::new();
        assert!(fehler(&v, &e).contains("zusammenfassung"));
        let mut e = eintrag();
        e.thema = "x".repeat(MAX_THEMA + 1);
        assert!(fehler(&v, &e).contains("höchstens"));
        let mut e = eintrag();
        e.knoten = vec!["01JC8Z5Q6V3T9X0M2K4N7R8S1B".into()];
        assert!(fehler(&v, &e).contains("gibt es nicht"));
        let mut e = eintrag();
        e.nicht[0].knoten = Some("kein-knoten".into());
        assert!(fehler(&v, &e).contains("gibt es nicht"));
        let mut e = eintrag();
        e.sass = vec![EinPunkt::default(); MAX_PUNKTE + 1];
        assert!(fehler(&v, &e).contains("höchstens"));
        let mut e = eintrag();
        e.sass[0].text = "x".repeat(MAX_PUNKT + 1);
        assert!(fehler(&v, &e).contains("länger"));
        assert!(log::read_all(&v.path("sitzungen"))
            .unwrap()
            .events
            .is_empty());
    }

    #[test]
    fn the_app_cannot_start_an_extern_session() {
        let (_d, v) = vault();
        let start = crate::gefuehrt::Start {
            thema: "x".into(),
            modus: TutorModus::Extern,
            verbindung: None,
            modell: String::new(),
            aufwand: String::new(),
            lektionen: vec![],
            quelle: None,
        };
        assert!(TutorSitzung::starte(&v, start).is_err());
    }
}
