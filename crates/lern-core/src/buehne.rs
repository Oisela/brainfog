//! The stage channel (BUEHNE-1): a tutor outside the app (Claude over `lern-mcp`) shows the
//! learner something in the running app, and the app says where it is.
//!
//! Both files live in `.lern/` and never leave the device: what is open on one screen means
//! nothing on another, and the stage must react in seconds, not after a sync. Commands go to
//! `.lern/buehne/` through [`log::append`] (append only, one line each); the app's state is one
//! file it replaces atomically. See `docs/format/buehne.md`.

use std::collections::BTreeMap;
use std::path::PathBuf;

use chrono::{DateTime, FixedOffset, SecondsFormat};
use notify::event::EventKind;
use notify::{Config, RecommendedWatcher, RecursiveMode, Watcher as _};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::atomic::write_atomic;
use crate::error::{io, Error, Result};
use crate::quelltext::SeitenText;
use crate::vault::LOCAL_DIR;
use crate::{lektion, log, objekte, pdf, pdftext, steuerung, tafeln, Id, Vault};

const BEFEHLE_ORDNER: &str = "buehne";
/// The log module names files by device; the commands of this device only ever meet here.
const BEFEHLE_GERAET: &str = "buehne";
const ZUSTAND_DATEI: &str = "buehne-zustand.json";
/// Older than this, the app's state counts as gone (closed or crashed): `wo_bin_ich` guesses
/// from the sessions again. The app refreshes it every minute while it is open.
pub const FRISCH_MINUTEN: i64 = 5;
const MAX_URL: usize = 2000;
const MAX_TITEL: usize = 200;
/// Enough to choose from in an error message, short enough for the model's context.
const MAX_PDF_NAMEN: usize = 50;

/// What the app is told to show. Every target was checked when the command was written.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "art", rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BuehnenBefehl.ts"))]
pub enum Befehl {
    /// A PDF by its file name, as the app's PDF view opens it.
    Pdf {
        datei: String,
        seite: u32,
        /// Where to point on the page (BUEHNE-9); an older app ignores it.
        #[serde(skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        markiere: Option<Markierung>,
    },
    /// A lesson, at a step if one is named. `thema` and `titel` are what "Lernen" needs.
    Lektion {
        lektion: String,
        titel: String,
        thema: Option<String>,
        schritt: Option<String>,
    },
    Applet {
        key: String,
        titel: String,
    },
    /// Only http(s); the app asks before it opens the browser.
    Link {
        url: String,
        titel: String,
    },
    /// A tafel of the vault (BUEHNE-6); the app loads it by its ID. Not named `id`: that is the
    /// command's own ID in the log line.
    Tafel {
        tafel: String,
        titel: String,
    },
    /// A board of the vault (B6); the app shows it live and plays its steps. Checked like the
    /// tutor's writes (`bretter::fuer_tutor`): never one of a lesson kept back.
    Brett {
        brett: String,
        titel: String,
    },
}

/// Which side of the tutor window a command goes to (BUEHNE-10). Not `seite`: a PDF command
/// names its page with that already.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BuehnenSpalte.ts"))]
pub enum Spalte {
    Links,
    Rechts,
}

/// A command as the log keeps it: the command and the side it was sent to (`None`: right).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BuehnenGesendet.ts"))]
pub struct Gesendet {
    #[serde(flatten)]
    pub befehl: Befehl,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub spalte: Option<Spalte>,
}

/// What the left side of the tutor window shows (BUEHNE-10), like the fields of the same name in
/// [`Zustand`] for the window on the right.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BuehnenLinks.ts"))]
pub struct Links {
    #[serde(default, deserialize_with = "oder_nichts")]
    pub buehne: Option<Befehl>,
    pub pdf: Option<PdfStelle>,
    pub applet: Option<AppletStand>,
    #[serde(default, deserialize_with = "oder_nichts")]
    pub buehne_wartet: Option<Wartet>,
    /// The step of the board on this side (B6), like [`Zustand::brett`].
    #[serde(default)]
    pub brett: Option<BrettSicht>,
}

