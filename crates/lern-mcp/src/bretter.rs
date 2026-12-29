//! The tutor on a board (B4): `brett_lege` puts a whole step on a board in one call, all or
//! nothing, and `brett_lesen` gives its state short. He gives no coordinates: the core lays his
//! elements (`bretter::platz`, 0.7). Every rule is the core's
//! (`lern_core::bretter`); its messages go to the model word for word, so it can mend its call.

use chrono::{DateTime, FixedOffset};
use lern_core::bretter::block::{self, Block};
use lern_core::bretter::{self, kacheln, platz, vorlagen, whiteboards, Wahl, Wer};
use lern_core::bruecke::{self, SpurNeu};
use lern_core::dateien;
use lern_core::log::Event;
use lern_core::tafeln::{self, Quelle};
use lern_core::{assembler_abgleich, buehne, pdf, pdf_notizen, Id};
use serde_json::{json, Map, Value};

use crate::schreiben::Wunsch;
use crate::werkzeuge::{pretty, ToolResult, Werkzeuge};

/// Events per call: a step, not a whole lecture.
const MAX_EREIGNISSE: usize = 50;

pub(crate) fn fehler(e: lern_core::Error) -> String {
    format!("Fehler: {e}")
}

/// An event from these pairs, without the ones that are not there.
pub(crate) fn ereignis(paare: &[(&str, &Value)]) -> Event {
    paare
        .iter()
        .filter(|(_, v)| !v.is_null())
        .map(|(k, v)| (k.to_string(), (*v).clone()))
        .collect()
}

fn liste<'a>(e: &'a Value, k: &str) -> ToolResult<&'a [Value]> {
    match &e[k] {
        Value::Null => Ok(&[]),
        Value::Array(a) => Ok(a),
        _ => Err(format!("Fehler: `{k}` ist eine Liste.")),
    }
}

/// An element of this call by its number (`1` is the first of `neu`), anything else as it is.
fn nummer(neu: &[String], v: &Value, feld: &str) -> ToolResult<Value> {
    let nr = match v {
        Value::Number(n) => n.as_u64(),
        Value::String(s) if s.len() <= 3 => s.parse().ok(),
        _ => None,
    };
    match nr {
        None => Ok(v.clone()),
        Some(n) => neu
            .get((n as usize).wrapping_sub(1))
            .map(|id| json!(id))
            .ok_or(format!(
                "Fehler: `{feld}` {n} ist kein Element dieses Aufrufs (1 bis {}).",
                neu.len()
            )),
    }
}

/// The block of `brett_block` (K2) from its `block`: a new ID, as `kacheln` the new elements and
/// the changed ones, numbers of new elements resolved to their IDs.
fn block_aus(e: &Value, neu: &[String]) -> ToolResult<Block> {
    let Value::Object(mut b) = e["block"].clone() else {
        return Err("Fehler: `block` fehlt, ein Objekt mit `schritte`.".into());
    };
    let mut kacheln: Vec<String> = neu.to_vec();
    for a in liste(e, "aendere")? {
        if let Some(id) = a["id"]
            .as_str()
            .filter(|id| !kacheln.iter().any(|k| k == id))
        {
            kacheln.push(id.to_string());
        }
    }
    b.insert("id".into(), Id::new().to_string().into());
    b.insert("kacheln".into(), json!(kacheln));
    if let Some(Value::Array(schritte)) = b.get_mut("schritte") {
        for (i, s) in schritte.iter_mut().enumerate() {
            let feld = format!("block.schritte[{i}]");
            // Not an object, or without `kachel`: serde names it below.
            let Some(k) = s.get("kachel") else {
                continue;
            };
            s["kachel"] = nummer(neu, k, &format!("{feld}.kachel"))?;
            let Some(Value::Array(zeiger)) = s.get_mut("zeiger") else {
                continue;
            };
            for (j, z) in zeiger.iter_mut().enumerate() {
                for ort in ["stelle", "nach"] {
                    if z[ort].is_object() {
                        let f = format!("{feld}.zeiger[{j}].{ort}.kachel");
                        z[ort]["kachel"] = nummer(neu, &z[ort]["kachel"], &f)?;
                    }
                }
            }
        }
    }
    block::aus_json(&b).map_err(|f| format!("Fehler: `block`: {f}"))
}

/// Makes `ausschnitt` calls fault-tolerant without weakening the core's log schema:
/// missing `bereich` defaults to the whole page, `[x, y, w, h]` converts to `{x, y, b, h}`,
/// and missing/blank `text` defaults to `<filename>, S. <page>`.
fn normalisiere_ausschnitt(el: &mut Map<String, Value>) -> ToolResult<()> {
    if el.get("art").and_then(Value::as_str) != Some("ausschnitt") {
        return Ok(());
    }
    match el.get("bereich") {
        None | Some(Value::Null) => {
            el.insert(
                "bereich".into(),
                json!({"x": 0.0, "y": 0.0, "b": 1.0, "h": 1.0}),
            );
        }
        Some(Value::Array(werte)) => {
            let [Some(x), Some(y), Some(b), Some(h)] = [
                werte.first().and_then(Value::as_f64),
                werte.get(1).and_then(Value::as_f64),
                werte.get(2).and_then(Value::as_f64),
                werte.get(3).and_then(Value::as_f64),
            ] else {
                return Err(
                    "Fehler: `bereich` als Liste braucht genau 4 Zahlen `[x, y, b, h]` (Anteile von 0 bis 1)."
                        .into(),
                );
            };
            if werte.len() != 4 || ![x, y, b, h].into_iter().all(f64::is_finite) {
                return Err(
                    "Fehler: `bereich` als Liste braucht genau 4 Zahlen `[x, y, b, h]` (Anteile von 0 bis 1)."
                        .into(),
                );
            }
            el.insert("bereich".into(), json!({"x": x, "y": y, "b": b, "h": h}));
        }
        Some(_) => {}
    }
    let text_leer = el
        .get("text")
        .and_then(Value::as_str)
        .is_none_or(|t| t.trim().is_empty());
    if text_leer {
        let quelle = el.get("quelle").and_then(Value::as_str).unwrap_or_default();
        let name: String = if quelle.is_empty() || quelle.parse::<Id>().is_ok() {
            "PDF-Ausschnitt".into()
        } else {
            lern_core::pdf::name_von(quelle).chars().take(200).collect()
        };
        let caption = match el.get("seite").and_then(Value::as_u64).filter(|&s| s > 0) {
            Some(seite) => format!("{name}, S. {seite}"),
            None => name,
        };
        el.insert("text".into(), Value::String(caption));
    }
    Ok(())
}

/// Validates a PDF reference (`herkunft`, `block.quelle`, `zeile.skript`) against local PDFs,
/// held-back exam rules and known page counts (BF-T21, Karte 3326).
pub(crate) fn pruefe_pdf_quelle(
    vault: &lern_core::Vault,
    quelle: &str,
    seite: Option<u32>,
    feld: &str,
) -> ToolResult<()> {
    let quelle = quelle.trim();
    if quelle.is_empty() {
        return Err(format!("Fehler: `{feld}` nennt kein PDF."));
    }
    let resolved = if quelle.parse::<Id>().is_ok() {
        bretter::ausschnitt_pdf(vault, quelle).map_err(fehler)?
    } else {
        quelle.to_string()
    };
    let verdeckt = lern_core::steuerung::zurueckgehaltene_pdfs(vault).map_err(fehler)?;
    if lern_core::steuerung::pdf_verdeckt(&verdeckt, &resolved) {
        return Err(format!(
            "Fehler: `{feld}` verweist auf ein verdecktes PDF („{resolved}“) einer zurückgehaltenen Prüfung."
        ));
    }
    let fund = pdf::fund(vault, &resolved).map_err(fehler)?.ok_or_else(|| {
        format!(
            "Fehler: `{feld}` nennt das PDF „{resolved}“, das im Vault nicht existiert. Nenne nur echte PDFs aus `suche`/`pdf_seiten`."
        )
    })?;
    if lern_core::steuerung::pdf_verdeckt(&verdeckt, &fund.quelle) {
        return Err(format!(
            "Fehler: `{feld}` verweist auf ein verdecktes PDF („{}“) einer zurückgehaltenen Prüfung.",
            fund.quelle
        ));
    }
    if let Some(s) = seite {
        if s == 0 {
            return Err(format!("Fehler: `{feld}.seite` zählt ab 1."));
        }
        let gesamt = lern_core::pdftext::kopf(vault, &lern_core::pdftext::index_pfad(&fund.quelle))
            .map(|k| k.seiten)
            .filter(|&n| n > 0)
            .or_else(|| pdf::seitenanzahl(&fund.pfad).ok());
        if let Some(max_seiten) = gesamt {
            if s > max_seiten {
                return Err(format!(
                    "Fehler: `{feld}` nennt Seite {s} in „{}“, aber das PDF hat nur {max_seiten} Seiten.",
                    fund.quelle
                ));
            }
        }
    }
    Ok(())
}

fn pruefe_herkunft_obj(vault: &lern_core::Vault, h: &Value, feld: &str) -> ToolResult<()> {
    let Some(obj) = h.as_object() else {
        return Ok(());
    };
    let Some(pdf) = obj.get("pdf").and_then(Value::as_str) else {
        return Ok(());
    };
    let seite = obj
        .get("seite")
        .and_then(Value::as_u64)
        .map(|n| u32::try_from(n).unwrap_or(u32::MAX));
    pruefe_pdf_quelle(vault, pdf, seite, feld)
}

fn pruefe_brett_pdf_quellen(
    vault: &lern_core::Vault,
    ereignisse: &[Event],
    block: Option<&Block>,
) -> ToolResult<()> {
    if let Some(q) = block.and_then(|b| b.quelle.as_ref()) {
        if let Some(pdf) = q.pdf.as_deref() {
            pruefe_pdf_quelle(vault, pdf, q.seite, "block.quelle")?;
        }
    }
    for ev in ereignisse {
        let obj = match ev.get("art").and_then(Value::as_str) {
            Some("brett_lege") => ev.get("element").and_then(Value::as_object),
            Some("brett_aendere") => ev.get("felder").and_then(Value::as_object),
            _ => None,
        };
        let Some(obj) = obj else {
            continue;
        };
        if let Some(h) = obj.get("herkunft") {
            pruefe_herkunft_obj(vault, h, "herkunft")?;
        }
        if let Some(zeilen) = obj.get("zeilen").and_then(Value::as_array) {
            for (i, z) in zeilen.iter().enumerate() {
                if let Some(h) = z.get("herkunft") {
                    pruefe_herkunft_obj(vault, h, &format!("zeilen[{i}].herkunft"))?;
                }
            }
        }
    }
    Ok(())
}

/// Derives missing `b`/`h` for an `ausschnitt` from the PDF page aspect ratio and `bereich`,
/// matching `app/src/brett/werkzeug.ts` (`AUSSCHNITT_B = 40`, `QUELLZEILE = 4`). Uses `ceil` so
/// the rendered canvas never overflows its stored height.
fn ergaenze_ausschnitt_groesse(vault: &lern_core::Vault, el: &mut Map<String, Value>) {
    const AUSSCHNITT_B: f64 = 40.0;
    const QUELLZEILE: f64 = 4.0;
    if el.get("art").and_then(Value::as_str) != Some("ausschnitt") {
        return;
    }
    let hat_b = el.get("b").and_then(Value::as_f64).filter(|&v| v > 0.0);
    let hat_h = el.get("h").and_then(Value::as_f64).filter(|&v| v > 0.0);
    if hat_b.is_some() && hat_h.is_some() {
        return;
    }
    let Some(quelle) = el.get("quelle").and_then(Value::as_str) else {
        return;
    };
    let Some(seite) = el
        .get("seite")
        .and_then(Value::as_u64)
        .and_then(|s| u32::try_from(s).ok())
        .filter(|&s| s > 0)
    else {
        return;
    };
    let Some(bereich) = el.get("bereich").and_then(Value::as_object) else {
        return;
    };
    let (Some(bb), Some(bh)) = (
        bereich
            .get("b")
            .and_then(Value::as_f64)
            .filter(|&v| v > 0.0),
        bereich
            .get("h")
            .and_then(Value::as_f64)
            .filter(|&v| v > 0.0),
    ) else {
        return;
    };
    let Ok(datei) = bretter::ausschnitt_pdf(vault, quelle) else {
        return;
    };
    let Ok(Some(fund)) = lern_core::pdf::fund(vault, &datei) else {
        return;
    };
    let Ok(format) = lern_core::pdf::seitenformat(&fund.pfad, seite) else {
        return;
    };
    let verhaeltnis = (bh * format) / bb;
    if !verhaeltnis.is_finite() || verhaeltnis <= 0.0 {
        return;
    }
    match (hat_b, hat_h) {
        (None, None) => {
            let h = (AUSSCHNITT_B * verhaeltnis).ceil().max(1.0) + QUELLZEILE;
            el.insert("b".into(), json!(AUSSCHNITT_B as i64));
            el.insert("h".into(), json!(h as i64));
        }
        (Some(b), None) => {
            let h = (b * verhaeltnis).ceil().max(1.0) + QUELLZEILE;
            el.insert("h".into(), json!(h as i64));
        }
        (None, Some(h)) => {
            let b = ((h - QUELLZEILE).max(1.0) / verhaeltnis).floor().max(1.0);
            el.insert("b".into(), json!(b as i64));
        }
        (Some(_), Some(_)) => {}
    }
}

/// The events of one call, in this order: `aendere`, `weg`, `elemente`, `verbinde`. New elements
/// and connections get their ID here; `verbinde` may name an element of this call by its number
/// (`1` is the first of `elemente`), and so may `neben`, `unter` and `an` of an element. The place
/// of the elements is set later, against the board ([`platz::lege`]). Returns the events and the
/// new IDs of elements and connections.
fn ereignisse(e: &Value) -> ToolResult<(Vec<Event>, Vec<String>, Vec<String>)> {
    let tutor = json!("tutor");
    let mut aus = Vec::new();
    for a in liste(e, "aendere")? {
        if let Some(k) = ["x", "y", "col", "row", "spanB", "spanH", "raster"]
            .iter()
            .find(|k| a["felder"].get(**k).is_some())
        {
            return Err(format!(
                "Fehler: `aendere` mit `{k}`: Den Platz bestimmt das Programm; verschieben kannst du nichts."
            ));
        }
        let art = json!("brett_aendere");
        aus.push(ereignis(&[
            ("art", &art),
            ("id", &a["id"]),
            ("felder", &a["felder"]),
            ("wer", &tutor),
        ]));
    }
    for id in liste(e, "weg")? {
        let art = json!("brett_weg");
        aus.push(ereignis(&[("art", &art), ("id", id), ("wer", &tutor)]));
    }
    let elemente = liste(e, "elemente")?;
    let (schritt, satz) = (&e["schritt"], &e["satz"]);
    if elemente.is_empty() && !(schritt.is_null() && satz.is_null()) {
        return Err(
            "Fehler: `schritt` und `satz` gehören zu `elemente`; ohne Elemente gibt es keinen Schritt."
                .into(),
        );
    }
    // What he says is spoken (0.6.5), on every way onto the board, not only in a block.
    if let Some(s) = satz.as_str() {
        block::sprechbar("satz", s).map_err(|f| format!("Fehler: {f}"))?;
    }
    // Always the program's: an ID of the model could hit one already taken or be no ULID. All
    // first, so a table can name the graph after it by its number (Nachtest 0.6, N5).
    let neu: Vec<String> = elemente.iter().map(|_| Id::new().to_string()).collect();
    for (i, el) in elemente.iter().enumerate() {
        let Value::Object(el) = el else {
            return Err(format!("Fehler: Element {} ist kein Objekt.", i + 1));
        };
        let mut el = el.clone();
        el.insert("id".into(), neu[i].clone().into());
        normalisiere_ausschnitt(&mut el)?;
        let tabelle = el.get("art").and_then(Value::as_str) == Some("tabelle");
        if let Some(g) = el.get("graph").filter(|_| tabelle) {
            let g = nummer(&neu, g, &format!("elemente[{i}].graph"))?;
            el.insert("graph".into(), g);
        }
        // E2: a line puts in a side formula laid in the same call, named by its number.
        if let Some(Value::Array(zeilen)) = el.get_mut("zeilen") {
            for (j, z) in zeilen.iter_mut().enumerate() {
                if let Some(v) = z.get("einsetzen").filter(|v| !v.is_null()).cloned() {
                    z["einsetzen"] =
                        nummer(&neu, &v, &format!("elemente[{i}].zeilen[{j}].einsetzen"))?;
                }
            }
        }
        for k in ["neben", "unter", "an"] {
            if let Some(v) = el.get(k).filter(|v| !v.is_null()) {
                let v = nummer(&neu, v, &format!("elemente[{i}].{k}"))?;
                el.insert(k.into(), v);
            }
        }
        // The sentence of a step once, with its first element.
        let satz = if i == 0 { satz } else { &Value::Null };
        let art = json!("brett_lege");
        aus.push(ereignis(&[
            ("art", &art),
            ("element", &Value::Object(el)),
            ("schritt", schritt),
            ("satz", satz),
            ("wer", &tutor),
        ]));
    }
    let mut verbunden = Vec::new();
    for v in liste(e, "verbinde")? {
        let ende = |k: &str| nummer(&neu, &v[k], &format!("verbinde.{k}"));
        let id = Id::new().to_string();
        let art = json!("brett_verbinde");
        aus.push(ereignis(&[
            ("art", &art),
            ("id", &json!(id)),
            ("von", &ende("von")?),
            ("nach", &ende("nach")?),
            ("text", &v["text"]),
            ("seite", &v["seite"]),
            ("wer", &tutor),
        ]));
        verbunden.push(id);
    }
    if aus.is_empty() {
        return Err(
            "Fehler: Nichts zu tun: `elemente`, `verbinde`, `aendere` oder `weg` angeben.".into(),
        );
    }
    if aus.len() > MAX_EREIGNISSE {
        return Err(format!(
            "Fehler: Höchstens {MAX_EREIGNISSE} Änderungen je Aufruf; teil es in Schritte."
        ));
    }
    Ok((aus, neu, verbunden))
}

