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
    let nichts = |meldung: &str| TutorFehler::ProbeUngueltig {
        meldung: meldung.to_string(),
        kosten_usd,
    };
    match zug.stop {
        Stop::Ablehnung => return Err(nichts("Das Modell hat das Blatt abgelehnt.")),
        Stop::Laenge => return Err(nichts("Die Antwort wurde zu lang und brach ab.")),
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
            .push("Der Tutor hat auf dem Blatt nichts erkannt.".to_string());
    }
    let spur = bruecke::tutor_spur(
        vault,
        "blatt_vorschlagen",
        "vorgemerkt",
        quelle.name.as_deref(),
    );
    if let Err(e) = spur {
        warnungen.push(format!("Spur nicht geschrieben: {e}"));
    }
    Ok(BlattGelesen {
        plan,
        kosten_usd,
        warnungen,
    })
}
