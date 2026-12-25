//! Tafeln (BUEHNE-6): small HTML pages the tutor writes in seconds when it notices a gap, shown
//! at once on the stage and kept in the vault, `tafeln/<id>-<slug>/` in Git like the applets.
//! `tafel.md` holds the metadata as frontmatter and the markup as its text, `tafel.js` the
//! scripts: the frame's CSP runs no inline script, so they need a file of their own. A tafel can
//! also come from a template (`vorlagen/<key>/`) and the model's data, which the code checks
//! against the template's schema first. See `docs/format/tafeln.md`.

use std::path::{Path, PathBuf};

use chrono::{DateTime, FixedOffset, SecondsFormat};
use serde::Serialize;
use serde_yaml::Value;

use crate::atomic::{remove_file, rename, write_atomic};
use crate::error::{io, Error, Result};
use crate::frontmatter::{self, Document};
use crate::karten::Befunde;
use crate::lektion::Befund;
use crate::slug::slug;
use crate::{objekte, Id, Vault, SCHEMA_VERSION};

mod schema;
mod whiteboard;

pub const ORDNER: &str = "tafeln";
const DATEI: &str = "tafel.md";
const SKRIPT: &str = "tafel.js";
const DATEN: &str = "daten.json";
pub const VORLAGEN: &str = "vorlagen";
const VORLAGE_HTML: &str = "vorlage.html";
const VORLAGE_SCHEMA: &str = "schema.json";
const TYP: &str = "tafel";
/// A page of explanation, not a program: beyond this an applet is the better place.
pub const MAX_BYTES: usize = 512 * 1024;
const MAX_TITEL: usize = 200;
const MAX_KNOTEN: usize = 20;
/// Attributes that name something to load or to go to.
const URL_ATTRIBUTE: &[&str] = &[
    "src",
    "href",
    "srcset",
    "action",
    "formaction",
    "poster",
    "data",
    "background",
];
/// Tags that embed another document.
const FREMDE_SEITEN: &[&str] = &["<iframe", "<frame", "<object", "<embed"];
/// Namespaces of inline SVG and MathML are no addresses to load from.
const NAMENSRAUM: &str = "http://www.w3.org/";

/// Smallest size (board units, 1 unit = 10 px) of a tile the tutor builds anew with
/// `kachel_bauen`: below it a matrix or a sketch is a stamp nobody can read (feedback 4. 12.,
/// 0.8.15: Gemini Live laid a tiny „Beispielmatrix“ card).
pub const MIN_KACHEL_B: f64 = 28.0;
pub const MIN_KACHEL_H: f64 = 20.0;

/// The size of a new tile, checked before anything is written; the message names the way out.
pub fn pruefe_groesse(b: f64, h: f64) -> std::result::Result<(), String> {
    if b < MIN_KACHEL_B || h < MIN_KACHEL_H {
        return Err(format!(
            "Eine gebaute Kachel ist mindestens {MIN_KACHEL_B} mal {MIN_KACHEL_H} Einheiten groß \
             (hier {b} × {h}; zu sehen sind rund 100 × 50), damit man darin etwas lesen kann. \
             Nimm `b` und `h` größer, z. B. 40 × 30."
        ));
    }
    Ok(())
}

/// A tafel that calls itself a matrix but sets determinant bars (`vmatrix`): a hint for the
/// model that comes with the finished tile, never a refusal or a silent change (a `vmatrix` is
/// right in a characteristic polynomial). A „Determinante“ in the title is the exception.
pub fn matrix_hinweis(titel: &str, html: &str) -> Option<String> {
    let t = titel.to_lowercase();
    if !t.contains("matri") || t.contains("determinante") {
        return None;
    }
    html.contains("vmatrix")
        .then(|| {
            "In einer Matrix stehen runde oder eckige Klammern (`pmatrix` oder `bmatrix`); senkrechte \
             Striche (`vmatrix`) bedeuten eine Determinante. Ist eine Matrix gemeint, bau die Kachel \
             mit `pmatrix` neu; ist eine Determinante gemeint (z. B. im charakteristischen \
             Polynom), lass sie."
                .to_string()
        })
}

/// One tafel as lists and the stage name it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Tafel {
    pub id: String,
    pub titel: String,
    pub erstellt: String,
    pub thema: Option<String>,
    pub knoten: Vec<String>,
    /// The template it came from.
    pub vorlage: Option<String>,
    /// An Erklärkachel: the version of the frame `Erklaer` the frame loads for it
    /// (`docs/format/erklaerkachel.md`).
    pub geruest: Option<u64>,
    /// The folder, relative to the vault with `/`.
    pub ordner: String,
    /// The number of the version in the folder: 1 for a tafel never carried on, `n + 1` after
    /// each `fortschreiben`. The older ones lie in `verlauf/<n>/`.
    pub fassung: u64,
}

/// A tafel to show: the markup goes into the frame page, `skript` is loaded from its file.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Inhalt {
    pub tafel: Tafel,
    pub html: String,
    pub skript: Option<PathBuf>,
    /// The data of a tafel from a template, for its script.
    pub daten: Option<serde_json::Value>,
}

/// A template as the model chooses it: its key and the schema its data must fit.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct VorlageInfo {
    pub key: String,
    pub schema: serde_json::Value,
}