/// Where the learner is in the app, as the app reports it.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BuehnenZustand.ts"))]
pub struct Zustand {
    /// The view (`heute`, `lernen`, …) as the app names it.
    pub ansicht: String,
    pub pdf: Option<PdfStelle>,
    pub lektion: Option<LektionStelle>,
    /// What the stage shows over the view (applet, link, PDF); a lesson is in `lektion`.
    /// Missing in the state of an older app, which serde reads as `None`.
    #[serde(default, deserialize_with = "oder_nichts")]
    pub buehne: Option<Befehl>,
    /// The newest command that waits because the learner was busy (BUEHNE-5: he comes first).
    /// Missing in the state of an older app, which serde reads as `None`.
    #[serde(default, deserialize_with = "oder_nichts")]
    pub buehne_wartet: Option<Wartet>,
    /// The applet on screen with its live values (BUEHNE-8). Missing in the state of an older
    /// app, which serde reads as `None`.
    pub applet: Option<AppletStand>,
    /// The tutor window stands beside the view instead of over it (BUEHNE-10), so the view
    /// stays visible. Missing in the state of an older app, which serde reads as `false`.
    #[serde(default)]
    pub split: bool,
    /// The left side while it shows something or something waits for it (BUEHNE-10). Missing
    /// in the state of an older app, which serde reads as `None`.
    #[serde(default)]
    pub links: Option<Links>,
    /// How far the learner sees the board in `buehne` (B6). Missing in the state of an older
    /// app, which serde reads as `None`.
    #[serde(default)]
    pub brett: Option<BrettSicht>,
    /// When the app wrote it; set by [`zustand_schreiben`], whatever the app sent.
    pub t: Option<String>,
}

/// The step of a board the learner sees (B6): `schritt` is the `nr` of the step he sees it up
/// to (`None` on a board without steps, which shows everything), `schritte` how many lie.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BrettSicht.ts"))]
pub struct BrettSicht {
    pub id: String,
    pub schritt: Option<u32>,
    pub schritte: u32,
    /// `[x, y, b, h]` in board units of each tile as the surface shows it (after pushing apart,
    /// a calculation still playing with the height of all its lines), by element ID. The tutor
    /// places by these, not by guesses (0.6, R4). Missing from an older app: guessed as before.
    /// Boxes that do not read (not four whole numbers) are dropped, the rest of the state counts.
    #[serde(
        default,
        deserialize_with = "oder_leer",
        skip_serializing_if = "BTreeMap::is_empty"
    )]
    #[cfg_attr(
        feature = "ts",
        ts(as = "Option<BTreeMap<String, [i32; 4]>>", optional)
    )]
    pub kisten: BTreeMap<String, [i32; 4]>,
}

/// A command of a kind this version does not know (a newer app) reads as nothing, so the rest of
/// the state still counts.
fn oder_nichts<'de, D, T>(d: D) -> std::result::Result<Option<T>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: serde::de::DeserializeOwned,
{
    Ok(serde_json::from_value(Value::deserialize(d)?).ok())
}

/// Like [`oder_nichts`], for what has an empty form.
fn oder_leer<'de, D, T>(d: D) -> std::result::Result<T, D::Error>
where
    D: serde::Deserializer<'de>,
    T: serde::de::DeserializeOwned + Default,
{
    Ok(oder_nichts(d)?.unwrap_or_default())
}

/// A command the app holds back until the learner says "Zeigen".
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BuehnenWartet.ts"))]
pub struct Wartet {
    pub befehl: Befehl,
    /// Since when it waits (RFC 3339), as the app says.
    pub seit: String,
}

/// One recent experimentation change of a slider or measured quantity in a live applet.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "AppletDelta.ts"))]
pub struct AppletDelta {
    pub name: String,
    pub von: f64,
    pub nach: f64,
    #[serde(default)]
    pub messung: bool,
}

