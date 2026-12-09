//! Field rules for subject, topic, note and exam head: one check for the app and the MCP.
//!
//! Each rule is as strict as the reader of the app (`uebersicht`, `angaben`, `altpruefung`), so
//! whatever the app shows today stays valid. The few rules beyond the reader protect data; why,
//! is in `docs/format/felder.md`. Sentences are German: the MCP passes them on as they are, the
//! app shows them.

use serde_yaml::Value;

use crate::angaben::MODI;
use crate::bearbeiten::Aenderung;
use crate::error::{Error, Result};
use crate::frontmatter::Document;
use crate::objekte::{self, Typ};
use crate::{altpruefung, bruecke, uebersicht, Id, Vault, SCHEMA_VERSION};

/// A broken field rule. `zeile` is the 1-based line of the key in `text`, if it is there.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Feldfehler {
    pub feld: &'static str,
    pub zeile: Option<usize>,
    pub satz: String,
}

/// 1-based line of a top-level key in the frontmatter.
pub fn kopf_zeile(text: &str, key: &str) -> Option<usize> {
    let mut zeilen = text.lines().enumerate();
    if zeilen.next().map(|(_, z)| z.trim_end()) != Some("---") {
        return None;
    }
    let praefix = format!("{key}:");
    for (i, z) in zeilen {
        if z.trim_end() == "---" {
            return None;
        }
        if z.starts_with(&praefix) {
            return Some(i + 1);
        }
    }
    None
}

struct Befunde<'a> {
    text: &'a str,
    fehler: Vec<Feldfehler>,
}

impl Befunde<'_> {
    fn neu(text: &str) -> Befunde<'_> {
        Befunde {
            text,
            fehler: Vec::new(),
        }
    }

    fn push(&mut self, feld: &'static str, satz: impl Into<String>) {
        self.fehler.push(Feldfehler {
            feld,
            zeile: kopf_zeile(self.text, feld),
            satz: satz.into(),
        });
    }
}

/// A field that is there and not `null`: `datum:` with nothing behind it counts as missing.
fn gesetzt<'a>(doc: &'a Document, feld: &str) -> Option<&'a Value> {
    doc.meta.get(feld).filter(|v| !v.is_null())
}

/// Why `wert` names no object of `typ`, if so (same sentences as the MCP had).
fn kein_verweis(vault: &Vault, feld: &str, id: Id, typ: Typ) -> Option<String> {
    match objekte::find(vault, id) {
        Ok(Some(o)) if o.doc.get_str("typ") == Some(typ.as_str()) => None,
        Ok(Some(o)) => Some(format!(
            "`{feld}` verweist auf {id}, das ist aber kein {} (sondern {})",
            typ.as_str(),
            o.doc.get_str("typ").unwrap_or("ohne typ")
        )),
        Ok(None) => Some(format!(
            "`{feld}` verweist auf {id}, das gibt es im Vault nicht"
        )),
        Err(e) => Some(format!("`{feld}`: {id} ist nicht lesbar: {e}")),
    }
}

/// `fach` names a subject the overview finds (by the text of its `id`, as the app looks it up).
fn fach_verweis(vault: &Vault, doc: &Document, f: &mut Befunde) {
    let Some(fach) = doc.get_str("fach").map(str::trim).filter(|s| !s.is_empty()) else {
        f.push("fach", "`fach` fehlt oder ist keine ID");
        return;
    };
    if matches!(uebersicht::fach_verzeichnis(vault, fach), Ok(Some(_))) {
        return;
    }
    let satz = match fach.parse::<Id>() {
        Ok(id) => kein_verweis(vault, "fach", id, Typ::Fach)
            .unwrap_or_else(|| format!("`fach` verweist auf {id}, das gibt es im Vault nicht")),
        Err(_) => format!("`fach` ist keine gültige ID: `{fach}`"),
    };
    f.push("fach", satz);
}

