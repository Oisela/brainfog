//! What the MCP bridge (`lern-mcp`) needs from the core to write: the learner's release switch,
//! the list of places a write may reach, the limits, the image check and the trail of every write.
//!
//! The bridge is a guest in the vault. Reading is always open; writing stays off until the learner
//! switches it on in the app. The switch lives in `.lern/`, which is local to the device and which
//! no tool can reach, so an AI can never release itself. See `docs/format/bruecke.md`.

use std::fs::{File, OpenOptions, TryLockError};
use std::time::{Duration, Instant};

use chrono::Local;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::atomic::write_json;
use crate::backup::fnv1a;
use crate::error::{io, Error, Result};
use crate::frontmatter::Document;
use crate::lektion::anhang;
use crate::vault::LOCAL_DIR;
use crate::{karten, lernzentrale, lesen, leseplan, log, ordner, Vault};

/// The release switch, below `.lern/`: never synced and out of reach of every tool.
const FREIGABE_DATEI: &str = "mcp.json";
/// Held while a write checks and stores. Local like the release: writers on one device only.
const SPERR_DATEI: &str = "mcp.lock";
/// How long a write waits for another one. A write takes moments, this is only for a hanging one.
pub(crate) const SPERRE_WARTEN: Duration = Duration::from_secs(30);
/// Every write of the bridge leaves one line here (logs per device and month, FORMAT.md rule 6).
pub const SPUR_ORDNER: &str = "bruecke";
/// What a change replaced. `papierkorb/` is no object folder, neither search nor index look there.
pub const VORHER_ORDNER: &str = "papierkorb/mcp";
const SPUR_ART: &str = "mcp_schreiben";
/// Characters of `grund` in a line of [`tutor_spur_mit`].
pub const MAX_GRUND_ZEICHEN: usize = 500;
/// One action of the tutor, see [`tutor_spur`].
pub const TUTOR_ART: &str = "tutor_aktion";
const OHNE_GERAET: &str = "unbekannt";
const MAX_CLIENT_ZEICHEN: usize = 64;

/// One Markdown file. The same limit as reading: what the bridge could not read back is useless.
pub const MAX_TEXT: usize = lesen::MAX_BYTES as usize;
pub const MAX_META: usize = 64 * 1024;
pub const MAX_CODE: usize = 512 * 1024;
pub const MAX_APPLET_KEY: usize = 60;
pub const MAX_TITEL: usize = crate::eingang::MAX_TITLE_CHARS;
/// One image. Below the warning limit of `lern pruefe`, so the bridge never adds a warning.
pub const MAX_BILD: usize = anhang::GROESSE_WARNUNG as usize;
/// Longest edge of a raster image in pixels, roughly a scan of an A4 page at 300 dpi and more.
pub const MAX_BILD_KANTE: u32 = 4096;
pub const MAX_BILD_PFAD: usize = 160;

/// Folders and files the bridge must never touch. Documentation of [`pfad_erlaubt`], which is an
/// allow list and therefore also refuses everything that is added here later.
pub const GESCHUETZT: &[&str] = &[
    "fortschritt/",
    "reviews/",
    "sitzungen/",
    "journal/",
    "ausgaben/",
    "status/",
    "prompts/",
    "quellen/",
    "knoten/ (nur über eingang/knoten/)",
    "papierkorb/notizen/",
    "papierkorb/eingang/",
    "eingang/feedback/ (nur `feedback_beantworten`, `feedback_vorschau`, `feedback_rueckfrage`)",
    "erfahrungen/ (nur `anleitung_aendern` und `anleitung_zurueck`)",
    "vault.json",
    "ki.json",
    "lernzeit.json",
    "neuigkeiten.json",
    "nachrichten.json",
    "rss/",
    ".lern/",
    ".git/",
];

/// True if the learner released writing on this device. Anything but a clean `true` means off, a
/// damaged file must never open the vault.
pub fn schreiben_erlaubt(vault: &Vault) -> bool {
    std::fs::read_to_string(freigabe_pfad(vault))
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .and_then(|v| v.get("schreiben").and_then(Value::as_bool))
        .unwrap_or(false)
}

pub fn schreiben_setzen(vault: &Vault, an: bool) -> Result<()> {
    write_json(&freigabe_pfad(vault), &json!({ "schreiben": an }))
}

fn freigabe_pfad(vault: &Vault) -> std::path::PathBuf {
    vault.root().join(LOCAL_DIR).join(FREIGABE_DATEI)
}

/// One writer at a time on this device, across processes: every stdio client starts its own
/// server. Dropping it lets go.
#[derive(Debug)]
pub struct SchreibSperre {
    datei: File,
}

impl Drop for SchreibSperre {
    fn drop(&mut self) {
        // Explicit unlock releases the flock immediately even if another thread's fork()
        // inherited the fd before exec() closes it via O_CLOEXEC.
        let _ = self.datei.unlock();
    }
}

/// Waits for the lock. The file stays where it is and means nothing: the lock is held by the
/// operating system on the open file and goes away with the process, also after a crash, so an
/// orphaned lock cannot exist and no age or process number has to be guessed.
pub fn sperre_nehmen(vault: &Vault) -> Result<SchreibSperre> {
    sperre_an(&sperr_pfad(vault.root()), SPERRE_WARTEN)
}

/// The lock file of [`sperre_nehmen`] in the vault at `root`.
pub(crate) fn sperr_pfad(root: &std::path::Path) -> std::path::PathBuf {
    root.join(LOCAL_DIR).join(SPERR_DATEI)
}

/// [`sperre_nehmen`] on the lock file `pfad`, for a lock of its own (one per board).
pub(crate) fn sperre_an(pfad: &std::path::Path, warten: Duration) -> Result<SchreibSperre> {
    if let Some(ordner) = pfad.parent() {
        std::fs::create_dir_all(ordner).map_err(io(ordner))?;
    }
    let datei = OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(pfad)
        .map_err(io(pfad))?;
    let ende = Instant::now() + warten;
    loop {
        match datei.try_lock() {
            Ok(()) => return Ok(SchreibSperre { datei }),
            Err(TryLockError::Error(e)) => return Err(io(pfad)(e)),
            Err(TryLockError::WouldBlock) if Instant::now() >= ende => {
                return Err(Error::Rejected(format!(
                    "another write has been holding {} for {} seconds",
                    pfad.display(),
                    warten.as_secs()
                )))
            }
            Err(TryLockError::WouldBlock) => std::thread::sleep(Duration::from_millis(15)),
        }
    }
}

