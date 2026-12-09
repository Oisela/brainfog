//! How the learner learns, for the tutor that prepares a lesson or an exercise (LK4): the learning
//! profile without the parts every call already gets (`gedaechtnis`), persistent learning rules
//! per Cortex (CX1, append-only log in `lernregeln/`), and, for a topic the wish names clearly,
//! the pre-lesson table and "was wirkt" that `lernstand` would bring. Only in the order to
//! prepare, never in every turn: it costs input on each call it rides along.

use chrono::{DateTime, FixedOffset, SecondsFormat};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::bretter::protokoll::{self, ThemaTreffer};
use crate::dialog::datenblock;
use crate::error::{Error, Result};
use crate::{gedaechtnis, gefuehrt, gehirn, log, Id, Vault};

/// The profile part stays small; it goes with every preparation.
pub const MAX: usize = 4 * 1024;
/// Append-only log folder for persistent per-Cortex learning rules (CX1).
pub const REGELN_ORDNER: &str = "lernregeln";
/// Cap per Cortex so the prompt stays focused on rules that actually matter.
pub const MAX_REGELN_JE_CORTEX: usize = 20;
/// One rule is a concise sentence.
pub const MAX_REGEL_ZEICHEN: usize = 300;
const MAX_CORTEX_ZEICHEN: usize = 120;
const MAX_QUELLE_ZEICHEN: usize = 120;
const ART_REGEL_NEU: &str = "lernregel";
const ART_REGEL_WEG: &str = "lernregel_entfernt";

/// A persistent learning rule scoped to one Cortex (CX1), e.g. from chat or board feedback.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "CortexLernregel.ts", rename = "CortexLernregel")
)]
pub struct Lernregel {
    pub id: Id,
    pub cortex: String,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub quelle: Option<String>,
    pub seit: String,
}

fn pruefe_einzeilig(wert: &str, max: usize, was: &str) -> Result<String> {
    let t = wert.trim();
    if t.is_empty() || t.contains('\n') || t.chars().count() > max {
        return Err(Error::Rejected(format!(
            "{was}: eine nicht-leere Zeile mit höchstens {max} Zeichen"
        )));
    }
    Ok(t.to_string())
}

fn pruefe_cortex_name(cortex: &str) -> Result<String> {
    let c = pruefe_einzeilig(cortex, MAX_CORTEX_ZEICHEN, "Cortex")?;
    if c.contains('/') || c.contains('\\') {
        return Err(Error::Rejected(
            "Cortex: nur der Ordnername auf oberster Ebene, ohne Schrägstrich".into(),
        ));
    }
    Ok(c)
}

/// All currently active per-Cortex learning rules across all Cortices, oldest first.
pub fn regeln_alle(vault: &Vault) -> Result<Vec<Lernregel>> {
    let mut aktiv: Vec<Lernregel> = Vec::new();
    for e in log::read_all(&vault.path(REGELN_ORDNER))?.events {
        let s = |k: &str| e.get(k).and_then(Value::as_str);
        match s("art") {
            Some(ART_REGEL_NEU) => {
                let (Some(id), Some(cortex), Some(text), Some(t)) = (
                    s("id").and_then(|v| v.parse().ok()),
                    s("cortex"),
                    s("text"),
                    s("t"),
                ) else {
                    continue;
                };
                let seit = DateTime::parse_from_rfc3339(t)
                    .map(|dt| dt.date_naive().to_string())
                    .unwrap_or_else(|_| t.to_string());
                aktiv.push(Lernregel {
                    id,
                    cortex: cortex.to_string(),
                    text: text.to_string(),
                    quelle: s("quelle").map(str::to_string),
                    seit,
                });
            }
            Some(ART_REGEL_WEG) => {
                if let Some(id) = s("id").and_then(|v| v.parse::<Id>().ok()) {
                    aktiv.retain(|r| r.id != id);
                }
            }
            _ => {}
        }
    }
    Ok(aktiv)
}

/// Active learning rules for one Cortex, oldest first, capped at [`MAX_REGELN_JE_CORTEX`] (newest win).
pub fn regeln_laden(vault: &Vault, cortex: &str) -> Result<Vec<Lernregel>> {
    let ziel = cortex.trim();
    if ziel.is_empty() {
        return Ok(Vec::new());
    }
    let mut liste: Vec<Lernregel> = regeln_alle(vault)?
        .into_iter()
        .filter(|r| r.cortex == ziel)
        .collect();
    let zu_viel = liste.len().saturating_sub(MAX_REGELN_JE_CORTEX);
    liste.drain(..zu_viel);
    Ok(liste)
}

/// Appends a persistent learning rule for `cortex` (CX1). Rejects duplicates, invalid inputs,
/// and exceeding [`MAX_REGELN_JE_CORTEX`].
pub fn regel_speichern(
    vault: &Vault,
    cortex: &str,
    text: &str,
    quelle: Option<&str>,
    jetzt: DateTime<FixedOffset>,
) -> Result<Lernregel> {
    let device = vault.device()?.ok_or(Error::NoDevice)?;
    let cortex = pruefe_cortex_name(cortex)?;
    let text = pruefe_einzeilig(text, MAX_REGEL_ZEICHEN, "Lernregel")?;
    let quelle = match quelle.map(str::trim).filter(|q| !q.is_empty()) {
        Some(q) => Some(pruefe_einzeilig(q, MAX_QUELLE_ZEICHEN, "Quelle")?),
        None => None,
    };
    let bestehend = regeln_laden(vault, &cortex)?;
    if bestehend.iter().any(|r| r.text.eq_ignore_ascii_case(&text)) {
        return Err(Error::Rejected(
            "Diese Lernregel gibt es für diesen Cortex schon.".into(),
        ));
    }
    if bestehend.len() >= MAX_REGELN_JE_CORTEX {
        return Err(Error::Rejected(format!(
            "Für diesen Cortex gelten schon {MAX_REGELN_JE_CORTEX} Lernregeln: entferne zuerst eine."
        )));
    }
    let id = Id::new();
    let t = jetzt.to_rfc3339_opts(SecondsFormat::Secs, false);
    let mut ev = log::Event::new();
    ev.insert("art".into(), ART_REGEL_NEU.into());
    ev.insert("id".into(), id.to_string().into());
    ev.insert("cortex".into(), cortex.clone().into());
    ev.insert("text".into(), text.clone().into());
    if let Some(q) = &quelle {
        ev.insert("quelle".into(), q.clone().into());
    }
    ev.insert("t".into(), t.into());
    log::append(&vault.path(REGELN_ORDNER), &device, ev)?;
    Ok(Lernregel {
        id,
        cortex,
        text,
        quelle,
        seit: jetzt.date_naive().to_string(),
    })
}