/// Test-only hook for test point 26: runs the first formula of a `brett_lege`/`brett_aendere`
/// event (`rechnung` rows or `formel`/`zeile`) through `schalter` before validation runs.
fn test_kaputte_formel(
    vault: &lern_core::Vault,
    ereignisse: &mut [Event],
    mut schalter: impl FnMut(&lern_core::Vault, &str) -> String,
) {
    for ev in ereignisse {
        let feld = match ev.get("art").and_then(Value::as_str) {
            Some("brett_lege") => "element",
            Some("brett_aendere") => "felder",
            _ => continue,
        };
        let Some(obj) = ev.get_mut(feld).and_then(Value::as_object_mut) else {
            continue;
        };
        if let Some(zeilen) = obj.get_mut("zeilen").and_then(Value::as_array_mut) {
            for z in zeilen {
                for k in ["links", "rechts"] {
                    if let Some(s) = z.get(k).and_then(Value::as_str) {
                        let neu = schalter(vault, s);
                        if neu != s {
                            z[k] = Value::String(neu);
                            return;
                        }
                    }
                }
            }
        }
        if let Some(s) = obj.get("formel").and_then(Value::as_str) {
            let neu = schalter(vault, s);
            if neu != s {
                obj.insert("formel".into(), Value::String(neu));
                return;
            }
        }
    }
}

/// The whiteboard the app shows, on the page or on its left side.
fn offenes(wo: Option<&lern_core::wobinich::WoBinIch>) -> Option<String> {
    let brett = |b: &Option<buehne::Befehl>| match b {
        Some(buehne::Befehl::Brett { brett, .. }) => Some(brett.clone()),
        _ => None,
    };
    let z = wo?.app.as_ref()?;
    brett(&z.buehne).or_else(|| z.links.as_ref().and_then(|l| brett(&l.buehne)))
}

impl Werkzeuge {
    /// The board named by `brett`, else the one open in the app, else the one of the lesson hour:
    /// of `lektion` or the lesson open in the app, else of `thema` and today, else a new free one
    /// when the app is there and shows none, else today's free board ([`bretter::der_stunde`]).
    /// `neues_whiteboard`, and `thema` in the app, always make a new one.
    fn brett_wahl(&self, e: &Value, jetzt: DateTime<FixedOffset>) -> ToolResult<Wahl> {
        if let Some(id) = e["brett"].as_str().filter(|s| !s.trim().is_empty()) {
            return bretter::fuer_tutor(&self.vault, id)
                .map(Wahl::Da)
                .map_err(fehler);
        }
        let wo = lern_core::wobinich::wo_bin_ich(&self.vault, jetzt).ok();
        let app = wo.as_ref().is_some_and(|w| w.app.is_some());
        let thema = e["thema"].as_str();
        // A new topic, and in the app every `thema` but that of the open one, gets a new
        // whiteboard, never another one that is there (Z1b, test point 26: one of the test vault
        // of that day was taken over).
        let neu = e["neues_whiteboard"] == true;
        if e["lektion"].is_null() && (neu || (app && thema.is_some())) {
            let offen =
                offenes(wo.as_ref()).and_then(|id| bretter::fuer_tutor(&self.vault, &id).ok());
            // The empty whiteboard „+“ just made is the new one (Z1d, E2: the tutor made a
            // second); an empty board of a lesson is not, nor one cleared after a block.
            let leer = |k: &bretter::BrettKopf| {
                k.lektion.is_none()
                    && bretter::lesen(&self.vault, &k.id).is_ok_and(|st| st.elemente.is_empty())
                    && bretter::protokoll::lesen(&self.vault, Some(&k.id))
                        .is_ok_and(|log| !log.iter().any(|e| e["art"] == "wb_block"))
            };
            if let Some(k) =
                offen.filter(|k| leer(k) || (!neu && k.thema.as_deref() == thema.map(str::trim)))
            {
                return Ok(Wahl::Da(k));
            }
            return bretter::neues_zum_thema(&self.vault, thema, jetzt).map_err(fehler);
        }
        let lektion = match (e["lektion"].as_str(), thema) {
            (Some(l), _) => Some(l.to_string()),
            (None, Some(_)) => None,
            (None, None) => {
                // The board he looks at (audit 0.6, finding 6): with two of a day or one of
                // yesterday open, the hour's rule would pick another or make a new one.
                let offen = offenes(wo.as_ref());
                if let Some(k) = offen.and_then(|id| bretter::fuer_tutor(&self.vault, &id).ok()) {
                    return Ok(Wahl::Da(k));
                }
                let laufend = wo.and_then(|w| w.laufend).map(|l| l.lektion.id);
                // The app shows no board (Nachtest 0.6, N1): a new question gets a new
                // whiteboard, not today's first. Without the app, today's free board as before.
                if app && laufend.is_none() {
                    return Ok(bretter::neues_freies(jetzt));
                }
                laufend
            }
        };
        bretter::der_stunde(&self.vault, lektion.as_deref(), thema, jetzt).map_err(fehler)
    }

    /// While the app shows a whiteboard, the tutor writes on no other and renames no other (Z1b,
    /// test point 26: API wrote the new topic on one of the vault and gave it the topic's name).
    /// The bridge (Claude from outside) keeps naming any board, the tutor one he made this answer.
    fn nur_das_offene(
        &self,
        id: &str,
        _w: &Wunsch,
        jetzt: DateTime<FixedOffset>,
    ) -> ToolResult<()> {
        if !self.klick {
            return Ok(());
        }
        let wo = lern_core::wobinich::wo_bin_ich(&self.vault, jetzt).ok();
        let eigenes = self.angelegt.iter().any(|a| a == id);
        let Some(o) = offenes(wo.as_ref()).filter(|o| o != id && !eigenes) else {
            return Ok(());
        };
        Err(format!(
            "Fehler: In der App ist das Whiteboard `{o}` offen, nicht `{id}`. Auf ein anderes legst du nichts und benennst keines um: ohne `brett` geht es aufs offene, ein neues Thema mit `neues_whiteboard: true` auf ein neues."
        ))
    }

    /// The call without its `brett` when that names another board than the open one (0.8, S5:
    /// 9 of 58 refusals). On another one he would not see it; the open one is where it belongs.
    fn aufs_offene(&self, e: &Value, w: &Wunsch, jetzt: DateTime<FixedOffset>) -> Option<Value> {
        let id = e["brett"].as_str()?;
        self.nur_das_offene(id, w, jetzt).err()?;
        let mut e = e.clone();
        e.as_object_mut()?.remove("brett");
        Some(e)
    }

    pub fn brett_lege(&self, e: &Value, w: &Wunsch) -> ToolResult {
        // D2 (0.8.55): the four field boxes first, so the numbers 1–4 are Feld A–D.
        let mut e = e.clone();
        if e["vier_felder"].as_bool() == Some(true) {
            let mut els = bretter::felder::vier_felder();
            els.extend(liste(&e, "elemente")?.iter().cloned());
            e["elemente"] = els.into();
        }
        let e = &e;
        let (ereignisse, elemente, verbindungen) = ereignisse(e)?;
        self.brett_schreiben(e, w, ereignisse, elemente, verbindungen, None, None)
    }

    /// KW9: an old tile that solved something (named on the slip, „Kacheln zum Holen“) is laid
    /// beside the main tile of the current dot as a side tile `erinnerung`, sand-coloured and
    /// joined to it. A copy: the old board stays as it is. The tutor reads no logs for it.
    pub fn kachel_hole(&self, e: &Value, w: &Wunsch) -> ToolResult {
        let von = e["von_brett"]
            .as_str()
            .ok_or("Fehler: `von_brett` fehlt.")?;
        let id = e["kachel"].as_str().ok_or("Fehler: `kachel` fehlt.")?;
        // Withheld exam/lesson boards must never be copied from.
        let quelle = bretter::fuer_tutor(&self.vault, von).map_err(fehler)?;
        let stand = bretter::lesen(&self.vault, &quelle.id).map_err(fehler)?;
        let alt = stand
            .elemente
            .iter()
            .find(|l| l.element.get("id").and_then(Value::as_str) == Some(id))
            .ok_or_else(|| {
                format!(
                    "Fehler: Auf dem Whiteboard `{}` liegt keine Kachel `{id}`.",
                    quelle.id
                )
            })?;
        let mut el = alt.element.clone();
        // Place and ties belong to the old board; the core places the copy and gives it an ID.
        for k in ["id", "x", "y", "neben", "unter", "an", "graph"]
            .into_iter()
            .chain(bretter::matrix::FELDER.iter().copied())
        {
            el.remove(k);
        }
        let mut aufruf = json!({ "elemente": [Value::Object(el)] });
        if let Some(b) = e["brett"].as_str() {
            aufruf["brett"] = json!(b);
        }
        // KW14: the evening round shows the tile without a lesson; the copy lies free.
        if e["runde"].as_bool() == Some(true) {
            aufruf["runde"] = json!(true);
        }
        let (ereignisse, elemente, verbindungen) = ereignisse(&aufruf)?;
        // Where it comes from and when the old tile was laid, for the label on the new one.
        let mut extra = Map::new();
        extra.insert("von_brett".into(), quelle.id.clone().into());
        extra.insert("von_kachel".into(), id.into());
        if let Some(am) = bretter::wirkt::angelegt_am(&self.vault, &quelle.id, id) {
            extra.insert("am".into(), am.into());
        }
        self.brett_schreiben_als(
            &aufruf,
            w,
            ereignisse,
            elemente,
            verbindungen,
            None,
            None,
            Some(extra),
        )
    }

    /// KW14: the topics of a subject to bring back in the evening, each with its tile to fetch.
    pub fn vergessen(&self, e: &Value) -> ToolResult {
        let heute = chrono::Local::now().date_naive();
        // KW14c: without `fach` the core chooses it (most topics, then the nearest exam).
        let (fach, liste) = match e["fach"].as_str() {
            Some(f) => (
                Some(f.to_string()),
                bretter::vergessen::liste(&self.vault, f, heute).map_err(fehler)?,
            ),
            None => match bretter::vergessen::fach_waehlen(&self.vault, heute).map_err(fehler)? {
                Some((f, l)) => (Some(f), l),
                None => (None, Vec::new()),
            },
        };
        let hinweis = if liste.is_empty() {
            "Nichts Vergessenes: Sag ihm das in einem Satz."
        } else {
            "Je Thema: `kachel_hole` mit `von_brett`, `kachel` und `runde: true`, dann eine Frage mit `frage_offen`, seine Antwort mit `frage_bewerten` und `thema`. Nichts neu bauen."
        };
        pretty(&json!({ "fach": fach, "themen": liste, "hinweis": hinweis }))
    }

    fn kachel_ziel(&self, art: &str, ziel: &str) -> ToolResult<(&'static str, String)> {
        if art == "brett" {
            return bretter::fuer_tutor(&self.vault, ziel)
                .map(|k| ("titel", k.titel))
                .map_err(fehler);
        }
        let id = ziel
            .parse()
            .map_err(|_| "Fehler: `ziel` ist die feste `kennung` aus `datei_finden`.")?;
        dateien::tutor::finde(&self.vault, id)
            .map(|f| ("pfad", f.datei.pfad))
            .map_err(fehler)
    }

    /// A block (K2, 0.6): its new and changed tiles and the block in one call. The tiles, their
    /// formulas and the sentences are checked before anything is written; a refusal goes back to
    /// the tutor word for word, so nothing broken ever shows.
    pub fn brett_block(&self, e: &Value, w: &Wunsch) -> ToolResult {
        self.block_legen(e, w, None)
    }

    /// Mitspielen (0.8, S5): the board and block a call would make, as the tutor's `trocken` run,
    /// for the app to play while the real call is still being written (`bretter::vorab`). A block
    /// that would make a new whiteboard comes on a board with an empty `id` (0.8, N3): nearly every
    /// new question in free learning makes one.
    pub fn brett_vorschau(&self, e: &Value) -> Result<(bretter::BrettStand, Block), String> {
        let mut als_tutor = self.clone();
        als_tutor.klick = true;
        let w = Wunsch {
            trocken: true,
            client: Some(crate::tutor::CLIENT.into()),
            ..Wunsch::default()
        };
        let mut aus = None;
        als_tutor.block_legen(e, &w, Some(&mut aus))?;
        aus.ok_or_else(|| "Fehler: Der Aufruf hat keinen Block.".into())
    }

    fn block_legen(
        &self,
        e: &Value,
        w: &Wunsch,
        vorschau: Option<&mut Option<(bretter::BrettStand, Block)>>,
    ) -> ToolResult {
        let mut e = e.clone();
        if let Value::Object(m) = &mut e {
            block::richte_aufruf(m).map_err(|f| format!("Fehler: {f}"))?;
        }
        let e = &e;
        // Not in its schema: a block has a sentence per step, and these would lie beside it.
        if let Some(k) = ["schritt", "satz"].into_iter().find(|k| !e[*k].is_null()) {
            return Err(format!(
                "Fehler: `brett_block` kennt `{k}` nicht; den Satz hat jeder Schritt in `block.schritte`."
            ));
        }
        if let Some(key) = e["vorlage"].as_str() {
            if vorlagen::finde(key).is_none() {
                let keys: Vec<String> = vorlagen::alle().into_iter().map(|v| v.key).collect();
                return Err(format!(
                    "Fehler: Keine Vorlage „{key}“, nur {} (`kachel_vorlagen`).",
                    keys.join(", ")
                ));
            }
        }
        // Checked here: after the block is written a refusal could not take it back.
        if let Some(f) = e.get("feedback").filter(|f| !f.is_null()) {
            let n = f.as_str().map_or(0, |t| t.trim().chars().count());
            if !(1..=2000).contains(&n) {
                return Err("Fehler: `feedback` sind seine Worte, 1 bis 2000 Zeichen.".into());
            }
        }
        let mut lege = e.clone();
        if let Value::Object(m) = &mut lege {
            m.remove("block");
        }
        let tut = ["elemente", "aendere", "weg", "verbinde"]
            .iter()
            .any(|k| !lege[k].is_null());
        let (ereignisse, elemente, verbindungen) = if tut {
            ereignisse(&lege)?
        } else {
            Default::default()
        };
        let block = block_aus(e, &elemente)?;
        self.brett_schreiben(
            e,
            w,
            ereignisse,
            elemente,
            verbindungen,
            Some(block),
            vorschau,
        )
    }

    #[allow(clippy::too_many_arguments)]
    fn brett_schreiben(
        &self,
        e: &Value,
        w: &Wunsch,
        ereignisse: Vec<Event>,
        elemente: Vec<String>,
        verbindungen: Vec<String>,
        block: Option<Block>,
        vorschau: Option<&mut Option<(bretter::BrettStand, Block)>>,
    ) -> ToolResult {
        self.brett_schreiben_als(
            e,
            w,
            ereignisse,
            elemente,
            verbindungen,
            block,
            vorschau,
            None,
        )
    }

