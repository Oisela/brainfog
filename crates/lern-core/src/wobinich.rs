//! "Wo bin ich": where the learner is right now, for a tutor outside the app (MCP `wo_bin_ich`).
//! A voice tutor asks this at the start of a turn, so it reads only `sitzungen/` (no other log)
//! and the objects the open lesson names by ID, never the whole vault. What it shows of the step
//! comes from [`tutorsicht`], as for the tutor in the app: no solution and no hint before an own
//! attempt in any session, nothing of a lesson whose exam is kept back.

use std::collections::BTreeSet;

use chrono::{DateTime, FixedOffset};
use serde::Serialize;
use serde_json::{json, Value};

use crate::bretter::uebung::blatt::{self as uebungsblatt, OffeneUebung};
use crate::heute::{self, Einstieg};
use crate::log::{self, Event};
use crate::tiefe::Tiefe;
use crate::tutorsicht::{self, Lage};
use crate::{buehne, lektion, objekte, steuerung, Id, Result, Vault};

/// A lesson without `ende` counts as open this long after its last event. The app writes no
/// event when it is closed, and a spoken turn about one step can easily last an hour.
const OFFEN_STUNDEN: i64 = 2;
/// The learner's latest inputs of the session; older ones the tutor gets with `verlauf`.
const MAX_EINGABEN: usize = 10;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct WoBinIch {
    /// What the app itself reports (view, PDF and page, lesson and step), if it did so in the
    /// last minutes. Without it, `laufend` is guessed from the sessions.
    pub app: Option<buehne::Zustand>,
    /// The app shows a PDF of an exam kept back; `app.pdf` is then empty, without its name.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub pdf_verdeckt: bool,
    /// The open vault is a generated test vault (`vault.json` `test: true`): nothing in it is
    /// real, so a tutor must not record learning there.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub test_vault: bool,
    /// The lesson open in the app; `None` if there is none.
    pub laufend: Option<Laufend>,
    /// Only without an open lesson: where "Heute" goes on.
    pub weiter: Option<Einstieg>,
    /// The exercise running now (0.8.21, T1a): its board, sheet and part, so a tutor outside
    /// the app knows them without asking.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub uebung: Option<OffeneUebung>,
}

/// An object named by ID, with its title if it was found.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Bezug {
    pub id: String,
    pub titel: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Laufend {
    pub lektion: Bezug,
    pub fach: Option<Bezug>,
    pub thema: Option<Bezug>,
    /// Coach level of the session: `C`, `H` or `A`.
    pub stufe: Option<String>,
    /// How deep the learner wanted this hour: `voll`, `knapp` or `wichtigstes`. Missing in the log
    /// of an older app: `voll`.
    pub tiefe: String,
    pub sitzung: String,
    pub begonnen: String,
    pub minuten: i64,
    pub minuten_seit_letztem_ereignis: i64,
    /// Steps of the lesson, for "Schritt n/m".
    pub schritte: usize,
    /// `None`: still in the introduction.
    pub schritt: Option<SchrittStand>,
    /// The learner's own latest attempts and approaches of this session, oldest first.
    pub eingaben: Vec<Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SchrittStand {
    pub id: String,
    /// 1-based.
    pub nummer: usize,
    /// Empty when the step is closed (`verdeckt`).
    pub titel: String,
    pub knoten: Vec<Bezug>,
    /// What the tutor may know of the step: the text of [`Lage::schritt_sicht`] with the attempts
    /// of all sessions ([`Lage::nur_versuche`]), as the tutor in the app. Before an own attempt only
    /// the question; after it also hints and solution, which the learner has not necessarily
    /// opened (that is `geoeffnete_hinweise`).
    pub tutor_sicht: Option<String>,
    /// Where the own attempt that opened `tutor_sicht` comes from: `true` this session, `false`
    /// only another one, `None` no attempt yet.
    pub versuch_aus_dieser_sitzung: Option<bool>,
    /// Why the step stays closed, instead of `tutor_sicht`.
    pub verdeckt: Option<String>,
    /// Hints the learner opened himself in this session, in order.
    pub geoeffnete_hinweise: Vec<String>,
    /// `{key, preset, parameter, wette}` if the lesson has an applet; `wette` is the learner's
    /// bet in this step as logged. The live slider values are not logged.
    pub applet: Option<Value>,
}

impl Laufend {
    /// The open lesson for the tutor in the app, so it knows the exercise without being told.
    pub fn als_text(&self) -> String {
        let name = |b: &Bezug| b.titel.clone().unwrap_or_else(|| b.id.clone());
        let mut t = String::from("# Offene Lektion\n\n");
        t.push_str(&format!(
            "Lektion: {}\n",
            self.lektion.titel.as_deref().unwrap_or("(zurückgehalten)")
        ));
        if let Some(f) = &self.fach {
            t.push_str(&format!("Fach: {}\n", name(f)));
        }
        if let Some(th) = &self.thema {
            t.push_str(&format!("Thema: {}\n", name(th)));
        }
        if let Ok(tiefe) = self.tiefe.parse::<Tiefe>() {
            t.push_str(&format!("Tiefe: {} ({})\n", self.tiefe, tiefe.satz()));
        }
        match &self.schritt {
            Some(s) => t.push_str(&format!(
                "Schritt {} von {}: {}\n",
                s.nummer, self.schritte, s.titel
            )),
            None => t.push_str("Noch in der Einleitung.\n"),
        }
        if let Some(e) = self.eingaben.last().and_then(Value::as_object) {
            // Plain values, not JSON: escaped backslashes would garble LaTeX for the model.
            let felder: Vec<String> = e
                .iter()
                .filter(|(k, _)| *k != "t")
                .map(|(k, v)| match v.as_str() {
                    Some(s) => format!("{k}: {s}"),
                    None => format!("{k}: {v}"),
                })
                .collect();
            t.push_str(&format!("Letzte Eingabe: {}\n", felder.join(", ")));
        }
        t
    }

    /// One line for a tutor outside the lesson view: the lesson may have been left, so no step.
    pub fn als_zeile(&self) -> String {
        format!(
            "Zuletzt offen: {}, vor {} Min.\n",
            self.lektion.titel.as_deref().unwrap_or("(zurückgehalten)"),
            self.minuten_seit_letztem_ereignis
        )
    }
}

fn text<'a>(e: &'a Event, key: &str) -> Option<&'a str> {
    e.get(key).and_then(Value::as_str)
}

