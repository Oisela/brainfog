//! Daily limit, today's learning time and the lengths of the breaks as Tauri commands. The rule
//! for counting lives in `lern_core::lernzeit`; this only reads the clock and translates errors.

use chrono::{DateTime, Duration, FixedOffset, Local, Utc};
use lern_core::lernzeit::{
    self, KartenGrenzen, LernzeitHeute, PomodoroLaengen, MAX_ARBEIT_MIN, MAX_GRENZE_MIN,
    MAX_PAUSE_MIN,
};
use lern_core::pausenerfolg::{self, PausenErfolg};
use tauri::State;

use crate::{aktueller_vault, AppState};

pub fn tagesgrenze_von(state: &AppState) -> Result<Option<u32>, String> {
    let vault = aktueller_vault(state)?;
    Ok(lernzeit::tagesgrenze(&vault))
}

pub fn tagesgrenze_setzen_von(state: &AppState, minuten: Option<u32>) -> Result<(), String> {
    if minuten.is_some_and(|n| n == 0 || n > MAX_GRENZE_MIN) {
        return Err(format!(
            "Die Tagesobergrenze muss zwischen 1 und {MAX_GRENZE_MIN} Minuten liegen."
        ));
    }
    let vault = aktueller_vault(state)?;
    lernzeit::setze_tagesgrenze(&vault, minuten).map_err(|e| e.to_string())
}

