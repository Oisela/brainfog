//! The writing coach (0.8.30) as Tauri commands. Everything is computed in `lern_core::schreiben`;
//! the page only shows it.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use lern_core::schreiben::{self, Count, Findings, Mark, Schreibung, Verdicts, Wortliste};
use serde::Serialize;
use tauri::{AppHandle, Manager, State};

/// The word count of the coach line, also without the references section.
// Not async: counting a text of a few thousand words takes far less than a frame.
#[tauri::command]
pub fn schreiben_zaehlen(text: String) -> Count {
    schreiben::count(&text)
}

/// The word list, loaded once it is found, and the verdicts of this session: a spelling is
/// judged once (the draft's `verdicts`), for one spelling setting (ß or ss).
#[derive(Default)]
pub struct SchreibState {
    liste: Mutex<(Option<Arc<Wortliste>>, Option<String>)>,
    urteile: Mutex<(Option<Schreibung>, Verdicts)>,
}

/// Where the search file of `scripts/wortliste/laden.sh` may be: next to the app (bundled), in
/// `WORTLISTE_ORDNER`, in `XDG_CACHE_HOME` or `LOCALAPPDATA` (Windows), or in the script's default
/// cache under the home folder (on Windows Git Bash's `HOME` is `USERPROFILE`).
fn orte(
    ressourcen: Option<&Path>,
    ordner: Option<&Path>,
    cache: Option<&Path>,
    lokal: Option<&Path>,
    home: Option<&Path>,
) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = Vec::new();
    v.extend(ressourcen.map(|r| r.join("wortliste").join("wortliste.fst")));
    v.extend(ordner.map(|o| o.join("wortliste.fst")));
    for c in [cache, lokal].into_iter().flatten() {
        v.push(c.join("plattform").join("wortliste").join("wortliste.fst"));
    }
    v.extend(home.map(|h| h.join(".cache/plattform/wortliste/wortliste.fst")));
    v
}

/// The first list that loads. A file that is there but cannot be read is skipped and named, so
/// the coach line can say why the words are not checked.
fn lade_erste(orte: &[PathBuf]) -> (Option<Wortliste>, Option<String>) {
    let mut fehler: Vec<String> = Vec::new();
    for p in orte.iter().filter(|p| p.is_file()) {
        match Wortliste::laden(p) {
            Ok(l) => return (Some(l), None),
            Err(e) => fehler.push(format!("{}: {e}", p.display())),
        }
    }
    (None, (!fehler.is_empty()).then(|| fehler.join("; ")))
}

fn finde_liste(app: &AppHandle) -> (Option<Wortliste>, Option<String>) {
    let env = |n: &str| {
        std::env::var_os(n)
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
    };
    let ressourcen = app.path().resource_dir().ok();
    lade_erste(&orte(
        ressourcen.as_deref(),
        env("WORTLISTE_ORDNER").as_deref(),
        env("XDG_CACHE_HOME").as_deref(),
        env("LOCALAPPDATA").as_deref(),
        env("HOME").or_else(|| env("USERPROFILE")).as_deref(),
    ))
}

/// The marks of the page and whether a word list was found (without one only the fixed rules
/// mark, and the coach line says so).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Marken {
    pub marken: Vec<Mark>,
    pub wortliste: bool,
    /// A list file that was there but could not be loaded, with the reason.
    pub fehler: Option<String>,
}

/// Judges the words not judged yet, then returns all marks, merged. `cursor`: the word being
/// written is neither judged nor marked; `None` judges and marks everything (confirming a fix).
pub fn marken_von(
    liste: Option<&Wortliste>,
    urteile: &mut (Option<Schreibung>, Verdicts),
    text: &str,
    cursor: Option<u32>,
    idle: bool,
    s: Schreibung,
) -> Marken {
    if urteile.0 != Some(s) {
        *urteile = (Some(s), Verdicts::new());
    }
    if let Some(l) = liste {
        let offen = schreiben::pending_words(text, &urteile.1, cursor);
        // Own words come with K3 (log); until then none.
        urteile.1.extend(l.urteile(&offen, &HashSet::new(), s));
    }
    // Sentence findings come with the stage "Sätze" (A3).
    let marken = schreiben::marks(text, &urteile.1, &Findings::new(), cursor, idle);
    Marken {
        marken,
        wortliste: liste.is_some(),
        fehler: None,
    }
}

fn liste_von(app: &AppHandle, state: &SchreibState) -> (Option<Arc<Wortliste>>, Option<String>) {
    let mut l = state.liste.lock().unwrap_or_else(|e| e.into_inner());
    // Not found yet: look again, the list may have been built since (`laden.sh`).
    if l.0.is_none() {
        let (liste, fehler) = finde_liste(app);
        *l = (liste.map(Arc::new), fehler);
    }
    l.clone()
}

/// The marks of the text (stage „Wörter“: word list and fixed rules). `ss`: Swiss spelling.
// async: loading the list the first time reads a few MB.
#[tauri::command]
pub async fn schreiben_marken(
    app: AppHandle,
    state: State<'_, SchreibState>,
    text: String,
    cursor: Option<u32>,
    idle: bool,
    ss: bool,
) -> Result<Marken, String> {
    let (liste, fehler) = liste_von(&app, &state);
    let s = if ss {
        Schreibung::Ss
    } else {
        Schreibung::Eszett
    };
    let mut u = state.urteile.lock().unwrap_or_else(|e| e.into_inner());
    Ok(Marken {
        fehler,
        ..marken_von(liste.as_deref(), &mut u, &text, cursor, idle, s)
    })
}

