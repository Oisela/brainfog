//! Groundwork of the tutor ("Live-Tutor nur für Kleinigkeiten", `docs/PLAN.md`
//! §12) without any network: versioned prompt files, the expense log
//! `ausgaben/`, the hard budget and the hint gate through the lesson session.
//!
//! The transport lives in the crate `lern-ki-http`, so this module stays
//! testable offline and runs on Android. Prices are never stored; they are
//! computed from the token counts in the log whenever they are read.

use std::collections::BTreeMap;
use std::path::PathBuf;

use chrono::{DateTime, Datelike, Days, FixedOffset, Local, Months, NaiveDate};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::ablauf::{AblaufFehler, Ansicht, Bewerter, Senke, Sitzung, Tor, WettStand};
use crate::atomic::write_json;
use crate::error::io;
use crate::lektion::Stufe;
use crate::log::{self, Event};
use crate::{frontmatter, Id, Vault, SCHEMA_VERSION};

mod katalog;
mod zuschnitt;

pub use katalog::{applet_anbieten, applet_katalog, werkzeuge_mit, AppletEintrag, AppletSperre};
pub use zuschnitt::{satzenden, Zuschnitt, MAX_SAETZE};

/// Bundled default prompt; a vault file `prompts/tutor/<name>.md` overrides it.
pub const STANDARD_PROMPT: &str = include_str!("ki/tutor.md");
pub const STANDARD_NAME: &str = "kleinigkeiten";
pub const STANDARD_BUDGET_USD: f64 = 10.0;
pub const WERKZEUG_HINWEIS: &str = "hinweis_anfordern";
pub const WERKZEUG_APPLET: &str = "zeige_applet";
pub const ORDNER_AUSGABEN: &str = "ausgaben";
pub const DATEI_EINSTELLUNGEN: &str = "ki.json";

/// Wording is German because the tutor panel shows these messages as they are.
#[derive(Debug, thiserror::Error)]
pub enum KiFehler {
    #[error(
        "Das KI-Budget reicht nicht: {ausgegeben:.2} $ von {budget:.2} $ sind ausgegeben. \
         Die Lektion läuft ohne Tutor weiter."
    )]
    Budget {
        ausgegeben: f64,
        budget: f64,
        /// Worst-case cost of the call that was refused.
        noetig: f64,
    },
    #[error(
        "Die Grenze dieser Verbindung reicht nicht: {ausgegeben:.2} $ von {budget:.2} $ sind \
         ausgegeben. Du kannst sie unter Einstellungen › Verbindungen erhöhen."
    )]
    BudgetVerbindung {
        ausgegeben: f64,
        budget: f64,
        noetig: f64,
    },
    #[error(
        "Die Monatsgrenze für {anbieter} ist erreicht: {ausgegeben:.2} $ von {grenze:.2} $ sind \
         ausgegeben. Du kannst sie unter Einstellungen › Sprache erhöhen."
    )]
    StimmeGrenze {
        anbieter: String,
        ausgegeben: f64,
        grenze: f64,
    },
    #[error("Ungültiger Prompt-Name {0:?}: erlaubt sind a-z, 0-9 und -.")]
    PromptName(String),
    #[error("Prompt {datei}: {meldung}")]
    Prompt { datei: String, meldung: String },
    #[error("ki.json: {0}")]
    Einstellungen(String),
    #[error("{0}")]
    Hinweis(String),
    #[error("Kein Gerätename gesetzt. Setze ihn mit `lern geraet <name>`.")]
    KeinGeraet,
    #[error(transparent)]
    Ablauf(#[from] AblaufFehler),
    #[error(transparent)]
    Kern(#[from] crate::Error),
}

pub type Result<T> = std::result::Result<T, KiFehler>;

impl KiFehler {
    pub fn code(&self) -> &'static str {
        match self {
            KiFehler::Budget { .. } => "KI_BUDGET",
            KiFehler::BudgetVerbindung { .. } => "KI_BUDGET_VERBINDUNG",
            KiFehler::StimmeGrenze { .. } => "KI_STIMME_GRENZE",
            KiFehler::PromptName(_) => "KI_PROMPT_NAME",
            KiFehler::Prompt { .. } => "KI_PROMPT",
            KiFehler::Einstellungen(_) => "KI_EINSTELLUNGEN",
            KiFehler::Hinweis(_) => "KI_HINWEIS",
            KiFehler::KeinGeraet => "KI_KEIN_GERAET",
            KiFehler::Ablauf(e) => e.code(),
            KiFehler::Kern(e) => e.code(),
        }
    }

    pub fn meldung(&self, sprache: &str) -> String {
        match self {
            KiFehler::Ablauf(e) => return e.meldung(sprache),
            KiFehler::Kern(e) => return e.meldung(sprache),
            _ => {}
        }
        if !crate::error::ist_englisch(sprache) {
            return match self {
                KiFehler::StimmeGrenze {
                    anbieter,
                    ausgegeben,
                    grenze,
                } => format!(
                    "Die Monatsgrenze für {anbieter} ist erreicht: {ausgegeben:.2} $ von {grenze:.2} $ sind \
                     ausgegeben. Du kannst sie unter Einstellungen › Tutor & Stimme erhöhen."
                ),
                _ => self.to_string(),
            };
        }
        match self {
            KiFehler::Budget {
                ausgegeben, budget, ..
            } => format!(
                "AI budget exceeded: ${ausgegeben:.2} of ${budget:.2} spent. \
                 The lesson continues without the tutor."
            ),
            KiFehler::BudgetVerbindung {
                ausgegeben, budget, ..
            } => format!(
                "Connection limit reached: ${ausgegeben:.2} of ${budget:.2} spent. \
                 You can raise it in Settings › Connections."
            ),
            KiFehler::StimmeGrenze {
                anbieter,
                ausgegeben,
                grenze,
            } => format!(
                "Monthly limit for {anbieter} reached: ${ausgegeben:.2} of ${grenze:.2} spent. \
                 You can raise it in Settings › Tutor & Voice."
            ),
            KiFehler::PromptName(name) => {
                format!("Invalid prompt name {name:?}: only a-z, 0-9, and - are allowed.")
            }
            KiFehler::Prompt { datei, meldung } => format!("Prompt {datei}: {meldung}"),
            KiFehler::Einstellungen(m) => format!("ki.json: {m}"),
            KiFehler::Hinweis(m) => m.clone(),
            KiFehler::KeinGeraet => "No device name set. Set it with `lern geraet <name>`.".into(),
            KiFehler::Ablauf(_) | KiFehler::Kern(_) => unreachable!(),
        }
    }
}

// ---------------------------------------------------------------------------
// Prompts

#[derive(Debug, Clone, PartialEq)]
pub struct Prompt {
    pub id: Id,
    pub titel: String,
    pub version: u32,
    /// The system prompt.
    pub text: String,
    /// `None` for the bundled default.
    pub datei: Option<PathBuf>,
}

fn prompt_fehler(datei: &str, meldung: &str) -> KiFehler {
    KiFehler::Prompt {
        datei: datei.to_string(),
        meldung: meldung.to_string(),
    }
}