pub fn lernzeit_heute_am(
    state: &AppState,
    jetzt: DateTime<FixedOffset>,
) -> Result<LernzeitHeute, String> {
    let vault = aktueller_vault(state)?;
    lernzeit::lernzeit_heute(&vault, jetzt).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn tagesgrenze_lesen(state: State<'_, AppState>) -> Result<Option<u32>, String> {
    tagesgrenze_von(&state)
}

/// `minuten: null` removes the limit.
#[tauri::command]
pub async fn tagesgrenze_setzen(
    state: State<'_, AppState>,
    minuten: Option<u32>,
) -> Result<(), String> {
    tagesgrenze_setzen_von(&state, minuten)
}

#[tauri::command]
pub async fn karten_grenzen_lesen(state: State<'_, AppState>) -> Result<KartenGrenzen, String> {
    let vault = aktueller_vault(&state)?;
    Ok(lernzeit::karten_grenzen(&vault))
}

#[tauri::command]
pub async fn karten_grenzen_setzen(
    state: State<'_, AppState>,
    minuten: u32,
    neue: u32,
    mc_richtig: u32,
) -> Result<(), String> {
    let vault = aktueller_vault(&state)?;
    let grenzen = KartenGrenzen {
        minuten,
        neue,
        mc_richtig,
    };
    lernzeit::setze_karten_grenzen(&vault, grenzen).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn pomodoro_lesen(state: State<'_, AppState>) -> Result<PomodoroLaengen, String> {
    let vault = aktueller_vault(&state)?;
    Ok(lernzeit::pomodoro(&vault))
}

#[tauri::command]
pub async fn pausen_erfolg(
    state: State<'_, AppState>,
    seit_ms: i64,
) -> Result<PausenErfolg, String> {
    let vault = aktueller_vault(&state)?;
    let seit = DateTime::<Utc>::from_timestamp_millis(seit_ms)
        .ok_or("Der Beginn der Lernphase ist ungültig.")?;
    pausenerfolg::read(&vault, Local::now().fixed_offset(), seit.fixed_offset())
        .map_err(|e| e.to_string())
}

pub fn pomodoro_setzen_von(state: &AppState, laengen: PomodoroLaengen) -> Result<(), String> {
    if !(1..=MAX_ARBEIT_MIN).contains(&laengen.arbeit_min)
        || !(1..=MAX_PAUSE_MIN).contains(&laengen.pause_min)
    {
        return Err(format!(
            "Arbeit geht von 1 bis {MAX_ARBEIT_MIN} Minuten, Pause von 1 bis {MAX_PAUSE_MIN}."
        ));
    }
    let vault = aktueller_vault(state)?;
    lernzeit::setze_pomodoro(&vault, laengen).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn pomodoro_setzen(
    state: State<'_, AppState>,
    an: bool,
    arbeit_min: u32,
    pause_min: u32,
) -> Result<(), String> {
    let laengen = PomodoroLaengen {
        an,
        arbeit_min,
        pause_min,
    };
    pomodoro_setzen_von(&state, laengen)
}

pub fn lernpause_merken_am(
    state: &AppState,
    bis: DateTime<FixedOffset>,
    sekunden: u32,
) -> Result<(), String> {
    let vault = aktueller_vault(state)?;
    // Never longer than a break can be, whatever the view reports.
    let sekunden = sekunden.min(MAX_PAUSE_MIN * 60);
    let von = bis - Duration::seconds(i64::from(sekunden));
    lernzeit::lernpause_merken(&vault, von, bis).map_err(|e| e.to_string())
}

/// A break just ended after `sekunden`: that time is no learning time.
#[tauri::command]
pub async fn lernpause_merken(state: State<'_, AppState>, sekunden: u32) -> Result<(), String> {
    lernpause_merken_am(&state, Local::now().fixed_offset(), sekunden)
}

// async: reads every session log; the clock is read here and passed into the core.
#[tauri::command]
pub async fn lernzeit_heute(state: State<'_, AppState>) -> Result<LernzeitHeute, String> {
    lernzeit_heute_am(&state, Local::now().fixed_offset())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::open_vault;
    use lern_core::Vault;

    #[test]
    fn limit_and_time_through_the_commands() {
        let state = AppState::default();
        let jetzt = Local::now().fixed_offset();
        assert!(tagesgrenze_von(&state).is_err());
        assert!(lernzeit_heute_am(&state, jetzt).is_err());

        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap();
        open_vault(&state, dir.path()).unwrap();
        assert_eq!(tagesgrenze_von(&state).unwrap(), None);
        tagesgrenze_setzen_von(&state, Some(60)).unwrap();
        assert_eq!(tagesgrenze_von(&state).unwrap(), Some(60));
        let h = lernzeit_heute_am(&state, jetzt).unwrap();
        assert_eq!((h.minuten, h.grenze_min, h.erreicht), (0, Some(60), false));

        assert!(tagesgrenze_setzen_von(&state, Some(0))
            .unwrap_err()
            .contains("zwischen 1 und 1440"));
        tagesgrenze_setzen_von(&state, None).unwrap();
        assert_eq!(tagesgrenze_von(&state).unwrap(), None);
    }

    #[test]
    fn break_lengths_are_checked_and_a_break_is_no_learning_time() {
        let state = AppState::default();
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        open_vault(&state, dir.path()).unwrap();
        let laengen = |an, arbeit_min, pause_min| PomodoroLaengen {
            an,
            arbeit_min,
            pause_min,
        };
        pomodoro_setzen_von(&state, laengen(true, 50, 10)).unwrap();
        assert_eq!(lernzeit::pomodoro(&vault), laengen(true, 50, 10));
        pomodoro_setzen_von(&state, laengen(false, 50, 10)).unwrap();
        assert_eq!(lernzeit::pomodoro(&vault), laengen(false, 50, 10));
        assert!(pomodoro_setzen_von(&state, laengen(true, 0, 5))
            .unwrap_err()
            .contains("Arbeit geht von 1 bis 240"));
        assert!(pomodoro_setzen_von(&state, laengen(true, 25, 0))
            .unwrap_err()
            .contains("Pause von 1 bis 60"));

        let bis = DateTime::parse_from_rfc3339("2026-10-29T18:07:00+01:00").unwrap();
        lernpause_merken_am(&state, bis, 300).unwrap();
        let events = lern_core::log::read_all(&vault.path("sitzungen"))
            .unwrap()
            .events;
        assert_eq!(events[0]["art"], "lernpause");
        assert_eq!(events[0]["von"], "2026-10-29T18:02:00+01:00");
        assert_eq!(events[0]["bis"], "2026-10-29T18:07:00+01:00");
    }
}