/// The jump key: the mark to select, from the marks as the page shows them (`cursor` hides the
/// word being written), seen from `von`. `nochmal`: the key again without typing.
#[tauri::command]
pub fn schreiben_sprung(marken: Vec<Mark>, von: u32, nochmal: bool) -> Option<Mark> {
    schreiben::jump_target(&marken, von, nochmal).cloned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_through_the_core() {
        let c = schreiben_zaehlen("Ein Satz.\n\n## Literatur\n\nQuelle eins".into());
        assert_eq!(c.words, 5);
        assert_eq!(c.without_references, 2);
    }

    fn liste() -> Wortliste {
        let w = [
            "Die", "Zeit", "haben", "wir", "dann", "mit", "der", "Stoppuhr", "gemessen",
        ];
        Wortliste::aus_bytes(Wortliste::bauen(w.iter().map(|s| s.to_string())).unwrap()).unwrap()
    }

    #[test]
    fn marks_wrong_words_with_the_nearest_word() {
        let l = liste();
        let mut u = Default::default();
        let t = "Die Zeit haben wir dan mit der Stopuhr gemessen.";
        let m = marken_von(Some(&l), &mut u, t, None, true, Schreibung::Eszett);
        assert!(m.wortliste);
        let w: Vec<_> = m
            .marken
            .iter()
            .map(|m| (m.word.as_str(), m.right.as_str()))
            .collect();
        assert_eq!(w, [("dan", "dann"), ("Stopuhr", "Stoppuhr")]);
        assert_eq!(m.marken[0].start, 19);
    }

    #[test]
    fn the_word_at_the_cursor_is_neither_judged_nor_marked() {
        let l = liste();
        let mut u = Default::default();
        let t = "Die Zeit haben wir dan";
        let m = marken_von(Some(&l), &mut u, t, Some(22), false, Schreibung::Eszett);
        assert!(m.marken.is_empty());
        assert!(!u.1.contains_key("dan"));
    }

    #[test]
    fn without_a_list_only_the_fixed_rules_mark() {
        let mut u = Default::default();
        let m = marken_von(
            None,
            &mut u,
            "was essen dan",
            None,
            true,
            Schreibung::Eszett,
        );
        assert!(!m.wortliste);
        assert!(!m.marken.is_empty());
        assert!(m.marken.iter().all(|m| m.art != schreiben::Art::Wort));
    }

    #[test]
    fn another_spelling_judges_again() {
        let l = liste();
        let mut u = Default::default();
        marken_von(Some(&l), &mut u, "dan", None, true, Schreibung::Eszett);
        assert_eq!(u.0, Some(Schreibung::Eszett));
        marken_von(Some(&l), &mut u, "Zeit", None, true, Schreibung::Ss);
        assert_eq!(u.0, Some(Schreibung::Ss));
        assert!(!u.1.contains_key("dan"));
    }

    #[test]
    fn jump_goes_to_the_mark_before_the_cursor() {
        let l = liste();
        let mut u = Default::default();
        let t = "Die Zeit haben wir dan mit der Stopuhr gemessen.";
        let m = marken_von(Some(&l), &mut u, t, None, true, Schreibung::Eszett).marken;
        let end = t.len() as u32;
        assert_eq!(
            schreiben_sprung(m.clone(), end, false).unwrap().word,
            "Stopuhr"
        );
        assert_eq!(schreiben_sprung(m.clone(), 31, true).unwrap().word, "dan");
        assert_eq!(schreiben_sprung(m, 19, true).unwrap().word, "Stopuhr");
    }

    #[test]
    fn the_list_is_looked_for_bundled_then_folder_then_caches() {
        let o = orte(
            Some(Path::new("/r")),
            Some(Path::new("/o")),
            None,
            Some(Path::new("/l")),
            Some(Path::new("/h")),
        );
        let w = |p: &str| PathBuf::from(p).join("wortliste.fst");
        assert_eq!(
            o,
            [
                PathBuf::from("/r").join("wortliste").join("wortliste.fst"),
                w("/o"),
                PathBuf::from("/l")
                    .join("plattform")
                    .join("wortliste")
                    .join("wortliste.fst"),
                PathBuf::from("/h/.cache/plattform/wortliste/wortliste.fst"),
            ]
        );
    }

    #[test]
    fn a_broken_list_is_skipped_and_named() {
        let d = tempfile::tempdir().unwrap();
        let kaputt = d.path().join("a.fst");
        let gut = d.path().join("b.fst");
        std::fs::write(&kaputt, b"kein fst").unwrap();
        std::fs::write(&gut, Wortliste::bauen(["dann".to_string()]).unwrap()).unwrap();
        let fehlt = d.path().join("fehlt.fst");

        let (l, f) = lade_erste(&[fehlt.clone(), kaputt.clone(), gut]);
        assert!(l.unwrap().kennt("dann", Schreibung::Eszett));
        assert_eq!(f, None);

        let (l, f) = lade_erste(&[fehlt.clone(), kaputt]);
        assert!(l.is_none());
        assert!(f.unwrap().contains("a.fst"));
        let (l, f) = lade_erste(&[fehlt]);
        assert!(l.is_none() && f.is_none());
    }
}
