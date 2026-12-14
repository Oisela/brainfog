//! How building the platform stands: `bau.json`, `guthaben.json` and `bau-pause` in a folder
//! the caller passes (on the build PC `~/.cache/plattform/`, see `docs/format/plattform-stand.md`).
//! Only reads. Not part of the vault: on other devices the folder is missing, which is no error.
//!
//! Reading is tolerant: every field may be missing and unknown fields are skipped. A missing
//! file is an absent part; an unreadable one is an absent part plus a message naming the file.

use std::collections::BTreeMap;
use std::path::Path;

use chrono::{DateTime, FixedOffset};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};

pub const BAU: &str = "bau.json";
pub const GUTHABEN: &str = "guthaben.json";
/// Only its existence counts (`docs/ABLAUF.md`, decision 27).
pub const PAUSE: &str = "bau-pause";

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Baustand.ts"))]
pub struct Baustand {
    pub bau: Option<Bau>,
    /// Minutes since `stand` of `bau.json`; `None` without a readable `stand`.
    pub bau_alter_min: Option<u32>,
    pub guthaben: Option<Guthaben>,
    pub guthaben_alter_min: Option<u32>,
    pub pausiert: bool,
    /// One sentence per unreadable file, with its name.
    pub meldungen: Vec<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Bau.ts"))]
pub struct Bau {
    pub stand: Option<String>,
    pub in_arbeit: Vec<BauPr>,
    pub gebaut: Vec<BauGebaut>,
    pub warteschlange: Vec<BauWartend>,
    pub release: Option<BauRelease>,
    pub agenten: Vec<BauAgent>,
    pub agenten_verlauf: Vec<BauAgent>,
    pub laeufer: Vec<BauLaeufer>,
    pub antigravity_laeuft: Option<bool>,
    pub platte_prozent: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub platte_voll: Option<String>,
    pub stuecke: Vec<BauStueck>,
    pub alarme: Vec<String>,
}

/// Latest line per `stueck.py` log from the last 48 hours.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BauStueck.ts"))]
pub struct BauStueck {
    pub id: Option<String>,
    pub seit: Option<String>,
    pub schritt: Option<String>,
    pub angabe: Option<String>,
    pub still_min: Option<u32>,
    pub lebt: Option<bool>,
}

/// An open PR.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BauPr.ts"))]
pub struct BauPr {
    pub repo: Option<String>,
    pub nr: Option<u32>,
    pub titel: Option<String>,
    pub url: Option<String>,
    pub branch: Option<String>,
    pub entwurf: Option<bool>,
    pub urteil: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub modell: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub still_min: Option<u32>,
}

/// A merged PR.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BauGebaut.ts"))]
pub struct BauGebaut {
    pub repo: Option<String>,
    pub nr: Option<u32>,
    pub titel: Option<String>,
    pub am: Option<String>,
    pub url: Option<String>,
}

/// An open task from `AUFGABEN.md`.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BauWartend.ts"))]
pub struct BauWartend {
    pub id: Option<String>,
    pub titel: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BauRelease.ts"))]
pub struct BauRelease {
    pub letzte: Option<String>,
    pub naechste: Option<String>,
    pub aenderungen_seit: Option<u32>,
    pub beispiele: Vec<String>,
    pub inhalt_naechste: Vec<BauReleasePr>,
    pub hinweis: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BauReleasePr.ts"))]
pub struct BauReleasePr {
    pub nr: Option<u32>,
    pub titel: Option<String>,
}

/// A Claude agent, running (`laeuft`, `unklar`) or done (`fertig`).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BauAgent.ts"))]
pub struct BauAgent {
    pub art: Option<String>,
    pub aufgabe: Option<String>,
    pub modell: Option<String>,
    pub stufe: Option<String>,
    pub start: Option<String>,
    pub ende: Option<String>,
    pub zustand: Option<String>,
    pub still_min: Option<u32>,
}

/// A running Antigravity process.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BauLaeufer.ts"))]
pub struct BauLaeufer {
    pub rolle: Option<String>,
    pub ordner: Option<String>,
    pub modell: Option<String>,
    pub seit_min: Option<u32>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Guthaben.ts"))]
pub struct Guthaben {
    pub stand: Option<String>,
    pub claude: Option<GuthabenClaude>,
    /// Per model group (`gemini`, `argon`, `opus`); a missing group was not readable.
    pub antigravity: BTreeMap<String, GuthabenGruppe>,
}

/// Percent **used**; the reset times are text as Claude Code prints them, not ISO.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "GuthabenClaude.ts"))]
pub struct GuthabenClaude {
    pub fuenf_h_verbraucht: Option<f64>,
    pub fuenf_h_reset: Option<String>,
    pub woche_verbraucht: Option<f64>,
    pub woche_reset: Option<String>,
}

/// Percent **left** (the other way round than Claude); reset times as ISO.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "GuthabenGruppe.ts"))]
pub struct GuthabenGruppe {
    pub fuenf_h_uebrig: Option<f64>,
    pub fuenf_h_reset: Option<String>,
    pub woche_uebrig: Option<f64>,
    pub woche_reset: Option<String>,
}

/// Reads the build state from `ordner`. Never fails: what is missing stays `None`.
pub fn lies(ordner: &Path, jetzt: DateTime<FixedOffset>) -> Baustand {
    let mut meldungen = Vec::new();
    let bau: Option<Bau> = datei(ordner, BAU, &mut meldungen);
    let guthaben: Option<Guthaben> = datei(ordner, GUTHABEN, &mut meldungen);
    Baustand {
        bau_alter_min: alter_min(bau.as_ref().and_then(|b| b.stand.as_deref()), jetzt),
        guthaben_alter_min: alter_min(guthaben.as_ref().and_then(|g| g.stand.as_deref()), jetzt),
        bau,
        guthaben,
        pausiert: ordner.join(PAUSE).exists(),
        meldungen,
    }
}

fn datei<T: DeserializeOwned>(ordner: &Path, name: &str, meldungen: &mut Vec<String>) -> Option<T> {
    let fehler = match std::fs::read(ordner.join(name)) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return None,
        Err(e) => e.to_string(),
        Ok(bytes) => match serde_json::from_slice(&bytes) {
            Ok(wert) => return Some(wert),
            Err(e) => e.to_string(),
        },
    };
    meldungen.push(format!("{name} ist unlesbar: {fehler}"));
    None
}

/// Clock skew between writer and reader must not give a negative age.
fn alter_min(stand: Option<&str>, jetzt: DateTime<FixedOffset>) -> Option<u32> {
    let stand = DateTime::parse_from_rfc3339(stand?).ok()?;
    let min = (jetzt - stand).num_minutes().max(0);
    Some(u32::try_from(min).unwrap_or(u32::MAX))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The example from `docs/format/plattform-stand.md`.
    const BAU_BEISPIEL: &str = r#"{
 "agenten": [
  {"art": "general-purpose", "aufgabe": "Bauer: BUEHNE-8 Claude sieht die Bühne", "ende": null, "modell": "claude-opus-5-5",
   "start": "2026-11-11T09:19:44.483Z", "still_min": 3, "stufe": "medium", "zustand": "laeuft"}
 ],
 "agenten_verlauf": [
  {"art": "general-purpose", "aufgabe": "Prüfer #261", "ende": "2026-11-11T09:25:27.618Z", "modell": "claude-opus-5-5",
   "start": "2026-11-11T09:19:44.483Z", "still_min": 15, "stufe": "medium", "zustand": "fertig"}
 ],
 "antigravity_laeuft": true,
 "gebaut": [
  {"am": "2026-11-11T09:22:02Z", "nr": 256, "repo": "lernplattform", "titel": "docs(ablauf): …", "url": "https://github.com/Oisela/lernplattform/pull/256"}
 ],
 "in_arbeit": [
  {"branch": "claude/ablauf-skripte", "entwurf": false, "nr": 261, "repo": "lernplattform", "titel": "feat(scripts): …",
   "url": "https://github.com/Oisela/lernplattform/pull/261", "urteil": ""}
 ],
 "laeufer": [{"modell": "Standard", "ordner": "wt-handschrift-1", "rolle": "Helfer", "seit_min": 42}],
 "platte_prozent": 61,
 "release": {"aenderungen_seit": 4, "beispiele": ["8021a94 feat(app): …"], "inhalt_naechste": [{"nr": 182, "titel": "feat(app): …"}],
             "letzte": "v0.4.9", "naechste": "v0.4.10"},
 "stand": "2026-11-11T09:41:11+00:00",
 "warteschlange": [{"id": "PRUEFUNG-LINK-VERDECKT", "titel": ""}]
}"#;

