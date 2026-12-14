//! "Rückgängig" beyond the session (WB1b). The app remembers what takes back each thing he did;
//! it is written to the history of the board as `wb_zug` (one line for a whole move, however many
//! tiles it touched) and `wb_zug_zurueck` when it was taken back. The stack is read from that log,
//! so it survives a restart and the log is never shortened: taking back is a new line.
//! See `docs/format/whiteboard.md`, "Rückgängig über die Sitzung hinaus".

use std::collections::BTreeMap;

use serde::Serialize;
use serde_json::Value;

use super::protokoll;
use crate::error::Result;
use crate::log::Event;
use crate::Vault;

/// What can be taken back after a restart: the last ones are enough, as in the app.
pub const MAX_ZUEGE: usize = 100;
/// Events of one move: a clear of a full board is one move.
const MAX_EREIGNISSE: usize = 500;
/// One line of the log; a move with long strokes that does not fit stays in memory only.
pub(crate) const MAX_BYTES: usize = 256 * 1024;
const ARTEN: [&str; 4] = ["brett_lege", "brett_aendere", "brett_weg", "brett_verbinde"];

/// A move that can be taken back: the events that do it, and old ID with new ID for everything
/// that comes back under a new one.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Zug {
    pub zug: String,
    pub zurueck: Vec<Value>,
    pub ersetzt: Vec<(String, String)>,
}

/// The rules of the lines `wb_zug` and `wb_zug_zurueck`, called by `protokoll::pruefe`.
pub(crate) fn pruefe_form(art: &str, e: &Event) -> std::result::Result<(), String> {
    if art != "wb_zug" {
        return Ok(());
    }
    let zurueck = e
        .get("zurueck")
        .and_then(Value::as_array)
        .filter(|z| (1..=MAX_EREIGNISSE).contains(&z.len()))
        .ok_or_else(|| {
            format!("`zurueck` ist eine Liste von 1 bis {MAX_EREIGNISSE} Ereignissen.")
        })?;
    for z in zurueck {
        let art = z.get("art").and_then(Value::as_str).unwrap_or_default();
        if !ARTEN.contains(&art) || z.get("wer").and_then(Value::as_str) != Some("ich") {
            return Err(format!(
                "Jedes Ereignis in `zurueck` ist eines von {} mit `wer: ich`.",
                ARTEN.join(", ")
            ));
        }
    }
    if let Some(e) = e.get("ersetzt") {
        serde_json::from_value::<Vec<(String, String)>>(e.clone())
            .map_err(|f| format!("`ersetzt` ist eine Liste von Paaren `[alt, neu]`: {f}"))?;
    }
    if Value::Array(zurueck.clone()).to_string().len() > MAX_BYTES {
        return Err(format!(
            "Der Zug ist zu groß für das Log (über {} KB).",
            MAX_BYTES / 1024
        ));
    }
    Ok(())
}

/// The moves of board `brett` that can still be taken back, the oldest first: every `wb_zug` that
/// no `wb_zug_zurueck` took back, the last [`MAX_ZUEGE`].
pub fn offene(vault: &Vault, brett: &str) -> Result<Vec<Zug>> {
    Ok(offene_aus(&protokoll::lesen(vault, Some(brett))?))
}

