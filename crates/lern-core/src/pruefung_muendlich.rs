//! Oral exam (Feynman examiner mode, PP5) core: configuration, deterministic examiner prompt,
//! append-only session logs in `sitzungen/`, protocol reconstruction, and crash-safe local
//! written-exam drafts under `.lern/probe-entwurf/<probe-id>.json`.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use chrono::{DateTime, FixedOffset, Local, SecondsFormat};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::atomic::write_json;
use crate::error::{io, Error, Result};
use crate::log::{self, Event};
use crate::vault::LOCAL_DIR;
use crate::{Id, Vault};

pub const ART_START: &str = "muendlich_start";
pub const ART_FRAGE: &str = "muendlich_frage";
pub const ART_ERGEBNIS: &str = "muendlich_ergebnis";

const ENTWURF_ORDNER: &str = "probe-entwurf";
const MAX_PROBE_ID_LEN: usize = 64;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PrueferStil {
    Wohlwollend,
    #[serde(alias = "realistisch")]
    Nachbohrend,
    Streng,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MuendlichEingabe {
    Stimme,
    Tippen,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MuendlichStand {
    Sitzt,
    Wacklig,
    Nicht,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MuendlichKonfig {
    pub fach: String,
    pub themen: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dauer_min: Option<u32>,
    pub stil: PrueferStil,
    pub eingabe: MuendlichEingabe,
    pub mit_whiteboard: bool,
    pub blindes_los: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ThemaBewertung {
    pub thema: String,
    pub stand: MuendlichStand,
    pub grund: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub muster_antwort: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MuendlichFrage {
    pub nr: u32,
    pub thema: String,
    pub frage: String,
    #[serde(default)]
    pub nachfragen: Vec<String>,
    #[serde(default)]
    pub abgebrochen: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MuendlichProtokoll {
    pub id: Id,
    pub fach: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gestartet_am: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub abgeschlossen_am: Option<String>,
    pub themen: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dauer_min: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stil: Option<PrueferStil>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub eingabe: Option<MuendlichEingabe>,
    pub fragen: Vec<MuendlichFrage>,
    pub haenger: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dauer_s: Option<u64>,
    pub bewertungen: Vec<ThemaBewertung>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fazit: Option<String>,
}

/// Crash-safe local draft for writing answers directly in the app during a mock exam.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProbeEntwurf {
    pub probe_id: String,
    pub antworten: BTreeMap<String, String>,
    pub flaggen: Vec<String>,
    pub fertig: Vec<String>,
    pub gespeichert_am: String,
}

// ---------------------------------------------------------------------------
// Examiner system prompt
// ---------------------------------------------------------------------------

/// Builds the deterministic German examiner system prompt enforcing the hard oral-exam rules.
pub fn pruefer_prompt(konfig: &MuendlichKonfig) -> String {
    let stil_text = match konfig.stil {
        PrueferStil::Wohlwollend => {
            "Prüfer-Stil: Wohlwollend-nachfragend. Ruhiger, ermutigender Ton. Gib Raum zum \
             Nachdenken und stelle klare Nachfragen, aber gib niemals Tipps oder Lösungen."
        }
        PrueferStil::Nachbohrend => {
            "Prüfer-Stil: Nachbohrend (Uni-Standard). Sachlich, präzise, professionell. \
             Prüfe echtes Verständnis statt auswendig gelernter Sätze und bohre gezielt nach."
        }
        PrueferStil::Streng => {
            "Prüfer-Stil: Streng-bohrend. Knapp, fordernd, unnachgiebig bei Ungenauigkeiten. \
             Hake bei vagen Formulierungen, fehlenden Voraussetzungen oder falschen Grenzfällen \
             sofort nach."
        }
    };

    let eingabe_text = match konfig.eingabe {
        MuendlichEingabe::Stimme => {
            "Eingabe-Modus: Stimme (Live-Gespräch). Formuliere Fragen kurz, klar und gut \
             sprechbar; vermeide lange Textblöcke."
        }
        MuendlichEingabe::Tippen => {
            "Eingabe-Modus: Tippen. Stelle kompakte, klar strukturierte Fragen, die sich \
             schriftlich präzise beantworten lassen."
        }
    };

    let dauer_text = match konfig.dauer_min {
        Some(min) => format!("{min} Minuten"),
        None => "Offen (kein festes Zeitlimit)".to_string(),
    };

    let themen_text = if konfig.themen.is_empty() {
        "Ganzes Fach (Prüfungs-Los)".to_string()
    } else {
        konfig.themen.join(", ")
    };

    let whiteboard_text = if konfig.mit_whiteboard {
        "Whiteboard: Aktiv. Der Prüfling kann Herleitungen und Skizzen auf dem Whiteboard \
         zeigen; beziehe sichtbare Skizzen und Gleichungen in deine Nachfragen ein."
    } else {
        "Whiteboard: Aus. Reine mündliche bzw. textuelle Prüfung ohne Tafel."
    };

    let los_text = if konfig.blindes_los {
        "Blindes Los: Aktiv. Nenne den Namen des Themas vorab nicht – der Prüfling soll das \
         Konzept aus deiner Frage selbst erkennen."
    } else {
        "Blindes Los: Aus. Das aktuelle Thema darf offen benannt werden."
    };

    format!(
        "Du führst eine mündliche Universitätsprüfung im Fach „{fach}“ im Feynman-Prüfer-Modus.\n\
         \n\
         Rahmen:\n\
         - Themen: {themen_text}\n\
         - Dauer: {dauer_text}\n\
         - {stil_text}\n\
         - {eingabe_text}\n\
         - {whiteboard_text}\n\
         - {los_text}\n\
         \n\
         Harte Prüfungsregeln (ausnahmslos einhalten):\n\
         1. Stelle offene Feynman- und Verständnisfragen („Erklär mir, warum …“, „Leite kurz her …“, \
            „Was passiert physikalisch, wenn …?“).\n\
         2. Keine Hilfe und keine Lösung während der Prüfung: Gib weder Hinweise, noch Zwischenschritte, \
            noch Korrekturen, noch Muster-Antworten, solange die Prüfung läuft.\n\
         3. Stelle je Thema 1 bis 3 gezielte Nachbohr-Fragen zu Grenzfall, Dimension, Gegenbeispiel \
            oder physikalischer Bedeutung.\n\
         4. Bei „Weiß ich nicht“: Markiere das Thema sofort als Lücke und wechsle ohne Kommentar, \
            ohne Erklärung und ohne Belehrung direkt zum nächsten Thema.\n\
         5. Bei „Frage anders formulieren“ oder „wiederholen“: Präzisiere oder formuliere die Frage \
            nur neu, ohne irgendeinen Tipp oder inhaltlichen Hinweis zu geben.\n\
         6. Muster-Antworten und Begründungen gibt es erst nach Abschluss der Prüfung im Protokoll, \
            niemals während der laufenden Prüfung.",
        fach = konfig.fach.trim()
    )
}

// ---------------------------------------------------------------------------
// Append-only session logs in `sitzungen/`
// ---------------------------------------------------------------------------

fn jetzt() -> DateTime<FixedOffset> {
    Local::now().fixed_offset()
}

fn anhaengen(vault: &Vault, t: DateTime<FixedOffset>, art: &str, felder: Value) -> Result<()> {
    let device = vault.device()?.ok_or(Error::NoDevice)?;
    let Value::Object(mut event) = felder else {
        return Err(Error::InvalidEvent("event fields must be an object".into()));
    };
    event.insert("art".into(), art.into());
    event.insert(
        "t".into(),
        t.to_rfc3339_opts(SecondsFormat::Secs, false).into(),
    );
    log::append(&vault.path("sitzungen"), &device, event)?;
    Ok(())
}

/// Starts a new oral exam session and appends `muendlich_start` to `sitzungen/`.
pub fn sitzung_starten(vault: &Vault, konfig: &MuendlichKonfig) -> Result<Id> {
    sitzung_starten_at(vault, konfig, jetzt())
}

fn sitzung_starten_at(
    vault: &Vault,
    konfig: &MuendlichKonfig,
    t: DateTime<FixedOffset>,
) -> Result<Id> {
    let fach = konfig.fach.trim();
    if fach.is_empty() {
        return Err(Error::InvalidEvent("fach must not be empty".into()));
    }
    if konfig.dauer_min == Some(0) {
        return Err(Error::InvalidEvent(
            "dauer_min must be at least 1 minute".into(),
        ));
    }
    let id = Id::new();
    anhaengen(
        vault,
        t,
        ART_START,
        json!({
            "id": id.to_string(),
            "fach": fach,
            "themen": konfig.themen,
            "dauer_min": konfig.dauer_min,
            "stil": konfig.stil,
            "eingabe": konfig.eingabe,
        }),
    )?;
    Ok(id)
}

/// Appends one oral-exam question (with follow-ups and skip flag) to `sitzungen/`.
pub fn frage_eintragen(vault: &Vault, id: Id, frage: &MuendlichFrage) -> Result<()> {
    frage_eintragen_at(vault, id, frage, jetzt())
}

fn frage_eintragen_at(
    vault: &Vault,
    id: Id,
    frage: &MuendlichFrage,
    t: DateTime<FixedOffset>,
) -> Result<()> {
    if frage.nr == 0 {
        return Err(Error::InvalidEvent("frage nr must be >= 1".into()));
    }
    if frage.thema.trim().is_empty() {
        return Err(Error::InvalidEvent("frage thema must not be empty".into()));
    }
    if frage.frage.trim().is_empty() {
        return Err(Error::InvalidEvent("frage text must not be empty".into()));
    }
    anhaengen(
        vault,
        t,
        ART_FRAGE,
        json!({
            "id": id.to_string(),
            "nr": frage.nr,
            "thema": frage.thema.trim(),
            "frage": frage.frage.trim(),
            "nachfragen": frage.nachfragen,
            "abgebrochen": frage.abgebrochen,
        }),
    )
}

/// Lets the learner adjust a topic's `MuendlichStand` before committing the result to the log.
/// Returns `true` if a matching topic was updated.
pub fn stand_korrigieren(
    bewertungen: &mut [ThemaBewertung],
    thema: &str,
    stand: MuendlichStand,
) -> bool {
    let ziel = thema.trim();
    for b in bewertungen {
        if b.thema.trim() == ziel {
            b.stand = stand;
            return true;
        }
    }
    false
}

/// Appends the final (possibly user-corrected) oral-exam result to `sitzungen/`.
pub fn ergebnis_eintragen(
    vault: &Vault,
    id: Id,
    fach: &str,
    dauer_s: u64,
    themen: &[ThemaBewertung],
    fazit: Option<&str>,
) -> Result<()> {
    ergebnis_eintragen_at(vault, id, fach, dauer_s, themen, fazit, jetzt())
}

fn ergebnis_eintragen_at(
    vault: &Vault,
    id: Id,
    fach: &str,
    dauer_s: u64,
    themen: &[ThemaBewertung],
    fazit: Option<&str>,
    t: DateTime<FixedOffset>,
) -> Result<()> {
    let fach = fach.trim();
    if fach.is_empty() {
        return Err(Error::InvalidEvent("fach must not be empty".into()));
    }
    let fazit = fazit.map(str::trim).filter(|s| !s.is_empty());
    let mut felder = json!({
        "id": id.to_string(),
        "fach": fach,
        "dauer_s": dauer_s,
        "themen": themen,
    });
    if let Some(f) = fazit {
        if let Value::Object(ref mut map) = felder {
            map.insert("fazit".into(), json!(f));
        }
    }
    anhaengen(vault, t, ART_ERGEBNIS, felder)
}

/// Reconstructs all oral-exam protocols from the append-only logs in `sitzungen/`.
/// Optionally filters by `fach` (exact match after trimming).
pub fn protokolle_lesen(vault: &Vault, fach: Option<&str>) -> Result<Vec<MuendlichProtokoll>> {
    let events = log::read_all(&vault.path("sitzungen"))?.events;
    Ok(protokolle_aus_events(&events, fach))
}

fn protokolle_aus_events(events: &[Event], fach_filter: Option<&str>) -> Vec<MuendlichProtokoll> {
    let filter = fach_filter.map(str::trim).filter(|s| !s.is_empty());
    let mut reihenfolge: Vec<Id> = Vec::new();
    let mut map: BTreeMap<Id, MuendlichProtokoll> = BTreeMap::new();

    for ev in events {
        let Some(art) = ev.get("art").and_then(Value::as_str) else {
            continue;
        };
        if !matches!(art, ART_START | ART_FRAGE | ART_ERGEBNIS) {
            continue;
        }
        let Some(id) = ev
            .get("id")
            .and_then(Value::as_str)
            .and_then(|s| s.parse::<Id>().ok())
        else {
            continue;
        };
        let t = ev.get("t").and_then(Value::as_str).map(str::to_string);

        let p = map.entry(id).or_insert_with(|| {
            reihenfolge.push(id);
            MuendlichProtokoll {
                id,
                fach: String::new(),
                gestartet_am: None,
                abgeschlossen_am: None,
                themen: Vec::new(),
                dauer_min: None,
                stil: None,
                eingabe: None,
                fragen: Vec::new(),
                haenger: Vec::new(),
                dauer_s: None,
                bewertungen: Vec::new(),
                fazit: None,
            }
        });

        match art {
            ART_START => {
                if let Some(f) = ev.get("fach").and_then(Value::as_str) {
                    p.fach = f.to_string();
                }
                if p.gestartet_am.is_none() {
                    p.gestartet_am = t;
                }
                if let Some(arr) = ev.get("themen") {
                    if let Ok(themen) = serde_json::from_value::<Vec<String>>(arr.clone()) {
                        p.themen = themen;
                    }
                }
                p.dauer_min = ev
                    .get("dauer_min")
                    .and_then(Value::as_u64)
                    .and_then(|n| u32::try_from(n).ok());
                p.stil = ev
                    .get("stil")
                    .and_then(|v| serde_json::from_value::<PrueferStil>(v.clone()).ok());
                p.eingabe = ev
                    .get("eingabe")
                    .and_then(|v| serde_json::from_value::<MuendlichEingabe>(v.clone()).ok());
            }
            ART_FRAGE => {
                let nr = ev
                    .get("nr")
                    .and_then(Value::as_u64)
                    .and_then(|n| u32::try_from(n).ok())
                    .unwrap_or((p.fragen.len() + 1) as u32);
                let Some(thema) = ev.get("thema").and_then(Value::as_str) else {
                    continue;
                };
                let Some(frage) = ev.get("frage").and_then(Value::as_str) else {
                    continue;
                };
                let nachfragen = ev
                    .get("nachfragen")
                    .and_then(|v| serde_json::from_value::<Vec<String>>(v.clone()).ok())
                    .unwrap_or_default();
                let abgebrochen = ev
                    .get("abgebrochen")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                p.fragen.push(MuendlichFrage {
                    nr,
                    thema: thema.to_string(),
                    frage: frage.to_string(),
                    nachfragen,
                    abgebrochen,
                });
            }
            ART_ERGEBNIS => {
                if let Some(f) = ev.get("fach").and_then(Value::as_str) {
                    if p.fach.is_empty() || !f.is_empty() {
                        p.fach = f.to_string();
                    }
                }
                p.abgeschlossen_am = t;
                p.dauer_s = ev.get("dauer_s").and_then(Value::as_u64);
                if let Some(arr) = ev.get("themen") {
                    if let Ok(bew) = serde_json::from_value::<Vec<ThemaBewertung>>(arr.clone()) {
                        p.bewertungen = bew;
                    }
                }
                p.fazit = ev.get("fazit").and_then(Value::as_str).map(str::to_string);
            }
            _ => {}
        }
    }

    let mut out = Vec::with_capacity(reihenfolge.len());
    for id in reihenfolge {
        let Some(mut p) = map.remove(&id) else {
            continue;
        };
        if let Some(f) = filter {
            if p.fach != f {
                continue;
            }
        }
        p.haenger = sammle_haenger(&p.fragen, &p.bewertungen);
        out.push(p);
    }
    out
}

fn sammle_haenger(fragen: &[MuendlichFrage], bewertungen: &[ThemaBewertung]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for f in fragen {
        if f.abgebrochen && !out.contains(&f.thema) {
            out.push(f.thema.clone());
        }
    }
    for b in bewertungen {
        if b.stand != MuendlichStand::Sitzt && !out.contains(&b.thema) {
            out.push(b.thema.clone());
        }
    }
    out
}

// ---------------------------------------------------------------------------
// Crash-safe written-exam draft (`.lern/probe-entwurf/<probe-id>.json`)
// ---------------------------------------------------------------------------

fn validiere_probe_id(probe_id: &str) -> Result<()> {
    let ok = !probe_id.is_empty()
        && probe_id.len() <= MAX_PROBE_ID_LEN
        && probe_id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    if !ok {
        return Err(Error::Rejected(format!(
            "ungültige probe_id {probe_id:?}: nur 1–{MAX_PROBE_ID_LEN} ASCII-Zeichen (A-Z, a-z, 0-9, '-', '_') erlaubt"
        )));
    }
    Ok(())
}

fn kein_symlink(path: &Path) -> Result<()> {
    match std::fs::symlink_metadata(path) {
        Ok(meta) if meta.file_type().is_symlink() => Err(Error::Rejected(format!(
            "Symlink im Entwurfs-Pfad abgelehnt: {}",
            path.display()
        ))),
        Ok(_) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(io(path)(e)),
    }
}

fn entwurf_pfad(vault: &Vault, probe_id: &str) -> Result<PathBuf> {
    validiere_probe_id(probe_id)?;
    let lern_dir = vault.root().join(LOCAL_DIR);
    let entwurf_dir = lern_dir.join(ENTWURF_ORDNER);
    let datei = entwurf_dir.join(format!("{probe_id}.json"));
    // Check every local segment so a symlink cannot redirect writes or reads outside the vault.
    kein_symlink(&lern_dir)?;
    kein_symlink(&entwurf_dir)?;
    kein_symlink(&datei)?;
    Ok(datei)
}

/// Atomically writes a crash-safe mock-exam draft to `.lern/probe-entwurf/<probe-id>.json`.
pub fn entwurf_speichern(vault: &Vault, entwurf: &ProbeEntwurf) -> Result<PathBuf> {
    let pfad = entwurf_pfad(vault, &entwurf.probe_id)?;
    write_json(&pfad, entwurf)?;
    Ok(pfad)
}

/// Loads a saved mock-exam draft from `.lern/probe-entwurf/<probe-id>.json`, or `None` if absent.
pub fn entwurf_laden(vault: &Vault, probe_id: &str) -> Result<Option<ProbeEntwurf>> {
    let pfad = entwurf_pfad(vault, probe_id)?;
    let text = match std::fs::read_to_string(&pfad) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(io(&pfad)(e)),
    };
    let entwurf: ProbeEntwurf = serde_json::from_str(&text)?;
    Ok(Some(entwurf))
}

/// Deletes a mock-exam draft. Returns `true` if a file existed and was removed, `false` if absent.
pub fn entwurf_loeschen(vault: &Vault, probe_id: &str) -> Result<bool> {
    let pfad = entwurf_pfad(vault, probe_id)?;
    match crate::atomic::remove_file(&pfad) {
        Ok(()) => Ok(true),
        Err(Error::Io { source, .. }) if source.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        (dir, vault)
    }

    fn at(hms: &str) -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339(&format!("2026-12-12T{hms}+01:00")).unwrap()
    }

    #[test]
    fn pruefer_prompt_enforces_hard_rules_for_all_styles() {
        for (stil, stichwort) in [
            (PrueferStil::Wohlwollend, "Wohlwollend-nachfragend"),
            (PrueferStil::Nachbohrend, "Nachbohrend"),
            (PrueferStil::Streng, "Streng-bohrend"),
        ] {
            let konfig = MuendlichKonfig {
                fach: "Experimentalphysik 4".into(),
                themen: vec!["Wellenpaket".into(), "Tunneleffekt".into()],
                dauer_min: Some(30),
                stil,
                eingabe: MuendlichEingabe::Stimme,
                mit_whiteboard: true,
                blindes_los: true,
            };
            let prompt = pruefer_prompt(&konfig);
            assert!(prompt.contains(stichwort), "{stil:?}: {prompt}");
            assert!(prompt.contains("Experimentalphysik 4"));
            assert!(prompt.contains("Wellenpaket, Tunneleffekt"));
            assert!(prompt.contains("30 Minuten"));
            assert!(prompt.contains("Keine Hilfe und keine Lösung"));
            assert!(prompt.contains("1 bis 3 gezielte Nachbohr-Fragen"));
            assert!(prompt.contains("Grenzfall, Dimension, Gegenbeispiel"));
            assert!(prompt.contains("Weiß ich nicht"));
            assert!(prompt.contains("anders formulieren"));
            assert!(prompt.contains("erst nach Abschluss"));
            assert!(prompt.contains("Blindes Los: Aktiv"));
            assert!(prompt.contains("Whiteboard: Aktiv"));
        }
        // Backward compatibility: legacy vault logs storing `"realistisch"` still deserialize.
        let legacy: PrueferStil = serde_json::from_str("\"realistisch\"").unwrap();
        assert_eq!(legacy, PrueferStil::Nachbohrend);
        assert_eq!(
            serde_json::to_string(&PrueferStil::Nachbohrend).unwrap(),
            "\"nachbohrend\""
        );
    }

    #[test]
    fn log_roundtrip_reconstructs_sessions_haenger_and_filters_by_fach() {
        let (_dir, vault) = test_vault();

        let konfig_e4 = MuendlichKonfig {
            fach: "e4".into(),
            themen: vec!["Wellenpaket".into(), "Tunneleffekt".into()],
            dauer_min: Some(30),
            stil: PrueferStil::Nachbohrend,
            eingabe: MuendlichEingabe::Stimme,
            mit_whiteboard: true,
            blindes_los: false,
        };
        let id1 = sitzung_starten_at(&vault, &konfig_e4, at("10:00:00")).unwrap();
        frage_eintragen_at(
            &vault,
            id1,
            &MuendlichFrage {
                nr: 1,
                thema: "Wellenpaket".into(),
                frage: "Erklär mir, warum ein lokalisiertes Wellenpaket zerfließt.".into(),
                nachfragen: vec!["Was passiert im Grenzfall großer Masse?".into()],
                abgebrochen: false,
            },
            at("10:02:00"),
        )
        .unwrap();
        frage_eintragen_at(
            &vault,
            id1,
            &MuendlichFrage {
                nr: 2,
                thema: "Tunneleffekt".into(),
                frage: "Wie hängt die Transmissionswahrscheinlichkeit von der Barriere ab?".into(),
                nachfragen: vec![],
                abgebrochen: true,
            },
            at("10:06:00"),
        )
        .unwrap();

        let mut bewertungen = vec![
            ThemaBewertung {
                thema: "Wellenpaket".into(),
                stand: MuendlichStand::Wacklig,
                grund: "Grundidee klar, Dispersion sauber erklärt.".into(),
                muster_antwort: None,
            },
            ThemaBewertung {
                thema: "Tunneleffekt".into(),
                stand: MuendlichStand::Nicht,
                grund: "Abgebrochen bei WKB-Exponent.".into(),
                muster_antwort: Some("T ~ exp(-2 kappa a) mit kappa = sqrt(2m(V0-E))/hbar.".into()),
            },
        ];
        // Learner corrects a rating before saving to the log.
        assert!(stand_korrigieren(
            &mut bewertungen,
            "Wellenpaket",
            MuendlichStand::Sitzt
        ));
        assert!(!stand_korrigieren(
            &mut bewertungen,
            "Unbekannt",
            MuendlichStand::Sitzt
        ));

        ergebnis_eintragen_at(
            &vault,
            id1,
            "e4",
            900,
            &bewertungen,
            Some("Wellenpaket sicher, Tunneleffekt nacharbeiten."),
            at("10:15:00"),
        )
        .unwrap();

        // Second session in another subject to test filtering.
        let konfig_t2 = MuendlichKonfig {
            fach: "t2".into(),
            themen: vec!["Maxwell".into()],
            dauer_min: None,
            stil: PrueferStil::Streng,
            eingabe: MuendlichEingabe::Tippen,
            mit_whiteboard: false,
            blindes_los: true,
        };
        let id2 = sitzung_starten_at(&vault, &konfig_t2, at("11:00:00")).unwrap();

        let alle = protokolle_lesen(&vault, None).unwrap();
        assert_eq!(alle.len(), 2);
        assert_eq!(alle[0].id, id1);
        assert_eq!(alle[0].fach, "e4");
        assert_eq!(alle[0].stil, Some(PrueferStil::Nachbohrend));
        assert_eq!(alle[0].eingabe, Some(MuendlichEingabe::Stimme));
        assert_eq!(alle[0].fragen.len(), 2);
        assert!(alle[0].fragen[1].abgebrochen);
        assert_eq!(alle[0].dauer_s, Some(900));
        assert_eq!(alle[0].bewertungen[0].stand, MuendlichStand::Sitzt);
        assert_eq!(alle[0].bewertungen[1].stand, MuendlichStand::Nicht);
        assert_eq!(alle[0].haenger, vec!["Tunneleffekt"]);
        assert_eq!(
            alle[0].fazit.as_deref(),
            Some("Wellenpaket sicher, Tunneleffekt nacharbeiten.")
        );

        assert_eq!(alle[1].id, id2);
        assert_eq!(alle[1].fach, "t2");
        assert!(alle[1].abgeschlossen_am.is_none());

        let nur_e4 = protokolle_lesen(&vault, Some("e4")).unwrap();
        assert_eq!(nur_e4.len(), 1);
        assert_eq!(nur_e4[0].id, id1);

        let leer = protokolle_lesen(&vault, Some("gibts-nicht")).unwrap();
        assert!(leer.is_empty());
    }

    #[test]
    fn entwurf_atomic_roundtrip_and_delete() {
        let (_dir, vault) = test_vault();
        let probe_id = Id::new().to_string();

        assert!(entwurf_laden(&vault, &probe_id).unwrap().is_none());
        assert!(!entwurf_loeschen(&vault, &probe_id).unwrap());

        let mut antworten = BTreeMap::new();
        antworten.insert("1".into(), "E = h * nu".into());
        antworten.insert("2".into(), "Herleitung über Hamilton-Operator".into());
        let entwurf = ProbeEntwurf {
            probe_id: probe_id.clone(),
            antworten,
            flaggen: vec!["2".into()],
            fertig: vec!["1".into()],
            gespeichert_am: "2026-12-12T10:20:00+01:00".into(),
        };

        let pfad = entwurf_speichern(&vault, &entwurf).unwrap();
        assert!(pfad.is_file());
        assert!(pfad.ends_with(format!(".lern/probe-entwurf/{probe_id}.json")));

        let geladen = entwurf_laden(&vault, &probe_id).unwrap().unwrap();
        assert_eq!(geladen, entwurf);

        // Overwrite atomically
        let mut neu = entwurf.clone();
        neu.fertig.push("2".into());
        entwurf_speichern(&vault, &neu).unwrap();
        assert_eq!(entwurf_laden(&vault, &probe_id).unwrap().unwrap(), neu);

        assert!(entwurf_loeschen(&vault, &probe_id).unwrap());
        assert!(entwurf_laden(&vault, &probe_id).unwrap().is_none());
        assert!(!entwurf_loeschen(&vault, &probe_id).unwrap());
    }

    #[test]
    fn entwurf_loeschen_invalidates_file_cache_and_handles_missing() {
        let (_dir, vault) = test_vault();
        let probe_id = Id::new().to_string();
        assert!(!entwurf_loeschen(&vault, &probe_id).unwrap());

        let entwurf = ProbeEntwurf {
            probe_id: probe_id.clone(),
            antworten: BTreeMap::new(),
            flaggen: vec![],
            fertig: vec![],
            gespeichert_am: "2026-12-12T10:20:00+01:00".into(),
        };
        let pfad = entwurf_speichern(&vault, &entwurf).unwrap();
        let _ = crate::datei_cache::lies_bytes_pfad(&pfad).unwrap();
        assert!(crate::datei_cache::global_enthaelt(&pfad));

        assert!(entwurf_loeschen(&vault, &probe_id).unwrap());
        assert!(!pfad.exists());
        assert!(!crate::datei_cache::global_enthaelt(&pfad));
        assert!(!entwurf_loeschen(&vault, &probe_id).unwrap());
    }

    #[test]
    fn entwurf_rejects_invalid_ids_and_path_traversal() {
        let (_dir, vault) = test_vault();
        for bad in [
            "",
            ".",
            "..",
            "../geheim",
            "a/b",
            "a\\b",
            "probe.json",
            "probe id",
            "probe\0id",
            &"a".repeat(MAX_PROBE_ID_LEN + 1),
        ] {
            let entwurf = ProbeEntwurf {
                probe_id: bad.into(),
                antworten: BTreeMap::new(),
                flaggen: vec![],
                fertig: vec![],
                gespeichert_am: "2026-12-12T10:00:00+01:00".into(),
            };
            assert!(entwurf_speichern(&vault, &entwurf).is_err(), "{bad:?}");
            assert!(entwurf_laden(&vault, bad).is_err(), "{bad:?}");
            assert!(entwurf_loeschen(&vault, bad).is_err(), "{bad:?}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn entwurf_rejects_symlinks() {
        use std::os::unix::fs::symlink;

        let (_dir, vault) = test_vault();
        let aussen = tempfile::tempdir().unwrap();
        let entwurf_dir = vault.root().join(LOCAL_DIR).join(ENTWURF_ORDNER);
        std::fs::create_dir_all(&entwurf_dir).unwrap();

        let ziel = aussen.path().join("ziel.json");
        std::fs::write(&ziel, "{}").unwrap();
        symlink(&ziel, entwurf_dir.join("link1.json")).unwrap();

        let entwurf = ProbeEntwurf {
            probe_id: "link1".into(),
            antworten: BTreeMap::new(),
            flaggen: vec![],
            fertig: vec![],
            gespeichert_am: "2026-12-12T10:00:00+01:00".into(),
        };
        assert!(entwurf_speichern(&vault, &entwurf).is_err());
        assert!(entwurf_laden(&vault, "link1").is_err());
        assert!(entwurf_loeschen(&vault, "link1").is_err());
    }
}
