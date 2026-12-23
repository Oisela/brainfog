//! The solution sheet of an exercise (0.8.21, G2a): sections and lines the tutor carries on,
//! notes and hints, as data; the app does the layout. One JSON file per sheet under
//! `loesungsblaetter/`, written atomically. New things only come at the bottom, a line is only
//! replaced in its place (2 Dec). See `docs/format/loesungsblatt.md`.

use std::collections::HashSet;
use std::fmt;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::bretter::{eine_formel, formel_befehle, laenge, MAX_FORMEL, MAX_TEXT, MAX_TITEL};
use crate::error::{io, Error, Result};
use crate::karten::Befunde;
use crate::lektion::Befund;
use crate::{Id, Vault};

pub const ORDNER: &str = "loesungsblaetter";
pub const TYP: &str = "loesungsblatt";
pub const SCHEMA: u32 = 1;

const MAX_ABSCHNITTE: usize = 100;
const MAX_ZEILEN: usize = 200;
const MAX_LISTE: usize = 500;
const MAX_SYMBOLE: usize = 200;
const MAX_NR: usize = 10;
const MAX_NOTIZ: usize = 1_000;
const MAX_AUSSCHNITT: usize = 200;
const MAX_ZEICHEN: usize = 40;
const KETTE: std::ops::RangeInclusive<usize> = 2..=20;
/// Highest stage of the help ladder, as in `wb_ansatz`.
const MAX_HILFE: u8 = 4;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Loesungsblatt {
    pub id: Id,
    pub typ: String,
    pub schema: u32,
    pub titel: String,
    pub brett: Id,
    pub sprache: Sprache,
    pub fassung: u64,
    pub abschnitte: Vec<Abschnitt>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub datei: Option<Id>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plan: Option<Id>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub notizen: Vec<Notiz>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub hinweise: Vec<Notiz>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub symbole: Vec<Symbol>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Sprache {
    De,
    En,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AbschnittArt {
    Gegeben,
    Gesucht,
    Schritt,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Abschnitt {
    pub id: Id,
    pub art: AbschnittArt,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub aufgabe: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub teil: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub titel: Option<String>,
    pub zeilen: Vec<Zeile>,
}

/// Where a line comes from: said by him, after help of a stage, the emergency exit, or set by
/// the tutor after a hint. Stored as one word (`hilfe:2`), as the card asks.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub enum Herkunft {
    Angesagt,
    Hilfe(u8),
    Zeitdruck,
    TutorHinweis,
    /// Written whole by the preparation of the exercise (LZ1), hidden until uncovered.
    Vorbereitet,
}

impl fmt::Display for Herkunft {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Herkunft::Angesagt => f.write_str("angesagt"),
            Herkunft::Hilfe(s) => write!(f, "hilfe:{s}"),
            Herkunft::Zeitdruck => f.write_str("zeitdruck"),
            Herkunft::TutorHinweis => f.write_str("tutor_hinweis"),
            Herkunft::Vorbereitet => f.write_str("vorbereitet"),
        }
    }
}

impl TryFrom<String> for Herkunft {
    type Error = String;
    fn try_from(s: String) -> std::result::Result<Self, String> {
        let stufe = s.strip_prefix("hilfe:").map(str::parse::<u8>);
        Ok(match (s.as_str(), stufe) {
            ("angesagt", _) => Herkunft::Angesagt,
            ("zeitdruck", _) => Herkunft::Zeitdruck,
            ("tutor_hinweis", _) => Herkunft::TutorHinweis,
            ("vorbereitet", _) => Herkunft::Vorbereitet,
            (_, Some(Ok(n))) if (1..=MAX_HILFE).contains(&n) => Herkunft::Hilfe(n),
            _ => {
                return Err(format!(
                    "`herkunft` „{s}“ ist `angesagt`, `hilfe:1` bis `hilfe:{MAX_HILFE}`, `zeitdruck`, `tutor_hinweis` oder `vorbereitet`."
                ))
            }
        })
    }
}

