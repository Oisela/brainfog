//! A mock exam corrected by the tutor, as a proposal. With open questions the own correction is
//! biased: the question is what the professor would give. For yes-or-no tasks the own correction
//! is enough, so this is an option per part.
//!
//! The code puts together task, solution, points, answer and professor, limits what comes back
//! to 0 up to the maximum and names the cost before anything is paid. The model proposes points
//! with a short reason, and "uncertain" stays uncertain. Nothing becomes a correction by itself:
//! a proposal is an event of its own, and only the learner's confirmation writes a
//! `probe_korrektur`, which then says that the points came from the tutor.
//!
//! The learner calculates on paper, so an answer is typed or a photo. A photo goes to the model
//! for this one call and is not kept anywhere: photos have no place in git (`docs/FORMAT.md`,
//! rule 9), and the log only notes that there was one.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::altpruefung::{Pruefung, Teilaufgabe};
use crate::bruecke;
use crate::error::{Error, Result};
use crate::ki::{self, KiFehler, Prompt};
use crate::log::{self, Event};
use crate::probepruefung::{self, Fehlertyp};
use crate::{Id, Vault};

const ART_ANTWORT: &str = "probe_antwort";
const ART_VORSCHLAG: &str = "probe_tutor_vorschlag";
const ORDNER: &str = "sitzungen";
const PROMPT_NAME: &str = "korrektur";
const PROMPT: &str = include_str!("ki/korrektur.md");

pub const WERKZEUG: &str = "punkte_vorschlagen";
/// An answer is a page of calculation, no more.
pub const MAX_ANTWORT_ZEICHEN: usize = 8000;
const MAX_BEGRUENDUNG_ZEICHEN: usize = 900;
/// A task or solution beyond this is cut. The context is what the call costs.
const MAX_TEXT_ZEICHEN: usize = 8000;
/// What a downscaled photo costs at most, by the API's rule of width × height / 750. The app
/// sends at most 1568 px on the long edge, the longest edge the API keeps.
pub const FOTO_TOKENS: u64 = 3300;

/// Maximum number of user-attached screenshots/images per tutor message (#2458).
pub const MAX_BILD_ANHAENGE: usize = 4;
const ERLAUBTE_BILD_TYPEN: &[&str] = &["image/png", "image/jpeg", "image/webp"];

/// A photo of the paper, as the model gets it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Foto {
    /// `image/jpeg`, `image/png` or `image/webp`.
    pub medientyp: String,
    /// Base64, as it goes into the request.
    pub daten: String,
}

/// Optional image attachment sent by the UI (raw Base64 or `data:<mime>;base64,...`).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct BildAnhang {
    pub medientyp: Option<String>,
    pub daten: String,
}

/// What one paid call gets.
#[derive(Debug, Clone, PartialEq)]
pub struct Auftrag {
    pub prompt: Prompt,
    pub kontext: String,
    pub probe: Id,
    pub nr: String,
    pub max: f64,
    pub hat_loesung: bool,
    pub text: Option<String>,
    pub foto: Option<Foto>,
}

/// What the view shows before the learner decides.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "KorrekturLage.ts"))]
pub struct KorrekturLage {
    pub hat_aufgabe: bool,
    pub hat_loesung: bool,
    pub prof: Option<String>,
    /// The typed answer kept from an earlier try.
    pub antwort: Option<String>,
}

/// The tutor's proposal for one part. Only the learner turns it into a correction.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "KorrekturVorschlag.ts"))]
pub struct KorrekturVorschlag {
    pub id: String,
    pub nr: String,
    /// `None`: the tutor gives no number.
    pub punkte: Option<f64>,
    pub max: f64,
    pub ungewiss: bool,
    /// The model named more than the part is worth or less than nothing, the code cut it.
    pub begrenzt: bool,
    pub begruendung: String,
    #[cfg_attr(feature = "ts", ts(type = "string | null"))]
    pub fehler: Option<Fehlertyp>,
    pub modell: String,
    pub t: String,
}

