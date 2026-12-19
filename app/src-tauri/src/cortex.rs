//! The list "Cortex: Themen" and its settings as Tauri commands. Importance, the ring "bereit"
//! and the rates are computed in `lern_core::stufen`; this reads the clock, puts the pieces of
//! one subject together and says errors in German.

use chrono::{DateTime, FixedOffset, Local, Weekday};
use lern_core::gehirn;
use lern_core::lernzeit::{self, MAX_GRENZE_MIN};
use lern_core::stufen::{
    self, Behaltensraten, Bereit, ThemaWichtigkeit, Wer, Wichtigkeit, MAX_RATE, MIN_RATE,
};
use lern_core::Error;
use lern_core::Id;
use lern_core::{bearbeiten, heute, lehrhinweise, pause, quellenrang, themenbloecke, uebersicht};
use serde::Serialize;
use tauri::State;

use crate::{aktueller_vault, AppState};

/// A topic of the list with the start of its chain (formula and variant come with 0.8.5 K4).
#[derive(Debug, Serialize)]
pub struct CortexThema {
    #[serde(flatten)]
    pub thema: ThemaWichtigkeit,
    /// The start of a task of this topic was found alone at least once.
    pub anfang: bool,
    /// KW8b: where it caught before on this topic (his questions on side tiles, redrawn tiles),
    /// from the logs of the whiteboards, at most three, newest first; computed in the core.
    pub hakte: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct CortexThemen {
    pub themen: Vec<CortexThema>,
    pub bereit: Bereit,
    pub raten: Behaltensraten,
}

pub fn themen_am(
    state: &AppState,
    jetzt: DateTime<FixedOffset>,
    fach: &str,
) -> Result<CortexThemen, String> {
    let vault = aktueller_vault(state)?;
    let heute = jetzt.date_naive();
    let fehler = |e: lern_core::Error| e.to_string();
    let themen = stufen::themen(&vault, heute, fach).map_err(fehler)?;
    // One state for the ring and the chain: computing it is the expensive part.
    let stand = gehirn::lernstand(&vault, jetzt).map_err(fehler)?;
    let muss: Vec<String> = themen
        .iter()
        .filter(|t| t.wichtigkeit == Wichtigkeit::Muss)
        .map(|t| t.thema.clone())
        .collect();
    let tage_bis = uebersicht::faecher(&vault, heute)
        .map_err(fehler)?
        .faecher
        .into_iter()
        .find(|f| f.id == fach)
        .and_then(|f| f.tage_bis);
    let bereit = Bereit {
        tage_bis,
        ..stufen::bereit_aus(&muss, &stand)
    };
    // One pass over the logs of the whiteboards for all topics.
    let mut hakte = lehrhinweise::hakte_alle(&vault);
    let themen = themen
        .into_iter()
        .map(|t| {
            let s = t.thema.parse::<Id>().ok().and_then(|id| stand.thema(id));
            CortexThema {
                anfang: s.is_some_and(|s| s.anfang.allein > 0),
                hakte: hakte.remove(&t.thema),
                thema: t,
            }
        })
        .collect();
    Ok(CortexThemen {
        themen,
        bereit,
        raten: stufen::behaltensraten(&vault),
    })
}

pub fn wichtigkeit_setzen_am(
    state: &AppState,
    jetzt: DateTime<FixedOffset>,
    thema: &str,
    wert: Option<Wichtigkeit>,
) -> Result<(), String> {
    let vault = aktueller_vault(state)?;
    stufen::setzen(&vault, jetzt, thema, wert, Wer::Nutzer).map_err(|e| e.to_string())
}

/// The core checks the rates; a refusal is only said in German, with the core's bounds.
pub fn raten_setzen_von(state: &AppState, r: Behaltensraten) -> Result<(), String> {
    let vault = aktueller_vault(state)?;
    stufen::setze_behaltensraten(&vault, r).map_err(|e| match e {
        Error::Rejected(_) => format!(
            "Jede Zahl liegt zwischen {} und {}, und Wichtigeres braucht mindestens dieselbe Zahl: „muss ich wirklich können“ ≥ „einfach behalten“ ≥ „nicht ganz vergessen“.",
            komma(MIN_RATE),
            komma(MAX_RATE)
        ),
        e => e.to_string(),
    })
}

fn komma(x: f64) -> String {
    format!("{x:.2}").replace('.', ",")
}

const TAGE: [Weekday; 7] = [
    Weekday::Mon,
    Weekday::Tue,
    Weekday::Wed,
    Weekday::Thu,
    Weekday::Fri,
    Weekday::Sat,
    Weekday::Sun,
];

/// `tag` 0 is Monday; `minuten: None` removes the day's own limit, 0 is a free day.
pub fn grenze_tag_setzen_von(
    state: &AppState,
    tag: usize,
    minuten: Option<u32>,
) -> Result<(), String> {
    let tag = *TAGE.get(tag).ok_or("Unbekannter Wochentag.")?;
    let vault = aktueller_vault(state)?;
    lernzeit::setze_grenze_je_tag(&vault, tag, minuten).map_err(|e| match e {
        Error::Rejected(_) => {
            format!("Zwischen 0 und {MAX_GRENZE_MIN} Minuten, 0 ist ein freier Tag.")
        }
        e => e.to_string(),
    })
}

// async: reads every log for the state of the topics.
#[tauri::command]
pub async fn cortex_themen(
    state: State<'_, AppState>,
    fach: String,
) -> Result<CortexThemen, String> {
    themen_am(&state, Local::now().fixed_offset(), &fach)
}

/// `wert: null` takes the choice back, the proposal holds again.
#[tauri::command]
pub async fn wichtigkeit_setzen(
    state: State<'_, AppState>,
    thema: String,
    wert: Option<Wichtigkeit>,
) -> Result<(), String> {
    wichtigkeit_setzen_am(&state, Local::now().fixed_offset(), &thema, wert)
}

#[tauri::command]
pub async fn behaltensraten_lesen(state: State<'_, AppState>) -> Result<Behaltensraten, String> {
    Ok(stufen::behaltensraten(&aktueller_vault(&state)?))
}

#[tauri::command]
pub async fn behaltensraten_setzen(
    state: State<'_, AppState>,
    raten: Behaltensraten,
) -> Result<(), String> {
    raten_setzen_von(&state, raten)
}

/// The own limit of each weekday, Monday first.
#[tauri::command]
pub async fn grenze_je_tag_lesen(state: State<'_, AppState>) -> Result<[Option<u32>; 7], String> {
    Ok(lernzeit::grenze_je_tag(&aktueller_vault(&state)?))
}

#[tauri::command]
pub async fn grenze_tag_setzen(
    state: State<'_, AppState>,
    tag: usize,
    minuten: Option<u32>,
) -> Result<(), String> {
    grenze_tag_setzen_von(&state, tag, minuten)
}

fn fach_id(fach: &str) -> Result<Id, String> {
    fach.trim()
        .parse()
        .map_err(|_| format!("Ungültige Fach-ID: {fach}"))
}

/// The topics of a subject as blocks with their box (0.8.20, F1), for the page "Fach: Themen" and
/// the small boxes in the Cortex overview.
pub fn themen_bloecke_am(
    state: &AppState,
    jetzt: DateTime<FixedOffset>,
    fach: &str,
) -> Result<Vec<themenbloecke::ThemenBlock>, String> {
    let id = fach_id(fach)?;
    let vault = aktueller_vault(state)?;
    themenbloecke::themen_bloecke(&vault, id, heute::lerntag(jetzt)).map_err(|e| e.to_string())
}

/// The colour of a subject (`#rrggbb`); `None` gives it back its colour by position.
pub fn fach_farbe_setzen_von(
    state: &AppState,
    fach: &str,
    farbe: Option<&str>,
) -> Result<(), String> {
    let vault = aktueller_vault(state)?;
    bearbeiten::setze_farbe(&vault, fach, farbe).map_err(|e| e.to_string())
}

/// Pauses a subject (`an`) or ends its pause, from the learning day of `jetzt` on.
pub fn fach_pause_setzen_am(
    state: &AppState,
    jetzt: DateTime<FixedOffset>,
    fach: &str,
    an: bool,
) -> Result<(), String> {
    let id = fach_id(fach)?;
    let vault = aktueller_vault(state)?;
    let tag = heute::lerntag(jetzt);
    if an {
        pause::pausieren(&vault, id, tag, None)
    } else {
        pause::fortsetzen(&vault, id, tag, None)
    }
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn themen_bloecke(
    state: State<'_, AppState>,
    fach: String,
) -> Result<Vec<themenbloecke::ThemenBlock>, String> {
    themen_bloecke_am(&state, Local::now().fixed_offset(), &fach)
}

#[tauri::command]
pub async fn fach_farbe_setzen(
    state: State<'_, AppState>,
    fach: String,
    farbe: Option<String>,
) -> Result<(), String> {
    fach_farbe_setzen_von(&state, &fach, farbe.as_deref())
}

#[tauri::command]
pub async fn fach_pause_setzen(
    state: State<'_, AppState>,
    fach: String,
    an: bool,
) -> Result<(), String> {
    fach_pause_setzen_am(&state, Local::now().fixed_offset(), &fach, an)
}

pub fn quellen_rang_von(state: &AppState, fach: &str) -> Result<quellenrang::QuellenRang, String> {
    let vault = aktueller_vault(state)?;
    quellenrang::lesen(&vault, fach).map_err(|e| e.to_string())
}

pub fn quellen_rang_setzen_von(
    state: &AppState,
    fach: &str,
    quellen: &[String],
    hauptskriptum: Option<&str>,
) -> Result<quellenrang::QuellenRang, String> {
    let vault = aktueller_vault(state)?;
    quellenrang::setze_rangfolge(&vault, fach, quellen, hauptskriptum).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn quellen_rang(
    state: State<'_, AppState>,
    fach: String,
) -> Result<quellenrang::QuellenRang, String> {
    quellen_rang_von(&state, &fach)
}

#[tauri::command]
pub async fn quellen_rang_setzen(
    state: State<'_, AppState>,
    fach: String,
    quellen: Vec<String>,
    hauptskriptum: Option<String>,
) -> Result<quellenrang::QuellenRang, String> {
    quellen_rang_setzen_von(&state, &fach, &quellen, hauptskriptum.as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::open_vault;
    use lern_core::objekte::{self, Typ};
    use lern_core::Vault;

    fn jetzt() -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339("2026-11-26T12:00:00+01:00").unwrap()
    }

    #[test]
    fn a_click_sets_the_importance_and_the_list_keeps_it() {
        let state = AppState::default();
        assert!(themen_am(&state, jetzt(), "x").is_err());
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let fach = objekte::create(&v, Typ::Fach, "Optik", None).unwrap();
        let fach_id = fach.id().unwrap();
        let linsen = objekte::create(&v, Typ::Thema, "Linsen", Some(fach_id))
            .unwrap()
            .id()
            .unwrap()
            .to_string();
        open_vault(&state, dir.path()).unwrap();
        let fach_id = fach_id.to_string();

        let liste = themen_am(&state, jetzt(), &fach_id).unwrap();
        assert_eq!(liste.themen.len(), 1);
        let t = &liste.themen[0];
        assert_eq!(
            (t.thema.wichtigkeit, t.thema.gewaehlt, t.anfang),
            (Wichtigkeit::Behalten, None, false)
        );
        assert_eq!((liste.bereit.muss, liste.bereit.tage_bis), (0, None));

        wichtigkeit_setzen_am(&state, jetzt(), &linsen, Some(Wichtigkeit::Muss)).unwrap();
        let liste = themen_am(&state, jetzt(), &fach_id).unwrap();
        let t = &liste.themen[0].thema;
        assert_eq!(
            (t.wichtigkeit, t.gewaehlt),
            (Wichtigkeit::Muss, Some(Wer::Nutzer))
        );
        assert_eq!((liste.bereit.muss, liste.bereit.bereit), (1, 0));
        // The shape the list reads: the topic's fields flat beside the chain.
        let json = serde_json::to_value(&liste).unwrap();
        assert_eq!(json["themen"][0]["wichtigkeit"], "muss");
        assert_eq!(json["themen"][0]["anfang"], false);
        assert_eq!(json["raten"]["behalten"], 0.9);

        assert!(wichtigkeit_setzen_am(&state, jetzt(), "kein-thema", None).is_err());
    }

    #[test]
    fn colour_pause_and_blocks_through_the_commands() {
        let state = AppState::default();
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let fach = objekte::create(&v, Typ::Fach, "E4", None).unwrap();
        let fach_id = fach.id().unwrap();
        objekte::create(&v, Typ::Thema, "Gitter", Some(fach_id)).unwrap();
        open_vault(&state, dir.path()).unwrap();
        let fach_id = fach_id.to_string();
        let zeile = || {
            uebersicht::faecher(&v, jetzt().date_naive())
                .unwrap()
                .faecher
                .remove(0)
        };

        let bloecke = themen_bloecke_am(&state, jetzt(), &fach_id).unwrap();
        assert_eq!(bloecke.len(), 1);
        assert_eq!(bloecke[0].titel, "Gitter");
        assert!(themen_bloecke_am(&state, jetzt(), "kaputt").is_err());

        fach_farbe_setzen_von(&state, &fach_id, Some("#3A6EA5")).unwrap();
        assert_eq!(zeile().farbe.as_deref(), Some("#3a6ea5"));
        assert!(fach_farbe_setzen_von(&state, &fach_id, Some("blau")).is_err());
        fach_farbe_setzen_von(&state, &fach_id, None).unwrap();
        assert_eq!(zeile().farbe, None);

        fach_pause_setzen_am(&state, jetzt(), &fach_id, true).unwrap();
        assert!(zeile().pausiert);
        fach_pause_setzen_am(&state, jetzt(), &fach_id, false).unwrap();
        assert!(!zeile().pausiert);
    }

    #[test]
    fn rates_and_weekday_limits_are_checked_in_german() {
        let state = AppState::default();
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        open_vault(&state, dir.path()).unwrap();
        let r = |muss, behalten, nicht_vergessen| Behaltensraten {
            muss,
            behalten,
            nicht_vergessen,
        };
        raten_setzen_von(&state, r(0.95, 0.85, 0.8)).unwrap();
        assert_eq!(stufen::behaltensraten(&v).behalten, 0.85);
        assert!(raten_setzen_von(&state, r(0.95, 0.6, 0.6))
            .unwrap_err()
            .contains("zwischen 0,70 und 0,99"));
        assert!(raten_setzen_von(&state, r(0.8, 0.9, 0.7))
            .unwrap_err()
            .contains("mindestens dieselbe Zahl"));
        assert_eq!(
            stufen::behaltensraten(&v).behalten,
            0.85,
            "refused changes nothing"
        );

        grenze_tag_setzen_von(&state, 0, Some(30)).unwrap();
        grenze_tag_setzen_von(&state, 6, Some(0)).unwrap();
        let tage = lernzeit::grenze_je_tag(&v);
        assert_eq!((tage[0], tage[1], tage[6]), (Some(30), None, Some(0)));
        grenze_tag_setzen_von(&state, 0, None).unwrap();
        assert_eq!(lernzeit::grenze_je_tag(&v)[0], None);
        assert!(grenze_tag_setzen_von(&state, 7, Some(10)).is_err());
        assert!(grenze_tag_setzen_von(&state, 1, Some(MAX_GRENZE_MIN + 1))
            .unwrap_err()
            .contains("freier Tag"));
    }

    #[test]
    fn quellen_rang_reads_and_updates_subject_priority() {
        let state = AppState::default();
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let fach = objekte::create(&v, Typ::Fach, "Optik", None).unwrap();
        let fach_id = fach.id().unwrap().to_string();
        std::fs::write(
            fach.path.parent().unwrap().join(lern_core::leseplan::DATEI),
            format!(
                "---\nid: 01M61H2CE45YKR6N0PCTWSMM3D\ntyp: leseplan\nschema: 1\ntitel: Skript\nfach: {fach_id}\nabschnitte:\n- nr: '1'\n  titel: Eins\n  link: haupt.pdf#page=1\n- nr: '2'\n  titel: Zwei\n  link: folien.pdf#page=2\n---\n"
            ),
        )
        .unwrap();
        open_vault(&state, dir.path()).unwrap();

        let start = quellen_rang_von(&state, &fach_id).unwrap();
        assert_eq!(start.quellen, ["haupt.pdf", "folien.pdf"]);
        assert_eq!(start.hauptskriptum, None);

        let neu = quellen_rang_setzen_von(
            &state,
            &fach_id,
            &["folien.pdf".into(), "haupt.pdf".into()],
            Some("folien.pdf"),
        )
        .unwrap();
        assert_eq!(neu.hauptskriptum.as_deref(), Some("folien.pdf"));
        assert_eq!(neu.quellen, ["folien.pdf", "haupt.pdf"]);
        assert_eq!(quellen_rang_von(&state, &fach_id).unwrap(), neu);
        assert!(quellen_rang_setzen_von(&state, &fach_id, &["../evil.pdf".into()], None).is_err());
    }
}
