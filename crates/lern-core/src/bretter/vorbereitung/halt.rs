//! A bigger preparation on a whiteboard (BG1): a round of the tutor that ran `LANG_AB_MS` without
//! showing anything. Its answer waits for his „Start“. The round itself lives in the app; these
//! lines only let the frame come back after a reload or a new start, so a ready answer still waits
//! for „Start“ and a round the app lost says so. Same log and same rules as the runs of VH1.

use chrono::{DateTime, Duration, FixedOffset, SecondsFormat};
use serde::Serialize;
use serde_json::{json, Value};

use super::super::protokoll::ORDNER;
use super::{s, schreibe, zeile, Art, HOECHSTENS_ALT_STUNDEN};
use crate::error::Error;
use crate::{log, Id, Result, Vault};

const START: &str = "vb_halt";
const ENDE: &str = "vb_halt_ende";
const WEG: &str = "vb_halt_weg";

/// The frame as the app shows it. `seit`: when the round began (RFC 3339).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "BrettHalt.ts", rename = "BrettHalt")
)]
pub struct Halt {
    pub id: String,
    pub brett: String,
    pub seit: String,
    pub art: Art,
    pub fehler: Option<String>,
}

/// The round `id` on `brett`, begun at `seit` by the app run `prozess`, became a bigger preparation.
pub fn beginne(
    vault: &Vault,
    id: &str,
    brett: &str,
    prozess: &str,
    seit: DateTime<FixedOffset>,
    jetzt: DateTime<FixedOffset>,
) -> Result<()> {
    if id.parse::<Id>().is_err() {
        return Err(Error::Rejected(format!("`{id}` ist keine ID")));
    }
    let seit = seit.to_rfc3339_opts(SecondsFormat::Millis, false);
    let e =
        json!({"art": START, "vorbereitung": id, "brett": brett, "prozess": prozess, "seit": seit});
    schreibe(vault, zeile(e), jetzt)
}

/// The round ended, with the sentence why not if it failed.
pub fn ende(
    vault: &Vault,
    id: &str,
    fehler: Option<&str>,
    jetzt: DateTime<FixedOffset>,
) -> Result<()> {
    let mut e = zeile(json!({"art": ENDE, "vorbereitung": id}));
    if let Some(f) = fehler {
        e.insert("fehler".into(), f.into());
    }
    schreibe(vault, e, jetzt)
}

/// „Start“, „Nochmal“ or a new question took it: it does not come back.
pub fn weg(vault: &Vault, id: &str, jetzt: DateTime<FixedOffset>) -> Result<()> {
    schreibe(vault, zeile(json!({"art": WEG, "vorbereitung": id})), jetzt)
}