/// Identifies a state of a file: what a caller has to name to change it. Not for security, a
/// concurrent change has to be noticed, nothing else.
pub fn stand(bytes: &[u8]) -> String {
    format!("{:016x}", fnv1a(bytes))
}

/// Names Windows keeps for devices, in any case and whatever ending follows (`con.txt`). The vault
/// syncs to Windows, where such a file can neither be written nor deleted the usual way.
pub fn ist_reserviert(teil: &str) -> bool {
    let stamm = teil.split('.').next().unwrap_or(teil).to_ascii_uppercase();
    if matches!(
        stamm.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
    ) {
        return true;
    }
    let mut zeichen = stamm.chars();
    let vorne: String = zeichen.by_ref().take(3).collect();
    matches!(vorne.as_str(), "COM" | "LPT")
        && matches!(
            (zeichen.next(), zeichen.next()),
            (Some('0'..='9' | '¹' | '²' | '³'), None)
        )
}

fn ist_name(teil: &str) -> bool {
    !teil.is_empty()
        && !teil.starts_with('.')
        && !teil.contains(['\\', ':'])
        && !ist_reserviert(teil)
}

fn md(name: &str) -> bool {
    ist_name(name) && name.ends_with(".md")
}

fn applet_datei(key: &str, datei: &str) -> bool {
    ist_name(key) && matches!(datei, "meta.json" | "applet.js")
}

/// The only places the bridge writes to, relative to the vault. Everything the tools compute goes
/// through this list as a last line of defence: logs, settings and the learner's own files are
/// not on it, and what is not on it cannot be written, whatever a tool got wrong.
pub fn pfad_erlaubt(rel: &str) -> bool {
    let teile: Vec<&str> = rel.split('/').collect();
    if !teile.iter().all(|t| ist_name(t)) {
        return false;
    }
    match teile.as_slice() {
        ["faecher", _, "fach.md" | leseplan::DATEI] => true,
        ["faecher", _, "themen" | "lektionen" | "pruefungen" | "karten", datei] => md(datei),
        // A folder's description says what the learner decided, only the learner writes it.
        ["notizen", rest @ ..] => rest
            .last()
            .is_some_and(|d| md(d) && !d.eq_ignore_ascii_case(ordner::DATEI)),
        ["eingang", "lektionen" | "pruefungen" | "knoten", datei] => md(datei),
        ["eingang", "applets", key, datei] | ["applets", key, datei] => applet_datei(key, datei),
        ["anhang", rest @ ..] => {
            rest.last().is_some_and(|d| ist_name(d)) && anhang::pruefe_pfad(rel).is_ok()
        }
        ["papierkorb", "mcp", datei] => ist_name(datei),
        _ => false,
    }
}

/// `anhang/…` as the bridge wants it: the rules of `anhang::pruefe_pfad`, and only characters that
/// are valid and mean the same on Windows, Linux and Android.
pub fn pruefe_bildpfad(pfad: &str) -> std::result::Result<(), String> {
    anhang::pruefe_pfad(pfad).map_err(|e| e.to_string())?;
    if pfad.len() > MAX_BILD_PFAD {
        return Err(format!("der Pfad ist länger als {MAX_BILD_PFAD} Zeichen"));
    }
    let erlaubt = |c: char| {
        c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '-' | '_' | '.' | '/')
    };
    if !pfad.chars().all(erlaubt) {
        return Err("im Pfad gehen nur a-z, 0-9, `-`, `_`, `.` und `/`".into());
    }
    if pfad
        .split('/')
        .any(|t| t.starts_with('.') || t.ends_with('.'))
    {
        return Err("kein Teil des Pfads beginnt oder endet mit einem Punkt".into());
    }
    if let Some(teil) = pfad.split('/').find(|t| ist_reserviert(t)) {
        return Err(format!(
            "`{teil}` ist unter Windows ein reservierter Name, auch mit Endung"
        ));
    }
    Ok(())
}

pub fn base64_lesen(text: &str) -> Option<Vec<u8>> {
    lernzentrale::base64_lesen(text)
}

/// Checks the bytes of an image against its ending: size, real type and, for raster images, the
/// pixel size. Returns width and height of a raster image.
pub fn pruefe_bild(pfad: &str, bytes: &[u8]) -> std::result::Result<Option<(u32, u32)>, String> {
    if bytes.is_empty() {
        return Err("das Bild ist leer".into());
    }
    if bytes.len() > MAX_BILD {
        return Err(format!(
            "das Bild ist {} groß, über die Brücke gehen höchstens {}; verkleinern oder als SVG",
            anhang::mb(bytes.len() as u64),
            anhang::mb(MAX_BILD as u64)
        ));
    }
    let endung = pfad.rsplit('.').next().unwrap_or_default();
    let endung = endung.to_ascii_lowercase();
    let groesse = match endung.as_str() {
        "svg" => return pruefe_svg(bytes).map(|()| None),
        "png" => png_groesse(bytes).ok_or("die Daten sind kein PNG")?,
        "jpg" | "jpeg" => jpeg_groesse(bytes).ok_or("die Daten sind kein JPEG")?,
        "webp" => webp_groesse(bytes).ok_or("die Daten sind kein WebP")?,
        x => return Err(format!("Endung `{x}` ist nicht erlaubt")),
    };
    if groesse.0 == 0 || groesse.1 == 0 {
        return Err("das Bild hat keine Fläche".into());
    }
    if groesse.0.max(groesse.1) > MAX_BILD_KANTE {
        return Err(format!(
            "das Bild ist {} × {} Pixel groß, erlaubt sind höchstens {MAX_BILD_KANTE} Pixel je Kante",
            groesse.0, groesse.1
        ));
    }
    Ok(Some(groesse))
}