/// The live values of the applet the learner sees. Volatile: only in the state, never logged.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "AppletStand.ts"))]
pub struct AppletStand {
    pub key: String,
    /// The first preset whose values are all set right now.
    pub preset: Option<String>,
    /// Slider values by parameter name.
    pub werte: BTreeMap<String, f64>,
    /// Measured quantities; empty while the learner cannot see them (wette, hidden values).
    pub messwerte: BTreeMap<String, f64>,
    /// Compact recent experimentation deltas; measured deltas stay out while hidden (`verdeckt`).
    #[serde(
        default,
        deserialize_with = "oder_leer",
        skip_serializing_if = "Vec::is_empty"
    )]
    #[cfg_attr(feature = "ts", ts(as = "Option<Vec<AppletDelta>>", optional))]
    pub deltas: Vec<AppletDelta>,
    /// When the values last changed, as the app says.
    pub t: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "PdfStelle.ts"))]
pub struct PdfStelle {
    pub datei: String,
    pub seite: u32,
    /// The mark on this page while it is on screen, with `gefunden` (BUEHNE-9).
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub markierung: Option<Markierung>,
}

/// A place on a PDF page (BUEHNE-9): a text the app finds in the page's text layer, a frame,
/// or both.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "PdfMarkierung.ts"))]
pub struct Markierung {
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub bereich: Option<Bereich>,
    /// Only in the app's state: whether `text` is on the page (`true` without a text).
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub gefunden: Option<bool>,
}

/// A frame in fractions of the page, from its top left corner.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "PdfBereich.ts"))]
pub struct Bereich {
    pub x: f64,
    pub y: f64,
    pub b: f64,
    pub h: f64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "LektionStelle.ts"))]
pub struct LektionStelle {
    pub id: String,
    pub schritt: Option<String>,
}

impl Bereich {
    /// Whether the frame lies on the page: shares 0..1 from top left, width and height above 0.
    pub fn auf_seite(&self) -> bool {
        let teile = [self.x, self.y, self.b, self.h];
        // A hair over 1 from rounding the model's arithmetic is still on the page.
        teile.iter().all(|v| v.is_finite() && *v >= 0.0)
            && self.b > 0.0
            && self.h > 0.0
            && self.x + self.b <= 1.0 + 1e-9
            && self.y + self.h <= 1.0 + 1e-9
    }
}

fn abgelehnt(text: impl Into<String>) -> Error {
    Error::Rejected(text.into())
}

/// `quelle` is a path below a PDF folder (`Optik/Skript.pdf`), a unique file name, or the ID of a
/// source object with a `datei`. `markiere` is checked with [`markierung`].
pub fn pdf(
    vault: &Vault,
    quelle: &str,
    seite: Option<u32>,
    markiere: Option<Markierung>,
) -> Result<Befehl> {
    Ok(pdf_mit_doppelt(vault, quelle, seite, markiere)?.0)
}