    /// [`Self::brett_schreiben`]; `erinnerung` (KW9, `kachel_hole`): the one new tile is an old one
    /// fetched back and lies beside the main tile as a side tile of that kind; its fields (origin,
    /// day of the old tile, KW9b) go into the `wb_nebenkachel`.
    #[allow(clippy::too_many_arguments)]
    fn brett_schreiben_als(
        &self,
        e: &Value,
        w: &Wunsch,
        mut ereignisse: Vec<Event>,
        elemente: Vec<String>,
        verbindungen: Vec<String>,
        mut block: Option<Block>,
        vorschau: Option<&mut Option<(bretter::BrettStand, Block)>>,
        erinnerung: Option<Map<String, Value>>,
    ) -> ToolResult {
        let werkzeug = if erinnerung.is_some() {
            "kachel_hole"
        } else if block.is_some() {
            "brett_block"
        } else {
            "brett_lege"
        };
        self.schreiben_frei(w)?;
        let _sperre = self.sperre(w)?;
        // After the write checks, so a refused call does not use up the one-shot switch.
        test_kaputte_formel(
            &self.vault,
            &mut ereignisse,
            lern_core::testvault::kaputte_formel,
        );
        let jetzt = chrono::Local::now().fixed_offset();
        let gerichtet = self.aufs_offene(e, w, jetzt);
        let e = gerichtet.as_ref().unwrap_or(e);
        let wahl = self.brett_wahl(e, jetzt)?;
        let einschub = match &e["einschub"] {
            Value::Null => None,
            wert => Some(wert.as_str().ok_or("Fehler: `einschub` braucht eine ID.")?),
        };
        let anker = if let Some(einschub) = einschub {
            let id = wahl
                .id()
                .ok_or("Fehler: Ein Einschub braucht das laufende Whiteboard.")?;
            if block.is_none() || elemente.len() != 1 || ereignisse.len() != 1 {
                return Err("Fehler: Zeichne genau eine neue Kachel für den Einschub.".into());
            }
            let platz = bretter::plan::zwischen::platz_zum_zeichnen(&self.vault, id, einschub)
                .map_err(fehler)?;
            let event = &mut ereignisse[0];
            event.insert("einschub".into(), einschub.into());
            Some(platz)
        } else {
            None
        };
        let mut neben = Vec::new();
        let mut anker = anker;
        let mut legt_theorie = false;
        if let Some(id) = wahl.id() {
            self.nur_das_offene(id, w, jetzt)?;
            // KW4: a new tile in between lies beside the main tile, placed and numbered by the
            // core; „Mach das anders“ (`feedback`) redraws one in the lesson (test points 42, 51).
            if let Some(extra) = &erinnerung {
                match bretter::plan::erinnerung(&self.vault, id, &mut ereignisse).map_err(fehler)? {
                    Some(mut n) => {
                        n.extend(extra.clone());
                        neben.push(n);
                    }
                    None if e["runde"].as_bool() == Some(true) => {}
                    None => {
                        return Err("Fehler: Eine Erinnerung legst du nur in einer laufenden Lektion, nach dem ersten Block des Punkts, neben die Hauptkachel.".into());
                    }
                }
            } else if einschub.is_none() && e["feedback"].is_null() {
                neben.extend(
                    bretter::plan::nebenkachel(&self.vault, id, &mut ereignisse).map_err(fehler)?,
                );
                // KW7 + #1621: theory column goes directly LEFT of its task sheet, shifting right.
                let (u_neben, u_anker) =
                    bretter::uebung::nebenkacheln_mit_platz(&self.vault, id, &mut ereignisse)
                        .map_err(fehler)?;
                legt_theorie = u_neben.iter().any(|n| {
                    matches!(
                        n.get("sorte").and_then(Value::as_str),
                        Some("vertiefung" | "frage")
                    )
                });
                neben.extend(u_neben);
                if anker.is_none() {
                    anker = u_anker;
                }
            }
            if let Some(b) = &mut block {
                bretter::plan::ergaenze_block(&self.vault, id, b).map_err(fehler)?;
                if einschub.is_none() {
                    bretter::plan::ersetze_falsch(&self.vault, id, b, &mut ereignisse)
                        .map_err(fehler)?;
                }
            }
        }
        // Z3-K, test point 50: every block records its precision (default `normal` when neither
        // the request nor a lesson style set one).
        if let Some(b) = &mut block {
            b.genauigkeit
                .get_or_insert(bretter::arten::Genauigkeit::Normal);
        }
        // The place of each new element, by what lies and is shown (0.7, G2); what this call
        // takes away is in nobody's way.
        let vorher = wahl
            .id()
            .map(|id| bretter::lesen(&self.vault, id).map_err(fehler))
            .transpose()?;
        let mut liegt = vorher.as_ref().map_or_else(Vec::new, |st| {
            platz::liegt(st, &bretter::gezeigt(&self.vault, &st.id, jetzt))
        });
        // #1621: reflect rightward column shifts from `nebenkacheln_mit_platz` in `liegt` so
        // `platz::lege_am` sees the newly freed left column beside the task sheet.
        for ev in &ereignisse {
            if ev.get("art").and_then(Value::as_str) != Some("brett_aendere") {
                continue;
            }
            let Some(id) = ev.get("id").and_then(Value::as_str) else {
                continue;
            };
            let Some(nx) = ev
                .get("felder")
                .and_then(|f| f.get("x"))
                .and_then(Value::as_f64)
            else {
                continue;
            };
            if let Some(l) = liegt.iter_mut().find(|l| l.id == id) {
                l.kiste[0] = nx;
            }
        }
        liegt.retain(|l| !liste(e, "weg").is_ok_and(|w| w.iter().any(|id| *id == l.id)));
        // KW2: the room a lesson keeps for its steps to come is taken too (except when filling a
        // theory slot in an exercise, or `a2` would be pushed down below its own placeholder).
        let mut reservierte_buchstaben = std::collections::BTreeSet::new();
        let mut plan_auto_matrix = None;
        if let Some(st) = &vorher {
            if !legt_theorie {
                let (frei, buchstaben) =
                    bretter::plan::freigehalten_mit_buchstaben(&self.vault, &st.id)
                        .map_err(fehler)?;
                liegt.extend(frei.into_iter().filter(|l| Some(l.kiste) != anker));
                reservierte_buchstaben = buchstaben;
            }
            if block.is_some() && anker.is_none() {
                if let Some(plan) = bretter::plan::stand(&self.vault, &st.id).map_err(fehler)? {
                    if plan.ablauf == "lektion" {
                        let hat_matrix = plan.schritte.iter().any(|s| {
                            s.weg.as_ref().is_some_and(|w| w.matrix.is_some())
                                || s.teile
                                    .iter()
                                    .any(|t| t.weg.as_ref().is_some_and(|w| w.matrix.is_some()))
                        });
                        plan_auto_matrix = Some(hat_matrix);
                    }
                }
            }
        }
        for a in liste(e, "aendere")? {
            let ist_text = liegt.iter().any(|l| a["id"] == l.id && l.art == "text");
            if let Some(t) = a["felder"]["text"].as_str().filter(|_| ist_text) {
                platz::pruefe_merksatz(t).map_err(|f| format!("Fehler: `aendere`: {f}"))?;
            }
        }
        // FG1: formulas laid together in one `brett_lege` stand as rows of one tile, sized as one
        // by the placing below (a block folded its own in `richte_aufruf`).
        if block.is_none() {
            if let Some(neu) = bretter::formeln_falten(wahl.frei(), &ereignisse) {
                ereignisse = neu;
            }
        }
        let mut neue = ereignisse
            .iter_mut()
            .filter(|ev| ev.get("art").and_then(Value::as_str) == Some("brett_lege"))
            .filter_map(|ev| ev.get_mut("element").and_then(Value::as_object_mut))
            .collect::<Vec<_>>();
        for el in &mut neue {
            ergaenze_ausschnitt_groesse(&self.vault, el);
        }
        let lag = vorher.as_ref().map_or(&[][..], |st| &st.elemente[..]);
        bretter::felder::in_felder(lag, &liegt, &mut neue).map_err(|f| format!("Fehler: {f}"))?;
        let neue_ref: Vec<&serde_json::Map<String, Value>> = neue.iter().map(|m| &**m).collect();
        block::pruefe_skizze(&neue_ref).map_err(|f| format!("Fehler: {f}"))?;
        // D2 (0.8.55): a hint, the move is written anyway; a fetched tile is no drawing of his.
        let didaktik = if erinnerung.is_none() {
            bretter::felder::zug_hinweise(&neue_ref)
        } else {
            Vec::new()
        };
        match anker {
            Some(platz) => platz::lege_am(liegt, neue, platz),
            None if block.is_some() => platz::lege_block(
                liegt,
                neue,
                vorher.as_ref(),
                &reservierte_buchstaben,
                plan_auto_matrix,
            ),
            None => platz::lege(liegt, neue),
        }
        .map_err(|f| format!("Fehler: {f}"))?;
        // K3: the mark of each formula as the subject's exam allows; the tutor's own mark stays.
        let modus = bretter::formel::formelsammlung(&self.vault, &wahl).map_err(fehler)?;
        bretter::formel::marken(modus.as_deref(), vorher.as_ref(), &mut ereignisse)
            .map_err(|f| format!("Fehler: {f}"))?;
        // The core checks kinds and cycles for everyone. Any MCP caller may link only what
        // the tutor is allowed to read, including when copying or changing a tile's target.
        for ev in &ereignisse {
            let (art, ziel) = match ev["art"].as_str() {
                Some("brett_lege") => (
                    ev["element"]["art"].as_str(),
                    ev["element"]["ziel"].as_str(),
                ),
                Some("brett_aendere")
                    if ev.get("felder").is_some_and(|f| f["ziel"].is_string()) =>
                {
                    (
                        vorher.as_ref().and_then(|st| {
                            st.elemente
                                .iter()
                                .find(|l| l.element.get("id") == ev.get("id"))
                                .and_then(|l| l.element.get("art")?.as_str())
                        }),
                        ev["felder"]["ziel"].as_str(),
                    )
                }
                _ => continue,
            };
            if let (Some(art), Some(ziel)) = (art, ziel) {
                if kacheln::MIT_ZIEL.contains(&art) {
                    self.kachel_ziel(art, ziel)?;
                }
            }
        }
        // Checked before anything is made: a refused step leaves no empty board behind.
        let danach = bretter::pruefen(&self.vault, wahl.id(), &ereignisse).map_err(fehler)?;
        // Enforce Matrix-Raster invariants (BF-T12) as a delta against `vorher` so legacy boards remain editable.
        let vorher_befunde = vorher
            .as_ref()
            .map(|st| assembler_abgleich::aus_stand(st, Vec::new()).befunde)
            .unwrap_or_default();
        let neu_befunde: Vec<String> = assembler_abgleich::aus_stand(&danach, Vec::new())
            .befunde
            .into_iter()
            .filter(|b| !vorher_befunde.contains(b))
            .collect();
        if !neu_befunde.is_empty() {
            return Err(format!("Fehler: Matrix-Raster: {}", neu_befunde.join(" ")));
        }
        if let Some(b) = &mut block {
            // `aendere` may name a connection (audit 0.6, finding 21); the block's tiles are elements.
            b.kacheln
                .retain(|k| !danach.verbindungen.iter().any(|v| v.id == *k));
            block::pruefe(&danach, b).map_err(|g| format!("Fehler: `block` abgelehnt: {g}"))?;
            if let Some(id) = wahl.id() {
                bretter::uebung::pruefe_block(&self.vault, id, &danach, b).map_err(fehler)?;
            }
            // A board still to be made has no block yet.
            let gleich = match wahl.id() {
                Some(_) => bretter::protokoll::gleicher_block(&self.vault, &danach, b),
                None => Ok(None),
            };
            if let Some(alt) = gleich.map_err(fehler)? {
                return Err(format!(
                    "Fehler: Dieser Block liegt schon auf dem Whiteboard (`{alt}`): dieselben Sätze zu denselben Kacheln. Leg ihn nicht noch einmal: Fehlt etwas, kommt ein neuer Block mit anderem Inhalt, sonst sag in einem Satz, dass es das war. Will der Nutzer es noch einmal, sag es mit anderen Worten."
                ));
            }
        }
        // K3, also for `brett_lege`; after the block, whose own checks name more.
        bretter::formel::pruefe_ereignisse(&danach, &ereignisse)
            .map_err(|f| format!("Fehler: {f}"))?;
        pruefe_brett_pdf_quellen(&self.vault, &ereignisse, block.as_ref())?;
        if w.trocken {
            if let Some(v) = vorschau {
                *v = block.map(|b| (danach, b));
            }
            return pretty(&json!({ "gespeichert": false, "trocken": true }));
        }
        let neu = wahl.id().is_none();
        // Capture the open board before creating a new one, so a just-started free plan moves with
        // the new whiteboard (Z3-K, test point 12).
        let vorher_offen = neu
            .then(|| {
                lern_core::wobinich::wo_bin_ich(&self.vault, jetzt)
                    .ok()
                    .and_then(|wo| offenes(Some(&wo)))
            })
            .flatten();
        // He just started writing (test finding 1): a new board without a lesson is a whiteboard,
        // takes its topic as name and stands in the overview, also with a `thema` (Nachtest
        // 0.6, N2). Without a Cortex: the tutor would only guess one (test F12).
        let kopf = match wahl {
            Wahl::Neu {
                titel,
                thema,
                lektion: None,
            } => whiteboards::anlegen_frei(&self.vault, &titel, thema.as_deref(), jetzt),
            wahl => wahl.anlegen(&self.vault),
        }
        .map_err(fehler)?;
        if let Some(alt) = vorher_offen.filter(|alt| alt != &kopf.id) {
            let _ = bretter::plan::uebernehme_frei(&self.vault, &alt, &kopf.id, jetzt);
        }
        // The trail before the log, as with every log of the bridge: lines cannot be taken back.
        // A new board is made first so the trail names its ID, and goes again without its line.
        let spur = SpurNeu {
            werkzeug: werkzeug.into(),
            aktion: if neu { "neu" } else { "geaendert" }.into(),
            pfad: kopf.ordner.clone(),
            id: Some(kopf.id.clone()),
            client: w.client.clone(),
            ..SpurNeu::default()
        };
        if let Err(e) = lern_core::bruecke::spur_anhaengen(&self.vault, &spur) {
            // One in a Cortex has its file already: it stays, empty. One without goes; its
            // `wb_angelegt` stays in the log, `liste` only takes boards that are there.
            if neu && kopf.cortex.is_none() {
                let _ = lern_core::atomic::remove_dir_all(&self.vault.root().join(&kopf.ordner));
            }
            return Err(format!("Fehler (Spur): {e} Es wurde nichts gelegt."));
        }
        bretter::anhaengen_alle(&self.vault, &kopf.id, ereignisse, jetzt).map_err(fehler)?;
        for n in neben {
            bretter::protokoll::schreibe(&self.vault, n, jetzt)
                .map_err(|f| format!("Fehler: {f} Die Kachel liegt, ohne Nummer."))?;
        }
        if let Some(b) = &block {
            let mut ev = bretter::protokoll::block_ereignis(b, &kopf.id);
            let dauer_ms = self
                .seit_ms
                .map_or(0, |s| (jetzt.timestamp_millis() - s).max(0) as u64);
            ev.insert("dauer_ms".into(), dauer_ms.into());
            // Checked above against the same state; this only fails if the board changed between.
            bretter::protokoll::schreibe(&self.vault, ev, jetzt).map_err(|f| {
                format!("Fehler: {f} Die Kacheln liegen, der Block wurde nicht gezeigt.")
            })?;
            // The name comes from the first topic (K1). The block is shown already; a file in the
            // Datei-Vault that cannot be renamed must not turn it into a failure.
            if let Some(t) = &b.thema {
                let _ = whiteboards::thema_als_name(&self.vault, &kopf.id, t, jetzt);
            }
            if !e["vorlage"].is_null() {
                let kachel = elemente.first().map_or(Value::Null, |k| json!(k));
                let art = json!("wb_vorlage");
                let brett = json!(kopf.id);
                let ev = ereignis(&[
                    ("art", &art),
                    ("brett", &brett),
                    ("vorlage", &e["vorlage"]),
                    ("kachel", &kachel),
                ]);
                bretter::protokoll::schreibe(&self.vault, ev, jetzt)
                    .map_err(|f| format!("Fehler: {f} Der Block ist gezeigt."))?;
            }
            // „Mach das anders“ (K5): his words, with the tile he meant (the first one changed).
            if !e["feedback"].is_null() {
                let kachel = match e["aendere"][0]["id"].as_str() {
                    Some(id) => json!(id),
                    None => elemente.first().map_or(Value::Null, |k| json!(k)),
                };
                let ev = ereignis(&[
                    ("art", &json!("wb_feedback")),
                    ("brett", &json!(kopf.id)),
                    ("cortex", &json!(kopf.cortex)),
                    ("text", &e["feedback"]),
                    ("kachel", &kachel),
                ]);
                bretter::protokoll::schreibe(&self.vault, ev, jetzt)
                    .map_err(|f| format!("Fehler: {f} Der Block ist gezeigt."))?;
            }
        }
        // Read again: the topic may just have named it, and the page shows the name the stage sends
        // (test finding 14).
        let kopf = bretter::fuer_tutor(&self.vault, &kopf.id).unwrap_or(kopf);
        // Written either way; a failure to send costs only the opening in the tutor window (B6).
        let _ = lern_core::buehne::brett_zeigen(&self.vault, &kopf, jetzt);
        let mut a = json!({
            "gespeichert": true,
            "brett": kopf.id,
            "titel": kopf.titel,
            "neu": neu,
            "elemente": elemente,
            "verbindungen": verbindungen,
        });
        // Formulas folded into one tile (WB2 `rechnung`, FG1 `formel` with `zeilen`): those ids no
        // longer lie, and the tutor must not point at them.
        if let (Some(ids), Ok(st)) = (
            a["elemente"].as_array(),
            bretter::lesen(&self.vault, &kopf.id),
        ) {
            if let Some((weg, rechnung)) = zusammengefasst(ids, &st) {
                // FG1: the rows went into the first formula of the run, which still lies.
                let formel = ids
                    .iter()
                    .find(|&i| {
                        st.elemente.iter().any(|l| {
                            l.element["id"] == *i
                                && l.element["art"] == "formel"
                                && l.element.get("zeilen").is_some()
                        })
                    })
                    .cloned();
                a["zusammengefasst"] = json!(weg);
                if let Some(k) = formel {
                    a["kachel"] = k;
                    a["hinweis"] = "Diese Formeln stehen jetzt als Zeilen der Formel-Kachel `kachel`. Zeig auf eine Zeile mit `zeile` (ab 0).".into();
                } else {
                    if let Some(r) = rechnung {
                        a["rechnung"] = r;
                    }
                    a["hinweis"] = "Diese Formeln stehen jetzt als Zeilen in einer Rechnung. `brett_lesen` zeigt die Kachel.".into();
                }
            }
        }
        if !didaktik.is_empty() {
            a["didaktik"] = json!(didaktik);
        }
        if let Some(b) = block {
            a["block"] = b.id.into();
        }
        pretty(&a)
    }

    /// KW6: orders the build of a tile for his question and answers at once; the tile comes with a
    /// second call (`bretter::bau`).
    pub fn kachel_auftrag(&self, e: &Value, w: &Wunsch) -> ToolResult {
        let was = e["was"].as_str().ok_or("Fehler: `was` fehlt.")?;
        self.schreiben_frei(w)?;
        let jetzt = chrono::Local::now().fixed_offset();
        let wahl = self.brett_wahl(e, jetzt)?;
        let Some(id) = wahl.id() else {
            return Err(
                "Fehler: Kein laufendes Brett für eine Theorie-Kachel. Für kurze Nebenrechnungen, \
                 Zwischenfragen oder einzelne Formeln nutze `zeige_tafel` (Tafel oben rechts); \
                 `brett_block` nur für große, dauerhafte Theorie-Blöcke."
                    .into(),
            );
        };
        self.nur_das_offene(id, w, jetzt)?;
        if w.trocken {
            return pretty(&json!({ "gespeichert": false, "trocken": true }));
        }
        let _sperre = self.sperre(w)?;
        let bau = bretter::bau::auftrag(&self.vault, id, was, e["kachel"].as_str(), jetzt)
            .map_err(fehler)?;
        pretty(&json!({
            "bestellt": true,
            "auftrag": bau.id,
            "hinweis": "Die Kachel baut ein zweiter Aufruf, sie kommt gleich. Antworte jetzt in \
                        Worten und zeig auf das, was schon liegt; leg selbst keine Kachel dazu."
        }))
    }

    /// NO8: „zeig Kachel n“: the tutor names a fixed tile of the running lesson; the core
    /// uncovers it, logs a tafel beside it as its next version, or makes the tafel the tile.
    pub fn kachel_zeigen(&self, e: &Value, w: &Wunsch) -> ToolResult {
        let nummer = e["nummer"].as_u64().ok_or("Fehler: `nummer` fehlt.")? as usize;
        let tat = e["tat"].as_str().unwrap_or("zeigen");
        self.schreiben_frei(w)?;
        let jetzt = chrono::Local::now().fixed_offset();
        let wahl = self.brett_wahl(e, jetzt)?;
        let Some(id) = wahl.id() else {
            return Err("Fehler: Es gibt noch kein Whiteboard.".into());
        };
        self.nur_das_offene(id, w, jetzt)?;
        if w.trocken {
            // NO8b: a dry run checks the number and the tafel as the real call does.
            bretter::plan::gang::pruefen(&self.vault, id, nummer, tat, e["kachel"].as_str())
                .map_err(fehler)?;
            return pretty(&json!({ "gespeichert": false, "trocken": true }));
        }
        let _sperre = self.sperre(w)?;
        let satz =
            bretter::plan::gang::zeigen(&self.vault, id, nummer, tat, e["kachel"].as_str(), jetzt)
                .map_err(fehler)?;
        pretty(&json!({ "gespeichert": true, "hinweis": satz }))
    }