/// What an SVG may contain. The app shows SVGs in `<img>`, where nothing runs; other viewers of
/// the vault (Obsidian, a browser) do run them, and an image has no business loading anything.
/// An allow list on the parsed XML, because a list of forbidden words in the text can always be
/// spelled around (a namespace prefix, a character reference, a CSS escape). `style` is missing on
/// purpose: CSS has its own ways to load things, and no image in the vault uses it.
const SVG_ELEMENTE: &[&str] = &[
    "svg",
    "g",
    "defs",
    "symbol",
    "use",
    "title",
    "desc",
    "path",
    "rect",
    "circle",
    "ellipse",
    "line",
    "polyline",
    "polygon",
    "text",
    "tspan",
    "textPath",
    "clipPath",
    "mask",
    "marker",
    "pattern",
    "linearGradient",
    "radialGradient",
    "stop",
    "image",
];
const SVG_ATTRIBUTE: &[&str] = &[
    "id",
    "class",
    "lang",
    "version",
    "viewBox",
    "preserveAspectRatio",
    "width",
    "height",
    "x",
    "y",
    "cx",
    "cy",
    "r",
    "rx",
    "ry",
    "fx",
    "fy",
    "x1",
    "y1",
    "x2",
    "y2",
    "dx",
    "dy",
    "d",
    "points",
    "pathLength",
    "rotate",
    "textLength",
    "lengthAdjust",
    "startOffset",
    "method",
    "spacing",
    "transform",
    "gradientTransform",
    "gradientUnits",
    "spreadMethod",
    "offset",
    "patternUnits",
    "patternContentUnits",
    "patternTransform",
    "clipPathUnits",
    "maskUnits",
    "maskContentUnits",
    "markerWidth",
    "markerHeight",
    "markerUnits",
    "refX",
    "refY",
    "orient",
    "href",
    "fill",
    "fill-opacity",
    "fill-rule",
    "stroke",
    "stroke-width",
    "stroke-opacity",
    "stroke-linecap",
    "stroke-linejoin",
    "stroke-dasharray",
    "stroke-dashoffset",
    "stroke-miterlimit",
    "opacity",
    "color",
    "clip-path",
    "clip-rule",
    "mask",
    "marker-start",
    "marker-mid",
    "marker-end",
    "font-family",
    "font-size",
    "font-style",
    "font-weight",
    "font-variant",
    "font-stretch",
    "text-anchor",
    "text-decoration",
    "dominant-baseline",
    "alignment-baseline",
    "baseline-shift",
    "letter-spacing",
    "word-spacing",
    "writing-mode",
    "visibility",
    "display",
    "paint-order",
    "vector-effect",
    "shape-rendering",
    "text-rendering",
    "image-rendering",
    "color-interpolation",
    "stop-color",
    "stop-opacity",
];
const SVG_NS: &str = "http://www.w3.org/2000/svg";
const XLINK_NS: &str = "http://www.w3.org/1999/xlink";
const XML_NS: &str = "http://www.w3.org/XML/1998/namespace";
/// Raster data inside an SVG. No `svg+xml`: an image in an image would escape this check.
const BILD_DATEN: &[&str] = &[
    "data:image/png;base64,",
    "data:image/jpeg;base64,",
    "data:image/webp;base64,",
];

/// Parses the SVG and checks every node. A document type declaration fails in the parser: without
/// it there are no custom entities, so what is read here is what a viewer reads.
fn pruefe_svg(bytes: &[u8]) -> std::result::Result<(), String> {
    pruefe_svg_inhalt(bytes, true)
}

/// Validates SVG markup against the safe element/attribute allowlist (rejects `<script>`,
/// `<foreignObject>`, event handlers, `<!DOCTYPE>`, PIs, external `href`/`url()`). When `mit_ns`
/// is false, elements without an XML namespace are accepted alongside `SVG_NS`.
pub(crate) fn pruefe_svg_inhalt(bytes: &[u8], mit_ns: bool) -> std::result::Result<(), String> {
    let text = std::str::from_utf8(bytes).map_err(|_| "das SVG ist kein UTF-8-Text")?;
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let doc = roxmltree::Document::parse(text).map_err(|e| match e {
        roxmltree::Error::DtdDetected => {
            "`<!DOCTYPE>` geht in einem Bild nicht: Es bringt eigene Entities mit".to_string()
        }
        e => format!("die Daten sind kein gültiges SVG ({e})"),
    })?;
    let wurzel = doc.root_element();
    let ns_ok = |ns: Option<&str>| ns == Some(SVG_NS) || (!mit_ns && ns.is_none());
    if !ns_ok(wurzel.tag_name().namespace()) || wurzel.tag_name().name() != "svg" {
        return Err(format!(
            "die Daten sind kein SVG: Die Wurzel ist `<svg xmlns=\"{SVG_NS}\">`"
        ));
    }
    for knoten in doc.descendants() {
        if knoten.is_pi() {
            return Err("Verarbeitungsanweisungen (`<?…?>`) gehen in einem Bild nicht".into());
        }
        if knoten.is_element() {
            pruefe_svg_element(&knoten, mit_ns)?;
        }
    }
    Ok(())
}

fn pruefe_svg_element(knoten: &roxmltree::Node, mit_ns: bool) -> std::result::Result<(), String> {
    let tag = knoten.tag_name();
    let ns_ok = tag.namespace() == Some(SVG_NS) || (!mit_ns && tag.namespace().is_none());
    if !ns_ok || !SVG_ELEMENTE.contains(&tag.name()) {
        return Err(format!(
            "`<{}>` hat in einem Bild nichts verloren; erlaubt sind {}",
            tag.name(),
            SVG_ELEMENTE.join(", ")
        ));
    }
    for a in knoten.attributes() {
        let (name, wert) = (a.name(), a.value());
        match a.namespace() {
            None if name == "style" => {
                return Err("`style` geht nicht, nimm Attribute wie `fill` und `stroke`".into())
            }
            None if SVG_ATTRIBUTE.contains(&name) => {}
            Some(XLINK_NS) if name == "href" => {}
            Some(XML_NS) if matches!(name, "lang" | "space") => {}
            _ => {
                return Err(format!(
                    "Attribut `{name}` an `<{}>` ist nicht erlaubt; alles Ausführbare und Fremde bleibt draußen",
                    tag.name()
                ))
            }
        }
        if name == "href" {
            let intern = wert.starts_with('#')
                || (tag.name() == "image" && BILD_DATEN.iter().any(|d| wert.starts_with(d)));
            if !intern {
                return Err(format!(
                    "das SVG lädt `{}`; alles muss im Bild selbst stehen (`#…`, bei `<image>` Daten als `data:image/png;base64,…`)",
                    wert.chars().take(60).collect::<String>()
                ));
            }
        } else {
            pruefe_svg_wert(name, wert)?;
        }
    }
    Ok(())
}

/// Presentation attributes are CSS: an escape spells `url(` any way it likes, so none is allowed,
/// and `url(…)` only as a whole value pointing into the image.
fn pruefe_svg_wert(name: &str, wert: &str) -> std::result::Result<(), String> {
    if wert.contains('\\') {
        return Err(format!("`{name}` enthält `\\`; CSS-Escapes gehen nicht"));
    }
    let klein = wert.trim().to_ascii_lowercase();
    if klein.contains("url(") {
        let ziel = klein
            .strip_prefix("url(")
            .and_then(|r| r.strip_suffix(')'))
            .map(|r| r.trim().trim_matches(['"', '\'']))
            .and_then(|r| r.strip_prefix('#'));
        let intern = ziel.is_some_and(|z| {
            !z.is_empty()
                && z.chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
        });
        if !intern {
            return Err(format!(
                "`{name}` lädt `{}`; `url()` zeigt nur auf `#…` im Bild",
                wert.chars().take(60).collect::<String>()
            ));
        }
    }
    Ok(())
}

