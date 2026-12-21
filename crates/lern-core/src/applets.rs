//! The applets of one subject, so the app can open each of them directly, without a lesson.
//!
//! Applets live once per vault under `applets/<key>/`, not per subject. An applet belongs to a
//! subject through its topics: a topic of the subject names it (`applet`), a lesson names it
//! together with a topic of the subject (`applet` + `thema`), or one of its `knoten` (from
//! `meta.json`) lists a topic of the subject. A lesson or node of the subject without such a
//! topic still ties the applet to the subject, just without a topic.
//!
//! Reading is tolerant: missing fields fall back (title = key, no version), and a broken
//! `meta.json` or a missing `applet.js` marks that applet as broken instead of failing the list.

use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

use serde::Serialize;
use serde_json::Value;
use serde_yaml::Value as Yaml;

use crate::lektion::{self, Schwere};
use crate::lernen::gueltiger_applet_key as gueltiger_key;
use crate::objekte::{self, Typ};
use crate::uebersicht::{self, ThemaEintrag};
use crate::vault::Vault;
use crate::Result;

/// A topic of the subject that uses the applet.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "AppletThema.ts"))]
pub struct AppletThema {
    pub id: String,
    pub titel: String,
    pub kapitel: Option<u32>,
    pub nr: Option<String>,
}

/// One applet in the list of a subject.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "AppletZeile.ts"))]
pub struct AppletZeile {
    /// Folder name under `applets/`; opens the applet.
    pub key: String,
    /// `titel` from `meta.json`, the key without one.
    pub titel: String,
    pub version: Option<u32>,
    /// Chapter of the first topic: the app groups applets by it.
    pub kapitel: Option<u32>,
    pub kapitel_titel: Option<String>,
    /// Topics of this subject that use the applet, in topic order. Empty if only a lesson or
    /// node without a topic ties it to the subject.
    pub themen: Vec<AppletThema>,
    /// Why the applet cannot be opened (German, shown as is); `None` if it loads.
    pub kaputt: Option<String>,
}

/// What `meta.json` says, read leniently.
struct Meta {
    titel: Option<String>,
    version: Option<u32>,
    knoten: Vec<String>,
}

/// Reads a regular UTF-8 file directly inside `ordner`, rejecting symlinks, escapes outside
/// `ordner`, and files larger than `max` bytes.
fn lies_datei(ordner: &Path, name: &str, max: u64) -> std::result::Result<String, String> {
    use std::io::Read;
    let pfad = ordner.join(name);
    let meta = match std::fs::symlink_metadata(&pfad) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Err(format!("{name} fehlt")),
        Err(e) => return Err(format!("{name} nicht lesbar: {e}")),
    };
    if !meta.is_file() {
        return Err(format!("{name} ist keine normale Datei"));
    }
    let basis = ordner
        .canonicalize()
        .map_err(|e| format!("{name} nicht lesbar: {e}"))?;
    let echt = pfad
        .canonicalize()
        .map_err(|e| format!("{name} nicht lesbar: {e}"))?;
    if !echt.starts_with(&basis) {
        return Err(format!("{name} liegt außerhalb des Applet-Ordners"));
    }
    if meta.len() > max {
        return Err(format!("{name} ist größer als {max} Bytes"));
    }
    let mut bytes = Vec::new();
    std::fs::File::open(&echt)
        .map_err(|e| format!("{name} nicht lesbar: {e}"))?
        .take(max + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("{name} nicht lesbar: {e}"))?;
    if bytes.len() as u64 > max {
        return Err(format!("{name} ist größer als {max} Bytes"));
    }
    String::from_utf8(bytes).map_err(|e| format!("{name} ist kein gültiges UTF-8: {e}"))
}

fn lies_meta(ordner: &Path) -> std::result::Result<Meta, String> {
    let text = lies_datei(ordner, "meta.json", crate::bruecke::MAX_META as u64)?;
    let text = text.strip_prefix('\u{feff}').unwrap_or(&text);
    let wert: Value =
        serde_json::from_str(text).map_err(|e| format!("meta.json ist kein gültiges JSON: {e}"))?;
    let Value::Object(obj) = wert else {
        return Err("meta.json ist kein JSON-Objekt".to_string());
    };
    Ok(Meta {
        titel: obj
            .get("titel")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|t| !t.is_empty())
            .map(str::to_string),
        version: obj
            .get("version")
            .and_then(Value::as_u64)
            .and_then(|v| u32::try_from(v).ok()),
        knoten: obj
            .get("knoten")
            .and_then(Value::as_array)
            .map(|a| {
                a.iter()
                    .filter_map(Value::as_str)
                    .map(|s| s.trim().to_string())
                    .collect()
            })
            .unwrap_or_default(),
    })
}

