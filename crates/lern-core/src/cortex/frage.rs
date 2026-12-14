//! Fast per-topic query for the tutor before a lesson or exercise (CX2): computes long-term
//! mastery, short-term recent practice (last 7 days), recent hangs, "was wirkt", and what can be
//! shortened or skipped purely from the brain and append-only logs. Nothing is stored.

use std::collections::{BTreeMap, HashMap};

use chrono::{DateTime, Duration, FixedOffset};
use serde::Serialize;
use serde_json::Value;

use crate::bretter::protokoll;
use crate::error::{Error, Result};
use crate::gehirn::{self, TutorUrteil};
use crate::lehrhinweise;
use crate::log::Event;
use crate::{Id, Vault};

/// Short-term window for `cortex_frage`: what was practised or checked recently.
pub const KURZZEIT_TAGE: i64 = 7;
/// Maximum number of recent hang entries returned.
pub const MAX_HAENGER: usize = 6;
/// Maximum number of recently practised entries returned.
pub const MAX_GERADE_GEUEBT: usize = 6;
/// Maximum number of recent observations returned.
const MAX_BEOBACHTET: usize = 3;
/// Short cap for embedded question/item labels.
const MAX_LABEL_ZEICHEN: usize = 120;

/// Compact node entry in [`LangzeitStand`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct KnotenKurz {
    pub id: Id,
    pub titel: String,
    pub voraussetzung: bool,
    pub grund: String,
}

/// Long-term mastery of a topic from the brain and full log history.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LangzeitStand {
    pub sitzt: Vec<KnotenKurz>,
    pub nachfragen: Vec<KnotenKurz>,
    pub fehlt: Vec<KnotenKurz>,
    pub anfang_text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub was_wirkt: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub wirkt_kacheln: Option<String>,
}

/// Short-term state of a topic from the last [`KURZZEIT_TAGE`] days of logs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct KurzzeitStand {
    pub zeitraum_tage: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub letzte_einheit: Option<String>,
    pub gerade_geuebt: Vec<String>,
    pub sitzt_gerade: Vec<String>,
    pub nachgeprueft_sitzt: Vec<String>,
    pub nachgeprueft_fehlt: Vec<String>,
    pub beobachtet: Vec<String>,
}

/// Complete fast per-topic answer of `cortex_frage(thema)`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CortexFrage {
    pub thema: Id,
    pub titel: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cortex: Option<String>,
    pub langzeit: LangzeitStand,
    pub kurzzeit: KurzzeitStand,
    pub haenger: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ursache: Option<String>,
    pub kuerzen_streichen: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cortex_kontext: Option<String>,
    pub text: String,
}

fn kuerze(s: &str, max: usize) -> String {
    let t = s.trim();
    if t.chars().count() <= max {
        return t.to_string();
    }
    let mut out: String = t.chars().take(max.saturating_sub(1)).collect();
    out.push('…');
    out
}

fn zeit_von(e: &Event) -> Option<DateTime<FixedOffset>> {
    e.get("t")
        .and_then(Value::as_str)
        .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
}

fn str_feld<'a>(e: &'a Event, key: &str) -> Option<&'a str> {
    e.get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

fn push_einmal(liste: &mut Vec<String>, eintrag: String) {
    let eintrag = eintrag.trim().to_string();
    if eintrag.is_empty() {
        return;
    }
    if !liste.iter().any(|x| x.eq_ignore_ascii_case(&eintrag)) {
        liste.push(eintrag);
    }
}

fn ablauf_wort(ablauf: &str) -> &'static str {
    match ablauf {
        "uebung" => "Übung",
        "lektion" => "Lektion",
        _ => "Einheit",
    }
}