fn zeit(e: &Event) -> Option<DateTime<FixedOffset>> {
    DateTime::parse_from_rfc3339(text(e, "t")?).ok()
}

// An object that cannot be read loses only its title, not the whole answer.
fn bezug(vault: &Vault, id: &str) -> Bezug {
    let titel = id
        .parse::<Id>()
        .ok()
        .and_then(|i| objekte::find(vault, i).ok().flatten())
        .map(|o| o.titel().to_string());
    Bezug {
        id: id.to_string(),
        titel,
    }
}

pub fn wo_bin_ich(vault: &Vault, jetzt: DateTime<FixedOffset>) -> Result<WoBinIch> {
    let mut app = buehne::zustand_frisch(vault, jetzt);
    // The app's own word beats the guess: no lesson open there means none, however recent
    // the last session event is; another lesson there (its start page) means not this one.
    let laufend = match &app {
        Some(z) => match &z.lektion {
            None => None,
            Some(l) => laufend(vault, jetzt)?.filter(|o| o.lektion.id == l.id),
        },
        None => laufend(vault, jetzt)?,
    };
    let mut pdf_verdeckt = false;
    if let Some(z) = app.as_mut() {
        let ist_pdf = |b: Option<&buehne::Befehl>| matches!(b, Some(buehne::Befehl::Pdf { .. }));
        let wartet = z.buehne_wartet.as_ref().map(|w| &w.befehl);
        // The left side (BUEHNE-10) is redacted like the window, so it may name a PDF too.
        // Read only when a PDF is named: a mock exam shows the PDF of an exam kept back, and
        // its name stays with the app.
        let verdeckt = if z.pdf.is_some()
            || ist_pdf(z.buehne.as_ref())
            || ist_pdf(wartet)
            || z.links.is_some()
        {
            steuerung::zurueckgehaltene_pdfs(vault)?
        } else {
            Default::default()
        };
        if let Some(b) = &z.buehne {
            if let Some(pdf) = buehne::zurueckgehalten(vault, &verdeckt, b)? {
                z.buehne = None;
                pdf_verdeckt |= pdf;
            }
        }
        if let Some(w) = &z.buehne_wartet {
            if let Some(pdf) = buehne::zurueckgehalten(vault, &verdeckt, &w.befehl)? {
                z.buehne_wartet = None;
                pdf_verdeckt |= pdf;
            }
        }
        if z.pdf
            .as_ref()
            .is_some_and(|p| steuerung::pdf_verdeckt(&verdeckt, &p.datei))
        {
            z.pdf = None;
            pdf_verdeckt = true;
        }
        if let Some(l) = z.links.as_mut() {
            if let Some(b) = &l.buehne {
                if let Some(pdf) = buehne::zurueckgehalten(vault, &verdeckt, b)? {
                    l.buehne = None;
                    pdf_verdeckt |= pdf;
                }
            }
            if let Some(w) = &l.buehne_wartet {
                if let Some(pdf) = buehne::zurueckgehalten(vault, &verdeckt, &w.befehl)? {
                    l.buehne_wartet = None;
                    pdf_verdeckt |= pdf;
                }
            }
            if l.pdf
                .as_ref()
                .is_some_and(|p| steuerung::pdf_verdeckt(&verdeckt, &p.datei))
            {
                l.pdf = None;
                pdf_verdeckt = true;
            }
        }
    }
    if let Some(z) = app.as_mut() {
        // The step of a board only beside that board on the same side, so never one kept back.
        let zum_brett = |brett: &mut Option<buehne::BrettSicht>, b: &Option<buehne::Befehl>| {
            if !matches!((&*brett, b), (Some(s), Some(buehne::Befehl::Brett { brett: id, .. })) if s.id == *id)
            {
                *brett = None;
            }
            // The tiles' boxes are for placing (`brett_lesen`), not for where he is.
            if let Some(s) = brett.as_mut() {
                s.kisten.clear();
            }
        };
        zum_brett(&mut z.brett, &z.buehne);
        if let Some(l) = z.links.as_mut() {
            zum_brett(&mut l.brett, &l.buehne);
        }
        if let Some(l) = z.lektion.as_mut() {
            // Like `laufend`: of a lesson kept back nothing beyond its ID, not even the step
            // or the values of its applet.
            if l.id
                .parse()
                .map(|id| steuerung::ist_zurueckgehalten(vault, id))
                .unwrap_or(Ok(false))?
            {
                l.schritt = None;
                z.applet = None;
            }
        }
    }
    let weiter = match laufend {
        Some(_) => None,
        None => heute::heute(vault, jetzt)?.weiter,
    };
    Ok(WoBinIch {
        app,
        pdf_verdeckt,
        test_vault: vault.info().test,
        laufend,
        weiter,
        // An exercise that cannot be read costs this field, not the whole answer.
        uebung: uebungsblatt::offene(vault).ok().flatten(),
    })
}