/// Why an applet whose `meta.json` parsed would still not open (same checks as
/// `lernen::applet_quelle`), or `None` if it opens.
fn ladefehler(ordner: &Path) -> Option<String> {
    let code = match lies_datei(ordner, "applet.js", crate::bruecke::MAX_CODE as u64) {
        Ok(c) => c,
        Err(grund) => return Some(grund),
    };
    if let Err(befunde) = lektion::lade_applet(ordner) {
        return Some(
            befunde
                .into_iter()
                .find(|b| b.schwere == Schwere::Fehler)
                .map_or_else(
                    || "meta.json ist ungültig".to_string(),
                    |b| format!("meta.json: {}", b.text),
                ),
        );
    }
    pruefe_applet_code(&code)
        .into_iter()
        .find(|b| b.schwere == Schwere::Fehler)
        .map(|b| format!("applet.js: {}", b.text))
}

/// Warnings for a fixed pixel size of 200 or more in `width`/`height` (`el.width = 800`,
/// `height: 600`, `"width", "800"`): the tile hands the applet its real size, so a fixed one is cut
/// off in a smaller tile and stays small in a larger one (AR1). `min-`/`max-` and sizes under 200
/// (icons, lines) are fine. Line by line and by words, like the rest of this check; comment lines
/// do not count.
fn feste_groessen(code: &str) -> Vec<lektion::Befund> {
    let mut b = Vec::new();
    for (nr, zeile) in code.lines().enumerate() {
        if zeile.trim_start().starts_with("//") {
            continue;
        }
        let bytes = zeile.as_bytes();
        for wort in ["width", "height"] {
            for (i, _) in zeile.match_indices(wort) {
                let davor = i.checked_sub(1).map(|j| bytes[j]);
                if davor
                    .is_some_and(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'$' | b'-'))
                {
                    continue;
                }
                let mut j = i + wort.len();
                let skip = |j: &mut usize, f: fn(u8) -> bool| {
                    while *j < bytes.len() && f(bytes[*j]) {
                        *j += 1;
                    }
                };
                skip(&mut j, |c| c == b'\'' || c == b'"');
                skip(&mut j, |c| c == b' ');
                // `=` (not `==`), `:` or the comma of `setAttribute("width", "800")`.
                match bytes.get(j) {
                    Some(b'=') if bytes.get(j + 1) != Some(&b'=') => j += 1,
                    Some(b':' | b',') => j += 1,
                    _ => continue,
                }
                skip(&mut j, |c| matches!(c, b' ' | b'\'' | b'"'));
                let start = j;
                skip(&mut j, |c| c.is_ascii_digit());
                let Ok(n) = zeile[start..j].parse::<u32>() else {
                    continue;
                };
                // A longer number such as `800.5` or `800 * k` is a calculation, not a plain size.
                let danach = bytes.get(j).copied();
                if n >= 200
                    && danach.is_none_or(|c| {
                        matches!(c, b'p' | b';' | b',' | b')' | b'}' | b' ' | b'\'' | b'"')
                    })
                {
                    let rest = zeile[j..].trim_start();
                    if !rest.starts_with(['*', '+', '-', '/']) {
                        b.push(lektion::Befund::warnung(
                            nr + 1,
                            format!(
                                "feste {} von {n} px: der Rahmen gibt die echte Größe der Kachel (`info.breite`, `info.hoehe`, `ResizeObserver`); ein festes Maß wird in einer kleinen Kachel abgeschnitten und bleibt in einer großen klein",
                                if wort == "width" { "Breite" } else { "Höhe" }
                            ),
                        ));
                    }
                }
            }
        }
    }
    b
}

/// Warning for `setInterval` (AP1, 60 fps): it is not tied to the screen's frames and keeps running
/// in a tile out of sight, where the frame holds back only `requestAnimationFrame`. Static, because
/// lern-core runs without a browser (Android too); `scripts/applets-messen.mjs` measures frames.
fn leistung(code: &str) -> Vec<lektion::Befund> {
    code.lines()
        .enumerate()
        .filter(|(_, z)| !z.trim_start().starts_with("//") && token_in(z, "setInterval("))
        .map(|(nr, _)| {
            lektion::Befund::warnung(
                nr + 1,
                "`setInterval` taktet nicht mit dem Bildschirm und läuft in verdeckten Kacheln weiter; für Bewegung `anim: true` im Kit oder `requestAnimationFrame`",
            )
        })
        .collect()
}