    /// LK5: puts a step of his own after a step of the running lesson; he draws its tile next.
    pub fn schritt_einfuegen(&self, e: &Value, w: &Wunsch) -> ToolResult {
        let nach = e["nach"].as_u64().ok_or("Fehler: `nach` fehlt.")? as usize;
        let titel = e["titel"].as_str().ok_or("Fehler: `titel` fehlt.")?;
        self.schreiben_frei(w)?;
        let jetzt = chrono::Local::now().fixed_offset();
        let wahl = self.brett_wahl(e, jetzt)?;
        let Some(id) = wahl.id() else {
            return Err("Fehler: Es gibt noch kein Whiteboard.".into());
        };
        self.nur_das_offene(id, w, jetzt)?;
        if w.trocken {
            return pretty(&json!({ "gespeichert": false, "trocken": true }));
        }
        let _sperre = self.sperre(w)?;
        let abschnitt = match &e["abschnitt"] {
            Value::Null => None,
            wert => Some(
                wert.as_u64()
                    .and_then(|n| usize::try_from(n).ok())
                    .ok_or("Fehler: `abschnitt` braucht eine Abschnittsnummer.")?,
            ),
        };
        let z = bretter::plan::zwischen::einfuegen(&self.vault, id, nach, abschnitt, titel, jetzt)
            .map_err(fehler)?;
        pretty(&json!({
            "eingefuegt": true,
            "nummer": z.weg.nummer,
            "einschub": z.id,
            "hinweis": "Sag es in einem Satz („da fehlt ein Schritt, ich setze ihn dazwischen“) und \
                        zeichne genau eine Kachel mit `brett_block` und gib die ID im Feld `einschub` mit."
        }))
    }

    /// „Nenn es Gauß“ (K1): renames a whiteboard, its title and its file in `Whiteboards/`.
    pub fn whiteboard_umbenennen(&self, e: &Value, w: &Wunsch) -> ToolResult {
        let id = e["brett"].as_str().ok_or("Fehler: `brett` fehlt.")?;
        let titel = e["titel"].as_str().ok_or("Fehler: `titel` fehlt.")?;
        self.schreiben_frei(w)?;
        let alt = bretter::fuer_tutor(&self.vault, id).map_err(fehler)?;
        self.nur_das_offene(&alt.id, w, chrono::Local::now().fixed_offset())?;
        if w.trocken {
            return pretty(&json!({ "gespeichert": false, "trocken": true }));
        }
        let _sperre = self.sperre(w)?;
        // The trail first, as for every write of the tutor.
        let spur = SpurNeu {
            werkzeug: "whiteboard_umbenennen".into(),
            aktion: "geaendert".into(),
            pfad: alt.ordner,
            id: Some(alt.id),
            client: w.client.clone(),
            ..SpurNeu::default()
        };
        bruecke::spur_anhaengen(&self.vault, &spur)
            .map_err(|e| format!("Fehler (Spur): {e} Es wurde nichts umbenannt."))?;
        let kopf = whiteboards::umbenennen(
            &self.vault,
            id,
            titel,
            Wer::Tutor,
            chrono::Local::now().fixed_offset(),
        )
        .map_err(fehler)?;
        pretty(&json!({ "gespeichert": true, "brett": kopf.id, "titel": kopf.titel }))
    }

    /// A question in between (K5): a line `wb_frage` in the history of the whiteboard and nothing
    /// on the board. The app opens it in the chat bar and writes the answer; whether it was right
    /// is the core's to say (`protokoll`).
    pub fn frage_stellen(&self, e: &Value, w: &Wunsch) -> ToolResult {
        let id = e["brett"].as_str().ok_or("Fehler: `brett` fehlt.")?;
        self.schreiben_frei(w)?;
        let kopf = bretter::fuer_tutor(&self.vault, id).map_err(fehler)?;
        if w.trocken {
            return pretty(&json!({ "gestellt": false, "trocken": true }));
        }
        let frage = Id::new().to_string();
        let plan = bretter::plan::laufender_plan(&self.vault, &kopf.id).map_err(fehler)?;
        // One right answer as its index; the log keeps the list of the card `frage`.
        let richtig = match &e["richtig"] {
            Value::Number(n) => json!([n]),
            r => r.clone(),
        };
        let (optionen, richtig) =
            bretter::protokoll::mische_optionen(&e["optionen"], &richtig, &frage);
        let ev = ereignis(&[
            ("art", &json!("wb_frage")),
            ("brett", &json!(kopf.id)),
            ("cortex", &json!(kopf.cortex)),
            ("frage", &json!(frage)),
            ("text", &e["text"]),
            ("optionen", &optionen),
            ("richtig", &richtig),
            ("kachel", &e["kachel"]),
            ("form", &e["form"]),
            ("nachsehen", &e["nachsehen"]),
            ("plan", &json!(plan)),
        ]);
        let _sperre = self.sperre(w)?;
        let jetzt = chrono::Local::now().fixed_offset();
        bretter::protokoll::schreibe(&self.vault, ev.clone(), jetzt).map_err(fehler)?;
        // The question stands; a card that cannot be laid leaves it in the tutor window only.
        let karte = self.kontrollkarte(&kopf.id, &ev, jetzt).unwrap_or(false);
        let wo = if karte {
            "Die Frage liegt als Karte neben ihrer Kachel; er antwortet dort."
        } else {
            "Die Frage steht im Tutor-Fenster."
        };
        pretty(&json!({
            "gestellt": true,
            "frage": frage,
            "hinweis": format!("{wo} Gib jetzt ab; seine Antwort oder sein „weiter“ kommt mit der nächsten Nachricht."),
        }))
    }

    /// KW4, point 6: lays the check question as a card beside its tile, placed against the board
    /// like every tile, and numbers it. `false` when it is no card (see `plan::kontrollkarte`).
    fn kontrollkarte(
        &self,
        brett: &str,
        frage: &Event,
        jetzt: DateTime<FixedOffset>,
    ) -> ToolResult<bool> {
        let Some((mut ereignisse, neben)) =
            bretter::plan::kontrollkarte(&self.vault, brett, frage).map_err(fehler)?
        else {
            return Ok(false);
        };
        let st = bretter::lesen(&self.vault, brett).map_err(fehler)?;
        let liegt = platz::liegt(&st, &bretter::gezeigt(&self.vault, brett, jetzt));
        let neue = ereignisse
            .iter_mut()
            .filter(|e| e["art"] == "brett_lege")
            .filter_map(|e| e.get_mut("element").and_then(Value::as_object_mut))
            .collect();
        platz::lege(liegt, neue)?;
        bretter::anhaengen_alle(&self.vault, brett, ereignisse, jetzt).map_err(fehler)?;
        bretter::protokoll::schreibe(&self.vault, neben, jetzt).map_err(fehler)?;
        Ok(true)
    }

    /// A note in a PDF (P2): a new one on a page, or with `notiz` the tutor's answer in a note that
    /// is there. A real PDF annotation in the file; the core's `pdf_notizen` does all of it.
    pub fn pdf_notiz(&self, e: &Value, w: &Wunsch) -> ToolResult {
        let quelle = e["quelle"].as_str().ok_or("Fehler: `quelle` fehlt.")?;
        let text = e["text"].as_str().ok_or("Fehler: `text` fehlt.")?;
        let ort = match (e["x"].as_f64(), e["y"].as_f64()) {
            (Some(x), Some(y)) => Some((x, y)),
            (None, None) => None,
            _ => return Err("Fehler: `x` und `y` gehören zusammen.".into()),
        };
        self.schreiben_frei(w)?;
        // The door of `zeige_pdf`: the same names, and nothing of an exam kept back.
        let datei = match buehne::pdf(&self.vault, quelle, None, None).map_err(fehler)? {
            buehne::Befehl::Pdf { datei, .. } => datei,
            _ => return Err("Fehler: `quelle` ist kein PDF.".into()),
        };
        let seite = || {
            e["seite"]
                .as_u64()
                .and_then(|n| u32::try_from(n).ok())
                .ok_or("Fehler: `seite` fehlt (ab 1).")
        };
        let notiz = e["notiz"].as_str();
        if w.trocken {
            // Checked on the bytes as they are; nothing is written, so no lock.
            let bytes = pdf::lies(&self.vault, &datei).map_err(fehler)?;
            match notiz {
                Some(id) => pdf_notizen::antworte(&bytes, id, text),
                None => pdf_notizen::setze(&bytes, seite()?, ort, text, Wer::Tutor),
            }
            .map_err(fehler)?;
            return pretty(&json!({ "gespeichert": false, "trocken": true }));
        }
        let (art, aktion) = match notiz {
            Some(_) => ("wb_pdf_antwort", "geantwortet"),
            None => ("wb_pdf_notiz", "neu"),
        };
        // The trail first, as for every write of the tutor: under the lock, right before the write.
        let spur = |n: &pdf_notizen::Notiz| {
            let spur = SpurNeu {
                werkzeug: "pdf_notiz".into(),
                aktion: aktion.into(),
                pfad: datei.clone(),
                id: Some(n.notiz.clone()),
                client: w.client.clone(),
                ..SpurNeu::default()
            };
            bruecke::spur_anhaengen(&self.vault, &spur).map_err(|e| {
                lern_core::Error::Rejected(format!("Spur: {e} Es wurde nichts geschrieben."))
            })
        };
        // Read, change and write are the core's, under its lock: the same way as the app.
        let n = match notiz {
            Some(id) => pdf_notizen::antworte_in(&self.vault, &datei, id, text, spur),
            None => {
                pdf_notizen::setze_in(&self.vault, &datei, seite()?, ort, text, Wer::Tutor, spur)
            }
        }
        .map_err(fehler)?;
        // The note stands already: say so, or the tutor sets it a second time (audit 0.6, finding 25).
        let steht = |f: String| {
            format!(
                "{f} Die Notiz {} steht aber im PDF; setz sie nicht noch einmal.",
                n.notiz
            )
        };
        let _sperre = self.sperre(w).map_err(steht)?;
        let mut ev = ereignis(&[
            ("art", &json!(art)),
            ("quelle", &json!(datei)),
            ("seite", &json!(n.seite)),
            ("notiz", &json!(n.notiz)),
        ]);
        if art == "wb_pdf_notiz" {
            ev.insert("wer".into(), json!("tutor"));
        }
        bretter::protokoll::schreibe(&self.vault, ev, chrono::Local::now().fixed_offset())
            .map_err(|f| steht(fehler(f)))?;
        pretty(&json!({
            "gespeichert": true,
            "quelle": datei,
            "notiz": n,
            "hinweis": "Die Notiz steht in der PDF-Datei (auch in Okular) und in der App an ihrer Stelle. `zeige_pdf` mit `quelle` und `seite` zeigt ihm die Seite.",
        }))
    }

    /// The templates for tiles and what was built before (K4): look here first, then adapt or build.
    pub fn kachel_vorlagen(&self, e: &Value) -> ToolResult {
        let gebaut: Vec<Value> = vorlagen::gebaut(&self.vault, e["suche"].as_str())
            .map_err(fehler)?
            .into_iter()
            .map(|t| json!({"ziel": t.id, "titel": t.titel, "erstellt": t.erstellt}))
            .collect();
        pretty(&json!({
            "vorlagen": vorlagen::alle(),
            "gebaut": gebaut,
            "hinweis": "Eine Vorlage: `element` anpassen und mit `brett_block` legen, dazu `vorlage: <key>`. Etwas Gebautes: mit `brett_block` als `{art: tafel, ziel, b, h}` legen. Passt nichts: „ich baue kurz“ sagen und `kachel_bauen`.",
        }))
    }

    /// Builds a new thing (K4): a tafel from the tutor's page, a copy in `<cortex>/Applets/`, and
    /// at once a tile of it as a block of one step. The tafel is kept even if laying it fails, so
    /// it is there the next time.
    pub fn kachel_bauen(&self, e: &Value, w: &Wunsch) -> ToolResult {
        let titel = e["titel"].as_str().ok_or("Fehler: `titel` fehlt.")?;
        let html = e["html"].as_str().ok_or("Fehler: `html` fehlt.")?;
        // Before the tafel is written, so a forgotten place leaves no tafel without its tile.
        if let Some(k) = ["b", "h"].iter().find(|k| !e[**k].is_number()) {
            return Err(format!(
                "Fehler: `{k}` fehlt, eine Zahl in Brett-Einheiten."
            ));
        }
        // Code before AI: a stamp-sized tile is sent back with the way out, a determinant called
        // matrix gets a hint with the finished tile, as the same call gives the same board on every way (chain and Live).
        tafeln::pruefe_groesse(
            e["b"].as_f64().unwrap_or_default(),
            e["h"].as_f64().unwrap_or_default(),
        )
        .map_err(|f| format!("Fehler: {f}"))?;
        // Before the tafel as well: a sentence the block refuses would leave it without its tile.
        if let Some(s) = e["satz"].as_str() {
            block::sprechbar("satz", s).map_err(|f| format!("Fehler: {f}"))?;
        }
        self.schreiben_frei(w)?;
        let jetzt = chrono::Local::now().fixed_offset();
        let neu = tafeln::neu(&self.vault, titel, Quelle::Html(html), None, &[], jetzt)
            .map_err(fehler)?;
        if w.trocken {
            return pretty(&json!({ "gespeichert": false, "trocken": true, "tafel": neu.tafel }));
        }
        let tafel = {
            let _sperre = self.sperre(w)?;
            // The trail first, as in `zeige_tafel`: a write nobody can trace must not happen.
            let spur = SpurNeu {
                werkzeug: "kachel_bauen".into(),
                aktion: "neu".into(),
                pfad: format!("{}/", neu.tafel.ordner),
                id: Some(neu.tafel.id.clone()),
                stand: Some(bruecke::stand(&neu.bytes())),
                client: w.client.clone(),
                ..SpurNeu::default()
            };
            bruecke::spur_anhaengen(&self.vault, &spur)
                .map_err(|e| format!("Fehler (Spur): {e} Es wurde nichts gebaut."))?;
            tafeln::schreiben(&self.vault, &neu).map_err(fehler)?
        };
        let schritt = match &e["satz"] {
            Value::Null => json!({"kachel": 1}),
            satz => json!({"kachel": 1, "satz": satz}),
        };
        let mut lege = json!({
            "block": {"thema": titel, "art": block::FREI, "schritte": [schritt]},
            "elemente": [{"art": "tafel", "ziel": tafel.id, "b": e["b"], "h": e["h"]}],
        });
        for k in ["brett", "lektion", "thema"] {
            if !e[k].is_null() {
                lege[k] = e[k].clone();
            }
        }
        let gelegt = self.brett_block(&lege, w).map_err(|f| {
            format!(
                "{f} Die Tafel {} ist gebaut; leg sie mit `brett_block` als `{{art: tafel, ziel}}`.",
                tafel.id
            )
        })?;
        let mut aus: Value = serde_json::from_str(&gelegt).map_err(|e| format!("Fehler: {e}"))?;
        // The Cortex of the whiteboard unless he names another: left to him, nothing was ever
        // filed (test report 0.6, finding 10). Known only after the block: as the first thing of
        // a chat the whiteboard is new (audit 0.6, finding 18).
        let cortex = match e["cortex"].as_str() {
            Some(c) => Some(c.to_string()),
            None => aus["brett"]
                .as_str()
                .and_then(|b| bretter::fuer_tutor(&self.vault, b).ok())
                .and_then(|k| k.cortex),
        };
        let abgelegt = cortex
            .as_deref()
            .map(|c| vorlagen::ablegen(&self.vault, &tafel, c));
        // `datei` and `cortex` only where the copy lies.
        let (datei, cortex) = match &abgelegt {
            Some(Ok(a)) => (json!(a.datei), json!(cortex)),
            _ => (Value::Null, Value::Null),
        };
        let art = json!("wb_gebaut");
        let ev = ereignis(&[
            ("art", &art),
            ("brett", &aus["brett"]),
            ("applet", &json!(titel)),
            ("kachel", &aus["elemente"][0]),
            ("datei", &datei),
            ("cortex", &cortex),
        ]);
        // Now, not `jetzt`: the block took its own later time, and an earlier second would sort
        // `wb_gebaut` before its `wb_block`.
        let nun = chrono::Local::now().fixed_offset();
        bretter::protokoll::schreibe(&self.vault, ev, nun)
            .map_err(|f| format!("Fehler: {f} Die Kachel liegt."))?;
        aus["ziel"] = json!(tafel.id);
        if let Some(h) = tafeln::matrix_hinweis(titel, html) {
            aus["hinweis"] = json!(h);
        }
        match abgelegt {
            Some(Ok(a)) => aus["abgelegt"] = json!(a.pfad),
            Some(Err(f)) => aus["nicht_abgelegt"] = json!(f.to_string()),
            None => {
                aus["nicht_abgelegt"] =
                    json!("Das Brett gehört zu keinem Cortex; mit `cortex` legst du es in einen.")
            }
        }
        pretty(&aus)
    }

    /// The close of a prepared lesson (0.8.9, H7): the core collects the formulas and sets the
    /// marks, the tutor gives origin and reasons; nothing is made before the learner decides.
    pub fn abschluss_vorschlagen(&self, e: &Value, w: &Wunsch) -> ToolResult {
        use lern_core::bretter::abschluss::merken;
        let id = e["brett"].as_str().ok_or("Fehler: `brett` fehlt.")?;
        let teil = |k: &str| match &e[k] {
            Value::Null => Value::Array(Vec::new()),
            v => v.clone(),
        };
        let merken_: Vec<String> = serde_json::from_value(teil("merken"))
            .map_err(|f| format!("Fehler: `merken` ist eine Liste kurzer Punkte: {f}"))?;
        let karten: Vec<merken::KarteVorschlag> =
            serde_json::from_value(teil("karten")).map_err(|f| format!("Fehler: `karten`: {f}"))?;
        let formeln: Vec<merken::FormelAngabe> = serde_json::from_value(teil("formeln"))
            .map_err(|f| format!("Fehler: `formeln`: {f}"))?;
        self.schreiben_frei(w)?;
        let kopf = bretter::fuer_tutor(&self.vault, id).map_err(fehler)?;
        if w.trocken {
            return pretty(&json!({ "gespeichert": false, "trocken": true }));
        }
        let _sperre = self.sperre(w)?;
        let jetzt = chrono::Local::now().fixed_offset();
        let v = merken::vorschlagen(&self.vault, &kopf.id, merken_, karten, formeln, jetzt)
            .map_err(fehler)?;
        pretty(&json!({ "gespeichert": true, "vorschlag": v }))
    }