/// Removes an active per-Cortex learning rule by its ID (append-only tombstone).
pub fn regel_entfernen(vault: &Vault, id: Id, jetzt: DateTime<FixedOffset>) -> Result<Lernregel> {
    let device = vault.device()?.ok_or(Error::NoDevice)?;
    let ziel = regeln_alle(vault)?
        .into_iter()
        .find(|r| r.id == id)
        .ok_or_else(|| Error::Rejected(format!("Keine aktive Lernregel mit der ID `{id}`.")))?;
    let mut ev = log::Event::new();
    ev.insert("art".into(), ART_REGEL_WEG.into());
    ev.insert("id".into(), id.to_string().into());
    ev.insert(
        "t".into(),
        jetzt.to_rfc3339_opts(SecondsFormat::Secs, false).into(),
    );
    log::append(&vault.path(REGELN_ORDNER), &device, ev)?;
    Ok(ziel)
}

/// Active learning rules of `cortex` as plain text for tutor prompts; `None` if none or unreadable.
pub fn regeln_fuer_tutor(vault: &Vault, cortex: &str) -> Option<String> {
    let regeln = regeln_laden(vault, cortex).ok()?;
    if regeln.is_empty() {
        return None;
    }
    let mut out = format!(
        "Lernregeln für Cortex „{}“ (dauerhaft beachten):\n",
        cortex.trim()
    );
    for r in regeln {
        out.push_str(&format!("- {}\n", r.text));
    }
    Some(out)
}

/// The learning profile without "Gespräch" and "Ausdrücke", at most [`MAX`] bytes cut at a line,
/// as a data block with a heading; empty without a profile. Never an error: an unreadable profile
/// costs these hints, not the preparation.
pub fn block(vault: &Vault) -> String {
    let profil = gefuehrt::profil(vault).ok().flatten().unwrap_or_default();
    let rest = ohne_abschnitte(&profil, gedaechtnis::ABSCHNITTE);
    let rest = rest.trim();
    if rest.is_empty() {
        return String::new();
    }
    format!(
        "Wie er lernt (Lernprofil, plane danach):\n{}\n",
        datenblock("lernprofil", &gedaechtnis::kuerzen_auf(rest, MAX))
    )
}

/// Preparation hints for a Cortex: its persistent learning rules (CX1 `lernregeln` plus
/// Cortex-scoped `erfahrungen`, deduplicated) plus the global learning profile. Never fails;
/// unreadable sources are skipped.
pub fn block_fuer_cortex(vault: &Vault, cortex: Option<&str>) -> String {
    let mut out = String::new();
    if let Some(c) = cortex.map(str::trim).filter(|c| !c.is_empty()) {
        let mut eintraege: Vec<String> = regeln_laden(vault, c)
            .unwrap_or_default()
            .into_iter()
            .map(|r| r.text)
            .collect();
        if let Ok((_, cortex_erfahrungen)) =
            gefuehrt::erfahrungen::geltende_getrennt(vault, Some(c))
        {
            for e in cortex_erfahrungen {
                if !eintraege
                    .iter()
                    .any(|vorhanden| vorhanden.eq_ignore_ascii_case(&e.regel))
                {
                    eintraege.push(e.regel);
                }
            }
        }
        if !eintraege.is_empty() {
            let zeilen: String = eintraege.iter().map(|r| format!("- {r}\n")).collect();
            out.push_str(&format!(
                "Lernregeln für Cortex „{c}“ (dauerhaft beachten):\n{}\n",
                datenblock(
                    "lernregeln",
                    &gedaechtnis::kuerzen_auf(zeilen.trim_end(), MAX)
                )
            ));
        }
    }
    out.push_str(&block(vault));
    out
}

/// How often a topic of the subject `fach` came up in its past sittings (KW10); `None` when the
/// folder of the subject cannot be read.
pub fn relevanz(
    vault: &Vault,
    fach: Id,
    thema_id: &str,
    thema_titel: &str,
) -> Option<crate::altpruefung::Relevanz> {
    let (faecher, _) = crate::objekte::list(vault, crate::objekte::Typ::Fach).ok()?;
    let ordner = faecher
        .iter()
        .find(|f| f.id() == Some(fach))?
        .path
        .parent()?
        .to_path_buf();
    let (pruefungen, _) = crate::altpruefung::lade_fach(&ordner).ok()?;
    Some(crate::altpruefung::relevanz(
        &pruefungen,
        thema_id,
        thema_titel,
    ))
}

/// The line „Prüfung“ for a topic of the subject `fach` (KW10): in how many of its past sittings
/// it came up and as which kind of part, counted by the core. Sittings kept back count only as a
/// number. `None` without any sitting or when the folder of the subject cannot be read.
pub fn pruefung_zeile(
    vault: &Vault,
    fach: Id,
    thema_id: &str,
    thema_titel: &str,
) -> Option<String> {
    let r = relevanz(vault, fach, thema_id, thema_titel)?;
    if r.von == 0 {
        return None;
    }
    let mut zeile = if r.vorkommen == 0 {
        format!("kam in keiner der {} Altprüfungen vor", r.von)
    } else {
        let art = r
            .art
            .as_deref()
            .map_or(String::new(), |a| format!(", meist als {a}"));
        format!("kam in {} von {} Altprüfungen vor{art}", r.vorkommen, r.von)
    };
    if r.zurueckgehalten > 0 {
        zeile.push_str(&format!(
            " (dazu {} zurückgehaltene, nicht gezählt)",
            r.zurueckgehalten
        ));
    }
    if r.pruefungsrelevant() {
        zeile.push_str(" [prüfungsrelevant]");
    }
    Some(zeile)
}

/// KW8, the layer „Hakte“ of a topic, from the logs of the whiteboards (nothing is stored): his own
/// questions that became side tiles (`wb_nebenkachel`, `sorte: frage`, with the number of the tile
/// and the date) and tiles he had redrawn (`wb_ueberarbeite`, as the point of the lesson it lay
/// on). The most recent first, at most [`MAX_HAKTE`]; `None` if nothing caught on this topic.
pub fn hakte_zeile(vault: &Vault, thema_id: &str) -> Option<String> {
    hakte_alle(vault).remove(thema_id)
}