/// Where a new tafel comes from: a page as the model wrote it, or a template and its data.
#[derive(Debug, Clone, Copy)]
pub enum Quelle<'a> {
    Html(&'a str),
    /// A page on the frame `Erklaer`: free HTML with the stricter script rules of an Erklärkachel.
    Geruest(&'a str),
    Vorlage {
        key: &'a str,
        daten: &'a serde_json::Value,
    },
}

/// A template that passed its check.
struct Vorlage {
    html: String,
    schema: serde_json::Value,
}

/// A checked new tafel, not written yet; a dry run stops here.
#[derive(Debug, Clone)]
pub struct Neu {
    pub tafel: Tafel,
    text: String,
    skript: String,
    daten: Option<String>,
    /// Set when it carries on a tafel that exists: the version it puts in the place of.
    ersetzt: Option<u64>,
}

/// What a tafel that exists is carried on with.
#[derive(Debug, Clone, Copy)]
pub enum Aenderung<'a> {
    /// The whole page anew, or the data of its template.
    Neu(Quelle<'a>),
    /// A fragment of HTML behind the markup; its scripts go behind the old ones.
    Anhaengen(&'a str),
    /// One passage of the markup, which must stand there exactly once, for another.
    Ersetzen { alt: &'a str, neu: &'a str },
}

/// The most versions one tafel keeps: beyond this a new tafel is the better start.
pub const MAX_FASSUNGEN: u64 = 50;

/// What a tafel carried on keeps of the old one.
struct Bestand {
    id: Id,
    ordner: String,
    erstellt: String,
    fassung: u64,
}

impl Neu {
    /// What the files will hold, for the `stand` of the bridge's trail.
    pub fn bytes(&self) -> Vec<u8> {
        let daten = self.daten.as_deref().unwrap_or_default();
        [
            self.text.as_bytes(),
            self.skript.as_bytes(),
            daten.as_bytes(),
        ]
        .concat()
    }
}

fn abgelehnt(text: impl Into<String>) -> Error {
    Error::Rejected(text.into())
}

/// Checks a new tafel, a page as the model wrote it (also a whole one with `<html>` and
/// `<head>`) or a template with data that fit its schema, and takes the inline scripts out.
/// Writes nothing.
pub fn neu(
    vault: &Vault,
    titel: &str,
    quelle: Quelle<'_>,
    thema: Option<&str>,
    knoten: &[String],
    jetzt: DateTime<FixedOffset>,
) -> Result<Neu> {
    bauen(vault, titel, quelle, thema, knoten, jetzt, None)
}

/// Carries on a tafel that exists: the same `id`, folder and start, the next `fassung`. The old
/// version moves to `verlauf/<n>/` when it is written. Checks everything like a new tafel and
/// writes nothing. `thema` and `knoten` replace those of the tafel when given (`None`: it keeps
/// them), so nothing asked for is dropped silently.
pub fn fortschreiben(
    vault: &Vault,
    id: &str,
    titel: Option<&str>,
    thema: Option<&str>,
    knoten: Option<&[String]>,
    aenderung: Aenderung<'_>,
    jetzt: DateTime<FixedOffset>,
) -> Result<Neu> {
    let alt = {
        let _sperre = sperre(vault)?;
        rette_alte(vault)?;
        lesen(vault, id)?
    };
    let t = &alt.tafel;
    if t.fassung >= MAX_FASSUNGEN {
        return Err(abgelehnt(format!(
            "Die Tafel hat schon {MAX_FASSUNGEN} Fassungen. Eine neue Tafel anlegen."
        )));
    }
    let skript = match &alt.skript {
        Some(p) => std::fs::read_to_string(p).map_err(io(p))?,
        None => String::new(),
    };
    // The markup stays whole and its scripts come first, so a fragment's scripts follow them.
    let weiter = |markup: &str| {
        if t.vorlage.is_some() || t.geruest.is_some() {
            return Err(abgelehnt(
                "Eine Tafel aus einer Vorlage oder eine Erklärkachel lässt sich nicht stückweise ändern: die ganze Seite (`html`) oder neue `daten` schicken.",
            ));
        }
        let skript = if skript.is_empty() {
            String::new()
        } else {
            format!("<script>{skript}</script>\n")
        };
        Ok(format!("{skript}{markup}"))
    };
    let seite;
    let quelle = match aenderung {
        Aenderung::Neu(q) => q,
        Aenderung::Anhaengen(f) => {
            seite = weiter(&format!("{}\n{f}", alt.html.trim_end()))?;
            Quelle::Html(&seite)
        }
        Aenderung::Ersetzen { alt: von, neu } => {
            let n = if von.is_empty() {
                0
            } else {
                alt.html.matches(von).count()
            };
            if n != 1 {
                return Err(abgelehnt(format!(
                    "`ersetze.alt` muss genau einmal im Text der Tafel stehen, steht aber {n}-mal da."
                )));
            }
            seite = weiter(&alt.html.replacen(von, neu, 1))?;
            Quelle::Html(&seite)
        }
    };
    let bestand = Bestand {
        id: ordner_id_aus(&t.id)?,
        ordner: t.ordner.clone(),
        erstellt: t.erstellt.clone(),
        fassung: t.fassung + 1,
    };
    bauen(
        vault,
        titel.unwrap_or(&t.titel),
        quelle,
        thema.or(t.thema.as_deref()),
        knoten.unwrap_or(&t.knoten),
        jetzt,
        Some(bestand),
    )
}

fn ordner_id_aus(id: &str) -> Result<Id> {
    id.parse()
        .map_err(|_| abgelehnt("Die Tafel hat keine gültige `id`."))
}

fn bauen(
    vault: &Vault,
    titel: &str,
    quelle: Quelle<'_>,
    thema: Option<&str>,
    knoten: &[String],
    jetzt: DateTime<FixedOffset>,
    bestand: Option<Bestand>,
) -> Result<Neu> {
    let titel = titel.trim();
    if titel.is_empty() || titel.chars().count() > MAX_TITEL || titel.chars().any(char::is_control)
    {
        return Err(abgelehnt("`titel` ist eine Zeile mit 1 bis 200 Zeichen."));
    }
    let geruest = matches!(quelle, Quelle::Geruest(_));
    let (html, vorlage) = match quelle {
        Quelle::Html(html) | Quelle::Geruest(html) => (html.to_string(), None),
        Quelle::Vorlage { key, daten } => {
            let v = vorlage_laden(vault, key)?;
            let mut fehler = schema::pruefe_daten(&v.schema, daten);
            if fehler.is_empty() && key == whiteboard::KEY {
                fehler = whiteboard::pruefe(daten);
            }
            if !fehler.is_empty() {
                return Err(abgelehnt(format!(
                    "Die Daten passen nicht zur Vorlage „{key}“: {} Das Schema nennt `tafeln` (Feld `vorlagen`).",
                    fehler.join(" ")
                )));
            }
            let mut text = serde_json::to_string_pretty(daten)?;
            text.push('\n');
            (v.html, Some((key.to_string(), text)))
        }
    };
    let groesse = html.len() + vorlage.as_ref().map_or(0, |(_, d)| d.len());
    if groesse > MAX_BYTES {
        return Err(abgelehnt(format!(
            "Die Tafel hat {} KB, erlaubt sind 512 KB. Kürzer fassen oder ein Applet bauen.",
            groesse / 1024
        )));
    }
    let html = html
        .strip_prefix('\u{feff}')
        .unwrap_or(&html)
        .replace("\r\n", "\n");
    if html.trim().is_empty() {
        return Err(abgelehnt("`html` ist leer."));
    }
    let (mut markup, mut skript) = skripte_trennen(&html).map_err(abgelehnt)?;
    if geruest {
        skript = crate::erklaer::takt_setzen(&skript).map_err(|f| abgelehnt(f.join(" ")))?;
    }
    let fehler = pruefe_inhalt(&markup, &skript, geruest);
    if !fehler.is_empty() {
        return Err(abgelehnt(fehler.join(" ")));
    }
    let thema = thema
        .map(str::trim)
        .filter(|t| !t.is_empty())
        .map(|t| objekt_id(vault, t, "thema", "Thema"))
        .transpose()?;
    if knoten.len() > MAX_KNOTEN {
        return Err(abgelehnt("Höchstens 20 `knoten`."));
    }
    let knoten = knoten
        .iter()
        .map(|k| objekt_id(vault, k.trim(), "knoten", "Knoten"))
        .collect::<Result<Vec<_>>>()?;

    let jetzt_text = jetzt.to_rfc3339_opts(SecondsFormat::Secs, false);
    let (id, erstellt, fassung) = match &bestand {
        Some(b) => (b.id, b.erstellt.clone(), b.fassung),
        None => (Id::new(), jetzt_text.clone(), 1),
    };
    let mut doc = Document::new(id, TYP, titel);
    doc.set("erstellt", erstellt.clone());
    if fassung > 1 {
        doc.set("fassung", fassung);
        doc.set("geaendert", jetzt_text);
    }
    if let Some(t) = &thema {
        doc.set("thema", t.clone());
    }
    if !knoten.is_empty() {
        doc.set("knoten", knoten.clone());
    }
    if let Some((key, _)) = &vorlage {
        doc.set("vorlage", key.clone());
    }
    if geruest {
        doc.set("geruest", crate::erklaer::GERUEST);
    }
    if !markup.ends_with('\n') {
        markup.push('\n');
    }
    doc.body = markup;
    let text = doc.render();
    // The same sum as the check of a saved tafel, frontmatter included: what is saved can be shown.
    let groesse = text.len() + skript.len() + vorlage.as_ref().map_or(0, |(_, d)| d.len());
    if groesse > MAX_BYTES {
        return Err(abgelehnt(format!(
            "Die Tafel hat mit Metadaten {} KB, erlaubt sind 512 KB. Kürzer fassen oder ein Applet bauen.",
            groesse.div_ceil(1024)
        )));
    }
    Ok(Neu {
        tafel: Tafel {
            id: id.to_string(),
            titel: titel.to_string(),
            erstellt,
            thema,
            knoten,
            ordner: bestand.as_ref().map_or_else(
                || format!("{ORDNER}/{id}-{}", slug(titel)),
                |b| b.ordner.clone(),
            ),
            vorlage: vorlage.as_ref().map(|(k, _)| k.clone()),
            geruest: geruest.then_some(crate::erklaer::GERUEST),
            fassung,
        },
        text,
        skript,
        daten: vorlage.map(|(_, d)| d),
        ersetzt: bestand.map(|b| b.fassung - 1),
    })
}

/// A template by key that passes its check.
fn vorlage_laden(vault: &Vault, key: &str) -> Result<Vorlage> {
    let ordner = vault.path(VORLAGEN).join(key);
    // The key is checked before it becomes a path, so no folder outside `vorlagen/` is named.
    let da = crate::lernen::gueltiger_applet_key(key)
        && std::fs::symlink_metadata(&ordner).is_ok_and(|m| m.is_dir());
    if !da {
        return Err(abgelehnt(format!(
            "Keine Vorlage „{key}“ unter vorlagen/. Keys aus `tafeln` (Feld `vorlagen`)."
        )));
    }
    match pruefe_vorlage(&ordner) {
        (Some(v), f) if f.is_empty() => Ok(v),
        (_, f) => {
            let gruende: Vec<String> = f.into_iter().map(|(_, t)| t).collect();
            Err(abgelehnt(format!(
                "Die Vorlage „{key}“ besteht die Prüfung nicht (`lern pruefe`): {}",
                gruende.join(" ")
            )))
        }
    }
}

/// A template with its example, so he sees what a tutor can build quickly (idea of 10. 11.).
/// The tafel „Beispiel: <title>“ is made once from the schema's first `examples` entry (or data
/// built from the schema) and found again after that.
pub fn beispiel(vault: &Vault, key: &str, jetzt: DateTime<FixedOffset>) -> Result<Tafel> {
    let v = vorlage_laden(vault, key)?;
    let titel = format!("Beispiel: {}", v.schema["title"].as_str().unwrap_or(key));
    let gleich = |t: &Tafel| t.vorlage.as_deref() == Some(key) && t.titel == titel;
    if let Some(t) = liste(vault, None)?.into_iter().find(gleich) {
        return Ok(t);
    }
    let daten = schema::beispiel(&v.schema);
    let quelle = Quelle::Vorlage { key, daten: &daten };
    schreiben(vault, &neu(vault, &titel, quelle, None, &[], jetzt)?)
}

/// The templates that pass their check, by key.
pub fn vorlagen(vault: &Vault) -> Result<Vec<VorlageInfo>> {
    Ok(unterordner(&vault.path(VORLAGEN))?
        .into_iter()
        .filter_map(|o| {
            let key = o.file_name()?.to_str()?.to_string();
            match pruefe_vorlage(&o) {
                (Some(v), f) if f.is_empty() => Some(VorlageInfo {
                    key,
                    schema: v.schema,
                }),
                _ => None,
            }
        })
        .collect())
}

/// The ID of an object of type `typ` that is in the vault; `wort` names the type in German.
fn objekt_id(vault: &Vault, text: &str, typ: &str, wort: &str) -> Result<String> {
    let fehlt = || {
        abgelehnt(format!(
            "`{typ}` „{text}“ ist kein {wort} im Vault. IDs aus `suche` oder `objekte` übernehmen."
        ))
    };
    let id: Id = text.parse().map_err(|_| fehlt())?;
    objekte::find(vault, id)?
        .filter(|o| o.doc.get_str("typ") == Some(typ))
        .map(|_| id.to_string())
        .ok_or_else(fehlt)
}

/// Writes a checked tafel as a whole: both files go into a hidden folder that then takes its
/// place, so a crash leaves no half tafel the app would try to show.
pub fn schreiben(vault: &Vault, neu: &Neu) -> Result<Tafel> {
    if let Some(alt) = neu.ersetzt {
        return fortschreiben_schreiben(vault, neu, alt);
    }
    let bau = vault.path(ORDNER).join(format!(".neu-{}", neu.tafel.id));
    let ziel = vault.root().join(&neu.tafel.ordner);
    let gebaut = write_atomic(&bau.join(DATEI), neu.text.as_bytes())
        .and_then(|()| match neu.skript.as_str() {
            "" => Ok(()),
            s => write_atomic(&bau.join(SKRIPT), s.as_bytes()),
        })
        .and_then(|()| match &neu.daten {
            Some(d) => write_atomic(&bau.join(DATEN), d.as_bytes()),
            None => Ok(()),
        })
        .and_then(|()| rename(&bau, &ziel));
    if gebaut.is_err() {
        let _ = std::fs::remove_dir_all(&bau);
    }
    gebaut.map(|()| neu.tafel.clone())
}

const SPERRE_DATEI: &str = "tafeln.lock";

/// Cross-process write lock for `tafeln/` folder swaps (`fortschreiben_schreiben` and `rette_alte`).
/// Separate from `bruecke::sperre_nehmen`, which MCP callers may already hold.
fn sperre(vault: &Vault) -> Result<crate::bruecke::SchreibSperre> {
    let pfad = vault
        .root()
        .join(crate::vault::LOCAL_DIR)
        .join(SPERRE_DATEI);
    crate::bruecke::sperre_an(&pfad, crate::bruecke::SPERRE_WARTEN)
}

/// Carries on a tafel in its folder as a whole, like a new one: the folder is built anew beside
/// it (old files, the history with the old version added, the new files) and then takes its
/// place, so a break leaves either the old tafel or the new one, never files of both. Between
/// the two renames the folder is missing for an instant; a break there leaves it as `.alt-<id>`,
/// which the next write puts back (`rette_alte`).
fn fortschreiben_schreiben(vault: &Vault, neu: &Neu, alt: u64) -> Result<Tafel> {
    let _sperre = sperre(vault)?;
    let ziel = vault.root().join(&neu.tafel.ordner);
    let bau = vault.path(ORDNER).join(format!(".neu-{}", neu.tafel.id));
    let name = ziel
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let weg = vault.path(ORDNER).join(format!(".alt-{name}"));
    rette_alte(vault)?;
    let aktuell = lies_meta(&ziel)?
        .meta
        .get("fassung")
        .and_then(Value::as_u64)
        .unwrap_or(1);
    if aktuell != alt {
        return Err(abgelehnt(format!(
            "Die Tafel {} wurde inzwischen geändert (Fassung {aktuell}, erwartet {alt}). Neu lesen und noch einmal.",
            neu.tafel.id
        )));
    }
    let _ = std::fs::remove_dir_all(&bau);
    let _ = std::fs::remove_dir_all(&weg);
    let gebaut = (|| -> Result<()> {
        kopiere_ordner(&ziel, &bau)?;
        // Version `alt` goes into the history whole (never over one that is there).
        let verlauf = bau.join("verlauf").join(alt.to_string());
        if !verlauf.exists() {
            for name in [DATEI, SKRIPT, DATEN] {
                let quelle = ziel.join(name);
                if echte_datei(&quelle) {
                    let inhalt = std::fs::read(&quelle).map_err(io(&quelle))?;
                    write_atomic(&verlauf.join(name), &inhalt)?;
                }
            }
        }
        let ersetze = |name: &str, inhalt: Option<&str>| -> Result<()> {
            let pfad = bau.join(name);
            match inhalt {
                Some(i) => write_atomic(&pfad, i.as_bytes()),
                None => match remove_file(&pfad) {
                    Err(Error::Io { source, .. })
                        if source.kind() == std::io::ErrorKind::NotFound =>
                    {
                        Ok(())
                    }
                    r => r,
                },
            }
        };
        ersetze(SKRIPT, Some(neu.skript.as_str()).filter(|s| !s.is_empty()))?;
        ersetze(DATEN, neu.daten.as_deref())?;
        ersetze(DATEI, Some(&neu.text))
    })();
    if let Err(e) = gebaut {
        let _ = std::fs::remove_dir_all(&bau);
        return Err(e);
    }
    rename(&ziel, &weg).inspect_err(|_| {
        let _ = std::fs::remove_dir_all(&bau);
    })?;
    if let Err(e) = rename(&bau, &ziel) {
        let _ = rename(&weg, &ziel);
        let _ = std::fs::remove_dir_all(&bau);
        return Err(e);
    }
    let _ = std::fs::remove_dir_all(&weg);
    Ok(neu.tafel.clone())
}

/// A break between the two renames of a write left the old folder as `.alt-<folder>`: put every
/// such folder back where its tafel is missing, and drop those whose tafel stands.
fn rette_alte(vault: &Vault) -> Result<()> {
    let wurzel = vault.path(ORDNER);
    let Ok(eintraege) = std::fs::read_dir(&wurzel) else {
        return Ok(());
    };
    for e in eintraege.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        let Some(original) = name.strip_prefix(".alt-") else {
            continue;
        };
        let ziel = wurzel.join(original);
        if ziel.exists() {
            let _ = std::fs::remove_dir_all(e.path());
        } else {
            rename(&e.path(), &ziel)?;
        }
    }
    Ok(())
}

/// Copies the regular files and folders below `von` to `nach` (links are left out).
fn kopiere_ordner(von: &Path, nach: &Path) -> Result<()> {
    std::fs::create_dir_all(nach).map_err(io(nach))?;
    for e in std::fs::read_dir(von).map_err(io(von))? {
        let e = e.map_err(io(von))?;
        let (quelle, ziel) = (e.path(), nach.join(e.file_name()));
        let art = e.file_type().map_err(io(&quelle))?;
        if art.is_dir() {
            kopiere_ordner(&quelle, &ziel)?;
        } else if art.is_file() {
            std::fs::copy(&quelle, &ziel).map_err(io(&quelle))?;
        }
    }
    Ok(())
}

/// The tafels of the vault, the newest first; with `thema` only those of this topic. One without
/// a readable `tafel.md` is left out here, `lern pruefe` reports it.
pub fn liste(vault: &Vault, thema: Option<&str>) -> Result<Vec<Tafel>> {
    let thema = thema.map(str::trim).filter(|t| !t.is_empty());
    let mut alle: Vec<Tafel> = unterordner(&vault.path(ORDNER))?
        .into_iter()
        .filter_map(|o| Some(eintrag(&o, &lies_meta(&o).ok()?, vault)))
        .filter(|t| thema.is_none() || t.thema.as_deref() == thema)
        .collect();
    // ULIDs sort by time.
    alle.sort_by(|a, b| b.id.cmp(&a.id));
    Ok(alle)
}

/// Every tafel folder, unsorted, and beside each why it cannot be shown (German) if it does not
/// pass its check. For a list the learner opens from: a broken tafel is marked there instead of
/// missing. One whose `tafel.md` cannot be read stands with its folder name as ID and title.
pub fn liste_mit_kaputten(vault: &Vault) -> Result<Vec<(Tafel, Option<String>)>> {
    Ok(unterordner(&vault.path(ORDNER))?
        .into_iter()
        .map(|o| {
            let (doc, befunde) = pruefe_ordner(&o);
            let mut t = eintrag(&o, &doc.unwrap_or_default(), vault);
            let name = o.file_name().map(|n| n.to_string_lossy().into_owned());
            if t.id.is_empty() {
                t.id = name.clone().unwrap_or_default();
            }
            if t.titel.is_empty() {
                t.titel = name.unwrap_or_default();
            }
            let gruende = fehler_von(befunde);
            (t, (!gruende.is_empty()).then(|| gruende.join(" ")))
        })
        .collect())
}

fn fehler_von(befunde: Vec<(&'static str, Befund)>) -> Vec<String> {
    befunde
        .into_iter()
        .filter(|(_, b)| b.schwere == crate::lektion::Schwere::Fehler)
        .map(|(_, b)| b.text)
        .collect()
}

/// A tafel to show. One that does not pass its check is refused with the reason.
pub fn lesen(vault: &Vault, id: &str) -> Result<Inhalt> {
    let id = id.trim();
    let fehlt = || {
        abgelehnt(format!(
            "Keine Tafel mit der ID „{id}“. IDs aus `tafeln` oder `suche` übernehmen."
        ))
    };
    let gesucht: Id = id.parse().map_err(|_| fehlt())?;
    let o = unterordner(&vault.path(ORDNER))?
        .into_iter()
        .find(|o| ordner_id(o) == Some(gesucht))
        .ok_or_else(fehlt)?;
    let (doc, befunde) = pruefe_ordner(&o);
    let hat_fehler = befunde
        .iter()
        .any(|(_, b)| b.schwere == crate::lektion::Schwere::Fehler);
    let doc = match doc {
        Some(d) if !hat_fehler => d,
        _ => {
            let gruende = fehler_von(befunde);
            return Err(abgelehnt(format!(
                "Die Tafel {id} besteht die Prüfung nicht: {}",
                gruende.join(" ")
            )));
        }
    };
    let skript = o.join(SKRIPT);
    // Readable JSON: the check above passed.
    let daten = std::fs::read_to_string(o.join(DATEN))
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok());
    Ok(Inhalt {
        tafel: eintrag(&o, &doc, vault),
        skript: echte_datei(&skript).then_some(skript),
        html: doc.body,
        daten,
    })
}

/// For `lern pruefe`: the `tafel.md` of every tafel and the `vorlage.html` of every template,
/// and what is wrong with each.
pub fn pruefe(vault: &Vault) -> Result<(Vec<PathBuf>, Befunde)> {
    let mut dateien = Vec::new();
    let mut befunde = Vec::new();
    for o in unterordner(&vault.path(ORDNER))? {
        let datei = o.join(DATEI);
        let (_, bs) = pruefe_ordner(&o);
        for (rel, b) in bs {
            befunde.push((o.join(rel), b));
        }
        dateien.push(datei);
    }
    for o in unterordner(&vault.path(VORLAGEN))? {
        let (_, fs) = pruefe_vorlage(&o);
        befunde.extend(
            fs.into_iter()
                .map(|(datei, f)| (o.join(datei), Befund::fehler(None, f))),
        );
        dateien.push(o.join(VORLAGE_HTML));
    }
    Ok((dateien, befunde))
}

/// The folders below `wurzel`, without hidden ones (a tafel being built) and symlinks.
fn unterordner(wurzel: &Path) -> Result<Vec<PathBuf>> {
    let eintraege = match std::fs::read_dir(wurzel) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(io(wurzel)(e)),
    };
    let mut aus = Vec::new();
    for e in eintraege {
        let e = e.map_err(io(wurzel))?;
        if e.file_type().is_ok_and(|t| t.is_dir())
            && !e.file_name().to_string_lossy().starts_with('.')
        {
            aus.push(e.path());
        }
    }
    aus.sort();
    Ok(aus)
}

