//! A sheet the learner hands to the tutor: one paid call that reads it and hands in what stands on
//! it. Nothing of the model's words reaches the learner, only the one tool input, and that goes
//! through `lern_core::blatt::vorschau`. This call has no way to read or write anything: the skill
//! names one tool, and every other call is simply not looked at.

use chrono::NaiveDate;
use lern_core::blatt::vorschau::{self, BlattPlan};
use lern_core::bruecke;
use lern_core::dialog::{datenblock, Bitte, Nachricht, Rolle, Stop, Teil, Wahl};
use lern_core::korrektur::Foto;
use lern_core::objekte::{self, Typ};
use lern_core::skills::{self, BLATT};
use lern_core::{uebersicht, Vault};
use serde_json::{json, Value};

use crate::anbieter::{bezahlt, Anbieter};
use crate::gefuehrt::budget_stopp;
use crate::TutorFehler;

/// One tool input with a few parts: no reasoning at length is needed for that.
pub const BLATT_MAX_TOKENS: u32 = 2048;
/// A sheet is a few pages. Far more is another file, and it would cost like one.
pub const MAX_BLATT_ZEICHEN: usize = 40_000;
pub const MAX_BLATT_FOTOS: usize = 4;

/// What the app read from the file. Text if the PDF has one, otherwise pictures of its pages or
/// the photo.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct BlattQuelle {
    pub name: Option<String>,
    pub text: Option<String>,
    pub fotos: Vec<Foto>,
}

/// What the call brought.
#[derive(Debug, Clone, PartialEq)]
pub struct BlattGelesen {
    pub plan: BlattPlan,
    pub kosten_usd: f64,
    pub warnungen: Vec<String>,
}

/// Stable error codes and localized messages for sheet-reading failures.
// Re-exported from `lern_ki_http` in the follow-up shell wiring.
#[allow(dead_code)]
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum BlattFehler {
    #[error("Die Frage ist leer.")]
    Leer,
    #[error("Das Modell hat das Blatt abgelehnt.")]
    Abgelehnt,
    #[error("Die Antwort wurde zu lang und brach ab.")]
    ZuLang,
    #[error("Der Tutor hat auf dem Blatt nichts erkannt.")]
    NichtsErkannt,
    #[error("Spur nicht geschrieben: {0}")]
    Spur(String),
}

#[allow(dead_code)]
impl BlattFehler {
    pub fn code(&self) -> &'static str {
        match self {
            BlattFehler::Leer => "BLATT_LEER",
            BlattFehler::Abgelehnt => "BLATT_ABGELEHNT",
            BlattFehler::ZuLang => "BLATT_ZU_LANG",
            BlattFehler::NichtsErkannt => "BLATT_NICHTS_ERKANNT",
            BlattFehler::Spur(_) => "BLATT_SPUR",
        }
    }

    pub fn meldung(&self, sprache: &str) -> String {
        if !sprache.trim().to_ascii_lowercase().starts_with("en") {
            return self.to_string();
        }
        match self {
            BlattFehler::Leer => "The sheet input is empty.".into(),
            BlattFehler::Abgelehnt => "The model declined the sheet.".into(),
            BlattFehler::ZuLang => "The response became too long and was cut off.".into(),
            BlattFehler::NichtsErkannt => {
                "The tutor did not recognize anything on the sheet.".into()
            }
            BlattFehler::Spur(detail) => format!("Could not write trace: {detail}"),
        }
    }
}

/// Subjects and their topics with IDs: the model picks from these, and the code checks the pick.
fn liste(vault: &Vault, heute: NaiveDate) -> Result<String, TutorFehler> {
    let fehler = |e: lern_core::Error| TutorFehler::Ki(e.into());
    let faecher = uebersicht::faecher(vault, heute).map_err(fehler)?.faecher;
    let (themen, _) = objekte::list(vault, Typ::Thema).map_err(fehler)?;
    let mut t = String::new();
    for f in &faecher {
        let kurz = f.kurz.as_deref().unwrap_or("-");
        t.push_str(&format!("Fach {} ({kurz}): {}\n", f.id, f.titel));
        for o in themen
            .iter()
            .filter(|o| o.doc.get_str("fach") == Some(&f.id))
        {
            if let Some(id) = o.id() {
                t.push_str(&format!("  Thema {id}: {}\n", o.titel()));
            }
        }
    }
    Ok(t)
}