impl From<Herkunft> for String {
    fn from(h: Herkunft) -> String {
        h.to_string()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Stufe {
    Schluss,
    Zwischen,
}

/// What a line shows; the same in a line and in its earlier versions.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "art", rename_all = "snake_case")]
pub enum Inhalt {
    Satz {
        text: String,
    },
    Formel {
        formel: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        nr: Option<String>,
    },
    Kette {
        formeln: Vec<String>,
    },
    Ergebnis {
        formel: String,
        stufe: Stufe,
    },
}

/// Layer of a prepared line (LZ1): one click uncovers the next run of lines of the same layer.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Schicht {
    Ansatz,
    Zwischen,
    Ergebnis,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Skript {
    pub quelle: String,
    pub seite: u32,
}

/// One version of a line, without its ID.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Fassung {
    #[serde(flatten)]
    pub inhalt: Inhalt,
    pub herkunft: Herkunft,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub skript: Option<Skript>,
}

/// Structured verification seal attached to checked calculation lines (FL1A/FL1-UI, #2120/#2784).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum PruefSiegel {
    GeprueftRichtig,
    GeprueftFalsch { grund: String },
    Ungeprueft { grund: String },
}

impl Default for PruefSiegel {
    fn default() -> Self {
        Self::Ungeprueft {
            grund: String::new(),
        }
    }
}

impl PruefSiegel {
    pub fn ist_richtig(&self) -> bool {
        matches!(self, Self::GeprueftRichtig)
    }

