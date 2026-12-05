//! The writing coach (0.8.30) as Tauri commands. Everything is computed in `lern_core::schreiben`;
//! the page only shows it.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use lern_core::schreiben::aufrufe::{SatzPruefung, Woerter, MAX_WOERTER};
use lern_core::schreiben::{
    self, Count, Ereignis, Findings, Mark, Schreibung, Verdicts, Wortliste,
};
use lern_core::verbindungen::{Tutor, ART_ABO};
use lern_ki_http::{
    schreiben_satz, schreiben_woerter, Client, Konfig, Transport, TutorFehler, OHNE_KEY,
    SCHREIBEN_SATZ_MAX_TOKENS,
};
use serde::Serialize;
use tauri::{AppHandle, Manager, State};

use crate::tutor::TutorState;
use crate::{aktueller_vault, verbindungen, AppState};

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
    /// What the AI said about words (stage „Sätze“, switch „Unbekannte Wörter an die KI“): it
    /// wins over the list, whatever the spelling setting. `gefragt` holds every word it was asked
    /// about, also those it brought nothing usable for: a word is paid for once.
    ki_urteile: Mutex<Verdicts>,
    ki_gefragt: Mutex<HashSet<String>>,
    /// The findings of the sentence check by sentence text; an entry, also an empty one, means
    /// the sentence was asked, so an unchanged sentence is never asked twice.
    saetze: Mutex<Findings>,
}

