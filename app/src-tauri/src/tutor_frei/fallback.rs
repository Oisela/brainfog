//! Rate-limit, outage, and model/effort fallback selection for the free tutor.

use chrono::{DateTime, FixedOffset, Local};
use lern_core::verbindungen::{Tutor, Verbindung};
use lern_core::Vault;
use lern_ki_http::{NEU_ANMELDEN, OHNE_KEY};

use crate::verbindungen;

use super::{lauf_aus, FreiKontext, Zweck, ABGEBROCHEN};

pub(crate) fn modell_aus(
    ordner: &std::path::Path,
    zweck: Zweck,
) -> Result<(Verbindung, String), String> {
    match zweck {
        Zweck::Gespraech => {
            let v = verbindungen::fuer_aus(ordner, Tutor::Frei)?;
            let m = v.modelle.schnell.clone();
            Ok((v, m))
        }
        Zweck::Vorbereiten | Zweck::Bauen => {
            let v = verbindungen::fuer_aus(ordner, Tutor::Vorbereiten)?;
            let m = v.modelle.normal.clone();
            Ok((v, m))
        }
    }
}

/// Connections whose limit was hit, skipped until their reset (AW1). Lives as long as the app: a
/// restart asks again, and the first call finds out.
pub(super) fn sperren() -> &'static std::sync::Mutex<lern_core::limit::Sperren> {
    static S: std::sync::OnceLock<std::sync::Mutex<lern_core::limit::Sperren>> =
        std::sync::OnceLock::new();
    S.get_or_init(Default::default)
}

/// A connection by ID with the model of the purpose, for the one that goes on after a limit.
pub(super) fn ersatz_aus(
    ordner: &std::path::Path,
    id: &str,
    zweck: Zweck,
) -> Result<(Verbindung, String), String> {
    let v = verbindungen::lade_aus(ordner)?
        .verbindungen
        .into_iter()
        .find(|v| v.id == id)
        .ok_or("Die Verbindung gibt es nicht mehr.")?;
    let m = match zweck {
        Zweck::Gespraech => v.modelle.schnell.clone(),
        Zweck::Vorbereiten | Zweck::Bauen => v.modelle.normal.clone(),
    };
    Ok((v, m))
}

pub(super) fn fallback_kosten_aus(
    vault: &Vault,
    jetzt: DateTime<FixedOffset>,
) -> lern_core::limit::FallbackKosten {
    use chrono::Datelike;
    let heute = jetzt.date_naive();
    let monatsanfang =
        chrono::NaiveDate::from_ymd_opt(heute.year(), heute.month(), 1).unwrap_or(heute);
    // Fail-closed: if the spending log cannot be read, treat limits as reached so paid API
    // fallback never slips past a configured cap.
    lern_core::limit::FallbackKosten {
        heute_usd: lern_core::ki::ausgegeben_seit_usd(vault, heute).unwrap_or(f64::INFINITY),
        monat_usd: lern_core::ki::ausgegeben_seit_usd(vault, monatsanfang).unwrap_or(f64::INFINITY),
    }
}

/// The fallback connection that took over, and why.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct Ersatz {
    pub(super) id: String,
    pub(super) name: String,
    pub(super) grund: lern_core::limit::AusweichGrund,
    /// Why the connections before this one did not answer, starting with the intended one.
    pub(super) vorher: String,
}

impl Ersatz {
    /// This one failed too: his own choice failed first, so its reason must not get lost (3026).
    pub(super) fn fehlschlag(&self, fehler: &str) -> String {
        if fehler == ABGEBROCHEN {
            return fehler.into();
        }
        format!(
            "{} Ausweichen auf {} ebenfalls fehlgeschlagen: {}",
            self.vorher,
            self.name,
            grund_satz(fehler)
        )
    }
}

/// A provider's error as one sentence of a longer message, without keys it may quote.
pub(super) fn grund_satz(fehler: &str) -> String {
    let fehler = lern_core::absturz::redaktiere(fehler);
    format!("{}.", fehler.trim().trim_end_matches('.'))
}