fn fehler(text: impl Into<String>) -> KiFehler {
    KiFehler::Hinweis(text.into())
}

fn gekuerzt(text: &str) -> &str {
    match text.char_indices().nth(MAX_TEXT_ZEICHEN) {
        Some((bis, _)) => &text[..bis],
        None => text,
    }
}

/// Task texts of a part, in the order of its sub-parts.
fn aufgabe_text(t: &Teilaufgabe) -> String {
    t.altaufgaben
        .iter()
        .map(|a| a.aufgabe.trim())
        .filter(|a| !a.is_empty())
        .collect::<Vec<_>>()
        .join("\n\n")
}

fn loesung_text(t: &Teilaufgabe) -> String {
    t.altaufgaben
        .iter()
        .filter_map(|a| a.loesung.as_deref())
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join("\n\n")
}

/// The parts as they may be seen: without a handed-in mock exam of this very exam there are none.
fn teile(events: &[Event], probe: Id, pruefung: &Pruefung) -> ki::Result<Vec<Teilaufgabe>> {
    let abgegeben = probepruefung::uhr(events, probe, chrono::Local::now().fixed_offset())
        .is_some_and(|u| u.abgegeben);
    if !abgegeben {
        return Err(fehler("Die Korrektur beginnt nach der Abgabe."));
    }
    probepruefung::aufgaben(events, probe, pruefung)
        .ok_or_else(|| fehler("Diese Probeprüfung gehört zu einer anderen Prüfung."))
}

fn letzte_antwort(events: &[Event], probe: Id, nr: &str) -> Option<String> {
    let kennung = probe.to_string();
    events
        .iter()
        .rev()
        .find(|e| {
            e.get("art").and_then(Value::as_str) == Some(ART_ANTWORT)
                && e.get("probe").and_then(Value::as_str) == Some(kennung.as_str())
                && e.get("nr").and_then(Value::as_str) == Some(nr)
        })
        .and_then(|e| e.get("text").and_then(Value::as_str).map(str::to_string))
}

/// What the view needs for one part; reads only.
pub fn lage(vault: &Vault, probe: Id, pruefung: &Pruefung, nr: &str) -> ki::Result<KorrekturLage> {
    let events_log = log::read_shared(&vault.path(ORDNER))?;
    let events = &events_log.events;
    let teile = teile(events, probe, pruefung)?;
    let t = teil_von(&teile, nr)?;
    Ok(KorrekturLage {
        hat_aufgabe: !aufgabe_text(t).is_empty(),
        hat_loesung: !loesung_text(t).is_empty(),
        prof: pruefung.prof.clone(),
        antwort: letzte_antwort(events, probe, nr),
    })
}

fn teil_von<'a>(teile: &'a [Teilaufgabe], nr: &str) -> ki::Result<&'a Teilaufgabe> {
    teile
        .iter()
        .find(|t| t.nr == nr)
        .ok_or_else(|| fehler("Diese Teilaufgabe gibt es nicht."))
}

/// Checks a photo and brings it into the form of the request. `medientyp` comes from the app;
/// the bytes decide.
pub fn foto_pruefen(base64: &str) -> ki::Result<Foto> {
    let roh =
        bruecke::base64_lesen(base64).ok_or_else(|| fehler("Das Foto ließ sich nicht lesen."))?;
    let (endung, medientyp) = match roh.as_slice() {
        [0xFF, 0xD8, ..] => ("jpg", "image/jpeg"),
        [0x89, b'P', b'N', b'G', ..] => ("png", "image/png"),
        [b'R', b'I', b'F', b'F', ..] => ("webp", "image/webp"),
        _ => return Err(fehler("Das ist kein Foto (JPEG, PNG oder WebP).")),
    };
    bruecke::pruefe_bild(&format!("foto.{endung}"), &roh).map_err(fehler)?;
    Ok(Foto {
        medientyp: medientyp.to_string(),
        daten: base64.trim().to_string(),
    })
}