/// Parses a prompt file (`typ: prompt`, see `docs/FORMAT.md`).
pub fn prompt_aus_text(text: &str, datei: Option<PathBuf>) -> Result<Prompt> {
    let name = datei
        .as_ref()
        .map_or("(Standard)".to_string(), |p| p.display().to_string());
    let doc = frontmatter::parse(text).map_err(|m| prompt_fehler(&name, &m))?;
    if doc.get_str("typ") != Some("prompt") {
        return Err(prompt_fehler(&name, "typ muss `prompt` sein."));
    }
    let schema = doc.meta.get("schema").and_then(serde_yaml::Value::as_u64);
    if !schema.is_some_and(|s| s >= 1 && s <= u64::from(SCHEMA_VERSION)) {
        return Err(prompt_fehler(&name, "schema fehlt oder ist zu neu."));
    }
    let id = doc
        .id()
        .ok_or_else(|| prompt_fehler(&name, "id fehlt oder ist keine ULID."))?;
    let titel = doc
        .get_str("titel")
        .ok_or_else(|| prompt_fehler(&name, "titel fehlt."))?
        .to_string();
    let version = doc
        .meta
        .get("version")
        .and_then(serde_yaml::Value::as_u64)
        .and_then(|v| u32::try_from(v).ok())
        .filter(|&v| v >= 1)
        .ok_or_else(|| prompt_fehler(&name, "version muss eine Ganzzahl ab 1 sein."))?;
    let text = doc.body.trim().to_string();
    if text.is_empty() {
        return Err(prompt_fehler(&name, "Der Prompt-Text ist leer."));
    }
    Ok(Prompt {
        id,
        titel,
        version,
        text,
        datei,
    })
}

pub fn standard_prompt() -> Prompt {
    prompt_aus_text(STANDARD_PROMPT, None).expect("bundled prompt is valid")
}

/// `prompts/tutor/<name>.md` from the vault, or the bundled default if the
/// vault has none. A broken vault file is an error, not a silent fallback, so
/// an edit by hand never goes unnoticed.
pub fn lade_prompt(vault: &Vault, name: &str) -> Result<Prompt> {
    lade_prompt_mit(vault, name, STANDARD_PROMPT)
}

/// Like [`lade_prompt`] with another bundled default, for the prompts of the
/// guided sessions.
pub fn lade_prompt_mit(vault: &Vault, name: &str, standard: &str) -> Result<Prompt> {
    let gueltig = !name.is_empty()
        && name.len() <= 60
        && name
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
    if !gueltig {
        return Err(KiFehler::PromptName(name.to_string()));
    }
    let pfad = vault
        .path("prompts")
        .join("tutor")
        .join(format!("{name}.md"));
    match std::fs::read_to_string(&pfad) {
        Ok(text) => prompt_aus_text(&text, Some(pfad)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => prompt_aus_text(standard, None),
        Err(e) => Err(io(&pfad)(e).into()),
    }
}

// ---------------------------------------------------------------------------
// Prices and usage

/// Dollars per million tokens.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Preis {
    pub ein: f64,
    pub aus: f64,
}

const PREISE: &[(&str, Preis)] = &[
    (
        "claude-haiku-5-5",
        Preis {
            ein: 0.10,
            aus: 0.50,
        },
    ),
    (
        "claude-sonnet-5-5",
        Preis {
            ein: 2.0,
            aus: 10.0,
        },
    ),
    (
        "claude-opus-5-5",
        Preis {
            ein: 4.0,
            aus: 20.0,
        },
    ),
    (
        "claude-fable-5-2",
        Preis {
            ein: 8.0,
            aus: 40.0,
        },
    ),
    (
        "gpt-6.2-astra",
        Preis {
            ein: 8.0,
            aus: 40.0,
        },
    ),
    (
        "gpt-6.2-sol",
        Preis {
            ein: 2.0,
            aus: 10.0,
        },
    ),
    (
        "gpt-6-astra",
        Preis {
            ein: 10.0,
            aus: 50.0,
        },
    ),
    (
        "gpt-6.1-sol",
        Preis {
            ein: 2.0,
            aus: 10.0,
        },
    ),
    ("gpt-6.1-terra", Preis { ein: 1.0, aus: 5.0 }),
    (
        "gpt-6-luna",
        Preis {
            ein: 0.10,
            aus: 0.50,
        },
    ),
    (
        "gemini-4-neon",
        Preis {
            ein: 3.0,
            aus: 15.0,
        },
    ),
    (
        "gemini-4-argon",
        Preis {
            ein: 4.0,
            aus: 20.0,
        },
    ),
    (
        "gemini-4-carbon",
        Preis {
            ein: 4.0,
            aus: 20.0,
        },
    ),
    (
        "gemini-helium",
        Preis {
            ein: 1.50,
            aus: 7.50,
        },
    ),
    (
        "gemini-3.8-flash",
        Preis {
            ein: 1.50,
            aus: 7.50,
        },
    ),
    (
        "gemini-3.5-flash-lite",
        Preis {
            ein: 0.30,
            aus: 2.50,
        },
    ),
    (
        "gemini-decision-2",
        Preis {
            ein: 0.10,
            aus: 0.0,
        },
    ),
    (
        "google/gemini-decision-2",
        Preis {
            ein: 0.10,
            aus: 0.0,
        },
    ),
    (
        "gemini-decision-1",
        Preis {
            ein: 0.10,
            aus: 0.0,
        },
    ),
];

/// Models whose cache-read price per million tokens differs from the default 10 % of input.
const CACHE_LESEN_PREISE: &[(&str, f64)] = &[("gemini-helium", 0.075)];

/// Known context window sizes in tokens.
const KONTEXT_TOKENS: &[(&str, u64)] = &[("gemini-helium", 1_000_000)];

fn modell_passt(modell: &str, name: &str) -> bool {
    modell == name
        || modell
            .strip_prefix(name)
            .is_some_and(|rest| rest.starts_with('-'))
}

/// Price of a model. Dated variants (`claude-haiku-5-5-2026…`) share the
/// price; an unknown model is charged like the dearest model in the table,
/// so the budget errs on the safe side.
pub fn preis(modell: &str) -> Preis {
    PREISE
        .iter()
        .find(|(name, _)| modell_passt(modell, name))
        .map_or_else(
            || {
                PREISE
                    .iter()
                    .fold(Preis { ein: 0.0, aus: 0.0 }, |m, (_, p)| Preis {
                        ein: m.ein.max(p.ein),
                        aus: m.aus.max(p.aus),
                    })
            },
            |(_, p)| *p,
        )
}

/// Cache-read price in dollars per million tokens (defaults to 10 % of the input price).
pub fn cache_lesen_preis(modell: &str) -> f64 {
    CACHE_LESEN_PREISE
        .iter()
        .find(|(name, _)| modell_passt(modell, name))
        .map_or_else(|| preis(modell).ein * 0.1, |(_, p)| *p)
}