/// Static load check for `applet.js`: top-level `import`/`export` (classic script in
/// `frame.js`), missing `Kit.start`, old global names (`window.Lernplattform`, `AppletKit`),
/// and `style=` inside `innerHTML` strings (dropped by the frame CSP).
pub fn pruefe_applet_code(code: &str) -> Vec<lektion::Befund> {
    use lektion::Befund;
    let code = code.strip_prefix('\u{feff}').unwrap_or(code);
    let mut b = Vec::new();
    let mut hat_start = false;
    let mut inner_html = false;
    let bytes = code.as_bytes();
    let mut i = 0;
    let mut zeile = 1usize;
    let mut zeilenanfang = true;

    while i < bytes.len() {
        let c = bytes[i];
        if c == b'\n' {
            zeile += 1;
            zeilenanfang = true;
            i += 1;
            continue;
        }
        if c.is_ascii_whitespace() {
            i += 1;
            continue;
        }
        if c == b'/' && bytes.get(i + 1) == Some(&b'/') {
            i += 2;
            while i < bytes.len() && bytes[i] != b'\n' {
                i += 1;
            }
            continue;
        }
        if c == b'/' && bytes.get(i + 1) == Some(&b'*') {
            i += 2;
            while i + 1 < bytes.len() && !(bytes[i] == b'*' && bytes[i + 1] == b'/') {
                if bytes[i] == b'\n' {
                    zeile += 1;
                    zeilenanfang = true;
                }
                i += 1;
            }
            i = (i + 2).min(bytes.len());
            continue;
        }
        if c == b'\'' || c == b'"' || c == b'`' {
            let quote = c;
            let start_zeile = zeile;
            zeilenanfang = false;
            i += 1;
            let start = i;
            while i < bytes.len() && bytes[i] != quote {
                if bytes[i] == b'\\' {
                    i += 1;
                    if i < bytes.len() && bytes[i] == b'\n' {
                        zeile += 1;
                    }
                } else if bytes[i] == b'\n' {
                    zeile += 1;
                }
                i += 1;
            }
            let inhalt = &code[start..i.min(bytes.len())];
            if inner_html && inhalt.contains("style=") {
                b.push(Befund::warnung(
                    start_zeile,
                    "`style=` in `innerHTML` wird von der CSP des Applet-Rahmens verworfen; Klassen oder SVG-Attribute nutzen",
                ));
                inner_html = false;
            }
            i = (i + 1).min(bytes.len());
            continue;
        }
        if c == b';' {
            inner_html = false;
            zeilenanfang = false;
            i += 1;
            continue;
        }
        if c.is_ascii_alphabetic() || c == b'_' || c == b'$' {
            let start = i;
            i += 1;
            while i < bytes.len()
                && (bytes[i].is_ascii_alphanumeric()
                    || bytes[i] == b'_'
                    || bytes[i] == b'$'
                    || bytes[i] == b'.')
            {
                i += 1;
            }
            let wort = &code[start..i];
            if zeilenanfang && (wort == "import" || wort == "export") {
                let mut j = i;
                while j < bytes.len() && (bytes[j] == b' ' || bytes[j] == b'\t') {
                    j += 1;
                }
                if bytes.get(j) != Some(&b'(') && bytes.get(j) != Some(&b'.') {
                    b.push(Befund::fehler(
                        zeile,
                        format!(
                            "`{wort}` auf oberster Ebene: der Applet-Rahmen lädt `applet.js` als klassisches Skript, nicht als ES-Modul; `Kit.start({{…}})` direkt oder in einer IIFE aufrufen"
                        ),
                    ));
                }
            }
            if wort == "Kit.start" || wort.ends_with(".Kit.start") {
                hat_start = true;
            } else if wort == "window.Lernplattform"
                || wort.starts_with("window.Lernplattform.")
                || wort == "Lernplattform"
                || wort.starts_with("Lernplattform.")
            {
                b.push(Befund::fehler(
                    zeile,
                    "`window.Lernplattform` gibt es im Applet-Rahmen nicht; das globale Objekt heißt `Kit` (`Kit.start({…})`)",
                ));
            } else if wort == "AppletKit"
                || wort.starts_with("AppletKit.")
                || wort == "window.AppletKit"
                || wort.starts_with("window.AppletKit.")
            {
                b.push(Befund::fehler(
                    zeile,
                    "`AppletKit` gibt es im Applet-Rahmen nicht; das globale Objekt heißt `Kit` (`Kit.start({…})`)",
                ));
            }
            if wort == "innerHTML" || wort.ends_with(".innerHTML") {
                inner_html = true;
            }
            zeilenanfang = false;
            continue;
        }
        zeilenanfang = false;
        i += 1;
    }

    b.extend(feste_groessen(code));
    b.extend(leistung(code));
    if !hat_start {
        b.push(Befund::fehler(
            1,
            "applet.js ruft `Kit.start({…})` nicht auf; ohne `Kit.start` startet das Applet im Rahmen nicht",
        ));
    }
    b
}