/// The frame of this device that still waits, the newest, younger than half a day. A round begun by
/// another app run and never ended is `unterbrochen`: that app is gone, and so is its round.
pub fn offen(vault: &Vault, prozess: &str, jetzt: DateTime<FixedOffset>) -> Result<Option<Halt>> {
    let geraet = vault.device()?;
    let alle = log::read_shared(&vault.path(ORDNER))?;
    let grenze = jetzt - Duration::hours(HOECHSTENS_ALT_STUNDEN);
    let mut offene: std::collections::HashMap<String, (Halt, String, bool, usize)> =
        std::collections::HashMap::new();
    let mut letzter_block: std::collections::HashMap<String, DateTime<FixedOffset>> =
        std::collections::HashMap::new();
    for (seq, e) in alle.events.iter().enumerate() {
        if geraet.is_some() && s(e, "geraet") != geraet.as_deref() {
            continue;
        }
        if s(e, "art") == Some("wb_block") {
            if let (Some(brett), Some(t)) = (
                s(e, "brett"),
                s(e, "t").and_then(|t| DateTime::parse_from_rfc3339(t).ok()),
            ) {
                let e = letzter_block.entry(brett.into()).or_insert(t);
                *e = (*e).max(t);
            }
            continue;
        }
        let (Some(art), Some(id)) = (s(e, "art"), s(e, "vorbereitung")) else {
            continue;
        };
        match art {
            START => {
                let t = s(e, "t").and_then(|t| DateTime::parse_from_rfc3339(t).ok());
                let brett: String = s(e, "brett").unwrap_or_default().into();
                offene.insert(
                    brett.clone(),
                    (
                        Halt {
                            id: id.into(),
                            brett,
                            seit: s(e, "seit").unwrap_or_default().into(),
                            art: Art::Laeuft,
                            fehler: None,
                        },
                        s(e, "prozess").unwrap_or_default().into(),
                        t.is_some_and(|t| t >= grenze),
                        seq,
                    ),
                );
            }
            ENDE => {
                let Some((h, _, _, _)) = offene.values_mut().find(|(h, _, _, _)| h.id == id) else {
                    continue;
                };
                if let Some(f) = e.get("fehler").and_then(Value::as_str) {
                    h.art = Art::Fehler;
                    h.fehler = Some(f.into());
                } else {
                    h.art = Art::Bereit;
                }
            }
            WEG => {
                offene.retain(|_, (h, _, _, _)| h.id != id);
            }
            _ => {}
        }
    }
    Ok(offene
        .into_values()
        .filter(|(h, _, jung, _)| {
            if !*jung {
                return false;
            }
            // A ready halt without a newer wb_block on a board that already has one has nothing to hold.
            if h.art == Art::Bereit {
                if let (Some(&block_t), Ok(seit)) = (
                    letzter_block.get(&h.brett),
                    DateTime::parse_from_rfc3339(&h.seit),
                ) {
                    if block_t < seit {
                        return false;
                    }
                }
            }
            true
        })
        .max_by_key(|(_, _, _, seq)| *seq)
        .map(|(mut h, p, _, _)| {
            if h.art == Art::Laeuft && p != prozess {
                h.art = Art::Unterbrochen;
                h.fehler = Some("Die App wurde beendet, bevor die Vorbereitung fertig war.".into());
            }
            h
        }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        (dir, v)
    }

    fn um(min: i64) -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339("2026-12-05T10:00:00+01:00").unwrap() + Duration::minutes(min)
    }

    #[test]
    fn a_frame_comes_back_until_start_and_a_lost_round_is_interrupted() {
        let (_d, v) = vault();
        assert_eq!(offen(&v, "p1", um(0)).unwrap(), None);
        let id = Id::new().to_string();
        beginne(&v, &id, "B1", "p1", um(0), um(0)).unwrap();
        let h = offen(&v, "p1", um(1)).unwrap().unwrap();
        assert_eq!((h.brett.as_str(), h.art), ("B1", Art::Laeuft));
        // The app started anew: its round is gone.
        assert_eq!(
            offen(&v, "p2", um(1)).unwrap().unwrap().art,
            Art::Unterbrochen
        );
        ende(&v, &id, None, um(2)).unwrap();
        // Ready: after a new start the answer still waits for „Start“.
        assert_eq!(offen(&v, "p2", um(3)).unwrap().unwrap().art, Art::Bereit);
        assert_eq!(
            offen(&v, "p2", um(13 * 60)).unwrap(),
            None,
            "half a day old"
        );
        weg(&v, &id, um(4)).unwrap();
        assert_eq!(offen(&v, "p2", um(5)).unwrap(), None);
        assert!(beginne(&v, "kein id", "B1", "p1", um(0), um(0)).is_err());
    }

    #[test]
    fn an_error_stays_with_its_sentence_and_a_newer_round_wins() {
        let (_d, v) = vault();
        let a = Id::new().to_string();
        let b = Id::new().to_string();
        beginne(&v, &a, "B1", "p1", um(0), um(0)).unwrap();
        ende(&v, &a, Some("Kein Netz."), um(1)).unwrap();
        let h = offen(&v, "p1", um(2)).unwrap().unwrap();
        assert_eq!(
            (h.art, h.fehler.as_deref()),
            (Art::Fehler, Some("Kein Netz."))
        );
        beginne(&v, &b, "B2", "p1", um(3), um(3)).unwrap();
        // The older one's lines no longer count.
        ende(&v, &a, None, um(4)).unwrap();
        let h = offen(&v, "p1", um(5)).unwrap().unwrap();
        assert_eq!((h.id.as_str(), h.art), (b.as_str(), Art::Laeuft));
    }

    #[test]
    fn halt_on_board_b_does_not_drop_ready_halt_on_board_a() {
        let (_d, v) = vault();
        let a = Id::new().to_string();
        let b = Id::new().to_string();
        beginne(&v, &a, "B1", "p1", um(0), um(0)).unwrap();
        ende(&v, &a, None, um(1)).unwrap();
        beginne(&v, &b, "B2", "p1", um(2), um(2)).unwrap();
        weg(&v, &b, um(3)).unwrap();
        let h = offen(&v, "p1", um(4)).unwrap().unwrap();
        assert_eq!(
            (h.id.as_str(), h.brett.as_str(), h.art),
            (a.as_str(), "B1", Art::Bereit)
        );
    }

    #[test]
    fn ready_halt_without_newer_wb_block_does_not_hold_existing_block() {
        let (_d, v) = vault();
        let block = Id::new().to_string();
        let halt = Id::new().to_string();
        schreibe(
            &v,
            zeile(json!({
                "art": "wb_block",
                "brett": "B1",
                "block": block,
                "kacheln": [],
                "schritte": []
            })),
            um(0),
        )
        .unwrap();
        schreibe(
            &v,
            zeile(json!({"art": "wb_unterbrochen", "brett": "B1", "block": block})),
            um(2),
        )
        .unwrap();
        beginne(&v, &halt, "B1", "p1", um(2), um(2)).unwrap();
        ende(&v, &halt, None, um(3)).unwrap();
        schreibe(
            &v,
            zeile(json!({"art": "wb_geoeffnet", "brett": "B1"})),
            um(4),
        )
        .unwrap();
        // No new wb_block arrived at or after `seit`: reopening must not hold the older block at step 0.
        assert_eq!(offen(&v, "p2", um(5)).unwrap(), None);

        // Once a newer wb_block arrives at or after `seit`, the ready halt comes back for Start.
        let newer = Id::new().to_string();
        schreibe(
            &v,
            zeile(json!({
                "art": "wb_block",
                "brett": "B1",
                "block": newer,
                "kacheln": [],
                "schritte": []
            })),
            um(2),
        )
        .unwrap();
        let h = offen(&v, "p2", um(5)).unwrap().unwrap();
        assert_eq!((h.id.as_str(), h.art), (halt.as_str(), Art::Bereit));

        // Same second, strictly after `newer`: must still not hold the existing block.
        let halt2 = Id::new().to_string();
        beginne(
            &v,
            &halt2,
            "B1",
            "p1",
            um(2) + Duration::milliseconds(500),
            um(2) + Duration::milliseconds(500),
        )
        .unwrap();
        ende(&v, &halt2, None, um(6)).unwrap();
        assert_eq!(offen(&v, "p2", um(7)).unwrap(), None);
    }

    #[test]
    fn interrupted_and_failed_halts_without_newer_wb_block_stay_visible() {
        let (_d, v) = vault();
        let block = Id::new().to_string();
        let halt = Id::new().to_string();
        schreibe(
            &v,
            zeile(json!({
                "art": "wb_block",
                "brett": "B1",
                "block": block,
                "kacheln": [],
                "schritte": []
            })),
            um(2),
        )
        .unwrap();
        // Same second, strictly before `seit`: no newer wb_block arrived.
        beginne(
            &v,
            &halt,
            "B1",
            "p1",
            um(2) + Duration::milliseconds(500),
            um(2) + Duration::milliseconds(500),
        )
        .unwrap();
        // Still running in the same process stays visible.
        assert_eq!(offen(&v, "p1", um(3)).unwrap().unwrap().art, Art::Laeuft);
        // After restart (different process) without a newer wb_block, it must stay visible as interrupted.
        let h = offen(&v, "p2", um(3)).unwrap().unwrap();
        assert_eq!((h.id.as_str(), h.art), (halt.as_str(), Art::Unterbrochen));

        // A failed halt without a newer wb_block must stay visible with its message too.
        ende(&v, &halt, Some("Kein Netz."), um(4)).unwrap();
        let h = offen(&v, "p2", um(5)).unwrap().unwrap();
        assert_eq!(
            (h.id.as_str(), h.art, h.fehler.as_deref()),
            (halt.as_str(), Art::Fehler, Some("Kein Netz."))
        );

        // With a newer wb_block after `seit`, an interrupted halt still comes back.
        let halt2 = Id::new().to_string();
        beginne(&v, &halt2, "B1", "p1", um(6), um(6)).unwrap();
        let newer = Id::new().to_string();
        schreibe(
            &v,
            zeile(json!({
                "art": "wb_block",
                "brett": "B1",
                "block": newer,
                "kacheln": [],
                "schritte": []
            })),
            um(7),
        )
        .unwrap();
        let h = offen(&v, "p2", um(8)).unwrap().unwrap();
        assert_eq!((h.id.as_str(), h.art), (halt2.as_str(), Art::Unterbrochen));
    }
}