/// Context window size in tokens, if known for `modell`.
pub fn kontext_tokens(modell: &str) -> Option<u64> {
    KONTEXT_TOKENS
        .iter()
        .find(|(name, _)| modell_passt(modell, name))
        .map(|(_, tokens)| *tokens)
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Verbrauch {
    pub tokens_ein: u64,
    pub tokens_aus: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tokens_cache_lesen: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tokens_cache_schreiben: Option<u64>,
    /// Thinking/reasoning tokens reported separately by the provider (included in `tokens_aus`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tokens_denken: Option<u64>,
}

impl Verbrauch {
    /// Cache reads cost `cache_lesen_preis` (default 10 % of the input price), cache writes 125 %.
    pub fn kosten_usd(&self, modell: &str) -> f64 {
        let p = preis(modell);
        let ein = self.tokens_ein as f64 * p.ein
            + self.tokens_cache_lesen.unwrap_or(0) as f64 * cache_lesen_preis(modell)
            + self.tokens_cache_schreiben.unwrap_or(0) as f64 * p.ein * 1.25;
        (ein + self.tokens_aus as f64 * p.aus) / 1_000_000.0
    }
}

/// One paid call, as logged in `ausgaben/` (`art: "ki"`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Aufruf {
    pub zweck: String,
    pub modell: String,
    pub prompt_version: u32,
    #[serde(flatten)]
    pub verbrauch: Verbrauch,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sitzung: Option<Id>,
    /// `id` of the connection the call ran on (`verbindungen.json`); missing in old lines.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub verbindung: Option<String>,
}

impl Aufruf {
    pub fn kosten_usd(&self) -> f64 {
        self.verbrauch.kosten_usd(&self.modell)
    }
}

/// Closes the reservation `id` with the real usage (`zustand: "fertig"`).
pub fn schreibe_ausgabe(vault: &Vault, id: Id, aufruf: &Aufruf) -> Result<PathBuf> {
    let geraet = geraet(vault)?;
    let Value::Object(mut e) = serde_json::to_value(aufruf).map_err(crate::Error::from)? else {
        unreachable!("a struct serializes to an object");
    };
    e.insert("art".into(), "ki".into());
    e.insert("aufruf".into(), id.to_string().into());
    e.insert("zustand".into(), "fertig".into());
    Ok(log::append(&vault.path(ORDNER_AUSGABEN), &geraet, e)?)
}

/// The hard lock and the reservation in one: checks the budget and, if the
/// worst case fits, logs it as `zustand: "offen"` before anything is sent. A
/// call that never gets closed (crash, lost connection) thus always counts
/// with its worst case. One cut off on purpose closes with what streamed
/// (`lern_ki_http::bezahlt`).
#[allow(clippy::too_many_arguments)]
pub fn reserviere(
    vault: &Vault,
    zweck: &str,
    modell: &str,
    prompt_version: u32,
    tokens_ein_geschaetzt: u64,
    max_tokens: u64,
    sitzung: Option<Id>,
    verbindung: Option<&str>,
) -> Result<Id> {
    let geraet = geraet(vault)?;
    pruefe_budget(vault, modell, tokens_ein_geschaetzt, max_tokens, verbindung)?;
    let id = Id::new();
    let mut e = Event::new();
    e.insert("art".into(), "ki".into());
    e.insert("aufruf".into(), id.to_string().into());
    e.insert("zustand".into(), "offen".into());
    e.insert("zweck".into(), zweck.into());
    e.insert("modell".into(), modell.into());
    e.insert("prompt_version".into(), prompt_version.into());
    e.insert(
        "tokens_ein".into(),
        (tokens_ein_geschaetzt + RAHMEN_TOKENS).into(),
    );
    e.insert("tokens_aus".into(), max_tokens.into());
    if let Some(s) = sitzung {
        e.insert("sitzung".into(), s.to_string().into());
    }
    if let Some(v) = verbindung {
        e.insert("verbindung".into(), v.into());
    }
    log::append(&vault.path(ORDNER_AUSGABEN), &geraet, e)?;
    Ok(id)
}

/// Device name, required before a paid call so its cost can always be logged.
pub fn geraet(vault: &Vault) -> Result<String> {
    vault.device()?.ok_or(KiFehler::KeinGeraet)
}

/// Cost of one logged event, read leniently: a missing model counts as the
/// most expensive one and missing counts as zero, so one odd line never makes
/// the whole budget unreadable.
pub(crate) fn kosten_aus_ereignis(e: &Event) -> f64 {
    let zahl = |k: &str| e.get(k).and_then(Value::as_u64);
    let verbrauch = Verbrauch {
        tokens_ein: zahl("tokens_ein").unwrap_or(0),
        tokens_aus: zahl("tokens_aus").unwrap_or(0),
        tokens_cache_lesen: zahl("tokens_cache_lesen"),
        tokens_cache_schreiben: zahl("tokens_cache_schreiben"),
        tokens_denken: zahl("tokens_denken"),
    };
    verbrauch.kosten_usd(e.get("modell").and_then(Value::as_str).unwrap_or(""))
}

/// Charged for a line of `ausgaben/` that cannot be read, so a torn or
/// garbled line never makes money disappear.
pub const UNLESBAR_USD: f64 = 0.05;

/// Sum of all `ausgaben/` logs of all devices, in dollars. Per `aufruf` the
/// closing event counts, otherwise the reservation; events without `aufruf`
/// count on their own.
pub fn ausgegeben_usd(vault: &Vault) -> Result<f64> {
    Ok(ausgegeben_ab(vault, None)?.0)
}

/// Sum of all `ausgaben/` logs from local day `ab` (inclusive), in dollars.
pub fn ausgegeben_seit_usd(vault: &Vault, ab: NaiveDate) -> Result<f64> {
    Ok(ausgegeben_ab(vault, Some(ab))?.0)
}

/// Like [`ausgegeben_usd`], but only events from the local day `ab` on. The day of an event is
/// taken in its own offset, as in `lernzeit`, so a call at 00:30 in Vienna on the 1st belongs
/// to the new month. Events without a readable `t` always count, so money never disappears.
// shortcut: unreadable lines always count (they have no time); read the month from the file
// name if one old torn line ever matters.
/// Second: the same per connection; lines without `verbindung` (all before 12. 11., and unreadable
/// ones) count only to the total.
fn ausgegeben_ab(vault: &Vault, ab: Option<NaiveDate>) -> Result<(f64, BTreeMap<String, f64>)> {
    let gelesen = log::read_shared(&vault.path(ORDNER_AUSGABEN))?;
    let unlesbar = gelesen.skipped.len() as f64 * UNLESBAR_USD;
    let ereignisse: Vec<&Event> = gelesen
        .events
        .iter()
        .filter(|e| im_zeitraum(e, ab))
        .collect();
    let mut je: BTreeMap<String, Vec<&Event>> = BTreeMap::new();
    for e in &ereignisse {
        if let Some(v) = e.get("verbindung").and_then(Value::as_str) {
            je.entry(v.to_string()).or_default().push(e);
        }
    }
    let je = je
        .into_iter()
        .map(|(v, liste)| (v, kosten_summe(liste.into_iter())))
        .collect();
    Ok((unlesbar + kosten_summe(ereignisse.into_iter()), je))
}