pub(crate) fn png_groesse(b: &[u8]) -> Option<(u32, u32)> {
    if !b.starts_with(b"\x89PNG\r\n\x1a\n") || b.get(12..16)? != b"IHDR" {
        return None;
    }
    Some((be32(b.get(16..20)?), be32(b.get(20..24)?)))
}

fn be32(b: &[u8]) -> u32 {
    b.iter().fold(0, |n, x| (n << 8) | u32::from(*x))
}

pub(crate) fn jpeg_groesse(b: &[u8]) -> Option<(u32, u32)> {
    if !b.starts_with(&[0xff, 0xd8, 0xff]) {
        return None;
    }
    let mut i = 2;
    loop {
        if *b.get(i)? != 0xff {
            return None;
        }
        // Any number of 0xFF may pad before a marker.
        while *b.get(i + 1)? == 0xff {
            i += 1;
        }
        let marke = *b.get(i + 1)?;
        i += 2;
        match marke {
            // Standalone markers have no length.
            0x01 | 0xd0..=0xd8 => continue,
            // End of image or start of the scan: no frame header came first.
            0xd9 | 0xda => return None,
            // Start of frame; C4, C8 and CC share the range but mean something else.
            0xc0..=0xcf if !matches!(marke, 0xc4 | 0xc8 | 0xcc) => {
                // Length (2), precision (1), height (2), width (2).
                return Some((be32(b.get(i + 5..i + 7)?), be32(b.get(i + 3..i + 5)?)));
            }
            _ => {}
        }
        let laenge = be32(b.get(i..i + 2)?) as usize;
        if laenge < 2 {
            return None;
        }
        i += laenge;
    }
}

fn le(b: &[u8]) -> u32 {
    b.iter().rev().fold(0, |n, x| (n << 8) | u32::from(*x))
}

pub(crate) fn webp_groesse(b: &[u8]) -> Option<(u32, u32)> {
    if b.get(0..4)? != b"RIFF" || b.get(8..12)? != b"WEBP" {
        return None;
    }
    match b.get(12..16)? {
        b"VP8 " => {
            if b.get(23..26)? != [0x9d, 0x01, 0x2a] {
                return None;
            }
            Some((le(b.get(26..28)?) & 0x3fff, le(b.get(28..30)?) & 0x3fff))
        }
        b"VP8L" => {
            if *b.get(20)? != 0x2f {
                return None;
            }
            let bits = le(b.get(21..25)?);
            Some(((bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1))
        }
        b"VP8X" => Some((le(b.get(24..27)?) + 1, le(b.get(27..30)?) + 1)),
        _ => None,
    }
}

/// `None` if the card file reads, otherwise why it does not. The rule of the card reader itself.
pub fn karte_fehler(doc: &Document) -> Option<String> {
    karten::datei_lesen(doc).err()
}

/// What a write leaves behind. Who wrote is what the client said about itself, nothing more.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct SpurNeu {
    pub werkzeug: String,
    /// `neu`, `geaendert` or `geantwortet`.
    pub aktion: String,
    /// The file, relative to the vault.
    pub pfad: String,
    pub id: Option<String>,
    pub stand: Option<String>,
    pub stand_vorher: Option<String>,
    /// Copy of the replaced version below [`VORHER_ORDNER`].
    pub vorher: Option<String>,
    pub client: Option<String>,
}

/// One line of the trail as it is read back, the newest first.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "SpurEintrag.ts"))]
pub struct SpurEintrag {
    pub t: String,
    pub geraet: String,
    pub werkzeug: String,
    pub aktion: String,
    pub pfad: String,
    pub id: Option<String>,
    pub stand: Option<String>,
    pub stand_vorher: Option<String>,
    pub vorher: Option<String>,
    pub client: Option<String>,
}

/// What the settings page shows. `programm` is the path of `lern-mcp` on this computer, found by
/// the app shell; the core has no business looking through the system.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BrueckeStatus.ts"))]
pub struct BrueckeStatus {
    pub schreiben: bool,
    pub programm: Option<String>,
    /// The server came with the app and is updated with it.
    pub mitgeliefert: bool,
    pub letzte: Vec<SpurEintrag>,
}

/// Control characters and length: the name comes from the client and ends up in a log.
fn client_name(name: &str) -> String {
    name.chars()
        .filter(|c| !c.is_control())
        .take(MAX_CLIENT_ZEICHEN)
        .collect()
}

pub fn spur_anhaengen(vault: &Vault, s: &SpurNeu) -> Result<()> {
    let geraet = vault
        .device()
        .ok()
        .flatten()
        .unwrap_or_else(|| OHNE_GERAET.into());
    let mut ereignis = serde_json::Map::new();
    ereignis.insert("art".into(), SPUR_ART.into());
    ereignis.insert("werkzeug".into(), s.werkzeug.as_str().into());
    ereignis.insert("aktion".into(), s.aktion.as_str().into());
    ereignis.insert("pfad".into(), s.pfad.as_str().into());
    for (key, wert) in [
        ("id", &s.id),
        ("stand", &s.stand),
        ("stand_vorher", &s.stand_vorher),
        ("vorher", &s.vorher),
    ] {
        if let Some(w) = wert {
            ereignis.insert(key.into(), w.as_str().into());
        }
    }
    if let Some(c) = s
        .client
        .as_deref()
        .map(client_name)
        .filter(|c| !c.is_empty())
    {
        ereignis.insert("client".into(), c.into());
    }
    log::append(&vault.path(SPUR_ORDNER), &geraet, ereignis).map(|_| ())
}

/// One action of the tutor: what it asked for and what came of it, refused ones too. Reading
/// leaves no file behind, so this line is all that says it happened. A write has its own line as
/// well ([`spur_anhaengen`]), through the same way as every other write.
pub fn tutor_spur(vault: &Vault, werkzeug: &str, ergebnis: &str, ziel: Option<&str>) -> Result<()> {
    tutor_spur_mit(vault, werkzeug, ergebnis, ziel, None)
}