fn yaml_text(doc: &crate::frontmatter::Document, key: &str) -> Option<String> {
    doc.get_str(key)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

/// Topic positions an applet is tied to; an empty set ties it to the subject without a topic.
type Bezuege = BTreeMap<String, BTreeSet<usize>>;

/// The applets of the subject `fach_id`, sorted by their first topic (chapter, number), then
/// by title; applets without a topic last. `None` if there is no subject with this ID.
pub fn applets_liste(vault: &Vault, fach_id: &str) -> Result<Option<Vec<AppletZeile>>> {
    let Some(themen) = uebersicht::themen_des_fachs(vault, fach_id)? else {
        return Ok(None);
    };
    let position: BTreeMap<&str, usize> = themen
        .iter()
        .enumerate()
        .map(|(i, t)| (t.id.as_str(), i))
        .collect();

    let mut bezuege: Bezuege = BTreeMap::new();
    for (i, t) in themen.iter().enumerate() {
        if let Some(key) = &t.applet {
            bezuege.entry(key.clone()).or_default().insert(i);
        }
    }

    // Unreadable lessons are left out; `lern pruefe` reports them.
    let (lektionen, _) = objekte::list(vault, Typ::Lektion)?;
    for l in &lektionen {
        let Some(key) = yaml_text(&l.doc, "applet") else {
            continue;
        };
        match yaml_text(&l.doc, "thema").and_then(|t| position.get(t.as_str()).copied()) {
            Some(i) => {
                bezuege.entry(key).or_default().insert(i);
            }
            None if yaml_text(&l.doc, "fach").as_deref() == Some(fach_id) => {
                bezuege.entry(key).or_default();
            }
            None => {}
        }
    }

    let mut metas: BTreeMap<String, std::result::Result<Meta, String>> = BTreeMap::new();
    let ordner = vault.path("applets");
    if std::fs::symlink_metadata(&ordner).is_ok_and(|m| m.is_dir()) {
        let eintraege = std::fs::read_dir(&ordner).map_err(crate::error::io(&ordner))?;
        for e in eintraege.flatten() {
            let Some(key) = e.file_name().to_str().map(str::to_string) else {
                continue;
            };
            if gueltiger_key(&key) && e.file_type().is_ok_and(|t| t.is_dir()) {
                metas.insert(key, lies_meta(&e.path()));
            }
        }
    }

    // Nodes are read only when some applet names any, since that walks every node file.
    if metas
        .values()
        .any(|m| m.as_ref().is_ok_and(|m| !m.knoten.is_empty()))
    {
        let (knoten, _) = objekte::list(vault, Typ::Knoten)?;
        let mut nach_id: BTreeMap<String, &crate::frontmatter::Document> = BTreeMap::new();
        for k in &knoten {
            if let Some(id) = yaml_text(&k.doc, "id") {
                nach_id.entry(id).or_insert(&k.doc);
            }
        }
        for (key, meta) in &metas {
            let Ok(meta) = meta else { continue };
            for id in &meta.knoten {
                let Some(doc) = nach_id.get(id) else {
                    continue;
                };
                let treffer: Vec<usize> = match doc.meta.get("themen") {
                    Some(Yaml::Sequence(s)) => s
                        .iter()
                        .filter_map(Yaml::as_str)
                        .filter_map(|t| position.get(t.trim()).copied())
                        .collect(),
                    _ => Vec::new(),
                };
                if !treffer.is_empty() {
                    bezuege.entry(key.clone()).or_default().extend(treffer);
                } else if yaml_text(doc, "fach").as_deref() == Some(fach_id) {
                    bezuege.entry(key.clone()).or_default();
                }
            }
        }
    }

    let mut zeilen: Vec<(Option<usize>, AppletZeile)> = bezuege
        .into_iter()
        .map(|(key, stellen)| {
            let erste = stellen.iter().next().copied();
            let zeile = zeile(vault, &key, metas.get(&key), &themen, &stellen);
            (erste, zeile)
        })
        .collect();
    zeilen.sort_by(|(a, x), (b, y)| {
        a.unwrap_or(usize::MAX)
            .cmp(&b.unwrap_or(usize::MAX))
            .then_with(|| x.titel.to_lowercase().cmp(&y.titel.to_lowercase()))
            .then_with(|| x.key.cmp(&y.key))
    });
    Ok(Some(zeilen.into_iter().map(|(_, z)| z).collect()))
}

fn zeile(
    vault: &Vault,
    key: &str,
    meta: Option<&std::result::Result<Meta, String>>,
    themen: &[ThemaEintrag],
    stellen: &BTreeSet<usize>,
) -> AppletZeile {
    let (titel, version, kaputt) = if !gueltiger_key(key) {
        (None, None, Some("ungültiger Schlüssel".to_string()))
    } else {
        match meta {
            None => (None, None, Some(format!("Ordner applets/{key}/ fehlt"))),
            Some(Err(grund)) => (None, None, Some(grund.clone())),
            Some(Ok(m)) => (
                m.titel.clone(),
                m.version,
                ladefehler(&vault.path("applets").join(key)),
            ),
        }
    };
    let erstes = stellen.iter().next().map(|&i| &themen[i]);
    AppletZeile {
        key: key.to_string(),
        titel: titel.unwrap_or_else(|| key.to_string()),
        version,
        kapitel: erstes.and_then(|t| t.kapitel),
        kapitel_titel: erstes.and_then(|t| t.kapitel_titel.clone()),
        themen: stellen
            .iter()
            .map(|&i| {
                let t = &themen[i];
                AppletThema {
                    id: t.id.clone(),
                    titel: t.titel.clone(),
                    kapitel: t.kapitel,
                    nr: t.nr.clone(),
                }
            })
            .collect(),
        kaputt,
    }
}

/// Things the sandboxed frame of applets and tafeln forbids (CSP without network, no storage in an
/// opaque origin, no eval): the code would fail at run time, so they are errors before it is saved.
pub const VERBOTEN: &[(&str, &str)] = &[
    ("fetch(", "Netzwerk"),
    ("XMLHttpRequest", "Netzwerk"),
    ("WebSocket", "Netzwerk"),
    ("EventSource", "Netzwerk"),
    ("sendBeacon", "Netzwerk"),
    ("importScripts", "Nachladen von Code"),
    ("import(", "Nachladen von Code"),
    ("eval(", "eval"),
    ("new Function", "eval"),
    ("Worker(", "Worker"),
    ("localStorage", "Speicher"),
    ("sessionStorage", "Speicher"),
    ("indexedDB", "Speicher"),
    ("document.cookie", "Speicher"),
    ("window.open(", "neue Fenster"),
];

/// Every use of a [`VERBOTEN`] word in `code`: line (from 1), the word without `(`, what it is.
pub fn gesperrt(code: &str) -> Vec<(usize, &'static str, &'static str)> {
    let mut aus = Vec::new();
    for (nr, zeile) in code.lines().enumerate() {
        for (nadel, was) in VERBOTEN {
            if token_in(zeile, nadel) {
                aus.push((nr + 1, nadel.trim_end_matches('('), *was));
            }
        }
    }
    aus
}

/// `nadel` at a position where it is not part of a longer name (`prefetch(` is fine).
/// Needles ending with `(` match even with spaces or tabs between name and `(`.
pub fn token_in(zeile: &str, nadel: &str) -> bool {
    let (name, klammer) = match nadel.strip_suffix('(') {
        Some(kopf) => (kopf, true),
        None => (nadel, false),
    };
    zeile.match_indices(name).any(|(i, _)| {
        let davor = zeile[..i].chars().next_back();
        if davor.is_some_and(|c| c.is_alphanumeric() || c == '_' || c == '$') {
            return false;
        }
        if klammer {
            zeile[i + name.len()..]
                .trim_start_matches([' ', '\t'])
                .starts_with('(')
        } else {
            let danach = zeile[i + name.len()..].chars().next();
            !danach.is_some_and(|c| c.is_alphanumeric() || c == '_' || c == '$')
        }
    })
}

#[cfg(test)]
mod tests;