/// What else decides a word or a sentence besides the list: the own words, what the AI said.
#[derive(Default)]
pub struct Zusatz<'a> {
    pub eigene: Option<&'a HashSet<String>>,
    pub ki: Option<&'a Verdicts>,
    pub findings: Option<&'a Findings>,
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
    zusatz: &Zusatz<'_>,
) -> Marken {
    if urteile.0 != Some(s) {
        *urteile = (Some(s), Verdicts::new());
    }
    if let Some(l) = liste {
        let offen = schreiben::pending_words(text, &urteile.1, cursor);
        let leer = HashSet::new();
        urteile
            .1
            .extend(l.urteile(&offen, zusatz.eigene.unwrap_or(&leer), s));
    }
    // What the AI freed or corrected wins, for the words that are judged at all.
    for (w, r) in zusatz.ki.into_iter().flatten() {
        if let Some(v) = urteile.1.get_mut(w) {
            *v = r.clone();
        }
    }
    let leer = Findings::new();
    let marken = schreiben::marks(
        text,
        &urteile.1,
        zusatz.findings.unwrap_or(&leer),
        cursor,
        idle,
    );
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
#[allow(clippy::too_many_arguments)]
pub async fn schreiben_marken(
    app: AppHandle,
    state: State<'_, SchreibState>,
    app_state: State<'_, AppState>,
    text: String,
    cursor: Option<u32>,
    idle: bool,
    ss: bool,
    saetze: bool,
) -> Result<Marken, String> {
    let (liste, fehler) = liste_von(&app, &state);
    let s = schreibung(ss);
    let eigene = eigene_von(&app_state);
    let ki = state
        .ki_urteile
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    // Findings only in the stage „Sätze“: below it the AI's sentences leave no mark.
    let findings = if saetze {
        state
            .saetze
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    } else {
        Findings::new()
    };
    let mut u = state.urteile.lock().unwrap_or_else(|e| e.into_inner());
    let zusatz = Zusatz {
        eigene: Some(&eigene),
        ki: Some(&ki),
        findings: Some(&findings),
    };
    Ok(Marken {
        fehler,
        ..marken_von(liste.as_deref(), &mut u, &text, cursor, idle, s, &zusatz)
    })
}

fn schreibung(ss: bool) -> Schreibung {
    if ss {
        Schreibung::Ss
    } else {
        Schreibung::Eszett
    }
}

/// The own words from the log; without a vault none (the page cannot be open then).
fn eigene_von(app_state: &AppState) -> HashSet<String> {
    aktueller_vault(app_state)
        .ok()
        .and_then(|v| schreiben::eigene_woerter(&v).ok())
        .unwrap_or_default()
}

/// What one round of AI work did, for the coach line.
#[derive(Debug, Default, Clone, PartialEq, Serialize)]
pub struct KiStand {
    /// Words and sentences asked in this round; 0 means there is nothing left to ask.
    pub gefragt: u32,
    pub kosten_usd: f64,
    /// Why the AI could not be asked (no connection, budget, busy), in words for the line.
    pub fehler: Option<String>,
}

/// Sentences per round: the line stays responsive, the page asks again while there is more.
const SAETZE_JE_RUNDE: usize = 3;

/// A call that was paid but brought nothing usable counts as asked; any other failure stops the
/// round and is shown.
fn bezahlt(e: &TutorFehler, stand: &mut KiStand) -> bool {
    match e {
        TutorFehler::ProbeUngueltig { kosten_usd, .. } => {
            stand.kosten_usd += kosten_usd;
            stand.gefragt += 1;
            true
        }
        _ => {
            stand.fehler = Some(e.to_string());
            false
        }
    }
}

/// One round: the unknown words (switch „Unbekannte Wörter an die KI“), then up to
/// [`SAETZE_JE_RUNDE`] finished sentences (stage „Sätze“). The marks are read from the same state
/// afterwards, so a finding is on the page after the next check.
#[allow(clippy::too_many_arguments)]
async fn arbeit<T: Transport>(
    t: &T,
    vault: &lern_core::Vault,
    st: &SchreibState,
    text: &str,
    cursor: Option<u32>,
    idle: bool,
    saetze: bool,
    woerter: bool,
    liste: bool,
) -> KiStand {
    let mut stand = KiStand::default();
    if woerter {
        let fragen: Vec<String> = {
            let u = st.urteile.lock().unwrap_or_else(|e| e.into_inner());
            let g = st.ki_gefragt.lock().unwrap_or_else(|e| e.into_inner());
            let mut f: Vec<String> =
                u.1.iter()
                    .filter(|(w, r)| w != r && !g.contains(*w))
                    .map(|(w, _)| w.clone())
                    .collect();
            f.sort();
            f.truncate(MAX_WOERTER);
            f
        };
        if !fragen.is_empty() {
            match Woerter::neu(vault, &fragen) {
                Ok(a) => match schreiben_woerter(t, vault, &a).await {
                    Ok(r) => {
                        stand.kosten_usd += r.kosten_usd;
                        stand.gefragt += fragen.len() as u32;
                        let mut u = st.urteile.lock().unwrap_or_else(|e| e.into_inner());
                        let mut k = st.ki_urteile.lock().unwrap_or_else(|e| e.into_inner());
                        for (w, richtig) in r.ergebnis {
                            u.1.insert(w.clone(), richtig.clone());
                            k.insert(w, richtig);
                        }
                        st.ki_gefragt
                            .lock()
                            .unwrap_or_else(|e| e.into_inner())
                            .extend(fragen);
                    }
                    Err(e) => {
                        if bezahlt(&e, &mut stand) {
                            st.ki_gefragt
                                .lock()
                                .unwrap_or_else(|e| e.into_inner())
                                .extend(fragen);
                        } else {
                            return stand;
                        }
                    }
                },
                Err(e) => {
                    stand.fehler = Some(e.to_string());
                    return stand;
                }
            }
        }
    }
    if saetze {
        let zu = {
            let u = st.urteile.lock().unwrap_or_else(|e| e.into_inner());
            let f = st.saetze.lock().unwrap_or_else(|e| e.into_inner());
            schreiben::sentences_to_ask(text, &u.1, &f, cursor, idle, liste)
        };
        for s in zu.into_iter().take(SAETZE_JE_RUNDE) {
            let ergebnis = match SatzPruefung::neu(vault, &s.text, &s.prev) {
                Ok(a) => schreiben_satz(t, vault, &a).await,
                // Too long or empty: nothing to ask, and not worth asking again.
                Err(_) => {
                    st.saetze
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .insert(s.text, Vec::new());
                    continue;
                }
            };
            match ergebnis {
                Ok(r) => {
                    stand.kosten_usd += r.kosten_usd;
                    stand.gefragt += 1;
                    st.saetze
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .insert(s.text, r.ergebnis);
                }
                Err(e) => {
                    if bezahlt(&e, &mut stand) {
                        st.saetze
                            .lock()
                            .unwrap_or_else(|e| e.into_inner())
                            .insert(s.text, Vec::new());
                    } else {
                        break;
                    }
                }
            }
        }
    }
    stand
}

/// The AI work of the coach, one round, on the connection of the guided tutor with its fast
/// model (subscription or API). It shares the tutor's slot: while the tutor talks, this waits and
/// says so. Never an `Err`: a missing connection or budget is a line in the coach, not a failure.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn schreiben_ki(
    app: AppHandle,
    state: State<'_, SchreibState>,
    app_state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    text: String,
    cursor: Option<u32>,
    idle: bool,
    saetze: bool,
    woerter: bool,
) -> Result<KiStand, String> {
    let fehler = |m: String| KiStand {
        fehler: Some(m),
        ..KiStand::default()
    };
    let Ok(vault) = aktueller_vault(&app_state) else {
        return Ok(fehler("Es ist kein Vault offen.".into()));
    };
    let Ok(_belegt) = tutor.panel.belege() else {
        return Ok(fehler("Der Tutor ist gerade beschäftigt.".into()));
    };
    let liste = liste_von(&app, &state).0.is_some();
    let v = match verbindungen::fuer(&app, Tutor::Gefuehrt) {
        Ok(v) => v,
        Err(e) => return Ok(fehler(e)),
    };
    let modell = v.modelle.schnell.clone();
    #[cfg(feature = "abo-motor")]
    if v.art == ART_ABO {
        let daten = match crate::sicherung::daten_ordner(&app) {
            Ok(d) => d,
            Err(e) => return Ok(fehler(e)),
        };
        let motor = crate::abo_motor::AboTransport::neu(
            &modell,
            "low",
            &daten,
            std::sync::Arc::clone(&tutor.abo),
        );
        return Ok(arbeit(
            &motor, &vault, &state, &text, cursor, idle, saetze, woerter, liste,
        )
        .await);
    }
    if v.art == ART_ABO {
        return Ok(fehler(
            "Das Abo gibt es in dieser Fassung der App nicht.".into(),
        ));
    }
    let key = match verbindungen::key(&v, false).await {
        Ok(Some(k)) => k,
        Ok(None) => return Ok(fehler(OHNE_KEY.to_string())),
        Err(e) => return Ok(fehler(e)),
    };
    let konfig = Konfig {
        modell,
        max_tokens: SCHREIBEN_SATZ_MAX_TOKENS,
        aufwand: "low".into(),
        ..Konfig::default()
    };
    let client = match Client::neu(&key, konfig) {
        Ok(c) => c.mit_verbindung(Some(v.id.clone())),
        Err(e) => return Ok(fehler(e.to_string())),
    };
    drop(key);
    Ok(arbeit(
        &client, &vault, &state, &text, cursor, idle, saetze, woerter, liste,
    )
    .await)
}