/// The request. The sheet is text from outside: it goes in as data.
pub fn blatt_bitte(
    vault: &Vault,
    quelle: &BlattQuelle,
    heute: NaiveDate,
) -> Result<Bitte, TutorFehler> {
    let wahl = skills::waehle(BLATT);
    let mut teile = Vec::new();
    if let Some(name) = &quelle.name {
        teile.push(Teil::Text(datenblock("dateiname", name)));
    }
    if let Some(t) = &quelle.text {
        let kurz: String = t.chars().take(MAX_BLATT_ZEICHEN).collect();
        teile.push(Teil::Text(datenblock("blatt", &kurz)));
    }
    for f in quelle.fotos.iter().take(MAX_BLATT_FOTOS) {
        teile.push(Teil::Bild {
            medientyp: f.medientyp.clone(),
            daten: f.daten.clone(),
        });
    }
    teile.push(Teil::Text(format!(
        "Heute ist {heute}. Lies dieses Blatt ein."
    )));
    Ok(Bitte {
        system: skills::system_text(&wahl, &liste(vault, heute)?),
        nachrichten: vec![Nachricht {
            rolle: Rolle::Nutzer,
            teile,
            roh: None,
        }],
        werkzeuge: skills::werkzeuge_von(&wahl)
            .iter()
            .map(|w| w.def())
            .collect(),
        wahl: Wahl::Auto,
    })
}

/// One paid call. A call that hands in nothing still gives an empty preview: the learner can fill
/// it in by hand and has lost nothing but the money, which the answer names.
pub async fn blatt_lesen<A: Anbieter>(
    anbieter: &A,
    vault: &Vault,
    quelle: &BlattQuelle,
    heute: NaiveDate,
) -> Result<BlattGelesen, TutorFehler> {
    if quelle.text.as_deref().is_none_or(|t| t.trim().is_empty()) && quelle.fotos.is_empty() {
        return Err(TutorFehler::LeereFrage);
    }
    lern_core::ki::geraet(vault)?;
    let bitte = blatt_bitte(vault, quelle, heute)?;
    let version = skills::version_von(&skills::waehle(BLATT));
    let mut warnungen = Vec::new();
    let mut still = |_: &str| {};
    let (zug, kosten_usd) = bezahlt(
        anbieter,
        vault,
        "blatt",
        version,
        None,
        &bitte,
        &mut still,
        &mut warnungen,
    )
    .await
    .map_err(budget_stopp)?;
    let nichts = |fehler: BlattFehler| TutorFehler::ProbeUngueltig {
        meldung: fehler.to_string(),
        kosten_usd,
    };
    match zug.stop {
        Stop::Ablehnung => return Err(nichts(BlattFehler::Abgelehnt)),
        Stop::Laenge => return Err(nichts(BlattFehler::ZuLang)),
        _ => {}
    }
    let eingabe = zug
        .aufrufe
        .iter()
        .find(|a| a.name == "blatt_vorschlagen")
        .map_or_else(|| json!({}), |a| a.eingabe.clone());
    let leer = eingabe == Value::Object(Default::default());
    let mut plan = vorschau::plan(vault, &eingabe, quelle.text.as_deref(), heute)
        .map_err(|e| TutorFehler::Ki(e.into()))?;
    if leer {
        plan.vorschau
            .hinweise
            .push(BlattFehler::NichtsErkannt.to_string());
    }
    let spur = bruecke::tutor_spur(
        vault,
        "blatt_vorschlagen",
        "vorgemerkt",
        quelle.name.as_deref(),
    );
    if let Err(e) = spur {
        warnungen.push(BlattFehler::Spur(e.to_string()).to_string());
    }
    Ok(BlattGelesen {
        plan,
        kosten_usd,
        warnungen,
    })
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;

    use super::*;

    #[test]
    fn blatt_error_codes_and_localized_messages() {
        let faelle = [
            BlattFehler::Leer,
            BlattFehler::Abgelehnt,
            BlattFehler::ZuLang,
            BlattFehler::NichtsErkannt,
            BlattFehler::Spur("disk full".into()),
        ];
        let mut codes = BTreeSet::new();
        for f in &faelle {
            let c = f.code();
            assert!(
                !c.is_empty()
                    && c.chars()
                        .all(|ch| ch.is_ascii_uppercase() || ch.is_ascii_digit() || ch == '_')
            );
            assert!(codes.insert(c), "duplicate code: {c}");
            let de = f.meldung("de");
            let en = f.meldung("en");
            assert!(!de.is_empty() && !en.is_empty());
            assert!(
                !en.chars()
                    .any(|ch| matches!(ch, 'ä' | 'ö' | 'ü' | 'Ä' | 'Ö' | 'Ü' | 'ß')),
                "umlaut in EN for {c}: {en}"
            );
        }
        assert_eq!(BlattFehler::Abgelehnt.code(), "BLATT_ABGELEHNT");
    }
}