/// [`tutor_spur`] with why a call was refused (`grund`, one line of at most
/// [`MAX_GRUND_ZEICHEN`]): the words the tutor got back, so the trail shows what he keeps
/// getting wrong (test report 0.6, finding 9).
pub fn tutor_spur_mit(
    vault: &Vault,
    werkzeug: &str,
    ergebnis: &str,
    ziel: Option<&str>,
    grund: Option<&str>,
) -> Result<()> {
    let geraet = vault
        .device()
        .ok()
        .flatten()
        .unwrap_or_else(|| OHNE_GERAET.into());
    let mut ereignis = serde_json::Map::new();
    ereignis.insert("art".into(), TUTOR_ART.into());
    ereignis.insert("werkzeug".into(), werkzeug.into());
    ereignis.insert("ergebnis".into(), ergebnis.into());
    if let Some(z) = ziel {
        ereignis.insert("ziel".into(), client_name(z).into());
    }
    if let Some(g) = grund {
        let zeile: String = g
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .chars()
            .take(MAX_GRUND_ZEICHEN)
            .collect();
        ereignis.insert("grund".into(), zeile.into());
    }
    log::append(&vault.path(SPUR_ORDNER), &geraet, ereignis).map(|_| ())
}

/// The newest `anzahl` lines of all devices. A broken line is skipped like in every log.
pub fn spur_lesen(vault: &Vault, anzahl: usize) -> Result<Vec<SpurEintrag>> {
    let gelesen = log::read_shared(&vault.path(SPUR_ORDNER))?;
    let mut liste: Vec<SpurEintrag> = gelesen
        .events
        .iter()
        .filter(|e| e.get("art").and_then(Value::as_str) == Some(SPUR_ART))
        .filter_map(|e| serde_json::from_value(Value::Object(e.clone())).ok())
        .collect();
    liste.reverse();
    liste.truncate(anzahl);
    Ok(liste)
}

pub fn status(
    vault: &Vault,
    programm: Option<String>,
    mitgeliefert: bool,
    anzahl: usize,
) -> Result<BrueckeStatus> {
    Ok(BrueckeStatus {
        schreiben: schreiben_erlaubt(vault),
        programm,
        mitgeliefert,
        letzte: spur_lesen(vault, anzahl)?,
    })
}