/// [`pdf`], and beside it every file of that quelle when it lies in more than one folder
/// ([`pdf::doppelt_in`]), from the same single walk of the folders (a drive folder is slow).
pub fn pdf_mit_doppelt(
    vault: &Vault,
    quelle: &str,
    seite: Option<u32>,
    markiere: Option<Markierung>,
) -> Result<(Befehl, Vec<std::path::PathBuf>)> {
    let quelle = quelle.trim();
    let datei = match quelle.parse::<Id>() {
        Ok(id) => objekte::find(vault, id)?
            .and_then(|o| o.doc.get_str("datei").map(|d| d.trim().to_string()))
            .ok_or_else(|| {
                abgelehnt(format!(
                    "Die Quelle {id} gibt es nicht oder sie nennt keine `datei`."
                ))
            })?,
        Err(_) => quelle.to_string(),
    };
    let verdeckt = steuerung::zurueckgehaltene_pdfs(vault)?;
    if steuerung::pdf_verdeckt(&verdeckt, &datei) {
        return Err(abgelehnt(
            "Dieses PDF gehört zu einer zurückgehaltenen Prüfung und bleibt verdeckt.",
        ));
    }
    let (funde, versteckt) = pdf::bestand_mit_verdeckten(vault)?;
    let (quelle, doppelt) = match pdf::fund_in(vault, &datei, &funde)? {
        Some(f) => (f.quelle.clone(), pdf::doppelt_in(&f, &versteckt)),
        None => {
            let mut namen: Vec<String> = funde.into_iter().map(|f| f.quelle).collect();
            namen.sort();
            namen.dedup();
            namen.retain(|n| !steuerung::pdf_verdeckt(&verdeckt, n));
            // A drive folder holds hundreds: first those that share a word with what was asked.
            let woerter: Vec<String> = datei
                .to_lowercase()
                .split(|c: char| !c.is_alphanumeric())
                .filter(|w| w.chars().count() >= 3 && *w != "pdf")
                .map(str::to_string)
                .collect();
            let passend: Vec<String> = namen
                .iter()
                .filter(|n| woerter.iter().any(|w| n.to_lowercase().contains(w)))
                .cloned()
                .collect();
            if !passend.is_empty() {
                namen = passend;
            }
            let mut liste = namen
                .iter()
                .take(MAX_PDF_NAMEN)
                .cloned()
                .collect::<Vec<_>>()
                .join(", ");
            if namen.is_empty() {
                liste = "keine".into();
            } else if namen.len() > MAX_PDF_NAMEN {
                liste.push_str(&format!(" und {} weitere", namen.len() - MAX_PDF_NAMEN));
            }
            return Err(abgelehnt(format!(
                "Kein PDF „{datei}“ in quellen/dateien/ oder den PDF-Ordnern dieses Geräts. Vorhanden: {liste}. `quelle` ist der Pfad darunter, z. B. `Optik/Skript.pdf`; `suche` findet PDFs auch über ihren Text. {}",
                pdf::nicht_gefunden_hinweis(vault)
            )));
        }
    };
    if seite == Some(0) {
        return Err(abgelehnt("`seite` beginnt bei 1."));
    }
    let seite = seite.unwrap_or(1);
    let markiere = markiere
        .map(|m| markierung(vault, &quelle, seite, m))
        .transpose()?;
    Ok((
        Befehl::Pdf {
            datei,
            seite,
            markiere,
        },
        doppelt,
    ))
}

const MAX_MARKIERTEXT: usize = 300;
/// Lines offered instead of a text that is not on the page.
const MAX_AEHNLICH: usize = 3;

/// The text as the search compares it: without whitespace, hyphens and case, so a word broken
/// over a line (`Brewster-⏎winkel`) or spaced twice still matches. The app's search does the same
/// (`ohneUmbruch` in `pdf-markierung.ts`). An umlaut the PDF's text splits (`¨ a`, or `a` with
/// U+0308) is joined again, so a written `ä` still matches.
fn ohne_umbruch(text: &str) -> String {
    let mut s: String = text
        .chars()
        .filter(|&c| !c.is_whitespace() && !matches!(c, '-' | '\u{00AD}' | '\u{2010}' | '\u{2011}'))
        .flat_map(char::to_lowercase)
        .collect();
    for (vokal, umlaut) in [('a', "ä"), ('o', "ö"), ('u', "ü")] {
        s = s
            .replace(&format!("\u{00A8}{vokal}"), umlaut)
            .replace(&format!("{vokal}\u{0308}"), umlaut);
    }
    s
}

/// Checks a mark for page `seite` of `quelle`. When the app has read the PDF's text already, a
/// `text` must be on that page; otherwise only the app can tell (`gefunden` in its state).
fn markierung(vault: &Vault, quelle: &str, seite: u32, m: Markierung) -> Result<Markierung> {
    let text = m
        .text
        .map(|t| t.split_whitespace().collect::<Vec<_>>().join(" "))
        .filter(|t| !t.is_empty());
    if text.is_none() && m.bereich.is_none() {
        return Err(abgelehnt("`markiere` braucht `text` oder `bereich`."));
    }
    if let Some(b) = m.bereich {
        if !b.auf_seite() {
            return Err(abgelehnt("`bereich` ist `{x, y, b, h}` in Anteilen der Seite von links oben (0 bis 1), `b` und `h` größer als 0, ganz auf der Seite."));
        }
    }
    if let Some(t) = &text {
        if t.chars().count() > MAX_MARKIERTEXT || ohne_umbruch(t).is_empty() {
            return Err(abgelehnt(format!(
                "`text` ist eine Stelle der Seite mit 1 bis {MAX_MARKIERTEXT} Zeichen."
            )));
        }
        if let Some(seiten) = pdftext::aktuell(vault, quelle)? {
            text_auf_seite(&seiten, seite, t)?;
        }
    }
    Ok(Markierung {
        text,
        bereich: m.bereich,
        gefunden: None,
    })
}