/// Validates up to [`MAX_BILD_ANHAENGE`] user-attached images (MIME, Base64 length, magic bytes,
/// byte size and pixel bounds) and turns them into [`Foto`]s for the model.
pub fn bild_anhaenge_pruefen(anhaenge: &[BildAnhang]) -> ki::Result<Vec<Foto>> {
    if anhaenge.len() > MAX_BILD_ANHAENGE {
        return Err(fehler(format!(
            "Höchstens {MAX_BILD_ANHAENGE} Bilder pro Nachricht."
        )));
    }
    let max_b64 = bruecke::MAX_BILD / 3 * 4 + 1024;
    let mut fotos = Vec::with_capacity(anhaenge.len());
    for a in anhaenge {
        let mut roh = a.daten.trim();
        let mut angegeben = a
            .medientyp
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        if let Some(rest) = roh.strip_prefix("data:") {
            let Some((kopf, daten)) = rest.split_once(";base64,") else {
                return Err(fehler("Das Bild ließ sich nicht lesen."));
            };
            if !kopf.is_empty() {
                angegeben = Some(kopf);
            }
            roh = daten.trim();
        }
        if let Some(m) = angegeben {
            if !ERLAUBTE_BILD_TYPEN.contains(&m) {
                return Err(fehler("Nur PNG, JPEG oder WebP erlaubt."));
            }
        }
        if roh.len() > max_b64 {
            return Err(fehler("Das Bild ist zu groß."));
        }
        fotos.push(foto_pruefen(roh)?);
    }
    Ok(fotos)
}

/// Puts one paid call together. `text` and `foto` are the answer; one of them is needed.
pub fn auftrag(
    vault: &Vault,
    probe: Id,
    pruefung: &Pruefung,
    nr: &str,
    text: Option<&str>,
    foto: Option<Foto>,
) -> ki::Result<Auftrag> {
    let events_log = log::read_shared(&vault.path(ORDNER))?;
    let events = &events_log.events;
    let teile = teile(events, probe, pruefung)?;
    let t = teil_von(&teile, nr)?;
    let aufgabe = aufgabe_text(t);
    if aufgabe.is_empty() {
        return Err(fehler(
            "Zu dieser Teilaufgabe gibt es keinen Aufgabentext. Korrigier sie selbst.",
        ));
    }
    let text = text.map(str::trim).filter(|t| !t.is_empty());
    if text.is_none() && foto.is_none() {
        return Err(fehler("Tipp deine Antwort ein oder nimm ein Foto dazu."));
    }
    if text.is_some_and(|t| t.chars().count() > MAX_ANTWORT_ZEICHEN) {
        return Err(fehler("Die Antwort ist zu lang."));
    }
    let loesung = loesung_text(t);
    let prof = pruefung
        .prof
        .as_deref()
        .map(str::trim)
        .filter(|p| !p.is_empty());
    let mut kontext = format!(
        "Prüfung: {}\nProfessor: {}\nTeilaufgabe {nr}, höchstens {} Punkte, halbe Punkte sind \
         erlaubt.\n",
        pruefung.titel,
        prof.unwrap_or("unbekannt"),
        t.punkte,
    );
    kontext.push_str(&format!("\n## Aufgabe\n\n{}\n", gekuerzt(&aufgabe)));
    if loesung.is_empty() {
        kontext.push_str(
            "\n## Lösung\n\nEs gibt keine hinterlegte Lösung. Dein Vorschlag bleibt deshalb \
             ungewiss.\n",
        );
    } else {
        kontext.push_str(&format!("\n## Lösung\n\n{}\n", gekuerzt(&loesung)));
    }
    Ok(Auftrag {
        prompt: ki::lade_prompt_mit(vault, PROMPT_NAME, PROMPT)?,
        kontext,
        probe,
        nr: nr.to_string(),
        max: t.punkte,
        hat_loesung: !loesung.is_empty(),
        text: text.map(str::to_string),
        foto,
    })
}