/// When a change was made, for the name of the copy of the old version.
pub fn zeitstempel() -> String {
    Local::now().format("%Y%m%d-%H%M%S%3f").to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vault() -> (tempfile::TempDir, Vault) {
        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();
        (d, v)
    }

    #[test]
    fn writing_is_off_until_the_switch_says_true() {
        let (d, v) = vault();
        assert!(!schreiben_erlaubt(&v), "default is off");
        schreiben_setzen(&v, true).unwrap();
        assert!(schreiben_erlaubt(&v));
        schreiben_setzen(&v, false).unwrap();
        assert!(!schreiben_erlaubt(&v));
        let datei = d.path().join(".lern/mcp.json");
        for kaputt in [
            "",
            "ja",
            "{\"schreiben\": \"true\"}",
            "{\"schreiben\": 1}",
            "[true]",
        ] {
            std::fs::write(&datei, kaputt).unwrap();
            assert!(!schreiben_erlaubt(&v), "{kaputt}");
        }
        // The switch is local: `.lern/` is ignored by Git in every vault.
        let ignore = std::fs::read_to_string(d.path().join(".gitignore")).unwrap();
        assert!(ignore.contains(".lern/"));
    }

    #[test]
    fn only_content_places_are_on_the_list() {
        for gut in [
            "faecher/01X-a/fach.md",
            "faecher/01X-a/leseplan.md",
            "faecher/01X-a/themen/01Y-t.md",
            "faecher/01X-a/lektionen/01Y-l.md",
            "faecher/01X-a/pruefungen/01Y-p.md",
            "faecher/01X-a/karten/01Y-k.md",
            "notizen/01Y-n.md",
            "notizen/ordner/01Y-n.md",
            "eingang/lektionen/01Y-l.md",
            "eingang/pruefungen/01Y-p.md",
            "eingang/knoten/01Y-k.md",
            "eingang/applets/feder/meta.json",
            "eingang/applets/feder/applet.js",
            "applets/feder/meta.json",
            "applets/feder/applet.js",
            "anhang/skizze.svg",
            "anhang/e4/bild.png",
            "papierkorb/mcp/2026-a.md",
        ] {
            assert!(pfad_erlaubt(gut), "{gut}");
        }
        for schlecht in [
            "",
            "vault.json",
            "ki.json",
            "lernzeit.json",
            "neuigkeiten.json",
            "nachrichten.json",
            "rss/01Y-f.md",
            "ideen.md",
            "features.json",
            "faecher/features.json",
            ".lern/mcp.json",
            ".lern/geraet",
            ".git/config",
            "fortschritt/pc-2026-10.jsonl",
            "reviews/pc-2026-10.jsonl",
            "sitzungen/pc-2026-10.jsonl",
            "journal/pc-2026-10.jsonl",
            "ausgaben/pc-2026-10.jsonl",
            "status/nacht.json",
            "prompts/tutor/x.md",
            "bruecke/pc-2026-10.jsonl",
            "knoten/01Y-k.md",
            "quellen/01Y-q.md",
            "papierkorb/notizen/01Y-n.md",
            "eingang/feedback/01Y-f.md",
            "eingang/01Y-v.md",
            "faecher/fach.md",
            "faecher/leseplan.md",
            "faecher/01X-a/themen/leseplan.txt",
            "faecher/01X-a/leseplan.txt",
            "faecher/01X-a/themen/x.txt",
            "faecher/01X-a/geheim/x.md",
            "faecher/01X-a/../../vault.json",
            "faecher/../.lern/mcp.json",
            "faecher/.git/fach.md",
            "notizen/.versteckt.md",
            "notizen/..\\vault.md",
            "notizen/C:x.md",
            "notizen/ordner.md",
            "notizen/mechanik/ordner.md",
            "notizen/mechanik/ORDNER.MD",
            "notizen/a/../../x.md",
            "applets/feder/index.html",
            "applets/feder/../x/meta.json",
            "anhang/a.gif",
            "anhang/a.exe",
            "anhang/../vault.png",
        ] {
            assert!(!pfad_erlaubt(schlecht), "{schlecht}");
        }
    }

    #[test]
    fn image_paths_are_strict() {
        assert!(pruefe_bildpfad("anhang/e4/skizze-1.svg").is_ok());
        assert!(pruefe_bildpfad("anhang/foto_2.jpeg").is_ok());
        for schlecht in [
            "bilder/a.png",
            "anhang/../a.png",
            "anhang/Ärger.png",
            "anhang/A.PNG",
            "anhang/a b.png",
            "anhang/.a.png",
            "anhang/x./a.png",
            "anhang/a.gif",
            "https://example.org/a.png",
            "C:/a.png",
        ] {
            assert!(pruefe_bildpfad(schlecht).is_err(), "{schlecht}");
        }
        let lang = format!("anhang/{}.png", "a".repeat(MAX_BILD_PFAD));
        assert!(pruefe_bildpfad(&lang).is_err());
    }

    #[test]
    fn names_windows_keeps_are_refused_on_every_level() {
        for name in [
            "con",
            "CON",
            "prn",
            "aux",
            "nul",
            "Nul",
            "com1",
            "COM9",
            "lpt0",
            "con.txt",
            "NUL.tar.gz",
            "conin$",
            "com¹",
        ] {
            assert!(ist_reserviert(name), "{name}");
        }
        for name in [
            "console", "contra", "nulla", "com", "com10", "lpt", "aux1", "bacon", "x.con",
        ] {
            assert!(!ist_reserviert(name), "{name}");
        }
        for pfad in [
            "anhang/con/a.png",
            "anhang/nul.png",
            "anhang/a/com1/b.svg",
            "anhang/con.txt.png",
        ] {
            assert!(pruefe_bildpfad(pfad).is_err(), "{pfad}");
            assert!(!pfad_erlaubt(pfad), "{pfad}");
        }
        for pfad in [
            "applets/nul/meta.json",
            "eingang/applets/con/applet.js",
            "notizen/prn/a.md",
        ] {
            assert!(!pfad_erlaubt(pfad), "{pfad}");
        }
        assert!(pfad_erlaubt("anhang/console/a.png"));
    }

    /// Not a test of its own: the process `a_lock_ends_with_its_process` starts and kills.
    #[test]
    fn sperre_halten_bis_zum_abschuss() {
        let Some(ordner) = std::env::var_os("LERN_SPERRE_HALTEN") else {
            return;
        };
        let v = Vault::open(std::path::Path::new(&ordner)).unwrap();
        let _sperre = sperre_nehmen(&v).unwrap();
        println!("gesperrt");
        std::thread::sleep(Duration::from_secs(60));
    }

    /// The case a crash leaves: a holder that dies without letting go.
    #[test]
    fn a_lock_ends_with_its_process() {
        use std::io::{BufRead, BufReader};
        use std::process::{Command, Stdio};
        let (d, v) = vault();
        let mut halter = Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "bruecke::tests::sperre_halten_bis_zum_abschuss",
                "--nocapture",
            ])
            .env("LERN_SPERRE_HALTEN", d.path())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let ausgabe = BufReader::new(halter.stdout.take().unwrap());
        assert!(
            ausgabe
                .lines()
                .map_while(std::result::Result::ok)
                .any(|z| z.contains("gesperrt")),
            "the holder took the lock"
        );
        let datei = d.path().join(LOCAL_DIR).join(SPERR_DATEI);
        let offen = OpenOptions::new().write(true).open(&datei).unwrap();
        assert!(matches!(offen.try_lock(), Err(TryLockError::WouldBlock)));
        halter.kill().unwrap();
        halter.wait().unwrap();
        assert!(datei.exists(), "the file stays behind");
        let start = Instant::now();
        drop(sperre_nehmen(&v).unwrap());
        assert!(
            start.elapsed() < Duration::from_secs(5),
            "nothing to wait for"
        );
    }

    #[test]
    fn the_lock_is_for_one_writer_and_dies_with_its_holder() {
        let (d, v) = vault();
        let erste = sperre_nehmen(&v).unwrap();
        let v2 = Vault::open(d.path()).unwrap();
        let (tx, rx) = std::sync::mpsc::channel();
        let zweiter = std::thread::spawn(move || {
            let sperre = sperre_nehmen(&v2).unwrap();
            tx.send(()).unwrap();
            drop(sperre);
        });
        assert!(
            rx.recv_timeout(Duration::from_millis(150)).is_err(),
            "the second writer waits"
        );
        drop(erste);
        rx.recv_timeout(Duration::from_secs(10)).unwrap();
        zweiter.join().unwrap();
        // A file left behind holds nothing: the lock is the operating system's, not the file's.
        let datei = d.path().join(LOCAL_DIR).join(SPERR_DATEI);
        std::fs::write(&datei, "verwaist").unwrap();
        drop(sperre_nehmen(&v).unwrap());
    }

    fn png(breite: u32, hoehe: u32) -> Vec<u8> {
        let mut b = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
        b.extend(breite.to_be_bytes());
        b.extend(hoehe.to_be_bytes());
        b.extend([8, 6, 0, 0, 0]);
        b
    }

    fn jpeg(breite: u16, hoehe: u16) -> Vec<u8> {
        let mut b = vec![0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xc2, 0, 11, 8];
        b.extend(hoehe.to_be_bytes());
        b.extend(breite.to_be_bytes());
        b.extend([0, 0, 0]);
        b
    }

    #[test]
    fn raster_images_are_recognised_by_their_bytes() {
        assert_eq!(
            pruefe_bild("anhang/a.png", &png(640, 480)),
            Ok(Some((640, 480)))
        );
        assert_eq!(
            pruefe_bild("anhang/a.jpg", &jpeg(300, 200)),
            Ok(Some((300, 200)))
        );
        assert_eq!(
            pruefe_bild("anhang/a.jpeg", &jpeg(300, 200)),
            Ok(Some((300, 200)))
        );

        let mut vp8x = b"RIFF\0\0\0\0WEBPVP8X\x0a\0\0\0\0\0\0\0".to_vec();
        vp8x.extend([0x7f, 0x02, 0, 0xdf, 0x01, 0]);
        assert_eq!(pruefe_bild("anhang/a.webp", &vp8x), Ok(Some((640, 480))));
        let mut vp8l = b"RIFF\0\0\0\0WEBPVP8L\0\0\0\0\x2f".to_vec();
        vp8l.extend((639u32 | (479 << 14)).to_le_bytes());
        assert_eq!(pruefe_bild("anhang/a.webp", &vp8l), Ok(Some((640, 480))));
        let mut vp8 = b"RIFF\0\0\0\0WEBPVP8 \0\0\0\0\0\0\0\x9d\x01\x2a".to_vec();
        vp8.extend(640u16.to_le_bytes());
        vp8.extend(480u16.to_le_bytes());
        assert_eq!(pruefe_bild("anhang/a.webp", &vp8), Ok(Some((640, 480))));

        assert!(pruefe_bild("anhang/a.png", &jpeg(10, 10)).is_err());
        assert!(pruefe_bild("anhang/a.jpg", &png(10, 10)).is_err());
        assert!(pruefe_bild("anhang/a.webp", b"RIFFxxxxWAVEfmt ").is_err());
        assert!(pruefe_bild("anhang/a.png", b"").is_err());
        assert!(pruefe_bild("anhang/a.gif", &png(10, 10)).is_err());
    }

    #[test]
    fn images_have_a_size_limit() {
        let zu_hoch = pruefe_bild("anhang/a.png", &png(10, MAX_BILD_KANTE + 1)).unwrap_err();
        assert!(zu_hoch.contains("Pixel"), "{zu_hoch}");
        assert!(pruefe_bild("anhang/a.png", &png(MAX_BILD_KANTE, MAX_BILD_KANTE)).is_ok());
        assert!(pruefe_bild("anhang/a.png", &png(0, 10)).is_err());
        let mut gross = png(10, 10);
        gross.resize(MAX_BILD + 1, 0);
        assert!(pruefe_bild("anhang/a.png", &gross)
            .unwrap_err()
            .contains("MB"));
        gross.truncate(MAX_BILD);
        assert!(pruefe_bild("anhang/a.png", &gross).is_ok());
    }

    const NS: &str = "xmlns=\"http://www.w3.org/2000/svg\"";

    fn svg(innen: &str) -> Vec<u8> {
        format!("<svg {NS} viewBox=\"0 0 10 10\">{innen}</svg>").into_bytes()
    }

    #[test]
    fn svg_stays_a_picture() {
        let gut = br##"<?xml version="1.0"?><!-- Skizze --><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 10 10"><title>href javascript: onload= url(</title><defs><linearGradient id="a"><stop offset="0" stop-color="red"/></linearGradient><clipPath id="c"><rect width="1" height="1"/></clipPath></defs><use href="#a"/><use xlink:href="#a"/><rect fill="url(#a)" clip-path="url('#c')" width="1" height="1" stroke="currentColor"/><text xml:space="preserve">Beton on top</text><image width="1" height="1" href="data:image/png;base64,AAAA"/></svg>"##;
        assert_eq!(pruefe_bild("anhang/a.svg", gut), Ok(None));
        let mit_bom = [b"\xef\xbb\xbf".as_slice(), gut].concat();
        assert_eq!(pruefe_bild("anhang/a.svg", &mit_bom), Ok(None));
    }

    /// Every way around a word list that was found, and the plain ways too.
    #[test]
    fn svg_tricks_do_not_pass() {
        for fall in [
            "kein bild",
            "<svg></svg>",
            "<svg><script>alert(1)</script></svg>",
            "<SVG xmlns=\"http://www.w3.org/2000/svg\"></SVG>",
            "<html xmlns=\"http://www.w3.org/2000/svg\"></html>",
        ] {
            assert!(
                pruefe_bild("anhang/a.svg", fall.as_bytes()).is_err(),
                "{fall}"
            );
        }
        for innen in [
            "<script>alert(1)</script>",
            // a prefix for the same namespace
            "<s:script xmlns:s=\"http://www.w3.org/2000/svg\">alert(1)</s:script>",
            "<foreignObject><body/></foreignObject>",
            "<iframe/>",
            "<object/>",
            "<embed/>",
            "<a href=\"#x\"/>",
            "<animate attributeName=\"href\" to=\"javascript:x()\"/>",
            "<set attributeName=\"onload\" to=\"x()\"/>",
            "<x:rect xmlns:x=\"urn:fremd\"/>",
            // CSS has ways of its own
            "<style>@import \"https://example.org/x.css\";</style>",
            "<style>a{fill:\\75rl(https://example.org/x)}</style>",
            "<s:style xmlns:s=\"http://www.w3.org/2000/svg\">a{}</s:style>",
            "<rect style=\"fill:red\"/>",
            "<rect fill=\"\\75rl(https://example.org/x)\"/>",
            "<rect fill=\"URL(https://example.org/x)\"/>",
            "<rect fill=\"u&#114;l(https://example.org/x)\"/>",
            "<rect fill=\"url(#a) url(https://example.org/x)\"/>",
            "<rect fill=\"url(#a\\29)\"/>",
            // the first `href` used to end the search
            "<title>href</title><image href=\"https://example.org/a.png\"/>",
            "<image href=\"https://example.org/a.png\"/>",
            "<image href=\"HTTPS://example.org/a.png\"/>",
            "<image href=\"file:///c:/x.png\"/>",
            "<image href=\"data:image/svg+xml;base64,AAAA\"/>",
            "<image xlink:href=\"https://example.org/a.png\" xmlns:xlink=\"http://www.w3.org/1999/xlink\"/>",
            "<use href=\"https://example.org/a.svg#b\"/>",
            "<use href=\"java&#115;cript:x()\"/>",
            "<use href=\"data:image/png;base64,AAAA\"/>",
            "<rect onclick=\"x()\"/>",
            "<rect ONCLICK=\"x()\"/>",
            "<rect fremd=\"x\"/>",
            "<rect x:onload=\"x()\" xmlns:x=\"urn:fremd\"/>",
            "<?xml-stylesheet href=\"https://example.org/x.css\"?>",
        ] {
            let bild = svg(innen);
            assert!(pruefe_bild("anhang/a.svg", &bild).is_err(), "{innen}");
        }
        for fall in [
            "<!DOCTYPE svg [<!ENTITY x \"&#60;script\">]><svg xmlns=\"http://www.w3.org/2000/svg\"><text>&x;</text></svg>",
            "<!DOCTYPE svg><svg xmlns=\"http://www.w3.org/2000/svg\"/>",
        ] {
            let fehler = pruefe_bild("anhang/a.svg", fall.as_bytes()).unwrap_err();
            assert!(fehler.contains("DOCTYPE"), "{fehler}");
        }
        assert!(pruefe_bild("anhang/a.svg", &[0xff, 0xfe, 0x3c]).is_err());
    }

    fn svgs_unter(ordner: &std::path::Path, out: &mut Vec<std::path::PathBuf>) {
        for e in std::fs::read_dir(ordner).unwrap().flatten() {
            let p = e.path();
            if p.is_dir() {
                svgs_unter(&p, out);
            } else if p.extension().is_some_and(|x| x.eq_ignore_ascii_case("svg")) {
                out.push(p);
            }
        }
    }

    /// Real pictures must never be refused. `LERN_SVG_ORDNER` adds a folder to read, for a look
    /// at a real vault: this test only reads.
    #[test]
    fn real_pictures_pass() {
        let beispiel =
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../docs/beispiel/vault");
        let mut dateien = Vec::new();
        svgs_unter(&beispiel, &mut dateien);
        assert!(!dateien.is_empty());
        if let Some(ordner) = std::env::var_os("LERN_SVG_ORDNER") {
            svgs_unter(std::path::Path::new(&ordner), &mut dateien);
        }
        eprintln!("{} SVGs geprüft", dateien.len());
        for p in dateien {
            let bytes = std::fs::read(&p).unwrap();
            assert_eq!(
                pruefe_bild("anhang/a.svg", &bytes),
                Ok(None),
                "{}",
                p.display()
            );
        }
    }

    #[test]
    fn the_trail_keeps_every_write_and_reads_newest_first() {
        let (d, v) = vault();
        assert!(spur_lesen(&v, 5).unwrap().is_empty());
        let eintrag = |pfad: &str| SpurNeu {
            werkzeug: "notiz_schreiben".into(),
            aktion: "neu".into(),
            pfad: pfad.into(),
            id: Some("01JC8Z5Q6V3T9X0M2K4N7R8S1A".into()),
            stand: Some("abc".into()),
            client: Some("Claude\u{7}\n Desktop".into()),
            ..SpurNeu::default()
        };
        spur_anhaengen(&v, &eintrag("notizen/a.md")).unwrap();
        v.set_device("pc").unwrap();
        spur_anhaengen(&v, &eintrag("notizen/b.md")).unwrap();
        let dateien = std::fs::read_dir(d.path().join(SPUR_ORDNER))
            .unwrap()
            .count();
        assert_eq!(dateien, 2, "one file per device");
        let alle = spur_lesen(&v, 5).unwrap();
        assert_eq!(alle.len(), 2);
        assert!(alle.iter().any(|e| e.geraet == "unbekannt"));
        assert!(alle.iter().any(|e| e.geraet == "pc"));
        assert_eq!(alle[0].client.as_deref(), Some("Claude Desktop"));
        assert_eq!(spur_lesen(&v, 1).unwrap().len(), 1);

        let s = status(&v, Some("C:/lern-mcp.exe".into()), true, 1).unwrap();
        assert!(!s.schreiben);
        assert_eq!(s.letzte.len(), 1);
    }

    #[test]
    fn states_change_with_the_bytes() {
        assert_eq!(stand(b"a"), stand(b"a"));
        assert_ne!(stand(b"a"), stand(b"b"));
        assert_eq!(stand(b"a").len(), 16);
    }

    #[test]
    fn corrupt_raster_headers_are_rejected_without_panicking() {
        // Truncated PNG and wrong first chunk type.
        assert_eq!(png_groesse(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0"), None);
        let mut kein_ihdr = png(10, 10);
        kein_ihdr[12..16].copy_from_slice(b"IDAT");
        assert_eq!(png_groesse(&kein_ihdr), None);
        assert!(pruefe_bild("anhang/a.png", &png(10, 0)).is_err());

        // JPEG with 0xFF padding before SOF must parse cleanly.
        let mut jpeg_padded = vec![0xff, 0xd8, 0xff, 0xff, 0xff, 0xc0, 0, 11, 8];
        jpeg_padded.extend(120u16.to_be_bytes());
        jpeg_padded.extend(240u16.to_be_bytes());
        jpeg_padded.extend([0, 0, 0]);
        assert_eq!(jpeg_groesse(&jpeg_padded), Some((240, 120)));

        // Corrupt JPEGs: length < 2 (must not infinite-loop), EOI/SOS before SOF, truncated SOF.
        for kaputt in [
            vec![0xff, 0xd8, 0xff, 0xe0, 0x00, 0x00],
            vec![0xff, 0xd8, 0xff, 0xe0, 0x00, 0x01],
            vec![0xff, 0xd8, 0xff, 0xd9],
            vec![0xff, 0xd8, 0xff, 0xda, 0x00, 0x02],
            vec![0xff, 0xd8, 0xff, 0xc0, 0x00, 0x05, 0x08],
            vec![0xff, 0xd8, 0xff, 0xe0, 0xff, 0xff, 0x00],
            vec![0xff, 0xd8, 0x00, 0x00],
        ] {
            assert_eq!(jpeg_groesse(&kaputt), None, "{kaputt:?}");
            assert!(pruefe_bild("anhang/a.jpg", &kaputt).is_err());
        }

        // Corrupt WebP variants: bad VP8 sync code, bad VP8L signature, truncated VP8X, unknown chunk.
        let mut bad_vp8 = b"RIFF\0\0\0\0WEBPVP8 \0\0\0\0\0\0\0\x00\x00\x00".to_vec();
        bad_vp8.extend([10, 0, 10, 0]);
        assert_eq!(webp_groesse(&bad_vp8), None);
        let mut bad_vp8l = b"RIFF\0\0\0\0WEBPVP8L\0\0\0\0\x00".to_vec();
        bad_vp8l.extend([0, 0, 0, 0]);
        assert_eq!(webp_groesse(&bad_vp8l), None);
        assert_eq!(
            webp_groesse(b"RIFF\0\0\0\0WEBPVP8X\x0a\0\0\0\0\0\0\0\x01"),
            None
        );
        assert_eq!(webp_groesse(b"RIFF\0\0\0\0WEBPVP8?1234567890"), None);
    }

    #[test]
    fn svg_namespace_mode_data_uris_and_url_fragments_are_enforced() {
        // Without xmlns: rejected by strict mode, accepted when mit_ns = false, still blocks scripts.
        let ohne_ns = b"<svg viewBox=\"0 0 10 10\"><rect width=\"5\" height=\"5\"/></svg>";
        assert!(pruefe_svg_inhalt(ohne_ns, true).is_err());
        assert!(pruefe_svg_inhalt(ohne_ns, false).is_ok());
        assert!(pruefe_svg_inhalt(b"<svg><script>alert(1)</script></svg>", false).is_err());

        // Allowed raster data URIs on <image>, disallowed MIME types rejected.
        assert!(pruefe_bild(
            "anhang/a.svg",
            &svg("<image width=\"1\" height=\"1\" href=\"data:image/jpeg;base64,AAAA\"/>")
        )
        .is_ok());
        assert!(pruefe_bild(
            "anhang/a.svg",
            &svg("<image width=\"1\" height=\"1\" href=\"data:image/webp;base64,AAAA\"/>")
        )
        .is_ok());
        for verboten in [
            "<image width=\"1\" height=\"1\" href=\"data:image/gif;base64,AAAA\"/>",
            "<image width=\"1\" height=\"1\" href=\"data:text/html;base64,AAAA\"/>",
            "<rect fill=\"url(#)\"/>",
            "<rect fill=\"url(#a b)\"/>",
            "<rect width=\"1\"",
        ] {
            assert!(
                pruefe_bild("anhang/a.svg", &svg(verboten)).is_err(),
                "{verboten}"
            );
        }
    }
}