/// Whether `e` falls on the local day `ab` or later; without a readable `t` it always does.
fn im_zeitraum(e: &Event, ab: Option<NaiveDate>) -> bool {
    let tag = e
        .get("t")
        .and_then(Value::as_str)
        .and_then(|t| DateTime::parse_from_rfc3339(t).ok())
        .map(|t| t.date_naive());
    ab.zip(tag).is_none_or(|(ab, tag)| tag >= ab)
}

/// Cost per session, read like [`ausgegeben_usd`]; calls without a session
/// (the panel outside a lesson) are left out.
pub fn kosten_je_sitzung(vault: &Vault) -> Result<BTreeMap<String, f64>> {
    let gelesen = log::read_shared(&vault.path(ORDNER_AUSGABEN))?;
    let mut je: BTreeMap<String, Vec<&Event>> = BTreeMap::new();
    for e in &gelesen.events {
        if let Some(s) = e.get("sitzung").and_then(Value::as_str) {
            je.entry(s.to_string()).or_default().push(e);
        }
    }
    Ok(je
        .into_iter()
        .map(|(s, liste)| (s, kosten_summe(liste.into_iter())))
        .collect())
}

fn kosten_summe<'a>(ereignisse: impl Iterator<Item = &'a Event>) -> f64 {
    // Per call: (reserved worst case, closing cost if closed).
    let mut pro_aufruf: BTreeMap<String, (f64, Option<f64>)> = BTreeMap::new();
    let mut summe = 0.0;
    for e in ereignisse {
        if e.get("art").and_then(Value::as_str) != Some("ki") {
            continue;
        }
        let kosten = kosten_aus_ereignis(e);
        let Some(id) = e.get("aufruf").and_then(Value::as_str) else {
            summe += kosten;
            continue;
        };
        let eintrag = pro_aufruf.entry(id.to_string()).or_insert((0.0, None));
        if e.get("zustand").and_then(Value::as_str) == Some("fertig") {
            eintrag.1 = Some(kosten);
        } else {
            eintrag.0 = eintrag.0.max(kosten);
        }
    }
    let aufrufe: f64 = pro_aufruf
        .values()
        .map(|(offen, fertig)| fertig.unwrap_or(*offen))
        .sum();
    summe + aufrufe
}

// ---------------------------------------------------------------------------
// Budget

/// The period the budget applies to; it starts over at the beginning of each one.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "BudgetZeitraum.ts", rename = "BudgetZeitraum")
)]
pub enum Zeitraum {
    /// ISO week, Monday to Sunday.
    Woche,
    /// Calendar month, from the 1st.
    Monat,
}

impl Zeitraum {
    /// First day of the period that contains `tag`, with the default start (Monday, the 1st).
    pub fn beginn(self, tag: NaiveDate) -> NaiveDate {
        self.beginn_ab(tag, 1)
    }

    /// First day of the period that contains `tag` when it starts on `start`: a week on weekday
    /// 1 (Monday) to 7 (Sunday), a month on day 1 to 28 (never later, so every month has it).
    /// Values outside are pulled in, so a hand-edited `ki.json` cannot break the budget.
    pub fn beginn_ab(self, tag: NaiveDate, start: u32) -> NaiveDate {
        match self {
            Zeitraum::Woche => {
                let start = start.clamp(1, 7);
                let zurueck = (tag.weekday().number_from_monday() + 7 - start) % 7;
                tag - Days::new(u64::from(zurueck))
            }
            Zeitraum::Monat => {
                let start = start.clamp(1, 28);
                let erster = tag.with_day(1).expect("every month has a first");
                let monat = if tag.day() >= start {
                    erster
                } else {
                    erster - Months::new(1)
                };
                monat.with_day(start).expect("start is at most 28")
            }
        }
    }

    /// The day the budget starts over after the period that contains `tag`.
    pub fn erneuert_am(self, tag: NaiveDate, start: u32) -> NaiveDate {
        let beginn = self.beginn_ab(tag, start);
        match self {
            Zeitraum::Woche => beginn + Days::new(7),
            Zeitraum::Monat => beginn + Months::new(1),
        }
    }
}

/// `ki.json` in the vault root. Unknown keys survive a rewrite.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Einstellungen {
    pub budget_usd: f64,
    /// `None` (key missing, as in every `ki.json` before 6. 11.): the budget covers the whole
    /// history, exactly as before, so an existing limit does not suddenly refill.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub zeitraum: Option<Zeitraum>,
    /// Where the period starts: weekday 1 (Monday) to 7 (Sunday) for a week, day 1 to 28 for a
    /// month. Missing (every `ki.json` before 5. 12.): Monday and the 1st, as before.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub zeitraum_start: Option<u32>,
    /// A limit of its own per connection `id`, in the same period, on top of `budget_usd`.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub budget_je_verbindung: BTreeMap<String, f64>,
    /// Monthly limit of ear and voice per provider ([`ANBIETER_ELEVENLABS`],
    /// [`ANBIETER_GEMINI_LIVE`]), apart from the brain's budget; missing means
    /// [`STANDARD_GRENZE_STIMME_USD`].
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub grenze_stimme: BTreeMap<String, f64>,
    /// How much the tutor talks (`crate::redemenge`); missing means its default.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub redemenge: Option<crate::redemenge::Redemenge>,
    /// Internet search fallback mode (`crate::web_suche`, #3554); missing means `aus`.
    #[serde(
        default,
        skip_serializing_if = "crate::web_suche::InternetFallback::ist_aus"
    )]
    pub internet_fallback: crate::web_suche::InternetFallback,
    /// Whether lesson/exercise preparation may also use internet fallback; missing means `false`.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub internet_vorbereitung: bool,
    #[serde(flatten)]
    pub rest: BTreeMap<String, Value>,
}

impl Default for Einstellungen {
    fn default() -> Self {
        Einstellungen {
            budget_usd: STANDARD_BUDGET_USD,
            zeitraum: None,
            zeitraum_start: None,
            budget_je_verbindung: BTreeMap::new(),
            grenze_stimme: BTreeMap::new(),
            redemenge: None,
            internet_fallback: crate::web_suche::InternetFallback::Aus,
            internet_vorbereitung: false,
            rest: BTreeMap::new(),
        }
    }
}

pub fn einstellungen(vault: &Vault) -> Result<Einstellungen> {
    let pfad = vault.root().join(DATEI_EINSTELLUNGEN);
    let text = match std::fs::read_to_string(&pfad) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Einstellungen::default()),
        Err(e) => return Err(io(&pfad)(e).into()),
    };
    let e: Einstellungen =
        serde_json::from_str(&text).map_err(|e| KiFehler::Einstellungen(e.to_string()))?;
    pruefe_betrag(e.budget_usd)?;
    for b in e
        .budget_je_verbindung
        .values()
        .chain(e.grenze_stimme.values())
    {
        pruefe_betrag(*b)?;
    }
    Ok(e)
}

fn pruefe_betrag(usd: f64) -> Result<()> {
    if !(usd.is_finite() && usd >= 0.0) {
        return Err(KiFehler::Einstellungen(
            "budget_usd muss eine Zahl ab 0 sein.".into(),
        ));
    }
    Ok(())
}

