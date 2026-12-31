//! The writing coach (0.8.30) as Tauri commands. Everything is computed in `lern_core::schreiben`;
//! the page only shows it.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use lern_core::schreiben::aufrufe::{SatzPruefung, Ueberdacht, Ueberdenken, Woerter, MAX_WOERTER};
use lern_core::schreiben::{
    self, Count, Ereignis, Findings, Mark, Schreibung, Verdicts, Wortliste,
};
use lern_ki_http::{
    schreiben_satz, schreiben_ueberdenken as schreiben_ueberdenken_ki, schreiben_woerter, Anbieter,
    TutorFehler, SCHREIBEN_SATZ_MAX_TOKENS, SCHREIBEN_UEBERDENKEN_MAX_TOKENS,
};
use serde::Serialize;
use tauri::{AppHandle, Manager, State};

use crate::tutor::TutorState;
use crate::{aktueller_vault, verbindungen, AppState};

/// The word count of the coach line, also without the references section.
// Not async: counting a text of a few thousand words takes far less than a frame.
// `latex`: a `.tex` source; only its prose counts (the L1 filter), never the commands.
#[tauri::command]
pub fn schreiben_zaehlen(text: String, latex: Option<bool>) -> Count {
    match latex {
        Some(true) => schreiben::count(&schreiben::latex_bereinigen(&text).fliesstext),
        _ => schreiben::count(&text),
    }
}

/// For a `.tex` source (`latex`): its prose and the cursor in it, so the coach checks only prose.
fn fliesstext(
    text: String,
    cursor: Option<u32>,
    latex: Option<bool>,
) -> (String, Option<u32>, Option<schreiben::GefiltertesLatex>) {
    if latex != Some(true) {
        return (text, cursor, None);
    }
    let res = schreiben::latex_bereinigen(&text);
    let cursor = res.cursor_im_text(&text, cursor);
    (res.fliesstext.clone(), cursor, Some(res))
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
    /// The thoroughness used for the cached live AI results; changing it clears them (#3020).
    ki_qualitaet: Mutex<Option<CoachQualitaet>>,
}

impl SchreibState {
    /// Clears all vault-dependent caches while keeping the loaded word list intact.
    pub fn leeren(&self) {
        *self.urteile.lock().unwrap_or_else(|e| e.into_inner()) = (None, Verdicts::new());
        self.ki_urteile
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clear();
        self.ki_gefragt
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clear();
        self.saetze
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clear();
        *self.ki_qualitaet.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }

    /// Switches the cached live AI quality. If it changed, clears sentence and word AI caches
    /// and removes AI-overridden word verdicts so they are judged and asked anew (#3020).
    fn waehle_qualitaet(&self, q: CoachQualitaet) -> bool {
        let wechsel = {
            let mut alt = self.ki_qualitaet.lock().unwrap_or_else(|e| e.into_inner());
            let wechsel = alt.is_some_and(|a| a != q);
            *alt = Some(q);
            wechsel
        };
        if wechsel {
            let alte_ki: Vec<String> = {
                let mut k = self.ki_urteile.lock().unwrap_or_else(|e| e.into_inner());
                let keys = k.keys().cloned().collect();
                k.clear();
                keys
            };
            if !alte_ki.is_empty() {
                let mut u = self.urteile.lock().unwrap_or_else(|e| e.into_inner());
                for w in alte_ki {
                    u.1.remove(&w);
                }
            }
            self.ki_gefragt
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .clear();
            self.saetze
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .clear();
        }
        wechsel
    }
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
    // What the AI freed or corrected wins, for the words that are judged at all — except own words,
    // which always stay valid even when the AI previously flagged them.
    for (w, r) in zusatz.ki.into_iter().flatten() {
        if zusatz
            .eigene
            .is_some_and(|e| e.contains(&schreiben::normal(w)))
        {
            continue;
        }
        if let Some(v) = urteile.1.get_mut(w) {
            *v = r.clone();
        }
    }
    if let Some(eigene) = zusatz.eigene {
        for (w, r) in &mut urteile.1 {
            if eigene.contains(&schreiben::normal(w)) {
                *r = w.clone();
            }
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
    text: String,
    cursor: Option<u32>,
    idle: bool,
    ss: bool,
    saetze: bool,
    latex: Option<bool>,
) -> Result<Marken, String> {
    crate::tutor::blockierend(move || {
        let state = app.state::<SchreibState>();
        let app_state = app.state::<AppState>();
        let quelle = latex.is_some_and(|l| l).then(|| text.clone());
        let (text, cursor, gefiltert) = fliesstext(text, cursor, latex);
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
        let mut m = marken_von(liste.as_deref(), &mut u, &text, cursor, idle, s, &zusatz);
        if let (Some(g), Some(q)) = (gefiltert, quelle) {
            m.marken = g.marken_auf_quelle(&q, m.marken);
        }
        Ok(Marken { fehler, ..m })
    })
    .await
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
async fn arbeit<A: Anbieter>(
    t: &A,
    vault: &lern_core::Vault,
    st: &SchreibState,
    text: &str,
    cursor: Option<u32>,
    idle: bool,
    saetze: bool,
    woerter: bool,
    liste: bool,
    schnell: bool,
    qualitaet: CoachQualitaet,
) -> KiStand {
    if let Err(m) = crate::pruefung::pruefe_tutor_nicht_stumm(vault) {
        return KiStand {
            fehler: Some(m),
            ..KiStand::default()
        };
    }
    st.waehle_qualitaet(qualitaet);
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
            let pruefung = if schnell {
                SatzPruefung::schnell(vault, &s.text, &s.prev)
            } else {
                SatzPruefung::neu(vault, &s.text, &s.prev)
            };
            let ergebnis = match pruefung {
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

/// How thoroughly the writing coach checks text: model choice and reasoning effort.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CoachQualitaet {
    /// Fast model, low effort (backward-compatible default for live checks).
    #[default]
    Sanft,
    /// Normal model, medium effort (backward-compatible default for „Überdenken“).
    Ausgewogen,
    /// Normal model, high effort.
    Gruendlich,
}

fn qualitaet_aus(raw: Option<&str>, standard: CoachQualitaet) -> CoachQualitaet {
    match raw.map(str::trim).unwrap_or("") {
        "sanft" => CoachQualitaet::Sanft,
        "ausgewogen" => CoachQualitaet::Ausgewogen,
        "gruendlich" => CoachQualitaet::Gruendlich,
        _ => standard,
    }
}

fn modell_und_aufwand(
    qualitaet: CoachQualitaet,
    normal: &str,
    schnell: &str,
) -> (String, &'static str) {
    match qualitaet {
        CoachQualitaet::Sanft => {
            let modell = if schnell.trim().is_empty() {
                normal
            } else {
                schnell
            };
            (modell.to_string(), "low")
        }
        CoachQualitaet::Ausgewogen => (normal.to_string(), "medium"),
        CoachQualitaet::Gruendlich => (normal.to_string(), "high"),
    }
}

/// Takes the tutor's slot and picks the connection of the guided tutor according to `qualitaet`.
/// The text of an `Err` is for the coach line.
async fn weg_waehlen(
    app: &AppHandle,
    tutor: &TutorState,
    qualitaet: CoachQualitaet,
    max_tokens: u32,
) -> Result<verbindungen::Motor, String> {
    let v = verbindungen::fuer_schnell(app)?;
    let (modell, aufwand) = modell_und_aufwand(qualitaet, &v.modelle.normal, &v.modelle.schnell);
    verbindungen::motor_fuer(app, tutor, &v, modell, aufwand, max_tokens, false).await
}

fn schreiben_vault_pruefen(app_state: &AppState) -> Result<lern_core::Vault, String> {
    let vault = aktueller_vault(app_state).map_err(|_| "Es ist kein Vault offen.".to_string())?;
    crate::pruefung::pruefe_tutor_nicht_stumm(&vault)?;
    Ok(vault)
}

/// The AI work of the coach, one round, on the connection of the guided tutor. Defaults to
/// `sanft` (fast model, low effort) when `qualitaet` is absent or unknown. It shares the tutor's
/// slot: while the tutor talks, this waits and says so. Never an `Err`: a missing connection or
/// budget is a line in the coach, not a failure.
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
    schnell: Option<bool>,
    latex: Option<bool>,
    qualitaet: Option<String>,
) -> Result<KiStand, String> {
    let schnell = schnell.unwrap_or(false);
    let qualitaet = qualitaet_aus(qualitaet.as_deref(), CoachQualitaet::Sanft);
    let (text, cursor, _) = fliesstext(text, cursor, latex);
    let fehler = |m: String| KiStand {
        fehler: Some(m),
        ..KiStand::default()
    };
    let vault = match schreiben_vault_pruefen(&app_state) {
        Ok(v) => v,
        Err(m) => return Ok(fehler(m)),
    };
    let Ok(_belegt) = tutor.panel.belege() else {
        return Ok(fehler("Der Tutor ist gerade beschäftigt.".into()));
    };
    let app_klon = app.clone();
    let liste_arc = crate::tutor::blockierend(move || {
        Ok(liste_von(&app_klon, &app_klon.state::<SchreibState>()).0)
    })
    .await?;
    let liste = liste_arc.is_some();
    let weg = match weg_waehlen(&app, &tutor, qualitaet, SCHREIBEN_SATZ_MAX_TOKENS).await {
        Ok(w) => w,
        Err(e) => return Ok(fehler(e)),
    };
    if let Err(m) = crate::pruefung::pruefe_tutor_nicht_stumm(&vault) {
        return Ok(fehler(m));
    }
    if state.waehle_qualitaet(qualitaet) && woerter {
        if let Some(l) = liste_arc.as_deref() {
            let eigene = eigene_von(&app_state);
            let mut u = state.urteile.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(s) = u.0 {
                let offen = schreiben::pending_words(&text, &u.1, cursor);
                u.1.extend(l.urteile(&offen, &eigene, s));
            }
        }
    }
    Ok(arbeit(
        &weg, &vault, &state, &text, cursor, idle, saetze, woerter, liste, schnell, qualitaet,
    )
    .await)
}

/// What „Überdenken“ brought back, or why it could not: the remarks and moves go to the page, the
/// verdicts on the points of the assignment are in the log already.
#[derive(Debug, Default, Clone, PartialEq, Serialize)]
pub struct UeberdenkenStand {
    pub ergebnis: Option<Ueberdacht>,
    pub kosten_usd: f64,
    pub fehler: Option<String>,
}

/// „Überdenken“: the whole text, only on his click, with the assignment of the text if it has one
/// (`id` is the text). One paid call; the points' verdicts are written as `auftrag_geprueft` for
/// the saved version of the text, so a text that changed since counts as outdated.
#[tauri::command]
pub async fn schreiben_ueberdenken(
    app: AppHandle,
    app_state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    id: String,
    text: String,
    qualitaet: Option<String>,
) -> Result<UeberdenkenStand, String> {
    let qualitaet = qualitaet_aus(qualitaet.as_deref(), CoachQualitaet::Ausgewogen);
    let fehler = |m: String| UeberdenkenStand {
        fehler: Some(m),
        ..UeberdenkenStand::default()
    };
    let vault = match schreiben_vault_pruefen(&app_state) {
        Ok(v) => v,
        Err(m) => return Ok(fehler(m)),
    };
    let notiz: lern_core::Id = id
        .parse()
        .map_err(|_| "Das ist keine Text-ID.".to_string())?;
    let Ok(_belegt) = tutor.panel.belege() else {
        return Ok(fehler("Der Tutor ist gerade beschäftigt.".into()));
    };
    let weg = match weg_waehlen(&app, &tutor, qualitaet, SCHREIBEN_UEBERDENKEN_MAX_TOKENS).await {
        Ok(w) => w,
        Err(e) => return Ok(fehler(e)),
    };
    Ok(ueberdenken_lauf(&weg, &vault, notiz, &text).await)
}

/// The call itself and its log line, apart from the connection.
async fn ueberdenken_lauf<A: Anbieter>(
    t: &A,
    vault: &lern_core::Vault,
    notiz: lern_core::Id,
    text: &str,
) -> UeberdenkenStand {
    let fehler = |m: String| UeberdenkenStand {
        fehler: Some(m),
        ..UeberdenkenStand::default()
    };
    if let Err(m) = crate::pruefung::pruefe_tutor_nicht_stumm(vault) {
        return fehler(m);
    }
    let auftrag = match schreiben::auftrag::lesen(vault, notiz) {
        Ok(a) => a,
        Err(e) => return fehler(e.to_string()),
    };
    let frage = match Ueberdenken::neu(vault, text, auftrag.as_ref().map(|a| &a.inhalt)) {
        Ok(f) => f,
        Err(e) => return fehler(e.to_string()),
    };
    match schreiben_ueberdenken_ki(t, vault, &frage).await {
        Ok(r) => {
            // The verdicts belong to the version of the text that is saved; a failed log line must
            // not take the remarks away from him.
            if let Some(a) = auftrag.filter(|_| !r.ergebnis.punkte.is_empty()) {
                // A file of Dateien is no note (NO10): its version is the text as it was sent.
                let stand = Some(
                    lern_core::notizen::lesen(vault, notiz)
                        .map(|s| s.stand)
                        .unwrap_or_else(|_| schreiben::auftrag::text_stand(text)),
                );
                let _ = schreiben::eintragen(
                    vault,
                    &Ereignis::AuftragGeprueft {
                        notiz,
                        auftrag: a.id,
                        punkte: r.ergebnis.punkte.clone(),
                        stand,
                    },
                );
            }
            UeberdenkenStand {
                ergebnis: Some(r.ergebnis),
                kosten_usd: r.kosten_usd,
                fehler: None,
            }
        }
        Err(TutorFehler::ProbeUngueltig { kosten_usd, .. }) => UeberdenkenStand {
            kosten_usd,
            fehler: Some(
                "Die Antwort der KI war nicht zu gebrauchen. Versuch es noch einmal.".into(),
            ),
            ..UeberdenkenStand::default()
        },
        Err(e) => fehler(e.to_string()),
    }
}

/// After a sentence moved: which of the given places (UTF-16, in the text as it is now) start a
/// sentence that leans on the one before it. A fixed list, no AI.
#[tauri::command]
pub fn schreiben_anschluss(text: String, stellen: Vec<u32>) -> Vec<schreiben::Anschluss> {
    schreiben::connectors_at(&text, &stellen)
}

/// How the durchgang ended, as the log wants it: counts of what he did with the remarks and moves.
/// Written when the text is closed or thought over again (`docs/format/schreiben.md`).
#[tauri::command]
pub async fn schreiben_ueberdacht_logge(
    app_state: State<'_, AppState>,
    id: String,
    anmerkungen: u32,
    vorschlaege: u32,
    angenommen: u32,
    abgelehnt: u32,
    selbst_geloest: u32,
) -> Result<(), String> {
    let vault = aktueller_vault(&app_state)?;
    let notiz = id
        .parse()
        .map_err(|_| "Das ist keine Text-ID.".to_string())?;
    schreiben::eintragen(
        &vault,
        &Ereignis::Ueberdacht {
            notiz,
            anmerkungen,
            vorschlaege,
            angenommen,
            abgelehnt,
            selbst_geloest,
        },
    )
    .map_err(|e| e.to_string())
}

/// The own words of this vault (the log), sorted, for Einstellungen › Schreiben.
#[tauri::command]
pub async fn schreiben_eigene_woerter(
    app_state: State<'_, AppState>,
) -> Result<Vec<String>, String> {
    let mut w: Vec<String> = eigene_von(&app_state).into_iter().collect();
    w.sort();
    Ok(w)
}

fn eigenes_wort_uebernehmen(state: &SchreibState, wort: &str, an: bool) {
    let n = schreiben::normal(wort);
    let mut u = state.urteile.lock().unwrap_or_else(|e| e.into_inner());
    u.1.retain(|w, _| schreiben::normal(w) != n);
    if an {
        state
            .ki_urteile
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .retain(|w, _| schreiben::normal(w) != n);
    }
}

/// „Das Wort stimmt“ (`an`) or taking it out again. The word is judged anew at the next check.
#[tauri::command]
pub async fn schreiben_eigenes_wort(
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
    eigenes_wort_uebernehmen(&state, &wort, an);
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
        let c = schreiben_zaehlen("Ein Satz.\n\n## Literatur\n\nQuelle eins".into(), None);
        assert_eq!(c.words, 5);
        assert_eq!(c.without_references, 2);
    }

    #[test]
    fn counts_only_the_prose_of_latex() {
        let tex = "\\documentclass{article}\n\\begin{document}\nZwei Wörter $a+b=c$ \\cite{x}.\n\\end{document}\n";
        assert_eq!(schreiben_zaehlen(tex.into(), Some(true)).words, 2);
        let (prosa, cursor, g) = fliesstext(tex.into(), Some(0), Some(true));
        assert!(g.is_some() && !prosa.contains("documentclass"));
        assert_eq!(cursor, Some(0));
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

    impl lern_ki_http::Transport for Fake {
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
        let stand = tauri::async_runtime::block_on(arbeit(
            &f,
            &v,
            &st,
            t,
            None,
            true,
            true,
            true,
            true,
            false,
            CoachQualitaet::Sanft,
        ));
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
        let nochmal = tauri::async_runtime::block_on(arbeit(
            &f,
            &v,
            &st,
            t,
            None,
            true,
            true,
            true,
            true,
            false,
            CoachQualitaet::Sanft,
        ));
        assert_eq!(nochmal.gefragt, 0);
        // The coach's words are in `ausgaben/` under their own purposes.
        let mut log = String::new();
        for e in std::fs::read_dir(v.path("ausgaben")).unwrap() {
            log.push_str(&std::fs::read_to_string(e.unwrap().path()).unwrap());
        }
        assert!(log.contains("schreiben_woerter") && log.contains("schreiben_satz"));
    }

    #[test]
    fn ueberdenken_returns_remarks_and_logs_the_verdicts_of_the_assignment() {
        use lern_core::schreiben::auftrag::{self, AuftragInhalt};
        let d = tempfile::tempdir().unwrap();
        let v = lern_core::Vault::init(d.path()).unwrap();
        v.set_device("pc").unwrap();
        let notiz = lern_core::notizen::anlegen(&v, "Hausübung", None, &[], &[])
            .unwrap()
            .id;
        let text = "Der Effekt ist zu klein. Die Messung lief zwei Stunden.";
        let stand = lern_core::notizen::lesen(&v, notiz).unwrap().stand;
        lern_core::notizen::speichern(&v, notiz, text, &stand).unwrap();
        let inhalt = AuftragInhalt {
            aufgabe: "Beschreibe die Messung.".into(),
            punkte: vec!["Dauer nennen".into()],
            woerter_min: None,
            woerter_max: None,
            faellig: None,
        };
        let a = auftrag::schreiben(&v, notiz, &inhalt, None).unwrap();
        let f = Fake(Mutex::new(vec![(
            "ueberdenken",
            serde_json::json!({
                "anmerkungen": [{"stelle": "Der Effekt ist zu klein.", "was": "Nicht präzise.", "warum": "Keine Zahl.", "tun": "Nenne die Größe.", "fassung": "Der Effekt beträgt 3 Prozent."}],
                "verschiebungen": [],
                "punkte": [{"punkt": "Dauer nennen", "stand": "erfuellt"}],
            }),
        )]));
        let r = tauri::async_runtime::block_on(ueberdenken_lauf(&f, &v, notiz, text));
        assert_eq!(r.fehler, None);
        let e = r.ergebnis.unwrap();
        assert_eq!(e.anmerkungen.len(), 1);
        assert_eq!((e.anmerkungen[0].at, e.anmerkungen[0].len), (0, 24));
        assert_eq!(e.anmerkungen[0].fassung, "Der Effekt beträgt 3 Prozent.");
        assert!(r.kosten_usd > 0.0);
        // The verdict is in the log, for the saved version of the text.
        let st = auftrag::stand(&v, notiz).unwrap().unwrap();
        assert_eq!(st.auftrag.id, a.id);
        assert_eq!(
            st.punkte[0].stand,
            Some(lern_core::schreiben::PunktStand::Erfuellt)
        );
        assert!(!st.punkte[0].veraltet);
    }

    #[test]
    fn ueberdenken_of_an_empty_text_says_so_and_asks_nothing() {
        let d = tempfile::tempdir().unwrap();
        let v = lern_core::Vault::init(d.path()).unwrap();
        v.set_device("pc").unwrap();
        let notiz = lern_core::notizen::anlegen(&v, "Leer", None, &[], &[])
            .unwrap()
            .id;
        let f = Fake(Mutex::new(vec![]));
        let r = tauri::async_runtime::block_on(ueberdenken_lauf(&f, &v, notiz, "  "));
        assert!(r.ergebnis.is_none());
        assert!(r.fehler.is_some());
    }

    #[test]
    fn eigenes_wort_clears_cached_and_ai_verdicts_and_removes_mark() {
        let d = tempfile::tempdir().unwrap();
        let v = lern_core::Vault::init(d.path()).unwrap();
        v.set_device("pc").unwrap();
        let l = Wortliste::aus_bytes(
            Wortliste::bauen(
                ["Die", "Größe", "und", "dann"]
                    .into_iter()
                    .map(String::from),
            )
            .unwrap(),
        )
        .unwrap();
        let st = SchreibState::default();
        let text = "Die Groesse und dan.";

        {
            let mut u = st.urteile.lock().unwrap();
            let zusatz = Zusatz::default();
            let vor = marken_von(
                Some(&l),
                &mut u,
                text,
                None,
                true,
                Schreibung::Eszett,
                &zusatz,
            );
            assert_eq!(
                vor.marken
                    .iter()
                    .map(|m| (m.word.as_str(), m.right.as_str()))
                    .collect::<Vec<_>>(),
                [("Groesse", ""), ("dan", "dann")]
            );
            st.ki_urteile
                .lock()
                .unwrap()
                .insert("Groesse".into(), "Größe".into());
            let ki = st.ki_urteile.lock().unwrap().clone();
            let zusatz_ki = Zusatz {
                eigene: None,
                ki: Some(&ki),
                findings: None,
            };
            let mit_ki = marken_von(
                Some(&l),
                &mut u,
                text,
                None,
                true,
                Schreibung::Eszett,
                &zusatz_ki,
            );
            assert_eq!(
                mit_ki
                    .marken
                    .iter()
                    .map(|m| (m.word.as_str(), m.right.as_str()))
                    .collect::<Vec<_>>(),
                [("Groesse", "Größe"), ("dan", "dann")]
            );
        }

        schreiben::eintragen(
            &v,
            &Ereignis::EigenesWort {
                wort: "Groesse".into(),
            },
        )
        .unwrap();
        eigenes_wort_uebernehmen(&st, "Groesse", true);

        let eigene = schreiben::eigene_woerter(&v).unwrap();
        assert!(eigene.contains("Groesse"));
        assert!(!st.ki_urteile.lock().unwrap().contains_key("Groesse"));

        // Even if an older AI verdict arrives late, own words still win in marken_von.
        let mut ki_spaet = Verdicts::new();
        ki_spaet.insert("Groesse".into(), "Größe".into());
        let mut u = st.urteile.lock().unwrap();
        let zusatz = Zusatz {
            eigene: Some(&eigene),
            ki: Some(&ki_spaet),
            findings: None,
        };
        let nach = marken_von(
            Some(&l),
            &mut u,
            text,
            None,
            true,
            Schreibung::Eszett,
            &zusatz,
        );
        assert_eq!(
            nach.marken
                .iter()
                .map(|m| (m.word.as_str(), m.right.as_str()))
                .collect::<Vec<_>>(),
            [("dan", "dann")]
        );
    }

    #[test]
    fn schreib_state_leeren_entfernt_alle_vault_abhaengigen_caches_aber_behaelt_wortliste() {
        let st = SchreibState::default();
        st.urteile
            .lock()
            .unwrap()
            .1
            .insert("Foo".into(), "Bar".into());
        st.ki_urteile
            .lock()
            .unwrap()
            .insert("Foo".into(), "Foo".into());
        st.ki_gefragt.lock().unwrap().insert("Foo".into());
        st.saetze.lock().unwrap().insert("Satz.".into(), Vec::new());
        *st.ki_qualitaet.lock().unwrap() = Some(CoachQualitaet::Gruendlich);

        st.leeren();

        assert!(st.urteile.lock().unwrap().1.is_empty());
        assert!(st.ki_urteile.lock().unwrap().is_empty());
        assert!(st.ki_gefragt.lock().unwrap().is_empty());
        assert!(st.saetze.lock().unwrap().is_empty());
        assert_eq!(*st.ki_qualitaet.lock().unwrap(), None);
    }

    #[test]
    fn wechsel_der_gruendlichkeit_fragt_denselben_satz_und_ki_woerter_erneut() {
        let d = tempfile::tempdir().unwrap();
        let v = lern_core::Vault::init(d.path()).unwrap();
        v.set_device("pc").unwrap();
        let st = SchreibState::default();
        let t = "Ich glaube das ist gut.";
        {
            let mut u = st.urteile.lock().unwrap();
            u.0 = Some(Schreibung::Eszett);
            for w in schreiben::words(t) {
                u.1.insert(w.word.clone(), w.word.clone());
            }
        }
        let f = Fake(Mutex::new(vec![
            ("satz", serde_json::json!({"befunde": []})),
            (
                "satz",
                serde_json::json!({"befunde": [{"stelle": "glaube das", "art": "komma", "frage": "Fehlt etwas?", "richtig": "glaube, das"}]}),
            ),
        ]));
        let erst = tauri::async_runtime::block_on(arbeit(
            &f,
            &v,
            &st,
            t,
            None,
            true,
            true,
            false,
            true,
            false,
            CoachQualitaet::Sanft,
        ));
        assert_eq!(erst.gefragt, 1);
        assert!(st.saetze.lock().unwrap()[t].is_empty());

        // Same quality reuses the cache.
        let gleich = tauri::async_runtime::block_on(arbeit(
            &f,
            &v,
            &st,
            t,
            None,
            true,
            true,
            false,
            true,
            false,
            CoachQualitaet::Sanft,
        ));
        assert_eq!(gleich.gefragt, 0);

        // Switching to Gruendlich clears the cache (including word AI verdicts) and re-asks.
        st.ki_urteile
            .lock()
            .unwrap()
            .insert("Schrödingergleichung".into(), "Schrödingergleichung".into());
        st.ki_gefragt
            .lock()
            .unwrap()
            .insert("Schrödingergleichung".into());
        st.urteile
            .lock()
            .unwrap()
            .1
            .insert("Schrödingergleichung".into(), "Schrödingergleichung".into());

        let neu = tauri::async_runtime::block_on(arbeit(
            &f,
            &v,
            &st,
            t,
            None,
            true,
            true,
            false,
            true,
            false,
            CoachQualitaet::Gruendlich,
        ));
        assert_eq!(neu.gefragt, 1);
        assert_eq!(st.saetze.lock().unwrap()[t][0].right, "glaube, das");
        assert!(st.ki_gefragt.lock().unwrap().is_empty());
        assert!(st.ki_urteile.lock().unwrap().is_empty());
        assert!(!st
            .urteile
            .lock()
            .unwrap()
            .1
            .contains_key("Schrödingergleichung"));
    }

    #[test]
    fn coach_qualitaet_faellt_bei_fehlendem_oder_unbekanntem_wert_auf_standard_zurueck() {
        assert_eq!(
            qualitaet_aus(None, CoachQualitaet::Sanft),
            CoachQualitaet::Sanft
        );
        assert_eq!(
            qualitaet_aus(None, CoachQualitaet::Ausgewogen),
            CoachQualitaet::Ausgewogen
        );
        assert_eq!(
            qualitaet_aus(Some(""), CoachQualitaet::Ausgewogen),
            CoachQualitaet::Ausgewogen
        );
        assert_eq!(
            qualitaet_aus(Some("unbekannt"), CoachQualitaet::Sanft),
            CoachQualitaet::Sanft
        );
        assert_eq!(
            qualitaet_aus(Some(" sanft "), CoachQualitaet::Ausgewogen),
            CoachQualitaet::Sanft
        );
        assert_eq!(
            qualitaet_aus(Some("ausgewogen"), CoachQualitaet::Sanft),
            CoachQualitaet::Ausgewogen
        );
        assert_eq!(
            qualitaet_aus(Some("gruendlich"), CoachQualitaet::Sanft),
            CoachQualitaet::Gruendlich
        );
    }

    #[test]
    fn coach_qualitaet_waehlt_passendes_modell_und_aufwand() {
        assert_eq!(
            modell_und_aufwand(CoachQualitaet::Sanft, "normal-m", "fast-m"),
            ("fast-m".into(), "low")
        );
        assert_eq!(
            modell_und_aufwand(CoachQualitaet::Sanft, "normal-m", "   "),
            ("normal-m".into(), "low")
        );
        assert_eq!(
            modell_und_aufwand(CoachQualitaet::Ausgewogen, "normal-m", "fast-m"),
            ("normal-m".into(), "medium")
        );
        assert_eq!(
            modell_und_aufwand(CoachQualitaet::Gruendlich, "normal-m", "fast-m"),
            ("normal-m".into(), "high")
        );
    }

    #[test]
    fn aktive_schriftliche_pruefung_sperrt_schreiben_ki_und_ueberdenken_ohne_llm() {
        let (_dir, state, vault, probe_id) = crate::pruefung::test_aktive_schriftliche_pruefung();
        assert!(schreiben_vault_pruefen(&state)
            .unwrap_err()
            .contains("stummgeschaltet"));
        let st = SchreibState::default();
        let text = "Ich glaube das ist gut.";
        {
            let mut u = st.urteile.lock().unwrap();
            u.0 = Some(Schreibung::Eszett);
            for w in schreiben::words(text) {
                u.1.insert(w.word.clone(), w.word.clone());
            }
        }
        // Empty queue panics if any LLM call is attempted.
        let nie = Fake(Mutex::new(Vec::new()));

        let ki = tauri::async_runtime::block_on(arbeit(
            &nie,
            &vault,
            &st,
            text,
            None,
            true,
            true,
            true,
            true,
            false,
            CoachQualitaet::Sanft,
        ));
        assert_eq!(ki.gefragt, 0);
        assert!(
            ki.fehler
                .as_deref()
                .is_some_and(|m| m.contains("stummgeschaltet")),
            "{ki:?}"
        );

        let ueber = tauri::async_runtime::block_on(ueberdenken_lauf(
            &nie,
            &vault,
            lern_core::Id::new(),
            text,
        ));
        assert!(ueber.ergebnis.is_none());
        assert!(
            ueber
                .fehler
                .as_deref()
                .is_some_and(|m| m.contains("stummgeschaltet")),
            "{ueber:?}"
        );

        crate::probe_abgeben_von(&state, &probe_id).unwrap();
        assert!(crate::pruefung::pruefe_tutor_nicht_stumm(&vault).is_ok());
    }
}