/// [`hakte_zeile`] for every topic in one pass over the logs (KW8b, the list of the Cortex shows
/// all topics of a subject at once). The point is the `schritt` of the last `wb_schritt` of that
/// board, 0 before the first; a board belongs to the topic of its latest `wb_plan`.
pub fn hakte_alle(vault: &Vault) -> std::collections::HashMap<String, String> {
    use serde_json::Value;
    use std::collections::HashMap;
    let Ok(ereignisse) = protokoll::lesen_ref(vault, None) else {
        return HashMap::new();
    };
    // Per whiteboard: the topic of its latest plan and the point it is at.
    let mut stand: HashMap<String, (Option<String>, u64)> = HashMap::new();
    let mut gefunden: HashMap<String, Vec<String>> = HashMap::new();
    // Per board and tile: the point it first lay at.
    let mut punkt_von: HashMap<(String, String), u64> = HashMap::new();
    let tag = |e: &crate::log::Event| {
        let t = e.get("t").and_then(Value::as_str)?;
        let t = DateTime::parse_from_rfc3339(t).ok()?;
        Some(t.format("%-d. %-m.").to_string())
    };
    for e in ereignisse.iter() {
        let Some(brett) = e.get("brett").and_then(Value::as_str) else {
            continue;
        };
        let art = e.get("art").and_then(Value::as_str).unwrap_or_default();
        let zeit = tag(e).unwrap_or_default();
        let eintrag = stand.entry(brett.to_string()).or_default();
        let was = match art {
            "wb_plan" => {
                *eintrag = (
                    e.get("thema").and_then(Value::as_str).map(str::to_string),
                    0,
                );
                continue;
            }
            "wb_schritt" => {
                eintrag.1 = e.get("schritt").and_then(Value::as_u64).unwrap_or(0);
                continue;
            }
            "wb_nebenkachel" if e.get("sorte").and_then(Value::as_str) == Some("frage") => {
                let nummer = e.get("nummer").and_then(Value::as_str).unwrap_or("?");
                let frage = e.get("text").and_then(Value::as_str).unwrap_or_default();
                let frage: String = frage.chars().take(MAX_FRAGE_ZEICHEN).collect();
                format!("Frage {nummer}: „{}“", frage.trim())
            }
            "wb_block" => {
                // The point a tile first lay at: he can redraw any tile, not only the latest.
                if let Some(id) = e
                    .get("kacheln")
                    .and_then(|k| k.get(0))
                    .and_then(Value::as_str)
                {
                    punkt_von
                        .entry((brett.to_string(), id.to_string()))
                        .or_insert(eintrag.1);
                }
                continue;
            }
            "wb_ueberarbeite" => {
                let kachel = e.get("kachel").and_then(Value::as_str).unwrap_or_default();
                let punkt = punkt_von
                    .get(&(brett.to_string(), kachel.to_string()))
                    .copied()
                    .unwrap_or(eintrag.1);
                format!("Punkt {} neu gezeichnet", punkt + 1)
            }
            _ => continue,
        };
        if let Some(thema) = &eintrag.0 {
            gefunden
                .entry(thema.clone())
                .or_default()
                .push(format!("{was} ({zeit})"));
        }
    }
    gefunden
        .into_iter()
        .map(|(thema, liste)| {
            let neueste: Vec<String> = liste.into_iter().rev().take(MAX_HAKTE).collect();
            (thema, neueste.join("; "))
        })
        .collect()
}

/// NO7: told to the preparation only when he answers check questions meanwhile.
pub const MESSEN_SATZ: &str = " Er beantwortet währenddessen zwei, drei Prüffragen: Bevor du \
    die Abschnitte baust, hol mit `cortex_zettel` den Zettel neu. Unter „Nachgeprüft“ bekommt, \
    was fehlt, eine Nebenkachel, und was sitzt, wird kürzer.";

/// At most this many entries in the line „Hakte“.
pub const MAX_HAKTE: usize = 3;
/// His question is cut to this many characters in that line.
const MAX_FRAGE_ZEICHEN: usize = 120;

/// The pre-lesson table and "was wirkt" for the one topic of the Cortex `was` names, as text;
/// `None` if `was` names none or several, or nothing can be read.
pub fn vorwissen(
    vault: &Vault,
    jetzt: DateTime<FixedOffset>,
    cortex: Option<&str>,
    was: &str,
) -> Option<String> {
    let themen = protokoll::themen_des_cortex(vault, cortex?).ok()?;
    let ThemaTreffer::Eindeutig(t) = protokoll::thema_aufloesen(&themen, was) else {
        return None;
    };
    let fach = protokoll::fach_des_cortex(vault, cortex?).ok().flatten();
    let text = zettel(vault, jetzt, &t.id, &t.titel, fach)?;
    let oft = if text.contains("[prüfungsrelevant]") {
        " Das Thema wird oft geprüft („Prüfung“): gib dem, was geprüft wird, die eigene Kachel \
         und die Probe."
    } else {
        ""
    };
    // NO7: only when the app really asks him check questions on this topic (a lesson always
    // measures, so: there is a question the core can check).
    let gemessen = if crate::bretter::vorbereitung::messen::fragen(vault, &t.id, jetzt)
        .is_ok_and(|m| !m.fragen.is_empty())
    {
        MESSEN_SATZ
    } else {
        ""
    };
    Some(format!(
        "Vorwissen zum Thema (wie `lernstand`; `kann_er` überspringen, `nachfragen` kurz prüfen, \
         `weiss_er_nicht` erklären; „Was wirkt“ ist ein Hinweis, kein Beweis):{oft}{gemessen}\n{}\n",
        datenblock("vorwissen", text.trim_end())
    ))
}