/// Cross-process write lock for `ki.json` read-modify-write setters.
pub(crate) fn sperre(vault: &Vault) -> Result<crate::bruecke::SchreibSperre> {
    let pfad = vault.root().join(crate::vault::LOCAL_DIR).join("ki.lock");
    Ok(crate::bruecke::sperre_an(
        &pfad,
        crate::bruecke::SPERRE_WARTEN,
    )?)
}

pub fn setze_budget(vault: &Vault, budget_usd: f64) -> Result<()> {
    pruefe_betrag(budget_usd)?;
    let _sperre = sperre(vault)?;
    let mut e = einstellungen(vault)?;
    e.budget_usd = budget_usd;
    schreibe_einstellungen(vault, &e)
}

/// `None` removes the limit of its own; the total still applies.
pub fn setze_budget_verbindung(vault: &Vault, id: &str, budget_usd: Option<f64>) -> Result<()> {
    let _sperre = sperre(vault)?;
    let mut e = einstellungen(vault)?;
    match budget_usd {
        Some(b) => {
            pruefe_betrag(b)?;
            e.budget_je_verbindung.insert(id.to_string(), b);
        }
        None => {
            e.budget_je_verbindung.remove(id);
        }
    }
    schreibe_einstellungen(vault, &e)
}

pub fn setze_zeitraum(vault: &Vault, zeitraum: Option<Zeitraum>) -> Result<()> {
    let _sperre = sperre(vault)?;
    let mut e = einstellungen(vault)?;
    if e.zeitraum != zeitraum {
        // A weekday means nothing for a month, so a new period starts at its default.
        e.zeitraum_start = None;
    }
    e.zeitraum = zeitraum;
    schreibe_einstellungen(vault, &e)
}

/// Sets where the current period starts; `None` is the default (Monday, the 1st). Needs a
/// period, and a value that fits it.
pub fn setze_zeitraum_start(vault: &Vault, start: Option<u32>) -> Result<()> {
    let _sperre = sperre(vault)?;
    let mut e = einstellungen(vault)?;
    if let Some(s) = start {
        let hoechst = match e.zeitraum {
            Some(Zeitraum::Woche) => 7,
            Some(Zeitraum::Monat) => 28,
            None => {
                return Err(KiFehler::Einstellungen(
                    "Der Beginn gehört zu einer Woche oder einem Monat.".into(),
                ))
            }
        };
        if !(1..=hoechst).contains(&s) {
            return Err(KiFehler::Einstellungen(format!(
                "Der Beginn liegt zwischen 1 und {hoechst}."
            )));
        }
    }
    e.zeitraum_start = start;
    schreibe_einstellungen(vault, &e)
}

pub(crate) fn schreibe_einstellungen(vault: &Vault, e: &Einstellungen) -> Result<()> {
    // Through a Value so the keys come out sorted (FORMAT.md rule 8).
    let wert = serde_json::to_value(e).map_err(crate::Error::from)?;
    Ok(write_json(&vault.root().join(DATEI_EINSTELLUNGEN), &wert)?)
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Budgetstand.ts"))]
pub struct Budgetstand {
    pub budget_usd: f64,
    /// Spent in the current period only (whole history without a period).
    pub ausgegeben_usd: f64,
    pub rest_usd: f64,
    pub zeitraum: Option<Zeitraum>,
    /// Where the period starts (weekday 1 to 7, or day of the month 1 to 28); 1 by default.
    pub zeitraum_start: u32,
    /// The day the budget starts over (`YYYY-MM-DD`); none without a period.
    pub erneuert_am: Option<String>,
    /// Limits of their own, per connection `id`.
    pub budget_je_verbindung: BTreeMap<String, f64>,
    /// Spent in the current period per connection `id`; only connections that spent anything.
    pub ausgegeben_je_verbindung: BTreeMap<String, f64>,
}

/// What is left in the current period, for the grey panel of the tutor.
pub fn budgetstand(vault: &Vault) -> Result<Budgetstand> {
    budgetstand_am(vault, Local::now().fixed_offset())
}

/// [`budgetstand`] for the period that contains `jetzt`.
pub fn budgetstand_am(vault: &Vault, jetzt: DateTime<FixedOffset>) -> Result<Budgetstand> {
    let e = einstellungen(vault)?;
    let start = e.zeitraum_start.unwrap_or(1);
    let heute = jetzt.date_naive();
    let ab = e.zeitraum.map(|z| z.beginn_ab(heute, start));
    let erneuert_am = e.zeitraum.map(|z| z.erneuert_am(heute, start).to_string());
    let (ausgegeben_usd, ausgegeben_je_verbindung) = ausgegeben_ab(vault, ab)?;
    Ok(Budgetstand {
        budget_usd: e.budget_usd,
        ausgegeben_usd,
        rest_usd: (e.budget_usd - ausgegeben_usd).max(0.0),
        zeitraum: e.zeitraum,
        zeitraum_start: start,
        erneuert_am,
        budget_je_verbindung: e.budget_je_verbindung,
        ausgegeben_je_verbindung,
    })
}

/// Compact API usage overview for the always-visible header indicator (FB3034).
/// Derived on read from `ausgaben/` and `ki.json`; nothing derived is stored.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "ApiVerbrauch.ts"))]
pub struct ApiVerbrauch {
    pub heute_usd: f64,
    pub monat_usd: f64,
    pub gesamt_usd: f64,
    pub budget: Budgetstand,
    /// Voice spending this calendar month (ElevenLabs + Gemini Live), apart from the brain budget.
    pub stimme_monat_usd: f64,
}

pub fn api_verbrauch(vault: &Vault) -> Result<ApiVerbrauch> {
    api_verbrauch_am(vault, Local::now().fixed_offset())
}

pub fn api_verbrauch_am(vault: &Vault, jetzt: DateTime<FixedOffset>) -> Result<ApiVerbrauch> {
    let heute = jetzt.date_naive();
    Ok(ApiVerbrauch {
        heute_usd: ausgegeben_seit_usd(vault, heute)?,
        monat_usd: ausgegeben_seit_usd(vault, Zeitraum::Monat.beginn(heute))?,
        gesamt_usd: ausgegeben_usd(vault)?,
        budget: budgetstand_am(vault, jetzt)?,
        stimme_monat_usd: stimme_stand_am(vault, ANBIETER_ELEVENLABS, jetzt)?.ausgegeben_usd
            + stimme_stand_am(vault, ANBIETER_GEMINI_LIVE, jetzt)?.ausgegeben_usd,
    })
}

/// Rough upper bound of the tokens of a text. Real tokenizers average three
/// to four bytes per token; two keeps the budget check on the safe side.
pub fn schaetze_tokens(text: &str) -> u64 {
    (text.len() as u64).div_ceil(2)
}

/// Fixed allowance for the framing the API adds (tool definitions, roles).
const RAHMEN_TOKENS: u64 = 1000;

/// Worst case of one call: the estimated input plus `max_tokens` of output.
pub fn hoechstkosten_usd(modell: &str, tokens_ein_geschaetzt: u64, max_tokens: u64) -> f64 {
    Verbrauch {
        tokens_ein: tokens_ein_geschaetzt + RAHMEN_TOKENS,
        tokens_aus: max_tokens,
        ..Verbrauch::default()
    }
    .kosten_usd(modell)
}

/// The hard lock: the call may only happen if spent + its worst case stays
/// within the budget. Must run before every single call. Check and
/// reservation are not atomic: two turns at the same time could both pass,
/// so the app runs tutor turns one after another (one panel, one turn). `verbindung`: the
/// connection's own limit applies too, if it has one.
pub fn pruefe_budget(
    vault: &Vault,
    modell: &str,
    tokens_ein_geschaetzt: u64,
    max_tokens: u64,
    verbindung: Option<&str>,
) -> Result<Budgetstand> {
    let stand = budgetstand(vault)?;
    let noetig = hoechstkosten_usd(modell, tokens_ein_geschaetzt, max_tokens);
    if stand.ausgegeben_usd + noetig > stand.budget_usd {
        return Err(KiFehler::Budget {
            ausgegeben: stand.ausgegeben_usd,
            budget: stand.budget_usd,
            noetig,
        });
    }
    if let Some((v, &budget)) = verbindung.and_then(|v| stand.budget_je_verbindung.get_key_value(v))
    {
        let ausgegeben = stand
            .ausgegeben_je_verbindung
            .get(v)
            .copied()
            .unwrap_or(0.0);
        if ausgegeben + noetig > budget {
            return Err(KiFehler::BudgetVerbindung {
                ausgegeben,
                budget,
                noetig,
            });
        }
    }
    Ok(stand)
}

// ---------------------------------------------------------------------------
// Voice (0.6.5): ear and voice pay apart from the brain (16. 11.)

pub const ANBIETER_ELEVENLABS: &str = "elevenlabs";
pub const ANBIETER_GEMINI_LIVE: &str = "gemini_live";
pub const STANDARD_GRENZE_STIMME_USD: f64 = 10.0;
/// What the bar says when no way is left for the voice.
pub const KEIN_WEG: &str = "Die Stimme geht gerade nicht: ElevenLabs und Gemini Live haben ihre \
                            Monatsgrenze erreicht oder sind nicht erreichbar, und auf diesem \
                            Gerät ist keine Spracherkennung geladen. Schreib deine Frage, oder \
                            lade ein Modell unter Einstellungen › Sprache.";

/// What one provider of the voice spent this month, against its limit.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct StimmeStand {
    pub grenze_usd: f64,
    pub ausgegeben_usd: f64,
}

