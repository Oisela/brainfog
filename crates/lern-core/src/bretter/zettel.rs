//! The slip at the right edge of the page „Tutor“ (0.8, I1): prior knowledge to tick off at the
//! start of a lesson, or his own questions after a „hä?“. Only the state, never an explanation;
//! the answers stand as tiles on the board. Everything is a `wb_zettel_*` line of the whiteboard's
//! history (`protokoll`), the state is computed from them, never kept in a file.

use chrono::{DateTime, FixedOffset};
use serde::Serialize;
use serde_json::{json, Value};

use super::protokoll::{self, VorwissenStand, ZettelArt};
use crate::error::Result;
use crate::gehirn::tabelle::{TutorTabelle, TutorUrteil, TutorZeile};
use crate::log::Event;
use crate::{Id, Vault};

/// One line of the slip.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "ZettelEintrag.ts"))]
pub struct ZettelEintrag {
    pub eintrag: String,
    pub text: String,
    /// The circle of prior knowledge; none on a question.
    pub stand: Option<VorwissenStand>,
    /// The number of a question, as on its answer tile.
    pub nummer: Option<u32>,
    /// The tile a tap jumps to.
    pub kachel: Option<String>,
    pub abgehakt: bool,
    /// Optional note shown under the entry (e.g. his sentence when ticked off in prior knowledge).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub hinweis: Option<String>,
}

/// The slip of a whiteboard as it is now: one kind at a time.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "ZettelStand.ts"))]
pub struct ZettelStand {
    pub zettelart: ZettelArt,
    pub eintraege: Vec<ZettelEintrag>,
    /// Out at the edge. In again by itself once every entry is ticked off.
    pub offen: bool,
}

impl ZettelStand {
    fn neu(zettelart: ZettelArt) -> Self {
        Self {
            zettelart,
            eintraege: Vec::new(),
            offen: true,
        }
    }

    /// Every entry ticked off: the next entry starts a new slip.
    pub fn fertig(&self) -> bool {
        !self.eintraege.is_empty() && self.eintraege.iter().all(|e| e.abgehakt)
    }

    fn eintrag(&mut self, z: &Event) -> Option<&mut ZettelEintrag> {
        let id = z.get("eintrag")?.as_str()?;
        self.eintraege.iter_mut().find(|e| e.eintrag == id)
    }
}

fn wert<T: serde::de::DeserializeOwned>(z: &Event, k: &str) -> Option<T> {
    serde_json::from_value(z.get(k)?.clone()).ok()
}

fn text(z: &Event, k: &str) -> Option<String> {
    z.get(k)?.as_str().map(str::to_string)
}

/// The slip from the history of one whiteboard, in log order. `None` before its first line.
pub fn stand_aus(zeilen: &[Event]) -> Option<ZettelStand> {
    let mut s: Option<ZettelStand> = None;
    for z in zeilen {
        match z.get("art").and_then(Value::as_str).unwrap_or_default() {
            "wb_zettel_angelegt" => {
                let Some(art) = wert::<ZettelArt>(z, "zettelart") else {
                    continue;
                };
                let st = match s.take() {
                    Some(alt) if alt.zettelart == art && !alt.fertig() => alt,
                    _ => ZettelStand::neu(art),
                };
                let st = s.insert(st);
                st.eintraege.push(ZettelEintrag {
                    eintrag: text(z, "eintrag").unwrap_or_default(),
                    text: text(z, "text").unwrap_or_default(),
                    stand: wert(z, "stand"),
                    nummer: wert(z, "nummer"),
                    kachel: text(z, "kachel"),
                    abgehakt: false,
                    hinweis: text(z, "hinweis"),
                });
                st.offen = true;
            }
            "wb_zettel_geaendert" => {
                if let Some(st) = s.as_mut() {
                    let mut enthaekt = false;
                    if let Some(e) = st.eintrag(z) {
                        e.text = text(z, "text").unwrap_or(std::mem::take(&mut e.text));
                        if let Some(neu) = wert::<VorwissenStand>(z, "stand") {
                            e.stand = Some(neu);
                            if neu != VorwissenStand::Sitzt {
                                e.abgehakt = false;
                                e.hinweis = None;
                                enthaekt = true;
                            }
                        }
                        e.kachel = text(z, "kachel").or(e.kachel.take());
                    }
                    if enthaekt {
                        st.offen = !st.fertig();
                    }
                }
            }
            "wb_zettel_abgehakt" => {
                if let Some(st) = s.as_mut() {
                    if let Some(e) = st.eintrag(z) {
                        e.abgehakt = true;
                        e.kachel = text(z, "kachel").or(e.kachel.take());
                        if let Some(h) = text(z, "text") {
                            e.hinweis = Some(h);
                        }
                    }
                    st.offen = !st.fertig();
                }
            }
            "wb_zettel_offen" => {
                let offen = z.get("offen").and_then(Value::as_bool).unwrap_or(false);
                let art = wert::<ZettelArt>(z, "zettelart");
                // A new kind, or the last slip is done: a fresh, empty one comes out.
                let frisch = art.filter(|a| {
                    offen
                        && s.as_ref()
                            .is_none_or(|alt| alt.zettelart != *a || alt.fertig())
                });
                match (frisch, s.as_mut()) {
                    (Some(a), _) => s = Some(ZettelStand::neu(a)),
                    (None, Some(st)) => st.offen = offen,
                    (None, None) => {}
                }
            }
            _ => {}
        }
    }
    s
}

/// The slip of a whiteboard as it is now.
pub fn stand(vault: &Vault, brett: &str) -> Result<Option<ZettelStand>> {
    Ok(stand_aus(&protokoll::lesen(vault, Some(brett))?))
}

/// The number badge of an answer tile on the whiteboard.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "ZettelAntwort.ts"))]
pub struct ZettelAntwort {
    pub kachel: String,
    pub nummer: u32,
    pub text: String,
}