fn ordner_id(ordner: &Path) -> Option<Id> {
    ordner.file_name()?.to_str()?.get(..26)?.parse().ok()
}

fn echte_datei(pfad: &Path) -> bool {
    std::fs::symlink_metadata(pfad).is_ok_and(|m| m.is_file())
}

fn lies_doc(ordner: &Path) -> Result<Document> {
    let datei = ordner.join(DATEI);
    if !echte_datei(&datei) {
        return Err(abgelehnt(format!(
            "{DATEI} fehlt oder ist keine normale Datei."
        )));
    }
    frontmatter::read(&datei)
}

/// Reads only the YAML frontmatter of `tafel.md` so `tafeln::liste` skips large HTML bodies (#1997).
fn lies_meta(ordner: &Path) -> Result<Document> {
    let datei = ordner.join(DATEI);
    if !echte_datei(&datei) {
        return Err(abgelehnt(format!(
            "{DATEI} fehlt oder ist keine normale Datei."
        )));
    }
    frontmatter::read_meta(&datei)
}

fn eintrag(ordner: &Path, doc: &Document, vault: &Vault) -> Tafel {
    let text = |k: &str| doc.get_str(k).map(str::to_string);
    let rel = ordner.strip_prefix(vault.root()).unwrap_or(ordner);
    Tafel {
        id: text("id").unwrap_or_default(),
        titel: text("titel").unwrap_or_default(),
        erstellt: text("erstellt").unwrap_or_default(),
        thema: text("thema"),
        knoten: match doc.meta.get("knoten") {
            Some(Value::Sequence(s)) => s
                .iter()
                .filter_map(|k| k.as_str())
                .map(String::from)
                .collect(),
            _ => Vec::new(),
        },
        vorlage: text("vorlage"),
        geruest: doc.meta.get("geruest").and_then(Value::as_u64),
        fassung: doc.meta.get("fassung").and_then(Value::as_u64).unwrap_or(1),
        ordner: rel.to_string_lossy().replace('\\', "/"),
    }
}