/// The content of the request's one message.
pub fn nachricht(a: &Auftrag) -> Value {
    let mut inhalt = Vec::new();
    if let Some(f) = &a.foto {
        inhalt.push(json!({
            "type": "image",
            "source": {"type": "base64", "media_type": f.medientyp, "data": f.daten},
        }));
    }
    let antwort = match (&a.text, &a.foto) {
        (Some(t), Some(_)) => format!("Meine Antwort steht auf dem Foto. Dazu getippt:\n\n{t}"),
        (Some(t), None) => format!("Meine Antwort:\n\n{t}"),
        _ => "Meine Antwort steht auf dem Foto.".to_string(),
    };
    inhalt.push(json!({"type": "text", "text": antwort}));
    Value::Array(inhalt)
}

/// `tool_choice` stays `auto` where this is used: the current models refuse a forced tool.
pub fn werkzeug() -> Value {
    json!([{
        "name": WERKZEUG,
        "description": "Schlägt die Punkte für die Antwort vor. Entscheiden tut der Lernende.",
        "input_schema": {
            "type": "object",
            "properties": {
                "punkte": {
                    "type": ["number", "null"],
                    "description": "Was dieser Professor geben würde. null, wenn du keine Zahl nennen kannst.",
                },
                "ungewiss": {
                    "type": "boolean",
                    "description": "true, wenn die Antwort unleserlich ist, ein Schritt fehlt oder die Bewertung Auslegung ist.",
                },
                "begruendung": {
                    "type": "string",
                    "description": "Höchstens drei Sätze: wofür es Punkte gibt und wofür nicht.",
                },
                "fehler": {
                    "type": "string",
                    "enum": ["modell", "gueltigkeit", "konzept", "faktor_vorzeichen", "einheit", "mathe", "lesen", "zeit"],
                    "description": "Der Fehlertyp, wenn es einen klaren gibt.",
                },
            },
            "required": ["punkte", "ungewiss", "begruendung"],
        },
    }])
}

/// What a typed answer or a photo stands for in the log, before anything is paid: a failed call
/// loses nothing that was typed.
pub fn antwort_merken(vault: &Vault, a: &Auftrag) -> ki::Result<()> {
    let geraet = ki::geraet(vault)?;
    let mut e = Event::new();
    e.insert("art".into(), ART_ANTWORT.into());
    e.insert("probe".into(), a.probe.to_string().into());
    e.insert("nr".into(), a.nr.clone().into());
    if let Some(t) = &a.text {
        e.insert("text".into(), t.clone().into());
    }
    if a.foto.is_some() {
        e.insert("foto".into(), true.into());
    }
    log::append(&vault.path(ORDNER), &geraet, e)?;
    Ok(())
}

/// Halves, within 0 and the maximum. `begrenzt` says that the model named something outside.
fn punkte_begrenzen(punkte: f64, max: f64) -> (f64, bool) {
    let halb = (punkte * 2.0).round() / 2.0;
    let geklemmt = halb.clamp(0.0, max);
    (geklemmt, punkte < 0.0 || punkte > max)
}

