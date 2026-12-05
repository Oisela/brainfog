//! What the writing coach shows of a text, for clients without the app (0.8.30, T1): the marks of
//! a text and the state of its assignment. `lern schreiben …` and the tools `schreib_marken` and
//! `schreib_auftrag` both come here, so they say the same as the page does.
//!
//! No AI is asked and nothing is written: the marks are those of the stage „Wörter“ (word list,
//! own words, fixed rules); the findings of the sentence check live in the app only.
// shortcut: the glue sits here because T1 may only touch `lern-cli` and `lern-mcp` (K4 and A3
// build in `lern-core` in parallel); it belongs in `lern_core::schreiben` once they are in.

use std::collections::HashSet;
use std::path::PathBuf;

use lern_core::schreiben::{self, auftrag, ereignisse, Findings, Schreibung, Verdicts, Wortliste};
use lern_core::{notizen, Id, Vault};
use serde_json::{json, Value};

/// Where the search file of `scripts/wortliste/laden.sh` may be, as the app looks for it (without
/// its bundled place): `WORTLISTE_ORDNER`, `XDG_CACHE_HOME`, `LOCALAPPDATA`, the home cache.
fn orte(env: impl Fn(&str) -> Option<PathBuf>) -> Vec<PathBuf> {
    let mut v = Vec::new();
    v.extend(env("WORTLISTE_ORDNER").map(|o| o.join("wortliste.fst")));
    for n in ["XDG_CACHE_HOME", "LOCALAPPDATA"] {
        v.extend(env(n).map(|c| c.join("plattform/wortliste/wortliste.fst")));
    }
    v.extend(
        env("HOME")
            .or_else(|| env("USERPROFILE"))
            .map(|h| h.join(".cache/plattform/wortliste/wortliste.fst")),
    );
    v
}

fn liste_laden(orte: &[PathBuf]) -> (Option<Wortliste>, Option<String>) {
    let mut fehler = Vec::new();
    for p in orte.iter().filter(|p| p.is_file()) {
        match Wortliste::laden(p) {
            Ok(l) => return (Some(l), None),
            Err(e) => fehler.push(format!("{}: {e}", p.display())),
        }
    }
    (None, (!fehler.is_empty()).then(|| fehler.join("; ")))
}

fn finde_liste() -> (Option<Wortliste>, Option<String>) {
    liste_laden(&orte(|n| {
        std::env::var_os(n)
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
    }))
}

fn id_von(text: &str) -> Result<Id, String> {
    text.trim().parse().map_err(|_| {
        format!("Fehler: `{text}` ist keine Text-ID (eine Notiz-ID, `lern neu notiz`).")
    })
}

/// The marks of the note `id`, merged as the page shows them. `ss`: Swiss spelling (ss for ß).
pub fn marken(vault: &Vault, id: &str, ss: bool) -> Result<Value, String> {
    marken_mit(vault, id, ss, finde_liste())
}

fn marken_mit(
    vault: &Vault,
    id: &str,
    ss: bool,
    (liste, fehler): (Option<Wortliste>, Option<String>),
) -> Result<Value, String> {
    let seite = notizen::lesen(vault, id_von(id)?).map_err(|e| format!("Fehler (Text): {e}"))?;
    let s = if ss {
        Schreibung::Ss
    } else {
        Schreibung::Eszett
    };
    let mut urteile = Verdicts::new();
    if let Some(l) = &liste {
        let eigene: HashSet<String> = ereignisse::eigene_woerter(vault)
            .map_err(|e| format!("Fehler (eigene Wörter): {e}"))?;
        // No cursor: nothing is being written, every word counts.
        let offen = schreiben::pending_words(&seite.text, &urteile, None);
        urteile.extend(l.urteile(&offen, &eigene, s));
    }
    let marken = schreiben::marks(&seite.text, &urteile, &Findings::new(), None, true);
    let mut antwort = json!({
        "id": seite.id.to_string(),
        "titel": seite.titel,
        "anzahl": marken.len(),
        "marken": marken,
        "woerter": schreiben::count(&seite.text),
        "wortliste": liste.is_some(),
    });
    if liste.is_none() {
        antwort["hinweis"] = json!(match fehler {
            Some(f) => format!("Die Wortliste ließ sich nicht laden ({f}); es markieren nur die festen Regeln."),
            None => "Keine Wortliste gefunden (scripts/wortliste/laden.sh); es markieren nur die festen Regeln.".to_string(),
        });
    }
    Ok(antwort)
}