pub(super) fn unkonfiguriert_fehler(fehler: &str) -> bool {
    fehler == OHNE_KEY
        || fehler == NEU_ANMELDEN
        || fehler.contains("Der API-Schlüssel wurde abgelehnt.")
        || fehler.contains("ist nicht angemeldet")
        || fehler.contains("ist auf diesem Rechner nicht zu finden")
}

#[allow(clippy::too_many_arguments)]
pub(super) fn vorab_ausweichen_in(
    ordner: &std::path::Path,
    zweck: Zweck,
    wahl: Option<&verbindungen::LektionModell>,
    s: &lern_core::limit::Sperren,
    jetzt: DateTime<FixedOffset>,
    kosten: lern_core::limit::FallbackKosten,
    versucht: &mut Vec<String>,
) -> Option<Ersatz> {
    if !verbindungen::fallback_aktiv_aus(ordner) {
        return None;
    }
    let (v, _, _) = lauf_aus(ordner, zweck, wahl).ok()?;
    let grund = s.grund(&v.id, jetzt)?;
    if !versucht.contains(&v.id) {
        versucht.push(v.id.clone());
    }
    let n =
        verbindungen::ausweichen_mit_kostenschutz_aus(ordner, &[v.id.as_str()], s, jetzt, kosten)
            .verbindung?;
    let warum = match grund {
        lern_core::limit::AusweichGrund::Limit => "Ihr Limit war vor Kurzem erreicht",
        lern_core::limit::AusweichGrund::Ausfall => "Sie ist vor Kurzem ausgefallen",
    };
    Some(Ersatz {
        id: n.id,
        name: n.name,
        grund,
        vorher: format!(
            "Gewählte Verbindung ({}) nicht verfügbar: {warum}, sie wird noch übersprungen.",
            v.name
        ),
    })
}

/// The intended connection (his pick for this preparation, or else the configured one) is still
/// skipped from an earlier limit or outage: start on the next free one instead.
pub(super) fn vorab_ausweichen(
    ordner: &std::path::Path,
    vault: &Vault,
    zweck: Zweck,
    wahl: Option<&verbindungen::LektionModell>,
    versucht: &mut Vec<String>,
) -> Option<Ersatz> {
    let jetzt = Local::now().fixed_offset();
    let s = sperren().lock().unwrap_or_else(|e| e.into_inner()).clone();
    let (v, _, _) = lauf_aus(ordner, zweck, wahl).ok()?;
    s.grund(&v.id, jetzt)?;
    let kosten = fallback_kosten_aus(vault, jetzt);
    vorab_ausweichen_in(ordner, zweck, wahl, &s, jetzt, kosten, versucht)
}

#[allow(clippy::too_many_arguments)]
pub(super) fn bei_limit_in(
    ordner: &std::path::Path,
    zweck: Zweck,
    wahl: Option<&verbindungen::LektionModell>,
    ersatz: Option<&Ersatz>,
    fehler: &str,
    s: &mut lern_core::limit::Sperren,
    jetzt: DateTime<FixedOffset>,
    kosten: lern_core::limit::FallbackKosten,
    versucht: &mut Vec<String>,
) -> (Option<Ersatz>, Option<lern_core::limit::KostenschutzSperre>) {
    if !verbindungen::fallback_aktiv_aus(ordner) {
        return (None, None);
    }
    let (grund, sperren_grund) = match lern_core::limit::ausweich_grund(fehler) {
        Some(g) => (g, Some(g)),
        // Unconfigured / signed-out connection: skip without locking it so it recovers as soon as
        // the user signs in or sets a key, while letting the next active connection answer.
        None if unkonfiguriert_fehler(fehler) => (
            ersatz
                .map(|e| e.grund)
                .unwrap_or(lern_core::limit::AusweichGrund::Ausfall),
            None,
        ),
        None => return (None, None),
    };
    let (aktuell, vorher) = match ersatz {
        Some(e) => (e.id.clone(), e.fehlschlag(fehler)),
        None => match lauf_aus(ordner, zweck, wahl) {
            Ok((v, _, _)) => (
                v.id,
                format!(
                    "Gewählte Verbindung ({}) fehlgeschlagen: {}",
                    v.name,
                    grund_satz(fehler)
                ),
            ),
            Err(_) => return (None, None),
        },
    };
    if let Some(g) = sperren_grund {
        s.sperre_mit(&aktuell, lern_core::limit::sperre_bis(g, fehler, jetzt), g);
    }
    if !versucht.contains(&aktuell) {
        versucht.push(aktuell);
    }
    let nicht: Vec<&str> = versucht.iter().map(String::as_str).collect();
    let erg = verbindungen::ausweichen_mit_kostenschutz_aus(ordner, &nicht, s, jetzt, kosten);
    let weiter = erg.verbindung.map(|n| Ersatz {
        id: n.id,
        name: n.name,
        grund,
        vorher,
    });
    (weiter, erg.kostenschutz)
}