/// Refuses a text that is not on the page, with where it is instead and the closest lines.
fn text_auf_seite(seiten: &[SeitenText], seite: u32, text: &str) -> Result<()> {
    let gesucht = ohne_umbruch(text);
    let hier = seiten.iter().find(|s| s.seite == seite);
    if hier.is_some_and(|s| ohne_umbruch(&s.text).contains(&gesucht)) {
        return Ok(());
    }
    let anderswo: Vec<String> = seiten
        .iter()
        .filter(|s| ohne_umbruch(&s.text).contains(&gesucht))
        .map(|s| s.seite.to_string())
        .collect();
    let mut meldung = format!("Der Text „{text}“ steht nicht auf Seite {seite} (verglichen ohne Leerzeichen, Zeilenumbrüche, Bindestriche und Groß-/Kleinschreibung).");
    if !anderswo.is_empty() {
        meldung.push_str(&format!(" Er steht auf Seite {}.", anderswo.join(", ")));
    }
    match hier {
        None => {
            meldung.push_str(" Diese Seite hat keine Textschicht (Scan?): Zeige mit `bereich`.")
        }
        Some(s) => {
            let woerter = |z: &str| -> Vec<String> {
                z.to_lowercase()
                    .split(|c: char| !c.is_alphanumeric())
                    .filter(|w| w.chars().count() >= 3)
                    .map(str::to_string)
                    .collect()
            };
            let gesuchte = woerter(text);
            let mut zeilen: Vec<(usize, &str)> = s
                .text
                .lines()
                .map(str::trim)
                .map(|z| {
                    let w = woerter(z);
                    (gesuchte.iter().filter(|g| w.contains(*g)).count(), z)
                })
                .filter(|(n, _)| *n > 0)
                .collect();
            // Stable: of equally close lines the one higher on the page comes first.
            zeilen.sort_by_key(|z| std::cmp::Reverse(z.0));
            let liste: Vec<String> = zeilen
                .iter()
                .take(MAX_AEHNLICH)
                .map(|(_, z)| format!("„{}“", z.chars().take(120).collect::<String>()))
                .collect();
            if liste.is_empty() {
                meldung.push_str(" Keine Zeile der Seite teilt ein Wort damit.");
            } else {
                meldung.push_str(&format!(
                    " Ähnlichste Zeilen der Seite: {}.",
                    liste.join("; ")
                ));
            }
        }
    }
    // The app tutor's `lies` takes no `quelle` (VERTRAG-1, Nr. 11): it would follow the hint into an error.
    meldung.push_str(
        " Den Text der Seite liefert `lies` mit `quelle` und `seite`, wo es das gibt; sonst zeig mit `bereich`.",
    );
    Err(abgelehnt(meldung))
}