    pub(crate) fn brett_finden(&self, text: &str) -> ToolResult {
        let text = dateien::gefaltet(text);
        let woerter: Vec<_> = text.split_whitespace().collect();
        if woerter.is_empty() {
            return Err("Fehler: `text` braucht mindestens ein Wort aus dem Titel.".into());
        }
        let bretter: Vec<_> = whiteboards::liste(&self.vault)
            .map_err(fehler)?
            .into_iter()
            .filter(|b| {
                let titel = dateien::gefaltet(&b.titel);
                woerter.iter().all(|w| titel.contains(w))
                    && bretter::fuer_tutor(&self.vault, &b.id).is_ok()
            })
            .take(20)
            .collect();
        pretty(&json!({"bretter": bretter}))
    }

    /// Compact JSON, not pretty: it goes into the model's context on every step.
    pub fn brett_lesen(&self, e: &Value) -> ToolResult {
        let jetzt = chrono::Local::now().fixed_offset();
        let id = match self.brett_wahl(e, jetzt)? {
            Wahl::Da(k) => k.id,
            Wahl::Neu { titel, .. } => {
                return pretty(&json!({
                    "brett": null,
                    "hinweis": format!("Für diese Stunde gibt es noch kein Brett; `brett_lege` legt „{titel}“ an."),
                }))
            }
        };
        let mut stand = bretter::lesen(&self.vault, &id).map_err(fehler)?;
        let gezeigt = bretter::gezeigt(&self.vault, &id, jetzt);
        let mut ziele: std::collections::HashMap<_, _> = stand
            .elemente
            .iter_mut()
            .filter_map(|l| {
                let el = &mut l.element;
                let art = el.get("art")?.as_str()?;
                if !kacheln::MIT_ZIEL.contains(&art) {
                    return None;
                }
                let ziel = el.get("ziel")?.as_str()?;
                let sicht = self.kachel_ziel(art, ziel).ok();
                // `kurz` would also copy the raw target into the colour legend.
                let ziel = el.remove("ziel")?;
                let (feld, name) = sicht?;
                Some((el.get("id")?.as_str()?.to_owned(), (ziel, feld, name)))
            })
            .collect();
        let mut kurz = bretter::kurz(&stand, &gezeigt);
        if let Some(elemente) = kurz["elemente"].as_array_mut() {
            for el in elemente.iter_mut().filter_map(Value::as_object_mut) {
                if let Some((ziel, feld, name)) = el
                    .get("id")
                    .and_then(Value::as_str)
                    .and_then(|id| ziele.remove(id))
                {
                    el.insert("ziel".into(), ziel);
                    el.insert(feld.into(), name.into());
                }
            }
        }
        serde_json::to_string(&kurz).map_err(|e| format!("Fehler (JSON): {e}"))
    }
}