/// Only the open lesson, without the work of "Heute" when there is none.
pub fn laufend(vault: &Vault, jetzt: DateTime<FixedOffset>) -> Result<Option<Laufend>> {
    let sitzungen = &log::read_shared(&vault.path("sitzungen"))?.events;
    let Some(start) = heute::letzter_lernstart(sitzungen, None) else {
        return Ok(None);
    };
    let lauf = heute::lauf(sitzungen, start);
    let zuletzt = lauf.eigene.iter().filter_map(|e| zeit(e)).max();
    let (Some(begonnen), Some(zuletzt)) = (zeit(start), zuletzt) else {
        return Ok(None);
    };
    let beendet = lauf.eigene.iter().any(|e| text(e, "art") == Some("ende"));
    if beendet || (jetzt - zuletzt).num_hours() >= OFFEN_STUNDEN {
        return Ok(None);
    }
    let lektion_id = text(start, "lektion").unwrap_or_default();
    let Some(objekt) = lektion_id
        .parse::<Id>()
        .ok()
        .map(|i| objekte::find(vault, i))
        .transpose()?
        .flatten()
    else {
        return Ok(None);
    };
    let Ok(l) = std::fs::read_to_string(&objekt.path)
        .map_err(|_| ())
        .and_then(|t| lektion::lade(&t).map_err(|_| ()))
    else {
        return Ok(None);
    };
    let id = objekt.doc.id().expect("found by its ID");
    let verborgen: BTreeSet<Id> = steuerung::ist_zurueckgehalten(vault, id)?
        .then_some(id)
        .into_iter()
        .collect();
    let eigene: Vec<Event> = lauf.eigene.iter().map(|e| (*e).clone()).collect();
    let lage = Lage::nur_versuche(sitzungen, verborgen.clone());
    let zu = !verborgen.is_empty();

    let aktuell = lauf
        .schritte
        .last()
        .and_then(|s| l.schritte.iter().position(|x| x.id == *s));
    let schritt = match aktuell {
        Some(i) => Some(schritt_stand(
            vault,
            &objekt,
            &l.schritte[i],
            i,
            &lage,
            &eigene,
        )?),
        None => None,
    };

    let feld = |k: &str| objekt.doc.get_str(k).filter(|v| !v.trim().is_empty());
    // The topic of a task gives its method away, like the topics of an exam part.
    let thema = match feld("thema") {
        Some(t) if !zu => Some(bezug(vault, t)),
        _ => None,
    };
    let eingaben: Vec<Value> = if zu {
        Vec::new()
    } else {
        eigene
            .iter()
            .filter_map(tutorsicht::verlauf_zeile)
            .collect()
    };
    let weg = eingaben.len().saturating_sub(MAX_EINGABEN);
    Ok(Some(Laufend {
        lektion: Bezug {
            id: id.to_string(),
            // The title of a task kept back can name its method ("Fabry-Pérot-Resonator").
            titel: (!zu).then(|| objekt.titel().to_string()),
        },
        fach: feld("fach").map(|f| bezug(vault, f)),
        thema,
        stufe: text(start, "stufe").map(str::to_string),
        tiefe: text(start, "tiefe")
            .and_then(|t| t.parse::<Tiefe>().ok())
            .unwrap_or_default()
            .as_str()
            .to_string(),
        sitzung: text(start, "sitzung").unwrap_or_default().to_string(),
        begonnen: text(start, "t").unwrap_or_default().to_string(),
        minuten: (jetzt - begonnen).num_minutes().max(0),
        minuten_seit_letztem_ereignis: (jetzt - zuletzt).num_minutes().max(0),
        schritte: l.schritte.len(),
        schritt,
        eingaben: eingaben.into_iter().skip(weg).collect(),
    }))
}