/// A file next to `tafel.md`: `None` if it is missing; one that is no regular file or cannot be
/// read is an error.
fn lies_neben(pfad: &Path, fehler: &mut Vec<String>) -> Option<String> {
    let name = pfad.file_name()?.to_string_lossy().into_owned();
    match std::fs::symlink_metadata(pfad) {
        Err(_) => None,
        Ok(m) if !m.is_file() => {
            fehler.push(format!("{name} ist keine normale Datei."));
            None
        }
        Ok(_) => std::fs::read_to_string(pfad)
            .map_err(|e| fehler.push(format!("{name} lässt sich nicht lesen: {e}")))
            .ok(),
    }
}

/// A template folder if readable, and every rule it breaks, each with its file.
fn pruefe_vorlage(ordner: &Path) -> (Option<Vorlage>, Vec<(&'static str, String)>) {
    let mut fehler = Vec::new();
    let key = ordner
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or_default();
    if !crate::lernen::gueltiger_applet_key(key) {
        fehler.push((
            VORLAGE_HTML,
            format!("Der Ordnername „{key}“ ist kein Key (nur `a-z`, `0-9` und `-`)."),
        ));
    }
    let mut lies = |datei: &'static str| {
        let mut f = Vec::new();
        let pfad = ordner.join(datei);
        let text = lies_neben(&pfad, &mut f);
        if text.is_none() && f.is_empty() {
            f.push(format!("{datei} fehlt."));
        }
        fehler.extend(f.into_iter().map(|f| (datei, f)));
        text
    };
    let html = lies(VORLAGE_HTML);
    let schema = lies(VORLAGE_SCHEMA);
    if let Some(h) = &html {
        if h.len() > MAX_BYTES {
            fehler.push((VORLAGE_HTML, "Die Vorlage hat mehr als 512 KB.".into()));
        }
        match skripte_trennen(&h.replace("\r\n", "\n")) {
            Ok((m, s)) => fehler.extend(
                pruefe_inhalt(&m, &s, false)
                    .into_iter()
                    .map(|f| (VORLAGE_HTML, f)),
            ),
            Err(e) => fehler.push((VORLAGE_HTML, e)),
        }
    }
    let schema = schema.and_then(|t| {
        serde_json::from_str::<serde_json::Value>(t.strip_prefix('\u{feff}').unwrap_or(&t))
            .map_err(|e| fehler.push((VORLAGE_SCHEMA, format!("schema.json ist kein JSON: {e}"))))
            .ok()
    });
    if let Some(s) = &schema {
        fehler.extend(
            schema::pruefe_schema(s)
                .into_iter()
                .map(|f| (VORLAGE_SCHEMA, f)),
        );
    }
    let vorlage = html
        .zip(schema)
        .map(|(html, schema)| Vorlage { html, schema });
    (vorlage, fehler)
}