/// A lesson by ID, optionally at a step; never one of an exam kept back.
pub fn lektion(vault: &Vault, id: &str, schritt: Option<&str>) -> Result<Befehl> {
    let fehlt = || {
        abgelehnt(format!(
            "Keine Lektion mit der ID „{id}“. IDs aus `lektionen` oder `suche` übernehmen."
        ))
    };
    let lid: Id = id.trim().parse().map_err(|_| fehlt())?;
    let objekt = objekte::find(vault, lid)?
        .filter(|o| o.doc.get_str("typ") == Some("lektion"))
        .ok_or_else(fehlt)?;
    if steuerung::ist_zurueckgehalten(vault, lid)? {
        return Err(abgelehnt(
            "Diese Lektion gehört zu einer zurückgehaltenen Prüfung und bleibt verdeckt.",
        ));
    }
    let schritt = schritt.map(str::trim).filter(|s| !s.is_empty());
    if let Some(s) = schritt {
        let text = std::fs::read_to_string(&objekt.path).map_err(io(&objekt.path))?;
        let ids: Vec<String> = lektion::lade(&text)
            .map_err(|_| abgelehnt("Die Lektion lässt sich nicht lesen (`lern pruefe`)."))?
            .schritte
            .into_iter()
            .map(|s| s.id)
            .collect();
        if !ids.iter().any(|i| i == s) {
            return Err(abgelehnt(format!(
                "Die Lektion hat keinen Schritt „{s}“. Schritte: {}.",
                ids.join(", ")
            )));
        }
    }
    Ok(Befehl::Lektion {
        lektion: lid.to_string(),
        titel: objekt.titel().to_string(),
        thema: objekt.doc.get_str("thema").map(str::to_string),
        schritt: schritt.map(str::to_string),
    })
}

/// An applet of the vault (`applets/<key>/` with a valid `meta.json`).
pub fn applet(vault: &Vault, key: &str) -> Result<Befehl> {
    let key = key.trim();
    let fehlt = || {
        abgelehnt(format!(
            "Kein Applet „{key}“ im Vault. Keys aus `applets_liste`."
        ))
    };
    if !crate::lernen::gueltiger_applet_key(key) {
        return Err(fehlt());
    }
    let meta = lektion::lade_applet(&vault.path("applets").join(key)).map_err(|_| fehlt())?;
    Ok(Befehl::Applet {
        key: key.to_string(),
        titel: meta.titel,
    })
}

/// A tafel of the vault that passes its check (`tafeln::lesen`).
pub fn tafel(vault: &Vault, id: &str) -> Result<Befehl> {
    let t = tafeln::lesen(vault, id)?.tafel;
    Ok(Befehl::Tafel {
        tafel: t.id,
        titel: t.titel,
    })
}

/// A web link. The app asks before it opens it, and checks it again with this function.
pub fn link(url: &str, titel: &str) -> Result<Befehl> {
    let url = url.trim();
    let titel = titel.trim();
    let klein = url.to_ascii_lowercase();
    let schema = klein.starts_with("https://") || klein.starts_with("http://");
    let host = url.split_once("://").map(|(_, r)| r).unwrap_or("");
    if !schema
        || host.is_empty()
        || host.starts_with('/')
        || url.len() > MAX_URL
        || url
            .chars()
            .any(|c| c.is_whitespace() || c.is_control() || unsichtbar(c))
    {
        return Err(abgelehnt(
            "`url` muss ein Weblink mit http:// oder https:// sein, ohne Leerzeichen.",
        ));
    }
    if titel.is_empty() || titel.chars().count() > MAX_TITEL || titel.chars().any(char::is_control)
    {
        return Err(abgelehnt("`titel` ist eine Zeile mit 1 bis 200 Zeichen."));
    }
    Ok(Befehl::Link {
        url: url.to_string(),
        titel: titel.to_string(),
    })
}

/// Format characters (Unicode Cf) that can make a link read differently than it goes, such as
/// bidi overrides. The common ones; Rust's standard library has no category lookup.
fn unsichtbar(c: char) -> bool {
    matches!(c, '\u{00AD}' | '\u{061C}' | '\u{180E}' | '\u{200B}'..='\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2060}'..='\u{2069}' | '\u{FEFF}')
}

fn befehle_ordner(vault: &Vault) -> PathBuf {
    vault.root().join(LOCAL_DIR).join(BEFEHLE_ORDNER)
}