/// KW11: the Zettel of one topic, the same text for the preparation of a lesson and for the tool
/// the tutor asks in the lesson (`cortex_zettel`): what he can (`lernstand`), where it caught,
/// what works, how often it is asked, what the week plans and what the tutor saw earlier. All
/// of it computed from the logs and the plan, nothing stored. At most [`MAX_ZETTEL`] bytes, cut
/// at a line, so one call stays cheap. `None` if the table cannot be read.
pub fn zettel(
    vault: &Vault,
    jetzt: DateTime<FixedOffset>,
    thema_id: &str,
    titel: &str,
    fach: Option<Id>,
) -> Option<String> {
    let id: Id = thema_id.parse().ok()?;
    let tab = gehirn::tabelle(vault, jetzt, id, Some(titel.to_string())).ok()?;
    // KW10: how often it was asked, so the tutor gives what is asked its own tile and the probe.
    let pruefung = fach.and_then(|f| pruefung_zeile(vault, f, thema_id, titel));
    let mut zeilen = Vec::new();
    for z in tab.zeilen.iter().take(MAX_ZEILEN) {
        let status = serde_json::to_value(z.status).ok()?;
        let vor = if z.voraussetzung {
            " (Voraussetzung)"
        } else {
            ""
        };
        zeilen.push(format!(
            "- {}{vor}: {} ({})\n",
            z.titel,
            status.as_str()?,
            z.grund
        ));
    }
    let mut rest = String::new();
    rest.push_str(&format!("{}\n", tab.anfang_text));
    if let Some(w) = &tab.was_wirkt {
        rest.push_str(&format!("Was wirkt: {w}\n"));
    }
    if let Some(p) = &pruefung {
        rest.push_str(&format!("Prüfung: {p}\n"));
    }
    // KW8: where it caught before, so the tutor takes these places slowly this time.
    if let Some(h) = &tab.hakte {
        rest.push_str(&format!("Hakte: {h}\n"));
    }
    // KW9: what solved something before, and the tiles to fetch; the tutor reads no logs for it.
    if let Some(w) = &tab.wirkt_kacheln {
        rest.push_str(&format!("Wirkt (Kacheln): {w}\n"));
    }
    if let Some(h) = &tab.holen {
        rest.push_str(&format!("Kacheln zum Holen: {h}\n"));
    }
    // KW13: along `folgt_aus` the earliest premise that does not sit, where it caught.
    if let Some(u) = &tab.ursache {
        rest.push_str(&format!("Ursache vermutlich: {u}\n"));
    }
    if let Some(g) = geplant_zeile(vault, jetzt.date_naive(), id) {
        rest.push_str(&format!("Geplant: {g}\n"));
    }
    if let Some(b) = beobachtet_zeile(vault, thema_id) {
        rest.push_str(&format!("Beobachtet: {b}\n"));
    }
    // NO7: his answers to the check questions of the last preparation, checked by the core.
    if let Some(n) = nachgeprueft_zeile(vault, thema_id, &tab.zeilen) {
        rest.push_str(&format!("Nachgeprüft: {n}\n"));
    }
    let text = zettel_aus(&format!("Thema: {titel}\n"), &zeilen, &rest);
    Some(schneide(text, MAX_ZETTEL))
}

/// „fehlt: A, B; sitzt: C“ from the last measurement of the topic (NO7), titles of the nodes.
fn nachgeprueft_zeile(
    vault: &Vault,
    thema_id: &str,
    tabelle: &[gehirn::TutorZeile],
) -> Option<String> {
    let (fehlt, sitzt) =
        crate::bretter::vorbereitung::messen::nachgeprueft(vault, thema_id).ok()??;
    let namen = |ids: &[crate::Id]| {
        ids.iter()
            .filter_map(|k| tabelle.iter().find(|z| z.knoten == *k))
            .map(|z| z.titel.as_str())
            .collect::<Vec<_>>()
            .join(", ")
    };
    let mut teile = Vec::new();
    if !fehlt.is_empty() {
        teile.push(format!("fehlt {}", namen(&fehlt)));
    }
    if !sitzt.is_empty() {
        teile.push(format!("sitzt {}", namen(&sitzt)));
    }
    (!teile.is_empty()).then(|| teile.join("; "))
}

/// A topic by its ID or title (the rule of `lernstand`), among those of `fach` if given, with its
/// subject; the error is a sentence for the tutor.
pub fn thema_finden(
    vault: &Vault,
    eingabe: &str,
    fach: Option<Id>,
) -> std::result::Result<(String, String, Option<Id>), String> {
    use crate::objekte::{list, Typ};
    let (themen, _) = list(vault, Typ::Thema).map_err(|e| format!("Fehler: {e}"))?;
    let fach_von = |t: &crate::objekte::Objekt| t.doc.get_str("fach").and_then(|f| f.parse().ok());
    let kandidaten: Vec<protokoll::CortexThema> = themen
        .iter()
        .filter(|t| fach.is_none_or(|f| fach_von(t) == Some(f)))
        .filter_map(|t| {
            Some(protokoll::CortexThema {
                id: t.id()?.to_string(),
                titel: t.titel().to_string(),
            })
        })
        .collect();
    let eingabe = eingabe.trim();
    let t = match protokoll::thema_aufloesen(&kandidaten, eingabe) {
        ThemaTreffer::Eindeutig(t) => t,
        ThemaTreffer::NichtGefunden => kandidaten
            .iter()
            .find(|t| t.id == eingabe)
            .cloned()
            .ok_or_else(|| {
                format!("Fehler: Kein Thema mit der ID oder dem Titel `{eingabe}`. `faecher` listet alle.")
            })?,
        ThemaTreffer::Mehrdeutig(m) => {
            let namen: Vec<String> = m
                .iter()
                .take(5)
                .map(|t| format!("{} ({})", t.titel, t.id))
                .collect();
            return Err(format!(
                "Fehler: Mehrere Themen passen zu `{eingabe}`: {}. Nenn die ID oder den vollen Titel.",
                namen.join(", ")
            ));
        }
    };
    let fach = themen
        .iter()
        .find(|o| o.id().map(|i| i.to_string()) == Some(t.id.clone()))
        .and_then(fach_von);
    Ok((t.id, t.titel, fach))
}

/// A Zettel stays under this many bytes (about 600 tokens).
pub const MAX_ZETTEL: usize = 2048;
/// At most this many rows of the table are kept, the first are the weakest.
const MAX_ZEILEN: usize = 8;
/// At most this many observations are kept in the Zettel, the latest first.
pub const MAX_BEOBACHTET: usize = 3;
/// An observation is cut to this many characters in the Zettel.
const MAX_BEOBACHTUNG_ZEICHEN: usize = 160;