    pub fn falsch_grund(&self) -> Option<&str> {
        match self {
            Self::GeprueftFalsch { grund } => Some(grund.as_str()),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Zeile {
    pub id: Id,
    #[serde(flatten)]
    pub fassung: Fassung,
    /// Earlier versions, oldest first; not empty means the mark „geändert“.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub vorher: Vec<Fassung>,
    /// Layer of a prepared line (LZ1); only with `vorbereitet` lines.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub schicht: Option<Schicht>,
    /// Still covered (LZ1): the app shows a bar. Goes from true to false once, never back.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub verdeckt: bool,
    /// Optional deterministic step-check seal (FL1-UI, #2784).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pruef_siegel: Option<PruefSiegel>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Anker {
    pub zeile: Id,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ausschnitt: Option<String>,
}

/// A note of the user's or a hint of the tutor's; which list it is in says who.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Notiz {
    pub id: Id,
    pub anker: Anker,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Symbol {
    pub zeichen: String,
    pub bedeutung: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub einheit: Option<String>,
}

type Pruefung = std::result::Result<(), String>;

fn eine_zeile(feld: &str, s: &str, max: usize) -> Pruefung {
    laenge(feld, s, 1, max)?;
    if s.contains(['\n', '\r']) {
        return Err(format!("`{feld}` ist eine Zeile."));
    }
    formel_befehle(feld, s, false)
}

fn formel(feld: &str, s: &str, max: usize) -> Pruefung {
    laenge(feld, s, 1, max)?;
    eine_formel(s).map_err(|e| format!("`{feld}`: {e}"))?;
    formel_befehle(feld, s, false)
}

impl Inhalt {
    /// The formulas a cut-out may come from; none for a sentence.
    pub(crate) fn formeln(&self) -> Vec<&str> {
        match self {
            Inhalt::Satz { .. } => Vec::new(),
            Inhalt::Formel { formel, .. } | Inhalt::Ergebnis { formel, .. } => vec![formel],
            Inhalt::Kette { formeln } => formeln.iter().map(String::as_str).collect(),
        }
    }
}

impl Fassung {
    pub fn pruefe(&self) -> Pruefung {
        match &self.inhalt {
            Inhalt::Satz { text } => {
                laenge("text", text, 1, MAX_TEXT)?;
                formel_befehle("text", text, false)?;
                if self.skript.is_some() {
                    return Err("`skript` steht nur an einer Formel, nicht an einem `satz`.".into());
                }
            }
            Inhalt::Formel { formel: f, nr } => {
                formel("formel", f, MAX_FORMEL)?;
                if let Some(nr) = nr {
                    eine_zeile("nr", nr, MAX_NR)?;
                }
            }
            Inhalt::Kette { formeln } => {
                if !KETTE.contains(&formeln.len()) {
                    return Err(format!(
                        "`formeln` einer `kette` hat {} bis {} Glieder.",
                        KETTE.start(),
                        KETTE.end()
                    ));
                }
                for f in formeln {
                    formel("formeln", f, MAX_FORMEL)?;
                }
            }
            Inhalt::Ergebnis { formel: f, .. } => formel("formel", f, MAX_FORMEL)?,
        }
        if let Some(s) = &self.skript {
            if s.seite == 0 {
                return Err("`skript.seite` zählt ab 1.".into());
            }
            eine_zeile("skript.quelle", &s.quelle, MAX_TITEL)?;
        }
        Ok(())
    }
}

impl Zeile {
    pub fn pruefe(&self) -> Pruefung {
        self.fassung.pruefe()?;
        self.vorher.iter().try_for_each(Fassung::pruefe)
    }
}

impl Loesungsblatt {
    /// An empty sheet with version 0, as [`schreiben`] takes a new one.
    pub fn neu(titel: &str, brett: Id, sprache: Sprache) -> Self {
        Loesungsblatt {
            id: Id::new(),
            typ: TYP.into(),
            schema: SCHEMA,
            titel: titel.into(),
            brett,
            sprache,
            fassung: 0,
            abschnitte: Vec::new(),
            datei: None,
            plan: None,
            notizen: Vec::new(),
            hinweise: Vec::new(),
            symbole: Vec::new(),
        }
    }

    pub fn zeile(&self, id: Id) -> Option<&Zeile> {
        self.abschnitte
            .iter()
            .flat_map(|a| &a.zeilen)
            .find(|z| z.id == id)
    }

    /// Derives a [`crate::cortex::MatheKontext`] from `basis`'s unit system and operators (if any)
    /// plus sheet symbols whose units parse as SI dimensions. All symbols come only from the
    /// sheet; unknown units are skipped so they never cause false errors.
    pub fn mathe_kontext(
        &self,
        basis: Option<&crate::cortex::MatheKontext>,
    ) -> Option<crate::cortex::MatheKontext> {
        use crate::cortex::{Dimension, MatheKontext, SymbolBedeutung};

        let mut ctx = basis.map(basis_kontext);
        for s in &self.symbole {
            let Some(einheit) = s
                .einheit
                .as_deref()
                .map(|e| e.trim().trim_matches('$').trim())
                .filter(|e| !e.is_empty())
            else {
                continue;
            };
            let Some(dim) = Dimension::aus_einheit(einheit) else {
                continue;
            };
            let Some(name) = normalisiere_symbol_name(&s.zeichen) else {
                continue;
            };
            let ziel = ctx.get_or_insert_with(MatheKontext::default);
            ziel.symbole.insert(
                name,
                SymbolBedeutung::groesse(s.bedeutung.clone(), einheit, dim),
            );
        }
        ctx
    }

    /// Every rule of the format on its own, without the vault.
    pub fn pruefe(&self) -> Pruefung {
        if self.typ != TYP {
            return Err(format!("`typ` ist `{TYP}`, nicht `{}`.", self.typ));
        }
        if self.schema != SCHEMA {
            return Err(format!("`schema` ist {SCHEMA}, nicht {}.", self.schema));
        }
        eine_zeile("titel", &self.titel, MAX_TITEL)?;
        if self.abschnitte.len() > MAX_ABSCHNITTE {
            return Err(format!(
                "Höchstens {MAX_ABSCHNITTE} Abschnitte, hier {}.",
                self.abschnitte.len()
            ));
        }
        let mut ids = HashSet::from([self.id]);
        let mut neu = |id: Id| match ids.insert(id) {
            true => Ok(()),
            false => Err(format!("Die ID {id} steht zweimal auf dem Blatt.")),
        };
        for a in &self.abschnitte {
            neu(a.id)?;
            match (a.art, &a.titel) {
                (AbschnittArt::Schritt, Some(t)) => eine_zeile("titel", t, MAX_TITEL)?,
                (AbschnittArt::Schritt, None) => {
                    return Err(format!("Der Schritt {} braucht einen `titel`.", a.id))
                }
                (_, Some(_)) => {
                    return Err(format!(
                        "Abschnitt {}: nur ein `schritt` hat einen `titel`, die Überschrift von Given und Wanted setzt die App.",
                        a.id
                    ))
                }
                (_, None) => {}
            }
            if let Some(n) = &a.aufgabe {
                eine_zeile("aufgabe", n, MAX_NR)?;
            }
            match (&a.aufgabe, &a.teil) {
                (None, Some(_)) => {
                    return Err(format!(
                        "Abschnitt {}: `teil` steht nur mit `aufgabe`.",
                        a.id
                    ))
                }
                (_, Some(t)) => eine_zeile("teil", t, MAX_NR)?,
                _ => {}
            }
            if a.zeilen.len() > MAX_ZEILEN {
                return Err(format!(
                    "Abschnitt {}: höchstens {MAX_ZEILEN} Zeilen.",
                    a.id
                ));
            }
            for z in &a.zeilen {
                neu(z.id)?;
                z.pruefe().map_err(|e| format!("Zeile {}: {e}", z.id))?;
                if z.verdeckt && z.schicht.is_none() {
                    return Err(format!(
                        "Zeile {}: eine verdeckte Zeile braucht ihre `schicht`.",
                        z.id
                    ));
                }
            }
        }
        for (liste, name) in [(&self.notizen, "notizen"), (&self.hinweise, "hinweise")] {
            if liste.len() > MAX_LISTE {
                return Err(format!("Höchstens {MAX_LISTE} `{name}`."));
            }
            for n in liste {
                neu(n.id)?;
                laenge("text", &n.text, 1, MAX_NOTIZ)
                    .and_then(|_| formel_befehle("text", &n.text, false))
                    .and_then(|_| self.pruefe_anker(&n.anker))
                    .map_err(|e| format!("`{name}` {}: {e}", n.id))?;
            }
        }
        if self.symbole.len() > MAX_SYMBOLE {
            return Err(format!("Höchstens {MAX_SYMBOLE} `symbole`."));
        }
        let mut zeichen = HashSet::new();
        for s in &self.symbole {
            formel("zeichen", &s.zeichen, MAX_ZEICHEN)?;
            if !zeichen.insert(s.zeichen.as_str()) {
                return Err(format!("Das Symbol {} steht zweimal.", s.zeichen));
            }
            eine_zeile("bedeutung", &s.bedeutung, MAX_TITEL)?;
            if let Some(e) = &s.einheit {
                eine_zeile("einheit", e, MAX_ZEICHEN)?;
            }
        }
        Ok(())
    }

    fn pruefe_anker(&self, a: &Anker) -> Pruefung {
        let z = self
            .zeile(a.zeile)
            .ok_or_else(|| format!("`anker.zeile` {} gibt es auf dem Blatt nicht.", a.zeile))?;
        if let Some(aus) = &a.ausschnitt {
            laenge("anker.ausschnitt", aus, 1, MAX_AUSSCHNITT)?;
            let gefunden = std::iter::once(&z.fassung)
                .chain(&z.vorher)
                .any(|v| v.inhalt.formeln().iter().any(|f| f.contains(aus.as_str())));
            if !gefunden {
                return Err(format!(
                    "`anker.ausschnitt` „{aus}“ steht in keiner Formel der Zeile {}.",
                    a.zeile
                ));
            }
        }
        Ok(())
    }
}

/// „Oben bleibt alles“: `neu` keeps every section and line of `alt` in its place; a line is
/// the same or replaced in its place with the old version appended to `vorher`; new lines only
/// at the end of the last section, new sections only at the end.
pub fn pruefe_aenderung(alt: &Loesungsblatt, neu: &Loesungsblatt) -> Pruefung {
    if (alt.id, alt.brett, alt.sprache) != (neu.id, neu.brett, neu.sprache) {
        return Err("`id`, `brett` und `sprache` eines Lösungsblatts ändern sich nie.".into());
    }
    if neu.abschnitte.len() < alt.abschnitte.len() {
        return Err("Ein Abschnitt fehlt. Oben bleibt alles, Neues kommt nur unten dazu.".into());
    }
    let letzter = alt.abschnitte.len().saturating_sub(1);
    for (i, (a, b)) in alt.abschnitte.iter().zip(&neu.abschnitte).enumerate() {
        let kopf = |x: &Abschnitt| {
            (
                x.id,
                x.art,
                x.aufgabe.clone(),
                x.teil.clone(),
                x.titel.clone(),
            )
        };
        if kopf(a) != kopf(b) {
            return Err(format!(
                "Abschnitt {} ist anders oder verschoben. Oben bleibt alles, Neues kommt nur unten dazu.",
                a.id
            ));
        }
        if b.zeilen.len() < a.zeilen.len() {
            return Err(format!("Im Abschnitt {} fehlt eine Zeile.", a.id));
        }
        if b.zeilen.len() > a.zeilen.len() && i != letzter {
            return Err(format!(
                "Neue Zeilen kommen nur ans Ende des letzten Abschnitts, nicht in {}.",
                a.id
            ));
        }
        for (x, y) in a.zeilen.iter().zip(&b.zeilen) {
            if x.id != y.id {
                return Err(format!(
                    "Die Zeile {} ist verschoben oder weg. Ersetzt wird an der Stelle, mit derselben ID.",
                    x.id
                ));
            }
            if x.schicht != y.schicht || (y.verdeckt && !x.verdeckt) {
                return Err(format!(
                    "Zeile {}: `schicht` bleibt, und eine aufgedeckte Zeile wird nie wieder verdeckt.",
                    x.id
                ));
            }
            let gleich = x.fassung == y.fassung && x.vorher == y.vorher;
            // More than one new earlier version only when lost versions come back from the log
            // (`kern::stand`): the old ones stay in front, the old current one stays current or
            // is among the new earlier ones.
            let n = x.vorher.len();
            let ersetzt = y.vorher.len() > n
                && y.vorher[..n] == x.vorher[..]
                && (y.fassung == x.fassung || y.vorher[n..].contains(&x.fassung));
            if !gleich && !ersetzt {
                return Err(format!(
                    "Zeile {}: eine ersetzte Zeile trägt ihre alte Fassung am Ende von `vorher`.",
                    x.id
                ));
            }
        }
    }
    Ok(())
}

fn ist_blatt_dateiname(name: &str, id: Id) -> bool {
    let anfang = format!("{id}-");
    let Some(mitte) = name
        .strip_prefix(&anfang)
        .and_then(|s| s.strip_suffix(".json"))
    else {
        return false;
    };
    !mitte.is_empty()
        && mitte
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

fn datei_von(ordner: &Path, id: Id) -> Result<Option<PathBuf>> {
    let eintraege = match std::fs::read_dir(ordner) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(io(ordner)(e)),
    };
    let mut treffer = Vec::new();
    for e in eintraege {
        let e = e.map_err(io(ordner))?;
        let p = e.path();
        let name = p.file_name().and_then(|n| n.to_str()).unwrap_or_default();
        if ist_blatt_dateiname(name, id) && e.file_type().map_err(io(&p))?.is_file() {
            treffer.push(p);
        }
    }
    treffer.sort();
    match treffer.len() {
        0 => Ok(None),
        1 => Ok(treffer.pop()),
        _ => {
            let namen = treffer
                .iter()
                .filter_map(|p| p.file_name().and_then(|n| n.to_str()))
                .collect::<Vec<_>>()
                .join(", ");
            Err(Error::Rejected(format!(
                "Für das Lösungsblatt {id} gibt es mehrere Dateien ({namen}). Erst eine davon aufräumen."
            )))
        }
    }
}

fn lies_datei(pfad: &Path) -> Result<Loesungsblatt> {
    let text = std::fs::read_to_string(pfad).map_err(io(pfad))?;
    Ok(serde_json::from_str(&text)?)
}

/// Whether a file of the sheet with this ID is there, readable or not (`lern pruefe` reports a
/// broken one by itself, a tile on it must not fail for that).
pub fn da(vault: &Vault, id: Id) -> Result<bool> {
    Ok(datei_von(&vault.path(ORDNER), id)?.is_some())
}

/// The sheet with this ID, `None` if there is none.
pub fn lesen(vault: &Vault, id: Id) -> Result<Option<Loesungsblatt>> {
    datei_von(&vault.path(ORDNER), id)?
        .map(|p| lies_datei(&p))
        .transpose()
}

/// Writes `blatt` atomically after every check. `fassung` is the version the writer read,
/// `None` for a new sheet; another writer in between is refused, not overwritten. Gives the
/// sheet as written, with its new `fassung`.
pub fn schreiben(
    vault: &Vault,
    mut blatt: Loesungsblatt,
    fassung: Option<u64>,
) -> Result<Loesungsblatt> {
    let _sperre = crate::bruecke::sperre_an(
        &vault
            .root()
            .join(crate::vault::LOCAL_DIR)
            .join("loesungsblaetter.lock"),
        crate::bruecke::SPERRE_WARTEN,
    )?;
    let nein = |g: String| Error::Rejected(format!("Lösungsblatt abgelehnt: {g}"));
    let ordner = vault.path(ORDNER);
    let alt_pfad = datei_von(&ordner, blatt.id)?;
    let alt = alt_pfad.as_deref().map(lies_datei).transpose()?;
    match (&alt, fassung) {
        (None, None) => blatt.fassung = 1,
        (Some(a), Some(f)) if a.fassung == f => {
            pruefe_aenderung(a, &blatt).map_err(nein)?;
            blatt.fassung = f + 1;
        }
        (Some(a), Some(f)) => {
            return Err(nein(format!(
                "Es hat inzwischen jemand anders geschrieben (Fassung {}, gelesen {f}). Neu lesen und noch einmal.",
                a.fassung
            )))
        }
        (Some(_), None) => return Err(nein("Das Blatt gibt es schon, `fassung` fehlt.".into())),
        (None, Some(_)) => return Err(nein("Das Blatt gibt es nicht.".into())),
    }
    blatt.pruefe().map_err(nein)?;
    // The file name follows the title; a renamed sheet moves to its new name.
    let pfad = ordner.join(format!(
        "{}-{}.json",
        blatt.id,
        crate::slug::slug(&blatt.titel)
    ));
    std::fs::create_dir_all(&ordner).map_err(io(&ordner))?;
    let wert = serde_json::to_value(&blatt)?;
    if let Some(alt) = alt_pfad.as_deref().filter(|a| *a != pfad) {
        crate::atomic::rename(alt, &pfad)?;
        if let Err(e) = crate::atomic::write_json(&pfad, &wert) {
            let _ = crate::atomic::rename(&pfad, alt);
            return Err(e);
        }
    } else {
        crate::atomic::write_json(&pfad, &wert)?;
    }
    Ok(blatt)
}

/// For `lern pruefe`: every file under `loesungsblaetter/` and what is wrong with each.
pub fn pruefe(vault: &Vault) -> Result<(Vec<PathBuf>, Befunde)> {
    let ordner = vault.path(ORDNER);
    let mut dateien = Vec::new();
    let mut befunde = Vec::new();
    let mut ids = HashSet::new();
    let eintraege = match std::fs::read_dir(&ordner) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok((dateien, befunde)),
        Err(e) => return Err(io(&ordner)(e)),
    };
    for e in eintraege {
        let p = e.map_err(io(&ordner))?.path();
        let name = p.file_name().and_then(|n| n.to_str()).unwrap_or_default();
        if name.starts_with('.') {
            continue;
        }
        dateien.push(p.clone());
        let fehler = |t: String| (p.clone(), Befund::fehler(None, t));
        if !name.ends_with(".json") {
            befunde.push(fehler(
                "Gehört nicht hierher: nur Lösungsblätter `<id>-<slug>.json`.".into(),
            ));
            continue;
        }
        let blatt = match lies_datei(&p) {
            Ok(b) => b,
            Err(e) => {
                befunde.push(fehler(format!("Kein lesbares Lösungsblatt: {e}")));
                continue;
            }
        };
        if !ids.insert(blatt.id) {
            befunde.push(fehler(format!(
                "Die `id` {} hat noch eine andere Datei; je Lösungsblatt eine.",
                blatt.id
            )));
        }
        if name.get(..26) != Some(blatt.id.to_string().as_str()) {
            befunde.push(fehler(format!(
                "Der Dateiname beginnt nicht mit der `id` {}.",
                blatt.id
            )));
        }
        if blatt.fassung == 0 {
            befunde.push(fehler("`fassung` zählt ab 1.".into()));
        }
        if let Err(g) = blatt.pruefe() {
            befunde.push(fehler(g));
        }
        if crate::bretter::finde(vault, &blatt.brett.to_string()).is_err() {
            befunde.push((
                p.clone(),
                Befund::warnung(
                    None,
                    format!("Das Whiteboard {} gibt es nicht.", blatt.brett),
                ),
            ));
        }
    }
    dateien.sort();
    Ok((dateien, befunde))
}

/// Marks the lines of the last `letzte` `Schritt` sections of one `(aufgabe, teil)` group as
/// covered (`None` = all step sections in that group covered, `Some(0)` = none covered), for
/// backward fading of a prepared sheet before writing. Other tasks/parts and lines without a
/// `schicht` stay untouched so [`Loesungsblatt::pruefe`] stays valid.
pub fn verdecke_letzte_schritte(
    abschnitte: &mut [Abschnitt],
    aufgabe: Option<&str>,
    teil: Option<&str>,
    letzte: Option<usize>,
) {
    let schritte: Vec<usize> = abschnitte
        .iter()
        .enumerate()
        .filter(|(_, a)| {
            a.art == AbschnittArt::Schritt
                && a.aufgabe.as_deref() == aufgabe
                && a.teil.as_deref() == teil
        })
        .map(|(i, _)| i)
        .collect();
    let ab = match letzte {
        None => 0,
        Some(n) => schritte.len().saturating_sub(n),
    };
    for (pos, idx) in schritte.into_iter().enumerate() {
        let verdeckt = pos >= ab;
        for z in &mut abschnitte[idx].zeilen {
            z.verdeckt = verdeckt && z.schicht.is_some();
        }
    }
}

/// Keeps only unit system and operators from a Cortex context so preset quantities and constants
/// (e.g. `x`, `a`, `p`, `c`, `g`) never clash with unknowns on sheet formulas.
pub(crate) fn basis_kontext(basis: &crate::cortex::MatheKontext) -> crate::cortex::MatheKontext {
    crate::cortex::MatheKontext {
        einheitensystem: basis.einheitensystem,
        symbole: Default::default(),
        operatoren: basis.operatoren.clone(),
        notations_delta: basis.notations_delta.clone(),
    }
}

fn normalisiere_symbol_name(roh: &str) -> Option<String> {
    let geglaettet = crate::schrittpruefung::glatte_indizes(roh.trim().trim_matches('$').trim());
    let name = if let Some(cmd) = geglaettet.strip_prefix('\\') {
        match cmd {
            "varepsilon" => "epsilon".to_string(),
            "varphi" => "phi".to_string(),
            _ => cmd.to_string(),
        }
    } else if geglaettet.chars().count() == 1 {
        let ch = geglaettet.chars().next()?;
        crate::schrittpruefung::griechisch_zu_name(ch)
            .map(str::to_string)
            .unwrap_or(geglaettet)
    } else {
        geglaettet
    };
    let mut chars = name.chars();
    let ok = chars.next().is_some_and(|c| c.is_ascii_alphabetic())
        && chars.all(|c| c.is_ascii_alphanumeric() || c == '_');
    ok.then_some(name)
}

pub mod kern;

/// Saves the sheet as a PDF (0.8.21, A1b) beside its exercise sheet in the Datei-Vault, as
/// `<titel> Lösung.pdf`, never over a file. `seiten` are the A4 pages as JPEG, laid out by the app
/// like the tile (formulas, colours, his notes); `blatt` is the sheet beside the board when the
/// solution sheet names none. Gives the path relative to the Datei-Vault.
pub fn als_pdf_speichern(
    vault: &Vault,
    id: Id,
    seiten: &[Vec<u8>],
    blatt: Option<Id>,
) -> Result<String> {
    let b = lesen(vault, id)?
        .ok_or_else(|| Error::Rejected(format!("Ein Lösungsblatt {id} gibt es nicht.")))?;
    let neben = b.datei.or(blatt).ok_or_else(|| {
        Error::Rejected(
            "Öffne zuerst das Übungsblatt daneben: dort wird das PDF gespeichert.".into(),
        )
    })?;
    let pdf = crate::bretter::abschluss::aus_jpeg_seiten(seiten)?;
    crate::bretter::abschluss::neben_blatt(vault, neben, Some(&b.titel), "pdf", &pdf)
}

#[cfg(test)]
mod tests;