/// Appends a checked command for `spalte` (`None`: right); returns its ID. The app picks it up
/// through [`Wache`]. A lesson always takes the whole window, so its side is dropped.
pub fn senden(vault: &Vault, befehl: &Befehl, spalte: Option<Spalte>) -> Result<String> {
    let spalte = spalte.filter(|_| !matches!(befehl, Befehl::Lektion { .. }));
    let gesendet = Gesendet {
        befehl: befehl.clone(),
        spalte,
    };
    let Value::Object(mut e) = serde_json::to_value(gesendet)? else {
        unreachable!("a tagged enum is an object");
    };
    let id = Id::new().to_string();
    e.insert("id".into(), id.clone().into());
    log::append(&befehle_ordner(vault), BEFEHLE_GERAET, e)?;
    Ok(id)
}

/// Opens a board in the tutor window after the tutor wrote to it (B6), unless a side shows it
/// already: the app's watch brings the new elements there, and the command again would only
/// wait behind the learner's keys. Gives the command's ID if one was sent.
pub fn brett_zeigen(
    vault: &Vault,
    kopf: &crate::bretter::BrettKopf,
    jetzt: DateTime<FixedOffset>,
) -> Result<Option<String>> {
    let ist =
        |b: &Option<Befehl>| matches!(b, Some(Befehl::Brett { brett, .. }) if *brett == kopf.id);
    let offen = zustand_frisch(vault, jetzt)
        .is_some_and(|z| ist(&z.buehne) || z.links.is_some_and(|l| ist(&l.buehne)));
    if offen {
        return Ok(None);
    }
    let brett = Befehl::Brett {
        brett: kopf.id.clone(),
        titel: kopf.titel.clone(),
    };
    senden(vault, &brett, None).map(Some)
}

/// Commands after the one with ID `nach`, oldest first; all without `nach` or when it is gone.
/// Lines this version does not know (a newer bridge) are skipped.
pub fn befehle_nach(vault: &Vault, nach: Option<&str>) -> Result<Vec<(String, Gesendet)>> {
    // shortcut: reads every month's file, a few hundred short lines each; when it gets slow,
    // read only the newest files.
    let gelesen = log::read_shared(&befehle_ordner(vault))?;
    let events = &gelesen.events;
    // By position, not by comparing IDs: two ULIDs of one millisecond are in random order.
    let start = nach
        .and_then(|n| {
            events
                .iter()
                .position(|e| e.get("id").and_then(Value::as_str) == Some(n))
        })
        .map_or(0, |i| i + 1);
    let alle: Vec<(String, Gesendet)> = events[start..]
        .iter()
        .filter_map(|e| {
            let id = e.get("id")?.as_str()?.to_string();
            let befehl = serde_json::from_value(Value::Object(e.clone())).ok()?;
            Some((id, befehl))
        })
        .collect();
    Ok(alle)
}

/// Today's commands (the day of `jetzt` in its offset), oldest first: the history of the tutor
/// window (BUEHNE-5) after a restart. A target kept back since its command was written is left
/// out, so the history reveals nothing hidden.
pub fn befehle_heute(vault: &Vault, jetzt: DateTime<FixedOffset>) -> Result<Vec<Gesendet>> {
    let heute = jetzt.date_naive();
    let verdeckt = steuerung::zurueckgehaltene_pdfs(vault)?;
    let mut alle = Vec::new();
    let gelesen = log::read_shared(&befehle_ordner(vault))?;
    for e in &gelesen.events {
        let am = e
            .get("t")
            .and_then(Value::as_str)
            .and_then(|t| DateTime::parse_from_rfc3339(t).ok());
        if am.map(|t| t.with_timezone(jetzt.offset()).date_naive()) != Some(heute) {
            continue;
        }
        let Ok(befehl) = serde_json::from_value::<Gesendet>(Value::Object(e.clone())) else {
            continue;
        };
        if zurueckgehalten(vault, &verdeckt, &befehl.befehl)?.is_none() {
            alle.push(befehl);
        }
    }
    Ok(alle)
}