/// Takes the tool input of the model, checks it strictly and writes the proposal. What does not
/// fit counts as no answer: the call is paid, the view says so.
pub fn annehmen(
    vault: &Vault,
    a: &Auftrag,
    eingabe: &Value,
    modell: &str,
) -> ki::Result<KorrekturVorschlag> {
    let begruendung = eingabe["begruendung"].as_str().unwrap_or("").trim();
    if begruendung.is_empty() {
        return Err(fehler("Der Vorschlag kam ohne Begründung."));
    }
    let begruendung: String = begruendung.chars().take(MAX_BEGRUENDUNG_ZEICHEN).collect();
    let (punkte, begrenzt) = match eingabe["punkte"].as_f64().filter(|p| p.is_finite()) {
        Some(p) => {
            let (p, b) = punkte_begrenzen(p, a.max);
            (Some(p), b)
        }
        None => (None, false),
    };
    // Without a solution or without a number nothing can be certain, whatever the model says.
    let ungewiss =
        punkte.is_none() || !a.hat_loesung || eingabe["ungewiss"].as_bool().unwrap_or(true);
    let fehlertyp: Option<Fehlertyp> = eingabe
        .get("fehler")
        .filter(|f| !f.is_null())
        .and_then(|f| serde_json::from_value(f.clone()).ok());
    let id = Id::new().to_string();
    let geraet = ki::geraet(vault)?;
    let mut e = Event::new();
    e.insert("art".into(), ART_VORSCHLAG.into());
    e.insert("probe".into(), a.probe.to_string().into());
    e.insert("nr".into(), a.nr.clone().into());
    e.insert("vorschlag".into(), id.clone().into());
    e.insert("max".into(), a.max.into());
    e.insert("ungewiss".into(), ungewiss.into());
    e.insert("begrenzt".into(), begrenzt.into());
    e.insert("begruendung".into(), begruendung.clone().into());
    e.insert("modell".into(), modell.into());
    if let Some(p) = punkte {
        e.insert("punkte".into(), p.into());
    }
    if let Some(f) = fehlertyp {
        e.insert(
            "fehler".into(),
            serde_json::to_value(f).map_err(Error::from)?,
        );
    }
    log::append(&vault.path(ORDNER), &geraet, e.clone())?;
    Ok(aus_ereignis(&e).unwrap_or(KorrekturVorschlag {
        id,
        nr: a.nr.clone(),
        punkte,
        max: a.max,
        ungewiss,
        begrenzt,
        begruendung,
        fehler: fehlertyp,
        modell: modell.to_string(),
        t: String::new(),
    }))
}

fn aus_ereignis(e: &Event) -> Option<KorrekturVorschlag> {
    if e.get("art").and_then(Value::as_str) != Some(ART_VORSCHLAG) {
        return None;
    }
    let text = |k: &str| e.get(k).and_then(Value::as_str).map(str::to_string);
    Some(KorrekturVorschlag {
        id: text("vorschlag")?,
        nr: text("nr")?,
        punkte: e.get("punkte").and_then(Value::as_f64),
        max: e.get("max").and_then(Value::as_f64)?,
        ungewiss: e.get("ungewiss").and_then(Value::as_bool).unwrap_or(true),
        begrenzt: e.get("begrenzt").and_then(Value::as_bool).unwrap_or(false),
        begruendung: text("begruendung")?,
        fehler: e
            .get("fehler")
            .cloned()
            .and_then(|f| serde_json::from_value(f).ok()),
        modell: text("modell").unwrap_or_default(),
        t: text("t").unwrap_or_default(),
    })
}

/// The newest proposal per part of a mock exam. Older ones stay in the log.
pub fn vorschlaege(vault: &Vault, probe: Id) -> Result<Vec<KorrekturVorschlag>> {
    let kennung = probe.to_string();
    let events_log = log::read_shared(&vault.path(ORDNER))?;
    let events = &events_log.events;
    let mut out: Vec<KorrekturVorschlag> = Vec::new();
    for e in events
        .iter()
        .filter(|e| e.get("probe").and_then(Value::as_str) == Some(kennung.as_str()))
    {
        if let Some(v) = aus_ereignis(e) {
            out.retain(|alt| alt.nr != v.nr);
            out.push(v);
        }
    }
    Ok(out)
}