/// `fach.md`: `kurz`, `datum`, `start`, `ects`, `formelsammlung`, `notenschluessel`.
pub fn fach_pruefen(vault: &Vault, doc: &Document, text: &str) -> Vec<Feldfehler> {
    let mut f = Befunde::neu(text);
    if gesetzt(doc, "hauptskriptum")
        .is_some_and(|wert| !wert.as_str().is_some_and(crate::pdf::gueltige_quelle))
    {
        f.push(
            "hauptskriptum",
            "`hauptskriptum` ist der relative Pfad zu einer PDF, z. B. `Optik/Kurs.pdf`",
        );
    }
    if let Some(wert) = gesetzt(doc, "kurz") {
        let kurz = wert.as_str().map(str::trim).unwrap_or_default();
        let n = kurz.chars().count();
        if n == 0 || n > 16 || kurz.contains(['\n', '\r']) {
            f.push(
                "kurz",
                "`kurz` ist ein Kürzel aus 1 bis 16 Zeichen auf einer Zeile, z. B. `E4`",
            );
        }
        // The import of the Lernzentrale finds a subject by `kurz`; two of them would stop it.
        if let Ok((faecher, _)) = objekte::list(vault, Typ::Fach) {
            let doppelt = faecher.iter().find(|o| {
                o.id() != doc.id()
                    && o.doc
                        .get_str("kurz")
                        .is_some_and(|k| k.trim().to_lowercase() == kurz.to_lowercase())
            });
            if let Some(o) = doppelt {
                f.push(
                    "kurz",
                    format!("`kurz: {kurz}` trägt schon das Fach „{}“", o.titel()),
                );
            }
        }
    }
    for feld in ["datum", "start"] {
        // The overview's own reader: a list or a number there would show as no date at all.
        if gesetzt(doc, feld).is_some() && !matches!(uebersicht::datum(doc, feld), Ok(Some(_))) {
            f.push(
                feld,
                format!("`{feld}` ist ein Datum (JJJJ-MM-TT); ohne Prüfung lass das Feld weg"),
            );
        }
    }
    if gesetzt(doc, "ects").is_some_and(|v| v.as_f64().is_none_or(|x| x < 0.0)) {
        f.push("ects", "`ects` ist eine Zahl ≥ 0");
    }
    match gesetzt(doc, "formelsammlung") {
        None | Some(Value::String(_)) => {}
        // An unknown mode shows as none, and the next change in the app would drop it.
        Some(Value::Mapping(m)) => {
            let modus = m.get("modus").filter(|v| !v.is_null());
            if modus.is_some_and(|x| !x.as_str().is_some_and(|x| MODI.contains(&x.trim()))) {
                f.push(
                    "formelsammlung",
                    format!("`formelsammlung.modus` ist einer von {}", MODI.join(", ")),
                );
            }
        }
        Some(_) => f.push(
            "formelsammlung",
            "`formelsammlung` ist ein Text oder `{modus, text}`",
        ),
    }
    if let Some(satz) = farbe_fehler(doc) {
        f.push("farbe", satz);
    }
    for (feld, satz) in crate::fachformat::angaben_fehler(doc) {
        f.push(feld, satz);
    }
    if gesetzt(doc, "notenschluessel").is_some() && altpruefung::notenschluessel_aus(doc).is_none()
    {
        f.push(
            "notenschluessel",
            "`notenschluessel` sind genau vier Prozentwerte von 0 bis 100, streng absteigend, z. B. `[87, 75, 63, 50]`",
        );
    }
    f.fehler
}

/// `#rrggbb` hex string, used on subjects and on individual plan points.
pub(crate) fn farbe_ok(f: &str) -> bool {
    f.len() == 7 && f.starts_with('#') && f[1..].chars().all(|c| c.is_ascii_hexdigit())
}

/// `farbe` of a subject (0.8.20): `#rrggbb`, so every view can use it as it is.
pub fn farbe_fehler(doc: &Document) -> Option<String> {
    let farbe = gesetzt(doc, "farbe")?;
    let gut = farbe.as_str().is_some_and(farbe_ok);
    (!gut)
        .then(|| "`farbe` ist eine Farbe `#rrggbb` in Anführungszeichen, z. B. `'#3a6ea5'`".into())
}