/// The ids of `ids` that no longer lie on the board (folded into a `rechnung`, WB2) and the id
/// of the newest `rechnung`, so the tutor can address the tile without reading the board first.
fn zusammengefasst(ids: &[Value], st: &bretter::BrettStand) -> Option<(Vec<Value>, Option<Value>)> {
    let weg: Vec<Value> = ids
        .iter()
        .filter(|i| !st.elemente.iter().any(|l| l.element["id"] == **i))
        .cloned()
        .collect();
    if weg.is_empty() {
        return None;
    }
    let rechnung = st
        .elemente
        .iter()
        .rev()
        .find(|l| l.element["art"] == "rechnung")
        .map(|l| l.element["id"].clone());
    Some((weg, rechnung))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_step_becomes_events_with_ids_and_connections_by_number() {
        let e = json!({
            "schritt": 2,
            "satz": "Kräfte ansetzen.",
            "elemente": [
                {"art": "text", "text": "a"},
                {"art": "text", "text": "b", "unter": 1}
            ],
            "verbinde": [{"von": 1, "nach": "2", "text": "daraus", "seite": "oben"}],
            "weg": ["01M75B3838V37E3S3E28JT97KB"]
        });
        let (ev, neu, verb) = ereignisse(&e).unwrap();
        let arten: Vec<&str> = ev.iter().map(|e| e["art"].as_str().unwrap()).collect();
        assert_eq!(
            arten,
            ["brett_weg", "brett_lege", "brett_lege", "brett_verbinde"]
        );
        assert!(ev[1].contains_key("satz") && !ev[2].contains_key("satz"));
        assert!(ev.iter().all(|e| e["wer"] == "tutor"));
        assert_eq!(ev[3]["von"], neu[0].as_str());
        // His word for the place names an element of this call by its number too (0.7, G2).
        assert_eq!(ev[2]["element"]["unter"], neu[0].as_str());
        let schiebt =
            json!({"aendere": [{"id": "01M75B3838V37E3S3E28JT97KB", "felder": {"x": 3}}]});
        assert!(ereignisse(&schiebt)
            .unwrap_err()
            .contains("Den Platz bestimmt"));
        assert_eq!(ev[3]["nach"], neu[1].as_str());
        assert_eq!(ev[3]["seite"], "oben");
        assert_eq!(verb.len(), 1);

        // An ID the model sends along is never taken.
        let fremd = "01M75B3838V37E3S3E28JT97KB";
        let (ev, neu, _) =
            ereignisse(&json!({"elemente": [{"art": "text", "id": fremd}]})).unwrap();
        assert_ne!(neu[0], fremd);
        assert_eq!(ev[0]["element"]["id"], neu[0].as_str());

        // A table names the graph of the same call by its number (Nachtest 0.6, N5).
        let (ev, neu, _) = ereignisse(&json!({"elemente": [
            {"art": "tabelle", "graph": 2},
            {"art": "graph"}
        ]}))
        .unwrap();
        assert_eq!(ev[0]["element"]["graph"], neu[1].as_str());
        // E2: a line of a calculation puts in a side formula of the same call by its number.
        let (ev, neu, _) = ereignisse(&json!({"elemente": [
            {"art": "formel"},
            {"art": "rechnung", "zeilen": [{"links": "$a$", "rechts": "$b$"}, {"links": "$c$", "rechts": "$b$", "einsetzen": 1}]}
        ]}))
        .unwrap();
        assert_eq!(ev[1]["element"]["zeilen"][1]["einsetzen"], neu[0].as_str());
        assert!(ev[1]["element"]["zeilen"][0].get("einsetzen").is_none());
        // Without `art` no panic: the core names what is missing (Prüfer #478, Muss 1).
        let (ev, _, _) = ereignisse(&json!({"elemente": [{"graph": 2}]})).unwrap();
        assert_eq!(ev[0]["element"]["graph"], 2);
        let falsch = json!({"elemente": [{"art": "tabelle", "graph": 3}]});
        assert!(ereignisse(&falsch)
            .unwrap_err()
            .contains("elemente[0].graph"));

        let falsch = json!({"elemente": [{"art": "text"}], "verbinde": [{"von": 3, "nach": 1}]});
        assert!(ereignisse(&falsch).unwrap_err().contains("1 bis 1"));
        assert!(ereignisse(&json!({"satz": "x"})).is_err());
        // A sentence of `brett_lege` is spoken like one of a block (0.7, G1).
        let latex = json!({"schritt": 1, "satz": "Also $E$.", "elemente": [{"art": "text"}]});
        assert!(ereignisse(&latex).unwrap_err().contains("ohne LaTeX"));
        assert!(ereignisse(&json!({}))
            .unwrap_err()
            .contains("Nichts zu tun"));
    }

    #[test]
    fn kaputte_formel_hook_changes_first_formula_only() {
        let dir = tempfile::tempdir().unwrap();
        let vault = lern_core::Vault::init(dir.path()).unwrap();
        let (mut ev, _, _) = ereignisse(&json!({
            "elemente": [{
                "art": "rechnung",
                "x": 0, "y": 0,
                "zeilen": [
                    {"links": "$E$", "rechts": "$F/q$"},
                    {"links": "$a$", "rechts": "$b$"}
                ]
            }]
        }))
        .unwrap();
        let mut count = 0;
        test_kaputte_formel(&vault, &mut ev, |_, formel| {
            count += 1;
            if count == 1 {
                format!("{formel}\\frac{{1}}{{")
            } else {
                formel.to_string()
            }
        });
        assert_eq!(count, 1);
        assert_eq!(ev[0]["element"]["zeilen"][0]["links"], "$E$\\frac{1}{");
        assert_eq!(ev[0]["element"]["zeilen"][0]["rechts"], "$F/q$");
        assert_eq!(ev[0]["element"]["zeilen"][1]["links"], "$a$");
    }

    fn tutor(w: &Werkzeuge) -> crate::tutor::TutorKasten {
        use lern_core::skills;
        crate::tutor::TutorKasten::neu(
            w.vault().clone(),
            &skills::waehle(skills::FREI),
            chrono::Local::now().fixed_offset(),
        )
        .unwrap()
    }

    fn rufe(
        k: &mut crate::tutor::TutorKasten,
        name: &str,
        eingabe: Value,
    ) -> lern_core::dialog::Ergebnis {
        use lern_core::dialog::{WerkzeugAufruf, Werkzeugkasten};
        k.ausfuehren(&WerkzeugAufruf {
            id: "t1".into(),
            name: name.into(),
            eingabe,
        })
    }

    #[test]
    fn folded_formulas_report_the_id_of_the_rechnung_they_became() {
        use crate::testhilfe::beispiel;
        let (_dir, w) = beispiel();
        w.vault().set_device("pc").unwrap();
        let board = whiteboards::anlegen_frei(
            w.vault(),
            "Rechnen",
            None,
            chrono::Local::now().fixed_offset(),
        )
        .unwrap();
        let (rid, weg) = (Id::new().to_string(), Id::new().to_string());
        let ev = json!({"art": "brett_lege", "wer": "tutor", "element": {"art": "rechnung",
            "id": rid, "x": 2, "y": 2, "zeilen": [{"links": "$F$", "rechts": "$m a$"}]}});
        bretter::anhaengen(
            w.vault(),
            &board.id,
            ev.as_object().unwrap().clone(),
            chrono::Local::now().fixed_offset(),
        )
        .unwrap();
        let st = bretter::lesen(w.vault(), &board.id).unwrap();
        let (gone, r) = zusammengefasst(&[json!(weg), json!(rid)], &st).unwrap();
        assert_eq!(gone, [json!(weg)]);
        assert_eq!(r, Some(json!(rid)));
        assert!(zusammengefasst(&[json!(rid)], &st).is_none());
    }

    #[test]
    fn a_search_does_not_open_the_pdf_place_that_is_already_on_the_right() {
        use crate::testhilfe::{beispiel, json as parse, schreibe};
        use lern_core::dateien::Schalter;

        let (_dir, w) = beispiel();
        let drive = tempfile::tempdir().unwrap();
        schreibe(drive.path(), "Optik/Blatt 3.pdf", "%PDF-1.4");
        let vault = w.vault();
        vault.set_device("pc").unwrap();
        let vid = dateien::einrichten(vault, drive.path()).unwrap().id;
        dateien::schalter_setzen(vault, vid, "Optik", Schalter::Lesen, true).unwrap();
        dateien::einlesen(vault, vid).unwrap();
        lern_core::pdftext::ablegen(
            vault,
            "Optik/Blatt 3.pdf",
            &[lern_core::quelltext::SeitenText {
                seite: 1,
                text: "Aufgabe zur Linse".into(),
            }],
        )
        .unwrap();
        let zeigen = |befehl: Option<buehne::Befehl>| {
            buehne::zustand_schreiben(
                vault,
                &buehne::Zustand {
                    ansicht: "tutor".into(),
                    buehne: befehl,
                    ..Default::default()
                },
                chrono::Local::now().fixed_offset(),
            )
            .unwrap();
        };
        zeigen(None);
        let mut k = tutor(&w);
        let erst = rufe(&mut k, "suche", json!({"text": "Linse"}));
        assert!(!erst.fehler, "{}", erst.text);
        let erst = parse(&erst.text);
        let stelle = &erst["fundstelle"];
        assert_eq!(stelle["schon_offen"], false, "{erst}");
        // The place now stands on the right: the second search leaves it alone.
        zeigen(Some(buehne::Befehl::Pdf {
            datei: "Optik/Blatt 3.pdf".into(),
            seite: 1,
            markiere: None,
        }));
        let nochmal = parse(&rufe(&mut k, "suche", json!({"text": "Linse"})).text);
        assert_eq!(nochmal["fundstelle"]["schon_offen"], true, "{nochmal}");
    }

    #[test]
    fn tutor_places_and_reads_file_and_board_tiles() {
        use crate::testhilfe::{beispiel, json as parse, schreibe};
        use lern_core::dateien::Schalter;

        let (_dir, w) = beispiel();
        let drive = tempfile::tempdir().unwrap();
        schreibe(drive.path(), "Optik/Blatt 3.md", "Die Linse sammelt Licht.");
        schreibe(drive.path(), "Optik/Blatt 3.pdf", "%PDF-1.4");
        schreibe(drive.path(), "Privat/Notiz.md", "Privat");
        let vault = w.vault();
        let jetzt = chrono::Local::now().fixed_offset();
        vault.set_device("pc").unwrap();
        let vid = dateien::einrichten(vault, drive.path()).unwrap().id;
        dateien::schalter_setzen(vault, vid, "Optik", Schalter::Lesen, true).unwrap();
        dateien::schalter_setzen(vault, vid, "Privat", Schalter::Lesen, false).unwrap();
        dateien::einlesen(vault, vid).unwrap();
        lern_core::pdftext::ablegen(
            vault,
            "Optik/Blatt 3.pdf",
            &[lern_core::quelltext::SeitenText {
                seite: 1,
                text: "Aufgabe zur Linse".into(),
            }],
        )
        .unwrap();
        let board = whiteboards::anlegen_frei(vault, "Übersicht", None, jetzt).unwrap();
        let source = whiteboards::anlegen_frei(vault, "Linsen", None, jetzt).unwrap();
        buehne::zustand_schreiben(
            vault,
            &buehne::Zustand {
                ansicht: "tutor".into(),
                buehne: Some(buehne::Befehl::Brett {
                    brett: board.id.clone(),
                    titel: board.titel.clone(),
                }),
                ..Default::default()
            },
            chrono::Local::now().fixed_offset(),
        )
        .unwrap();
        let mut k = tutor(&w);

        let find = rufe(&mut k, "datei_finden", json!({"text": "Blatt 3"}));
        let files = parse(&find.text);
        let file = |ext: &str| {
            files["funde"]
                .as_array()
                .unwrap()
                .iter()
                .find(|f| f["pfad"].as_str().unwrap().ends_with(ext))
                .unwrap()["kennung"]
                .clone()
        };
        let (note, pdf) = (file(".md"), file(".pdf"));
        let boards = rufe(&mut k, "brett_finden", json!({"text": "linsen"}));
        assert!(!boards.fehler, "{}", boards.text);
        let target = parse(&boards.text)["bretter"][0]["id"].clone();
        assert_eq!(target, source.id);

        let call = json!({"elemente": [
            {"art": "notiz", "ziel": note, "b": 24, "h": 16, "farbe": "gruen"},
            {"art": "pdf", "ziel": pdf, "b": 24, "h": 16, "neben": 1},
            {"art": "brett", "ziel": target, "b": 24, "h": 16}
        ]});
        let laid = rufe(&mut k, "brett_lege", call);
        assert!(!laid.fehler, "{}", laid.text);

        let read = rufe(&mut k, "brett_lesen", json!({}));
        let read = parse(&read.text);
        assert_eq!(read["id"], board.id);
        let tiles = read["elemente"].as_array().unwrap();
        assert_eq!(tiles[0]["ziel"], note);
        assert_eq!(tiles[0]["pfad"], "Optik/Blatt 3.md");
        assert_eq!(tiles[1]["ziel"], pdf);
        assert_eq!(tiles[1]["pfad"], "Optik/Blatt 3.pdf");
        assert_eq!(tiles[0]["lage"][1], tiles[1]["lage"][1]);
        assert!(tiles[1]["lage"][0].as_i64().unwrap() > tiles[0]["lage"][0].as_i64().unwrap());
        assert_eq!(tiles[2]["ziel"], target);
        assert_eq!(tiles[2]["titel"], "Linsen");
        for (datei, text) in [
            (&note, "Die Linse sammelt Licht."),
            (&pdf, "Aufgabe zur Linse"),
        ] {
            let read = rufe(&mut k, "datei_lesen", json!({"datei": datei}));
            assert!(!read.fehler && read.text.contains(text), "{}", read.text);
        }
        let nested = rufe(&mut k, "brett_lesen", json!({"brett": target}));
        assert_eq!(parse(&nested.text)["titel"], "Linsen");

        let private = dateien::dateien(vault, vid)
            .unwrap()
            .into_iter()
            .find(|d| d.pfad == "Privat/Notiz.md")
            .unwrap()
            .kennung;
        let change = rufe(
            &mut k,
            "brett_lege",
            json!({"brett": board.id,
            "aendere": [{"id": tiles[0]["id"], "felder": {"ziel": private}}]}),
        );
        assert!(change.fehler, "{}", change.text);
        let log = bretter::protokoll::lesen(vault, Some(&board.id)).unwrap();
        assert_eq!(
            log.iter()
                .filter(|e| e["art"] == "wb_kachel_gelegt")
                .count(),
            3
        );

        dateien::schalter_setzen(vault, vid, "Optik", Schalter::Lesen, false).unwrap();
        let read = rufe(&mut k, "brett_lesen", json!({"brett": board.id}));
        assert!(!read.text.contains(&note.as_str().unwrap()[..20]));
        let read = parse(&read.text);
        for tile in &read["elemente"].as_array().unwrap()[..2] {
            assert!(
                tile.get("ziel").is_none()
                    && tile.get("pfad").is_none()
                    && tile.get("kurz").is_none()
            );
        }
    }

    #[test]
    fn tutor_keeps_exam_pdf_tiles_and_nested_targets_closed() {
        use crate::testhilfe::{beispiel, schreibe, FACH, FACH_ORDNER, LEKTION};
        use lern_core::dateien::Schalter;

        const VERDECKT: &str = "01M61H2E0000000000000000P2";
        let (dir, w) = beispiel();
        let vault = w.vault();
        let jetzt = chrono::Local::now().fixed_offset();
        vault.set_device("pc").unwrap();
        let drive = tempfile::tempdir().unwrap();
        schreibe(drive.path(), "Optik/Altprüfung.pdf", "%PDF-1.4");
        let vid = dateien::einrichten(vault, drive.path()).unwrap().id;
        dateien::schalter_setzen(vault, vid, "Optik", Schalter::Lesen, true).unwrap();
        dateien::einlesen(vault, vid).unwrap();
        let pdf = dateien::dateien(vault, vid).unwrap()[0].kennung;
        let board = whiteboards::anlegen_frei(vault, "Übersicht", None, jetzt).unwrap();
        let nested = bretter::anlegen(vault, "Geheim", None, None, Some(LEKTION)).unwrap();
        let mut k = tutor(&w);
        let tile = |art: &str, ziel: &str| json!({"art": art, "ziel": ziel, "b": 24, "h": 16});
        let pdf_tile = tile("pdf", &pdf.to_string());
        let board_tile = tile("brett", &nested.id);
        let place = |tiles: Value| json!({"brett": board.id, "elemente": tiles});
        let preexisting = rufe(&mut k, "brett_lege", place(json!([pdf_tile, board_tile])));
        assert!(!preexisting.fehler, "{}", preexisting.text);

        schreibe(
            dir.path(),
            &format!("{FACH_ORDNER}/pruefungen/{VERDECKT}-wise.md"),
            &format!("---\nid: {VERDECKT}\ntyp: pruefung\nschema: 1\ntitel: WiSe\nfach: {FACH}\nart: pruefung\nunberuehrt: true\nlink: Altprüfung.pdf\nteilaufgaben:\n- nr: '1'\n  punkte: 4\n  lektionen: ['{LEKTION}']\n---\n"),
        );
        for ziel in [pdf_tile, board_tile, tile("brett", &board.id)] {
            let denied = rufe(&mut k, "brett_lege", place(json!([ziel])));
            assert!(denied.fehler, "{}", denied.text);
        }
        let read = rufe(&mut k, "brett_lesen", json!({"brett": board.id}));
        assert!(!read.fehler, "{}", read.text);
        assert!(!read.text.contains(&nested.id) && !read.text.contains(&pdf.to_string()));
        let read = rufe(&mut k, "datei_lesen", json!({"datei": pdf}));
        assert!(
            read.fehler && read.text.contains("zurückgehalten"),
            "{}",
            read.text
        );
    }

    #[test]
    fn schritt_einfuegen_and_brett_block_with_einschub_draw_in_running_lesson() {
        use crate::testhilfe::{beispiel, json as parse};
        use lern_core::bretter::plan::{self, LektionPlan, LektionWunsch, Naehe, Sprache, Stil};

        let (_dir, w) = beispiel();
        let vault = w.vault();
        vault.set_device("pc").unwrap();
        let jetzt = chrono::Local::now().fixed_offset();
        let wunsch = LektionWunsch {
            bereiche: Vec::new(),
            cortex: None,
            quellen: Vec::new(),
            was: "Einschub".into(),
            stil: Stil {
                sprache: Sprache::Normal,
                naehe: Naehe::Genau,
                genauigkeit: bretter::arten::Genauigkeit::Normal,
            },
        };
        let lektion: LektionPlan = serde_json::from_value(json!({
            "titel": "Einschub-Lektion",
            "schritte": [{"titel": "Schritt 1"}, {"titel": "Schritt 2"}]
        }))
        .unwrap();
        let beg = plan::beginne(vault, &wunsch, &lektion, jetzt).unwrap();
        let brett = beg.kopf.id.clone();
        plan::weiter(vault, &brett, jetzt).unwrap();

        let mut k = tutor(&w);
        let erster = rufe(
            &mut k,
            "brett_block",
            json!({
                "brett": brett,
                "elemente": [{"art": "text", "text": "Erster Schritt"}],
                "block": {
                    "art": "formel_lesen",
                    "thema": "Schritt 1",
                    "schritte": [{"kachel": 1, "teil": "formel", "satz": "Schritt eins."}]
                }
            }),
        );
        assert!(!erster.fehler, "{}", erster.text);
        let k1 = parse(&erster.text)["elemente"][0]
            .as_str()
            .unwrap()
            .to_string();

        // Interrupt the step so `nebenkachel` would normally redirect a block tile to the side,
        // and use `zusammenfassen` with `teil: "falsch"` so `ersetze_falsch` would overwrite it.
        bretter::protokoll::unterbrochen(vault, &beg.kopf, None, jetzt).unwrap();

        let eingefuegt = rufe(
            &mut k,
            "schritt_einfuegen",
            json!({"brett": brett, "nach": 1, "titel": "Zwischenschritt"}),
        );
        assert!(!eingefuegt.fehler, "{}", eingefuegt.text);
        let eingefuegt = parse(&eingefuegt.text);
        let einschub_id = eingefuegt["einschub"].as_str().unwrap().to_string();
        assert_eq!(eingefuegt["nummer"], "1+1");

        let vor_zeichnen = plan::stand(vault, &brett).unwrap().unwrap();
        let anker = vor_zeichnen.zwischen[0].weg.platz;

        let gezeichnet = rufe(
            &mut k,
            "brett_block",
            json!({
                "brett": brett,
                "einschub": einschub_id,
                "elemente": [{"art": "text", "text": "Weg A -> B"}],
                "block": {
                    "art": "zusammenfassen",
                    "thema": "Zwischenschritt",
                    "schritte": [
                        {"kachel": 1, "teil": "weg", "satz": "Weg."},
                        {"kachel": 1, "teil": "formeln", "satz": "Formel."},
                        {"kachel": 1, "teil": "erkenntnisse", "satz": "Erkenntnis."},
                        {"kachel": 1, "teil": "falsch", "satz": "Mein eigener Einschub."},
                        {"kachel": 1, "teil": "gedankenbild", "satz": "Bild."}
                    ]
                }
            }),
        );
        assert!(!gezeichnet.fehler, "{}", gezeichnet.text);
        let k_neu = parse(&gezeichnet.text)["elemente"][0]
            .as_str()
            .unwrap()
            .to_string();

        let nach = plan::stand(vault, &brett).unwrap().unwrap();
        assert_eq!(
            nach.schritte[0]
                .weg
                .as_ref()
                .unwrap()
                .hauptkachel
                .as_deref(),
            Some(k1.as_str())
        );
        assert_eq!(
            nach.zwischen[0].weg.hauptkachel.as_deref(),
            Some(k_neu.as_str())
        );
        assert!(
            nach.schritte[0].weg.as_ref().unwrap().matrix.is_some()
                && nach.schritte[1].weg.as_ref().unwrap().matrix.is_some(),
            "lesson stays in 2D Matrix-Raster after brett_block"
        );
        let p2 = nach.schritte[1].weg.as_ref().unwrap().platz;
        let ueberlappt = |a: [f64; 4], b: [f64; 4]| {
            a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3]
        };
        assert!(
            !ueberlappt(p2, anker),
            "inserted step {anker:?} must not overlap step 2 {p2:?}"
        );

        let bs = bretter::lesen(vault, &brett).unwrap();
        let el = bs
            .elemente
            .iter()
            .find(|l| l.element["id"] == k_neu)
            .unwrap();
        assert_eq!(el.element["text"], "Weg A -> B");
        assert_eq!(
            (el.element["x"].as_f64(), el.element["y"].as_f64()),
            (Some(anker[0].round()), Some(anker[1].round()))
        );

        let log = bretter::protokoll::lesen(vault, Some(&brett)).unwrap();
        assert!(log.iter().any(|e| e["art"] == "wb_unterbrochen"));
        assert!(
            !log.iter().any(|e| e["art"] == "wb_nebenkachel"),
            "einschub must skip nebenkachel: {log:?}"
        );
        let block_ev = log.last().unwrap();
        assert_eq!(block_ev["art"], "wb_block");
        assert_eq!(block_ev["schritte"][3]["satz"], "Mein eigener Einschub.");

        let ordner = std::fs::read_dir(vault.path("bretter"))
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.path())
            .find(|p| {
                p.file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(|n| n.starts_with(&brett))
            })
            .unwrap();
        let brett_log = lern_core::log::read_shared(&ordner).unwrap();
        assert!(brett_log.events.iter().any(|e| {
            e.get("art").and_then(Value::as_str) == Some("brett_lege")
                && e.get("einschub").and_then(Value::as_str) == Some(einschub_id.as_str())
                && e.get("element")
                    .and_then(|el| el.get("id"))
                    .and_then(Value::as_str)
                    == Some(k_neu.as_str())
        }));
    }

    #[test]
    fn kachel_hole_rejects_withheld_source_board() {
        use crate::testhilfe::{beispiel, schreibe, FACH, FACH_ORDNER, LEKTION};

        const VERDECKT: &str = "01M61H2E0000000000000000P2";
        let (dir, w) = beispiel();
        let vault = w.vault();
        vault.set_device("pc").unwrap();
        let jetzt = chrono::Local::now().fixed_offset();

        let geheim = bretter::anlegen(vault, "Geheim", None, None, Some(LEKTION)).unwrap();
        let kachel_id = Id::new().to_string();
        let lege = json!({
            "art": "brett_lege",
            "wer": "tutor",
            "element": {"art": "text", "id": kachel_id, "x": 0, "y": 0, "text": "Lösung geheim"}
        });
        bretter::anhaengen(vault, &geheim.id, lege.as_object().unwrap().clone(), jetzt).unwrap();

        schreibe(
            dir.path(),
            &format!("{FACH_ORDNER}/pruefungen/{VERDECKT}-wise.md"),
            &format!(
                "---\nid: {VERDECKT}\ntyp: pruefung\nschema: 1\ntitel: WiSe\nfach: {FACH}\nart: pruefung\nunberuehrt: true\nteilaufgaben:\n- nr: '1'\n  punkte: 4\n  lektionen: ['{LEKTION}']\n---\n"
            ),
        );

        let ziel = whiteboards::anlegen_frei(vault, "Offen", None, jetzt).unwrap();
        let res = w.kachel_hole(
            &json!({"von_brett": geheim.id, "kachel": kachel_id, "brett": ziel.id, "runde": true}),
            &Wunsch::default(),
        );
        assert!(res.is_err(), "withheld source board must not be copied");
        assert!(bretter::lesen(vault, &ziel.id).unwrap().elemente.is_empty());
    }

    #[test]
    fn kachel_hole_rejects_withheld_target_tile_via_bridge() {
        use crate::testhilfe::{beispiel, schreibe, FACH, FACH_ORDNER, LEKTION};

        const VERDECKT: &str = "01M61H2E0000000000000000P2";
        let (dir, w) = beispiel();
        let vault = w.vault();
        vault.set_device("pc").unwrap();
        let jetzt = chrono::Local::now().fixed_offset();

        let quelle = whiteboards::anlegen_frei(vault, "Quelle", None, jetzt).unwrap();
        let geheim = bretter::anlegen(vault, "Geheim", None, None, Some(LEKTION)).unwrap();
        let kachel_id = Id::new().to_string();
        let lege = json!({
            "art": "brett_lege",
            "wer": "tutor",
            "element": {"art": "brett", "id": kachel_id, "ziel": geheim.id, "x": 0, "y": 0, "b": 24, "h": 16}
        });
        bretter::anhaengen(vault, &quelle.id, lege.as_object().unwrap().clone(), jetzt).unwrap();

        schreibe(
            dir.path(),
            &format!("{FACH_ORDNER}/pruefungen/{VERDECKT}-wise.md"),
            &format!(
                "---\nid: {VERDECKT}\ntyp: pruefung\nschema: 1\ntitel: WiSe\nfach: {FACH}\nart: pruefung\nunberuehrt: true\nteilaufgaben:\n- nr: '1'\n  punkte: 4\n  lektionen: ['{LEKTION}']\n---\n"
            ),
        );

        let ziel = whiteboards::anlegen_frei(vault, "Offen", None, jetzt).unwrap();
        let res = w.kachel_hole(
            &json!({"von_brett": quelle.id, "kachel": kachel_id, "brett": ziel.id, "runde": true}),
            &Wunsch::default(),
        );
        assert!(
            res.is_err(),
            "tile linking to a withheld board must not be copied via bridge"
        );
        assert!(bretter::lesen(vault, &ziel.id).unwrap().elemente.is_empty());
    }

    #[test]
    fn kachel_auftrag_errors_point_to_zeige_tafel_instead_of_steering_into_brett_block() {
        use crate::testhilfe::beispiel;

        let (_dir, w) = beispiel();
        let vault = w.vault();
        vault.set_device("pc").unwrap();

        // 1) No board open: must point short calculations/questions to `zeige_tafel`
        let err_ohne_brett = w
            .kachel_auftrag(
                &json!({"was": "Klammer ausmultiplizieren"}),
                &Wunsch::default(),
            )
            .unwrap_err();
        assert!(
            err_ohne_brett.contains("`zeige_tafel`")
                && !err_ohne_brett.contains("leg die Kachel mit `brett_block`"),
            "{err_ohne_brett}"
        );

        // 2) Open free board outside an intermediate question: rejection from core must also
        //    steer to `zeige_tafel` instead of "Sonst leg die Kachel selbst mit `brett_block`."
        let jetzt = chrono::Local::now().fixed_offset();
        let brett = whiteboards::anlegen_frei(vault, "Übung", None, jetzt).unwrap();
        let err_abgelehnt = w
            .kachel_auftrag(
                &json!({"brett": brett.id, "was": "Klammer ausmultiplizieren"}),
                &Wunsch::default(),
            )
            .unwrap_err();
        assert!(
            err_abgelehnt.contains("`zeige_tafel`")
                && !err_abgelehnt.contains("Sonst leg die Kachel selbst mit `brett_block`"),
            "{err_abgelehnt}"
        );
    }

    #[test]
    fn brett_lesen_reports_core_feld_analyse_matching_brett_stand() {
        use crate::testhilfe::{beispiel, json as parse};

        let (_dir, w) = beispiel();
        let vault = w.vault();
        vault.set_device("pc").unwrap();
        let mut k = tutor(&w);
        let laid = rufe(
            &mut k,
            "brett_lege",
            json!({
                "vier_felder": true,
                "elemente": [
                    {"art": "text", "text": "reibungsfrei, löst nicht ab", "feld": "A"},
                    {"art": "text", "text": "Bruchstelle: keine Masse", "feld": "B"},
                    {"art": "text", "text": "F = m a", "feld": "C"}
                ]
            }),
        );
        assert!(!laid.fehler, "{}", laid.text);
        let id = parse(&laid.text)["brett"].as_str().unwrap().to_string();
        let read = rufe(&mut k, "brett_lesen", json!({"brett": id}));
        assert!(!read.fehler, "{}", read.text);
        let gelesen = parse(&read.text);
        let stand = bretter::lesen(vault, &id).unwrap();
        let fa = stand.feld_analyse.expect("feld_analyse computed by core");
        assert_eq!(
            gelesen["felder"]["uebersetzungen"],
            json!(fa.uebersetzungen)
        );
        assert_eq!(gelesen["felder"]["bruchstellen"], json!(fa.bruchstellen));
        assert_eq!(
            gelesen["felder"]["feld_c_tutor_ids"],
            json!(fa.feld_c_tutor_ids)
        );
        assert_eq!(fa.uebersetzungen.len(), 2);
        assert_eq!(fa.uebersetzungen[0].formel, r"$\mu = 0$");
        assert_eq!(fa.bruchstellen.len(), 1);
        assert_eq!(fa.feld_c_tutor_ids.len(), 1);
    }

    #[test]
    fn kachel_zeigen_and_abschluss_vorschlagen_validate_inputs_and_dry_run() {
        use crate::testhilfe::{beispiel, json as parse};

        let (_d, w) = beispiel();
        w.vault.set_device("pc").unwrap();
        let echt = Wunsch::default();
        let trocken = Wunsch {
            trocken: true,
            ..Wunsch::default()
        };

        // kachel_zeigen rejects missing nummer, write switch off, and missing board.
        assert!(w.kachel_zeigen(&json!({}), &echt).is_err());
        lern_core::bruecke::schreiben_setzen(&w.vault, false).unwrap();
        assert!(w.kachel_zeigen(&json!({"nummer": 1}), &echt).is_err());
        lern_core::bruecke::schreiben_setzen(&w.vault, true).unwrap();
        let err = w.kachel_zeigen(&json!({"nummer": 1}), &echt).unwrap_err();
        assert!(err.contains("Whiteboard"), "{err}");

        // abschluss_vorschlagen rejects missing brett and malformed merken.
        assert!(w.abschluss_vorschlagen(&json!({}), &echt).is_err());
        assert!(w
            .abschluss_vorschlagen(&json!({"brett": "b1", "merken": "kein-array"}), &echt)
            .is_err());

        // Create a board via brett_lege, then test abschluss_vorschlagen dry-run and real call.
        let laid = parse(
            &w.brett_lege(
                &json!({
                    "titel": "Mechanik Abschluss",
                    "elemente": [{"art": "text", "text": "Energieerhaltung"}]
                }),
                &echt,
            )
            .unwrap(),
        );
        let brett_id = laid["brett"].as_str().unwrap();

        let dry = parse(
            &w.abschluss_vorschlagen(
                &json!({
                    "brett": brett_id,
                    "merken": ["Energie bleibt in abgeschlossenen Systemen erhalten."],
                    "karten": [],
                    "formeln": []
                }),
                &trocken,
            )
            .unwrap(),
        );
        assert_eq!(dry["gespeichert"], false);
        assert_eq!(dry["trocken"], true);

        // Real call on a free board without a lesson plan now succeeds cleanly.
        let ok = parse(
            &w.abschluss_vorschlagen(
                &json!({
                    "brett": brett_id,
                    "merken": ["Energie bleibt in abgeschlossenen Systemen erhalten."],
                    "karten": [],
                    "formeln": []
                }),
                &echt,
            )
            .unwrap(),
        );
        assert_eq!(ok["gespeichert"], true);
        assert_eq!(ok["vorschlag"]["entschieden"], false);
    }

    #[test]
    fn matrix_raster_and_new_tile_kinds_roundtrip_via_brett_lege_and_brett_lesen() {
        let (_d, w) = crate::testhilfe::beispiel();
        w.vault().set_device("pc").unwrap();
        let echt = Wunsch::default();

        let laid = crate::testhilfe::json(
            &w.brett_lege(
                &json!({
                    "titel": "Matrix-Raster Test",
                    "elemente": [
                        {
                            "art": "anwendung",
                            "titel": "Alltag",
                            "text": "Faraday-Käfig schirmt Felder ab.",
                            "raster": "1",
                            "col": 0,
                            "row": 0,
                            "spanB": 2,
                            "spanH": 1,
                            "buchstabe": "A"
                        },
                        {
                            "art": "abfrage",
                            "abfrage": "kurzcheck",
                            "titel": "Kurzcheck",
                            "daten": {
                                "fragen": [
                                    {
                                        "art": "luecke",
                                        "vor": "$E =$",
                                        "loesungen": ["F/q"],
                                        "warum": "Definition der Feldstärke"
                                    }
                                ]
                            },
                            "raster": "1",
                            "col": 0,
                            "row": 1,
                            "spanB": 1,
                            "spanH": 1,
                            "aufdecken": true
                        },
                        {
                            "art": "kopie",
                            "popup": "abschluss",
                            "titel": "Abschluss",
                            "raster": "1",
                            "col": 1,
                            "row": 1
                        }
                    ]
                }),
                &echt,
            )
            .unwrap(),
        );
        let brett_id = laid["brett"].as_str().unwrap();
        let gelesen = crate::testhilfe::json(&w.brett_lesen(&json!({"brett": brett_id})).unwrap());
        let elemente = gelesen["elemente"].as_array().unwrap();
        assert_eq!(elemente.len(), 3, "{gelesen}");
        assert_eq!(elemente[0]["art"], "anwendung");
        assert_eq!(elemente[0]["raster"], "1");
        assert_eq!(elemente[0]["col"], 0);
        assert_eq!(elemente[0]["row"], 0);
        assert_eq!(elemente[0]["spanB"], 2);
        assert_eq!(elemente[0]["spanH"], 1);
        assert_eq!(elemente[0]["buchstabe"], "A");
        assert_eq!(elemente[1]["art"], "abfrage");
        assert_eq!(elemente[1]["aufdecken"], true);
        assert_eq!(elemente[2]["art"], "kopie");
    }

    #[test]
    fn brett_block_auto_assigns_2d_matrix_cells_on_new_board_and_keeps_legacy_board() {
        let (_d, w) = crate::testhilfe::beispiel();
        w.vault().set_device("pc").unwrap();
        let echt = Wunsch::default();

        // New whiteboard without col/row/raster: auto-assigned 2D Matrix-Raster cells + letters.
        let laid = crate::testhilfe::json(
            &w.brett_block(
                &json!({
                    "neues_whiteboard": true,
                    "titel": "Freier Tutor Matrix",
                    "block": {
                        "thema": "Impulserhaltung",
                        "art": "frei",
                        "schritte": [
                            {"kachel": 1, "satz": "Hier steht der Impuls."},
                            {"kachel": 2, "satz": "Daneben der Merksatz."}
                        ]
                    },
                    "elemente": [
                        {"art": "formel", "formel": "$p = m \\cdot v$", "herkunft": "hergeleitet"},
                        {"art": "text", "text": "Impuls bleibt in abgeschlossenen Systemen erhalten."}
                    ]
                }),
                &echt,
            )
            .unwrap(),
        );
        let brett_id = laid["brett"].as_str().unwrap();
        let gelesen = crate::testhilfe::json(&w.brett_lesen(&json!({"brett": brett_id})).unwrap());
        let elemente = gelesen["elemente"].as_array().unwrap();
        assert_eq!(elemente.len(), 2, "{gelesen}");
        assert_eq!(elemente[0]["raster"], "Lektion", "{gelesen}");
        assert_eq!(elemente[1]["raster"], "Lektion", "{gelesen}");
        assert_eq!(elemente[0]["buchstabe"], "A", "{gelesen}");
        assert_eq!(elemente[1]["buchstabe"], "B", "{gelesen}");
        assert!(
            elemente[1]["lage"][0].as_i64().unwrap() > elemente[0]["lage"][0].as_i64().unwrap(),
            "multi-column 2D layout instead of vertical stack: {gelesen}"
        );
        assert!(elemente[0]["spanB"].is_u64() && elemente[0]["spanH"].is_u64());

        // Legacy board (separate board with existing non-matrix tile) stays in legacy layout.
        let (_d2, w2) = crate::testhilfe::beispiel();
        w2.vault().set_device("pc").unwrap();
        let alt_laid = crate::testhilfe::json(
            &w2.brett_lege(
                &json!({
                    "elemente": [{"art": "formel", "formel": "$E=mc^2$", "herkunft": "hergeleitet"}]
                }),
                &echt,
            )
            .unwrap(),
        );
        let alt_id = alt_laid["brett"].as_str().unwrap();
        let _ = w2
            .brett_block(
                &json!({
                    "brett": alt_id,
                    "block": {
                        "thema": "Nachsatz",
                        "art": "frei",
                        "schritte": [{"kachel": 1, "satz": "Noch eine Formel."}]
                    },
                    "elemente": [{"art": "text", "text": "Kurztext."}]
                }),
                &echt,
            )
            .unwrap();
        let alt_gelesen =
            crate::testhilfe::json(&w2.brett_lesen(&json!({"brett": alt_id})).unwrap());
        let alt_el = alt_gelesen["elemente"].as_array().unwrap();
        assert!(
            alt_el
                .iter()
                .all(|e| e.get("raster").is_none() && e.get("buchstabe").is_none()),
            "legacy board must stay non-matrix: {alt_gelesen}"
        );

        // Lesson with 3 planned steps (A, B, C), step 1 laid as A: a free `brett_block` skips B and C.
        let (_d3, w3) = crate::testhilfe::beispiel();
        w3.vault().set_device("pc").unwrap();
        let b_lektion = bretter::anlegen(w3.vault(), "Lektion Matrix", None, None, None)
            .unwrap()
            .id;
        let plan_id = lern_core::id::Id::new().to_string();
        let jetzt = chrono::Utc::now().fixed_offset();
        for ev in [
            json!({
                "art": "wb_plan",
                "brett": b_lektion,
                "plan": plan_id,
                "ablauf": "lektion",
                "schritte": [
                    {"titel": "Einstieg"},
                    {"titel": "Kern"},
                    {"titel": "Beispiel"}
                ]
            }),
            json!({"art": "wb_schritt", "brett": b_lektion, "plan": plan_id, "schritt": 0}),
        ] {
            bretter::protokoll::schreibe(w3.vault(), ev.as_object().unwrap().clone(), jetzt)
                .unwrap();
        }
        let plan_vorher = bretter::plan::stand(w3.vault(), &b_lektion)
            .unwrap()
            .unwrap();
        let schritt0 = plan_vorher.schritte[0].weg.as_ref().unwrap();
        let m0 = schritt0.matrix.as_ref().unwrap();
        let k0_id = lern_core::id::Id::new().to_string();
        let mut t0 = json!({
            "art": "formel",
            "id": k0_id,
            "formel": "$v = s / t$",
            "x": schritt0.platz[0],
            "y": schritt0.platz[1],
            "b": schritt0.platz[2],
            "h": schritt0.platz[3],
            "raster": m0.raster,
            "col": m0.col,
            "row": m0.row,
            "spanB": m0.span_b,
            "spanH": m0.span_h,
            "buchstabe": m0.buchstabe
        });
        if let Some(obj) = t0.as_object_mut() {
            obj.retain(|_, v| !v.is_null());
        }
        bretter::anhaengen(
            w3.vault(),
            &b_lektion,
            json!({"art": "brett_lege", "wer": "tutor", "element": t0})
                .as_object()
                .unwrap()
                .clone(),
            jetzt,
        )
        .unwrap();
        let plan_buchstaben: std::collections::BTreeSet<String> = plan_vorher
            .schritte
            .iter()
            .filter_map(|s| s.weg.as_ref()?.matrix.as_ref()?.buchstabe.clone())
            .collect();
        assert_eq!(plan_buchstaben.len(), 3, "{plan_vorher:?}");

        let _ = w3
            .brett_block(
                &json!({
                    "brett": b_lektion,
                    "block": {
                        "thema": "Zusatz",
                        "art": "was_ist_das",
                        "schritte": [{"kachel": 1, "teil": "skizze", "satz": "Eine kurze Nebenformel."}]
                    },
                    "elemente": [{"art": "formel", "formel": "$a = v / t$", "herkunft": "hergeleitet"}]
                }),
                &echt,
            )
            .unwrap();
        let lektion_gelesen =
            crate::testhilfe::json(&w3.brett_lesen(&json!({"brett": b_lektion})).unwrap());
        let neu_el = lektion_gelesen["elemente"]
            .as_array()
            .unwrap()
            .iter()
            .find(|e| e["id"] != k0_id.as_str())
            .unwrap();
        let vergeben = neu_el["buchstabe"].as_str().unwrap();
        assert!(
            !plan_buchstaben.contains(vergeben),
            "free brett_block reused planned lesson letter {vergeben:?}: {plan_buchstaben:?}"
        );
    }

    #[test]
    fn kapitel_auftrag_nennt_abschnitt_zelle_und_brett_block_legt_volle_breite_und_nochmal() {
        let (_d, w) = crate::testhilfe::beispiel();
        w.vault().set_device("pc").unwrap();
        let jetzt = chrono::Utc::now().fixed_offset();
        let wunsch = bretter::plan::LektionWunsch {
            cortex: None,
            quellen: Vec::new(),
            was: "Elektro- und Magnetostatik".into(),
            stil: bretter::plan::Stil {
                sprache: bretter::plan::Sprache::Normal,
                naehe: bretter::plan::Naehe::Genau,
                genauigkeit: bretter::arten::Genauigkeit::Normal,
            },
            bereiche: Vec::new(),
        };
        let plan = bretter::plan::plan_aus(
            "Ziel: Felder berechnen\nTitel: Kapitel Matrix\n\
             1. [kapitel] Elektrostatik\n   - Ladung\n   - Feld\n   - Fluss\n\
             2. [kapitel] Magnetostatik\n   - Strom\n   - Feld\n   - Induktion",
        )
        .unwrap();
        let begonnen = bretter::plan::beginne(w.vault(), &wunsch, &plan, jetzt).unwrap();
        let brett = begonnen.kopf.id;
        let echt = Wunsch::default();

        let st_plan = bretter::plan::stand(w.vault(), &brett).unwrap().unwrap();
        let w11 = st_plan.schritte[0].teile[0].weg.clone().unwrap();
        let w12 = st_plan.schritte[0].teile[1].weg.clone().unwrap();
        let m11 = w11.matrix.as_ref().unwrap();
        let m12 = w12.matrix.as_ref().unwrap();
        assert_eq!(w11.platz, [3.0, 3.0, 116.0, 92.0]);
        assert_eq!(w12.platz, [123.0, 3.0, 116.0, 92.0]);

        let erwartung = |m: &bretter::matrix::Matrix| {
            format!(
                "`raster`: \"{}\", `col`: {}, `row`: {}, `spanB`: {}, `spanH`: {}, `buchstabe`: \"{}\"",
                m.raster.as_deref().unwrap(),
                m.col.unwrap(),
                m.row.unwrap(),
                m.span_b.unwrap(),
                m.span_h.unwrap(),
                m.buchstabe.as_deref().unwrap(),
            )
        };
        for (nr, (weg_punkt, m)) in [(&w11, m11), (&w12, m12)].into_iter().enumerate() {
            let auftrag = bretter::plan::weiter(
                w.vault(),
                &brett,
                jetzt + chrono::Duration::seconds(nr as i64 + 1),
            )
            .unwrap();
            assert!(
                auftrag.contains(&erwartung(m)),
                "Abschnitt 1.{}: Auftrag fehlt {}: {auftrag}",
                nr + 1,
                erwartung(m)
            );
            let tafel_id = {
                let n = lern_core::tafeln::neu(
                    w.vault(),
                    &format!("Tafel 1.{}", nr + 1),
                    lern_core::tafeln::Quelle::Geruest(
                        r#"<div data-schritt="1" data-teil="a">A</div>"#,
                    ),
                    None,
                    &[],
                    jetzt,
                )
                .unwrap();
                lern_core::tafeln::schreiben(w.vault(), &n).unwrap().id
            };
            let _ = w
                .brett_block(
                    &json!({
                        "brett": brett,
                        "block": {
                            "thema": format!("Abschnitt 1.{}", nr + 1),
                            "art": "was_ist_das",
                            "schritte": [{"kachel": 1, "teil": "skizze", "satz": "Kurz."}]
                        },
                        "elemente": [{
                            "art": "tafel",
                            "ziel": tafel_id,
                            "b": 116,
                            "h": 92,
                            "raster": m.raster,
                            "col": m.col,
                            "row": m.row,
                            "spanB": m.span_b,
                            "spanH": m.span_h,
                            "buchstabe": m.buchstabe
                        }]
                    }),
                    &echt,
                )
                .unwrap();
            let stand_brett = bretter::lesen(w.vault(), &brett).unwrap();
            let el = stand_brett
                .elemente
                .iter()
                .map(|l| &l.element)
                .find(|e| e.get("ziel").and_then(Value::as_str) == Some(tafel_id.as_str()))
                .unwrap();
            assert_eq!(
                [
                    el["x"].as_f64().unwrap(),
                    el["y"].as_f64().unwrap(),
                    el["b"].as_f64().unwrap(),
                    el["h"].as_f64().unwrap(),
                ],
                weg_punkt.platz,
                "Abschnitt 1.{} muss exakt auf weg.platz landen",
                nr + 1
            );
            assert_eq!(el["buchstabe"].as_str(), m.buchstabe.as_deref());
        }

        // `nochmal` at 1.2 (already laid) must pick a free 2×2 cell outside all other planned sections.
        let nochmal_text = bretter::plan::nochmal(w.vault(), &brett).unwrap();
        let zahl = |schluessel: &str| -> u32 {
            let pos = nochmal_text
                .find(schluessel)
                .unwrap_or_else(|| panic!("fehlt `{schluessel}` in: {nochmal_text}"));
            nochmal_text[pos + schluessel.len()..]
                .chars()
                .take_while(|c| c.is_ascii_digit())
                .collect::<String>()
                .parse()
                .unwrap()
        };
        let n_col = zahl("`col`: ");
        let n_row = zahl("`row`: ");
        let n_sb = zahl("`spanB`: ");
        let n_sh = zahl("`spanH`: ");
        assert_eq!((n_sb, n_sh), (2, 2));
        let neu_zelle = bretter::matrix::Zelle {
            raster: "Lektion".into(),
            col: n_col,
            row: n_row,
            b: n_sb,
            h: n_sh,
            rahmen: None,
        };
        assert_ne!((n_col, n_row), (m12.col.unwrap(), m12.row.unwrap()));
        for s in &st_plan.schritte {
            for teil in &s.teile {
                let andere = teil
                    .weg
                    .as_ref()
                    .unwrap()
                    .matrix
                    .as_ref()
                    .unwrap()
                    .zelle()
                    .unwrap();
                assert!(
                    !bretter::matrix::ueberlappen(&neu_zelle, &andere),
                    "nochmal {neu_zelle:?} kollidiert mit Abschnittszelle {andere:?}"
                );
            }
        }
        assert!(
            nochmal_text.contains(&format!(
                "`buchstabe`: \"{}\"",
                m12.buchstabe.as_deref().unwrap()
            )),
            "nochmal muss Buchstabe von 1.2 behalten: {nochmal_text}"
        );
    }

    #[test]
    fn alte_lektion_mit_skizze_und_formel_bleibt_ohne_matrix_bei_brett_block() {
        let (_d, w) = crate::testhilfe::beispiel();
        w.vault().set_device("pc").unwrap();
        let brett = bretter::anlegen(w.vault(), "Alte Lektion Skizze", None, None, None)
            .unwrap()
            .id;
        let plan_id = lern_core::id::Id::new().to_string();
        let pfad_id = lern_core::id::Id::new().to_string();
        let formel_id = lern_core::id::Id::new().to_string();
        let jetzt = chrono::Utc::now().fixed_offset();
        for ev in [
            json!({
                "art": "wb_plan",
                "brett": brett,
                "plan": plan_id,
                "ablauf": "lektion",
                "schritte": [
                    {"titel": "Einstieg"},
                    {"titel": "Kern"},
                    {"titel": "Beispiel"}
                ]
            }),
            json!({"art": "wb_schritt", "brett": brett, "plan": plan_id, "schritt": 0}),
        ] {
            bretter::protokoll::schreibe(w.vault(), ev.as_object().unwrap().clone(), jetzt)
                .unwrap();
        }
        for el in [
            json!({
                "art": "pfad",
                "id": pfad_id,
                "d": "M 0 0 L 100 100",
                "x": 4,
                "y": 5,
                "b": 24,
                "h": 24
            }),
            json!({
                "art": "formel",
                "id": formel_id,
                "formel": "$F = m a$",
                "herkunft": "hergeleitet",
                "x": 34,
                "y": 5,
                "b": 20,
                "h": 8
            }),
        ] {
            bretter::anhaengen(
                w.vault(),
                &brett,
                json!({"art": "brett_lege", "wer": "tutor", "element": el})
                    .as_object()
                    .unwrap()
                    .clone(),
                jetzt,
            )
            .unwrap();
        }
        bretter::protokoll::schreibe(
            w.vault(),
            json!({
                "art": "wb_block",
                "brett": brett,
                "block": lern_core::id::Id::new().to_string(),
                "kacheln": [pfad_id, formel_id],
                "schritte": [{"kachel": pfad_id, "satz": "Eine Skizze."}]
            })
            .as_object()
            .unwrap()
            .clone(),
            jetzt,
        )
        .unwrap();

        let plan_vorher = bretter::plan::stand(w.vault(), &brett).unwrap().unwrap();
        for s in &plan_vorher.schritte {
            assert!(
                s.weg.as_ref().unwrap().matrix.is_none(),
                "vorher muss weg.matrix leer sein: {plan_vorher:?}"
            );
        }
        let platz_1_vorher = plan_vorher.schritte[1].weg.as_ref().unwrap().platz;
        let platz_2_vorher = plan_vorher.schritte[2].weg.as_ref().unwrap().platz;

        let echt = Wunsch::default();
        let _ = w
            .brett_block(
                &json!({
                    "brett": brett,
                    "block": {
                        "thema": "Zusatz",
                        "art": "was_ist_das",
                        "schritte": [{"kachel": 1, "teil": "skizze", "satz": "Noch eine Formel."}]
                    },
                    "elemente": [{"art": "formel", "formel": "$E = m c^2$", "herkunft": "hergeleitet"}]
                }),
                &echt,
            )
            .unwrap();

        let plan_nachher = bretter::plan::stand(w.vault(), &brett).unwrap().unwrap();
        for s in &plan_nachher.schritte {
            assert!(
                s.weg.as_ref().unwrap().matrix.is_none(),
                "nachher muss weg.matrix leer bleiben: {plan_nachher:?}"
            );
        }
        assert_eq!(
            plan_nachher.schritte[1].weg.as_ref().unwrap().platz,
            platz_1_vorher
        );
        assert_eq!(
            plan_nachher.schritte[2].weg.as_ref().unwrap().platz,
            platz_2_vorher
        );

        let gelesen = crate::testhilfe::json(&w.brett_lesen(&json!({"brett": brett})).unwrap());
        let neu_el = gelesen["elemente"]
            .as_array()
            .unwrap()
            .iter()
            .find(|e| e["id"] != pfad_id.as_str() && e["id"] != formel_id.as_str())
            .unwrap();
        assert!(neu_el.get("raster").is_none(), "{neu_el}");
        assert!(neu_el.get("col").is_none(), "{neu_el}");
        assert!(neu_el.get("row").is_none(), "{neu_el}");
        assert!(neu_el.get("buchstabe").is_none(), "{neu_el}");
    }

    #[test]
    fn rechnen_mcp_tool_verifies_unit_conversions_and_rejects_mismatches() {
        let (_d, w) = crate::testhilfe::beispiel();
        let ok = crate::testhilfe::json(
            &w.rechnen(&json!({
                "schritte": ["3.6 km/h", "1 m/s"]
            }))
            .unwrap(),
        );
        assert_eq!(ok["schritte"][0]["ergebnis"], "richtig", "{ok}");

        let err = crate::testhilfe::json(
            &w.rechnen(&json!({
                "schritte": ["1000 m", "1 s"]
            }))
            .unwrap(),
        );
        assert_eq!(err["schritte"][0]["ergebnis"], "einheit", "{err}");
    }

    #[test]
    fn brett_lege_ausschnitt_normalizes_array_and_defaults_caption_and_whole_page() {
        let (_d, w) = crate::testhilfe::beispiel();
        let vault = w.vault();
        vault.set_device("pc").unwrap();
        let pdf_pfad = vault
            .path("quellen")
            .join("dateien")
            .join("Optik/Skript.pdf");
        std::fs::create_dir_all(pdf_pfad.parent().unwrap()).unwrap();
        std::fs::write(&pdf_pfad, lern_core::testvault::pdf("Skript", 2)).unwrap();

        let board = bretter::anlegen(vault, "Abbildungen", None, None, None).unwrap();
        let wunsch = Wunsch::default();

        // 1. Array `[x, y, w, h]` normalized to `{x, y, b, h}` + automatic caption + default size.
        let r1 = w.brett_lege(
            &json!({
                "brett": board.id,
                "elemente": [{
                    "art": "ausschnitt",
                    "quelle": "Optik/Skript.pdf",
                    "seite": 2,
                    "bereich": [0.1, 0.2, 0.6, 0.3]
                }]
            }),
            &wunsch,
        );
        assert!(r1.is_ok(), "{r1:?}");

        // 2. Whole page when `bereich` is omitted + explicit caption kept.
        let r2 = w.brett_lege(
            &json!({
                "brett": board.id,
                "elemente": [{
                    "art": "ausschnitt",
                    "quelle": "Optik/Skript.pdf",
                    "seite": 1,
                    "text": "Abb. 1: Übersicht"
                }]
            }),
            &wunsch,
        );
        assert!(r2.is_ok(), "{r2:?}");

        // 3. Invalid page rejected with German message.
        let err_seite = w
            .brett_lege(
                &json!({
                    "brett": board.id,
                    "elemente": [{
                        "art": "ausschnitt",
                        "quelle": "Optik/Skript.pdf",
                        "seite": 5
                    }]
                }),
                &wunsch,
            )
            .unwrap_err();
        assert!(
            err_seite.contains("nur 2 Seiten") && err_seite.contains("Seite 5"),
            "{err_seite}"
        );

        // 4. Invalid array length rejected.
        let err_bereich = w
            .brett_lege(
                &json!({
                    "brett": board.id,
                    "elemente": [{
                        "art": "ausschnitt",
                        "quelle": "Optik/Skript.pdf",
                        "seite": 1,
                        "bereich": [0.1, 0.2]
                    }]
                }),
                &wunsch,
            )
            .unwrap_err();
        assert!(err_bereich.contains("4 Zahlen"), "{err_bereich}");

        // 5. Path traversal rejected.
        let err_pfad = w
            .brett_lege(
                &json!({
                    "brett": board.id,
                    "elemente": [{
                        "art": "ausschnitt",
                        "quelle": "../geheim.pdf",
                        "seite": 1
                    }]
                }),
                &wunsch,
            )
            .unwrap_err();
        assert!(err_pfad.contains("`quelle`"), "{err_pfad}");

        let stand = bretter::lesen(vault, &board.id).unwrap();
        assert_eq!(stand.elemente.len(), 2);
        let e1 = &stand.elemente[0].element;
        assert_eq!(e1["text"], "Skript.pdf, S. 2");
        assert_eq!(
            e1["bereich"],
            json!({"x": 0.1, "y": 0.2, "b": 0.6, "h": 0.3})
        );
        // Crop on A4 portrait (595×842): ceil(40 * 0.3 * 842 / (0.6 * 595)) + 4 = 29 + 4 = 33.
        assert_eq!(e1["b"], 40);
        assert_eq!(e1["h"], 33);
        let e2 = &stand.elemente[1].element;
        assert_eq!(e2["text"], "Abb. 1: Übersicht");
        assert_eq!(
            e2["bereich"],
            json!({"x": 0.0, "y": 0.0, "b": 1.0, "h": 1.0})
        );
        // Whole A4 portrait page (595×842): ceil(40 * 842 / 595) + 4 = 57 + 4 = 61.
        assert_eq!(e2["b"], 40);
        assert_eq!(e2["h"], 61);
        let format = 842.0 / 595.0;
        let bild_h = e2["b"].as_f64().unwrap() * format;
        assert!(e2["h"].as_f64().unwrap() - 4.0 >= bild_h, "{e2:?}");

        // 6. Portrait whole page in an explicit 1×1 matrix cell shrinks width instead of clipping.
        let r_matrix = w.brett_lege(
            &json!({
                "brett": board.id,
                "elemente": [{
                    "art": "ausschnitt",
                    "quelle": "Optik/Skript.pdf",
                    "seite": 1,
                    "raster": "Abb",
                    "col": 0,
                    "row": 0
                }]
            }),
            &wunsch,
        );
        assert!(r_matrix.is_ok(), "{r_matrix:?}");
        let stand = bretter::lesen(vault, &board.id).unwrap();
        let em = &stand.elemente[2].element;
        assert_eq!(em["h"], 44);
        let emb = em["b"].as_f64().unwrap();
        assert!(emb < 40.0 && emb * format <= 40.0, "{em:?}");

        // 7. Portrait whole page in a `brett_block` auto-matrix gets a 1×2 cell and fits cleanly.
        let block_board = bretter::anlegen(vault, "BlockAbb", None, None, None).unwrap();
        let r_block = w.brett_block(
            &json!({
                "brett": block_board.id,
                "elemente": [{
                    "art": "ausschnitt",
                    "quelle": "Optik/Skript.pdf",
                    "seite": 1
                }],
                "block": {
                    "thema": "Abbildung",
                    "art": "frei",
                    "schritte": [{
                        "satz": "Hier ist die ganze Seite aus dem Skript.",
                        "kachel": 1
                    }]
                }
            }),
            &wunsch,
        );
        assert!(r_block.is_ok(), "{r_block:?}");
        let bstand = bretter::lesen(vault, &block_board.id).unwrap();
        let eb = &bstand.elemente[0].element;
        assert_eq!(eb["spanB"], 1, "{eb:?}");
        assert_eq!(eb["spanH"], 2, "{eb:?}");
        assert_eq!(eb["b"], 56, "{eb:?}");
        let ebh = eb["h"].as_f64().unwrap();
        assert!(ebh <= 92.0 && ebh - 4.0 >= 56.0 * format, "{eb:?}");
    }

    #[test]
    fn brett_block_rejects_duplicate_matrix_buchstabe_without_persisting() {
        let (_d, w) = crate::testhilfe::beispiel();
        let vault = w.vault();
        vault.set_device("pc").unwrap();
        let board = bretter::anlegen(vault, "MatrixBuchstabe", None, None, None).unwrap();
        let wunsch = Wunsch::default();

        let err = w
            .brett_block(
                &json!({
                    "brett": board.id,
                    "elemente": [
                        {
                            "art": "text",
                            "text": "Erste Kachel",
                            "raster": "R1",
                            "col": 0,
                            "row": 0,
                            "buchstabe": "A"
                        },
                        {
                            "art": "text",
                            "text": "Zweite Kachel",
                            "raster": "R1",
                            "col": 1,
                            "row": 0,
                            "buchstabe": "A"
                        }
                    ],
                    "block": {
                        "thema": "Buchstaben",
                        "art": "frei",
                        "schritte": [
                            { "satz": "Hier liegt Kachel eins.", "kachel": 1 },
                            { "satz": "Und hier liegt Kachel zwei.", "kachel": 2 }
                        ]
                    }
                }),
                &wunsch,
            )
            .unwrap_err();
        assert!(err.contains("Matrix-Raster"), "{err}");
        assert!(err.contains("Buchstabe A"), "{err}");
        let stand = bretter::lesen(vault, &board.id).unwrap();
        assert!(
            stand.elemente.is_empty(),
            "nichts darf persistiert sein: {stand:?}"
        );
    }

    #[test]
    fn brett_lege_rejects_split_rechenrahmen_without_persisting() {
        let (_d, w) = crate::testhilfe::beispiel();
        let vault = w.vault();
        vault.set_device("pc").unwrap();
        let board = bretter::anlegen(vault, "MatrixRahmen", None, None, None).unwrap();
        let wunsch = Wunsch::default();

        let err = w
            .brett_lege(
                &json!({
                    "brett": board.id,
                    "elemente": [
                        {
                            "art": "text",
                            "text": "Teil eins",
                            "raster": "R1",
                            "col": 0,
                            "row": 0,
                            "rechenrahmen": "r1"
                        },
                        {
                            "art": "text",
                            "text": "Teil zwei",
                            "raster": "R1",
                            "col": 1,
                            "row": 0,
                            "rechenrahmen": "r1"
                        }
                    ]
                }),
                &wunsch,
            )
            .unwrap_err();
        assert!(err.contains("Matrix-Raster"), "{err}");
        assert!(err.contains("Rechenrahmen „r1“"), "{err}");
        let stand = bretter::lesen(vault, &board.id).unwrap();
        assert!(
            stand.elemente.is_empty(),
            "nichts darf persistiert sein: {stand:?}"
        );
    }

    #[test]
    fn brett_lege_aendere_blocks_matrix_placement_keys_but_allows_aufdecken_null() {
        let (_d, w) = crate::testhilfe::beispiel();
        let vault = w.vault();
        vault.set_device("pc").unwrap();
        let board = bretter::anlegen(vault, "AendereGuard", None, None, None).unwrap();
        let wunsch = Wunsch::default();

        let gelegt = crate::testhilfe::json(
            &w.brett_lege(
                &json!({
                    "brett": board.id,
                    "elemente": [{
                        "art": "text",
                        "text": "Merksatz",
                        "raster": "R1",
                        "col": 0,
                        "row": 0,
                        "aufdecken": true
                    }]
                }),
                &wunsch,
            )
            .unwrap(),
        );
        let tile_id = gelegt["elemente"][0].as_str().unwrap().to_string();

        for (key, val) in [
            ("col", json!(2)),
            ("row", json!(1)),
            ("spanB", json!(2)),
            ("spanH", json!(2)),
            ("raster", json!("R2")),
            ("x", json!(10)),
            ("y", json!(10)),
        ] {
            let mut felder = Map::new();
            felder.insert(key.into(), val);
            let err = w
                .brett_lege(
                    &json!({
                        "brett": board.id,
                        "aendere": [{ "id": tile_id, "felder": Value::Object(felder) }]
                    }),
                    &wunsch,
                )
                .unwrap_err();
            assert!(
                err.contains("Den Platz bestimmt") && err.contains(&format!("`{key}`")),
                "unerwarteter Fehler für `{key}`: {err}"
            );
        }

        let ok = w.brett_lege(
            &json!({
                "brett": board.id,
                "aendere": [{ "id": tile_id, "felder": { "aufdecken": null } }]
            }),
            &wunsch,
        );
        assert!(ok.is_ok(), "{ok:?}");
        let stand = bretter::lesen(vault, &board.id).unwrap();
        assert!(
            stand.elemente[0].element.get("aufdecken").is_none(),
            "{:?}",
            stand.elemente[0].element
        );
    }

    #[test]
    fn brett_lege_allows_unrelated_valid_change_on_legacy_board_with_existing_finding() {
        let (_d, w) = crate::testhilfe::beispiel();
        let vault = w.vault();
        vault.set_device("pc").unwrap();
        let board = bretter::anlegen(vault, "LegacyMatrix", None, None, None).unwrap();
        let jetzt = DateTime::parse_from_rfc3339("2026-12-22T10:00:00+01:00").unwrap();
        let wunsch = Wunsch::default();

        // Seed a legacy board directly in the log with a pre-existing duplicate `buchstabe: "A"`.
        for (col, x, text) in [(0, 0, "Alt eins"), (1, 60, "Alt zwei")] {
            let ev = json!({
                "art": "brett_lege",
                "wer": "tutor",
                "element": {
                    "art": "text",
                    "id": Id::new().to_string(),
                    "x": x,
                    "y": 0,
                    "b": 20,
                    "h": 10,
                    "text": text,
                    "raster": "R1",
                    "col": col,
                    "row": 0,
                    "buchstabe": "A"
                }
            });
            bretter::anhaengen(vault, &board.id, ev.as_object().unwrap().clone(), jetzt).unwrap();
        }
        let vor_abgleich = assembler_abgleich::abgleich(vault, &board.id).unwrap();
        assert_eq!(vor_abgleich.befunde.len(), 1, "{vor_abgleich:?}");

        // An unrelated valid tile must not be blocked by the pre-existing legacy finding.
        let ok = w.brett_lege(
            &json!({
                "brett": board.id,
                "elemente": [{
                    "art": "text",
                    "text": "Neu gültig",
                    "raster": "R1",
                    "col": 2,
                    "row": 0,
                    "buchstabe": "B"
                }]
            }),
            &wunsch,
        );
        assert!(ok.is_ok(), "{ok:?}");
        let stand = bretter::lesen(vault, &board.id).unwrap();
        assert_eq!(stand.elemente.len(), 3);

        // Introducing a NEW violation on the same legacy board is still rejected.
        let err = w
            .brett_lege(
                &json!({
                    "brett": board.id,
                    "elemente": [{
                        "art": "text",
                        "text": "Doppeltes B",
                        "raster": "R1",
                        "col": 3,
                        "row": 0,
                        "buchstabe": "B"
                    }]
                }),
                &wunsch,
            )
            .unwrap_err();
        assert!(
            err.contains("Matrix-Raster") && err.contains("Buchstabe B"),
            "{err}"
        );
        let stand = bretter::lesen(vault, &board.id).unwrap();
        assert_eq!(stand.elemente.len(), 3);
    }

    /// BF-T21 (Karte 3326): `brett_block` must reject non-existent PDFs and pages beyond the known
    /// page count in `herkunft` and `block.quelle`, while accepting valid existing PDFs and pages.
    #[test]
    fn bf_t21_brett_block_rejects_missing_or_out_of_range_pdf_sources() {
        let (_d, w) = crate::testhilfe::beispiel();
        let vault = w.vault();
        vault.set_device("pc").unwrap();
        let pdf_pfad = vault
            .path("quellen")
            .join("dateien")
            .join("Optik/Skript.pdf");
        std::fs::create_dir_all(pdf_pfad.parent().unwrap()).unwrap();
        std::fs::write(&pdf_pfad, lern_core::testvault::pdf("Skript", 20)).unwrap();
        let seiten: Vec<lern_core::quelltext::SeitenText> = (1..=20)
            .map(|seite| lern_core::quelltext::SeitenText {
                seite,
                text: format!("Optik Skript Seite {seite}"),
            })
            .collect();
        lern_core::pdftext::ablegen(vault, "Optik/Skript.pdf", &seiten).unwrap();

        let board = bretter::anlegen(vault, "Optik", None, None, None).unwrap();
        let wunsch = Wunsch::default();
        let aufruf = |herkunft: Value, quelle: Option<Value>| {
            let mut b = json!({
                "brett": board.id,
                "elemente": [{
                    "art": "formel",
                    "formel": "$n_1 \\sin\\theta_1 = n_2 \\sin\\theta_2$",
                    "herkunft": herkunft
                }],
                "block": {
                    "art": "frei",
                    "thema": "Brechungsgesetz",
                    "schritte": [{
                        "kachel": 1,
                        "satz": "Das Brechungsgesetz verknüpft die Winkel."
                    }]
                }
            });
            if let Some(q) = quelle {
                b["block"]["quelle"] = q;
            }
            b
        };

        // 1. Non-existent PDF in `herkunft` is rejected.
        let err_missing = w
            .brett_block(
                &aufruf(json!({"pdf": "NichtExistent.pdf", "seite": 12}), None),
                &wunsch,
            )
            .unwrap_err();
        assert!(
            err_missing.contains("NichtExistent.pdf"),
            "expected missing PDF error, got: {err_missing}"
        );

        // 2. Page beyond 20-page PDF in `herkunft` is rejected.
        let err_page = w
            .brett_block(
                &aufruf(json!({"pdf": "Optik/Skript.pdf", "seite": 999}), None),
                &wunsch,
            )
            .unwrap_err();
        assert!(
            err_page.contains("999") && err_page.contains("20"),
            "expected out-of-range page error, got: {err_page}"
        );

        // 3. Non-existent PDF in `block.quelle` is rejected.
        let err_quelle = w
            .brett_block(
                &aufruf(
                    json!("hergeleitet"),
                    Some(json!({"pdf": "NichtExistent.pdf", "seite": 1})),
                ),
                &wunsch,
            )
            .unwrap_err();
        assert!(
            err_quelle.contains("NichtExistent.pdf"),
            "expected missing block.quelle error, got: {err_quelle}"
        );

        // 4. Valid existing PDF + valid page in `herkunft` and `block.quelle` succeeds.
        let ok = w.brett_block(
            &aufruf(
                json!({"pdf": "Optik/Skript.pdf", "seite": 12}),
                Some(json!({"pdf": "Optik/Skript.pdf", "seite": 12})),
            ),
            &wunsch,
        );
        assert!(ok.is_ok(), "{ok:?}");
    }
}