fn schritt_stand(
    vault: &Vault,
    objekt: &objekte::Objekt,
    s: &lektion::Schritt,
    i: usize,
    lage: &Lage,
    eigene: &[Event],
) -> Result<SchrittStand> {
    let mut stand = SchrittStand {
        id: s.id.clone(),
        nummer: i + 1,
        titel: String::new(),
        knoten: Vec::new(),
        tutor_sicht: None,
        versuch_aus_dieser_sitzung: None,
        verdeckt: None,
        geoeffnete_hinweise: Vec::new(),
        applet: None,
    };
    match lage.schritt_sicht(&objekt.doc, s) {
        Ok(t) => stand.tutor_sicht = Some(t),
        // Title, nodes and hints of a task kept back would tell what the exam asks.
        Err(grund) => {
            stand.verdeckt = Some(grund);
            return Ok(stand);
        }
    }
    let im_schritt = |art: &'static str| {
        eigene
            .iter()
            .filter(move |e| text(e, "art") == Some(art) && text(e, "schritt") == Some(&s.id))
    };
    let geoeffnet = im_schritt("hinweis")
        .filter_map(|e| e.get("stufe").and_then(Value::as_u64))
        .max()
        .unwrap_or(0) as usize;
    if objekt.doc.id().is_some_and(|id| lage.versucht(id, &s.id)) {
        stand.versuch_aus_dieser_sitzung = Some(im_schritt("versuch").next().is_some());
    }
    stand.applet = objekt.doc.get_str("applet").map(|key| {
        let wette = im_schritt("wette").next_back().map(|e| {
            json!({"wahl": e.get("wahl"), "gemessen": e.get("gemessen"), "richtig": e.get("richtig")})
        });
        json!({
            "key": key,
            "preset": s.szene.as_ref().and_then(|z| z.preset.clone()),
            "parameter": s.szene.as_ref().map(|z| z.parameter.clone()),
            "wette": wette,
        })
    });
    stand.titel = s.titel.clone();
    stand.knoten = s
        .lehrt
        .iter()
        .map(|k| bezug(vault, &k.to_string()))
        .collect();
    stand.geoeffnete_hinweise = s
        .hinweise
        .iter()
        .flatten()
        .take(geoeffnet)
        .cloned()
        .collect();
    Ok(stand)
}

#[cfg(test)]
mod tests;