/// The assignment of the note `id` with the count of words and where each point stands; `auftrag`
/// is null when it has none.
pub fn auftrag(vault: &Vault, id: &str) -> Result<Value, String> {
    let id = id_von(id)?;
    // A note that does not exist is an error, not "no assignment".
    notizen::lesen(vault, id).map_err(|e| format!("Fehler (Text): {e}"))?;
    match auftrag::stand(vault, id).map_err(|e| format!("Fehler (Auftrag): {e}"))? {
        Some(stand) => serde_json::to_value(stand).map_err(|e| format!("Fehler (JSON): {e}")),
        None => Ok(json!({"auftrag": null, "hinweis": "Dieser Text hat keinen Auftrag."})),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vault_mit_notiz(text: &str) -> (tempfile::TempDir, Vault, Id) {
        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();
        v.set_device("pc").unwrap();
        let id = notizen::anlegen(&v, "Protokoll", None, &[], &[])
            .unwrap()
            .id;
        let stand = notizen::lesen(&v, id).unwrap().stand;
        notizen::speichern(&v, id, text, &stand).unwrap();
        (d, v, id)
    }

    #[test]
    fn marks_come_from_the_list_and_the_rules_and_say_when_there_is_no_list() {
        let (_d, v, id) = vault_mit_notiz("Die Zeit haben wir dan gemesen. was essen\n");
        // No list: only the fixed rules, and the answer says so.
        let a = marken_mit(&v, &id.to_string(), false, (None, None)).unwrap();
        assert_eq!(a["wortliste"], false);
        assert!(a["hinweis"].as_str().unwrap().contains("Wortliste"));
        assert!(a["anzahl"].as_u64().unwrap() >= 1, "{a}");
        // With a list: the unknown word is marked with the nearest word.
        let liste = Wortliste::aus_bytes(
            Wortliste::bauen(
                [
                    "die", "zeit", "haben", "wir", "dann", "gemessen", "essen", "was",
                ]
                .map(String::from),
            )
            .unwrap(),
        )
        .unwrap();
        let a = marken_mit(&v, &id.to_string(), false, (Some(liste), None)).unwrap();
        assert_eq!(a["wortliste"], true);
        assert!(a.get("hinweis").is_none());
        let wort = a["marken"]
            .as_array()
            .unwrap()
            .iter()
            .find(|m| m["word"] == "dan")
            .unwrap_or_else(|| panic!("{a}"));
        assert_eq!(wort["right"], "dann");
        assert_eq!(a["woerter"]["words"], 8);
    }

    #[test]
    fn an_assignment_state_or_none_and_no_such_text_is_an_error() {
        let (_d, v, id) = vault_mit_notiz("Ein Text.\n");
        let a = auftrag(&v, &id.to_string()).unwrap();
        assert!(a["auftrag"].is_null());
        assert!(auftrag(&v, &Id::new().to_string()).is_err());
        assert!(auftrag(&v, "kein-id")
            .unwrap_err()
            .contains("keine Text-ID"));
        auftrag::schreiben(
            &v,
            id,
            &auftrag::AuftragInhalt {
                aufgabe: "Schreiben Sie einen Text.".into(),
                woerter_min: Some(2),
                woerter_max: Some(5),
                punkte: vec!["Einwand aufgreifen".into()],
                ..Default::default()
            },
            None,
        )
        .unwrap();
        let a = auftrag(&v, &id.to_string()).unwrap();
        assert_eq!(a["woerter"]["words"], 2);
        assert_eq!(a["woerter_erfuellt"], true);
        assert_eq!(a["punkte"][0]["punkt"], "Einwand aufgreifen");
        assert!(a["punkte"][0]["stand"].is_null());
    }

    #[test]
    fn the_list_is_looked_for_in_the_known_places() {
        let env = |n: &str| match n {
            "WORTLISTE_ORDNER" => Some(PathBuf::from("/w")),
            "HOME" => Some(PathBuf::from("/h")),
            _ => None,
        };
        assert_eq!(
            orte(env),
            vec![
                PathBuf::from("/w/wortliste.fst"),
                PathBuf::from("/h/.cache/plattform/wortliste/wortliste.fst")
            ]
        );
        let (liste, fehler) = liste_laden(&orte(env));
        assert!(liste.is_none() && fehler.is_none());
    }
}