/// A topic: `fach`, `kapitel`, `knr`, `applet`, `quellen`.
pub fn thema_pruefen(vault: &Vault, doc: &Document, text: &str) -> Vec<Feldfehler> {
    let mut f = Befunde::neu(text);
    fach_verweis(vault, doc, &mut f);
    for feld in ["kapitel", "knr"] {
        if gesetzt(doc, feld).is_some_and(|v| uebersicht::zahl(v).is_none()) {
            f.push(feld, format!("`{feld}` ist eine Zahl, z. B. `{feld}: 2`"));
        }
    }
    if let Some(key) = doc.get_str("applet").map(str::trim) {
        let ordner = format!("applets/{key}");
        let meta = format!("{ordner}/meta.json");
        // `symlink_metadata` does not follow links, so a linked folder or file counts as missing.
        let art = |rel: &str| std::fs::symlink_metadata(vault.path(rel)).ok();
        let echt = |rel: &str| vault.path(rel).canonicalize().ok();
        let da = bruecke::pfad_erlaubt(&meta)
            && art("applets").is_some_and(|m| m.is_dir())
            && art(&ordner).is_some_and(|m| m.is_dir())
            && art(&meta).is_some_and(|m| m.is_file())
            && echt(&ordner).as_deref().and_then(std::path::Path::parent)
                == echt("applets").as_deref();
        if !da {
            f.push("applet", format!("Applet `{key}` gibt es nicht"));
        }
    }
    if gesetzt(doc, "quellen").is_some_and(|v| !v.is_sequence()) {
        f.push("quellen", "`quellen` ist eine Liste");
    }
    f.fehler
}

/// The IDs of a list field, as text.
fn ids_von(doc: &Document, feld: &str) -> Vec<String> {
    doc.meta
        .get(feld)
        .and_then(Value::as_sequence)
        .map(|l| {
            l.iter()
                .filter_map(Value::as_str)
                .map(|s| s.trim().to_string())
                .collect()
        })
        .unwrap_or_default()
}

/// A note: `fach`, `themen`, `knoten`, `seite`, one note per topic.
pub fn notiz_pruefen(vault: &Vault, doc: &Document, text: &str) -> Vec<Feldfehler> {
    let mut f = Befunde::neu(text);
    if gesetzt(doc, "fach").is_some() {
        fach_verweis(vault, doc, &mut f);
    }
    for (feld, typ) in [("themen", Typ::Thema), ("knoten", Typ::Knoten)] {
        match gesetzt(doc, feld) {
            None => {}
            Some(Value::Sequence(liste)) => {
                for x in liste {
                    match x.as_str().and_then(|s| s.trim().parse::<Id>().ok()) {
                        Some(id) => {
                            if let Some(satz) = kein_verweis(vault, feld, id, typ) {
                                f.push(feld, satz);
                            }
                        }
                        None => f.push(feld, format!("`{feld}` enthält etwas, das keine ID ist")),
                    }
                }
            }
            Some(_) => f.push(feld, format!("`{feld}` ist eine Liste von IDs")),
        }
    }
    let seite = match gesetzt(doc, "seite") {
        None => false,
        Some(Value::Bool(b)) => *b,
        Some(_) => {
            f.push("seite", "`seite` ist true oder false");
            false
        }
    };
    // One note per topic: a second one with the same single topic would hide this one.
    let themen = ids_von(doc, "themen");
    if let ([thema], false) = (themen.as_slice(), seite) {
        if let Ok((notizen, _)) = objekte::list(vault, Typ::Notiz) {
            let andere = notizen.iter().find(|n| {
                n.id() != doc.id()
                    && ids_von(&n.doc, "themen").as_slice() == std::slice::from_ref(thema)
                    && n.doc.meta.get("seite").and_then(Value::as_bool) != Some(true)
            });
            if let Some(a) = andere {
                f.push(
                    "themen",
                    format!(
                        "Das Thema hat schon die Notiz „{}“; eine weitere Seite dazu braucht `seite: true`",
                        a.titel()
                    ),
                );
            }
        }
    }
    f.fehler
}