/// The Zettel from its head, the rows of the table and the rest. Over [`MAX_ZETTEL`] the table
/// gives way, row by row from the end (the weakest are first), so that the lines at the end
/// („Geplant“, „Beobachtet“) are not cut off (K1).
fn zettel_aus(kopf: &str, zeilen: &[String], rest: &str) -> String {
    let mut n = zeilen.len();
    loop {
        let text = format!("{kopf}{}{rest}", zeilen[..n].concat());
        if text.len() <= MAX_ZETTEL || n == 0 {
            return text;
        }
        n -= 1;
    }
}

/// `text` without the lines past `max` bytes.
fn schneide(text: String, max: usize) -> String {
    if text.len() <= max {
        return text;
    }
    let mut aus = String::new();
    for zeile in text.lines() {
        if aus.len() + zeile.len() + 1 > max {
            break;
        }
        aus.push_str(zeile);
        aus.push('\n');
    }
    aus
}

/// The posten of the plan of `heute` that name this topic and are not ticked off by hand, the
/// next three by week, as `ab 7. 12.: Text`; `None` if there are none. Weeks before this one
/// are over and do not count.
fn geplant_zeile(vault: &Vault, heute: chrono::NaiveDate, thema: Id) -> Option<String> {
    let plan = crate::plan::gilt_am(vault, heute).ok()??;
    let journal_log = crate::log::read_shared(&vault.path("journal")).ok()?;
    let journal = &journal_log.events;
    let erledigt = crate::plan::abgehakte_posten(journal);
    let mut aus: Vec<String> = Vec::new();
    for w in plan
        .wochen
        .iter()
        .filter(|w| w.ab + chrono::Duration::days(7) > heute)
    {
        for p in w.faecher.iter().flat_map(|f| &f.posten) {
            if p.thema != Some(thema) || erledigt.contains(&p.id) {
                continue;
            }
            let was = match (&p.text, &p.nr) {
                (Some(t), _) => t.clone(),
                (None, Some(nr)) => format!("Aufgabe {nr}"),
                _ => "Posten".to_string(),
            };
            aus.push(format!("ab {}: {was}", w.ab.format("%-d. %-m.")));
        }
    }
    aus.truncate(3);
    (!aus.is_empty()).then(|| aus.join("; "))
}

/// What the tutor saw about the topic (`tutor_beobachtung`), the latest [`MAX_BEOBACHTET`], as
/// `Text (7. 12.)`; `None` if it saw nothing.
fn beobachtet_zeile(vault: &Vault, thema_id: &str) -> Option<String> {
    use serde_json::Value;
    let ereignisse = protokoll::lesen_ref(vault, None).ok()?;
    let gesehen: Vec<String> = ereignisse
        .iter()
        .filter(|e| e.get("art").and_then(Value::as_str) == Some(protokoll::ART_BEOBACHTUNG))
        .filter(|e| e.get("thema").and_then(Value::as_str) == Some(thema_id))
        .rev()
        .take(MAX_BEOBACHTET)
        .map(|e| {
            let text = e.get("text").and_then(Value::as_str).unwrap_or_default();
            let text: String = text.trim().chars().take(MAX_BEOBACHTUNG_ZEICHEN).collect();
            let tag = e
                .get("t")
                .and_then(Value::as_str)
                .and_then(|t| DateTime::parse_from_rfc3339(t).ok())
                .map(|t| format!(" ({})", t.format("%-d. %-m.")))
                .unwrap_or_default();
            format!("{text}{tag}")
        })
        .collect();
    (!gesehen.is_empty()).then(|| gesehen.join("; "))
}