/// Computes the fast per-topic long-term and short-term status (`cortex_frage(thema)`) purely from
/// the brain and logs. Never writes or stores anything.
pub fn frage(
    vault: &Vault,
    thema: &str,
    fach: Option<Id>,
    jetzt: DateTime<FixedOffset>,
) -> Result<CortexFrage> {
    let (thema_str, titel, _fach) =
        lehrhinweise::thema_finden(vault, thema, fach).map_err(Error::Rejected)?;
    let thema_id: Id = thema_str
        .parse()
        .map_err(|_| Error::Rejected(format!("Ungültige Themen-ID `{thema_str}`.")))?;
    let tab = gehirn::tabelle(vault, jetzt, thema_id, Some(titel.clone()))?;

    let mut sitzt = Vec::new();
    let mut nachfragen = Vec::new();
    let mut fehlt = Vec::new();
    let mut knoten_namen: BTreeMap<Id, String> = BTreeMap::new();
    for z in &tab.zeilen {
        knoten_namen.insert(z.knoten, z.titel.clone());
        let kurz = KnotenKurz {
            id: z.knoten,
            titel: z.titel.clone(),
            voraussetzung: z.voraussetzung,
            grund: z.grund.clone(),
        };
        match z.status {
            TutorUrteil::KannEr => sitzt.push(kurz),
            TutorUrteil::Nachfragen => nachfragen.push(kurz),
            TutorUrteil::WeissErNicht => fehlt.push(kurz),
        }
    }

    let grenze = jetzt - Duration::days(KURZZEIT_TAGE);
    let obergrenze = jetzt + Duration::minutes(5);
    let ereignisse = crate::zuruecksetzen::lesen(
        vault,
        protokoll::ORDNER,
        crate::zuruecksetzen::Sicht::Lernstand,
    )?;
    let ctx = crate::gehirn::lernstand::WbKontext::aus(&ereignisse.events);

    // Track board -> (topic, ablauf, title) and question -> (topic, text) in one pass.
    let mut brett_info: HashMap<String, (Option<String>, String, String)> = HashMap::new();
    let mut frage_info: HashMap<String, (Option<String>, String)> = HashMap::new();
    let mut letzte_einheit: Option<String> = None;
    let mut gerade_geuebt_roh: Vec<String> = Vec::new();
    let mut sitzt_gerade_roh: Vec<String> = Vec::new();
    let mut haenger_roh: Vec<String> = Vec::new();
    let mut beobachtet_roh: Vec<String> = Vec::new();
    let mut messungen: Vec<(String, bool, String, Vec<Id>)> = Vec::new();

    for e in &ereignisse.events {
        let Some(art) = str_feld(e, "art") else {
            continue;
        };
        if !matches!(
            art,
            "wb_plan"
                | "wb_frage"
                | "wb_frage_offen"
                | "wb_abschluss"
                | "wb_ansatz"
                | "wb_teilaufgabe"
                | "wb_frage_beantwortet"
                | "wb_frage_bewertet"
                | "wb_frage_uebergangen"
                | "vb_messung"
                | "wb_beobachtung"
        ) {
            continue;
        }
        let brett = str_feld(e, "brett");
        let zeit = zeit_von(e);
        let frisch = zeit.is_some_and(|t| t >= grenze && t <= obergrenze);
        let tag = || {
            zeit.map(|t| t.format("%-d. %-m.").to_string())
                .unwrap_or_default()
        };
        let passt_zu_thema = || {
            ctx.thema(e) == Some(thema_id)
                || brett.is_some_and(|b| {
                    brett_info
                        .get(b)
                        .is_some_and(|info| info.0.as_deref() == Some(thema_str.as_str()))
                })
        };

        match art {
            "wb_plan" => {
                let Some(b) = brett else { continue };
                let t = ctx.thema(e).map(|id| id.to_string());
                let ablauf = str_feld(e, "ablauf").unwrap_or("lektion").to_string();
                let plan_titel = str_feld(e, "titel").unwrap_or(&titel).to_string();
                let passt = t.as_deref() == Some(thema_str.as_str());
                brett_info.insert(b.to_string(), (t, ablauf.clone(), plan_titel.clone()));
                if passt && frisch {
                    letzte_einheit = Some(format!(
                        "{} „{}“ ({})",
                        ablauf_wort(&ablauf),
                        kuerze(&plan_titel, 60),
                        tag()
                    ));
                }
            }
            "wb_frage" | "wb_frage_offen" => {
                let Some(fid) = str_feld(e, "frage") else {
                    continue;
                };
                let t = ctx.thema(e).map(|id| id.to_string()).or_else(|| {
                    brett.and_then(|b| brett_info.get(b).and_then(|info| info.0.clone()))
                });
                let ftext = str_feld(e, "text")
                    .or_else(|| str_feld(e, "frage_text"))
                    .unwrap_or("Zwischenfrage");
                frage_info.insert(fid.to_string(), (t, kuerze(ftext, MAX_LABEL_ZEICHEN)));
            }
            "wb_abschluss" => {
                if !frisch || !passt_zu_thema() {
                    continue;
                }
                let tag = tag();
                if let Some(b) = brett.and_then(|b| brett_info.get(b)) {
                    letzte_einheit = Some(format!(
                        "{} „{}“ ({tag})",
                        ablauf_wort(&b.1),
                        kuerze(&b.2, 60)
                    ));
                }
                for item in e
                    .get("allein")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str)
                {
                    let label = kuerze(item, MAX_LABEL_ZEICHEN);
                    gerade_geuebt_roh.push(format!("{label} (allein, {tag})"));
                    sitzt_gerade_roh.push(label);
                }
                for item in e
                    .get("mit_hilfe")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str)
                {
                    let label = kuerze(item, MAX_LABEL_ZEICHEN);
                    gerade_geuebt_roh.push(format!("{label} (mit Hilfe, {tag})"));
                    haenger_roh.push(format!("Mit Hilfe: {label} ({tag})"));
                }
                for item in e
                    .get("offen")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str)
                {
                    let label = kuerze(item, MAX_LABEL_ZEICHEN);
                    haenger_roh.push(format!("Offen geblieben: {label} ({tag})"));
                }
            }
            "wb_ansatz" => {
                if !frisch || !passt_zu_thema() {
                    continue;
                }
                let tag = tag();
                let urteil = str_feld(e, "urteil").unwrap_or_default();
                let hilfe = e.get("hilfe").and_then(Value::as_u64).unwrap_or(0);
                let schritt = e.get("schritt").and_then(Value::as_u64).map(|s| s + 1);
                let aufgabe = schritt
                    .map(|n| format!("Aufgabe {n}"))
                    .unwrap_or_else(|| "Ansatz".into());
                if urteil == "allein" && hilfe == 0 {
                    gerade_geuebt_roh.push(format!("{aufgabe} allein ({tag})"));
                    sitzt_gerade_roh.push(aufgabe);
                } else if matches!(urteil, "nach_hilfe" | "gezeigt" | "uebersprungen") || hilfe > 0
                {
                    gerade_geuebt_roh.push(format!("{aufgabe} ({urteil}, {tag})"));
                    haenger_roh.push(format!("{aufgabe}: {urteil} ({tag})"));
                }
            }
            "wb_teilaufgabe" => {
                if !frisch || !passt_zu_thema() {
                    continue;
                }
                let tag = tag();
                let hilfe = e.get("hilfe").and_then(Value::as_u64).unwrap_or(0);
                let zeitdruck = e.get("zeitdruck").and_then(Value::as_bool).unwrap_or(false);
                let nr = str_feld(e, "nr")
                    .map(|n| format!("Teilaufgabe {n}"))
                    .unwrap_or_else(|| "Teilaufgabe".into());
                if hilfe == 0 && !zeitdruck {
                    gerade_geuebt_roh.push(format!("{nr} allein ({tag})"));
                    sitzt_gerade_roh.push(nr);
                } else {
                    let grund = if zeitdruck { "Zeitdruck" } else { "mit Hilfe" };
                    gerade_geuebt_roh.push(format!("{nr} ({grund}, {tag})"));
                    haenger_roh.push(format!("{nr}: {grund} ({tag})"));
                }
            }
            "wb_frage_beantwortet" => {
                let Some(fid) = str_feld(e, "frage") else {
                    continue;
                };
                let Some((fthema, ftext)) = frage_info.get(fid) else {
                    continue;
                };
                if fthema.as_deref() != Some(thema_str.as_str()) || !frisch {
                    continue;
                }
                if e.get("richtig").and_then(Value::as_bool) == Some(false) {
                    haenger_roh.push(format!("Zwischenfrage falsch: „{ftext}“ ({})", tag()));
                }
            }
            "wb_frage_bewertet" => {
                let Some(fid) = str_feld(e, "frage") else {
                    continue;
                };
                let eigen = ctx.thema(e);
                let info = frage_info.get(fid);
                let passt = eigen == Some(thema_id)
                    || info.is_some_and(|(t, _)| t.as_deref() == Some(thema_str.as_str()));
                if !passt || !frisch {
                    continue;
                }
                let label = info.map_or("Offene Frage", |(_, t)| t.as_str());
                if let Some("nachfrage" | "korrigiert") = str_feld(e, "urteil") {
                    haenger_roh.push(format!("Zwischenfrage hakte: „{label}“ ({})", tag()));
                }
            }
            "wb_frage_uebergangen"
                if e.get("weiss_nicht").and_then(Value::as_bool) == Some(true) =>
            {
                let Some(fid) = str_feld(e, "frage") else {
                    continue;
                };
                let Some((fthema, ftext)) = frage_info.get(fid) else {
                    continue;
                };
                if fthema.as_deref() == Some(thema_str.as_str()) && frisch {
                    haenger_roh.push(format!("Zwischenfrage offen: „{ftext}“ ({})", tag()));
                }
            }
            "vb_messung" => {
                if str_feld(e, "thema") != Some(thema_str.as_str()) || !frisch {
                    continue;
                }
                let Some((_, _, richtig)) = crate::gehirn::lernstand::vb_messung_wert(e) else {
                    continue;
                };
                let vorb = str_feld(e, "vorbereitung").unwrap_or_default().to_string();
                let text = kuerze(
                    str_feld(e, "text").unwrap_or("Vorwissen-Check"),
                    MAX_LABEL_ZEICHEN,
                );
                let ids: Vec<Id> = e
                    .get("knoten")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str)
                    .filter_map(|s| s.parse::<Id>().ok())
                    .collect();
                messungen.push((vorb, richtig, text, ids));
                if letzte_einheit.is_none() {
                    letzte_einheit = Some(format!("Vorwissen-Check ({})", tag()));
                }
            }
            "wb_beobachtung" if str_feld(e, "thema") == Some(thema_str.as_str()) => {
                if let Some(t) = str_feld(e, "text") {
                    beobachtet_roh.push(kuerze(t, MAX_LABEL_ZEICHEN));
                }
            }
            _ => {}
        }
    }

    // Latest Messen / Vorwissen-Check run for this topic.
    let mut nachgeprueft_sitzt = Vec::new();
    let mut nachgeprueft_fehlt = Vec::new();
    if let Some((letzte_vorb, _, _, _)) = messungen.last() {
        let letzte_vorb = letzte_vorb.clone();
        let mut je_knoten: BTreeMap<Id, bool> = BTreeMap::new();
        for (vorb, richtig, text, ids) in &messungen {
            if *vorb != letzte_vorb {
                continue;
            }
            if ids.is_empty() {
                if *richtig {
                    push_einmal(&mut nachgeprueft_sitzt, text.clone());
                } else {
                    push_einmal(&mut nachgeprueft_fehlt, text.clone());
                }
            } else {
                for id in ids {
                    let r = je_knoten.entry(*id).or_insert(true);
                    *r &= *richtig;
                }
            }
        }
        for (id, ok) in je_knoten {
            let name = knoten_namen
                .get(&id)
                .cloned()
                .unwrap_or_else(|| id.to_string());
            if ok {
                push_einmal(&mut nachgeprueft_sitzt, name);
            } else {
                push_einmal(&mut nachgeprueft_fehlt, name);
            }
        }
        for f in &nachgeprueft_fehlt {
            haenger_roh.push(format!("Vorwissen-Check fehlt: {f}"));
        }
    }

    // Merge `tab.hakte` (side-tile questions & redrawn tiles) with recent hangs, newest first.
    let mut haenger = Vec::new();
    if let Some(hakte) = &tab.hakte {
        for teil in hakte.split("; ") {
            push_einmal(&mut haenger, teil.to_string());
        }
    }
    for h in haenger_roh.into_iter().rev() {
        push_einmal(&mut haenger, h);
    }
    haenger.truncate(MAX_HAENGER);

    let mut gerade_geuebt = Vec::new();
    for g in gerade_geuebt_roh.into_iter().rev() {
        push_einmal(&mut gerade_geuebt, g);
    }
    gerade_geuebt.truncate(MAX_GERADE_GEUEBT);

    let mut sitzt_gerade = Vec::new();
    for s in sitzt_gerade_roh.into_iter().rev() {
        push_einmal(&mut sitzt_gerade, s);
    }

    let mut beobachtet = Vec::new();
    for b in beobachtet_roh.into_iter().rev() {
        push_einmal(&mut beobachtet, b);
    }
    beobachtet.truncate(MAX_BEOBACHTET);

    // What can be shortened or skipped: solid long-term or just confirmed, unless freshly failed.
    let mut kuerzen_streichen = Vec::new();
    let frisch_fehlt = |name: &str| {
        nachgeprueft_fehlt
            .iter()
            .any(|f| f.eq_ignore_ascii_case(name))
    };
    for k in &sitzt {
        if !frisch_fehlt(&k.titel) {
            push_einmal(&mut kuerzen_streichen, k.titel.clone());
        }
    }
    for s in &nachgeprueft_sitzt {
        if !frisch_fehlt(s) {
            push_einmal(&mut kuerzen_streichen, s.clone());
        }
    }
    for s in &sitzt_gerade {
        if !frisch_fehlt(s) {
            push_einmal(&mut kuerzen_streichen, s.clone());
        }
    }

    let cortex = crate::bretter::whiteboards::cortex_des_themas(vault, &thema_str)
        .ok()
        .flatten();
    let cortex_kontext = cortex
        .as_deref()
        .and_then(|c| super::fuer_tutor_nach_name(vault, c).ok().flatten());

    let langzeit = LangzeitStand {
        sitzt,
        nachfragen,
        fehlt,
        anfang_text: tab.anfang_text,
        was_wirkt: tab.was_wirkt,
        wirkt_kacheln: tab.wirkt_kacheln,
    };
    let kurzzeit = KurzzeitStand {
        zeitraum_tage: KURZZEIT_TAGE,
        letzte_einheit,
        gerade_geuebt,
        sitzt_gerade,
        nachgeprueft_sitzt,
        nachgeprueft_fehlt,
        beobachtet,
    };
    let text = formatiere_text(
        &titel,
        &langzeit,
        &kurzzeit,
        &haenger,
        tab.ursache.as_deref(),
        &kuerzen_streichen,
    );

    Ok(CortexFrage {
        thema: thema_id,
        titel,
        cortex,
        langzeit,
        kurzzeit,
        haenger,
        ursache: tab.ursache,
        kuerzen_streichen,
        cortex_kontext,
        text,
    })
}