/// Whether a command shows something kept back: `Some(true)` for a PDF (`verdeckt` from
/// `steuerung::zurueckgehaltene_pdfs`), `Some(false)` for a lesson, `None` if it may be named.
pub fn zurueckgehalten(
    vault: &Vault,
    verdeckt: &std::collections::BTreeSet<String>,
    befehl: &Befehl,
) -> Result<Option<bool>> {
    Ok(match befehl {
        Befehl::Pdf { datei, .. } => steuerung::pdf_verdeckt(verdeckt, datei).then_some(true),
        Befehl::Lektion { lektion, .. } => {
            let zurueck = match lektion.parse() {
                Ok(id) => steuerung::ist_zurueckgehalten(vault, id)?,
                Err(_) => true,
            };
            zurueck.then_some(false)
        }
        // Kept back like its lesson; a board that is gone names nothing either.
        Befehl::Brett { brett, .. } => crate::bretter::fuer_tutor(vault, brett)
            .is_err()
            .then_some(false),
        Befehl::Applet { .. } | Befehl::Link { .. } | Befehl::Tafel { .. } => None,
    })
}

fn zustand_pfad(vault: &Vault) -> PathBuf {
    vault.root().join(LOCAL_DIR).join(ZUSTAND_DATEI)
}

/// Replaces the app's state; `t` becomes `jetzt`.
pub fn zustand_schreiben(vault: &Vault, z: &Zustand, jetzt: DateTime<FixedOffset>) -> Result<()> {
    let z = Zustand {
        t: Some(jetzt.to_rfc3339_opts(SecondsFormat::Secs, false)),
        ..z.clone()
    };
    // Through `Value`, so the keys come out sorted like every JSON file of the platform.
    let mut text = serde_json::to_string_pretty(&serde_json::to_value(&z)?)?;
    text.push('\n');
    write_atomic(&zustand_pfad(vault), text.as_bytes())
}

/// The app's state if it is at most [`FRISCH_MINUTEN`] old. Missing, unreadable or old: `None`,
/// and the caller guesses as before.
pub fn zustand_frisch(vault: &Vault, jetzt: DateTime<FixedOffset>) -> Option<Zustand> {
    let text = std::fs::read_to_string(zustand_pfad(vault)).ok()?;
    let z: Zustand = serde_json::from_str(&text).ok()?;
    let t = DateTime::parse_from_rfc3339(z.t.as_deref()?).ok()?;
    let alter = (jetzt - t).num_minutes();
    // A clock a little ahead is no reason to drop it, one far ahead is.
    (-FRISCH_MINUTEN..=FRISCH_MINUTEN)
        .contains(&alter)
        .then_some(z)
}

/// Strips step and applet state from `z` when its open lesson is held back for an untouched exam.
pub(crate) fn verdecke_zurueckgehaltene_lektion(vault: &Vault, z: &mut Zustand) -> Result<()> {
    let Some(l) = z.lektion.as_mut() else {
        return Ok(());
    };
    if l.id
        .parse()
        .map(|id| steuerung::ist_zurueckgehalten(vault, id))
        .unwrap_or(Ok(false))?
    {
        l.schritt = None;
        z.applet = None;
        if let Some(links) = z.links.as_mut() {
            links.applet = None;
        }
    }
    Ok(())
}

/// Calls `bei_befehl` when a command may have arrived. Dropping it stops the watch.
pub struct Wache {
    _watcher: RecommendedWatcher,
}

impl Wache {
    /// `bei_befehl` runs on the watcher's thread; it reads the new commands with
    /// [`befehle_nach`]. Several calls for one command are normal.
    pub fn start(vault: &Vault, bei_befehl: impl Fn() + Send + 'static) -> Result<Self> {
        let ordner = befehle_ordner(vault);
        std::fs::create_dir_all(&ordner).map_err(io(&ordner))?;
        let mut watcher = RecommendedWatcher::new(
            move |res: notify::Result<notify::Event>| {
                if !matches!(res, Ok(ref e) if matches!(e.kind, EventKind::Access(_))) {
                    bei_befehl();
                }
            },
            Config::default(),
        )
        .map_err(|e| abgelehnt(format!("file watcher: {e}")))?;
        watcher
            .watch(&ordner, RecursiveMode::NonRecursive)
            .map_err(|e| abgelehnt(format!("file watcher: {e}")))?;
        Ok(Wache { _watcher: watcher })
    }
}

pub mod bild;

#[cfg(test)]
mod tests;