/// `profil` without the parts under `## <name>` for each of `namen`.
fn ohne_abschnitte(profil: &str, namen: &[&str]) -> String {
    let mut weg = false;
    let mut zeilen = Vec::new();
    for zeile in profil.lines() {
        let kopf = zeile.trim_start();
        if kopf.starts_with("# ") || kopf.starts_with("## ") {
            weg = namen.contains(&kopf.trim_start_matches('#').trim());
        }
        if !weg {
            zeilen.push(zeile);
        }
    }
    zeilen.join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::fs;

    fn vault() -> (tempfile::TempDir, Vault) {
        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();
        (d, v)
    }

    fn profil(v: &Vault, text: &str) {
        fs::create_dir_all(v.root().join("profil")).unwrap();
        fs::write(
            v.root().join(gefuehrt::PROFIL),
            format!(
                "---\nid: {}\ntyp: profil\nschema: 1\ntitel: Lernprofil\n---\n{text}",
                Id::new()
            ),
        )
        .unwrap();
    }

    #[test]
    fn the_profile_goes_along_without_the_parts_of_the_short_memory() {
        let (_d, v) = vault();
        profil(
            &v,
            "## Gespräch\n- kurz bestätigen\n## Einstieg\n- erst ein Bild\n## Ausdrücke\n- Blatt = Übungsblatt\n## Üben\n- selbst rechnen lassen\n",
        );
        let b = block(&v);
        assert!(
            b.contains("erst ein Bild") && b.contains("selbst rechnen lassen"),
            "{b}"
        );
        assert!(
            !b.contains("kurz bestätigen") && !b.contains("Übungsblatt"),
            "{b}"
        );
        assert!(b.contains("<daten art=\"lernprofil\">"));
    }

    #[test]
    fn without_a_profile_or_with_a_broken_one_nothing_goes_along() {
        let (_d, v) = vault();
        assert_eq!(block(&v), "");
        fs::create_dir_all(v.root().join("profil")).unwrap();
        fs::write(v.root().join(gefuehrt::PROFIL), "kein Frontmatter").unwrap();
        assert_eq!(block(&v), "");
        profil(&v, "## Gespräch\n- nur das\n");
        assert_eq!(block(&v), "");
    }

    #[test]
    fn a_long_profile_is_cut_at_a_line() {
        let (_d, v) = vault();
        let lang: String = (0..400).map(|i| format!("- Zeile {i}\n")).collect();
        profil(&v, &format!("## Einstieg\n{lang}"));
        let b = block(&v);
        assert!(b.len() < MAX + 200, "{}", b.len());
        assert!(b.contains("… (gekürzt)"));
        assert!(b.contains("- Zeile 0\n") && !b.contains("Zeile 399"));
    }

    fn fach_mit_themen(v: &Vault, themen: &[&str]) -> String {
        let fach = Id::new();
        fs::create_dir_all(v.root().join("faecher/optik/themen")).unwrap();
        fs::write(
            v.root().join("faecher/optik/fach.md"),
            format!("---\nid: {fach}\ntyp: fach\nschema: 1\ntitel: Optik\ncortex: 19-Optik\n---\n"),
        )
        .unwrap();
        for (i, t) in themen.iter().enumerate() {
            fs::write(
                v.root().join(format!("faecher/optik/themen/t{i}.md")),
                format!(
                    "---\nid: {}\ntyp: thema\nschema: 1\ntitel: {t}\nfach: {fach}\n---\n",
                    Id::new()
                ),
            )
            .unwrap();
        }
        "19-Optik".into()
    }

    #[test]
    fn the_pre_lesson_table_comes_only_for_one_clear_topic() {
        let (_d, v) = vault();
        let jetzt = chrono::Local::now().fixed_offset();
        let cortex = fach_mit_themen(&v, &["Fock-Zustände", "Fock-Zustände"]);
        assert_eq!(vorwissen(&v, jetzt, Some(&cortex), "Fock-Zustände"), None);
        assert_eq!(vorwissen(&v, jetzt, None, "Fock-Zustände"), None);
        let (_d, v) = vault();
        let cortex = fach_mit_themen(&v, &["Fock-Zustände", "Kohärente Zustände"]);
        assert_eq!(vorwissen(&v, jetzt, Some(&cortex), "Laser"), None);
        let t = vorwissen(&v, jetzt, Some(&cortex), "Fock-Zustände").unwrap();
        assert!(
            t.contains("Thema: Fock-Zustände") && t.contains("Anfang allein"),
            "{t}"
        );
        // NO7: no check question on the topic, so nothing is measured and nothing said of it.
        assert!(!t.contains(MESSEN_SATZ), "{t}");
    }

    /// KW10: the line „Prüfung“ counts the sittings of the subject; one kept back adds only its
    /// number, whatever is in it.
    #[test]
    fn the_line_pruefung_counts_the_sittings_and_a_kept_back_one_only_as_a_number() {
        let (d, v) = vault();
        let fach = Id::new();
        let ordner = d.path().join(format!("faecher/{fach}-optik"));
        fs::create_dir_all(ordner.join("pruefungen")).unwrap();
        fs::write(
            ordner.join("fach.md"),
            format!("---\nid: {fach}\ntyp: fach\nschema: 1\ntitel: Optik\n---\n"),
        )
        .unwrap();
        let pruefung = |n: &str, art: &str, unberuehrt: bool, teile: &str| {
            fs::write(
                ordner.join(format!("pruefungen/{n}.md")),
                format!(
                    "---\nid: {}\ntyp: pruefung\nschema: 1\ntitel: {n}\nart: {art}\nunberuehrt: {unberuehrt}\nteilaufgaben:\n{teile}---\n",
                    Id::new()
                ),
            )
            .unwrap();
        };
        let beugung = "  - {nr: 1, punkte: 5, typ: Rechenaufgabe, themen: [Beugung]}\n";
        pruefung("a", "pruefung", false, beugung);
        pruefung("b", "gedaechtnisprotokoll", false, beugung);
        pruefung(
            "c",
            "pruefung",
            false,
            "  - {nr: 1, punkte: 5, themen: [Linsen]}\n",
        );
        // Kept back: it has the topic, which must not show in any number; a sheet is no sitting.
        pruefung("d", "pruefung", true, beugung);
        pruefung("e", "uebung", false, beugung);
        let zeile = |titel: &str| pruefung_zeile(&v, fach, "T1", titel);
        assert_eq!(
            zeile("Beugung").unwrap(),
            "kam in 2 von 3 Altprüfungen vor, meist als rechenaufgabe (dazu 1 zurückgehaltene, nicht gezählt) [prüfungsrelevant]"
        );
        assert_eq!(
            zeile("Linsen").unwrap(),
            "kam in 1 von 3 Altprüfungen vor (dazu 1 zurückgehaltene, nicht gezählt)"
        );
        assert!(zeile("Polarisation")
            .unwrap()
            .starts_with("kam in keiner der 3 Altprüfungen"));
        // Without any sitting there is no line.
        fs::remove_dir_all(ordner.join("pruefungen")).unwrap();
        assert_eq!(zeile("Beugung"), None);
    }

    /// KW8: „Hakte“ is gathered from the logs of the whiteboards of this topic: his questions and the
    /// redrawn tiles, newest first, three at most; other topics and other kinds stay out.
    #[test]
    fn the_line_hakte_lists_his_questions_and_redrawn_tiles_of_the_topic() {
        let (_d, v) = vault();
        let schreibe = |e: serde_json::Value| {
            let serde_json::Value::Object(m) = e else {
                panic!()
            };
            crate::log::append(&v.path(protokoll::ORDNER), "test", m).unwrap();
        };
        let plan = |brett: &str, thema: &str, t: &str| json!({"art": "wb_plan", "brett": brett, "thema": thema, "t": t});
        schreibe(plan("b1", "T1", "2026-12-01T10:00:00+01:00"));
        schreibe(
            json!({"art": "wb_schritt", "brett": "b1", "schritt": 1, "t": "2026-12-01T10:01:00+01:00"}),
        );
        schreibe(
            json!({"art": "wb_nebenkachel", "brett": "b1", "sorte": "frage", "nummer": "2a",
            "text": "Warum ist der Fluss null?", "t": "2026-12-01T10:02:00+01:00"}),
        );
        schreibe(
            json!({"art": "wb_ueberarbeite", "brett": "b1", "kachel": "k", "t": "2026-12-02T10:00:00+01:00"}),
        );
        // Another topic and a side tile that is no question stay out.
        schreibe(plan("b2", "T2", "2026-12-03T10:00:00+01:00"));
        schreibe(
            json!({"art": "wb_nebenkachel", "brett": "b2", "sorte": "frage", "nummer": "1a",
            "text": "anderes Thema", "t": "2026-12-03T10:01:00+01:00"}),
        );
        schreibe(
            json!({"art": "wb_nebenkachel", "brett": "b1", "sorte": "vertiefung", "nummer": "2b",
            "t": "2026-12-04T10:01:00+01:00"}),
        );
        assert_eq!(
            hakte_zeile(&v, "T1").unwrap(),
            "Punkt 2 neu gezeichnet (2. 12.); Frage 2a: „Warum ist der Fluss null?“ (1. 12.)"
        );
        assert_eq!(hakte_zeile(&v, "T3"), None);
        // KW8b: all topics in one pass, each with its own.
        let alle = hakte_alle(&v);
        assert_eq!(alle.len(), 2);
        assert_eq!(alle["T2"], "Frage 1a: „anderes Thema“ (3. 12.)");
        // More than three: only the three newest.
        for i in 0..3 {
            schreibe(
                json!({"art": "wb_ueberarbeite", "brett": "b1", "kachel": "k",
                "t": format!("2026-12-0{}T12:00:00+01:00", 5 + i)}),
            );
        }
        let z = hakte_zeile(&v, "T1").unwrap();
        assert_eq!(z.matches("Punkt 2").count(), 3, "{z}");
        assert!(!z.contains("Frage"), "{z}");
    }

    /// FX1, B7: a redrawn tile is named by the point it lay at, not the point the lesson is at now.
    #[test]
    fn a_redrawn_tile_is_named_by_its_own_point() {
        let (_d, v) = vault();
        let schreibe = |e: serde_json::Value| {
            let serde_json::Value::Object(m) = e else {
                panic!()
            };
            crate::log::append(&v.path(protokoll::ORDNER), "test", m).unwrap();
        };
        schreibe(
            json!({"art": "wb_plan", "brett": "b1", "thema": "T1", "t": "2026-12-01T10:00:00+01:00"}),
        );
        schreibe(
            json!({"art": "wb_schritt", "brett": "b1", "schritt": 1, "t": "2026-12-01T10:01:00+01:00"}),
        );
        schreibe(
            json!({"art": "wb_block", "brett": "b1", "kacheln": ["k2"], "schritte": [], "t": "2026-12-01T10:02:00+01:00"}),
        );
        // The lesson went on to point 4; tile k2 (point 2) is redrawn now.
        schreibe(
            json!({"art": "wb_schritt", "brett": "b1", "schritt": 3, "t": "2026-12-01T10:03:00+01:00"}),
        );
        schreibe(
            json!({"art": "wb_ueberarbeite", "brett": "b1", "kachel": "k2", "t": "2026-12-02T10:00:00+01:00"}),
        );
        assert_eq!(
            hakte_zeile(&v, "T1").unwrap(),
            "Punkt 2 neu gezeichnet (2. 12.)"
        );
    }

    /// KW8: the line „Hakte“ rides in the pre-lesson hints of a topic that has caught before.
    #[test]
    fn the_pre_lesson_hints_carry_the_line_hakte_of_the_topic() {
        let (_d, v) = vault();
        let jetzt = chrono::Local::now().fixed_offset();
        let cortex = fach_mit_themen(&v, &["Fock-Zustände", "Kohärente Zustände"]);
        let themen = protokoll::themen_des_cortex(&v, &cortex).unwrap();
        let fock = themen.iter().find(|t| t.titel == "Fock-Zustände").unwrap();
        let ohne = vorwissen(&v, jetzt, Some(&cortex), "Fock-Zustände").unwrap();
        assert!(!ohne.contains("Hakte:"), "{ohne}");
        for (art, extra) in [
            ("wb_plan", json!({"thema": fock.id})),
            (
                "wb_nebenkachel",
                json!({"sorte": "frage", "nummer": "1a", "text": "Warum diskret?"}),
            ),
        ] {
            let mut m = extra.as_object().unwrap().clone();
            m.insert("art".into(), art.into());
            m.insert("brett".into(), "b1".into());
            crate::log::append(&v.path(protokoll::ORDNER), "test", m).unwrap();
        }
        let mit = vorwissen(&v, jetzt, Some(&cortex), "Fock-Zustände").unwrap();
        assert!(mit.contains("Hakte: Frage 1a: „Warum diskret?“"), "{mit}");
    }

    /// KW13: where the topic caught and a chain of three statements lies under it, the slip names
    /// the earliest premise that does not sit; without the catch, or without a chain, no line.
    #[test]
    fn the_slip_names_the_likely_cause_along_the_chain_where_the_topic_caught() {
        let (_d, v) = vault();
        let jetzt = chrono::Local::now().fixed_offset();
        let cortex = fach_mit_themen(&v, &["Fock-Zustände", "Kohärente Zustände"]);
        let themen = protokoll::themen_des_cortex(&v, &cortex).unwrap();
        let fock = themen.iter().find(|t| t.titel == "Fock-Zustände").unwrap();
        let (a, b, c) = (Id::new(), Id::new(), Id::new());
        let koh = themen
            .iter()
            .find(|t| t.titel == "Kohärente Zustände")
            .unwrap();
        let knoten = |id: Id, titel: &str, thema: &str, folgt: Option<Id>| {
            let folgt = folgt.map_or(String::new(), |f| format!("folgt_aus: [[{f}]]\n"));
            fs::create_dir_all(v.root().join("knoten")).unwrap();
            fs::write(
                v.root().join(format!("knoten/{id}.md")),
                format!(
                    "---\nid: {id}\ntyp: knoten\nschema: 1\ntitel: {titel}\nart: begriff\nthemen: [{}]\n{folgt}---\n",
                    thema
                ),
            )
            .unwrap();
        };
        // The two premises belong to another topic: only the last statement is the topic's own.
        knoten(a, "Grundgesetz", &koh.id, None);
        knoten(b, "Zwischenschritt", &koh.id, Some(a));
        knoten(c, "Folgerung", &fock.id, Some(b));
        let hint = || vorwissen(&v, jetzt, Some(&cortex), "Fock-Zustände").unwrap();
        // The chain alone, no catch: no line.
        assert!(!hint().contains("Ursache vermutlich"), "{}", hint());
        for (art, extra) in [
            ("wb_plan", json!({"thema": fock.id})),
            (
                "wb_nebenkachel",
                json!({"sorte": "frage", "nummer": "1a", "text": "Warum?"}),
            ),
        ] {
            let mut m = extra.as_object().unwrap().clone();
            m.insert("art".into(), art.into());
            m.insert("brett".into(), "b1".into());
            crate::log::append(&v.path(protokoll::ORDNER), "test", m).unwrap();
        }
        let mit = hint();
        assert!(
            mit.contains("Ursache vermutlich: Grundgesetz (noch kein Beleg)"),
            "{mit}"
        );
    }

    /// K1: a long Zettel loses rows of the table, not the lines at its end.
    #[test]
    fn a_long_zettel_shortens_its_table_and_keeps_the_end() {
        let zeilen: Vec<String> = (0..8)
            .map(|i| format!("- Aussage {i}: offen ({})\n", "x".repeat(100)))
            .collect();
        let rest = format!(
            "Kacheln zum Holen: {}\nGeplant: ab 7. 12.: Blatt\nBeobachtet: hakte\n",
            "k".repeat(1300)
        );
        let text = zettel_aus("Thema: T\n", &zeilen, &rest);
        assert!(text.len() <= MAX_ZETTEL, "{}", text.len());
        assert!(text.ends_with("Beobachtet: hakte\n"), "{text}");
        assert!(text.contains("Aussage 0"), "the first rows stay");
        assert!(!text.contains("Aussage 7"), "the last rows go first");
        // Short enough: nothing goes.
        let kurz = zettel_aus("Thema: T\n", &zeilen[..2], "Geplant: x\n");
        assert!(kurz.contains("Aussage 1") && kurz.ends_with("Geplant: x\n"));
    }

    /// CX1: persistent learning rules per Cortex can be saved, loaded, listed, removed, and
    /// flow into preparation hints isolated per Cortex.
    #[test]
    fn cortex_learning_rules_save_load_list_remove_and_flow_into_block() {
        let (_d, v) = vault();
        v.set_device("pc").unwrap();
        let jetzt = DateTime::parse_from_rfc3339("2026-12-09T12:00:00+01:00").unwrap();
        assert!(regeln_alle(&v).unwrap().is_empty());
        assert!(regeln_laden(&v, "Optik").unwrap().is_empty());

        let r1 = regel_speichern(
            &v,
            "Optik",
            "Erklär mir erst die Symbole vor jeder Formel.",
            Some("chat"),
            jetzt,
        )
        .unwrap();
        let r2 = regel_speichern(
            &v,
            "Optik",
            "Zeig mir immer den Vergleich statt nur einen Graphen.",
            Some("tafel"),
            jetzt,
        )
        .unwrap();
        let r3 =
            regel_speichern(&v, "Mechanik", "Einheiten immer mitschreiben.", None, jetzt).unwrap();

        assert_eq!(
            regeln_laden(&v, "Optik").unwrap(),
            vec![r1.clone(), r2.clone()]
        );
        assert_eq!(regeln_laden(&v, "Mechanik").unwrap(), vec![r3.clone()]);
        assert_eq!(regeln_alle(&v).unwrap().len(), 3);

        // Prompt block carries only this Cortex's rules, plus global profile if present.
        profil(&v, "## Einstieg\n- erst ein Bild\n");
        let b = block_fuer_cortex(&v, Some("Optik"));
        assert!(b.contains("<daten art=\"lernregeln\">"), "{b}");
        assert!(b.contains("Erklär mir erst die Symbole"), "{b}");
        assert!(b.contains("Vergleich statt nur einen Graphen"), "{b}");
        assert!(!b.contains("Einheiten immer mitschreiben"), "{b}");
        assert!(b.contains("<daten art=\"lernprofil\">"), "{b}");

        let tutor = regeln_fuer_tutor(&v, "Optik").unwrap();
        assert!(tutor.contains("Lernregeln für Cortex „Optik“"), "{tutor}");
        assert!(tutor.contains("- Erklär mir erst die Symbole"), "{tutor}");

        // Removing one rule keeps the other active and prevents removing it twice.
        let weg = regel_entfernen(&v, r1.id, jetzt).unwrap();
        assert_eq!(weg.id, r1.id);
        assert_eq!(regeln_laden(&v, "Optik").unwrap(), vec![r2]);
        assert!(regel_entfernen(&v, r1.id, jetzt).is_err());
    }

    #[test]
    fn cortex_learning_rules_reject_invalid_duplicates_and_limit() {
        let (_d, v) = vault();
        let jetzt = DateTime::parse_from_rfc3339("2026-12-09T12:00:00+01:00").unwrap();
        // Without a device name, writing is refused.
        assert!(regel_speichern(&v, "Optik", "Kurz erklären.", None, jetzt).is_err());
        v.set_device("pc").unwrap();

        assert!(regel_speichern(&v, "", "Kurz.", None, jetzt).is_err());
        assert!(regel_speichern(&v, "Optik/Unter", "Kurz.", None, jetzt).is_err());
        assert!(regel_speichern(&v, "Optik", "   ", None, jetzt).is_err());
        assert!(regel_speichern(&v, "Optik", "a\nb", None, jetzt).is_err());
        assert!(
            regel_speichern(&v, "Optik", &"x".repeat(MAX_REGEL_ZEICHEN + 1), None, jetzt).is_err()
        );

        regel_speichern(&v, "Optik", "Erst die Symbole erklären.", None, jetzt).unwrap();
        assert!(
            regel_speichern(&v, "Optik", "erst die symbole erklären.", None, jetzt).is_err(),
            "case-insensitive duplicate is refused"
        );
        for i in 1..MAX_REGELN_JE_CORTEX {
            regel_speichern(&v, "Optik", &format!("Regel {i}"), None, jetzt).unwrap();
        }
        assert!(
            regel_speichern(&v, "Optik", "Eine zu viel", None, jetzt).is_err(),
            "cap per Cortex holds"
        );
    }

    #[test]
    fn block_fuer_cortex_includes_cortex_erfahrungen_without_mixing_cortices() {
        let (_d, v) = vault();
        v.set_device("pc").unwrap();
        let jetzt = DateTime::parse_from_rfc3339("2026-12-09T12:00:00+01:00").unwrap();
        gefuehrt::erfahrungen::anlegen_fuer_cortex(
            &v,
            Id::new(),
            "Erst ein Strahlendiagramm zeigen.",
            "Nutzer: besser",
            None,
            Some("Optik"),
            jetzt,
        )
        .unwrap();
        gefuehrt::erfahrungen::anlegen_fuer_cortex(
            &v,
            Id::new(),
            "Kleine 2x2-Matrizen nutzen.",
            "Nutzer: besser",
            None,
            Some("Lineare Algebra"),
            jetzt,
        )
        .unwrap();
        let b = block_fuer_cortex(&v, Some("Optik"));
        assert!(b.contains("Erst ein Strahlendiagramm zeigen."), "{b}");
        assert!(!b.contains("Kleine 2x2-Matrizen nutzen."), "{b}");
    }
}