impl StimmeStand {
    /// Below the limit: the next call may go there.
    pub fn frei(&self) -> bool {
        self.ausgegeben_usd < self.grenze_usd
    }
}

pub fn stimme_stand(vault: &Vault, anbieter: &str) -> Result<StimmeStand> {
    stimme_stand_am(vault, anbieter, Local::now().fixed_offset())
}

/// [`stimme_stand`] for the calendar month that contains `jetzt`. Only lines of `ausgaben/` with
/// `art: "stimme"`: the brain's budget never sees them, and they never see the brain's.
pub fn stimme_stand_am(
    vault: &Vault,
    anbieter: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<StimmeStand> {
    let grenze_usd = einstellungen(vault)?
        .grenze_stimme
        .get(anbieter)
        .copied()
        .unwrap_or(STANDARD_GRENZE_STIMME_USD);
    let ab = Some(Zeitraum::Monat.beginn(jetzt.date_naive()));
    let ausgegeben_usd = log::read_shared(&vault.path(ORDNER_AUSGABEN))?
        .events
        .iter()
        .filter(|e| e.get("art").and_then(Value::as_str) == Some("stimme"))
        .filter(|e| e.get("anbieter").and_then(Value::as_str) == Some(anbieter))
        .filter(|e| im_zeitraum(e, ab))
        // A line without a readable non-negative finite amount still costs, so money never disappears.
        .map(|e| {
            e.get("kosten_usd")
                .and_then(Value::as_f64)
                .filter(|v| v.is_finite() && *v >= 0.0)
                .unwrap_or(UNLESBAR_USD)
        })
        .sum();
    Ok(StimmeStand {
        grenze_usd,
        ausgegeben_usd,
    })
}

pub fn setze_grenze_stimme(vault: &Vault, anbieter: &str, usd: f64) -> Result<()> {
    pruefe_betrag(usd)?;
    let _sperre = sperre(vault)?;
    let mut e = einstellungen(vault)?;
    e.grenze_stimme.insert(anbieter.to_string(), usd);
    schreibe_einstellungen(vault, &e)
}

/// The hard lock of the voice: before every call, with what it may cost at most (0 when that is
/// only known afterwards, as with Gemini Live; then a limit reached locks).
pub fn pruefe_stimme(vault: &Vault, anbieter: &str, noetig_usd: f64) -> Result<StimmeStand> {
    pruefe_betrag(noetig_usd)?;
    let stand = stimme_stand(vault, anbieter)?;
    if !stand.frei() || stand.ausgegeben_usd + noetig_usd > stand.grenze_usd {
        return Err(KiFehler::StimmeGrenze {
            anbieter: anbieter.to_string(),
            ausgegeben: stand.ausgegeben_usd,
            grenze: stand.grenze_usd,
        });
    }
    Ok(stand)
}

/// Logs what a call of the voice cost. Unlike the brain the amount is stored: it comes from
/// seconds, characters or audio tokens at the provider's prices, which only the transport knows.
// shortcut: no reservation before the call, so a call cut by a crash is not counted (cents per
// sentence); reserve like `reserviere` if a single call of the voice ever costs more.
pub fn buche_stimme(
    vault: &Vault,
    anbieter: &str,
    zweck: &str,
    modell: &str,
    kosten_usd: f64,
) -> Result<PathBuf> {
    pruefe_betrag(kosten_usd)?;
    let geraet = geraet(vault)?;
    let mut e = Event::new();
    e.insert("art".into(), "stimme".into());
    e.insert("anbieter".into(), anbieter.into());
    e.insert("zweck".into(), zweck.into());
    e.insert("modell".into(), modell.into());
    e.insert("kosten_usd".into(), kosten_usd.into());
    Ok(log::append(&vault.path(ORDNER_AUSGABEN), &geraet, e)?)
}

/// How a spoken conversation runs (Einstellungen › Sprache, „Gesprächsweg“).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Gespraechsweg {
    /// Scribe, the brain from „Verbindungen“, the ElevenLabs voice.
    Kette,
    /// Gemini Live hears, thinks and speaks.
    GeminiLive,
    /// A model on this device hears; the voice speaks the answer where it can, else it stays text.
    Lokal,
}

impl Gespraechsweg {
    /// Said briefly at the bottom when the conversation switches to this way.
    pub fn ansage(self) -> &'static str {
        match self {
            Gespraechsweg::Kette => "Wieder mit ElevenLabs.",
            Gespraechsweg::GeminiLive => "Weiter mit Gemini Live.",
            // No "als Text": since 0.8.16 the answer is spoken here too (live.ts), text only if the voice fails.
            Gespraechsweg::Lokal => "Weiter mit der Spracherkennung auf diesem Gerät.",
        }
    }
}