/// Every answer tile of every question slip of `brett`, in log order (0.8, I2): the badge stays
/// after the slip went in or a later one started. The same folding as `stand_aus`, but over all
/// slips; a tile linked twice shows the later question.
pub fn antworten(vault: &Vault, brett: &str) -> Result<Vec<ZettelAntwort>> {
    let mut fragen: Vec<(String, ZettelAntwort)> = Vec::new();
    for z in &protokoll::lesen(vault, Some(brett))? {
        let Some(id) = z.get("eintrag").and_then(Value::as_str) else {
            continue;
        };
        match z.get("art").and_then(Value::as_str).unwrap_or_default() {
            "wb_zettel_angelegt" => {
                if let Some(nummer) = wert(z, "nummer") {
                    let a = ZettelAntwort {
                        kachel: text(z, "kachel").unwrap_or_default(),
                        nummer,
                        text: text(z, "text").unwrap_or_default(),
                    };
                    fragen.push((id.to_string(), a));
                }
            }
            "wb_zettel_geaendert" | "wb_zettel_abgehakt" => {
                if let Some((_, a)) = fragen.iter_mut().find(|(e, _)| e == id) {
                    a.text = text(z, "text").unwrap_or(std::mem::take(&mut a.text));
                    a.kachel = text(z, "kachel").unwrap_or(std::mem::take(&mut a.kachel));
                }
            }
            _ => {}
        }
    }
    let mut aus: Vec<ZettelAntwort> = Vec::new();
    for (_, a) in fragen {
        if a.kachel.is_empty() {
            continue;
        }
        match aus.iter_mut().find(|b| b.kachel == a.kachel) {
            Some(b) => *b = a,
            None => aus.push(a),
        }
    }
    Ok(aus)
}

/// True while a question slip (`zettelart: frage`) is open on `brett`.
pub fn offene_fragen(vault: &Vault, brett: &str) -> Result<bool> {
    Ok(stand(vault, brett)?.is_some_and(|s| s.offen && s.zettelart == ZettelArt::Frage))
}

/// Confusion phrases that open the question slip (0.8, I2; code before AI).
pub fn ist_verwirrt(text: &str) -> bool {
    let s = text.trim().to_lowercase();
    if s.is_empty() {
        return false;
    }
    let erstes = s
        .split(|c: char| !c.is_alphabetic())
        .find(|w| !w.is_empty())
        .unwrap_or_default();
    if matches!(erstes, "hä" | "häh" | "hää" | "häää") {
        return true;
    }
    const PHRASEN: &[&str] = &[
        "verstehe ich nicht",
        "versteh ich nicht",
        "versteh' ich nicht",
        "ich verstehe nicht",
        "ich versteh nicht",
        "ich versteh' nicht",
        "verstehe das nicht",
        "versteh das nicht",
        "verstehe nichts",
        "versteh nichts",
        "nicht verstanden",
        "kapier ich nicht",
        "kapiere ich nicht",
        "kapier das nicht",
        "kapiere das nicht",
        "check ich nicht",
        "checke ich nicht",
        "check das nicht",
        "checke das nicht",
        "bin verwirrt",
    ];
    PHRASEN.iter().any(|p| s.contains(p))
}

/// Explicit wish to collect multiple questions on a question slip (0.8, DID-01).
pub fn ist_mehrfach_fragen_wunsch(text: &str) -> bool {
    let s = text.trim().to_lowercase();
    if s.is_empty() {
        return false;
    }
    const PHRASEN: &[&str] = &[
        "mehrere fragen",
        "ein paar fragen",
        "paar fragen",
        "zwei fragen",
        "2 fragen",
        "drei fragen",
        "3 fragen",
        "viele fragen",
        "fragen sammeln",
        "fragen aufschreiben",
        "fragen notieren",
        "fragen-zettel",
        "fragenzettel",
        "fragezettel",
        "zettel öffnen",
        "zettel oeffnen",
        "zettel aufmachen",
    ];
    PHRASEN.iter().any(|p| s.contains(p))
}