    const GUTHABEN_BEISPIEL: &str = r#"{
 "antigravity": {
  "gemini": {"fuenf_h_reset": "2026-11-11T14:41:19Z", "fuenf_h_uebrig": 100.0, "woche_reset": "2026-11-14T11:59:00Z", "woche_uebrig": 14.0},
  "argon": {"woche_reset": "2026-11-14T14:04:25Z", "woche_uebrig": 0.0}
 },
 "claude": {"fuenf_h_reset": "Nov 11, 2:20pm (Europe/Vienna)", "fuenf_h_verbraucht": 33.0,
            "woche_reset": "Nov 13, 3pm (Europe/Vienna)", "woche_verbraucht": 88.0},
 "stand": "2026-11-11T09:41:11+00:00"
}"#;

    fn jetzt() -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339("2026-11-11T10:41:11+01:00").unwrap()
            + chrono::Duration::minutes(17)
    }

    fn ordner(dateien: &[(&str, &str)]) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        for (name, inhalt) in dateien {
            std::fs::write(dir.path().join(name), inhalt).unwrap();
        }
        dir
    }

    #[test]
    fn volle_dateien_wie_im_format() {
        let dir = ordner(&[(BAU, BAU_BEISPIEL), (GUTHABEN, GUTHABEN_BEISPIEL)]);
        let stand = lies(dir.path(), jetzt());
        assert!(stand.meldungen.is_empty(), "{:?}", stand.meldungen);
        assert!(!stand.pausiert);
        assert_eq!(stand.bau_alter_min, Some(17));
        assert_eq!(stand.guthaben_alter_min, Some(17));

        let bau = stand.bau.unwrap();
        assert_eq!(bau.agenten[0].zustand.as_deref(), Some("laeuft"));
        assert_eq!(bau.agenten[0].ende, None);
        assert_eq!(bau.agenten_verlauf[0].still_min, Some(15));
        assert_eq!(bau.in_arbeit[0].nr, Some(261));
        assert_eq!(bau.in_arbeit[0].entwurf, Some(false));
        assert_eq!(bau.gebaut[0].nr, Some(256));
        assert_eq!(bau.laeufer[0].seit_min, Some(42));
        assert_eq!(
            bau.warteschlange[0].id.as_deref(),
            Some("PRUEFUNG-LINK-VERDECKT")
        );
        let release = bau.release.unwrap();
        assert_eq!(release.naechste.as_deref(), Some("v0.4.10"));
        assert_eq!(release.inhalt_naechste[0].nr, Some(182));
        assert_eq!(release.hinweis, None);
        assert_eq!(bau.platte_prozent, Some(61));
        assert_eq!(bau.antigravity_laeuft, Some(true));

        let guthaben = stand.guthaben.unwrap();
        let claude = guthaben.claude.unwrap();
        assert_eq!(claude.woche_verbraucht, Some(88.0));
        assert_eq!(
            claude.fuenf_h_reset.as_deref(),
            Some("Nov 11, 2:20pm (Europe/Vienna)")
        );
        assert_eq!(guthaben.antigravity["gemini"].woche_uebrig, Some(14.0));
        assert_eq!(guthaben.antigravity["argon"].fuenf_h_uebrig, None);
        assert!(!guthaben.antigravity.contains_key("opus"));
    }

    #[test]
    fn fehlender_ordner_ist_leer_ohne_meldung() {
        let dir = tempfile::tempdir().unwrap();
        let stand = lies(&dir.path().join("gibt-es-nicht"), jetzt());
        assert_eq!(stand, Baustand::default());
    }

    #[test]
    fn fehlende_und_unbekannte_felder() {
        let dir = ordner(&[
            (
                BAU,
                r#"{"neu": 1, "in_arbeit": [{"nr": 5, "anders": "x"}]}"#,
            ),
            (GUTHABEN, r#"{"stand": "kein datum"}"#),
        ]);
        let stand = lies(dir.path(), jetzt());
        assert!(stand.meldungen.is_empty(), "{:?}", stand.meldungen);
        let bau = stand.bau.unwrap();
        assert_eq!(bau.in_arbeit[0].nr, Some(5));
        assert_eq!(bau.in_arbeit[0].titel, None);
        assert!(bau.agenten.is_empty());
        assert_eq!(bau.release, None);
        assert_eq!(stand.bau_alter_min, None);
        assert_eq!(stand.guthaben.unwrap().claude, None);
        assert_eq!(stand.guthaben_alter_min, None);
    }

    #[test]
    fn kaputtes_json_meldet_die_datei() {
        let dir = ordner(&[(BAU, "{\"stand\": "), (GUTHABEN, GUTHABEN_BEISPIEL)]);
        let stand = lies(dir.path(), jetzt());
        assert_eq!(stand.bau, None);
        assert_eq!(stand.bau_alter_min, None);
        assert_eq!(stand.meldungen.len(), 1);
        assert!(
            stand.meldungen[0].starts_with("bau.json ist unlesbar"),
            "{:?}",
            stand.meldungen
        );
        assert!(stand.guthaben.is_some());
    }

    #[test]
    fn pause_zaehlt_nur_das_dasein() {
        let dir = ordner(&[(PAUSE, "")]);
        assert!(lies(dir.path(), jetzt()).pausiert);
        std::fs::remove_file(dir.path().join(PAUSE)).unwrap();
        assert!(!lies(dir.path(), jetzt()).pausiert);
    }

    #[test]
    fn alter_nie_negativ() {
        let frueher = jetzt() - chrono::Duration::hours(2);
        assert_eq!(
            alter_min(Some("2026-11-11T09:41:11+00:00"), frueher),
            Some(0)
        );
    }
}