/// The way to take: the wished one if it can, else the next one down (ElevenLabs, Gemini Live,
/// local, none). Each flag says whether that way can go now: key there, below its limit
/// ([`StimmeStand::frei`]) and not failing; for `lokal` a model loaded. `None`: show [`KEIN_WEG`].
pub fn ausweichen(
    wunsch: Gespraechsweg,
    elevenlabs: bool,
    gemini_live: bool,
    lokal: bool,
) -> Option<Gespraechsweg> {
    [
        (Gespraechsweg::Kette, elevenlabs),
        (Gespraechsweg::GeminiLive, gemini_live),
        (Gespraechsweg::Lokal, lokal),
    ]
    .into_iter()
    .skip_while(|(w, _)| *w != wunsch)
    .find(|(_, geht)| *geht)
    .map(|(w, _)| w)
}

// ---------------------------------------------------------------------------
// Context and tool

/// Tool definitions of the Messages API. The tool only offers a hint: the app
/// shows a button and only the learner's click releases it
/// (`Sitzung::hinweis`). PLAN §5: the strictness sits in the app, not in the
/// prompt, so the model never sees a hint before the learner opened it.
pub fn werkzeuge() -> Value {
    json!([{
        "name": WERKZEUG_HINWEIS,
        "description": "Bietet dem Lernenden die nächste Stufe der Hinweisleiter des aktuellen \
                        Schritts als Knopf an. Gibt selbst nichts frei und liefert keinen \
                        Hinweistext: Der Lernende öffnet den Hinweis selbst, wenn er will. \
                        Klappt erst nach einem eigenen Versuch des Lernenden.",
        "input_schema": {"type": "object", "properties": {}},
    }])
}

/// System text of a call: the prompt, then what the learner sees.
pub fn system_text(prompt: &Prompt, kontext: &str) -> String {
    format!(
        "{}\n\n# Was der Lernende gerade sieht\n\n{}",
        prompt.text,
        kontext.trim_end()
    )
}

/// Renders exactly what the learner sees, plus the own attempts. The view of
/// the core never contains the answer key, unreleased hints or a closed
/// solution, so neither does this text.
pub fn kontext(ansicht: &Ansicht, ereignisse: &[Event]) -> String {
    let mut t = String::new();
    t.push_str(&format!("Stufe: {}\n\n", ansicht.stufe.as_str()));
    if !ansicht.einleitung.trim().is_empty() {
        t.push_str(&format!(
            "## Einleitung\n\n{}\n\n",
            ansicht.einleitung.trim()
        ));
    }
    let letzter = ansicht.schritte.len();
    for (n, s) in ansicht.schritte.iter().enumerate() {
        let aktuell = n + 1 == letzter && ansicht.phase == crate::ablauf::Phase::Schritt;
        t.push_str(&format!(
            "## Schritt {}: {}{}\n\n",
            n + 1,
            s.titel,
            if aktuell { " (aktueller Schritt)" } else { "" }
        ));
        match &s.erklaerung {
            Some(e) if !e.trim().is_empty() => t.push_str(&format!("{}\n\n", e.trim())),
            Some(_) => {}
            None => t.push_str("_Die Erklärung ist noch verdeckt._\n\n"),
        }
        if let Some(w) = &s.wette {
            t.push_str(&format!("### Wette\n\n{}\n", w.frage));
            for (i, o) in w.optionen.iter().enumerate() {
                t.push_str(&format!("{i}. {o}\n"));
            }
            match &w.stand {
                WettStand::Offen => t.push_str("Noch nicht gewettet.\n"),
                WettStand::Misst { wahl } => {
                    t.push_str(&format!("Gewettet: {wahl}, Messung läuft.\n"))
                }
                WettStand::Fertig {
                    wahl,
                    gemessen,
                    richtig,
                } => t.push_str(&format!(
                    "Gewettet: {wahl}, gemessen: {}, {}.\n",
                    gemessen.map_or("keine Messung".into(), |g| g.to_string()),
                    match richtig {
                        Some(true) => "richtig",
                        Some(false) => "falsch",
                        None => "ohne Wertung",
                    }
                )),
            }
            t.push('\n');
        }
        if let Some(f) = &s.frage {
            t.push_str(&format!("### Frage\n\n{}\n", f.text.trim()));
            for (i, o) in f.optionen.iter().enumerate() {
                t.push_str(&format!("{i}. {o}\n"));
            }
            if aktuell && !s.geloest {
                t.push_str(&format!(
                    "_Diese Frage ist noch offen.{}_\n",
                    crate::bretter::protokoll::OFFEN_NICHT_VERRATEN
                ));
            }
            t.push('\n');
        }
        let versuche: Vec<String> = ereignisse
            .iter()
            .filter(|e| {
                e.get("schritt").and_then(Value::as_str) == Some(s.id.as_str())
                    && e.get("art").and_then(Value::as_str) == Some("versuch")
            })
            .map(versuch_zeile)
            .collect();
        if !versuche.is_empty() {
            t.push_str("### Eigene Versuche\n\n");
            for v in versuche {
                t.push_str(&format!("- {v}\n"));
            }
            t.push('\n');
        }
        if s.tor == Tor::Zu {
            t.push_str("_Hinweise und Lösung gibt es erst nach einem eigenen Versuch._\n\n");
        }
        if !s.hinweise.is_empty() {
            t.push_str("### Freigegebene Hinweise\n\n");
            for (i, h) in s.hinweise.iter().enumerate() {
                t.push_str(&format!("{}. {}\n", i + 1, h.trim()));
            }
            t.push('\n');
        }
        if let Some(l) = &s.loesung {
            t.push_str(&format!("### Lösung\n\n{}\n\n", l.trim()));
        }
        if !s.checks.is_empty() {
            t.push_str("### Checks\n\n");
            for c in &s.checks {
                t.push_str(&format!("- {}: {}\n", c.buchstabe, c.text.trim()));
            }
            t.push('\n');
        }
    }
    if let Some(k) = &ansicht.eigene_kernaussage {
        t.push_str(&format!("## Eigene Kernaussage\n\n{k}\n\n"));
    }
    if let Some(k) = &ansicht.kernaussage {
        t.push_str(&format!("## Kernaussage der Lektion\n\n{}\n\n", k.trim()));
    }
    t
}

fn versuch_zeile(e: &Event) -> String {
    if e.get("weiss_nicht").and_then(Value::as_bool) == Some(true) {
        return "Weiß ich nicht".into();
    }
    let ergebnis = e.get("ergebnis").and_then(Value::as_str).unwrap_or("offen");
    if let Some(wahl) = e.get("wahl") {
        return format!("Auswahl {wahl}: {ergebnis}");
    }
    let text = e.get("text").and_then(Value::as_str).unwrap_or("");
    format!("„{text}“: {ergebnis}")
}