/// The head of an exam as `altpruefung::Pruefung::from_document` reads it, sentence by sentence
/// and with lines; the parts (`teilaufgaben`) stay with the reader.
pub fn pruefungskopf_pruefen(vault: &Vault, doc: &Document, text: &str) -> Vec<Feldfehler> {
    let mut f = Befunde::neu(text);
    let meta = &doc.meta;
    if doc.get_str("typ") != Some("pruefung") {
        f.push("typ", "`typ` muss `pruefung` sein");
    }
    if meta.get("schema").and_then(Value::as_u64) != Some(u64::from(SCHEMA_VERSION)) {
        f.push("schema", "`schema: 1` fehlt oder ist falsch");
    }
    if doc.id().is_none() {
        f.push("id", "`id` fehlt oder ist keine ULID");
    }
    if doc.get_str("titel").is_none_or(|t| t.trim().is_empty()) {
        f.push("titel", "`titel` fehlt oder ist leer");
    }
    match doc.get_str("fach").map(str::trim) {
        None | Some("") => f.push(
            "fach",
            "`fach` fehlt; ohne Fach weiß niemand, wohin die Prüfung gehört",
        ),
        Some(s) => match s.parse::<Id>() {
            Err(_) => f.push("fach", format!("`fach` ist keine gültige ID: `{s}`")),
            Ok(_) => fach_verweis(vault, doc, &mut f),
        },
    }
    // The reader takes the day only, so a time behind it would make the exam unreadable.
    if let Some(v) = gesetzt(doc, "datum") {
        let ok = v
            .as_str()
            .is_some_and(|s| chrono::NaiveDate::parse_from_str(s.trim(), "%Y-%m-%d").is_ok());
        if !ok {
            f.push("datum", "`datum` muss ein ISO-Datum sein (JJJJ-MM-TT)");
        }
    }
    match doc.get_str("art") {
        Some("pruefung" | "gedaechtnisprotokoll" | "altfragen" | "uebung" | "ki_probe") => {}
        Some(a) => f.push(
            "art",
            format!("`art` ist `{a}`, erlaubt: pruefung, gedaechtnisprotokoll, altfragen, uebung, ki_probe"),
        ),
        None => f.push(
            "art",
            "`art` fehlt (pruefung, gedaechtnisprotokoll, altfragen, uebung oder ki_probe)",
        ),
    }
    if gesetzt(doc, "dauer").is_some_and(|v| !v.as_u64().is_some_and(|n| n <= u64::from(u32::MAX)))
    {
        f.push("dauer", "`dauer` sind ganze Minuten, z. B. `dauer: 90`");
    }
    if gesetzt(doc, "max").is_some_and(|v| !v.as_f64().is_some_and(|x| x.is_finite() && x >= 0.0)) {
        f.push("max", "`max` muss eine Zahl ≥ 0 sein");
    }
    if gesetzt(doc, "unberuehrt").is_some_and(|v| !v.is_bool()) {
        f.push("unberuehrt", "`unberuehrt` muss true oder false sein");
    }
    f.fehler
}

/// For the app: refuses a change when one of the changed keys breaks its rule. Old mistakes in
/// other fields stay, so a typo by hand never blocks an unrelated edit.
pub(crate) fn aenderung_pruefen(fehler: Vec<Feldfehler>, aenderungen: &[Aenderung]) -> Result<()> {
    match fehler
        .into_iter()
        .find(|f| aenderungen.iter().any(|(k, _)| *k == f.feld))
    {
        Some(f) => Err(Error::Rejected(f.satz)),
        None => Ok(()),
    }
}

#[cfg(test)]
mod tests;