/// His typed or dictated confusion phrase opens an empty question slip, unless one is open
/// already (0.8, I2). During a running lesson or exercise, plain confusion („Verstehe ich nicht“,
/// „Hä?“) does not auto-open an empty slip so `zwischenfrage_moeglich` stays intact without
/// injecting a slip-collection prompt; only an explicit multi-question wish opens it there.
/// True when it was opened, so the app can redraw.
pub fn bei_verwirrung_oeffnen(
    vault: &Vault,
    brett: &str,
    text: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<bool> {
    if offene_fragen(vault, brett)? {
        return Ok(false);
    }
    let erlaubt = if super::plan::laufend(vault, brett)?.is_some() {
        ist_mehrfach_fragen_wunsch(text)
    } else {
        ist_verwirrt(text) || ist_mehrfach_fragen_wunsch(text)
    };
    if !erlaubt {
        return Ok(false);
    }
    zeigen(vault, brett, true, Some(ZettelArt::Frage), jetzt)?;
    Ok(true)
}

/// Context lines for the tutor while a slip is open, so it knows the entry IDs and numbers
/// across turns (the chat history carries no tool results).
pub fn kontext_zeile(vault: &Vault, brett: &str) -> Result<Option<String>> {
    let Some(s) = stand(vault, brett)?.filter(|s| s.offen) else {
        return Ok(None);
    };
    let mut out = String::new();
    match s.zettelart {
        ZettelArt::Frage => {
            if s.eintraege.is_empty() {
                out.push_str(
                    "Offener Fragen-Zettel: noch leer. Frag ihn, was er wissen will, und \
                     schreib jede Frage mit `zettel_eintrag` (`zettelart`: \"frage\") auf den \
                     Zettel, so viele er hat.\n",
                );
            } else {
                out.push_str("Offener Fragen-Zettel:\n");
                for e in &s.eintraege {
                    let nr = e.nummer.unwrap_or(0);
                    let status = if e.abgehakt { "abgehakt" } else { "offen" };
                    out.push_str(&format!(
                        "- #{nr} [{status}] (eintrag: {}) {}",
                        e.eintrag, e.text
                    ));
                    if let Some(k) = &e.kachel {
                        out.push_str(&format!(" (kachel: {k})"));
                    }
                    out.push('\n');
                }
                out.push_str(
                    "Weitere Fragen mit `zettel_eintrag` ergänzen; beim Durchgehen jede Antwort \
                     als Kachel (`brett_block`) legen, mit `zettel_aendern` (`kachel`) \
                     verknüpfen und erst nach seinem Ok mit `zettel_abhaken` abhaken.\n",
                );
            }
        }
        ZettelArt::Vorwissen => {
            out.push_str("Offener Vorwissen-Zettel:\n");
            for e in &s.eintraege {
                let status = if e.abgehakt { "abgehakt" } else { "offen" };
                out.push_str(&format!("- [{status}] (eintrag: {}) {}", e.eintrag, e.text));
                if let Some(st) = e.stand {
                    out.push_str(&format!(" ({st:?})"));
                }
                if let Some(h) = &e.hinweis {
                    out.push_str(&format!(" – {h}"));
                }
                out.push('\n');
            }
        }
    }
    Ok(Some(out))
}

/// The board's current valid fixed topic ID (from the latest plan/slip or board head), if any.
fn brett_thema(vault: &Vault, brett: &str, zeilen: &[Event]) -> Option<String> {
    let kopf = super::finde(vault, brett).ok().map(|(_, k)| k);
    let cortex = kopf.as_ref().and_then(|k| k.cortex.as_deref());
    let kandidaten = zeilen
        .iter()
        .rev()
        .filter(|z| matches!(z["art"].as_str(), Some("wb_plan" | "wb_zettel_angelegt")))
        .filter_map(|z| z.get("thema").and_then(Value::as_str).map(str::to_string));
    let kopf_thema = kopf.as_ref().and_then(|k| k.thema.clone());
    kandidaten
        .chain(kopf_thema)
        .find(|t| protokoll::pruefe_thema(vault, cortex, t).is_ok())
}

/// What the tutor may set on an entry; the rest the core fills in.
const FELDER: &[&str] = &["text", "stand", "thema", "kachel", "quelle"];
/// Plus what only the core sets: the reason from the brain's table (0.8, I3).
const FELDER_KERN: &[&str] = &["text", "stand", "thema", "kachel", "quelle", "hinweis"];

fn mit(art: &str, brett: &str, e: &Value, felder: &[&str]) -> Event {
    let mut z: Event = felder
        .iter()
        .filter_map(|k| Some((k.to_string(), e.get(*k).filter(|v| !v.is_null())?.clone())))
        .collect();
    z.insert("art".into(), art.into());
    z.insert("brett".into(), brett.into());
    z
}

/// A new entry (`wb_zettel_angelegt`): its ID, and for a question its number on this slip.
/// A question is always a good one and not yet cleared (0.8: questions are no mistakes).
pub fn anlegen(
    vault: &Vault,
    brett: &str,
    e: &Value,
    jetzt: DateTime<FixedOffset>,
) -> Result<(String, Option<u32>)> {
    anlegen_mit(vault, brett, e, FELDER, jetzt)
}

fn anlegen_mit(
    vault: &Vault,
    brett: &str,
    e: &Value,
    felder: &[&str],
    jetzt: DateTime<FixedOffset>,
) -> Result<(String, Option<u32>)> {
    let mut z = mit("wb_zettel_angelegt", brett, e, felder);
    let eintrag = Id::new().to_string();
    z.insert("eintrag".into(), eintrag.clone().into());
    z.insert("zettelart".into(), e["zettelart"].clone());
    let zeilen = protokoll::lesen(vault, Some(brett))?;
    let nummer = match e["zettelart"] == "frage" {
        true => Some(
            stand_aus(&zeilen)
                .filter(|s| s.zettelart == ZettelArt::Frage && !s.fertig())
                .map_or(1, |s| s.eintraege.len() as u32 + 1),
        ),
        false => None,
    };
    if let Some(n) = nummer {
        z.insert("nummer".into(), n.into());
        z.insert("gute_frage".into(), true.into());
        z.insert("geklaert".into(), false.into());
    }
    if !z.contains_key("thema") {
        if let Some(t) = brett_thema(vault, brett, &zeilen) {
            z.insert("thema".into(), t.into());
        }
    }
    if let Some(p) = super::plan::laufender_plan(vault, brett)? {
        z.insert("plan".into(), p.into());
    }
    protokoll::schreibe(vault, z, jetzt)?;
    Ok((eintrag, nummer))
}

/// An entry changed (`wb_zettel_geaendert`): text, circle, topic or tile.
pub fn aendern(vault: &Vault, brett: &str, e: &Value, jetzt: DateTime<FixedOffset>) -> Result<()> {
    let mut z = mit("wb_zettel_geaendert", brett, e, FELDER);
    z.insert("eintrag".into(), e["eintrag"].clone());
    protokoll::schreibe(vault, z, jetzt).map(|_| ())
}

/// An entry ticked off (`wb_zettel_abgehakt`). A question is cleared unless it was skipped.
pub fn abhaken(vault: &Vault, brett: &str, e: &Value, jetzt: DateTime<FixedOffset>) -> Result<()> {
    let mut z = mit(
        "wb_zettel_abgehakt",
        brett,
        e,
        &["kachel", "uebersprungen", "text", "thema", "quelle"],
    );
    z.insert("eintrag".into(), e["eintrag"].clone());
    let _sperre = protokoll::sperre(vault)?;
    // The kind of this entry, not of the slip now: an old question stays a question.
    let zeilen = protokoll::lesen(vault, Some(brett))?;
    // Ticked off already (his tap and the tutor's tool may both come): no second line in the
    // log. On the current slip an entry whose tick was removed by a later `wb_zettel_geaendert`
    // can be ticked off again; an entry of an earlier slip only once.
    if let Some(id) = e.get("eintrag").and_then(Value::as_str) {
        let schon = match stand_aus(&zeilen)
            .and_then(|s| s.eintraege.into_iter().find(|x| x.eintrag == id))
        {
            Some(x) => x.abgehakt,
            None => zeilen.iter().any(|z| {
                z.get("art") == Some(&json!("wb_zettel_abgehakt"))
                    && z.get("eintrag") == e.get("eintrag")
            }),
        };
        if schon {
            return Ok(());
        }
    }
    let frage = zeilen.iter().any(|z| {
        z.get("art") == Some(&json!("wb_zettel_angelegt"))
            && z.get("eintrag") == e.get("eintrag")
            && z.get("zettelart") == Some(&json!("frage"))
    });
    if frage {
        z.insert("geklaert".into(), (e["uebersprungen"] != true).into());
    }
    if !z.contains_key("thema") {
        if let Some(t) = zeilen.iter().rev().find_map(|ev| {
            let passend = matches!(
                ev["art"].as_str(),
                Some("wb_zettel_angelegt" | "wb_zettel_geaendert")
            ) && ev.get("eintrag") == e.get("eintrag");
            passend.then(|| ev.get("thema").and_then(Value::as_str).map(str::to_string))?
        }) {
            z.insert("thema".into(), t.into());
        }
    }
    protokoll::schreibe_gesperrt(vault, z, jetzt).map(|_| ())
}

/// Out or in (`wb_zettel_offen`); out with `zettelart` starts an empty slip of that kind.
pub fn zeigen(
    vault: &Vault,
    brett: &str,
    offen: bool,
    zettelart: Option<ZettelArt>,
    jetzt: DateTime<FixedOffset>,
) -> Result<()> {
    let mut z = mit("wb_zettel_offen", brett, &json!({}), &[]);
    z.insert("offen".into(), offen.into());
    if let Some(a) = zettelart {
        z.insert("zettelart".into(), json!(a));
    }
    protokoll::schreibe(vault, z, jetzt).map(|_| ())
}

/// His tap on the sign of an entry in the app: a circle goes round (sitzt, unsicher, neu), a
/// question is ticked off as cleared. A ticked-off question stays as it is.
pub fn tippen(
    vault: &Vault,
    brett: &str,
    eintrag: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<()> {
    let Some(s) = stand(vault, brett)? else {
        return Ok(());
    };
    let Some(e) = s.eintraege.iter().find(|e| e.eintrag == eintrag) else {
        return Ok(());
    };
    match s.zettelart {
        ZettelArt::Vorwissen => {
            let naechster = match (e.abgehakt, e.stand) {
                (true, _) | (false, Some(VorwissenStand::Sitzt)) => VorwissenStand::Unsicher,
                (false, Some(VorwissenStand::Unsicher)) => VorwissenStand::Neu,
                (false, _) => VorwissenStand::Sitzt,
            };
            aendern(
                vault,
                brett,
                &json!({"eintrag": eintrag, "stand": naechster}),
                jetzt,
            )?;
            if naechster == VorwissenStand::Sitzt {
                abhaken(
                    vault,
                    brett,
                    &json!({"eintrag": eintrag, "uebersprungen": true}),
                    jetzt,
                )?;
            }
            Ok(())
        }
        ZettelArt::Frage if !e.abgehakt => {
            abhaken(vault, brett, &json!({"eintrag": eintrag}), jetzt)
        }
        ZettelArt::Frage => Ok(()),
    }
}

/// Populates the prior-knowledge slip of `brett` from E2's `TutorTabelle` (0.8, I3): `kann_er`
/// becomes `sitzt` (already ticked off as skipped), `nachfragen` becomes `unsicher`, and
/// `weiss_er_nicht` becomes `neu`. Keeps the slip open even if every row already sits so the user
/// still sees „Stimmt das so?“. A topic without statements in the brain gets one row, the topic
/// itself as `neu` (N1, Befund 1: an empty table left the lesson without a slip).
pub fn vorwissen_aus_tabelle(
    vault: &Vault,
    brett: &str,
    tabelle: &TutorTabelle,
    jetzt: DateTime<FixedOffset>,
) -> Result<Vec<String>> {
    let mut zeilen = tabelle.zeilen.clone();
    if zeilen.is_empty() {
        let Some(titel) = tabelle.thema_titel.clone() else {
            return Ok(Vec::new());
        };
        zeilen.push(TutorZeile {
            knoten: tabelle.thema,
            titel,
            status: TutorUrteil::WeissErNicht,
            voraussetzung: false,
            grund: "noch kein Beleg".into(),
        });
    }
    let (_, kopf) = super::finde(vault, brett)?;
    let thema_id = tabelle.thema.to_string();
    let thema = protokoll::pruefe_thema(vault, kopf.cortex.as_deref(), &thema_id)
        .is_ok()
        .then_some(thema_id);
    let mut ids = Vec::with_capacity(zeilen.len());
    let mut sitzen = Vec::new();
    for zeile in &zeilen {
        let st = match zeile.status {
            TutorUrteil::KannEr => VorwissenStand::Sitzt,
            TutorUrteil::Nachfragen => VorwissenStand::Unsicher,
            TutorUrteil::WeissErNicht => VorwissenStand::Neu,
        };
        let mut e = json!({
            "zettelart": "vorwissen",
            "text": zeile.titel,
            "stand": st,
            "hinweis": zeile.grund,
        });
        if let Some(t) = &thema {
            e["thema"] = json!(t);
        }
        let (id, _) = anlegen_mit(vault, brett, &e, FELDER_KERN, jetzt)?;
        if st == VorwissenStand::Sitzt {
            sitzen.push(id.clone());
        }
        ids.push(id);
    }
    for id in &sitzen {
        abhaken(
            vault,
            brett,
            &json!({"eintrag": id, "uebersprungen": true}),
            jetzt,
        )?;
    }
    // Even if every entry already sits, keep the slip open for „Stimmt das so?“.
    if stand(vault, brett)?.is_some_and(|s| !s.offen) {
        zeigen(vault, brett, true, None, jetzt)?;
    }
    Ok(ids)
}

/// Skips the prior-knowledge check on `brett` (0.8, I3): closes the slip and logs `wb_einstieg`
/// with `uebersprungen: true` (plus `plan` when a lesson runs).
pub fn vorwissen_ueberspringen(
    vault: &Vault,
    brett: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<()> {
    zeigen(vault, brett, false, None, jetzt)?;
    let mut ev = json!({"art": "wb_einstieg", "brett": brett, "uebersprungen": true});
    if let Some(p) = super::plan::laufender_plan(vault, brett)? {
        ev["plan"] = p.into();
    }
    protokoll::schreibe(vault, ev.as_object().cloned().unwrap_or_default(), jetzt)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::super::{anhaengen, anlegen as brett_anlegen};
    use super::*;

    fn jetzt() -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339("2026-11-24T10:00:00+01:00").unwrap()
    }

    fn brett() -> (tempfile::TempDir, Vault, String, String) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let brett = brett_anlegen(&v, "Linsen", None, None, None).unwrap().id;
        let kachel = Id::new().to_string();
        anhaengen(
            &v,
            &brett,
            json!({"art": "brett_lege", "wer": "tutor", "element":
                {"art": "text", "id": kachel, "x": 0, "y": 0, "text": "1/b = 1/f - 1/g"}})
            .as_object()
            .unwrap()
            .clone(),
            jetzt(),
        )
        .unwrap();
        (dir, v, brett, kachel)
    }

    #[test]
    fn prior_knowledge_circles_go_round_on_a_tap_and_the_slip_goes_in_when_all_are_ticked() {
        let (_d, v, b, _) = brett();
        assert_eq!(stand(&v, &b).unwrap(), None);
        let mut ids = Vec::new();
        for (t, st) in [("Brechungsgesetz", "sitzt"), ("Brennweite", "unsicher")] {
            let (id, nr) = anlegen(
                &v,
                &b,
                &json!({"zettelart": "vorwissen", "text": t, "stand": st}),
                jetzt(),
            )
            .unwrap();
            assert_eq!(nr, None);
            ids.push(id);
        }
        let s = stand(&v, &b).unwrap().unwrap();
        assert_eq!(s.zettelart, ZettelArt::Vorwissen);
        assert!(s.offen);
        assert_eq!(s.eintraege[1].stand, Some(VorwissenStand::Unsicher));

        tippen(&v, &b, &ids[1], jetzt()).unwrap();
        let s = stand(&v, &b).unwrap().unwrap();
        assert_eq!(s.eintraege[1].stand, Some(VorwissenStand::Neu));

        abhaken(
            &v,
            &b,
            &json!({"eintrag": ids[0], "uebersprungen": true}),
            jetzt(),
        )
        .unwrap();
        assert!(stand(&v, &b).unwrap().unwrap().offen);
        abhaken(&v, &b, &json!({"eintrag": ids[1]}), jetzt()).unwrap();
        let s = stand(&v, &b).unwrap().unwrap();
        assert!(s.fertig() && !s.offen);
        // Not a question: nothing says `geklaert`.
        let zeilen = protokoll::lesen(&v, Some(&b)).unwrap();
        assert!(zeilen.iter().all(|z| z.get("geklaert").is_none()));
    }

    #[test]
    fn questions_are_numbered_cleared_and_a_new_slip_starts_after_all_are_done() {
        let (_d, v, b, kachel) = brett();
        // „hä?“: out, empty, before he says the first question.
        zeigen(&v, &b, true, Some(ZettelArt::Frage), jetzt()).unwrap();
        let s = stand(&v, &b).unwrap().unwrap();
        assert!(s.offen && s.eintraege.is_empty());

        let mut ids = Vec::new();
        for (i, t) in ["Warum das Minus?", "Was, wenn g < f?", "Und bei f < 0?"]
            .iter()
            .enumerate()
        {
            let (id, nr) =
                anlegen(&v, &b, &json!({"zettelart": "frage", "text": t}), jetzt()).unwrap();
            assert_eq!(nr, Some(i as u32 + 1));
            ids.push(id);
        }
        let s = stand(&v, &b).unwrap().unwrap();
        assert_eq!(s.eintraege.len(), 3);
        aendern(
            &v,
            &b,
            &json!({"eintrag": ids[0], "kachel": kachel}),
            jetzt(),
        )
        .unwrap();
        tippen(&v, &b, &ids[0], jetzt()).unwrap();
        abhaken(&v, &b, &json!({"eintrag": ids[1]}), jetzt()).unwrap();
        abhaken(
            &v,
            &b,
            &json!({"eintrag": ids[2], "uebersprungen": true}),
            jetzt(),
        )
        .unwrap();
        let s = stand(&v, &b).unwrap().unwrap();
        assert_eq!(s.eintraege[0].kachel.as_deref(), Some(kachel.as_str()));
        assert!(s.fertig() && !s.offen);
        let geklaert: Vec<_> = protokoll::lesen(&v, Some(&b))
            .unwrap()
            .into_iter()
            .filter(|z| z["art"] == "wb_zettel_abgehakt")
            .map(|z| z["geklaert"].clone())
            .collect();
        assert_eq!(geklaert, [json!(true), json!(true), json!(false)]);
        let angelegt = protokoll::lesen(&v, Some(&b)).unwrap();
        assert!(angelegt
            .iter()
            .filter(|z| z["art"] == "wb_zettel_angelegt")
            .all(|z| z["gute_frage"] == true && z["geklaert"] == false));

        // The next „hä?“ is a fresh slip, numbered from 1 again.
        let (_, nr) = anlegen(
            &v,
            &b,
            &json!({"zettelart": "frage", "text": "Noch eine"}),
            jetzt(),
        )
        .unwrap();
        assert_eq!(nr, Some(1));
        let s = stand(&v, &b).unwrap().unwrap();
        assert_eq!(s.eintraege.len(), 1);
        assert!(s.offen);
        zeigen(&v, &b, false, None, jetzt()).unwrap();
        assert!(!stand(&v, &b).unwrap().unwrap().offen);
    }

    #[test]
    fn answer_tiles_keep_their_number_across_slips_and_a_second_tick_writes_nothing() {
        let (_d, v, b, kachel) = brett();
        assert_eq!(antworten(&v, &b).unwrap(), []);
        let frage = |t: &str| {
            anlegen(&v, &b, &json!({"zettelart": "frage", "text": t}), jetzt())
                .unwrap()
                .0
        };
        let (a, ohne) = (frage("Warum das Minus?"), frage("Was, wenn g < f?"));
        aendern(&v, &b, &json!({"eintrag": a, "kachel": kachel}), jetzt()).unwrap();
        abhaken(&v, &b, &json!({"eintrag": a}), jetzt()).unwrap();
        abhaken(&v, &b, &json!({"eintrag": a}), jetzt()).unwrap();
        tippen(&v, &b, &a, jetzt()).unwrap();
        let zeilen = protokoll::lesen(&v, Some(&b)).unwrap();
        let haken = zeilen.iter().filter(|z| z["art"] == "wb_zettel_abgehakt");
        assert_eq!(haken.count(), 1);

        // The slip is done and a new one starts: the old tile still carries its number.
        let zweite = Id::new().to_string();
        abhaken(&v, &b, &json!({"eintrag": ohne, "kachel": zweite}), jetzt()).unwrap();
        frage("Und bei f < 0?");
        let nr = |k: &str, n, t: &str| ZettelAntwort {
            kachel: k.into(),
            nummer: n,
            text: t.into(),
        };
        assert_eq!(
            antworten(&v, &b).unwrap(),
            [
                nr(&kachel, 1, "Warum das Minus?"),
                nr(&zweite, 2, "Was, wenn g < f?")
            ]
        );
    }

    #[test]
    fn the_core_refuses_what_the_format_refuses() {
        let (_d, v, b, _) = brett();
        let e = anlegen(&v, &b, &json!({"zettelart": "notiz", "text": "x"}), jetzt()).unwrap_err();
        assert!(e.to_string().contains("zettelart"), "{e}");
        let e = abhaken(&v, &b, &json!({"eintrag": Id::new().to_string()}), jetzt()).unwrap_err();
        assert!(e.to_string().contains("nie angelegt"), "{e}");
        let e = anlegen(&v, &b, &json!({"zettelart": "frage"}), jetzt()).unwrap_err();
        assert!(e.to_string().contains("text"), "{e}");
    }

    #[test]
    fn prior_knowledge_from_table_sets_circles_keeps_slip_open_and_can_be_skipped() {
        use crate::gehirn::tabelle::{TutorTabelle, TutorUrteil, TutorZeile};

        let (_d, v, b, _) = brett();
        let thema = Id::new();
        let leer = TutorTabelle {
            thema,
            thema_titel: Some("Linsen".into()),
            zeilen: vec![],
            gesamt_knoten: 0,
            anfang_allein: 0,
            anfang_gesamt: 0,
            anfang_text: "Anfang allein 0 von 0".into(),
            was_wirkt: None,
            hakte: None,
            wirkt_kacheln: None,
            holen: None,
            ursache: None,
        };
        // Without a title there is nothing to show (with one, see `plan::tests`, N1).
        let ohne_titel = TutorTabelle {
            thema_titel: None,
            ..leer.clone()
        };
        assert!(vorwissen_aus_tabelle(&v, &b, &ohne_titel, jetzt())
            .unwrap()
            .is_empty());
        assert_eq!(stand(&v, &b).unwrap(), None);

        let tab = TutorTabelle {
            zeilen: vec![
                TutorZeile {
                    knoten: Id::new(),
                    titel: "Brechungsgesetz".into(),
                    status: TutorUrteil::KannEr,
                    voraussetzung: true,
                    grund: "sitzt (3 Belege)".into(),
                },
                TutorZeile {
                    knoten: Id::new(),
                    titel: "Brennweite".into(),
                    status: TutorUrteil::Nachfragen,
                    voraussetzung: true,
                    grund: "zuletzt vor 21 Tagen".into(),
                },
                TutorZeile {
                    knoten: Id::new(),
                    titel: "Linsengleichung".into(),
                    status: TutorUrteil::WeissErNicht,
                    voraussetzung: false,
                    grund: "noch kein Beleg".into(),
                },
            ],
            gesamt_knoten: 3,
            ..leer
        };
        let ids = vorwissen_aus_tabelle(&v, &b, &tab, jetzt()).unwrap();
        assert_eq!(ids.len(), 3);
        let s = stand(&v, &b).unwrap().unwrap();
        assert_eq!(s.zettelart, ZettelArt::Vorwissen);
        assert!(s.offen);
        assert_eq!(s.eintraege[0].stand, Some(VorwissenStand::Sitzt));
        assert!(s.eintraege[0].abgehakt);
        assert_eq!(s.eintraege[1].stand, Some(VorwissenStand::Unsicher));
        assert!(!s.eintraege[1].abgehakt);
        assert_eq!(s.eintraege[2].stand, Some(VorwissenStand::Neu));
        assert!(!s.eintraege[2].abgehakt);
        // The reason from the table goes along as `hinweis`, ticked off or not.
        let gruende: Vec<_> = s.eintraege.iter().map(|e| e.hinweis.as_deref()).collect();
        assert_eq!(
            gruende,
            [
                Some("sitzt (3 Belege)"),
                Some("zuletzt vor 21 Tagen"),
                Some("noch kein Beleg")
            ]
        );

        // Tapping a ticked `sitzt` circle turns it to `unsicher` and unticks it.
        tippen(&v, &b, &ids[0], jetzt()).unwrap();
        let s = stand(&v, &b).unwrap().unwrap();
        assert_eq!(s.eintraege[0].stand, Some(VorwissenStand::Unsicher));
        assert!(!s.eintraege[0].abgehakt);

        // An unticked entry can be ticked off again (with his sentence in `hinweis`).
        abhaken(
            &v,
            &b,
            &json!({"eintrag": ids[0], "text": "von dir: „n1 sin α = n2 sin β“"}),
            jetzt(),
        )
        .unwrap();
        let s = stand(&v, &b).unwrap().unwrap();
        assert!(s.eintraege[0].abgehakt);
        assert_eq!(
            s.eintraege[0].hinweis.as_deref(),
            Some("von dir: „n1 sin α = n2 sin β“")
        );

        // Ticking off with his sentence stores it in `hinweis`.
        abhaken(
            &v,
            &b,
            &json!({"eintrag": ids[1], "text": "von dir: „wo parallele Strahlen sich treffen“"}),
            jetzt(),
        )
        .unwrap();
        let s = stand(&v, &b).unwrap().unwrap();
        assert_eq!(
            s.eintraege[1].hinweis.as_deref(),
            Some("von dir: „wo parallele Strahlen sich treffen“")
        );

        // Context line names the open slip, entries, and `hinweis` for the tutor (API and Abo).
        let ctx = kontext_zeile(&v, &b).unwrap().unwrap();
        assert!(
            ctx.contains("Vorwissen")
                && ctx.contains("Brennweite")
                && ctx.contains("wo parallele Strahlen sich treffen"),
            "{ctx}"
        );

        // Skipping closes the slip and writes `wb_einstieg` with `uebersprungen: true`.
        vorwissen_ueberspringen(&v, &b, jetzt()).unwrap();
        assert!(!stand(&v, &b).unwrap().unwrap().offen);
        assert!(kontext_zeile(&v, &b).unwrap().is_none());
        let log = protokoll::lesen(&v, Some(&b)).unwrap();
        let einstieg = log
            .iter()
            .rev()
            .find(|z| z["art"] == "wb_einstieg")
            .unwrap();
        assert_eq!(einstieg["uebersprungen"], true);
    }

    #[test]
    fn prior_knowledge_slip_stays_open_when_all_sit_and_reopens_when_unticked() {
        use crate::gehirn::tabelle::{TutorTabelle, TutorUrteil, TutorZeile};

        let (_d, v, b, _) = brett();
        let tab = TutorTabelle {
            thema: Id::new(),
            thema_titel: Some("Optik".into()),
            zeilen: vec![TutorZeile {
                knoten: Id::new(),
                titel: "Brechungsgesetz".into(),
                status: TutorUrteil::KannEr,
                voraussetzung: false,
                grund: "sitzt (3 Belege)".into(),
            }],
            gesamt_knoten: 1,
            anfang_allein: 1,
            anfang_gesamt: 1,
            anfang_text: "Anfang allein 1 von 1".into(),
            was_wirkt: None,
            hakte: None,
            wirkt_kacheln: None,
            holen: None,
            ursache: None,
        };
        let ids = vorwissen_aus_tabelle(&v, &b, &tab, jetzt()).unwrap();
        let s = stand(&v, &b).unwrap().unwrap();
        assert!(s.offen);
        assert!(s.eintraege[0].abgehakt);

        // Closing and then setting stand to `unsicher` reopens the slip.
        zeigen(&v, &b, false, None, jetzt()).unwrap();
        assert!(!stand(&v, &b).unwrap().unwrap().offen);
        aendern(
            &v,
            &b,
            &json!({"eintrag": ids[0], "stand": "unsicher"}),
            jetzt(),
        )
        .unwrap();
        let s = stand(&v, &b).unwrap().unwrap();
        assert!(s.offen);
        assert!(!s.eintraege[0].abgehakt);

        // Tapping `unsicher -> neu -> sitzt` ticks the entry off again and closes the slip.
        tippen(&v, &b, &ids[0], jetzt()).unwrap();
        let s = stand(&v, &b).unwrap().unwrap();
        assert_eq!(s.eintraege[0].stand, Some(VorwissenStand::Neu));
        assert!(!s.eintraege[0].abgehakt && s.offen);

        tippen(&v, &b, &ids[0], jetzt()).unwrap();
        let s = stand(&v, &b).unwrap().unwrap();
        assert_eq!(s.eintraege[0].stand, Some(VorwissenStand::Sitzt));
        assert!(s.eintraege[0].abgehakt && s.fertig() && !s.offen);
    }

    #[test]
    fn an_entry_of_an_earlier_slip_is_ticked_off_only_once() {
        let (_d, v, b, _) = brett();
        let (frage, _) = anlegen(
            &v,
            &b,
            &json!({"zettelart": "frage", "text": "Warum ein Minus?"}),
            jetzt(),
        )
        .unwrap();
        abhaken(&v, &b, &json!({"eintrag": frage}), jetzt()).unwrap();
        // A new slip starts; the old question is no longer on the current one.
        anlegen(
            &v,
            &b,
            &json!({"zettelart": "vorwissen", "text": "Brennweite", "stand": "neu"}),
            jetzt(),
        )
        .unwrap();
        abhaken(
            &v,
            &b,
            &json!({"eintrag": frage, "uebersprungen": true}),
            jetzt(),
        )
        .unwrap();
        let n = protokoll::lesen(&v, Some(&b))
            .unwrap()
            .iter()
            .filter(|z| {
                z.get("art") == Some(&json!("wb_zettel_abgehakt"))
                    && z.get("eintrag") == Some(&json!(frage))
            })
            .count();
        assert_eq!(n, 1);
    }

    #[test]
    fn confusion_phrases_trigger_the_question_slip_and_ordinary_questions_do_not() {
        for ja in [
            "hä?",
            "Hä???",
            "häh",
            "Hä, warum steht da ein Minus?",
            "verstehe ich nicht",
            "Das versteh ich nicht.",
            "Ich verstehe das nicht!",
            "Ich verstehe nicht, warum b negativ ist",
            "Das habe ich nicht verstanden",
            "Kapier ich nicht",
            "Ich bin verwirrt",
        ] {
            assert!(ist_verwirrt(ja), "should trigger: {ja:?}");
        }
        for nein in [
            "Warum steht da ein Minus?",
            "Wie hätte man das gerechnet?",
            "Noch nicht",
            "Das waren alle",
            "Weiter",
            "",
        ] {
            assert!(!ist_verwirrt(nein), "should not trigger: {nein:?}");
        }
    }

    #[test]
    fn confusion_opens_one_question_slip_only() {
        let (_d, v, b, _) = brett();
        assert!(!bei_verwirrung_oeffnen(&v, &b, "Was ist f?", jetzt()).unwrap());
        assert!(bei_verwirrung_oeffnen(&v, &b, "Hä?", jetzt()).unwrap());
        assert!(offene_fragen(&v, &b).unwrap());
        assert!(!bei_verwirrung_oeffnen(&v, &b, "verstehe ich nicht", jetzt()).unwrap());
    }

    #[test]
    fn running_lesson_or_exercise_does_not_auto_open_slip_on_plain_confusion() {
        for ablauf in ["lektion", "uebung"] {
            let (_d, v, b, _) = brett();
            let plan_id = Id::new().to_string();
            protokoll::schreibe(
                &v,
                json!({
                    "art": "wb_plan",
                    "brett": b,
                    "plan": plan_id,
                    "ablauf": ablauf,
                    "thema": "neu",
                    "schritte": [{"titel": "Linsen"}]
                })
                .as_object()
                .unwrap()
                .clone(),
                jetzt(),
            )
            .unwrap();

            for satz in [
                "Verstehe ich nicht",
                "Versteh ich nicht",
                "Das verstehe ich nicht.",
                "Hä?",
                "Kapier ich nicht",
            ] {
                assert!(
                    !bei_verwirrung_oeffnen(&v, &b, satz, jetzt()).unwrap(),
                    "{ablauf}: should not auto-open for {satz:?}"
                );
                assert!(!offene_fragen(&v, &b).unwrap());
                assert_eq!(kontext_zeile(&v, &b).unwrap(), None);
            }
            if ablauf == "lektion" {
                assert!(super::super::plan::zwischenfrage_moeglich(&v, &b).unwrap());
            }

            // Explicit multi-question wish still opens the question slip.
            assert!(
                bei_verwirrung_oeffnen(&v, &b, "Ich habe mehrere Fragen dazu", jetzt()).unwrap()
            );
            assert!(offene_fragen(&v, &b).unwrap());
        }
    }

    #[test]
    fn open_question_slip_builds_context_and_inherits_topic_on_tick_off() {
        let (_d, v, b, kachel) = brett();
        assert!(!offene_fragen(&v, &b).unwrap());
        assert_eq!(kontext_zeile(&v, &b).unwrap(), None);

        zeigen(&v, &b, true, Some(ZettelArt::Frage), jetzt()).unwrap();
        assert!(offene_fragen(&v, &b).unwrap());
        let leer = kontext_zeile(&v, &b).unwrap().unwrap();
        assert!(leer.contains("Offener Fragen-Zettel") && leer.contains("leer"));

        // Inherit topic from running plan when tutor omits `thema`.
        let plan_id = Id::new().to_string();
        protokoll::schreibe(
            &v,
            json!({
                "art": "wb_plan",
                "brett": b,
                "plan": plan_id,
                "ablauf": "lektion",
                "thema": "neu",
                "schritte": [{"titel": "Linsen"}]
            })
            .as_object()
            .unwrap()
            .clone(),
            jetzt(),
        )
        .unwrap();

        let (id1, nr1) = anlegen(
            &v,
            &b,
            &json!({"zettelart": "frage", "text": "Warum ein Minus?"}),
            jetzt(),
        )
        .unwrap();
        assert_eq!(nr1, Some(1));
        aendern(&v, &b, &json!({"eintrag": id1, "kachel": kachel}), jetzt()).unwrap();
        let mit_frage = kontext_zeile(&v, &b).unwrap().unwrap();
        assert!(
            mit_frage.contains(&id1) && mit_frage.contains("#1") && mit_frage.contains(&kachel)
        );

        abhaken(&v, &b, &json!({"eintrag": id1}), jetzt()).unwrap();
        assert!(!offene_fragen(&v, &b).unwrap());
        assert_eq!(kontext_zeile(&v, &b).unwrap(), None);

        // Both creation and tick-off carry `thema: "neu"`, `gute_frage: true`, and `geklaert`.
        let zeilen = protokoll::lesen(&v, Some(&b)).unwrap();
        let angelegt = zeilen
            .iter()
            .find(|z| z["art"] == "wb_zettel_angelegt" && z["eintrag"] == id1)
            .unwrap();
        assert_eq!(angelegt["thema"], "neu");
        assert_eq!(angelegt["gute_frage"], true);
        assert_eq!(angelegt["geklaert"], false);
        let abgehakt = zeilen
            .iter()
            .find(|z| z["art"] == "wb_zettel_abgehakt" && z["eintrag"] == id1)
            .unwrap();
        assert_eq!(abgehakt["thema"], "neu");
        assert_eq!(abgehakt["geklaert"], true);
    }

    /// #2359: concurrent `abhaken` calls (e.g. tap + tutor tool) are serialized under
    /// `protokoll::sperre` so only a single `wb_zettel_abgehakt` event is logged.
    #[test]
    fn concurrent_abhaken_logs_only_once() {
        use std::sync::{Arc, Barrier};

        let (_d, v, b, _) = brett();
        let (id, _) = anlegen(
            &v,
            &b,
            &json!({"zettelart": "frage", "text": "Warum?"}),
            jetzt(),
        )
        .unwrap();
        let wurzel = v.root().to_path_buf();
        let bar = Arc::new(Barrier::new(2));
        let mut handles = Vec::new();
        for _ in 0..2 {
            let pfad = wurzel.clone();
            let br = b.clone();
            let eid = id.clone();
            let b_ref = Arc::clone(&bar);
            handles.push(std::thread::spawn(move || {
                let vault = Vault::open(&pfad).unwrap();
                b_ref.wait();
                abhaken(&vault, &br, &json!({"eintrag": eid}), jetzt()).unwrap();
            }));
        }
        for h in handles {
            h.join().unwrap();
        }
        let n = protokoll::lesen(&v, Some(&b))
            .unwrap()
            .into_iter()
            .filter(|z| z["art"] == "wb_zettel_abgehakt" && z["eintrag"] == id)
            .count();
        assert_eq!(n, 1, "concurrent abhaken must write exactly one event");
    }
}