/// Answer of a tool call, sent back as `tool_result`.
#[derive(Debug, Clone, PartialEq)]
pub struct Werkzeugergebnis {
    pub text: String,
    /// Sent as `is_error`; the model then knows the request was refused.
    pub fehler: bool,
    /// Hint level offered to the learner as a button. Nothing is released yet.
    pub angeboten: Option<usize>,
    /// Applet key (from the catalog) offered as a button.
    pub applet: Option<String>,
}

/// What a tutor turn needs from the core. Implemented for a running lesson
/// session; the app may wrap it (e.g. behind a lock) and implement it itself.
pub trait TutorKern {
    /// Checked before anything is paid, so the `tutor` event cannot fail
    /// for a reason known in advance.
    fn bereit(&self) -> Result<()>;
    fn kontext(&self) -> String;
    /// Tool `hinweis_anfordern`: offers the next hint level if the core would
    /// release it now. Releases nothing and logs nothing; that happens only on
    /// the learner's click.
    fn hinweis_anbieten(&self) -> Werkzeugergebnis;
    /// Session the call belongs to, if a lesson session runs.
    fn sitzung(&self) -> Option<Id>;
    /// Writes the `tutor` session event, if a lesson session runs.
    fn tutor_protokollieren(&mut self, aufruf: &Aufruf) -> Result<()>;
    /// Level the lesson is played at; decides whether `zeige_applet` may offer
    /// anything (not at A). `None` outside a lesson.
    fn stufe(&self) -> Option<Stufe> {
        None
    }
    /// A bet of the current step is open or being measured. Until it is
    /// settled the learner must not read values off an applet, so
    /// `zeige_applet` offers none.
    fn wette_aktiv(&self) -> bool {
        false
    }
    /// The current step asks something (a question or an attempt gate) that is
    /// not solved yet. An applet would let the learner read the answer off
    /// instead of recalling it, so `zeige_applet` offers none.
    fn frage_offen(&self) -> bool {
        false
    }
}

impl<B: Bewerter, S: Senke> TutorKern for Sitzung<B, S> {
    fn bereit(&self) -> Result<()> {
        if self.ansicht().phase == crate::ablauf::Phase::Bereit {
            return Err(AblaufFehler::NichtGestartet.into());
        }
        Ok(())
    }

    fn kontext(&self) -> String {
        kontext(&self.ansicht(), self.ereignisse())
    }

    fn hinweis_anbieten(&self) -> Werkzeugergebnis {
        match self.naechster_hinweis() {
            Ok(stufe) => Werkzeugergebnis {
                text: format!(
                    "Der Lernende sieht jetzt einen Knopf für Hinweis {stufe}. Den Inhalt \
                     kennst du nicht, er öffnet ihn selbst, wenn er will. Verweise kurz auf \
                     den Knopf und frag nach seinem eigenen Ansatz."
                ),
                fehler: false,
                angeboten: Some(stufe),
                applet: None,
            },
            Err(e) => Werkzeugergebnis {
                text: e.to_string(),
                fehler: true,
                angeboten: None,
                applet: None,
            },
        }
    }

    fn sitzung(&self) -> Option<Id> {
        Some(self.id())
    }

    fn stufe(&self) -> Option<Stufe> {
        Some(self.ansicht().stufe)
    }

    fn wette_aktiv(&self) -> bool {
        let a = self.ansicht();
        a.phase == crate::ablauf::Phase::Schritt
            && a.schritte
                .last()
                .and_then(|s| s.wette.as_ref())
                .is_some_and(|w| !matches!(w.stand, WettStand::Fertig { .. }))
    }

    fn frage_offen(&self) -> bool {
        let a = self.ansicht();
        a.phase == crate::ablauf::Phase::Schritt
            && a.schritte.last().is_some_and(|s| {
                !s.geloest && (s.frage.is_some() || !matches!(s.tor, crate::ablauf::Tor::Keins))
            })
    }

    fn tutor_protokollieren(&mut self, aufruf: &Aufruf) -> Result<()> {
        Ok(self.tutor(
            &aufruf.modell,
            aufruf.prompt_version,
            aufruf.verbrauch.tokens_ein,
            aufruf.verbrauch.tokens_aus,
        )?)
    }
}

/// Tutor outside a lesson: a fixed context, no hints, no session events.
#[derive(Debug, Clone, Default)]
pub struct OhneLektion(pub String);

impl TutorKern for OhneLektion {
    fn bereit(&self) -> Result<()> {
        Ok(())
    }

    fn kontext(&self) -> String {
        self.0.clone()
    }

    fn hinweis_anbieten(&self) -> Werkzeugergebnis {
        Werkzeugergebnis {
            text: "Gerade läuft keine Lektion, es gibt keine Hinweise.".into(),
            fehler: true,
            angeboten: None,
            applet: None,
        }
    }

    fn sitzung(&self) -> Option<Id> {
        None
    }

    fn tutor_protokollieren(&mut self, _aufruf: &Aufruf) -> Result<()> {
        Ok(())
    }
}

#[cfg(test)]
mod tests;

#[cfg(test)]
mod fehler_tests {
    use std::collections::BTreeSet;

    use super::*;

    #[test]
    fn codes_and_localized_messages_cover_all_variants() {
        let faelle = vec![
            KiFehler::Budget {
                ausgegeben: 5.0,
                budget: 5.0,
                noetig: 0.2,
            },
            KiFehler::BudgetVerbindung {
                ausgegeben: 2.0,
                budget: 2.0,
                noetig: 0.1,
            },
            KiFehler::StimmeGrenze {
                anbieter: "ElevenLabs".into(),
                ausgegeben: 3.0,
                grenze: 3.0,
            },
            KiFehler::PromptName("BAD".into()),
            KiFehler::Prompt {
                datei: "tutor.md".into(),
                meldung: "missing title".into(),
            },
            KiFehler::Einstellungen("bad value".into()),
            KiFehler::Hinweis("hint".into()),
            KiFehler::KeinGeraet,
            KiFehler::Ablauf(AblaufFehler::Beendet),
            KiFehler::Kern(crate::Error::EmptyFeedback),
        ];
        let mut codes = BTreeSet::new();
        for f in &faelle {
            let c = f.code();
            assert!(
                !c.is_empty()
                    && c.chars()
                        .all(|ch| ch.is_ascii_uppercase() || ch.is_ascii_digit() || ch == '_')
            );
            assert!(codes.insert(c), "duplicate code: {c}");
            let de = f.meldung("de");
            let en = f.meldung("en-GB");
            assert!(!de.is_empty() && !en.is_empty());
            assert!(
                !en.chars()
                    .any(|ch| matches!(ch, 'ä' | 'ö' | 'ü' | 'Ä' | 'Ö' | 'Ü' | 'ß')),
                "umlaut in EN for {c}: {en}"
            );
        }
        assert!(KiFehler::StimmeGrenze {
            anbieter: "ElevenLabs".into(),
            ausgegeben: 1.0,
            grenze: 1.0,
        }
        .meldung("de")
        .contains("Einstellungen › Tutor & Stimme"));
        assert!(KiFehler::StimmeGrenze {
            anbieter: "ElevenLabs".into(),
            ausgegeben: 1.0,
            grenze: 1.0,
        }
        .meldung("en")
        .contains("Settings › Tutor & Voice"));
    }
}