/// The own words of this vault (the log), sorted, for Einstellungen › Schreiben.
#[tauri::command]
pub fn schreiben_eigene_woerter(app_state: State<'_, AppState>) -> Vec<String> {
    let mut w: Vec<String> = eigene_von(&app_state).into_iter().collect();
    w.sort();
    w
}

/// „Das Wort stimmt“ (`an`) or taking it out again. The word is judged anew at the next check.
#[tauri::command]
pub fn schreiben_eigenes_wort(
    state: State<'_, SchreibState>,
    app_state: State<'_, AppState>,
    wort: String,
    an: bool,
) -> Result<(), String> {
    let vault = aktueller_vault(&app_state)?;
    let e = if an {
        Ereignis::EigenesWort { wort: wort.clone() }
    } else {
        Ereignis::EigenesWortWeg { wort: wort.clone() }
    };
    schreiben::eintragen(&vault, &e).map_err(|e| e.to_string())?;
    let n = schreiben::normal(&wort);
    let mut u = state.urteile.lock().unwrap_or_else(|e| e.into_inner());
    u.1.retain(|w, _| schreiben::normal(w) != n);
    Ok(())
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
        let m = marken_von(
            Some(&l),
            &mut u,
            t,
            None,
            true,
            Schreibung::Eszett,
            &Zusatz::default(),
        );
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
        let m = marken_von(
            Some(&l),
            &mut u,
            t,
            Some(22),
            false,
            Schreibung::Eszett,
            &Zusatz::default(),
        );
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
            &Zusatz::default(),
        );
        assert!(!m.wortliste);
        assert!(!m.marken.is_empty());
        assert!(m.marken.iter().all(|m| m.art != schreiben::Art::Wort));
    }

    #[test]
    fn another_spelling_judges_again() {
        let l = liste();
        let mut u = Default::default();
        marken_von(
            Some(&l),
            &mut u,
            "dan",
            None,
            true,
            Schreibung::Eszett,
            &Zusatz::default(),
        );
        assert_eq!(u.0, Some(Schreibung::Eszett));
        marken_von(
            Some(&l),
            &mut u,
            "Zeit",
            None,
            true,
            Schreibung::Ss,
            &Zusatz::default(),
        );
        assert_eq!(u.0, Some(Schreibung::Ss));
        assert!(!u.1.contains_key("dan"));
    }

    #[test]
    fn jump_goes_to_the_mark_before_the_cursor() {
        let l = liste();
        let mut u = Default::default();
        let t = "Die Zeit haben wir dan mit der Stopuhr gemessen.";
        let m = marken_von(
            Some(&l),
            &mut u,
            t,
            None,
            true,
            Schreibung::Eszett,
            &Zusatz::default(),
        )
        .marken;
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

    /// A scripted model: the one tool answer of the call, no network.
    struct Fake(Mutex<Vec<(&'static str, serde_json::Value)>>);

    impl Transport for Fake {
        fn modell(&self) -> &str {
            "claude-sonnet-5"
        }

        fn max_tokens(&self) -> u32 {
            1000
        }

        fn sende(
            &self,
            _a: &lern_ki_http::Anfrage,
            _t: &mut (dyn FnMut(&str) + Send),
        ) -> impl std::future::Future<Output = Result<lern_ki_http::Antwort, lern_ki_http::HttpFehler>>
               + Send {
            let (name, eingabe) = self.0.lock().unwrap().remove(0);
            async move {
                Ok(lern_ki_http::Antwort {
                    modell: "claude-sonnet-5".into(),
                    text: String::new(),
                    inhalt: vec![],
                    werkzeug: Some(lern_ki_http::Werkzeugaufruf {
                        id: "t".into(),
                        name: name.into(),
                        eingabe,
                    }),
                    stop: lern_ki_http::StopGrund::ToolUse,
                    verbrauch: lern_core::ki::Verbrauch {
                        tokens_ein: 100,
                        tokens_aus: 50,
                        ..Default::default()
                    },
                })
            }
        }
    }

    #[test]
    fn unknown_words_and_a_sentence_are_asked_once_and_kept() {
        let d = tempfile::tempdir().unwrap();
        let v = lern_core::Vault::init(d.path()).unwrap();
        v.set_device("pc").unwrap();
        let st = SchreibState::default();
        let t = "Die Schrödingergleichung gilt. Ich glaube das ist gut.";
        // The list does not know the first word: it is judged wrong, its sentence waits for the AI.
        {
            let mut u = st.urteile.lock().unwrap();
            u.0 = Some(Schreibung::Eszett);
            for w in schreiben::words(t) {
                let r = if w.word == "Schrödingergleichung" {
                    "Schrödingen"
                } else {
                    &w.word
                };
                u.1.insert(w.word.clone(), r.to_string());
            }
        }
        let f = Fake(Mutex::new(vec![
            (
                "woerter",
                serde_json::json!({"woerter": [{"wort": "Schrödingergleichung", "richtig": "Schrödingergleichung"}]}),
            ),
            ("satz", serde_json::json!({"befunde": []})),
            (
                "satz",
                serde_json::json!({"befunde": [{"stelle": "glaube das", "art": "komma", "frage": "Fehlt etwas?", "richtig": "glaube, das"}]}),
            ),
        ]));
        let stand =
            tauri::async_runtime::block_on(arbeit(&f, &v, &st, t, None, true, true, true, true));
        assert_eq!(stand.fehler, None);
        // One word and both sentences: the first only after the AI freed its word.
        assert_eq!(stand.gefragt, 3);
        assert!(stand.kosten_usd > 0.0);
        assert_eq!(
            st.ki_urteile.lock().unwrap()["Schrödingergleichung"],
            "Schrödingergleichung"
        );
        let f2 = st.saetze.lock().unwrap();
        assert_eq!(f2["Ich glaube das ist gut."][0].right, "glaube, das");
        assert!(f2["Die Schrödingergleichung gilt."].is_empty());
        drop(f2);
        // Nothing is left to ask; the scripted model has no answer for another call.
        let nochmal =
            tauri::async_runtime::block_on(arbeit(&f, &v, &st, t, None, true, true, true, true));
        assert_eq!(nochmal.gefragt, 0);
        // The coach's words are in `ausgaben/` under their own purposes.
        let mut log = String::new();
        for e in std::fs::read_dir(v.path("ausgaben")).unwrap() {
            log.push_str(&std::fs::read_to_string(e.unwrap().path()).unwrap());
        }
        assert!(log.contains("schreiben_woerter") && log.contains("schreiben_satz"));
    }
}