/// The frontmatter of a tafel folder if readable, and every rule of `docs/format/tafeln.md` it
/// breaks, each with its file.
fn pruefe_ordner(ordner: &Path) -> (Option<Document>, Vec<(&'static str, Befund)>) {
    let mut fehler = Vec::new();
    // Counted from the file sizes first, so a huge file is never read; the same sum as
    // `Neu::bytes` when it was written.
    let groesse: u64 = [DATEI, SKRIPT, DATEN]
        .iter()
        .filter_map(|d| std::fs::symlink_metadata(ordner.join(d)).ok())
        .filter(|m| m.is_file())
        .map(|m| m.len())
        .sum();
    if groesse > MAX_BYTES as u64 {
        let text = format!("Die Tafel hat {} KB, erlaubt sind 512 KB.", groesse / 1024);
        return (None, vec![(DATEI, Befund::fehler(None, text))]);
    }
    let doc = match lies_doc(ordner) {
        Ok(d) => d,
        Err(e) => return (None, vec![(DATEI, Befund::fehler(None, e.to_string()))]),
    };
    match (doc.id(), ordner_id(ordner)) {
        (Some(a), Some(b)) if a == b => {}
        _ => fehler.push("`id` fehlt oder ist nicht der Anfang des Ordnernamens.".to_string()),
    }
    if doc.get_str("typ") != Some(TYP) {
        fehler.push("`typ` muss `tafel` sein.".into());
    }
    if doc.meta.get("schema").and_then(Value::as_u64) != Some(u64::from(SCHEMA_VERSION)) {
        fehler.push(format!("`schema` muss {SCHEMA_VERSION} sein."));
    }
    if frontmatter::text(&doc, "titel").is_none() {
        fehler.push("`titel` fehlt.".into());
    }
    if doc
        .get_str("erstellt")
        .is_none_or(|t| DateTime::parse_from_rfc3339(t).is_err())
    {
        fehler.push("`erstellt` fehlt oder ist keine Zeit mit Zone (ISO).".into());
    }
    let skript = lies_neben(&ordner.join(SKRIPT), &mut fehler).unwrap_or_default();
    let daten = lies_neben(&ordner.join(DATEN), &mut fehler);
    match &daten {
        Some(d) => match serde_json::from_str::<serde_json::Value>(d) {
            Err(e) => fehler.push(format!("{DATEN} ist kein JSON: {e}")),
            Ok(v) if doc.get_str("vorlage") == Some(whiteboard::KEY) => {
                fehler.extend(whiteboard::pruefe(&v));
            }
            Ok(_) => {}
        },
        None if doc.get_str("vorlage").is_some() => {
            fehler.push(format!("Mit `vorlage` gehört {DATEN} dazu."));
        }
        None => {}
    }
    if finde_tag(&doc.body.to_ascii_lowercase(), "<script", 0).is_some() {
        fehler.push(format!("Skripte stehen in {SKRIPT}, nicht in {DATEI}."));
    }
    if doc
        .meta
        .get("fassung")
        .is_some_and(|f| f.as_u64().is_none_or(|n| n < 1))
    {
        fehler.push("`fassung` ist eine ganze Zahl ab 1.".into());
    }
    let geruest = doc.meta.get("geruest");
    if let Some(g) = geruest {
        if g.as_u64() != Some(crate::erklaer::GERUEST) {
            fehler.push(format!("`geruest` ist {}.", crate::erklaer::GERUEST));
        } else {
            fehler.extend(crate::erklaer::takt_fehlt(&skript));
        }
    }
    fehler.extend(pruefe_inhalt(&doc.body, &skript, geruest.is_some()));
    let mut befunde: Vec<(&'static str, Befund)> = fehler
        .into_iter()
        .map(|f| (DATEI, Befund::fehler(None, f)))
        .collect();
    befunde.extend(skript_warnungen(&skript).into_iter().map(|w| (SKRIPT, w)));
    (Some(doc), befunde)
}

/// Takes the inline scripts out of `html`, in their order. `<script src>` is refused: a tafel
/// loads no code, KaTeX and the kit come with the frame.
// shortcut: every inline script counts as JavaScript, also `type="module"` or a data block;
// split by `type` when a page needs one.
fn skripte_trennen(html: &str) -> std::result::Result<(String, String), String> {
    let klein = html.to_ascii_lowercase();
    let mut markup = String::new();
    let mut skripte: Vec<&str> = Vec::new();
    let mut pos = 0;
    while let Some(start) = finde_tag(&klein, "<script", pos) {
        let auf_ende = klein[start..]
            .find('>')
            .map(|e| start + e + 1)
            .ok_or("`<script` ohne `>`.")?;
        if !werte(&klein[start..auf_ende], "src").is_empty() {
            return Err("`<script src=…>` lädt Code nach. Skripte gehören in die Tafel selbst; KaTeX und das Kit lädt der Rahmen schon.".into());
        }
        let zu = klein[auf_ende..]
            .find("</script")
            .map(|z| auf_ende + z)
            .ok_or("`<script>` ohne `</script>`.")?;
        markup.push_str(&html[pos..start]);
        let inhalt = html[auf_ende..zu].trim();
        if !inhalt.is_empty() {
            skripte.push(inhalt);
        }
        pos = klein[zu..].find('>').map_or(klein.len(), |e| zu + e + 1);
    }
    markup.push_str(&html[pos..]);
    // `;` between the parts: one ending without a semicolon must not run into the next.
    let mut skript = skripte.join("\n;\n");
    if !skript.is_empty() {
        skript.push('\n');
    }
    Ok((markup, skript))
}

/// Why the page would load something from outside or would not work under the frame's CSP.
/// The CSP blocks all of it anyway; this only tells the model before the page silently fails.
/// An Erklärkachel (`geruest`) has its own, stricter list of forbidden names.
fn pruefe_inhalt(markup: &str, skript: &str, geruest: bool) -> Vec<String> {
    let m = markup.to_ascii_lowercase();
    let s = skript.to_ascii_lowercase();
    let mut fehler = Vec::new();
    for tag in FREMDE_SEITEN {
        if finde_tag(&m, tag, 0).is_some() {
            fehler.push(format!(
                "`{tag}>` bettet eine fremde Seite ein, das geht in einer Tafel nicht."
            ));
        }
    }
    if m.contains("http-equiv") {
        fehler.push("`http-equiv` geht in einer Tafel nicht.".into());
    }
    if m.contains("@import") {
        fehler.push("`@import` lädt nach, Stile gehören in ein `<style>` der Tafel.".into());
    }
    let mut werte_aussen: Vec<&str> = URL_ATTRIBUTE
        .iter()
        .filter(|a| werte(&m, a).into_iter().any(|w| !lokal(w)))
        .copied()
        .collect();
    if url_werte(&m).into_iter().any(|w| !lokal(w)) {
        werte_aussen.push("url(");
    }
    if !werte_aussen.is_empty() {
        fehler.push(format!(
            "{} nur mit `#…` oder `data:`, Bilder als `data:` oder inline-SVG: Eine Tafel lädt nichts nach.",
            werte_aussen
                .iter()
                .map(|a| match *a {
                    "url(" => "`url(…)`".to_string(),
                    a => format!("`{a}=`"),
                })
                .collect::<Vec<_>>()
                .join(", ")
        ));
    }
    if let Some(a) = fremde_adresse(&m).or_else(|| fremde_adresse(&s)) {
        fehler.push(format!(
            "Keine Adressen nach außen ({a}): Eine Tafel hat kein Netz. Für einen Link `zeige_link`."
        ));
    }
    if let Some(h) = inline_handler(&m) {
        fehler.push(format!(
            "`{h}=` läuft nicht (keine Inline-Handler), im Skript `addEventListener` nehmen."
        ));
    }
    if geruest {
        fehler.extend(crate::erklaer::gesperrt(skript));
        return fehler;
    }
    // The same sandbox check as for applets (`applet.sandbox`), on the original spelling.
    for (zeile, wort, was) in crate::applets::gesperrt(skript) {
        fehler.push(format!(
            "`{wort}` ({was}) ist im abgeschotteten Rahmen gesperrt (Skript, Zeile {zeile})."
        ));
    }
    fehler
}

/// Warnings for words that the sandbox blocks silently at run time.
fn skript_warnungen(skript: &str) -> Vec<Befund> {
    let mut aus = Vec::new();
    for (nr, zeile) in skript.lines().enumerate() {
        if wort_in(zeile, "location") {
            aus.push(Befund::warnung(
                Some(nr + 1),
                "`location` kann im Rahmen nicht navigieren (Sandbox)",
            ));
        }
        if wort_in(zeile, "top.") {
            aus.push(Befund::warnung(
                Some(nr + 1),
                "`top.` wird durch die Sandbox blockiert (kein Zugriff auf das Elternfenster)",
            ));
        }
    }
    aus
}

/// Whether `nadel` appears in `zeile` as a token, not as part of a longer identifier.
fn wort_in(zeile: &str, nadel: &str) -> bool {
    zeile.match_indices(nadel).any(|(i, _)| {
        let davor = zeile[..i].chars().next_back();
        if davor.is_some_and(|c| c.is_alphanumeric() || c == '_' || c == '$') {
            return false;
        }
        if !nadel.ends_with('.') {
            let danach = zeile[i + nadel.len()..].chars().next();
            if danach.is_some_and(|c| c.is_alphanumeric() || c == '_' || c == '$') {
                return false;
            }
        }
        true
    })
}

/// Position of the tag `name` (`<script`) in lower-case `text` from `ab`, not of a longer name.
fn finde_tag(text: &str, name: &str, ab: usize) -> Option<usize> {
    text[ab..]
        .match_indices(name)
        .map(|(i, _)| ab + i)
        .find(|&i| {
            text[i + name.len()..]
                .bytes()
                .next()
                .is_none_or(|b| b.is_ascii_whitespace() || b == b'>' || b == b'/')
        })
}

/// Whether position `i` of `text` lies inside a tag, between `<` and `>`.
fn im_tag(text: &str, i: usize) -> bool {
    let vor = &text[..i];
    vor.rfind('<')
        .is_some_and(|l| vor.rfind('>').is_none_or(|g| l > g))
}

/// Characters that can separate an attribute name from what precedes it inside an HTML/SVG tag
/// (whitespace, `/` as in `<svg/onload=...>`, or the closing quote of the previous attribute).
fn ist_attribut_trenner(b: u8) -> bool {
    b.is_ascii_whitespace() || matches!(b, b'/' | b'"' | b'\'')
}

/// The values of attribute `name` in lower-case `text`, each from its first character to the
/// end of `text` (quote skipped); `xlink:href` counts as `href`.
fn werte<'a>(text: &'a str, name: &str) -> Vec<&'a str> {
    text.match_indices(name)
        .filter_map(|(i, _)| {
            let vor = text[..i].bytes().last()?;
            if !(ist_attribut_trenner(vor) || vor == b':') || !im_tag(text, i) {
                return None;
            }
            let rest = text[i + name.len()..].trim_start().strip_prefix('=')?;
            let rest = rest.trim_start();
            Some(rest.strip_prefix(['"', '\'']).unwrap_or(rest))
        })
        .collect()
}