fn offene_aus(events: &[Event]) -> Vec<Zug> {
    let text = |e: &Event, k: &str| e.get(k).and_then(Value::as_str).map(str::to_string);
    let mut stapel: Vec<Zug> = Vec::new();
    let mut ersetzt_von: BTreeMap<String, ()> = BTreeMap::new();
    for e in events {
        match e.get("art").and_then(Value::as_str) {
            Some("wb_zug") => {
                let (Some(zug), Some(z)) =
                    (text(e, "zug"), e.get("zurueck").and_then(Value::as_array))
                else {
                    continue;
                };
                let ersetzt = e
                    .get("ersetzt")
                    .and_then(|v| serde_json::from_value(v.clone()).ok())
                    .unwrap_or_default();
                ersetzt_von.insert(zug.clone(), ());
                stapel.push(Zug {
                    zug,
                    zurueck: z.clone(),
                    ersetzt,
                });
            }
            Some("wb_zug_zurueck") => {
                if let Some(zug) = text(e, "zug") {
                    stapel.retain(|z| z.zug != zug);
                }
            }
            _ => {}
        }
    }
    let ueber = stapel.len().saturating_sub(MAX_ZUEGE);
    stapel.split_off(ueber)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Id;
    use serde_json::json;

    fn vault() -> (tempfile::TempDir, Vault) {
        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();
        v.set_device("pc").unwrap();
        (d, v)
    }

    /// The ID of a board the vault knows: the log refuses lines for a board that is not there.
    fn brett(v: &Vault) -> Id {
        super::super::anlegen(v, "Zuege", None, None, None)
            .unwrap()
            .id
            .parse()
            .unwrap()
    }

    fn zug(v: &Vault, brett: &str, zug: Id, n: usize) -> Result<()> {
        let z: Vec<Value> = (0..n)
            .map(|i| json!({"art": "brett_weg", "wer": "ich", "id": format!("K{i}")}))
            .collect();
        let e = json!({"art": "wb_zug", "brett": brett, "zug": zug.to_string(), "zurueck": z});
        protokoll::schreibe(
            v,
            e.as_object().unwrap().clone(),
            chrono::Local::now().fixed_offset(),
        )
        .map(|_| ())
    }

    fn zurueck(v: &Vault, brett: &str, zug: Id) {
        let e = json!({"art": "wb_zug_zurueck", "brett": brett, "zug": zug.to_string()});
        protokoll::schreibe(
            v,
            e.as_object().unwrap().clone(),
            chrono::Local::now().fixed_offset(),
        )
        .unwrap();
    }

    #[test]
    fn a_whole_move_is_one_line_and_survives_in_the_log() {
        let (_d, v) = vault();
        let (b, z1, z2) = (brett(&v), Id::new(), Id::new());
        zug(&v, &b.to_string(), z1, 7).unwrap();
        zug(&v, &b.to_string(), z2, 1).unwrap();
        let o = offene(&v, &b.to_string()).unwrap();
        assert_eq!(o.len(), 2);
        assert_eq!(o[0].zurueck.len(), 7);
        assert_eq!(o[1].zug, z2.to_string());
        // Another board has none of them.
        assert!(offene(&v, &Id::new().to_string()).unwrap().is_empty());
    }

    #[test]
    fn taking_back_is_a_new_line_and_the_next_older_move_is_next() {
        let (_d, v) = vault();
        let (b, z1, z2) = (brett(&v), Id::new(), Id::new());
        zug(&v, &b.to_string(), z1, 2).unwrap();
        zug(&v, &b.to_string(), z2, 3).unwrap();
        zurueck(&v, &b.to_string(), z2);
        let o = offene(&v, &b.to_string()).unwrap();
        assert_eq!(
            o.iter().map(|z| z.zug.clone()).collect::<Vec<_>>(),
            [z1.to_string()]
        );
        // Nothing was removed from the log.
        let n = protokoll::lesen(&v, Some(&b.to_string())).unwrap().len();
        assert_eq!(n, 3);
    }

    #[test]
    fn only_the_last_hundred_stay_and_bad_lines_are_refused() {
        let (_d, v) = vault();
        let b = brett(&v).to_string();
        for _ in 0..(MAX_ZUEGE + 3) {
            zug(&v, &b, Id::new(), 1).unwrap();
        }
        assert_eq!(offene(&v, &b).unwrap().len(), MAX_ZUEGE);
        assert!(zug(&v, &b, Id::new(), 0).is_err());
        assert!(zug(&v, &b, Id::new(), MAX_EREIGNISSE + 1).is_err());
        // Only events of his own may be in it: the tutor's lines are not his to take back.
        let e = json!({"art": "wb_zug", "brett": b, "zug": Id::new().to_string(),
            "zurueck": [{"art": "brett_weg", "wer": "tutor", "id": "K"}]});
        let jetzt = chrono::Local::now().fixed_offset();
        assert!(protokoll::schreibe(&v, e.as_object().unwrap().clone(), jetzt).is_err());
        let e = json!({"art": "wb_zug", "brett": b, "zug": Id::new().to_string(),
            "zurueck": [{"art": "wb_block", "wer": "ich"}]});
        assert!(protokoll::schreibe(&v, e.as_object().unwrap().clone(), jetzt).is_err());
    }

    #[test]
    fn wb_zug_between_64kb_and_256kb_is_accepted_and_read_back() {
        let (_d, v) = vault();
        let b = brett(&v).to_string();
        let zug_id = Id::new();
        let payload = "x".repeat(90 * 1024);
        let e = json!({
            "art": "wb_zug",
            "brett": b,
            "zug": zug_id.to_string(),
            "zurueck": [{"art": "brett_lege", "wer": "ich", "daten": payload}],
        });
        let jetzt = chrono::Local::now().fixed_offset();
        protokoll::schreibe(&v, e.as_object().unwrap().clone(), jetzt).unwrap();
        let o = offene(&v, &b).unwrap();
        assert_eq!(o.len(), 1);
        assert_eq!(o[0].zug, zug_id.to_string());
    }
}