/// A turn failed with `fehler`. If that says the provider hit its limit, is unreachable, or is
/// unconfigured, skip the connection it actually ran on and name the next allowed one to try;
/// `None` for every other failure, and when no connection is left (plus any cost-protection block).
pub(super) fn bei_limit(
    ordner: &std::path::Path,
    zweck: Zweck,
    wahl: Option<&verbindungen::LektionModell>,
    ersatz: Option<&Ersatz>,
    fehler: &str,
    kosten: lern_core::limit::FallbackKosten,
    versucht: &mut Vec<String>,
) -> (Option<Ersatz>, Option<lern_core::limit::KostenschutzSperre>) {
    let jetzt = Local::now().fixed_offset();
    let mut s = sperren().lock().unwrap_or_else(|e| e.into_inner());
    bei_limit_in(
        ordner, zweck, wahl, ersatz, fehler, &mut s, jetzt, kosten, versucht,
    )
}

pub(crate) fn aufwand_aus(ordner: &std::path::Path, zweck: Zweck) -> String {
    match zweck {
        Zweck::Gespraech => verbindungen::frei_aufwand_aus(ordner),
        Zweck::Vorbereiten | Zweck::Bauen => verbindungen::vorbereiten_aufwand_aus(ordner),
    }
}

/// Live conversations classify effort per turn when `auto` is selected; explicit choices
/// (`low`, `medium`, `high`) and non-conversation purposes keep their stored value.
pub(crate) fn zug_aufwand(zweck: Zweck, gespeichert: &str, frage: &str, hat_bild: bool) -> String {
    match zweck {
        Zweck::Gespraech if gespeichert == verbindungen::FREI_AUFWAND_AUTO => {
            lern_agent::klassifiziere_zug(frage, hat_bild)
                .as_str()
                .to_string()
        }
        _ => gespeichert.to_string(),
    }
}

/// [`zug_aufwand`], but on the fast path `auto` stays low.
pub(super) fn runden_aufwand(
    k: &FreiKontext,
    zweck: Zweck,
    gespeichert: &str,
    frage: &str,
    hat_bild: bool,
) -> String {
    if k.schnell && gespeichert == verbindungen::FREI_AUFWAND_AUTO {
        return lern_agent::klassifiziere_frei(frage, hat_bild)
            .as_str()
            .to_string();
    }
    zug_aufwand(zweck, gespeichert, frage, hat_bild)
}

/// Returns the connection's strong thinker model only during free conversation when it differs
/// from the active fast model (`lern_agent::denker_modell_fuer`).
pub(crate) fn denker_modell_aus(v: &Verbindung, modell: &str, zweck: Zweck) -> Option<String> {
    if zweck != Zweck::Gespraech {
        return None;
    }
    let modelle = lern_agent::Modelle {
        stark: Some(v.modelle.normal.clone()),
        guenstig: Some(v.modelle.schnell.clone()),
        vision: None,
    };
    lern_agent::denker_modell_fuer(&modelle, modell).map(str::to_string)
}