fn formatiere_text(
    titel: &str,
    langzeit: &LangzeitStand,
    kurzzeit: &KurzzeitStand,
    haenger: &[String],
    ursache: Option<&str>,
    kuerzen_streichen: &[String],
) -> String {
    let mut out = format!("Thema: {titel}\n");
    let namen = |liste: &[KnotenKurz]| -> String {
        liste
            .iter()
            .map(|k| k.titel.as_str())
            .collect::<Vec<_>>()
            .join(", ")
    };
    let mut lz = Vec::new();
    if !langzeit.sitzt.is_empty() {
        lz.push(format!("sitzt: {}", namen(&langzeit.sitzt)));
    }
    if !langzeit.nachfragen.is_empty() {
        lz.push(format!("nachfragen: {}", namen(&langzeit.nachfragen)));
    }
    if !langzeit.fehlt.is_empty() {
        lz.push(format!("fehlt: {}", namen(&langzeit.fehlt)));
    }
    if !lz.is_empty() {
        out.push_str(&format!("Langzeit: {}\n", lz.join(" | ")));
    }
    out.push_str(&format!("{}\n", langzeit.anfang_text));

    let mut kz = Vec::new();
    if let Some(e) = &kurzzeit.letzte_einheit {
        kz.push(format!("zuletzt {e}"));
    }
    if !kurzzeit.gerade_geuebt.is_empty() {
        kz.push(format!("geübt: {}", kurzzeit.gerade_geuebt.join("; ")));
    }
    if !kurzzeit.nachgeprueft_sitzt.is_empty() {
        kz.push(format!(
            "Vorwissen sitzt: {}",
            kurzzeit.nachgeprueft_sitzt.join(", ")
        ));
    }
    if !kurzzeit.nachgeprueft_fehlt.is_empty() {
        kz.push(format!(
            "Vorwissen fehlt: {}",
            kurzzeit.nachgeprueft_fehlt.join(", ")
        ));
    }
    if !kz.is_empty() {
        out.push_str(&format!(
            "Kurzzeit (letzte {} Tage): {}\n",
            kurzzeit.zeitraum_tage,
            kz.join(" | ")
        ));
    }
    if !haenger.is_empty() {
        out.push_str(&format!("Hänger: {}\n", haenger.join("; ")));
    }
    if let Some(u) = ursache {
        out.push_str(&format!("Ursache vermutlich: {u}\n"));
    }
    if let Some(w) = &langzeit.was_wirkt {
        out.push_str(&format!("Was wirkt: {w}\n"));
    }
    if !kuerzen_streichen.is_empty() {
        out.push_str(&format!(
            "Kürzen/Streichen: {}\n",
            kuerzen_streichen.join(", ")
        ));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::frontmatter::{self, Document};
    use serde_json::json;

    #[test]
    fn stale_failed_vb_messung_does_not_block_kuerzen_streichen_or_enter_kurzzeit() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let jetzt = DateTime::parse_from_rfc3339("2026-12-09T12:00:00+01:00").unwrap();

        let fach_id = Id::new();
        let thema_id = Id::new();
        let k_sitzt = Id::new();

        let mut fach_doc = Document::new(fach_id, "fach", "Theoretische Physik 3");
        fach_doc.set("kuerzel", "T3");
        frontmatter::write(&v.path("faecher/t3/fach.md"), &fach_doc).unwrap();

        let mut thema_doc = Document::new(thema_id, "thema", "Elektrostatik");
        thema_doc.set("fach", fach_id.to_string());
        frontmatter::write(&v.path("faecher/t3/themen/elektrostatik.md"), &thema_doc).unwrap();

        let mut knoten_doc = Document::new(k_sitzt, "knoten", "Coulomb-Gesetz");
        knoten_doc.set("fach", fach_id.to_string());
        knoten_doc.set("art", "aussage");
        knoten_doc.set("aussage", "Coulomb-Gesetz");
        knoten_doc.set(
            "themen",
            serde_yaml::Value::Sequence(vec![serde_yaml::Value::String(thema_id.to_string())]),
        );
        frontmatter::write(&v.path("knoten/coulomb.md"), &knoten_doc).unwrap();

        let log_event = |e: Value| {
            let Value::Object(m) = e else { panic!() };
            crate::log::append(&v.path(protokoll::ORDNER), "pc", m).unwrap();
        };

        // Failed Vorwissen-Check older than 7 days (`KURZZEIT_TAGE`).
        log_event(json!({
            "art": "vb_messung",
            "vorbereitung": Id::new().to_string(),
            "thema": thema_id.to_string(),
            "frage": "f-alt",
            "text": "Coulomb-Kraftformel?",
            "antwort": "falsch",
            "richtig": false,
            "ergebnis": "fehlt",
            "knoten": [k_sitzt.to_string()],
            "t": "2026-11-05T10:00:00+01:00",
        }));

        // Later long-term evidence so `Coulomb-Gesetz` is solid (`langzeit.sitzt`).
        for (idx, tag) in [
            "2026-11-10T10:00:00+01:00",
            "2026-11-18T10:00:00+01:00",
            "2026-11-26T10:00:00+01:00",
        ]
        .iter()
        .enumerate()
        {
            log_event(json!({
                "art": "tutor_beleg",
                "id": format!("b-{idx}"),
                "sitzung": format!("s-{idx}"),
                "knoten": [k_sitzt.to_string()],
                "ergebnis": "richtig",
                "hilfe": 0,
                "form": "frage",
                "t": tag,
            }));
        }
        let Value::Object(probe) = json!({
            "art": "belastungsprobe",
            "objekt": k_sitzt.to_string(),
            "bestanden": true,
            "t": "2026-12-01T10:00:00+01:00",
        }) else {
            panic!()
        };
        crate::log::append(&v.path("fortschritt"), "pc", probe).unwrap();

        let res = frage(&v, "Elektrostatik", None, jetzt).unwrap();
        assert!(res
            .langzeit
            .sitzt
            .iter()
            .any(|k| k.titel == "Coulomb-Gesetz"));
        assert!(
            res.kurzzeit.nachgeprueft_fehlt.is_empty(),
            "stale vb_messung must not appear in kurzzeit.nachgeprueft_fehlt: {:?}",
            res.kurzzeit.nachgeprueft_fehlt
        );
        assert!(
            res.haenger.is_empty(),
            "stale vb_messung must not appear in haenger: {:?}",
            res.haenger
        );
        assert!(
            res.kuerzen_streichen.iter().any(|s| s == "Coulomb-Gesetz"),
            "stale vb_messung must not block kuerzen_streichen: {:?}",
            res.kuerzen_streichen
        );
    }

    #[test]
    fn wb_thema_override_and_vb_messung_ergebnis_stay_consistent_in_cortex_frage() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let jetzt = DateTime::parse_from_rfc3339("2026-12-09T12:00:00+01:00").unwrap();
        let fach_id = Id::new();
        let t1 = Id::new();
        let t2 = Id::new();
        let f = Document::new(fach_id, "fach", "T3");
        frontmatter::write(&v.path("faecher/t3/fach.md"), &f).unwrap();
        for (id, name, slug) in [(t1, "Alt", "alt"), (t2, "Neu", "neu")] {
            let mut d = Document::new(id, "thema", name);
            d.set("fach", fach_id.to_string());
            frontmatter::write(&v.path(&format!("faecher/t3/themen/{slug}.md")), &d).unwrap();
        }
        let log = |e: Value| {
            crate::log::append(
                &v.path(protokoll::ORDNER),
                "pc",
                e.as_object().unwrap().clone(),
            )
            .unwrap();
        };
        let plan = Id::new().to_string();
        let brett = Id::new().to_string();
        log(
            json!({"art":"wb_plan","brett":brett,"plan":plan,"ablauf":"uebung","thema":t1.to_string(),"t":"2026-12-08T10:00:00+01:00"}),
        );
        log(
            json!({"art":"wb_ansatz","brett":brett,"plan":plan,"schritt":0,"urteil":"allein","hilfe":0,"thema":t1.to_string(),"t":"2026-12-08T10:05:00+01:00"}),
        );
        log(
            json!({"art":"wb_thema","plan":plan,"thema":t2.to_string(),"t":"2026-12-08T10:10:00+01:00"}),
        );
        log(
            json!({"art":"vb_messung","vorbereitung":"V1","thema":t2.to_string(),"frage":"f1","text":"Ohm","ergebnis":"gekonnt","t":"2026-12-08T10:15:00+01:00"}),
        );

        let alt = frage(&v, "Alt", None, jetzt).unwrap();
        assert!(alt.kurzzeit.gerade_geuebt.is_empty());
        let neu = frage(&v, "Neu", None, jetzt).unwrap();
        assert!(!neu.kurzzeit.gerade_geuebt.is_empty());
        assert_eq!(neu.kurzzeit.nachgeprueft_sitzt, vec!["Ohm"]);
        assert!(neu.kurzzeit.nachgeprueft_fehlt.is_empty());
    }
}