/// The confirmation: a correction like any other, which also says whose points it took. The
/// learner may have changed them; both numbers stay in the log.
#[allow(clippy::too_many_arguments)]
pub fn bestaetigen(
    vault: &Vault,
    probe: Id,
    pruefung: &Pruefung,
    nr: &str,
    punkte: f64,
    fehlertyp: Option<Fehlertyp>,
    notiz: Option<&str>,
    vorschlag: &str,
) -> Result<()> {
    let v = vorschlaege(vault, probe)?
        .into_iter()
        .find(|v| v.nr == nr && v.id == vorschlag)
        .ok_or_else(|| Error::InvalidEvent(format!("no proposal {vorschlag} for part {nr}")))?;
    probepruefung::korrigiere_nach_vorschlag(
        vault, probe, pruefung, nr, punkte, fehlertyp, notiz, &v.id, v.punkte,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::altpruefung::{Altaufgabe, Art};

    fn pruefung(loesung: Option<&str>, aufgabe: &str) -> Pruefung {
        Pruefung {
            id: Id::new(),
            titel: "Klausur".into(),
            fach: None,
            datum: None,
            art: Art::Pruefung,
            dauer_min: Some(60),
            max: None,
            unberuehrt: false,
            teilaufgaben: vec![Teilaufgabe {
                nr: "1".into(),
                punkte: 6.0,
                typ: None,
                familie: None,
                hauptknoten: None,
                themen: vec![],
                titel: None,
                quelle: None,
                link: None,
                ausschnitt: None,
                kapitel: vec![],
                lektionen: vec![],
                altaufgaben: vec![Altaufgabe {
                    lektion: "L".into(),
                    titel: "Teil".into(),
                    aufgabe: aufgabe.into(),
                    loesung: loesung.map(str::to_string),
                    bilder: vec![],
                }],
            }],
            prof: Some("Prof. Muster".into()),
            quelle: None,
            link: None,
            notenschluessel: None,
            hilfsmittel: None,
            ki: None,
            ki_bestaetigt: None,
        }
    }

    fn fixture(p: &Pruefung) -> (tempfile::TempDir, Vault, Id) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(&dir.path().join("v")).unwrap();
        v.set_device("laptop").unwrap();
        let probe = probepruefung::starte(&v, p, None).unwrap();
        probepruefung::gib_ab(&v, probe).unwrap();
        (dir, v, probe)
    }

    fn gefragt(v: &Vault, probe: Id, p: &Pruefung) -> Auftrag {
        auftrag(v, probe, p, "1", Some("Meine Rechnung"), None).unwrap()
    }

    #[test]
    fn the_code_puts_together_what_the_model_needs() {
        let p = pruefung(Some("Musterlösung"), "Rechne das.");
        let (_d, v, probe) = fixture(&p);
        let a = gefragt(&v, probe, &p);
        for teil in [
            "Prof. Muster",
            "höchstens 6 Punkte",
            "Rechne das.",
            "Musterlösung",
        ] {
            assert!(a.kontext.contains(teil), "{teil}: {}", a.kontext);
        }
        assert!(nachricht(&a).to_string().contains("Meine Rechnung"));
        assert_eq!(a.max, 6.0);
    }

    #[test]
    fn nothing_goes_out_before_the_hand_in_or_without_an_answer() {
        let p = pruefung(Some("L"), "A");
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(&dir.path().join("v")).unwrap();
        v.set_device("laptop").unwrap();
        let probe = probepruefung::starte(&v, &p, None).unwrap();
        assert!(auftrag(&v, probe, &p, "1", Some("x"), None).is_err());
        probepruefung::gib_ab(&v, probe).unwrap();
        assert!(auftrag(&v, probe, &p, "1", Some("  "), None).is_err());
        assert!(auftrag(&v, probe, &p, "9", Some("x"), None).is_err());
    }

    #[test]
    fn a_part_without_task_text_cannot_be_judged() {
        let p = pruefung(Some("L"), "");
        let (_d, v, probe) = fixture(&p);
        assert!(!lage(&v, probe, &p, "1").unwrap().hat_aufgabe);
        assert!(auftrag(&v, probe, &p, "1", Some("x"), None).is_err());
    }

    #[test]
    fn points_stay_within_zero_and_the_maximum_in_halves() {
        assert_eq!(punkte_begrenzen(4.3, 6.0), (4.5, false));
        assert_eq!(punkte_begrenzen(7.0, 6.0), (6.0, true));
        assert_eq!(punkte_begrenzen(-1.0, 6.0), (0.0, true));

        let p = pruefung(Some("L"), "A");
        let (_d, v, probe) = fixture(&p);
        let a = gefragt(&v, probe, &p);
        let e = json!({"punkte": 99, "ungewiss": false, "begruendung": "Alles da."});
        let vor = annehmen(&v, &a, &e, "m").unwrap();
        assert_eq!(vor.punkte, Some(6.0));
        assert!(vor.begrenzt);
        assert!(!vor.ungewiss);
    }

    #[test]
    fn uncertain_stays_uncertain() {
        let p = pruefung(None, "A");
        let (_d, v, probe) = fixture(&p);
        let a = gefragt(&v, probe, &p);
        // Without a solution nothing is certain, whatever the model says.
        let e = json!({"punkte": 3, "ungewiss": false, "begruendung": "Passt."});
        assert!(annehmen(&v, &a, &e, "m").unwrap().ungewiss);

        let p = pruefung(Some("L"), "A");
        let (_d, v, probe) = fixture(&p);
        let a = gefragt(&v, probe, &p);
        let e = json!({"punkte": null, "ungewiss": false, "begruendung": "Unleserlich."});
        let vor = annehmen(&v, &a, &e, "m").unwrap();
        assert_eq!(vor.punkte, None);
        assert!(vor.ungewiss);
        assert!(annehmen(&v, &a, &json!({"punkte": 1}), "m").is_err());
    }

    #[test]
    fn a_proposal_changes_nothing_until_it_is_confirmed() {
        let p = pruefung(Some("L"), "A");
        let (_d, v, probe) = fixture(&p);
        let a = gefragt(&v, probe, &p);
        antwort_merken(&v, &a).unwrap();
        let e = json!({"punkte": 4, "ungewiss": false, "begruendung": "Ansatz stimmt."});
        let vor = annehmen(&v, &a, &e, "m").unwrap();

        let events = || log::read_all(&v.path("sitzungen")).unwrap().events;
        let a0 = probepruefung::auswerten(&events(), probe, &p).unwrap();
        assert_eq!(a0.teilaufgaben[0].erreicht, None);
        assert_eq!(a0.erreicht, 0.0);
        assert_eq!(
            lage(&v, probe, &p, "1").unwrap().antwort.as_deref(),
            Some("Meine Rechnung")
        );

        // The learner changes it; the log keeps both numbers.
        bestaetigen(&v, probe, &p, "1", 3.5, None, None, &vor.id).unwrap();
        let a1 = probepruefung::auswerten(&events(), probe, &p).unwrap();
        assert_eq!(a1.teilaufgaben[0].erreicht, Some(3.5));
        assert_eq!(a1.teilaufgaben[0].tutor_punkte, Some(4.0));
        assert!(a1.teilaufgaben[0].vom_tutor);
        let k = events()
            .into_iter()
            .find(|e| e.get("art").and_then(Value::as_str) == Some("probe_korrektur"))
            .unwrap();
        assert_eq!(k["tutor"], json!(vor.id));
        assert_eq!(k["tutor_punkte"], json!(4.0));
    }

    #[test]
    fn only_a_proposal_of_that_part_can_be_confirmed() {
        let p = pruefung(Some("L"), "A");
        let (_d, v, probe) = fixture(&p);
        assert!(bestaetigen(&v, probe, &p, "1", 3.0, None, None, "erfunden").is_err());
    }

    #[test]
    fn a_photo_is_checked_by_its_bytes() {
        assert!(foto_pruefen("kein base64 %%").is_err());
        // "hello": no image.
        assert!(foto_pruefen("aGVsbG8=").is_err());
    }

    #[test]
    fn user_hints_do_not_leak_ki_json_prefix() {
        let p = pruefung(Some("L"), "A");
        let (_d, v, probe) = fixture(&p);
        let err = auftrag(&v, probe, &p, "1", Some("   "), None).unwrap_err();
        assert!(matches!(err, KiFehler::Hinweis(_)), "{err:?}");
        let msg = err.to_string();
        assert_eq!(msg, "Tipp deine Antwort ein oder nimm ein Foto dazu.");
        assert!(!msg.contains("ki.json"), "{msg}");

        let foto_err = foto_pruefen("kein base64 %%").unwrap_err();
        assert!(matches!(foto_err, KiFehler::Hinweis(_)), "{foto_err:?}");
        assert!(!foto_err.to_string().contains("ki.json"), "{foto_err}");
    }
}