/// The targets of `url(…)` in lower-case `text`.
fn url_werte(text: &str) -> Vec<&str> {
    text.match_indices("url(")
        .map(|(i, _)| {
            let rest = text[i + 4..].trim_start();
            rest.strip_prefix(['"', '\'']).unwrap_or(rest)
        })
        .collect()
}

/// An empty value, an anchor or inline data: nothing that is loaded from somewhere.
fn lokal(wert: &str) -> bool {
    wert.is_empty() || wert.starts_with(['"', '\'', ')', '#']) || wert.starts_with("data:")
}

/// The first `…://…` in lower-case `text` that is not a namespace, shortened for the message.
fn fremde_adresse(text: &str) -> Option<String> {
    text.match_indices("://").find_map(|(i, _)| {
        let start = text[..i]
            .rfind(|c: char| !(c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.')))
            .map_or(0, |s| s + 1);
        let adresse: String = text[start..]
            .chars()
            .take_while(|c| !c.is_whitespace() && !matches!(c, '"' | '\'' | '<' | '>' | ')'))
            .take(60)
            .collect();
        (!adresse.starts_with(NAMENSRAUM)).then_some(adresse)
    })
}

/// The first inline event handler (`oninput`) inside a tag of lower-case `text`.
fn inline_handler(text: &str) -> Option<&str> {
    text.match_indices("on").find_map(|(i, _)| {
        let vor = text[..i].bytes().last()?;
        let laenge = text[i + 2..]
            .bytes()
            .take_while(u8::is_ascii_lowercase)
            .count();
        let ende = i + 2 + laenge;
        (ist_attribut_trenner(vor)
            && laenge >= 3
            && text[ende..].trim_start().starts_with('=')
            && im_tag(text, i))
        .then(|| &text[i..ende])
    })
}

#[cfg(test)]
mod tests;
